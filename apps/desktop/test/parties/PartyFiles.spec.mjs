import { createHash } from 'node:crypto'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { build } from 'esbuild'
import {
  makePartyFilesWithWorker,
  partyFilesWorkerPath
} from '../../src/main/lib/parties/PartyFiles.driver.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const mib = 1024 * 1024
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const failure = (code) => ({ _tag: 'PartyFailure', code })
let scripts

beforeAll(async () => {
  scripts = mkdtempSync(join(tmpdir(), 'vidbee-party-worker-'))
  await build({
    entryPoints: [
      fileURLToPath(
        new URL('../../src/main/lib/parties/PartyFilesWorker.entry.ts', import.meta.url)
      )
    ],
    platform: 'node',
    outfile: partyFilesWorkerPath(scripts),
    format: 'cjs',
    bundle: true
  })
})

afterAll(() => {
  if (scripts) {
    rmSync(scripts, { recursive: true, force: true })
  }
})

const fixture = Effect.fnUntraced(function* ({ beforeReply, holdFirst = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-files-'))
  const commands = []
  let starts = 0
  let held
  const release = () => {
    const post = held
    held = undefined
    post?.()
  }
  const files = makePartyFilesWithWorker(() => {
    starts += 1
    const worker = new Worker(partyFilesWorkerPath(scripts), { execArgv: [] })
    if (beforeReply) {
      worker.once('message', beforeReply)
    }
    const post = worker.postMessage.bind(worker)
    worker.postMessage = (command) => {
      commands.push(command)
      if (holdFirst && commands.length === 1) {
        held = () => post(command)
      } else {
        post(command)
      }
    }
    return worker
  })
  yield* Effect.addFinalizer(() =>
    fromPromise(() => {
      const stopped = files.stop()
      release()
      return stopped.finally(() => rmSync(root, { recursive: true, force: true }))
    })
  )
  return { root, files, commands, starts: () => starts, release }
})

const write = (root, name, bytes) => {
  const path = join(root, name)
  writeFileSync(path, bytes)
  return path
}

it.effect('inspects lazily and hashes stored bytes, including empty and multi-chunk files', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { root, files, starts, commands } = yield* fixture()
      const bytes = Buffer.alloc(2 * mib + 13, 245)
      const path = write(root, 'movie.mp4', bytes)
      const empty = write(root, 'empty.mp4', Buffer.alloc(0))
      const stamp = yield* files.inspect(path)
      expect(stamp).toMatch(/^1:\d+:\d+:2097165:-?\d+:-?\d+$/)
      expect(yield* files.inspect(path)).toBe(stamp)
      expect(yield* files.inspect('movie.mp4')).toBeNull()
      expect(yield* files.inspect(root)).toBeNull()
      expect(starts()).toBe(0)
      expect(yield* files.verify(path, stamp, false)).toBe(digest(bytes))
      expect(commands.filter(({ kind }) => kind === 'chunk')).toHaveLength(3)
      const emptyStamp = yield* files.inspect(empty)
      expect(yield* files.verify(empty, emptyStamp, true)).toBe(digest(Buffer.alloc(0)))
      expect(starts()).toBe(1)
    })
  )
)

it.effect('rejects replacement after a real chunk and requires a new stamp', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let replace
      const { root, files } = yield* fixture({
        beforeReply: (reply) => {
          expect(reply).toEqual({ kind: 'more' })
          replace()
        }
      })
      const bytes = Buffer.alloc(mib + 1, 1)
      const replacement = Buffer.alloc(mib + 1, 2)
      const path = write(root, 'movie', bytes)
      const staged = write(root, 'staged', replacement)
      replace = () => renameSync(staged, path)
      const stamp = yield* files.inspect(path)
      expect(yield* Effect.flip(files.verify(path, stamp, false))).toMatchObject(failure('changed'))
      expect(yield* Effect.flip(files.verify(path, stamp, true))).toMatchObject(failure('changed'))
      const next = yield* files.inspect(path)
      expect(next).not.toBe(stamp)
      expect(yield* files.verify(path, next, true)).toBe(digest(replacement))
      rmSync(path)
      expect(yield* Effect.flip(files.verify(path, next, true))).toMatchObject(failure('missing'))
    })
  )
)

it.effect(
  'prioritizes explicit review at a chunk boundary and deduplicates waiters on the resumed file',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { root, files, commands, release } = yield* fixture({ holdFirst: true })
        const bytes = Buffer.alloc(mib + 1, 4)
        const background = write(root, 'background', bytes)
        const review = write(root, 'review', Buffer.from('review'))
        const backgroundStamp = yield* files.inspect(background)
        const reviewStamp = yield* files.inspect(review)
        const first = yield* Effect.forkChild(files.verify(background, backgroundStamp, false), {
          startImmediately: true
        })
        const duplicate = yield* Effect.forkChild(
          files.verify(background, backgroundStamp, false),
          { startImmediately: true }
        )
        const priority = yield* Effect.forkChild(files.verify(review, reviewStamp, true), {
          startImmediately: true
        })
        expect(commands.map(({ path }) => path)).toEqual([background])
        release()
        expect(yield* Fiber.join(priority)).toBe(digest(Buffer.from('review')))
        expect(yield* Fiber.join(first)).toBe(digest(bytes))
        expect(yield* Fiber.join(duplicate)).toBe(digest(bytes))
        expect(commands.map(({ path }) => path)).toEqual([
          background,
          review,
          background,
          background
        ])
      })
    )
)

it.effect('cancels pending and active callers and stops after the in-flight chunk', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { root, files, commands, release, starts } = yield* fixture({ holdFirst: true })
      const first = write(root, 'active', Buffer.alloc(2 * mib))
      const queued = write(root, 'queued', Buffer.alloc(16))
      const firstStamp = yield* files.inspect(first)
      const queuedStamp = yield* files.inspect(queued)
      const active = yield* Effect.forkChild(Effect.flip(files.verify(first, firstStamp, false)), {
        startImmediately: true
      })
      const waiting = yield* Effect.forkChild(
        Effect.flip(files.verify(queued, queuedStamp, true)),
        { startImmediately: true }
      )
      expect(commands.map(({ path }) => path)).toEqual([first])
      const stopped = files.stop()
      expect(yield* Fiber.join(active)).toMatchObject(failure('cancelled'))
      expect(yield* Fiber.join(waiting)).toMatchObject(failure('cancelled'))
      expect(yield* Effect.flip(files.verify(queued, queuedStamp, true))).toMatchObject(
        failure('cancelled')
      )
      expect(commands.map(({ kind }) => kind)).toEqual(['chunk'])
      release()
      yield* fromPromise(() => stopped)
      expect(commands.map(({ kind }) => kind)).toEqual(['chunk', 'stop'])
      expect(starts()).toBe(1)
    })
  )
)

it.effect('bounds the background queue and reserves admission for review', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { root, files, commands, release } = yield* fixture({ holdFirst: true })
      const path = write(root, 'movie', Buffer.from('fixture'))
      const stamp = yield* files.inspect(path)
      const review = write(root, 'review', Buffer.from('review'))
      const reviewStamp = yield* files.inspect(review)
      const active = yield* Effect.forkChild(Effect.flip(files.verify(path, stamp, false)), {
        startImmediately: true
      })
      for (let index = 0; index < 23; index += 1) {
        yield* Effect.forkChild(Effect.flip(files.verify(path, index.toString(), false)), {
          startImmediately: true
        })
      }
      expect(yield* Effect.flip(files.verify(path, 'overflow', false))).toMatchObject(
        failure('pending')
      )
      const priority = yield* Effect.forkChild(files.verify(review, reviewStamp, true), {
        startImmediately: true
      })
      yield* Fiber.interrupt(active)
      expect(commands).toHaveLength(1)
      release()
      expect(yield* Fiber.join(priority)).toBe(digest(Buffer.from('review')))
      expect(commands[1]).toMatchObject({ path: review })
    })
  )
)
