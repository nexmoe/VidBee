// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, it } from '@effect/vitest'
import { act, createElement, Fragment } from 'react'
import { vi } from 'vitest'
import { connection, deferred, makeBridge, makeMount, row } from './fixtures.mjs'
import { renderer } from './renderer-binding.mjs'

const observed = vi.hoisted(() => {
  const shell = { invoke: () => {}, on: () => {}, removeListener: () => {}, send: () => {} }
  window.electron = { ipcRenderer: shell }
  window.api = shell
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
  return { shell, toast: vi.fn(), log: vi.fn(), fetchThumbnail: vi.fn(), translate: (key) => key }
})

vi.mock('@renderer/lib/logger', () => ({ logger: { error: observed.log } }))
vi.mock('react-i18next', async (load) => ({
  ...(await load()),
  useTranslation: () => ({ t: observed.translate })
}))
vi.mock('sonner', () => ({ toast: { error: observed.toast } }))

vi.mock('electron', () => ({ app: { getPath: () => assert.fail('Unexpected profile access') } }))
vi.mock('../../src/main/utils/logger', () => ({
  scopedLoggers: { thumbnail: { error: observed.log } }
}))
vi.mock('../../src/main/lib/thumbnail-download', async (load) => ({
  ...(await load()),
  fetchThumbnail: observed.fetchThumbnail
}))

const { downloadRecordsAtom, playbackClockAtom, playbackControlsAtom, playbackSessionAtom } =
  renderer
const bridge = makeBridge()
Object.assign(observed.shell, bridge)
let mount
beforeEach(() => {
  bridge.clear()
  observed.toast.mockClear()
  observed.log.mockClear()
  mount = makeMount()
})
afterEach(async () => {
  await mount.dispose()
  vi.useRealTimers()
})

const History = () => {
  renderer.useHistorySync()
  return null
}
const Events = () => {
  renderer.useDownloadEvents()
  renderer.useTranscriptEvents()
  return null
}
const Menu = () => {
  renderer.useAppIconPlaybackMenu()
  return null
}
const historyTitle = (store, id) => store.get(downloadRecordsAtom).get(`history:${id}`)?.title

it('commits the last settlement across a real hook cleanup and remount', async () => {
  const old = deferred()
  const current = deferred()
  const replies = [old, current]
  bridge.handle('history.getHistory', () => replies.shift().promise)
  await mount.render(createElement(History, { key: 'old' }))
  await mount.render(null)
  await mount.render(createElement(History, { key: 'new' }))
  assert.deepEqual(bridge.calls, [['history.getHistory'], ['history.getHistory']])
  await act(() => current.resolve([row('same', 'newer request')]))
  assert.equal(historyTitle(mount.store, 'same'), 'newer request')
  await act(() => old.resolve([row('same', 'older request')]))
  assert.equal(historyTitle(mount.store, 'same'), 'older request')
  await mount.render(null)
  await mount.render(createElement('output', null, historyTitle(mount.store, 'same')))
  assert.equal(mount.host.textContent, 'older request')
})

it('keeps a single combined prefix trace and detached work through remount', async () => {
  const first = deferred()
  const second = deferred()
  const notification = deferred()
  const trace = []
  bridge.handle('download.getActiveDownloads', async () => [])
  bridge.handle('history.getHistoryById', (id) => {
    trace.push(['read', id])
    return id === 'x' ? first.promise : second.promise
  })
  bridge.handle('fs.showDownloadCompletedNotification', (...args) => {
    trace.push(['notify', ...args])
    return notification.promise
  })
  observed.toast.mockImplementation((message) => trace.push(['toast', message]))
  const release = mount.store.sub(renderer.transcriptMapAtom, () => {
    trace.push(['transcript', Object.keys(mount.store.get(renderer.transcriptMapAtom))])
  })
  try {
    await mount.render(createElement(Events))
    await act(() => {
      bridge.emit('download:queued', row('x', 'Clip', 'queued'))
      bridge.emit('download:queued', row('y', 'Other', 'queued'))
      trace.push(['queued', mount.store.get(downloadRecordsAtom).get('active:x').status])
      bridge.emit('download:completed', 'x')
      trace.push(['completed', mount.store.get(downloadRecordsAtom).get('active:x').status])
      bridge.emit('transcript:updated', { downloadTaskId: 'x', listState: 'running' })
      bridge.emit('download:error', { id: 'y', error: 'broken' })
      trace.push(['error', mount.store.get(downloadRecordsAtom).get('active:y').status])
    })
    assert.deepEqual(trace, [
      ['queued', 'queued'],
      ['read', 'x'],
      ['completed', 'completed'],
      ['transcript', ['x']],
      ['read', 'y'],
      ['error', 'error']
    ])
    await mount.render(null)
    assert.equal(bridge.count('download:queued'), 0)
    bridge.emit('download:queued', row('lost', 'Lost', 'queued'))
    await act(() => second.resolve(row('y', 'Failed', 'error')))
    assert.equal(historyTitle(mount.store, 'y'), 'Failed')
    await mount.render(createElement(Events))
    assert.equal(mount.store.get(downloadRecordsAtom).has('active:lost'), false)
    await act(() => first.resolve(row('x', 'Clip')))
    assert.equal(historyTitle(mount.store, 'x'), 'Clip')
    assert.equal(mount.store.get(downloadRecordsAtom).has('active:x'), false)
    assert.deepEqual(trace.slice(6), [
      ['notify', 'Clip', 'notifications.downloadCompleted', ['/downloads/clip.MKV'], '/downloads']
    ])
    assert.equal(observed.toast.mock.calls.length, 0)
    notification.resolve(true)
  } finally {
    release()
  }
})

it('logs a detached completion history rejection after remount without notifying', async () => {
  const history = deferred()
  const failure = new Error('history unavailable')
  bridge.handle('download.getActiveDownloads', async () => [])
  bridge.handle('history.getHistoryById', () => history.promise)

  await mount.render(createElement(Events, { key: 'old' }))
  await act(() => {
    bridge.emit('download:queued', row('x', 'Clip', 'queued'))
    bridge.emit('download:completed', 'x')
    assert.equal(mount.store.get(downloadRecordsAtom).get('active:x').status, 'completed')
  })
  assert.deepEqual(bridge.calls, [['download.getActiveDownloads'], ['history.getHistoryById', 'x']])
  assert.equal(observed.log.mock.calls.length, 0)

  await mount.render(null)
  await mount.render(createElement(Events, { key: 'current' }))
  await act(() => history.reject(failure))

  assert.equal(observed.log.mock.calls.length, 1)
  const [[message, error]] = observed.log.mock.calls
  assert.equal(message, 'Failed to sync history item:')
  assert.equal(error, failure)
  assert.equal(mount.store.get(downloadRecordsAtom).get('active:x').status, 'completed')
  assert.equal(historyTitle(mount.store, 'x'), undefined)
  assert.equal(observed.toast.mock.calls.length, 0)
  assert.deepEqual(bridge.calls, [
    ['download.getActiveDownloads'],
    ['history.getHistoryById', 'x'],
    ['download.getActiveDownloads']
  ])
})

it('uses the latest icon control and clock refs and removes the subscribed wrapper', async () => {
  const calls = []
  bridge.handle('player.syncIconMenu', async () => true)
  const controls = (name) => ({
    toggle: () => calls.push([name, 'toggle']),
    seek: (time) => calls.push([name, 'seek', time])
  })
  mount.store.set(playbackControlsAtom, controls('old'))
  mount.store.set(playbackSessionAtom, { downloadId: 'first', filePath: '/first.mp4' })
  await mount.render(createElement(Menu))
  await act(() => {
    mount.store.set(playbackControlsAtom, controls('current'))
    mount.store.set(playbackClockAtom, { currentTime: 19, duration: 100, playing: true })
    bridge.emit('playback:icon-menu', 'invalid')
  })
  await act(() => {
    bridge.emit('playback:icon-menu', 'toggle')
    bridge.emit('playback:icon-menu', 'previous')
  })
  assert.deepEqual(calls, [
    ['current', 'toggle'],
    ['current', 'seek', 0]
  ])
  assert.deepEqual(
    bridge.calls.map(([, state]) => state),
    [
      { canToggle: true, canNext: false, canPrevious: true, playing: false },
      { canToggle: true, canNext: false, canPrevious: true, playing: true }
    ]
  )
  await mount.render(null)
  bridge.emit('playback:icon-menu', 'toggle')
  assert.equal(calls.length, 2)
})

it('starts overlapping extension polls and ignores an in-flight result after cleanup', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const reads = [deferred(), deferred(), deferred(), deferred()]
  const replies = [...reads]
  const changed = vi.fn()
  bridge.handle('browserCookies.getExtensionConnection', () => replies.shift().promise)
  function Poll() {
    const value = renderer.useExtensionCookieConnection(changed)
    return createElement('output', null, `${value.browser ?? '-'}:${value.lastSeenAt ?? '-'}`)
  }
  await mount.render(createElement(Poll))
  assert.equal(mount.host.textContent, '-:-')
  await act(() => vi.advanceTimersByTime(4000))
  assert.equal(bridge.calls.length, 3)
  await act(() => reads[1].resolve(connection('newer', { lastSeenAt: 2 })))
  assert.equal(mount.host.textContent, 'newer:2')
  assert.equal(changed.mock.calls.length, 0)
  await act(() => reads[0].resolve(connection('older', { lastSeenAt: 1 })))
  assert.equal(mount.host.textContent, 'older:1')
  assert.equal(changed.mock.calls.length, 1)
  await act(() => vi.advanceTimersByTime(2000))
  await act(() => reads[2].resolve(connection('older', { lastSeenAt: 3 })))
  assert.equal(mount.host.textContent, 'older:3')
  assert.equal(changed.mock.calls.length, 1)
  await mount.render(null)
  await act(() => reads[3].resolve(connection('removed')))
  assert.equal(changed.mock.calls.length, 1)
  await act(() => vi.advanceTimersByTime(6000))
  assert.equal(bridge.calls.length, 4)
})

it('retains the displayed cookie connection when the poll callback changes', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const initial = deferred()
  const oldTick = deferred()
  const replacement = deferred()
  const newTick = deferred()
  const replies = [initial, oldTick, replacement, newTick]
  const oldCallback = vi.fn()
  const newCallback = vi.fn()
  bridge.handle('browserCookies.getExtensionConnection', () => replies.shift().promise)
  function Poll({ onChange }) {
    const value = renderer.useExtensionCookieConnection(onChange)
    return createElement('output', null, value.browser ?? '-')
  }
  await mount.render(createElement(Poll, { onChange: oldCallback }))
  await act(() => initial.resolve(connection('initial')))
  await act(() => vi.advanceTimersByTime(2000))

  await mount.render(createElement(Poll, { onChange: newCallback }))
  assert.equal(bridge.calls.length, 3)
  assert.equal(mount.host.textContent, 'initial')
  await act(() => oldTick.resolve(connection('obsolete')))
  assert.equal(mount.host.textContent, 'initial')
  assert.equal(oldCallback.mock.calls.length, 0)
  await act(() => replacement.resolve(connection('replacement')))
  assert.equal(mount.host.textContent, 'replacement')
  assert.equal(newCallback.mock.calls.length, 0)

  await act(() => vi.advanceTimersByTime(2000))
  assert.deepEqual(
    bridge.calls,
    Array.from({ length: 4 }, () => ['browserCookies.getExtensionConnection'])
  )
  await act(() => newTick.resolve(connection('current')))
  assert.equal(mount.host.textContent, 'current')
  assert.equal(oldCallback.mock.calls.length, 0)
  assert.equal(newCallback.mock.calls.length, 1)
})

it('keeps shared thumbnail work after one visible consumer unmounts', async () => {
  const fetchStarted = deferred()
  const fetchReply = deferred()
  const source = 'https://example.test/image.jpg'
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
  const tmp = join(process.cwd(), '.cache')
  await mkdir(tmp, { recursive: true })
  const cacheDirectory = await mkdtemp(join(tmp, 'i4b-thumb-'))
  try {
    const cache = new renderer.ThumbnailCache(cacheDirectory)
    const responses = []
    observed.fetchThumbnail.mockReset().mockImplementation((url) => {
      assert.equal(url, source)
      fetchStarted.resolve()
      return fetchReply.promise
    })
    bridge.handle('thumbnail.getThumbnailPath', (url) => {
      const pending = cache.getThumbnailUrl(url)
      responses.push(pending)
      return pending
    })
    const renderImages = (showFirst) =>
      createElement(
        renderer.RemoteImageProvider,
        null,
        createElement(
          Fragment,
          null,
          showFirst ? createElement(renderer.SharedImage, { alt: 'provider', src: source }) : null,
          createElement(renderer.RemoteImage, { alt: 'direct', src: source })
        )
      )
    await mount.render(renderImages(true))
    await fetchStarted.promise
    assert.deepEqual(bridge.calls, [
      ['thumbnail.getThumbnailPath', source],
      ['thumbnail.getThumbnailPath', source]
    ])
    assert.equal(observed.fetchThumbnail.mock.calls.length, 1)
    await mount.render(renderImages(false))
    await act(async () => {
      fetchReply.resolve({ buffer: bytes, contentType: 'image/jpeg' })
      await Promise.all(responses)
    })
    const name = `${createHash('sha1').update(source).digest('hex')}.jpg`
    assert.equal(mount.host.querySelector('img[alt="provider"]'), null)
    assert.equal(
      mount.host.querySelector('img[alt="direct"]').getAttribute('src'),
      `vidbee://thumbnails/${name}`
    )
    assert.deepEqual(await readFile(join(cacheDirectory, 'thumbnails', name)), bytes)
    assert.equal(observed.fetchThumbnail.mock.calls.length, 1)
  } finally {
    await rm(cacheDirectory, { recursive: true, force: true })
  }
})
