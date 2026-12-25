import * as A from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import type {
  AccountDraft,
  AccountPreview,
  Association,
  Profile
} from '../../../../shared/Parties.model'

export const isLiveProfile = (profile: Profile) => profile.standing === 'live'

export const partyAccountBatchLimit = 100

export const accountDraftUrls = (input: string): string[] =>
  A.dedupe(input.split(/\s+/u).filter(Boolean))

export const canPreviewAccountUrls = (urls: readonly string[]): boolean =>
  urls.length > 0 &&
  urls.length <= partyAccountBatchLimit &&
  urls.every((url) => url.length <= 2048)

/** Link never grants authority to replace another party's claim. */
export function canApplyAccountPreview(
  draft: AccountDraft,
  preview: AccountPreview,
  revision: number
): boolean {
  return (
    // A preview can be newer than the last status poll in this window.
    preview.revision >= revision &&
    preview.token !== null &&
    (draft.action !== 'link' ||
      preview.rows.every(
        (row) =>
          (row.owner === null || row.owner.id === draft.partyId) &&
          (row.state === 'unclaimed' ||
            row.state === 'duplicate' ||
            (row.state === 'claimed' && row.owner !== null))
      ))
  )
}

export const selectedSourceVersions = (
  rows: readonly Association[],
  selected: HashSet.HashSet<string>
) => rows.filter((row) => HashSet.has(selected, row.id)).map(({ id, version }) => ({ id, version }))
