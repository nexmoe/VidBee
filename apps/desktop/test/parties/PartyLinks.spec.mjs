import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import { classifyPastedLink, makePartyLinks } from '../../src/main/lib/legacy/PartyLinks.driver.js'

const mocks = vi.hoisted(() => ({ generalFolder: Symbol('general folder'), error: vi.fn() }))
vi.mock('../../src/main/lib/download-facade', () => ({ generalFolder: mocks.generalFolder }))
vi.mock('../../src/main/utils/logger', () => ({
  scopedLoggers: { download: { error: mocks.error } }
}))

const talk = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const post = 'https://www.instagram.com/p/StageSet/'
const settings = {
  downloadPath: '/fixture/general',
  oneClickDownloadType: 'video',
  oneClickContainer: 'mp4',
  oneClickQuality: 'best'
}

const fixture = async (check, saved) => {
  const root = mkdtempSync(join(tmpdir(), 'party-links-'))
  if (saved) {
    writeFileSync(join(root, 'party-destinations.json'), JSON.stringify(saved))
  }
  const engine = {
    resolveUrl: vi.fn(async (url) => url),
    startDownload: vi.fn(() => true),
    findExistingDownload: vi.fn(),
    startPlaylistDownload: vi.fn(),
    group: vi.fn()
  }
  const links = makePartyLinks(root, () => settings, engine)
  try {
    await check({
      engine,
      add: (...urls) => Effect.runPromise(links.add({ partyId: 'band', urls }))
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
    mocks.error.mockReset()
  }
}

it('separates single media from profiles and collections', () => {
  const kinds = {
    [talk]: 'media',
    [post]: 'media',
    'https://youtu.be/dQw4w9WgXcQ?list=RDdQw4w9WgXcQ': 'media',
    'https://x.com/northline/status/123': 'media',
    'https://www.instagram.com/northline/': 'profile',
    'https://www.youtube.com/playlist?list=PL123': 'collection',
    'https://www.reddit.com/r/music/': 'collection',
    'https://vk.com/photo1_2': 'media',
    'https://vk.ru/video-1_2': 'media',
    'https://vk.com/clip1_2': 'media',
    'https://vk.ru/northline': 'profile',
    'https://example.test/clip.mp4': 'media'
  }
  for (const [url, kind] of Object.entries(kinds)) {
    expect(classifyPastedLink(url).kind, url).toBe(kind)
  }
  expect(classifyPastedLink(`${talk}&list=RDx&index=2&start_radio=1`)).toEqual({
    kind: 'media',
    url: talk
  })
  expect(classifyPastedLink('https://www.facebook.com/photo/?fbid=123&set=a.456')).toEqual({
    kind: 'media',
    url: 'https://www.facebook.com/photo/?fbid=123'
  })
})

it('starts each link with the one-click settings in the folder of its party', () =>
  fixture(
    async ({ add, engine }) => {
      const result = await add(` ${talk}&list=RDx `, post)
      const { calls } = engine.startDownload.mock
      expect(result).toEqual({ started: calls.map(([id]) => id), existing: [], skipped: [] })
      expect(new Set(result.started).size).toBe(2)
      expect(calls.map(([, { url }]) => url)).toEqual([talk, post])
      expect(calls[0][1]).toMatchObject({ type: 'video', containerFormat: 'mp4' })
      expect(calls[0][1].format).toBeTruthy()
      expect(calls[0][1][mocks.generalFolder]).toBe('/fixture/band')
      // An explicit path would beat the folder of a linked account and drop the site's subfolders.
      expect(calls[0][1]).not.toHaveProperty('customDownloadPath')
    },
    { 'party:band': '/fixture/band', 'party:other': '/fixture/other' }
  ))

it('leaves the general folder in charge of a party without its own', () =>
  fixture(async ({ add, engine }) => {
    await add(post)
    expect(Object.getOwnPropertySymbols(engine.startDownload.mock.calls[0][1])).toEqual([])
  }))

it('downloads a VK item opened from a list as one item and keeps its list key', () =>
  fixture(async ({ add, engine }) => {
    // yt-dlp sends the list key to VK. Some videos open only with it.
    const urls = [
      'https://vk.com/video-1_2?list=ln-abc123',
      'https://vk.com/photo-1_2?list=album-1_3'
    ]
    await add(...urls)
    expect(engine.startDownload.mock.calls.map(([, { url }]) => url)).toEqual(urls)
    expect(engine.startPlaylistDownload).not.toHaveBeenCalled()
  }))

it('returns the download that already holds a link', () =>
  fixture(async ({ add, engine }) => {
    engine.startDownload.mockReturnValue(false)
    engine.findExistingDownload.mockReturnValueOnce('old')
    expect(await add(post)).toEqual({ started: [], existing: ['old'], skipped: [] })
    expect(engine.findExistingDownload.mock.calls[0][0].url).toBe(post)
    expect((await add(post)).skipped).toEqual([
      { url: post, reason: 'failed', message: 'No media was found at this link.' }
    ])
  }))

it('separates new files of one post from files that were already under way', () =>
  fixture(
    async ({ add, engine }) => {
      engine.startPlaylistDownload.mockResolvedValue({
        groupId: 'fresh-group',
        entries: [{ downloadId: 'fresh' }, { downloadId: 'running' }]
      })
      engine.group.mockImplementation((id) => (id === 'fresh' ? 'fresh-group' : 'older-group'))
      expect(await add('https://onlyfans.com/123/northline')).toEqual({
        started: ['fresh'],
        existing: ['running'],
        skipped: []
      })
      expect(engine.startPlaylistDownload.mock.calls[0][0][mocks.generalFolder]).toBe(
        '/fixture/band'
      )
    },
    { 'party:band': '/fixture/band' }
  ))

it('never starts a profile or a collection, also behind a short link', () =>
  fixture(async ({ add, engine }) => {
    const profile = 'https://www.instagram.com/northline/'
    const playlist = 'https://www.youtube.com/playlist?list=PL123'
    engine.resolveUrl.mockImplementation(async (url) =>
      url === 'https://short.test/a' ? profile : url
    )
    expect(await add('https://short.test/a', playlist)).toEqual({
      started: [],
      existing: [],
      skipped: [
        { url: profile, reason: 'profile', message: null },
        { url: playlist, reason: 'collection', message: null }
      ]
    })
    expect(engine.startDownload).not.toHaveBeenCalled()
  }))

it('continues after a failed link and passes on only a plain reason', () =>
  fixture(async ({ add, engine }) => {
    engine.startDownload
      .mockImplementationOnce(() => {
        throw new Error('The queue is full.')
      })
      .mockImplementationOnce(() => {
        throw new Error('EACCES: /home/rei/.config/cookies.txt')
      })
    const result = await add(talk, post, 'https://x.com/northline/status/123')
    expect(result.started).toHaveLength(1)
    expect(result.skipped).toEqual([
      { url: talk, reason: 'failed', message: 'The queue is full.' },
      { url: post, reason: 'failed', message: null }
    ])
    expect(mocks.error).toHaveBeenCalledTimes(2)
  }))
