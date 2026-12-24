import { mkdtempSync, rmSync } from 'node:fs'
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
  return { host, moves, started }
})

it.live(
  'answers an agent during a move and keeps the result, while the window waits as before',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const before = yield* host.currentStatus(agent)
    expect(before).not.toHaveProperty('maintenance')
    expect(before).not.toHaveProperty('lastMaintenance')

    const move = yield* Effect.forkChild(host.moveMedia(input))
    yield* started(1)
    const queued = yield* Effect.forkChild(host.recovery('backup'))
    expect(yield* host.currentStatus(agent)).toMatchObject({
      revision: before.revision,
      scanning: false,
      maintenance: { kind: 'moveMedia', state: 'running', since: expect.any(Number) }
    })
    const waiting = yield* Effect.forkChild(host.currentStatus(window))
    yield* Effect.sleep('50 millis')
    expect(waiting.pollUnsafe()).toBeUndefined()

    yield* Deferred.succeed(moves[0].answer, { moved: 3, cancelled: false, incomplete: 1 })
    expect(yield* Fiber.join(move)).toMatchObject({ moved: 3 })
    yield* Fiber.join(queued)
    expect(yield* Fiber.join(waiting)).toHaveProperty('lastMaintenance')
    const after = yield* host.currentStatus(agent)
    expect(after).toMatchObject({
      backup: true,
      lastMaintenance: { kind: 'backup', result: 'done' }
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
      return (yield* host.currentStatus(agent)).lastMaintenance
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
