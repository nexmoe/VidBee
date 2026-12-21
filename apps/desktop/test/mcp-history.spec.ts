import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'

const history = vi.hoisted(() => ({
  getHistoryById: vi.fn(),
  getHistoryCount: vi.fn(),
  removeHistoryItem: vi.fn(),
  removeHistoryItems: vi.fn(),
  removeHistoryByPlaylistId: vi.fn(),
  clearHistory: vi.fn()
}))
vi.mock('../src/main/lib/history-manager', () => ({ historyManager: history }))

import { createMcpHistoryTools } from '../src/main/mcp/history-tools'

const tools = createMcpHistoryTools()
function invoke(name: string, input: unknown, signal = new AbortController().signal) {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}

const counts = { active: 0, completed: 2, error: 1, cancelled: 1, total: 4 }
const mutations = [
  ['remove_download_history_item', { id: 'a' }],
  ['remove_download_history_items', { ids: ['a', 'b'] }],
  ['remove_download_history_by_playlist', { playlistId: 'p' }],
  ['clear_download_history', { expectedTotal: 4 }]
] as const

describe('Desktop history MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    history.getHistoryCount.mockReturnValue(counts)
  })

  it('returns only exact selected metadata and suppresses URL fallback titles', async () => {
    const item = { id: 'a', title: 'Music', playlistId: 'p', filePath: '/media/music.mp4' }
    const url = 'https://user:secret@example.org/?token=secret'
    history.getHistoryById
      .mockResolvedValueOnce({
        ...item,
        url,
        thumbnail: url,
        playlistTitle: url,
        ytDlpLog: 'secret',
        ytDlpCommand: 'secret',
        cookieSources: ['secret'],
        configuredCookieSources: ['secret'],
        selectedFormat: { url },
        error: 'secret',
        agentConversation: 'secret',
        futureField: 'secret'
      })
      .mockResolvedValueOnce({ ...item, title: url, url })
      .mockResolvedValueOnce({ ...item, id: 'aa' })
      .mockResolvedValueOnce(undefined)
    const get = () => invoke('get_download_history_item', { id: 'a' })
    expect(await get()).toEqual(item)
    expect(history.getHistoryById).toHaveBeenCalledExactlyOnceWith('a')
    expect(JSON.stringify(await get())).not.toContain('secret')
    expect(await get()).toBeNull()
    expect(await get()).toBeNull()
  })

  it('reads all host counts together and advertises read and destructive hints', async () => {
    expect(await invoke('get_download_history_count', {})).toEqual(counts)
    expect(history.getHistoryCount).toHaveBeenCalledTimes(1)
    expect(tools).toHaveLength(6)
    for (const { definition } of tools) {
      const destructive = mutations.some(([name]) => name === definition.name)
      expect(definition.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      if (destructive) {
        expect(definition.inputSchema.required).toContain('confirm')
      }
      expect(definition.annotations).toMatchObject({
        destructiveHint: destructive,
        readOnlyHint: !destructive
      })
    }
  })

  it('delegates single, bulk and playlist removal to their own host methods', async () => {
    history.removeHistoryItem.mockResolvedValue(false)
    history.removeHistoryItems.mockResolvedValue(1)
    history.removeHistoryByPlaylistId.mockResolvedValue(3)
    for (const [index, [name, input]] of mutations.slice(0, 3).entries()) {
      expect(await invoke(name, { ...input, confirm: true })).toBe([false, 1, 3][index])
    }
    expect(history.removeHistoryItem).toHaveBeenCalledExactlyOnceWith('a')
    expect(history.removeHistoryItems).toHaveBeenCalledExactlyOnceWith(['a', 'b'])
    expect(history.removeHistoryByPlaylistId).toHaveBeenCalledExactlyOnceWith('p')
    expect(history.clearHistory).not.toHaveBeenCalled()
  })

  it('refuses stale totals and waits for a confirmed clear', async () => {
    const clear = (expectedTotal: number) =>
      invoke('clear_download_history', { expectedTotal, confirm: true })
    await expect(clear(3)).rejects.toThrow('History count changed')
    expect(history.clearHistory).not.toHaveBeenCalled()
    expect(await clear(4)).toEqual({ cleared: true })
    expect(history.clearHistory).toHaveBeenCalledExactlyOnceWith()
  })

  it('requires explicit confirmation, exact scope and a live request', async () => {
    await expect(invoke('get_download_history_count', { status: 'error' })).rejects.toThrow()
    await expect(invoke('get_download_history_item', { id: ' ' })).rejects.toThrow()
    for (const [name, input] of mutations) {
      await expect(invoke(name, input)).rejects.toThrow()
      await expect(invoke(name, { ...input, confirm: false })).rejects.toThrow()
      const valid = { ...input, confirm: true }
      await expect(invoke(name, { ...valid, deleteFiles: true })).rejects.toThrow()
      await expect(invoke(name, valid, AbortSignal.abort())).rejects.toThrow()
      const controller = new AbortController()
      const pending = invoke(name, valid, controller.signal)
      controller.abort()
      await expect(pending).rejects.toThrow()
    }
    for (const ids of [[], [''], [' a'], new Array(101).fill('a')]) {
      await expect(
        invoke('remove_download_history_items', { ids, confirm: true })
      ).rejects.toThrow()
    }
    for (const expectedTotal of [-1, 1.5, '4', undefined]) {
      await expect(
        invoke('clear_download_history', { expectedTotal, confirm: true })
      ).rejects.toThrow()
    }
    for (const method of Object.values(history)) {
      expect(method).not.toHaveBeenCalled()
    }
  })

  it('withholds host diagnostics on both reads and mutations', async () => {
    history.getHistoryById.mockRejectedValue(new Error('secret'))
    history.getHistoryCount.mockImplementation(() => {
      throw new Error('secret')
    })
    await expect(invoke('get_download_history_item', { id: 'a' })).rejects.toThrow(
      /^History operation failed/
    )
    await expect(
      invoke('clear_download_history', { expectedTotal: 4, confirm: true })
    ).rejects.toThrow(/^History operation failed/)
    expect(history.clearHistory).not.toHaveBeenCalled()
  })
})
