import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { releaseHandle, runtimeForHandle } from '@vidbee/db/legacy'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import * as Semaphore from 'effect/Semaphore'
import { PartyFailure } from '../../../shared/Parties.model'
import { makeEvidence } from '../parties/PartyEvidence'
import { physicalStamp } from '../parties/PartyFilesNode'
import type { StorageOwner } from '../parties/PartyRecovery'
import { schemaVersion } from '../parties/PartySchema'
import { fail, makeStore, type Store } from '../parties/PartyStore'

interface Connection {
  handle: Database.Database
  store: Store
}

function syncFile(path: string) {
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function syncDirectory(path: string) {
  // Opening a directory for fsync is unsupported on Windows.
  if (process.platform !== 'win32') {
    syncFile(path)
  }
}

function unlinkDatabase(path: string) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    rmSync(path + suffix, { force: true })
  }
}

const hasSidecars = (path: string) =>
  ['-wal', '-shm', '-journal'].some((suffix) => existsSync(path + suffix))

// Never attach sidecars from a different database to a restored main file.
function requireClosed(path: string) {
  if (hasSidecars(path)) {
    throw PartyFailure.make({ code: 'recovery' })
  }
}

// Opening an invalid main file in SQLite can discard an accompanying WAL
// before the first query reports corruption. Preserve the whole set.
function requirePrimary(path: string) {
  if (!lstatSync(path).isFile()) {
    throw PartyFailure.make({ code: 'recovery' })
  }
  if (hasSidecars(path)) {
    const fd = openSync(path, 'r')
    try {
      const signature = Buffer.alloc(16)
      readSync(fd, signature)
      if (signature.toString('ascii') !== 'SQLite format 3\0') {
        throw PartyFailure.make({ code: 'recovery' })
      }
    } finally {
      closeSync(fd)
    }
  }
}

const corruption = S.is(S.Struct({ code: S.Literals(['SQLITE_NOTADB', 'SQLITE_CORRUPT']) }))
const fileVersion = (path: string) => physicalStamp(lstatSync(path, { bigint: true }))

// A general open failure could be a lock, permissions, or an incompatible
// database. Only a second, read-only SQLite diagnosis can establish damage.
function damagedVersion(path: string): string | null {
  requireClosed(path)
  const before = fileVersion(path)
  if (!before) {
    return null
  }
  const probe = new Database(path, { readonly: true, fileMustExist: true, timeout: 75 })
  try {
    const version = probe.pragma('user_version', { simple: true })
    if (typeof version !== 'number' || version > schemaVersion) {
      return null
    }
    probe.pragma('quick_check(1)')
    return null
  } catch (cause) {
    return corruption(cause) && before === fileVersion(path) ? before : null
  } finally {
    probe.close()
  }
}

function close(connection: Connection) {
  try {
    releaseHandle(connection.handle)
  } finally {
    connection.handle.close()
  }
}

const storageFailure = (cause: unknown) =>
  S.is(PartyFailure)(cause) ? cause : PartyFailure.make({ code: 'unavailable' })
const operation = <A>(run: () => A) => Effect.try({ try: run, catch: storageFailure })

const connect = (
  path: string,
  fresh: boolean,
  prepare?: 'snapshot' | ((connection: Connection) => Effect.Effect<void, PartyFailure>)
) =>
  Effect.gen(function* () {
    const handle = yield* operation(
      () => new Database(path, { timeout: 75, fileMustExist: !fresh })
    )
    return yield* Effect.gen(function* () {
      yield* operation(() => chmodSync(path, 0o600))
      const store = yield* operation(() => runtimeForHandle(handle).runSync(makeStore()))
      if (prepare === 'snapshot') {
        // A pre-upgrade snapshot must retain its original schema.
        yield* store.exec('PRAGMA secure_delete=ON')
        yield* store.exec('PRAGMA foreign_keys=ON')
      } else {
        if (!fresh && prepare) {
          yield* prepare({ handle, store })
        }
        yield* store.initialize(fresh)
      }
      return { handle, store }
    }).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          releaseHandle(handle)
          handle.close()
        })
      )
    )
  })

const Digest = S.Struct({ sha: S.String })
const PendingGap = S.Struct({ taskId: S.String, created: S.Int, completed: S.Int })
const PendingReport = S.Struct({
  cursor: S.Int,
  taskId: S.String,
  attemptId: S.String,
  created: S.Int,
  completed: S.Int,
  path: S.String,
  metadata: S.NullOr(S.String),
  stamp: S.String
})

// Snapshots never carry unlinked paths. Only the primary can supply staging,
// and the live queue must still own each exact completion. The scan checks
// liveness, the file stamp and ignore protection again before promotion.
const retainLiveReports = Effect.fnUntraced(function* (
  current: Store,
  incoming: Store,
  live: (id: string, created: number, completed: number) => boolean
) {
  let after = ''
  while (true) {
    const gaps = yield* current.rows(
      PendingGap,
      'SELECT task_id taskId,created,completed FROM pending_gap WHERE task_id>? ORDER BY task_id LIMIT 128',
      after
    )
    yield* incoming.write(
      Effect.gen(function* () {
        for (const gap of gaps) {
          after = gap.taskId
          if (live(gap.taskId, gap.created, gap.completed)) {
            yield* incoming.exec(
              'INSERT INTO pending_gap VALUES(?,?,?)',
              gap.taskId,
              gap.created,
              gap.completed
            )
          }
        }
      })
    )
    if (gaps.length < 128) {
      break
    }
    yield* Effect.sleep(1)
  }
  let cursor = 0
  while (true) {
    const rows = yield* current.rows(
      PendingReport,
      `SELECT p.rowid cursor,p.task_id taskId,p.attempt_id attemptId,created,completed,p.path,stamp,s.metadata
         FROM pending_member p LEFT JOIN pending_social s USING(task_id,path)
         WHERE p.rowid>? AND stamp IS NOT NULL ORDER BY p.rowid LIMIT 128`,
      cursor
    )
    if (rows.length === 0) {
      return
    }
    yield* incoming.write(
      Effect.gen(function* () {
        for (const row of rows) {
          cursor = row.cursor
          if (!live(row.taskId, row.created, row.completed)) {
            continue
          }
          yield* incoming.exec(
            'INSERT INTO pending_member(task_id,attempt_id,created,completed,path,stamp) VALUES(?,?,?,?,?,?)',
            row.taskId,
            row.attemptId,
            row.created,
            row.completed,
            row.path,
            row.stamp
          )
          if (row.metadata !== null) {
            yield* incoming.exec(
              'INSERT INTO pending_social VALUES(?,?,?)',
              row.taskId,
              row.path,
              row.metadata
            )
          }
        }
      })
    )
    if (rows.length < 128) {
      return
    }
    yield* Effect.sleep(1)
  }
})

// The host holds the lifecycle gate until the worker closes this connection.
// The worker has no authority to create, upgrade, replace or recover a store.
export const withPartyChangeStore = <A>(
  userData: string,
  use: (db: Store) => Effect.Effect<A, PartyFailure>
) =>
  Effect.acquireUseRelease(
    connect(join(userData, 'parties.db'), false, ({ store }) =>
      Effect.gen(function* () {
        const version = yield* store.number('SELECT user_version n FROM pragma_user_version')
        if (version !== schemaVersion) {
          return yield* fail('recovery')
        }
        const meta = yield* store.metadata
        const directory = join(userData, 'party-recovery')
        if (meta.cleanup || existsSync(join(directory, 'restore-blocked'))) {
          return yield* fail('cleanup')
        }
        const marker = yield* operation(() => readFileSync(join(directory, 'generation'), 'utf8'))
        if (marker !== String(meta.generation)) {
          return yield* fail('recovery')
        }
      })
    ),
    ({ store }) => use(store),
    (connection) => Effect.sync(() => close(connection))
  )

/** This owner is constructed without opening a database or touching the download connection. */
export function makePartyStorage(userData: string): StorageOwner {
  const path = join(userData, 'parties.db')
  const root = join(userData, 'party-recovery')
  const generation = join(root, 'generation')
  const barrier = join(root, 'restore-blocked')
  const snapshot = join(root, 'library.db')
  const damaged = join(root, 'damaged.db')
  const incoming = join(root, 'staging.db')
  const prior = join(root, 'previous.db')
  const stage = join(root, 'backup-in-progress.db')
  const upgrade = join(root, 'pre-upgrade.db')
  const lifecycle = Semaphore.makeUnsafe(1)
  let active: Connection | undefined

  const marker = (file: string, n: number) => {
    writeFileSync(`${file}.tmp`, String(n), { mode: 0o600, flush: true })
    renameSync(`${file}.tmp`, file)
    syncDirectory(root)
  }
  const readGeneration = (file: string) => {
    const raw = readFileSync(file, 'utf8')
    if (!(/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)))) {
      throw PartyFailure.make({ code: 'recovery' })
    }
    return Number(raw)
  }
  const initialized = () =>
    [path, generation, barrier, snapshot, prior, incoming, upgrade, stage, damaged].some((file) =>
      existsSync(file)
    )
  const backupExists = () => existsSync(snapshot) && !existsSync(barrier)
  const release = () => {
    const current = active
    active = undefined
    if (current) {
      close(current)
    }
  }
  const checkProtection = (connection: Connection) =>
    Effect.gen(function* () {
      const meta = yield* connection.store.metadata
      const recorded = yield* operation(() => readGeneration(generation))
      if (existsSync(barrier)) {
        const before = yield* operation(() => readGeneration(barrier))
        if (
          !(
            (before === meta.generation || before + 1 === meta.generation) &&
            (recorded === before || recorded === meta.generation)
          )
        ) {
          return yield* fail('recovery')
        }
      } else if (recorded !== meta.generation || meta.cleanup !== 0) {
        return yield* fail('recovery')
      }
    })
  const prepare = (connection: Connection) =>
    Effect.gen(function* () {
      const version = yield* connection.store.number(
        'SELECT user_version n FROM pragma_user_version'
      )
      if (version > schemaVersion) {
        return yield* fail('newer')
      }
      if (version < 1 || !existsSync(generation)) {
        return yield* fail('recovery')
      }
      yield* checkProtection(connection)
      if (version < schemaVersion) {
        yield* connection.store.validate()
        yield* snapshotOf(connection, upgrade)
      }
    })
  const acquire = Effect.gen(function* () {
    if (active) {
      return active
    }
    yield* operation(() => {
      mkdirSync(root, { recursive: true, mode: 0o700 })
      if (!existsSync(path) && existsSync(prior) && !existsSync(barrier)) {
        requireClosed(path)
        requireClosed(prior)
        renameSync(prior, path)
        syncDirectory(userData)
        syncDirectory(root)
      }
    })
    const fresh = !existsSync(path)
    if (fresh && initialized()) {
      return yield* fail('recovery')
    }
    if (fresh) {
      yield* operation(() => requireClosed(path))
    } else {
      yield* operation(() => requirePrimary(path))
    }
    let opened = yield* connect(path, fresh, prepare)
    return yield* Effect.gen(function* () {
      if (fresh) {
        yield* operation(() => marker(generation, 0))
      }
      if (existsSync(upgrade)) {
        yield* opened.store.validate()
        yield* checkpoint(opened)
        close(opened)
        opened = yield* connect(path, false)
        yield* checkProtection(opened)
        yield* opened.store.validate()
        yield* operation(() => unlinkDatabase(upgrade))
      }
      if (
        !existsSync(barrier) &&
        (existsSync(prior) || existsSync(incoming) || existsSync(stage))
      ) {
        yield* opened.store.validate()
        yield* operation(() => {
          for (const file of [prior, incoming, stage]) {
            unlinkDatabase(file)
          }
          syncDirectory(root)
        })
      }
      // Keep the gallery, profile and mapped-post indexes hot between visits.
      // SQLite allocates up to the 20 MiB target on demand for this connection.
      yield* opened.store.exec('PRAGMA main.cache_size=-20480')
      active = opened
      return opened
    }).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          if (opened.handle.open) {
            close(opened)
          }
        })
      )
    )
  })
  const checkpoint = (connection: Connection) =>
    operation(() => {
      const result = connection.handle.pragma('wal_checkpoint(TRUNCATE)', { simple: true })
      if (result !== 0) {
        throw PartyFailure.make({ code: 'unavailable' })
      }
    })
  const snapshotOf = (connection: Connection, target = snapshot) =>
    Effect.gen(function* () {
      yield* operation(() => unlinkDatabase(stage))
      // Native backup sees committed WAL frames. The unpublished copy is scrubbed
      // and checked before an atomic rename makes it available for recovery.
      yield* Effect.tryPromise({
        try: () => connection.handle.backup(stage),
        catch: storageFailure
      })
      yield* Effect.acquireUseRelease(
        connect(stage, false, 'snapshot'),
        (copy) =>
          Effect.gen(function* () {
            yield* copy.store.write(
              Effect.gen(function* () {
                yield* copy.store.exec('DELETE FROM pending_member')
                if (
                  (yield* copy.store.number('SELECT user_version n FROM pragma_user_version')) >= 5
                ) {
                  yield* copy.store.exec('DELETE FROM pending_gap')
                }
                yield* copy.store.exec('UPDATE library SET cleanup=0')
              })
            )
            yield* copy.store.validate()
            yield* checkpoint(copy)
            // Managed copies are standalone. Opening one read-only must not
            // leave WAL sidecars that can attach to a later snapshot.
            yield* copy.store.exec('PRAGMA journal_mode=DELETE')
          }),
        (copy) => Effect.sync(() => close(copy))
      )
      yield* operation(() => {
        requireClosed(stage)
        requireClosed(target)
        syncFile(stage)
        renameSync(stage, target)
        syncDirectory(root)
      })
    }).pipe(Effect.onError(() => Effect.sync(() => unlinkDatabase(stage))))

  const finish = Effect.gen(function* () {
    const connection = yield* acquire
    const meta = yield* connection.store.metadata
    if (!(existsSync(barrier) || meta.cleanup)) {
      return
    }
    const before = existsSync(barrier)
      ? yield* operation(() => readGeneration(barrier))
      : meta.generation - 1
    if (before !== meta.generation && before + 1 !== meta.generation) {
      return yield* fail('recovery')
    }
    if (meta.cleanup || before < meta.generation) {
      yield* operation(() => {
        for (const file of [snapshot, stage, incoming, prior, upgrade, damaged]) {
          unlinkDatabase(file)
        }
        syncDirectory(root)
      })
      yield* checkpoint(connection)
      yield* snapshotOf(connection)
      yield* operation(() => marker(generation, meta.generation))
      yield* connection.store.write(connection.store.exec('UPDATE library SET cleanup=0'))
    }
    yield* operation(() => {
      rmSync(barrier, { force: true })
      syncDirectory(root)
    })
  })
  const open = Effect.gen(function* () {
    const connection = yield* acquire
    if (existsSync(barrier) || (yield* connection.store.metadata).cleanup) {
      // A committed forget is already protected. Keep the page usable for retry
      // while the external barrier prevents restoration of superseded copies.
      yield* finish.pipe(Effect.catch(() => connection.store.exec('UPDATE library SET cleanup=1')))
    }
    return connection.store
  })
  const backup = Effect.gen(function* () {
    const connection = yield* acquire
    if (existsSync(barrier)) {
      return yield* fail('cleanup')
    }
    yield* checkProtection(connection)
    yield* snapshotOf(connection)
  })
  const restore = Effect.fnUntraced(function* (
    isLive?: (id: string, created: number, completed: number) => boolean,
    damage?: 'preserve'
  ) {
    if (existsSync(barrier)) {
      return yield* fail('cleanup')
    }
    if (!(backupExists() && existsSync(generation))) {
      return yield* fail('recovery')
    }
    const safeGeneration = yield* operation(() => readGeneration(generation))
    let live = active
    let damagedStamp: string | null = null
    if (!live && (existsSync(path) || existsSync(prior))) {
      const opened = yield* Effect.result(acquire)
      if (Result.isFailure(opened)) {
        if (
          damage !== 'preserve' ||
          opened.failure.code !== 'unavailable' ||
          !existsSync(path) ||
          existsSync(prior) ||
          existsSync(damaged)
        ) {
          return yield* Effect.fail(opened.failure)
        }
        damagedStamp = yield* operation(() => damagedVersion(path))
        if (!damagedStamp) {
          return yield* Effect.fail(opened.failure)
        }
      } else {
        live = opened.success
      }
    }
    if (live) {
      yield* checkProtection(live)
      yield* live.store.validate()
    }
    const previous = live ? yield* live.store.metadata : undefined
    yield* operation(() => {
      requireClosed(snapshot)
      unlinkDatabase(incoming)
      copyFileSync(snapshot, incoming)
    })
    yield* Effect.acquireUseRelease(
      connect(incoming, false),
      (copy) =>
        Effect.gen(function* () {
          const meta = yield* copy.store.validate()
          if (meta.generation !== safeGeneration || meta.cleanup) {
            return yield* fail('recovery')
          }
          const evidence = makeEvidence(copy.store)
          if (live) {
            let last = ''
            while (true) {
              const ignores = yield* live.store.rows(
                Digest,
                'SELECT sha FROM ignored WHERE sha>? ORDER BY sha LIMIT 128',
                last
              )
              if (!ignores.length) {
                break
              }
              yield* copy.store.write(
                Effect.gen(function* () {
                  for (const row of ignores) {
                    last = row.sha
                    yield* copy.store.exec('INSERT OR IGNORE INTO ignored VALUES(?)', last)
                    const hit = yield* copy.store.first(
                      S.Struct({ id: S.String }),
                      'SELECT id FROM content WHERE sha=?',
                      last
                    )
                    if (hit) {
                      yield* evidence.forgetContent(hit.id)
                    }
                  }
                })
              )
            }
          }
          yield* copy.store.write(
            Effect.gen(function* () {
              yield* copy.store.exec('DELETE FROM pending_member')
              yield* copy.store.exec('DELETE FROM pending_gap')
              yield* copy.store.exec(
                'INSERT OR IGNORE INTO quarantine SELECT id FROM content WHERE sha IS NULL AND EXISTS(SELECT 1 FROM ignored)'
              )
              yield* copy.store.exec(
                'UPDATE library SET revision=max(revision,?)',
                previous?.revision ?? 0
              )
              yield* copy.store.advance()
            })
          )
          if (live && isLive) {
            yield* retainLiveReports(live.store, copy.store, isLive)
          }
          yield* copy.store.validate()
          yield* checkpoint(copy)
        }),
      (copy) => Effect.sync(() => close(copy))
    ).pipe(Effect.onError(() => Effect.sync(() => unlinkDatabase(incoming))))
    if (live) {
      yield* checkpoint(live)
    }
    yield* operation(() => {
      release()
      requireClosed(incoming)
      requireClosed(path)
      requireClosed(prior)
      syncFile(incoming)
      if (existsSync(barrier) || readGeneration(generation) !== safeGeneration) {
        throw PartyFailure.make({ code: 'recovery' })
      }
      if (damagedStamp) {
        // Only an explicitly confirmed restore can move a damaged primary.
        // Keep its bytes outside the automatic rollback slot. The next
        // protected forget retires it along with other managed copies.
        requireClosed(damaged)
        if (existsSync(damaged) || existsSync(prior) || fileVersion(path) !== damagedStamp) {
          throw PartyFailure.make({ code: 'recovery' })
        }
        renameSync(path, damaged)
        syncDirectory(root)
        syncDirectory(userData)
      } else if (existsSync(path)) {
        if (!live || existsSync(prior)) {
          throw PartyFailure.make({ code: 'recovery' })
        }
        renameSync(path, prior)
        syncDirectory(root)
        syncDirectory(userData)
      }
      renameSync(incoming, path)
      syncDirectory(userData)
      syncDirectory(root)
    })
    const restored = yield* acquire
    yield* restored.store.validate()
  })
  return {
    open: lifecycle.withPermit(open),
    close: release,
    initialized,
    backupExists,
    backup: lifecycle.withPermit(backup),
    restore: (live, damage) => lifecycle.withPermit(restore(live, damage)),
    finish: lifecycle.withPermit(finish),
    block: (before) =>
      lifecycle.withPermit(
        operation(() => {
          if (existsSync(barrier)) {
            throw PartyFailure.make({ code: 'cleanup' })
          }
          if (readGeneration(generation) !== before) {
            throw PartyFailure.make({ code: 'recovery' })
          }
          marker(barrier, before)
        })
      )
  }
}
