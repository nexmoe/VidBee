import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { resolveDownloadTaskKind } from '@vidbee/downloader-core'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as Scheduler from 'effect/Scheduler'
import { transform } from 'esbuild'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import * as Control from '../src/main/lib/DownloadsControl.driver.ts'
import { applyAutoVideoDownloadPath } from '../src/main/lib/path-resolver.ts'

const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const base = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'], {
    encoding: 'utf8'
  })
)
const current = await compile(
  readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8')
)
const entryCode = await compile(
  readFileSync(new URL('../src/main/lib/legacy/DownloadsCleanup.entry.ts', import.meta.url), 'utf8')
)
const foldersCode = await compile(
  readFileSync(new URL('../src/main/lib/legacy/DispatchFolders.driver.ts', import.meta.url), 'utf8')
)
const load = (code, imports) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    return new Proxy(
      {},
      {
        get: (_target, key) => () => {
          throw new Error(`unexpected provider ${id}.${String(key)}`)
        }
      }
    )
  })
  return module.exports
}
const entry = load(entryCode, {
  'effect/Effect': Effect,
  'effect/Cause': Cause,
  'effect/Exit': Exit,
  'effect/Scheduler': Scheduler,
  '../DownloadsControl.driver.js': Control
})
const original = new Error('original awaited preparation failure')
const fixture = (scenario, shape) => {
  const trace = []
  const options = { url: 'https://youtube.com/watch?v=x', type: 'video', ...shape }
  const settings = { downloadPath: '/root', downloadWithoutChannelSubfolders: false }
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const host = {
    resolveKind: resolveDownloadTaskKind,
    resolveSource: resolveSocialSource,
    applyPath: applyAutoVideoDownloadPath,
    hydrate: (value) => {
      trace.push(['hydrate', value === options])
      if (scenario === 'hydrate-throw') {
        throw original
      }
      if (scenario === 'hydrate-reject') {
        return Promise.reject(original)
      }
      if (scenario === 'held' || scenario === 'mutate-held' || scenario === 'settings-held') {
        return held
      }
      return Promise.resolve(
        scenario === 'hydrate-identity'
          ? value
          : { ...value, title: 'Hydrated', uploader: 'Channel' }
      )
    },
    readSettings: () => {
      trace.push(['settings'])
      if (scenario === 'settings-throw') {
        throw original
      }
      return settings
    },
    runtimeSettings: (value) => {
      trace.push(['runtime', value === settings])
      if (scenario === 'runtime-throw') {
        throw original
      }
      return toSharedSettings(value)
    },
    parseSocialOptions: (value) => {
      trace.push(['social', value])
      if (scenario === 'social-throw') {
        throw original
      }
      return { media: 'all', ...value }
    },
    mkdir: (directory) => {
      trace.push(['mkdir', directory])
      if (scenario === 'mkdir-throw' || scenario === 'warn-throw') {
        throw original
      }
    },
    warn: (message, error) => {
      trace.push(['warn', message, error === original])
      if (scenario === 'warn-throw') {
        throw original
      }
    }
  }
  for (const property of ['hydrate', 'runtimeSettings']) {
    const capability = host[property]
    Object.defineProperty(host, property, {
      get: () => {
        trace.push(['acquire', property])
        if (scenario === `${property}-acquire-throw`) {
          throw original
        }
        return capability
      }
    })
  }
  if (scenario === 'url-throw') {
    Object.defineProperty(options, 'url', {
      get: () => {
        throw original
      }
    })
  }
  return { trace, options, settings, host, release }
}
const run = async (mode, scenario, shape) => {
  const f = fixture(scenario, shape)
  let promise
  if (mode === 'native' || mode === 'entry') {
    promise =
      mode === 'entry'
        ? entry.prepareTaskInput('client', f.options, f.host)
        : new Promise((resolve, reject) => {
            Effect.runFork(
              Control.prepareDownloadInput('client', f.options, f.host, async (run) => run()).pipe(
                Effect.provideService(Scheduler.PreventSchedulerYield, true)
              )
            ).addObserver((exit) => {
              if (Exit.isSuccess(exit)) {
                resolve(exit.value)
              } else {
                reject(Cause.squash(Cause.map(exit.cause, (failure) => failure.original)))
              }
            })
          })
  } else {
    const facade = load(mode === 'base' ? base : current, {
      'node:events': { EventEmitter },
      'node:fs': {
        mkdirSync: (directory, options) => {
          assert.deepEqual(options, { recursive: true })
          f.host.mkdir(directory)
        }
      },
      '@vidbee/downloader-core': { resolveDownloadTaskKind },
      '@vidbee/downloader-core/social-media': { resolveSocialSource },
      '@vidbee/downloader-core-legacy/social-media': {
        SocialMediaOptionsSchema: { parse: f.host.parseSocialOptions }
      },
      '../settings.compatibility': { settingsManager: { getAll: f.host.readSettings } },
      './command-utils': {
        get toSharedSettings() {
          return f.host.runtimeSettings
        }
      },
      './download-metadata': {
        get hydrateDownloadMetadata() {
          return f.host.hydrate
        }
      },
      './path-resolver': { applyAutoVideoDownloadPath },
      './DownloadsControl.driver': Control,
      './legacy/DispatchFolders.driver': { shareSequentialNumbers: () => undefined },
      './legacy/DownloadsCleanup.entry': entry,
      '../utils/logger': { scopedLoggers: { download: { warn: f.host.warn } } }
    })
    promise = facade.prepareDownloadTaskInput('client', f.options)
  }
  const synchronous = structuredClone(f.trace)
  let settled = false
  const result = promise.then(
    (value) => {
      settled = true
      return { value }
    },
    (error) => {
      assert.equal(error, original, 'original error object survives preparation')
      settled = true
      return { error: error.message }
    }
  )
  if (
    ['held', 'mutate-held', 'settings-held'].includes(scenario) &&
    !shape.url?.includes('x.com')
  ) {
    for (let turn = 0; turn < 5; turn += 1) {
      await Promise.resolve()
    }
    assert.equal(settled, false, 'preparation waits for hydration acknowledgement')
    assert.deepEqual(
      f.trace,
      [
        ['acquire', 'hydrate'],
        ['hydrate', true]
      ],
      'no settings or filesystem before hydration acknowledgement'
    )
    if (scenario === 'mutate-held') {
      f.options.customDownloadPath = '/mutated'
    }
    if (scenario === 'settings-held') {
      f.settings.downloadPath = '/changed'
    }
    f.release(f.options)
  }
  const turns = []
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve()
    turns.push({ trace: structuredClone(f.trace), settled })
  }
  const outcome = await result
  if (scenario === 'success') {
    assert.ok(outcome.value, 'successful preparation returns task input')
    assert.equal(
      f.trace.filter((row) => row[0] === 'mkdir').length,
      1,
      'destination is created exactly once'
    )
  }
  return { synchronous, turns, outcome, trace: f.trace }
}
const shapes = [
  {},
  { url: 'https://x.com/person/status/123', socialMedia: { media: 'images' } },
  { type: 'audio', audioFormatIds: ['1', '2'] },
  { type: 'subtitles', customDownloadPath: null },
  { customDownloadPath: ' /explicit ', customFilenameTemplate: 'name' }
]
const scenarios = [
  'success',
  'hydrate-acquire-throw',
  'runtimeSettings-acquire-throw',
  'hydrate-identity',
  'hydrate-throw',
  'hydrate-reject',
  'settings-throw',
  'runtime-throw',
  'social-throw',
  'mkdir-throw',
  'warn-throw',
  'url-throw',
  'held',
  'mutate-held',
  'settings-held'
]
// The facade also applies the sequential filename setting, which reads the settings once more
// before the destination is created.
const singleSettingsRead = (rows) =>
  rows.filter((row, index) => row[0] !== 'settings' || rows[index - 1]?.[0] !== 'settings')
const withoutFilenameRead = (observed) => ({
  ...observed,
  turns: observed.turns.map((turn) => ({ ...turn, trace: singleSettingsRead(turn.trace) })),
  trace: singleSettingsRead(observed.trace)
})
for (const mode of ['native', 'entry', 'facade']) {
  for (const [index, shape] of shapes.entries()) {
    // Social collections keep their folder in the facade, unlike f28d553c. The last tests cover it.
    if (mode === 'facade' && shape.url?.includes('x.com')) {
      continue
    }
    for (const scenario of scenarios) {
      test(`awaited preparation ${mode} ${scenario} shape ${index} equals live f28d553c`, async () => {
        const observed = await run(mode, scenario, shape)
        assert.deepEqual(
          mode === 'facade' ? withoutFilenameRead(observed) : observed,
          await run('base', scenario, shape)
        )
      })
    }
  }
}

for (const scenario of ['held', 'mutate-held']) {
  test(`native preparation interruption ${scenario} prevents destination and input effects`, async () => {
    const f = fixture(scenario, {})
    const fiber = Effect.runFork(
      Control.prepareDownloadInput('client', f.options, f.host, async (run) => run()).pipe(
        Effect.provideService(Scheduler.PreventSchedulerYield, true)
      )
    )
    assert.deepEqual(f.trace, [
      ['acquire', 'hydrate'],
      ['hydrate', true]
    ])
    await Effect.runPromise(Fiber.interrupt(fiber))
    f.release(f.options)
    for (let turn = 0; turn < 10; turn += 1) {
      await Promise.resolve()
    }
    assert.deepEqual(
      f.trace,
      [
        ['acquire', 'hydrate'],
        ['hydrate', true]
      ],
      'interrupted interest never creates directories or reads settings'
    )
  })
}

const placementFacade = (
  settings,
  dispatchInput = ({ input }) => input,
  list = (directory) => [directory === '/root' ? '6.mp4' : '2.mp4']
) =>
  load(current, {
    './legacy/DispatchFolders.driver': load(foldersCode, {
      'effect/MutableHashMap': MutableHashMap,
      'effect/Option': Option
    }),
    './task-queue-host': { dispatchInput },
    'node:events': { EventEmitter },
    'node:fs': {
      mkdirSync: () => undefined,
      readdirSync: list
    },
    '@vidbee/downloader-core': { resolveDownloadTaskKind },
    '@vidbee/downloader-core/social-media': { resolveSocialSource },
    '@vidbee/downloader-core-legacy/social-media': {
      SocialMediaOptionsSchema: { parse: (value) => value }
    },
    '../settings.compatibility': { settingsManager: { getAll: () => settings } },
    './command-utils': { toSharedSettings },
    './download-metadata': {
      hydrateDownloadMetadata: async (value) => ({ ...value, title: 'Video', uploader: 'Channel' })
    },
    './path-resolver': { applyAutoVideoDownloadPath }
  })

test('awaited preparation puts files and queue groups where the window does', async () => {
  const facade = placementFacade({
    downloadPath: '/root',
    downloadWithoutChannelSubfolders: false,
    sequentialFilenames: true
  })
  const post = { url: 'https://x.com/person/status/123', type: 'video' }
  const video = { url: 'https://youtube.com/watch?v=x', type: 'video' }
  const social = await facade.prepareDownloadTaskInput('post', post)
  assert.equal(social.options.customDownloadPath ?? '/root', '/root')
  assert.equal(social.options.customFilenameTemplate, '7.%(ext)s')
  const watched = await facade.prepareDownloadTaskInput('video', video)
  assert.notEqual(watched.options.customDownloadPath, '/root')
  assert.equal(watched.options.customFilenameTemplate, '3.%(ext)s')
  const named = await facade.prepareDownloadTaskInput('named', {
    ...video,
    customFilenameTemplate: 'mine'
  })
  assert.equal(named.options.customFilenameTemplate, 'mine')
  assert.equal(facade.downloadGroupKey(post), 'social:x')
  assert.equal(facade.downloadGroupKey({ ...post, singleVideo: true }), undefined)
  assert.equal(facade.downloadGroupKey(video), undefined)
})

test('awaited preparation numbers a file in the folder that the queue will use', async () => {
  const saved = { '/root': 6, '/party': 40 }
  const facade = placementFacade(
    { downloadPath: '/root', downloadWithoutChannelSubfolders: false, sequentialFilenames: true },
    ({ input }) => ({ ...input, options: { ...input.options, customDownloadPath: '/party' } }),
    (directory) => [`${saved[directory] ?? 2}.mp4`]
  )
  const video = { url: 'https://youtube.com/watch?v=x', type: 'video' }
  const post = { url: 'https://x.com/person/status/123', type: 'video' }
  const names = []
  for (const [id, options] of [
    ['video', video],
    ['post', post],
    ['again', video]
  ]) {
    const input = await facade.prepareDownloadTaskInput(id, options)
    names.push(input.options.customFilenameTemplate)
    assert.equal(input.options.numberedIn, '/party')
  }
  assert.deepEqual(names, ['41.%(ext)s', '42.%(ext)s', '43.%(ext)s'])
})
