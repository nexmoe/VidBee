import { randomUUID } from 'node:crypto'
import { resolveSubtitleLanguages } from '@vidbee/downloader-core/subtitle-languages'
import { normalizeYouTubeUrl } from '@vidbee/downloader-core/youtube'
import { settingsManager } from '../../settings.compatibility'
import { getSocialProfileManager } from '../social-profile-manager'
import { getDesktopTaskQueue, startDesktopTaskQueue } from '../task-queue-host'

/**
 * Queue subtitles-only tasks for videos picked in a mapped YouTube channel.
 *
 * A subtitles task asks yt-dlp for YouTube's captions and falls back to
 * TubeAlfred, so a transcript arrives without downloading the video. A video
 * already queued for its captions is left alone.
 *
 * @returns How many tasks were newly queued.
 */
export async function queueYouTubeTranscripts(
  profileUrl: string,
  category: string,
  ids: string[],
  destination?: string
): Promise<{ count: number }> {
  const profile = getSocialProfileManager().get(profileUrl)
  if (profile.platform !== 'youtube') {
    throw new Error('Transcript-only queueing is for mapped YouTube channels.')
  }
  const items = profile.categories[category]?.items.filter((item) => ids.includes(item.id)) ?? []
  if (items.length !== new Set(ids).size) {
    throw new Error('Some selected posts are no longer in the saved profile map.')
  }
  const videos = items.map((item) => ({ item, video: normalizeYouTubeUrl(item.url) }))
  if (videos.some(({ video }) => video?.kind !== 'video')) {
    throw new Error('Saved profile contains an invalid post URL.')
  }
  const settings = settingsManager.getAll()
  const languages = resolveSubtitleLanguages(settings.subtitleLanguages, settings.language)
  await startDesktopTaskQueue()
  const queue = getDesktopTaskQueue()
  let count = 0
  for (const { item } of videos) {
    const prepared = {
      url: item.url,
      kind: 'subtitles' as const,
      title: item.title,
      options: {
        format: 'srt',
        origin: 'manual' as const,
        customDownloadPath: destination,
        languages
      }
    }
    if (queue.findDuplicateDownload(prepared)) {
      continue
    }
    const id = randomUUID()
    const admitted = await queue.add({ id, input: prepared })
    if (admitted.id === id) {
      count += 1
    }
  }
  return { count }
}
