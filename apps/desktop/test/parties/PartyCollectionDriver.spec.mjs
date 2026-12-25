import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Stream from 'effect/Stream'
import {
  prepareVideoPublication,
  readCollection
} from '../../src/main/lib/legacy/PartyCollection.driver'
import { exportPartyGraph } from '../../src/main/lib/legacy/PartyExport.driver'
import { pathFailure } from '../../src/main/lib/legacy/PartyPathFailure'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver'

const job = {
  id: 'reader',
  accountId: 'party',
  site: 'instagram',
  handle: 'northline',
  url: 'https://www.instagram.com/northline/',
  listing: 'followers',
  startedAt: 1,
  posts: []
}
const terminal = { type: 'end', status: 'observed', count: 1, reason: null }
const follower = { type: 'follow', account: { native: '7', handle: 'quartz_demo' } }
const publicationConfig = {
  controller: resolve('apps/desktop/resources/party-collection/collect.py'),
  program: 'python3'
}
const videoFixture = (site, path) => ({
  path,
  metadata: JSON.stringify({
    kind: 'video-publication',
    site,
    id: '123',
    timestamp: 150,
    description: 'Original #café #café @quartz',
    comment_count: 0,
    uploader_id: '456',
    uploader: 'northline',
    tags: ['topic', 'café', 'two words'],
    url: 'https://example.invalid/transient?ignore=1'
  })
})
const hasMediaTools = ['exiftool', 'ffmpeg'].every((name) => {
  try {
    execFileSync(name, [name === 'exiftool' ? '-ver' : '-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})
const packets = (path) =>
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      path,
      '-map',
      '0',
      '-c',
      'copy',
      '-f',
      'streamhash',
      '-hash',
      'sha256',
      '-'
    ],
    { encoding: 'utf8' }
  )
for (const [site, page, post] of [
  ['facebook', 'https://www.facebook.com/reel/123', 'reel:123'],
  ['tiktok', 'https://www.tiktok.com/@northline/video/123', '123']
]) {
  it.skipIf(!hasMediaTools)(
    `prepares a fresh ${site} publication and preserves skipped bytes and all streams`,
    async () => {
      const folder = mkdtempSync(join(tmpdir(), 'party-video-'))
      try {
        const path = join(folder, 'a test video.mp4')
        execFileSync('ffmpeg', [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=size=48x48:rate=10:duration=0.3',
          '-f',
          'lavfi',
          '-i',
          'sine=duration=0.3',
          '-c:v',
          'mpeg4',
          '-c:a',
          'aac',
          '-movflags',
          'frag_keyframe+empty_moov+dash',
          path
        ])
        const streams = packets(path)
        const before = readFileSync(path)
        const member = videoFixture(site, path)
        const read = async (started) =>
          JSON.parse(
            await prepareVideoPublication(
              member,
              `${page}?ref=transient`,
              started,
              new AbortController().signal,
              publicationConfig
            )
          )
        expect((await read(Date.now() + 1000)).embedding).toBe('failed')
        expect(readFileSync(path)).toEqual(before)
        const receipt = await read(1)
        expect(receipt).toMatchObject({
          site,
          page,
          post,
          member: '123',
          nativePost: '123',
          publishedAt: 150_000,
          caption: 'Original #café #café @quartz',
          hashtags: ['#café', '#topic'],
          commentCount: 0,
          author: { native: '456', handle: site === 'facebook' ? null : 'northline' },
          postTags: [],
          fileTags: []
        })
        expect(['quicktime', 'xmp']).toContain(receipt.embedding)
        expect(JSON.stringify(receipt)).not.toContain('transient')
        const fields = JSON.parse(
          execFileSync('exiftool', ['-j', '-G1', '-XMP-dc:Source', '-ItemList:Comment', path], {
            encoding: 'utf8'
          })
        )[0]
        expect(
          fields[receipt.embedding === 'quicktime' ? 'ItemList:Comment' : 'XMP-dc:Source']
        ).toBe(page)
        expect(packets(path)).toBe(streams)
        const final = statSync(path, { bigint: true })
        expect(await read(Date.now() + 1000)).toEqual(receipt)
        expect(statSync(path, { bigint: true }).ctimeNs).toBe(final.ctimeNs)
        expect(readdirSync(folder)).toEqual(['a test video.mp4'])
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    },
    20_000
  )
}
it('keeps writer failure separate from the download and rejects mismatched publication IDs', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'party-video-'))
  try {
    const path = join(folder, 'fixture.mp4')
    writeFileSync(path, 'existing result')
    const run = (id) =>
      prepareVideoPublication(
        videoFixture('facebook', path),
        `https://www.facebook.com/reel/${id}`,
        1,
        new AbortController().signal,
        { ...publicationConfig, program: join(folder, 'absent') }
      )
    expect(JSON.parse(await run('123'))).toMatchObject({ embedding: 'failed', post: 'reel:123' })
    await expect(run('456')).rejects.toMatchObject({ code: 'unavailable' })
    expect(readFileSync(path, 'utf8')).toBe('existing result')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
const setup = (run) =>
  Effect.scoped(
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'party-reader-'))
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => rmSync(root, { recursive: true, force: true }))
      )
      const controller = join(root, 'reader.py')
      const configuration = { program: 'python3', controller, destination: root }
      const stream = (body) => {
        writeFileSync(
          controller,
          `import json,sys,os,time\njob=json.loads(sys.stdin.readline())\n${body}`
        )
        return readCollection(job, () => configuration)
      }
      yield* run({ root, stream, configuration })
    })
  )

it.effect(
  'decodes bounded frames, keeps one private input and rejects missing or extra terminal records',
  () =>
    setup(({ stream }) =>
      Effect.gen(function* () {
        const good = stream(
          [
            "assert set(job)=={'site','handle','listing','posts','destination'}",
            "assert job['handle']=='northline' and job['listing']=='followers'",
            "print('sensitive upstream output',file=sys.stderr)",
            `print(${JSON.stringify(JSON.stringify(follower))})`,
            `print(${JSON.stringify(JSON.stringify(terminal))})`
          ].join('\n')
        )
        expect(yield* Stream.runCollect(good)).toEqual([follower, terminal])
        for (const invalid of [
          "print('private-trace')",
          "print('x'*1048577)",
          "print('{}')",
          'sys.exit(1)',
          `print(${JSON.stringify(JSON.stringify(follower))})`,
          `print(${JSON.stringify(JSON.stringify(terminal))})\nprint("{}")`,
          `print(${JSON.stringify(JSON.stringify(terminal))})\nsys.exit(2)`
        ]) {
          const result = yield* Effect.exit(Stream.runCollect(stream(invalid)))
          expect(Exit.isFailure(result)).toBe(true)
          expect(Cause.squash(result.cause)).toMatchObject({
            _tag: 'PartyFailure',
            code: 'unavailable'
          })
          expect(String(Cause.squash(result.cause))).not.toContain('private-trace')
        }
      })
    )
)

it.live('closing a stream stops its waiting controller and downloader process group', () =>
  setup(({ root, stream }) =>
    Effect.gen(function* () {
      const body = [
        'import subprocess',
        "root=job['destination']",
        "script=\"import pathlib,signal,sys,time; p=pathlib.Path(sys.argv[1]); signal.signal(signal.SIGTERM,lambda *_:(p.joinpath('stopped').touch(),sys.exit(0))); p.joinpath('ready').touch(); time.sleep(30)\"",
        "worker=subprocess.Popen([sys.executable,'-I','-B','-c',script,root])",
        "while not os.path.exists(os.path.join(root,'ready')): time.sleep(.01)",
        `print(${JSON.stringify(JSON.stringify(follower))},flush=True)`,
        'worker.wait()'
      ].join('\n')
      const first = yield* Stream.runCollect(stream(body).pipe(Stream.take(1)))
      expect(first).toEqual([follower])
      for (let i = 0; i < 100 && !existsSync(join(root, 'stopped')); i++) {
        yield* Effect.sleep(10)
      }
      expect(existsSync(join(root, 'stopped'))).toBe(true)
    })
  )
)

it.effect('runs the packaged Python protocol with a synthetic nonrecursive follower listing', () =>
  setup(({ root, configuration }) =>
    Effect.gen(function* () {
      const gallery = join(root, 'fake-gallery')
      writeFileSync(
        gallery,
        [
          '#!/usr/bin/env python3',
          'import sys,json',
          "assert '--dump-json' in sys.argv and '--resolve-json' not in sys.argv",
          "assert sys.argv[-1]=='https://www.instagram.com/northline/followers/'",
          "row=[6,'https://www.instagram.com/quartz_demo/',{'username':'quartz_demo','id':'7','ignored':'discard'}]",
          'print(json.dumps([row,row]))'
        ].join('\n'),
        { mode: 0o700 }
      )
      const events = yield* Stream.runCollect(
        readCollection(job, () => ({
          ...configuration,
          gallery,
          controller: resolve('apps/desktop/resources/party-collection/collect.py')
        }))
      )
      expect(events).toEqual([follower, terminal])
      expect(readdirSync(join(root, 'instagram'))).toEqual([])
    })
  )
)

it.effect('rejects mismatched, substituted and external file versions from the controller', () =>
  setup(({ root, stream }) =>
    Effect.gen(function* () {
      const folder = join(root, 'instagram')
      mkdirSync(folder)
      const metadata = {
        site: 'instagram',
        page: 'https://www.instagram.com/p/Quartz/',
        post: 'Quartz',
        nativePost: '1',
        member: '2',
        ordinal: 1,
        expected: 1,
        publishedAt: null,
        author: { native: null, handle: 'northline' },
        caption: '',
        hashtags: [],
        commentCount: null,
        coauthors: [],
        fileTags: [],
        postTags: [],
        embedding: 'exif'
      }
      for (const path of [join(root, 'fixture.jpg'), join(folder, 'fixture.jpg')]) {
        writeFileSync(path, 'bytes')
        const member = {
          type: 'member',
          metadata,
          path,
          stamp: 'mismatched',
          sha256: '0'.repeat(64),
          bytes: 5,
          savedAt: 1
        }
        const test = stream(
          'print(' +
            JSON.stringify(JSON.stringify(member)) +
            ')\nprint(' +
            JSON.stringify(JSON.stringify(terminal)) +
            ')'
        )
        const result = yield* Effect.exit(Stream.runCollect(test))
        expect(Exit.isFailure(result)).toBe(true)
        expect(readFileSync(path, 'utf8')).toBe('bytes')
      }
    })
  )
)

it('exports only a stable private snapshot, never overwriting an existing target', async () => {
  const root = mkdtempSync(join(tmpdir(), 'party-graph-export-'))
  const storage = makePartyStorage(root)
  try {
    await Effect.runPromise(storage.open)
    const writable = new Database(join(root, 'parties.db'))
    try {
      writable.exec(
        "WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<900) INSERT INTO party SELECT printf('p%d',n),'Quartz','person',printf('request%d',n) FROM ids"
      )
      const file = join(root, 'export.jsonld')
      const pending = exportPartyGraph(root, file)
      writable.exec('UPDATE library SET revision=revision+1')
      await expect(pending).rejects.toMatchObject({ code: 'changed' })
      expect(existsSync(file)).toBe(false)
      const absent = await exportPartyGraph(root, join(root, 'absent', 'export.jsonld')).catch(
        pathFailure
      )
      expect(absent).toMatchObject({ code: 'folder' })
      const controller = new AbortController()
      controller.abort()
      await expect(exportPartyGraph(root, file, controller.signal)).rejects.toThrow()
      expect(existsSync(file)).toBe(false)
      const result = await exportPartyGraph(root, file)
      expect(result.nodes).toBeGreaterThanOrEqual(900)
      expect(statSync(file).mode.toString(8).slice(-3)).toBe('600')
      const snapshot = readFileSync(file, 'utf8')
      expect(JSON.parse(snapshot)['@graph']).toHaveLength(result.nodes)
      await expect(exportPartyGraph(root, file)).rejects.toThrow()
      expect(readFileSync(file, 'utf8')).toBe(snapshot)
      expect(readdirSync(root).filter((f) => f.endsWith('.part'))).toEqual([])
    } finally {
      writable.close()
    }
  } finally {
    storage.close()
    rmSync(root, { recursive: true, force: true })
  }
})
