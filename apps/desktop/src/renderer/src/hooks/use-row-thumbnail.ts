import { useCallback, useState } from 'react'
import {
  isExpiredThumbnail,
  type LocalPosterRowFacts,
  selectLocalPosterInput
} from '../lib/local-poster-input'
import { useLocalPoster } from './use-local-poster'

/** Links that failed in this window. Scrolling a row back into view must not ask the site again. */
const failedLinks = new Set<string>()

/**
 * Picture for a history row. Social sites sign their thumbnail links for a limited time, so a link
 * from an older profile map no longer loads. The saved file then supplies the picture.
 */
export const useRowThumbnail = (
  row: LocalPosterRowFacts
): { src: string | undefined; onError: () => void } => {
  const [, showFallback] = useState<string>()
  // Only an absent link counts as none. A malformed one still reaches the error boundary.
  const remote = row.thumbnail === '' ? undefined : (row.thumbnail ?? undefined)
  const saved = selectLocalPosterInput({ ...row, thumbnail: null })
  // Wait for the file check before asking the site for an expired link.
  const skipRemote =
    remote !== undefined &&
    (saved !== null || row.existingFilePath === undefined) &&
    (failedLinks.has(remote) || isExpiredThumbnail({ url: remote, now: Date.now() }))
  const thumbnail = skipRemote ? undefined : remote
  const poster = useLocalPoster(thumbnail === undefined ? saved : null)
  const onError = useCallback(() => {
    if (thumbnail) {
      failedLinks.add(thumbnail)
      showFallback(thumbnail)
    }
  }, [thumbnail])
  return { src: thumbnail ?? poster, onError }
}
