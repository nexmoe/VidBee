import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from '@effect/vitest'
import { FanslyProfiles } from '@vidbee/browser-capture-legacy/fansly-profile'
import { OnlyFansProfiles } from '@vidbee/browser-capture-legacy/onlyfans-profile'
import {
  enqueueInstagramProfileDownload,
  InstagramProfileInspector
} from '@vidbee/downloader-core-legacy/instagram-profile'
import { vi } from 'vitest'
import {
  browserDownloadKey,
  instagramDownloadKey,
  makeDownloadReconciliation,
  recoverySlot,
  restoreMissingDownload
} from '../../src/main/lib/legacy/DownloadReconciliation.driver.ts'
import { probePhysicalFile } from '../../src/main/lib/parties/PartyFilesNode.ts'

const roots = []
const profiles = []
afterEach(async () => {
  for (const profile of profiles.splice(0)) {
    await profile.stop()
  }
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})
const temporaryDirectory = async () => {
  const root = await mkdtemp(join(tmpdir(), 'vidbee-reconcile-'))
  roots.push(root)
  return root
}
const makeQueue = () => {
  const tasks = new Map()
  const completions = () => [...tasks.values()].filter((task) => task.status === 'completed')
  const list = vi.fn(({ limit, cursor }) => {
    const all = completions()
    const start = cursor === null ? 0 : all.findIndex((task) => task.id === cursor) + 1
    const page = all.slice(start, start + limit)
    return { tasks: page, nextCursor: start + limit < all.length ? page.at(-1).id : null }
  })
  const add = vi.fn(async (request) => {
    const id = request.id
    tasks.set(id, {
      ...request,
      kind: request.input.kind,
      status: 'queued',
      createdAt: tasks.size + 1
    })
    return { id }
  })
  const retryManual = vi.fn(async (id, options) => {
    const task = tasks.get(id)
    tasks.set(id, { ...task, status: 'queued', input: { ...task.input, options } })
  })
  const complete = (id, filePath, memberPaths) => {
    const task = {
      ...tasks.get(id),
      status: 'completed',
      enteredStatusAt: tasks.size + 10,
      updatedAt: tasks.size + 10,
      output: {
        filePath,
        size: 4,
        ...(memberPaths && { memberPaths, fileCount: memberPaths.length })
      }
    }
    tasks.set(id, task)
    return task
  }
  return {
    get: (id) => tasks.get(id),
    list,
    add,
    retryManual,
    setMaxPerGroup: async () => {},
    complete
  }
}
const step = (worker, queue, root, paths = async () => []) =>
  worker.step(queue, root, new AbortController().signal, paths)

it('distinguishes a deleted folder on the known volume from uncertain external storage', async () => {
  const local = await temporaryDirectory()
  const external = await temporaryDirectory()
  const path = join(local, 'deleted-directory', 'nested', 'photo.jpg')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'data')
  const present = await probePhysicalFile(path)
  expect(present.state).toBe('present')
  await rm(join(local, 'deleted-directory'), { recursive: true })
  expect((await probePhysicalFile(path, present.device)).state).toBe('missing')
  expect((await probePhysicalFile(path, undefined, local)).state).toBe('missing')
  expect((await probePhysicalFile(path, present.device + 1n, local)).state).toBe('unavailable')
  expect((await probePhysicalFile(join(external, 'photo.jpg'), undefined, local)).state).toBe(
    'unavailable'
  )
  await writeFile(join(local, 'file'), 'data')
  expect((await probePhysicalFile(join(local, 'file', 'photo.jpg'), undefined, local)).state).toBe(
    'unavailable'
  )
  await symlink(join(local, 'absent'), join(local, 'alias.jpg'))
  expect((await probePhysicalFile(join(local, 'alias.jpg'), undefined, local)).state).toBe(
    'unavailable'
  )
  expect(
    (await probePhysicalFile(join(local, 'alias.jpg', 'nested', 'photo.jpg'), undefined, local))
      .state
  ).toBe('unavailable')
})

it('reopens a saved Instagram carousel after a recorded member disappears, preserving completed history', async () => {
  const root = await temporaryDirectory()
  const profileUrl = 'https://www.instagram.com/example/'
  const postUrl = 'https://www.instagram.com/p/Fixture/'
  const queue = makeQueue()
  const worker = makeDownloadReconciliation()
  const missing = (url, category, count) =>
    worker.isMissing(queue, instagramDownloadKey(url, category, count))
  const createInspector = () =>
    new InstagramProfileInspector({
      storageDir: root,
      missingDownload: missing,
      resolveBinaryPath: () => {
        throw new Error('A saved map should not start a listing')
      }
    })
  const initialInspector = createInspector()
  profiles.push(initialInspector)
  const initial = await initialInspector.inspect(profileUrl, undefined, [])
  const inventory = join(root, `${initial.inspectionId}.json`)
  const fixture = {
    ...initial,
    categories: [
      {
        category: 'posts',
        state: 'ready',
        assetCount: 2,
        sourceCount: 1,
        items: [{ id: 'Fixture', url: postUrl, assetCount: 2, downloaded: false }]
      }
    ]
  }
  await writeFile(inventory, JSON.stringify(fixture))
  const inspector = createInspector()
  profiles.push(inspector)
  const restore = (task, options) =>
    restoreMissingDownload(queue, task, (current) => worker.inspect(current, root), options)
  const enqueue = () =>
    enqueueInstagramProfileDownload({
      queue,
      inspector,
      restoreMissing: restore,
      defaultDownloadDir: root,
      input: { inspectionId: initial.inspectionId, categories: ['posts'], itemIds: ['Fixture'] }
    })
  const originalId = (await enqueue()).tasks[0].downloadId
  const first = join(root, 'a.jpg')
  const second = join(root, 'b.jpg')
  await writeFile(first, 'first')
  await writeFile(second, 'second')
  const receipt = queue.complete(originalId, first, [first, second])
  // This is how the inspector records successful prior downloads.
  const historical = createInspector()
  profiles.push(historical)
  fixture.categories[0].items[0].downloaded = true
  await writeFile(inventory, JSON.stringify(fixture))
  expect(
    (await historical.inspect(profileUrl, undefined, [])).categories[0].items[0].downloaded
  ).toBe(true)
  await step(worker, queue, root)
  await rm(second)
  await step(worker, queue, root)
  expect(
    (await historical.inspect(profileUrl, undefined, [])).categories[0].items[0].downloaded
  ).toBe(false)
  expect(JSON.parse(await readFile(inventory, 'utf8')).categories[0].items[0].downloaded).toBe(true)
  const skipped = await enqueueInstagramProfileDownload({
    queue,
    inspector: historical,
    restoreMissing: restore,
    defaultDownloadDir: root,
    input: {
      inspectionId: initial.inspectionId,
      categories: ['posts'],
      itemIds: ['Fixture'],
      newOnly: true
    }
  })
  expect(skipped.tasks).toEqual([])
  const recovered = await enqueueInstagramProfileDownload({
    queue,
    inspector: historical,
    restoreMissing: restore,
    defaultDownloadDir: root,
    input: { inspectionId: initial.inspectionId, categories: ['posts'], itemIds: ['Fixture'] }
  })
  expect(recovered.tasks[0].downloadId).not.toBe(originalId)
  expect(queue.get(originalId)).toBe(receipt)
  expect(queue.get(recovered.tasks[0].downloadId)).toMatchObject({
    status: 'queued',
    input: { url: postUrl, options: { recoveryOf: originalId } }
  })
})

it.each(['onlyfans', 'fansly'])(
  'uses the existing %s saved media route and keeps its historical downloaded flag',
  async (site) => {
    const root = await temporaryDirectory()
    const url = `https://${site}.com/example`
    const map = join(root, 'example.json')
    await writeFile(
      map,
      JSON.stringify({
        username: 'example',
        profileUrl: url,
        state: 'complete',
        updatedAt: 1,
        pages: 1,
        items: [
          { id: '1', postId: '100', category: 'videos', state: 'available', downloaded: true }
        ]
      })
    )
    const queue = makeQueue()
    const worker = makeDownloadReconciliation()
    const recovery = {
      missing: (profileUrl, mediaId) =>
        worker.isMissing(queue, browserDownloadKey(profileUrl, mediaId)),
      restore: (task) =>
        restoreMissingDownload(queue, task, (current) => worker.inspect(current, root))
    }
    const profile =
      site === 'fansly'
        ? new FanslyProfiles(root, () => root, recovery)
        : new OnlyFansProfiles(root, () => root, undefined, recovery)
    profiles.push(profile)
    const enqueue = () => profile.enqueue(queue, { url, itemIds: ['1'] })
    expect(await enqueue()).toEqual({ count: 1 })
    const originalId = queue.add.mock.calls[0][0].id
    const target = join(root, 'download.mp4')
    await writeFile(target, 'saved')
    const receipt = queue.complete(originalId, target)
    await step(worker, queue, root)
    expect(await enqueue()).toEqual({ count: 0 })
    await rm(target)
    await step(worker, queue, root)
    expect((await profile.command({ url, action: 'get' })).items[0].downloaded).toBe(false)
    expect(await profile.enqueue(queue, { url, itemIds: ['1'], newOnly: true })).toEqual({
      count: 0
    })
    expect(await enqueue()).toEqual({ count: 1 })
    expect(await enqueue()).toEqual({ count: 0 })
    expect(queue.get(originalId)).toBe(receipt)
    expect(queue.add.mock.calls[1][0].input.options).toMatchObject({
      onlyFansProfile: url,
      onlyFansMediaId: '1',
      recoveryOf: originalId
    })
    expect(JSON.parse(await readFile(map, 'utf8')).items[0].downloaded).toBe(true)
  }
)

it('bounds worker pages and accepts historical indexed paths for a legacy completion', async () => {
  const root = await temporaryDirectory()
  const queue = makeQueue()
  const worker = makeDownloadReconciliation()
  const key = instagramDownloadKey('https://www.instagram.com/p/Fixture/', 'posts', 2)
  const primary = join(root, 'first.jpg')
  const secondary = join(root, 'formerly-indexed.jpg')
  await writeFile(primary, 'data')
  for (let i = 0; i < 9; i += 1) {
    await queue.add({
      id: String(i),
      input: {
        url:
          i === 0
            ? 'https://www.instagram.com/p/Fixture/'
            : `https://www.instagram.com/p/other-${i}/`,
        kind: 'instagram-profile-category',
        options: { batchCategory: 'posts', expectedAssetCount: 2 }
      }
    })
    queue.complete(String(i), primary)
  }
  const indexed = async (task) => (task.id === '0' ? [{ path: secondary, stamp: null }] : [])
  await step(worker, queue, root, indexed)
  expect(worker.isMissing(queue, key)).toBe(false)
  await step(worker, queue, root, indexed)
  expect(queue.list.mock.calls.map(([options]) => options)).toEqual([
    { status: 'completed', limit: 8, cursor: null },
    { status: 'completed', limit: 8, cursor: '7' }
  ])
  expect(worker.isMissing(queue, key)).toBe(true)
})

it('finds a download on a renumbered drive, yet confirms its deletion only on the drive it was saved to', async () => {
  const root = await temporaryDirectory()
  const path = join(root, 'photo.jpg')
  const drives = { saved: 54n, other: 56n }
  const drive = { number: drives.other, present: true }
  // An unplugged drive leaves its empty mount folder on the drive below it.
  const worker = makeDownloadReconciliation(async (_path, expected) => {
    if (drive.present) {
      return { state: 'present', device: drive.number, stamp: `1:${drive.number}:1:4:1:1` }
    }
    return { state: expected === drive.number ? 'missing' : 'unavailable' }
  })
  const task = {
    kind: 'social-media',
    status: 'completed',
    output: { filePath: path, size: 4 }
  }
  const inspect = () =>
    worker.inspect(task, root, undefined, [{ path, stamp: `1:${drives.saved}:1:4:1:1` }])
  expect(await inspect()).toBe('present')
  drive.present = false
  expect(await inspect()).toBe('unavailable')
  drive.number = drives.saved
  expect(await inspect()).toBe('missing')
})

it('serializes duplicate recovery requests and follows later completed replacements', async () => {
  const root = await temporaryDirectory()
  const queue = makeQueue()
  const worker = makeDownloadReconciliation()
  await queue.add({ id: 'original', input: { kind: 'video', url: 'https://example.com/post' } })
  const original = queue.complete('original', join(root, 'original.mp4'))
  const recover = () =>
    restoreMissingDownload(queue, original, (task) => worker.inspect(task, root))
  const concurrent = await Promise.all([recover(), recover()])
  const replacements = concurrent.filter(Boolean)
  expect(replacements).toHaveLength(1)
  const id = replacements[0]
  const path = join(root, 'new-location.mp4')
  await writeFile(path, 'data')
  const first = queue.complete(id, path)
  expect(await recover()).toBeUndefined()
  await rm(path)
  const second = await recover()
  expect(second).toBeTypeOf('string')
  expect(second).not.toBe(id)
  expect(queue.get(second).input.options.recoveryOf).toBe(id)
  expect(queue.get('original')).toBe(original)
  expect(queue.get(id)).toBe(first)
  expect(queue.add).toHaveBeenCalledTimes(3)
})

it('reports active and failed recoveries without inserting duplicates', async () => {
  const queue = makeQueue()
  await queue.add({ id: 'receipt', input: { kind: 'video', url: 'https://example.org' } })
  const task = queue.complete('receipt', '/fixture.mp4')
  const recover = () => restoreMissingDownload(queue, task, async () => 'missing')
  expect(recoverySlot(queue, task)).toBe('eligible')
  const id = await recover()
  expect(recoverySlot(queue, task)).toBe('queued')
  expect(await recover()).toBeUndefined()
  queue.get(id).status = 'failed'
  expect(recoverySlot(queue, task)).toBe('failed')
  expect(await recover()).toBe(id)
  expect(queue.retryManual).toHaveBeenCalledTimes(1)
  expect(queue.add).toHaveBeenCalledTimes(2)
  queue.complete(id, '/fixture.mp4')
  expect(recoverySlot(queue, task)).toBe('replaced')
})
