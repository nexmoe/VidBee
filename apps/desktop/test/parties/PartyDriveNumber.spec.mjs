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
import { basename, join } from 'node:path'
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
import { TextId } from '../../src/main/lib/parties/PartyStore.js'

const profile = {
  site: 'instagram',
  account: 'northline',
  url: 'https://www.instagram.com/northline/'
}
const stampOf = (path) => physicalStamp(lstatSync(path, { bigint: true }))
// The version the library would have saved before a restart gave the drive its present number.
const beforeRestart = (stamp) =>
  stamp.replace(/^1:(\d+):/, (_, drive) => `1:${BigInt(drive) + 7n}:`)
const finished = (path) => ({
  id: `task-${basename(path)}`,
  kind: 'social-media',
  parentId: null,
  input: {
    kind: 'social-media',
    url: `https://www.instagram.com/northline/p/${basename(path, '.jpg')}/`,
    options: { socialProfile: profile.url }
  },
  status: 'completed',
  enteredStatusAt: 1234,
  createdAt: 1,
  updatedAt: 1234,
  output: { filePath: path, size: 1, durationMs: null, sha256: null }
})
const Row = S.Struct({
  id: S.String,
  itemId: S.String,
  stamp: S.String,
  available: S.Int,
  current: S.Int,
  sha: S.NullOr(S.String),
  probe: S.NullOr(S.String)
})
const Decision = S.Struct({ id: S.String, state: S.String, version: S.Int })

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
  const sourceOf = (path, uncertain = false) => {
    const post = basename(path)
    return {
      profile,
      post,
      listing: 'posts',
      url: profile.url,
      path,
      reason: 'report',
      taskId: `task-${post}`,
      member: '0',
      savedAt: 1234,
      uncertain
    }
  }
  const save = Effect.fnUntraced(function* (name, uncertain) {
    const path = join(root, name)
    writeFileSync(path, name)
    const source = sourceOf(path, uncertain)
    yield* app.evidence.importInventory([profile], [{ ...source, expected: 1 }])
    yield* app.evidence.ingest([{ source, stamp: stampOf(path) }])
    return path
  })
  const verify = Effect.fnUntraced(function* (path) {
    return yield* app.media.verifyLocation(yield* app.evidence.location(path), false)
  })
  const judge = Effect.fnUntraced(function* (path) {
    const { itemId } = yield* app.evidence.location(path)
    const { version } = yield* app.library.tile(partyId, itemId)
    yield* app.media.judge({
      partyId,
      itemId,
      version,
      targetId: partyId,
      verdict: 'appears',
      expected: 'unjudged',
      expectedVersion: 0
    })
  })
  const add = Effect.fnUntraced(function* (name) {
    const path = yield* save(name)
    yield* verify(path)
    yield* judge(path)
    return path
  })
  // Earlier versions took a new drive number for new bytes and kept the first record as history.
  const supersede = Effect.fnUntraced(function* (path, uncertain) {
    const [row] = yield* rows(path)
    const stamp = beforeRestart(row.stamp)
    yield* app.evidence.ingest([{ source: sourceOf(path, uncertain), stamp }])
    const [current, older] = yield* rows(path)
    expect(current).toMatchObject({ stamp, sha: null, current: 1 })
    expect(older).toEqual({ ...row, available: 0, current: 0 })
    hashed.length = 0
    return { current, older }
  })
  // Earlier versions could also copy the evidence, with its decision, to the new record.
  const copy = Effect.fnUntraced(function* (path) {
    const row = yield* app.evidence.location(path)
    yield* app.evidence.replace(row, beforeRestart(row.stamp))
  })
  const questions = Effect.fnUntraced(function* (state = 'uncertain') {
    return (yield* app.library.sources(1, { partyId, state })).rows
  })
  const decide = Effect.fnUntraced(function* (action, state) {
    const [{ id, version }] = yield* questions(state)
    const result = yield* app.library.resolveSources({ partyId, action, rows: [{ id, version }] })
    expect(result.changed).toEqual([id])
    return id
  })
  const evidenceOf = (path) =>
    db.rows(
      Decision,
      `SELECT s.id,s.state,s.version FROM observation s JOIN occurrence o ON o.id=s.occurrence_id
      WHERE o.path=? ORDER BY s.id`,
      path
    )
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
  // Link the finished download by hand to a party that follows none of its accounts.
  const link = Effect.fnUntraced(function* (path) {
    const { id } = yield* app.directory.create({
      name: 'Label',
      kind: 'organization',
      requestId: 'label'
    })
    const task = finished(path)
    const get = (taskId) => (taskId === task.id ? task : undefined)
    yield* app.links.link({ partyIds: [id], taskIds: [task.id], linked: true }, { get })
    yield* app.links.settle({ get, thorough: false })
    return Effect.fnUntraced(function* () {
      const page = yield* app.library.gallery(1, { partyId: id }, 'library')
      return page.rows.map((row) => row.id)
    })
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
  return {
    app,
    db,
    root,
    partyId,
    hashed,
    sourceOf,
    save,
    judge,
    add,
    supersede,
    copy,
    questions,
    decide,
    evidenceOf,
    rows,
    restart,
    reconcile,
    identity,
    gallery,
    link,
    scan
  }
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

it.live('joins the records of one file when the drive gets a former number back', () =>
  Effect.gen(function* () {
    const { app, db, hashed, add, supersede, evidenceOf, rows, reconcile, gallery } =
      yield* fixture()
    const path = yield* add('stage.jpg')
    const { current, older } = yield* supersede(path)
    const { revision } = yield* db.metadata

    expect(yield* reconcile(path)).toBe(true)
    // The verified item and its judgment stay with the record that was in use.
    const joined = { ...current, itemId: older.itemId, sha: older.sha, stamp: older.stamp }
    expect(yield* rows(path)).toEqual([joined])
    expect(yield* evidenceOf(path)).toHaveLength(1)
    expect(yield* db.number('SELECT count(*) n FROM content')).toBe(1)
    expect(yield* gallery()).toEqual([{ id: older.itemId, verdict: 'appears' }])
    expect((yield* db.metadata).revision).toBe(revision + 1)
    expect(yield* reconcile(path)).toBe(true)
    expect((yield* db.metadata).revision).toBe(revision + 1)
    expect((yield* app.evidence.location(path)).id).toBe(current.id)
    expect(hashed).toEqual([])
  })
)

it.live('keeps a judged file usable when an older record of it was never verified', () =>
  Effect.gen(function* () {
    const { app, hashed, save, supersede, judge, rows, identity, gallery } = yield* fixture()
    const path = yield* save('stage.jpg')
    const { older } = yield* supersede(path)
    const digest = createHash('sha256').update('stage.jpg').digest('hex')
    yield* app.evidence.publish(yield* app.evidence.location(path), digest)
    yield* judge(path)
    const [judged] = yield* rows(path)
    hashed.length = 0

    expect((yield* app.media.open(yield* identity(judged.itemId))).path).toBe(path)
    expect(yield* rows(path)).toEqual([{ ...judged, stamp: older.stamp }])
    expect(yield* gallery()).toEqual([{ id: judged.itemId, verdict: 'appears' }])
    const { token } = yield* app.library.previewForget(1, yield* identity(judged.itemId))
    yield* app.recovery.forget(1, token)
    expect(yield* rows(path)).toEqual([])
    expect(hashed).toEqual([])
  })
)

for (const [action, state] of [
  ['attach', 'attached'],
  ['dismiss', 'dismissed']
]) {
  it.live(`keeps the decision to ${action} a file made on either record`, () =>
    Effect.gen(function* () {
      const { save, supersede, questions, decide, evidenceOf, restart, reconcile, rows, scan } =
        yield* fixture()
      const early = yield* save('early.jpg', true)
      const first = yield* decide(action)
      yield* supersede(early, true)
      expect(yield* questions()).toHaveLength(1)
      yield* reconcile(early)
      expect(yield* evidenceOf(early)).toEqual([{ id: first, state, version: 2 }])
      expect(yield* questions()).toEqual([])

      const late = yield* save('late.jpg', true)
      const { older } = yield* supersede(late, true)
      const second = yield* decide(action)
      // Another number in between does not end the history.
      yield* restart(late)
      yield* scan([])
      const [{ stamp }] = yield* rows(late)
      expect(stamp).toBe(older.stamp)
      expect(yield* evidenceOf(late)).toEqual([{ id: second, state, version: 2 }])
      expect(yield* questions()).toEqual([])
    })
  )
}

it.live('keeps the last decision when a copy of it meets an earlier one', () =>
  Effect.gen(function* () {
    const { app, save, copy, questions, decide, evidenceOf, reconcile } = yield* fixture()
    const path = yield* save('stage.jpg', true)
    const { stamp } = yield* app.evidence.location(path)
    const first = yield* decide('dismiss')
    yield* copy(path)
    yield* decide('reopen', 'dismissed')
    yield* decide('attach')
    yield* copy(path)
    expect(yield* questions('attached')).toMatchObject([{ version: 1 }])
    yield* reconcile(path)
    expect((yield* app.evidence.location(path)).stamp).toBe(stamp)
    expect(yield* questions('attached')).toMatchObject([{ id: first, version: 2 }])
    expect(yield* questions('dismissed')).toEqual([])
    expect(yield* questions()).toEqual([])
    expect((yield* evidenceOf(path)).filter(({ state }) => state === 'dismissed')).toEqual([])
  })
)

it.live('keeps a question open that was reopened on the current record', () =>
  Effect.gen(function* () {
    const { save, copy, questions, decide, evidenceOf, reconcile } = yield* fixture()
    const path = yield* save('stage.jpg', true)
    yield* decide('dismiss')
    yield* copy(path)
    const id = yield* decide('reopen', 'dismissed')
    yield* reconcile(path)
    expect(yield* evidenceOf(path)).toEqual([{ id, state: 'uncertain', version: 2 }])
    expect(yield* questions()).toMatchObject([{ id }])
  })
)

it.live('keeps a decision that an edit of the file had already copied', () =>
  Effect.gen(function* () {
    const { app, save, questions, decide, reconcile, sourceOf } = yield* fixture()
    const path = yield* save('stage.jpg', true)
    yield* decide('dismiss')
    writeFileSync(path, 'edited')
    yield* reconcile(path)
    expect(yield* questions('dismissed')).toMatchObject([{ version: 1 }])
    const source = sourceOf(path, true)
    yield* app.evidence.ingest([{ source, stamp: beforeRestart(stampOf(path)) }])
    expect(yield* questions()).toHaveLength(1)
    yield* reconcile(path)
    expect(yield* questions()).toEqual([])
    expect(yield* questions('dismissed')).toHaveLength(1)
  })
)

it.live('keeps a decision and its undo when the account was joined to another in between', () =>
  Effect.gen(function* () {
    const { app, db, partyId, save, supersede, questions, decide, evidenceOf, reconcile } =
      yield* fixture()
    const path = yield* save('stage.jpg', true)
    yield* decide('dismiss')
    yield* supersede(path, true)
    const change = Effect.fnUntraced(function* (draft) {
      const { token } = yield* app.directory.preview(1, { partyId, ...draft })
      yield* app.directory.apply(1, token)
    })
    yield* change({ action: 'link', urls: ['https://www.instagram.com/southline/'] })
    const accountOf = (handle) => db.one(TextId, 'SELECT id FROM account WHERE handle=?', handle)
    const { id: accountId } = yield* accountOf('northline')
    const { id: targetId } = yield* accountOf('southline')
    yield* change({ action: 'join', accountId, targetId })
    expect(yield* questions()).toMatchObject([{ version: 2 }])
    yield* reconcile(path)
    expect(yield* questions()).toEqual([])
    expect(yield* evidenceOf(path)).toMatchObject([{ state: 'dismissed', version: 2 }])
    yield* change({ action: 'undo', undoId: (yield* app.directory.get(partyId)).undoId })
    expect(yield* evidenceOf(path)).toMatchObject([{ state: 'dismissed', version: 3 }])
    expect(yield* questions('dismissed')).toMatchObject([{ accountId }])
  })
)

for (const joined of ['when the records are joined', 'when the current record is verified']) {
  it.live(`keeps the tags and runs of a post that both records hold ${joined}`, () =>
    Effect.gen(function* () {
      const { app, db, root, sourceOf, reconcile, rows } = yield* fixture()
      const path = join(root, 'stage.jpg')
      writeFileSync(path, 'stage')
      const stamp = stampOf(path)
      const collect = Effect.fnUntraced(function* (taskId, savedAt, found, tagged) {
        const people = tagged.map((handle, index) => ({ handle, native: `7${index}` }))
        const metadata = JSON.stringify({
          site: 'instagram',
          page: 'https://www.instagram.com/p/stage/',
          post: 'stage',
          nativePost: null,
          member: '1',
          ordinal: 1,
          expected: 1,
          publishedAt: 5,
          author: { handle: 'northline', native: '11' },
          caption: 'text',
          commentCount: null,
          hashtags: [],
          coauthors: [],
          fileTags: people,
          postTags: [],
          embedding: 'sidecar'
        })
        const members = [{ path, stamp: found, metadata }]
        yield* app.evidence.stage({ taskId, attemptId: taskId, createdAt: 1, members }, savedAt)
        const source = { ...sourceOf(path), post: 'stage', member: '1', taskId, savedAt }
        yield* app.evidence.ingest([{ source, stamp: found }])
      })
      const digest = createHash('sha256').update('stage').digest('hex')
      yield* collect('one', 1234, stamp, ['basalt'])
      yield* app.evidence.publish(yield* app.evidence.location(path), digest)
      yield* collect('two', 2345, beforeRestart(stamp), ['basalt', 'granite'])
      const count = (table) => db.number(`SELECT count(*) n FROM ${table}`)
      expect([yield* count('social_member'), yield* count('social_source')]).toEqual([2, 2])
      const tags = yield* count("social_tag WHERE scope='file'")

      if (joined.endsWith('joined')) {
        yield* reconcile(path)
      } else {
        yield* app.evidence.publish(yield* app.evidence.location(path), digest)
      }
      expect(yield* rows(path)).toHaveLength(1)
      expect([yield* count('social_member'), yield* count('social_source')]).toEqual([1, 2])
      expect(yield* count("social_tag WHERE scope='file'")).toBe(tags)
      expect(yield* count('pragma_foreign_key_check')).toBe(0)
    })
  )
}

it.live('can still undo a correction made on the older record', () =>
  Effect.gen(function* () {
    const { app, db, partyId, add, supersede, evidenceOf, reconcile } = yield* fixture()
    const path = yield* add('stage.jpg')
    const { id: accountId } = yield* db.one(TextId, 'SELECT id FROM account')
    const [{ id }] = yield* evidenceOf(path)
    const draft = { partyId, accountId, action: 'split', observationIds: [id] }
    yield* app.directory.apply(1, (yield* app.directory.preview(1, draft)).token)
    const { undoId } = yield* app.directory.get(partyId)
    yield* supersede(path)
    yield* reconcile(path)
    expect(yield* evidenceOf(path)).toEqual([{ id, state: 'supported', version: 2 }])
    const undo = yield* app.directory.preview(1, { partyId, action: 'undo', undoId })
    yield* app.directory.apply(1, undo.token)
    expect(yield* evidenceOf(path)).toEqual([{ id, state: 'supported', version: 3 }])
    expect(yield* db.number('SELECT count(*) n FROM account')).toBe(1)
  })
)

it.live('keeps an unverified file hidden after its records are joined', () =>
  Effect.gen(function* () {
    const { db, save, supersede, reconcile, rows, gallery } = yield* fixture()
    const path = yield* save('stage.jpg')
    const { older } = yield* supersede(path)
    yield* db.exec('INSERT INTO quarantine VALUES(?)', older.itemId)
    yield* reconcile(path)
    expect(yield* rows(path)).toMatchObject([{ itemId: older.itemId, sha: null, current: 1 }])
    expect(yield* gallery()).toEqual([])
  })
)

it.live('keeps a link made by hand when the linked record is joined to another', () =>
  Effect.gen(function* () {
    const { app, save, supersede, reconcile, rows, link } = yield* fixture()
    const path = yield* save('stage.jpg')
    const linked = yield* link(path)
    const { older } = yield* supersede(path)
    expect(yield* linked()).toEqual([])
    const digest = createHash('sha256').update('stage.jpg').digest('hex')
    yield* app.evidence.publish(yield* app.evidence.location(path), digest)
    const [verified] = yield* rows(path)
    expect(verified.itemId).not.toBe(older.itemId)
    yield* reconcile(path)
    expect(yield* rows(path)).toEqual([{ ...verified, stamp: older.stamp }])
    expect(yield* linked()).toEqual([verified.itemId])
  })
)

for (const forgotten of [false, true]) {
  it.live(
    `links a judged file ahead of the scan after a restart${forgotten ? ' when content was forgotten' : ''}`,
    () =>
      Effect.gen(function* () {
        const { app, hashed, add, rows, restart, identity, gallery, link } = yield* fixture()
        const path = yield* add('stage.jpg')
        if (forgotten) {
          const [{ itemId }] = yield* rows(yield* add('other.jpg'))
          const { token } = yield* app.library.previewForget(1, yield* identity(itemId))
          yield* app.recovery.forget(1, token)
        }
        const saved = yield* restart(path)
        const linked = yield* link(path)
        expect(yield* rows(path)).toEqual([saved])
        expect(yield* gallery()).toEqual([{ id: saved.itemId, verdict: 'appears' }])
        expect(yield* linked()).toEqual([saved.itemId])
        expect(hashed).toEqual([])
      })
  )
}

it.live('never joins records with different verified bytes', () =>
  Effect.gen(function* () {
    const { db, add, supersede, reconcile, rows, gallery } = yield* fixture()
    const path = yield* add('stage.jpg')
    const { current, older } = yield* supersede(path)
    yield* db.exec('UPDATE content SET sha=? WHERE id=?', 'f'.repeat(64), current.itemId)
    yield* reconcile(path)
    expect(yield* rows(path)).toMatchObject([
      { id: older.id, itemId: older.itemId, sha: older.sha, current: 1 },
      { id: current.id, itemId: current.itemId, sha: 'f'.repeat(64), current: 0 }
    ])
    expect(yield* gallery()).toEqual([{ id: older.itemId, verdict: 'appears' }])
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

it.live(
  'scans finished downloads after a restart without reading or replacing their files',
  () =>
    Effect.gen(function* () {
      const { db, hashed, add, rows, restart, gallery, scan } = yield* fixture()
      // More than one page of files, so the second page has to be followed as well.
      const saved = []
      for (let index = 0; index < 50; index++) {
        const path = yield* add(`post-${index}.jpg`)
        saved.push({ path, row: yield* restart(path) })
      }
      const tasks = saved.map(({ path }) => finished(path))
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
    }),
  60_000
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
