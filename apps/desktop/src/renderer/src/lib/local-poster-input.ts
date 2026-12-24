import {
  isExpiredThumbnail as isExpired,
  selectLocalPosterInput as selectPoster
} from './LocalFiles.model'

export type { LocalPosterInput, LocalPosterRowFacts } from './LocalFiles.model'

export const selectLocalPosterInput = selectPoster
export const isExpiredThumbnail = isExpired
