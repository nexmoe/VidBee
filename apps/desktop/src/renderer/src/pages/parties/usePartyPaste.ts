import { useNavigate } from '@tanstack/react-router'
import { classifyDataTransfer } from '@vidbee/ui/lib/ingest'
import { shouldIgnoreAddUrlShortcutTarget } from '@vidbee/ui/lib/use-add-url-shortcut'
import { useStore } from 'jotai'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { downloadRecordsAtom } from '../../store/downloads'
import {
  addMediaLinks,
  hasNewLinks,
  type LinkOutcome,
  UNDO_DURATION,
  undoLink
} from './PartyMediaLinks.model'
import { failureCode } from './PartyQueries'

/** A focused checkbox or button takes no text, so a paste there still belongs to the page. */
const takesText = (target: EventTarget | null): boolean =>
  shouldIgnoreAddUrlShortcutTarget(target) &&
  !(target instanceof HTMLInputElement && ['checkbox', 'radio', 'button'].includes(target.type))

/** Download pasted media links with the one-click settings and link them to the open party. */
export function usePartyPaste(party: { readonly id: string; readonly name: string } | undefined) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const store = useStore()

  const cancelStarted = async (started: readonly string[]) => {
    // Cancelling a finished download has no effect. Its file stays in the history.
    const finished = [...store.get(downloadRecordsAtom).values()]
      .filter((record) => record.status === 'completed')
      .map((record) => record.id)
    await Promise.all(
      started
        .filter((id) => !finished.includes(id))
        .map((id) => ipcServices.download.cancelDownload(id))
    )
  }

  const cancel = async (started: readonly string[]) => {
    try {
      await cancelStarted(started)
      toast.success(t('download.cancelled'))
    } catch (error) {
      logger.error('Failed to cancel pasted downloads:', error)
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }

  const undo = async (partyId: string, started: readonly string[], outcome: LinkOutcome) => {
    try {
      await undoLink([partyId], outcome)
      await cancelStarted(started)
      toast.success(t('partyMedia.undone'))
    } catch (error) {
      logger.error('Failed to undo pasted party media:', error)
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }

  const ingest = async (urls: string[], target: { readonly id: string; readonly name: string }) => {
    const { started, unlinked, link, skipped } = await addMediaLinks(target.id, urls)
    for (const { reason, url } of skipped) {
      if (reason !== 'profile') {
        toast.error(t(`partyMedia.${reason}`), { description: url })
      }
    }
    const total = link.linked + link.waiting
    if (total > 0) {
      toast.success(
        t(started.length > 0 ? 'partyMedia.started' : 'partyMedia.existing', {
          count: total,
          name: target.name
        }),
        {
          duration: UNDO_DURATION,
          action: hasNewLinks([target.id], link)
            ? {
                label: t('partyMedia.undo'),
                onClick: () => void undo(target.id, started, link)
              }
            : undefined
        }
      )
    } else if (link.taskIds.length > 0) {
      toast.error(t('partyMedia.noFiles'))
    }
    if (link.failure) {
      const { reason } = link.failure
      logger.error('Failed to add pasted links to a party:', reason)
      toast.error(
        t(`parties.error_${failureCode(reason)}`),
        unlinked.length > 0
          ? {
              duration: UNDO_DURATION,
              description: t('partyMedia.notLinked', { name: target.name }),
              action: { label: t('download.cancel'), onClick: () => void cancel(unlinked) }
            }
          : undefined
      )
    }
    const profile = skipped.find(({ reason }) => reason === 'profile')?.url
    // Reading the links can take a while. Do not call the user back to a page they have left.
    if (profile && mounted.current) {
      void navigate({
        to: '/parties/$partyId',
        params: { partyId: target.id },
        search: { link: profile }
      })
    }
  }

  const latest = useRef({ ingest, party })
  latest.current = { ingest, party }
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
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
    return () => {
      mounted.current = false
      window.removeEventListener('paste', handlePaste)
    }
  }, [])
}
