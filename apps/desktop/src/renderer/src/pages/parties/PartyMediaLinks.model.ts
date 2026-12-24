import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import { resolveCollectionProfile } from '@vidbee/ui/lib/url-kind'
import * as A from 'effect/Array'
import type { LinkResult } from '../../../../shared/Parties.model'
import { parsePartyPost } from '../../../../shared/PartySourceUrls.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { partyProfileLink } from './PartyShortcuts.model'

/** One request accepts at most this many downloads. */
const LINK_BATCH = 500
/** One request accepts at most this many parties. */
export const LINK_PARTY_LIMIT = 20

export type PastedLink =
  | { readonly kind: 'profile'; readonly url: string }
  | { readonly kind: 'media'; readonly url: string }
  | { readonly kind: 'collection'; readonly url: string }

/** A video opened from a playlist or mix still names one video. Keep only that video. */
const singleVideoUrl = (value: string): string => {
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
  const url = singleVideoUrl(value.trim())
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
  const left = parsePartyPost(singleVideoUrl(first))
  const right = parsePartyPost(singleVideoUrl(second))
  if (left && right) {
    return left.site === right.site && left.post === right.post
  }
  return singleVideoUrl(first) === singleVideoUrl(second)
}

/** Add or remove links in bounded requests. */
export const linkMedia = async (
  partyIds: readonly string[],
  taskIds: readonly string[],
  linked: boolean
): Promise<LinkResult> => {
  const client = await partyClient()
  const total = { linked: 0, waiting: 0, missing: 0 }
  for (const batch of A.chunksOf(taskIds, LINK_BATCH)) {
    const result = await client['Parties.LinkMedia']({ partyIds, taskIds: batch, linked })
    total.linked += result.linked
    total.waiting += result.waiting
    total.missing += result.missing
  }
  return total
}
