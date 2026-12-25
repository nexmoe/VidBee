import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { vi } from 'vitest'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'

const agent = -1
const window = 1
const input = { partyId: 'p', scope: { accountId: 'a' } }

/** A library whose moves wait until the test answers them. */
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-maintenance-'))
  const moves = []
  const host = makePartyHost({
    userData: root,
    storage: makePartyStorage(root),
    files: { inspect: () => Effect.succeed(null), verify: () => Effect.never, close: Effect.void },
    destinations: {
      move: Effect.fnUntraced(function* () {
        const move = { answer: yield* Deferred.make() }
        moves.push(move)
        return yield* Deferred.await(move.answer)
      }),
      nameImages: () => Effect.void
    },
    observeReports: () => () => undefined,
    queue: {
      get: () => undefined,
      starting: () => false,
      list: () => ({ tasks: [], nextCursor: null }),
      subscription: () => null,
      observe: () => () => undefined
    }
  })
  yield* Effect.addFinalizer(() =>
    host.stop.pipe(
      Effect.ensuring(Effect.sync(() => rmSync(root, { recursive: true, force: true })))
    )
  )
  const started = (count) =>
    Effect.promise(() => vi.waitFor(() => expect(moves).toHaveLength(count), { timeout: 15_000 }))
  return { root, host, moves, started }
})

it.live(
  'answers an agent during a move and keeps the result, while the window waits as before',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const before = yield* host.currentStatus(agent)
    expect(before).not.toHaveProperty('maintenance')
    expect(before).not.toHaveProperty('recentMaintenance')

    const move = yield* Effect.forkChild(host.moveMedia(input))
    yield* started(1)
    const queued = yield* Effect.forkChild(host.recovery('backup'))
    expect(yield* host.currentStatus(agent)).toMatchObject({
      revision: before.revision,
      // The scan that follows the move is still owed.
      scanning: true,
      maintenance: { kind: 'moveMedia', state: 'running', since: expect.any(Number) }
    })
    const waiting = yield* Effect.forkChild(host.currentStatus(window))
    yield* Effect.sleep('50 millis')
    expect(waiting.pollUnsafe()).toBeUndefined()

    yield* Deferred.succeed(moves[0].answer, { moved: 3, cancelled: false, incomplete: 1 })
    expect(yield* Fiber.join(move)).toMatchObject({ moved: 3 })
    yield* Fiber.join(queued)
    expect(yield* Fiber.join(waiting)).toHaveProperty('recentMaintenance')
    const after = yield* host.currentStatus(agent)
    expect(after).toMatchObject({
      backup: true,
      recentMaintenance: [
        { kind: 'backup', result: 'done' },
        { kind: 'moveMedia', partyId: 'p', accountId: 'a', result: 'done', moved: 3, incomplete: 1 }
      ]
    })
    expect(after).not.toHaveProperty('maintenance')
  }, Effect.scoped),
  30_000
)

it.live(
  'keeps counts, a cancelled move and an error code after the caller is gone',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const run = Effect.fnUntraced(function* (settle) {
      const count = moves.length + 1
      const move = yield* Effect.forkChild(host.moveMedia(input))
      yield* started(count)
      yield* settle(moves[count - 1].answer)
      yield* Fiber.await(move)
      return (yield* host.currentStatus(agent)).recentMaintenance[0]
    })
    expect(
      yield* run((answer) => Deferred.succeed(answer, { moved: 2, cancelled: true, incomplete: 1 }))
    ).toMatchObject({ kind: 'moveMedia', result: 'cancelled', moved: 2, incomplete: 1 })
    expect(
      yield* run((answer) => Deferred.fail(answer, PartyFailure.make({ code: 'folder' })))
    ).toMatchObject({ kind: 'moveMedia', result: 'failed', error: 'folder' })
  }, Effect.scoped),
  30_000
)

it.live(
  'counts the changes made before a move and names a queued action whose caller left',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const before = yield* host.currentStatus(agent)
    yield* host.read((app) => app.db.write(app.db.advance()))
    const move = yield* Effect.forkChild(host.moveMedia(input))
    yield* started(1)
    expect((yield* host.currentStatus(agent)).revision).toBe(before.revision + 1)

    const left = yield* Effect.forkChild(
      host.setFolder({ partyId: 'q', action: 'choose', moveExisting: true })
    )
    yield* Effect.sleep('50 millis')
    yield* Fiber.interrupt(left)
    const during = yield* host.currentStatus(agent)
    expect(during).toMatchObject({
      maintenance: { kind: 'moveMedia', partyId: 'p', accountId: 'a' },
      recentMaintenance: [{ kind: 'setFolder', partyId: 'q', result: 'notStarted' }]
    })
    expect(during.recentMaintenance[0]).not.toHaveProperty('startedAt')
    yield* Deferred.succeed(moves[0].answer, { moved: 0, cancelled: false, incomplete: 0 })
    yield* Fiber.join(move)
  }, Effect.scoped),
  30_000
)

it.live(
  'reads the counts of a library that no one opened before the move',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const move = yield* Effect.forkChild(host.moveMedia(input))
    yield* started(1)
    const during = yield* host.currentStatus(agent)
    yield* Deferred.succeed(moves[0].answer, { moved: 0, cancelled: true, incomplete: 0 })
    yield* Fiber.join(move)
    expect(during.revision).toBe((yield* host.currentStatus(agent)).revision)
  }, Effect.scoped),
  30_000
)

it.live(
  'raises the revision when a move changed only the folder, so that an open window reads it again',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const settled = () =>
      Effect.promise(() =>
        vi.waitFor(
          async () => {
            const status = await Effect.runPromise(host.currentStatus(agent))
            expect(status).toMatchObject({ scanning: false, lastRefresh: expect.any(Number) })
            return status.revision
          },
          { timeout: 15_000 }
        )
      )
    const before = yield* settled()
    const move = Effect.fnUntraced(function* (cancelled) {
      const count = moves.length + 1
      const running = yield* Effect.forkChild(host.moveMedia(input))
      yield* started(count)
      yield* Deferred.succeed(moves[count - 1].answer, { moved: 0, cancelled, incomplete: 0 })
      yield* Fiber.join(running)
      return yield* settled()
    })
    expect(yield* move(true)).toBe(before)
    expect(yield* move(false)).toBe(before + 1)
  }, Effect.scoped),
  30_000
)

it.live(
  'tells an agent how a restore ended when the library cannot be opened',
  Effect.fnUntraced(function* () {
    const { root, host } = yield* fixture()
    writeFileSync(join(root, 'parties.db'), 'not a database')
    expect(yield* Effect.flip(host.recovery('restore'))).toMatchObject({ code: 'recovery' })
    expect(yield* host.currentStatus(agent)).toMatchObject({
      error: 'unavailable',
      partial: true,
      recentMaintenance: [{ kind: 'restore', result: 'failed', error: 'recovery' }]
    })
    expect(yield* Effect.flip(host.currentStatus(window))).toMatchObject({ code: 'unavailable' })
    // No scan can finish here, so an agent that waits for one must not wait for ever.
    yield* Effect.promise(() =>
      vi.waitFor(
        async () =>
          expect(await Effect.runPromise(host.currentStatus(agent))).toMatchObject({
            scanning: false,
            error: 'unavailable'
          }),
        { timeout: 15_000 }
      )
    )
  }, Effect.scoped),
  30_000
)
