import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { candidates, currentCandidate } from '../../src/main/lib/parties/PartyDownloadCandidates.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import {
  loadPartySourceIndex,
  partySourceInventory
} from '../../src/main/lib/parties/PartySources.driver.js'

const scope = { partyIds: [], accountIds: [], listings: [], policy: 'all', media: 'all' }
const profile = { site: 'x', account: 'rei', url: 'https://x.com/rei' }
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'party-download-query-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  yield* db.exec(
    "INSERT INTO party VALUES('p','Rei','person','first'),('q','Sol','person','second')"
  )
  yield* db.exec(`INSERT INTO account(id,site,handle,url) VALUES
    ('a','x','rei','https://x.com/rei'),('b','x','sol','https://x.com/sol')`)
  yield* db.exec("INSERT INTO claim VALUES('a','p'),('b','q')")
  return { ...makePartyServices({ db, storage, files: {}, liveTask: () => false }), root }
})

it.effect(
  'migrates an existing v9 map without guessing media or creating work',
  Effect.fnUntraced(function* () {
    const { db } = yield* fixture()
    yield* db.exec(
      "INSERT INTO mapped_post(id,observed_id,listing,post,url) VALUES('m','a','posts','1','url')"
    )
    yield* db.exec('DROP VIEW party_graph')
    yield* db.exec('ALTER TABLE account DROP COLUMN standing')
    yield* db.exec('DROP TABLE download_item')
    yield* db.exec('DROP TABLE download_batch')
    yield* db.exec('ALTER TABLE mapped_post DROP COLUMN media')
    yield* db.exec('DROP TABLE account_picture')
    yield* db.exec('DROP TABLE party_portrait_removed')
    yield* db.exec('DROP TABLE party_item')
    yield* db.exec('DROP TABLE party_link')
    yield* db.exec('PRAGMA user_version=9')
    yield* db.initialize(false)
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(15)
    expect(
      yield* db.number("SELECT count(*) n FROM mapped_post WHERE id='m' AND media IS NULL")
    ).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM download_batch')).toBe(0)
    yield* db.validate()
  })
)

it.effect(
  'rebuilds the graph view of a v10 store so newer social hosts export their pages',
  Effect.fnUntraced(function* () {
    const { db } = yield* fixture()
    const graph =
      "SELECT count(*) n FROM sqlite_master WHERE name='party_graph' AND sql LIKE '%www.youtube.com%'"
    yield* db.exec('DROP VIEW party_graph')
    yield* db.exec('ALTER TABLE account DROP COLUMN standing')
    yield* db.exec('CREATE VIEW party_graph(node) AS SELECT NULL WHERE 0')
    yield* db.exec('DROP TABLE account_picture')
    yield* db.exec('DROP TABLE party_portrait_removed')
    yield* db.exec('DROP TABLE party_item')
    yield* db.exec('DROP TABLE party_link')
    yield* db.exec('PRAGMA user_version=10')
    expect(yield* db.number(graph)).toBe(0)
    yield* db.initialize(false)
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(15)
    expect(yield* db.number(graph)).toBe(1)
    yield* db.validate()
  })
)

it.effect(
  'rebuilds the graph view of a v13 store and keeps its hand-made links',
  Effect.fnUntraced(function* () {
    const { db } = yield* fixture()
    const graph =
      "SELECT count(*) n FROM sqlite_master WHERE name='party_graph' AND sql LIKE '%vk.com%'"
    yield* db.exec("INSERT INTO party_link VALUES('p','task',1,NULL)")
    yield* db.exec('DROP VIEW party_graph')
    yield* db.exec('ALTER TABLE account DROP COLUMN standing')
    yield* db.exec('CREATE VIEW party_graph(node) AS SELECT NULL WHERE 0')
    yield* db.exec('PRAGMA user_version=13')
    expect(yield* db.number(graph)).toBe(0)
    yield* db.initialize(false)
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(15)
    expect(yield* db.number(graph)).toBe(1)
    expect(yield* db.number("SELECT count(*) n FROM party_link WHERE task_id='task'")).toBe(1)
    yield* db.validate()
  })
)

it.effect(
  'retains media counts from a saved provider map without inferring sizes',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    mkdirSync(join(app.root, 'social-profiles'))
    writeFileSync(
      join(app.root, 'social-profiles', 'rei.json'),
      JSON.stringify({
        platform: 'x',
        profileUrl: profile.url,
        owner: 'rei',
        updatedAt: 1,
        categories: {
          media: {
            state: 'complete',
            items: [
              [1, 0],
              [0, 2],
              [1, 1],
              [0, 0]
            ].map(([images, videos], i) => ({
              id: String(i + 1),
              url: `${profile.url}/status/${i + 1}`,
              author: 'rei',
              images,
              videos
            }))
          }
        }
      })
    )
    const index = yield* loadPartySourceIndex({ userData: app.root })
    const inventory = partySourceInventory({ index })
    yield* app.evidence.importInventory(inventory.profiles, inventory.posts)
    const rows = yield* candidates(app, scope)
    expect(rows.map((row) => row.media).sort()).toEqual(['image', 'mixed', 'unknown', 'video'])
    expect(rows.every((row) => row.bytes === null)).toBe(true)
  })
)

it.effect(
  'intersects owner, account and listing while retaining post identity across overlaps',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const post = {
      profile,
      listing: 'posts',
      post: '1',
      url: 'https://x.com/rei/status/1',
      expected: 2,
      media: 'mixed'
    }
    yield* app.evidence.importInventory(
      [],
      [
        post,
        { ...post, listing: 'media' },
        { ...post, profile: { site: 'x', account: 'sol', url: 'https://x.com/sol' } }
      ]
    )
    const all = yield* candidates(app, scope)
    expect(all).toHaveLength(3)
    expect(all.every((row) => row.key === all[0].key)).toBe(true)
    const selected = { ...scope, partyIds: ['p'], accountIds: ['a', 'b'], listings: ['posts'] }
    const rows = yield* candidates(app, selected)
    expect(rows).toMatchObject([{ kind: 'new', profile: profile.url, media: 'mixed', bytes: null }])
    expect(yield* currentCandidate(app, rows[0])).toBe(true)
    yield* app.evidence.importInventory([], [{ ...post, media: 'video' }])
    expect(yield* currentCandidate(app, rows[0])).toBe(false)
    expect(yield* candidates(app, { ...selected, accountIds: ['b'] })).toEqual([])
    yield* app.db.exec('UPDATE library SET partial=1')
    expect(yield* candidates(app, selected)).toMatchObject([{ kind: 'unavailable' }])
  })
)

it.effect(
  'keeps distinct browser media groups while collapsing overlapping listings',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const browser = { site: 'fansly', account: 'atlas', url: 'https://fansly.com/atlas' }
    yield* app.db.exec(
      "INSERT INTO account(id,site,handle,url) VALUES('f','fansly','atlas',?)",
      browser.url
    )
    yield* app.db.exec("INSERT INTO claim VALUES('f','p')")
    const post = {
      profile: browser,
      listing: 'photos',
      post: '1',
      url: 'https://fansly.com/post/1',
      expected: 1,
      media: 'image'
    }
    yield* app.evidence.importInventory(
      [],
      [
        post,
        { ...post, listing: 'purchased:1:all:photos' },
        { ...post, listing: 'videos', media: 'video' }
      ]
    )
    const rows = yield* candidates(app, scope)
    expect(rows).toHaveLength(3)
    expect(rows[0].key).toBe(rows[1].key)
    expect(rows[0].key).not.toBe(rows[2].key)
  })
)

it.effect(
  'groups confirmed missing members by receipt and rechecks restored copies and probe failures',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { db } = app
    yield* db.exec(
      "INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES('m','a','posts','1','url',5)"
    )
    for (const id of ['a', 'b', 'c', 'd']) {
      yield* db.exec("INSERT INTO content(id,kind) VALUES(?,'image')", id)
      yield* db.exec(
        "INSERT INTO occurrence(id,item_id,path,stamp,saved,available) VALUES(?,?,?,'1:2:3:123:4:5',10,?)",
        id,
        id,
        id,
        Number(id === 'd')
      )
      yield* db.exec(
        `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      VALUES(?,?,'a','a','posts','1',?,?,'download','supported')`,
        id,
        id,
        id,
        id === 'b' ? 'a' : id
      )
    }
    yield* db.exec("INSERT INTO promoted_member VALUES('a',1,12,'a'),('a',1,12,'b')")
    yield* db.advance()
    const rows = yield* candidates(app, scope)
    expect(rows).toMatchObject([
      { kind: 'missing', partial: true, receipt: 'a', saved: 12, bytes: 246, media: 'image' },
      { kind: 'missing', partial: true, receipt: 'c', saved: 10, bytes: 123 }
    ])
    expect(rows[0].key).not.toBe(rows[1].key)
    expect(yield* currentCandidate(app, rows[0])).toBe(true)
    yield* db.exec(
      "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('copy','c','copy','stamp',12)"
    )
    expect(yield* currentCandidate(app, rows[1])).toBe(false)
    yield* db.exec("INSERT INTO health_probe VALUES('a','unavailable')")
    expect(yield* candidates(app, scope)).toMatchObject([{ kind: 'unavailable', receipt: null }])
    yield* db.exec('DELETE FROM health_probe')
    yield* db.exec('UPDATE occurrence SET available=1')
    expect(yield* candidates(app, scope)).toMatchObject([
      { kind: 'partial', partial: true, receipt: null }
    ])
    yield* db.exec('UPDATE mapped_post SET expected=4')
    expect(yield* candidates(app, scope)).toMatchObject([{ kind: 'excluded' }])
  })
)

it.effect(
  'reads 50,000 mapped posts and rechecks the last admission',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    yield* app.db.exec(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<50000)
    INSERT INTO mapped_post(id,observed_id,listing,post,url,expected)
    SELECT printf('%05d',i),'a','posts',i,'https://x.com/rei/status/'||i,1 FROM seq`)
    yield* app.db.exec(
      "INSERT INTO content(id,kind) SELECT id,'image' FROM mapped_post WHERE id BETWEEN '10000' AND '19999'"
    )
    yield* app.db.exec(`INSERT INTO occurrence(id,item_id,path,stamp,saved,available)
    SELECT id,id,id,'legacy',4,CAST(id AS INTEGER)%2 FROM content`)
    yield* app.db.exec(`INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
    SELECT id,id,'a','a','posts',id,id,id,'download','supported' FROM occurrence`)
    yield* app.db.advance()
    const rows = yield* candidates(app, scope)
    expect(rows).toHaveLength(50_000)
    expect(rows.filter((row) => row.kind === 'excluded')).toHaveLength(5000)
    expect(rows.filter((row) => row.kind === 'missing')).toHaveLength(5000)
    expect(rows.at(-1)).toMatchObject({ post: '50000', kind: 'new' })
    expect(yield* currentCandidate(app, rows.at(-1))).toBe(true)
    const calls = []
    const batches = makeDownloadBatches({
      prepare: () =>
        Effect.succeed({
          state: 'eligible',
          target: { path: '/test', volume: 'fixture', free: 1_000_000 }
        }),
      admit: (_, item) =>
        Effect.sync(() => {
          calls.push(item.key)
          return 'queued'
        }),
      status: () => 'queued'
    })
    const plan = yield* batches.preview(app, scope, 1)
    expect(plan).toMatchObject({ eligible: 45_000, excluded: 5000 })
    expect(calls).toHaveLength(0)
    const batch = yield* batches.start(app, plan, 1)
    expect(batch.pending).toBe(45_000)
    yield* batches.step(app)
    expect(calls).toHaveLength(4)
    yield* batches.interrupt(app)
    expect(yield* batches.list(app, {})).toMatchObject([
      { phase: 'paused', active: 4, pending: 44_996 }
    ])
    expect(yield* batches.control(app, { id: batch.id, action: 'cancel' })).toMatchObject({
      skipped: 44_996,
      active: 4
    })
  }),
  30_000
)
