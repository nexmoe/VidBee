import type { DownloadOptions, VideoInfo } from '../types'

type VideoInfoDownloadMetadata = Pick<
  DownloadOptions,
  'title' | 'thumbnail' | 'description' | 'channel' | 'uploader' | 'viewCount' | 'duration'
>

/** Builds the metadata fields that should survive a download task projection. */
export const buildVideoInfoDownloadMetadata = (
  videoInfo: VideoInfo | null | undefined
): VideoInfoDownloadMetadata => {
  if (!videoInfo) {
    return {}
  }

  return {
    title: videoInfo.title,
    thumbnail: videoInfo.thumbnail,
    description: videoInfo.description,
    channel: videoInfo.extractor_key,
    uploader: videoInfo.uploader ?? videoInfo.extractor_key,
    viewCount: videoInfo.view_count,
    duration: videoInfo.duration
  }
}
