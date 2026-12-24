import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { useCallback, useState } from 'react'
import {
  isExpiredThumbnail,
  type LocalPosterRowFacts,
  selectLocalPosterInput
} from '../lib/local-poster-input'
import { useLocalPoster } from './use-local-poster'

/** The network may only have been away for a moment, so a failed link gets another chance. */
const RETRY_FAILED_LINK_MS = 5 * 60_000

/** When each link last failed. Scrolling a row back into view must not ask the site every time. */
const failedLinks = MutableHashMap.empty<string, number>()

const failedRecently = (link: string, now: number): boolean =>
  Option.exists(MutableHashMap.get(failedLinks, link), (at) => now - at < RETRY_FAILED_LINK_MS)

/**
 * Picture for a history row. Social sites sign their thumbnail links for a limited time, so a link
 * from an older profile map no longer loads. The saved file then supplies the picture. When the
 * file has none to give, the link is still tried: main may hold a copy from when it worked.
 */
export const useRowThumbnail = (
  row: LocalPosterRowFacts
): { src: string | undefined; onError: () => void } => {
  const [, showFallback] = useState<string>()
  // Only an absent link counts as none. A malformed one still reaches the error boundary.
  const remote = row.thumbnail === '' ? undefined : (row.thumbnail ?? undefined)
  const saved = selectLocalPosterInput({ ...row, thumbnail: null })
  const now = Date.now()
  // An undefined path means the file check is still running.
  const preferSaved =
    remote === undefined ||
    ((saved !== null || row.existingFilePath === undefined) &&
      (failedRecently(remote, now) || isExpiredThumbnail({ url: remote, now })))
  const poster = useLocalPoster(preferSaved ? saved : null)
  const src = preferSaved ? (poster === null ? remote : poster) : remote
  const onError = useCallback(() => {
    if (remote !== undefined && src === remote) {
      MutableHashMap.set(failedLinks, remote, Date.now())
      showFallback(remote)
    }
  }, [remote, src])
  return { src, onError }
}
