import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { vi } from 'vitest'
import { startedFor } from '../../src/main/lib/legacy/DispatchFolders.driver.js'
import {
  classifyPastedLink,
  makePartyLinks,
  sameMediaLink
} from '../../src/main/lib/legacy/PartyLinks.driver.js'
import { endedStart, watchStarts } from '../../src/main/lib/legacy/StartOutcomes.driver.js'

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

const waiting = (count) => ({
  linked: 0,
  waiting: count,
  missing: 0,
  already: [],
  restored: []
})

const fixture = async (check, saved) => {
  const root = mkdtempSync(join(tmpdir(), 'party-links-'))
  if (saved) {
    writeFileSync(join(root, 'party-destinations.json'), JSON.stringify(saved))
  }
  const engine = {
    resolveUrl: vi.fn(async (url) => url),
    downloads: vi.fn(() => []),
    startDownload: vi.fn(() => true),
    findExistingDownload: vi.fn(),
    startPlaylistDownload: vi.fn(),
    endedStart: vi.fn(),
    group: vi.fn()
  }
  const link = vi.fn((ids) => Effect.succeed(waiting(ids.length)))
  const links = makePartyLinks(root, () => settings, engine)
  try {
    await check({
      engine,
      link,
      links,
      add: (...urls) => Effect.runPromise(links.add({ partyId: 'band', urls }, link))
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
  const list = 'list=PL123&index=2&start_radio=1'
  for (const path of ['watch?v=dQw4w9WgXcQ&', 'shorts/dQw4w9WgXcQ?', 'live/dQw4w9WgXcQ?']) {
    const url = `https://www.youtube.com/${path}${list}`
    const pasted = classifyPastedLink(url)
    expect(pasted.kind, url).toBe('media')
    expect(new URL(pasted.url).searchParams.has('list'), url).toBe(false)
    expect(sameMediaLink(url, talk), url).toBe(true)
  }
  // "videoseries" has as many characters as a video ID, but it names a playlist.
  expect(classifyPastedLink(`https://www.youtube.com/embed/videoseries?${list}`).kind).toBe(
    'collection'
  )
  expect(classifyPastedLink(`${talk}&list=RDx&index=2&start_radio=1`)).toEqual({
    kind: 'media',
    url: talk
  })
  expect(classifyPastedLink('https://www.facebook.com/photo/?fbid=123&set=a.456')).toEqual({
    kind: 'media',
    url: 'https://www.facebook.com/photo/?fbid=123'
  })
  expect(sameMediaLink(`${talk}&list=RDx`, talk)).toBe(true)
  expect(sameMediaLink(`${post}?igsh=abc`, post)).toBe(true)
  expect(sameMediaLink('https://m.vk.com/photo1_2', 'https://vk.ru/photo1_2')).toBe(true)
  const thread = 'https://www.reddit.com/r/music/comments/abc123/live_set/'
  expect(sameMediaLink(`${thread}?utm_source=share`, thread)).toBe(true)
  expect(sameMediaLink(thread.replace('abc123', 'abc124'), thread)).toBe(false)
  expect(sameMediaLink(undefined, post)).toBe(false)
  expect(sameMediaLink('https://www.instagram.com/p/Other/', post)).toBe(false)
})

it('starts each link with the one-click settings in the folder of its party', () =>
  fixture(
    async ({ add, engine }) => {
      const result = await add(` ${talk}&list=RDx `, post)
      const { calls } = engine.startDownload.mock
      expect(result).toEqual({
        started: calls.map(([id]) => id),
        existing: [],
        link: waiting(2),
        skipped: []
      })
      expect(new Set(result.started).size).toBe(2)
      expect(calls.map(([, { url }]) => url)).toEqual([talk, post])
      expect(calls[0][1]).toMatchObject({ type: 'video', containerFormat: 'mp4' })
      expect(calls[0][1].format).toBeTruthy()
      expect(calls[0][1][mocks.generalFolder]).toBe('/fixture/band')
      expect(calls[0][1][startedFor]).toBe('band')
      // An explicit path would beat the folder of a linked account and drop the site's subfolders.
      expect(calls[0][1]).not.toHaveProperty('customDownloadPath')
    },
    { 'party:band': '/fixture/band', 'party:other': '/fixture/other' }
  ))

it('leaves the general folder in charge of a party without its own, and names the party', () =>
  fixture(async ({ add, engine }) => {
    await add(post)
    const request = engine.startDownload.mock.calls[0][1]
    expect(mocks.generalFolder in request).toBe(false)
    // The party can get a folder while the download waits.
    expect(request[startedFor]).toBe('band')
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
    expect(await add(post)).toEqual({
      started: [],
      existing: ['old'],
      link: waiting(1),
      skipped: []
    })
    expect(engine.findExistingDownload.mock.calls[0][0].url).toBe(post)
    expect((await add(post)).skipped).toEqual([
      { url: post, reason: 'failed', message: 'No media was found at this link.' }
    ])
  }))

it('names the unlinked files that the links brought back', () =>
  fixture(async ({ add, link }) => {
    const files = ['first', 'second'].map((itemId) => ({ partyId: 'band', itemId, version: 2 }))
    for (const file of files) {
      link.mockReturnValueOnce(Effect.succeed({ ...waiting(0), linked: 1, restored: [file] }))
    }
    expect((await add(talk, post)).link).toEqual({ ...waiting(0), linked: 2, restored: files })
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
        link: waiting(2),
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
      link: waiting(0),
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

it('refuses everything that is not an ordinary web address', () =>
  fixture(async ({ add, engine }) => {
    const refused = [
      '--exec=touch /tmp/owned',
      '--config-locations=/fixture/options',
      'file:///etc/passwd',
      'ytsearch5:cats',
      '/etc/hosts',
      'not a link'
    ]
    const result = await add(...refused, post)
    expect(result.started).toHaveLength(1)
    expect(result.skipped.map(({ url, reason }) => [url, reason])).toEqual(
      refused.map((url) => [url, 'failed'])
    )
    expect(result.skipped.every(({ message }) => message)).toBe(true)
    expect(engine.resolveUrl.mock.calls).toEqual([[post]])
    expect(engine.startDownload).toHaveBeenCalledOnce()
    // A short link can lead anywhere.
    engine.resolveUrl.mockResolvedValue('file:///etc/passwd')
    expect((await add('https://short.test/a')).skipped).toMatchObject([
      { url: 'https://short.test/a', reason: 'failed' }
    ])
    expect(engine.startDownload).toHaveBeenCalledOnce()
  }))

it('links what it started when the request is cancelled, and starts nothing more', () =>
  fixture(async ({ engine, link, links }) => {
    const second = Promise.withResolvers()
    const linking = Promise.withResolvers()
    const release = Promise.withResolvers()
    engine.resolveUrl.mockImplementation((url) => (url === post ? second.promise : url))
    link.mockImplementation((ids) =>
      Effect.promise(async () => {
        linking.resolve()
        await release.promise
        return waiting(ids.length)
      })
    )
    // Cancelled while the first download is being linked.
    const first = Effect.runFork(links.add({ partyId: 'band', urls: [talk, post] }, link))
    await linking.promise
    const stopped = Effect.runPromise(Fiber.interrupt(first))
    release.resolve()
    await stopped
    expect(engine.startDownload).toHaveBeenCalledOnce()
    expect(link).toHaveBeenCalledExactlyOnceWith([engine.startDownload.mock.calls[0][0]])
    // Cancelled while the second address is being read.
    link.mockClear()
    link.mockImplementation((ids) => Effect.succeed(waiting(ids.length)))
    engine.startDownload.mockClear()
    const next = Effect.runFork(links.add({ partyId: 'band', urls: [talk, post] }, link))
    await vi.waitFor(() => expect(engine.resolveUrl).toHaveBeenLastCalledWith(post))
    await Effect.runPromise(Fiber.interrupt(next))
    second.resolve(post)
    await second.promise
    expect(engine.startDownload).toHaveBeenCalledOnce()
    expect(link).toHaveBeenCalledOnce()
  }))

it('still returns the ids of downloads that could not be linked, and starts no others', () =>
  fixture(async ({ add, engine, link }) => {
    const other = 'https://x.com/northline/status/123'
    link
      .mockReturnValueOnce(Effect.succeed(waiting(1)))
      .mockReturnValueOnce(Effect.fail({ code: 'cleanup' }))
    const result = await add(talk, post, other)
    expect(result.started).toEqual(engine.startDownload.mock.calls.map(([id]) => id))
    expect(result.started).toHaveLength(2)
    expect(result.link).toEqual(waiting(1))
    expect(result.unlinked).toEqual({ code: 'cleanup', taskIds: [result.started[1]] })
    expect(result.skipped.map(({ url, reason }) => [url, reason])).toEqual([[other, 'failed']])
  }))

it('counts a download once when two addresses lead to it', () =>
  fixture(async ({ add, engine, link }) => {
    engine.startDownload.mockReturnValueOnce(true).mockReturnValue(false)
    engine.findExistingDownload.mockImplementation(() => engine.startDownload.mock.calls[0][0])
    const result = await add(post, `${post}?igsh=1`)
    expect(result).toMatchObject({ existing: [], link: waiting(1), skipped: [] })
    expect(result.started).toHaveLength(1)
    expect(link).toHaveBeenCalledOnce()
  }))

it('reports a start that ended before the queue had it', () =>
  fixture(async ({ add, engine }) => {
    engine.endedStart.mockImplementation((id) =>
      id === engine.startDownload.mock.calls[0][0] ? 'This video is private.' : undefined
    )
    const result = await add(talk, post)
    expect(result).toMatchObject({
      started: [engine.startDownload.mock.calls[1][0]],
      link: waiting(1),
      skipped: [{ url: talk, reason: 'failed', message: 'This video is private.' }]
    })
  }))

it('remembers only starts that the queue never had', () => {
  const engine = Object.assign(new EventEmitter(), {
    getPendingStart: (id) => (id === 'duplicate' ? {} : undefined)
  })
  watchStarts(engine, (id) => id === 'queued')
  engine.emit('download-error', 'private', new Error('This video is private.'))
  engine.emit('download-error', 'queued', new Error('Disk full'))
  engine.emit('download-removed', 'duplicate')
  engine.emit('download-removed', 'old row')
  engine.emit('download-cancelled', 'cancelled')
  expect(endedStart('private')).toBe('This video is private.')
  expect(endedStart('duplicate')).toBeTruthy()
  expect(endedStart('cancelled')).toBeTruthy()
  expect(endedStart('queued')).toBeUndefined()
  expect(endedStart('old row')).toBeUndefined()
})
