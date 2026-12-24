import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '@shared/utils/format-preferences'
import { useNavigate } from '@tanstack/react-router'
import { classifyDataTransfer } from '@vidbee/ui/lib/ingest'
import { isPlaylistLikeUrl } from '@vidbee/ui/lib/url-kind'
import { shouldIgnoreAddUrlShortcutTarget } from '@vidbee/ui/lib/use-add-url-shortcut'
import * as HashSet from 'effect/HashSet'
import { useStore } from 'jotai'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LinkResult } from '../../../../shared/Parties.model'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { addDownloadAtom, downloadRecordsAtom, removeDownloadAtom } from '../../store/downloads'
import { settingsAtom } from '../../store/settings'
import {
  classifyPastedLink,
  findSavedMedia,
  hasNewLinks,
  linkMedia,
  undoLink
} from './PartyMediaLinks.model'
import { failureCode } from './PartyQueries'

const UNDO_DURATION = 10_000

/** A focused checkbox or button takes no text, so a paste there still belongs to the page. */
const takesText = (target: EventTarget | null): boolean =>
  shouldIgnoreAddUrlShortcutTarget(target) &&
  !(target instanceof HTMLInputElement && ['checkbox', 'radio', 'button'].includes(target.type))

/** Download pasted media links with the one-click settings and link them to the open party. */
export function usePartyPaste(party: { readonly id: string; readonly name: string } | undefined) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const store = useStore()

  /** Return the IDs started for one link, or the ID of the download that already holds it. */
  const start = async (url: string): Promise<{ started: string[]; existing: string[] }> => {
    const settings = store.get(settingsAtom)
    const known = HashSet.fromIterable(
      Array.from(store.get(downloadRecordsAtom).values(), (record) => record.id)
    )
    const type = settings.oneClickDownloadType
    const request = {
      url,
      type,
      format:
        type === 'video'
          ? buildVideoFormatPreference(settings)
          : buildAudioFormatPreference(settings),
      containerFormat: type === 'video' ? settings.oneClickContainer : undefined
    }
    // A post on some sites expands to several downloads.
    if (isPlaylistLikeUrl(url)) {
      const result = await ipcServices.download.startPlaylistDownload(request)
      const ids = result.entries.map((entry) => entry.downloadId)
      // An entry that was already downloading keeps its ID. Undo must not cancel it.
      return {
        started: ids.filter((id) => !HashSet.has(known, id)),
        existing: ids.filter((id) => HashSet.has(known, id))
      }
    }
    const id = `download_${Date.now()}_${Math.random().toString(36).slice(7)}`
    store.set(addDownloadAtom, {
      id,
      url,
      title: t('download.fetchingVideoInfo'),
      type,
      status: 'pending',
      progress: { percent: 0 },
      createdAt: Date.now()
    })
    try {
      if (await ipcServices.download.startDownload(id, request)) {
        return { started: [id], existing: [] }
      }
    } catch (error) {
      store.set(removeDownloadAtom, id)
      throw error
    }
    store.set(removeDownloadAtom, id)
    const existing = findSavedMedia(store.get(downloadRecordsAtom).values(), url, type)
    return { started: [], existing: existing ? [existing.id] : [] }
  }

  const undo = async (
    partyId: string,
    started: string[],
    linked: string[],
    already: LinkResult['already']
  ) => {
    try {
      await undoLink([partyId], linked, already)
      // Cancelling a finished download has no effect. Its file stays in the history.
      const records = store.get(downloadRecordsAtom)
      const finished = [...records.values()]
        .filter((record) => record.status === 'completed')
        .map((record) => record.id)
      await Promise.all(
        started
          .filter((id) => !finished.includes(id))
          .map((id) => ipcServices.download.cancelDownload(id))
      )
      toast.success(t('partyMedia.undone'))
    } catch (error) {
      logger.error('Failed to undo pasted party media:', error)
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }

  const ingest = async (urls: string[], target: { readonly id: string; readonly name: string }) => {
    const started: string[] = []
    const existing: string[] = []
    let profile: string | undefined
    for (const pasted of urls) {
      try {
        // Short links hide whether they name a profile or a post.
        const link = classifyPastedLink(await ipcServices.download.resolveUrl(pasted))
        if (link.kind === 'profile') {
          profile ??= link.url
        } else if (link.kind === 'collection') {
          toast.error(t('partyMedia.collection'), { description: link.url })
        } else {
          const result = await start(link.url)
          if (result.started.length + result.existing.length === 0) {
            toast.error(t('partyMedia.failed'), { description: link.url })
          }
          started.push(...result.started)
          existing.push(...result.existing)
        }
      } catch (error) {
        logger.error('Failed to start a pasted party link:', error)
        toast.error(t('partyMedia.failed'), { description: pasted })
      }
    }
    const linked = [...started, ...existing]
    if (linked.length > 0) {
      try {
        const result = await linkMedia([target.id], linked, true)
        const total = result.linked + result.waiting
        if (total === 0) {
          toast.error(t('partyMedia.noFiles'))
        } else {
          toast.success(
            t(started.length > 0 ? 'partyMedia.started' : 'partyMedia.existing', {
              count: total,
              name: target.name
            }),
            {
              duration: UNDO_DURATION,
              action: hasNewLinks([target.id], result)
                ? {
                    label: t('partyMedia.undo'),
                    onClick: () => void undo(target.id, started, linked, result.already)
                  }
                : undefined
            }
          )
        }
      } catch (error) {
        logger.error('Failed to link pasted media to a party:', error)
        toast.error(t(`parties.error_${failureCode(error)}`))
      }
    }
    if (profile) {
      void navigate({
        to: '/parties/$partyId',
        params: { partyId: target.id },
        search: { link: profile }
      })
    }
  }

  const latest = useRef({ ingest, party })
  latest.current = { ingest, party }
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const { ingest: run, party: target } = latest.current
      if (
        !(target && event.clipboardData) ||
        event.defaultPrevented ||
        takesText(event.target) ||
        document.querySelector('[role="dialog"], [role="menu"]')
      ) {
        return
      }
      const { urls } = classifyDataTransfer(event.clipboardData)
      if (urls.length > 0) {
        event.preventDefault()
        void run(urls, target)
      }
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [])
}
