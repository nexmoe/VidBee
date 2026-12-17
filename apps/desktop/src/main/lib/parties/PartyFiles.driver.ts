import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model.js'
import { deviceFromStamp, isPhysicalPath, namedStamp, probePhysicalFile } from './PartyFilesNode.js'
import { type Chunk, type Command, Reply } from './PartyFilesWorker.model.js'

const maxJobs = 32
const maxBackgroundJobs = 24
const maxWaitersPerJob = 32

type Answer = Effect.Effect<string, PartyFailure>
type FileFailure = 'missing' | 'changed' | 'pending' | 'cancelled' | 'unavailable'

interface Waiter {
  readonly priority: boolean
  readonly resume: (answer: Answer) => void
}

interface Job {
  readonly command: Chunk
  waiters: Waiter[]
}

interface Thread {
  readonly worker: Worker
  readonly exited: Promise<void>
  closing: boolean
}

const isReply = S.is(Reply)
const failure = (code: FileFailure): Answer => Effect.fail(PartyFailure.make({ code }))
const isPriority = (job: Job): boolean => job.waiters.some((waiter) => waiter.priority)

const inspectPath = async (path: string): Promise<string | null> => {
  if (!isPhysicalPath(path)) {
    return null
  }
  try {
    return await namedStamp(path)
  } catch {
    return null
  }
}

export const partyFilesWorkerPath = (moduleDir: string): string =>
  join(
    moduleDir.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2'),
    'party-files-worker.js'
  )

/** Owns one app-scoped reader. The worker factory allows tests to gate actual read boundaries. */
export const makePartyFilesWithWorker = (spawn: () => Worker) => {
  let jobs: Job[] = []
  let thread: Thread | undefined
  let inFlight: Command | undefined
  let openRead = false
  let stopped = false
  let nextId = 0

  const finish = (job: Job, answer: Answer) => {
    jobs = jobs.filter((pending) => pending !== job)
    for (const { resume } of job.waiters) {
      resume(answer)
    }
  }

  const drain = (code: FileFailure) => {
    const pending = jobs
    jobs = []
    for (const job of pending) {
      for (const { resume } of job.waiters) {
        resume(failure(code))
      }
    }
  }

  const abortWorker = (owner: Thread) => {
    owner.closing = true
    void owner.worker.terminate().catch(() => undefined)
  }

  const receive = (owner: Thread, reply: unknown) => {
    if (owner.closing) {
      return
    }
    const command = inFlight
    if (
      !isReply(reply) ||
      command === undefined ||
      (command.kind === 'reset' ? reply.kind !== 'idle' : reply.kind === 'idle')
    ) {
      abortWorker(owner)
      return
    }
    inFlight = undefined
    openRead = reply.kind === 'more'

    if (command.kind === 'chunk') {
      const job = jobs.find((pending) => pending.command === command)
      if (job && reply.kind === 'verified') {
        finish(job, Effect.succeed(reply.digest))
      }
      if (job && reply.kind === 'failed') {
        finish(job, failure(reply.code))
      }
    }
    pump()
  }

  const start = (): Thread => {
    const worker = spawn()
    const exited = new Promise<void>((resolve) => {
      worker.once('exit', () => {
        thread = undefined
        inFlight = undefined
        openRead = false
        drain('unavailable')
        resolve()
      })
    })
    const owner = { worker, exited, closing: false }
    worker.on('message', (reply: unknown) => receive(owner, reply))
    worker.on('messageerror', () => abortWorker(owner))
    // An uncaught worker exception is followed by exit, which settles the queue.
    worker.on('error', () => {
      owner.closing = true
    })
    return owner
  }

  function pump(): void {
    if (inFlight || thread?.closing) {
      return
    }
    const job = jobs.find(isPriority) ?? jobs[0]
    const command = stopped
      ? ({ kind: 'stop' } as const)
      : (job?.command ?? (openRead ? ({ kind: 'reset' } as const) : undefined))
    if (command === undefined) {
      thread?.worker.unref()
      return
    }

    try {
      if (thread === undefined) {
        if (stopped) {
          return
        }
        thread = start()
      }
      thread.worker.ref()
      inFlight = command
      if (command.kind === 'stop') {
        thread.closing = true
      }
      thread.worker.postMessage(command)
    } catch {
      if (thread) {
        abortWorker(thread)
      } else {
        drain('unavailable')
      }
    }
  }

  const verify = (path: string, stamp: string, priority: boolean): Answer =>
    Effect.callback((resume) => {
      if (stopped) {
        return resume(failure('cancelled'))
      }
      if (!isPhysicalPath(path)) {
        return resume(failure('unavailable'))
      }

      let job = jobs.find(
        (pending) => pending.command.path === path && pending.command.stamp === stamp
      )
      if (job === undefined) {
        if (jobs.length >= (priority ? maxJobs : maxBackgroundJobs)) {
          return resume(failure('pending'))
        }
        job = { command: { kind: 'chunk', id: nextId++, path, stamp }, waiters: [] }
        jobs.push(job)
      }

      const admitted = job
      if (admitted.waiters.length >= maxWaitersPerJob) {
        return resume(failure('pending'))
      }

      const waiter = { priority, resume }
      admitted.waiters.push(waiter)
      pump()
      return Effect.sync(() => {
        admitted.waiters = admitted.waiters.filter((pending) => pending !== waiter)
        if (admitted.waiters.length === 0) {
          jobs = jobs.filter((pending) => pending !== admitted)
        }
        pump()
      })
    })

  const stop = (): Promise<void> => {
    const exited = thread?.exited
    stopped = true
    drain('cancelled')
    pump()
    return exited ?? Promise.resolve()
  }

  return {
    inspect: (path: string) =>
      Effect.promise(() => (stopped ? Promise.resolve(null) : inspectPath(path))),
    probe: (path: string, stamp: string) =>
      Effect.promise(() =>
        stopped
          ? Promise.resolve({ state: 'unavailable' } as const)
          : probePhysicalFile(path, deviceFromStamp(stamp))
      ),
    verify,
    stop
  }
}

/** Creates the app-scoped verifier for paths obtained from trusted main-process evidence. */
export const makePartyFiles = () =>
  makePartyFilesWithWorker(
    () => new Worker(partyFilesWorkerPath(import.meta.dirname), { execArgv: [] })
  )
