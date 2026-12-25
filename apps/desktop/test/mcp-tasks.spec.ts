import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  queue: { add: vi.fn(), get: vi.fn(), findDuplicateDownload: vi.fn() },
  prepare: vi.fn(),
  resolveUrl: vi.fn(),
  history: vi.fn(),
  link: vi.fn()
}))
vi.mock('../src/main/lib/download-facade', () => ({
  downloadEngine: { resolveUrl: mocks.resolveUrl },
  downloadGroupKey: ({ url }: { url: string }) => (url.includes('x.com') ? 'social:x' : undefined),
  prepareDownloadTaskInput: mocks.prepare
}))
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: () => mocks.queue }))
vi.mock('../src/main/lib/history-manager', () => ({
  historyManager: { getHistory: mocks.history }
}))
vi.mock('../src/main/lib/download-metadata', () => ({
  hydrateDownloadMetadata: async (value: object) => value
}))
vi.mock('../src/main/lib/agent-capability-host', () => ({ inspectAgentEngine: vi.fn() }))
vi.mock('../src/main/lib/agent-management-host', () => ({
  createAgentTask: vi.fn(),
  getAgentTask: vi.fn(),
  manageAgentTask: vi.fn()
}))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: {
    getAll: () => ({
      oneClickQuality: 'worst',
      oneClickContainer: 'mkv',
      language: 'en',
      subtitleLanguages: 'en'
    })
  }
}))
vi.mock('../src/main/lib/parties/PartyOperations', () => ({
  partyOperations: { LinkMedia: mocks.link }
}))

import { createMcpTaskTools } from '../src/main/mcp/task-tools'
import { PartyFailure } from '../src/shared/Parties.model'

const tools = createMcpTaskTools()
const invoke = (name: string, input: unknown) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, new AbortController().signal)
}
const url = 'https://example.org/watch?v=abc'
const task = (id: string) => ({ id, kind: 'video', input: { url }, lastError: null })

describe('Desktop download MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.resolveUrl.mockImplementation(async (value: string) => value)
    mocks.prepare.mockImplementation(async (_id: string, options: object) => ({ options }))
    mocks.queue.add.mockImplementation(async ({ id }: { id: string }) => ({ id }))
    mocks.queue.get.mockImplementation(task)
    mocks.link.mockReturnValue(Effect.succeed({ linked: 0, waiting: 1 }))
  })

  it('links started and already known downloads to the named parties', async () => {
    const started = (await invoke('download_media', { url, partyIds: ['p', 'q'] })) as {
      task: { id: string }
    }
    expect(started).toMatchObject({ created: true, parties: { linked: 0, waiting: 1 } })
    expect(mocks.link).toHaveBeenLastCalledWith(
      { partyIds: ['p', 'q'], taskIds: [started.task.id], linked: true },
      expect.any(Number)
    )
    expect(mocks.prepare.mock.lastCall?.[1]).not.toHaveProperty('partyIds')

    mocks.queue.add.mockClear()
    mocks.queue.findDuplicateDownload.mockReturnValue(task('known'))
    expect(await invoke('download_media', { url, partyIds: ['p'] })).toMatchObject({
      created: false,
      task: { id: 'known' }
    })
    expect(mocks.link.mock.lastCall?.[0]).toMatchObject({ taskIds: ['known'] })
    expect(mocks.queue.add).not.toHaveBeenCalled()
  })

  it('keeps the admitted download when linking fails and links nothing without parties', async () => {
    mocks.link.mockReturnValue(Effect.fail(new PartyFailure({ code: 'missing' })))
    expect(await invoke('download_media', { url, partyIds: ['gone'] })).toMatchObject({
      created: true,
      task: { id: expect.any(String) },
      parties: { error: expect.stringMatching(/Party missing.*link_party_media/) }
    })
    mocks.queue.findDuplicateDownload.mockReturnValueOnce(task('known'))
    const known = await invoke('download_media', { url, partyIds: ['gone'] })
    expect(known).toMatchObject({
      created: false,
      parties: { error: expect.stringContaining('The download itself is not affected') }
    })
    expect(JSON.stringify(known)).not.toContain('queued')
    mocks.link.mockClear()
    expect(await invoke('download_media', { url })).not.toHaveProperty('parties')
    expect(mocks.link).not.toHaveBeenCalled()
  })

  it('refuses parties for captions before anything is queued', async () => {
    await expect(
      invoke('download_media', { url, type: 'subtitles', partyIds: ['p'] })
    ).rejects.toThrow(/video or audio/)
    expect(mocks.queue.add).not.toHaveBeenCalled()
  })

  it('compares the expanded address of a short link with the queue', async () => {
    const short = 'https://vm.tiktok.com/abc/'
    const full = 'https://www.tiktok.com/@test/video/1'
    mocks.resolveUrl.mockResolvedValue(full)
    await invoke('download_media', { url: short })
    expect(mocks.resolveUrl).toHaveBeenCalledExactlyOnceWith(short)
    expect(mocks.queue.findDuplicateDownload.mock.lastCall?.[0].url).toBe(full)
    expect(mocks.prepare.mock.lastCall?.[1].url).toBe(full)
    await invoke('download_media', { url: short, type: 'subtitles' })
    expect(mocks.queue.findDuplicateDownload.mock.lastCall?.[0].url).toBe(full)
    expect(mocks.queue.add.mock.lastCall?.[0].input.url).toBe(full)
  })

  it('uses the saved container for video only and the queue group of the site', async () => {
    await invoke('download_media', { url: 'https://x.com/test/status/1' })
    expect(mocks.prepare.mock.lastCall?.[1]).toMatchObject({
      type: 'video',
      containerFormat: 'mkv'
    })
    expect(mocks.queue.add.mock.lastCall?.[0].groupKey).toBe('social:x')
    await invoke('download_media', { url, type: 'audio', containerFormat: 'mp4' })
    expect(mocks.prepare.mock.lastCall?.[1].containerFormat).toBeUndefined()
    expect(mocks.queue.add.mock.lastCall?.[0].groupKey).toBeUndefined()
  })

  it('links every download of a batch and reports a failed one alone', async () => {
    mocks.resolveUrl.mockRejectedValueOnce(new Error('No such post'))
    const { results } = (await invoke('download_batch', {
      urls: ['https://vm.tiktok.com/gone/', url],
      options: { partyIds: ['p'] }
    })) as { results: object[] }
    expect(results).toMatchObject([
      { error: 'No such post' },
      { created: true, parties: { waiting: 1 } }
    ])
    expect(mocks.link).toHaveBeenCalledTimes(1)
  })

  it('reads the history of one playlist or batch', async () => {
    const row = { title: 'Test', url, status: 'completed' }
    mocks.history.mockReturnValue([
      { ...row, id: 'a', playlistId: 'list', ytDlpLog: 'log' },
      { ...row, id: 'b', batchId: 'batch' },
      { ...row, id: 'c', playlistId: 'list', status: 'error' }
    ])
    const ids = async (input: object) =>
      ((await invoke('list_download_history', input)) as { items: { id: string }[] }).items.map(
        (item) => item.id
      )
    expect(await ids({ playlistId: 'list' })).toEqual(['a', 'c'])
    expect(await ids({ playlistId: 'list', status: 'error' })).toEqual(['c'])
    expect(await ids({ batchId: 'batch' })).toEqual(['b'])
    expect(await ids({})).toEqual(['a', 'b', 'c'])
  })
})
