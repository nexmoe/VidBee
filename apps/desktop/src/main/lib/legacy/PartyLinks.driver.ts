import { normalizeFacebookGalleryUrl } from '@vidbee/downloader-core/facebook-gallery'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import { isPlaylistLikeUrl, resolveCollectionProfile } from '@vidbee/ui/lib/url-kind'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as Result from 'effect/Result'
import type { AddLinksResult } from '../../../shared/Parties.model'
import { parsePartyPost, parsePartyProfile } from '../../../shared/PartySourceUrls.model'
import type { AppSettings, DownloadOptions, PlaylistDownloadOptions } from '../../../shared/types'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../../../shared/utils/format-preferences'
import { scopedLoggers } from '../../utils/logger'
import { generalFolder } from '../download-facade'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { partyKey, routes } from './PartyDestinations.driver'

export interface PastedLink {
  readonly kind: 'profile' | 'media' | 'collection'
  readonly url: string
}

/** A video opened from a playlist, or a photo opened from an album, still names one item. Keep only that item. */
const singleMediaUrl = (value: string): string => {
  const photo = normalizeFacebookGalleryUrl(value)
  if (photo?.directorySegments[1] === 'Photos') {
    return photo.url
  }
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^(?:www|m|music)\./, '')
    const video = host === 'youtu.be' || (host === 'youtube.com' && url.searchParams.get('v'))
    if (!video) {
      return value
    }
    for (const key of ['list', 'index', 'start_radio', 'pp']) {
      url.searchParams.delete(key)
    }
    return url.href
  } catch {
    return value
  }
}

/** Decide what a link added to a party asks for. Whole feeds never start from a link. */
export const classifyPastedLink = (value: string): PastedLink => {
  const profile = parsePartyProfile(value.trim())
  if (profile) {
    return { kind: 'profile', url: profile.url }
  }
  const url = singleMediaUrl(value.trim())
  if (parsePartyPost(url)) {
    return { kind: 'media', url }
  }
  const social = resolveSocialSource(url)
  const collection = social
    ? social.kind !== 'post' && social.kind !== 'image'
    : resolveDownloadWorkflow(url).surface !== 'single' || resolveCollectionProfile(url) !== null
  return { kind: collection ? 'collection' : 'media', url }
}

/** The download owner. The window, deep links and agents all start through it. */
export interface LinkEngine {
  readonly resolveUrl: (url: string) => Promise<string>
  readonly startDownload: (id: string, options: DownloadOptions) => boolean
  readonly findExistingDownload: (options: DownloadOptions) => string | undefined
  readonly startPlaylistDownload: (options: PlaylistDownloadOptions) => Promise<{
    readonly groupId: string
    readonly entries: readonly { readonly downloadId: string }[]
  }>
  /** Why a start ended before the queue had it. */
  readonly endedStart: (id: string) => string | undefined
  /** The playlist group that a queued download was started in. */
  readonly group: (id: string) => string | null | undefined
}

/** A failure text can name files, command lines or signed addresses. Pass on only a plain sentence. */
const plainReason = (text: string): string | null => {
  const line = text.split('\n')[0].trim()
  return line && line.length <= 200 && !/[/\\]/.test(line) ? line : null
}

/** Only an ordinary web address may reach the download programs. They would read others as options, files or searches. */
const isWebAddress = (value: string): boolean => {
  if (!(/^https?:\/\//i.test(value) && URL.canParse(value))) {
    return false
  }
  const { username, password } = new URL(value)
  return !(username || password)
}

type Skipped = AddLinksResult['skipped'][number]
type Started = Pick<AddLinksResult, 'started' | 'existing'>

const NOT_WEB = 'Give the full http or https address of a post, without a user name or password.'
const NO_MEDIA = 'No media was found at this link.'
const UNLINKED = 'The download is there, but it could not be linked to the party.'
const NOT_TRIED = 'Not started, because an earlier download could not be linked to the party.'

/** Start each link with the one-click settings in the folder of the party that it was added to. */
export const makePartyLinks = (
  root: string,
  settings: () => AppSettings,
  engine: LinkEngine
): NonNullable<PartyDesktop['links']> => {
  const start = async (url: string, folder: string | undefined): Promise<Started> => {
    const current = settings()
    const type = current.oneClickDownloadType
    const request = {
      url,
      type,
      format:
        type === 'video'
          ? buildVideoFormatPreference(current)
          : buildAudioFormatPreference(current),
      containerFormat: type === 'video' ? current.oneClickContainer : undefined,
      ...(folder ? { [generalFolder]: folder } : {})
    }
    // A post on some sites expands to several downloads.
    if (isPlaylistLikeUrl(url)) {
      const { groupId, entries } = await engine.startPlaylistDownload(request)
      const ids = entries.map(({ downloadId }) => downloadId)
      // An entry that was already saved or under way keeps its group. Undo must not cancel it.
      return {
        started: ids.filter((id) => engine.group(id) === groupId),
        existing: ids.filter((id) => engine.group(id) !== groupId)
      }
    }
    const id = `download_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    if (engine.startDownload(id, request)) {
      return { started: [id], existing: [] }
    }
    const existing = engine.findExistingDownload(request)
    return { started: [], existing: existing ? [existing] : [] }
  }

  /** Short links hide whether they name a profile or a post, and where they lead. */
  const read = async (pasted: string): Promise<PastedLink | Skipped> => {
    const address = pasted.trim()
    const resolved = isWebAddress(address) ? await engine.resolveUrl(address) : address
    if (!isWebAddress(resolved)) {
      return { url: pasted, reason: 'failed', message: NOT_WEB }
    }
    const link = classifyPastedLink(resolved)
    return link.kind === 'media' ? link : { url: link.url, reason: link.kind, message: null }
  }

  const attempt = <A>(url: string, run: () => Promise<A>): Effect.Effect<A | Skipped> =>
    Effect.tryPromise(run).pipe(
      Effect.catch(({ cause }) =>
        Effect.sync((): Skipped => {
          scopedLoggers.download.error('Failed to start a link of a party:', cause)
          const message = cause instanceof Error ? plainReason(cause.message) : null
          return { url, reason: 'failed', message }
        })
      )
    )

  return {
    add: Effect.fnUntraced(function* ({ partyId, urls }, linkTasks) {
      const added: { readonly id: string; readonly url: string; readonly fresh: boolean }[] = []
      const skipped: Skipped[] = []
      const link = { linked: 0, waiting: 0, missing: 0 }
      let already: readonly string[] = []
      let refused = false

      const startLinked = Effect.fnUntraced(function* (url: string) {
        const result = yield* attempt(url, () => start(url, routes(root)[partyKey(partyId)]))
        if ('reason' in result) {
          skipped.push(result)
          return
        }
        // Two addresses can lead to one download. Its second mention is not an older link.
        const known = HashSet.fromIterable(added.map(({ id }) => id))
        const rows = [
          ...result.started.map((id) => ({ id, url, fresh: true })),
          ...result.existing.map((id) => ({ id, url, fresh: false }))
        ].filter(({ id }) => !HashSet.has(known, id))
        if (result.started.length + result.existing.length === 0) {
          skipped.push({ url, reason: 'failed', message: NO_MEDIA })
        }
        if (rows.length === 0) {
          return
        }
        added.push(...rows)
        const linked = yield* Effect.result(linkTasks(rows.map(({ id }) => id)))
        if (Result.isFailure(linked)) {
          // The ids must still reach the caller, or nobody could cancel or link these downloads.
          scopedLoggers.download.error('Failed to link a download to a party:', linked.failure)
          skipped.push({ url, reason: 'failed', message: UNLINKED })
          refused = true
          return
        }
        link.linked += linked.success.linked
        link.waiting += linked.success.waiting
        link.missing += linked.success.missing
        already = [...already, ...linked.success.already.flatMap(({ taskIds }) => taskIds)]
      })

      for (const pasted of urls) {
        if (refused) {
          skipped.push({ url: pasted, reason: 'failed', message: NOT_TRIED })
          continue
        }
        const target = yield* attempt(pasted, () => read(pasted))
        if ('reason' in target) {
          skipped.push(target)
        } else {
          // A cancelled request must not leave a running download that belongs to no party.
          yield* Effect.uninterruptible(startLinked(target.url))
        }
      }

      const lost = added.flatMap(({ id, url, fresh }) => {
        const reason = fresh ? engine.endedStart(id) : undefined
        return reason === undefined ? [] : [{ id, url, reason }]
      })
      // Such a start counts only as skipped, not as missing or waiting.
      const missing = Math.max(0, link.missing - lost.length)
      const waiting = link.waiting - (lost.length - (link.missing - missing))
      const failed = HashSet.fromIterable(lost.map(({ id }) => id))
      const kept = added.filter(({ id }) => !HashSet.has(failed, id))
      return {
        started: kept.flatMap(({ id, fresh }) => (fresh ? [id] : [])),
        existing: kept.flatMap(({ id, fresh }) => (fresh ? [] : [id])),
        link: {
          linked: link.linked,
          waiting: Math.max(0, waiting),
          missing,
          already: already.length > 0 ? [{ partyId, taskIds: already }] : []
        },
        skipped: [
          ...skipped,
          ...lost.map(
            ({ url, reason }): Skipped => ({
              url,
              reason: 'failed',
              message: plainReason(reason)
            })
          )
        ]
      }
    })
  }
}
