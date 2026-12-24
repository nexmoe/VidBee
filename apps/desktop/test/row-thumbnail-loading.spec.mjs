// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import {
  RemoteImage,
  VisibleRemoteImageProvider
} from '../src/renderer/src/components/ui/remote-image.js'
import { useCachedThumbnail } from '../src/renderer/src/hooks/use-cached-thumbnail.js'
import { useRowThumbnail } from '../src/renderer/src/hooks/use-row-thumbnail.js'

const main = vi.hoisted(() => ({ poster: vi.fn(), thumbnail: vi.fn() }))
vi.mock('../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { thumbnail: { getLocalPoster: main.poster, getThumbnailPath: main.thumbnail } },
  visibleLegacyPorts: () => ({})
}))
vi.mock('../src/renderer/src/hooks/renderer-download-clients.js', () => ({
  rendererDownloadClients: () => undefined
}))

const cached = 'vidbee://thumbnails/cached.jpg'
let root
let host

// The same three pieces a history row combines.
const Row = ({ row }) => {
  const picture = useRowThumbnail(row)
  useCachedThumbnail(picture.src)
  return createElement(RemoteImage, {
    alt: row.id,
    onError: picture.onError,
    src: picture.src
  })
}
const show = (rows, ms) =>
  act(async () => {
    root.render(
      createElement(
        VisibleRemoteImageProvider,
        null,
        rows.map((row) => createElement(Row, { key: row.id, row }))
      )
    )
    await vi.advanceTimersByTimeAsync(ms)
  })
const picture = (id) => host.querySelector(`img[alt="${id}"]`)?.getAttribute('src')

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  main.poster.mockReset().mockResolvedValue(null)
  main.thumbnail.mockReset().mockResolvedValue(null)
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
})

it('sends nothing for rows that scrolled away while waiting', async () => {
  const open = []
  main.thumbnail.mockImplementation(() => new Promise((resolve) => open.push(resolve)))
  const rows = Array.from({ length: 60 }, (_, index) => ({
    existingFilePath: null,
    id: `gone-${index}`,
    thumbnail: `https://gone.test/${index}.jpg`
  }))
  await show(rows, 0)
  const sent = main.thumbnail.mock.calls.length
  expect(sent).toBeGreaterThan(0)
  expect(sent).toBeLessThan(60)
  await show([], 0)
  // Answer until the queue has had time to empty.
  for (let turn = 0; turn < 300; turn += 1) {
    for (const answer of open.splice(0)) {
      answer(null)
    }
    await vi.advanceTimersByTimeAsync(1)
  }
  expect(main.thumbnail).toHaveBeenCalledTimes(sent)
})

it('shows the link again after a short network failure when the file has no picture', async () => {
  const song = {
    existingFilePath: '/saved/song.mp3',
    id: 'song',
    thumbnail: 'https://a.test/s.jpg'
  }
  await show([song], 100)
  expect(picture('song')).toBeUndefined()
  main.thumbnail.mockResolvedValue(cached)
  await show([], 0)
  await show([song], 100)
  expect(picture('song')).toBe(cached)
})

it('uses the copy main kept of an expired link when the saved file is gone', async () => {
  main.thumbnail.mockResolvedValue(cached)
  const thumbnail = 'https://scontent.cdninstagram.com/kept.jpg?oe=10'
  await show([{ existingFilePath: '/moved/a.jpg', id: 'moved', thumbnail }], 100)
  expect(picture('moved')).toBe(cached)
})

it('keeps cached pictures while other sites hang', async () => {
  // Main answers cached links at once and fetches the rest four at a time, 15 s each.
  const waiting = []
  let fetching = 0
  const fetchNext = () => {
    if (fetching < 4 && waiting.length > 0) {
      const finish = waiting.shift()
      fetching += 1
      setTimeout(() => {
        fetching -= 1
        finish(null)
        fetchNext()
      }, 15_000)
    }
  }
  main.thumbnail.mockImplementation((url) =>
    url.includes('cached')
      ? Promise.resolve(cached)
      : new Promise((resolve) => {
          waiting.push(resolve)
          fetchNext()
        })
  )
  const rows = Array.from({ length: 24 }, (_, index) => {
    const isCached = index >= 4 && index < 8
    return {
      existingFilePath: `/saved/${index}.mp3`,
      id: `row-${index}`,
      thumbnail: `https://${isCached ? 'cached' : 'hangs'}.test/${index}.jpg`
    }
  })
  await show(rows, 200_000)
  expect(rows.slice(4, 8).map(({ id }) => picture(id))).toEqual([cached, cached, cached, cached])
})
