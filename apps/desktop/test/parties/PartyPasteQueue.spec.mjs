// @vitest-environment happy-dom

/**
 * A pasted link against the real download queue, through the main process owner of party links. The
 * transport, the executor, the playlist read and the party library are stubs.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
import { createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import {
  buildDownloadTaskInput,
  startInteractiveDownload,
  startPlaylistDownloadTask
} from '../../src/main/lib/DownloadsControl.driver.ts'
import { makePartyLinks } from '../../src/main/lib/legacy/PartyLinks.driver.ts'
import { usePartyPaste } from '../../src/renderer/src/pages/parties/usePartyPaste.js'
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
  ipcServices: { download: fixture.download },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/main/lib/download-facade', () => ({ generalFolder: Symbol('general folder') }))
vi.mock('../../src/main/utils/logger', () => ({
  scopedLoggers: { download: { error: vi.fn() } }
}))

const wait = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 5000 })
const settings = {
  downloadPath: '/synthetic/downloads',
  oneClickDownloadType: 'video',
  oneClickContainer: 'mp4',
  oneClickQuality: 'best'
}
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

/** Rendered after the page, so its effect runs once the page listens. */
const Ready = ({ resolve }) => {
  useEffect(() => resolve(), [resolve])
  return null
}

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

/** The real queue rows as the app lists them. */
const rows = (queue) =>
  queue
    .list({ limit: 1000 })
    .tasks.map((task) => ({ ...projectTaskToLegacy(task), taskKind: task.kind }))

const run = (check, wire = () => ({})) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()))
      const executor = { run: vi.fn(() => ({ cancel: async () => {}, pause: async () => {} })) }
      const queue = new TaskQueueAPI({
        persist: new MemoryPersistAdapter(),
        executor,
        idleQueueKickMs: 0
      })
      queues.push(queue)
      const continued = []
      const link = vi.fn(async ({ taskIds, linked }) => ({
        linked: linked ? taskIds.length : 0,
        waiting: 0,
        missing: 0,
        already: [],
        restored: []
      }))
      const engine = {
        resolveUrl: async (url) => url,
        downloads: () => rows(queue),
        endedStart: () => undefined,
        findExistingDownload: (options) =>
          queue.findDuplicateDownload(buildDownloadTaskInput('', options, taskHost))?.id,
        group: (id) => projectTaskToLegacy(queue.get(id)).playlistId,
        startDownload: (id, options) =>
          startInteractiveDownload(id, options, {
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
          }),
        startPlaylistDownload: vi.fn(),
        ...wire({ queue })
      }
      const links = makePartyLinks('/synthetic/none', () => settings, engine)
      Object.assign(fixture.client, {
        'Parties.LinkMedia': link,
        'Parties.AddLinks': async (input) => {
          const result = await Effect.runPromise(
            links.add(input, (taskIds) =>
              Effect.tryPromise({
                try: () => link({ partyIds: [input.partyId], taskIds, linked: true }),
                catch: (error) => error
              })
            )
          )
          await Promise.all(continued)
          return result
        }
      })
      fixture.download.cancelDownload = vi.fn(async (id) => {
        await queue.cancel(id, 'user')
        return true
      })
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        await new Promise((resolve) => {
          root.render(
            createElement(
              Provider,
              { store: createStore() },
              createElement(
                I18nextProvider,
                { i18n },
                createElement(Page),
                createElement(Ready, { resolve })
              )
            )
          )
        })
        await queue.start()
        await check({ queue, engine })
      })
    })
  )

/** Import a finished download with real files, using the input the app itself builds. */
const save = async (queue, id, url, change = {}, output = {}) => {
  const folder = mkdtempSync(join(tmpdir(), 'party-paste-'))
  folders.push(folder)
  mkdirSync(join(folder, 'post'))
  const filePath = join(folder, 'post', 'one.jpg')
  const manifestPath = join(folder, 'manifest.json')
  writeFileSync(filePath, 'synthetic')
  writeFileSync(manifestPath, '{}')
  const request = {
    url,
    type: 'video',
    format: buildVideoFormatPreference(settings),
    containerFormat: settings.oneClickContainer,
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
      }),
      ...output
    }
  })
  return { input, filePath }
}
const ids = (queue) => queue.list({ limit: 1000 }).tasks.map((task) => task.id)
const linkedIds = async () => {
  const link = fixture.client['Parties.LinkMedia']
  await wait(() => expect(link).toHaveBeenCalledTimes(1))
  return link.mock.calls[0][0].taskIds
}
const pasteAndLink = async (url) => {
  paste(url)
  return linkedIds()
}

it.live('reuses a saved YouTube video with the same one-click settings', () =>
  run(async ({ queue }) => {
    const { input } = await save(queue, 'saved', 'https://youtu.be/dQw4w9WgXcQ')
    expect(input.kind).toBe('video')
    const linked = await pasteAndLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect({ linked, tasks: ids(queue) }).toEqual({ linked: ['saved'], tasks: ['saved'] })
  })
)

// The queue compares the format settings of a video.
it.live('a saved YouTube video in another container is downloaded again', () =>
  run(async ({ queue }) => {
    await save(queue, 'saved', 'https://youtu.be/dQw4w9WgXcQ', { containerFormat: 'mkv' })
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
    run(async ({ queue }) => {
      await save(queue, 'saved', url)
      const linked = await pasteAndLink(url)
      expect({ linked, tasks: ids(queue) }).toEqual({ linked: ['saved'], tasks: ['saved'] })
    })
  )
}

// The queue keeps no identity for posts, so it would start each address of one post again.
for (const [first, second] of [
  [
    'https://x.com/northline/status/1234567890123456789',
    'https://twitter.com/northline/status/1234567890123456789?s=20'
  ],
  ['https://www.instagram.com/p/StageSet/', 'https://www.instagram.com/p/StageSet/?igsh=c2hhcmU'],
  ['https://vk.com/photo1_2', 'https://vk.com/photo1_2'],
  [
    'https://www.reddit.com/r/music/comments/abc123/live_set/',
    'https://www.reddit.com/r/music/comments/abc123/live_set/?utm_source=share&utm_medium=web2x'
  ],
  ['https://redd.it/abc123', 'https://old.reddit.com/r/music/comments/abc123/']
]) {
  it.live(`downloads one post once when ${second} follows ${first}`, () =>
    run(async ({ queue }) => {
      const result = await fixture.client['Parties.AddLinks']({
        partyId: 'band',
        urls: [first, second]
      })
      expect(ids(queue)).toEqual(result.started)
      expect(result).toMatchObject({
        started: [expect.any(String)],
        existing: [],
        link: { linked: 1 },
        skipped: []
      })
      expect(fixture.client['Parties.LinkMedia']).toHaveBeenCalledTimes(1)
    })
  )
}

const signature = 's'.repeat(2100)
for (const [kind, url] of [
  ['a user name and password', 'https://rei:secret@media.example.test/clip.mp4'],
  ['a long signature', `https://media.example.test/clip.mp4?signature=${signature}`]
]) {
  it.live(`downloads a media address with ${kind}`, () =>
    run(async ({ queue }) => {
      paste(url)
      await wait(() =>
        expect(queue.list({ limit: 10 }).tasks.map((row) => row.input.url)).toEqual([url])
      )
      expect(await linkedIds()).toEqual(ids(queue))
      expect(fixture.toast.error).not.toHaveBeenCalled()
    })
  )
}

it.live('a saved post whose file is gone is downloaded again', () =>
  run(async ({ queue }) => {
    const url = 'https://www.instagram.com/p/StageSet/'
    const { filePath } = await save(queue, 'saved', url)
    rmSync(filePath)
    expect(await pasteAndLink(url)).not.toContain('saved')
    expect(ids(queue)).toHaveLength(2)
  })
)

const stage = 'https://www.instagram.com/p/StageSet/'
it.live('links a post that is still downloading instead of starting it again', () =>
  run(async ({ queue }) => {
    const request = { url: stage, type: 'video', format: 'another-format' }
    await queue.add({ id: 'running', input: buildDownloadTaskInput('running', request, taskHost) })
    expect(await pasteAndLink(stage)).toEqual(['running'])
    expect(ids(queue)).toEqual(['running'])
  })
)

it.live('a post that was saved only in part is downloaded again', () =>
  run(async ({ queue }) => {
    await save(queue, 'saved', stage, {}, { failedCount: 1 })
    expect(rows(queue)[0].failedCount).toBe(1)
    expect(await pasteAndLink(stage)).not.toContain('saved')
  })
)

it.live('undo keeps a download that another action started while the post was read', () => {
  const fetched = Promise.withResolvers()
  const entry = (id, index) => ({
    id,
    index,
    title: id,
    url: `https://media.example.test/${id}.mp4`
  })
  const results = []
  return run(
    async ({ queue, engine }) => {
      paste('https://onlyfans.com/123/northline')
      await wait(() => expect(engine.startPlaylistDownload).toHaveBeenCalledTimes(1))
      // Another action starts the first entry while the post is being read.
      const request = engine.startPlaylistDownload.mock.calls[0][0]
      await queue.add({
        id: 'elsewhere',
        input: buildDownloadTaskInput(
          'elsewhere',
          { ...request, url: entry('one', 1).url },
          taskHost
        )
      })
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
      // The queue puts only a new entry into the group of this request.
      expect(engine.group(fresh)).toBe(result.groupId)
      expect(engine.group('elsewhere')).not.toBe(result.groupId)

      fixture.toast.success.mock.calls[0][1].action.onClick()
      await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(2))
      expect(queue.get(fresh).status).toBe('cancelled')
      expect(queue.get('elsewhere').status).not.toBe('cancelled')
    },
    ({ queue }) => ({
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
        return result
      })
    })
  )
})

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
