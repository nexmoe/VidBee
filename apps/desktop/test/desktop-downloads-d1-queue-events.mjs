import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as currentLog from '../src/compatibility/shared/live-log.ts'
import { importAtCommit } from './d1-git-base.mjs'

const bundleBase = () => {
  const source = execFileSync(
    'git',
    ['show', 'f28d553c:apps/desktop/src/main/lib/download-queue-events.ts'],
    {
      encoding: 'utf8'
    }
  )
  const dir = mkdtempSync(join(tmpdir(), 'd1-queue-events-'))
  const target = join(dir, 'download-queue-events.ts')
  writeFileSync(target, source)
  return pathToFileURL(target).href
}

const statuses = [null, 'failed', 'cancelled', 'paused', 'running', 'queued']

const { EventEmitter } = await import('node:events')
const { readFileSync } = await import('node:fs')
const { transform } = await import('esbuild')
const queueEvents = await import('../src/main/lib/download-queue-events.ts')
const compile = async (source) => (await transform(source, { loader: 'ts', format: 'cjs' })).code
const baseFacade = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'], {
    encoding: 'utf8'
  })
)
const currentFacade = await compile(
  readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8')
)
const baseLogShared = await importAtCommit('apps/desktop/src/shared/live-log.ts')
const baseLogModule = { exports: {} }
new Function(
  'module',
  'exports',
  'require',
  await compile(
    execFileSync('git', ['show', 'f28d553c:apps/desktop/src/compatibility/shared/live-log.ts'], {
      encoding: 'utf8'
    })
  )
)(baseLogModule, baseLogModule.exports, (id) => {
  assert.equal(id, '../../shared/live-log')
  return baseLogShared
})
const baseLog = baseLogModule.exports
test('download-queue-events matches f28d553c base', async () => {
  const base = await import(bundleBase())
  const current = await import(
    new URL('../src/main/lib/download-queue-events.ts', import.meta.url).href
  )
  for (const status of statuses) {
    assert.equal(
      current.shouldSurfaceQueuedDownload(status),
      base.shouldSurfaceQueuedDownload(status),
      String(status)
    )
  }
})

const original = new Error('original event failure')
const observeEvents = (code, scenario, status, native = false, logOwner = currentLog) => {
  const trace = []
  const snapshots = []
  const task = {
    id: 'task',
    kind: scenario === 'non-library' ? 'transcription' : 'video',
    lastError:
      scenario === 'default-error'
        ? undefined
        : { rawMessage: scenario === 'empty-error' ? '' : 'raw failure' }
  }
  const item = { id: 'projected', retained: {} }
  const progress = { percent: 17 }
  const queue = new EventEmitter()
  const on = queue.on
  queue.on = function (name, callback) {
    trace.push(['register', name])
    if (scenario === `register-${name}`) {
      throw original
    }
    return on.call(this, name, callback)
  }
  queue.get = (id) => {
    trace.push(['get', id])
    if (scenario === 'get-throw') {
      throw original
    }
    return scenario === 'missing' ? undefined : task
  }
  const imports = {
    'node:events': { EventEmitter },
    './download-queue-events': queueEvents,
    '@vidbee/task-queue-legacy': {
      isLibraryTaskKind: (kind) => {
        trace.push(['library', kind])
        if (scenario === 'library-throw') {
          throw original
        }
        return kind !== 'transcription'
      }
    },
    './task-queue-host': {
      getDesktopTaskQueue: () => {
        trace.push(['queue'])
        return queue
      }
    },
    './projection': {
      projectTaskForRenderer: (value) => {
        assert.equal(value, task)
        trace.push(['project'])
        if (scenario === 'project-throw') {
          throw original
        }
        return item
      },
      projectProgressForRenderer: (value) => {
        assert.equal(value, task)
        trace.push(['project-progress'])
        if (scenario === 'progress-throw') {
          throw original
        }
        return scenario === 'no-progress' ? undefined : progress
      }
    },
    '../../compatibility/shared/live-log': {
      appendCappedLog: (previous, chunk) => {
        trace.push(['append', previous, chunk])
        if (scenario === 'append-throw') {
          throw original
        }
        return logOwner.appendCappedLog(previous, chunk)
      }
    },
    '../utils/logger': { scopedLoggers: { download: {} } },
    './legacy/DispatchFolders.driver': { shareSequentialNumbers: () => undefined }
  }
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    return new Proxy(
      {},
      {
        get: (_target, key) => () => {
          throw new Error(`unexpected queue-event provider ${id}.${String(key)}`)
        }
      }
    )
  })
  const engine = module.exports.downloadEngine
  engine.removeCancelledPartialFiles = (value) => {
    assert.equal(value, task)
    trace.push(['cleanup'])
    if (scenario === 'cleanup-throw') {
      throw original
    }
    return Promise.resolve()
  }
  if (native) {
    engine.restoreActiveDownloads = () => {
      if (engine.subscribed) {
        return
      }
      engine.subscribed = true
      const owner = imports['./task-queue-host'].getDesktopTaskQueue()
      const handlers = queueEvents.makeDownloadQueueHandlers({
        getTask: (id) => owner.get(id),
        isLibrary: imports['@vidbee/task-queue-legacy'].isLibraryTaskKind,
        projectTask: imports['./projection'].projectTaskForRenderer,
        projectProgress: imports['./projection'].projectProgressForRenderer,
        surfaceQueued: queueEvents.shouldSurfaceQueuedDownload,
        deleteLog: (id) => {
          engine.logBuffers.delete(id)
        },
        getLog: (id) => engine.logBuffers.get(id),
        setLog: (id, value) => {
          engine.logBuffers.set(id, value)
        },
        appendLog: imports['../../compatibility/shared/live-log'].appendCappedLog,
        cleanup: (task) => engine.removeCancelledPartialFiles(task),
        removed: (id) => {
          engine.emit('download-removed', id)
        },
        updated: (id, item) => {
          engine.emit('download-updated', id, item)
        },
        queued: (item) => {
          engine.emit('download-queued', item)
        },
        started: (id) => {
          engine.emit('download-started', id)
        },
        completed: (id) => {
          engine.emit('download-completed', id)
        },
        failed: (id, error) => {
          engine.emit('download-error', id, error)
        },
        cancelled: (id) => {
          engine.emit('download-cancelled', id)
        },
        progress: (id, progress) => {
          engine.emit('download-progress', id, progress)
        },
        log: (id, chunk) => {
          engine.emit('download-log', id, chunk)
        }
      })
      owner.on('task-removed', handlers.removed)
      owner.on('snapshot-changed', handlers.snapshot)
      owner.on('transition', handlers.transition)
      owner.on('progress', handlers.progress)
      owner.on('log', handlers.log)
    }
  }
  const names = [
    'removed',
    'updated',
    'queued',
    'started',
    'completed',
    'error',
    'cancelled',
    'progress',
    'log'
  ]
  const downstream = (id) => trace.push(['downstream', id])
  let listenerChanged = false
  for (const name of names) {
    engine.on(`download-${name}`, (...args) => {
      if (name === 'updated') {
        assert.equal(args[1], item)
      }
      if (name === 'queued') {
        assert.equal(args[0], item)
      }
      if (name === 'progress') {
        assert.equal(args[1], progress)
      }
      trace.push([
        name,
        ...args.map((value) => (value instanceof Error ? [value.name, value.message] : value))
      ])
      if (name === 'progress' && !listenerChanged) {
        listenerChanged = true
        if (scenario === 'listener-remove') {
          engine.off('download-progress', downstream)
        }
        if (scenario === 'listener-add') {
          engine.on('download-progress', downstream)
        }
      }
      if (scenario === `listener-${name}`) {
        throw original
      }
      if (scenario === 'reentry' && name === 'completed') {
        queue.emit('log', { taskId: 'task', line: 'reentrant' })
      }
    })
  }
  if (scenario === 'listener-remove') {
    engine.on('download-progress', downstream)
  }
  const attempt = (label, action) => {
    try {
      action()
      snapshots.push([label, 'returned', [...engine.logBuffers], trace.slice()])
    } catch (error) {
      if (error !== original) {
        throw error
      }
      snapshots.push([label, 'original failure', [...engine.logBuffers], trace.slice()])
    }
  }
  attempt('subscribe', () => engine.restoreActiveDownloads())
  attempt('subscribe-again', () => engine.restoreActiveDownloads())
  // Every callback runs on the same stack; no Promise turn can conceal publication order.
  for (const [name, event] of [
    ['log', { taskId: 'task', line: `first log line${'a'.repeat(40_000)}` }],
    ['log', { taskId: 'task', line: `contiguous log line${'b'.repeat(40_000)}` }],
    ['progress', { taskId: 'task' }],
    ['progress', { taskId: 'task' }],
    ['snapshot-changed', { task }],
    ['transition', { taskId: 'task', from: status, to: 'queued' }],
    ['transition', { taskId: 'task', from: 'queued', to: 'running' }],
    ['log', { taskId: 'task', line: `second log line${'b'.repeat(40_000)}` }],
    ['transition', { taskId: 'task', from: 'running', to: 'completed' }],
    ['log', { taskId: 'task', line: 'before failure' }],
    ['transition', { taskId: 'task', from: 'running', to: 'failed' }],
    ['log', { taskId: 'task', line: 'before cancellation' }],
    ['transition', { taskId: 'task', from: 'running', to: 'cancelled' }],
    ['transition', { taskId: 'task', from: 'running', to: 'paused' }],
    ['transition', { taskId: 'task', from: 'running', to: 'processing' }],
    ['transition', { taskId: 'task', from: 'running', to: 'retry-scheduled' }],
    ['log', { taskId: 'task', line: 'before removal' }],
    ['task-removed', { taskId: 'task' }]
  ]) {
    attempt(name, () => queue.emit(name, event))
  }
  return snapshots
}
for (const scenario of [
  'success',
  'missing',
  'non-library',
  'default-error',
  'empty-error',
  'no-progress',
  'get-throw',
  'library-throw',
  'project-throw',
  'progress-throw',
  'append-throw',
  'cleanup-throw',
  'reentry',
  'listener-remove',
  'listener-add',
  ...[
    'removed',
    'updated',
    'queued',
    'started',
    'completed',
    'error',
    'cancelled',
    'progress',
    'log'
  ].map((name) => `listener-${name}`),
  ...['task-removed', 'snapshot-changed', 'transition', 'progress', 'log'].map(
    (name) => `register-${name}`
  )
]) {
  for (const status of statuses) {
    test(`actual queue-event facade / ${scenario} / ${status}`, () => {
      const expected = observeEvents(baseFacade, scenario, status, false, baseLog)
      const actual = observeEvents(currentFacade, scenario, status)
      assert.deepEqual(actual, expected)
      assert.deepEqual(observeEvents(currentFacade, scenario, status, true), expected)
    })
  }
}
