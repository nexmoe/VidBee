import * as A from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import * as S from 'effect/Schema'
import {
  type AddLinksResult,
  type LinkResult,
  MediaAddress
} from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'

/** One request accepts at most this many downloads. */
const LINK_BATCH = 500
/** One request accepts at most this many parties. */
export const LINK_PARTY_LIMIT = 20
/** How long Undo stays on screen after media was linked, in milliseconds. */
export const UNDO_DURATION = 10_000

/** One request accepts at most this many pasted links. */
const PASTE_BATCH = 50
/** A single address that is too long would fail the whole request. */
const isMediaAddress = S.is(MediaAddress)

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

/** What pasted links did. Only a new download in `started` or `unlinked` may be cancelled. */
export interface PasteOutcome {
  /** New downloads that the party now has. */
  readonly started: readonly string[]
  /** New downloads that could not be linked to the party. */
  readonly unlinked: readonly string[]
  readonly link: LinkOutcome
  readonly skipped: AddLinksResult['skipped']
}

const failed = (url: string): AddLinksResult['skipped'][number] => ({
  url,
  reason: 'failed',
  message: null
})

/**
 * Download pasted links for a party in bounded requests. A failure stops the rest, and the outcome
 * still names everything that the earlier links did.
 */
export const addMediaLinks = async (
  partyId: string,
  urls: readonly string[]
): Promise<PasteOutcome> => {
  const batches = A.chunksOf(urls.filter(isMediaAddress), PASTE_BATCH)
  let total: PasteOutcome = {
    started: [],
    unlinked: [],
    link: { linked: 0, waiting: 0, missing: 0, already: [], restored: [], taskIds: [] },
    skipped: urls.filter((url) => !isMediaAddress(url)).map(failed)
  }
  try {
    const client = await partyClient()
    for (const [index, batch] of batches.entries()) {
      const result = await client['Parties.AddLinks']({ partyId, urls: batch })
      const { link, started, unlinked } = result
      const refused = HashSet.fromIterable(unlinked?.taskIds ?? [])
      const has = (id: string) => !HashSet.has(refused, id)
      total = {
        started: [...total.started, ...started.filter(has)],
        unlinked: started.filter((id) => !has(id)),
        link: {
          linked: total.link.linked + link.linked,
          waiting: total.link.waiting + link.waiting,
          missing: total.link.missing + link.missing,
          already: [...total.link.already, ...link.already],
          restored: [...total.link.restored, ...link.restored],
          taskIds: [...total.link.taskIds, ...[...started, ...result.existing].filter(has)]
        },
        skipped: [...total.skipped, ...result.skipped]
      }
      if (unlinked) {
        const rest = batches.slice(index + 1).flat()
        return {
          ...total,
          link: { ...total.link, failure: { reason: unlinked } },
          skipped: [...total.skipped, ...rest.map(failed)]
        }
      }
    }
    return total
  } catch (reason) {
    return { ...total, link: { ...total.link, failure: { reason } } }
  }
}
