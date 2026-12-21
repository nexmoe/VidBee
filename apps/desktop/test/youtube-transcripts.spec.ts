import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queueYouTubeTranscripts } from '../src/main/lib/legacy/youtube-transcripts'

const host = vi.hoisted(() => ({
  profile: null as unknown,
  added: [] as Array<{ id: string; input: Record<string, unknown> }>,
  duplicates: new Set<string>()
}))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: { getAll: () => ({ subtitleLanguages: ['en'], language: 'en' }) }
}))
vi.mock('../src/main/lib/social-profile-manager', () => ({
  getSocialProfileManager: () => ({ get: () => host.profile })
}))
vi.mock('../src/main/lib/task-queue-host', () => ({
  startDesktopTaskQueue: async () => undefined,
  getDesktopTaskQueue: () => ({
    findDuplicateDownload: (input: { url: string }) => host.duplicates.has(input.url),
    add: async (task: { id: string; input: Record<string, unknown> }) => {
      host.added.push(task)
      return { id: task.id }
    }
  })
}))

const video = (id: string, title = `Video ${id}`) => ({
  id,
  url: `https://www.youtube.com/watch?v=${id}`,
  title,
  author: 'channel',
  images: 0,
  videos: 1
})

const channel = (platform = 'youtube', items = [video('jNQXAC9IVRw'), video('dQw4w9WgXcQ')]) => ({
  platform,
  owner: 'channel',
  profileUrl: 'https://www.youtube.com/@channel',
  categories: { videos: { items } }
})

describe('queueYouTubeTranscripts', () => {
  beforeEach(() => {
    host.profile = channel()
    host.added = []
    host.duplicates = new Set()
  })

  it('queues one subtitles-only task per selected video', async () => {
    const result = await queueYouTubeTranscripts(
      'https://www.youtube.com/@channel',
      'videos',
      ['jNQXAC9IVRw'],
      '/media/captions'
    )
    expect(result).toEqual({ count: 1 })
    expect(host.added.map((task) => task.input)).toEqual([
      {
        url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
        kind: 'subtitles',
        title: 'Video jNQXAC9IVRw',
        options: {
          format: 'srt',
          origin: 'manual',
          customDownloadPath: '/media/captions',
          languages: ['en']
        }
      }
    ])
  })

  it('skips videos whose captions are already queued', async () => {
    host.duplicates.add('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    const result = await queueYouTubeTranscripts('https://www.youtube.com/@channel', 'videos', [
      'jNQXAC9IVRw',
      'dQw4w9WgXcQ'
    ])
    expect(result).toEqual({ count: 1 })
    expect(host.added.map((task) => task.input.url)).toEqual([
      'https://www.youtube.com/watch?v=jNQXAC9IVRw'
    ])
  })

  it('rejects other platforms, stale selections and non-video URLs without queueing', async () => {
    host.profile = channel('instagram')
    await expect(queueYouTubeTranscripts('x', 'videos', ['jNQXAC9IVRw'])).rejects.toThrow(
      'mapped YouTube channels'
    )
    host.profile = channel()
    await expect(queueYouTubeTranscripts('x', 'videos', ['missing'])).rejects.toThrow(
      'no longer in the saved profile map'
    )
    host.profile = channel('youtube', [
      { ...video('jNQXAC9IVRw'), url: 'https://www.youtube.com/@channel' }
    ])
    await expect(queueYouTubeTranscripts('x', 'videos', ['jNQXAC9IVRw'])).rejects.toThrow(
      'invalid post URL'
    )
    expect(host.added).toEqual([])
  })
})
