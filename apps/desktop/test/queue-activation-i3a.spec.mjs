import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInThisContext } from 'node:vm'
import { expect, test } from '@effect/vitest'
import { releaseHandle } from '@vidbee/db/legacy'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/task-queue'
import { QueueRandom } from '@vidbee/task-queue/QueueRandom.service'
import { TaskExecutor } from '@vidbee/task-queue/TaskExecutor.service'
import {
  ExecutorRouter,
  MemoryPersistAdapter,
  SqlitePersistAdapter
} from '@vidbee/task-queue-legacy'
import { SourceAdmission as LegacyAdmission } from '@vidbee/task-queue-legacy/source-admission'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Tracer from 'effect/Tracer'
import { build, transformSync } from 'esbuild'
import { makeQueueHost, queueProcessPorts } from '../src/main/legacy/queue-host.ts'
import { queueExecutorRouter, queueHostPorts } from '../src/main/legacy/queue-host-ports.ts'
import { DesktopPowerSave } from '../src/main/lib/DesktopPowerSave.service.ts'
import {
  DesktopQueueObservation,
  DesktopQueuePolicy
} from '../src/main/lib/DesktopQueueHost.model.ts'
import { DesktopQueueHost } from '../src/main/lib/DesktopQueueHost.service.ts'
import * as MappingEnds from '../src/main/lib/legacy/MappingEnds.driver.ts'
import * as GalleryReports from '../src/main/lib/parties/GalleryReports.ts'
import * as PartyFilesNode from '../src/main/lib/parties/PartyFilesNode.ts'

// Same I/O fixture as I1; the queue, cap policies, SQL adapter and attachment are real.
const scratch = resolve('.cache/i3a/queue')
mkdirSync(scratch, { recursive: true })
let serial = 0
const base = async (all = false, revision = 'f28d553c') => {
  const outfile = resolve(scratch, `base-${serial++}.mjs`)
  await build({
    entryPoints: [
      all
        ? 'packages/task-queue-legacy/src/index.ts'
        : 'packages/task-queue-legacy/src/api/index.ts'
    ],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    plugins: [
      {
        name: 'frozen-base',
        setup(builder) {
          builder.onResolve({ filter: /^@vidbee\/task-queue\// }, (args) => ({
            path: resolve(
              'packages/task-queue',
              JSON.parse(
                execFileSync('git', ['show', `${revision}:packages/task-queue/package.json`], {
                  encoding: 'utf8'
                })
              ).exports[`./${args.path.slice('@vidbee/task-queue/'.length)}`]
            )
          }))
          builder.onLoad(
            { filter: /packages\/(task-queue|task-queue-legacy)\/src\/.*\.ts$/ },
            (args) => ({
              contents: execFileSync(
                'git',
                ['show', `${revision}:${args.path.slice(process.cwd().length + 1)}`],
                { encoding: 'utf8' }
              ),
              loader: 'ts'
            })
          )
          builder.onResolve({ filter: /^node:crypto$/ }, (args) =>
            args.importer.endsWith('/api/index.ts')
              ? { path: 'entropy', namespace: 'io' }
              : undefined
          )
          builder.onLoad({ filter: /.*/, namespace: 'io' }, () => ({
            contents: 'export const randomUUID = () => "attempt"'
          }))
        }
      }
    ]
  })
  const loaded = await import(outfile)
  return all ? loaded : loaded.TaskQueueAPI
}

const fixture = (overrides = {}) => {
  const trace = [],
    published = [],
    counts = []
  const sqlite = new Database(':memory:')
  const nativeClock = new Database(':memory:')
  sqlite.function('strftime', { varargs: true }, (...args) => {
    if (args.length === 2 && args[0] === '%s' && args[1] === 'now') {
      return '1'
    }
    const placeholders = args.map(() => '?').join(', ')
    return nativeClock.prepare(`SELECT strftime(${placeholders}) AS value`).get(...args).value
  })
  const admission = new LegacyAdmission()
  const rawProfiles = {}
  const objects = {
    settings: {
      get(key) {
        trace.push(['get', key])
        return key === 'downloadPath' ? '  /fixture/out ' : 2
      }
    },
    paths: {
      getPath(key) {
        trace.push(['path', key])
        return `/fixture/${key}`
      }
    },
    database: () => ({ sqlite, path: '/fixture/db' }),
    merge: () => ({ merged: false, tasksCopied: 0 }),
    logger: {
      info(message) {
        trace.push(['info', message])
      },
      warn(message) {
        trace.push(['warn', message])
      }
    },
    stopAutoTranscription: () => {
      trace.push(['auto-stop'])
    },
    profiles: {
      rawStops: {
        instagram: () => rawProfiles.instagram,
        onlyFans: () => rawProfiles.onlyFans,
        fansly: () => rawProfiles.fansly
      },
      onlyFans: Effect.sync(() => {
        trace.push(['onlyfans'])
        rawProfiles.onlyFans = { stop: () => trace.push(['onlyfans-stop']) }
        return {
          stop: Effect.sync(() => {
            trace.push(['onlyfans-stop'])
          })
        }
      }),
      fansly: Effect.sync(() => {
        trace.push(['fansly'])
        rawProfiles.fansly = { stop: () => trace.push(['fansly-stop']) }
        return {
          stop: Effect.sync(() => {
            trace.push(['fansly-stop'])
          })
        }
      }),
      instagram: Effect.sync(() => {
        throw new Error('unused profile')
      })
    },
    blocker: { start: () => 1, stop: () => true, isStarted: () => false },
    admission: admission.state,
    ...overrides
  }
  const runs = []
  let owner
  const executor = Layer.succeed(TaskExecutor, {
    run: (ctx, sink) =>
      Effect.sync(() => {
        runs.push({ ctx, sink })
        return {
          cancel: () =>
            Effect.callback((resume) => {
              queueMicrotask(() => resume(Effect.void))
            }),
          pause: Effect.void
        }
      })
  })
  const ports = queueHostPorts(objects).pipe(Layer.provideMerge(executor))
  // Override only the external timer policy and entropy provider.
  const supplied = Layer.mergeAll(
    ports,
    ...(overrides.kill ? [queueProcessPorts(undefined, overrides.kill)] : []),
    Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 0 }),
    Layer.succeed(QueueRandom, { next: Effect.succeed(0), uuid: Effect.succeed('attempt') }),
    Layer.succeed(DesktopQueueObservation, {
      event: (event) =>
        Effect.sync(() => {
          counts.push(event)
          overrides.observe?.(event)
        })
    })
  )
  owner = makeQueueHost(
    supplied,
    (queue) => published.push(queue),
    () => 1000
  )
  return {
    owner,
    sqlite,
    admission,
    objects,
    trace,
    published,
    counts,
    runs,
    close: async () => {
      await owner.dispose()
      releaseHandle(sqlite)
      sqlite.close()
      nativeClock.close()
    }
  }
}

const baseHost = (objects, supplied = {}, revision = 'f28d553c', sourceOverride = undefined) => {
  const source =
    sourceOverride ??
    execFileSync('git', ['show', `${revision}:apps/desktop/src/main/lib/task-queue-host.ts`], {
      encoding: 'utf8'
    })
  const code = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22' }).code
  const nativeRequire = createRequire(import.meta.url)
  const modules = {
    '../settings.compatibility': { settingsManager: objects.settings },
    './legacy/MappingEnds.driver': MappingEnds,
    './parties/GalleryReports': GalleryReports,
    './parties/PartyFilesNode': PartyFilesNode,
    electron: { app: objects.paths },
    '@vidbee/task-queue-legacy/source-admission': { SourceAdmission: LegacyAdmission },
    ...supplied
  }
  const module = { exports: {} }
  runInThisContext(`(function(require,module,exports){${code}\n})`, {
    filename: 'apps/desktop/src/main/lib/task-queue-host.ts'
  })(
    (id) => (id.startsWith('node:') ? nativeRequire(id) : (modules[id] ?? {})),
    module,
    module.exports
  )
  return module.exports
}

const constructorFor = (acquire) => new Proxy(class Provider {}, { construct: acquire })

const frozenCapabilities = async (revision = 'f28d553c') => {
  const outfile = resolve(scratch, `host-capabilities-${serial++}.mjs`)
  const nativeRequire = createRequire(import.meta.url)
  await build({
    stdin: {
      contents: `export { restoreInstagramProfileGroupCaps } from './packages/downloader-core-legacy/src/instagram-enqueue.ts';
      export { restoreSocialMediaGroupCaps } from './packages/downloader-core-legacy/src/social-media-service.ts';
      export { restoreBrowserCaptureGroupCap } from './packages/downloader-core-legacy/src/playlist-plan.ts';
      export { applyTranscriptionConcurrency } from './packages/transcription-legacy/src/concurrency.ts';
      export { startDownloadPowerSaveGuard } from './apps/desktop/src/main/lib/download-power-save.ts';`,
      resolveDir: process.cwd()
    },
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    plugins: [
      {
        name: 'git-host-capabilities',
        setup(builder) {
          builder.onResolve({ filter: /^@vidbee\// }, (args) => ({
            path: nativeRequire.resolve(args.path)
          }))
          builder.onLoad({ filter: /\/(packages|apps)\/.*\.ts$/ }, (args) => ({
            contents: execFileSync(
              'git',
              ['show', `${revision}:${args.path.slice(process.cwd().length + 1)}`],
              { encoding: 'utf8' }
            ),
            loader: 'ts'
          }))
        }
      }
    ]
  })
  return import(outfile)
}

const fullHostPair = async (
  strict,
  capabilities,
  Base,
  configure = () => {},
  revision = 'f28d553c'
) => {
  const trace = []
  const f = fixture()
  const profiles = Object.fromEntries(
    ['onlyfans', 'fansly', 'instagram'].map((name) => [
      name,
      {
        stop: async () => {
          trace.push(['profile-stop', name])
        }
      }
    ])
  )
  const provider = (name) => {
    f.objects.paths.getPath('userData')
    trace.push(['profile', name])
    return profiles[name]
  }
  const raw = {
    run: (context, sink) => ({
      cancel: async () => {
        sink.onFinish({
          ...context,
          closedAt: 1001,
          stdoutTail: '',
          stderrTail: '',
          result: { type: 'cancelled' }
        })
      },
      pause: async () => {}
    })
  }
  f.objects.settings.get = (key) => {
    trace.push(['get', key])
    return key === 'downloadPath' ? '/fixture/out' : 3
  }
  f.objects.paths.getPath = (key) => {
    trace.push(['path', key])
    return `/fixture/${key}`
  }
  f.objects.logger.info = function (...args) {
    trace.push(['info', this === f.objects.logger, args])
  }
  f.objects.logger.warn = function (...args) {
    trace.push(['warn', this === f.objects.logger, args])
  }
  f.objects.stopAutoTranscription = () => trace.push(['auto-stop'])
  const published = []
  configure(f, trace)
  let host
  if (strict) {
    const merge = f.objects.merge
    f.objects.merge = (sqlite) => {
      f.objects.paths.getPath('userData')
      return merge(sqlite)
    }
    const { makeDesktopQueueHost } = await import('../src/main/legacy/desktop-queue-host.ts')
    host = makeDesktopQueueHost({
      objects: f.objects,
      admission: f.admission,
      onlyFans: () => provider('onlyfans'),
      fansly: () => provider('fansly'),
      instagram: () => provider('instagram'),
      instagramService: (original) => ({
        stop: Effect.tryPromise({ try: () => original.stop(), catch: (original) => original })
      }),
      executor: () => {
        host.resolveDesktopDownloadDir()
        host.resolveDesktopDownloadDir()
        host.resolveDesktopDownloadDir()
        host.getDesktopOnlyFansProfiles()
        host.getDesktopFanslyProfiles()
        f.objects.paths.getPath('userData')
        return raw
      },
      publish: (q) => published.push(q),
      clock: () => 1000,
      random: { next: Effect.succeed(0), uuid: Effect.succeed('attempt') }
    })
  } else {
    class EmptyExecutor {}
    host = baseHost(
      f.objects,
      {
        electron: { app: f.objects.paths, powerSaveBlocker: f.objects.blocker },
        '../utils/logger': { scopedLoggers: { engine: f.objects.logger } },
        './database': { getDatabaseConnection: f.objects.database },
        './queue-ref': { setDesktopTaskQueueRef: (q) => published.push(q) },
        '@vidbee/db/legacy/task-queue': { TASK_QUEUE_DDL_V1 },
        '@vidbee/db/legacy/transcripts': {
          TRANSCRIPT_DDL_V1: (await import('@vidbee/db/transcripts')).TRANSCRIPT_DDL_V1
        },
        '@vidbee/task-queue-legacy': {
          MemoryPersistAdapter,
          SqlitePersistAdapter,
          TaskQueueAPI: class extends Base {
            constructor(options) {
              super({
                ...options,
                filePresent: f.objects.filePresent,
                clock: () => 1000,
                rng: () => 0
              })
            }
          },
          ExecutorRouter: constructorFor(() => raw)
        },
        '@vidbee/browser-capture-legacy': {
          BrowserCaptureExecutor: EmptyExecutor,
          DrmFallbackExecutor: EmptyExecutor
        },
        '@vidbee/browser-capture-legacy/onlyfans-profile': {
          OnlyFansBrowserExecutor: EmptyExecutor,
          OnlyFansProfiles: constructorFor(() => {
            trace.push(['profile', 'onlyfans'])
            return profiles.onlyfans
          })
        },
        '@vidbee/browser-capture-legacy/fansly-profile': {
          FanslyProfiles: constructorFor(() => {
            trace.push(['profile', 'fansly'])
            return profiles.fansly
          })
        },
        '@vidbee/downloader-core-legacy': {
          ...capabilities,
          YtDlpExecutor: EmptyExecutor,
          GalleryDlExecutor: EmptyExecutor,
          HostRoutingExecutor: EmptyExecutor,
          InstagramProfileInspector: constructorFor(() => {
            trace.push(['profile', 'instagram'])
            return profiles.instagram
          })
        },
        '@vidbee/downloader-core-legacy/social-media-service': capabilities,
        '@vidbee/transcription-legacy': {
          ...capabilities,
          mergeLegacyTaskQueueDb: () => f.objects.merge(f.sqlite),
          nodeBinaryName: () => 'node',
          resolveBundledNodePath: () => '/fixture/node',
          TranscriptionExecutor: EmptyExecutor
        },
        '@vidbee/transcription-legacy/attachments': {
          acquireBorrowedTranscriptionExecutor: () => ({
            executor: new EmptyExecutor(),
            dispose: () => {}
          })
        },
        './legacy/AsrModelExecutor.entry': { DesktopAsrModelExecutor: EmptyExecutor },
        './legacy/DesktopCloudTranscription.entry': { desktopCloudLive: Layer.empty },
        './bundled-resources-path': { resolveBundledResourcesPath: () => '/fixture/resources' },
        './transcript-host': {
          getTranscriptStore: () => ({}),
          getModelManager: () => ({ modelsDir: '/fixture/models' }),
          resolveTranscriptionWorkerScript: () => '/fixture/worker',
          resolveTranscriptionBackend: () => 'local',
          stopAutoTranscription: () => f.objects.stopAutoTranscription()
        },
        './media-transform-executor': { MediaTransformExecutor: EmptyExecutor },
        './subtitle-download-executor': { SubtitleDownloadExecutor: EmptyExecutor },
        './asr-model-executor': { AsrModelExecutor: EmptyExecutor },
        './download-power-save': capabilities
      },
      revision
    )
  }
  return {
    ...f,
    host,
    trace,
    profiles,
    raw,
    published,
    close: async () => {
      await host.stopDesktopTaskQueue().catch(() => {})
      await host.dispose?.()
      await f.close()
    }
  }
}

const unavailable = () => {
  throw new Error('Unrelated activation family invoked')
}
const loadRegistry = () => {
  const module = { exports: {} }
  const source = readFileSync(
    'apps/desktop/src/main/lib/legacy/DownloadsActivationRegistry.ts',
    'utf8'
  )
  runInThisContext(
    `(function(require,module,exports){${transformSync(source, { loader: 'ts', format: 'cjs' }).code}\n})`
  )(unavailable, module, module.exports)
  return module.exports
}
// Keep callable metadata/identity while borrowing every legacy export from an unrelated receiver.
const borrowedSurface = (surface) => {
  const receiver = Object.freeze({ unrelated: true })
  const functions = new Map()
  return new Proxy(surface, {
    get(target, key) {
      const value = Reflect.get(target, key)
      if (typeof value !== 'function') {
        return value
      }
      if (!functions.has(key)) {
        functions.set(
          key,
          new Proxy(value, {
            apply(callable, _receiver, args) {
              return Reflect.apply(callable, receiver, [...args, 'ignored legacy argument'])
            }
          })
        )
      }
      return functions.get(key)
    }
  })
}
const guarded = (f, modules = {}) => {
  const registry = loadRegistry()
  const reads = []
  const selected = new Proxy(f.host, {
    get(target, key, receiver) {
      reads.push(key)
      return Reflect.get(target, key, receiver)
    }
  })
  registry.installDownloadsBindings(
    () => ({
      queue: selected,
      history: {
        getHistory: unavailable,
        getHistoryCount: unavailable,
        hasHistoryForUrl: unavailable,
        addHistoryItem: unavailable,
        detail: unavailable,
        finishDetail: unavailable,
        deleteLegacy: unavailable,
        unique: unavailable,
        terminalTasks: unavailable,
        terminal: unavailable
      },
      localImport: unavailable,
      migrate: unavailable,
      library: {
        start: unavailable,
        agent: unavailable,
        prompt: unavailable,
        startSlices: { queue: unavailable, store: unavailable, afterStore: unavailable }
      }
    }),
    () => false,
    unavailable
  )
  const surface = baseHost(
    f.objects,
    { './legacy/DownloadsActivationRegistry': registry, ...modules },
    'f28d553c',
    readFileSync('apps/desktop/src/main/lib/task-queue-host.ts', 'utf8')
  )
  reads.length = 0
  return { surface: borrowedSurface(surface), reads }
}

// Seed at awaited provider phases, after external I/O, and run through final settlement.
let phaseSeed
const observe = async (action, trace, immediate = true) => {
  let settled = false
  let turn = 0
  let error
  let seeded = false
  let finishMarkers
  const markers = new Promise((resolve2) => {
    finishMarkers = resolve2
  })
  const seed = () => {
    if (seeded) {
      return
    }
    seeded = true
    const mark = () => {
      trace.push(['turn', turn++])
      if (settled) {
        finishMarkers()
      } else {
        queueMicrotask(mark)
      }
    }
    queueMicrotask(mark)
  }
  phaseSeed = seed
  const pending = action()
  expect(pending).toBeInstanceOf(Promise)
  const completion = pending.then(
    (value) => {
      trace.push(['settled', value])
      settled = true
      if (!seeded) {
        finishMarkers()
      }
    },
    (failure) => {
      error = failure
      trace.push(['rejected'])
      settled = true
      if (!seeded) {
        finishMarkers()
      }
    }
  )
  if (immediate) {
    seed()
  }
  await completion
  await markers
  phaseSeed = undefined
  return error
}
const seedFinalRestore = (q) => {
  const group = q.setMaxPerGroup
  q.setMaxPerGroup = function (...args) {
    if (args[0] === 'fansly-browser') {
      phaseSeed?.()
    }
    return group.apply(this, args)
  }
}

const capabilities = await frozenCapabilities()
const Base = await base()

const shutdownFixture = ({
  holdRecovery = false,
  recoveryError,
  duringRecovery,
  powerGuardFailure,
  prepareFailure,
  stopFailure
} = {}) => {
  const f = fixture()
  if (prepareFailure) {
    f.objects.stopAutoTranscription = () => {
      throw prepareFailure
    }
  }
  const recoveryEntered = Promise.withResolvers()
  const recovery = Promise.withResolvers()
  const disposeEntered = Promise.withResolvers()
  const dispose = Promise.withResolvers()
  const counts = { acquired: 0, disposed: 0 }
  const observations = []
  let host
  const graph = makeQueueHost(
    Layer.mergeAll(
      queueHostPorts(f.objects),
      queueExecutorRouter(
        () => host.desktopQueueActivationSuppliers().executor(),
        (effect) => graph.runSync(effect)
      ),
      Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 0 }),
      ...(powerGuardFailure
        ? [
            Layer.succeed(DesktopPowerSave, {
              readActive: unavailable,
              startGuard: () => Effect.die(powerGuardFailure)
            })
          ]
        : []),
      Layer.succeed(DesktopQueueObservation, {
        event: (event) => {
          observations.push(event)
          if (event[0] === 'stop' && stopFailure) {
            return Effect.die(stopFailure)
          }
          if (event[0] === 'start' && holdRecovery) {
            duringRecovery?.(host)
            recoveryEntered.resolve()
            return Effect.promise(() => recovery.promise)
          }
          return Effect.void
        }
      })
    ),
    (queue) => f.published.push(queue),
    () => 1000
  )

  if (recoveryError !== undefined) {
    const prepare = f.sqlite.prepare.bind(f.sqlite)
    f.sqlite.prepare = (sql) => {
      if (sql.includes('SELECT tasks.*')) {
        throw recoveryError
      }
      return prepare(sql)
    }
  }

  class UnusedExecutor {}
  host = guarded(
    { ...f, host: graph },
    {
      '@vidbee/task-queue-legacy': { ExecutorRouter },
      '../utils/logger': { scopedLoggers: { engine: f.objects.logger } },
      '@vidbee/transcription-legacy': {
        nodeBinaryName: () => 'node',
        resolveBundledNodePath: () => '/fixture/node'
      },
      '@vidbee/transcription-legacy/attachments': {
        acquireBorrowedTranscriptionExecutor: () => {
          counts.acquired++
          return {
            executor: new UnusedExecutor(),
            dispose: () => {
              counts.disposed++
              disposeEntered.resolve()
              return dispose.promise
            }
          }
        }
      },
      '@vidbee/browser-capture-legacy': {
        BrowserCaptureExecutor: UnusedExecutor,
        DrmFallbackExecutor: UnusedExecutor
      },
      '@vidbee/browser-capture-legacy/onlyfans-profile': {
        OnlyFansBrowserExecutor: UnusedExecutor,
        OnlyFansProfiles: UnusedExecutor
      },
      '@vidbee/browser-capture-legacy/fansly-profile': { FanslyProfiles: UnusedExecutor },
      '@vidbee/downloader-core-legacy': {
        YtDlpExecutor: UnusedExecutor,
        GalleryDlExecutor: UnusedExecutor,
        HostRoutingExecutor: UnusedExecutor
      },
      './bundled-resources-path': { resolveBundledResourcesPath: () => '/fixture/resources' },
      './legacy/AsrModelExecutor.entry': { DesktopAsrModelExecutor: UnusedExecutor },
      './legacy/RemoteCaptionLifetime.entry': { stopRemoteCaptionLifetime: () => undefined },
      './media-transform-executor': { MediaTransformExecutor: UnusedExecutor },
      './subtitle-download-executor': { SubtitleDownloadExecutor: UnusedExecutor },
      './transcript-host': {
        getTranscriptStore: () => ({}),
        getModelManager: () => ({ modelsDir: '/fixture/models' }),
        resolveTranscriptionWorkerScript: () => '/fixture/worker',
        resolveTranscriptionBackend: () => 'sherpa'
      }
    }
  ).surface

  return {
    host,
    graph,
    counts,
    startNative: () => Effect.runPromise(graph.runSync(DesktopQueueHost).start),
    observations,
    recoveryEntered: recoveryEntered.promise,
    releaseRecovery: recovery.resolve,
    disposeEntered: disposeEntered.promise,
    releaseDispose: dispose.resolve,
    rejectDispose: dispose.reject,
    close: async () => {
      recovery.resolve()
      dispose.resolve()
      await host.stopDesktopTaskQueue().catch(() => {})
      await graph.dispose()
      await f.close()
    }
  }
}

const turn = () => new Promise((resolve2) => setImmediate(resolve2))

for (const result of ['success', 'failure']) {
  test(`concurrent selected stops share one acquired executor disposal: ${result}`, async () => {
    const f = shutdownFixture()
    try {
      await f.host.startDesktopTaskQueue()
      const settlements = []
      const observeStop = (pending, label) =>
        pending.then(
          () => {
            settlements.push(label)
            return undefined
          },
          (error) => {
            settlements.push(label)
            return error
          }
        )
      const first = observeStop(f.host.stopDesktopTaskQueue(), 'first')
      await f.disposeEntered
      const second = observeStop(f.host.stopDesktopTaskQueue(), 'second')
      const quit = observeStop(f.host.stopAcquiredDesktopTranscription(), 'quit')
      await turn()
      expect(f.counts).toEqual({ acquired: 1, disposed: 1 })
      expect(f.observations.filter(([kind]) => kind === 'stop')).toHaveLength(1)
      expect(f.graph.retained.started()).toBe(true)
      expect(settlements).toEqual([])
      const failure = result === 'failure' ? new Error('executor dispose failed') : undefined
      if (failure === undefined) {
        f.releaseDispose()
      } else {
        f.rejectDispose(failure)
      }
      const lateQuit = await new Promise((resolve2) =>
        queueMicrotask(() =>
          resolve2({
            pending: f.host.stopAcquiredDesktopTranscription(),
            started: f.graph.retained.started()
          })
        )
      )
      expect(lateQuit.started).toBe(true)
      expect(lateQuit.pending).toBeInstanceOf(Promise)
      const closing = observeStop(lateQuit.pending, 'closing')
      for (const outcome of await Promise.all([first, second, quit, closing])) {
        expect(outcome).toBe(failure)
      }
      expect(settlements).toEqual(['first', 'second', 'quit', 'closing'])
      expect(f.graph.retained.started()).toBe(false)
    } finally {
      await f.close()
    }
  })
}

for (const outcome of ['success', 'failure']) {
  test(`quit awaits actual selected recovery and executor close after recovery ${outcome}`, async () => {
    const original = new Error('fixture recovery failure')
    const f = shutdownFixture({
      holdRecovery: true,
      recoveryError: outcome === 'failure' ? original : undefined
    })
    try {
      const startup = f.host.startDesktopTaskQueue().then(
        () => undefined,
        (error) => error
      )
      await Promise.race([
        f.recoveryEntered,
        startup.then((error) => {
          throw new Error('Startup settled before entering the held recovery', { cause: error })
        })
      ])
      let quitSettled = false
      const quitting = f.host.stopAcquiredDesktopTranscription()
      expect(quitting).toBeInstanceOf(Promise)
      const receipt = quitting.then(
        () => {
          quitSettled = true
          return undefined
        },
        (error) => {
          quitSettled = true
          return error
        }
      )
      await turn()
      expect(f.counts).toEqual({ acquired: 1, disposed: 0 })
      expect(quitSettled).toBe(false)
      f.releaseRecovery()
      expect(await startup).toBe(outcome === 'failure' ? original : undefined)
      await Promise.race([
        f.disposeEntered,
        receipt.then((error) => {
          throw new Error('Quit settled before executor disposal', { cause: error })
        })
      ])
      await turn()
      expect(f.counts).toEqual({ acquired: 1, disposed: 1 })
      expect(quitSettled).toBe(false)
      f.releaseDispose()
      expect(await receipt).toBeUndefined()
      expect(f.graph.retained.started()).toBe(false)
    } finally {
      await f.close()
    }
  })
}

test('a quit reentering selected startup still waits for recovery', async () => {
  let quitting
  const f = shutdownFixture({
    holdRecovery: true,
    duringRecovery: (host) => {
      quitting = host.stopAcquiredDesktopTranscription()
    }
  })
  try {
    const startup = f.host.startDesktopTaskQueue()
    await f.recoveryEntered
    expect(quitting).toBeInstanceOf(Promise)
    await turn()
    expect(f.counts).toEqual({ acquired: 1, disposed: 0 })
    f.releaseRecovery()
    await startup
    await f.disposeEntered
    f.releaseDispose()
    await quitting
    expect(f.graph.retained.started()).toBe(false)
  } finally {
    await f.close()
  }
})

for (const outcome of ['ready', 'failure after kernel start']) {
  test(`quit seals both start paths and drains a native-only startup: ${outcome}`, async () => {
    const guardError = outcome === 'ready' ? undefined : new Error('power guard did not start')
    const f = shutdownFixture({ holdRecovery: true, powerGuardFailure: guardError })
    try {
      const startup = f.startNative().then(
        () => undefined,
        (error) => error
      )
      await f.recoveryEntered
      expect(f.graph.retained.started()).toBe(false)
      const quitting = f.host.stopAcquiredDesktopTranscription()
      let quitSettled = false
      void quitting.then(() => {
        quitSettled = true
      })

      await expect(f.host.startDesktopTaskQueue()).rejects.toThrow(
        'Desktop task queue is shutting down'
      )
      await expect(f.startNative()).rejects.toMatchObject({
        original: { message: 'Desktop task queue is shutting down' }
      })
      expect(quitSettled).toBe(false)
      expect(f.counts).toEqual({ acquired: 1, disposed: 0 })
      f.releaseRecovery()
      expect(await startup).toBe(guardError)

      await f.disposeEntered
      expect(f.observations.filter(([kind]) => kind === 'stop')).toHaveLength(1)
      expect(quitSettled).toBe(false)
      f.releaseDispose()
      await quitting
      await expect(f.host.startDesktopTaskQueue()).rejects.toThrow(
        'Desktop task queue is shutting down'
      )
      expect(f.counts).toEqual({ acquired: 1, disposed: 1 })
      expect(f.observations.filter(([kind]) => kind === 'start')).toHaveLength(1)
    } finally {
      await f.close()
    }
  })
}

for (const edge of ['prepareFailure', 'stopFailure']) {
  test(`quit closes the executor after ${edge} and reports the original failure`, async () => {
    const original = new Error(edge)
    const f = shutdownFixture({ [edge]: original })
    try {
      await f.host.startDesktopTaskQueue()
      const quit = f.host.stopAcquiredDesktopTranscription().then(
        () => undefined,
        (error) => error
      )
      await Promise.race([
        f.disposeEntered,
        quit.then(() => {
          throw new Error('Quit settled before releasing the executor')
        })
      ])
      expect(f.observations.filter(([kind]) => kind === 'stop')).toHaveLength(1)
      f.releaseDispose()
      expect(await quit).toBe(original)
      expect(f.counts).toEqual({ acquired: 1, disposed: 1 })
    } finally {
      await f.close()
    }
  })
}

for (const mode of ['success', 'stop-throw', 'reentry']) {
  test(`queue retained guards and real I1 lifecycle match git base: ${mode}`, async () => {
    const original = new Error(`queue ${mode}`)
    const run = async (selected) => {
      let invokeQueue
      let fail = mode === 'stop-throw'
      const f = await fullHostPair(selected, capabilities, Base, (fixture2, events) => {
        fixture2.objects.stopAutoTranscription = () => {
          events.push(['auto-stop'])
          if (fail) {
            fail = false
            throw original
          }
          if (mode === 'reentry') {
            events.push(['reentry', invokeQueue() === fixture2.publishedQueue])
          }
        }
      })
      const g = selected ? guarded(f) : { surface: borrowedSurface(f.host), reads: [] }
      const h = g.surface
      const trace = f.trace
      try {
        for (const name of [
          'getDesktopTaskQueue',
          'resolveDesktopDownloadDir',
          'applyDesktopQueueConcurrency',
          'startDesktopTaskQueue',
          'waitForDesktopTaskQueueReady',
          'stopDesktopTaskQueue'
        ]) {
          expect(h[name].name).toBe(name)
          expect(h[name].length).toBe(name === 'waitForDesktopTaskQueueReady' ? 1 : 0)
          expect(h[name]).toBe(h[name])
        }
        // A stop before startup cannot acquire the lazy graph.
        await observe(() => h.stopDesktopTaskQueue(), trace)
        expect(f.published).toEqual([])
        const q = h.getDesktopTaskQueue()
        f.publishedQueue = q
        invokeQueue = () => h.getDesktopTaskQueue()
        expect(h.getDesktopTaskQueue()).toBe(q)
        expect(f.published).toEqual([q])
        trace.push(['directory', h.resolveDesktopDownloadDir()])
        h.applyDesktopQueueConcurrency()
        seedFinalRestore(q)
        await observe(
          () => {
            const first = h.startDesktopTaskQueue()
            expect(h.startDesktopTaskQueue()).toBe(first)
            return first
          },
          trace,
          false
        )
        await observe(() => h.waitForDesktopTaskQueueReady(new AbortController().signal), trace)
        const failure = await observe(() => h.stopDesktopTaskQueue(), trace)
        expect(failure).toBe(mode === 'stop-throw' ? original : undefined)
        if (failure !== undefined) {
          await observe(() => h.stopDesktopTaskQueue(), trace)
        }
        expect(h.getDesktopTaskQueue()).toBe(q)
        await observe(() => h.startDesktopTaskQueue(), trace, false)
        expect(h.getDesktopTaskQueue()).toBe(q)
        await observe(() => h.stopDesktopTaskQueue(), trace)
        expect(f.sqlite.open).toBe(true)
        expect(f.published).toEqual([q])
        if (selected) {
          for (const name of [
            'getDesktopTaskQueue',
            'resolveDesktopDownloadDir',
            'applyDesktopQueueConcurrency',
            'startDesktopTaskQueue',
            'retained'
          ]) {
            expect(g.reads, `selected queue entry must execute: ${name}`).toContain(name)
          }
        }
        return trace
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const mode of ['preabort', 'abort-wait', 'ready-event']) {
  test(`queue retained readiness frame preserves git-base settlement: ${mode}`, async () => {
    const reason = new Error('readiness reason')
    const run = async (selected) => {
      const f = await fullHostPair(selected, capabilities, Base)
      const g = selected ? guarded(f) : { surface: borrowedSurface(f.host), reads: [] }
      const h = g.surface
      const signal = new AbortController()
      try {
        if (mode === 'preabort') {
          signal.abort(reason)
        }
        const pending = h.waitForDesktopTaskQueueReady(signal.signal)
        expect(f.published).toEqual([])
        expect(f.trace).toEqual([])
        if (mode === 'abort-wait') {
          signal.abort(reason)
        }
        const waiting = observe(() => pending, f.trace, mode !== 'ready-event')
        if (mode === 'ready-event') {
          seedFinalRestore(h.getDesktopTaskQueue())
          await h.startDesktopTaskQueue()
        }
        const error = await waiting
        if (mode === 'preabort') {
          expect(error).toBe(reason)
        } else if (mode === 'abort-wait') {
          expect(error.name).toBe('AbortError')
          expect(error.code).toBe('ABORT_ERR')
          expect(error.cause).toBe(reason)
        } else {
          expect(error).toBeUndefined()
        }
        if (selected && mode !== 'preabort') {
          expect(g.reads, 'selected readiness must read its owner without acquiring').toContain(
            'retained'
          )
        }
        return f.trace
      } finally {
        signal.abort(reason)
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const value of [undefined, null, false, 0, 7, '', '   ', '\t\n', ' /fixture/raw ']) {
  test(`queue guarded directory keeps base scalar handling: ${String(value)}`, async () => {
    const run = async (selected) => {
      const f = await fullHostPair(selected, capabilities, Base, (fixture2, trace) => {
        fixture2.objects.settings.get = function (key) {
          expect(this).toBe(fixture2.objects.settings)
          trace.push(['get', key])
          return value
        }
      })
      try {
        const g = selected ? guarded(f) : { surface: borrowedSurface(f.host) }
        const result = g.surface.resolveDesktopDownloadDir.call({ receiver: true }, 'ignored')
        expect(f.published).toEqual([])
        return { result, trace: f.trace }
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const boundary of ['directory', 'acquisition', 'caps', 'assigned-caps']) {
  test(`queue guarded synchronous failure retains original and ownership: ${boundary}`, async () => {
    const original = Object.create(null)
    const run = async (selected) => {
      let broken = boundary !== 'caps'
      const f = await fullHostPair(selected, capabilities, Base, (fixture2, trace) => {
        const get = fixture2.objects.settings.get
        fixture2.objects.settings.get = function (key) {
          expect(this).toBe(fixture2.objects.settings)
          if (
            broken &&
            key ===
              (boundary === 'directory'
                ? 'downloadPath'
                : boundary === 'assigned-caps'
                  ? 'maxConcurrentTranscriptions'
                  : 'maxConcurrentDownloads')
          ) {
            trace.push(['settings.failure', key])
            throw original
          }
          return get.call(this, key)
        }
      })
      try {
        const g = selected ? guarded(f) : { surface: borrowedSurface(f.host) }
        const h = g.surface
        let queue
        if (boundary === 'caps') {
          queue = h.getDesktopTaskQueue()
          broken = true
        }
        const action =
          boundary === 'directory'
            ? h.resolveDesktopDownloadDir
            : boundary === 'caps'
              ? h.applyDesktopQueueConcurrency
              : h.getDesktopTaskQueue
        let caught
        try {
          action.call({ receiver: true }, 'ignored')
        } catch (error) {
          caught = error
        }
        expect(caught).toBe(original)
        broken = false
        if (boundary === 'directory') {
          expect(f.published).toEqual([])
          return { trace: f.trace, directory: h.resolveDesktopDownloadDir() }
        }
        const retained = h.getDesktopTaskQueue()
        expect(h.getDesktopTaskQueue()).toBe(retained)
        if (queue !== undefined) {
          expect(retained).toBe(queue)
        }
        // Base retains an assigned queue after caps fail, without repairing publication.
        expect(f.published.length).toBe(boundary === 'assigned-caps' ? 0 : 1)
        return { trace: f.trace, publications: f.published.length, tasks: retained.list({}) }
      } finally {
        broken = false
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

test('queue retained startup failure clears shared Promise and preserves base retry state', async () => {
  const original = new Error('recovery failed')
  const run = async (selected) => {
    const f = await fullHostPair(selected, capabilities, Base)
    const g = selected ? guarded(f) : { surface: borrowedSurface(f.host) }
    const h = g.surface
    try {
      const q = h.getDesktopTaskQueue()
      seedFinalRestore(q)
      const prepare = f.sqlite.prepare.bind(f.sqlite)
      let broken = true
      f.sqlite.prepare = (sql) => {
        if (broken && sql.includes('SELECT tasks.*')) {
          f.trace.push(['load.failure'])
          phaseSeed?.()
          throw original
        }
        return prepare(sql)
      }
      let failed
      const error = await observe(
        () => {
          failed = h.startDesktopTaskQueue()
          expect(h.startDesktopTaskQueue()).toBe(failed)
          return failed
        },
        f.trace,
        false
      )
      expect(error).toBe(original)
      expect(h.getDesktopTaskQueue()).toBe(q)
      broken = false
      await observe(
        () => {
          const retry = h.startDesktopTaskQueue()
          expect(retry).not.toBe(failed)
          return retry
        },
        f.trace,
        false
      )
      await observe(() => h.stopDesktopTaskQueue(), f.trace)
      expect(f.published).toEqual([q])
      return f.trace
    } finally {
      await f.close()
    }
  }
  expect(await run(true)).toStrictEqual(await run(false))
})

test('queue retained legacy paths execute only spans inherited from integration base', async () => {
  const revision = '7d3ca56e'
  const shippingCapabilities = await frozenCapabilities(revision)
  const Shipping = await base(false, revision)
  const nativeSpan = Tracer.nativeTracer.span
  const run = async (selected) => {
    const spans = []
    Tracer.nativeTracer.span = function (options) {
      spans.push(options.name)
      return nativeSpan.call(this, options)
    }
    let f
    try {
      f = await fullHostPair(selected, shippingCapabilities, Shipping, () => {}, revision)
      const h = selected ? guarded(f).surface : f.host
      h.resolveDesktopDownloadDir()
      h.applyDesktopQueueConcurrency()
      await h.startDesktopTaskQueue()
      await h.waitForDesktopTaskQueueReady(new AbortController().signal)
      await h.stopDesktopTaskQueue()
      await f.close()
      f = undefined
      return spans
    } finally {
      if (f) {
        await f.close()
      }
      Tracer.nativeTracer.span = nativeSpan
    }
  }
  const expected = await run(false)
  const actual = await run(true)
  expect(expected.length).toBeGreaterThan(0)
  expect(actual.length).toBeGreaterThan(0)
  for (const span of actual) {
    expect(expected).toContain(span)
  }
  const control = []
  Tracer.nativeTracer.span = function (options) {
    control.push(options.name)
    return nativeSpan.call(this, options)
  }
  try {
    await Effect.runPromise(Effect.void.pipe(Effect.withSpan('I3a.queue.control')))
    expect(control).toEqual(['I3a.queue.control'])
    expect(expected).not.toContain(control[0])
  } finally {
    Tracer.nativeTracer.span = nativeSpan
  }
})

const rawProfileGetters = {
  instagram: 'getDesktopInstagramProfileInspector',
  onlyfans: 'getDesktopOnlyFansProfiles',
  fansly: 'getDesktopFanslyProfiles'
}

for (const acquired of [
  [],
  ['instagram'],
  ['onlyfans', 'fansly'],
  Object.keys(rawProfileGetters)
]) {
  test(`queue raw profile suppliers retain base identity and stop order: ${acquired.join(',')}`, async () => {
    const run = async (selected) => {
      const f = await fullHostPair(selected, capabilities, Base)
      try {
        for (const name of acquired) {
          const getter = f.host[rawProfileGetters[name]]
          expect(getter()).toBe(f.profiles[name])
          expect(getter()).toBe(f.profiles[name])
        }
        expect(f.published).toEqual([])
        await observe(() => f.host.stopDesktopInstagramProfileMappings(), f.trace)
        expect(f.published).toEqual([])
        expect(
          f.trace.filter((event) => event[0] === 'profile-stop').map((event) => event[1])
        ).toEqual(Object.keys(rawProfileGetters).filter((name) => acquired.includes(name)))
        return f.trace
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const failing of Object.keys(rawProfileGetters)) {
  for (const mode of ['throw', 'reject', 'thenable', 'held', 'reentry']) {
    test(`queue raw ${failing} stop preserves base prefix and settlement: ${mode}`, async () => {
      const original = Object.create(null)
      const run = async (selected) => {
        const f = await fullHostPair(selected, capabilities, Base)
        let release
        const held = new Promise((resolve2) => {
          release = resolve2
        })
        let enter
        const entered = new Promise((resolve2) => {
          enter = resolve2
        })
        try {
          for (const [name, getter] of Object.entries(rawProfileGetters)) {
            expect(f.host[getter]()).toBe(f.profiles[name])
          }
          let broken = true
          f.profiles[failing].stop = function () {
            expect(this).toBe(f.profiles[failing])
            f.trace.push(['profile-stop', failing])
            if (!broken) {
              return Promise.resolve()
            }
            if (mode === 'throw') {
              throw original
            }
            if (mode === 'reject') {
              return Promise.reject(original)
            }
            if (mode === 'held') {
              enter()
              return held
            }
            if (mode === 'thenable') {
              return Object.defineProperty({}, 'then', {
                value: (resolve2) => {
                  f.trace.push(['thenable', failing])
                  resolve2()
                }
              })
            }
            f.trace.push(['reentry', f.host[rawProfileGetters[failing]]() === this])
            return Promise.resolve()
          }
          const pending = f.host.stopDesktopInstagramProfileMappings.call({ receiver: true })
          f.trace.push(['returned'])
          expect(f.trace.filter((event) => event[0] === 'profile-stop')).toEqual([
            ['profile-stop', 'instagram']
          ])
          const observing = observe(() => pending, f.trace)
          if (mode === 'held') {
            await entered
            expect(f.trace.some((event) => event[0] === 'settled')).toBe(false)
            const reached = Object.keys(rawProfileGetters).slice(
              0,
              Object.keys(rawProfileGetters).indexOf(failing) + 1
            )
            expect(
              f.trace.filter((event) => event[0] === 'profile-stop').map((event) => event[1])
            ).toEqual(reached)
          }
          release()
          const failure = await observing
          expect(failure).toBe(['throw', 'reject'].includes(mode) ? original : undefined)
          const stops = f.trace
            .filter((event) => event[0] === 'profile-stop')
            .map((event) => event[1])
          const order = Object.keys(rawProfileGetters)
          expect(stops).toEqual(
            failure === original ? order.slice(0, order.indexOf(failing) + 1) : order
          )
          broken = false
          await observe(() => f.host.stopDesktopInstagramProfileMappings(), f.trace)
          for (const [name, getter] of Object.entries(rawProfileGetters)) {
            expect(f.host[getter]()).toBe(f.profiles[name])
          }
          expect(f.published).toEqual([])
          return f.trace
        } finally {
          release()
          await f.close()
        }
      }
      expect(await run(true)).toStrictEqual(await run(false))
    })
  }
}

test('queue explicit fixture disposal latches before a finalization failure and never retries', async () => {
  const original = new Error('fixture finalization observation failed')
  let closes = 0
  const f = fixture({
    observe: (event) => {
      if (event[0] === 'owned-closed') {
        closes += 1
        throw original
      }
    }
  })
  try {
    const q = f.owner.getDesktopTaskQueue()
    expect(f.published).toEqual([q])
    await expect(f.owner.dispose()).rejects.toBe(original)
    expect(closes).toBe(1)
    await expect(f.owner.dispose()).resolves.toBeUndefined()
    expect(closes).toBe(1)
    expect(() => f.owner.getDesktopTaskQueue()).toThrow('Desktop queue host is disposed')
    expect(f.published).toEqual([q])
    expect(f.sqlite.open).toBe(true)
  } finally {
    await f.close()
  }
})

for (const boundary of ['open', 'ddl', 'merge']) {
  test(`queue SQL ${boundary} failure preserves base fallback, status and retained attachment`, async () => {
    const original = new Error(`SQL ${boundary} failed`)
    const run = async (selected) => {
      const f = await fullHostPair(selected, capabilities, Base, (fixture2, trace) => {
        if (boundary === 'open') {
          fixture2.objects.database = () => {
            trace.push(['database.failure'])
            throw original
          }
        } else if (boundary === 'merge') {
          fixture2.objects.merge = () => {
            trace.push(['merge.failure'])
            throw original
          }
        } else {
          const exec = fixture2.sqlite.exec.bind(fixture2.sqlite)
          fixture2.sqlite.exec = (sql) => {
            trace.push(['ddl.failure'])
            if (sql === TASK_QUEUE_DDL_V1) {
              throw original
            }
            return exec(sql)
          }
        }
      })
      try {
        const h = selected ? guarded(f).surface : f.host
        expect(h.isDesktopTaskQueuePersistent()).toBe(false)
        expect(h.getDesktopTaskQueueDbPath()).toBeNull()
        expect(f.published).toEqual([])
        const q = h.getDesktopTaskQueue()
        expect(h.isDesktopTaskQueuePersistent()).toBe(false)
        expect(h.getDesktopTaskQueueDbPath()).toBeNull()
        expect(f.published).toEqual([q])
        expect(h.getDesktopTaskQueue()).toBe(q)
        expect(f.trace.filter((event) => event[0] === 'warn')).toHaveLength(1)
        expect(f.trace.find((event) => event[0] === 'warn')[2][1]).toBe(original)
        seedFinalRestore(q)
        await observe(() => h.startDesktopTaskQueue(), f.trace, false)
        await observe(() => h.stopDesktopTaskQueue(), f.trace)
        await observe(() => h.startDesktopTaskQueue(), f.trace, false)
        expect(h.getDesktopTaskQueue()).toBe(q)
        expect(f.published).toEqual([q])
        expect(f.sqlite.open).toBe(true)
        return f.trace
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const [name, getter] of Object.entries(rawProfileGetters)) {
  test(`queue raw ${name} acquisition preserves base failure identity and retry cache`, async () => {
    const original = Object.create(null)
    const run = async (selected) => {
      let broken = true
      const f = await fullHostPair(selected, capabilities, Base, (fixture2, trace) => {
        const getPath = fixture2.objects.paths.getPath
        fixture2.objects.paths.getPath = (key) => {
          if (broken && key === 'userData') {
            trace.push(['path.failure', key])
            throw original
          }
          return getPath(key)
        }
      })
      try {
        let caught
        try {
          f.host[getter]()
        } catch (error) {
          caught = error
        }
        expect(caught).toBe(original)
        expect(f.published).toEqual([])
        broken = false
        expect(f.host[getter]()).toBe(f.profiles[name])
        expect(f.host[getter]()).toBe(f.profiles[name])
        await observe(() => f.host.stopDesktopInstagramProfileMappings(), f.trace)
        expect(f.published).toEqual([])
        return f.trace
      } finally {
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const [result, processing] of [
  ['success', 'explicit'],
  ['error', 'explicit'],
  ['cancelled', 'explicit'],
  ['success', 'progress'],
  ['error', 'progress'],
  ['cancelled', 'progress']
]) {
  test(`queue retained attachment delivers task/PID events and persists terminal ${result}/${processing} like git base`, async () => {
    const run = async (selected) => {
      const f = await fullHostPair(selected, capabilities, Base, (fixture2) => {
        fixture2.objects.filePresent = () => true
      })
      const h = selected ? guarded(f).surface : f.host
      const runs = []
      const events = []
      const typed = []
      const output = {
        filePath: '/fixture/video.mp4',
        size: 10,
        durationMs: null,
        sha256: null,
        formatId: null
      }
      const error = {
        category: 'network-transient',
        exitCode: 1,
        rawMessage: 'fixture network',
        uiMessageKey: 'fixture.network',
        uiActionHints: [],
        retryable: false,
        suggestedRetryAfterMs: null
      }
      f.raw.run = (context, sink) => {
        runs.push({ context, sink })
        return { cancel: async () => {}, pause: async () => {} }
      }
      let off
      let offTyped
      try {
        const q = h.getDesktopTaskQueue()
        expect(f.published).toEqual([q])
        off = q.subscribe((event) => {
          events.push(structuredClone(event))
          // Subscriber reentry must see the published attachment and current task state.
          f.trace.push([
            'subscriber',
            event.type,
            h.getDesktopTaskQueue() === q,
            f.published.length === 1 && f.published[0] === q,
            structuredClone(q.get(event.taskId))
          ])
        })
        offTyped = q.on('snapshot-changed', (event) => typed.push(structuredClone(event)))
        seedFinalRestore(q)
        await observe(() => h.startDesktopTaskQueue(), f.trace, false)
        await observe(
          () =>
            q.add({
              id: 'event-task',
              maxAttempts: 1,
              input: { kind: 'video', url: 'https://example.com/event-task' }
            }),
          f.trace
        )
        expect(runs).toHaveLength(1)
        const { context, sink } = runs[0]
        expect(context.taskId).toBe('event-task')
        expect(q.get(context.taskId).status).toBe('running')
        const emit = (name, payload) => {
          sink[name]({ ...context, ...payload })
          f.trace.push(['callback-return', name, structuredClone(q.get(context.taskId))])
        }
        // Negative PIDs are fixture values; no real process is started or signalled.
        emit('onSpawn', { pid: -2, pidStartedAt: 17, kind: 'yt-dlp', spawnedAt: 1000 })
        expect(q.get(context.taskId).pid).toBe(-2)
        expect(q.get(context.taskId).pidStartedAt).toBe(17)
        emit('onProgress', {
          progress: {
            percent: 25,
            bytesDownloaded: 25,
            bytesTotal: 100,
            speedBps: 5,
            etaMs: 15_000,
            ticks: 1
          },
          enteredProcessing: processing === 'progress'
        })
        emit('onStd', { stream: 'stdout', line: 'fixture stdout' })
        emit('onStd', { stream: 'stderr', line: 'fixture stderr' })
        if (processing === 'explicit') {
          emit('onProcessing', {})
        }
        expect(q.get(context.taskId).status).toBe('processing')
        const terminal =
          result === 'success' ? 'completed' : result === 'error' ? 'failed' : 'cancelled'
        const finished = new Promise((resolve2) => {
          const stop = q.on('transition', (event) => {
            if (event.to === terminal) {
              stop()
              resolve2()
            }
          })
        })
        emit('onFinish', {
          closedAt: 1001,
          stdoutTail: 'fixture stdout',
          stderrTail: 'fixture stderr',
          result:
            result === 'success'
              ? { type: result, output }
              : result === 'error'
                ? { type: result, error, exitCode: 1 }
                : { type: result }
        })
        await finished
        // Drain the callback's remaining detached SQL work, rather than truncating its microtasks.
        await new Promise((resolve2) => setImmediate(resolve2))
        expect(q.get(context.taskId).status).toBe(terminal)
        expect(events.some((event) => event.type === 'progress')).toBe(true)
        const reentries = f.trace.filter((entry) => entry[0] === 'subscriber')
        expect(reentries.length).toBeGreaterThan(0)
        expect(reentries.every((entry) => entry[2] && entry[3])).toBe(true)
        expect(events.filter((event) => event.type === 'log').map((event) => event.line)).toEqual([
          'fixture stdout',
          'fixture stderr'
        ])
        expect(typed).toEqual(events.filter((event) => event.type === 'snapshot-changed'))
        const persisted = f.sqlite.prepare('SELECT * FROM tasks WHERE id = ?').get(context.taskId)
        expect(persisted.status).toBe(terminal)
        const attempts = f.sqlite
          .prepare('SELECT * FROM attempts WHERE task_id = ?')
          .all(context.taskId)
        expect(attempts).toHaveLength(1)
        const journal = f.sqlite
          .prepare('SELECT * FROM process_journal WHERE task_id = ? ORDER BY seq')
          .all(context.taskId)
        expect(journal.map((entry) => entry.op)).toEqual(['spawn', 'close'])
        expect(journal[0].pid).toBe(-2)
        expect(journal[0].pid_started_at).toBe(17)
        const before = events.length
        off()
        off()
        offTyped()
        offTyped()
        await observe(() => q.rename(context.taskId, 'after unsubscribe'), f.trace)
        expect(events).toHaveLength(before)
        await observe(() => h.stopDesktopTaskQueue(), f.trace)
        expect(h.getDesktopTaskQueue()).toBe(q)
        expect(f.published).toEqual([q])
        return {
          trace: f.trace,
          events,
          typed,
          task: structuredClone(q.get(context.taskId)),
          persisted,
          attempts,
          journal,
          log: await q.getTaskLog(context.taskId)
        }
      } finally {
        off?.()
        offTyped?.()
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}

for (const mode of ['persistent', 'cap-failure']) {
  test(`selected queue status getters preserve non-acquiring base observations: ${mode}`, async () => {
    const original = new Error('cap observation failed')
    const run = async (selected) => {
      let failCaps = mode === 'cap-failure'
      const f = await fullHostPair(selected, capabilities, Base, (fixture2) => {
        const get = fixture2.objects.settings.get
        fixture2.objects.settings.get = function (key) {
          if (failCaps && key === 'maxConcurrentTranscriptions') {
            throw original
          }
          return get.call(this, key)
        }
      })
      const g = selected ? guarded(f) : { surface: borrowedSurface(f.host) }
      const h = g.surface
      const statuses = []
      const status = () =>
        statuses.push([h.isDesktopTaskQueuePersistent(), h.getDesktopTaskQueueDbPath()])
      try {
        for (const name of ['isDesktopTaskQueuePersistent', 'getDesktopTaskQueueDbPath']) {
          expect(h[name].name).toBe(name)
          expect(h[name].length).toBe(0)
        }
        const before = f.trace.slice()
        status()
        expect(f.trace).toStrictEqual(before)
        expect(f.published).toEqual([])
        if (failCaps) {
          expect(() => h.getDesktopTaskQueue()).toThrow(original)
          status()
          expect(f.published).toEqual([])
          failCaps = false
        }
        const q = h.getDesktopTaskQueue()
        status()
        seedFinalRestore(q)
        await h.startDesktopTaskQueue()
        status()
        await h.stopDesktopTaskQueue()
        status()
        await h.startDesktopTaskQueue()
        status()
        expect(h.getDesktopTaskQueue()).toBe(q)
        if (selected) {
          expect(g.reads).toContain('isDesktopTaskQueuePersistent')
          expect(g.reads).toContain('getDesktopTaskQueueDbPath')
        }
        return { statuses, trace: f.trace, publications: f.published.length }
      } finally {
        failCaps = false
        await f.close()
      }
    }
    expect(await run(true)).toStrictEqual(await run(false))
  })
}
