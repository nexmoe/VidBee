import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import {
  resolveDownloadTaskKind,
  shouldUseGalleryDl,
  sourceContextOptions
} from '@vidbee/downloader-core'
import { isMappedProfilePostUrl } from '@vidbee/downloader-core/mapped-profile-source'
import {
  planPlaylistDownloadOrder,
  playlistEntryGroupKey
} from '@vidbee/downloader-core/playlist-plan'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { FanslyCommandSchema } from '@vidbee/downloader-core-legacy/fansly-profile'
import { SocialMediaOptionsSchema } from '@vidbee/downloader-core-legacy/social-media'
import { isLibraryTaskKind } from '@vidbee/task-queue/types'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { transform } from 'esbuild'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { layer, socialRequestFromWire } from '../src/main/lib/Downloads.layer.ts'
import { Downloads } from '../src/main/lib/Downloads.service.ts'
import * as Control from '../src/main/lib/DownloadsControl.driver.ts'
import { DownloadsFacadeHost } from '../src/main/lib/DownloadsFacadeHost.service.ts'
import * as QueueEvents from '../src/main/lib/download-queue-events.ts'
import * as ControlEntry from '../src/main/lib/legacy/DownloadsCleanup.entry.ts'
import { parsePartyProfile } from '../src/shared/PartySourceUrls.model.ts'

const source = execFileSync(
  'git',
  ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'],
  { encoding: 'utf8' }
)
const code = (await transform(source, { loader: 'ts', format: 'cjs' })).code
const currentFacadeCode = (
  await transform(
    readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8'),
    { loader: 'ts', format: 'cjs' }
  )
).code
const original = Object.assign(new Error('original primitive failure'), { code: 'EIO' })
const task = (id, status, kind, createdAt) => ({ id, status, kind, createdAt })
const pages = [
  [task('old', 'running', 'video', 1), task('hidden', 'running', 'transcription', 50)],
  [
    task('new', 'queued', 'audio', 9),
    task('paused', 'paused', 'subtitles', 9),
    task('terminal', 'completed', 'video', 100),
    task('retry', 'retry-scheduled', 'social-media', 3),
    task('processing', 'processing', 'conversion', 5),
    task('failed', 'failed', 'audio', 20),
    task('cancelled', 'cancelled', 'video', 20),
    task('model', 'queued', 'model-download', 30)
  ]
]
const fixture = (scenario) => {
  const trace = []
  const projected = []
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const primitive = {
    queueStats: () => {
      trace.push(['stats'])
      fail('stats-failure')
      return { running: 7, queued: 11, completed: 99 }
    },
    queueList: (options) => {
      trace.push(['list', options])
      fail('list-failure')
      if (scenario === 'empty') {
        return { tasks: [], nextCursor: null }
      }
      return options.cursor === null
        ? { tasks: pages[0], nextCursor: 'second' }
        : { tasks: pages[1], nextCursor: null }
    },
    projectActive: (value) => {
      trace.push(['project', value.id])
      fail('projection-failure')
      const item = { id: value.id, createdAt: value.createdAt, retained: {} }
      projected.push(item)
      return item
    },
    applyConcurrency: () => {
      trace.push(['caps'])
      fail('caps-failure')
    },
    debug: (...args) => {
      trace.push(['debug', ...args])
      fail('debug-failure')
    }
  }
  return { trace, primitive, projected }
}
const recoverSavedDownload = () => assert.fail('Unexpected missing download in the facade fixture')
const loadBase = (f, compiled = code) => {
  const imports = {
    './DownloadsControl.driver': Control,
    './download-queue-events': QueueEvents,
    './legacy/DownloadsCleanup.entry': ControlEntry,
    './legacy/DownloadReconciliation.entry': { recoverSavedDownload },
    './legacy/DispatchFolders.driver': { shareSequentialNumbers: () => undefined },
    'node:events': { EventEmitter },
    'node:crypto': { randomUUID: f.primitive.uuid },
    'node:path': path,
    'node:fs': { mkdirSync: f.primitive.mkdir },
    '@vidbee/downloader-core': {
      planPlaylistDownloadOrder,
      playlistEntryGroupKey,
      resolveDownloadTaskKind,
      shouldUseGalleryDl,
      sourceContextOptions
    },
    '@vidbee/downloader-core/mapped-profile-source': { isMappedProfilePostUrl },
    '@vidbee/downloader-core/social-media': { resolveSocialSource },
    '@vidbee/downloader-core-legacy/social-media': { SocialMediaOptionsSchema },
    '@vidbee/downloader-core-legacy/fansly-profile': { FanslyCommandSchema },
    './yt-dlp-info': { fetchPlaylistInfo: f.fetch },
    // Pure. It names the channel of a playlist and none of these addresses is one.
    '../../shared/PartySourceUrls.model': { parsePartyProfile },
    './social-profile-manager': {
      getSocialProfileManager: () => (f.acquireSocial ? f.acquireSocial() : f.social)
    },
    './social-session-manager': { socialSessionManager: f.session },
    '@vidbee/downloader-core-legacy': {
      expandTikTokShortLink: f.primitive.resolveUrl,
      enqueueInstagramProfileDownload: f.enqueueInstagram
    },
    '@vidbee/downloader-core-legacy/social-media-service': { downloadSocialMedia: f.enqueueSocial },
    '../utils/logger': {
      scopedLoggers: {
        download: { debug: f.primitive.debug, error: f.primitive.error, warn: f.primitive.warn }
      }
    },
    './task-queue-host': {
      getDesktopTaskQueue: () =>
        f.acquireQueue
          ? f.acquireQueue()
          : (f.queue ?? {
              stats: f.primitive.queueStats,
              list: f.primitive.queueList,
              on: f.on,
              get: f.primitive.getTask,
              add: f.primitive.addTask,
              retryManual: f.primitive.retryTask,
              pause: f.primitive.pauseTask,
              resume: f.primitive.resumeTask
            }),
      startDesktopTaskQueue: f.primitive.startQueue,
      getDesktopFanslyProfiles: () => (f.acquireFansly ? f.acquireFansly() : f.fansly),
      getDesktopOnlyFansProfiles: () => (f.acquireOnlyFans ? f.acquireOnlyFans() : f.onlyfans),
      getDesktopInstagramProfileInspector: () =>
        f.acquireInstagram ? f.acquireInstagram() : f.instagram,
      resolveDesktopDownloadDir: f.directory,
      applyDesktopQueueConcurrency: f.primitive.applyConcurrency
    },
    './projection': { projectTaskForRenderer: f.primitive.projectActive },
    '../settings.compatibility': {
      settingsManager: { getAll: f.primitive.readSettings ?? f.primitive.readRuntimeSettings }
    },
    './command-utils': { toSharedSettings: f.convertSettings ?? ((value) => value) },
    '@vidbee/task-queue-legacy': { isLibraryTaskKind, PRIORITY_USER: 0 }
  }
  const module = { exports: {} }
  new Function('module', 'exports', 'require', 'Date', 'Math', compiled)(
    module,
    module.exports,
    (id) => {
      if (Object.hasOwn(imports, id)) {
        return imports[id]
      }
      // These dependencies belong to other facade methods. Any accidental call fails.
      return new Proxy(
        {},
        {
          get: (_target, field) => () => {
            throw new Error(`Unexpected base primitive ${id}.${String(field)}`)
          }
        }
      )
    },
    { now: f.primitive.now },
    { random: f.primitive.random, max: Math.max, min: Math.min }
  )
  return module.exports.downloadEngine
}
const run = (strict, method, scenario, args) => {
  const f = fixture(scenario)
  const engine =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  const program = Effect.flatMap(Downloads, (service) => {
    if (method === 'getActiveDownloads') {
      return service.getActiveDownloads
    }
    if (method === 'getQueueStatus') {
      return service.getQueueStatus
    }
    if (method === 'flushDownloadSession') {
      return service.flushSession
    }
    if (method === 'updateMaxConcurrent') {
      return service.updateMaxConcurrent(...args)
    }
    return service.updateDownloadInfo(...args)
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation facade provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  const operation =
    strict === true
      ? program
      : Effect.try({
          try: () => engine[method](...args),
          catch: (error) => ({ original: error })
        })
  const { value, failure } = Effect.runSync(
    operation.pipe(
      Effect.match({
        onSuccess: (value) => ({ value, failure: undefined }),
        onFailure: (error) => {
          assert.equal(error.original, original, 'original primitive error identity')
          return { value: undefined, failure: error.original }
        }
      })
    )
  )
  if (method === 'getActiveDownloads' && failure === undefined) {
    for (const item of value) {
      assert.ok(f.projected.includes(item), 'projection identity retained')
    }
  }
  return { value, failure, trace: f.trace }
}
for (const [method, scenarios, argumentsList] of [
  ['getActiveDownloads', ['normal', 'empty', 'list-failure', 'projection-failure'], [[]]],
  ['getQueueStatus', ['normal', 'stats-failure'], [[]]],
  ['flushDownloadSession', ['normal'], [[]]],
  [
    'updateMaxConcurrent',
    ['normal', 'caps-failure'],
    [[1], [0], [-1], [Number.NaN], [Number.POSITIVE_INFINITY], ['2'], [undefined]]
  ],
  [
    'updateDownloadInfo',
    ['normal', 'debug-failure'],
    [
      ['id', {}],
      ['id', { title: 'new', extra: undefined }]
    ]
  ]
]) {
  for (const scenario of scenarios) {
    for (const args of argumentsList) {
      test(`native facade ${method} ${scenario} ${String(args)} equals live f28d553c`, () => {
        assert.deepEqual(run(true, method, scenario, args), run(false, method, scenario, args))
        assert.deepEqual(
          run('compatibility', method, scenario, args),
          run(false, method, scenario, args)
        )
      })
    }
  }
}

const retryFixture = (scenario, previous, current = {}) => {
  const trace = []
  const settings = {
    browserForCookies: 'chrome',
    cookiesPath: '/current',
    proxy: 'current',
    ...current,
    changed: true
  }
  const currentTask = {
    id: 'retry',
    kind: scenario.startsWith('social-') ? 'social-media' : 'video',
    status: scenario.startsWith('social-')
      ? 'completed'
      : scenario === 'cancelled'
        ? 'cancelled'
        : scenario === 'ineligible'
          ? 'running'
          : 'failed',
    groupKey: 'group',
    input: {
      url: 'https://fixture.invalid',
      kind: 'video',
      title: 'retained',
      options: { format: 'retained', customDownloadPath: '/retained', settings: previous }
    }
  }
  Object.defineProperty(currentTask.input.options, 'settings', {
    enumerable: true,
    get: () => {
      trace.push(['saved-settings'])
      if (scenario === 'saved-settings-failure') {
        throw original
      }
      return previous
    }
  })
  const on = (name) => {
    trace.push(['on', name])
  }
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const primitive = {
    restoreActiveDownloads: () => {
      for (const name of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(name)
      }
    },
    startQueue: () => {
      trace.push(['start'])
      return scenario === 'start-failure' ? Promise.reject(original) : Promise.resolve()
    },
    getTask: (id) => {
      trace.push(['get', id])
      fail('get-failure')
      return scenario === 'missing' ? undefined : currentTask
    },
    readRuntimeSettings: () => {
      trace.push(['settings'])
      fail('settings-failure')
      return settings
    },
    addTask: (request) => {
      trace.push(['add', request])
      return scenario === 'social-add-failure'
        ? Promise.reject(original)
        : Promise.resolve({ id: 'new' })
    },
    retryTask: (id, options) => {
      trace.push(['retry', id, options])
      return scenario === 'retry-failure' ? Promise.reject(original) : Promise.resolve()
    }
  }
  return { trace, on, primitive }
}
const runRetry = async (strict, scenario, previous, timing = false, current = {}) => {
  const f = retryFixture(scenario, previous, current)
  const engine =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  const program = Effect.flatMap(Downloads, (service) => service.retryDownload('retry')).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation retry provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  const running =
    strict === true
      ? Effect.runPromise(
          program.pipe(
            Effect.match({
              onSuccess: (value) => ({ value }),
              onFailure: (error) => {
                assert.equal(error.original, original)
                return { error: error.original }
              }
            })
          )
        )
      : engine.retryDownload('retry').then(
          (value) => ({ value }),
          (error) => {
            assert.equal(error, original)
            return { error }
          }
        )
  const prefix = [...f.trace]
  let settled
  void running.then((value) => {
    settled = value
  })
  const snapshots = []
  if (timing) {
    snapshots.push({ trace: [...f.trace], settled })
    for (let turn = 0; turn < 25; turn++) {
      await Promise.resolve()
      snapshots.push({ trace: [...f.trace], settled })
    }
  }
  const result = await running
  return { prefix, result, trace: f.trace, snapshots }
}
test('manual retries refresh TikTok sign-in without losing the saved destination or format', async () => {
  for (const owner of [true, 'compatibility']) {
    for (const current of ['settings', 'dedicated', 'auto', undefined]) {
      const previous = { tiktokSignIn: 'dedicated', keep: 'saved' }
      const settings = current === undefined ? {} : { tiktokSignIn: current }
      const { trace } = await runRetry(owner, 'normal', previous, false, settings)
      const [, , options] = trace.find(([op]) => op === 'retry')
      assert.equal(options.settings.tiktokSignIn, current ?? 'auto')
      assert.equal(options.settings.keep, 'saved')
      assert.equal(options.format, 'retained')
      assert.equal(options.customDownloadPath, '/retained')
      assert.equal(previous.tiktokSignIn, 'dedicated')
      const completed = await runRetry(owner, 'social-completed', previous, false, settings)
      const [, added] = completed.trace.find(([op]) => op === 'add')
      assert.equal(added.input.options.settings.tiktokSignIn, current)
    }
  }
})

for (const scenario of [
  'normal',
  'cancelled',
  'ineligible',
  'missing',
  'social-completed',
  'social-add-failure',
  'start-failure',
  'get-failure',
  'settings-failure',
  'saved-settings-failure',
  'retry-failure'
]) {
  for (const previous of [
    { cookiesPath: '/stale', keep: 7 },
    undefined,
    null,
    'abc',
    '',
    '😀',
    ['one'],
    JSON.parse('{"__proto__":{"retain":true},"keep":7}'),
    { [Symbol.for('retained-setting')]: 3 },
    Object.defineProperty({}, 'keep', {
      enumerable: true,
      get: () => {
        throw original
      }
    })
  ]) {
    test(`native facade retry ${scenario} previous ${String(previous)} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runRetry(true, scenario, previous),
        await runRetry(false, scenario, previous)
      )
      assert.deepEqual(
        await runRetry('compatibility', scenario, previous, true),
        await runRetry(false, scenario, previous, true)
      )
    })
  }
}

const runControl = async (strict, method, scenario) => {
  const f = retryFixture(scenario)
  let resolve
  let reject
  const pending = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  const control =
    (name) =>
    (...args) => {
      f.trace.push([name, ...args])
      if (scenario === 'sync-throw') {
        throw original
      }
      return pending
    }
  f.primitive.pauseTask = control('pause')
  f.primitive.resumeTask = control('resume')
  f.primitive.error = (...args) => {
    f.trace.push(['error', ...args])
  }
  const engine =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  const program = Effect.flatMap(Downloads, (service) => service[method]('retry')).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation control provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  const result = Effect.runSync(
    (strict === true
      ? program
      : Effect.try({
          try: () => engine[method]('retry'),
          catch: (error) => ({ original: error })
        })
    ).pipe(
      Effect.match({
        onSuccess: (value) => ({ value }),
        onFailure: (failure) => {
          assert.equal(failure.original, original)
          return { error: failure.original }
        }
      })
    )
  )
  const snapshots = [[...f.trace]]
  // Missing/throwing branches never start a Promise action, so they have no rejection observer.
  if (scenario === 'reject') {
    reject(original)
  } else {
    resolve()
  }
  snapshots.push([...f.trace])
  for (let turn = 0; turn < 4; turn++) {
    await Promise.resolve()
    snapshots.push([...f.trace])
  }
  return { result, snapshots }
}
for (const method of ['pauseDownload', 'resumeDownload']) {
  for (const scenario of ['normal', 'missing', 'get-failure', 'sync-throw', 'reject']) {
    test(`native facade ${method} ${scenario} synchronous and Promise turns equal live f28d553c`, async () => {
      assert.deepEqual(
        await runControl(true, method, scenario),
        await runControl(false, method, scenario)
      )
      assert.deepEqual(
        await runControl('compatibility', method, scenario),
        await runControl(false, method, scenario)
      )
    })
  }
}

const playlistFixture = (scenario, title) => {
  const trace = []
  const settings = {
    downloadPath: '/downloads',
    browserForCookies: 'chrome',
    cookiesPath: '/cookies',
    proxy: 'http://proxy',
    embedThumbnail: true,
    embedMetadata: true
  }
  const entries = [
    {
      id: 'photo',
      index: 4,
      url: 'https://fixture.invalid/p',
      title: 'Photo',
      thumbnail: 'p',
      mediaKind: 'photo'
    },
    { id: 'video', index: 2, url: 'https://fixture.invalid/v', title: 'Video', mediaKind: 'video' },
    {
      id: 'record',
      index: 3,
      url: 'https://fixture.invalid/r',
      title: 'Record',
      thumbnail: 'r',
      mediaKind: 'recording'
    },
    { id: 'other', index: 1, url: 'https://fixture.invalid/o', title: 'Other' },
    {
      id: 'video2',
      index: 5,
      url: 'https://fixture.invalid/v2',
      title: 'Video 2',
      mediaKind: 'video'
    }
  ]
  if (scenario === 'sparse') {
    Reflect.deleteProperty(entries, 1)
  }
  let settingsReads = 0
  let adds = 0
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const on = (event) => {
    trace.push(['on', event])
    fail('subscribe-failure')
  }
  const primitive = {
    restoreActiveDownloads: () => {
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    startQueue: () => {
      trace.push(['start'])
      fail('start-sync-failure')
      return scenario === 'start-failure' ? Promise.reject(original) : Promise.resolve()
    },
    now: () => {
      trace.push(['now'])
      fail('now-failure')
      return 123_456
    },
    random: () => {
      trace.push(['random'])
      fail('random-failure')
      return 0.123_456_789
    },
    readSettings: () => {
      trace.push(['settings'])
      settingsReads++
      fail('settings-failure')
      return settings
    },
    joinPath: (...parts) => path.join(...parts),
    mkdir: (directory) => {
      trace.push(['mkdir', directory])
      fail('mkdir-failure')
    },
    warn: (...args) => {
      trace.push(['warn', ...args])
      fail('warn-failure')
    },
    error: (...args) => {
      trace.push(['error', ...args])
      fail('logger-failure')
    },
    addTask: (request) => {
      trace.push(['add', request])
      adds++
      fail('add-sync-failure')
      if (
        scenario === 'add-failure' ||
        (scenario === 'middle-add-failure' && adds === 2) ||
        scenario === 'logger-failure'
      ) {
        return Promise.reject(original)
      }
      if (scenario === 'mutate-settings') {
        settings.proxy = 'after-first-add'
      }
      return Promise.resolve({ id: `queue-${adds}` })
    }
  }
  const fetch = (url) => {
    trace.push(['fetch', url])
    fail('fetch-sync-failure')
    return scenario === 'fetch-failure'
      ? Promise.reject(original)
      : Promise.resolve({
          id: 'playlist',
          title,
          entryCount: scenario === 'empty' || scenario === 'warn-failure' ? 0 : 5,
          entries
        })
  }
  return {
    primitive,
    trace,
    on,
    fetch,
    convertSettings: toSharedSettings,
    settingsReads: () => settingsReads
  }
}
const runPlaylist = async (strict, scenario, options, title, timing = false) => {
  const f = playlistFixture(scenario, title)
  const base =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  const program = Effect.flatMap(Downloads, (service) =>
    service.startPlaylistDownload(options)
  ).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation playlist provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {
      fetchPlaylistInfo: (url) =>
        Effect.tryPromise({ try: () => f.fetch(url), catch: (original) => ({ original }) }),
      fetchPlaylistInfoRaw: (url) =>
        Effect.tryPromise({ try: () => f.fetch(url), catch: (original) => ({ original }) })
    })
  )
  const running =
    strict === true
      ? Effect.runPromise(
          program.pipe(
            Effect.match({
              onSuccess: (value) => ({ value }),
              onFailure: (failure) => {
                assert.equal(failure.original, original)
                return { error: failure.original }
              }
            })
          )
        )
      : base.startPlaylistDownload(options).then(
          (value) => ({ value }),
          (error) => {
            assert.equal(error, original)
            return { error }
          }
        )
  const prefix = [...f.trace]
  let settled = false
  const observed = running.then((value) => {
    settled = true
    return value
  })
  const snapshots = [{ trace: [...f.trace], settled }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], settled })
  }
  const result = await observed
  return {
    prefix,
    result,
    trace: f.trace,
    settingsReads: f.settingsReads(),
    ...(timing ? { snapshots } : {})
  }
}
for (const scenario of [
  'normal',
  'empty',
  'subscribe-failure',
  'start-sync-failure',
  'start-failure',
  'fetch-sync-failure',
  'fetch-failure',
  'now-failure',
  'random-failure',
  'settings-failure',
  'mkdir-failure',
  'warn-failure',
  'add-sync-failure',
  'add-failure',
  'middle-add-failure',
  'logger-failure',
  'mutate-settings'
]) {
  for (const selection of [
    {},
    { entryIds: ['photo', 'record', 'photo', 'missing'] },
    { entryIds: ['missing'] },
    { entryIds: [] },
    { startIndex: 4, endIndex: 2 },
    { startIndex: 0, endIndex: 0 },
    { startIndex: 999, endIndex: 999 }
  ]) {
    for (const type of ['video', 'audio']) {
      const options = {
        url: 'https://fixture.invalid/playlist',
        type,
        format: 'fmt',
        containerFormat: 'mkv',
        ...selection
      }
      test(`native facade playlist ${scenario} ${type} ${JSON.stringify(selection)} equals live f28d553c`, async () => {
        assert.deepEqual(
          await runPlaylist(true, scenario, options, ' A/B:  title? '),
          await runPlaylist(false, scenario, options, ' A/B:  title? ')
        )
        assert.deepEqual(
          await runPlaylist('compatibility', scenario, options, ' A/B:  title? ', true),
          await runPlaylist(false, scenario, options, ' A/B:  title? ', true)
        )
      })
    }
  }
}
for (const title of ['', ' \t ', 'a'.repeat(140), 'a\\b/c:*?"<>|', 'one\ntwo']) {
  for (const customDownloadPath of [undefined, null, '', '  ', ' /explicit/path ']) {
    const options = { url: 'https://fixture.invalid', type: 'audio', customDownloadPath }
    test(`native facade playlist path ${JSON.stringify(title)} ${JSON.stringify(customDownloadPath)} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runPlaylist(true, 'normal', options, title),
        await runPlaylist(false, 'normal', options, title)
      )
      assert.deepEqual(
        await runPlaylist('compatibility', 'normal', options, title, true),
        await runPlaylist(false, 'normal', options, title, true)
      )
    })
  }
}
test('native facade playlist sparse explicit selection equals live f28d553c', async () => {
  const options = { url: 'https://fixture.invalid', type: 'video', entryIds: ['photo', 'record'] }
  assert.deepEqual(
    await runPlaylist(true, 'sparse', options, 'Sparse'),
    await runPlaylist(false, 'sparse', options, 'Sparse')
  )
  assert.deepEqual(
    await runPlaylist('compatibility', 'sparse', options, 'Sparse', true),
    await runPlaylist(false, 'sparse', options, 'Sparse', true)
  )
})

const profileFixture = (scenario) => {
  const trace = []
  const settings = { downloadPath: '/downloads', cookiesPath: '/current', proxy: 'proxy' }
  const value = { count: 7, marker: 'provider identity' }
  if (scenario === 'opaque-count-throw') {
    Object.defineProperty(value, 'count', {
      get: () => {
        throw original
      }
    })
  }
  const fn =
    (name, async = false) =>
    (...args) => {
      trace.push([name, ...args])
      if (scenario === `${name}-throw`) {
        throw original
      }
      return async
        ? scenario === `${name}-reject`
          ? Promise.reject(original)
          : Promise.resolve(value)
        : value
    }
  const on = (event) => {
    trace.push(['on', event])
    if (scenario === 'subscribe-throw') {
      throw original
    }
  }
  const social = { get: fn('get'), list: fn('list'), map: fn('map'), stop: fn('stop', true) }
  const fansly = { list: fn('fansly-list'), enqueue: fn('fansly-enqueue', true) }
  const onlyfans = { list: fn('onlyfans-list'), enqueue: fn('onlyfans-enqueue', true) }
  const instagram = {
    list: fn('instagram-list'),
    cancel: fn('instagram-cancel'),
    inspect: fn('instagram-inspect', true)
  }
  const enqueueSocial = fn('social-enqueue', true)
  const enqueueInstagram = fn('instagram-enqueue', true)
  // Queue/inspector identity is asserted inside these adapters; omit them only from serialized traces.
  const queue = { tag: 'queue', on }
  const directory = () => '/default'
  const primitive = {
    restoreActiveDownloads: () => {
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    startQueue: fn('start', true),
    readSettings: () => {
      trace.push(['settings'])
      if (scenario === 'settings-throw') {
        throw original
      }
      return settings
    },
    getSocialProfile: social.get,
    listSocialProfiles: social.list,
    acquireSocialMapper: () => social.map,
    stopSocialProfile: social.stop,
    listFanslyProfiles: fansly.list,
    listOnlyFansProfiles: onlyfans.list,
    listInstagramProfiles: instagram.list,
    cancelInstagramProfileMapping: instagram.cancel,
    acquireInstagramInspect: () => instagram.inspect,
    enqueueFanslyProfile: (input) => fansly.enqueue(queue, input),
    enqueueOnlyFansProfile: (input) => onlyfans.enqueue(queue, input),
    acquireSocialEnqueue: () => (request, batch) => enqueueSocial(queue, request, batch),
    enqueueInstagramProfile: (input) =>
      enqueueInstagram({ queue, inspector: instagram, input, defaultDownloadDir: directory() })
  }
  return {
    trace,
    value,
    primitive,
    on,
    social,
    fansly,
    onlyfans,
    instagram,
    enqueueSocial,
    enqueueInstagram,
    directory,
    queue,
    convertSettings: toSharedSettings
  }
}
const runProfile = async (strict, method, scenario, args, timing = false) => {
  const f = profileFixture(scenario)
  const base =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  const program = Effect.flatMap(Downloads, (service) => {
    return method.startsWith('list') ? service[method] : service[method](...args)
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(
      DownloadsFacadeHost,
      new Proxy(f.primitive, {
        get: (target, property) => {
          if (Object.hasOwn(target, property)) {
            return target[property]
          }
          throw new Error(`Unexpected whole-operation profile provider ${String(property)}`)
        }
      })
    ),
    Effect.provideService(DesktopMetadata, {})
  )
  let running
  const success = (value) => {
    assert.equal(value, f.value)
    return scenario === 'opaque-count-throw' ? { retained: true } : { value }
  }
  const failure = (error) => {
    assert.equal(error, original)
    return { error }
  }
  if (strict === true) {
    running = Effect.runPromise(
      program.pipe(
        Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
      )
    )
  } else {
    // Capture the actual synchronous call before adopting any returned Promise.
    running = Effect.runSync(
      Effect.try({
        try: () => base[method](...args),
        catch: failure
      }).pipe(
        Effect.match({
          onSuccess: (value) => Promise.resolve(value).then(success, failure),
          onFailure: (value) => Promise.resolve(value)
        })
      )
    )
  }
  const prefix = [...f.trace]
  let settled = false
  const observed = running.then((value) => {
    settled = true
    return value
  })
  const snapshots = [{ trace: [...f.trace], settled }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], settled })
  }
  const result = await observed
  const normalize = (rows) =>
    rows.map((row) => {
      if (
        row[0] === 'fansly-enqueue' ||
        row[0] === 'onlyfans-enqueue' ||
        row[0] === 'social-enqueue'
      ) {
        assert.equal(row[1], f.queue, 'existing queue identity')
        return [row[0], ...row.slice(2)]
      }
      if (row[0] === 'instagram-enqueue') {
        const { queue: q, inspector, restoreMissing, ...rest } = row[1]
        assert.equal(restoreMissing, strict === 'compatibility' ? recoverSavedDownload : undefined)
        assert.equal(inspector, f.instagram)
        assert.equal(q, f.queue)
        return [row[0], rest]
      }
      return row
    })
  const trace = normalize(f.trace)
  return {
    prefix,
    result,
    trace,
    ...(timing
      ? {
          snapshots: snapshots.map((snapshot) => ({
            ...snapshot,
            trace: normalize(snapshot.trace)
          }))
        }
      : {})
  }
}
for (const [method, args, provider] of [
  ['getSocialProfile', ['https://fixture.invalid'], 'get'],
  ['listSocialProfiles', [], 'list'],
  ['mapSocialProfile', ['https://fixture.invalid', 'category'], 'map'],
  ['stopSocialProfile', ['https://fixture.invalid'], 'stop'],
  ['listFanslyProfiles', [], 'fansly-list'],
  ['listOnlyFansProfiles', [], 'onlyfans-list'],
  ['listInstagramProfiles', [], 'instagram-list'],
  ['cancelInstagramProfileMapping', ['https://fixture.invalid'], 'instagram-cancel'],
  ['inspectInstagramProfile', ['https://fixture.invalid', ['videos']], 'instagram-inspect'],
  ['downloadFanslyProfile', [{ url: 'https://fixture.invalid', ids: ['a'] }], 'fansly-enqueue'],
  ['downloadOnlyFansProfile', [{ url: 'https://fixture.invalid', ids: ['a'] }], 'onlyfans-enqueue'],
  [
    'downloadSocialMedia',
    [{ url: 'https://fixture.invalid', settings: { cookiesPath: '/stale' } }],
    'social-enqueue'
  ],
  [
    'startInstagramProfileDownload',
    [{ url: 'https://fixture.invalid', categories: ['videos'] }],
    'instagram-enqueue'
  ]
]) {
  for (const scenario of [
    'normal',
    'subscribe-throw',
    'start-throw',
    'start-reject',
    'settings-throw',
    `${provider}-throw`,
    ...(['downloadFanslyProfile', 'downloadOnlyFansProfile'].includes(method)
      ? ['opaque-count-throw']
      : []),
    ...(method.startsWith('download') ||
    method === 'startInstagramProfileDownload' ||
    method === 'stopSocialProfile' ||
    method === 'inspectInstagramProfile'
      ? [`${provider}-reject`]
      : [])
  ]) {
    test(`native facade profile ${method} ${scenario} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runProfile(true, method, scenario, args),
        await runProfile(false, method, scenario, args)
      )
      assert.deepEqual(
        await runProfile('compatibility', method, scenario, args, true),
        await runProfile(false, method, scenario, args, true)
      )
    })
  }
}

const postUrls = {
  x: 'https://x.com/owner/status/123',
  tiktok: 'https://www.tiktok.com/@owner/video/123',
  redgifs: 'https://www.redgifs.com/watch/validpost',
  facebook: 'https://www.facebook.com/reel/123',
  threads: 'https://www.threads.com/@owner/post/AbCde',
  pinterest: 'https://www.pinterest.com/pin/123456789/',
  vsco: 'https://vsco.co/owner/media/abcdef123456789012345678',
  snapchat: 'https://www.snapchat.com/@owner/spotlight/abcdefghijklmnopqrst'
}
const savedFixture = (platform, scenario) => {
  const trace = []
  let serial = 0
  let adds = 0
  let starts = 0
  let subscribed = false
  const settings = { downloadPath: '/saved', cookiesPath: 'current', proxy: 'proxy' }
  const profile = {
    platform,
    owner: 'owner',
    ...(scenario === 'with-profile-url' ? { profileUrl: 'https://fixture.invalid/owner' } : {}),
    categories: {
      posts: {
        items: [
          { id: 'second', url: postUrls[platform], title: 'second title', videos: 0 },
          { id: 'first', url: postUrls[platform], title: 'first title', videos: 2 }
        ]
      }
    }
  }
  if (scenario === 'invalid-url') {
    profile.categories.posts.items[0].url = 'https://wrong.invalid/post'
  }
  if (scenario === 'duplicate-items') {
    profile.categories.posts.items[1].id = 'second'
  }
  if (scenario === 'sparse') {
    Reflect.deleteProperty(profile.categories.posts.items, '1')
  }
  const fail = (name) => {
    if (scenario === `${name}-throw`) {
      throw original
    }
  }
  const on = (event) => {
    trace.push(['on', event])
    fail('subscribe')
  }
  const social = {
    get: (url) => {
      trace.push(['get', url])
      fail('get')
      return profile
    }
  }
  const enqueueSocial = (queueArg, request, batch) => {
    assert.equal(queueArg, queue)
    trace.push(['social-add', request, batch])
    fail('social-add')
    adds += 1
    if (scenario === 'social-add-reject' || (scenario === 'middle-reject' && adds === 2)) {
      return Promise.reject(original)
    }
    return Promise.resolve({
      ids: Array.from({ length: adds }, (_value, index) => `asset-${index}`)
    })
  }
  const primitive = {
    getSocialProfile: social.get,
    restoreActiveDownloads: () => {
      if (subscribed) {
        return
      }
      subscribed = true
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    uuid: () => {
      trace.push(['uuid'])
      fail('uuid')
      serial += 1
      return `uuid-${serial}`
    },
    readSettings: () => {
      trace.push(['settings'])
      fail('settings')
      return settings
    },
    startQueue: () => {
      trace.push(['start'])
      starts += 1
      fail('start')
      return scenario === 'start-reject' || (scenario === 'second-start-reject' && starts === 2)
        ? Promise.reject(original)
        : Promise.resolve()
    },
    addTask: (request) => {
      trace.push(['add', request])
      fail('add')
      adds += 1
      if (scenario === 'add-reject' || (scenario === 'middle-reject' && adds === 2)) {
        return Promise.reject(original)
      }
      if (scenario === 'settings-mutate') {
        settings.cookiesPath = 'updated'
      }
      return Promise.resolve({ id: request.id })
    },
    acquireSocialEnqueue: () => (request, batch) => enqueueSocial(queue, request, batch)
  }
  const queue = { on, add: primitive.addTask }
  return { trace, primitive, social, queue, on, enqueueSocial, convertSettings: toSharedSettings }
}
const runSaved = async (
  strict,
  platform,
  scenario,
  ids,
  destination,
  category = 'posts',
  timing = false
) => {
  const f = savedFixture(platform, scenario)
  let running
  const success = (value) => ({ value })
  const failure = (error) => {
    if (error === original) {
      return { original: true }
    }
    assert.equal(error.constructor, Error)
    return { name: error.name, message: error.message }
  }
  if (strict === true) {
    const program = Effect.flatMap(Downloads, (service) =>
      service.downloadSocialProfileItems({ url: 'profile', category, ids, destination })
    ).pipe(
      Effect.provide(layer),
      Effect.provideService(
        DownloadsFacadeHost,
        new Proxy(f.primitive, {
          get: (target, property) => {
            if (Object.hasOwn(target, property)) {
              return target[property]
            }
            throw new Error(`Unexpected whole-operation saved-profile provider ${String(property)}`)
          }
        })
      ),
      Effect.provideService(DesktopMetadata, {}),
      Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
    )
    running = Effect.runPromise(program)
  } else {
    running = loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
      .downloadSocialProfileItems('profile', category, ids, destination)
      .then(success, failure)
  }
  const prefix = [...f.trace]
  let settled = false
  const observed = running.then((value) => {
    settled = true
    return value
  })
  const snapshots = [{ trace: [...f.trace], settled }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], settled })
  }
  const result = await observed
  return { prefix, result, trace: f.trace, ...(timing ? { snapshots } : {}) }
}
for (const platform of Object.keys(postUrls)) {
  assert.ok(isMappedProfilePostUrl(platform, postUrls[platform]), `valid ${platform} post fixture`)
  test(`saved ${platform} admission records the original account and each selected post`, async () => {
    const args = [platform, 'with-profile-url', ['first', 'second'], '/saved', 'posts']
    const expected = await runSaved(false, ...args)
    const admissions = expected.trace.filter(([event]) => event === 'add' || event === 'social-add')
    assert.equal(admissions.length, 2)
    for (const [index, [event, request]] of admissions.entries()) {
      const options = event === 'add' ? request.input.options : request
      options.sourceContext = {
        version: 1,
        site: platform,
        account: 'https://fixture.invalid/owner',
        listing: 'posts',
        post: ['second', 'first'][index]
      }
    }
    assert.deepEqual(await runSaved(true, ...args), expected)
    assert.deepEqual(await runSaved('compatibility', ...args), expected)
  })
  for (const scenario of [
    'normal',
    'invalid-url',
    'duplicate-items',
    'sparse',
    'get-throw',
    'uuid-throw',
    'subscribe-throw',
    'start-throw',
    'start-reject',
    'settings-throw',
    'add-throw',
    'add-reject',
    'social-add-throw',
    'social-add-reject',
    'middle-reject',
    'settings-mutate',
    'second-start-reject'
  ]) {
    for (const [ids, destination, category] of [
      [['first', 'second'], undefined, 'posts'],
      [['second', 'second'], ' /explicit ', 'posts'],
      [[], '', 'missing'],
      [['absent'], null, 'posts'],
      [['second'], '   ', 'posts']
    ]) {
      test(`native facade saved items ${platform} ${scenario} ${JSON.stringify([ids, destination, category])} equals live f28d553c`, async () => {
        assert.deepEqual(
          await runSaved(true, platform, scenario, ids, destination, category),
          await runSaved(false, platform, scenario, ids, destination, category)
        )
        assert.deepEqual(
          await runSaved('compatibility', platform, scenario, ids, destination, category, true),
          await runSaved(false, platform, scenario, ids, destination, category, true)
        )
      })
    }
  }
}

const cancellationFixture = (scenario) => {
  const trace = []
  const pending = new Map()
  const marker = { cancelled: false, identity: 'identity' }
  const tasks = new Map([
    ['running', { id: 'running', status: 'running', kind: 'video', createdAt: 5 }],
    ['paused', { id: 'paused', status: 'paused', kind: 'audio', createdAt: 3 }],
    ['completed', { id: 'completed', status: 'completed', kind: 'video', createdAt: 9 }],
    ['hidden', { id: 'hidden', status: 'running', kind: 'transcription', createdAt: 10 }],
    ['pending', { id: 'pending', status: 'queued', kind: 'video', createdAt: 7 }]
  ])
  if (scenario !== 'no-pending') {
    pending.set('pending', marker)
  }
  if (scenario === 'pending-only') {
    tasks.clear()
    pending.set('other-pending', { cancelled: false, identity: null })
  }
  const fail = (name) => {
    if (scenario === `${name}-throw`) {
      throw original
    }
  }
  const on = (event) => {
    trace.push(['on', event])
    fail('subscribe')
  }
  let subscribed = false
  let settleCancel
  const held = new Promise((resolve) => {
    settleCancel = resolve
  })
  const queue = {
    on,
    list: (options) => {
      trace.push(['list', options])
      fail('list')
      return { tasks: [...tasks.values()], nextCursor: null }
    },
    get: (id) => {
      trace.push(['get', id])
      fail('get')
      return tasks.get(id)
    },
    cancel: (id, reason) => {
      trace.push(['cancel', id, reason])
      fail('cancel')
      if (scenario === 'cancel-reject' || (scenario === 'one-reject' && id === 'running')) {
        return Promise.reject(original)
      }
      if (scenario === 'removed-reject') {
        tasks.delete(id)
        return Promise.reject(original)
      }
      if (scenario === 'terminal-reject') {
        tasks.get(id).status = 'completed'
        return Promise.reject(original)
      }
      return scenario === 'held' ? held : Promise.resolve()
    }
  }
  const emitCancelled = (id) => {
    trace.push(['cancelled', id, pending.has(id), marker.cancelled])
    fail('emit')
    if (scenario === 'replacement') {
      pending.set(id, { cancelled: false, identity: 'replacement' })
    }
  }
  const primitive = {
    restoreActiveDownloads: () => {
      if (subscribed) {
        return
      }
      subscribed = true
      for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
        on(event)
      }
    },
    getPendingStart: (id) => pending.get(id),
    deletePendingStart: (id) => {
      pending.delete(id)
    },
    pendingStartIds: () => [...pending.keys()],
    emitCancelled,
    getTask: queue.get,
    cancelTask: queue.cancel,
    queueList: queue.list,
    projectActive: (task) => {
      trace.push(['project', task.id])
      fail('project')
      return task
    },
    error: (message, error) => {
      assert.equal(error, original)
      trace.push(['error', message])
      fail('error')
    }
  }
  return { trace, pending, marker, queue, on, primitive, emitCancelled, settleCancel }
}
const runCancellation = async (strict, method, scenario, id, timing = false) => {
  const f = cancellationFixture(scenario)
  const base =
    strict === true ? undefined : loadBase(f, strict === 'compatibility' ? currentFacadeCode : code)
  if (base) {
    base.pendingStarts = f.pending
    base.on('download-cancelled', f.emitCancelled)
  }
  const success = (value) => ({ value })
  const failure = (error) => {
    assert.equal(error, original)
    return { original: true }
  }
  const running =
    strict === true
      ? Effect.runPromise(
          Effect.flatMap(Downloads, (service) =>
            method === 'cancelDownload' ? service.cancelDownload(id) : service.cancelAllDownloads
          ).pipe(
            Effect.provide(layer),
            Effect.provideService(
              DownloadsFacadeHost,
              new Proxy(f.primitive, {
                get: (target, property) => {
                  if (Object.hasOwn(target, property)) {
                    return target[property]
                  }
                  throw new Error(
                    `Unexpected whole-operation cancellation provider ${String(property)}`
                  )
                }
              })
            ),
            Effect.provideService(DesktopMetadata, {}),
            Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
          )
        )
      : base[method](id).then(success, failure)
  const prefix = [...f.trace]
  let settled = false
  const observed = running.then((result) => {
    settled = true
    return result
  })
  const snapshots = []
  if (timing) {
    snapshots.push({ trace: [...f.trace], settled })
  }
  for (let turn = 0; turn < (timing ? 30 : 5); turn += 1) {
    await Promise.resolve()
    if (timing) {
      snapshots.push({ trace: [...f.trace], settled })
    }
  }
  const beforeRelease = { trace: [...f.trace], settled }
  f.settleCancel()
  if (timing) {
    snapshots.push({ trace: [...f.trace], settled })
    for (let turn = 0; turn < 30; turn++) {
      await Promise.resolve()
      snapshots.push({ trace: [...f.trace], settled })
    }
  }
  const result = await observed
  return {
    prefix,
    snapshots,
    beforeRelease,
    result,
    trace: f.trace,
    pending: [...f.pending],
    marker: f.marker
  }
}
for (const scenario of [
  'normal',
  'no-pending',
  'pending-only',
  'subscribe-throw',
  'get-throw',
  'list-throw',
  'project-throw',
  'cancel-throw',
  'cancel-reject',
  'error-throw',
  'emit-throw',
  'one-reject',
  'removed-reject',
  'terminal-reject',
  'replacement',
  'held'
]) {
  for (const id of ['pending', 'running', 'completed', 'absent']) {
    test(`native facade cancel ${scenario} ${id} equals live f28d553c`, async () => {
      assert.deepEqual(
        await runCancellation(true, 'cancelDownload', scenario, id),
        await runCancellation(false, 'cancelDownload', scenario, id)
      )
      assert.deepEqual(
        await runCancellation('compatibility', 'cancelDownload', scenario, id, true),
        await runCancellation(false, 'cancelDownload', scenario, id, true)
      )
    })
  }
  test(`native facade cancel all ${scenario} equals live f28d553c`, async () => {
    assert.deepEqual(
      await runCancellation(true, 'cancelAllDownloads', scenario),
      await runCancellation(false, 'cancelAllDownloads', scenario)
    )
    assert.deepEqual(
      await runCancellation('compatibility', 'cancelAllDownloads', scenario, undefined, true),
      await runCancellation(false, 'cancelAllDownloads', scenario, undefined, true)
    )
  })
}

const supplierCode = (
  await transform(
    readFileSync(
      new URL('../src/main/lib/legacy/DownloadsFacade.entry.ts', import.meta.url),
      'utf8'
    ),
    { loader: 'ts', format: 'cjs' }
  )
).code
const loadActualSupplier = (f) => {
  const imports = {
    'node:crypto': {},
    'node:fs': {},
    'node:path': path,
    '@vidbee/downloader-core-legacy': {},
    '@vidbee/downloader-core-legacy/fansly-profile': { FanslyCommandSchema },
    // Owner-approved addition (PLAN.md amendments 2026-12-05): the profile-mapping job queue
    // helpers. These reads never list or cancel a mapping job.
    '@vidbee/downloader-core-legacy/mapping-jobs': {},
    '@vidbee/downloader-core-legacy/social-media': { SocialMediaOptionsSchema },
    '@vidbee/downloader-core-legacy/social-media-service': { downloadSocialMedia: f.enqueueSocial },
    'effect/Layer': Layer,
    'effect/Effect': Effect,
    '../../../compatibility/shared/utils/pending-download': {},
    '../../../shared/utils/video-info-metadata': {},
    '../DownloadsControl.driver.js': Control,
    '../DesktopMetadata.layer.js': {},
    '../MediaFiles.driver.js': {},
    '../yt-dlp-info': {},
    'effect/Schema': S,
    '../../../shared/Downloads.model.js': {},
    '../../settings.compatibility': { settingsManager: { getAll: f.primitive.readSettings } },
    '../../utils/logger': { scopedLoggers: { download: {} } },
    '../command-utils': { toSharedSettings },
    '../DownloadsFacadeHost.service.js': { DownloadsFacadeHost },
    './DownloadsCleanup.entry': {},
    './DownloadReconciliation.entry': { recoverSavedDownload },
    '../gallery-dl-manager': {},
    '../projection': {},
    '../social-profile-manager': { getSocialProfileManager: f.acquireSocial },
    '../social-session-manager': {},
    '../task-queue-host': {
      getDesktopTaskQueue: f.acquireQueue,
      startDesktopTaskQueue: f.primitive.startQueue,
      getDesktopFanslyProfiles: () => f.acquireFansly(),
      getDesktopOnlyFansProfiles: () => f.acquireOnlyFans(),
      getDesktopInstagramProfileInspector: () =>
        f.acquireInstagram ? f.acquireInstagram() : f.instagram
    },
    './download-facade.js': {
      downloadEngine: { restoreActiveDownloads: f.primitive.restoreActiveDownloads }
    }
  }
  const module = { exports: {} }
  new Function('module', 'exports', 'require', supplierCode)(module, module.exports, (id) => {
    assert.ok(Object.hasOwn(imports, id), `supplier import ${id}`)
    return imports[id]
  })
  return module.exports.facadeHostLayer
}
const runAcquisition = async (strict, method, scenario) => {
  const f = profileFixture(scenario)
  let acquisitions = 0
  let subscribed = false
  f.acquireQueue = () => {
    acquisitions += 1
    f.trace.push(['acquire-queue', acquisitions])
    if (
      (scenario === 'subscribe-acquire-throw' && acquisitions === 1) ||
      (scenario === 'enqueue-acquire-throw' && acquisitions === 2)
    ) {
      throw original
    }
    return f.queue
  }
  f.acquireSocial = () => {
    f.trace.push(['acquire-manager'])
    if (scenario === 'manager-acquire-throw') {
      throw original
    }
    return f.social
  }
  const map = f.social.map
  Object.defineProperty(f.social, 'map', {
    get: () => {
      f.trace.push(['map-method'])
      if (scenario === 'map-method-throw') {
        throw original
      }
      return map
    }
  })
  f.primitive.restoreActiveDownloads = () => {
    if (subscribed) {
      return
    }
    subscribed = true
    const queue = f.acquireQueue()
    for (const event of ['task-removed', 'snapshot-changed', 'transition', 'progress', 'log']) {
      queue.on(event)
    }
  }
  const categories = ['videos']
  const args =
    method === 'mapSocialProfile'
      ? ['profile', 'posts']
      : method === 'inspectInstagramProfile'
        ? ['profile', categories]
        : [{ url: 'post', categories, settings: { cookiesPath: 'stale' } }]
  const success = (value) => {
    assert.equal(value, f.value)
    return { success: true }
  }
  const failure = (error) => {
    assert.equal(error, original)
    return { failure: true }
  }
  let running
  if (strict === true) {
    running = Effect.runPromise(
      Effect.flatMap(Downloads, (service) =>
        service[method](
          ...(method === 'downloadSocialMedia' ? [socialRequestFromWire(args[0])] : args)
        )
      ).pipe(
        Effect.provide(layer),
        Effect.provide(loadActualSupplier(f)),
        Effect.provideService(DesktopMetadata, {}),
        Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
      )
    )
  } else {
    running = Effect.runSync(
      Effect.try({
        try: () => loadBase(f, strict === 'current' ? currentFacadeCode : code)[method](...args),
        catch: failure
      }).pipe(
        Effect.match({
          onSuccess: (value) => Promise.resolve(value).then(success, failure),
          onFailure: (value) => Promise.resolve(value)
        })
      )
    )
  }
  const normalize = (trace) =>
    trace.map((row) => {
      if (row[0] === 'social-enqueue') {
        assert.equal(row[1], f.queue)
        assert.equal(row[2].categories, categories, 'original social categories identity')
        return [row[0], ...row.slice(2)]
      }
      if (row[0] === 'instagram-inspect') {
        assert.equal(row[3], categories, 'original inspection categories identity')
      }
      return row
    })
  const prefix = normalize([...f.trace])
  const result = await running
  return { prefix, result, trace: normalize(f.trace) }
}
for (const method of ['mapSocialProfile', 'downloadSocialMedia', 'inspectInstagramProfile']) {
  for (const scenario of [
    'normal',
    'manager-acquire-throw',
    'map-method-throw',
    'settings-throw',
    'map-throw',
    'subscribe-acquire-throw',
    'enqueue-acquire-throw',
    'start-throw',
    'start-reject',
    'social-enqueue-throw',
    'social-enqueue-reject',
    'instagram-inspect-throw',
    'instagram-inspect-reject'
  ]) {
    test(`actual facade supplier ${method} ${scenario} acquisition equals live f28d553c`, async () => {
      assert.deepEqual(
        await runAcquisition(true, method, scenario),
        await runAcquisition(false, method, scenario)
      )
      assert.deepEqual(
        await runAcquisition('current', method, scenario),
        await runAcquisition(false, method, scenario)
      )
    })
  }
}

const observeControlProviders = async (compiled, method, scenario, previous) => {
  const f = retryFixture('normal', previous)
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const primitive = f.primitive
  const queue = {}
  for (const [name, action] of [
    ['on', f.on],
    ['get', primitive.getTask],
    ['pause', primitive.pauseTask],
    ['resume', primitive.resumeTask],
    ['add', primitive.addTask],
    ['retryManual', primitive.retryTask]
  ]) {
    Object.defineProperty(queue, name, {
      get: () => {
        f.trace.push(['acquire', name])
        fail(`acquire-${name}`)
        return function (...args) {
          assert.equal(this, queue, `${name} receiver`)
          fail(`call-${name}`)
          if (name === 'pause' || name === 'resume') {
            f.trace.push([name, ...args])
            return held
          }
          if (name === 'retryManual' && scenario === 'held-retry') {
            f.trace.push(['retry', ...args])
            return held
          }
          return action(...args)
        }
      }
    })
  }
  f.acquireQueue = () => {
    f.trace.push(['acquire-queue'])
    fail('acquire-queue')
    return queue
  }
  primitive.startQueue = () => {
    f.trace.push(['start'])
    fail('start-throw')
    if (scenario === 'start-reject') {
      return Promise.reject(original)
    }
    return scenario === 'held-start' ? held : Promise.resolve()
  }
  primitive.error = (...args) => {
    f.trace.push(['error', ...args])
  }
  const engine = loadBase(f, compiled)
  let outcome
  let returned
  try {
    returned = engine[method]('retry')
  } catch (error) {
    if (error !== original) {
      throw error
    }
    outcome = { thrown: error }
  }
  if (returned instanceof Promise) {
    void returned.then(
      (value) => {
        outcome = { value }
      },
      (error) => {
        assert.equal(error, original)
        outcome = { rejected: error }
      }
    )
  } else if (outcome === undefined) {
    outcome = { value: returned }
  }
  const snapshots = [{ trace: [...f.trace], outcome }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], outcome })
  }
  release()
  snapshots.push({ trace: [...f.trace], outcome })
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], outcome })
  }
  assert.ok(outcome, 'control must settle after release')
  return snapshots
}
for (const method of ['pauseDownload', 'resumeDownload', 'retryDownload']) {
  for (const scenario of [
    'normal',
    'acquire-queue',
    'acquire-on',
    'call-on',
    'acquire-get',
    'call-get',
    'acquire-pause',
    'call-pause',
    'acquire-resume',
    'call-resume',
    'start-throw',
    'start-reject',
    'held-start',
    'held-retry',
    'acquire-retryManual',
    'call-retryManual'
  ]) {
    test(`actual facade control ${method} ${scenario} acquisition and all Promise turns equal live base`, async () => {
      const expected = await observeControlProviders(code, method, scenario, { keep: 1 })
      const actual = await observeControlProviders(currentFacadeCode, method, scenario, { keep: 1 })
      assert.equal(actual.length, expected.length)
      for (let turn = 0; turn < expected.length; turn++) {
        assert.deepEqual(actual[turn], expected[turn], `control observation ${turn}`)
      }
    })
  }
}

const observeCancellationProviders = async (compiled, method, scenario, id) => {
  const f = cancellationFixture(scenario === 'held' ? 'held' : 'normal')
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const queue = {}
  for (const name of ['on', 'list', 'get', 'cancel']) {
    Object.defineProperty(queue, name, {
      get: () => {
        f.trace.push(['acquire', name])
        fail(`acquire-${name}`)
        return function (...args) {
          assert.equal(this, queue, `${name} receiver`)
          fail(`call-${name}`)
          return f.queue[name](...args)
        }
      }
    })
  }
  f.acquireQueue = () => {
    f.trace.push(['acquire-queue'])
    fail('acquire-queue')
    return queue
  }
  for (const name of ['get', 'delete', 'keys']) {
    const action = f.pending[name].bind(f.pending)
    Object.defineProperty(f.pending, name, {
      get: () => {
        f.trace.push(['acquire-pending', name])
        fail(`pending-${name}`)
        return action
      }
    })
  }
  const engine = loadBase(f, compiled)
  engine.pendingStarts = f.pending
  engine.on('download-cancelled', f.emitCancelled)
  let outcome
  const running = engine[method](id)
  assert.ok(running instanceof Promise, 'cancellation retains Promise signature')
  void running.then(
    (value) => {
      outcome = { value }
    },
    (error) => {
      assert.equal(error, original)
      outcome = { rejected: error }
    }
  )
  const snapshots = [{ trace: [...f.trace], outcome, cancelled: f.marker.cancelled }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], outcome, cancelled: f.marker.cancelled })
  }
  f.settleCancel()
  snapshots.push({ trace: [...f.trace], outcome, cancelled: f.marker.cancelled })
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], outcome, cancelled: f.marker.cancelled })
  }
  assert.ok(outcome, 'cancellation settles after durable acknowledgement')
  return snapshots
}
for (const method of ['cancelDownload', 'cancelAllDownloads']) {
  for (const id of ['pending', 'running', 'absent']) {
    for (const scenario of [
      'normal',
      'held',
      'acquire-queue',
      'acquire-on',
      'call-on',
      'acquire-get',
      'call-get',
      'acquire-list',
      'call-list',
      'acquire-cancel',
      'call-cancel',
      'pending-get',
      'pending-delete',
      'pending-keys'
    ]) {
      test(`actual facade ${method} ${id} ${scenario} provider acquisition and all Promise turns equal live base`, async () => {
        const expected = await observeCancellationProviders(code, method, scenario, id)
        const actual = await observeCancellationProviders(currentFacadeCode, method, scenario, id)
        assert.equal(actual.length, expected.length)
        for (let turn = 0; turn < expected.length; turn++) {
          assert.deepEqual(actual[turn], expected[turn], `cancellation observation ${turn}`)
        }
      })
    }
  }
}

const observeProfileAdmission = async (compiled, method, scenario, wire = false) => {
  const f = profileFixture('normal')
  const providerName = method === 'downloadFanslyProfile' ? 'fansly' : 'onlyfans'
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const provider = {}
  Object.defineProperty(provider, 'enqueue', {
    get: () => {
      f.trace.push(['acquire-enqueue'])
      fail('acquire-enqueue')
      return function (queue, input) {
        assert.equal(this, provider, 'profile provider receiver')
        assert.equal(queue, f.queue, 'profile queue identity')
        assert.equal(input, request, 'profile input identity')
        f.trace.push(['enqueue', input])
        fail('enqueue-throw')
        if (scenario === 'enqueue-reject') {
          return Promise.reject(original)
        }
        return scenario === 'held-enqueue' ? held : Promise.resolve(f.value)
      }
    }
  })
  Object.defineProperty(f, providerName, {
    get: () => {
      f.trace.push(['acquire-provider'])
      fail('acquire-provider')
      return provider
    }
  })
  f.acquireQueue = () => {
    f.trace.push(['acquire-queue'])
    fail('acquire-queue')
    return f.queue
  }
  f.primitive.startQueue = () => {
    f.trace.push(['start'])
    fail('start-throw')
    if (scenario === 'start-reject') {
      return Promise.reject(original)
    }
    return scenario === 'held-start' ? held : Promise.resolve()
  }
  const on = f.queue.on
  Object.defineProperty(f.queue, 'on', {
    get: () => {
      f.trace.push(['acquire-on'])
      fail('acquire-on')
      return function (...args) {
        assert.equal(this, f.queue, 'subscription receiver')
        fail('subscribe-throw')
        return on(...args)
      }
    }
  })
  const settings = f.primitive.readSettings
  f.primitive.readSettings = () => {
    fail('settings-throw')
    return settings()
  }
  const directory = f.directory
  f.directory = () => {
    f.trace.push(['directory'])
    fail('directory-throw')
    return directory()
  }
  const enqueueResult = (input, batch) => {
    f.trace.push(['enqueue', input, batch])
    assert.equal(input.categories, request.categories, 'original category identity')
    assert.equal(input.settings.cookiesPath, '/current', 'current authentication overlay')
    fail('enqueue-throw')
    if (scenario === 'enqueue-reject') {
      return Promise.reject(original)
    }
    return scenario === 'held-enqueue' ? held : Promise.resolve(f.value)
  }
  f.enqueueSocial = (queue, input, batch) => {
    assert.equal(queue, f.queue, 'social queue identity')
    return enqueueResult(input, batch)
  }
  f.enqueueInstagram = ({ queue, inspector, input, defaultDownloadDir }) => {
    assert.equal(queue, f.queue, 'Instagram queue identity')
    assert.equal(inspector, f.instagram, 'Instagram inspector identity')
    assert.equal(defaultDownloadDir, '/default')
    return enqueueResult(input)
  }
  const engine = loadBase(f, compiled)
  const request = {
    url: 'https://fixture.invalid/profile',
    ids: ['one'],
    categories: ['videos'],
    settings: { cookiesPath: '/stale' },
    retained: {}
  }
  let outcome
  if (wire) {
    for (const field of Object.keys(request)) {
      const value = request[field]
      Object.defineProperty(request, field, {
        enumerable: true,
        get: () => {
          f.trace.push(['request-field', field])
          fail(`request-${field}-throw`)
          return value
        }
      })
    }
  }
  const running = engine[method](
    wire && compiled === currentFacadeCode ? socialRequestFromWire(request) : request
  )
  assert.ok(running instanceof Promise, 'profile admission retains Promise signature')
  void running.then(
    (value) => {
      assert.equal(value, scenario === 'held-enqueue' ? undefined : f.value, 'result identity')
      outcome = { value }
    },
    (error) => {
      outcome = { rejected: error }
    }
  )
  const snapshots = [{ trace: [...f.trace], outcome }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], outcome })
  }
  release()
  snapshots.push({ trace: [...f.trace], outcome })
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: [...f.trace], outcome })
  }
  assert.ok(outcome, 'profile admission settles after release')
  if (Object.hasOwn(outcome, 'rejected')) {
    assert.equal(outcome.rejected, original, 'original profile failure')
  }
  return snapshots
}
for (const method of [
  'downloadFanslyProfile',
  'downloadOnlyFansProfile',
  'downloadSocialMedia',
  'startInstagramProfileDownload'
]) {
  for (const scenario of [
    'normal',
    'acquire-queue',
    'acquire-on',
    'subscribe-throw',
    'start-throw',
    'start-reject',
    'held-start',
    'acquire-provider',
    'acquire-enqueue',
    'enqueue-throw',
    'settings-throw',
    'directory-throw',
    'enqueue-reject',
    'held-enqueue'
  ]) {
    test(`actual facade profile admission ${method} ${scenario} acquisition and every Promise turn equal live base`, async () => {
      const expected = await observeProfileAdmission(code, method, scenario)
      const actual = await observeProfileAdmission(currentFacadeCode, method, scenario)
      assert.equal(actual.length, expected.length)
      for (let turn = 0; turn < expected.length; turn++) {
        assert.deepEqual(actual[turn], expected[turn], `profile admission observation ${turn}`)
      }
    })
  }
}

const observePlaylistAdmission = async (compiled, scenario) => {
  const f = playlistFixture('normal', 'Playlist / fixture')
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const start = f.primitive.startQueue
  f.primitive.startQueue = () => {
    const result = start()
    if (scenario === 'held-start') {
      return held
    }
    return result
  }
  const fetch = f.fetch
  f.fetch = (url) => {
    const result = fetch(url)
    if (scenario === 'held-fetch') {
      return held.then(() => result)
    }
    return result
  }
  let addCalls = 0
  const add = f.primitive.addTask
  f.queue = { on: f.on }
  Object.defineProperty(f.queue, 'add', {
    get: () => {
      f.trace.push(['acquire-add'])
      fail('acquire-add')
      return function (request) {
        assert.equal(this, f.queue, 'playlist queue receiver')
        addCalls++
        const result = add(request)
        if (scenario === 'held-add' && addCalls === 1) {
          return held.then(() => result)
        }
        if (scenario === 'result-id') {
          return Promise.resolve(
            Object.defineProperty({}, 'id', {
              get: () => {
                throw original
              }
            })
          )
        }
        return result
      }
    }
  })
  let acquisitions = 0
  f.acquireQueue = () => {
    acquisitions++
    f.trace.push(['acquire-queue', acquisitions])
    if (acquisitions > 1) {
      fail('acquire-queue')
    }
    return f.queue
  }
  f.convertSettings = (settings) => {
    f.trace.push(['convert-settings'])
    fail('convert-settings')
    return toSharedSettings(settings)
  }
  const facade = loadBase(f, compiled)
  const fetchMethod = facade.getPlaylistInfo
  Object.defineProperty(facade, 'getPlaylistInfo', {
    get: () => {
      f.trace.push(['acquire-fetch'])
      fail('acquire-fetch')
      return function (url) {
        assert.equal(this, facade, 'playlist metadata receiver')
        return fetchMethod.call(this, url)
      }
    }
  })
  const options = { url: 'https://fixture.invalid/playlist', type: 'video' }
  for (const field of [
    'url',
    'entryIds',
    'startIndex',
    'endIndex',
    'customDownloadPath',
    'type',
    'format',
    'containerFormat'
  ]) {
    const value = options[field]
    Object.defineProperty(options, field, {
      get: () => {
        f.trace.push(['option', field])
        fail(`option-${field}`)
        return value
      }
    })
  }
  let settled = false
  let outcome
  const running = facade.startPlaylistDownload(options).then(
    (value) => {
      settled = true
      outcome = { value }
    },
    (error) => {
      assert.equal(error, original)
      settled = true
      outcome = { error }
    }
  )
  const observations = [{ trace: [...f.trace], settled, outcome }]
  const observeTurns = async () => {
    for (let turn = 0; turn < 30; turn++) {
      await Promise.resolve()
      observations.push({ trace: [...f.trace], settled, outcome })
    }
  }
  await observeTurns()
  release()
  await observeTurns()
  await running
  return observations
}
for (const scenario of [
  'normal',
  'held-start',
  'held-fetch',
  'held-add',
  'acquire-queue',
  'acquire-add',
  'acquire-fetch',
  'convert-settings',
  'result-id',
  'option-url',
  'option-entryIds',
  'option-startIndex',
  'option-endIndex',
  'option-customDownloadPath',
  'option-type',
  'option-format',
  'option-containerFormat'
]) {
  test(`shared playlist admission ${scenario} acquisition and every Promise turn equal live f28d553c`, async () => {
    const actual = await observePlaylistAdmission(currentFacadeCode, scenario)
    const expected = await observePlaylistAdmission(code, scenario)
    assert.equal(actual.length, expected.length)
    for (let turn = 0; turn < actual.length; turn++) {
      const { trace, ...result } = actual[turn]
      // The address is read once more, before the first entry is queued, to name its channel.
      const fetched = trace.findIndex(([event]) => event === 'fetch')
      const extra = trace.findIndex(
        ([event, field], index) =>
          fetched >= 0 && index > fetched && event === 'option' && field === 'url'
      )
      const same = { ...result, trace: trace.filter((_event, index) => index !== extra) }
      assert.deepEqual(same, expected[turn], `playlist observation ${turn}`)
    }
  })
}

test('a followed saved-post request names each admitted task, and the saved one for a repeat', async () => {
  const queued = async (platform, saved) => {
    const f = savedFixture(platform, 'normal')
    const tasks = new Map()
    const { add } = f.queue
    f.queue.add = async (request) => {
      if (request.input.kind === 'video' && saved) {
        return { id: saved }
      }
      tasks.set(request.id, { id: request.id })
      return await add(request)
    }
    f.queue.get = (id) => tasks.get(id)
    f.queue.findDuplicateDownload = ({ url, kind }) =>
      saved && kind === 'video' && url === postUrls[platform] ? { id: saved } : undefined
    const named = []
    const result = await loadBase(f, currentFacadeCode).queueSocialProfileItems(
      'profile',
      'posts',
      ['first', 'second'],
      undefined,
      (ids) => named.push(ids)
    )
    assert.equal(typeof result.count, 'number')
    return { named, added: f.trace.filter(([event]) => event === 'add').map(([, { id }]) => id) }
  }
  const fresh = await queued('vsco')
  assert.equal(fresh.added.length, 2)
  assert.deepEqual(
    fresh.named,
    fresh.added.map((id) => [id])
  )
  assert.deepEqual((await queued('redgifs', 'saved')).named, [['saved'], ['saved']])
  assert.deepEqual((await queued('x')).named, [['asset-0'], ['asset-0', 'asset-1']])
})
const observeSavedAdmission = async (compiled, platform, scenario) => {
  const f = savedFixture(platform, 'normal')
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const get = f.social.get
  Object.defineProperty(f.social, 'get', {
    get: () => {
      f.trace.push(['acquire-get'])
      fail('acquire-get')
      return function (url) {
        assert.equal(this, f.social, 'saved inventory receiver')
        return get(url)
      }
    }
  })
  f.acquireSocial = () => {
    f.trace.push(['acquire-profile'])
    fail('acquire-profile')
    return f.social
  }
  const start = f.primitive.startQueue
  f.primitive.startQueue = () => {
    const pending = start()
    return scenario === 'held-start' ? held.then(() => pending) : pending
  }
  const add = f.queue.add
  Object.defineProperty(f.queue, 'add', {
    get: () => {
      f.trace.push(['acquire-add'])
      fail('acquire-add')
      return function (request) {
        assert.equal(this, f.queue, 'saved queue receiver')
        const pending = add(request)
        return scenario === 'held-add' ? held.then(() => pending) : pending
      }
    }
  })
  f.acquireQueue = () => {
    f.trace.push(['acquire-queue'])
    fail('acquire-queue')
    return f.queue
  }
  const enqueue = f.enqueueSocial
  f.enqueueSocial = (...args) => {
    const pending = enqueue(...args)
    return scenario === 'held-social' ? held.then(() => pending) : pending
  }
  const readSettings = f.primitive.readSettings
  f.primitive.readSettings = () => {
    fail('settings-throw')
    return readSettings()
  }
  const facade = loadBase(f, compiled)
  const social = facade.downloadSocialMedia
  Object.defineProperty(facade, 'downloadSocialMedia', {
    get: () => {
      f.trace.push(['acquire-social-method'])
      fail('acquire-social-method')
      return function (request, batch) {
        assert.equal(this, facade, 'saved facade receiver')
        fail('social-method-throw')
        return social.call(this, request, batch)
      }
    }
  })
  let settled = false
  let outcome
  const running = facade
    .downloadSocialProfileItems('profile', 'posts', ['first', 'second'], ' /destination ')
    .then(
      (value) => {
        settled = true
        outcome = { value }
      },
      (error) => {
        assert.equal(error, original)
        settled = true
        outcome = { error }
      }
    )
  const observations = [{ trace: [...f.trace], settled, outcome }]
  const observeTurns = async () => {
    for (let turn = 0; turn < 30; turn++) {
      await Promise.resolve()
      observations.push({ trace: [...f.trace], settled, outcome })
    }
  }
  await observeTurns()
  release()
  await observeTurns()
  await running
  return observations
}
for (const platform of ['redgifs', 'x', 'tiktok']) {
  for (const scenario of [
    'normal',
    'held-start',
    'held-add',
    'held-social',
    'acquire-profile',
    'acquire-get',
    'acquire-add',
    'acquire-queue',
    'acquire-social-method',
    'social-method-throw',
    'settings-throw'
  ]) {
    test(`shared saved admission ${platform} ${scenario} acquisition and every Promise turn equal live f28d553c`, async () => {
      const actual = await observeSavedAdmission(currentFacadeCode, platform, scenario)
      const expected = await observeSavedAdmission(code, platform, scenario)
      assert.equal(actual.length, expected.length)
      for (let turn = 0; turn < actual.length; turn++) {
        assert.deepEqual(actual[turn], expected[turn], `saved observation ${turn}`)
      }
    })
  }
}

const observeProfileCommand = async (mode, method, scenario, category) => {
  const f = profileFixture('normal')
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const categories = category === undefined ? undefined : [category]
  const input = {
    url: 'https://fixture.invalid/profile',
    action: scenario === 'invalid-action' ? 'wrong' : 'get',
    category: scenario === 'invalid-category' ? 'wrong' : category
  }
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  const result = f.value
  const invoke = (name, owner) =>
    function (...args) {
      assert.equal(this, owner, 'captured provider receiver')
      f.trace.push([name, ...args])
      fail('call-throw')
      if (method === 'onlyFansProfileCommand') {
        assert.equal(args[0], input, 'unparsed input identity')
      }
      if (method === 'inspectInstagramProfile') {
        assert.equal(args[2], categories, 'categories identity')
      }
      if (scenario === 'call-reject') {
        return Promise.reject(original)
      }
      if (scenario === 'held-reject') {
        return held.then(() => {
          throw original
        })
      }
      if (scenario === 'held') {
        return held
      }
      if (scenario === 'synchronous') {
        return result
      }
      return Promise.resolve(result)
    }
  const owners = { fansly: f.fansly, onlyfans: f.onlyfans, instagram: f.instagram }
  for (const [name, owner] of Object.entries(owners)) {
    const field = name === 'instagram' ? 'inspect' : 'command'
    Object.defineProperty(owner, field, {
      get: () => {
        f.trace.push(['method', name])
        fail('method-throw')
        return invoke(name, owner)
      }
    })
    const acquire = () => {
      f.trace.push(['acquire', name])
      fail('acquire-throw')
      return owner
    }
    if (name === 'fansly') {
      f.acquireFansly = acquire
    } else if (name === 'onlyfans') {
      f.acquireOnlyFans = acquire
    } else {
      f.acquireInstagram = acquire
    }
  }
  f.primitive.readSettings = () => {
    f.trace.push(['settings'])
    fail('settings-throw')
    return { cookiesPath: '/fresh', proxy: 'current' }
  }
  Object.defineProperty(input, 'url', {
    get: () => {
      f.trace.push(['input-url'])
      fail('input-throw')
      return scenario === 'invalid-url' ? 'wrong' : 'https://fixture.invalid/profile'
    },
    enumerable: true
  })
  const args = method === 'inspectInstagramProfile' ? ['profile', categories] : [input]
  const engine =
    mode === 'native' ? undefined : loadBase(f, mode === 'current' ? currentFacadeCode : code)
  const success = (value) => {
    assert.equal(value, result, 'provider result identity')
    return { success: true }
  }
  const failure = (error) => {
    if (scenario.startsWith('invalid-')) {
      assert.equal(error.name, 'ZodError', 'installed parser error class')
      return { failure: { name: error.name, message: error.message, issues: error.issues } }
    }
    assert.equal(error, original, 'provider failure identity')
    return { failure: true }
  }
  let running
  let returned
  if (mode === 'native') {
    running = Effect.runPromise(
      Effect.flatMap(Downloads, (service) => service[method](...args)).pipe(
        Effect.provide(layer),
        Effect.provide(loadActualSupplier(f)),
        Effect.provideService(DesktopMetadata, {}),
        Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
      )
    )
  } else {
    running = Effect.runSync(
      Effect.try({
        try: () => {
          const value = engine[method](...args)
          returned = value
          return Promise.resolve(value).then(success, failure)
        },
        catch: failure
      }).pipe(
        Effect.match({ onSuccess: (value) => value, onFailure: (value) => Promise.resolve(value) })
      )
    )
  }
  let settled = false
  const observed = running.then((outcome) => {
    settled = true
    return outcome
  })
  // Copy primitive observations now: an input getter must never run in the assertion machinery.
  const snapshot = () =>
    f.trace.map(([name, ...args]) => {
      if (name === 'onlyfans') {
        return [name, 'same-input']
      }
      if (name === 'fansly') {
        return [name, { ...args[0] }]
      }
      return [name, ...args]
    })
  const prefix = snapshot()
  const snapshots = [{ trace: snapshot(), settled }]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: snapshot(), settled })
  }
  if (scenario === 'held' || scenario === 'held-reject') {
    assert.equal(settled, false, 'held provider must not settle early')
    if (mode !== 'native' && scenario === 'held') {
      assert.equal(returned, held, 'exact provider Promise identity')
    }
  }
  release(result)
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push({ trace: snapshot(), settled })
  }
  const outcome = await observed
  return { prefix, trace: snapshot(), outcome, ...(mode === 'native' ? {} : { snapshots }) }
}
for (const method of [
  'fanslyProfileCommand',
  'onlyFansProfileCommand',
  'inspectInstagramProfile'
]) {
  for (const scenario of [
    'normal',
    'synchronous',
    'held',
    'held-reject',
    'acquire-throw',
    'method-throw',
    'input-throw',
    'settings-throw',
    'call-throw',
    'call-reject'
  ]) {
    for (const category of [undefined, 'posts', 'media']) {
      test(`shared profile command ${method} ${scenario} ${category} actual composition and all Promise turns equal live base`, async () => {
        const expected = await observeProfileCommand('base', method, scenario, category)
        assert.deepEqual(
          await observeProfileCommand('current', method, scenario, category),
          expected
        )
        const { snapshots, ...nativeExpected } = expected
        assert.equal(snapshots.length, 61)
        assert.deepEqual(
          await observeProfileCommand('native', method, scenario, category),
          nativeExpected
        )
      })
    }
  }
}

for (const scenario of ['invalid-url', 'invalid-action', 'invalid-category']) {
  test(`shared profile command fanslyProfileCommand ${scenario} preserves installed parser error and timing`, async () => {
    const expected = await observeProfileCommand('base', 'fanslyProfileCommand', scenario)
    assert.deepEqual(
      await observeProfileCommand('current', 'fanslyProfileCommand', scenario),
      expected
    )
    const { snapshots, ...nativeExpected } = expected
    assert.equal(snapshots.length, 61)
    assert.deepEqual(
      await observeProfileCommand('native', 'fanslyProfileCommand', scenario),
      nativeExpected
    )
  })
}

for (const scenario of [
  'normal',
  'acquire-queue',
  'acquire-on',
  'subscribe-throw',
  'start-throw',
  'start-reject',
  'held-start',
  'settings-throw',
  'enqueue-throw',
  'enqueue-reject',
  'held-enqueue',
  ...['url', 'ids', 'categories', 'settings', 'retained'].map((field) => `request-${field}-throw`)
]) {
  test(`social wire composition ${scenario} getters, identities and every Promise turn equal live base`, async () => {
    const expected = await observeProfileAdmission(code, 'downloadSocialMedia', scenario, true)
    const actual = await observeProfileAdmission(
      currentFacadeCode,
      'downloadSocialMedia',
      scenario,
      true
    )
    assert.deepEqual(actual, expected, 'social wire preserves startup before request observation')
  })
}

const observeSupplierRead = async (mode, method, ownerName, field, scenario) => {
  const f = profileFixture('normal')
  const owner = f[ownerName]
  f.acquireSocial = () => f.social
  f.acquireFansly = () => f.fansly
  f.acquireOnlyFans = () => f.onlyfans
  f.acquireInstagram = () => f.instagram
  const result = { retained: ownerName }
  const args =
    method === 'getSocialProfile' ||
    method === 'stopSocialProfile' ||
    method === 'cancelInstagramProfileMapping'
      ? ['https://fixture.invalid/profile']
      : []
  let release
  const held = new Promise((resolve, reject) => {
    release = scenario === 'held-reject' ? () => reject(original) : () => resolve(result)
  })
  const fail = (point) => {
    if (scenario === point) {
      throw original
    }
  }
  Object.defineProperty(owner, field, {
    get: () => {
      f.trace.push(['method', field])
      fail('method-throw')
      return function (...actual) {
        assert.equal(this, owner, 'provider receiver identity')
        assert.deepEqual(actual, args, 'provider argument order and values')
        f.trace.push(['invoke', field, ...actual])
        fail('invoke-throw')
        if (scenario === 'reject') {
          return Promise.reject(original)
        }
        if (scenario === 'held' || scenario === 'held-reject') {
          return held
        }
        return scenario === 'promise' ? Promise.resolve(result) : result
      }
    }
  })
  const acquire = () => {
    f.trace.push(['acquire', ownerName])
    fail('acquire-throw')
    return owner
  }
  if (ownerName === 'social') {
    f.acquireSocial = acquire
  }
  if (ownerName === 'fansly') {
    f.acquireFansly = acquire
  }
  if (ownerName === 'onlyfans') {
    f.acquireOnlyFans = acquire
  }
  if (ownerName === 'instagram') {
    f.acquireInstagram = acquire
  }
  const success = (value) => {
    assert.equal(value, result, 'provider result identity')
    return { success: true }
  }
  const failure = (error) => {
    assert.equal(error, original, 'original provider failure identity')
    return { failure: true }
  }
  let returned
  let running
  if (mode === 'native') {
    running = Effect.runPromise(
      Effect.flatMap(Downloads, (service) =>
        method.startsWith('list') ? service[method] : service[method](...args)
      ).pipe(
        Effect.provide(layer),
        Effect.provide(loadActualSupplier(f)),
        Effect.provideService(DesktopMetadata, {}),
        Effect.match({ onSuccess: success, onFailure: (error) => failure(error.original) })
      )
    )
  } else {
    const engine = loadBase(f, mode === 'base' ? code : currentFacadeCode)
    running = Effect.runSync(
      Effect.try({
        try: () => {
          returned = engine[method](...args)
          return Promise.resolve(returned).then(success, failure)
        },
        catch: failure
      }).pipe(
        Effect.match({ onSuccess: (value) => value, onFailure: (value) => Promise.resolve(value) })
      )
    )
    if (scenario === 'held' || scenario === 'held-reject') {
      assert.equal(returned, held, 'compatibility preserves exact provider Promise')
    }
  }
  let settled = false
  const observed = running.then((outcome) => {
    settled = true
    return outcome
  })
  const snapshot = () => ({ trace: [...f.trace], settled })
  const prefix = [...f.trace]
  const snapshots = [snapshot()]
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push(snapshot())
  }
  if (scenario === 'held' || scenario === 'held-reject') {
    assert.equal(settled, false, 'held supplier read cannot settle before release')
  }
  release()
  for (let turn = 0; turn < 30; turn++) {
    await Promise.resolve()
    snapshots.push(snapshot())
  }
  const outcome = await observed
  return { prefix, trace: [...f.trace], outcome, snapshots }
}
for (const [method, owner, field] of [
  ['getSocialProfile', 'social', 'get'],
  ['listSocialProfiles', 'social', 'list'],
  ['stopSocialProfile', 'social', 'stop'],
  ['listFanslyProfiles', 'fansly', 'list'],
  ['listOnlyFansProfiles', 'onlyfans', 'list'],
  ['listInstagramProfiles', 'instagram', 'list'],
  ['cancelInstagramProfileMapping', 'instagram', 'cancel']
]) {
  for (const scenario of [
    'direct',
    'acquire-throw',
    'method-throw',
    'invoke-throw',
    ...(method === 'stopSocialProfile' ? ['promise', 'reject', 'held', 'held-reject'] : [])
  ]) {
    test(`actual supplier read ${method} ${scenario} retains acquisition, receiver, identity and timing`, async () => {
      const expected = await observeSupplierRead('base', method, owner, field, scenario)
      assert.deepEqual(
        await observeSupplierRead('current', method, owner, field, scenario),
        expected,
        'compatibility synchronous prefix and every Promise turn equal live base'
      )
      const actual = await observeSupplierRead('native', method, owner, field, scenario)
      assert.deepEqual(
        actual.prefix,
        expected.prefix,
        'native supplier synchronous prefix equals live base'
      )
      assert.deepEqual(
        actual.trace,
        expected.trace,
        'native supplier complete call trace equals live base'
      )
      assert.deepEqual(actual.outcome, expected.outcome, 'native supplier outcome equals live base')
      assert.equal(actual.snapshots.length, 61, 'all native Promise turns observed')
    })
  }
}

test('actual supplier queue counters match the live base facade', () => {
  const expectedFixture = fixture('success')
  const expected = loadBase(expectedFixture).getQueueStatus()
  const actualFixture = fixture('success')
  const supplier = loadActualSupplier({
    ...actualFixture,
    acquireQueue: () => ({ stats: actualFixture.primitive.queueStats })
  })
  const actual = Effect.runSync(
    Downloads.pipe(
      Effect.provide(
        layer.pipe(Layer.provide(supplier), Layer.provide(Layer.succeed(DesktopMetadata, {})))
      )
    )
  )
  assert.deepEqual(Effect.runSync(actual.getQueueStatus), expected, 'actual supplier counters')
  assert.deepEqual(
    actualFixture.trace,
    expectedFixture.trace,
    'stats read once from the existing owner'
  )
})
