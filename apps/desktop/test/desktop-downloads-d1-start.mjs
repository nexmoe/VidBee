import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { resolveDownloadTaskKind } from '@vidbee/downloader-core'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { $DesktopId } from '@vidbee/identity/packages'
import { downloadIdentity, PRIORITY_USER } from '@vidbee/task-queue-legacy'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Scheduler from 'effect/Scheduler'
import * as S from 'effect/Schema'
import * as Str from 'effect/String'
import { transform } from 'esbuild'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import { hydrateMetadata } from '../src/main/lib/DesktopMetadata.layer.ts'
import { DesktopMetadata } from '../src/main/lib/DesktopMetadata.service.ts'
import { layer as downloadsLayer } from '../src/main/lib/Downloads.layer.ts'
import { Downloads } from '../src/main/lib/Downloads.service.ts'
import * as Control from '../src/main/lib/DownloadsControl.driver.ts'
import { DownloadsFacadeHost } from '../src/main/lib/DownloadsFacadeHost.service.ts'
import * as QueueEvents from '../src/main/lib/download-queue-events.ts'
import { tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { applyAutoVideoDownloadPath } from '../src/main/lib/path-resolver.ts'
import { DownloadOptions } from '../src/shared/types/Desktop.model.ts'
import * as PendingDownload from '../src/shared/utils/pending-download.ts'
import { buildVideoInfoDownloadMetadata } from '../src/shared/utils/video-info-metadata.ts'
import { importAtCommit } from './d1-git-base.mjs'

const baseArgs = await importAtCommit('apps/desktop/src/main/download-engine/args-builder.ts')
const basePaths = await importAtCommit('apps/desktop/src/main/lib/path-resolver.ts')
const baseMetadata = await importAtCommit('apps/desktop/src/shared/utils/video-info-metadata.ts')
const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const base = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'], {
    encoding: 'utf8'
  })
)
const current = await compile(
  readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8')
)
const supplierCode = await compile(
  readFileSync(new URL('../src/main/lib/legacy/DownloadsFacade.entry.ts', import.meta.url), 'utf8')
)
const entryCode = await compile(
  readFileSync(new URL('../src/main/lib/legacy/DownloadsCleanup.entry.ts', import.meta.url), 'utf8')
)
const load = (code, imports, clock = Date) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', 'Date', code)(
    module,
    module.exports,
    (id) => {
      if (Object.hasOwn(imports, id)) {
        return imports[id]
      }
      return new Proxy(
        {},
        {
          get: (_target, key) => () => {
            throw new Error(`unexpected start provider ${id}.${String(key)}`)
          }
        }
      )
    },
    clock
  )
  return module.exports
}
const entry = load(entryCode, {
  'effect/Effect': Effect,
  'effect/Cause': Cause,
  'effect/Exit': Exit,
  'effect/Scheduler': Scheduler,
  '../DownloadsControl.driver.js': Control
})
const baseRecordFunction = load(
  await compile(
    execFileSync('git', ['show', 'f28d553c:apps/desktop/src/shared/RecordFunction.ts'], {
      encoding: 'utf8'
    })
  ),
  {}
)
const basePending = load(
  await compile(
    execFileSync('git', ['show', 'f28d553c:apps/desktop/src/shared/utils/pending-download.ts'], {
      encoding: 'utf8'
    })
  ),
  {
    '@vidbee/identity/packages': { $DesktopId },
    'effect/Schema': S,
    'effect/String': Str,
    '../RecordFunction.js': baseRecordFunction,
    '../types/Desktop.model.js': { DownloadOptions }
  }
)
const pendingCompatibility = await compile(
  readFileSync(
    new URL('../src/compatibility/shared/utils/pending-download.ts', import.meta.url),
    'utf8'
  )
)
const basePendingCompatibility = await compile(
  execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/compatibility/shared/utils/pending-download.ts'],
    { encoding: 'utf8' }
  )
)
const hydrationCode = await compile(
  readFileSync(new URL('../src/main/lib/download-metadata.ts', import.meta.url), 'utf8')
)
const baseHydrationCode = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-metadata.ts'], {
    encoding: 'utf8'
  })
)
const clock = { now: () => 1_700_000_000_000 }
const original = new Error('original start failure')
const fixture = (scenario, shape, mode) => {
  const pending = load(
    mode === 'base' ? basePendingCompatibility : pendingCompatibility,
    {
      '../../../shared/utils/pending-download': mode === 'base' ? basePending : PendingDownload
    },
    clock
  )

  const trace = []
  const options = { url: 'https://youtube.com/watch?v=x', type: 'video', ...shape }
  const settings = { downloadPath: '/root', sequentialFilenames: true }
  if (scenario.startsWith('option-getter-')) {
    const field = scenario.slice('option-getter-'.length)
    Object.defineProperty(options, field, {
      enumerable: true,
      get: () => {
        trace.push(['option-getter', field])
        throw original
      }
    })
  }
  let queueAcquisitions = 0
  let observing = false
  let engine
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const action = (name, value) => {
    trace.push([name, value])
    if (scenario === `${name}-throw`) {
      throw original
    }
    if (scenario === `${name}-reject`) {
      return Promise.reject(original)
    }
    if (scenario === `${name}-cancel`) {
      engine.pendingStarts.get('client').cancelled = true
    }
    if (scenario === `${name}-replace`) {
      engine.pendingStarts.set('client', { cancelled: false, identity: 'replacement' })
    }
    if (scenario === `${name}-held` || scenario === `${name}-held-cancel`) {
      return held
    }
    return null
  }
  const queue = {
    on: (name) => {
      trace.push(['on', name])
      if (scenario === `on-${name}-throw`) {
        throw original
      }
      return queue
    },
    get: (id) => {
      trace.push(['get', id])
      if (scenario === 'get-throw') {
        throw original
      }
      return scenario === 'existing' ? { id } : undefined
    },
    findDuplicateDownload: (input) => {
      trace.push(['duplicate', input])
      if (scenario === 'duplicate-throw') {
        throw original
      }
      return scenario === 'duplicate' ? { id: 'other' } : undefined
    },
    add: (request) =>
      action('add', request) ??
      Promise.resolve({ id: scenario === 'redirect' ? 'other' : request.id }),
    cancel: (id, reason) => action('cancel', { id, reason }) ?? Promise.resolve()
  }
  const add = queue.add
  Object.defineProperty(queue, 'add', {
    get: () => {
      trace.push(['acquire-add'])
      if (scenario === 'add-acquire-throw') {
        throw original
      }
      return add
    }
  })
  const imports = {
    'node:events': { EventEmitter },
    'node:fs': {
      readdirSync: (directory) => {
        trace.push(['list', directory])
        return ['4.mp4']
      },
      mkdirSync: (directory, flags) => {
        trace.push(['mkdir', directory, flags])
        if (scenario === 'mkdir-throw') {
          throw original
        }
      }
    },
    '@vidbee/downloader-core': {
      resolveDownloadTaskKind
    },
    '@vidbee/downloader-core/social-media': {
      resolveSocialSource
    },
    '@vidbee/task-queue-legacy': {
      downloadIdentity: (input) => {
        if (scenario === 'identity-throw') {
          throw original
        }
        return downloadIdentity(input)
      },
      PRIORITY_USER: scenario === 'borrowed-routing' ? 1 : PRIORITY_USER
    },
    '@vidbee/downloader-core-legacy': {
      expandTikTokShortLink: (url) =>
        action('expand', url) ??
        Promise.resolve(scenario === 'expanded-social' ? 'https://x.com/person/status/123' : url)
    },
    '@vidbee/downloader-core-legacy/social-media': {
      SocialMediaOptionsSchema: { parse: (value) => ({ media: 'all', ...value }) }
    },
    '../../compatibility/shared/utils/pending-download': {
      buildPendingDownloadItem: (id, value) => {
        trace.push(['pending-item', id, value === options])
        if (scenario === 'pending-item-throw') {
          throw original
        }
        return pending.buildPendingDownloadItem(id, value)
      }
    },
    '../settings.compatibility': {
      settingsManager: {
        getAll: () => {
          trace.push(['settings'])
          if (scenario === 'settings-throw') {
            throw original
          }
          return settings
        }
      }
    },
    './command-utils': {
      toSharedSettings: mode === 'base' ? baseArgs.toSharedSettings : toSharedSettings
    },
    './download-metadata': {
      hydrateDownloadMetadata: (value) =>
        action('hydrate', value) ??
        Promise.resolve({ ...value, uploader: 'Channel', title: 'Hydrated' })
    },
    './path-resolver': {
      applyAutoVideoDownloadPath:
        mode === 'base' ? basePaths.applyAutoVideoDownloadPath : applyAutoVideoDownloadPath
    },
    './DownloadsControl.driver': Control,
    './download-queue-events': QueueEvents,
    './legacy/DownloadsCleanup.entry': entry,
    './legacy/DispatchFolders.driver': {
      shareSequentialNumbers: () => undefined,
      numberForFolder: (input) => input
    },
    './task-queue-host': {
      dispatchInput: ({ input }) => input,
      getDesktopTaskQueue: () => {
        trace.push(['queue'])
        queueAcquisitions += 1
        if (scenario === `queue-acquire-${queueAcquisitions}-throw`) {
          throw original
        }
        return queue
      },
      get startDesktopTaskQueue() {
        if (observing && scenario === 'startup-acquire-throw') {
          throw original
        }
        return () => action('startup', null) ?? Promise.resolve()
      }
    },
    '../utils/logger': {
      scopedLoggers: {
        download: {
          warn: (message, error) => trace.push(['warn', message, error === original]),
          error: (message, error) => trace.push(['error', message, error === original])
        }
      }
    }
  }
  const metadataProviders = {
    fetchVideoInfo: (url, signal) => {
      trace.push(['metadata-fetch', url, signal])
      if (scenario === 'composed-hydration-throw' || scenario === 'hydrate-throw') {
        throw original
      }
      if (scenario === 'composed-hydration-reject' || scenario === 'hydrate-reject') {
        return Promise.reject(original)
      }
      if (scenario.startsWith('hydrate-')) {
        const result = action('hydrate', options)
        if (result) {
          return result
        }
      }
      return Promise.resolve({
        title: 'Fetched title',
        thumbnail: 'fetched cover',
        uploader: 'Fetched uploader',
        extractor_key: 'Youtube',
        view_count: 3,
        duration: 4,
        formats: []
      })
    }
  }
  imports['./download-metadata'] = load(mode === 'base' ? baseHydrationCode : hydrationCode, {
    'effect/Effect': Effect,
    '../../compatibility/shared/utils/pending-download': pending,
    '../../shared/utils/video-info-metadata':
      mode === 'base' ? baseMetadata : { buildVideoInfoDownloadMetadata },
    '../utils/logger': {
      scopedLoggers: {
        download: {
          warn: (message, error) => trace.push(['warn', message, error === original])
        }
      }
    },
    './DesktopMetadata.layer': { hydrateMetadata },
    './legacy/DownloadsCleanup.entry': entry,
    './MediaFiles.driver': { tryHost },
    './yt-dlp-info': metadataProviders
  })
  for (const name of ['get', 'findDuplicateDownload']) {
    const method = queue[name]
    Object.defineProperty(queue, name, {
      get: () => {
        trace.push(['acquire-method', name])
        if (scenario === `${name}-acquire-throw`) {
          throw original
        }
        return method
      }
    })
  }
  return {
    trace,
    options,
    imports,
    pending,
    metadataProvider: metadataProviders,
    release,
    begin: () => {
      observing = true
    },
    setEngine: (value) => {
      engine = value
    }
  }
}
const run = async (mode, scenario, shape) => {
  const f = fixture(scenario, shape, mode)
  const engine = load(mode === 'base' ? base : current, f.imports).downloadEngine
  f.setEngine(engine)
  let nativeService
  let suppliedHost
  if (mode === 'native' || mode === 'curried') {
    const supplier = load(supplierCode, {
      'node:crypto': {},
      'node:fs': {},
      'node:path': {},
      '@vidbee/downloader-core-legacy': {},
      '@vidbee/downloader-core-legacy/fansly-profile': {},
      '@vidbee/downloader-core-legacy/social-media': {},
      '@vidbee/downloader-core-legacy/social-media-service': {},
      'effect/Layer': Layer,
      'effect/Effect': Effect,
      '../../../compatibility/shared/utils/pending-download': f.pending,
      '../../../shared/utils/video-info-metadata': { buildVideoInfoDownloadMetadata },
      '../DownloadsControl.driver.js': Control,
      '../DesktopMetadata.layer.js': { hydrateMetadata },
      '../MediaFiles.driver.js': { tryHost },
      '../yt-dlp-info': f.metadataProvider,
      'effect/Schema': S,
      '../../../shared/Downloads.model.js': {},
      '../../settings.compatibility': f.imports['../settings.compatibility'],
      '../../utils/logger': f.imports['../utils/logger'],
      '../command-utils': { toSharedSettings },
      '../DownloadsFacadeHost.service.js': { DownloadsFacadeHost },
      './DownloadsCleanup.entry': entry,
      '../gallery-dl-manager': {},
      '../projection': {},
      '../social-profile-manager': {},
      '../social-session-manager': {},
      '../task-queue-host': f.imports['./task-queue-host'],
      './download-facade.js': { downloadEngine: engine }
    }).facadeHostLayer
    suppliedHost = Effect.runSync(DownloadsFacadeHost.pipe(Effect.provide(supplier)))
    nativeService = Effect.runSync(
      Downloads.pipe(
        Effect.provide(
          downloadsLayer.pipe(
            Layer.provide(supplier),
            Layer.provide(Layer.succeed(DesktopMetadata, {}))
          )
        )
      )
    )
  }
  if (mode === 'native' || mode === 'curried') {
    const borrowed = engine.interactiveStartHost.bind(engine)
    engine.interactiveStartHost = (...args) => ({
      ...borrowed(...args),
      build: () => {
        throw new Error('Native Start invoked borrowed legacy build')
      }
    })
    engine.startDownload = () => {
      throw new Error('Native Start delegated to the compatibility operation')
    }
  }
  if (scenario === 'pending-id') {
    engine.pendingStarts.set('client', { cancelled: false, identity: null })
  }
  if (scenario === 'pending-identity') {
    engine.pendingStarts.set('other', {
      cancelled: false,
      identity: downloadIdentity(
        Control.buildDownloadTaskInput('client', f.options, {
          readSettings: () => ({ downloadPath: '/root', sequentialFilenames: true }),
          resolveKind: resolveDownloadTaskKind,
          resolveSource: resolveSocialSource,
          runtimeSettings: toSharedSettings,
          parseSocialOptions: (value) => ({ media: 'all', ...value })
        })
      )
    })
  }
  for (const method of ['has', 'values', 'set']) {
    if (scenario === `pending-${method}-throw`) {
      engine.pendingStarts[method] = () => {
        throw original
      }
    }
  }
  const invokeStart = () => {
    if (mode !== 'native' && mode !== 'curried') {
      return engine.startDownload('client', f.options)
    }
    const program =
      mode === 'curried'
        ? Effect.sync(() =>
            Control.startInteractiveDownload(
              f.options,
              suppliedHost.interactiveStartHost()
            )('client')
          )
        : nativeService.startDownload('client', f.options)
    const exit = Effect.runSyncExit(program)
    if (Exit.isFailure(exit)) {
      throw Cause.squash(Cause.map(exit.cause, (failure) => failure.original))
    }
    return exit.value
  }
  let reentered = false
  for (const name of ['download-queued', 'download-error', 'download-removed']) {
    engine.on(name, (...args) => {
      f.trace.push([
        'event',
        name,
        ...args.map((value) =>
          value instanceof Error ? { message: value.message, original: value === original } : value
        )
      ])
      if (scenario === 'pending-field-identity' && name === 'download-queued') {
        const [item] = args
        f.trace.push([
          'pending-field-identity',
          ...['thumbnail', 'description', 'channel', 'uploader', 'selectedFormat', 'tags'].map(
            (field) => [field, item[field] === f.options[field]]
          )
        ])
      }
      if (scenario === 'queued-listener-throw' && name === 'download-queued') {
        throw original
      }
      if (scenario === 'queued-reentry' && name === 'download-queued' && !reentered) {
        reentered = true
        f.trace.push(['reentry-result', invokeStart()])
      }
    })
  }
  f.begin()
  let acknowledged
  let thrown
  try {
    acknowledged = invokeStart()
  } catch (error) {
    if (error !== original) {
      throw error
    }
    assert.equal(error, original)
    thrown = error.message
  }
  const snapshot = () => ({
    trace: structuredClone(f.trace),
    pending: structuredClone([...engine.pendingStarts])
  })
  const synchronous = snapshot()
  const turns = []
  for (let turn = 0; turn < 30; turn += 1) {
    await Promise.resolve()
    if (turn === 5 && scenario.endsWith('-held-cancel')) {
      const pending = engine.pendingStarts.get('client')
      if (pending) {
        pending.cancelled = true
      } else {
        f.trace.push(['cancellation-after-settlement'])
      }
    }
    if (turn === 10 && (scenario.endsWith('-held') || scenario.endsWith('-held-cancel'))) {
      f.trace.push(['release', scenario])
      const stage = scenario.split('-')[0]
      if (stage === 'hydrate') {
        f.release({ ...f.options, uploader: 'Held' })
      } else if (stage === 'expand') {
        f.release(f.options.url)
      } else if (stage === 'add') {
        f.release({ id: 'client' })
      } else {
        f.release()
      }
    }
    turns.push(snapshot())
  }
  if (scenario === 'success') {
    assert.equal(acknowledged, true, 'normal start is admitted')
    assert.equal(
      f.trace.filter((row) => row[0] === 'add').length,
      1,
      'normal start durably enqueues once'
    )
    assert.equal(engine.pendingStarts.size, 0, 'settled start releases pending identity')
  }
  return { acknowledged, thrown, synchronous, turns, final: snapshot() }
}
const shapes = [
  {},
  { url: 'https://x.com/person/status/123', socialMedia: { media: 'images' } },
  { type: 'audio', customDownloadPath: '/custom' },
  { url: 'https://www.instagram.com/p/ABC/', singleVideo: true },
  { title: '  Authored title  ', thumbnail: 'cover', origin: 'manual', tags: ['first', 'second'] },
  { title: null, thumbnail: '', description: '', viewCount: 0, duration: 0 },
  {
    title: '   ',
    thumbnail: { url: 'observed cover' },
    description: ['observed description'],
    channel: { name: 'observed channel' },
    uploader: 'Uploader',
    selectedFormat: { format_id: 'source', ext: 'mp4' }
  },
  {
    url: 'https://x.com/person/status/123',
    socialMedia: {},
    title: 'Social post',
    thumbnail: 'social cover',
    batchId: 'batch',
    batchTitle: 'Batch',
    batchOrder: 0
  }
]
const scenarios = [
  'success',
  'borrowed-routing',
  'pending-field-identity',
  'composed-hydration',
  'composed-hydration-throw',
  'composed-hydration-reject',
  'identity-throw',
  ...[1, 2, 3, 4].map((count) => `queue-acquire-${count}-throw`),
  ...['get', 'findDuplicateDownload'].map((method) => `${method}-acquire-throw`),
  ...[
    'url',
    'type',
    'singleVideo',
    'customDownloadPath',
    'subscriptionId',
    'title',
    'thumbnail',
    'socialMedia',
    'format',
    'audioFormat',
    'audioFormatIds',
    'startTime',
    'endTime',
    'customFilenameTemplate',
    'containerFormat',
    'origin',
    'tags',
    'description',
    'channel',
    'uploader',
    'viewCount',
    'duration',
    'selectedFormat',
    'batchId',
    'batchTitle',
    'batchOrder'
  ].map((field) => `option-getter-${field}`),
  'pending-item-throw',
  'queued-listener-throw',
  ...['has', 'values', 'set'].map((method) => `pending-${method}-throw`),
  ...['task-removed', 'snapshot-changed', 'transition', 'progress', 'log'].map(
    (event) => `on-${event}-throw`
  ),
  'get-throw',
  'duplicate-throw',
  'pending-id',
  'pending-identity',
  'add-acquire-throw',
  'startup-acquire-throw',
  'existing',
  'duplicate',
  'redirect',
  'settings-throw',
  'mkdir-throw',
  'expanded-social',
  'queued-reentry',
  ...['startup', 'expand', 'hydrate', 'add'].flatMap((stage) => [
    `${stage}-throw`,
    `${stage}-reject`,
    `${stage}-held`,
    `${stage}-held-cancel`,
    `${stage}-cancel`,
    `${stage}-replace`
  ])
]
for (const [index, shape] of shapes.entries()) {
  for (const scenario of scenarios) {
    for (const form of ['current', 'curried', 'native']) {
      test(`interactive start ${form} ${scenario} shape ${index} equals live f28d553c`, async () => {
        const actual = await run(form, scenario, shape)
        const expected = await run('base', scenario, shape)
        assert.equal(actual.acknowledged, expected.acknowledged, 'same immediate acknowledgement')
        assert.equal(actual.thrown, expected.thrown, 'same immediate failure')
        assert.deepEqual(actual.synchronous, expected.synchronous, 'same synchronous prefix')
        for (const [turn, snapshot] of actual.turns.entries()) {
          assert.deepEqual(snapshot, expected.turns[turn], `same Promise turn ${turn}`)
        }
        assert.deepEqual(actual.final, expected.final, 'same final trace and pending owner')
      })
    }
  }
}
