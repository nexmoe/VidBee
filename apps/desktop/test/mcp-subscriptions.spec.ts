import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'

const api = vi.hoisted(() => ({ resolve: vi.fn(), add: vi.fn(), update: vi.fn() }))
vi.mock('../src/main/lib/subscriptions-host', () => ({
  getDesktopSubscriptions: () => api,
  removeDesktopSubscription: vi.fn()
}))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: { getAll: () => ({ downloadPath: '/library' }) }
}))
vi.mock('../src/main/download-engine/args-builder', () => ({ sanitizeFilenameTemplate: vi.fn() }))
vi.mock('../src/main/lib/asr-model-task', () => ({ enqueueAsrModelDownload: vi.fn() }))
vi.mock('../src/main/lib/database', () => ({ getDatabaseConnection: vi.fn() }))
vi.mock('../src/main/lib/download-facade', () => ({
  downloadGroupKey: vi.fn(),
  prepareDownloadTaskInput: vi.fn()
}))
vi.mock('../src/main/lib/history-manager', () => ({ historyManager: {} }))
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: vi.fn() }))
vi.mock('../src/main/lib/transcript-host', () => ({ startTranscriptionForDownload: vi.fn() }))

import { createMcpSubscriptionTools } from '../src/main/mcp/subscription-tools'

const tools = createMcpSubscriptionTools()
const invoke = (name: string, input: unknown) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, new AbortController().signal)
}
const url = 'https://www.instagram.com/test/'

describe('Desktop subscription MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.resolve.mockReturnValue({
      sourceUrl: url,
      feedUrl: url,
      platform: 'instagram',
      sourceKind: 'profile',
      profileOwner: 'test'
    })
    api.add.mockImplementation(async (input: object) => ({ id: 's', enabled: false, ...input }))
    api.update.mockImplementation(async (input: object) => input)
  })

  it('saves the followed parts and the check interval of a profile', async () => {
    await invoke('create_subscription', {
      url,
      enabled: false,
      categories: ['posts', 'stories'],
      checkIntervalMs: 3_600_000
    })
    expect(api.add).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ categories: ['posts', 'stories'], checkIntervalMs: 3_600_000 })
    )
    await invoke('update_subscription', { id: 's', categories: ['reels'], checkIntervalMs: null })
    expect(api.update).toHaveBeenLastCalledWith({
      id: 's',
      categories: ['reels'],
      checkIntervalMs: null
    })
    await invoke('update_subscription', { id: 's', enabled: true })
    expect(api.update).toHaveBeenLastCalledWith({ id: 's', enabled: true })
  })

  it('refuses intervals and categories the window refuses', async () => {
    for (const patch of [
      { checkIntervalMs: 1_799_999 },
      { checkIntervalMs: 604_800_001 },
      { categories: ['Posts!'] },
      { categories: new Array(17).fill('posts') }
    ]) {
      await expect(invoke('update_subscription', { id: 's', ...patch })).rejects.toThrow()
      await expect(invoke('create_subscription', { url, ...patch })).rejects.toThrow()
    }
    expect(api.add).not.toHaveBeenCalled()
    expect(api.update).not.toHaveBeenCalled()
  })
})
