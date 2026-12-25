import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scheduler from 'effect/Scheduler'
import { transform } from 'esbuild'
import { removeCancelledPartialFiles } from '../src/main/lib/DownloadsControl.driver.ts'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver.ts'

const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const baseCode = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'], {
    encoding: 'utf8'
  })
)
const facadeCode = await compile(
  readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8')
)
const entryCode = await compile(
  readFileSync(new URL('../src/main/lib/legacy/DownloadsCleanup.entry.ts', import.meta.url), 'utf8')
)
const original = new Error('original cleanup failure')
const fixture = (scenario, shape) => {
  const trace = []
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const options = { ...shape }
  const task = {
    id: 'cancelled',
    kind: scenario === 'subtitles' ? 'subtitles' : 'video',
    input: { options },
    output: { filePath: '/dl/output.mp4' }
  }
  if (scenario === 'no-options') {
    Reflect.deleteProperty(task.input, 'options')
  }
  if (scenario === 'no-output') {
    Reflect.deleteProperty(task, 'output')
  }
  if (scenario === 'kind-throw') {
    Object.defineProperty(task, 'kind', {
      get: () => {
        throw original
      }
    })
  }
  if (scenario === 'options-throw') {
    Object.defineProperty(task.input, 'options', {
      get: () => {
        throw original
      }
    })
  }
  if (scenario === 'id-getter' || scenario === 'id-throw') {
    Object.defineProperty(task, 'id', {
      get: () => {
        trace.push(['task-id'])
        if (scenario === 'id-throw') {
          throw original
        }
        return 'cancelled'
      }
    })
  }
  const targets = [
    { directory: '/dl', basenames: ['one.mp4'] },
    { directory: '/other', basenames: ['two.mp4'] }
  ]
  const host = {
    getTaskLog: (id) => {
      trace.push(['log', id])
      if (scenario === 'log-throw') {
        throw original
      }
      if (scenario === 'log-reject') {
        return Promise.reject(original)
      }
      if (scenario === 'null-log') {
        return Promise.resolve(null)
      }
      if (
        scenario === 'held-log' ||
        scenario === 'replace-options' ||
        scenario === 'mutate-options'
      ) {
        return held
      }
      return Promise.resolve('stored log')
    },
    targets: (input) => {
      trace.push(['targets', input])
      if (scenario === 'target-throw') {
        throw original
      }
      return scenario === 'empty-targets' ? [] : targets
    },
    deleteParts: (directory, basenames) => {
      trace.push([
        'delete',
        directory,
        basenames,
        basenames === targets[trace.filter((row) => row[0] === 'delete').length].basenames
      ])
      if (
        scenario === 'first-delete-throw' ||
        (scenario === 'second-delete-throw' && directory === '/other')
      ) {
        throw original
      }
      if (
        scenario === 'first-delete-reject' ||
        (scenario === 'second-delete-reject' && directory === '/other')
      ) {
        return Promise.reject(original)
      }
      return Promise.resolve(['removed.part'])
    },
    warn: (message, error) => {
      trace.push(['warn', message, error === original])
      if (scenario === 'warning-throw') {
        throw original
      }
    }
  }
  if (scenario === 'warning-throw') {
    Object.defineProperty(host, 'targets', {
      value: () => {
        throw original
      }
    })
  }
  for (const property of ['getTaskLog', 'targets', 'deleteParts']) {
    const capability = host[property]
    Object.defineProperty(host, property, {
      get: () => {
        trace.push(['acquire', property])
        if (scenario === `${property}-acquire-throw`) {
          throw original
        }
        return capability
      },
      configurable: true
    })
  }
  return { trace, host, task, options, release }
}
const load = (code, imports, permissive = false) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    assert.ok(permissive, `unexpected adapter import ${id}`)
    return new Proxy(
      {},
      {
        get: (_target, key) => () => {
          throw new Error(`unexpected base provider ${id}.${String(key)}`)
        }
      }
    )
  })
  return module.exports
}
const run = async (mode, scenario, shape) => {
  const f = fixture(scenario, shape)
  let promise
  if (mode === 'base' || mode === 'facade') {
    const entry = load(entryCode, {
      'effect/Effect': Effect,
      'effect/Cause': Cause,
      'effect/Exit': Exit,
      'effect/Scheduler': Scheduler,
      '../DownloadsControl.driver.js': { removeCancelledPartialFiles },
      '../MediaFiles.driver.js': MediaFiles
    })
    const engine = load(
      mode === 'base' ? baseCode : facadeCode,
      {
        './legacy/DownloadsCleanup.entry': entry,
        'node:events': { EventEmitter },
        '../utils/logger': { scopedLoggers: { download: { warn: f.host.warn } } },
        './task-queue-host': {
          dispatchInput: (task) => task.input,
          getDesktopTaskQueue: () => ({
            get getTaskLog() {
              return f.host.getTaskLog
            }
          })
        },
        './legacy/DispatchFolders.driver': {
          formerFolders: () => [],
          shareSequentialNumbers: () => undefined
        },
        './cancelled-download-parts': {
          get cancelledPartTargets() {
            return f.host.targets
          },
          get deleteCancelledDownloadParts() {
            return f.host.deleteParts
          }
        }
      },
      true
    ).downloadEngine
    promise = engine.removeCancelledPartialFiles(f.task)
  } else if (mode === 'entry') {
    const entry = load(entryCode, {
      'effect/Effect': Effect,
      'effect/Cause': Cause,
      'effect/Exit': Exit,
      'effect/Scheduler': Scheduler,
      '../DownloadsControl.driver.js': { removeCancelledPartialFiles },
      '../MediaFiles.driver.js': MediaFiles
    })
    promise = entry.cleanupCancelledTask(f.task, f.host)
  } else {
    promise = new Promise((resolve, reject) => {
      Effect.runFork(
        removeCancelledPartialFiles(f.task, f.host).pipe(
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
  }
  const synchronous = structuredClone(f.trace)
  let settled = false
  const result = promise.then(
    (value) => {
      settled = true
      return { value }
    },
    (error) => {
      settled = true
      return { error: error.message, original: error === original }
    }
  )
  // While the queue's log is held, cleanup must not plan or delete any file.
  if (scenario === 'held-log' || scenario === 'replace-options' || scenario === 'mutate-options') {
    for (let turn = 0; turn < 5; turn += 1) {
      await Promise.resolve()
    }
    assert.equal(settled, false, 'cleanup waits for the log acknowledgement')
    assert.deepEqual(
      f.trace,
      [
        ['acquire', 'getTaskLog'],
        ['log', 'cancelled']
      ],
      'no target planning or deletion before log acknowledgement'
    )
    if (scenario === 'replace-options') {
      f.task.input.options = { customFilenameTemplate: 'replacement.mp4' }
    }
    if (scenario === 'mutate-options') {
      f.options.customFilenameTemplate = 'mutated.mp4'
    }
    f.release('held stored log')
  }
  const turns = []
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve()
    turns.push({ trace: structuredClone(f.trace), settled })
  }
  const outcome = await result
  if (scenario === 'success') {
    assert.equal(
      f.trace.filter((row) => row[0] === 'delete').length,
      2,
      'both target directories are deleted'
    )
    assert.equal(
      f.trace.some((row) => row[0] === 'warn'),
      false,
      'successful cleanup has no warning'
    )
  }
  return { synchronous, turns, result: outcome, trace: f.trace }
}
const shapes = [
  {},
  { customDownloadPath: ' /dl ', downloadPath: '/fallback', customFilenameTemplate: 'output.mp4' },
  {
    customDownloadPath: '',
    downloadPath: '/fallback',
    customFilenameTemplate: '%(title)s.%(ext)s'
  },
  { customDownloadPath: null, downloadPath: ' /fallback ', customFilenameTemplate: null },
  { customDownloadPath: 7, downloadPath: null, customFilenameTemplate: 7 },
  { customDownloadPath: '   ', downloadPath: '/fallback' }
]
const scenarios = [
  'success',
  'kind-throw',
  'id-getter',
  'id-throw',
  'getTaskLog-acquire-throw',
  'targets-acquire-throw',
  'deleteParts-acquire-throw',
  'subtitles',
  'no-options',
  'no-output',
  'options-throw',
  'log-throw',
  'log-reject',
  'null-log',
  'target-throw',
  'empty-targets',
  'first-delete-throw',
  'first-delete-reject',
  'second-delete-throw',
  'second-delete-reject',
  'warning-throw',
  'held-log',
  'replace-options',
  'mutate-options'
]
for (const mode of ['native', 'entry', 'facade']) {
  for (const [index, shape] of shapes.entries()) {
    for (const scenario of scenarios) {
      test(`cleanup ${mode} ${scenario} shape ${index} equals live f28d553c`, async () => {
        assert.deepEqual(await run(mode, scenario, shape), await run('base', scenario, shape))
      })
    }
  }
}
