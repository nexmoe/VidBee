import { atom, getDefaultStore } from 'jotai'
import {
  type DownloadNotice,
  dismissNotice,
  hasOpenNotice,
  indexFailures,
  type NoticeDismissals,
  parseDismissals,
  printDismissals
} from '../lib/DownloadNotices.model'
import { type SavedProfiles, savedProfileGroupOf } from '../lib/download-list-rows'
import { downloadsArrayAtom } from './downloads'

const DISMISSED_STORAGE_KEY = 'vidbee.downloadNotices.dismissed'

const readDismissals = (): NoticeDismissals => {
  try {
    return parseDismissals(globalThis.localStorage?.getItem(DISMISSED_STORAGE_KEY) ?? null)
  } catch {
    return {}
  }
}

const saveDismissals = (dismissed: NoticeDismissals): void => {
  try {
    globalThis.localStorage?.setItem(DISMISSED_STORAGE_KEY, printDismissals(dismissed))
  } catch {
    // Without storage the choice still holds until VidBeep closes.
  }
}

const dismissedAtom = atom(readDismissals())

export const noticeDismissalsAtom = atom((get) => get(dismissedAtom))

/** Home reads the saved profiles when it opens. Their headers join posts from several batches. */
export const savedProfilesAtom = atom<SavedProfiles>({})

/** Every cause of failure that a group in the download list shares. */
export const failureIndexAtom = atom((get) => {
  const saved = get(savedProfilesAtom)
  return indexFailures({
    records: get(downloadsArrayAtom),
    savedHeader: (record) => savedProfileGroupOf(record, saved)?.id ?? null
  })
})

/** Hide a notice until its cause makes another download fail. */
export const dismissNoticeAtom = atom(null, (get, set, notice: DownloadNotice) => {
  const next = dismissNotice({
    dismissed: get(dismissedAtom),
    index: get(failureIndexAtom),
    notice
  })
  set(dismissedAtom, next)
  saveDismissals(next)
})

/** Downloads that could not start by themselves after a map. `id` is the map, `owner` its profile. */
export interface StartFailure {
  id: string
  message: string
  owner: string
}

/** Several kinds of media of one profile that did not start for the same reason. */
export interface StartFailureGroup {
  ids: readonly string[]
  message: string
  owner: string
}

const startFailuresAtom = atom<readonly StartFailure[]>([])

/** One notice for all failures that would read the same. */
export const startFailureGroupsAtom = atom((get) => {
  const groups: StartFailureGroup[] = []
  for (const { id, message, owner } of get(startFailuresAtom)) {
    const index = groups.findIndex((group) => group.owner === owner && group.message === message)
    if (index < 0) {
      groups.push({ ids: [id], message, owner })
    } else {
      groups[index] = { ids: [...groups[index].ids, id], message, owner }
    }
  }
  return groups
})

/** Show on Home that the downloads of a map did not start. */
export const reportStartFailure = (failure: StartFailure): void => {
  getDefaultStore().set(startFailuresAtom, (current) => [
    ...current.filter((entry) => entry.id !== failure.id),
    failure
  ])
}

/** Remove the notice of these maps, because it was dismissed or their downloads started. */
export const clearStartFailures = (ids: readonly string[]): void => {
  getDefaultStore().set(startFailuresAtom, (current) =>
    current.some((entry) => ids.includes(entry.id))
      ? current.filter((entry) => !ids.includes(entry.id))
      : current
  )
}

// Failures from before this start were already in the list, so they are not news.
const seenUntilAtom = atom(Date.now())

/** Home is open, so every failure in its list up to this time has been seen. */
export const markFailuresSeenAtom = atom(null, (_get, set, until: number) => {
  set(seenUntilAtom, (current) => Math.max(current, until))
})

/** Whether Home has a notice that is still open, or a failure that nobody has seen. */
export const homeAttentionAtom = atom((get) => {
  const index = get(failureIndexAtom)
  return (
    get(startFailuresAtom).length > 0 ||
    index.latestSingle > get(seenUntilAtom) ||
    hasOpenNotice({ dismissed: get(dismissedAtom), index })
  )
})
