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

/** Every cause of failure that a group in the download list shares. */
export const failureIndexAtom = atom((get) => indexFailures(get(downloadsArrayAtom)))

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

/** Downloads that could not start by themselves after a map. */
export interface StartFailure {
  message: string
  owner: string
}

export const startFailuresAtom = atom<readonly StartFailure[]>([])

/** Show on Home that the downloads of a mapped profile did not start. */
export const reportStartFailure = (failure: StartFailure): void => {
  getDefaultStore().set(startFailuresAtom, (current) => [
    ...current.filter((entry) => entry.owner !== failure.owner),
    failure
  ])
}

/** Remove the notice of a profile, because it was dismissed or its downloads started. */
export const clearStartFailure = (owner: string): void => {
  getDefaultStore().set(startFailuresAtom, (current) =>
    current.some((entry) => entry.owner === owner)
      ? current.filter((entry) => entry.owner !== owner)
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
