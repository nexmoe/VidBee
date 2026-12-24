import { createHash } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { fileVersion } from '../../src/main/lib/parties/PartyEvidence.js'
import {
  deviceFromStamp,
  namedStamp,
  physicalStamp,
  probePhysicalFile
} from '../../src/main/lib/parties/PartyFilesNode.js'
import { healthScan } from '../../src/main/lib/parties/PartyHealthScan.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

const profile = {
  site: 'instagram',
  account: 'northline',
  url: 'https://www.instagram.com/northline/'
}
const stampOf = (path) => physicalStamp(lstatSync(path, { bigint: true }))
// The version the library would have saved before a restart gave the drive its present number.
const beforeRestart = (stamp) =>
  stamp.replace(/^1:(\d+):/, (_, drive) => `1:${BigInt(drive) + 7n}:`)
const Row = S.Struct({
  id: S.String,
  itemId: S.String,
  stamp: S.String,
  available: S.Int,
  current: S.Int,
  sha: S.NullOr(S.String),
  probe: S.NullOr(S.String)
})

const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-drive-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const hashed = []
  const files = {
    inspect: (path) => Effect.promise(() => namedStamp(path).catch(() => null)),
    probe: (path, stamp) => Effect.promise(() => probePhysicalFile(path, deviceFromStamp(stamp))),
    verify: (path) =>
      Effect.sync(() => {
        hashed.push(path)
        return createHash('sha256').update(readFileSync(path)).digest('hex')
      })
  }
  const db = yield* storage.open
  const app = makePartyServices({ db, storage, files, liveTask: () => true })
  const { id: partyId } = yield* app.directory.create({
    name: 'Northline',
    kind: 'person',
    requestId: 'northline'
  })
  const preview = yield* app.directory.preview(1, { partyId, action: 'link', urls: [profile.url] })
  yield* app.directory.apply(1, preview.token)

  const rows = (path) =>
    db.rows(
      Row,
      `SELECT o.id,o.item_id itemId,o.stamp,o.available,o.current,c.sha,h.state probe FROM occurrence o
      JOIN content c ON c.id=o.item_id LEFT JOIN health_probe h ON h.occurrence_id=o.id
      WHERE o.path=? ORDER BY o.current DESC,o.id`,
      path
    )
  const add = Effect.fnUntraced(function* (name) {
    const path = join(root, name)
    writeFileSync(path, name)
    const post = { profile, post: name, listing: 'posts', url: profile.url }
    yield* app.evidence.importInventory([profile], [{ ...post, expected: 1 }])
    const source = {
      ...post,
      path,
      reason: 'report',
      taskId: `task-${name}`,
      member: '0',
      savedAt: 1234,
      uncertain: false
    }
    yield* app.evidence.ingest([{ source, stamp: stampOf(path) }])
    yield* app.media.verifyLocation(yield* app.evidence.location(path), false)
    const [{ itemId }] = yield* rows(path)
    const tile = yield* app.library.tile(partyId, itemId)
    yield* app.media.judge({
      partyId,
      itemId,
      version: tile.version,
      targetId: partyId,
      verdict: 'appears',
      expected: 'unjudged',
      expectedVersion: 0
    })
    return path
  })
  const restart = Effect.fnUntraced(function* (path) {
    const [row] = yield* rows(path)
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec('UPDATE occurrence SET stamp=? WHERE id=?', beforeRestart(row.stamp), row.id)
        yield* db.advance()
      })
    )
    hashed.length = 0
    return row
  })
  const reconcile = Effect.fnUntraced(function* (path) {
    return yield* app.media.reconcile(yield* app.evidence.location(path))
  })
  const identity = Effect.fnUntraced(function* (itemId) {
    const { version } = yield* app.library.tile(partyId, itemId)
    return { partyId, itemId, version }
  })
  const gallery = Effect.fnUntraced(function* () {
    const page = yield* app.library.gallery(1, { partyId }, 'library')
    return page.rows.map(({ id, verdict }) => ({ id, verdict }))
  })
  const scan = (tasks) =>
    scanLibrary({
      services: app,
      files,
      userData: root,
      queue: {
        get: (id) => tasks.find((task) => task.id === id),
        list: () => ({ tasks, nextCursor: null }),
        subscription: () => null
      }
    })
  return { app, db, partyId, hashed, add, rows, restart, reconcile, identity, gallery, scan }
})

it('ignores only the drive number when comparing file versions', () => {
  expect(fileVersion('1:54:9001:2048:17:18')).toBe(fileVersion('1:56:9001:2048:17:18'))
  for (const other of [
    '1:54:9002:2048:17:18',
    '1:54:9001:2049:17:18',
    '1:54:9001:2048:16:18',
    '1:54:9001:2048:17:19'
  ]) {
    expect(fileVersion(other)).not.toBe(fileVersion('1:54:9001:2048:17:18'))
  }
  expect(fileVersion('original')).toBe('original')
})

it.live(
  'keeps the record, item and judgment without reading the file when only the drive number changed',
  () =>
    Effect.gen(function* () {
      const { app, db, hashed, add, rows, restart, reconcile, identity, gallery } = yield* fixture()
      const path = yield* add('stage.jpg')
      const saved = yield* restart(path)
      yield* app.evidence.probeState(yield* app.evidence.location(path), 'unavailable')
      const shown = yield* identity(saved.itemId)
      const { revision } = yield* db.metadata

      expect(yield* reconcile(path)).toBe(true)
      expect(yield* rows(path)).toEqual([saved])
      expect(saved).toMatchObject({ stamp: stampOf(path), available: 1, current: 1, probe: null })
      expect(yield* gallery()).toEqual([{ id: saved.itemId, verdict: 'appears' }])
      expect(yield* db.number('SELECT count(*) n FROM dirty')).toBe(0)
      expect((yield* db.metadata).revision).toBe(revision)
      // A tile the owner was already looking at still opens.
      expect((yield* app.media.open(shown)).path).toBe(path)
      expect(hashed).toEqual([])
    })
)

it.live('opens and checks a file at once, before any scan has followed the new number', () =>
  Effect.gen(function* () {
    const { app, partyId, hashed, add, rows, restart, identity } = yield* fixture()
    const opened = yield* add('opened.jpg')
    const checked = yield* add('checked.jpg')
    const first = yield* restart(opened)
    const second = yield* restart(checked)

    expect((yield* app.media.open(yield* identity(first.itemId))).path).toBe(opened)
    expect(yield* rows(opened)).toEqual([first])

    const job = healthScan(app)
    yield* job.command({ partyId, itemId: second.itemId, action: 'start' })
    yield* job.run
    expect(yield* job.status).toMatchObject({ phase: 'complete', checked: 1 })
    expect(yield* rows(checked)).toEqual([second])
    expect(hashed).toEqual([])
  })
)

it.live('leaves work that was already waiting for a rebuild in place', () =>
  Effect.gen(function* () {
    const { app, db, add, rows, restart } = yield* fixture()
    const path = yield* add('stage.jpg')
    const saved = yield* restart(path)
    yield* db.exec("INSERT INTO content(id,kind) VALUES('waiting','image')")
    yield* db.exec("INSERT OR IGNORE INTO dirty VALUES('waiting')")
    yield* app.media.checkHealth(yield* app.evidence.location(path))
    expect(yield* rows(path)).toEqual([saved])
    expect(yield* db.number("SELECT count(*) n FROM dirty WHERE item_id='waiting'")).toBe(1)
  })
)

it.live('returns to the older record when the drive gets a former number back', () =>
  Effect.gen(function* () {
    const { app, db, add, rows, reconcile, gallery } = yield* fixture()
    const path = yield* add('stage.jpg')
    const [saved] = yield* rows(path)
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec('UPDATE occurrence SET current=0,available=0 WHERE id=?', saved.id)
        yield* db.exec("INSERT INTO content(id,kind) VALUES('provisional','image')")
        yield* db.exec(
          "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('newer','provisional',?,?,1234)",
          path,
          beforeRestart(saved.stamp)
        )
        yield* db.advance()
      })
    )
    expect(yield* reconcile(path)).toBe(false)
    expect((yield* app.evidence.location(path)).id).toBe(saved.id)
    // It stays marked as changed until the next check confirms the version.
    expect(yield* reconcile(path)).toBe(true)
    expect((yield* rows(path)).filter((row) => row.current === 1)).toEqual([saved])
    expect(yield* gallery()).toEqual([{ id: saved.itemId, verdict: 'appears' }])
  })
)

it.live('never carries a judgment to different bytes, whatever the drive number', () =>
  Effect.gen(function* () {
    const { app, add, rows, restart, reconcile, gallery } = yield* fixture()
    const path = yield* add('stage.jpg')
    const saved = yield* restart(path)
    writeFileSync(path, 'replacement')
    expect(yield* reconcile(path)).toBe(false)
    const current = yield* app.evidence.location(path)
    expect(current.itemId).not.toBe(saved.itemId)
    yield* app.media.verifyLocation(current, false)
    expect(yield* gallery()).toEqual([{ id: current.itemId, verdict: 'unjudged' }])
    expect((yield* rows(path)).find((row) => row.id === saved.id)).toMatchObject({
      stamp: beforeRestart(saved.stamp),
      current: 0
    })
  })
)

it.live('forgets an item on the first confirmation after a restart', () =>
  Effect.gen(function* () {
    const { app, add, restart, identity } = yield* fixture()
    const path = yield* add('stage.jpg')
    const { itemId } = yield* restart(path)
    const { token } = yield* app.library.previewForget(1, yield* identity(itemId))
    yield* app.recovery.forget(1, token)
    expect(yield* app.evidence.location(path)).toBeUndefined()
    expect(readFileSync(path, 'utf8')).toBe('stage.jpg')
  })
)

it.live('scans finished downloads after a restart without reading or replacing their files', () =>
  Effect.gen(function* () {
    const { db, hashed, add, rows, restart, gallery, scan } = yield* fixture()
    // More than one page of files, so the second page has to be followed as well.
    const saved = []
    for (let index = 0; index < 50; index++) {
      const path = yield* add(`post-${index}.jpg`)
      saved.push({ path, row: yield* restart(path) })
    }
    const tasks = saved.map(({ path }, index) => ({
      id: `task-post-${index}.jpg`,
      kind: 'social-media',
      parentId: null,
      input: {
        kind: 'social-media',
        url: `https://www.instagram.com/northline/p/post-${index}/`,
        options: { socialProfile: profile.url }
      },
      status: 'completed',
      enteredStatusAt: 1234,
      createdAt: 1,
      updatedAt: 1234,
      output: { filePath: path, size: 1, durationMs: null, sha256: null }
    }))
    const [{ path, row }] = saved
    yield* db.exec(
      `INSERT INTO pending_member(task_id,attempt_id,created,completed,path,stamp) VALUES(?,'1',1,1234,?,?)`,
      tasks[0].id,
      path,
      beforeRestart(row.stamp)
    )
    const before = yield* gallery()

    yield* scan(tasks)
    for (const { path, row } of saved) {
      expect(yield* rows(path)).toEqual([row])
    }
    expect(yield* gallery()).toEqual(before)
    expect(
      yield* db.number(
        'SELECT count(*) n FROM pending_member WHERE stamp=?',
        beforeRestart(row.stamp)
      )
    ).toBe(0)
    expect(hashed).toEqual([])
  })
)

it('counts a file as present on a renumbered drive but never confirms a deletion there', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-drive-'))
  try {
    const folder = join(root, 'mount')
    mkdirSync(folder)
    const path = join(folder, 'stage.jpg')
    writeFileSync(path, 'stage')
    const { dev } = lstatSync(path, { bigint: true })
    expect(await probePhysicalFile(path, dev + 7n)).toEqual({
      state: 'present',
      device: dev,
      stamp: stampOf(path)
    })
    renameSync(path, join(root, 'elsewhere.jpg'))
    expect(await probePhysicalFile(path, dev + 7n)).toEqual({ state: 'unavailable' })
    expect(await probePhysicalFile(path, dev)).toEqual({ state: 'missing' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
