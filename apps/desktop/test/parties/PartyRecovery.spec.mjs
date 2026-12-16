import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import {
  makePartyStorage,
  withPartyChangeStore
} from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { initialSchema, schemaVersion } from '../../src/main/lib/parties/PartySchema.js'

const digest = createHash('sha256').update('fixture').digest('hex')
const usingDb = (file, act, readonly = false) => {
  const db = new Database(file, { readonly, fileMustExist: readonly })
  try {
    return act(db)
  } finally {
    db.close()
  }
}
const scalar = (path, sql) => usingDb(path, (db) => db.prepare(sql).pluck().get(), true)
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-isolated-party-recovery-'))
  const storage = makePartyStorage(root)
  const file = join(root, 'parties.db')
  const recovery = join(root, 'party-recovery')
  const snapshot = join(recovery, 'library.db')
  const block = join(recovery, 'restore-blocked')
  const generation = join(recovery, 'generation')
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  return { root, file, recovery, snapshot, block, generation, storage }
})
const seed = Effect.fnUntraced(function* (storage) {
  const db = yield* storage.open
  yield* db.write(
    Effect.gen(function* () {
      yield* db.exec("INSERT INTO party VALUES('p','Northline','collective','request')")
      yield* db.exec("INSERT INTO content(id,kind,sha) VALUES('a','image',?)", digest)
      yield* db.exec(
        "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('loc','a','stage.png','stamp',7)"
      )
      yield* db.exec("INSERT INTO appearance VALUES('p','a','appears')")
      yield* db.exec("INSERT INTO answer_version VALUES('p','a',1)")
      yield* db.exec(
        "INSERT INTO pending_member VALUES('queued','dispatch',3,4,'private-stage.jpg','version-a')"
      )
      yield* db.advance()
    })
  )
  yield* storage.backup
  return db
})
const checked = Effect.fnUntraced(function* (store, retained = true) {
  const meta = yield* store.validate()
  expect(meta.cleanup).toBe(0)
  expect(yield* store.number('SELECT user_version n FROM pragma_user_version')).toBe(schemaVersion)
  expect(yield* store.number('SELECT count(*) n FROM party')).toBe(1)
  for (const table of ['content', 'occurrence', 'appearance', 'answer_version', 'gallery']) {
    expect(yield* store.number(`SELECT count(*) n FROM ${table}`)).toBe(retained ? 1 : 0)
  }
  expect(yield* store.number('SELECT count(*) n FROM ignored WHERE sha=?', digest)).toBe(
    retained ? 0 : 1
  )
})
const fails = Effect.fnUntraced(function* (op, code) {
  const error = yield* Effect.flip(op)
  expect(error).toMatchObject({ _tag: 'PartyFailure', code })
})

it.effect(
  'T3 serializes first use and includes live WAL decisions but no task-bound staging in a snapshot',
  () =>
    Effect.gen(function* () {
      const { storage, file, snapshot } = yield* fixture()
      const handles = yield* Effect.all([storage.open, storage.open, storage.open], {
        concurrency: 'unbounded'
      })
      expect(handles[0]).toBe(handles[1])
      expect(handles[1]).toBe(handles[2])
      const db = yield* seed(storage)
      expect(existsSync(`${file}-wal`)).toBe(true)
      expect(yield* db.number('SELECT count(*) n FROM pending_member')).toBe(1)
      expect(scalar(snapshot, 'SELECT count(*) FROM appearance')).toBe(1)
      expect(scalar(snapshot, 'SELECT count(*) FROM pending_member')).toBe(0)
      expect(readFileSync(snapshot).includes(Buffer.from('private-stage.jpg'))).toBe(false)
      expect(existsSync(`${snapshot}-wal`)).toBe(false)
      storage.close()
      yield* checked(yield* storage.open)
    })
)

it.effect('T12 the library pager budget stays local to the active browsing connection', () =>
  Effect.gen(function* () {
    const { storage, root, file, snapshot } = yield* fixture()
    const setting = (db) => db.number('SELECT cache_size n FROM pragma_cache_size')
    const ordinary = usingDb(':memory:', (db) => db.pragma('cache_size', { simple: true }))
    const db = yield* seed(storage)
    expect(yield* setting(db)).toBe(-20_480)
    expect(scalar(file, 'PRAGMA cache_size')).toBe(ordinary)
    expect(scalar(snapshot, 'PRAGMA cache_size')).toBe(ordinary)
    expect(yield* withPartyChangeStore(root, setting)).toBe(ordinary)
    storage.close()
    expect(yield* setting(yield* storage.open)).toBe(-20_480)
    yield* storage.restore()
    expect(yield* setting(yield* storage.open)).toBe(-20_480)
  })
)

it.effect(
  'T3 missing store after prior initialization requires explicit restore and strips staging',
  () =>
    Effect.gen(function* () {
      const { storage, root, file } = yield* fixture()
      yield* seed(storage)
      storage.close()
      renameSync(file, join(root, 'absent.db'))
      yield* fails(storage.open, 'recovery')
      expect(existsSync(file)).toBe(false)
      yield* storage.restore()
      const db = yield* storage.open
      yield* checked(db)
      expect(yield* db.number('SELECT count(*) n FROM pending_member')).toBe(0)
    })
)

for (const scenario of [
  'newer',
  'damaged',
  'unknown generation',
  'mismatched generation',
  'orphan WAL'
]) {
  it.effect(`T3 preserves the primary and backup under ${scenario}`, () =>
    Effect.gen(function* () {
      const { storage, root, file, snapshot, generation } = yield* fixture()
      yield* seed(storage)
      storage.close()
      if (scenario === 'newer') {
        usingDb(file, (db) => db.pragma('user_version=99'))
      }
      if (scenario === 'damaged') {
        writeFileSync(file, 'damaged fixture')
      }
      if (scenario === 'unknown generation') {
        writeFileSync(generation, '?')
      }
      if (scenario === 'mismatched generation') {
        writeFileSync(generation, '5')
      }
      if (scenario === 'orphan WAL') {
        renameSync(file, join(root, 'absent.db'))
        writeFileSync(`${file}-wal`, 'unrecovered WAL')
      }
      const protectedFile = scenario === 'orphan WAL' ? `${file}-wal` : file
      const primary = readFileSync(protectedFile)
      const backup = readFileSync(snapshot)
      const code =
        scenario === 'newer' ? 'newer' : scenario === 'damaged' ? 'unavailable' : 'recovery'
      yield* fails(storage.open, code)
      yield* fails(storage.restore(), code)
      expect(readFileSync(protectedFile)).toEqual(primary)
      expect(readFileSync(snapshot)).toEqual(backup)
      if (scenario === 'orphan WAL') {
        expect(existsSync(file)).toBe(false)
      }
    })
  )
}

it.effect(
  'T3 a confirmed restore preserves the damaged primary until the next protected forget',
  () =>
    Effect.gen(function* () {
      const { storage, root, file, recovery, snapshot } = yield* fixture()
      yield* seed(storage)
      storage.close()
      const copy = join(recovery, 'damaged.db')
      const original = Buffer.from('damaged synthetic library')
      const prior = readFileSync(snapshot)
      writeFileSync(file, original)
      yield* fails(storage.open, 'unavailable')
      yield* storage.restore(undefined, 'preserve')
      yield* checked(yield* storage.open)
      expect(readFileSync(copy)).toEqual(original)
      expect(readFileSync(snapshot)).toEqual(prior)
      storage.close()
      yield* checked(yield* storage.open)
      expect(readFileSync(copy)).toEqual(original)
      storage.close()
      interrupt(root, 'commit')
      yield* checked(yield* storage.open, false)
      expect(existsSync(copy)).toBe(false)
      expect(scalar(snapshot, 'SELECT count(*) FROM content')).toBe(0)
    })
)

for (const scenario of ['stale snapshot', 'barrier', 'WAL', 'preserved copy', 'invalid snapshot']) {
  it.effect(`T3 refuses to move a damaged primary with a ${scenario}`, () =>
    Effect.gen(function* () {
      const { storage, file, recovery, snapshot, block, generation } = yield* fixture()
      yield* seed(storage)
      storage.close()
      const original = Buffer.from('damaged fixture')
      const copy = join(recovery, 'damaged.db')
      writeFileSync(file, original)
      if (scenario === 'stale snapshot') {
        writeFileSync(generation, '8')
      }
      if (scenario === 'barrier') {
        writeFileSync(block, '0')
      }
      if (scenario === 'WAL') {
        writeFileSync(`${file}-wal`, 'unrecovered WAL')
      }
      if (scenario === 'preserved copy') {
        writeFileSync(copy, 'earlier damaged store')
      }
      if (scenario === 'invalid snapshot') {
        writeFileSync(snapshot, 'damaged snapshot')
      }
      const backup = readFileSync(snapshot)
      const failure = yield* Effect.flip(storage.restore(undefined, 'preserve'))
      expect(failure._tag).toBe('PartyFailure')
      expect(readFileSync(file)).toEqual(original)
      expect(readFileSync(snapshot)).toEqual(backup)
      if (scenario === 'WAL') {
        expect(readFileSync(`${file}-wal`, 'utf8')).toBe('unrecovered WAL')
      }
      if (scenario === 'preserved copy') {
        expect(readFileSync(copy, 'utf8')).toBe('earlier damaged store')
      } else {
        expect(existsSync(copy)).toBe(false)
      }
    })
  )
}

it.effect('T3 an external write lock prevents the swap and preserves committed WAL records', () =>
  Effect.gen(function* () {
    const { storage, file } = yield* fixture()
    const db = yield* seed(storage)
    yield* db.exec("UPDATE party SET name='Current'")
    const lock = new Database(file)
    try {
      lock.exec('BEGIN IMMEDIATE')
      yield* fails(storage.restore(), 'unavailable')
      yield* fails(storage.restore(undefined, 'preserve'), 'unavailable')
      expect(lock.prepare('SELECT name FROM party').pluck().get()).toBe('Current')
    } finally {
      lock.close()
    }
    storage.close()
    expect(scalar(file, 'SELECT name FROM party')).toBe('Current')
    yield* storage.restore()
    expect(scalar(file, 'SELECT name FROM party')).toBe('Northline')
  })
)

const seedVersionOne = (file) =>
  usingDb(file, (handle) => {
    handle.exec(initialSchema.join(';'))
    handle.exec("INSERT INTO party VALUES('older','Older','person','request')")
    handle.exec("INSERT INTO pending_member VALUES('queued','dispatch',3,4,'private-stage.jpg')")
  })

it.effect(
  'T3 a failed upgrade rolls back in full, keeps a scrubbed recovery point and retries safely',
  () =>
    Effect.gen(function* () {
      const { storage, file, recovery } = yield* fixture()
      yield* storage.open
      storage.close()
      rmSync(file)
      seedVersionOne(file)
      usingDb(file, (db) => db.exec('CREATE TABLE unavailable_item (incompatible TEXT)'))
      yield* fails(storage.open, 'unavailable')
      expect(scalar(file, 'PRAGMA user_version')).toBe(1)
      expect(scalar(file, "SELECT count(*) FROM sqlite_schema WHERE name='promoted_member'")).toBe(
        0
      )
      const before = join(recovery, 'pre-upgrade.db')
      expect(scalar(before, 'PRAGMA user_version')).toBe(1)
      expect(scalar(before, 'SELECT count(*) FROM pending_member')).toBe(0)
      usingDb(file, (db) => db.exec('DROP TABLE unavailable_item'))
      const db = yield* storage.open
      expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(schemaVersion)
      expect(yield* db.number("SELECT count(*) n FROM party WHERE name='Older'")).toBe(1)
      expect(existsSync(before)).toBe(false)
    })
)

it.effect('T3 restores a compatible older schema in staging and validates it before exposure', () =>
  Effect.gen(function* () {
    const { storage, snapshot } = yield* fixture()
    yield* storage.open
    seedVersionOne(snapshot)
    yield* storage.restore()
    const db = yield* storage.open
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(schemaVersion)
    expect(yield* db.number('SELECT count(*) n FROM pending_member')).toBe(0)
    expect(yield* db.number("SELECT count(*) n FROM party WHERE name='Older'")).toBe(1)
    expect(scalar(snapshot, 'PRAGMA user_version')).toBe(1)
  })
)

// Exit without closing any SQLite handles at each real persistence boundary.
// bunx --bun may shadow node on PATH. The disposable child uses the Node
// runtime's native SQLite binding and syncBuiltinESMExports, as in Electron.
const node = process.env.PATH.split(delimiter)
  .map((dir) => join(dir, process.platform === 'win32' ? 'node.exe' : 'node'))
  .find((path) => existsSync(path) && /^node(?:\.exe)?$/.test(basename(realpathSync(path))))
const interrupt = (root, point) => {
  expect(node).toBeDefined()
  const child = spawnSync(
    node,
    [
      '--import',
      'tsx',
      fileURLToPath(new URL('./recovery-interruption.mjs', import.meta.url)),
      root,
      point
    ],
    {
      encoding: 'utf8',
      cwd: fileURLToPath(new URL('../../../../', import.meta.url))
    }
  )
  expect(child.status, child.error?.message ?? child.stderr).toBe(73)
}
for (const point of ['block', 'transaction', 'commit', 'snapshot', 'generation', 'clean']) {
  it.effect(`T11 restarts after interruption at the forget ${point} boundary`, () =>
    Effect.gen(function* () {
      const { root, storage, block, generation, snapshot } = yield* fixture()
      yield* seed(storage)
      storage.close()
      interrupt(root, point)
      expect(existsSync(block)).toBe(true)
      expect(storage.backupExists()).toBe(false)
      yield* fails(storage.restore(), 'cleanup')
      const retained = point === 'block' || point === 'transaction'
      yield* checked(yield* storage.open, retained)
      expect(existsSync(block)).toBe(false)
      expect(readFileSync(generation, 'utf8')).toBe(retained ? '0' : '1')
      expect(scalar(snapshot, 'SELECT count(*) FROM content')).toBe(retained ? 1 : 0)
      expect(scalar(snapshot, 'SELECT count(*) FROM pending_member')).toBe(0)
      if (!retained) {
        expect(readFileSync(snapshot).includes(Buffer.from('stage.png'))).toBe(false)
      }
      yield* storage.restore()
      yield* checked(yield* storage.open, retained)
    })
  )
}

it.effect(
  'T3 a crash after preserving damage requires explicit restore and keeps the original',
  () =>
    Effect.gen(function* () {
      const { storage, root, file, recovery } = yield* fixture()
      yield* seed(storage)
      storage.close()
      writeFileSync(file, 'broken synthetic library')
      interrupt(root, 'damaged')
      yield* fails(storage.open, 'recovery')
      expect(existsSync(file)).toBe(false)
      yield* storage.restore(undefined, 'preserve')
      yield* checked(yield* storage.open)
      expect(readFileSync(join(recovery, 'damaged.db'), 'utf8')).toBe('broken synthetic library')
    })
)

for (const point of ['prior', 'swap']) {
  it.effect(`T11 restarts after interruption at the restore ${point} boundary`, () =>
    Effect.gen(function* () {
      const { root, storage, recovery } = yield* fixture()
      const db = yield* seed(storage)
      yield* db.exec("UPDATE party SET name='Current'")
      storage.close()
      interrupt(root, point)
      const current = yield* storage.open
      yield* checked(current)
      expect(
        yield* current.number(
          'SELECT count(*) n FROM party WHERE name=?',
          point === 'prior' ? 'Current' : 'Northline'
        )
      ).toBe(1)
      expect(existsSync(join(recovery, 'previous.db'))).toBe(false)
      expect(existsSync(join(recovery, 'staging.db'))).toBe(false)
    })
  )
}
