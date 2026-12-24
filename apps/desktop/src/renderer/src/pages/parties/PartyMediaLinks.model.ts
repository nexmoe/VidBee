import * as A from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import type { AddLinksResult, LinkResult } from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'

/** One request accepts at most this many downloads. */
const LINK_BATCH = 500
/** One request accepts at most this many parties. */
export const LINK_PARTY_LIMIT = 20

/** One request accepts at most this many pasted links, each of a bounded length. */
const PASTE_BATCH = 50
const PASTE_LENGTH = 2048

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

/**
 * Download pasted links for a party in bounded requests. A request that fails stops the rest and
 * is returned with everything that the requests before it did.
 */
export const addMediaLinks = async (
  partyId: string,
  urls: readonly string[]
): Promise<AddLinksResult & { readonly error?: unknown }> => {
  const oversized = urls.filter((url) => url.length > PASTE_LENGTH)
  const accepted = urls.filter((url) => url.length <= PASTE_LENGTH)
  let total: AddLinksResult = {
    started: [],
    existing: [],
    link: { linked: 0, waiting: 0, missing: 0, already: [] },
    skipped: oversized.map((url) => ({ url, reason: 'failed', message: null }))
  }
  try {
    const client = await partyClient()
    for (const batch of A.chunksOf(accepted, PASTE_BATCH)) {
      const { started, existing, link, skipped } = await client['Parties.AddLinks']({
        partyId,
        urls: batch
      })
      total = {
        started: [...total.started, ...started],
        existing: [...total.existing, ...existing],
        link: {
          linked: total.link.linked + link.linked,
          waiting: total.link.waiting + link.waiting,
          missing: total.link.missing + link.missing,
          already: [...total.link.already, ...link.already]
        },
        skipped: [...total.skipped, ...skipped]
      }
    }
    return total
  } catch (error) {
    return { ...total, error }
  }
}
