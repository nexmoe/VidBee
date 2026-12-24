// Offline intake for a single, explicitly supplied directory. No profile lookup or desktop launch.
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, rmSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { releaseHandle, runtimeForHandle } from '@vidbee/db/legacy'
import { LiteralKit } from '@vidbee/schema/LiteralKit'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { freeze } from '../../apps/desktop/src/main/lib/legacy/PartyCuration.driver.ts'
import { fingerprint, sha } from '../../apps/desktop/src/main/lib/legacy/PartyRendition.driver.ts'
import { makePartyStorage } from '../../apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts'
import { curationSource } from '../../apps/desktop/src/main/lib/parties/PartyCuration.ts'
import { PartyCurationSource } from '../../apps/desktop/src/main/lib/parties/PartyCuration.service.ts'
import { fileVersion } from '../../apps/desktop/src/main/lib/parties/PartyEvidence.ts'
import { physicalStamp } from '../../apps/desktop/src/main/lib/parties/PartyFilesNode.ts'
import { makeStore } from '../../apps/desktop/src/main/lib/parties/PartyStore.ts'
import { Draft, Source } from '../../apps/desktop/src/shared/PartyCuration.model.ts'
import { blankBatch, summarizePilot, summarizeWorksheet } from './curation-pilot.mjs'

const partyId = 'pilot'
const prefix = 'vidbee-curation-pilot-'
const Verdicts = S.Array(S.Struct({
  sha: Source.fields.sha,
  copies: S.Array(S.String.check(S.isPattern(/^still-[0-9]+\.(png|jpe?g|webp)$/))).check(S.isMinLength(1)),
  verdict: LiteralKit(['unjudged', 'appears', 'absent'])
})).check(S.isMinLength(1))
const decode = schema => S.decodeUnknownSync(schema, { onExcessProperty: 'error' })

function requirePilot(condition, reason) {
  if (!condition) throw Error(reason)
}
function file(path) {
  const stat = lstatSync(path)
  requirePilot(realpathSync(path) === path && stat.isFile() && stat.nlink === 1, 'Expected an isolated file')
  return stat
}
const read = path => {
  file(path)
  return readFileSync(path)
}
const write = (path, bytes) => writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
const record = (path, value) => write(path, JSON.stringify(value, null, 2) + '\n')
const stamp = path => physicalStamp(lstatSync(path, { bigint: true }))
// A restart can give the drive another number, which must not count as changed evidence.
const steady = rows => rows.map(row => 'stamp' in row ? { ...row, stamp: fileVersion(row.stamp) } : row)

function inventory(root) {
  const media = join(root, 'stills')
  requirePilot(realpathSync(media) === media, 'Unexpected media location')
  const entries = readdirSync(media).sort().map(name => ({ name, sha: sha(read(join(media, name))) }))
  return Object.values(Object.groupBy(entries, entry => entry.sha)).map(group => ({
    sha: group[0].sha, copies: group.map(entry => entry.name), verdict: 'unjudged'
  }))
}

export function preparePilot(folder) {
  requirePilot(realpathSync(folder) === folder && lstatSync(folder).isDirectory(), 'Expected a canonical folder')
  const names = readdirSync(folder).filter(name => /\.(png|jpe?g|webp)$/i.test(name)).sort()
  requirePilot(names.length > 0, 'No pilot stills')
  const root = mkdtempSync(join(realpathSync(tmpdir()), prefix))
  try {
    const media = join(root, 'stills')
    mkdirSync(media, { mode: 0o700 })
    for (const [index, name] of names.entries()) {
      const source = join(folder, name)
      const size = file(source).size
      requirePilot(size > 0 && size <= 96 * 1024 * 1024, 'Unsupported image size')
      const bytes = read(source)
      const ext = extname(name).toLowerCase()
      const matches = ext === '.png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : ext === '.webp' ? bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
        : bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
      requirePilot(matches, 'Unexpected still format')
      write(join(media, 'still-' + String(index + 1).padStart(4, '0') + ext), bytes)
    }
    const sheet = decode(Verdicts)(inventory(root))
    record(join(root, 'appearances.json'), sheet)
    return root
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}

function checkedSheet(root) {
  requirePilot(basename(root).startsWith(prefix) && realpathSync(root) === root &&
    (lstatSync(root).mode & 0o077) === 0, 'Expected a private pilot workspace')
  const sheet = decode(Verdicts)(JSON.parse(read(join(root, 'appearances.json'))))
  const unjudged = sheet.map(row => ({ ...row, verdict: 'unjudged' }))
  requirePilot(fingerprint(unjudged) === fingerprint(inventory(root)), 'Pilot files or sheet changed')
  return sheet
}

const populate = Effect.fnUntraced(function* (db, root, sheet) {
  yield* db.exec("INSERT INTO party VALUES(?,'Pilot subject','person',?)", partyId, partyId)
  for (const [index, row] of sheet.entries()) {
    const id = 'item-' + (index + 1)
    yield* db.exec("INSERT INTO content(id,sha,kind) VALUES(?,?,'image')", id, row.sha)
    for (const name of row.copies) {
      const path = join(root, 'stills', name)
      yield* db.exec('INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,1)',
        name, id, path, stamp(path))
    }
    if (row.verdict !== 'unjudged') {
      yield* db.exec('INSERT INTO appearance VALUES(?,?,?)', partyId, id, row.verdict)
      yield* db.exec('INSERT INTO answer_version VALUES(?,?,1)', partyId, id)
    }
  }
  yield* db.advance()
})

export async function seedPilot(root) {
  const sheet = checkedSheet(root)
  const profile = join(root, 'userdata')
  mkdirSync(profile, { mode: 0o700 })
  const storage = makePartyStorage(profile)
  try {
    const db = await Effect.runPromise(storage.open)
    await Effect.runPromise(db.write(populate(db, root, sheet)))
  } finally {
    storage.close()
  }
  const { seal, report } = await inspectPilot(root, sheet)
  record(join(root, 'baseline.json'), seal)
  record(join(root, 'worksheet.json'), [blankBatch])
  return { ...report, effort: summarizeWorksheet([blankBatch], report) }
}

// Query a disposable copy. The real draft resume path can write invalidations.
async function inspectPilot(root, sheet) {
  const profile = join(root, 'userdata')
  const path = join(profile, 'parties.db')
  requirePilot(!['-wal', '-shm', '-journal'].some(suffix => existsSync(path + suffix)), 'Close the pilot first')
  const scratch = mkdtempSync(join(tmpdir(), 'vidbee-pilot-report-'))
  let handle
  try {
    const copy = join(scratch, 'snapshot.db')
    write(copy, read(path))
    handle = new Database(copy, { fileMustExist: true })
    handle.pragma('query_only=ON')
    const db = runtimeForHandle(handle).runSync(makeStore())
    const files = {
      inspect: path => Effect.sync(() => {
        requirePilot(path === join(root, 'stills', basename(path)), 'Unexpected occurrence')
        file(path)
        return stamp(path)
      })
    }
    const snapshot = await Effect.runPromise(Effect.gen(function* () {
      const source = yield* PartyCurationSource
      return yield* source.snapshot(partyId)
    }).pipe(Effect.provide(curationSource({ db, files }))))
    const tables = ['party', 'content', 'occurrence', 'appearance', 'answer_version', 'exclusion',
      'reference', 'account', 'claim', 'observation', 'social_post', 'social_member']
    const graph = tables.map(table => steady(handle.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()))
    const sources = snapshot.sources.map(source => ({ ...source, copies: steady(source.copies) }))
    const { ino, birthtimeNs } = lstatSync(path, { bigint: true })
    const library = sha(ino + '/' + birthtimeNs)
    const seal = fingerprint([library, sheet, graph, snapshot.generation, sources])
    const draftPath = join(profile, 'party-curation', sha(partyId) + '.json')
    const draft = existsSync(draftPath) ? decode(Draft)(JSON.parse(read(draftPath))) : {
      partyId, library, generation: snapshot.generation, draftVersion: 0, reviews: [], receipts: [],
      confirmation: null, trigger: '', use: '', stale: 0
    }
    requirePilot(draft.partyId === partyId && draft.library === library &&
      draft.generation === snapshot.generation, 'Draft belongs to another library')
    const { dashboard } = freeze(snapshot, draft)
    const report = summarizePilot(dashboard)
    const intake = Object.fromEntries(['unjudged', 'absent', 'appears'].map(verdict =>
      [verdict, sheet.filter(row => row.verdict === verdict).length]))
    requirePilot(report.eligible === intake.appears, 'Eligibility changed')
    return { seal, report: { intake, ...report } }
  } finally {
    if (handle) {
      releaseHandle(handle)
      handle.close()
    }
    rmSync(scratch, { recursive: true, force: true })
  }
}

export async function reportPilot(root) {
  const { report, seal } = await inspectPilot(root, checkedSheet(root))
  requirePilot(seal === JSON.parse(read(join(root, 'baseline.json'))), 'Pilot evidence changed')
  const worksheet = JSON.parse(read(join(root, 'worksheet.json')))
  return { ...report, effort: summarizeWorksheet(worksheet, report) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , action, path] = process.argv
  if (process.argv.length !== 4 || !['prepare', 'seed', 'report'].includes(action)) {
    console.error('Usage: node --import tsx scripts/party-library/curation-pilot.entry.mjs prepare|seed|report DIRECTORY')
    process.exitCode = 1
  } else {
    try {
      const root = resolve(path)
      const result = action === 'prepare' ? preparePilot(root)
        : action === 'seed' ? await seedPilot(root) : await reportPilot(root)
      console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
    } catch {
      console.error('Pilot failed. Check the private directory, input formats, verdicts, worksheet and closed profile. No report issued.')
      process.exitCode = 1
    }
  }
}
