import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { candidates } from '../../src/main/lib/parties/PartyDownloadCandidates.js'
import { fifteenthSchema } from '../../src/main/lib/parties/PartySchema.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import * as M from '../../src/shared/Parties.model.js'

const instagram = {
  site: 'instagram',
  account: 'northline',
  url: 'https://www.instagram.com/northline/'
}
const x = { site: 'x', account: 'northline', url: 'https://x.com/northline' }
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const change = Effect.fnUntraced(function* (services, draft) {
  const preview = yield* services.directory.preview(1, draft)
  expect(preview.token).toBeTypeOf('string')
  const first = yield* services.directory.apply(1, preview.token)
  expect(yield* services.directory.apply(1, preview.token)).toEqual(first)
  return first
})
const identity = (partyId, tile) => ({ partyId, itemId: tile.id, version: tile.version })
const checkFailure = Effect.fnUntraced(function* (action, code) {
  const failure = yield* Effect.flip(action)
  expect(failure.code).toBe(code)
})
const fixture = Effect.fnUntraced(function* (probe) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-store-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const stamp = (path) => (existsSync(path) ? hash(readFileSync(path)) : null)
  const files = {
    inspect: (path) => Effect.sync(() => stamp(path)),
    ...(probe === undefined ? {} : { probe }),
    verify: (path) => Effect.sync(() => stamp(path))
  }
  const taskPaths = {}
  const open = Effect.fnUntraced(function* () {
    const db = yield* storage.open
    return makePartyServices({ db, storage, files, liveTask: (id, path) => taskPaths[id] === path })
  })
  const app = yield* open()
  const { directory, evidence } = app
  const create = (name) =>
    directory.create({
      name,
      kind: name === 'Northline' ? 'collective' : 'person',
      requestId: name
    })
  const { id: band } = yield* create('Northline')
  const { id: rei } = yield* create('Rei')
  const { id: sol } = yield* create('Sol')
  const paths = {
    A: 'stage-1.jpg',
    B: 'stage-2.jpg',
    copy: 'recap.jpg',
    C: 'soundcheck.mp4',
    Z: 'unrelated.png'
  }
  const versions = {}
  for (const [id, file] of Object.entries(paths)) {
    paths[id] = join(root, file)
    writeFileSync(paths[id], id === 'copy' ? 'A' : id)
    versions[id] = stamp(paths[id])
  }
  const posts = [
    ['stage', instagram, 2],
    ['recap', x, 1],
    ['soundcheck', instagram, 1],
    ['after', x, 1]
  ].map(([post, profile, expected]) => ({
    profile,
    post,
    listing: 'posts',
    url: profile.url,
    expected
  }))
  const observations = [
    ['A', 0],
    ['B', 0],
    ['copy', 1],
    ['C', 2]
  ].map(([id, index]) => ({
    source: {
      ...posts[index],
      path: paths[id],
      reason: 'report',
      taskId: posts[index].post,
      member: id,
      savedAt: 1234,
      uncertain: false
    },
    stamp: versions[id]
  }))
  Object.assign(taskPaths, { stage: paths.A, recap: paths.copy, soundcheck: paths.C })
  yield* evidence.importInventory([instagram, x], posts)
  yield* change(app, { partyId: band, action: 'link', urls: [instagram.url, x.url] })
  yield* evidence.ingest(observations)
  yield* evidence.ingest([...observations].reverse())
  const provisional = yield* app.library.gallery(1, { partyId: band }, 'library')
  expect(provisional.total).toBe(4)
  for (const entry of observations) {
    const file = yield* evidence.location(entry.source.path)
    yield* app.media.verifyLocation(file, false)
  }
  const ids = {}
  for (const name of ['A', 'B', 'copy', 'C']) {
    const row = yield* evidence.location(paths[name])
    ids[name] = row.itemId
  }
  const profiles = yield* directory.profiles(1, { partyId: band })
  const igId = profiles.rows.find((row) => row.site === 'instagram').accountId
  const xId = profiles.rows.find((row) => row.site === 'x').accountId
  const answer = Effect.fnUntraced(function* (
    name,
    targetId,
    verdict = 'appears',
    expected = 'unjudged',
    expectedVersion = 0
  ) {
    const tile = yield* app.library.tile(band, ids[name])
    yield* app.media.judge({
      ...identity(band, tile),
      targetId,
      verdict,
      expected,
      expectedVersion
    })
  })
  const clearHistory = Effect.fnUntraced(function* () {
    for (const id of Object.keys(taskPaths)) {
      yield* evidence.removeTask(id)
      delete taskPaths[id]
    }
  })
  return {
    app,
    storage,
    open,
    paths,
    observations,
    posts,
    root,
    ids,
    igId,
    xId,
    band,
    rei,
    sol,
    answer,
    clearHistory,
    stamp
  }
})
const verifyGallery = Effect.fnUntraced(function* (app, partyId, ids, all, confirmed, hidden) {
  const check = Effect.fnUntraced(function* (filters, expected) {
    const request = { partyId, ...filters }
    const page = yield* app.library.gallery(1, request, 'library')
    expect(S.is(M.page(M.Tile))(page)).toBe(true)
    expect(page.rows.map((tile) => tile.id).sort()).toEqual(
      [...expected].map((id) => ids[id]).sort()
    )
    expect(page.total).toBe(expected.length)
  })
  for (const rebuild of [false, true]) {
    if (rebuild) {
      yield* app.db.write(
        Effect.gen(function* () {
          yield* app.db.exec('DELETE FROM gallery')
          yield* app.db.exec('INSERT OR IGNORE INTO dirty SELECT id FROM content')
          yield* app.db.reindex()
        })
      )
    }
    yield* check({}, all)
    yield* check({ confirmed: true }, confirmed)
    yield* check({ hideAbsent: true }, hidden)
    expect(yield* app.directory.get(partyId)).toMatchObject({
      items: all.length,
      confirmed: confirmed.length
    })
  }
})

// Independent fixtures and expectations transcribed from examples/membership.sql.
const membershipCases = [
  [1, 'Combined library', 'band', 'ABC', '', 'ABC'],
  [2, 'No inherited appearances', 'rei', '', '', ''],
  [3, 'Two people in one photo', 'rei', 'A', 'A', 'A'],
  [4, 'Same photo, other person', 'sol', 'A', 'A', 'A'],
  [5, 'Source plus appearance', 'band', 'ABC', 'A', 'ABC'],
  [6, 'Absent on own account', 'band', 'ABC', '', 'AC'],
  [7, 'Both accounts unlinked', 'band', 'A', 'A', 'A'],
  [8, 'New owner of Instagram', 'rei', 'ABC', '', 'ABC'],
  [9, 'Only one copy available', 'rei', 'A', 'A', 'A'],
  [10, 'Neither copy available', 'rei', '', '', ''],
  [11, 'Exclude from Northline', 'band', 'BC', '', 'BC'],
  [12, 'Rei still sees it', 'rei', 'A', 'A', 'A'],
  [13, 'Forget A everywhere', 'band', 'BC', '', 'BC'],
  [14, 'After forget, Rei', 'rei', '', '', ''],
  [15, 'X alone remains linked', 'band', 'A', '', 'A'],
  [16, 'Whole video confirmed', 'sol', 'C', 'C', 'C'],
  [17, 'History cleared', 'band', 'ABC', 'A', 'ABC'],
  [18, 'Rescan after forget', 'band', 'BC', '', 'BC'],
  [19, 'Ignore entry cleared', 'band', 'ABC', '', 'ABC'],
  [20, 'Different bytes at path', 'band', 'BCD', '', 'BCD']
]

for (const [number, scenario, party, all, confirmed, hidden] of membershipCases) {
  it.effect(`T1 ${number} ${scenario}`, () =>
    Effect.gen(function* () {
      const data = yield* fixture()
      const {
        app,
        open,
        storage,
        answer,
        band,
        rei,
        sol,
        paths,
        ids,
        igId,
        xId,
        observations,
        stamp
      } = data
      expect(ids.A).toBe(ids.copy)
      expect(yield* app.evidence.location(paths.Z)).toBeUndefined()

      if ([3, 4, 9, 10, 11, 12].includes(number)) {
        yield* answer('A', rei)
      }
      if ([3, 4].includes(number)) {
        yield* answer('A', sol)
      }
      if ([5, 7, 8, 11, 12, 17].includes(number)) {
        yield* answer('A', band)
      }
      if (number === 6) {
        yield* answer('B', band, 'absent')
      }
      if (number === 16) {
        yield* answer('C', sol)
      }
      if ([7, 15].includes(number)) {
        yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
      }
      if (number === 7) {
        yield* change(app, { partyId: band, action: 'unlink', accountId: xId })
      }
      if (number === 8) {
        yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
      }
      if ([9, 10].includes(number)) {
        const removed = number === 9 ? [paths.A] : [paths.A, paths.copy]
        for (const path of removed) {
          rmSync(path)
          expect(yield* app.media.reconcile(yield* app.evidence.location(path))).toBe(false)
        }
        if (number === 9) {
          const tile = yield* app.library.tile(rei, ids.A)
          expect(tile).toMatchObject({ path: paths.copy, copies: 1, sourceCount: 2 })
          expect(tile.sources.map(({ site }) => site).sort()).toEqual(['instagram', 'x'])
        }
      }
      if ([11, 12].includes(number)) {
        const tile = yield* app.library.tile(band, ids.A)
        yield* app.media.exclude({ ...identity(band, tile), excluded: true })
      }
      if (number === 17) {
        yield* data.clearHistory()
        storage.close()
        yield* verifyGallery(yield* open(), band, ids, all, confirmed, hidden)
        return
      }
      if ([13, 14, 18, 19, 20].includes(number)) {
        const tile = yield* app.library.tile(band, ids.A)
        const preview = yield* app.library.previewForget(1, identity(band, tile))
        yield* app.recovery.forget(1, preview.token)
        expect(readFileSync(paths.copy, 'utf8')).toBe('A')
        if (number === 19) {
          const ignores = yield* app.recovery.list(1, {})
          expect(ignores.total).toBe(1)
          yield* app.recovery.clear(1, { id: ignores.rows[0].id, revision: ignores.revision })
        }
        if (number === 20) {
          writeFileSync(paths.A, 'D')
        }
        if (number >= 18) {
          const replay = observations.map(({ source }) => {
            const digest = stamp(source.path)
            return { source, stamp: digest, digest }
          })
          yield* app.evidence.ingest(replay)
          yield* app.evidence.ingest([...replay].reverse())
        }
        const currentA = yield* app.evidence.location(paths.A)
        if ([19, 20].includes(number)) {
          expect(currentA.sha).toBe(hash(number === 19 ? 'A' : 'D'))
          expect(currentA.itemId).not.toBe(ids.A)
          ids[number === 19 ? 'A' : 'D'] = currentA.itemId
        } else {
          expect(currentA).toBeUndefined()
        }
        if (number === 20) {
          expect(yield* app.evidence.location(paths.copy)).toBeUndefined()
        }
      }
      yield* verifyGallery(app, data[party], ids, all, confirmed, hidden)
    })
  )
}

it.effect(
  'T2 rejects invalid pastes and conflicting claims while collapsing normalized duplicates',
  () =>
    Effect.gen(function* () {
      const { app, band, rei, igId, ids } = yield* fixture()
      const venue = yield* app.directory.create({
        name: 'The Venue',
        kind: 'organization',
        requestId: 'venue'
      })
      const urls = [
        'https://instagram.com/northline_live/',
        'https://www.instagram.com/Northline_Live/?ref=fixture'
      ]
      const preview = (partyId, urls) => app.directory.preview(1, { partyId, action: 'link', urls })
      const invalid = yield* preview(band, [
        urls[0],
        'bad paste',
        'https://instagram.com/p/Demo123/',
        'https://x.com/i'
      ])
      expect(invalid.rows.map(({ state }) => state)).toEqual([
        'unclaimed',
        'invalid',
        'invalid',
        'invalid'
      ])
      expect(invalid).toMatchObject({ token: null, changes: 0 })
      const conflict = yield* preview(rei, [urls[0], instagram.url])
      expect(conflict).toMatchObject({ token: null, changes: 0 })
      expect(conflict.rows[1]).toMatchObject({
        accountId: igId,
        state: 'claimed',
        owner: { id: band }
      })
      expect((yield* app.directory.get(rei)).accounts).toBe(0)
      const duplicate = yield* preview(band, urls)
      expect(duplicate.rows.map(({ state }) => state)).toEqual(['unclaimed', 'duplicate'])
      expect(duplicate).toMatchObject({ changes: 1, files: 0, posts: 0 })
      yield* app.directory.apply(1, duplicate.token)
      const profiles = yield* app.directory.profiles(1, { partyId: band })
      expect(profiles.total).toBe(3)
      const sameSite = profiles.rows.filter(({ site }) => site === 'instagram')
      expect(sameSite.map(({ account }) => account)).toEqual(['northline', 'northline_live'])
      expect(sameSite[1].accountId).not.toBe(igId)
      expect(sameSite[1].files).toBe(0)
      yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
      yield* verifyGallery(app, venue.id, ids, '', '', '')
    })
)

it.effect(
  'T2 keeps per-listing decisions across reversed scans and distinguishes an incomplete map',
  () =>
    Effect.gen(function* () {
      const { app, band, rei, ids, paths, posts, stamp } = yield* fixture()
      const listings = ['tagged', 'reels', 'stories'].map((listing) => ({
        ...posts[0],
        listing,
        expected: 2,
        author: 'rei'
      }))
      const weak = listings.map((post) => ({
        source: {
          ...post,
          path: paths.Z,
          taskId: 'ambiguous-stage',
          member: 'Z',
          savedAt: 1234,
          reason: 'author-url:task-output',
          uncertain: true
        },
        stamp: stamp(paths.Z),
        digest: stamp(paths.Z)
      }))
      yield* app.evidence.importInventory([instagram], listings)
      yield* app.evidence.ingest(weak)
      const review = (state = 'uncertain') => app.library.sources(1, { partyId: band, state })
      const candidates = yield* review()
      expect(candidates.total).toBe(3)
      expect(candidates.rows.map(({ listing }) => listing).sort()).toEqual([
        'reels',
        'stories',
        'tagged'
      ])
      for (const row of candidates.rows) {
        expect(row).toMatchObject({
          site: 'instagram',
          account: 'northline',
          post: 'stage',
          path: paths.Z,
          reason: 'author-url:task-output'
        })
      }
      const { itemId: zId } = yield* app.evidence.location(paths.Z)
      ids.Z = zId
      yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
      const map = () => app.library.mapped(1, { partyId: band })
      const initialMap = yield* map()
      expect(initialMap.total).toBe(7)
      expect(initialMap.rows.find(({ post }) => post === 'after')).toMatchObject({
        saved: 0,
        coverage: 'missing'
      })
      yield* app.evidence.refresh(1234, true)
      expect((yield* map()).rows.find(({ post }) => post === 'after')).toMatchObject({
        saved: 0,
        coverage: 'unknown'
      })
      const tagged = candidates.rows.find(({ listing }) => listing === 'tagged')
      const reels = candidates.rows.find(({ listing }) => listing === 'reels')
      const stories = candidates.rows.find(({ listing }) => listing === 'stories')
      const selection = ({ id, version }) => ({ id, version })
      const resolve = (action, row, partyId = band) =>
        app.library.resolveSources({
          partyId,
          action,
          rows: [selection(row)]
        })
      expect(yield* resolve('attach', tagged, rei)).toMatchObject({
        changed: [],
        skipped: [tagged.id],
        conflicted: []
      })
      expect(yield* resolve('attach', tagged)).toMatchObject({
        changed: [tagged.id],
        skipped: [],
        conflicted: []
      })
      expect(yield* resolve('dismiss', reels)).toMatchObject({
        changed: [reels.id],
        skipped: [],
        conflicted: []
      })
      // Without a state only the open question is listed. The answered ones need their own state.
      const listed = Effect.fnUntraced(function* (input) {
        const { rows } = yield* app.library.sources(1, { partyId: band, ...input })
        return rows.map(({ id }) => id)
      })
      expect(yield* listed({})).toEqual([stories.id])
      expect(yield* listed({ state: 'attached' })).toEqual([tagged.id])
      expect(yield* listed({ state: 'dismissed' })).toEqual([reels.id])
      const beforeReplay = yield* app.db.metadata
      for (const order of [[...weak].reverse(), weak]) {
        yield* app.evidence.importInventory([instagram], [...listings].reverse())
        yield* app.evidence.ingest(order)
        expect((yield* review()).rows).toEqual([stories])
        expect((yield* review('attached')).rows).toEqual([
          { ...tagged, state: 'attached', version: tagged.version + 1 }
        ])
        expect((yield* review('dismissed')).rows).toEqual([
          { ...reels, state: 'dismissed', version: reels.version + 1 }
        ])
        expect(yield* app.db.metadata).toEqual(beforeReplay)
      }
      expect(yield* resolve('reopen', reels)).toMatchObject({
        changed: [],
        skipped: [],
        conflicted: [reels.id]
      })
      const mapped = (yield* map()).rows
      expect(mapped.find(({ listing }) => listing === 'tagged')).toMatchObject({
        expected: 2,
        saved: 1,
        coverage: 'partial',
        author: 'rei'
      })
      expect(mapped.find(({ listing }) => listing === 'reels')).toMatchObject({
        expected: 2,
        saved: 0,
        coverage: 'unknown'
      })
      expect(yield* app.library.tile(band, zId)).toMatchObject({
        copies: 1,
        sourceCount: 1,
        sources: [{ site: 'instagram', account: 'northline', listing: 'tagged' }]
      })
      expect(yield* resolve('attach', stories)).toMatchObject({ changed: [stories.id] })
      const tile = yield* app.library.tile(band, zId)
      expect(tile).toMatchObject({ copies: 1, sourceCount: 2 })
      expect(tile.sources.map(({ listing }) => listing).sort()).toEqual(['stories', 'tagged'])
      yield* verifyGallery(app, band, ids, 'ABCZ', '', 'ABCZ')
      yield* verifyGallery(app, rei, ids, '', '', '')
    })
)

it.effect('T9 two clients racing to claim one account leave one current owner', () =>
  Effect.gen(function* () {
    const { app, rei, sol, band } = yield* fixture()
    const url = 'https://x.com/northline_old'
    const preview = (client, partyId) =>
      app.directory.preview(client, { partyId, action: 'link', urls: [url] })
    const left = yield* preview(1, rei)
    const right = yield* preview(2, sol)
    expect(left.token).toBeTypeOf('string')
    expect(right.token).toBeTypeOf('string')
    yield* checkFailure(app.directory.apply(2, left.token), 'stalePreview')
    const results = yield* Effect.all(
      [
        Effect.result(app.directory.apply(1, left.token)),
        Effect.result(app.directory.apply(2, right.token))
      ],
      { concurrency: 2 }
    )
    expect(results.filter(({ _tag }) => _tag === 'Success')).toHaveLength(1)
    expect(results.filter(({ _tag }) => _tag === 'Failure')).toEqual([
      expect.objectContaining({ failure: expect.objectContaining({ code: 'stalePreview' }) })
    ])
    const winner = results[0]._tag === 'Success' ? rei : sol
    const loser = winner === rei ? sol : rei
    expect((yield* app.directory.get(winner)).accounts).toBe(1)
    expect((yield* app.directory.get(loser)).accounts).toBe(0)
    expect((yield* app.directory.get(band)).accounts).toBe(2)
    const retry = yield* preview(3, loser)
    expect(retry).toMatchObject({
      changes: 0,
      token: null,
      rows: [{ state: 'claimed', owner: { id: winner } }]
    })
    expect(
      yield* app.db.number(
        'SELECT count(*) n FROM claim JOIN account ON account_id=account.id WHERE handle=?',
        'northline_old'
      )
    ).toBe(1)
  })
)

const originalObservations = (app) =>
  app.db.rows(
    S.Struct({
      id: S.String,
      occurrence_id: S.String,
      observed_id: S.String,
      listing: S.String,
      post: S.String,
      member: S.String,
      task_id: S.String,
      reason: S.String
    }),
    `SELECT id,occurrence_id,observed_id,listing,post,member,task_id,reason
   FROM observation ORDER BY id`
  )
const checkAccountItems = Effect.fnUntraced(function* (app, partyId, accountId, itemIds) {
  const page = yield* app.library.gallery(1, { partyId, accountId }, 'library')
  expect(page.total).toBe(itemIds.length)
  expect(page.rows.map(({ id }) => id).sort()).toEqual([...itemIds].sort())
})

it.effect('T9 previews distinguish unique gains, retained files and hidden exclusions', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId, ids, answer } = yield* fixture()
    yield* answer('B', band)
    yield* answer('A', rei)
    const draft = { partyId: rei, action: 'transfer', accountId: igId }
    const preview = yield* app.directory.preview(1, draft)
    expect(preview).toMatchObject({
      changes: 1,
      files: 3,
      gained: 2,
      existing: 1,
      lost: 1,
      retainedByAccount: 1,
      retainedByAppearance: 1
    })
    const tile = yield* app.library.tile(band, ids.C)
    yield* app.media.exclude({ ...identity(band, tile), excluded: true })
    yield* checkFailure(app.directory.apply(1, preview.token), 'stalePreview')
    const current = yield* app.directory.preview(1, draft)
    expect(current).toMatchObject({
      gained: 2,
      existing: 1,
      lost: 0,
      retainedByAccount: 1,
      retainedByAppearance: 1
    })
    yield* app.directory.apply(1, current.token)
    yield* verifyGallery(app, band, ids, 'AB', 'B', 'AB')
    yield* verifyGallery(app, rei, ids, 'ABC', 'A', 'ABC')
  })
)

it.effect(
  'T9 removing a temporary discovery expires a link preview without changing durable media',
  () =>
    Effect.gen(function* () {
      const { app, rei, observations, paths } = yield* fixture()
      const profile = { site: 'x', account: 'newmember', url: 'https://x.com/newmember' }
      const source = { ...observations[0].source, taskId: 'temporary', profile, path: paths.Z }
      yield* app.evidence.ingest([{ source, stamp: 'unlinked' }])
      const draft = { partyId: rei, action: 'link', urls: [profile.url] }
      const preview = yield* app.directory.preview(1, draft)
      expect(preview).toMatchObject({ files: 1, gained: 1, existing: 0 })
      yield* app.evidence.removeTask('temporary')
      yield* checkFailure(app.directory.apply(1, preview.token), 'stalePreview')
      const next = yield* app.directory.preview(1, draft)
      expect(next).toMatchObject({ files: 0, gained: 0 })
      yield* app.evidence.removeTask('temporary')
      yield* app.directory.apply(1, next.token)
      expect((yield* app.directory.get(rei)).items).toBe(0)
    })
)

it.effect(
  'T9 moving an account and unlinking the last source preserve the original answers and evidence',
  () =>
    Effect.gen(function* () {
      const { app, ids, answer, band, rei, sol, igId, xId } = yield* fixture()
      yield* answer('A', band)
      yield* answer('B', band, 'absent')
      yield* answer('B', sol)
      const before = yield* originalObservations(app)
      const transfer = { partyId: rei, action: 'transfer', accountId: igId }
      expect(yield* app.directory.preview(1, transfer)).toMatchObject({
        gained: 3,
        existing: 0,
        lost: 2,
        retainedByAccount: 0,
        retainedByAppearance: 1
      })
      yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
      const owner = yield* app.directory.resolve([instagram.url])
      expect(owner).toMatchObject([{ accountId: igId, owner: { id: rei }, state: 'claimed' }])
      yield* verifyGallery(app, rei, ids, 'ABC', '', 'ABC')
      yield* verifyGallery(app, band, ids, 'A', 'A', 'A')
      yield* change(app, { partyId: band, action: 'unlink', accountId: xId })
      expect((yield* app.directory.get(band)).accounts).toBe(0)
      expect(yield* app.directory.resolve([x.url])).toMatchObject([{ accountId: xId, owner: null }])
      yield* verifyGallery(app, band, ids, 'A', 'A', 'A')
      yield* verifyGallery(app, sol, ids, 'B', 'B', 'B')
      expect(
        (yield* app.library.gallery(1, { partyId: rei, verdict: 'unjudged' }, 'library')).total
      ).toBe(3)
      const absent = yield* app.library.details(1, {
        ...identity(rei, yield* app.library.tile(rei, ids.B)),
        section: 'parties'
      })
      expect(absent.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: band, verdict: 'absent', version: 1 }),
          expect.objectContaining({ id: sol, verdict: 'appears', version: 1 }),
          expect.objectContaining({ id: rei, verdict: 'unjudged', version: 0 })
        ])
      )
      expect(yield* originalObservations(app)).toEqual(before)
    })
)

it.effect('T9 undo previews the transfer even after a later unrelated profile link', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId } = yield* fixture()
    const later = 'https://www.instagram.com/northline_archive/'
    yield* change(app, { partyId: rei, action: 'transfer', accountId: igId })
    const { undoId } = yield* app.directory.get(rei)
    expect(undoId).toBeTypeOf('string')
    yield* change(app, { partyId: rei, action: 'link', urls: [later] })
    expect((yield* app.directory.get(rei)).undoId).toBe(undoId)
    const preview = yield* app.directory.preview(1, { partyId: rei, action: 'undo', undoId })
    expect(preview.rows).toMatchObject([
      { account: instagram.account, accountId: igId, owner: { id: rei } }
    ])
    yield* app.directory.apply(1, preview.token)
    expect(yield* app.directory.resolve([instagram.url, later])).toMatchObject([
      { accountId: igId, owner: { id: band } },
      { account: 'northline_archive', owner: { id: rei } }
    ])
  })
)

it.effect('T9 joining a renamed account retains its original locator and can be undone', () =>
  Effect.gen(function* () {
    const { app, answer, band, rei, igId, ids, paths, observations, stamp } = yield* fixture()
    const renamed = {
      ...instagram,
      account: 'northline_live',
      url: 'https://www.instagram.com/northline_live/'
    }
    yield* change(app, { partyId: band, action: 'link', urls: [renamed.url] })
    const [{ accountId: renamedId }] = yield* app.directory.resolve([renamed.url])
    const evidence = {
      source: { ...observations[1].source, profile: renamed, path: paths.Z, taskId: 'new-handle' },
      stamp: stamp(paths.Z),
      digest: stamp(paths.Z)
    }
    yield* app.evidence.ingest([evidence])
    ids.Z = (yield* app.evidence.location(paths.Z)).itemId
    yield* answer('Z', rei)
    const before = yield* originalObservations(app)
    yield* change(app, { partyId: band, action: 'join', accountId: igId, targetId: renamedId })
    const { accounts, undoId } = yield* app.directory.get(band)
    expect(accounts).toBe(2)
    expect(yield* app.directory.resolve([instagram.url, renamed.url])).toMatchObject([
      { account: instagram.account, accountId: renamedId, owner: { id: band } },
      { account: renamed.account, accountId: renamedId, owner: { id: band } }
    ])
    yield* checkAccountItems(app, band, renamedId, [ids.A, ids.B, ids.C, ids.Z])
    expect(yield* originalObservations(app)).toEqual(before)
    yield* change(app, { partyId: band, action: 'undo', undoId })
    expect((yield* app.directory.get(band)).accounts).toBe(3)
    yield* checkAccountItems(app, band, igId, [ids.A, ids.B, ids.C])
    yield* checkAccountItems(app, band, renamedId, [ids.Z])
    yield* verifyGallery(app, band, ids, 'ABCZ', '', 'ABCZ')
    yield* verifyGallery(app, rei, ids, 'Z', 'Z', 'Z')
    expect(yield* originalObservations(app)).toEqual(before)
  })
)

it.effect('T10 distinguishes unavailable files, unknown counts and partial mapped posts', () =>
  Effect.gen(function* () {
    const { app, band, igId, paths, posts, observations } = yield* fixture()
    const mapped = (missing = false) =>
      app.library.mapped(1, { partyId: band, accountId: igId, missing })
    expect((yield* mapped(true)).rows).toEqual([])
    const video = yield* app.evidence.location(paths.C)
    yield* app.evidence.replace(video, null)
    expect((yield* mapped(true)).rows).toMatchObject([
      { post: 'soundcheck', saved: 0, coverage: 'unavailable' }
    ])
    yield* app.evidence.refresh(1000, true)
    expect((yield* mapped(true)).rows[0].coverage).toBe('unavailable')
    yield* app.evidence.replace(video, video.stamp)
    expect((yield* mapped(true)).total).toBe(0)
    yield* app.evidence.importInventory([], [{ ...posts[0], expected: 3 }])
    yield* app.evidence.ingest([
      { ...observations[1], source: { ...observations[1].source, taskId: 'second-report' } }
    ])
    expect((yield* mapped(true)).rows).toMatchObject([
      { post: 'stage', saved: 2, expected: 3, coverage: 'partial' }
    ])
    const unknown = { ...posts[0], post: 'unknown', expected: null }
    yield* app.evidence.importInventory([], [posts[0], unknown])
    yield* app.evidence.ingest([
      { ...observations[1], source: { ...observations[1].source, ...unknown } }
    ])
    expect((yield* mapped(true)).rows).toMatchObject([
      { post: 'unknown', saved: 1, expected: null, coverage: 'unknown' }
    ])
    const all = yield* mapped()
    const first = yield* app.library.mapped(1, { partyId: band, accountId: igId, limit: 2 })
    const last = yield* app.library.mapped(1, {
      partyId: band,
      accountId: igId,
      limit: 2,
      cursor: first.next
    })
    expect(first.total).toBe(3)
    expect([...first.rows, ...last.rows]).toEqual(all.rows)
    expect(last.next).toBeNull()
  })
)

it.effect('T9 mapped counts and saved members follow a split, transfer and undo', () =>
  Effect.gen(function* () {
    const { app, band, rei, igId, posts } = yield* fixture()
    yield* app.evidence.importInventory([], [{ ...posts[0], post: 'unassigned' }])
    const before = yield* originalObservations(app)
    const selected = before.filter(({ member }) => ['B', 'C'].includes(member)).map(({ id }) => id)
    const query = Effect.fnUntraced(function* (partyId, accountId) {
      const result = yield* app.library.mapped(1, { partyId, accountId })
      expect(result.total).toBe(result.rows.length)
      if (!accountId) {
        expect((yield* app.directory.get(partyId)).mapped).toBe(result.total)
      }
      return result.rows.map(({ post, saved }) => [post, saved]).sort()
    })
    expect(yield* query(band, igId)).toEqual([
      ['soundcheck', 1],
      ['stage', 2],
      ['unassigned', 0]
    ])
    const split = { partyId: band, action: 'split', accountId: igId, observationIds: selected }
    yield* change(app, split)
    const splitId = Effect.fnUntraced(function* () {
      const profiles = (yield* app.directory.profiles(1, { partyId: band })).rows
      const other = profiles.find((row) => row.site === 'instagram' && row.accountId !== igId)
      expect(other.posts).toBe(2)
      expect(profiles.find((row) => row.accountId === igId).posts).toBe(1)
      return other.accountId
    })
    const splitAccount = yield* splitId()
    expect(yield* query(band, igId)).toEqual([['stage', 1]])
    expect(yield* query(band, splitAccount)).toEqual([
      ['soundcheck', 1],
      ['stage', 1]
    ])
    expect(yield* query(band)).toEqual([
      ['after', 0],
      ['recap', 1],
      ['soundcheck', 1],
      ['stage', 2]
    ])
    yield* change(app, {
      partyId: band,
      action: 'undo',
      undoId: (yield* app.directory.get(band)).undoId
    })
    expect(yield* query(band, igId)).toEqual([
      ['soundcheck', 1],
      ['stage', 2],
      ['unassigned', 0]
    ])
    yield* change(app, split)
    const accountId = yield* splitId()
    yield* change(app, { partyId: rei, action: 'transfer', accountId })
    yield* app.evidence.importInventory([instagram], posts)
    expect(yield* query(band)).toEqual([
      ['after', 0],
      ['recap', 1],
      ['stage', 1]
    ])
    expect(yield* query(rei)).toEqual([
      ['soundcheck', 1],
      ['stage', 1]
    ])
    expect((yield* app.library.mapped(1, { partyId: rei, missing: true })).rows).toMatchObject([
      { post: 'stage', coverage: 'partial' }
    ])
    yield* change(app, {
      partyId: rei,
      action: 'undo',
      undoId: (yield* app.directory.get(rei)).undoId
    })
    expect(yield* query(rei)).toEqual([])
    expect(yield* query(band)).toEqual([
      ['after', 0],
      ['recap', 1],
      ['soundcheck', 1],
      ['stage', 2]
    ])
    expect(yield* originalObservations(app)).toEqual(before)
  })
)

it.effect('T9 splitting a recycled handle moves only selected evidence and supports undo', () =>
  Effect.gen(function* () {
    const { app, observations, band, rei, igId, ids, paths, stamp, answer } = yield* fixture()
    yield* answer('B', rei)
    const before = yield* originalObservations(app)
    const { id: selected } = before.find(({ member }) => member === 'B')
    yield* change(app, {
      partyId: band,
      action: 'split',
      accountId: igId,
      observationIds: [selected]
    })
    const { undoId } = yield* app.directory.get(band)
    const profiles = yield* app.directory.profiles(1, { partyId: band })
    const split = profiles.rows.find(
      ({ site, accountId }) => site === 'instagram' && accountId !== igId
    )
    expect(profiles.total).toBe(3)
    expect(split).toMatchObject({ account: instagram.account, owner: { id: band } })
    expect(yield* app.directory.resolve([instagram.url])).toMatchObject([
      { state: 'ambiguous', accountId: null, owner: null }
    ])
    yield* app.evidence.ingest(
      observations.map(({ source, stamp }) => ({ source, stamp, digest: stamp }))
    )
    yield* checkAccountItems(app, band, igId, [ids.A, ids.C])
    yield* checkAccountItems(app, band, split.accountId, [ids.B])
    expect(yield* originalObservations(app)).toEqual(before)
    const arrival = {
      source: { ...observations[1].source, path: paths.Z, taskId: 'recycled-handle', member: 'Z' },
      stamp: stamp(paths.Z),
      digest: stamp(paths.Z)
    }
    yield* app.evidence.ingest([arrival])
    const review = yield* app.library.sources(1, { partyId: band })
    expect(review.total).toBe(1)
    expect(review.rows).toMatchObject([{ path: paths.Z, state: 'uncertain' }])
    yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
    const withArrival = yield* originalObservations(app)
    yield* change(app, { partyId: band, action: 'undo', undoId })
    expect(yield* app.directory.resolve([instagram.url])).toMatchObject([
      { state: 'claimed', accountId: igId, owner: { id: band } }
    ])
    yield* checkAccountItems(app, band, igId, [ids.A, ids.B, ids.C])
    expect(yield* originalObservations(app)).toEqual(withArrival)
    yield* verifyGallery(app, rei, ids, 'B', 'B', 'B')
  })
)

it.effect(
  'T9 a split locator can be reclaimed precisely without assigning future files by name',
  () =>
    Effect.gen(function* () {
      const { app, observations, band, rei, igId, ids, paths, stamp } = yield* fixture()
      const original = yield* originalObservations(app)
      const selected = original.find(({ member }) => member === 'B')
      const split = {
        partyId: band,
        action: 'split',
        accountId: igId,
        observationIds: [selected.id]
      }
      expect(yield* app.directory.preview(1, split)).toMatchObject({ files: 1 })
      yield* change(app, split)
      yield* change(app, { partyId: band, action: 'unlink', accountId: igId })
      const arrival = {
        source: { ...observations[1].source, path: paths.Z, taskId: 'new-account', member: 'Z' },
        stamp: stamp(paths.Z),
        digest: stamp(paths.Z)
      }
      yield* app.evidence.ingest([arrival])
      expect((yield* app.library.sources(1, { partyId: band })).rows).toMatchObject([
        { path: paths.Z, state: 'uncertain' }
      ])
      const link = { partyId: rei, action: 'link' }
      expect((yield* app.directory.preview(1, { ...link, urls: [instagram.url] })).token).toBeNull()
      yield* checkFailure(
        app.directory.preview(1, { ...link, urls: [instagram.url], accountId: igId }),
        'invalid'
      )
      yield* change(app, { ...link, accountId: igId })
      yield* app.evidence.ingest([arrival])
      yield* verifyGallery(app, rei, ids, 'AC', '', 'AC')
      yield* verifyGallery(app, band, ids, 'AB', '', 'AB')
      expect((yield* app.library.sources(1, { partyId: band })).total).toBe(1)
      expect((yield* app.library.sources(1, { partyId: rei })).total).toBe(0)
      expect((yield* app.directory.resolve([instagram.url]))[0].state).toBe('ambiguous')
    })
)

it.effect('T2 previews the union of verified copies and unlinked discoveries once per item', () =>
  Effect.gen(function* () {
    const { app, observations, band, rei, igId, xId } = yield* fixture()
    for (const accountId of [igId, xId]) {
      yield* change(app, { partyId: band, action: 'unlink', accountId })
    }
    yield* app.evidence.ingest(observations)
    const preview = yield* app.directory.preview(1, {
      partyId: rei,
      action: 'link',
      urls: [instagram.url, x.url]
    })
    expect(preview.files).toBe(3)
    expect(preview.rows.map((row) => row.files)).toEqual([3, 1])
  })
)

it.effect('T9 a stale undo after another correction preserves the new owner and split', () =>
  Effect.gen(function* () {
    const { app, answer, band, rei, ids, igId } = yield* fixture()
    yield* answer('B', band)
    const before = yield* originalObservations(app)
    const { id: selected } = before.find(({ member }) => member === 'B')
    yield* change(app, {
      partyId: band,
      action: 'split',
      accountId: igId,
      observationIds: [selected]
    })
    const { undoId } = yield* app.directory.get(band)
    const draft = { partyId: band, action: 'undo', undoId }
    const preview = yield* app.directory.preview(1, draft)
    expect(preview.token).toBeTypeOf('string')
    const profiles = yield* app.directory.profiles(1, { partyId: band })
    const { accountId } = profiles.rows.find(
      (row) => row.site === 'instagram' && row.accountId !== igId
    )
    yield* change(app, { partyId: rei, action: 'transfer', accountId })
    yield* checkFailure(app.directory.apply(1, preview.token), 'stalePreview')
    yield* checkFailure(app.directory.preview(1, draft), 'conflict')
    expect((yield* app.directory.profiles(1, { partyId: rei })).rows).toMatchObject([
      { accountId, owner: { id: rei } }
    ])
    yield* checkAccountItems(app, band, igId, [ids.A, ids.C])
    yield* checkAccountItems(app, rei, accountId, [ids.B])
    yield* verifyGallery(app, band, ids, 'ABC', 'B', 'ABC')
    yield* verifyGallery(app, rei, ids, 'B', '', 'B')
    expect(yield* originalObservations(app)).toEqual(before)
  })
)

it.effect(
  'combines two accounts, opens the right member and retains its metadata after clearing history and reopening',
  () =>
    Effect.gen(function* () {
      const { app, open, storage, band, ids, paths, clearHistory } = yield* fixture()
      expect(ids.A).toBe(ids.copy)
      yield* verifyGallery(app, band, ids, 'ABC', '', 'ABC')
      const info = yield* app.directory.get(band)
      expect(info).toMatchObject({ accounts: 2, items: 3, mapped: 4 })
      const map = yield* app.library.mapped(1, { partyId: band })
      expect(map.total).toBe(4)
      expect(map.rows.reduce((saved, post) => saved + post.saved, 0)).toBe(4)
      expect(map.rows.filter((row) => row.coverage === 'saved')).toHaveLength(3)
      expect(map.rows.find((row) => row.coverage === 'missing').post).toBe('after')
      const photo = yield* app.library.tile(band, ids.A)
      expect(photo).toMatchObject({ sourceCount: 2, copies: 2 })
      expect(photo.sources.map((s) => s.site).sort()).toEqual(['instagram', 'x'])
      const b = yield* app.library.tile(band, ids.B)
      expect(yield* app.media.open(identity(band, b))).toMatchObject({
        path: paths.B,
        taskId: null
      })
      const c = yield* app.library.tile(band, ids.C)
      expect(yield* app.media.open(identity(band, c))).toMatchObject({
        path: paths.C,
        taskId: 'soundcheck'
      })
      yield* clearHistory()
      storage.close()
      const restarted = yield* open()
      for (const id of ['B', 'C']) {
        const tile = yield* restarted.library.tile(band, ids[id])
        const media = yield* restarted.media.open(identity(band, tile))
        expect(media.path).toBe(paths[id])
        expect(media.taskId).toBeNull()
        expect(readFileSync(media.path, 'utf8')).toBe(id)
      }
    })
)
it.effect('a selected provisional tile follows verified bytes to the surviving item', () =>
  Effect.gen(function* () {
    const { app, observations, band, ids, paths, stamp } = yield* fixture()
    writeFileSync(paths.Z, 'A')
    const initial = { source: { ...observations[0].source, path: paths.Z }, stamp: stamp(paths.Z) }
    yield* app.evidence.ingest([initial])
    const file = yield* app.evidence.location(paths.Z)
    const selected = identity(band, yield* app.library.tile(band, file.itemId))
    expect(yield* app.media.verifyLocation(file, false)).toBe(ids.A)
    expect((yield* app.media.open(selected)).id).toBe(ids.A)
    expect((yield* app.media.verify(selected)).id).toBe(ids.A)
    const preview = yield* app.library.previewForget(
      1,
      identity(band, yield* app.library.tile(band, ids.A))
    )
    yield* app.recovery.forget(1, preview.token)
    yield* checkFailure(app.media.open(selected), 'missing')
  })
)
it.effect(
  'offline files are forgettable by verified identity with an authorized party and fresh preview',
  () =>
    Effect.gen(function* () {
      const { app, answer, rei, sol, band, ids, paths } = yield* fixture()
      yield* answer('B', rei)
      const selected = identity(band, yield* app.library.tile(band, ids.B))
      const first = yield* app.library.previewForget(1, selected)
      rmSync(paths.B)
      yield* checkFailure(app.recovery.forget(1, first.token), 'stalePreview')
      yield* verifyGallery(app, band, ids, 'AC', '', 'AC')
      expect((yield* app.directory.get(band)).unavailable).toBe(1)
      expect((yield* app.library.gallery(1, { partyId: rei }, 'unavailable')).rows).toMatchObject([
        { path: paths.B, verified: true, copies: 0, verdict: 'appears' }
      ])
      yield* checkFailure(app.media.open(selected), 'missing')
      yield* checkFailure(app.library.previewForget(1, { ...selected, partyId: sol }), 'missing')
      const preview = yield* app.library.previewForget(1, selected)
      expect(preview).toMatchObject({ copies: 1, sources: 1, judgments: 1, parties: 2 })
      const delta = yield* app.recovery.forget(1, preview.token)
      expect(yield* app.recovery.forget(1, preview.token)).toEqual(delta)
      yield* checkFailure(app.recovery.forget(2, preview.token), 'stalePreview')
      expect((yield* app.directory.get(rei)).unavailable).toBe(0)
      expect((yield* app.recovery.list(1, {})).total).toBe(1)
      expect(yield* app.evidence.location(paths.B)).toBeUndefined()
    })
)
it.effect(
  'T7 reconnecting identical bytes at the same path retains one location and the original evidence',
  () =>
    Effect.gen(function* () {
      const { app, paths, band, ids, answer } = yield* fixture()
      const original = yield* app.evidence.location(paths.B)
      yield* answer('B', band, 'absent')
      const observations = yield* originalObservations(app)
      yield* app.evidence.replace(original, null)
      yield* app.evidence.replace(original, 'changed-ctime')
      const provisional = yield* app.evidence.location(paths.B)
      expect(provisional.itemId).not.toBe(ids.B)
      expect(yield* app.evidence.publish(provisional, original.sha)).toBe(ids.B)
      const current = yield* app.evidence.location(paths.B)
      expect(current).toMatchObject({
        id: original.id,
        itemId: ids.B,
        stamp: 'changed-ctime',
        available: 1
      })
      expect(yield* originalObservations(app)).toEqual(observations)
      yield* app.evidence.replace(current, null)
      yield* app.evidence.replace(current, 'changed-again', original.sha)
      expect(yield* app.db.number('SELECT count(*) n FROM occurrence WHERE path=?', paths.B)).toBe(
        1
      )
      expect(yield* originalObservations(app)).toEqual(observations)
      expect(yield* app.library.tile(band, ids.B)).toMatchObject({
        sourceCount: 1,
        copies: 1,
        verdict: 'absent'
      })
      yield* app.db.validate()
    })
)

it.effect('separates appearance, ownership, source, reference, exclusion and audio decisions', () =>
  Effect.gen(function* () {
    const { app, answer, rei, sol, band, ids, observations, root, stamp } = yield* fixture()
    yield* verifyGallery(app, rei, ids, '', '', '')
    yield* answer('A', rei)
    yield* answer('A', sol)
    yield* answer('B', band, 'absent')
    yield* verifyGallery(app, band, ids, 'ABC', '', 'AC')
    yield* verifyGallery(app, rei, ids, 'A', 'A', 'A')
    yield* verifyGallery(app, sol, ids, 'A', 'A', 'A')
    yield* checkFailure(answer('A', rei, 'absent'), 'conflict')
    yield* answer('A', rei, 'unjudged', 'appears', 1)
    yield* verifyGallery(app, rei, ids, '', '', '')
    yield* verifyGallery(app, sol, ids, 'A', 'A', 'A')
    const tile = yield* app.library.tile(band, ids.A)
    const input = identity(band, tile)
    yield* app.media.reference({ ...input, action: 'cover' })
    expect((yield* app.directory.get(band)).cover).toBe(tile.path)
    yield* app.media.reference({ ...input, action: 'uncover' })
    expect((yield* app.directory.get(band)).cover).toBeNull()
    yield* app.media.exclude({ ...input, excluded: true })
    yield* verifyGallery(app, band, ids, 'BC', '', 'C')
    expect((yield* app.library.gallery(1, { partyId: band }, 'exclusions')).total).toBe(1)
    yield* verifyGallery(app, sol, ids, 'A', 'A', 'A')
    yield* app.media.exclude({ ...input, excluded: false })
    const path = join(root, 'radio.mp3')
    writeFileSync(path, 'sound')
    yield* app.evidence.ingest([
      { source: { ...observations[0].source, path }, stamp: stamp(path), digest: stamp(path) }
    ])
    const audio = (yield* app.library.gallery(1, { partyId: band, kind: 'audio' }, 'library'))
      .rows[0]
    yield* checkFailure(
      app.media.judge({
        ...identity(band, audio),
        targetId: sol,
        verdict: 'appears',
        expected: 'unjudged',
        expectedVersion: 0
      }),
      'invalid'
    )
    expect((yield* app.library.gallery(1, { partyId: band }, 'appearances')).total).toBe(3)
  })
)
it.effect(
  'retires an older backup, protects a global forget on restore, allows rediscovery only after clearing the ignore',
  () =>
    Effect.gen(function* () {
      const { app, open, storage, answer, rei, band, ids, paths, root, observations } =
        yield* fixture()
      yield* answer('A', rei)
      const tile = yield* app.library.tile(band, ids.A)
      const input = identity(band, tile)
      yield* app.media.reference({ ...input, action: 'cover' })
      yield* storage.backup
      const backup = join(root, 'party-recovery', 'library.db')
      const obsolete = join(root, 'external-copy')
      copyFileSync(backup, obsolete)
      const preview = yield* app.library.previewForget(1, input)
      expect(preview).toMatchObject({
        sources: 2,
        copies: 2,
        parties: 2,
        judgments: 1,
        references: 1
      })
      yield* checkFailure(app.recovery.forget(2, preview.token), 'stalePreview')
      yield* app.recovery.forget(1, preview.token)
      yield* verifyGallery(app, band, ids, 'BC', '', 'BC')
      yield* verifyGallery(app, rei, ids, '', '', '')
      expect(readFileSync(paths.A, 'utf8')).toBe('A')
      const snapshot = new Database(backup, { readonly: true })
      try {
        expect(
          snapshot
            .prepare('SELECT count(*) n FROM occurrence WHERE path IN (?,?)')
            .get(paths.A, paths.copy).n
        ).toBe(0)
        expect(snapshot.prepare('SELECT * FROM ignored').all()).toEqual([{ sha: hash('A') }])
      } finally {
        snapshot.close()
      }
      yield* storage.restore()
      const restored = yield* open()
      const replay = observations.map((row) => ({ ...row, digest: row.stamp }))
      yield* restored.evidence.ingest(replay)
      yield* verifyGallery(restored, band, ids, 'BC', '', 'BC')
      renameSync(obsolete, backup)
      yield* checkFailure(storage.restore(), 'recovery')
      const ignore = yield* restored.recovery.list(1, {})
      yield* restored.recovery.clear(1, { id: ignore.rows[0].id, revision: ignore.revision })
      yield* restored.evidence.ingest(replay)
      const revived = yield* restored.evidence.location(paths.A)
      expect(revived.itemId).not.toBe(ids.A)
      yield* verifyGallery(restored, band, { ...ids, A: revived.itemId }, 'ABC', '', 'ABC')
      yield* verifyGallery(restored, rei, ids, '', '', '')
    })
)

it.effect(
  'T11 forgetting an old version preserves a live report for replacement bytes at that path',
  () =>
    Effect.gen(function* () {
      const { app, paths, ids, band, observations, stamp } = yield* fixture()
      const selected = identity(band, yield* app.library.tile(band, ids.B))
      yield* app.evidence.replace(yield* app.evidence.location(paths.B), null)
      writeFileSync(paths.B, 'new content')
      const nextStamp = stamp(paths.B)
      const time = 5678
      yield* app.evidence.stage(
        {
          taskId: 'later',
          attemptId: 'new',
          createdAt: 4321,
          members: [{ path: paths.B, stamp: nextStamp }]
        },
        time
      )
      const preview = yield* app.library.previewForget(1, selected)
      yield* app.recovery.forget(1, preview.token)
      expect(yield* app.evidence.pending('later', 4321, time)).toEqual([
        { path: paths.B, stamp: nextStamp }
      ])
      expect(yield* app.evidence.reconciliationPaths('later', 4321, time)).toEqual([
        { path: paths.B, stamp: nextStamp }
      ])
      expect(yield* app.evidence.reconciliationPaths('later', 4321, time + 1)).toEqual([])
      yield* app.evidence.ingest([
        {
          source: { ...observations[1].source, taskId: 'later', savedAt: time },
          stamp: nextStamp,
          digest: nextStamp
        }
      ])
      const current = yield* app.evidence.location(paths.B)
      expect(current.itemId).not.toBe(ids.B)
      expect(current.sha).toBe(nextStamp)
      expect(yield* app.evidence.pending('later', 4321, time)).toEqual([])
      expect(
        yield* app.db.number('SELECT count(*) n FROM promoted_member WHERE task_id=?', 'later')
      ).toBe(1)
      yield* app.evidence.replace(current, null)
      expect(yield* app.evidence.reconciliationPaths('later', 4321, time)).toEqual([
        { path: paths.B, stamp: nextStamp }
      ])
      expect(readFileSync(paths.B, 'utf8')).toBe('new content')
    })
)

it.effect(
  'T11 clearing the last ignore cannot unhide a pre-forget provisional file before verification',
  () =>
    Effect.gen(function* () {
      const { app, paths, ids, band, observations, stamp, storage, open, answer } = yield* fixture()
      yield* answer('B', band)
      writeFileSync(paths.Z, 'B')
      yield* app.evidence.ingest([
        {
          source: { ...observations[1].source, path: paths.Z, taskId: 'unverified', member: 'Z' },
          stamp: stamp(paths.Z)
        }
      ])
      const pending = yield* app.evidence.location(paths.Z)
      expect(pending.sha).toBeNull()
      const selected = identity(band, yield* app.library.tile(band, ids.B))
      const preview = yield* app.library.previewForget(1, selected)
      yield* app.recovery.forget(1, preview.token)
      const ignore = yield* app.recovery.list(1, {})
      yield* app.recovery.clear(1, { id: ignore.rows[0].id, revision: ignore.revision })
      const hidden = Effect.fnUntraced(function* (library) {
        yield* verifyGallery(library, band, ids, 'AC', '', 'AC')
        const mapped = yield* library.library.mapped(1, { partyId: band })
        expect(mapped.rows.find((row) => row.post === 'stage')).toMatchObject({
          saved: 1,
          coverage: 'partial'
        })
        const sources = yield* library.library.sources(1, { partyId: band, state: 'supported' })
        expect(sources.rows.map(({ path }) => path).sort()).toEqual(
          [paths.A, paths.C, paths.copy].sort()
        )
        yield* checkFailure(
          library.media.open({ partyId: band, itemId: pending.itemId, version: pending.version }),
          'missing'
        )
      })
      yield* hidden(app)
      storage.close()
      const restarted = yield* open()
      yield* hidden(restarted)
      yield* storage.restore()
      const restored = yield* open()
      yield* hidden(restored)
      const current = yield* restored.media.verifyLocation(pending, false)
      const mapped = yield* restored.library.mapped(1, { partyId: band })
      expect(mapped.rows.find((row) => row.post === 'stage')).toMatchObject({
        saved: 2,
        coverage: 'saved'
      })
      expect(yield* restored.library.tile(band, current)).toMatchObject({
        path: paths.Z,
        verdict: 'unjudged',
        verified: true
      })
      expect(yield* restored.db.number('SELECT count(*) n FROM quarantine')).toBe(0)
    })
)

it.effect(
  'retains coverage and judgments through an inaccessible disk and marks confirmed deletion',
  () =>
    Effect.gen(function* () {
      let state = 'present'
      const { app, answer, band, ids, igId, paths, rei, stamp } = yield* fixture((path) =>
        Effect.sync(() => (state === 'present' ? { state, stamp: stamp(path) } : { state }))
      )
      yield* answer('C', rei)
      const original = yield* app.evidence.location(paths.C)
      const selected = identity(band, yield* app.library.tile(band, ids.C))
      const mapped = app.library.mapped(1, { partyId: band, accountId: igId })
      const preview = yield* app.library.previewForget(1, selected)
      state = 'unavailable'
      yield* checkFailure(app.media.reconcile(original), 'unavailable')
      yield* checkFailure(app.media.open(selected), 'unavailable')
      yield* checkFailure(app.recovery.forget(1, preview.token), 'unavailable')
      expect((yield* mapped).rows.find((row) => row.post === 'soundcheck')?.coverage).toBe('saved')
      state = 'missing'
      expect(yield* app.media.reconcile(original)).toBe(false)
      expect((yield* mapped).rows.find((row) => row.post === 'soundcheck')?.coverage).toBe(
        'unavailable'
      )
      expect((yield* app.library.gallery(1, { partyId: rei }, 'unavailable')).rows).toMatchObject([
        { id: ids.C, verdict: 'appears' }
      ])
      state = 'present'
      expect(yield* app.media.reconcile(yield* app.evidence.location(paths.C))).toBe(true)
      expect((yield* mapped).rows.find((row) => row.post === 'soundcheck')?.coverage).toBe('saved')
    })
)

it.effect('T11 a withdrawn member stops counting once the listing names its members', () =>
  Effect.gen(function* () {
    const { app, band, igId, paths, posts, observations } = yield* fixture()
    const stage = Effect.fnUntraced(function* () {
      const all = yield* app.library.mapped(1, { partyId: band, accountId: igId })
      const missing = yield* app.library.mapped(1, {
        partyId: band,
        accountId: igId,
        missing: true
      })
      const { saved, expected, coverage } = all.rows.find((row) => row.post === 'stage')
      return {
        saved,
        expected,
        coverage,
        missing: missing.rows.some((row) => row.post === 'stage')
      }
    })
    const list = (members, expected = members.length) =>
      app.evidence.importInventory([], [{ ...posts[0], expected, members }])
    // A count-only listing keeps the earlier behavior.
    expect(yield* stage()).toEqual({ saved: 2, expected: 2, coverage: 'saved', missing: false })
    yield* list(['A', 'B'])
    expect(yield* stage()).toEqual({ saved: 2, expected: 2, coverage: 'saved', missing: false })
    // B is replaced by D and the count is unchanged.
    yield* list(['A', 'D'])
    expect(yield* stage()).toEqual({ saved: 1, expected: 2, coverage: 'partial', missing: true })
    // An identical listing changes nothing, and a count-only listing keeps the named members.
    const revision = (yield* app.db.metadata).revision
    yield* list(['D', 'A'])
    yield* app.evidence.importInventory([], [posts[0]])
    expect((yield* app.db.metadata).revision).toBe(revision)
    expect((yield* stage()).coverage).toBe('partial')
    const d = join(paths.A, '..', 'stage-3.jpg')
    writeFileSync(d, 'D')
    const source = { ...observations[1].source, path: d, member: 'D', taskId: 'swap' }
    yield* app.evidence.ingest([{ source, stamp: hash(readFileSync(d)) }])
    yield* app.media.verifyLocation(yield* app.evidence.location(d), false)
    expect(yield* stage()).toEqual({ saved: 2, expected: 2, coverage: 'saved', missing: false })
    // The withdrawn file no longer hides a later addition.
    yield* list(['A', 'D', 'E'])
    expect(yield* stage()).toEqual({ saved: 2, expected: 3, coverage: 'partial', missing: true })
    // A file with no member key may be any member and still counts.
    const e = join(paths.A, '..', 'stage-4.jpg')
    writeFileSync(e, 'E')
    const { member: _member, ...unkeyed } = { ...source, path: e, taskId: 'unkeyed' }
    yield* app.evidence.ingest([{ source: unkeyed, stamp: hash(readFileSync(e)) }])
    yield* app.media.verifyLocation(yield* app.evidence.location(e), false)
    expect(yield* stage()).toEqual({ saved: 3, expected: 3, coverage: 'saved', missing: false })
    // A member the listing names again counts again.
    yield* list(['A', 'B', 'D'])
    expect(yield* stage()).toEqual({ saved: 4, expected: 3, coverage: 'saved', missing: false })
  })
)

it.effect(
  'upgrades v14 accounts as live and publishes standing in the graph',
  Effect.fnUntraced(function* () {
    const {
      app: { db }
    } = yield* fixture()
    expect(fifteenthSchema.at(-1)).toBe('PRAGMA user_version=15')
    yield* db.exec('DROP VIEW party_graph')
    yield* db.exec('ALTER TABLE account DROP COLUMN standing')
    yield* db.exec('PRAGMA user_version=14')
    yield* db.initialize(false)
    expect(yield* db.number("SELECT count(*) n FROM account WHERE standing='live'")).toBe(2)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM party_graph WHERE json_extract(node,'$.standing')='live'"
      )
    ).toBe(2)
  })
)

it.effect(
  'links former names as a batch, deduplicates and undoes only the added claims',
  Effect.fnUntraced(function* () {
    const { app, rei, sol } = yield* fixture()
    const { directory } = app
    const former = { site: 'instagram', handle: 'Old_Rei' }
    const url = 'https://www.instagram.com/old_rei/'
    const snap = { site: 'snapchat', handle: 'reiold' }
    const draft = { partyId: rei, action: 'link', footprints: [former] }
    yield* change(app, draft)
    for (const search of ['old_rei', 'instagram', url]) {
      const page = yield* directory.profiles(1, { partyId: rei, search })
      expect(page.rows).toMatchObject([
        { standing: 'historical', state: 'claimed', account: 'old_rei', url, owner: { id: rei } }
      ])
    }
    expect(
      yield* directory.resolve([url, 'https://snapchat.com/reiold', 'https://twitch.tv/rei'])
    ).toMatchObject([
      { standing: 'live', state: 'unclaimed', accountId: null },
      { state: 'invalid' },
      { state: 'invalid' }
    ])
    expect(yield* directory.preview(1, draft)).toMatchObject({
      token: null,
      rows: [{ state: 'duplicate' }]
    })
    const mixed = { ...draft, footprints: [former, snap, snap, { site: 'x', handle: 'old_rei' }] }
    expect(yield* directory.preview(1, mixed)).toMatchObject({
      changes: 2,
      rows: [
        { state: 'duplicate' },
        { url: 'https://www.snapchat.com/@reiold' },
        { state: 'duplicate' },
        { state: 'unclaimed' }
      ]
    })
    yield* change(app, mixed)
    const { undoId } = yield* directory.get(rei)
    yield* change(app, { partyId: rei, action: 'undo', undoId })
    expect((yield* directory.profiles(1, { partyId: rei })).rows).toMatchObject([{ url }])
    expect((yield* directory.profiles(1, { search: 'snapchat' })).rows).toMatchObject([
      { state: 'unclaimed', standing: 'historical' }
    ])
    const before = yield* app.db.metadata
    for (const blocked of [
      former,
      { site: 'twitch.tv', handle: 'rei' },
      { site: 'instagram', handle: '@no' }
    ]) {
      expect(
        yield* directory.preview(1, { ...draft, partyId: sol, footprints: [snap, blocked] })
      ).toMatchObject({ token: null, changes: 0 })
    }
    expect(yield* app.db.metadata).toEqual(before)
    yield* checkFailure(directory.preview(1, { ...draft, urls: [url] }), 'invalid')
    yield* change(app, { partyId: sol, action: 'link', urls: [url] })
    expect(yield* directory.resolve([url])).toMatchObject([
      { standing: 'live', owner: { id: sol } }
    ])
  })
)

it.effect(
  'keeps the current owner and its files isolated from a former Instagram name',
  Effect.fnUntraced(function* () {
    const { app, rei, band, igId } = yield* fixture()
    const { directory } = app
    const draft = {
      partyId: rei,
      action: 'link',
      footprints: [{ site: 'instagram', handle: instagram.account }]
    }
    const before = yield* directory.get(band)
    expect((yield* directory.preview(1, draft)).rows).toMatchObject([
      { accountId: null, state: 'unclaimed', files: 0 }
    ])
    yield* change(app, draft)
    expect(yield* directory.resolve([instagram.url])).toMatchObject([
      { accountId: igId, owner: { id: band }, standing: 'live' }
    ])
    expect(yield* directory.get(rei)).toMatchObject({ items: 0 })
    expect(yield* directory.get(band)).toEqual(before)
    expect(yield* directory.canMap(rei, instagram.url)).toBe(false)
    expect(yield* directory.canMap(band, instagram.url)).toBe(true)
    const [row] = (yield* directory.profiles(1, { partyId: rei })).rows
    yield* checkFailure(
      directory.preview(1, { partyId: rei, action: 'restore', accountId: row.accountId }),
      'conflict'
    )
  })
)

it.effect(
  'retire and restore keep files and toggle eligibility, including undo',
  Effect.fnUntraced(function* () {
    const { app, band, igId, posts, observations } = yield* fixture()
    const { directory } = app
    const draft = { partyId: band, accountId: igId }
    const scope = {
      partyIds: [band],
      accountIds: [igId],
      listings: [],
      media: 'all',
      policy: 'all'
    }
    const initial = yield* candidates(app, scope)
    expect(initial.length).toBeGreaterThan(0)
    const before = yield* directory.get(band)
    for (const action of ['retire', 'undo', 'retire', 'restore', 'undo']) {
      const { undoId } = yield* directory.get(band)
      if (action === 'undo') {
        yield* change(app, { partyId: band, action, undoId })
      } else {
        yield* change(app, { ...draft, action })
      }
      yield* app.evidence.importInventory([instagram], posts)
      yield* app.evidence.ingest(observations)
      const current = (yield* directory.profiles(1, { partyId: band, search: 'instagram' })).rows[0]
      const live = current.standing === 'live'
      expect(current.accountId).toBe(igId)
      expect((yield* directory.get(band)).items).toBe(before.items)
      expect(yield* directory.canMap(band, instagram.url)).toBe(live)
      expect(yield* directory.canMap(null, instagram.url)).toBe(live)
      expect(yield* candidates(app, scope)).toEqual(live ? initial : [])
      if (action !== 'undo') {
        expect(live).toBe(action === 'restore')
      }
    }
    expect(yield* directory.canMap(band, instagram.url)).toBe(false)
  })
)
