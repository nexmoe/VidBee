// @vitest-environment happy-dom
import { describe, expect, it } from '@effect/vitest'
import type { OnlyFansCommand } from '@vidbee/downloader-core/onlyfans-profile'
import { vi } from 'vitest'
import {
  mapAllProfileSources,
  profileMapQueue
} from '../../src/renderer/src/lib/batch-profile-mapping'
import {
  createProfileMapQueue,
  type MapAccount,
  type MapSource
} from '../../src/renderer/src/lib/profile-map-queue'
import { loadLinkedMapAccounts } from '../../src/renderer/src/pages/parties/PartyMapAccounts'

const mocks = vi.hoisted(() => ({
  inspectInstagramProfile: vi.fn(),
  startInstagramProfileDownload: vi.fn(),
  listMappingJobs: vi.fn(),
  cancelMappingJob: vi.fn(),
  mapSocialProfile: vi.fn(),
  getSocialProfile: vi.fn(),
  browserProfileCommand: vi.fn(),
  browserProfileDownload: vi.fn(),
  partyProfiles: vi.fn(),
  autoDownload: true
}))

vi.mock('../../src/renderer/src/runtime/PartyClient.entry', () => ({
  partyClient: async () => ({ 'Parties.Profiles': mocks.partyProfiles })
}))
vi.mock('../../src/renderer/src/lib/ipc', () => ({ ipcServices: { download: mocks } }))
vi.mock('../../src/renderer/src/hooks/use-mapping-jobs', () => ({ refreshMappingJobs: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-auto-download', () => ({
  readMapAutoDownload: () => mocks.autoDownload,
  useMapAutoDownload: () => mocks.autoDownload
}))
vi.mock('../../src/renderer/src/lib/browser-profile-command', () => ({
  browserProfileCommand: mocks.browserProfileCommand,
  browserProfileDownload: mocks.browserProfileDownload
}))
vi.mock('../../src/renderer/src/i18n', () => ({ default: { t: (key: string) => key } }))

const until = (assertion: () => void) => vi.waitFor(assertion, { interval: 5 })
const errorMessage = (error: unknown) => String(error)
const accounts: MapAccount[] = Array.from({ length: 250 }, (_, index) => ({
  url: `https://www.instagram.com/user.${index}/`,
  label: `user ${index}`
}))

describe('profile map queue', () => {
  it('loads every linked account across page boundaries before mapping', async () => {
    mocks.partyProfiles.mockImplementation(async ({ cursor, limit }) => {
      const start = Number(cursor ?? 0)
      const next = start + limit
      return {
        rows: accounts.slice(start, next).map(({ url, label }) => ({
          site: 'instagram',
          account: label,
          url
        })),
        next: next < accounts.length ? String(next) : null
      }
    })
    const rows = await loadLinkedMapAccounts('party-1', new AbortController().signal)
    expect(rows.map(({ url }) => url)).toEqual(accounts.map(({ url }) => url))
    expect(mocks.partyProfiles.mock.calls).toEqual([
      [{ partyId: 'party-1', limit: 100 }],
      [{ partyId: 'party-1', limit: 100, cursor: '100' }],
      [{ partyId: 'party-1', limit: 100, cursor: '200' }]
    ])
  })

  it('serializes a large batch across accounts and keeps going after a source fails', async () => {
    let active = 0
    let peak = 0
    const map = vi.fn(async () => {
      active += 1
      peak = Math.max(peak, active)
      await Promise.resolve()
      active -= 1
    })
    const queue = createProfileMapQueue(
      async function* (account): AsyncIterable<MapSource> {
        yield {
          label: 'Posts',
          async map() {
            await map()
            if (account === accounts[5]) {
              throw new Error('Login required')
            }
          }
        }
        yield { label: 'Stories', map }
      },
      () => false,
      errorMessage
    )
    queue.start('party:1', async () => accounts)
    await until(() =>
      expect(queue.snapshot()).toMatchObject({
        phase: 'finished',
        total: 250,
        processed: 250,
        errors: [{ id: 0, label: 'user 5 · Posts', message: 'Error: Login required' }]
      })
    )
    expect(peak).toBe(1)
    expect(map).toHaveBeenCalledTimes(500)
  })

  it('keeps its slot during cancellation and drops the remaining work', async () => {
    const released = Promise.withResolvers<void>()
    const map = vi.fn(async (signal: AbortSignal) => {
      await released.promise
      signal.throwIfAborted()
    })
    const queue = createProfileMapQueue(
      async function* (): AsyncIterable<MapSource> {
        yield { label: 'Posts', map }
      },
      () => true,
      errorMessage
    )
    queue.start('party:1', async () => accounts)
    await until(() => expect(map).toHaveBeenCalledTimes(1))
    queue.cancel()
    const load = vi.fn(async () => accounts)
    queue.start('party:2', load)
    expect(load).not.toHaveBeenCalled()
    expect(queue.snapshot()?.stopping).toBe(true)
    released.resolve()
    await until(() => expect(queue.snapshot()?.phase).toBe('cancelled'))
    expect(queue.snapshot()?.errors).toEqual([])
    expect(map).toHaveBeenCalledTimes(1)
  })

  it('respects disabling auto-download while a batch is running', async () => {
    let enabled = true
    const stopped = Promise.withResolvers<void>()
    const download = vi.fn(async () => {})
    const map = vi.fn(async () => {
      await stopped.promise
      return download
    })
    const queue = createProfileMapQueue(
      async function* (): AsyncIterable<MapSource> {
        yield { label: 'Posts', map }
      },
      () => enabled,
      errorMessage
    )
    queue.start('party:1', async () => accounts.slice(0, 1))
    await until(() => expect(map).toHaveBeenCalledOnce())
    enabled = false
    stopped.resolve()
    await until(() => expect(queue.snapshot()?.phase).toBe('finished'))
    expect(download).not.toHaveBeenCalled()
  })
})

describe('desktop map sources', () => {
  it('maps every Instagram category and downloads successful categories only', async () => {
    mocks.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      categories: [
        {
          category,
          state: category === 'stories' ? 'auth-required' : 'ready',
          errorCode: category === 'stories' ? 'auth-required' : undefined,
          mappedAt: Date.now(),
          items: [{ id: '1' }]
        }
      ],
      inspectionId: category
    }))
    mocks.startInstagramProfileDownload.mockResolvedValue({ tasks: [] })
    const url = 'https://www.instagram.com/sample/'
    mapAllProfileSources('instagram', url, '/sample')
    await until(() => expect(profileMapQueue.snapshot()?.phase).toBe('finished'))
    expect(mocks.inspectInstagramProfile.mock.calls).toEqual(
      ['highlights', 'posts', 'reels', 'tagged', 'stories'].map((category) => [url, [category]])
    )
    expect(mocks.startInstagramProfileDownload).toHaveBeenCalledTimes(4)
    expect(mocks.startInstagramProfileDownload).toHaveBeenCalledWith({
      categories: ['posts'],
      customDownloadPath: '/sample',
      newOnly: true,
      inspectionId: 'posts'
    })
    expect(profileMapQueue.snapshot()?.errors).toHaveLength(1)
  })

  it('cancels an admitted Instagram job by ID and dispatches no further categories', async () => {
    const url = 'https://www.instagram.com/stop_me/'
    const request = Promise.withResolvers<unknown>()
    mocks.inspectInstagramProfile.mockReset().mockReturnValue(request.promise)
    mocks.startInstagramProfileDownload.mockClear()
    mocks.listMappingJobs
      .mockReset()
      .mockResolvedValue([
        { id: 'instagram-cancel', mapper: 'instagram', profileUrl: url, category: 'highlights' }
      ])
    mocks.cancelMappingJob.mockReset().mockImplementation(async () => {
      request.resolve({ categories: [{ category: 'highlights', state: 'cancelled' }] })
      return true
    })

    mapAllProfileSources('instagram-cancel', url)
    await until(() => expect(mocks.inspectInstagramProfile).toHaveBeenCalledOnce())
    profileMapQueue.cancel()
    await vi.waitFor(() => expect(profileMapQueue.snapshot()?.phase).toBe('cancelled'), {
      timeout: 2500
    })
    expect(mocks.cancelMappingJob).toHaveBeenCalledWith('instagram-cancel')
    expect(mocks.inspectInstagramProfile).toHaveBeenCalledOnce()
    expect(mocks.startInstagramProfileDownload).not.toHaveBeenCalled()
  })

  it('waits for a queued social category and cancels the actual mapper job', async () => {
    const url = 'https://x.com/sample'
    mocks.autoDownload = false
    mocks.listMappingJobs.mockClear()
    mocks.cancelMappingJob.mockClear()
    mocks.mapSocialProfile.mockImplementation(async (_url, category) => {
      mocks.listMappingJobs.mockResolvedValue([
        { id: 'queued-source', mapper: 'social', profileUrl: url, category }
      ])
      return { profileUrl: url }
    })
    mocks.cancelMappingJob.mockImplementation(async () => {
      mocks.listMappingJobs.mockResolvedValue([])
      return true
    })
    mocks.getSocialProfile.mockResolvedValue({ profileUrl: url, categories: {} })
    try {
      mapAllProfileSources('social', url)
      await until(() => expect(mocks.listMappingJobs).toHaveBeenCalled())
      expect(mocks.mapSocialProfile).toHaveBeenCalledTimes(1)
      profileMapQueue.cancel()
      await vi.waitFor(() => expect(profileMapQueue.snapshot()?.phase).toBe('cancelled'), {
        timeout: 3500
      })
      expect(mocks.cancelMappingJob).toHaveBeenCalledWith('queued-source')
      expect(mocks.mapSocialProfile).toHaveBeenCalledTimes(1)
    } finally {
      mocks.autoDownload = true
    }
  })

  it('maps OnlyFans posts and six linked chat routes before admitting browser downloads', async () => {
    const url = 'https://onlyfans.com/sample'
    const chat = 'https://onlyfans.com/my/chats/chat/123'
    const events: string[] = []
    mocks.browserProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        events.push(`map:${input.url}:${input.category}`)
      }
      return {
        state: 'complete',
        linkedChatId: '123',
        items: [{ id: '1', state: 'available' }]
      }
    })
    mocks.browserProfileDownload.mockImplementation(async ({ url }) => {
      events.push(`download:${url}`)
      return { count: 1 }
    })
    mapAllProfileSources('onlyfans', url, '/sample')
    await until(() => expect(profileMapQueue.snapshot()?.phase).toBe('finished'))
    expect(events.slice(0, 7)).toEqual([
      `map:${url}:posts`,
      ...[
        '',
        '/gallery',
        '/gallery/opened',
        '/gallery/purchased',
        '/gallery/photos',
        '/gallery/videos'
      ].map((route) => `map:${chat}${route}:media`)
    ])
    expect(events[7]).toBe(`download:${url}`)
    expect(mocks.browserProfileDownload).toHaveBeenCalledTimes(7)
    expect(profileMapQueue.snapshot()?.errors).toEqual([])
  })
  it('keeps deferred Fansly posts when the shared profile fails during media mapping', async () => {
    const url = 'https://fansly.com/sample'
    const posts = `${url}/posts`
    const media = `${url}/media`
    const mapped: string[] = []
    let failed = false
    mocks.browserProfileCommand.mockReset().mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        mapped.push(input.url)
        failed = input.url === media && mapped.length === 2
      }
      if (failed) {
        return { state: 'failed', error: 'Media unavailable', items: [] }
      }
      return {
        state: 'complete',
        items: input.url === posts ? [{ id: 'post-1', state: 'available' }] : []
      }
    })
    mocks.browserProfileDownload.mockReset().mockResolvedValue({ count: 1 })
    mapAllProfileSources('fansly-retry', url, '/fixture')
    await until(() => expect(profileMapQueue.snapshot()?.phase).toBe('finished'))
    expect(profileMapQueue.snapshot()?.errors).toHaveLength(2)
    expect(mocks.browserProfileDownload).not.toHaveBeenCalled()

    profileMapQueue.retry()
    await until(() => expect(profileMapQueue.snapshot()?.phase).toBe('finished'))
    expect(mapped).toEqual([posts, media, media])
    expect(mocks.browserProfileDownload).toHaveBeenCalledExactlyOnceWith({
      url: posts,
      itemIds: ['post-1'],
      newOnly: true,
      customDownloadPath: '/fixture'
    })
    expect(profileMapQueue.snapshot()?.errors).toEqual([])
  })

  it('stops an active Fansly map and leaves the second route queued out', async () => {
    const url = 'https://fansly.com/sample'
    let active = false
    mocks.browserProfileCommand.mockReset().mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        active = true
      }
      if (input.action === 'stop') {
        active = false
      }
      return { state: active ? 'mapping' : 'idle', items: [] }
    })
    mocks.browserProfileDownload.mockClear()
    mapAllProfileSources('fansly-cancel', url)
    await until(() => expect(active).toBe(true))
    profileMapQueue.cancel()
    await vi.waitFor(() => expect(profileMapQueue.snapshot()?.phase).toBe('cancelled'), {
      timeout: 2500
    })
    const commands = mocks.browserProfileCommand.mock.calls.map(([input]) => input)
    expect(commands.filter(({ action }) => action === 'map')).toEqual([
      { url: `${url}/posts`, category: 'posts', action: 'map' }
    ])
    expect(commands).toContainEqual({ url: `${url}/posts`, action: 'stop' })
    expect(active).toBe(false)
    expect(mocks.browserProfileDownload).not.toHaveBeenCalled()
  })
})

describe('persistent batch mapping', () => {
  const memory = () => {
    let value: string | null = null
    return {
      read: () => value,
      write: (next: string | null) => {
        value = next
      }
    }
  }

  it('restores a 63-account batch paused and resumes inside the third account', async () => {
    const store = memory()
    const calls: string[] = []
    const blocked = Promise.withResolvers<void>()
    const make = () =>
      createProfileMapQueue(
        async function* (account) {
          for (const key of ['posts', 'stories']) {
            yield {
              key,
              label: key,
              async map(signal, auto) {
                calls.push(account.label + key)
                expect(auto()).toBe(false)
                if (calls.length === 6) {
                  await blocked.promise
                }
                signal.throwIfAborted()
              }
            }
          }
        },
        () => false,
        errorMessage,
        store
      )
    const first = make()
    first.start('party:1', async () => accounts.slice(0, 63))
    await until(() => expect(calls).toHaveLength(6))
    const saved = store.read()
    first.pause()
    blocked.resolve()
    await until(() => expect(first.snapshot()?.phase).toBe('paused'))
    store.write(saved)
    const next = make()
    expect(next.snapshot()).toMatchObject({ phase: 'paused', processed: 2, total: 63 })
    expect(calls).toHaveLength(6)
    next.resume()
    await until(() => expect(next.snapshot()?.phase).toBe('finished'))
    expect(calls.slice(4, 8)).toEqual([
      'user 2posts',
      'user 2stories',
      'user 2stories',
      'user 3posts'
    ])
    expect(calls).toHaveLength(127)
    expect(store.read()).toBeNull()
  })

  it('retries only failed sources after restart and retains the original download opt-out', async () => {
    const store = memory()
    let enabled = false
    const calls: string[] = []
    const make = () =>
      createProfileMapQueue(
        async function* () {
          for (const key of ['posts', 'stories']) {
            yield {
              key,
              label: key,
              async map(_signal, auto) {
                calls.push(key)
                expect(auto()).toBe(false)
                if (calls.length === 1) {
                  throw new Error('private provider detail')
                }
              }
            }
          }
        },
        () => enabled,
        errorMessage,
        store
      )
    const first = make()
    first.start('single', async () => accounts.slice(0, 1))
    await until(() => expect(first.snapshot()?.phase).toBe('finished'))
    expect(store.read()).not.toContain('private provider detail')
    enabled = true
    const second = make()
    expect(second.snapshot()?.errors).toHaveLength(1)
    second.retry()
    await until(() => expect(second.snapshot()).toMatchObject({ phase: 'finished', errors: [] }))
    expect(calls).toEqual(['posts', 'stories', 'posts'])
    expect(store.read()).toBeNull()
  })
})

describe('checkpoint safety', () => {
  it('retains deferred browser downloads across restart and retries admission without remapping', async () => {
    let value: string | null = null
    const blocked = Promise.withResolvers<void>()
    const map = vi.fn(async () => async () => {
      await blocked.promise
    })
    const download = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined)
    const make = () =>
      createProfileMapQueue(
        async function* () {
          yield { key: 'chat', label: 'Gallery', map }
        },
        () => true,
        errorMessage,
        {
          read: () => value,
          write: (next) => {
            value = next
          },
          download
        }
      )
    const first = make()
    first.start('test', [{ ...accounts[0], destination: '/test' }])
    await until(() => expect(first.snapshot()?.phase).toBe('downloading'))
    first.pause()
    blocked.resolve()
    await until(() => expect(first.snapshot()?.phase).toBe('paused'))
    const restored = make()
    expect(download).not.toHaveBeenCalled()
    restored.resume()
    await until(() => expect(restored.snapshot()?.phase).toBe('finished'))
    expect(restored.snapshot()?.errors).toHaveLength(1)
    const retry = make()
    retry.retry()
    await until(() => expect(retry.snapshot()?.phase).toBe('finished'))
    expect(download).toHaveBeenCalledTimes(2)
    expect(download.mock.calls[0].slice(0, 2)).toEqual([
      { ...accounts[0], destination: '/test' },
      'chat'
    ])
    expect(map).toHaveBeenCalledOnce()
    expect(value).toBeNull()
  })

  it('recovers interrupted account pagination only on request and discards cancelled work', async () => {
    let value: string | null = null
    const reload = vi.fn(async () => accounts.slice(0, 1))
    const map = vi.fn(async () => {})
    const make = () =>
      createProfileMapQueue(
        async function* () {
          yield { label: 'Posts', map }
        },
        () => false,
        errorMessage,
        {
          read: () => value,
          write: (next) => {
            value = next
          },
          reload
        }
      )
    const loading = Promise.withResolvers<readonly MapAccount[]>()
    const first = make()
    first.start('party:123', () => loading.promise)
    first.pause()
    loading.resolve(accounts)
    await until(() => expect(first.snapshot()?.phase).toBe('paused'))
    const resumed = make()
    expect(reload).not.toHaveBeenCalled()
    resumed.resume()
    await until(() => expect(resumed.snapshot()?.phase).toBe('finished'))
    expect(reload).toHaveBeenCalledWith('party:123', expect.any(AbortSignal))
    expect(map).toHaveBeenCalledOnce()
    resumed.start('party:123', async () => accounts)
    resumed.cancel()
    expect(make().snapshot()).toBeUndefined()
    await until(() => expect(resumed.snapshot()?.phase).toBe('cancelled'))
  })

  it('blocks invalid and unwritable checkpoints before invoking mappers', async () => {
    let value: string | null = '{broken'
    const map = vi.fn(async () => {})
    const queue = createProfileMapQueue(
      async function* () {
        yield { label: 'Posts', map }
      },
      () => true,
      errorMessage,
      {
        read: () => value,
        write: (next) => {
          if (next) {
            throw new Error('quota')
          }
          value = next
        }
      }
    )
    expect(queue.snapshot()?.problem).toBe('invalid')
    queue.cancel()
    expect(value).toBeNull()
    queue.start('test', accounts)
    expect(queue.snapshot()).toMatchObject({ phase: 'paused', problem: 'storageError' })
    expect(map).not.toHaveBeenCalled()
  })
})
