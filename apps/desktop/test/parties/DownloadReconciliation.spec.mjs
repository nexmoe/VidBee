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
import {
  restoreOnlyFansFile,
  verifyOnlyFansFiles
} from '../../src/main/lib/legacy/DownloadReconciliation.entry.ts'
import { makeOnlyFansRecovery } from '../../src/main/lib/legacy/OnlyFansRecovery.driver.ts'
import { probePhysicalFile } from '../../src/main/lib/parties/PartyFilesNode.ts'
import { setDesktopTaskQueueRef } from '../../src/main/lib/queue-ref.ts'

const desktop = vi.hoisted(() => ({ home: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name) => (name === 'downloads' ? `${desktop.home}/Downloads` : desktop.home) }
}))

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
  const list = vi.fn(({ status, limit, cursor = null }) => {
    const all = [...tasks.values()].filter((task) => !status || task.status === status)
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

const profileUrl = 'https://onlyfans.com/example'
const evidenceFixture = async (probe) => {
  const root = await temporaryDirectory()
  const queue = makeQueue()
  const worker = makeDownloadReconciliation(probe)
  const start = async (taskId, mediaId = '1', directory = root, source = profileUrl) => {
    await queue.add({
      id: taskId,
      input: {
        kind: 'video',
        url: source,
        options: {
          onlyFansProfile: source,
          onlyFansMediaId: mediaId,
          customDownloadPath: directory
        }
      }
    })
  }
  const save = async (taskId, path, ...rest) => {
    await start(taskId, ...rest)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'data')
    return queue.complete(taskId, path)
  }
  const noPaths = async () => []
  const verify = (items = [{ id: '1', downloaded: true }], paths = noPaths) =>
    worker.verifyOnlyFans(queue, profileUrl, items, root, paths)
  const restore = (directory, paths = noPaths) =>
    worker.restoreOnlyFans(queue, profileUrl, '1', root, paths, directory)
  return { root, queue, start, save, verify, restore }
}

it('verifies a deletion on demand and restores it once into the selected directory', async () => {
  const { root, queue, save, verify, restore } = await evidenceFixture()
  const path = join(root, 'a.mp4')
  const receipt = await save('original', path)
  // The map can still say that nothing was downloaded.
  const stale = [{ id: '1', downloaded: false }]
  expect(await verify(stale)).toEqual([{ id: '1', state: 'present', path }])
  expect(await restore()).toBe(false)
  await rm(path)
  expect(await verify(stale)).toEqual([{ id: '1', state: 'missing', path }])
  const selected = join(root, 'selected')
  expect((await Promise.all([restore(selected), restore(selected)])).filter(Boolean)).toHaveLength(
    1
  )
  expect(queue.add).toHaveBeenCalledTimes(2)
  expect(queue.add.mock.calls[1][0].input.options).toEqual({
    onlyFansProfile: profileUrl,
    onlyFansMediaId: '1',
    customDownloadPath: selected,
    downloadPath: selected,
    recoveryOf: 'original'
  })
  expect(queue.get('original')).toBe(receipt)
  expect(await verify()).toEqual([{ id: '1', state: 'active' }])
  expect(await restore(selected)).toBe(false)

  const replacementId = queue.add.mock.calls[1][0].id
  const replacement = join(selected, 'a.mp4')
  await mkdir(selected)
  await writeFile(replacement, 'data')
  queue.complete(replacementId, replacement)
  expect(await verify()).toEqual([{ id: '1', state: 'present', path: replacement }])
  await rm(replacement)
  expect(await restore()).toBe(true)
  expect(queue.add.mock.calls[2][0].input.options).toMatchObject({
    customDownloadPath: selected,
    recoveryOf: replacementId
  })
  // A failed recovery is tried again in the newly selected folder instead of queued twice.
  const failedId = queue.add.mock.calls[2][0].id
  queue.get(failedId).status = 'failed'
  expect(await verify()).toEqual([{ id: '1', state: 'missing', path: replacement }])
  expect(await restore(root)).toBe(true)
  expect(queue.retryManual).toHaveBeenCalledWith(
    failedId,
    expect.objectContaining({ customDownloadPath: root })
  )
  expect(queue.add).toHaveBeenCalledTimes(3)
})

it('finds a copy in any destination and ignores other profiles', async () => {
  const { root, save, verify, restore } = await evidenceFixture()
  const kept = join(root, 'first', 'a.mp4')
  const deleted = join(root, 'second', 'a.mp4')
  await save('first', kept, '1', dirname(kept), 'https://www.onlyfans.com/Example/')
  await save('second', deleted, '1', dirname(deleted))
  await save('stranger', join(root, 'b.mp4'), '2', root, 'https://onlyfans.com/other')
  await rm(deleted)
  expect(await verify()).toEqual([{ id: '1', state: 'present', path: kept }])
  expect(await restore()).toBe(false)
  expect(await verify([{ id: '2', downloaded: false }])).toEqual([{ id: '2', state: 'never' }])
})

it('separates lost history from media that was never saved, reading the queue in one batch', async () => {
  const { root, queue, start, save, verify, restore } = await evidenceFixture()
  const items = Array.from({ length: 40 }, (_, index) => ({
    id: String(index + 1),
    downloaded: index % 2 === 0
  }))
  await start('failed', '2')
  queue.get('failed').status = 'failed'
  await start('running', '3')
  const saved = join(root, 'four.mp4')
  await save('four', saved, '4')
  // Completed before output paths were recorded.
  await start('pathless', '6')
  queue.complete('pathless', '')
  const evidence = await verify([...items, { id: '2', downloaded: true }, items[0]])
  expect(evidence.map(({ id }) => id)).toEqual(items.map(({ id }) => id))
  expect(evidence.slice(0, 8)).toEqual([
    { id: '1', state: 'unverified' },
    { id: '2', state: 'unverified' },
    { id: '3', state: 'active' },
    { id: '4', state: 'present', path: saved },
    { id: '5', state: 'unverified' },
    { id: '6', state: 'unverified' },
    { id: '7', state: 'unverified' },
    { id: '8', state: 'never' }
  ])
  expect(queue.list).toHaveBeenCalledTimes(2)
  expect(await restore()).toBe(false)
  expect(await verify([])).toEqual([])
})

it('never treats a disconnected drive as a deletion', async () => {
  const drive = { connected: true }
  const external = '/fixture/drive/a.mp4'
  const { root, queue, start, save, verify, restore } = await evidenceFixture(
    async (path, expected, home) => {
      if (path !== external) {
        return probePhysicalFile(path, expected, home)
      }
      return drive.connected
        ? { state: 'present', device: 54n, stamp: '1:54:1:4:1:1' }
        : { state: expected === 1n ? 'missing' : 'unavailable' }
    }
  )
  await start('external')
  queue.complete('external', external)
  const local = join(root, 'a.mp4')
  await save('local', local)
  await rm(local)
  drive.connected = false
  // Another copy was deleted, but the one on the drive can still exist.
  expect(await verify()).toEqual([{ id: '1', state: 'unavailable', path: external }])
  expect(await restore()).toBe(false)
  drive.connected = true
  expect(await verify()).toEqual([{ id: '1', state: 'present', path: external }])
  drive.connected = false
  const stamped = async (task) =>
    task.id === 'external' ? [{ path: external, stamp: '1:54:1:4:1:1' }] : []
  expect(await verify(undefined, stamped)).toEqual([
    { id: '1', state: 'unavailable', path: external }
  ])
  expect(await restore(undefined, stamped)).toBe(false)
  expect(queue.add).toHaveBeenCalledTimes(2)
})

it('uses the recorded drive for an absent file only', async () => {
  const { root, queue, save, verify } = await evidenceFixture()
  const path = join(root, 'a.mp4')
  await save('original', path)
  const { device } = await probePhysicalFile(path)
  const elsewhere = vi.fn(async () => [{ path, stamp: `1:${device + 1n}:1:4:1:1` }])
  expect((await verify(undefined, elsewhere))[0].state).toBe('present')
  expect(elsewhere).not.toHaveBeenCalled()
  // A new session has not seen the file, so only the library knows which drive held it.
  await rm(path)
  const session = makeDownloadReconciliation()
  const check = (paths) =>
    session.verifyOnlyFans(queue, profileUrl, [{ id: '1', downloaded: true }], root, paths)
  expect((await check(elsewhere))[0].state).toBe('unavailable')
  expect((await check(async () => []))[0].state).toBe('missing')
})

it('connects both requests to the desktop queue', async () => {
  const { root, queue, save } = await evidenceFixture()
  desktop.home = root
  setDesktopTaskQueueRef(queue)
  const path = join(root, 'Downloads', 'a.mp4')
  await save('original', path)
  const items = [{ id: '1', downloaded: false }]
  expect(await verifyOnlyFansFiles(profileUrl, items)).toEqual([
    { id: '1', state: 'present', path }
  ])
  await rm(path)
  expect(await verifyOnlyFansFiles(profileUrl, items)).toEqual([
    { id: '1', state: 'missing', path }
  ])
  expect(await restoreOnlyFansFile(profileUrl, '1', join(root, 'selected'))).toBe(true)
  expect(queue.add.mock.calls[1][0].input.options.customDownloadPath).toBe(join(root, 'selected'))
  expect(await verifyOnlyFansFiles(profileUrl, items)).toEqual([{ id: '1', state: 'active' }])
})

it('does not restore when another download starts during the check', async () => {
  const { root, queue, start, save, restore } = await evidenceFixture()
  const path = join(root, 'a.mp4')
  await save('original', path)
  await rm(path)
  const racing = async () => {
    if (queue.get('racing') === undefined) {
      await start('racing', '1', join(root, 'other'))
    }
    return []
  }
  expect(await restore(undefined, racing)).toBe(false)
  expect(queue.add).toHaveBeenCalledTimes(2)
})

it.each([true, false])(
  'rechecks the selected file after mapping releases the browser (returned: %s)',
  async (returned) => {
    const { root, save, queue, verify, restore } = await evidenceFixture()
    const path = join(root, 'file.mp4')
    const original = await save('saved', path)
    await rm(path)
    let mapping = true
    const desktop = makeOnlyFansRecovery({
      closing: () => false,
      directory: () => root,
      mapping: () => mapping,
      items: () => [{ id: '1', state: 'available', downloaded: true }],
      verify: (_url, items) => verify(items),
      restore: (_url, _id, directory) => restore(directory),
      enqueue: () => {
        throw new Error('Unexpected new download')
      }
    })
    const read = () => desktop.command({ url: profileUrl, action: 'status' })
    expect(desktop.command({ url: profileUrl, action: 'verify' }).checking).toBe(true)
    await vi.waitFor(() => expect(read().files).toEqual([{ id: '1', path, state: 'missing' }]))
    const waiting = desktop.command({ url: profileUrl, action: 'restore', itemIds: ['1'] })
    expect(waiting.requests[0].phase).toBe('waiting')
    if (returned) {
      await writeFile(path, 'data')
    }
    mapping = false
    // No renderer polling during release.
    await vi.waitFor(() => expect(queue.list.mock.calls.length).toBeGreaterThan(2), {
      timeout: 3000
    })
    await vi.waitFor(() => expect(read().requests[0].phase).toBe('done'))
    expect(read().requests[0]).toMatchObject({
      queued: returned ? 0 : 1,
      skipped: returned ? [{ id: '1', reason: 'present' }] : [],
      failed: []
    })
    expect(queue.add).toHaveBeenCalledTimes(returned ? 1 : 2)
    expect(queue.get('saved')).toBe(original)
  }
)

it('isolates a failed file probe from the rest of the profile', async () => {
  const { root, save, verify } = await evidenceFixture(async (path, device, home) => {
    if (path.endsWith('offline.mp4')) {
      throw new Error('Drive unavailable')
    }
    return probePhysicalFile(path, device, home)
  })
  await save('offline', join(root, 'offline.mp4'))
  const file = join(root, 'available.mp4')
  await save('available', file, '2')
  expect(
    await verify([
      { id: '1', downloaded: true },
      { id: '2', downloaded: true }
    ])
  ).toEqual([
    { id: '1', state: 'unavailable' },
    { id: '2', state: 'present', path: file }
  ])
})

it('ends a stalled check without authorizing a restoration', async () => {
  const { queue, root, save } = await evidenceFixture()
  await save('stalled', join(root, 'slow.mp4'))
  const probe = Promise.withResolvers()
  const worker = makeDownloadReconciliation(() => probe.promise, 15)
  const result = await worker.verifyOnlyFans(
    queue,
    profileUrl,
    [{ id: '1', downloaded: true }],
    root,
    async () => []
  )
  expect(result).toEqual([{ id: '1', state: 'unavailable' }])
  probe.resolve({ state: 'missing' })
  await Promise.resolve()
  expect(result[0].state).toBe('unavailable')
})
