// @vitest-environment happy-dom

/**
 * A pasted link against the real download queue. The transport, the executor, the playlist read and
 * the party library are stubs.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from '@effect/vitest'
import { resolveDownloadTaskKind } from '@vidbee/downloader-core/gallery-dl-executor'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { downloadIdentity, MemoryPersistAdapter, TaskQueueAPI } from '@vidbee/task-queue-legacy'
import { projectTaskToLegacy } from '@vidbee/task-queue-legacy/projection'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import {
  buildDownloadTaskInput,
  startInteractiveDownload,
  startPlaylistDownloadTask
} from '../../src/main/lib/DownloadsControl.driver.ts'
import { usePartyPaste } from '../../src/renderer/src/pages/parties/usePartyPaste.js'
import { downloadRecordsAtom } from '../../src/renderer/src/store/downloads.js'
import { settingsAtom } from '../../src/renderer/src/store/settings.js'
import { buildVideoFormatPreference } from '../../src/shared/utils/format-preferences.ts'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({
  client: {},
  download: {},
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original()),
  useNavigate: () => vi.fn()
}))
vi.mock('sonner', () => ({ toast: fixture.toast }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => undefined,
  isPartyClientAvailable: () => true,
  partyClient: async () => fixture.client
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { download: fixture.download, fs: { fileExists: async (path) => existsSync(path) } },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))

const wait = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 5000 })
const settings = { downloadPath: '/synthetic/downloads' }
const taskHost = {
  readSettings: () => settings,
  resolveKind: resolveDownloadTaskKind,
  resolveSource: resolveSocialSource,
  parseSocialOptions: (value) => value,
  runtimeSettings: () => ({})
}
const folders = []
const queues = []
afterEach(async () => {
  for (const queue of queues.splice(0)) {
    await queue.stop?.()
  }
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
  vi.clearAllMocks()
  document.body.replaceChildren()
})

const Page = () => {
  usePartyPaste({ id: 'band', name: 'Northline' })
  return null
}
const paste = (text) => {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], items: [], types: ['text/plain'], getData: () => text }
  })
  document.body.dispatchEvent(event)
}

/** Mirror real queue rows into the renderer store, as the projection and its events do. */
const publish = (queue, store) =>
  store.set(
    downloadRecordsAtom,
    new Map(
      queue.list({ limit: 1000 }).tasks.map((task) => {
        const row = projectTaskToLegacy(task)
        const { id, url, type, status, playlistId, filePath, collectionSummary, failedCount } = row
        return [
          `active:${id}`,
          {
            id,
            url,
            type,
            status,
            playlistId,
            filePath,
            collectionSummary,
            failedCount,
            taskKind: task.kind,
            createdAt: task.createdAt
          }
        ]
      })
    )
  )

const run = (check, wire = () => ({})) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()))
      const store = createStore()
      const executor = { run: vi.fn(() => ({ cancel: async () => {}, pause: async () => {} })) }
      const queue = new TaskQueueAPI({
        persist: new MemoryPersistAdapter(),
        executor,
        idleQueueKickMs: 0
      })
      queues.push(queue)
      const continued = []
      fixture.client['Parties.LinkMedia'] = vi.fn(async ({ taskIds, linked }) => ({
        linked: linked ? taskIds.length : 0,
        waiting: 0,
        missing: 0,
        already: [],
        restored: []
      }))
      Object.assign(fixture.download, {
        resolveUrl: vi.fn(async (url) => url),
        startDownload: vi.fn(async (id, options) => {
          const admitted = startInteractiveDownload(id, options, {
            restore: () => {},
            build: (taskId, request) => buildDownloadTaskInput(taskId, request, taskHost),
            identity: downloadIdentity,
            taskExists: (taskId) => Boolean(queue.get(taskId)),
            duplicateExists: (input) => Boolean(queue.findDuplicateDownload(input)),
            pendingExists: () => false,
            pendingIdentities: () => [],
            queued: () => {},
            register: () => {},
            continue: (taskId, request) => {
              continued.push(
                queue.add({ id: taskId, input: buildDownloadTaskInput(taskId, request, taskHost) })
              )
            }
          })
          await Promise.all(continued)
          publish(queue, store)
          return admitted
        }),
        startPlaylistDownload: vi.fn(),
        cancelDownload: vi.fn(async (id) => {
          await queue.cancel(id, 'user')
          return true
        }),
        ...wire({ queue, store })
      })
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        root.render(
          createElement(
            Provider,
            { store },
            createElement(I18nextProvider, { i18n }, createElement(Page))
          )
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        await queue.start()
        await check({ queue, store, executor })
      })
    })
  )

/** Import a finished download with real files, using the input the app itself builds. */
const save = async (queue, store, id, url, change = {}) => {
  const folder = mkdtempSync(join(tmpdir(), 'party-paste-'))
  folders.push(folder)
  mkdirSync(join(folder, 'post'))
  const filePath = join(folder, 'post', 'one.jpg')
  const manifestPath = join(folder, 'manifest.json')
  writeFileSync(filePath, 'synthetic')
  writeFileSync(manifestPath, '{}')
  const current = store.get(settingsAtom)
  const request = {
    url,
    type: 'video',
    format: buildVideoFormatPreference(current),
    containerFormat: current.oneClickContainer,
    ...change
  }
  const input = buildDownloadTaskInput(id, request, taskHost)
  await queue.importCompleted({
    id,
    input,
    output: {
      filePath,
      size: 9,
      durationMs: null,
      sha256: null,
      // Only the social collector reports a directory and a summary for one post.
      ...(input.kind === 'social-media' && {
        outputDirectory: join(folder, 'post'),
        collectionSummary: {
          manifestPath,
          reason: 'complete',
          failed: 0,
          completed: 1,
          existing: 0,
          total: 1
        }
      })
    }
  })
  publish(queue, store)
  return { input, filePath }
}
const ids = (queue) => queue.list({ limit: 1000 }).tasks.map((task) => task.id)
const pasteAndLink = async (url) => {
  paste(url)
  const link = fixture.client['Parties.LinkMedia']
  await wait(() => expect(link).toHaveBeenCalledTimes(1))
  return link.mock.calls[0][0].taskIds
}

it.live('reuses a saved YouTube video with the same one-click settings', () =>
  run(async ({ queue, store }) => {
    const { input } = await save(queue, store, 'saved', 'https://youtu.be/dQw4w9WgXcQ')
    expect(input.kind).toBe('video')
    const linked = await pasteAndLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect({ linked, tasks: ids(queue) }).toEqual({ linked: ['saved'], tasks: ['saved'] })
  })
)

// The queue compares the format settings of a video.
it.live('a saved YouTube video in another container is downloaded again', () =>
  run(async ({ queue, store }) => {
    await save(queue, store, 'saved', 'https://youtu.be/dQw4w9WgXcQ', { containerFormat: 'mkv' })
    const linked = await pasteAndLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(linked).not.toContain('saved')
    expect(ids(queue)).toHaveLength(2)
  })
)

for (const url of [
  'https://www.instagram.com/p/StageSet/',
  'https://x.com/northline/status/1234567890123456789',
  'https://www.reddit.com/r/music/comments/abc123/live_set/',
  'https://www.tiktok.com/@northline/video/7300000000000000001',
  'https://www.threads.com/@northline/post/C8abcDEF123',
  'https://vk.com/photo1_2'
]) {
  it.live(`links the saved copy of ${url} instead of downloading it again`, () =>
    run(async ({ queue, store }) => {
      await save(queue, store, 'saved', url)
      const linked = await pasteAndLink(url)
      expect({ linked, tasks: ids(queue) }).toEqual({ linked: ['saved'], tasks: ['saved'] })
    })
  )
}

it.live('a saved post whose file is gone is downloaded again', () =>
  run(async ({ queue, store }) => {
    const url = 'https://www.instagram.com/p/StageSet/'
    const { filePath } = await save(queue, store, 'saved', url)
    rmSync(filePath)
    expect(await pasteAndLink(url)).not.toContain('saved')
    expect(ids(queue)).toHaveLength(2)
  })
)

const stage = 'https://www.instagram.com/p/StageSet/'
it.live('links a post that is still downloading instead of starting it again', () =>
  run(async ({ queue, store }) => {
    const request = { url: stage, type: 'video', format: 'another-format' }
    await queue.add({ id: 'running', input: buildDownloadTaskInput('running', request, taskHost) })
    publish(queue, store)
    expect(await pasteAndLink(stage)).toEqual(['running'])
    expect(ids(queue)).toEqual(['running'])
  })
)

it.live('a post that was saved only in part is downloaded again', () =>
  run(async ({ queue, store }) => {
    await save(queue, store, 'saved', stage)
    const records = store.get(downloadRecordsAtom)
    store.set(
      downloadRecordsAtom,
      new Map([...records].map(([key, record]) => [key, { ...record, failedCount: 1 }]))
    )
    expect(await pasteAndLink(stage)).not.toContain('saved')
  })
)

const sharedPost = (publishFirst) => {
  const fetched = Promise.withResolvers()
  const entry = (id, index) => ({
    id,
    index,
    title: id,
    url: `https://media.example.test/${id}.mp4`
  })
  const results = []
  return run(
    async ({ queue, store }) => {
      paste('https://onlyfans.com/123/northline')
      await wait(() => expect(fixture.download.startPlaylistDownload).toHaveBeenCalledTimes(1))
      // Another action starts the first entry while the post is being read.
      const request = fixture.download.startPlaylistDownload.mock.calls[0][0]
      await queue.add({
        id: 'elsewhere',
        input: buildDownloadTaskInput(
          'elsewhere',
          { ...request, url: entry('one', 1).url },
          taskHost
        )
      })
      publish(queue, store)
      fetched.resolve({
        id: '123',
        title: 'Post',
        entryCount: 2,
        entries: [entry('one', 1), entry('two', 2)]
      })
      await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
      const [result] = results
      const returned = result.entries.map((row) => row.downloadId)
      expect(returned).toContain('elsewhere')
      const fresh = returned.find((id) => id !== 'elsewhere')
      publish(queue, store)
      // The queue puts only a new entry into the group of this request.
      const rows = [...store.get(downloadRecordsAtom).values()]
      expect(rows.find((row) => row.id === fresh).playlistId).toBe(result.groupId)
      expect(rows.find((row) => row.id === 'elsewhere').playlistId).not.toBe(result.groupId)

      fixture.toast.success.mock.calls[0][1].action.onClick()
      await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(2))
      expect(queue.get(fresh).status).toBe('cancelled')
      expect(queue.get('elsewhere').status).not.toBe('cancelled')
    },
    ({ queue, store }) => ({
      startPlaylistDownload: vi.fn(async (options) => {
        const result = await Effect.runPromise(
          startPlaylistDownloadTask(
            options,
            {
              acquireAdd: () => queue.add.bind(queue),
              error: () => {},
              joinPath: join,
              mkdir: () => {},
              now: Date.now,
              priority: 0,
              random: Math.random,
              readSettings: () => settings,
              restore: () => {},
              runtimeSettings: () => ({}),
              start: async () => {},
              warn: () => {}
            },
            () => () => Effect.promise(() => fetched.promise)
          )
        )
        results.push(result)
        if (publishFirst) {
          publish(queue, store)
        }
        return result
      })
    })
  )
}

it.live('undo keeps a download that another action started while the post was read', () =>
  sharedPost(true)
)
it.live('undo tells new downloads apart before their records arrive', () => sharedPost(false))

it.live('a failed link says where to find the download and offers to stop it', () =>
  run(async ({ queue }) => {
    fixture.client['Parties.LinkMedia'].mockRejectedValue({ code: 'cleanup' })
    paste('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(1))
    const [started] = ids(queue)
    expect(started).toBeDefined()
    expect(['queued', 'running']).toContain(queue.get(started).status)
    const [message, options] = fixture.toast.error.mock.calls[0]
    expect(message).toBe(en.parties.error_cleanup)
    expect(options.description).toBe(en.partyMedia.notLinked.replace('{{name}}', 'Northline'))
    options.action.onClick()
    await wait(() => expect(queue.get(started).status).toBe('cancelled'))
    await wait(() =>
      expect(fixture.toast.success).toHaveBeenCalledExactlyOnceWith(en.download.cancelled)
    )
  })
)
