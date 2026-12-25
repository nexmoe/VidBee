import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TaskQueueAPI } from '../src/api'
import { virtualError } from '../src/classifier'
import type { ExecutorContext, ExecutorEvents, ExecutorFinishEvent } from '../src/executor'
import { MemoryPersistAdapter } from '../src/persist/memory'
import { EMPTY_PROGRESS } from '../src/types'
import { fakeTimers, task, turn } from './fixtures'

const finish = (ctx: ExecutorContext, type: 'success' | 'error'): ExecutorFinishEvent => ({
  taskId: ctx.taskId,
  attemptId: ctx.attemptId,
  closedAt: 10,
  stdoutTail: '',
  stderrTail: '',
  result:
    type === 'success'
      ? {
          type,
          output: {
            filePath: '/fixture.mp4',
            size: 10,
            durationMs: null,
            sha256: null,
            formatId: null
          }
        }
      : { type, error: virtualError('binary-missing', 'fixture'), exitCode: 1 }
})

test('repeated postprocessing progress does not fail a download', async (t) => {
  const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
  const timers = fakeTimers()
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...timers,
    filePresent: () => true,
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  const { id } = await queue.add({ input: { kind: 'video', url: 'https://example.com/a' } })
  const first = runs[0]
  assert.ok(first)
  const { ctx, events } = first
  for (let ticks = 1; ticks <= 3; ticks++) {
    events.onProgress({ ...ctx, progress: { ...EMPTY_PROGRESS, ticks }, enteredProcessing: true })
    await turn()
  }
  assert.equal(queue.get(id)?.status, 'processing')
  events.onFinish(finish(ctx, 'success'))
  await turn()
  assert.equal(queue.get(id)?.status, 'completed')
})

test('synchronously finished executors leave no active handle', async () => {
  let cancelled = 0
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...fakeTimers(),
    executor: {
      run(ctx, events) {
        events.onFinish(finish(ctx, 'error'))
        return {
          cancel: async () => {
            cancelled++
          },
          pause: async () => {}
        }
      }
    }
  })
  await queue.start()
  const { id } = await queue.add({ input: { kind: 'video', url: 'https://example.com/a' } })
  await turn()
  assert.equal(queue.get(id)?.status, 'failed')
  await queue.stop()
  assert.equal(cancelled, 0)
})

test('old attempt callbacks cannot change or release a retried task', async (t) => {
  const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...fakeTimers(),
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  const { id } = await queue.add({ input: { kind: 'video', url: 'https://example.com/a' } })
  const first = runs[0]
  assert.ok(first)
  first.events.onFinish(finish(first.ctx, 'error'))
  await turn()
  await queue.retryManual(id)
  first.events.onProgress({
    ...first.ctx,
    progress: { ...EMPTY_PROGRESS, ticks: 999 },
    enteredProcessing: true
  })
  first.events.onFinish(finish(first.ctx, 'error'))
  await turn()
  assert.equal(queue.get(id)?.status, 'running')
  assert.equal(queue.get(id)?.progress.ticks, 0)
  assert.equal(queue.stats().running, 1)
})

test('removing a parent removes every child beyond the first 1000', async (t) => {
  const persist = new MemoryPersistAdapter()
  await persist.insertTask(task('parent'))
  for (let i = 0; i < 1005; i++) {
    await persist.insertTask(task(`child-${i}`, { parentId: 'parent' }))
  }
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    executor: {
      run() {
        throw new Error('No runnable tasks')
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  await queue.removeFromHistory('parent')
  assert.equal(queue.stats().total, 0)
  assert.equal((await persist.loadAllTasks()).length, 0)
})

test('failed durable deletion keeps history visible', async (t) => {
  const persist = new MemoryPersistAdapter()
  await persist.insertTask(task('parent'))
  await persist.insertTask(task('child', { parentId: 'parent' }))
  persist.deleteTask = async () => {
    throw new Error('Disk failure')
  }
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    executor: {
      run() {
        throw new Error('No runnable tasks')
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  await assert.rejects(queue.removeFromHistory('parent'), /Disk failure/)
  assert.equal(queue.stats().total, 2)
  assert.ok(queue.get('child'))
})

for (const synchronous of [true, false]) {
  test(`watchdog cancellation waits for finish before retry (synchronous=${synchronous})`, async (t) => {
    let now = 0
    const timers = fakeTimers()
    const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
    const queue = new TaskQueueAPI({
      persist: new MemoryPersistAdapter(),
      ...timers,
      idleQueueKickMs: 0,
      runningIdleMs: 100,
      clock: () => now,
      rng: () => 0,
      executor: {
        run(ctx, events) {
          runs.push({ ctx, events })
          events.onSpawn({ ...ctx, pid: -1, pidStartedAt: null, kind: 'yt-dlp', spawnedAt: now })
          return {
            cancel: async () => {
              if (synchronous) {
                events.onFinish({ ...finish(ctx, 'error'), result: { type: 'cancelled' } })
              }
            },
            pause: async () => {}
          }
        }
      }
    })
    await queue.start()
    t.after(() => queue.stop())
    const { id } = await queue.add({ input: { kind: 'video', url: 'https://example.com/a' } })
    now = 100
    timers.fire()
    await turn()
    const first = runs[0]
    assert.ok(first)
    if (!synchronous) {
      assert.equal(queue.get(id)?.status, 'running')
      assert.equal(queue.stats().running, 1)
      first.events.onFinish({ ...finish(first.ctx, 'error'), result: { type: 'cancelled' } })
      await turn()
    }
    assert.equal(queue.get(id)?.status, 'retry-scheduled')
    assert.equal(queue.get(id)?.lastError?.category, 'stalled')
    const nextRetryAt = queue.get(id)?.nextRetryAt
    assert.ok(nextRetryAt != null)
    now = nextRetryAt
    timers.fire()
    await turn()
    assert.equal(runs.length, 2)
    first.events.onFinish(finish(first.ctx, 'error'))
    await turn()
    assert.equal(queue.get(id)?.status, 'running')
    assert.equal(queue.stats().running, 1)
  })
}

test('history deletion waits for active descendants and releases their group slots', async (t) => {
  const persist = new MemoryPersistAdapter()
  await persist.insertTask(task('parent'))
  const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    defaultMaxPerGroup: 1,
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  const child = await queue.add({
    parentId: 'parent',
    input: { kind: 'video', url: 'https://example.com/a' }
  })
  let removed = false
  const removal = queue.removeFromHistory('parent').then(() => {
    removed = true
  })
  await turn()
  assert.equal(removed, false)
  assert.equal(queue.get(child.id)?.status, 'cancelled')
  const first = runs[0]
  assert.ok(first)
  first.events.onFinish({ ...finish(first.ctx, 'error'), result: { type: 'cancelled' } })
  await removal
  assert.equal(queue.stats().total, 0)
  assert.equal(queue.stats().running, 0)
  await queue.add({ input: { kind: 'video', url: 'https://example.com/b' } })
  assert.equal(runs.length, 2)
})

test('a rejected durable insertion leaves no runnable ghost task', async (t) => {
  const persist = new MemoryPersistAdapter()
  persist.insertTask = async () => {
    throw new Error('FOREIGN KEY constraint failed')
  }
  let runs = 0
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    executor: {
      run() {
        runs++
        throw new Error('Must not run')
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  await assert.rejects(
    queue.add({ id: 'ghost', input: { kind: 'video', url: 'https://example.com/a' } }),
    /FOREIGN KEY/
  )
  await queue.reconcileQueue()
  assert.equal(queue.get('ghost'), undefined)
  assert.equal(queue.stats().total, 0)
  assert.equal(runs, 0)
})

test('child tasks cannot be added for deleted parents', async (t) => {
  const persist = new MemoryPersistAdapter()
  await persist.insertTask(task('parent'))
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    executor: {
      run() {
        throw new Error('Must not run')
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  await queue.removeFromHistory('parent')
  await assert.rejects(
    queue.add({ parentId: 'parent', input: { kind: 'transcription', url: 'file:///fixture.mp4' } }),
    /parent task.*missing/
  )
  assert.equal(queue.stats().total, 0)
  assert.equal((await persist.loadAllTasks()).length, 0)
})

test('history deletion rejects children arriving while an existing child is stopping', async (t) => {
  const persist = new MemoryPersistAdapter()
  await persist.insertTask(task('parent'))
  const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  await queue.add({ parentId: 'parent', input: { kind: 'video', url: 'https://example.com/a' } })
  const removal = queue.removeFromHistory('parent')
  await turn()
  await assert.rejects(
    queue.add({ parentId: 'parent', input: { kind: 'transcription', url: 'file:///fixture.mp4' } }),
    /being removed/
  )
  const first = runs[0]
  assert.ok(first)
  first.events.onFinish({ ...finish(first.ctx, 'error'), result: { type: 'cancelled' } })
  await removal
  assert.equal(queue.stats().total, 0)
})

test('manual retry persists replacement options while preserving task identity', async (t) => {
  const persist = new MemoryPersistAdapter()
  const input = {
    kind: 'video' as const,
    url: 'https://example.com/video',
    options: { settings: { cookiesPath: '/old-cookies' }, customDownloadPath: '/saved-destination' }
  }
  await persist.insertTask(task('retry-settings', { status: 'failed', input }))
  const queue = new TaskQueueAPI({ persist, ...fakeTimers() })
  await queue.start()
  t.after(() => queue.stop())
  await queue.retryManual('retry-settings', {
    ...input.options,
    settings: { cookiesPath: '/current-cookies' }
  })
  const stored = (await persist.loadAllTasks()).find((x) => x.id === 'retry-settings')
  assert.equal(stored?.input.url, input.url)
  // The queue stamps `startedAt` when the retried task enters `running`.
  const { startedAt, ...replacementOptions } = stored?.input.options ?? {}
  assert.equal(typeof startedAt, 'number')
  assert.deepEqual(replacementOptions, {
    settings: { cookiesPath: '/current-cookies' },
    customDownloadPath: '/saved-destination'
  })
})

test('resume persists replacement options, or keeps the stored ones', async (t) => {
  const persist = new MemoryPersistAdapter()
  const input = {
    kind: 'video' as const,
    url: 'https://example.com/video',
    options: { settings: { cookiesPath: '/old-cookies' }, batchId: 'batch' }
  }
  for (const id of ['replaced', 'kept']) {
    await persist.insertTask(task(id, { status: 'paused', statusReason: 'user', input }))
  }
  const queue = new TaskQueueAPI({ persist, ...fakeTimers() })
  await queue.start()
  t.after(() => queue.stop())
  await queue.resume('replaced', {
    ...input.options,
    settings: { cookiesPath: '/current-cookies' }
  })
  await queue.resume('kept')
  const stored = await persist.loadAllTasks()
  const optionsOf = (id: string) => stored.find((x) => x.id === id)?.input.options
  assert.deepEqual(optionsOf('replaced')?.settings, { cookiesPath: '/current-cookies' })
  assert.equal(optionsOf('replaced')?.batchId, 'batch')
  assert.deepEqual(optionsOf('kept')?.settings, { cookiesPath: '/old-cookies' })
})

test('resume asks for the options of a held task, unless the caller names them', async (t) => {
  const persist = new MemoryPersistAdapter()
  const settings = (cookiesPath: string) => ({ settings: { cookiesPath } })
  const input = {
    kind: 'video' as const,
    url: 'https://example.com/video',
    options: settings('/old-cookies')
  }
  for (const [id, statusReason] of [
    ['held', 'waits'],
    ['named', 'waits'],
    ['stopped', 'user']
  ] as const) {
    await persist.insertTask(task(id, { status: 'paused', statusReason, input }))
  }
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    resumeOptions: (held) =>
      held.statusReason === 'waits' ? settings('/current-cookies') : undefined
  })
  await queue.start()
  t.after(() => queue.stop())
  await queue.resume('held')
  await queue.resume('named', settings('/named-cookies'))
  await queue.resume('stopped')
  const stored = await persist.loadAllTasks()
  const optionsOf = (id: string) => stored.find((x) => x.id === id)?.input.options
  assert.deepEqual(optionsOf('held')?.settings, { cookiesPath: '/current-cookies' })
  assert.deepEqual(optionsOf('named')?.settings, { cookiesPath: '/named-cookies' })
  assert.deepEqual(optionsOf('stopped')?.settings, { cookiesPath: '/old-cookies' })
})

test('failed retry persistence restores the terminal task and its options', async (t) => {
  const persist = new MemoryPersistAdapter()
  const original = task('failed-retry', {
    status: 'failed',
    input: {
      kind: 'video',
      url: 'https://example.com/video',
      options: { settings: { cookiesPath: '/old' } }
    }
  })
  await persist.insertTask(original)
  const queue = new TaskQueueAPI({ persist, ...fakeTimers() })
  await queue.start()
  t.after(() => queue.stop())
  const save = persist.upsertTask.bind(persist)
  persist.upsertTask = async () => {
    throw new Error('disk full')
  }
  await assert.rejects(
    queue.retryManual(original.id, { settings: { cookiesPath: '/new' } }),
    /disk full/
  )
  assert.equal(queue.get(original.id)?.status, 'failed')
  assert.deepEqual(queue.get(original.id)?.input.options, original.input.options)
  persist.upsertTask = save
})

test('a user pause takes precedence over an in-flight watchdog cancellation', async (t) => {
  const timers = fakeTimers()
  const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
  let now = 0
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...timers,
    clock: () => now,
    runningIdleMs: 100,
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        events.onSpawn({ ...ctx, pid: 12_345, pidStartedAt: 1, kind: 'gallery-dl', spawnedAt: now })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
  })
  await queue.start()
  t.after(() => queue.stop())
  const { id } = await queue.add({
    input: { kind: 'vsco-gallery', url: 'https://vsco.co/fixture/gallery' }
  })
  now = 100
  const watchdogTimer = [...timers.pending].find(([, v]) => v.ms === 100)
  assert.ok(watchdogTimer)
  timers.pending.delete(watchdogTimer[0])
  watchdogTimer[1].fn()
  await queue.pause(id, 'user')
  const first = runs[0]
  assert.ok(first)
  first.events.onFinish({ ...finish(first.ctx, 'error'), result: { type: 'cancelled' } })
  await turn()
  assert.equal(queue.get(id)?.status, 'paused')
  assert.equal(queue.get(id)?.statusReason, 'user')
})

/** A queue with one slot, a download in that slot and one that waits for it. */
const oneSlot = async () => {
  const runs: { ctx: ExecutorContext; events: ExecutorEvents }[] = []
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...fakeTimers(),
    maxConcurrency: 1,
    filePresent: () => true,
    executor: {
      run(ctx, events) {
        runs.push({ ctx, events })
        const stop = async () => {
          events.onFinish({ ...finish(ctx, 'error'), result: { type: 'cancelled' } })
        }
        return { cancel: stop, pause: stop }
      }
    }
  })
  await queue.start()
  await queue.add({ id: 'first', input: { kind: 'video', url: 'https://example.com/first' } })
  await queue.add({ id: 'next', input: { kind: 'video', url: 'https://example.com/next' } })
  return { queue, runs }
}

test('pausing a queued task stops it when it starts during the pause', async () => {
  // The pause waits for its turn in the scheduler. Each round lets it begin one step later after the slot is freed.
  let started = 0
  for (let steps = 0; steps < 60; steps++) {
    const { queue, runs } = await oneSlot()
    const first = runs[0]
    assert.ok(first)
    first.events.onFinish(finish(first.ctx, 'success'))
    for (let step = 0; step < steps; step++) {
      await Promise.resolve()
    }
    await queue.pause('next', 'waits')
    for (let round = 0; round < 5; round++) {
      await turn()
    }
    const next = queue.get('next')
    const second = runs[1]
    if (next?.status === 'running') {
      // The start had not come far enough to be stopped, so the download runs to its end.
      assert.ok(second)
      second.events.onFinish(finish(second.ctx, 'success'))
      await turn()
      assert.equal(queue.get('next')?.status, 'completed', `after ${steps} steps`)
    } else {
      assert.deepEqual(
        [next?.status, next?.statusReason],
        ['paused', 'waits'],
        `after ${steps} steps`
      )
    }
    started += second ? 1 : 0
    assert.equal(queue.stats().running, 0)
    await queue.stop()
  }
  assert.ok(started > 0)
})

test('two pauses of one queued task leave it paused', async (t) => {
  const { queue } = await oneSlot()
  t.after(() => queue.stop())
  await Promise.all([queue.pause('next', 'waits'), queue.pause('next', 'waits')])
  const next = queue.get('next')
  assert.deepEqual([next?.status, next?.statusReason], ['paused', 'waits'])
})
