import { normalizeFacebookGalleryUrl } from '@vidbee/downloader-core/facebook-gallery'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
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

/** Add or remove links in bounded requests. */
export const linkMedia = async (
  partyIds: readonly string[],
  taskIds: readonly string[],
  linked: boolean
): Promise<LinkResult> => {
  const client = await partyClient()
  const total = { linked: 0, waiting: 0, missing: 0, already: [] as LinkResult['already'] }
  for (const batch of A.chunksOf(taskIds, LINK_BATCH)) {
    const result = await client['Parties.LinkMedia']({ partyIds, taskIds: batch, linked })
    total.linked += result.linked
    total.waiting += result.waiting
    total.missing += result.missing
    total.already = [...total.already, ...result.already]
  }
  return total
}

/** Undo one link action. Links that a party had before it stay. */
export const undoLink = async (
  partyIds: readonly string[],
  taskIds: readonly string[],
  already: LinkResult['already']
): Promise<void> => {
  if (already.length === 0) {
    await linkMedia(partyIds, taskIds, false)
    return
  }
  for (const partyId of partyIds) {
    const kept = HashSet.fromIterable(
      already.flatMap((link) => (link.partyId === partyId ? link.taskIds : []))
    )
    const added = taskIds.filter((id) => !HashSet.has(kept, id))
    if (added.length > 0) {
      await linkMedia([partyId], added, false)
    }
  }
}

/** Whether an action added a link, so Undo has something to remove. */
export const hasNewLinks = (partyIds: readonly string[], result: LinkResult): boolean =>
  result.already.reduce((sum, link) => sum + link.taskIds.length, 0) <
  partyIds.length * (result.linked + result.waiting)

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
