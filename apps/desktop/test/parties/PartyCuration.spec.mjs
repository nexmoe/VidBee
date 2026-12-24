import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { freeze, makeCuration } from '../../src/main/lib/legacy/PartyCuration.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import {
  makePublisher,
  validatePair
} from '../../src/main/lib/legacy/PartyTrainingExport.driver.js'
import {
  curate,
  curationSource,
  previewCuration
} from '../../src/main/lib/parties/PartyCuration.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'
import * as M from '../../src/shared/PartyCuration.model.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const stamp = (path) => physicalStamp(lstatSync(path, { bigint: true }))
const fixtureImage = (filter) =>
  execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      filter,
      '-frames:v',
      '1',
      '-c:v',
      'png',
      '-threads',
      '1',
      '-f',
      'image2pipe',
      'pipe:1'
    ],
    { maxBuffer: 16 * 1024 * 1024 }
  )
const partyId = 'P'
const readDraft = (root) =>
  S.decodeUnknownSync(M.Draft)(
    JSON.parse(readFileSync(join(root, 'party-curation', `${sha(partyId)}.json`), 'utf8'))
  )
const insertStill = Effect.fnUntraced(function* ({ db, root }, id, bytes) {
  const file = join(root, `${id}.png`)
  writeFileSync(file, bytes)
  yield* db.exec("INSERT INTO content(id,sha,kind) VALUES(?,?,'image')", id, sha(bytes))
  yield* db.exec(
    'INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,1)',
    id,
    id,
    file,
    stamp(file)
  )
  yield* db.exec("INSERT INTO appearance VALUES('P',?,'appears')", id)
})
const resume = { action: 'resume', partyId }
const version = ({ generation, revision, draftVersion }) => ({
  generation,
  revision,
  draftVersion,
  partyId
})
const edit = (itemId, decision = 'train') => ({
  itemId,
  decision,
  session: itemId,
  framing: 'portrait',
  angle: 'front',
  outfit: 'blue',
  notes: '',
  crop: itemId === 'C' ? { ...M.wholeImage, right: 50 } : M.wholeImage,
  h3: `vbx7 observes the café tile ${itemId}.`,
  krea: `vbx7, daylight, tile ${itemId}`
})

const fixture = Effect.fnUntraced(function* (retain = false) {
  const root = mkdtempSync(join(tmpdir(), 'party-stills-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  const target = (retain && process.env.VIDBEE_STILL_FIXTURE) || join(root, 'pair')
  const a = fixtureImage('testsrc=size=1024x1024')
  const c = fixtureImage('smptebars=size=2048x1024')
  const f = fixtureImage('testsrc2=size=1024x1024')
  for (const id of ['P', 'Q']) {
    yield* db.exec("INSERT INTO party VALUES(?,?,'person',?)", id, id, id)
  }
  for (const [itemId, bytes] of [
    ['A', a],
    ['C', c],
    ['F', f],
    ['D', Buffer.from('unjudged')],
    ['E', Buffer.from('absent')],
    ['G', fixtureImage('color=red:size=1024x1024')],
    ['offline', Buffer.from('offline')],
    ['excluded', Buffer.from('excluded')],
    ['unknown', Buffer.from('unhashed')],
    ['other', Buffer.from('other')],
    ['video', Buffer.from('video')]
  ]) {
    yield* db.exec(
      'INSERT INTO content(id,sha,kind) VALUES(?,?,?)',
      itemId,
      itemId === 'unknown' ? null : sha(bytes),
      itemId === 'video' ? 'video' : 'image'
    )
    for (const id of itemId === 'A' ? ['A', 'B'] : [itemId]) {
      const file = join(root, `${id}.png`)
      writeFileSync(file, bytes)
      yield* db.exec(
        'INSERT INTO occurrence(id,item_id,path,stamp,saved,available) VALUES(?,?,?,?,1,?)',
        id,
        itemId,
        file,
        stamp(file),
        itemId === 'offline' ? 0 : 1
      )
      if (itemId === 'A') {
        yield* db.exec("INSERT INTO account(id,site,handle,url) VALUES(?,'test',?,'')", id, id)
        yield* db.exec(
          "INSERT INTO observation VALUES(?,?,?,?,'post',?,'1','task','publisher','supported',1)",
          id,
          id,
          id,
          id,
          id
        )
      }
    }
    if (itemId !== 'D') {
      yield* db.exec(
        'INSERT INTO appearance VALUES(?,?,?)',
        itemId === 'other' ? 'Q' : 'P',
        itemId,
        itemId === 'E' ? 'absent' : 'appears'
      )
    }
    yield* db.exec("INSERT INTO answer_version VALUES('P',?,1)", itemId)
  }
  yield* db.exec("INSERT INTO appearance VALUES('Q','C','appears')")
  yield* db.exec("INSERT INTO exclusion VALUES('P','excluded')")
  yield* db.exec("INSERT INTO reference VALUES('P','A',0),('P','D',0)")
  yield* db.advance()
  const files = { inspect: (path) => Effect.sync(() => (existsSync(path) ? stamp(path) : null)) }
  const create = (choose = async () => target) => {
    const driver = makeCuration(root, async () => 'ffmpeg', choose)
    const live = Layer.merge(driver.layer, curationSource({ db, files }))
    const call = (request) =>
      curate(S.decodeUnknownSync(M.CurationRequest)(request)).pipe(
        Effect.provide(live),
        Effect.map(S.decodeUnknownSync(M.Dashboard))
      )
    const preview = (state, entry) =>
      previewCuration({ ...version(state), itemId: entry.itemId, crop: entry.crop }).pipe(
        Effect.provide(live)
      )
    const save = Effect.fnUntraced(function* (state, entry, extra = {}) {
      const previewDigest =
        entry && entry.decision !== 'skip' ? (yield* preview(state, entry)).rendered.sha256 : null
      return yield* call({
        action: 'save',
        ...version(state),
        trigger: 'vbx7',
        use: 'Test only',
        edit: entry,
        previewDigest,
        ...extra
      })
    })
    const publish = (state, confirm = true) =>
      call({ action: 'publish', ...version(state), digest: state.digest, confirm })
    return { call, save, publish, preview, reconcile: driver.reconcile(db) }
  }
  return { db, root, target, create, storage, files, ...create() }
})

it.effect(
  'keeps party evidence intact and publishes the same reviewed pixels and captions to both profiles',
  () =>
    Effect.gen(function* () {
      const { root, target, db, create, call, save, publish } = yield* fixture(true)
      yield* db.exec(
        "INSERT INTO social_post(id,site,post,page,caption,hashtags) VALUES('post-g','test','G','page','Original social caption','[]')"
      )
      yield* db.exec("INSERT INTO social_member VALUES('member-g','post-g','G','G',1,'none')")
      const start = yield* call(resume)
      expect(start.rows.map((r) => r.source.itemId)).toEqual(['A', 'C', 'F', 'G'])
      expect(start.rows[0].source.origins.map((o) => o.account)).toEqual(['A', 'B'])
      expect(start.rows[0].source.reference).toBe(true)
      expect(start.rows[1].source.groupShot).toBe(true)
      const hashes = () =>
        ['A', 'B', 'C', 'F'].map((id) => sha(readFileSync(join(root, `${id}.png`))))
      const before = hashes()
      let state = yield* save(start, edit('A'))
      expect(state.warning).toBe(true)
      expect(yield* Effect.flip(save(start, null))).toMatchObject({ code: 'conflict' })
      state = yield* save(state, edit('C'))
      state = yield* save(state, edit('F', 'evaluate'))
      state = yield* save(state, { ...edit('G', 'review'), h3: 'wrong outfit' })
      expect(state.issues).toEqual([])
      expect(state.warning).toBe(false)
      expect(yield* create().call(resume)).toEqual(state)
      expect((yield* call({ ...resume, partyId: 'Q' })).rows.every((r) => !r.assessment)).toBe(true)
      expect(yield* Effect.flip(publish(state, false))).toMatchObject({ code: 'invalid' })
      const result = yield* publish(state)
      expect(result.history).toMatchObject([{ count: 2, warning: false }])
      expect(hashes()).toEqual(before)
      expect(
        yield* db.number(
          "SELECT count(*) n FROM social_post WHERE caption='Original social caption'"
        )
      ).toBe(1)
      expect(yield* db.number("SELECT count(*) n FROM appearance WHERE item_id='C'")).toBe(2)
      expect((yield* db.metadata).revision).toBe(start.revision)
      const manifest = JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8'))
      expect(manifest.samples.map((s) => s.id)).toEqual(['A', 'C'])
      const [receipt] = readDraft(root).receipts
      expect(receipt.manifest).toEqual(manifest)
      expect(receipt.confirmation).toMatchObject({ use: 'Test only', digest: state.digest })
      expect(receipt.sources.map((s) => s.itemId)).toEqual(['A', 'C', 'F'])
      expect(receipt.sources[0].origins).toHaveLength(2)
      expect(receipt.recipes.map((r) => r.path)).toEqual([
        'h3-image/process-fragment.yaml',
        'krea-raw/dataset.toml',
        'krea-raw/prompts.txt',
        'krea-raw/profile.json'
      ])
      for (const recipe of receipt.recipes) {
        expect(sha(readFileSync(join(target, recipe.path)))).toBe(recipe.sha256)
      }
      for (const [profile, key] of [
        ['h3-image', 'h3'],
        ['krea-raw', 'krea']
      ]) {
        const folder = join(target, profile, 'train')
        expect(readdirSync(folder).sort()).toEqual(['A.png', 'A.txt', 'C.png', 'C.txt'])
        for (const sample of manifest.samples) {
          const file = join(folder, `${sample.id}.png`)
          expect(sha(readFileSync(file))).toBe(sample.sha256)
          expect(readFileSync(file).readUInt32BE(16)).toBe(1024)
          expect(readFileSync(join(folder, `${sample.id}.txt`), 'utf8')).toBe(edit(sample.id)[key])
          expect(lstatSync(file).nlink).toBe(1)
        }
      }
      expect(yield* Effect.flip(publish(result, false))).toMatchObject({ code: 'conflict' })
      const changed = yield* save(result, null, { use: 'Different use' })
      expect(changed.confirmed).toBe(false)
      expect(yield* Effect.flip(publish(changed, false))).toMatchObject({ code: 'invalid' })
      expect((yield* create().call(resume)).history).toEqual(result.history)
    }),
  30_000
)

it.effect(
  'blocks leakage, unresolved subjects, caption errors, stale answers and unreviewed crops',
  () =>
    Effect.gen(function* () {
      const { db, call, save, publish, reconcile, target } = yield* fixture()
      let state = yield* call(resume)
      expect(S.is(M.Crop)({ ...M.wholeImage, left: 100 })).toBe(false)
      state = yield* save(state, { ...edit('C'), crop: M.wholeImage })
      expect(state.issues).toContain('subject')
      state = yield* save(state, { ...edit('C'), krea: 'vbx7 vbx7' })
      expect(state.issues).toContain('caption')
      state = yield* save(state, { ...edit('C'), krea: `vbx7 ${'a'.repeat(510)}` })
      expect(state.issues).toContain('caption')
      state = yield* save(state, edit('C'))
      state = yield* save(state, { ...edit('F', 'evaluate'), session: 'C' })
      expect(state.issues).toContain('leak')
      expect(yield* Effect.flip(publish(state))).toMatchObject({ code: 'invalid' })
      state = yield* save(state, edit('F', 'skip'))
      expect(state.issues).toEqual([])
      yield* db.exec(
        "UPDATE answer_version SET version=version+2 WHERE party_id='P' AND item_id='C'"
      )
      yield* db.advance()
      expect(yield* Effect.flip(publish(state))).toMatchObject({ code: 'changed' })
      const next = yield* call(resume)
      expect(next.rows[1].assessment.edit.decision).toBe('review')
      expect(next.rows[2].assessment.edit.decision).toBe('skip')
      expect(existsSync(target)).toBe(false)
      yield* db.exec("DELETE FROM content WHERE id='C'")
      yield* db.exec('UPDATE library SET generation=generation+1')
      yield* reconcile
      expect((yield* call(resume)).rows.some((r) => r.source.itemId === 'C')).toBe(false)
    }),
  30_000
)

it.effect(
  'protects an empty destination, confirms an unchanged retry and rejects tampered pairs',
  () =>
    Effect.gen(function* () {
      const { call, save, root, create } = yield* fixture()
      const empty = join(root, 'empty')
      mkdirSync(empty)
      const saved = yield* save(yield* call(resume), edit('A'))
      expect(yield* Effect.flip(create(async () => empty).publish(saved))).toMatchObject({
        code: 'conflict'
      })
      expect(readdirSync(empty)).toEqual([])
      const retry = yield* call(resume)
      expect(retry.confirmed).toBe(true)
      expect(retry.history).toEqual([])
      const result = yield* create(async () => join(root, 'retry')).publish(retry, false)
      expect(result.history[0].warning).toBe(true)
      const dir = result.history[0].location
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
      expect(manifest.warning).toBe('no independent evaluation set')
      const file = join(dir, 'h3-image/train/A.txt')
      const duplicate = { ...manifest, samples: [manifest.samples[0], manifest.samples[0]] }
      expect(
        yield* Effect.flip(Effect.tryPromise(() => validatePair(dir, dir, duplicate)))
      ).toBeDefined()
      const cache = join(dir, 'krea-raw/cache/stale')
      writeFileSync(cache, 'stale')
      expect(
        yield* Effect.flip(Effect.tryPromise(() => validatePair(dir, dir, manifest)))
      ).toBeDefined()
      rmSync(cache)
      for (const mutation of [
        () => writeFileSync(`${file}.png`, 'extra'),
        () => {
          rmSync(`${file}.png`)
          writeFileSync(file, 'stale')
        },
        () => rmSync(file)
      ]) {
        mutation()
        expect(
          yield* Effect.flip(Effect.tryPromise(() => validatePair(dir, dir, manifest)))
        ).toBeDefined()
      }
      expect(existsSync(join(root, 'pair'))).toBe(false)
    }),
  30_000
)

it.effect(
  'pages every verified positive and reads only the requested item for previews',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      for (let i = 0; i < 50; i++) {
        yield* insertStill(f, `Z${i}`, Buffer.from(`page-${i}`))
      }
      yield* f.db.advance()
      const inspected = []
      const host = makePartyHost({
        storage: f.storage,
        userData: f.root,
        observeReports: () => () => {},
        queue: { get: () => undefined, list: () => ({ tasks: [], nextCursor: null }) },
        files: {
          close: Effect.void,
          inspect: (path) => {
            inspected.push(path)
            return f.files.inspect(path)
          }
        },
        curation: makeCuration(
          f.root,
          async () => 'ffmpeg',
          async () => f.target
        )
      })
      yield* Effect.addFinalizer(() => host.stop)
      const state = yield* host.curate(resume)
      expect(state.rows).toHaveLength(54)
      inspected.length = 0
      const preview = yield* host.previewCrop({
        ...version(state),
        itemId: 'C',
        crop: edit('C').crop
      })
      expect(preview.rendered.width).toBe(1024)
      expect(inspected).toEqual([join(f.root, 'C.png')])
      expect(
        yield* Effect.flip(host.previewCrop({ ...version(state), itemId: 'D', crop: M.wholeImage }))
      ).toMatchObject({ code: 'changed' })
    }),
  30_000
)

it.effect(
  'links a screenshot to the evaluation group after cropping its frame away',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const screen = fixtureImage('testsrc2=size=1024x1024,pad=2048:1024:1024:0:white')
      yield* insertStill(f, 'screen', screen)
      yield* f.db.exec("INSERT INTO reference VALUES('P','screen',0)")
      yield* f.db.advance()
      let state = yield* f.save(yield* f.call(resume), edit('F', 'evaluate'))
      state = yield* f.save(state, edit('screen'))
      expect(state.issues).not.toContain('leak')
      state = yield* f.save(state, { ...edit('screen'), crop: { ...M.wholeImage, left: 50 } })
      const screenRow = state.rows.find((r) => r.source.itemId === 'screen')
      expect(screenRow).toMatchObject({ reserved: true, duplicate: 'F' })
      expect(state.issues).toContain('leak')
      expect(yield* Effect.flip(f.publish(state))).toMatchObject({ code: 'invalid' })
      expect(existsSync(f.target)).toBe(false)
    }),
  30_000
)

it.effect(
  'rejects changed sources during publication and removes the staging directory',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const state = yield* f.save(yield* f.call(resume), edit('C'))
      const drift = f.create(async () => {
        writeFileSync(join(f.root, 'C.png'), 'replacement')
        return f.target
      })
      expect(yield* Effect.flip(drift.publish(state))).toMatchObject({ code: 'changed' })
      expect(existsSync(f.target)).toBe(false)
      expect(readdirSync(f.root).some((n) => n.startsWith('.vidbee-stills-'))).toBe(false)
      expect(readDraft(f.root).receipts).toEqual([])
      expect((yield* f.call(resume)).confirmed).toBe(false)
    }),
  30_000
)

it.effect(
  'retains approvals without references, renews permission for a crop and purges affected receipts only',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const initial = yield* f.save(yield* f.call(resume), edit('A'))
      yield* f.db.exec('DELETE FROM reference')
      yield* f.db.advance()
      const without = yield* f.call(resume)
      expect(without.digest).toBe(initial.digest)
      expect(without.rows.some((r) => r.source.reference)).toBe(false)
      const result = yield* f.publish(without)
      const cropped = yield* f.save(result, { ...edit('A'), crop: { ...M.wholeImage, right: 90 } })
      expect(cropped.confirmed).toBe(false)
      expect(yield* Effect.flip(f.publish(cropped, false))).toMatchObject({ code: 'invalid' })
      const second = yield* f.save(cropped, edit('C'))
      yield* f.create(async () => join(f.root, 'second')).publish(second)
      yield* f.db.exec("DELETE FROM content WHERE id='C'")
      yield* f.db.exec('UPDATE library SET generation=generation+1')
      yield* f.reconcile
      const cleaned = readDraft(f.root)
      expect(cleaned.stale).toBe(1)
      expect(cleaned.receipts.map((r) => r.location)).toEqual([f.target])
      expect(cleaned.reviews.map((r) => r.edit.itemId)).toEqual(['A'])
      expect(JSON.stringify(cleaned)).not.toContain('C.png')
    }),
  30_000
)

it.effect(
  'keeps every decision when a restart gives the drive another number',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const saved = yield* f.save(yield* f.call(resume), edit('A'))
      yield* f.db.exec(
        `UPDATE occurrence SET stamp='1:'||(CAST(substr(stamp,3) AS INTEGER)+7)||
        substr(stamp,2+instr(substr(stamp,3),':'))`
      )
      yield* f.db.advance()
      const reopened = yield* f.call(resume)
      expect(reopened.digest).toBe(saved.digest)
      expect(reopened.rows).toEqual(saved.rows)
      expect(yield* f.publish(reopened)).toMatchObject({ confirmed: true })
    }),
  30_000
)

it.effect(
  'requires fresh review after a managed restore with the same generation',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      yield* f.storage.backup
      const result = yield* f.publish(yield* f.save(yield* f.call(resume), edit('A')))
      yield* f.storage.restore()
      const db = yield* f.storage.open
      expect((yield* db.metadata).generation).toBe(result.generation)
      const driver = makeCuration(
        f.root,
        async () => 'ffmpeg',
        async () => f.target
      )
      const reopen = curate(resume).pipe(
        Effect.provide(Layer.merge(driver.layer, curationSource({ db, files: f.files })))
      )
      expect(yield* Effect.flip(reopen)).toMatchObject({ code: 'recovery' })
      yield* driver.reconcile(db)
      const restored = yield* reopen
      expect(restored.confirmed).toBe(false)
      expect(restored.rows[0].assessment.edit.decision).toBe('review')
      expect(restored.history).toEqual(result.history)
    }),
  30_000
)

it.effect(
  'removes an interrupted pair after both copies and before the completion marker',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const state = yield* f.save(yield* f.call(resume), edit('A'))
      const snapshot = { ...version(state), sources: state.rows.map((r) => r.source) }
      const selection = freeze(snapshot, readDraft(f.root))
      const writer = makePublisher(
        async () => 'ffmpeg',
        async () => f.target
      )
      const confirmation = { use: state.use, at: 1, operator: 'local', digest: state.digest }
      let checks = 0
      const interrupt = Effect.suspend(() => {
        if (++checks === 1) {
          return Effect.void
        }
        expect(existsSync(join(f.target, 'manifest.json'))).toBe(false)
        for (const sub of ['h3-image', 'krea-raw']) {
          expect(existsSync(join(f.target, sub, 'train', 'A.png'))).toBe(true)
        }
        return Effect.fail(PartyFailure.make({ code: 'cancelled' }))
      })
      expect(
        yield* Effect.flip(writer.publish(snapshot, selection, confirmation, interrupt))
      ).toMatchObject({ code: 'cancelled' })
      expect(checks).toBe(2)
      expect(existsSync(f.target)).toBe(false)
      expect(readDraft(f.root).receipts).toEqual([])
    }),
  30_000
)

it.effect(
  'checks every synthetic original without writing the graph or replacing a saved crop',
  () =>
    Effect.gen(function* () {
      const { root, db, call, save, preview } = yield* fixture()
      const state = yield* save(yield* call(resume), edit('C'))
      const draft = () => readFileSync(join(root, 'party-curation', `${sha(partyId)}.json`))
      const before = draft()
      const writes = yield* db.number('SELECT total_changes() n')
      for (const { source } of state.rows) {
        const { rendered } = yield* preview(state, { itemId: source.itemId, crop: M.wholeImage })
        if (source.itemId === 'C') {
          expect(rendered.width).toBe(2048)
        }
        if (source.itemId === 'G') {
          expect(rendered.detail).toBeLessThan(3)
        }
      }
      expect(yield* db.number('SELECT total_changes() n')).toBe(writes)
      expect(draft()).toEqual(before)
      expect(yield* call(resume)).toEqual(state)
    }),
  60_000
)

it.effect('keeps the same duplicate boundaries for original and crop comparisons', () =>
  Effect.sync(() => {
    const original = {
      width: 512,
      height: 512,
      sha256: sha('one'),
      light: 100,
      detail: 3,
      hash: '0'.repeat(64)
    }
    const other = { ...original, sha256: sha('two'), hash: '1'.repeat(6) + '0'.repeat(58) }
    expect(M.similarStills(original, { ...other, light: 128 })).toBe(true)
    expect(M.similarStills(original, { ...other, light: 129 })).toBe(false)
    expect(M.similarStills(original, { ...other, hash: '1'.repeat(7) + '0'.repeat(57) })).toBe(
      false
    )
    expect(M.similarStills(original, { ...original, light: 255 })).toBe(true)
  })
)

it.effect(
  'audits the existing UTF-8 ceilings and exact trigger rules without adding export gates',
  () =>
    Effect.sync(() => {
      for (const [profile, limit] of [
        ['h3', 4000],
        ['krea', 480]
      ]) {
        const inspect = (text, trigger = 'abc') => M.inspectCaption({ profile, text, trigger })
        const exact = `abc ${'é'.repeat((limit - 4) / 2)}`
        expect(inspect(exact)).toEqual({ limit, bytes: limit, issue: null })
        expect(inspect(`${exact}x`).issue).toBe('captionLong')
        expect(inspect('abc').issue).toBeNull()
        expect(inspect('abc, 雪').issue).toBeNull()
        expect(inspect('').issue).toBe('captionEmpty')
        expect(inspect('abc portrait', 'a b').issue).toBe('triggerFormat')
        for (const text of ['abc_suffix', 'ABC portrait', 'abc, abc', 'prefixabc']) {
          expect(inspect(text).issue).toBe('triggerCount')
        }
        for (const text of [' abc', 'abc ', 'abc\nportrait', 'abc\rportrait', 'abc\0portrait']) {
          expect(inspect(text).issue).toBe('captionFormat')
        }
      }
    })
)
