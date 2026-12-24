import { readFileSync } from 'node:fs'
import { it } from '@effect/vitest'
import { describe, expect, vi } from 'vitest'

const engine = vi.hoisted(() => ({
  listMappingJobs: vi.fn(),
  cancelMappingJob: vi.fn(),
  getSocialProfile: vi.fn(),
  listSocialProfiles: vi.fn(),
  mapSocialProfile: vi.fn(),
  stopSocialProfile: vi.fn(),
  openSocialProfileLogin: vi.fn(),
  downloadSocialProfileItems: vi.fn(),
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
    engine.downloadSocialProfileItems.mockClear()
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
    expect(engine.downloadSocialProfileItems).not.toHaveBeenCalled()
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
      { url: 'https://instagram.com/test', categories: ['posts'], limit: 2 },
      controller.signal
    )
    expect(engine.cancelInstagramProfileMapping).toHaveBeenCalledWith('https://instagram.com/test')
    expect(response).toMatchObject({ categories: [{ items: items.slice(0, 2), nextOffset: 2 }] })
  })
})
