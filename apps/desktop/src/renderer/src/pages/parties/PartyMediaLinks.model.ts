import { normalizeFacebookGalleryUrl } from '@vidbee/downloader-core/facebook-gallery'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { normalizeYouTubeUrl } from '@vidbee/downloader-core/youtube'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import { resolveCollectionProfile } from '@vidbee/ui/lib/url-kind'
import * as A from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import type { LinkResult } from '../../../../shared/Parties.model'
import { parsePartyPost } from '../../../../shared/PartySourceUrls.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { partyProfileLink } from './PartyShortcuts.model'

/** One request accepts at most this many downloads. */
const LINK_BATCH = 500
/** One request accepts at most this many parties. */
export const LINK_PARTY_LIMIT = 20
/** How long Undo stays on screen after media was linked, in milliseconds. */
export const UNDO_DURATION = 10_000

export type PastedLink =
  | { readonly kind: 'profile'; readonly url: string }
  | { readonly kind: 'media'; readonly url: string }
  | { readonly kind: 'collection'; readonly url: string }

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

/** Decide what a link pasted on a party page asks for. Whole feeds never start from a paste. */
export const classifyPastedLink = (value: string): PastedLink => {
  const profile = partyProfileLink(value)
  if (profile) {
    return { kind: 'profile', url: profile }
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
  return singleMediaUrl(first) === singleMediaUrl(second)
}

/** What a link action did. After a failure it still names the downloads whose requests succeeded. */
export type LinkOutcome = LinkResult & {
  readonly taskIds: readonly string[]
  readonly failure?: { readonly reason: unknown }
}

/** Add or remove links in bounded requests. A failed request keeps the result of the earlier ones. */
export const linkMedia = async (
  partyIds: readonly string[],
  taskIds: readonly string[],
  linked: boolean
): Promise<LinkOutcome> => {
  const total = {
    linked: 0,
    waiting: 0,
    missing: 0,
    already: [] as LinkResult['already'],
    restored: [] as LinkResult['restored'],
    taskIds: [] as readonly string[]
  }
  try {
    const client = await partyClient()
    for (const batch of A.chunksOf(taskIds, LINK_BATCH)) {
      const result = await client['Parties.LinkMedia']({ partyIds, taskIds: batch, linked })
      total.linked += result.linked
      total.waiting += result.waiting
      total.missing += result.missing
      total.already = [...total.already, ...result.already]
      total.restored = [...total.restored, ...result.restored]
      total.taskIds = [...total.taskIds, ...batch]
    }
  } catch (reason) {
    return { ...total, failure: { reason } }
  }
  return total
}

/** Undo one link action. Links that a party had before it stay, without the files it brought back. */
export const undoLink = async (
  partyIds: readonly string[],
  { taskIds, already, restored }: LinkOutcome
): Promise<void> => {
  const remove = async (parties: readonly string[], ids: readonly string[]) => {
    const { failure } = await linkMedia(parties, ids, false)
    if (failure) {
      throw failure.reason
    }
  }
  if (already.length === 0) {
    await remove(partyIds, taskIds)
  } else {
    for (const partyId of partyIds) {
      const kept = HashSet.fromIterable(
        already.flatMap((link) => (link.partyId === partyId ? link.taskIds : []))
      )
      const added = taskIds.filter((id) => !HashSet.has(kept, id))
      if (added.length > 0) {
        await remove([partyId], added)
      }
    }
  }
  if (restored.length > 0) {
    const client = await partyClient()
    for (const file of restored) {
      await client['Parties.UnlinkMedia'](file)
    }
  }
}

/** Whether an action added a link or brought a file back, so Undo has something to remove. */
export const hasNewLinks = (partyIds: readonly string[], result: LinkResult): boolean =>
  result.restored.length > 0 ||
  result.already.reduce((sum, link) => sum + link.taskIds.length, 0) <
    partyIds.length * (result.linked + result.waiting)

/** These downloads differ by format or language, so the queue alone decides whether to reuse one. */
const formatKinds = ['video', 'audio', 'subtitles', 'subscription-item', 'transcription']

/**
 * Find the download that already saved a post or is still saving it. The queue also compares the
 * save options of a post, which a paste cannot choose, so it would download the same files again.
 */
export const findSavedPost = <
  Row extends {
    readonly url?: string
    readonly status: string
    readonly type?: string
    readonly taskKind?: string
    readonly failedCount?: number
  }
>(
  records: Iterable<Row>,
  url: string,
  type: string
): Row | undefined =>
  findSavedMedia(
    Array.from(records).filter(
      (row) =>
        row.type === type &&
        row.taskKind !== undefined &&
        !formatKinds.includes(row.taskKind) &&
        (row.failedCount ?? 0) === 0
    ),
    url,
    type
  )

/** Find the download that already holds a link. A failed one has no file to offer. */
export const findSavedMedia = <
  Row extends { readonly url?: string; readonly status: string; readonly type?: string }
>(
  records: Iterable<Row>,
  url: string,
  type: string
): Row | undefined => {
  const rank = (row: Row) => (row.type === type ? 2 : 0) + (row.status === 'completed' ? 1 : 0)
  return Array.from(records)
    .filter(
      (row) => row.status !== 'error' && row.status !== 'cancelled' && sameMediaLink(row.url, url)
    )
    .sort((first, second) => rank(second) - rank(first))[0]
}
