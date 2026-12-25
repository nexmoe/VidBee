import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { vi } from 'vitest'
import {
  accountKey,
  memberKey,
  partyKey,
  routePartyTask,
  saveRoutes,
  withPartyFolder
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { makePartyDownloads } from '../../src/main/lib/legacy/PartyDownloads.driver.js'
import { setDesktopTaskQueueRef } from '../../src/main/lib/queue-ref.js'

const host = vi.hoisted(() => ({ root: '', settings: {}, inspect: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => host.root } }))
vi.mock('../../src/main/settings.compatibility.js', () => ({
  settingsManager: { getAll: () => ({ downloadPath: host.root, ...host.settings }) }
}))
vi.mock('../../src/main/lib/command-utils.js', () => ({ toSharedSettings: (value) => value }))
vi.mock('../../src/main/lib/legacy/DownloadReconciliation.entry.js', () => ({
  previewSavedDownload: host.inspect
}))

const run = Effect.runPromise
const row = {
  partyId: 'p',
  site: 'x',
  profile: 'https://x.com/atlas',
  url: 'https://x.com/river/status/123',
  post: '123',
  listing: 'media',
  bytes: null,
  receipt: null,
  saved: null,
  kind: 'new',
  partial: false
}
const service = {
  db: { rows: () => Effect.succeed([]) },
  evidence: { reconciliationPaths: () => Effect.succeed([]) }
}
const social = {
  platform: 'x',
  profileUrl: row.profile,
  owner: 'atlas',
  updatedAt: 1,
  categories: {
    media: {
      state: 'complete',
      items: [{ id: 'native', url: row.url, author: 'river', images: 1, videos: 0 }]
    }
  }
}
const browser = (site) => ({
  username: 'atlas',
  profileUrl: `https://${site}.com/atlas`,
  state: 'complete',
  updatedAt: 1,
  pages: 1,
  items: [{ id: '42', postId: '123', category: 'photos', state: 'available' }]
})
const fixture = async (check) => {
  const root = mkdtempSync(join(tmpdir(), 'party-downloads-'))
  host.root = root
  const map = (family, value, name = 'atlas') => {
    mkdirSync(join(root, `${family}-profiles`), { recursive: true })
    writeFileSync(join(root, `${family}-profiles`, `${name}.json`), JSON.stringify(value))
  }
  const tasks = new Map()
  let transition
  const queue = {
    list: vi.fn(() => ({ tasks: [...tasks.values()], nextCursor: null })),
    on: (_name, listener) => {
      transition = listener
    },
    get: (id) => tasks.get(id),
    add: vi.fn(async (request) => {
      tasks.set(request.id, { ...request, kind: request.input.kind, status: 'queued' })
      transition?.({ taskId: request.id })
      return { id: request.id }
    }),
    setMaxPerGroup: vi.fn(async () => {}),
    resume: vi.fn(async (id) => {
      Object.assign(tasks.get(id), { status: 'queued', statusReason: 'resume' })
    }),
    retryManual: vi.fn(async (id) => {
      tasks.get(id).status = 'queued'
    })
  }
  setDesktopTaskQueueRef(queue)
  const port = makePartyDownloads(root)
  const prepare = async (candidate) => run(port.prepare(service, candidate))
  const admit = async (candidate, target, id = 'task', retry = false) =>
    run(port.admit(service, candidate, target, id, retry))
  try {
    await check({ port, queue, tasks, root, map, prepare, admit })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** The folder that the queue uses when it starts the task now. */
const folderOf = (root, task) =>
  routePartyTask(root, { taskId: 'task', input: task.input }, { general: () => host.root }).input
    .options.customDownloadPath
const instagram = (profile) => ({
  inspectionId: 'atlas',
  expiresAt: 1,
  complete: true,
  profile: { username: 'atlas', profileUrl: profile },
  categories: [
    {
      category: 'tagged',
      state: 'ready',
      sourceCount: 1,
      assetCount: 2,
      items: [
        {
          id: 'native',
          url: 'https://www.instagram.com/p/Demo123/',
          assetCount: 2,
          assetIds: ['1', '2']
        }
      ]
    }
  ],
  totalSourceCount: 1,
  totalAssetCount: 2
})
const tagged = {
  ...row,
  site: 'instagram',
  profile: 'https://www.instagram.com/atlas/',
  listing: 'tagged',
  url: 'https://www.instagram.com/p/Demo123/',
  post: 'Demo123'
}

it('indexes saved social posts once and checks volume, space, exact queue ID and retry', () =>
  fixture(async ({ root, map, queue, port, tasks, prepare, admit }) => {
    map('social', social)
    const { target, state } = await prepare(row)
    expect(state).toBe('eligible')
    expect(target.path).toBe(root)
    expect(target.free).toBeGreaterThan(0)
    expect((await prepare(row)).state).toBe('eligible')
    expect(queue.list).toHaveBeenCalledTimes(1)
    expect(await admit(row, { ...target, volume: 'detached' })).toBe('storage')
    expect(await admit({ ...row, bytes: Number.MAX_SAFE_INTEGER }, target)).toBe('space')
    expect(queue.add).not.toHaveBeenCalled()
    expect(await admit(row, target)).toBe('queued')
    expect(tasks.get('task')).toMatchObject({
      groupKey: 'social:x',
      input: {
        kind: 'social-media',
        url: row.url,
        options: {
          sourceContext: { post: 'native', listing: 'media', account: row.profile },
          socialMedia: { media: 'all', scope: 'post' }
        }
      }
    })
    expect((await prepare(row)).state).toBe('duplicate')
    expect(await admit(row, target)).toBe('queued')
    expect(queue.add).toHaveBeenCalledTimes(1)
    const task = tasks.get('task')
    task.status = 'failed'
    task.lastError = { category: 'http-429' }
    expect(port.status('task')).toBe('rate')
    expect(await admit(row, target, 'task', true)).toBe('queued')
    expect(queue.retryManual).toHaveBeenCalledOnce()
    task.status = 'completed'
    expect((await prepare(row)).state).toBe('duplicate')
    expect((await prepare({ ...row, kind: 'partial', partial: true })).state).toBe('eligible')
    expect(port.status('lost')).toBe('unavailable')
  }))

it('continues a task that the queue paused after repeated failures, and no other paused task', () =>
  fixture(async ({ map, queue, port, tasks, prepare, admit }) => {
    map('social', social)
    const { target } = await prepare(row)
    expect(await admit(row, target)).toBe('queued')
    const task = tasks.get('task')

    Object.assign(task, { status: 'paused', statusReason: 'user' })
    expect(port.status('task')).toBe('queued')
    expect(await admit(row, target)).toBe('queued')
    expect(queue.resume).not.toHaveBeenCalled()

    task.statusReason = 'repeated-failure:browser-check'
    expect(port.status('task')).toBe('repeated')
    expect(await admit(row, target)).toBe('queued')
    expect(queue.resume).toHaveBeenCalledExactlyOnceWith('task')
    expect(queue.add).toHaveBeenCalledTimes(1)

    expect(Option.isNone(port.cause('task'))).toBe(true)
    task.lastError = { rawMessage: 'HTTP Error 403: Cloudflare challenge' }
    expect(Option.getOrThrow(port.cause('task')).kind).toBe('browser-check')
    task.lastError = { rawMessage: 'HTTP Error 404: Not Found' }
    expect(Option.isNone(port.cause('task'))).toBe(true)
  }))

it('tries a download again that was held here and then failed in Home', () =>
  fixture(async ({ map, queue, port, tasks, prepare, admit }) => {
    map('social', social)
    const { target } = await prepare(row)
    expect(await admit(row, target)).toBe('queued')
    const task = tasks.get('task')

    for (const category of ['auth-required', 'http-429', 'network-transient']) {
      Object.assign(task, { status: 'failed', lastError: { category } })
      expect(port.status('task')).not.toBe('failed')
      expect(await admit(row, target)).toBe('queued')
    }
    expect(queue.retryManual).toHaveBeenCalledTimes(3)

    // A post that is gone stays failed, and a download the user cancelled stays cancelled.
    Object.assign(task, { status: 'failed', lastError: { category: 'not-found' } })
    expect(await admit(row, target)).toBe('failed')
    task.status = 'cancelled'
    expect(await admit(row, target)).toBe('skipped')
    expect(queue.retryManual).toHaveBeenCalledTimes(3)
  }))

it('retries with the sign-in and proxy of this moment and keeps the other options', () =>
  fixture(async ({ map, queue, tasks, prepare, admit }) => {
    map('social', social)
    const { target } = await prepare(row)
    await admit(row, target)
    const task = tasks.get('task')
    const { options } = task.input
    Object.assign(task, { status: 'failed', lastError: { category: 'auth-required' } })
    host.settings = {
      browserForCookies: 'none',
      cookiesPath: '/new-cookies.txt',
      proxy: 'http://p'
    }
    try {
      expect(await admit(row, target, 'task', true)).toBe('queued')
    } finally {
      host.settings = {}
    }
    expect(queue.retryManual).toHaveBeenCalledExactlyOnceWith('task', {
      ...options,
      settings: {
        ...options.settings,
        browserForCookies: 'none',
        cookiesPath: '/new-cookies.txt',
        proxy: 'http://p'
      }
    })
  }))

it('routes an Instagram gallery to its saved folder and refuses a removed destination', () =>
  fixture(async ({ root, map, tasks, prepare, admit }) => {
    const directory = join(root, 'custom')
    mkdirSync(directory)
    const key = createHash('sha256')
      .update(JSON.stringify(['instagram', 'atlas']))
      .digest('hex')
    writeFileSync(join(root, 'party-destinations.json'), JSON.stringify({ [key]: directory }))
    const candidate = tagged
    map('instagram', instagram(candidate.profile))
    const { target } = await prepare(candidate)
    expect(target.path).toBe(directory)
    rmSync(directory, { recursive: true })
    expect(await admit(candidate, target)).toBe('storage')
    mkdirSync(directory)
    expect(await admit(candidate, target)).toBe('queued')
    expect(tasks.get('task')).toMatchObject({
      groupKey: 'instagram-profile',
      input: {
        kind: 'instagram-profile-category',
        options: {
          expectedAssetCount: 2,
          sourceContext: { listing: 'tagged', post: 'native' }
        }
      }
    })
    const { options } = routePartyTask(root, {
      taskId: 'task',
      input: tasks.get('task').input
    }).input
    expect(options).toMatchObject({
      customDownloadPath: directory,
      galleryDlDirectoryTemplate: directory
    })
  }))

it.each([false, true])(
  'previews and starts a mapped post in the folder of its party, account folder: %s',
  (own) =>
    fixture(async ({ root, map, tasks, prepare, admit }) => {
      const band = join(root, 'band')
      const account = join(root, 'account')
      mkdirSync(band)
      mkdirSync(account)
      const saved = {
        [partyKey('p')]: band,
        [memberKey('x', 'atlas')]: 'p',
        ...(own ? { [accountKey('x', 'atlas')]: account } : {})
      }
      writeFileSync(join(root, 'party-destinations.json'), JSON.stringify(saved))
      map('social', social)
      const { state, target } = await prepare(row)
      expect(state).toBe('eligible')
      expect(target.path).toBe(own ? account : band)
      expect(target.free).toBeGreaterThan(0)
      expect(await admit(row, target)).toBe('queued')
      expect(folderOf(root, tasks.get('task'))).toBe(target.path)
      // A subfolder of the party folder can be created later. The folder itself must be there.
      rmSync(target.path, { recursive: true })
      expect(await admit(row, target, 'next')).not.toBe('queued')
    })
)

const x = { candidate: row, map: ['social', social], usual: '' }
const gallery = {
  candidate: tagged,
  map: ['instagram', instagram(tagged.profile)],
  usual: 'Instagram/atlas/Tagged'
}
const photos = {
  candidate: {
    ...row,
    site: 'onlyfans',
    profile: 'https://onlyfans.com/atlas',
    listing: 'photos',
    url: 'https://onlyfans.com/123/atlas'
  },
  map: ['onlyfans', browser('onlyfans')],
  usual: ''
}
for (const [first, next] of [
  ['one', 'two'],
  ['parties/one', 'parties'],
  ['parties', 'parties/one']
]) {
  it.each([
    ['X', x],
    ['Instagram', gallery],
    ['OnlyFans', photos]
  ])(`lets a waiting %s download of a batch follow its party from ${first} to ${next}`, (_, post) =>
    fixture(async ({ root, map, tasks, prepare, admit }) => {
      map(...post.map)
      const { site } = post.candidate
      const party = async (folder) => {
        if (folder) {
          mkdirSync(folder, { recursive: true })
        }
        await run(
          saveRoutes(root, (saved) => ({
            ...withPartyFolder(saved, 'p', folder),
            [memberKey(site, 'atlas')]: 'p'
          }))
        )
      }
      const at = (folder) => join(folder, post.usual)
      const [before, after] = [join(root, first), join(root, next)]
      await party(before)
      const { target } = await prepare(post.candidate)
      expect(target.path).toBe(at(before))
      expect(await admit(post.candidate, target)).toBe('queued')
      const task = tasks.get('task')
      expect(folderOf(root, task)).toBe(at(before))
      await party(after)
      expect(folderOf(root, task)).toBe(at(after))
      // The reviewed folder can be gone. The rest of the batch and a retry use the present one.
      if (!after.startsWith(before)) {
        rmSync(before, { recursive: true })
      }
      task.status = 'failed'
      expect(await admit(post.candidate, target, 'task', true)).toBe('queued')
      tasks.clear()
      expect(await admit(post.candidate, target, 'later')).toBe('queued')
      expect(folderOf(root, tasks.get('later'))).toBe(at(after))
      await party(null)
      expect(folderOf(root, task)).toBe(at(root))
      tasks.clear()
      expect(await admit(post.candidate, target, 'last')).toBe('queued')
      expect(folderOf(root, tasks.get('last'))).toBe(at(root))
      // A folder that the party gets while the download waits counts as well.
      await party(before)
      expect(folderOf(root, tasks.get('last'))).toBe(at(before))
      // A changed general folder does not hold a waiting download back from its party.
      host.root = join(root, 'general')
      expect(folderOf(root, tasks.get('last'))).toBe(at(before))
    })
  )
}

it('stops a batch when only the general folder changed since its preview', () =>
  fixture(async ({ root, map, prepare, admit }) => {
    map('social', social)
    const { target } = await prepare(row)
    host.root = join(root, 'general')
    mkdirSync(host.root)
    expect(await admit(row, target)).toBe('storage')
  }))

it('sends the rest of a batch to the own folder that its account got after the preview', () =>
  fixture(async ({ root, map, tasks, prepare, admit }) => {
    map('social', social)
    const { target } = await prepare(row)
    const own = join(root, 'own')
    mkdirSync(own)
    await run(saveRoutes(root, (saved) => ({ ...saved, [accountKey('x', 'atlas')]: own })))
    expect(await admit(row, target)).toBe('queued')
    expect(folderOf(root, tasks.get('task'))).toBe(own)
  }))

it('recovers a file of a former party folder into the present one', () =>
  fixture(async ({ root, tasks, prepare, admit }) => {
    const candidate = { ...row, kind: 'missing', receipt: 'original', saved: 4 }
    const [before, after] = ['before', 'after'].map((name) => join(root, name))
    mkdirSync(after)
    const party = (folder) => run(saveRoutes(root, (saved) => withPartyFolder(saved, 'p', folder)))
    await party(before)
    await party(after)
    // This task was saved without the account that it belongs to.
    tasks.set('original', {
      id: 'original',
      status: 'completed',
      kind: 'video',
      enteredStatusAt: 4,
      createdAt: 1,
      updatedAt: 4,
      input: {
        kind: 'video',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        options: {
          settings: { downloadPath: before },
          customDownloadPath: join(before, 'YouTube')
        }
      }
    })
    host.inspect.mockResolvedValue('eligible')
    const { state, target } = await prepare(candidate)
    expect({ state, path: target.path }).toEqual({
      state: 'eligible',
      path: join(after, 'YouTube')
    })
    expect(await admit(candidate, target)).toBe('queued')
    expect(folderOf(root, tasks.get('task'))).toBe(join(after, 'YouTube'))
    await party(null)
    expect(folderOf(root, tasks.get('task'))).toBe(join(root, 'YouTube'))
  }))

it.each(['fansly', 'onlyfans'])(
  'admits only available %s map members with distinct persisted queue identities',
  (site) =>
    fixture(async ({ root, map, tasks, prepare, admit, port }) => {
      const data = browser(site)
      data.items.push(
        { ...data.items[0], id: '43' },
        { ...data.items[0], id: '44', state: 'locked' }
      )
      map(site, data)
      const candidate = {
        ...row,
        site,
        profile: data.profileUrl,
        listing: 'photos',
        url: site === 'fansly' ? 'https://fansly.com/post/123' : 'https://onlyfans.com/123/atlas'
      }
      const { target, members } = await prepare(candidate)
      expect(members).toEqual(['42', '43'])
      expect(await admit({ ...candidate, member: members[0] }, target)).toBe('queued')
      expect(tasks.size).toBe(1)
      expect(await admit({ ...candidate, member: members[1] }, target, 'task_1')).toBe('queued')
      expect(tasks.size).toBe(2)
      expect(tasks.get('task')).toMatchObject({
        groupKey: `${site}-browser`,
        input: {
          url: site === 'fansly' ? `${data.profileUrl}/posts` : candidate.url,
          options: {
            onlyFansProfile: data.profileUrl,
            onlyFansMediaId: '42',
            customDownloadPath: root
          }
        }
      })
      expect(tasks.get('task_1').input.options.onlyFansMediaId).toBe('43')
      tasks.get('task').status = 'completed'
      expect(port.status('task_1')).toBe('queued')
      tasks.get('task_1').status = 'completed'
      expect(port.status('task')).toBe('completed')
    })
)

it('checks the original completion and missing files again before replaying the saved input', () =>
  fixture(async ({ root, tasks, prepare, admit }) => {
    const candidate = { ...row, kind: 'missing', receipt: 'original', saved: 4 }
    tasks.set('original', {
      id: 'original',
      status: 'completed',
      kind: 'video',
      enteredStatusAt: 4,
      createdAt: 1,
      updatedAt: 4,
      groupKey: 'old',
      input: {
        kind: 'video',
        url: row.url,
        options: { format: 'original', customDownloadPath: root }
      }
    })
    host.inspect.mockResolvedValue('eligible')
    const { target } = await prepare(candidate)
    expect((await prepare({ ...candidate, saved: 3 })).state).toBe('unavailable')
    host.inspect.mockResolvedValueOnce('unavailable')
    expect(await admit(candidate, target)).toBe('skipped')
    expect(tasks.size).toBe(1)
    expect(await admit(candidate, target)).toBe('queued')
    expect(tasks.get('task')).toMatchObject({
      groupKey: 'old',
      input: { options: { format: 'original', recoveryOf: 'original' } }
    })
  }))

it('rejects a changed saved map without admitting new URLs', () =>
  fixture(async ({ map, prepare, admit, tasks }) => {
    map('social', social)
    const { target } = await prepare(row)
    map('social', { ...social, categories: {} })
    expect(await admit(row, target)).toBe('skipped')
    expect(tasks.size).toBe(0)
  }))

it.each([
  [
    'chat:456:messages:photos',
    'chat:456:123',
    'https://onlyfans.com/my/chats/chat/456',
    { chatId: '456', creatorUsername: 'atlas' },
    '?firstId=123'
  ],
  [
    'purchased:456:all:photos',
    '123',
    'https://onlyfans.com/my/collections/user-lists/purchased/posts/456',
    { purchasedUserId: '456', purchasedRoute: 'all' },
    '#media=42'
  ]
])('keeps the saved browser route for %s', (listing, post, url, extra, suffix) =>
  fixture(async ({ map, prepare, admit, tasks }) => {
    const creator = browser('onlyfans')
    map('onlyfans', { ...creator, linkedChatId: '456' })
    map('onlyfans', { ...creator, username: '456', profileUrl: url, ...extra }, 'route')
    const candidate = { ...row, site: 'onlyfans', profile: creator.profileUrl, listing, post, url }
    const { target } = await prepare(candidate)
    expect(await admit(candidate, target)).toBe('queued')
    expect(tasks.get('task').input).toMatchObject({
      url: url + suffix,
      options: { onlyFansProfile: url, profileCreator: 'atlas', onlyFansMediaId: '42' }
    })
  })
)

it('uses the general task builder and saved native post identity for mapped galleries', () =>
  fixture(async ({ map, prepare, admit, tasks }) => {
    const profile = 'https://www.pinterest.com/atlas/'
    const url = 'https://www.pinterest.com/pin/123/'
    map('social', {
      ...social,
      platform: 'pinterest',
      profileUrl: profile,
      categories: {
        posts: { state: 'complete', items: [{ ...social.categories.media.items[0], url }] }
      }
    })
    const candidate = { ...row, site: 'pinterest', listing: 'posts', profile, url }
    const { target } = await prepare(candidate)
    expect(await admit(candidate, target)).toBe('queued')
    expect(tasks.get('task').input).toMatchObject({
      url,
      kind: 'pinterest-gallery',
      options: {
        clientId: 'task',
        sourceContext: { site: 'pinterest', post: 'native', listing: 'posts' }
      }
    })
  }))
