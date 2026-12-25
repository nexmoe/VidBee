import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { beforeAll, expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Stream from 'effect/Stream'
import { build } from 'esbuild'
import { vi } from 'vitest'
import { partyHandlers } from '../../src/main/ipc/PartyRpc.layer.js'
import {
  makeFileMover,
  makeMediaDestinations
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { exportPartyGraph } from '../../src/main/lib/legacy/PartyExport.driver.js'
import { makePartyFolders } from '../../src/main/lib/legacy/PartyFolders.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyFilesWithWorker } from '../../src/main/lib/parties/PartyFiles.driver.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import {
  partyQueueReady,
  startPartyHost,
  stopPartyHost
} from '../../src/main/lib/parties/PartyHost.entry.js'
import { toLocalFileSrc } from '../../src/renderer/src/lib/local-file-src.js'
import {
  hasNewLinks,
  linkMedia as linkFromScreen,
  undoLink
} from '../../src/renderer/src/pages/parties/PartyMediaLinks.model.js'
import {
  bindPartyDocument,
  isPartyClientAvailable,
  partyClient
} from '../../src/renderer/src/runtime/PartyClient.entry.js'
import {
  DesktopPartiesRpcs,
  DesktopTranscriptRpcs,
  TranscriptCapabilityRpcs
} from '../../src/shared/Desktop.rpc.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'
import { PartyRpcs } from '../../src/shared/Parties.rpc.js'
import { parsePartyProfile } from '../../src/shared/PartySourceUrls.model.js'
import { SubscriptionRpcs } from '../../src/shared/subscriptions/Subscription.rpc.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'
import { makeMergedTransport } from '../RendererI4MergedTransportTest.entry.js'

const instagram = 'https://www.instagram.com/northline/'
const stage = 'https://www.instagram.com/p/StageSet/'
const afterHours = 'https://www.instagram.com/p/AfterHours/'
const x = 'https://x.com/northline'
const recap = 'https://x.com/northline/status/123'
const soundcheck = 'https://x.com/northline/status/456'
const pinProfile = 'https://www.pinterest.com/northline/'
const failure = (code) => ({ _tag: 'PartyFailure', code })

const strictHandlers = (group, overrides = {}) =>
  group.toLayer(
    Object.fromEntries(
      [...group.requests.keys()].map((tag) => [
        tag,
        overrides[tag] ?? (() => Effect.die(new Error(`Unexpected ${tag} fixture call`)))
      ])
    )
  )

const success = (value) => Effect.succeed({ exit: { _tag: 'Success', value }, cuts: [] })
const feed = {
  sourceUrl: instagram,
  feedUrl: instagram,
  platform: 'instagram',
  sourceKind: 'profile',
  profileOwner: 'northline',
  availableCategories: ['tagged']
}
const cloudModels = { defaultModelId: 'fixture', models: [] }
const mounts = {
  parties: partyHandlers,
  subscriptions: () =>
    strictHandlers(SubscriptionRpcs, {
      'Subscriptions.Resolve': ({ url }) => {
        expect(url).toBe(instagram)
        return success(feed)
      }
    }),
  transcript: () =>
    strictHandlers(TranscriptCapabilityRpcs, {
      'Transcript.GetCloudModels': () => success(cloudModels)
    })
}

let workerSource
beforeAll(async () => {
  const result = await build({
    entryPoints: [
      fileURLToPath(
        new URL('../../src/main/lib/parties/PartyFilesWorker.entry.ts', import.meta.url)
      )
    ],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node'
  })
  workerSource = result.outputFiles[0].text
})

const fixture = Effect.fnUntraced(
  function* (reader, portraits, recoverDownload, previewDownload, downloads, pictures) {
    const root = mkdtempSync(join(tmpdir(), 'vidbee-party-integration-'))
    yield* Effect.addFinalizer(() =>
      fromPromise(async () => {
        try {
          await stopPartyHost()
        } finally {
          rmSync(root, { force: true, recursive: true })
        }
      })
    )
    const tasks = new Map()
    const starting = new Set()
    const subscriptions = new Map()
    const originals = new Map()
    const hashes = []
    let reads = Promise.resolve()
    let scans = 0
    let queueListener
    let reportListener

    const boot = (ports = {}) => {
      const files = makePartyFilesWithWorker(() => new Worker(workerSource, { eval: true }))
      startPartyHost({
        ...ports,
        userData: root,
        storage: makePartyStorage(root),
        portraits,
        pictures,
        recoverDownload,
        previewDownload,
        downloads,
        ...(reader && {
          collection: {
            read: reader,
            exportGraph: Effect.promise((signal) =>
              exportPartyGraph(root, join(root, 'graph.jsonld'), signal)
            )
          }
        }),
        files: {
          inspect: files.inspect,
          verify: (path, stamp, priority) =>
            Effect.sync(() => hashes.push({ path, priority })).pipe(
              Effect.andThen(Effect.promise(() => reads)),
              Effect.andThen(files.verify(path, stamp, priority))
            ),
          close: Effect.promise(files.stop)
        },
        observeReports: (listener) => {
          reportListener = listener
          return () => {
            reportListener = undefined
          }
        },
        queue: {
          get: (id) => tasks.get(id),
          starting: (id) => starting.has(id),
          list: (cursor) => {
            expect(cursor).toBeNull()
            scans++
            return {
              tasks: [...tasks.values()].filter(({ status }) => status === 'completed'),
              nextCursor: null
            }
          },
          subscription: (_taskId, id) => subscriptions.get(id) ?? null,
          observe: (complete, removed) => {
            queueListener = { complete, removed }
            return () => {
              queueListener = undefined
            }
          }
        }
      })
      partyQueueReady()
    }
    const complete = (task) => {
      tasks.set(task.id, task)
      queueListener?.complete()
    }
    const clear = () => {
      const ids = [...tasks.keys()]
      tasks.clear()
      for (const id of ids) {
        queueListener?.removed(id)
      }
    }
    const report = (task, paths, attemptId = `${task.id}-dispatch-${task.attempt}`) =>
      reportListener({
        taskId: task.id,
        createdAt: task.createdAt,
        attemptId,
        members: paths.map((path) => ({
          path,
          stamp: physicalStamp(lstatSync(path, { bigint: true }))
        }))
      })

    const media = (name, bytes = name) => {
      const path = join(root, name)
      const original = Buffer.from(bytes)
      writeFileSync(path, original)
      originals.set(path, original)
      return path
    }
    const json = (directory, value) => {
      mkdirSync(join(root, directory), { recursive: true })
      writeFileSync(join(root, directory, 'northline.json'), JSON.stringify(value))
    }
    const inspectStore = (query) => {
      const db = new Database(join(root, 'parties.db'), { readonly: true, fileMustExist: true })
      try {
        return db.prepare(query).all()
      } finally {
        db.close()
      }
    }
    return {
      root,
      tasks,
      starting,
      subscriptions,
      hashes,
      /** Keep files from being read until the returned function is called. */
      holdReads: () => {
        const gate = Promise.withResolvers()
        reads = gate.promise
        return gate.resolve
      },
      scans: () => scans,
      boot,
      complete,
      clear,
      report,
      media,
      json,
      inspectStore,
      checkBytes: () => {
        for (const [path, bytes] of originals) {
          expect(readFileSync(path)).toEqual(bytes)
        }
      },
      restart: async () => {
        await stopPartyHost()
        boot()
      }
    }
  }
)

const mount = Effect.fnUntraced(function* (role = 'visible', options = mounts) {
  const transport = yield* makeMergedTransport(role, undefined, options)
  const release = bindPartyDocument(transport.document)
  yield* Effect.addFinalizer(() => Effect.sync(release))
  return { transport, release }
})

// A busy machine can need more than the default second for a scan.
const settled = (call) =>
  vi.waitFor(
    async () => {
      const status = await call('Status', {})
      expect(status).toMatchObject({ scanning: false, lastRefresh: expect.any(Number) })
      return status
    },
    { timeout: 15_000 }
  )

const refresh = async (call) => {
  await call('Refresh', {})
  return settled(call)
}

const client = async () => {
  const api = await partyClient()
  expect(Object.keys(api).sort()).toEqual([...PartyRpcs.requests.keys()].sort())
  return (name, input = {}) => api[`Parties.${name}`](input)
}

const create = (call, name = 'Northline', kind = 'collective') =>
  call('Create', { name, kind, requestId: `fixture-${name.trim()}` })

const link = async (call, partyId, urls) => {
  // A scan that is still running would make the preview stale.
  await settled(call)
  const preview = await call('PreviewAccounts', { action: 'link', partyId, urls })
  expect(preview.token).toEqual(expect.any(String))
  await call('ApplyAccounts', { token: preview.token })
  await settled(call)
  return preview
}

const request = (partyId, { id, version }) => ({ partyId, itemId: id, version })
const paths = (page) => page.rows.map(({ path }) => path).sort()
const byPath = (page, path) => {
  const row = page.rows.find((candidate) => candidate.path === path)
  expect(row, path).toBeDefined()
  return row
}

const completed = (
  id,
  url,
  filePath,
  { kind = 'social-media', options, subscriptionId, output } = {}
) => ({
  id,
  kind,
  parentId: null,
  input: { kind, url, ...(options && { options }), ...(subscriptionId && { subscriptionId }) },
  priority: 0,
  groupKey: 'fixture',
  status: 'completed',
  prevStatus: 'running',
  statusReason: null,
  enteredStatusAt: 3,
  attempt: 1,
  maxAttempts: 3,
  nextRetryAt: null,
  progress: {
    percent: 100,
    bytesDownloaded: null,
    bytesTotal: null,
    etaMs: null,
    speedBps: null,
    ticks: 0
  },
  output: { filePath, size: 1, durationMs: null, sha256: null, ...output },
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 3
})

const instagramFixture = (f) => {
  const a = f.media('2026-12-16_101.jpg', 'stage A')
  const b = f.media('2026-12-16_102.jpg', 'stage B')
  const z = f.media('2026-12-16_103.jpg', 'unrelated Z')
  f.json('instagram-profiles', {
    inspectionId: 'northline',
    expiresAt: 1,
    complete: true,
    profile: { username: 'northline', profileUrl: instagram },
    categories: [
      {
        category: 'tagged',
        state: 'ready',
        sourceCount: 2,
        assetCount: 3,
        items: [
          { id: stage, url: stage, assetIds: ['101', '102'], assetCount: 2 },
          { id: afterHours, url: afterHours, assetIds: ['104'], assetCount: 1 }
        ]
      }
    ],
    totalSourceCount: 2,
    totalAssetCount: 3
  })
  const task = completed('stage', stage, a, {
    kind: 'instagram-profile-category',
    options: {
      expectedAssetCount: 2,
      sourceContext: {
        version: 1,
        site: 'instagram',
        account: instagram,
        listing: 'tagged',
        post: stage
      }
    },
    output: { fileCount: 2 }
  })
  return { a, b, z, task }
}

const xFixture = (f, a, z) => {
  const copy = f.media('recap.jpg', readFileSync(a))
  const video = f.media('soundcheck.mp4', 'synthetic video')
  const manifestPath = join(f.root, 'social.sqlite')
  const db = new Database(manifestPath)
  try {
    db.exec('CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT)')
    const insert = db.prepare('INSERT INTO assets VALUES (?, ?)')
    insert.run('twitter:123:1:image', copy)
    insert.run('twitter:1234:1:image', z)
  } finally {
    db.close()
  }
  f.json('social-profiles', {
    platform: 'x',
    profileUrl: x,
    owner: 'northline',
    updatedAt: 1,
    categories: {
      media: {
        state: 'complete',
        items: [
          { id: '123', url: recap, author: 'northline', images: 1, videos: 0 },
          { id: '456', url: soundcheck, author: 'northline', images: 0, videos: 1 }
        ]
      }
    }
  })
  return {
    copy,
    video,
    tasks: [
      completed('recap', 'https://x.com/i/web/status/123', manifestPath, {
        output: {
          collectionSummary: {
            posts: 1,
            images: 1,
            videos: 0,
            downloaded: 1,
            existing: 0,
            failed: 0,
            totalSize: 1,
            reason: 'exhausted',
            manifestPath,
            startedAt: 1
          }
        }
      }),
      completed('soundcheck', soundcheck, video)
    ]
  }
}

const pendingPaths = (f) =>
  f.inspectStore('SELECT path FROM pending_member ORDER BY path').map(({ path }) => path)

it.effect(
  'T4 negotiates real Parties handlers and survives another window, reload and a failed store',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const f = yield* fixture()
        expect([...DesktopPartiesRpcs.requests.keys()].sort()).toEqual(
          [...DesktopTranscriptRpcs.requests.keys(), ...PartyRpcs.requests.keys()].sort()
        )
        const missing = yield* Effect.exit(
          Effect.scoped(
            makeMergedTransport('visible', undefined, {
              ...mounts,
              parties: Layer.empty
            })
          )
        )
        expect(Exit.isFailure(missing) && Cause.squash(missing.cause)).toMatchObject({
          message: expect.stringMatching(/^Missing capability handler: Parties\./)
        })

        const legacy = yield* makeMergedTransport('visible')
        const releaseLegacy = bindPartyDocument(legacy.document)
        yield* Effect.addFinalizer(() => Effect.sync(releaseLegacy))
        yield* fromPromise(async () => {
          expect(await isPartyClientAvailable()).toBe(false)
          await expect(partyClient()).rejects.toMatchObject({ reason: 'UnknownProcedure' })
          expect(await legacy.runFoundation(legacy.document.calls.app.getPlatform)).toBe('linux')
          expect(legacy.inputs.some(({ message }) => message.tag?.startsWith('Parties.'))).toBe(
            false
          )
        })

        f.boot()
        const { transport: first, release } = yield* mount()
        const firstCall = yield* fromPromise(client)
        const party = yield* fromPromise(async () => {
          expect(await isPartyClientAvailable()).toBe(true)
          await expect(firstCall('Find', { limit: 0 })).rejects.toThrow('Schema validation failed')
          expect(first.inputs.some(({ message }) => message.tag === 'Parties.Find')).toBe(false)
          const party = await create(firstCall)
          expect(party).toMatchObject({ name: 'Northline', kind: 'collective', accounts: 0 })
          await expect(
            firstCall('Create', {
              name: 'Changed',
              kind: 'collective',
              requestId: 'fixture-Northline'
            })
          ).rejects.toMatchObject(failure('conflict'))
          expect(
            first.inputs.find(({ message }) => message.tag === 'Parties.Create')?.message.payload
          ).toMatchObject({ name: 'Northline', kind: 'collective', requestId: 'fixture-Northline' })
          return party
        })
        const { transport: second } = yield* mount()
        const secondCall = yield* fromPromise(client)
        yield* fromPromise(async () => {
          expect(await secondCall('Get', { partyId: party.id })).toEqual(party)
          await create(secondCall, 'Rei', 'person')
          expect((await firstCall('Find', { limit: 1 })).total).toBe(2)
          expect(first.counters().connections).toBe(1)
          expect(second.counters().connections).toBe(1)
          await Promise.resolve(first.document.close())
          release()
          expect((await secondCall('Find', { search: 'Rei' })).total).toBe(1)
        })
        const { transport: reload } = yield* mount()
        yield* fromPromise(async () => {
          expect(await (await client())('Get', { partyId: party.id })).toEqual(party)
          expect(reload.counters().connections).toBe(1)
        })

        const { transport: hidden } = yield* mount('capture')
        expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
        const forged = yield* Effect.exit(
          hidden.graph.capabilities.client['Parties.Create']({
            name: 'Forged',
            kind: 'person',
            requestId: 'forged'
          })
        )
        expect(Exit.isFailure(forged)).toBe(true)
        expect(hidden.inputs.some(({ message }) => message.tag === 'Parties.Create')).toBe(true)

        const other = second.graph.capabilities.client
        const subscription = yield* other['Subscriptions.Resolve']({ url: instagram })
        expect(subscription).toEqual({ exit: { _tag: 'Success', value: feed }, cuts: [] })
        const transcript = yield* other['Transcript.GetCloudModels']({ dependencies: {} })
        expect(transcript).toEqual({ exit: { _tag: 'Success', value: cloudModels }, cuts: [] })

        yield* fromPromise(async () => {
          expect((await secondCall('Find')).total).toBe(2)
          await secondCall('Recovery', { action: 'backup' })
          await stopPartyHost()
          writeFileSync(join(f.root, 'parties.db'), 'synthetic corrupt sqlite')
          f.boot()
          await expect(secondCall('Status')).rejects.toMatchObject(failure('unavailable'))
          expect(await second.runFoundation(second.document.calls.app.getPlatform)).toBe('linux')
          expect(await second.facade.download.getQueueStatus()).toEqual({ active: 0, pending: 1 })
          await secondCall('Recovery', { action: 'restore' })
          expect((await secondCall('Find')).total).toBe(2)
          expect(readFileSync(join(f.root, 'party-recovery', 'damaged.db'), 'utf8')).toBe(
            'synthetic corrupt sqlite'
          )
          expect(await second.facade.download.getQueueStatus()).toEqual({ active: 0, pending: 1 })
        })
      })
    )
)

it.effect('stores a library photo or picked file as a party profile picture across restart', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fromLibrary = 'data:image/jpeg;base64,YQ=='
      const fromDisk = 'data:image/jpeg;base64,Yg=='
      let picked = null
      const read = vi.fn((path, stamp) => {
        if (path === picked && !stamp) {
          return Effect.succeed(fromDisk)
        }
        return Effect.succeed(fromLibrary)
      })
      const f = yield* fixture(undefined, { pick: Effect.sync(() => picked), read })
      const { a, b, task } = instagramFixture(f)
      const selectedFile = f.media('portrait.png', 'portrait input')
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        const { id: other } = await create(call, 'Other', 'person')
        f.complete(task)
        f.report(task, [a, b])
        await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]), { timeout: 5000 })
        await refresh(call)
        await link(call, partyId, [instagram])
        const photos = await call('Library', { partyId, kind: 'image' })
        const photo = byPath(photos, a)
        await call('SetReference', { ...request(partyId, byPath(photos, b)), action: 'cover' })
        const identity = request(partyId, photo)
        const libraryPicture = { ...identity, action: 'library' }
        await expect(
          call('SetPortrait', { ...libraryPicture, partyId: other })
        ).rejects.toMatchObject(failure('missing'))
        await expect(
          call('SetPortrait', { ...libraryPicture, version: photo.version + 1 })
        ).rejects.toMatchObject(failure('changed'))
        expect(read).not.toHaveBeenCalled()

        const changed = await call('SetPortrait', libraryPicture)
        expect(changed.revision).toBeGreaterThan(photos.revision)
        expect(read).toHaveBeenCalledWith(a, physicalStamp(lstatSync(a, { bigint: true })))
        const pictureFile = { partyId, action: 'file' }
        expect(await call('SetPortrait', pictureFile)).toBeNull()
        rmSync(a)
        await f.restart()
        expect(await call('Get', { partyId })).toMatchObject({ portrait: fromLibrary, cover: b })
        expect((await call('Find')).rows).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: partyId, portrait: fromLibrary }),
            expect.objectContaining({ id: other, portrait: null })
          ])
        )

        picked = selectedFile
        read.mockReturnValueOnce(Effect.fail(PartyFailure.make({ code: 'invalid' })))
        await expect(call('SetPortrait', pictureFile)).rejects.toMatchObject(failure('invalid'))
        expect((await call('Get', { partyId })).portrait).toBe(fromLibrary)
        await call('SetPortrait', pictureFile)
        rmSync(selectedFile)
        await f.restart()
        expect((await call('Get', { partyId })).portrait).toBe(fromDisk)
        await call('Recovery', { action: 'backup' })
        const remove = { partyId, action: 'remove' }
        const removed = await call('SetPortrait', remove)
        expect(await call('SetPortrait', remove)).toEqual(removed)
        expect(await call('Get', { partyId })).toMatchObject({ portrait: null, cover: b })
        await call('Recovery', { action: 'restore' })
        expect(await call('Get', { partyId })).toMatchObject({ portrait: fromDisk, cover: b })
      })
    })
  )
)

it.effect('shows the first linked account picture until the owner chooses or removes one', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const picture = (text) => `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`
      const second = 'https://www.instagram.com/southline/'
      const third = 'https://www.instagram.com/eastline/'
      const cached = new Map([['https://cdn.invalid/old', picture('old')]])
      const reads = []
      let announce
      const f = yield* fixture(
        undefined,
        { pick: Effect.succeed('/chosen.png'), read: () => Effect.succeed(picture('chosen')) },
        undefined,
        undefined,
        undefined,
        {
          observe: (listener) => {
            announce = listener
            return () => {
              announce = undefined
            }
          },
          read: (url, source) =>
            Effect.sync(() => {
              reads.push([url, source])
              return source === 'network' ? picture(url) : (cached.get(url) ?? null)
            })
        }
      )
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        const portrait = async () => (await call('Get', { partyId })).portrait
        const shows = (value) => vi.waitFor(async () => expect(await portrait()).toBe(value))
        const mapped = (profileUrl, pictureUrl) => announce({ profileUrl, pictureUrl })

        // An empty party adopts the first linked account that has a picture.
        await link(call, partyId, [instagram, second])
        expect(await portrait()).toBeNull()
        mapped(second, 'south')
        await shows(picture('south'))
        expect((await call('Find')).rows[0].portrait).toBe(picture('south'))
        mapped(instagram, 'north')
        await shows(picture('north'))

        // Mapping the same picture again publishes nothing. A new one replaces the default.
        const { revision } = await call('Status')
        mapped(instagram, 'north')
        await vi.waitFor(() => expect(reads.filter(([url]) => url === 'north')).toHaveLength(2))
        await settled(call)
        expect((await call('Status')).revision).toBe(revision)
        mapped(instagram, 'north-new')
        await shows(picture('north-new'))

        // A chosen picture wins over later maps, and a removal survives them.
        await call('SetPortrait', { partyId, action: 'file' })
        mapped(instagram, 'north-later')
        await vi.waitFor(() =>
          expect(f.inspectStore('SELECT picture FROM account_picture')).toContainEqual({
            picture: picture('north-later')
          })
        )
        expect(await portrait()).toBe(picture('chosen'))
        const removed = await call('SetPortrait', { partyId, action: 'remove' })
        expect(await call('SetPortrait', { partyId, action: 'remove' })).toEqual(removed)
        expect(await portrait()).toBeNull()
        mapped(instagram, 'north-last')
        await vi.waitFor(() =>
          expect(f.inspectStore('SELECT picture FROM account_picture')).toContainEqual({
            picture: picture('north-last')
          })
        )
        await f.restart()
        await settled(call)
        expect(await portrait()).toBeNull()
        await call('SetPortrait', { partyId, action: 'file' })
        expect(await portrait()).toBe(picture('chosen'))

        // A map saved earlier supplies its cached picture when the account is linked later.
        const { id: later } = await create(call, 'Later', 'person')
        f.json('instagram-profiles', {
          inspectionId: 'east',
          expiresAt: 9_000_000_000_000_000,
          complete: true,
          profile: {
            username: 'eastline',
            profileUrl: third,
            avatarUrl: 'https://cdn.invalid/old'
          },
          categories: [],
          totalSourceCount: 0,
          totalAssetCount: 0
        })
        await refresh(call)
        expect((await call('Get', { partyId: later })).portrait).toBeNull()
        await link(call, later, [third])
        expect((await call('Get', { partyId: later })).portrait).toBe(picture('old'))
        await refresh(call)
        expect(reads.filter(([url]) => url === 'https://cdn.invalid/old')).toEqual([
          ['https://cdn.invalid/old', 'cache']
        ])

        // Unlinking takes the default away with the account.
        const { rows } = await call('Profiles', { partyId: later })
        const draft = { action: 'unlink', partyId: later, accountId: rows[0].accountId }
        const { token } = await call('PreviewAccounts', draft)
        await call('ApplyAccounts', { token })
        expect((await call('Get', { partyId: later })).portrait).toBeNull()
      })
    })
  )
)

it.effect('keeps the newest account picture when maps, scans and the first open overlap', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const picture = (text) => `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`
      const cdn = (name) => `https://cdn.invalid/${name}.jpg`
      const second = 'https://www.instagram.com/southline/'
      const cached = new Map([[cdn('stale'), picture(cdn('stale'))]])
      const held = new Map()
      const reads = []
      const hold = (url) => {
        const gate = Promise.withResolvers()
        held.set(url, gate.promise)
        return gate.resolve
      }
      let announce
      const f = yield* fixture(undefined, undefined, undefined, undefined, undefined, {
        observe: (listener) => {
          announce = listener
          return () => undefined
        },
        read: (url, source) =>
          fromPromise(async () => {
            reads.push(url)
            await held.get(url)
            if (source === 'network') {
              cached.set(url, picture(url))
            }
            return cached.get(url) ?? null
          })
      })
      const saveMap = (username, profileUrl, avatarUrl) =>
        f.json('instagram-profiles', {
          inspectionId: username,
          expiresAt: 9_000_000_000_000_000,
          complete: true,
          profile: { username, profileUrl, avatarUrl },
          categories: [],
          totalSourceCount: 0,
          totalAssetCount: 0
        })
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        // A map made before the library was ever opened fills the cache without creating the store.
        announce({ profileUrl: instagram, pictureUrl: cdn('early') })
        await vi.waitFor(() => expect(cached.get(cdn('early'))).toBe(picture(cdn('early'))))
        expect(readdirSync(f.root)).not.toContain('parties.db')
        saveMap('northline', instagram, cdn('early'))
        const call = await client()
        const { id: partyId } = await create(call)
        const portrait = async () => (await call('Get', { partyId })).portrait
        const stored = (text) =>
          vi.waitFor(() =>
            expect(f.inspectStore('SELECT picture FROM account_picture')).toContainEqual({
              picture: picture(text)
            })
          )
        await link(call, partyId, [instagram])
        await refresh(call)
        expect(await portrait()).toBe(picture(cdn('early')))

        // An older download that finishes last does not replace the newer picture.
        const releaseSlow = hold(cdn('slow'))
        announce({ profileUrl: instagram, pictureUrl: cdn('slow') })
        announce({ profileUrl: instagram, pictureUrl: cdn('fast') })
        await stored(cdn('fast'))
        releaseSlow()
        await vi.waitFor(() => expect(cached.has(cdn('slow'))).toBe(true))
        announce({ profileUrl: second, pictureUrl: cdn('south') })
        await stored(cdn('south'))
        expect(await portrait()).toBe(picture(cdn('fast')))

        // A fresh map that lands while a scan reads the cached picture wins as well.
        const { id: later } = await create(call, 'Later', 'person')
        const third = 'https://www.instagram.com/eastline/'
        await link(call, later, [third])
        await settled(call)
        saveMap('eastline', third, cdn('stale'))
        const releaseStale = hold(cdn('stale'))
        const scanned = refresh(call)
        await vi.waitFor(() => expect(reads).toContain(cdn('stale')))
        announce({ profileUrl: third, pictureUrl: cdn('live') })
        await stored(cdn('live'))
        releaseStale()
        await scanned
        await settled(call)
        expect((await call('Get', { partyId: later })).portrait).toBe(picture(cdn('live')))
      })
    })
  )
)

it.effect('keeps new posts available after a party moved its files to its own folder', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const downloads = {
        prepare: () =>
          Effect.succeed({
            state: 'eligible',
            target: { path: '/fixture', volume: 'test', free: 10_000_000 }
          }),
        admit: () => Effect.die(new Error('Nothing is started here')),
        status: () => 'unavailable'
      }
      const f = yield* fixture(undefined, undefined, undefined, undefined, downloads)
      const names = ['first.jpg', 'second.jpg']
      const files = names.map((name) => f.media(name))
      const manifestPath = join(f.root, 'social.sqlite')
      const db = new Database(manifestPath)
      try {
        db.exec('CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT)')
        const insert = db.prepare('INSERT INTO assets VALUES (?, ?)')
        for (const [index, path] of files.entries()) {
          insert.run(`twitter:123:${index + 1}:image`, path)
        }
      } finally {
        db.close()
      }
      const post = (id, url, images) => ({ id, url, author: 'northline', images, videos: 0 })
      f.json('social-profiles', {
        platform: 'x',
        profileUrl: x,
        owner: 'northline',
        updatedAt: 1,
        categories: {
          media: { state: 'complete', items: [post('123', recap, 2), post('456', soundcheck, 1)] }
        }
      })
      f.complete(
        completed('recap', recap, files[0], {
          output: {
            fileCount: 2,
            collectionSummary: {
              posts: 1,
              images: 2,
              videos: 0,
              downloaded: 2,
              existing: 0,
              failed: 0,
              totalSize: 2,
              reason: 'exhausted',
              manifestPath,
              startedAt: 1
            }
          }
        })
      )
      const relocate = async (from, to) => {
        for (const { output } of f.tasks.values()) {
          output.filePath = output.filePath === from ? to : output.filePath
        }
      }
      const task = (id) => f.tasks.get(id)
      const directory = join(f.root, 'northline')
      mkdirSync(directory)
      const ports = {
        destinations: makeMediaDestinations(f.root, async () => undefined, task, relocate),
        folders: makePartyFolders({
          root: f.root,
          route: { general: () => f.root },
          choose: async () => directory,
          mover: makeFileMover(task, relocate)
        })
      }
      f.boot(ports)
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        await link(call, partyId, [x])
        const check = async (saved) => {
          expect(await refresh(call)).toMatchObject({ partial: false })
          expect(paths(await call('Library', { partyId }))).toEqual(saved)
          const scope = {
            partyIds: [partyId],
            accountIds: [],
            listings: [],
            policy: 'new',
            media: 'all'
          }
          expect(await call('PreviewDownloads', scope)).toMatchObject({ eligible: 1 })
        }
        await check([...files].sort())
        await call('SetFolder', { partyId, action: 'choose', moveExisting: true })
        const moved = paths(await call('Library', { partyId }))
        expect(moved).toHaveLength(2)
        expect(moved.every((path) => path.startsWith(directory))).toBe(true)
        await check(moved)
        // Another start has only the library to tell where the files are.
        await stopPartyHost()
        f.boot(ports)
        await check(moved)
        // A file that is really gone still leaves the library incomplete.
        rmSync(moved[1])
        expect(await refresh(call)).toMatchObject({ partial: true })
      })
    })
  )
)

it.effect(
  'T5/P1/P3 promotes reported B after restart and opens B and C after clearing history',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const f = yield* fixture()
        const { a, b, z, task } = instagramFixture(f)
        const social = xFixture(f, a, z)
        f.boot()
        const { transport } = yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const party = await create(call)
          const rei = await create(call, 'Rei', 'person')
          await create(call, 'Sol', 'person')
          f.complete(task)
          for (const entry of social.tasks) {
            f.complete(entry)
          }
          f.report(task, [a, b, b])
          await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]))
          expect(await refresh(call)).toMatchObject({ verified: 0, pending: 0 })
          expect(f.hashes).toEqual([])
          expect((await call('Library', { partyId: party.id })).total).toBe(0)
          expect((await call('Profiles')).rows).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ site: 'instagram', posts: 2, files: 2, owner: null }),
              expect.objectContaining({ site: 'x', posts: 2, files: 2, owner: null })
            ])
          )
          await f.restart()
          expect(await settled(call)).toMatchObject({ verified: 0 })
          expect(f.hashes).toEqual([])
          expect(pendingPaths(f)).toEqual([a, b])
          const preview = await link(call, party.id, [instagram, x])
          expect(preview).toMatchObject({ changes: 2, files: 4, posts: 4 })
          const page = await call('Library', { partyId: party.id })
          expect(page).toMatchObject({ total: 3, next: null })
          expect(page.rows.every(({ verified }) => verified)).toBe(true)
          expect(page.rows.find(({ copies }) => copies === 2)).toMatchObject({ sourceCount: 2 })
          const duplicate = page.rows.find(({ copies }) => copies === 2)
          expect([a, social.copy]).toContain(duplicate.path)
          const copies = await call('Details', {
            ...request(party.id, duplicate),
            section: 'copies'
          })
          expect(paths(copies)).toEqual([a, social.copy].sort())
          expect(paths(page)).toEqual([duplicate.path, b, social.video].sort())
          const firstPage = await call('Library', { partyId: party.id, limit: 1 })
          expect(firstPage).toMatchObject({
            total: 3,
            rows: [page.rows[0]],
            next: expect.any(String)
          })
          const rest = await call('Library', {
            partyId: party.id,
            limit: 2,
            cursor: firstPage.next
          })
          expect(rest).toMatchObject({ total: 3, rows: page.rows.slice(1), next: null })
          const bTile = byPath(page, b)
          const bRequest = request(party.id, bTile)
          const videoRequest = request(party.id, byPath(page, social.video))
          expect(await call('OpenMedia', bRequest)).toMatchObject({
            path: b,
            taskId: null,
            kind: 'image'
          })
          expect(await call('OpenMedia', videoRequest)).toMatchObject({
            path: social.video,
            taskId: 'soundcheck',
            kind: 'video'
          })
          expect(await call('Verify', bRequest)).toEqual(bTile)
          expect(pendingPaths(f)).toEqual([])
          const mapped = await call('Mapped', { partyId: party.id })
          expect(
            mapped.rows.map(({ post, saved, coverage }) => [post, saved, coverage]).sort()
          ).toEqual([
            ['123', 1, 'saved'],
            ['456', 1, 'saved'],
            ['AfterHours', 0, 'missing'],
            ['StageSet', 2, 'saved']
          ])
          const sources = await call('Sources', { partyId: party.id, state: 'supported' })
          expect(paths(sources)).toEqual([a, b, social.copy, social.video].sort())
          expect(byPath(sources, b).reason).toBe('source-context:reported-member')
          expect((await call('Details', { ...bRequest, section: 'copies' })).rows).toMatchObject([
            { path: b, available: true }
          ])
          await call('Judge', {
            ...bRequest,
            targetId: rei.id,
            verdict: 'appears',
            expected: 'unjudged',
            expectedVersion: 0
          })
          expect((await call('Appearances', { partyId: rei.id })).rows).toMatchObject([{ path: b }])

          expect(transport.trace.filter((entry) => entry[0] === 'host')).toEqual([])
          await transport.facade.history.clearHistory()
          f.clear()
          await f.restart()
          await refresh(call)
          expect(f.tasks.size).toBe(0)
          expect(await call('OpenMedia', bRequest)).toMatchObject({ path: b, taskId: null })
          const playable = await call('OpenMedia', videoRequest)
          expect(playable).toMatchObject({ path: social.video, taskId: null, kind: 'video' })
          const url = new URL(toLocalFileSrc(playable.path))
          expect(decodeURIComponent(url.pathname)).toBe(social.video)
          expect(transport.trace.filter((entry) => entry[0] === 'host')).toEqual([
            ['host', 'clearHistory']
          ])
          const [account] = await call('ResolveAccounts', { urls: [instagram] })
          const { token } = await call('PreviewAccounts', {
            action: 'unlink',
            partyId: party.id,
            accountId: account.accountId
          })
          await call('ApplyAccounts', { token })
          await settled(call)
          expect((await call('Library', { partyId: party.id })).total).toBe(2)
          expect((await call('Appearances', { partyId: rei.id })).rows).toMatchObject([
            { path: b, verdict: 'appears' }
          ])
          f.checkBytes()
        })
      })
    )
)

for (const mode of ['no report', 'online removal', 'offline removal']) {
  it.effect(`P1/P3 preserves only live member evidence after ${mode}`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const f = yield* fixture()
        const { a, b, task } = instagramFixture(f)
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const party = await create(call)
          f.complete(task)
          if (mode !== 'no report') {
            f.report(task, [a, b])
            await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]))
            if (mode === 'offline removal') {
              await stopPartyHost()
            }
            f.clear()
            if (mode === 'offline removal') {
              f.boot()
            }
            await refresh(call)
            f.report(task, [a, b], 'late-after-clear')
          }
          await refresh(call)
          expect(f.hashes).toEqual([])
          await link(call, party.id, [instagram])
          const page = await call('Library', { partyId: party.id })
          expect(paths(page)).toEqual(mode === 'no report' ? [a] : [])
          expect(pendingPaths(f)).toEqual([])
          const mapped = await call('Mapped', { partyId: party.id })
          expect(mapped.rows.find(({ post }) => post === 'StageSet')).toMatchObject({
            expected: 2,
            saved: mode === 'no report' ? 1 : 0,
            coverage: mode === 'no report' ? 'partial' : 'missing'
          })
          f.checkBytes()
        })
      })
    )
  )
}

it.effect(
  'T6/P3 rejects a queued old report when a fresh dispatch reuses its task and attempt number',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const f = yield* fixture()
        const { a, b, task } = instagramFixture(f)
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const party = await create(call)
          f.complete(task)
          await refresh(call)
          // Delivery was live at callback entry. Replacement wins before the host's deferred staging.
          f.report(task, [a, b], 'old-dispatch')
          f.complete({ ...task, enteredStatusAt: 5, updatedAt: 5 })
          await refresh(call)
          expect(f.hashes).toEqual([])
          await link(call, party.id, [instagram])
          expect(paths(await call('Library', { partyId: party.id }))).toEqual([a])
          expect(pendingPaths(f)).toEqual([])
          f.checkBytes()
        })
      })
    )
)

it.effect(
  'T6 distinguishes source contexts and saved subscription fallback while indexing a category job',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const f = yield* fixture()
        const { a, b, task } = instagramFixture(f)
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const party = await create(call)
          const browserProfile = 'https://fansly.com/northline'
          const browserFile = f.media('browser.jpg')
          const manifestPath = `${browserFile}.manifest.json`
          f.json('fansly-profiles', {
            profileUrl: browserProfile,
            username: 'northline',
            state: 'complete',
            updatedAt: 1,
            pages: 1,
            items: [{ id: '42', postId: '123', category: 'photos', state: 'available' }]
          })
          writeFileSync(
            manifestPath,
            JSON.stringify({ files: [browserFile], posts: 1, images: 1, videos: 0 })
          )
          await settled(call)
          await link(call, party.id, [pinProfile, instagram, browserProfile])
          f.complete(
            completed('browser', `${browserProfile}/posts`, browserFile, {
              options: { onlyFansProfile: browserProfile, onlyFansMediaId: '42' },
              output: {
                collectionSummary: {
                  posts: 1,
                  images: 1,
                  videos: 0,
                  downloaded: 1,
                  existing: 0,
                  failed: 0,
                  totalSize: 1,
                  reason: 'exhausted',
                  manifestPath,
                  startedAt: 1
                }
              }
            })
          )
          f.subscriptions.set('saved-profile', parsePartyProfile(pinProfile))
          const valid = { version: 1, site: 'pinterest', account: pinProfile, listing: 'pins' }
          const contexts = [undefined, { ...valid, account: [] }, { ...valid, version: 2 }, valid]
          const expected = [
            [a, 'instagram-media-id:task-output'],
            [b, 'instagram-media-id:reported-member'],
            [browserFile, 'browser-media-id:browser-manifest']
          ]
          const uncertain = []
          for (const subscription of [false, true]) {
            for (const [index, sourceContext] of contexts.entries()) {
              const id = 100 + index + (subscription ? 10 : 0)
              const path = f.media(`pin-${id}.jpg`)
              f.complete(
                completed(`pin-${id}`, `https://www.pinterest.com/pin/${id}/`, path, {
                  options: sourceContext === undefined ? undefined : { sourceContext },
                  subscriptionId: subscription ? 'saved-profile' : undefined
                })
              )
              if (index === 3) {
                expected.push([path, 'source-context:task-output'])
              } else if (subscription) {
                // An edited subscription alone cannot establish historical ownership.
                uncertain.push([path, 'subscription:task-output'])
              }
            }
          }
          const category = {
            ...task,
            input: {
              ...task.input,
              url: `${instagram}tagged/`,
              options: {
                ...task.input.options,
                sourceContext: {
                  version: 1,
                  site: 'instagram',
                  account: instagram,
                  listing: 'tagged'
                }
              }
            }
          }
          f.complete(category)
          f.report(category, [b, b])
          await refresh(call)
          const sources = await call('Sources', { partyId: party.id, state: 'supported' })
          expect(sources.rows.map(({ path, reason }) => [path, reason]).sort()).toEqual(
            expected.sort()
          )
          const review = await call('Sources', { partyId: party.id, state: 'uncertain' })
          expect(review.rows.map(({ path, reason }) => [path, reason]).sort()).toEqual(
            uncertain.sort()
          )
          expect((await call('Library', { partyId: party.id })).total).toBe(5)
          expect(f.hashes.map(({ path }) => path).sort()).toEqual(
            [...expected, ...uncertain].map(([path]) => path).sort()
          )
          const rows = review.rows.map(({ id, version }) => ({ id, version }))
          const attached = await call('ResolveSources', {
            partyId: party.id,
            action: 'attach',
            rows
          })
          expect(attached.changed.sort()).toEqual(rows.map(({ id }) => id).sort())
          await refresh(call)
          expect((await call('Library', { partyId: party.id })).total).toBe(8)
          expect((await call('Sources', { partyId: party.id, state: 'uncertain' })).total).toBe(0)
          f.checkBytes()
        })
      })
    )
)

it.effect('a burst of completions during debounce requires a single queue scan', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const f = yield* fixture()
      const { task } = instagramFixture(f)
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        await settled(call)
        const initial = f.scans()
        for (let index = 0; index < 5; index++) {
          f.complete({ ...task, id: `completion-${index}` })
        }
        await settled(call)
        expect(f.scans() - initial).toBe(1)
        f.checkBytes()
      })
    })
  )
)

it.effect('P1 keeps one observation per member when replaying a promoted gallery', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const f = yield* fixture()
      const { a, b, task } = instagramFixture(f)
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        f.complete(task)
        f.report(task, [a, b, b])
        await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]))
        await refresh(call)
        await link(call, partyId, [instagram])
        const sourcePaths = async () =>
          paths(await call('Sources', { partyId, state: 'supported' }))
        expect(await sourcePaths()).toEqual([a, b])
        await f.restart()
        expect(await refresh(call)).toMatchObject({ partial: false })
        expect(await sourcePaths()).toEqual([a, b])
        f.report(task, [a, b, b])
        expect(await refresh(call)).toMatchObject({ partial: false })
        expect(await sourcePaths()).toEqual([a, b])
        expect(pendingPaths(f)).toEqual([])
        f.complete({ ...task, enteredStatusAt: task.enteredStatusAt + 1 })
        expect(await refresh(call)).toMatchObject({ partial: true })
        expect(await sourcePaths()).toEqual([a, b])
        f.checkBytes()
      })
    })
  )
)

it.effect(
  'round-trips reference, exclusion, correction and recovery operations through the Parties codec',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const f = yield* fixture()
        const { a, task } = instagramFixture(f)
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const { id: partyId } = await create(call)
          f.complete(task)
          await refresh(call)
          await link(call, partyId, [instagram])
          const query = { partyId }
          const identity = request(partyId, byPath(await call('Library', query), a))
          const [origin] = (await call('Sources', { partyId, state: 'supported' })).rows
          expect(
            await call('ResolveSources', {
              partyId,
              action: 'dismiss',
              rows: [{ id: origin.id, version: origin.version }]
            })
          ).toMatchObject({ changed: [], skipped: [origin.id], conflicted: [] })

          await call('SetReference', { ...identity, action: 'cover' })
          expect(await call('Get', query)).toMatchObject({ cover: a, references: 1 })
          expect(await call('Unavailable', query)).toMatchObject({ total: 0, rows: [] })
          await call('SetExcluded', { ...identity, excluded: true })
          expect((await call('Library', query)).total).toBe(0)
          expect((await call('Exclusions', query)).rows).toMatchObject([
            { path: a, excluded: true }
          ])
          await call('SetExcluded', { ...identity, excluded: false })
          expect((await call('Exclusions', query)).total).toBe(0)

          expect(await call('Recovery', { action: 'backup' })).toMatchObject({ backup: true })
          await settled(call)
          const impact = await call('PreviewForget', { ...identity, section: 'copies' })
          expect(impact).toMatchObject({
            copies: 1,
            sources: 1,
            references: 1,
            judgments: 0,
            rows: [{ path: a }]
          })
          await call('Forget', { token: impact.token })
          await settled(call)
          expect((await call('Library', query)).total).toBe(0)
          const ignores = await call('ListIgnores')
          expect(ignores.rows).toMatchObject([
            { id: expect.any(String), prefix: expect.stringMatching(/^[a-f0-9]{12}$/) }
          ])
          expect(ignores.total).toBe(1)
          await call('ClearIgnore', { id: ignores.rows[0].id, revision: ignores.revision })
          await settled(call)
          expect((await call('ListIgnores')).total).toBe(0)
          expect((await call('Library', query)).rows).toMatchObject([
            { path: a, reference: false, excluded: false }
          ])
          f.checkBytes()
        })
      })
    )
)

it.effect('P3 a managed restore keeps only reports owned by live completions in the primary', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const f = yield* fixture()
      const { a, b, z, task } = instagramFixture(f)
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        await refresh(call)
        await call('Recovery', { action: 'backup' })
        await settled(call)
        const stale = { ...task, id: 'reused' }
        const removed = { ...task, id: 'gone' }
        for (const entry of [task, stale, removed]) {
          f.complete(entry)
          f.report(entry, entry === task ? [a, b] : [z])
        }
        await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b, z, z]))
        // Neither removal delivers an event. The restore must consult live queue state.
        f.tasks.set(stale.id, { ...stale, enteredStatusAt: 9, updatedAt: 9 })
        f.tasks.delete(removed.id)
        await call('Recovery', { action: 'restore' })
        await settled(call)
        expect(pendingPaths(f)).toEqual([a, b])
        expect(f.hashes).toEqual([])
        await f.restart()
        await settled(call)
        await link(call, partyId, [instagram])
        expect(paths(await call('Library', { partyId }))).toEqual([a, b])
        expect(pendingPaths(f)).toEqual([])
        f.checkBytes()
      })
    })
  )
)

it.effect('P3 an unlinked report cannot attribute a same-size replacement to its post', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const f = yield* fixture()
      const { a, b, task } = instagramFixture(f)
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        f.complete(task)
        f.report(task, [a, b])
        await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]))
        await refresh(call)
        expect(f.hashes).toEqual([])
        writeFileSync(`${b}.tmp`, 'stage X')
        renameSync(`${b}.tmp`, b)
        await refresh(call)
        await link(call, partyId, [instagram])
        expect(paths(await call('Library', { partyId }))).toEqual([a])
        expect(paths(await call('Sources', { partyId, state: 'supported' }))).toEqual([a])
        expect(f.hashes.map(({ path }) => path)).toEqual([a])
        expect((await call('Status')).partial).toBe(true)
        f.clear()
        await vi.waitFor(() => expect(pendingPaths(f)).toEqual([]))
        expect(readFileSync(b, 'utf8')).toBe('stage X')
      })
    })
  )
)

it.effect(
  'C9 runs only explicit selections serially, cancels an active listing and exports local evidence',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const started = []
        let finalized = 0
        const f = yield* fixture((job) => {
          started.push(job.listing)
          if (job.listing === 'followers') {
            return Stream.make(
              { type: 'follow', account: { handle: 'listener', native: '7' } },
              { type: 'end', status: 'observed', count: 1, reason: null }
            )
          }
          return Stream.fromEffect(Effect.never).pipe(
            Stream.ensuring(
              Effect.sync(() => {
                finalized++
              })
            )
          )
        })
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const { id: partyId } = await create(call)
          await refresh(call)
          await link(call, partyId, [instagram])
          const [{ accountId }] = await call('ResolveAccounts', { urls: [instagram] })
          const history = async () => (await call('Collections', { partyId })).rows
          const selected = {
            partyId,
            accountId,
            requestId: 'selection-1',
            listings: ['posts', 'followers']
          }
          expect(await history()).toEqual([])
          expect(started).toEqual([])
          await call('Collect', selected)
          await call('Collect', selected)
          await vi.waitFor(() => expect(started).toEqual(['posts']))
          const rows = await history()
          expect(rows).toHaveLength(2)
          const pending = rows.find((row) => row.listing === 'posts')
          expect(pending.status).toBe('running')
          expect(rows.find((row) => row.listing === 'followers').status).toBe('queued')
          await expect(
            call('CancelCollection', { partyId: 'other', id: pending.id })
          ).rejects.toMatchObject(failure('changed'))
          await call('CancelCollection', { partyId, id: pending.id })
          await vi.waitFor(async () => {
            expect((await history()).find((row) => row.listing === 'followers')).toMatchObject({
              count: 1,
              status: 'observed'
            })
          })
          expect(finalized).toBe(1)
          expect(started).toEqual(['posts', 'followers'])
          const page = await call('SocialEvidence', {
            partyId,
            accountId,
            section: 'followers',
            search: '@listener'
          })
          expect(page.total).toBe(1)
          expect(page.rows[0]).toMatchObject({ account: 'listener', kind: 'followers' })
          const exported = await call('ExportGraph')
          const graph = JSON.parse(readFileSync(join(f.root, 'graph.jsonld'), 'utf8'))
          expect(exported).toEqual({ saved: true, nodes: graph['@graph'].length })
          expect(graph['@graph'].some((row) => row.handle === 'listener')).toBe(true)
          expect(JSON.stringify(graph)).not.toContain(f.root)
          await call('Collect', {
            ...selected,
            requestId: 'selection-2',
            listings: ['posts', 'following']
          })
          await vi.waitFor(() => expect(started).toEqual(['posts', 'followers', 'posts']))
          await f.restart()
          await settled(call)
          expect(finalized).toBe(2)
          expect((await history()).filter((row) => row.status === 'cancelled')).toHaveLength(3)
          expect(started).toEqual(['posts', 'followers', 'posts'])
          expect(f.tasks.size).toBe(0)
        })
      })
    )
)

it.effect(
  'C11 a restriction stops remaining listings on the site, including a queued comment job',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const started = []
        const f = yield* fixture((job) => {
          started.push(job.listing)
          return Stream.make({ type: 'end', status: 'unavailable', count: 0, reason: 'challenge' })
        })
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const { id: partyId } = await create(call)
          await refresh(call)
          await link(call, partyId, [instagram])
          const [{ accountId }] = await call('ResolveAccounts', { urls: [instagram] })
          await call('Collect', {
            partyId,
            accountId,
            requestId: 'restricted',
            listings: ['comments', 'posts', 'highlights']
          })
          await vi.waitFor(async () => {
            const { rows } = await call('Collections', { partyId })
            expect(rows).toHaveLength(3)
            for (const row of rows) {
              expect(row).toMatchObject({ status: 'unavailable', reason: 'challenge', count: 0 })
            }
          })
          expect(started).toEqual(['posts'])
        })
      })
    )
)

it.effect('recovers a deleted saved post only for its owning party without mapping again', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const recover = vi.fn(() => Effect.succeed(true))
      const f = yield* fixture(undefined, undefined, recover)
      const { a, b, task } = instagramFixture(f)
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        const { id: other } = await create(call, 'Other', 'person')
        f.complete(task)
        f.report(task, [a, b])
        await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]), { timeout: 5000 })
        await refresh(call)
        await link(call, partyId, [instagram])
        const mapped = await call('Mapped', { partyId })
        const mappedId = mapped.rows.find((post) => post.post === 'StageSet').id
        expect(await call('RecoverPost', { partyId, mappedId })).toBe(0)
        const receipts = [a, b].map((path) => ({
          path,
          stamp: physicalStamp(lstatSync(path, { bigint: true }))
        }))
        rmSync(a)
        rmSync(b)
        await refresh(call)
        expect(await call('RecoverPost', { partyId: other, mappedId })).toBe(0)
        expect(await call('RecoverPost', { partyId, mappedId })).toBe(1)
        expect(recover).toHaveBeenCalledTimes(1)
        expect(recover).toHaveBeenCalledWith(task, receipts)
      })
    })
  )
)

it.effect(
  'previews a partial gallery and rechecks the approved receipt on single-use recovery',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const recover = vi.fn(() => Effect.succeed(true))
        let slot = 'eligible'
        const f = yield* fixture(undefined, undefined, recover, () => Effect.succeed(slot))
        const { a, b, task } = instagramFixture(f)
        f.boot()
        yield* mount()
        yield* fromPromise(async () => {
          const call = await client()
          const { id: partyId } = await create(call)
          f.complete(task)
          f.report(task, [a, b])
          await vi.waitFor(() => expect(pendingPaths(f)).toEqual([a, b]), { timeout: 5000 })
          await refresh(call)
          await link(call, partyId, [instagram])
          rmSync(b)
          await refresh(call)
          const report = await call('Health', { partyId, state: 'partial' })
          const row = report.rows.find((post) => post.post === 'StageSet')
          expect(row).toMatchObject({ saved: 1, missing: 1 })
          const scope = { partyId, mappedId: row.mappedId, itemId: row.members[0].itemId }
          const { token, eligible } = await call('PreviewRecovery', scope)
          expect(eligible).toBe(1)
          expect(recover).not.toHaveBeenCalled()
          slot = 'queued'
          expect(await call('PreviewRecovery', {})).toMatchObject({ eligible: 0, queued: 1 })
          expect(await call('ApplyRecovery', { token })).toEqual({
            admitted: 0,
            skipped: 1,
            failed: 0
          })
          await expect(call('ApplyRecovery', { token })).rejects.toMatchObject(
            failure('stalePreview')
          )
          slot = 'failed'
          const retry = await call('PreviewRecovery', scope)
          expect(retry).toMatchObject({ eligible: 1, failed: 1 })
          expect(await call('ApplyRecovery', { token: retry.token })).toEqual({
            admitted: 1,
            skipped: 0,
            failed: 0
          })
          expect(recover).toHaveBeenCalledTimes(1)
          expect(recover.mock.calls[0][0]).toEqual(task)
        })
      })
    )
)

it.live(
  'persists a reviewed download plan across a real host restart and waits for explicit resume',
  () =>
    Effect.gen(function* () {
      const tasks = new Map()
      const downloads = {
        prepare: () =>
          Effect.succeed({
            state: 'eligible',
            target: { path: '/fixture', volume: 'test', free: 10_000_000 }
          }),
        admit: (_app, row, _target, taskId) =>
          Effect.sync(() => {
            tasks.set(taskId, row.post)
            return 'queued'
          }),
        status: (id) => (tasks.has(id) ? 'completed' : 'unavailable')
      }
      const f = yield* fixture(undefined, undefined, undefined, undefined, downloads)
      instagramFixture(f)
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id: partyId } = await create(call)
        await refresh(call)
        await link(call, partyId, [instagram])
        const [{ accountId }] = await call('ResolveAccounts', { urls: [instagram] })
        const scope = {
          partyIds: [partyId],
          accountIds: [accountId],
          listings: ['tagged'],
          media: 'all',
          policy: 'new'
        }
        const review = await call('PreviewDownloads', scope)
        expect(review).toMatchObject({ eligible: 2, unknownSizes: 2 })
        expect(tasks.size).toBe(0)
        const { id } = await call('StartDownloads', { token: review.token })
        await expect(call('StartDownloads', { token: review.token })).rejects.toMatchObject(
          failure('stalePreview')
        )
        await f.restart()
        expect(await call('DownloadBatches', { partyId })).toMatchObject([
          { id, phase: 'paused', reason: 'interrupted', pending: 2 }
        ])
        expect(tasks.size).toBe(0)
        expect(await call('PreviewDownloads', scope)).toMatchObject({ eligible: 0, duplicates: 2 })
        await call('ControlDownloads', { id, action: 'resume' })
        await vi.waitFor(
          async () => {
            expect(await call('DownloadBatches', {})).toMatchObject([
              { id, phase: 'complete', completed: 2 }
            ])
          },
          { timeout: 7000 }
        )
        expect(tasks.size).toBe(2)
        expect(new Set(tasks.values()).size).toBe(2)
      })
    }),
  15_000
)

const youtube = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const linkMedia = (call, partyIds, taskIds, linked = true) =>
  call('LinkMedia', { partyIds, taskIds, linked })
const libraryOf = (call, partyId) => call('Library', { partyId })

it.live('links each download of a pasted address before the next address is read', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const seen = []
    const store = () => f.inspectStore('SELECT party_id party,task_id task FROM party_link')
    f.boot({
      links: {
        add: Effect.fnUntraced(function* ({ urls }, link) {
          const results = []
          for (const id of urls) {
            f.starting.add(id)
            results.push(yield* link([id]))
            seen.push(store().map(({ task }) => task))
          }
          return { started: urls, existing: [], link: results.at(-1), skipped: [] }
        })
      }
    })
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const { id: band } = await create(call)
      const added = await call('AddLinks', { partyId: band, urls: ['one', 'two'] })
      expect(added.link).toEqual({ linked: 0, waiting: 1, missing: 0, already: [], restored: [] })
      expect(seen).toEqual([['one'], ['one', 'two']])
      expect(store()).toEqual([
        { party: band, task: 'one' },
        { party: band, task: 'two' }
      ])
      await expect(call('AddLinks', { partyId: 'gone', urls: ['three'] })).rejects.toMatchObject(
        failure('missing')
      )
      expect(seen).toHaveLength(2)
    })
  })
)

it.live('tells an open window about a folder that someone else changed', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    let cancelled = false
    const folders = { partyId: 'one', general: '/general', directory: null, accounts: [] }
    f.boot({
      folders: {
        read: () => Effect.succeed(folders),
        refresh: () => Effect.void,
        change: () => Effect.succeed({ folders, moved: 0, cancelled })
      }
    })
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const { id: partyId } = await create(call)
      // The first scan of the library also advances the revision.
      const revision = async () => (await settled(call)).revision
      const before = await revision()
      await call('SetFolder', { partyId, action: 'clear' })
      const changed = await revision()
      expect(changed).toBeGreaterThan(before)
      cancelled = true
      await call('SetFolder', { partyId, action: 'choose', moveExisting: false })
      expect(await revision()).toBe(changed)
    })
  })
)

it.live('links downloads to parties by hand without claiming accounts or appearances', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const video = f.media('talk.mp4')
    const first = f.media('post-1.jpg')
    const second = f.media('post-2.jpg')
    const notes = f.media('post-1.json')
    f.tasks.set('talk', completed('talk', youtube, video, { kind: 'video' }))
    f.tasks.set(
      'post',
      completed('post', stage, first, { output: { memberPaths: [first, second, notes] } })
    )
    f.tasks.set('queued', { ...completed('queued', recap, ''), status: 'queued', output: null })
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const { id: band } = await create(call)
      const { id: label } = await create(call, 'Southline', 'organization')
      await refresh(call)
      expect((await libraryOf(call, band)).rows).toEqual([])

      expect(await linkMedia(call, [band, label], ['talk', 'post', 'queued', 'gone'])).toEqual({
        linked: 2,
        waiting: 1,
        missing: 1,
        already: [],
        restored: []
      })
      await vi.waitFor(async () => {
        for (const id of [band, label]) {
          expect(paths(await libraryOf(call, id))).toEqual([first, second, video].sort())
        }
      })
      const page = await libraryOf(call, band)
      expect(page.rows.every(({ linked, verdict }) => linked && verdict === 'unjudged')).toBe(true)
      expect(f.inspectStore('SELECT count(*) n FROM claim')).toEqual([{ n: 0 }])
      expect(f.inspectStore('SELECT count(*) n FROM appearance')).toEqual([{ n: 0 }])

      // A waiting download joins when it finishes.
      const late = f.media('late.jpg')
      f.complete({ ...completed('queued', recap, late), enteredStatusAt: 9 })
      await vi.waitFor(async () => {
        expect(paths(await libraryOf(call, band))).toContain(late)
      })

      // A pasted download can be linked before it has a task.
      f.starting.add('pasted')
      expect(await linkMedia(call, [band], ['pasted'])).toEqual({
        linked: 0,
        waiting: 1,
        missing: 0,
        already: [],
        restored: []
      })
      f.starting.delete('pasted')
      const pasted = f.media('pasted.mp4')
      f.complete(completed('pasted', youtube, pasted, { kind: 'video' }))
      await vi.waitFor(async () => {
        expect(paths(await libraryOf(call, band))).toContain(pasted)
      })

      // One file leaves one party. The other party and the file itself keep it.
      // A scan records the file's hash as a new version, so read the row after it.
      await settled(call)
      const row = byPath(await libraryOf(call, band), second)
      await call('UnlinkMedia', request(band, row))
      expect(paths(await libraryOf(call, band))).not.toContain(second)
      expect(paths(await libraryOf(call, label))).toContain(second)
      await refresh(call)
      expect(paths(await libraryOf(call, band))).not.toContain(second)

      // Undo removes every file of the chosen download.
      await linkMedia(call, [label], ['post'], false)
      expect(paths(await libraryOf(call, label))).toEqual([late, video].sort())

      // Links outlive the download history and a restart.
      f.clear()
      await f.restart()
      await refresh(call)
      expect(paths(await libraryOf(call, label))).toEqual([late, video].sort())
      const media = byPath(await libraryOf(call, label), video)
      expect((await call('OpenMedia', request(label, media))).path).toBe(video)
      f.checkBytes()
    })
  })
)

it.live('keeps the first party when an edited download is linked to a second one', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const { a, b, task } = instagramFixture(f)
    task.output.memberPaths = [a, b]
    f.tasks.set(task.id, task)
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const { id: hand } = await create(call, 'By hand')
      const { id: claimed } = await create(call, 'Claimed')
      const { id: later } = await create(call, 'Later')
      await refresh(call)
      f.report(task, [a, b])
      await link(call, claimed, [instagram])
      await refresh(call)
      await linkMedia(call, [hand], [task.id])
      await vi.waitFor(async () => {
        expect(paths(await libraryOf(call, hand))).toEqual([a, b])
      })
      await settled(call)
      writeFileSync(b, 'edited after the last scan')
      await linkMedia(call, [later], [task.id])
      await vi.waitFor(async () => {
        expect(paths(await libraryOf(call, later))).toEqual([a, b])
      })
      await refresh(call)
      for (const id of [hand, claimed]) {
        expect(paths(await libraryOf(call, id))).toEqual([a, b])
      }

      // Media linked by hand does not leave with the account.
      await linkMedia(call, [claimed], [task.id])
      await vi.waitFor(async () => {
        expect((await libraryOf(call, claimed)).rows.every(({ linked }) => linked)).toBe(true)
      })
      const { accountId } = (await call('Profiles', { partyId: claimed })).rows[0]
      const preview = await call('PreviewAccounts', {
        action: 'unlink',
        partyId: claimed,
        accountId
      })
      expect(preview.lost).toBe(0)
      await call('ApplyAccounts', { token: preview.token })
      await settled(call)
      expect(paths(await libraryOf(call, claimed))).toEqual([a, b])
    })
  })
)

it.live('links every reported file of an older gallery and reports links it already had', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const all = [f.media('p1.jpg'), f.media('p2.jpg'), f.media('p3.jpg')]
    const task = completed('old', stage, all[0])
    f.tasks.set('old', task)
    f.tasks.set('manifest', completed('manifest', recap, f.media('social-media.sqlite')))
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const { id } = await create(call)
      const { id: other } = await create(call, 'Southline')
      f.report(task, all)
      await vi.waitFor(() => expect(pendingPaths(f)).toEqual(all))
      expect(await linkMedia(call, [id], ['old', 'manifest'])).toEqual({
        linked: 1,
        waiting: 0,
        missing: 1,
        already: [],
        restored: []
      })
      await vi.waitFor(async () => {
        expect(paths(await libraryOf(call, id))).toEqual(all)
      })
      expect((await linkMedia(call, [id, other], ['old'])).already).toEqual([
        { partyId: id, taskIds: ['old'] }
      ])

      // Two downloads of the same bytes share one item. Both links still count as existing.
      const copies = [f.media('c1.jpg', 'same bytes'), f.media('c2.jpg', 'same bytes')]
      copies.forEach((path, index) => {
        f.tasks.set(`copy${index}`, completed(`copy${index}`, soundcheck, path))
      })
      const { id: third } = await create(call, 'Eastline')
      await linkMedia(call, [third], ['copy0', 'copy1'])
      // The copies are two items until a scan has hashed both files.
      await vi.waitFor(
        async () => {
          expect((await libraryOf(call, third)).rows).toHaveLength(1)
        },
        { timeout: 15_000 }
      )
      await settled(call)
      const again = await linkMedia(call, [third], ['copy0', 'copy1'])
      expect(again.already).toEqual([{ partyId: third, taskIds: ['copy0', 'copy1'] }])

      // Unlinking the last file of a download ends its link.
      await linkMedia(call, [third], ['copy1'], false)
      await settled(call)
      await call('UnlinkMedia', request(third, (await libraryOf(call, third)).rows[0]))
      expect((await linkMedia(call, [third], ['copy0'])).already).toEqual([])
    })
  })
)

it.live(
  'keeps hand links through verification of identical files and withholds forgotten ones',
  () =>
    Effect.gen(function* () {
      const f = yield* fixture()
      const one = f.media('one.jpg', 'same-bytes')
      const two = f.media('two.jpg', 'same-bytes')
      f.tasks.set('one', completed('one', stage, one))
      f.tasks.set('two', completed('two', afterHours, two))
      f.boot()
      yield* mount()
      yield* fromPromise(async () => {
        const call = await client()
        const { id } = await create(call)
        const { id: other } = await create(call, 'Southline')
        await refresh(call)
        await linkMedia(call, [id], ['one'])
        await linkMedia(call, [other], ['two'])
        await vi.waitFor(async () => {
          expect((await libraryOf(call, id)).rows).toHaveLength(1)
          expect((await libraryOf(call, other)).rows).toHaveLength(1)
        })
        await settled(call)
        const mine = await call('Verify', request(id, (await libraryOf(call, id)).rows[0]))
        const theirs = await call('Verify', request(other, (await libraryOf(call, other)).rows[0]))
        expect(theirs.id).toBe(mine.id)
        expect((await libraryOf(call, id)).rows).toMatchObject([{ id: mine.id, linked: true }])
        expect((await libraryOf(call, other)).rows).toMatchObject([{ id: mine.id, linked: true }])

        const current = (await libraryOf(call, id)).rows[0]
        const preview = await call('PreviewForget', request(id, current))
        await call('Forget', { token: preview.token })
        await linkMedia(call, [id], ['two'])
        await refresh(call)
        await refresh(call)
        expect((await libraryOf(call, id)).rows).toEqual([])
        f.checkBytes()
      })
    })
)

it.live('ends a finished link when its only file is forgotten', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const only = f.media('only.jpg')
    const kept = f.media('kept.jpg')
    const gone = f.media('gone.jpg')
    f.tasks.set('single', completed('single', stage, only))
    f.tasks.set(
      'gallery',
      completed('gallery', afterHours, kept, { output: { memberPaths: [kept, gone] } })
    )
    // This link still waits for its download, so forgetting other files must not end it.
    f.tasks.set('queued', { ...completed('queued', youtube, only), status: 'queued', output: null })
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const { id } = await create(call)
      await refresh(call)
      await linkMedia(call, [id], ['single', 'gallery', 'queued'])
      await vi.waitFor(async () => {
        expect(paths(await libraryOf(call, id))).toEqual([gone, kept, only].sort())
      })
      await refresh(call)
      const forget = async (path) => {
        const preview = await call(
          'PreviewForget',
          request(id, byPath(await libraryOf(call, id), path))
        )
        await call('Forget', { token: preview.token })
        await settled(call)
      }
      await forget(gone)
      await forget(only)
      expect(paths(await libraryOf(call, id))).toEqual([kept])
      expect(f.inspectStore('SELECT count(*) n FROM party_item')).toEqual([{ n: 1 }])

      // The managed backup is written again by the forget.
      const backup = new Database(join(f.root, 'party-recovery', 'library.db'), { readonly: true })
      const receipts = 'SELECT task_id id FROM party_link ORDER BY task_id'
      const stored = backup.prepare(receipts).all()
      backup.close()

      // Allow both files again, then link the single download as if for the first time.
      for (let left = 2; left > 0; left--) {
        const ignores = await call('ListIgnores')
        expect(ignores.total).toBe(left)
        await call('ClearIgnore', { id: ignores.rows[0].id, revision: ignores.revision })
        await settled(call)
      }
      await refresh(call)
      const again = await linkMedia(call, [id], ['single'])
      expect(f.inspectStore(receipts)).toEqual([
        { id: 'gallery' },
        { id: 'queued' },
        { id: 'single' }
      ])
      expect(again.already).toEqual([])
      expect(stored).toEqual([{ id: 'gallery' }, { id: 'queued' }])
    })
  })
)

// The link action as the screens call it, against the real library.
const gallery = (f, id = 'post') => {
  const first = f.media(`${id}-1.jpg`)
  const second = f.media(`${id}-2.jpg`)
  f.tasks.set(id, completed(id, stage, first, { output: { memberPaths: [first, second] } }))
  return { first, second }
}
/** Link the gallery, then unlink its second file. */
const partial = async (call, files) => {
  const { id } = await create(call)
  await refresh(call)
  await linkFromScreen([id], ['post'], true)
  await vi.waitFor(async () =>
    expect(paths(await libraryOf(call, id))).toEqual([files.first, files.second])
  )
  await settled(call)
  await call('UnlinkMedia', request(id, byPath(await libraryOf(call, id), files.second)))
  await refresh(call)
  expect(paths(await libraryOf(call, id))).toEqual([files.first])
  return id
}

it.live('offers Undo when a relink only restores an unlinked file', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const id = await partial(call, files)
      const result = await linkFromScreen([id], ['post'], true)
      await vi.waitFor(async () =>
        expect(paths(await libraryOf(call, id))).toEqual([files.first, files.second])
      )
      expect(hasNewLinks([id], result)).toBe(true)
    })
  })
)

it.live('undoes the restored file next to a new download', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    const talk = f.media('talk.mp4')
    f.tasks.set('talk', completed('talk', youtube, talk, { kind: 'video' }))
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const id = await partial(call, files)
      const chosen = ['post', 'talk']
      const result = await linkFromScreen([id], chosen, true)
      await vi.waitFor(async () =>
        expect(paths(await libraryOf(call, id))).toEqual([files.first, files.second, talk])
      )
      await settled(call)
      expect(hasNewLinks([id], result)).toBe(true)
      await undoLink([id], result)
      await settled(call)
      expect(paths(await libraryOf(call, id))).toEqual([files.first])
    })
  })
)

/**
 * Save the unlinked file again and relink the gallery before anything has read the new bytes. The
 * scan then reads the restored file while Undo still waits on screen.
 */
const relinkUnread = async (f, call, id, path, bytes) => {
  const release = f.holdReads()
  writeFileSync(path, bytes)
  await call('Refresh', {})
  await vi.waitFor(() =>
    expect(f.inspectStore('SELECT count(*) n FROM content WHERE sha IS NULL')).toEqual([{ n: 1 }])
  )
  const result = await linkFromScreen([id], ['post'], true)
  expect(result.restored).toHaveLength(1)
  expect(f.inspectStore('SELECT count(*) n FROM content WHERE sha IS NULL')).toEqual([{ n: 1 }])
  release()
  await settled(call)
  expect((await libraryOf(call, id)).total).toBe(2)
  return result
}

it.live('undoes a restored file that was read for the first time meanwhile', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const id = await partial(call, files)
      const result = await relinkUnread(f, call, id, files.second, 'saved again')
      const [restored] = result.restored
      const now = byPath(await libraryOf(call, id), files.second)
      expect(now.id).toBe(restored.itemId)
      expect(now.version).toBeGreaterThan(restored.version)
      await undoLink([id], result)
      await settled(call)
      expect(paths(await libraryOf(call, id))).toEqual([files.first])
    })
  })
)

it.live('undoes a restored file that turned out to be a copy of another file', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    const copy = f.media('copy.jpg')
    f.tasks.set('copy', completed('copy', afterHours, copy))
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const other = await create(call, 'Southline')
      await refresh(call)
      await linkMedia(call, [other.id], ['copy'])
      await settled(call)
      const id = await partial(call, files)
      const result = await relinkUnread(f, call, id, files.second, readFileSync(copy))
      const [kept] = (await libraryOf(call, other.id)).rows
      const items = (await libraryOf(call, id)).rows.map((row) => row.id)
      expect(items).toContain(kept.id)
      expect(items).not.toContain(result.restored[0].itemId)
      await undoLink([id], result)
      await settled(call)
      expect(paths(await libraryOf(call, id))).toEqual([files.first])
      expect((await libraryOf(call, other.id)).rows.map((row) => row.id)).toEqual([kept.id])
    })
  })
)

it.live('Undo keeps an earlier link to a copy of the restored file', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    const copy = f.media('copy.jpg')
    f.tasks.set('copy', completed('copy', afterHours, copy))
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const id = await partial(call, files)
      await linkMedia(call, [id], ['copy'])
      await settled(call)
      const result = await relinkUnread(f, call, id, files.second, readFileSync(copy))
      await expect(undoLink([id], result)).rejects.toMatchObject({ _tag: 'PartyFailure' })
      expect((await libraryOf(call, id)).total).toBe(2)
    })
  })
)

it.live('Undo refuses a restored file that was edited after it was read', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const id = await partial(call, files)
      const result = await relinkUnread(f, call, id, files.second, 'saved again')
      writeFileSync(files.second, 'edited afterwards')
      await refresh(call)
      await expect(undoLink([id], result)).rejects.toMatchObject({ _tag: 'PartyFailure' })
      expect(paths(await libraryOf(call, id))).toEqual([files.first, files.second])
    })
  })
)

it.live('Undo refuses a restored copy that was edited after it was read', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const files = gallery(f)
    const copy = f.media('copy.jpg')
    f.tasks.set('copy', completed('copy', afterHours, copy))
    f.boot()
    yield* mount()
    yield* fromPromise(async () => {
      const call = await client()
      const other = await create(call, 'Southline')
      await refresh(call)
      await linkMedia(call, [other.id], ['copy'])
      await settled(call)
      const [kept] = (await libraryOf(call, other.id)).rows
      const id = await partial(call, files)
      const result = await relinkUnread(f, call, id, files.second, readFileSync(copy))
      expect((await libraryOf(call, id)).rows.map((row) => row.id)).toContain(kept.id)
      writeFileSync(files.second, 'edited afterwards')
      await refresh(call)
      await settled(call)
      const before = (await libraryOf(call, id)).rows.map((row) => row.id)
      expect(paths(await libraryOf(call, id))).toContain(files.second)
      await expect(undoLink([id], result)).rejects.toMatchObject({ _tag: 'PartyFailure' })
      expect((await libraryOf(call, id)).rows.map((row) => row.id)).toEqual(before)
    })
  })
)
