import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import { vi } from 'vitest'
import {
  makeFileMover,
  makeMediaDestinations,
  profileDestination
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { makePartyFolders } from '../../src/main/lib/legacy/PartyFolders.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { PartyChosenPath } from '../../src/main/lib/parties/PartyChosenPath.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'

const agent = -1
const window = 1
const input = { partyId: 'p', scope: { accountId: 'a' } }

/** What an agent's call gives in place of the dialog. */
const preset = Effect.provideService(PartyChosenPath, Option.some('/chosen'))

/** A library whose moves wait until the test answers them. */
const fixture = Effect.fnUntraced(function* (ports = () => ({})) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-maintenance-'))
  const moves = []
  const destinations = {
    check: () => Effect.void,
    choose: Effect.succeed('/chosen'),
    move: Effect.fnUntraced(function* () {
      const move = { answer: yield* Deferred.make() }
      moves.push(move)
      return yield* Deferred.await(move.answer)
    }),
    nameImages: () => Effect.void
  }
  const host = makePartyHost({
    userData: root,
    storage: makePartyStorage(root),
    files: { inspect: () => Effect.succeed(null), verify: () => Effect.never, close: Effect.void },
    destinations,
    ...ports(root, destinations),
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
    const { host, moves, started } = yield* fixture(() => ({
      folders: { refresh: () => Effect.void, change: () => Effect.die('The caller has left') }
    }))
    const before = yield* host.currentStatus(agent)
    yield* host.read((app) => app.db.write(app.db.advance()))
    const move = yield* Effect.forkChild(host.moveMedia(input))
    yield* started(1)
    expect((yield* host.currentStatus(agent)).revision).toBe(before.revision + 1)

    const left = yield* Effect.forkChild(
      host.setFolder({ partyId: 'q', action: 'choose', moveExisting: true }).pipe(preset)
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
  'counts a move that changed only the folder and leaves the revision alone',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture(() => ({
      folders: {
        refresh: () => Effect.void,
        change: () => Effect.fail(PartyFailure.make({ code: 'unavailable' }))
      }
    }))
    const settled = () =>
      Effect.promise(() =>
        vi.waitFor(
          async () => {
            const status = await Effect.runPromise(host.currentStatus(agent))
            expect(status).toMatchObject({ scanning: false, lastRefresh: expect.any(Number) })
            return status
          },
          { timeout: 15_000 }
        )
      )
    const { revision } = yield* settled()
    const move = Effect.fnUntraced(function* (cancelled, scope = input.scope) {
      const count = moves.length + 1
      const running = yield* Effect.forkChild(host.moveMedia({ ...input, scope }).pipe(preset))
      yield* started(count)
      yield* Deferred.succeed(moves[count - 1].answer, { moved: 0, cancelled, incomplete: 0 })
      yield* Fiber.join(running)
      return yield* settled()
    })
    // An open editor compares the revision with the one it read, and nothing that it shows has changed.
    expect(yield* move(true)).toMatchObject({ revision, folders: 0 })
    expect(yield* move(false)).toMatchObject({ revision, folders: 1 })
    // Selected files go somewhere else, but no account gets another folder.
    expect(yield* move(false, { items: [{ id: 'i', version: 1 }] })).toMatchObject({
      revision,
      folders: 1
    })
    // The folder of a party is saved before its files move, so an open window has to read it after a failure too.
    const change = host.setFolder({ partyId: 'p', action: 'choose', moveExisting: true })
    expect(yield* Effect.flip(change.pipe(preset))).toMatchObject({ code: 'unavailable' })
    expect(yield* settled()).toMatchObject({ revision, folders: 2 })
  }, Effect.scoped),
  30_000
)

/** The real folder and move drivers on one party, with dialogs that wait until the test answers them. */
const dialogs = Effect.fnUntraced(function* () {
  const open = []
  const choose = () => {
    const { promise, resolve } = Promise.withResolvers()
    open.push(resolve)
    return promise
  }
  const relocate = async () => {}
  const task = () => undefined
  const { root, host } = yield* fixture((directory) => ({
    destinations: makeMediaDestinations(directory, choose, task, relocate),
    folders: makePartyFolders({
      root: directory,
      route: { general: () => join(directory, 'general') },
      choose,
      mover: makeFileMover(task, relocate)
    })
  }))
  const sql = Effect.fnUntraced(function* (...commands) {
    for (const command of commands) {
      yield* host.read((app) => app.db.exec(command))
    }
  })
  yield* sql(
    "INSERT INTO party VALUES ('p','Northline','person','r')",
    "INSERT INTO account(id,site,handle,url) VALUES ('a','instagram','northline','https://www.instagram.com/northline/')",
    "INSERT INTO claim VALUES ('a','p')"
  )
  const opened = (count) =>
    Effect.promise(() => vi.waitFor(() => expect(open).toHaveLength(count), { timeout: 15_000 }))
  return { root, host, open, opened, sql }
})
const operations = [
  ['setFolder', { partyId: 'p', action: 'choose', moveExisting: true }],
  ['setFolder', { partyId: 'p', accountId: 'a', action: 'choose', moveExisting: false }],
  ['moveMedia', input]
]

for (const [kind, request] of operations) {
  const label = `${kind} ${JSON.stringify(request)}`
  it.live(
    `lets agents work while the folder dialog of ${label} is open`,
    Effect.fnUntraced(function* () {
      const { root, host, open, opened } = yield* dialogs()
      const general = join(root, 'general')
      const nothing = { partyId: 'p', general, directory: null, accounts: [] }
      const start = Effect.fnUntraced(function* (count) {
        const running = yield* Effect.forkChild(host[kind](request))
        yield* opened(count)
        return running
      })
      const first = yield* start(1)
      expect(yield* host.folders({ partyId: 'p' }).pipe(Effect.timeout('5 seconds'))).toEqual(
        nothing
      )
      yield* host.recovery('backup').pipe(Effect.timeout('5 seconds'))
      expect(yield* host.currentStatus(agent)).not.toHaveProperty('maintenance')
      open[0](undefined)
      expect(yield* Fiber.join(first)).toEqual({
        ...(kind === 'setFolder' ? { folders: nothing } : {}),
        moved: 0,
        cancelled: true
      })
      const cancelled = yield* host.currentStatus(agent)
      expect(cancelled.recentMaintenance.map((entry) => entry.kind)).toEqual(['backup'])
      expect(cancelled.folders).toBe(0)

      const chosen = join(root, 'chosen')
      const second = yield* start(2)
      open[1](chosen)
      expect(yield* Fiber.join(second)).toMatchObject({ moved: 0, cancelled: false })
      const { directory, accounts } = yield* host.folders({ partyId: 'p' })
      expect([directory, ...accounts.map((own) => own.directory)]).toContain(chosen)
      const changed = yield* host.currentStatus(agent)
      expect(changed.folders).toBe(1)
      if (kind === 'moveMedia' || request.moveExisting) {
        expect(changed.recentMaintenance[0]).toMatchObject({ kind, partyId: 'p', result: 'done' })
      }
    }, Effect.scoped),
    30_000
  )

  it.live(
    `checks the party and its account around the dialog of ${label}`,
    Effect.fnUntraced(function* () {
      const { host, open, opened, sql } = yield* dialogs()
      const gone = { ...request, partyId: 'gone' }
      expect(yield* Effect.flip(host[kind](gone))).toMatchObject({ code: 'missing' })
      expect(open).toHaveLength(0)
      const running = yield* Effect.forkChild(Effect.flip(host[kind](request)))
      yield* opened(1)
      yield* sql("DELETE FROM claim WHERE account_id='a'", "DELETE FROM party WHERE id='p'")
      open[0]('/chosen')
      expect(yield* Fiber.join(running)).toMatchObject({ code: 'missing' })
    }, Effect.scoped),
    30_000
  )

  it.live(
    `opens one dialog at a time for ${label}`,
    Effect.fnUntraced(function* () {
      const { root, host, open, opened } = yield* dialogs()
      const first = yield* Effect.forkChild(host[kind](request))
      yield* opened(1)
      const second = yield* Effect.forkChild(host[kind](request))
      const third = yield* Effect.forkChild(host.moveMedia(input))
      // The dialog stays open when its window goes away, and the choice still counts.
      const left = yield* Effect.forkChild(Fiber.interrupt(first))
      yield* Effect.sleep('100 millis')
      expect(open).toHaveLength(1)
      const chosen = join(root, 'chosen')
      open[0](chosen)
      yield* opened(2)
      const { directory, accounts } = yield* host.folders({ partyId: 'p' })
      expect([directory, ...accounts.map((own) => own.directory)]).toContain(chosen)
      yield* Effect.sleep('50 millis')
      expect(open).toHaveLength(2)
      open[1](undefined)
      yield* opened(3)
      open[2](undefined)
      yield* Fiber.join(left)
      expect(yield* Fiber.join(second)).toMatchObject({ cancelled: true })
      expect(yield* Fiber.join(third)).toMatchObject({ cancelled: true })
    }, Effect.scoped),
    30_000
  )
}

it.live(
  'lends a folder that moved files gave to a common name to the joined names too',
  Effect.fnUntraced(function* () {
    const { root, host, sql } = yield* dialogs()
    const page = (handle) => `https://www.instagram.com/${handle}/`
    // Both accounts have one name since a split. The first account also has the name of a joined one.
    yield* sql(
      `INSERT INTO account(id,site,handle,url) VALUES ('split','instagram','northline','${page('northline')}')`,
      "INSERT INTO claim VALUES ('split','p')",
      `INSERT INTO account(id,site,handle,url,canonical)
        VALUES ('old','instagram','northline.old','${page('northline.old')}','a')`
    )
    const chosen = join(root, 'chosen')
    yield* host
      .moveMedia({ partyId: 'p', scope: { accountId: 'split' } })
      .pipe(Effect.provideService(PartyChosenPath, Option.some(chosen)))
    expect(
      ['northline', 'northline.old'].map((handle) => profileDestination(root, page(handle)))
    ).toEqual([chosen, chosen])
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

for (const [kind, request] of operations) {
  const label = `${kind} ${JSON.stringify(request)}`
  it.live(
    `quits while the folder dialog of ${label} is open and changes nothing afterwards`,
    Effect.fnUntraced(function* () {
      const { root, host, open, opened } = yield* dialogs()
      const running = yield* Effect.forkChild(host[kind](request))
      yield* opened(1)
      const waiting = yield* Effect.forkChild(host[kind](request))
      yield* Effect.sleep('50 millis')
      // Quitting closes the connection of the window first and waits for its requests.
      yield* Fiber.interruptAll([running, waiting]).pipe(Effect.timeout('5 seconds'))
      yield* host.stop.pipe(Effect.timeout('5 seconds'))
      open[0](join(root, 'chosen'))
      yield* Effect.sleep('100 millis')
      expect(open).toHaveLength(1)
      expect(existsSync(join(root, 'party-destinations.json'))).toBe(false)
      expect(existsSync(join(root, 'chosen'))).toBe(false)
    }, Effect.scoped),
    30_000
  )

  it.live(
    `tells a caller of ${label} that the library closed before the folder was chosen`,
    Effect.fnUntraced(function* () {
      const { root, host, open, opened } = yield* dialogs()
      const running = yield* Effect.forkChild(Effect.flip(host[kind](request)))
      yield* opened(1)
      yield* host.stop.pipe(Effect.timeout('5 seconds'))
      open[0](join(root, 'chosen'))
      expect(yield* Fiber.join(running)).toMatchObject({ code: 'cancelled' })
      expect(existsSync(join(root, 'party-destinations.json'))).toBe(false)
    }, Effect.scoped),
    30_000
  )
}

it.live(
  'does not quit before a move has ended that began after its dialog',
  Effect.fnUntraced(function* () {
    const { host, moves, started } = yield* fixture()
    const running = yield* Effect.forkChild(host.moveMedia(input))
    yield* started(1)
    const left = yield* Effect.forkChild(Fiber.interrupt(running))
    yield* Effect.sleep('100 millis')
    expect(left.pollUnsafe()).toBeUndefined()
    yield* Deferred.succeed(moves[0].answer, { moved: 1, cancelled: false, incomplete: 0 })
    yield* Fiber.join(left).pipe(Effect.timeout('5 seconds'))
    expect((yield* host.currentStatus(agent)).recentMaintenance).toMatchObject([
      { kind: 'moveMedia', result: 'done', moved: 1 }
    ])
  }, Effect.scoped),
  30_000
)

it.live(
  'leaves the next dialog free when a request is given up before its party is checked',
  Effect.fnUntraced(function* () {
    const asked = []
    const { host, moves, started } = yield* fixture((_, destinations) => ({
      destinations: {
        ...destinations,
        choose: Effect.sync(() => {
          asked.push('dialog')
        })
      }
    }))
    // A move that has its folder already keeps the library to itself.
    const busy = yield* Effect.forkChild(host.moveMedia(input).pipe(preset))
    yield* started(1)
    const given = yield* Effect.forkChild(host.moveMedia(input))
    yield* Effect.sleep('50 millis')
    yield* Fiber.interrupt(given).pipe(Effect.timeout('5 seconds'))
    yield* Deferred.succeed(moves[0].answer, { moved: 1, cancelled: false, incomplete: 0 })
    expect(yield* Fiber.join(busy)).toMatchObject({ moved: 1 })
    expect(asked).toEqual([])
    expect(yield* host.moveMedia(input).pipe(Effect.timeout('5 seconds'))).toMatchObject({
      cancelled: true
    })
    expect(asked).toEqual(['dialog'])
  }, Effect.scoped),
  30_000
)
