import { existsSync } from 'node:fs'
import { normalizeFacebookGalleryUrl } from '@vidbee/downloader-core/facebook-gallery'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { normalizeYouTubeUrl } from '@vidbee/downloader-core/youtube'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import { isPlaylistLikeUrl, resolveCollectionProfile } from '@vidbee/ui/lib/url-kind'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as Result from 'effect/Result'
import type { AddLinksResult, LinkResult } from '../../../shared/Parties.model'
import { parsePartyPost, parsePartyProfile } from '../../../shared/PartySourceUrls.model'
import type { AppSettings, DownloadOptions, PlaylistDownloadOptions } from '../../../shared/types'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../../../shared/utils/format-preferences'
import { scopedLoggers } from '../../utils/logger'
import { generalFolder } from '../download-facade'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { startedFor } from './DispatchFolders.driver'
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
    const video =
      host === 'youtu.be' ||
      (host === 'youtube.com' && url.searchParams.get('v')) ||
      normalizeYouTubeUrl(value)?.kind === 'video'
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

/** The library knows no Reddit posts, but the downloader does: a shared address of one carries tracking keys. */
const mediaAddress = (value: string): string => {
  const url = singleMediaUrl(value)
  return resolveSocialSource(url)?.url ?? url
}

/** Compare links without the address parts that do not change which media they name. */
export const sameMediaLink = (first: string | undefined, second: string): boolean => {
  if (!first) {
    return false
  }
  const left = parsePartyPost(singleMediaUrl(first))
  const right = parsePartyPost(singleMediaUrl(second))
  if (left && right) {
    return left.site === right.site && left.post === right.post
  }
  return mediaAddress(first) === mediaAddress(second)
}

/** A download as the app lists it, finished or not. */
interface DownloadRow {
  readonly id: string
  readonly url?: string
  readonly status: string
  readonly type?: string
  readonly taskKind?: string
  readonly failedCount?: number
  readonly filePath?: string
}

/** These downloads differ by format or language, so the queue alone decides whether to reuse one. */
const formatKinds = ['video', 'audio', 'subtitles', 'subscription-item', 'transcription']

/**
 * Find the download that already saved a post or is still saving it. The queue also compares the
 * save options of a post, which a link cannot choose, so it would download the same files again.
 */
const findSavedPost = (
  rows: readonly DownloadRow[],
  url: string,
  type: string
): DownloadRow | undefined => {
  const saved = rows.filter(
    (row) =>
      row.type === type &&
      row.taskKind !== undefined &&
      !formatKinds.includes(row.taskKind) &&
      (row.failedCount ?? 0) === 0 &&
      row.status !== 'error' &&
      row.status !== 'cancelled' &&
      // A finished download counts only while its file still exists.
      (row.status !== 'completed' || row.filePath !== undefined) &&
      sameMediaLink(row.url, url)
  )
  return (
    saved.find((row) => row.status === 'completed' && row.filePath && existsSync(row.filePath)) ??
    saved.find((row) => row.status !== 'completed')
  )
}

/** The download owner. The window, deep links and agents all start through it. */
export interface LinkEngine {
  readonly resolveUrl: (url: string) => Promise<string>
  /** Every download in the library, finished or not. */
  readonly downloads: () => readonly DownloadRow[]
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

/** Only a web address may reach the download programs. They would read others as options, files or searches. */
const isWebAddress = (value: string): boolean => /^https?:\/\//i.test(value) && URL.canParse(value)

type Skipped = AddLinksResult['skipped'][number]
type Started = Pick<AddLinksResult, 'started' | 'existing'>
/** A download that the current request started or found. */
interface Added {
  readonly id: string
  readonly url: string
  readonly fresh: boolean
}

const NOT_WEB = 'Give the full http or https address of a post.'
const NO_MEDIA = 'No media was found at this link.'
const NOT_TRIED = 'Not started, because an earlier download could not be linked to the party.'

/** Start each link with the one-click settings in the folder of the party that it was added to. */
export const makePartyLinks = (
  root: string,
  settings: () => AppSettings,
  engine: LinkEngine
): NonNullable<PartyDesktop['links']> => {
  const start = async (
    url: string,
    partyId: string,
    downloads: () => readonly DownloadRow[],
    added: readonly Added[]
  ): Promise<Started> => {
    const current = settings()
    const type = current.oneClickDownloadType
    const folder = routes(root)[partyKey(partyId)]
    const request = {
      url,
      type,
      format:
        type === 'video'
          ? buildVideoFormatPreference(current)
          : buildAudioFormatPreference(current),
      containerFormat: type === 'video' ? current.oneClickContainer : undefined,
      ...(folder ? { [generalFolder]: folder } : {}),
      [startedFor]: partyId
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
    const twin = added.find((row) => sameMediaLink(row.url, url))
    if (twin) {
      return { started: [], existing: [twin.id] }
    }
    const saved = findSavedPost(downloads(), url, type)
    if (saved) {
      return { started: [], existing: [saved.id] }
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
      const added: Added[] = []
      const skipped: Skipped[] = []
      const link = { linked: 0, waiting: 0, missing: 0 }
      let already: readonly string[] = []
      let restored: LinkResult['restored'] = []
      let unlinked: AddLinksResult['unlinked']
      // Listing a large library takes a while, so list it once. `added` holds what came after that, because the
      // queue does not recognize a second address of the same post.
      let listed: readonly DownloadRow[] | undefined
      const downloads = () => {
        listed ??= engine.downloads()
        return listed
      }

      const startLinked = Effect.fnUntraced(function* (url: string) {
        const result = yield* attempt(url, () => start(url, partyId, downloads, added))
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
          unlinked = { code: linked.failure.code, taskIds: rows.map(({ id }) => id) }
          return
        }
        link.linked += linked.success.linked
        link.waiting += linked.success.waiting
        link.missing += linked.success.missing
        already = [...already, ...linked.success.already.flatMap(({ taskIds }) => taskIds)]
        restored = [...restored, ...linked.success.restored]
      })

      for (const pasted of urls) {
        if (unlinked) {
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
          already: already.length > 0 ? [{ partyId, taskIds: already }] : [],
          restored
        },
        ...(unlinked ? { unlinked } : {}),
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
