import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'

/**
 * What a finished map hands to the downloader. Only a map that ran to its end
 * counts: a stopped, failed or signed-out map queues nothing, so the person who
 * stopped it is not surprised by downloads.
 */

/**
 * The category to download, or null when the map did not finish or found nothing new.
 * A request that was cancelled before it ran resolves with the map saved earlier, so
 * the category must have been mapped at or after `since`, when the request was made.
 */
export const instagramAutoDownload = (
  inspection: InstagramProfileInspection,
  category: InstagramProfileCategory,
  since: number
): { inspectionId: string; categories: InstagramProfileCategory[] } | null => {
  const mapped = inspection.categories.find((entry) => entry.category === category)
  if (
    mapped?.state !== 'ready' ||
    (mapped.mappedAt ?? 0) < since ||
    !mapped.items?.some((item) => !item.downloaded)
  ) {
    return null
  }
  return { inspectionId: inspection.inspectionId, categories: [category] }
}

/**
 * The posts of a finished category that are not saved or downloading yet. The task
 * queue does not match gallery posts against earlier downloads, so `known` carries
 * the post URLs the download list already holds.
 */
export const socialAutoDownloadIds = (
  profile: SocialMappedProfile,
  category: string,
  known: Pick<ReadonlySet<string>, 'has'>
): string[] => {
  const mapped = profile.categories[category]
  return mapped?.state === 'complete'
    ? mapped.items
        .filter((item) => !(item.downloaded || known.has(item.url)))
        .map((item) => item.id)
    : []
}

/** A download request accepts at most this many items. */
export const BROWSER_DOWNLOAD_BATCH = 10_000

/** Splits ids into requests the download procedure accepts. */
export const downloadBatches = (ids: readonly string[]): string[][] => {
  const batches: string[][] = []
  for (let start = 0; start < ids.length; start += BROWSER_DOWNLOAD_BATCH) {
    batches.push(ids.slice(start, start + BROWSER_DOWNLOAD_BATCH))
  }
  return batches
}

/** Unlocked media of a finished browser-profile map that is not saved yet. */
export const browserAutoDownloadIds = (profile: OnlyFansProfile): string[] =>
  profile.state === 'complete'
    ? profile.items
        .filter((item) => item.state === 'available' && !item.downloaded)
        .map((item) => item.id)
    : []
