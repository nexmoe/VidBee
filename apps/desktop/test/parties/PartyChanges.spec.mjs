import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { build } from 'esbuild'
import {
  makePartyChanges,
  partyChangeWorkerPath
} from '../../src/main/lib/legacy/PartyChanges.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

let scripts
beforeAll(async () => {
  scripts = mkdtempSync(join(tmpdir(), 'vidbee-party-changes-'))
  await build({
    entryPoints: [
      fileURLToPath(
        new URL('../../src/main/lib/legacy/PartyChangeWorker.entry.ts', import.meta.url)
      )
    ],
    platform: 'node',
    outfile: partyChangeWorkerPath(scripts),
    format: 'cjs',
    bundle: true,
    plugins: [
      {
        name: 'resolve-native-module',
        setup(builder) {
          builder.onResolve({ filter: /^better-sqlite3$/ }, () => ({
            path: createRequire(import.meta.url).resolve('better-sqlite3'),
            external: true
          }))
        }
      }
    ]
  })
})
afterAll(() => {
  if (scripts) {
    rmSync(scripts, { recursive: true, force: true })
  }
})

const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-change-store-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const changes = makePartyChanges(root, partyChangeWorkerPath(scripts))
  return { root, storage, changes }
})

const draft = { partyId: 'rei', action: 'transfer', accountId: 'a' }
it.effect('T9 a worker recomputes against the current revision and never replays a transfer', () =>
  Effect.gen(function* () {
    const { storage, changes } = yield* fixture()
    const db = yield* storage.open
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec(
          "INSERT INTO party VALUES('band','Northline','collective','req'),('rei','Rei','person','req2')"
        )
        yield* db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES('a','x','northline','https://x.com/northline')"
        )
        yield* db.exec("INSERT INTO claim VALUES('a','band')")
        yield* db.advance()
      })
    )
    const summary = yield* changes.prepare(draft)
    const { revision } = summary
    expect(summary).toMatchObject({ token: null, changes: 1, rows: [{ owner: { id: 'band' } }] })
    yield* db.write(db.advance())
    expect((yield* Effect.flip(changes.commit(draft, revision))).code).toBe('stalePreview')
    const fresh = yield* changes.prepare(draft)
    expect(yield* changes.commit(draft, fresh.revision)).toEqual({ revision: fresh.revision + 1 })
    expect((yield* Effect.flip(changes.commit(draft, fresh.revision))).code).toBe('stalePreview')
    expect(yield* db.number("SELECT count(*) n FROM claim WHERE party_id='rei'")).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM correction')).toBe(1)
    yield* db.validate()
  })
)
it.effect('a change worker cannot initialize a missing library or cross a recovery barrier', () =>
  Effect.gen(function* () {
    const { storage, root, changes } = yield* fixture()
    expect((yield* Effect.flip(changes.commit(draft, 0))).code).toBe('unavailable')
    expect(existsSync(join(root, 'parties.db'))).toBe(false)
    yield* storage.open
    yield* storage.block(0)
    expect((yield* Effect.flip(changes.commit(draft, 0))).code).toBe('cleanup')
    expect(existsSync(join(root, 'party-recovery', 'restore-blocked'))).toBe(true)
  })
)
it.effect('an invalid worker reply cannot become a successful commit', () =>
  Effect.gen(function* () {
    const { root } = yield* fixture()
    const path = join(root, 'broken.cjs')
    writeFileSync(path, "require('node:worker_threads').parentPort.postMessage({kind:'committed'})")
    const changes = makePartyChanges(root, path)
    expect((yield* Effect.flip(changes.commit(draft, 0))).code).toBe('unavailable')
  })
)

it.effect(
  'sends a footprint and its standing corrections through the desktop worker with preview tokens',
  Effect.fnUntraced(function* () {
    const { storage, changes } = yield* fixture()
    const db = yield* storage.open
    const { directory } = makePartyServices({ db, storage, files: {}, liveTask: () => false })
    const { id: partyId } = yield* directory.create({
      name: 'Rei',
      kind: 'person',
      requestId: 'rei'
    })
    const apply = Effect.fnUntraced(function* (input) {
      const preview = yield* directory.preview(1, { partyId, ...input }, changes.prepare)
      expect(preview.token).toBeTypeOf('string')
      yield* directory.apply(1, preview.token, changes.commit)
      return (yield* directory.profiles(1, { partyId })).rows[0]
    })
    const former = yield* apply({
      action: 'link',
      footprints: [{ site: 'snapchat', handle: 'reiold' }]
    })
    expect(former).toMatchObject({
      standing: 'historical',
      url: 'https://www.snapchat.com/@reiold'
    })
    const { accountId } = former
    expect(yield* apply({ action: 'restore', accountId })).toMatchObject({
      standing: 'live',
      accountId
    })
    expect(yield* apply({ action: 'retire', accountId })).toEqual(former)
    const { undoId } = yield* directory.get(partyId)
    expect(yield* apply({ action: 'undo', undoId })).toMatchObject({ standing: 'live', accountId })
  })
)
