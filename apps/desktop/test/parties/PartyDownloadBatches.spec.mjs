import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { failureCause } from '@vidbee/downloader-core/DownloadFailure.model'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { vi } from 'vitest'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'

vi.mock('../../src/main/lib/parties/PartyDownloadCandidates.js', () => ({
  candidates: (app, scope) =>
    Effect.succeed(
      app.rows.filter((row) => !scope.accountIds.length || scope.accountIds.includes(row.accountId))
    ),
  currentCandidate: (app, row) => Effect.succeed(!app.stale.includes(row.key))
}))

const all = { partyIds: [], accountIds: [], listings: [], policy: 'all', media: 'all' }
const target = { path: '/library', free: 100, volume: 'disk' }
const row = (key, accountId = 'a', extra = {}) => ({
  key,
  accountId,
  partyId: accountId === 'c' ? 'q' : 'p',
  mappedId: key,
  post: key,
  site: 'x',
  listing: 'posts',
  profile: 'profile',
  url: 'url',
  media: 'image',
  bytes: 7,
  kind: 'new',
  receipt: null,
  saved: null,
  partial: false,
  ...extra
})
const group = (account, size) => Array.from({ length: size }, (_, i) => row(account + i, account))
const fixture = Effect.fnUntraced(function* (rows) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-batches-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const app = { storage, db: yield* storage.open, rows, stale: [] }
  const calls = []
  const statuses = {}
  const errors = {}
  const port = {
    prepare: (_, item) =>
      Effect.succeed({ state: item.key === 'busy' ? 'duplicate' : 'eligible', target }),
    admit: (_, item, destination, task, retry) =>
      Effect.sync(() => {
        calls.push({ key: item.key, destination, task, retry })
        return statuses[item.key] ?? 'queued'
      }),
    status: (task) => statuses[task] ?? 'queued',
    cause: (task) => failureCause(errors[task])
  }
  const api = makeDownloadBatches(port)
  const preview = (scope = all) => api.preview(app, scope, 1)
  const start = Effect.fnUntraced(function* (accountIds = []) {
    const selection = yield* preview({ ...all, accountIds })
    return yield* api.start(app, selection, 1)
  })
  return { app, api, port, statuses, errors, calls, preview, start }
})

it.effect(
  'binds the exact preview to one client and session, excludes duplicates and intersects filters',
  Effect.fnUntraced(function* () {
    const { app, api, preview } = yield* fixture([
      row('one'),
      row('one', 'b'),
      row('busy'),
      row('offline', 'a', { kind: 'unavailable' }),
      row('partial', 'b', { kind: 'missing', partial: true, bytes: null }),
      row('mixed', 'a', { media: 'mixed' }),
      row('unknown', 'b', { media: 'unknown' })
    ])
    expect(yield* preview({ ...all, policy: 'partial' })).toMatchObject({
      eligible: 1,
      unknownSizes: 1
    })
    const first = yield* preview({ ...all, media: 'image' })
    expect(first).toMatchObject({
      eligible: 2,
      excluded: 2,
      duplicates: 2,
      unavailable: 1,
      knownBytes: 7,
      unknownSizes: 1,
      destinations: [{ path: target.path, free: 100 }]
    })
    expect(yield* api.list(app, {})).toEqual([])
    expect(yield* Effect.isFailure(api.start(app, first, 2))).toBe(true)
    const second = yield* preview({ ...all, media: 'image' })
    expect(yield* api.start(app, first, 1)).toMatchObject({ pending: 2 })
    expect(yield* Effect.isFailure(api.start(app, first, 1))).toBe(true)
    expect(yield* api.start(app, second, 1)).toMatchObject({ phase: 'complete', skipped: 2 })
    expect(yield* preview({ ...all, media: 'image' })).toMatchObject({ eligible: 0, duplicates: 4 })
    const old = yield* preview()
    api.clear()
    expect(yield* Effect.isFailure(api.start(app, old, 1))).toBe(true)
  })
)

it.effect(
  'leaves the library usable while a preview waits for files, then saves only unreserved items',
  Effect.fnUntraced(function* () {
    const { app, api, port, preview } = yield* fixture([row('one'), row('two')])
    const reserved = yield* preview()
    const { prepare } = port
    const waiting = yield* Deferred.make()
    const files = yield* Deferred.make()
    port.prepare = Effect.fnUntraced(function* (services, item) {
      yield* Deferred.succeed(waiting, undefined)
      yield* Deferred.await(files)
      return yield* prepare(services, item)
    })
    app.rows.push(row('three'))
    const pending = yield* Effect.forkChild(preview())
    yield* Deferred.await(waiting)
    expect(yield* app.db.metadata).toMatchObject({ partial: 0 })
    expect(yield* api.start(app, reserved, 1)).toMatchObject({ pending: 2 })
    yield* Deferred.succeed(files, undefined)
    expect(yield* Fiber.join(pending)).toMatchObject({ eligible: 1, duplicates: 2 })
  })
)

it.effect(
  'rotates across batches and accounts, limits active work and drains cancelled tasks',
  Effect.fnUntraced(function* () {
    const { app, api, calls, statuses, start } = yield* fixture([
      ...group('a', 5),
      ...group('b', 2),
      ...group('c', 4)
    ])
    const first = yield* start(['a', 'b'])
    const second = yield* start(['c'])
    yield* api.step(app)
    yield* api.step(app)
    expect(calls.map((c) => c.key)).toEqual(['a0', 'c0', 'b0', 'c1'])
    expect(yield* api.control(app, { id: first.id, action: 'cancel' })).toMatchObject({
      active: 2,
      skipped: 5
    })
    yield* api.control(app, { id: second.id, action: 'pause' })
    for (const call of calls) {
      statuses[call.task] = 'completed'
    }
    yield* api.step(app)
    expect(calls).toHaveLength(4)
    expect(yield* api.list(app, { partyId: 'p' })).toMatchObject([
      { phase: 'cancelled', completed: 2 }
    ])
    yield* api.control(app, { id: second.id, action: 'resume' })
    yield* api.step(app)
    expect(calls.slice(4).map((c) => c.key)).toEqual(['c2', 'c3'])
  })
)

it.effect(
  'retains reviewed destinations, pauses on storage loss and rechecks stale candidates',
  Effect.fnUntraced(function* () {
    const { app, api, calls, statuses, start } = yield* fixture(group('a', 3))
    const { id } = yield* start()
    app.stale.push('a1')
    statuses.a0 = 'space'
    yield* api.step(app)
    expect(yield* api.list(app, {})).toMatchObject([
      { phase: 'paused', reason: 'space', pending: 3 }
    ])
    statuses.a0 = 'failed'
    statuses.a2 = 'completed'
    yield* api.control(app, { id, action: 'resume' })
    yield* api.step(app)
    expect(yield* api.list(app, {})).toMatchObject([
      { phase: 'complete', failed: 1, skipped: 1, completed: 1 }
    ])
    yield* api.control(app, { id, action: 'retry' })
    statuses.a0 = 'completed'
    yield* api.step(app)
    expect(calls.at(-1)).toEqual({
      key: 'a0',
      task: calls[0].task,
      retry: true,
      destination: target
    })
    expect(yield* api.list(app, {})).toMatchObject([
      { phase: 'complete', failed: 0, skipped: 1, completed: 2 }
    ])
  })
)

it.effect(
  'reconciles interrupted admissions without automatically replaying unknown tasks',
  Effect.fnUntraced(function* () {
    const { app, api, port, calls, statuses, start } = yield* fixture(group('a', 6))
    const { id } = yield* start()
    yield* api.step(app)
    statuses[calls[0].task] = 'unavailable'
    statuses[calls[1].task] = 'completed'
    app.storage.close()
    app.db = yield* app.storage.open
    const reopened = makeDownloadBatches(port)
    yield* reopened.interrupt(app)
    yield* reopened.step(app)
    expect(calls).toHaveLength(4)
    expect(yield* reopened.list(app, {})).toMatchObject([
      { phase: 'paused', reason: 'interrupted', active: 2, pending: 2, failed: 1, completed: 1 }
    ])
    yield* reopened.control(app, { id, action: 'resume' })
    yield* reopened.step(app)
    expect(calls.slice(4).map((c) => c.key)).toEqual(['a4', 'a5'])
  })
)

it.effect(
  'schedules a small account in the first round despite a large overlapping selection',
  Effect.fnUntraced(function* () {
    const { app, api, calls, start } = yield* fixture([
      ...group('a', 49_999),
      ...group('a', 500).map((item) => ({ ...item, accountId: 'b' })),
      row('last', 'b')
    ])
    expect(yield* start()).toMatchObject({ pending: 50_000 })
    yield* api.step(app)
    expect(calls.map((call) => call.key)).toEqual(['a0', 'last', 'a1', 'a2'])
  }),
  30_000
)

it.effect(
  'bounds outstanding reviews and expires tokens even without another preview',
  Effect.fnUntraced(function* () {
    const { app, api, preview } = yield* fixture(group('a', 3))
    const first = yield* preview()
    for (let index = 0; index < 7; index++) {
      yield* preview()
    }
    const last = yield* preview()
    expect(yield* Effect.isFailure(api.start(app, first, 1))).toBe(true)
    expect(yield* app.db.number('SELECT count(*) n FROM download_item')).toBe(24)
    yield* TestClock.adjust(300_001)
    expect(yield* Effect.isFailure(api.start(app, last, 1))).toBe(true)
    yield* preview()
    expect(yield* app.db.number('SELECT count(*) n FROM download_item')).toBe(3)
  })
)

it.effect(
  'keeps the last queue failure reason visible and clears it on explicit retry',
  Effect.fnUntraced(function* () {
    const { app, api, calls, statuses, start } = yield* fixture(group('a', 1))
    const { id } = yield* start()
    yield* api.step(app)
    statuses[calls[0].task] = 'rate'
    yield* api.step(app)
    expect(yield* api.list(app, {})).toMatchObject([
      { phase: 'complete', reason: 'rate', failed: 1 }
    ])
    expect(yield* api.control(app, { id, action: 'retry' })).toMatchObject({
      phase: 'running',
      reason: null,
      pending: 1
    })
    yield* api.step(app)
    expect(calls[1]).toMatchObject({ task: calls[0].task, retry: true })
  })
)

it.effect(
  'charges each browser member to the window and deduplicates across listings',
  Effect.fnUntraced(function* () {
    const { app, api, calls, port, preview } = yield* fixture([row('photos'), row('purchased')])
    const members = Array.from({ length: 100 }, (_, index) => String(index))
    port.prepare = () => Effect.succeed({ state: 'eligible', target, members })
    const selection = yield* preview()
    expect(selection).toMatchObject({ eligible: 100, duplicates: 100 })
    expect(calls).toHaveLength(0)
    yield* api.start(app, selection, 1)
    expect(yield* preview()).toMatchObject({ eligible: 0, duplicates: 200 })
    yield* api.step(app)
    yield* api.step(app)
    expect(calls).toHaveLength(4)
    expect(yield* api.list(app, {})).toMatchObject([{ pending: 96, active: 4 }])
  })
)

it.effect(
  'finds one batch with the tasks behind it and says whether an action changed anything',
  Effect.fnUntraced(function* () {
    const { app, api, calls, statuses, start } = yield* fixture([
      ...group('a', 4),
      ...group('c', 1)
    ])
    const { id } = yield* start(['a'])
    const other = yield* start(['c'])
    yield* api.step(app)
    statuses[calls[0].task] = 'failed'
    yield* api.step(app)
    const [batch] = yield* api.list(app, { id })
    const active = calls.filter(({ key }) => key.startsWith('a')).slice(1)
    expect(batch.items).toMatchObject([
      {
        taskId: calls[0].task,
        state: 'failed',
        partyId: 'p',
        accountId: 'a',
        mappedId: 'a0',
        inQueue: true
      },
      ...active.map(({ task }) => ({ taskId: task, state: 'active', inQueue: true }))
    ])
    // Items refused before the queue, or cleared from it since, have no task to read.
    statuses[calls[0].task] = 'unavailable'
    const [cleared] = yield* api.list(app, { id })
    expect(cleared.items[0]).toMatchObject({ taskId: calls[0].task, inQueue: false })
    const listed = yield* api.list(app, {})
    expect(listed.map((entry) => entry.id)).toEqual([other.id, id])
    expect(listed[0]).not.toHaveProperty('items')
    expect(yield* api.list(app, { limit: 1 })).toMatchObject([{ id: other.id }])

    const pause = { id, action: 'pause' }
    expect(yield* api.control(app, pause)).toMatchObject({ phase: 'paused', changed: true })
    expect(yield* api.list(app, { phase: 'paused' })).toMatchObject([{ id }])
    expect(yield* api.control(app, pause)).toMatchObject({ phase: 'paused', changed: false })
  })
)

const browserCheck = 'HTTP Error 403: Cloudflare challenge'
/** Let every download that the last step admitted end, with an error or without one. */
const settleAll = ({ calls, errors, statuses }, errorOf) => {
  for (const { key, task } of calls) {
    if (statuses[task]) {
      continue
    }
    const error = errorOf(key)
    statuses[task] = error ? 'failed' : 'completed'
    errors[task] = error
  }
}

it.effect(
  'pauses a batch after five posts of one site failed in a row for one reason',
  Effect.fnUntraced(function* () {
    const f = yield* fixture([
      ...group('a', 12),
      ...group('b', 12).map((item) => ({ ...item, site: 'vsco' }))
    ])
    const { id } = yield* f.start()
    const vsco = (key) => (key.startsWith('b') ? browserCheck : undefined)
    // Posts of the other site finish in between and do not hide the failing one.
    for (let round = 0; round < 2; round++) {
      yield* f.api.step(f.app)
      settleAll(f, vsco)
    }
    yield* f.api.step(f.app)
    expect(yield* f.api.list(f.app, {})).toMatchObject([
      { phase: 'running', failed: 4, completed: 4, active: 4 }
    ])
    settleAll(f, vsco)
    yield* f.api.step(f.app)
    expect(yield* f.api.list(f.app, {})).toMatchObject([
      { phase: 'paused', reason: 'repeated', failed: 6, completed: 6, active: 0, pending: 12 }
    ])
    const admitted = f.calls.length
    yield* f.api.step(f.app)
    expect(f.calls).toHaveLength(admitted)

    // Whoever goes on with the batch gets five new attempts.
    expect(yield* f.api.control(f.app, { id, action: 'resume' })).toMatchObject({
      phase: 'running',
      reason: null
    })
    yield* f.api.step(f.app)
    settleAll(f, vsco)
    yield* f.api.step(f.app)
    expect(yield* f.api.list(f.app, {})).toMatchObject([{ phase: 'running', failed: 8 }])
  })
)

it.effect(
  'keeps a batch running when posts fail for their own or for different reasons',
  Effect.fnUntraced(function* () {
    const f = yield* fixture(group('a', 24))
    yield* f.start()
    const reasons = [
      'HTTP Error 404: Not Found',
      browserCheck,
      'Unable to extract the gallery',
      browserCheck,
      'getaddrinfo ENOTFOUND x.com'
    ]
    for (let round = 0; round < 5; round++) {
      yield* f.api.step(f.app)
      settleAll(f, (key) => reasons[Number(key.slice(1)) % reasons.length])
    }
    yield* f.api.step(f.app)
    expect(yield* f.api.list(f.app, {})).toMatchObject([
      { phase: 'running', failed: 20, active: 4 }
    ])
  })
)

it.effect(
  'gives the place of a download that waits in the queue to another batch',
  Effect.fnUntraced(function* () {
    const f = yield* fixture([...group('a', 4), ...group('c', 4)])
    const first = yield* f.start(['a'])
    yield* f.api.step(f.app)
    expect(f.calls.map(({ key }) => key)).toEqual(['a0', 'a1', 'a2', 'a3'])
    const waiting = f.calls[2]
    for (const { task } of f.calls) {
      f.statuses[task] = 'repeated'
    }
    yield* f.start(['c'])
    yield* f.api.step(f.app)
    expect(f.calls.slice(4).map(({ key }) => key)).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(yield* f.api.list(f.app, { id: first.id })).toMatchObject([
      { phase: 'paused', reason: 'repeated', pending: 4, failed: 0, active: 0 }
    ])

    for (const { task } of f.calls) {
      f.statuses[task] = 'completed'
    }
    f.statuses[waiting.task] = 'queued'
    // They finished in Home meanwhile, so the library no longer offers them as new posts.
    f.app.stale.push('a0', 'a1', 'a3')
    yield* f.api.control(f.app, { id: first.id, action: 'resume' })
    yield* f.api.step(f.app)
    // The same queue task goes on. Nothing is added twice.
    expect(f.calls.slice(8).map(({ key, task }) => [key, task])).toEqual([
      [waiting.key, waiting.task]
    ])
    expect(yield* f.api.list(f.app, { id: first.id })).toMatchObject([
      { phase: 'running', completed: 3, skipped: 0, active: 1 }
    ])
  })
)

it.effect(
  'does not keep a post of a cancelled batch that waits in the queue',
  Effect.fnUntraced(function* () {
    const f = yield* fixture(group('a', 6))
    const { id } = yield* f.start()
    yield* f.api.step(f.app)
    yield* f.api.control(f.app, { id, action: 'cancel' })
    for (const { task } of f.calls) {
      f.statuses[task] = 'repeated'
    }
    yield* f.api.step(f.app)
    expect(yield* f.api.list(f.app, {})).toMatchObject([
      { phase: 'cancelled', pending: 0, active: 0, skipped: 6 }
    ])
    expect(yield* f.preview()).toMatchObject({ eligible: 6, duplicates: 0 })

    // An earlier version left such posts behind. Opening the library frees them.
    yield* f.app.db.exec("UPDATE download_item SET state='pending' WHERE batch=?", id)
    expect(yield* f.preview()).toMatchObject({ eligible: 0, duplicates: 6 })
    yield* f.api.interrupt(f.app)
    expect(yield* f.preview()).toMatchObject({ eligible: 6, duplicates: 0 })
  })
)

it.effect(
  'gives the queue a new count when the user goes on with a batch',
  Effect.fnUntraced(function* () {
    const f = yield* fixture(group('a', 6))
    const counted = []
    f.port.startOver = (tasks) => Effect.sync(() => counted.push([...tasks]))
    const { id } = yield* f.start()
    yield* f.api.step(f.app)
    const [failed, ...others] = f.calls.map(({ task }) => task)
    f.statuses[failed] = 'rate'
    yield* f.api.step(f.app)
    expect(counted).toEqual([])
    yield* f.api.control(f.app, { id, action: 'retry' })
    expect(counted).toHaveLength(1)
    expect(counted[0]).toHaveLength(3)
    expect(counted[0]).toContain(failed)
    expect(others.some((task) => counted[0].includes(task))).toBe(false)
    // Nothing changes, so nothing starts over.
    yield* f.api.control(f.app, { id, action: 'resume' })
    yield* f.api.control(f.app, { id, action: 'pause' })
    expect(counted).toHaveLength(1)
  })
)
