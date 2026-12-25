import assert from 'node:assert/strict'
import { type TestContext, test } from 'node:test'
import type { GroupPause } from '@vidbee/downloader-core/FailurePause.service'
import {
  type Executor,
  type ExecutorContext,
  type ExecutorEvents,
  MemoryPersistAdapter,
  TaskQueueAPI,
  virtualError
} from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import { fakeTimers, turn } from '../../../packages/task-queue-legacy/test/fixtures'
import { resumeFailedGroups, startFailurePause } from '../src/main/lib/legacy/FailurePause.driver'

const CHALLENGE = '[vsco][error] ChallengeError: Cloudflare challenge (403 Forbidden)'

const settle = async (): Promise<void> => {
  for (let round = 0; round < 40; round += 1) {
    await turn()
  }
}

const closed = (ctx: ExecutorContext) => ({
  taskId: ctx.taskId,
  attemptId: ctx.attemptId,
  closedAt: 10,
  stdoutTail: '',
  stderrTail: ''
})

/** Fails every post of the blocked site for the same reason, and finishes the others. */
const makeExecutor = () => {
  const site = { blocked: true }
  const finish = (ctx: ExecutorContext, events: ExecutorEvents, stopped: boolean) => {
    if (stopped) {
      events.onFinish({ ...closed(ctx), result: { type: 'cancelled' } })
      return
    }
    const blocked = site.blocked && ctx.input.url.includes('vsco.co')
    events.onFinish({
      ...closed(ctx),
      stderrTail: blocked ? CHALLENGE : '',
      result: blocked
        ? { type: 'error', error: virtualError('unknown', CHALLENGE), exitCode: 1 }
        : {
            type: 'success',
            output: {
              filePath: '/fixture.jpg',
              size: 10,
              durationMs: null,
              sha256: null,
              formatId: null
            }
          }
    })
  }
  const executor: Executor = {
    run(ctx, events) {
      let stopped = false
      const stop = async () => {
        stopped = true
      }
      setImmediate(() => finish(ctx, events, stopped))
      return { cancel: stop, pause: stop }
    }
  }
  return { executor, site }
}

const setup = async (t: TestContext, maxConcurrency = 1) => {
  const { executor, site } = makeExecutor()
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...fakeTimers(),
    maxConcurrency,
    filePresent: () => true,
    executor
  })
  const announced: GroupPause[] = []
  const stopWatching = startFailurePause({
    announce: (pause) => announced.push(pause),
    options: (task) => ({ ...task.input.options, settings: { cookiesPath: '/current-cookies' } }),
    queue
  })
  await queue.start()
  t.after(async () => {
    stopWatching()
    await queue.stop()
  })
  const add = (url: string, batchId: string) =>
    queue.add({ input: { kind: 'gallery-dl', url, options: { batchId } }, maxAttempts: 1 })
  const statuses = (batchId: string) =>
    queue
      .list({ limit: 100 })
      .tasks.filter((task) => task.input.options?.batchId === batchId)
      .map((task) => task.status)
      .sort()
  /** The queue fills the free slot before it reports a failure, so one more post may have ended. */
  const assertStopped = (batchId: string, total: number) => {
    const failed = statuses(batchId).filter((status) => status === 'failed').length
    assert.ok(failed === 5 || failed === 6, `${failed} posts failed`)
    assert.deepEqual(
      statuses(batchId),
      Array.from({ length: total }, (_, index) => (index < failed ? 'failed' : 'paused'))
    )
  }
  return { add, announced, assertStopped, queue, site, statuses }
}

test('five failures for one reason pause the rest of that group only', async (t) => {
  const { add, announced, assertStopped, queue, statuses } = await setup(t)
  for (let post = 1; post <= 12; post += 1) {
    await add(`https://vsco.co/someone/media/${post}`, 'vsco')
  }
  await add('https://example.com/photo', 'other')
  await settle()

  assertStopped('vsco', 12)
  assert.deepEqual(statuses('other'), ['completed'])
  assert.equal(announced.length, 1)
  assert.equal(announced[0]?.cause.kind, 'browser-check')
  const waiting = queue.list({ status: 'paused' }).tasks[0]
  assert.equal(waiting?.statusReason, 'repeated-failure:browser-check')
})

test('resume retries the failed posts and continues the waiting ones with the current sign-in', async (t) => {
  const { add, announced, queue, site, statuses } = await setup(t)
  for (let post = 1; post <= 8; post += 1) {
    await add(`https://vsco.co/someone/media/${post}`, 'vsco')
  }
  await settle()
  assert.equal(announced.length, 1)

  site.blocked = false
  assert.equal(await Effect.runPromise(resumeFailedGroups(['batch:vsco'], 'browser-check')), 8)
  await settle()
  assert.deepEqual(
    statuses('vsco'),
    Array.from({ length: 8 }, () => 'completed')
  )
  for (const task of queue.list({ limit: 100 }).tasks) {
    assert.deepEqual(task.input.options?.settings, { cookiesPath: '/current-cookies' })
  }
})

test('a group that fails again after resume pauses again', async (t) => {
  const { add, announced, assertStopped } = await setup(t)
  for (let post = 1; post <= 9; post += 1) {
    await add(`https://vsco.co/someone/media/${post}`, 'vsco')
  }
  await settle()
  await Effect.runPromise(resumeFailedGroups(['batch:vsco'], 'browser-check'))
  await settle()
  assertStopped('vsco', 9)
  assert.equal(announced.length, 2)
})

test('groups that fail side by side pause without breaking a download that just started', async (t) => {
  // These downloads end at once, so nearly every pause meets one that is starting.
  const { add, announced, queue, site, statuses } = await setup(t, 4)
  const batches = ['one', 'two', 'three']
  const all = () => queue.list({ limit: 100 }).tasks
  const quiet = async () => {
    const busy = () => all().some((task) => task.status === 'queued' || task.status === 'running')
    for (let round = 0; round < 50 && busy(); round += 1) {
      await settle()
    }
    await settle()
  }
  const assertPaused = () => {
    assert.deepEqual(
      all().filter((task) => task.lastError && task.lastError.rawMessage !== CHALLENGE),
      []
    )
    for (const batchId of batches) {
      const failed = statuses(batchId).filter((status) => status === 'failed').length
      const paused = statuses(batchId).filter((status) => status === 'paused').length
      assert.equal(failed + paused, 30)
      assert.ok(failed >= 5 && paused > 0, `${failed} posts failed`)
    }
  }
  await Promise.all(
    Array.from({ length: 90 }, (_, post) =>
      add(`https://vsco.co/someone/media/${post}`, batches[post % 3] ?? '')
    )
  )
  await quiet()
  assertPaused()
  assert.equal(announced.length, 3)

  // Failing again during the resume lets the counter and the resume pause the same downloads.
  const groups = batches.map((batchId) => `batch:${batchId}`)
  await Effect.runPromise(resumeFailedGroups(groups, 'browser-check'))
  await quiet()
  assertPaused()
  assert.equal(announced.length, 6)

  site.blocked = false
  assert.equal(await Effect.runPromise(resumeFailedGroups(groups, 'browser-check')), 90)
  await quiet()
  assert.ok(all().every((task) => task.status === 'completed'))
})

test('resume is refused before the queue is watched', async () => {
  const error = await Effect.runPromise(Effect.flip(resumeFailedGroups(['batch:vsco'], 'cookies')))
  assert.equal(error.operation, 'DownloadGroups.Resume')
})
