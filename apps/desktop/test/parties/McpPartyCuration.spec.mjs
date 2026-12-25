import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import { makeCuration } from '../../src/main/lib/legacy/PartyCuration.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { createMcpPartyTools } from '../../src/main/mcp/party-tools.js'

const operations = vi.hoisted(() => ({}))
vi.mock('../../src/main/lib/download-facade', () => ({ downloadEngine: {} }))
vi.mock('../../src/main/lib/parties/PartyOperations', () => ({ partyOperations: operations }))

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const stamp = (path) => physicalStamp(lstatSync(path, { bigint: true }))
const still = (source, size = 640) =>
  execFileSync(
    'ffmpeg',
    `-loglevel error -f lavfi -i ${source}=size=${size}x${size} -frames:v 1 -c:v png -f image2pipe pipe:1`.split(
      ' '
    ),
    { maxBuffer: 16 * 1024 * 1024 }
  )
const check = createMcpPartyTools().find(
  ({ definition }) => definition.name === 'check_party_curation_quality'
)
const measure = (input = {}) =>
  Effect.promise(() => check.execute({ partyId: 'P', ...input }, new AbortController().signal))

/** A person with three verified images, read by the real review and image renderer. */
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-mcp-curation-'))
  const storage = makePartyStorage(root)
  const driver = makeCuration(
    root,
    async () => 'ffmpeg',
    async () => null
  )
  const host = makePartyHost({
    userData: root,
    storage,
    files: {
      inspect: (path) => Effect.sync(() => (existsSync(path) ? stamp(path) : null)),
      verify: () => Effect.never,
      close: Effect.void
    },
    curation: { layer: driver.layer, reconcile: driver.reconcile },
    observeReports: () => () => undefined,
    queue: {
      get: () => undefined,
      starting: () => false,
      list: () => ({ tasks: [], nextCursor: null }),
      subscription: () => null,
      observe: () => () => undefined
    }
  })
  yield* Effect.addFinalizer(() =>
    host.stop.pipe(
      Effect.ensuring(Effect.sync(() => rmSync(root, { recursive: true, force: true })))
    )
  )
  operations.Curate = (input) => host.curate(input)
  operations.PreviewCrop = (input) => host.previewCrop(input)
  const file = (id) => join(root, `${id}.png`)
  const add = (id, source, size) =>
    host.read(
      Effect.fnUntraced(function* ({ db }) {
        const bytes = still(source, size)
        writeFileSync(file(id), bytes)
        yield* db.exec("INSERT INTO content(id,sha,kind) VALUES(?,?,'image')", id, sha(bytes))
        yield* db.exec(
          'INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,1)',
          id,
          id,
          file(id),
          stamp(file(id))
        )
        yield* db.exec("INSERT INTO appearance VALUES('P',?,'appears')", id)
        yield* db.exec("INSERT INTO answer_version VALUES('P',?,1)", id)
        yield* db.advance()
      })
    )
  yield* host.read(({ db }) => db.exec("INSERT INTO party VALUES('P','Rei','person','rei')"))
  for (const [id, source] of [
    ['A', 'testsrc'],
    ['B', 'smptebars'],
    ['C', 'testsrc2']
  ]) {
    yield* add(id, source)
  }
  return { host, file, add }
})

it.live(
  'measures the other images when one file is deleted during the check',
  Effect.fnUntraced(function* () {
    const { file } = yield* fixture()
    const first = yield* measure({ limit: 1 })
    expect(first).toMatchObject({
      images: [{ itemId: 'A', width: 640, height: 640 }],
      progress: { done: 1, total: 3 }
    })
    rmSync(file('B'))
    const last = yield* measure({ cursor: first.next })
    expect(last.images.map(({ itemId }) => itemId)).toEqual(['C'])
    expect(last.failed.map(({ itemId }) => itemId)).toEqual(['B'])
    expect(last).toMatchObject({
      changed: false,
      progress: { done: 3, total: 3, failed: 1 },
      next: null
    })
  }, Effect.scoped),
  60_000
)

it.live(
  'reports a file with damaged content that kept its size and time',
  Effect.fnUntraced(function* () {
    const { host, file } = yield* fixture()
    const { atime, mtime } = lstatSync(file('A'))
    writeFileSync(file('A'), Buffer.alloc(readFileSync(file('A')).length))
    utimesSync(file('A'), atime, mtime)
    yield* host.read(({ db }) =>
      db.exec("UPDATE occurrence SET stamp=? WHERE id='A'", stamp(file('A')))
    )
    const result = yield* measure()
    expect(result.images.map(({ itemId }) => itemId)).toEqual(['B', 'C'])
    expect(result.failed.map(({ itemId }) => itemId)).toEqual(['A'])
    expect(result.next).toBeNull()
  }, Effect.scoped),
  60_000
)

it.live(
  'keeps finished measurements and adds new images when the library changes between calls',
  Effect.fnUntraced(function* () {
    const { host, add } = yield* fixture()
    const first = yield* measure({ limit: 2 })
    yield* add('D', 'testsrc', 720)
    const last = yield* measure({ cursor: first.next })
    expect(last.images).toMatchObject([
      { itemId: 'C', similarTo: [] },
      { itemId: 'D', similarTo: ['A'] }
    ])
    const { revision } = yield* host.currentStatus(1)
    expect(last).toMatchObject({
      changed: true,
      revision,
      progress: { done: 4, total: 4, flagged: 1, failed: 0 },
      next: null
    })
  }, Effect.scoped),
  60_000
)
