import { readFileSync } from 'node:fs'
import { it } from '@effect/vitest'
import { afterEach, describe, expect, vi } from 'vitest'

const engine = vi.hoisted(() => ({
  listMappingJobs: vi.fn(),
  cancelMappingJob: vi.fn(),
  getSocialProfile: vi.fn(),
  listSocialProfiles: vi.fn(),
  mapSocialProfile: vi.fn(),
  stopSocialProfile: vi.fn(),
  openSocialProfileLogin: vi.fn(),
  queueSocialProfileItems: vi.fn(),
  inspectSocialMedia: vi.fn(),
  downloadSocialMedia: vi.fn(),
  listInstagramProfiles: vi.fn(),
  inspectInstagramProfile: vi.fn(),
  cancelInstagramProfileMapping: vi.fn(),
  startInstagramProfileDownload: vi.fn(),
  listOnlyFansProfiles: vi.fn(),
  listFanslyProfiles: vi.fn(),
  onlyFansProfileCommand: vi.fn(),
  fanslyProfileCommand: vi.fn(),
  downloadOnlyFansProfile: vi.fn(),
  downloadFanslyProfile: vi.fn()
}))
vi.mock('../src/main/lib/download-facade', () => ({ downloadEngine: engine }))

import { createMcpSocialTools } from '../src/main/mcp/social-tools'

const tools = createMcpSocialTools()
const invoke = (name: string, input: unknown, signal = new AbortController().signal) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}
const items = Array.from({ length: 130 }, (_, id) => ({
  id: `${id}`,
  url: `https://vsco.co/test/media/${id}`,
  author: 'test',
  images: 1,
  videos: 0
}))
const profile = {
  profileUrl: 'https://vsco.co/test',
  platform: 'vsco',
  owner: 'test',
  updatedAt: 1,
  categories: { gallery: { state: 'mapping', items } }
}

describe('Desktop social MCP boundaries', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pages active category jobs in host order and cancels only the selected ID', async () => {
    const jobs = Array.from({ length: 26 }, (_, index) => ({
      id: `job-${index}`,
      state: index === 0 ? 'running' : 'queued'
    }))
    engine.listMappingJobs.mockReturnValue(jobs)
    expect(await invoke('list_mapping_jobs', {})).toEqual({
      items: jobs.slice(0, 25),
      nextOffset: 25,
      total: 26
    })
    expect(await invoke('list_mapping_jobs', { offset: 25, limit: 1 })).toEqual({
      items: jobs.slice(25),
      nextOffset: null,
      total: 26
    })
    engine.cancelMappingJob.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await invoke('cancel_mapping_job', { id: 'job-25' })).toBe(true)
    expect(engine.cancelMappingJob).toHaveBeenCalledExactlyOnceWith('job-25')
    expect(await invoke('cancel_mapping_job', { id: 'job-25' })).toBe(false)
    expect(engine.stopSocialProfile).not.toHaveBeenCalled()
    expect(engine.cancelInstagramProfileMapping).not.toHaveBeenCalled()
  })
  it('rejects bad pagination, invalid job IDs and aborted calls before touching the queue', async () => {
    engine.listMappingJobs.mockClear()
    engine.cancelMappingJob.mockClear()
    for (const input of [
      { offset: -1 },
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { url: 'x' }
    ]) {
      await expect(invoke('list_mapping_jobs', input)).rejects.toThrow()
    }
    for (const input of [{}, { id: '' }, { id: 42 }, { id: 'job', all: true }]) {
      await expect(invoke('cancel_mapping_job', input)).rejects.toThrow()
    }
    await expect(invoke('cancel_mapping_job', { id: 'job' }, AbortSignal.abort())).rejects.toThrow()
    expect(engine.listMappingJobs).not.toHaveBeenCalled()
    expect(engine.cancelMappingJob).not.toHaveBeenCalled()
  })
  it('pages saved inventory and omits unrequested category items', async () => {
    engine.getSocialProfile.mockReturnValue(profile)
    expect(await invoke('get_social_profile', { url: profile.profileUrl })).toMatchObject({
      categories: { gallery: { total: 130, state: 'mapping' } }
    })
    const page = await invoke('get_social_profile', {
      url: profile.profileUrl,
      category: 'gallery',
      offset: 100,
      limit: 25
    })
    expect(page).toMatchObject({ items: items.slice(100, 125), total: 130, nextOffset: 125 })
    expect(
      JSON.stringify(await invoke('get_social_profile', { url: profile.profileUrl }))
    ).not.toContain('media/129')
  })
  it('rejects unsafe destinations, oversized selections and secret fields before admission', async () => {
    engine.queueSocialProfileItems.mockClear()
    for (const extra of [
      { destination: 'relative/path' },
      { ids: items.map((item) => item.id) },
      { settings: { cookies: 'secret' } }
    ]) {
      await expect(
        invoke('download_social_profile_items', {
          url: profile.profileUrl,
          category: 'gallery',
          ids: ['0'],
          ...extra
        })
      ).rejects.toThrow()
    }
    expect(engine.queueSocialProfileItems).not.toHaveBeenCalled()
  })
  it('states which platforms are mapped without site authentication', () => {
    const golden: { result: { tools: { name: string; description: string }[] } } = JSON.parse(
      readFileSync(new URL('./golden/mcp--tools-list.json', import.meta.url), 'utf8')
    )
    const recorded = golden.result.tools.find((tool) => tool.name === 'map_social_profile')
    const current = tools.find((tool) => tool.definition.name === 'map_social_profile')
    expect(current?.definition.description).toContain(
      'except for LinkedIn and VK, which are always mapped anonymously'
    )
    expect(current?.definition.description).toBe(recorded?.description)
  })

  it('uses the same generic mapper path for every supported platform', async () => {
    engine.mapSocialProfile.mockReturnValue(profile)
    for (const url of [
      'https://vsco.co/test',
      'https://x.com/test',
      'https://www.tiktok.com/@test',
      'https://www.facebook.com/test',
      'https://www.redgifs.com/users/test',
      'https://www.threads.net/@test',
      'https://www.pinterest.com/test',
      'https://www.snapchat.com/add/test',
      'https://www.linkedin.com/in/test-member/',
      'https://vk.ru/fixture_vk',
      'https://www.youtube.com/@test-channel'
    ]) {
      await invoke('map_social_profile', { url, category: 'posts' })
      expect(engine.mapSocialProfile).toHaveBeenLastCalledWith(url, 'posts')
    }
  })
  it('keeps browser-session inventory bounded and dispatches both platforms', async () => {
    engine.onlyFansProfileCommand.mockResolvedValue({ state: 'partial', items })
    engine.fanslyProfileCommand.mockResolvedValue({ state: 'mapping', items })
    for (const platform of ['onlyfans', 'fansly']) {
      expect(
        await invoke('browser_profile_command', {
          platform,
          url: `https://${platform}.com/test`,
          action: 'get',
          limit: 2
        })
      ).toMatchObject({ items: items.slice(0, 2), nextOffset: 2, total: 130 })
    }
  })
  it('propagates cancellation to an in-flight Instagram scan and removes the listener', async () => {
    const controller = new AbortController()
    engine.inspectInstagramProfile.mockImplementation(async () => {
      controller.abort()
      return { categories: [{ category: 'posts', items }], inspectionId: 'scan' }
    })
    const response = await invoke(
      'inspect_instagram_profile',
      { url: 'https://instagram.com/test', categories: ['posts'], wait: true, limit: 2 },
      controller.signal
    )
    expect(engine.cancelInstagramProfileMapping).toHaveBeenCalledWith('https://instagram.com/test')
    expect(response).toMatchObject({ categories: [{ items: items.slice(0, 2), nextOffset: 2 }] })
  })
  it('admits an Instagram map while it runs and reports one that fails at once', async () => {
    vi.useFakeTimers()
    engine.cancelInstagramProfileMapping.mockClear()
    const saved = { categories: [{ category: 'posts', items }], mapping: 'posts' }
    engine.inspectInstagramProfile.mockImplementation((_url, categories) =>
      categories.length ? new Promise(() => undefined) : Promise.resolve(saved)
    )
    const controller = new AbortController()
    const input = { url: 'https://instagram.com/test', categories: ['posts'], limit: 2 }
    const response = invoke('inspect_instagram_profile', input, controller.signal)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await response).toMatchObject({
      mapping: 'posts',
      categories: [{ category: 'posts', items: items.slice(0, 2), total: 130 }]
    })
    controller.abort()
    expect(engine.cancelInstagramProfileMapping).not.toHaveBeenCalled()

    engine.inspectInstagramProfile.mockRejectedValue(new Error('Sign in to Instagram first'))
    await expect(invoke('inspect_instagram_profile', input)).rejects.toThrow(
      'Sign in to Instagram first'
    )
  })
  it('names the tasks a mapped-post request admitted', async () => {
    engine.queueSocialProfileItems.mockImplementation(
      async (_url, _category, _ids, _folder, admitted) => {
        admitted(['task-1'])
        admitted(['task-2', 'task-3'])
        return { count: 3 }
      }
    )
    expect(
      await invoke('download_social_profile_items', {
        url: profile.profileUrl,
        category: 'gallery',
        ids: ['0', '1', '2']
      })
    ).toEqual({ count: 3, ids: ['task-1', 'task-2', 'task-3'] })
  })
  it('keeps the tasks of a mapped-post request that fails half way', async () => {
    const input = { url: profile.profileUrl, category: 'gallery', ids: ['0', '1'] }
    engine.queueSocialProfileItems.mockImplementation(
      async (_url, _category, _ids, _folder, admitted) => {
        admitted(['task-1'])
        throw new Error('The queue is full')
      }
    )
    expect(await invoke('download_social_profile_items', input)).toEqual({
      count: 1,
      ids: ['task-1'],
      error: 'The queue is full'
    })
    engine.queueSocialProfileItems.mockRejectedValue(new Error('No longer in the map'))
    await expect(invoke('download_social_profile_items', input)).rejects.toThrow(
      'No longer in the map'
    )
  })
  it('says which categories need a sign-in', async () => {
    for (const [profileUrl, category, requiresAuth] of [
      ['https://www.threads.net/@test', 'media', true],
      ['https://vsco.co/test', 'gallery', false]
    ] as const) {
      engine.getSocialProfile.mockReturnValue({
        ...profile,
        profileUrl,
        categories: { [category]: { state: 'idle', items: [] } }
      })
      expect(await invoke('get_social_profile', { url: profileUrl })).toMatchObject({
        categories: { [category]: { requiresAuth } }
      })
    }
  })
  it('names the other tabs of a browser profile with their own url and category', async () => {
    engine.onlyFansProfileCommand.mockResolvedValue({
      state: 'complete',
      items: [],
      creatorUsername: 'test',
      linkedChatId: '42'
    })
    const { sources } = (await invoke('browser_profile_command', {
      platform: 'onlyfans',
      url: 'https://onlyfans.com/test',
      action: 'get'
    })) as { sources: { key: string; url: string; category: string }[] }
    expect(sources[0]).toEqual({
      key: 'profile',
      url: 'https://onlyfans.com/test',
      category: 'media'
    })
    expect(sources.find((source) => source.key === 'messages')?.url).toContain('/42')
    engine.onlyFansProfileCommand.mockClear()
    for (const { url, category } of sources) {
      await invoke('browser_profile_command', {
        platform: 'onlyfans',
        url,
        category,
        action: 'map'
      })
      expect(engine.onlyFansProfileCommand).toHaveBeenLastCalledWith({
        url,
        category,
        action: 'map'
      })
    }
    engine.fanslyProfileCommand.mockClear()
    await expect(
      invoke('browser_profile_command', {
        platform: 'fansly',
        url: 'https://fansly.com/test',
        category: 'photos',
        action: 'map'
      })
    ).rejects.toThrow(/media and posts/)
    expect(engine.fanslyProfileCommand).not.toHaveBeenCalled()
  })
  it('names the profile itself before a map has found a chat', async () => {
    const saved = { profileUrl: 'https://onlyfans.com/test', state: 'idle', items: [] }
    const sources = [{ key: 'profile', url: 'https://onlyfans.com/test', category: 'media' }]
    engine.onlyFansProfileCommand.mockResolvedValue(saved)
    engine.listOnlyFansProfiles.mockResolvedValue([saved])
    const input = { platform: 'onlyfans', url: 'https://onlyfans.com/test/media', action: 'get' }
    expect(await invoke('browser_profile_command', input)).toMatchObject({ sources })
    expect(await invoke('list_browser_profiles', { platform: 'onlyfans' })).toMatchObject({
      items: [{ sources }]
    })
  })
  it('selects every new unlocked browser item when no ids are given', async () => {
    const url = 'https://fansly.com/test'
    engine.fanslyProfileCommand.mockResolvedValue({
      state: 'complete',
      items: [
        { id: '1', state: 'available' },
        { id: '2', state: 'available', downloaded: true },
        { id: '3', state: 'locked' },
        { id: '4', state: 'available' }
      ]
    })
    engine.downloadFanslyProfile.mockResolvedValue({ count: 2 })
    const download = (extra: object) =>
      invoke('download_browser_profile', { platform: 'fansly', url, ...extra })
    expect(await download({ newOnly: true })).toEqual({ count: 2 })
    expect(engine.downloadFanslyProfile).toHaveBeenCalledExactlyOnceWith({
      url,
      newOnly: true,
      itemIds: ['1', '4']
    })
    await download({ itemIds: Array.from({ length: 1000 }, (_, id) => `${id}`) })
    expect(engine.downloadFanslyProfile).toHaveBeenCalledTimes(2)
    engine.fanslyProfileCommand.mockResolvedValue({ state: 'complete', items: [] })
    expect(await download({ newOnly: true })).toEqual({ count: 0 })
    await expect(download({})).rejects.toThrow(/newOnly/)
    await expect(download({ itemIds: ['locked id'] })).rejects.toThrow()
    expect(engine.downloadFanslyProfile).toHaveBeenCalledTimes(2)
  })
  it('queues a whole large browser map and says what is left when a later part fails', async () => {
    const url = 'https://fansly.com/test'
    engine.fanslyProfileCommand.mockResolvedValue({
      state: 'complete',
      items: Array.from({ length: 12_000 }, (_, id) => ({ id: `${id}`, state: 'available' }))
    })
    engine.downloadFanslyProfile.mockReset()
    engine.downloadFanslyProfile.mockImplementation(async ({ itemIds }: { itemIds: string[] }) => {
      if (itemIds.length > 10_000) {
        throw new Error('Too many items')
      }
      return { count: itemIds.length }
    })
    const input = { platform: 'fansly', url, newOnly: true }
    expect(await invoke('download_browser_profile', input)).toEqual({ count: 12_000 })
    const queued = engine.downloadFanslyProfile.mock.calls.flatMap(([request]) => request.itemIds)
    expect(new Set(queued).size).toBe(12_000)

    engine.downloadFanslyProfile
      .mockReset()
      .mockResolvedValueOnce({ count: 10_000 })
      .mockRejectedValueOnce(new Error('Finish or stop Fansly mapping before downloading.'))
    expect(await invoke('download_browser_profile', input)).toEqual({
      count: 10_000,
      remaining: 2000,
      error: expect.stringContaining('Finish or stop Fansly mapping')
    })
    // Nothing was queued, so the call fails as a whole.
    engine.downloadFanslyProfile.mockReset().mockRejectedValueOnce(new Error('Finish mapping'))
    await expect(invoke('download_browser_profile', input)).rejects.toThrow('Finish mapping')

    const controller = new AbortController()
    engine.downloadFanslyProfile.mockReset().mockImplementationOnce(async () => {
      controller.abort()
      return { count: 10_000 }
    })
    expect(await invoke('download_browser_profile', input, controller.signal)).toMatchObject({
      count: 10_000,
      remaining: 2000
    })
    expect(engine.downloadFanslyProfile).toHaveBeenCalledTimes(1)
  })
  it.each([
    ['map_social_profile', 'download_social_profile_items'],
    ['inspect_instagram_profile', 'download_instagram_profile'],
    ['browser_profile_command', 'download_browser_profile']
  ])('says that %s downloads nothing and names %s', (name, next) => {
    const description = tools.find((tool) => tool.definition.name === name)?.definition.description
    expect(description).toContain('downloads nothing')
    expect(description).toContain(next)
    expect(description).toContain('control_map_queue')
  })
})
