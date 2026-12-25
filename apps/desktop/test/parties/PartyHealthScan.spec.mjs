import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as TestClock from 'effect/testing/TestClock'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { probePhysicalFile } from '../../src/main/lib/parties/PartyFilesNode.js'
import { recoveryCandidates } from '../../src/main/lib/parties/PartyHealth.js'
import { healthScan } from '../../src/main/lib/parties/PartyHealthScan.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

const scope = { partyId: 'p', accountId: 'a', mappedId: 'm', listing: 'posts' }
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'party-health-scan-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const seen = []
  const state = { result: { state: 'present', stamp: 'original' } }
  const files = {
    probe: (path) =>
      Effect.sync(() => {
        seen.push(path)
        return state.result
      }),
    close: Effect.void
  }
  const db = yield* storage.open
  const app = makePartyServices({ db, storage, files, liveTask: () => false })
  yield* db.write(
    Effect.gen(function* () {
      yield* db.exec("INSERT INTO party VALUES('p','Party','person','request')")
      yield* db.exec("INSERT INTO account(id,site,handle,url) VALUES('a','instagram','name','url')")
      yield* db.exec("INSERT INTO claim VALUES('a','p')")
      yield* db.exec(
        "INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES('m','a','posts','post','url',18)"
      )
      for (let index = 10; index < 29; index++) {
        const id = String(index)
        yield* db.exec("INSERT INTO content(id,kind,sha) VALUES(?,'image',?)", id, id)
        yield* db.exec(
          "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,'original',123)",
          id,
          id,
          id
        )
        yield* db.exec(
          `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
        VALUES(?,?,'a','a','posts','post',?,'task','report',?)`,
          id,
          id,
          id,
          index === 28 ? 'dismissed' : 'supported'
        )
      }
      yield* db.advance()
    })
  )
  return { app, job: healthScan(app), seen, state, root, storage, files }
})

it.effect('checkpoints scoped batches and continues from the last committed occurrence', () =>
  Effect.gen(function* () {
    const { job, seen } = yield* fixture()
    expect((yield* job.status).phase).toBe('idle')
    expect(yield* job.command({ ...scope, action: 'start' })).toMatchObject({
      phase: 'running',
      checked: 0,
      total: 18,
      scope
    })
    const fiber = yield* Effect.forkChild(job.run)
    yield* TestClock.adjust(9)
    yield* Fiber.interrupt(fiber)
    expect(yield* job.command({ action: 'pause' })).toMatchObject({ phase: 'paused', checked: 16 })
    expect(seen).toHaveLength(16)
    yield* job.command({ action: 'resume' })
    const resumed = yield* Effect.forkChild(job.run)
    yield* TestClock.adjust(20)
    yield* Fiber.join(resumed)
    expect(yield* job.status).toMatchObject({ phase: 'complete', checked: 18, total: 18, scope })
    expect(seen).toEqual(Array.from({ length: 18 }, (_, i) => String(i + 10)))
    for (const field of Object.keys(scope)) {
      expect(yield* job.command({ ...scope, [field]: 'other', action: 'start' })).toMatchObject({
        phase: 'complete',
        total: 0
      })
    }
  })
)

it.live(
  'distinguishes inaccessible, changed and missing files and clears overrides on confirmation',
  () =>
    Effect.gen(function* () {
      const { app, job, seen, state } = yield* fixture()
      const check = Effect.fnUntraced(function* (result) {
        state.result = result
        yield* job.command({ ...scope, itemId: '10', action: 'start' })
        yield* job.run
        expect((yield* job.status).checked).toBe(1)
        expect(seen.pop()).toBe('10')
      })
      const count = app.db.number('SELECT count(*) n FROM health_probe')
      yield* check({ state: 'unavailable' })
      expect(yield* count).toBe(1)
      expect((yield* app.evidence.current('10')).available).toBe(1)
      yield* check({ state: 'present', stamp: 'edited' })
      expect(
        yield* app.db.number("SELECT count(*) n FROM health_probe WHERE state='changed'")
      ).toBe(1)
      yield* check({ state: 'missing' })
      expect(yield* count).toBe(0)
      expect(yield* app.evidence.missingTasks(scope)).toEqual([{ id: 'task', saved: 123 }])
      state.result = { state: 'unavailable' }
      yield* Effect.flip(app.media.reconcile(yield* app.evidence.current('10')))
      expect(yield* app.evidence.missingTasks(scope)).toEqual([])
      yield* check({ state: 'present', stamp: 'original' })
      expect(yield* count).toBe(0)
      expect((yield* app.evidence.current('10')).available).toBe(1)
      yield* check({ state: 'unavailable' })
      yield* app.db.exec("DELETE FROM content WHERE id='10'")
      expect(yield* count).toBe(0)
      expect((yield* job.status).phase).toBe('idle')
    })
)

it.live(
  'reopens interrupted work paused, resumes explicitly and invalidates recovery previews on restore',
  () =>
    Effect.gen(function* () {
      const { job, root, storage, files } = yield* fixture()
      yield* job.command({ ...scope, action: 'start' })
      storage.close()
      const host = makePartyHost({
        userData: root,
        storage,
        files,
        observeReports: () => () => {},
        queue: { get: () => undefined },
        previewDownload: () => Effect.succeed('eligible'),
        recoverDownload: () => Effect.die('unexpected recovery admission')
      })
      yield* Effect.addFinalizer(() => host.stop)
      expect((yield* host.health({})).scan).toMatchObject({
        phase: 'paused',
        checked: 0,
        total: 18,
        scope
      })
      expect((yield* host.scanHealth({ action: 'resume' })).phase).toBe('running')
      expect((yield* host.scanHealth({ action: 'pause' })).phase).toBe('paused')
      expect((yield* host.scanHealth({ action: 'resume' })).phase).toBe('running')
      for (let i = 0; i < 100; i++) {
        if ((yield* host.health({})).scan.phase === 'complete') {
          break
        }
        yield* Effect.sleep(10)
      }
      expect((yield* host.health({})).scan).toMatchObject({ phase: 'complete', checked: 18 })
      const { token } = yield* host.previewRecovery(scope, 1)
      yield* host.recovery('backup')
      yield* host.recovery('restore')
      expect((yield* Effect.flip(host.applyRecovery({ token }, 1))).code).toBe('stalePreview')
      expect((yield* host.health({})).scan).toMatchObject({ phase: 'complete', checked: 18 })
    })
)

it.effect(
  'upgrades an existing v8 store without losing observations or inventing probe outcomes',
  () =>
    Effect.gen(function* () {
      const { app, storage } = yield* fixture()
      yield* app.db.exec('DROP VIEW party_graph')
      yield* app.db.exec('ALTER TABLE account DROP COLUMN standing')
      yield* app.db.exec('DROP TABLE download_item')
      yield* app.db.exec('DROP TABLE download_batch')
      yield* app.db.exec('ALTER TABLE mapped_post DROP COLUMN media')
      yield* app.db.exec('DROP TRIGGER health_forget')
      yield* app.db.exec('DROP TABLE health_probe')
      yield* app.db.exec('DROP TABLE health_scan')
      yield* app.db.exec('DROP TABLE account_picture')
      yield* app.db.exec('DROP TABLE party_portrait_removed')
      yield* app.db.exec('DROP TABLE party_item')
      yield* app.db.exec('DROP TABLE party_link')
      yield* app.db.exec('PRAGMA user_version=8')
      storage.close()
      const db = yield* storage.open
      expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(15)
      expect(yield* db.number('SELECT count(*) n FROM observation')).toBe(19)
      expect(yield* db.number('SELECT count(*) n FROM health_probe')).toBe(0)
      expect(yield* db.number('SELECT count(*) n FROM health_scan')).toBe(0)
      yield* db.validate()
    })
)

it.live('finds a removed folder while retaining its judgments, owner and one gallery receipt', () =>
  Effect.gen(function* () {
    const { app, job, root, files } = yield* fixture()
    const folder = join(root, 'album')
    mkdirSync(folder)
    yield* app.db.exec("INSERT INTO appearance VALUES('p','10','appears')")
    for (let index = 10; index < 28; index++) {
      const file = join(folder, `${index}.jpg`)
      writeFileSync(file, String(index))
      yield* app.db.exec('UPDATE occurrence SET path=? WHERE id=?', file, String(index))
    }
    files.probe = (path) => Effect.promise(() => probePhysicalFile(path, undefined, root))
    rmSync(folder, { recursive: true })
    yield* job.command({ ...scope, action: 'start' })
    yield* job.run
    expect((yield* job.status).checked).toBe(18)
    expect(yield* app.db.number('SELECT count(*) n FROM occurrence WHERE available=0')).toBe(18)
    expect(
      yield* app.db.number(
        "SELECT count(*) n FROM appearance WHERE party_id='p' AND item_id='10' AND verdict='appears'"
      )
    ).toBe(1)
    expect(yield* recoveryCandidates(app, scope)).toEqual([{ id: 'task', saved: 123 }])
  })
)
