import { normalizeFacebookGalleryUrl } from '@vidbee/downloader-core/facebook-gallery'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import { isPlaylistLikeUrl, resolveCollectionProfile } from '@vidbee/ui/lib/url-kind'
import * as Effect from 'effect/Effect'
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
  /** The playlist group that a queued download was started in. */
  readonly group: (id: string) => string | null | undefined
}

/** A failure text can name files, command lines or signed addresses. Pass on only a plain sentence. */
const shortReason = (error: unknown): string | null => {
  const line = error instanceof Error ? error.message.split('\n')[0].trim() : ''
  return line && line.length <= 200 && !/[/\\]/.test(line) ? line : null
}

/** Start each link with the one-click settings in the folder of the party that it was added to. */
export const makePartyLinks = (
  root: string,
  settings: () => AppSettings,
  engine: LinkEngine
): NonNullable<PartyDesktop['links']> => {
  const start = async (url: string, folder: string | undefined) => {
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

  return {
    add: Effect.fnUntraced(function* ({ partyId, urls }) {
      const started: string[] = []
      const existing: string[] = []
      const skipped: AddLinksResult['skipped'][number][] = []
      for (const pasted of urls) {
        yield* Effect.tryPromise(async () => {
          // Short links hide whether they name a profile or a post.
          const link = classifyPastedLink(await engine.resolveUrl(pasted.trim()))
          if (link.kind !== 'media') {
            skipped.push({ url: link.url, reason: link.kind, message: null })
            return
          }
          const result = await start(link.url, routes(root)[partyKey(partyId)])
          if (result.started.length + result.existing.length === 0) {
            skipped.push({
              url: link.url,
              reason: 'failed',
              message: 'No media was found at this link.'
            })
          }
          started.push(...result.started)
          existing.push(...result.existing)
        }).pipe(
          Effect.catch(({ cause }) =>
            Effect.sync(() => {
              scopedLoggers.download.error('Failed to start a link of a party:', cause)
              skipped.push({ url: pasted, reason: 'failed', message: shortReason(cause) })
            })
          )
        )
      }
      return { started, existing, skipped }
    })
  }
}
