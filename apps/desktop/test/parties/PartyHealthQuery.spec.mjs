import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { readHealth, recoveryCandidates } from '../../src/main/lib/parties/PartyHealth.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

const scan = { phase: 'paused', checked: 2, total: 4, updatedAt: 1, scope: {} }
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-health-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  const app = makePartyServices({ db, storage, files: {}, liveTask: () => false })
  yield* db.exec(
    "INSERT INTO party VALUES('p','Rei','person','first'),('q','Sol','person','second')"
  )
  yield* db.exec(`INSERT INTO account(id,site,handle,url) VALUES
    ('a','instagram','rei',''),('b','x','sol',''),('c','x','empty','')`)
  yield* db.exec("INSERT INTO claim VALUES('a','p'),('b','q'),('c','p')")
  const post = (id, expected = 1, account = 'a', listing = 'posts') =>
    db.exec(
      "INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES(?,?,?,?,'',?)",
      id,
      account,
      listing,
      id,
      expected
    )
  const file = Effect.fnUntraced(function* (id, mapped, available, task = id, member = id) {
    yield* db.exec("INSERT INTO content(id,kind) VALUES(?,'image')", id)
    yield* db.exec(
      "INSERT INTO occurrence(id,item_id,path,stamp,saved,available) VALUES(?,?,?,'stamp',10,?)",
      id,
      id,
      `/private/${id}.jpg`,
      available
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT ?,?,observed_id,observed_id,listing,post,?,?,'download','supported' FROM mapped_post WHERE id=?`,
      id,
      id,
      member,
      task,
      mapped
    )
  })
  return {
    db,
    post,
    file,
    read: (input = {}) => readHealth(app, input, scan),
    candidates: (scope = {}) => recoveryCandidates(app, scope)
  }
})

it.effect(
  'counts each source post once, pages after filtering and isolates probes from confirmed loss',
  Effect.fnUntraced(function* () {
    const { db, post, file, read, candidates } = yield* fixture()
    yield* post('never')
    yield* post('unknown', null)
    yield* post('gallery', 3)
    yield* post('lost', 1, 'b', 'tagged')
    for (const key of ['changed', 'offline', 'ok']) {
      yield* post(key)
    }
    yield* file('one', 'gallery', 1)
    yield* file('two', 'gallery', 0, 'batch')
    yield* file('three', 'gallery', 0, 'batch')
    yield* file('lost', 'lost', 0)
    yield* file('offline', 'offline', 0)
    yield* file('changed', 'changed', 1)
    yield* file('ok', 'ok', 1)
    yield* file('unknown', 'unknown', 1)
    yield* db.exec("INSERT INTO health_probe VALUES('offline','unavailable'),('changed','changed')")
    yield* db.exec("INSERT INTO promoted_member VALUES('batch',1,12,'two'),('batch',1,12,'three')")
    yield* db.advance()
    const report = yield* read()
    expect(report.counts).toEqual({
      present: 1,
      missing: 1,
      partial: 1,
      never: 1,
      unavailable: 1,
      unknown: 1,
      changed: 1
    })
    expect(report.total).toBe(7)
    expect(report.scan).toEqual(scan)
    expect(report.sources).toHaveLength(3)
    expect(report.sources.find((s) => s.accountId === 'c')).toMatchObject({
      listing: '',
      counts: { never: 0 }
    })
    const partial = yield* read({ state: 'partial' })
    expect(partial.counts).toEqual(report.counts)
    expect(partial.total).toBe(1)
    expect(partial.rows[0]).toMatchObject({
      mappedId: 'gallery',
      expected: 3,
      saved: 1,
      missing: 2
    })
    expect(partial.rows[0].members).toEqual([
      { itemId: 'three', name: 'three.jpg' },
      { itemId: 'two', name: 'two.jpg' }
    ])
    expect((yield* read({ itemId: 'one' })).rows).toEqual(partial.rows)
    expect((yield* read({ state: 'partial', offset: 1 })).rows).toEqual([])
    expect(yield* candidates()).toEqual([
      { id: 'batch', saved: 12 },
      { id: 'lost', saved: 10 }
    ])
    for (const scope of [
      { partyId: 'p' },
      { accountId: 'a' },
      { listing: 'posts' },
      { mappedId: 'gallery' },
      { itemId: 'two' }
    ]) {
      expect(yield* candidates(scope)).toEqual([{ id: 'batch', saved: 12 }])
    }
    expect(yield* candidates({ itemId: 'one' })).toEqual([])
    expect(yield* candidates({ partyId: 'p', accountId: 'b' })).toEqual([])
    yield* db.exec('UPDATE library SET partial=1')
    expect((yield* read({ mappedId: 'never' })).rows[0].state).toBe('unknown')
  })
)

it.effect(
  'ignores withdrawn, superseded and quarantined files, surviving copies and duplicate member reports',
  Effect.fnUntraced(function* () {
    const { db, post, file, read, candidates } = yield* fixture()
    yield* post('album', 2)
    yield* file('gone', 'album', 0)
    yield* file('private', 'album', 0)
    yield* file('old', 'album', 0)
    yield* file('first', 'album', 0, 'retry', 'x')
    yield* file('second', 'album', 1, 'retry2', 'x')
    yield* file('third', 'album', 0)
    yield* db.exec("INSERT INTO mapped_member VALUES('album','gone',0),('album','x',1)")
    yield* db.exec("INSERT INTO quarantine VALUES('private')")
    yield* db.exec("UPDATE occurrence SET current=0 WHERE id='old'")
    yield* db.exec("INSERT INTO occurrence VALUES('copy','third','/elsewhere','stamp',15,1,1)")
    yield* db.advance()
    const { rows } = yield* read()
    expect(rows[0]).toMatchObject({ state: 'present', saved: 2, missing: 0 })
    expect(rows[0].members).toEqual([])
    expect(yield* candidates()).toEqual([])
    expect((yield* read({ itemId: 'private' })).total).toBe(0)
  })
)

it.effect(
  'bounds a deep page of a sparse map and preserves source counts',
  Effect.fnUntraced(function* () {
    const { db, read, candidates } = yield* fixture()
    yield* db.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<10000)
    INSERT INTO mapped_post(id,observed_id,listing,post,url,expected)
    SELECT printf('%05d',n),'a','posts',printf('%05d',n),'',1 FROM seq`)
    yield* db.advance()
    const report = yield* read({ partyId: 'p', offset: 9900, limit: 500 })
    expect(report.total).toBe(10_000)
    expect(report.rows).toHaveLength(100)
    expect(report.rows[0].mappedId).toBe('09901')
    expect(report.sources.find((s) => s.accountId === 'a').counts.never).toBe(10_000)
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec("INSERT INTO content(id,kind) SELECT id,'image' FROM mapped_post")
        yield* db.exec("INSERT INTO occurrence SELECT id,id,id,'stamp',10,0,1 FROM mapped_post")
        yield* db.exec(`INSERT INTO observation SELECT id,id,'a','a','posts',post,id,id,'download','supported',1
      FROM mapped_post`)
        yield* db.advance()
      })
    )
    expect(yield* candidates()).toHaveLength(10_000)
    const missing = yield* read({ state: 'missing' })
    expect(missing.total).toBe(10_000)
    expect(missing.rows).toHaveLength(50)
  })
)
