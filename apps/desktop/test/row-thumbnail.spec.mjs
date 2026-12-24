// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { useRowThumbnail } from '../src/renderer/src/hooks/use-row-thumbnail.js'
import { isExpiredThumbnail } from '../src/renderer/src/lib/local-poster-input.js'
import { createMediaQueue } from '../src/renderer/src/lib/media-requests.js'

const fixture = vi.hoisted(() => ({ getLocalPoster: vi.fn() }))
vi.mock('../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { thumbnail: { getLocalPoster: fixture.getLocalPoster } }
}))
vi.mock('../src/renderer/src/hooks/renderer-download-clients.js', () => ({
  rendererDownloadClients: () => undefined
}))

const poster = 'vidbee://userdata/thumbnails/a.jpg'
const link = (seconds) =>
  `https://scontent.cdninstagram.com/v/a.jpg?oe=${Math.floor(seconds).toString(16)}`
const now = () => Date.now() / 1000
const expired = link(now() - 3600)
const valid = link(now() + 3600)

describe('useRowThumbnail', () => {
  let root
  let seen
  const show = async (row) => {
    const Row = () => {
      seen = useRowThumbnail(row)
      return null
    }
    await act(async () => root.render(createElement(Row)))
  }
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    fixture.getLocalPoster.mockReset().mockResolvedValue(poster)
    root = createRoot(document.createElement('div'))
  })
  afterEach(() => act(async () => root.unmount()))

  it('shows the saved file when the site link has expired', async () => {
    await show({ existingFilePath: '/saved/a.jpg', thumbnail: expired })
    expect(seen.src).toBe(poster)
    expect(fixture.getLocalPoster).toHaveBeenCalledExactlyOnceWith({
      directory: null,
      filePath: '/saved/a.jpg'
    })
  })

  it('waits for the file check, then tries an expired link only when no file is left', async () => {
    await show({ existingFilePath: undefined, thumbnail: expired })
    expect(seen.src).toBeUndefined()
    await show({ existingFilePath: null, thumbnail: expired })
    expect(seen.src).toBe(expired)
    expect(fixture.getLocalPoster).not.toHaveBeenCalled()
  })

  it('keeps a working link and falls back once it fails to load', async () => {
    let row = { existingFilePath: '/saved/a.mp4', thumbnail: valid }
    const Row = () => {
      seen = useRowThumbnail(row)
      return null
    }
    await act(async () => root.render(createElement(Row)))
    expect(seen.src).toBe(valid)
    expect(fixture.getLocalPoster).not.toHaveBeenCalled()
    await act(async () => seen.onError())
    expect(seen.src).toBe(poster)
    // Scrolling away and back does not ask the site again.
    await act(async () => root.render(null))
    await act(async () => root.render(createElement(Row)))
    expect(seen.src).toBe(poster)
    // Another item reusing the row starts from its own link.
    row = { existingFilePath: '/saved/b.mp4', thumbnail: 'https://example.test/b.jpg' }
    await act(async () => root.render(createElement(Row)))
    expect(seen.src).toBe('https://example.test/b.jpg')
  })
})

it('reads the expiry only from signed Instagram and Facebook links', () => {
  const at = Date.now()
  expect(isExpiredThumbnail({ url: expired, now: at })).toBe(true)
  expect(isExpiredThumbnail({ url: valid, now: at })).toBe(false)
  expect(
    isExpiredThumbnail({
      url: expired.replace('scontent.cdninstagram.com', 'x.fbcdn.net'),
      now: at
    })
  ).toBe(true)
  for (const other of [
    'https://example.test/a.jpg?oe=1',
    'https://notcdninstagram.com/a.jpg?oe=1',
    'https://scontent.cdninstagram.com/a.jpg',
    'https://scontent.cdninstagram.com/a.jpg?oe=zz',
    'vidbee://userdata/a.jpg',
    ''
  ]) {
    expect(isExpiredThumbnail({ url: other, now: at }), other).toBe(false)
  }
})

describe('createMediaQueue', () => {
  it('bounds a fast scroll and drops rows that left before their turn', async () => {
    const queue = createMediaQueue(3, [])
    const finish = []
    const run = vi.fn(() => new Promise((resolve) => finish.push(resolve)))
    const rows = Array.from({ length: 500 }, () => ({ wanted: true }))
    const results = rows.map((row) => queue(run, () => row.wanted))
    await Promise.resolve()
    expect(run).toHaveBeenCalledTimes(3)
    for (const row of rows.slice(3, 499)) {
      row.wanted = false
    }
    for (const done of finish.splice(0)) {
      done('ok')
    }
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(4))
    finish[0]('last')
    const settled = await Promise.all(results)
    expect(settled.slice(0, 3)).toEqual(['ok', 'ok', 'ok'])
    expect(settled[250]).toBeUndefined()
    expect(settled[499]).toBe('last')
  })

  it('tries a refused request again, reports other failures and frees the slot', async () => {
    const queue = createMediaQueue(1, [1, 1])
    const busy = vi
      .fn()
      .mockRejectedValueOnce(new Error('OperationCapacity'))
      .mockResolvedValue(true)
    expect(await queue(busy)).toBe(true)
    expect(busy).toHaveBeenCalledTimes(2)
    const refused = vi.fn().mockRejectedValue(new Error('OperationCapacity'))
    await expect(queue(refused)).rejects.toThrow('OperationCapacity')
    expect(refused).toHaveBeenCalledTimes(3)
    const broken = vi.fn().mockRejectedValue(new Error('broken'))
    await expect(queue(broken)).rejects.toThrow('broken')
    expect(broken).toHaveBeenCalledTimes(1)
    expect(await queue(async () => 'free')).toBe('free')
  })
})
