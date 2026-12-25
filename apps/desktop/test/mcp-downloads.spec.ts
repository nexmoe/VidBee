import { readFileSync } from 'node:fs'
import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'

const engine = vi.hoisted(() => ({
  getActiveDownloads: vi.fn(),
  pendingStartIds: vi.fn(),
  getQueueStatus: vi.fn(),
  cancelDownload: vi.fn(),
  cancelAllDownloads: vi.fn(),
  resolveUrl: vi.fn(),
  getVideoInfo: vi.fn(),
  getVideoInfoWithCommand: vi.fn(),
  getPlaylistInfo: vi.fn(),
  startSelectedPlaylistDownload: vi.fn()
}))
const queue = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../src/main/lib/download-facade', () => ({ downloadEngine: engine }))
vi.mock('../src/main/lib/task-queue-host', () => ({ getDesktopTaskQueue: () => queue }))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: { getAll: () => ({ oneClickQuality: 'worst', oneClickContainer: 'mkv' }) }
}))

import { createMcpDownloadTools } from '../src/main/mcp/download-tools'

import { DownloadsRpcs } from '../src/shared/Downloads.rpc'
import { FilesRpcs } from '../src/shared/Files.rpc'
import { HistoryRpcs } from '../src/shared/History.rpc'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../src/shared/utils/format-preferences'

const tools = createMcpDownloadTools()
const invoke = (name: string, input: unknown, signal = new AbortController().signal) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}
const url = 'https://example.org/watch?v=abc'
const secret = 'private-value'
const saved = { oneClickQuality: 'worst', oneClickContainer: 'mkv' } as const
const sensitive = {
  ytDlpCommand: secret,
  ytDlpLog: secret,
  cookieSources: [secret],
  url: `${url}&token=${secret}`
}

describe('Downloads MCP', () => {
  beforeEach(() => vi.clearAllMocks())

  it('pages active rows and pending IDs independently without exposing execution data', async () => {
    engine.getActiveDownloads.mockReturnValue([
      { id: 'a' },
      { id: 'b', title: sensitive.url, ...sensitive, progress: { percent: 40, ...sensitive } }
    ])
    engine.pendingStartIds.mockReturnValue(['c', 'd', 'e'])
    const result = await invoke('list_active_downloads', { offset: 1, limit: 1 })
    expect(result).toEqual({
      items: [{ id: 'b', progress: { percent: 40 } }],
      total: 2,
      nextOffset: null,
      pending: { items: ['d'], total: 3, nextOffset: 2 }
    })
    engine.getQueueStatus.mockReturnValue({ active: 2, pending: 1 })
    expect(await invoke('get_download_queue_status', {})).toEqual({ active: 2, pending: 1 })
  })

  it('delegates pending and missing IDs directly and confirms the host snapshot once', async () => {
    engine.cancelDownload.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect(await invoke('cancel_download', { id: 'pending' })).toBe(true)
    expect(engine.cancelDownload).toHaveBeenCalledExactlyOnceWith('pending')
    expect(await invoke('cancel_download', { id: 'missing' })).toBe(false)
    engine.cancelAllDownloads.mockResolvedValue({ cancelled: 3, failed: 1 })
    expect(await invoke('cancel_all_downloads', { confirm: true })).toEqual({
      cancelled: 3,
      failed: 1
    })
    expect(engine.cancelAllDownloads).toHaveBeenCalledTimes(1)
    expect(engine.cancelDownload).toHaveBeenCalledTimes(2)
    expect(
      tools.filter((t) => t.definition.annotations?.destructiveHint).map((t) => t.definition.name)
    ).toEqual(['cancel_download', 'cancel_all_downloads'])
  })

  it('projects metadata and formats on both paths, including failed diagnostics', async () => {
    const info = {
      id: 'a',
      title: 'Movie',
      ...sensitive,
      formats: [
        { format_id: '1', ext: 'mp4', fps: null, ...sensitive },
        { format_id: '2', ext: 'm4a' }
      ]
    }
    engine.getVideoInfo.mockResolvedValue(info)
    engine.getVideoInfoWithCommand
      .mockResolvedValueOnce({ info, ...sensitive })
      .mockResolvedValueOnce({ error: secret, ...sensitive })
    for (const diagnostics of [false, true]) {
      const result = await invoke('get_video_info', { url, diagnostics, limit: 1 })
      expect(result).toMatchObject({
        success: true,
        title: 'Movie',
        formats: { items: [{ format_id: '1', ext: 'mp4' }], nextOffset: 1, total: 2 }
      })
      expect(JSON.stringify(result)).not.toContain(secret)
    }
    expect(await invoke('get_video_info', { url, diagnostics: true })).toEqual({ success: false })
    expect(engine.getVideoInfo).toHaveBeenCalledExactlyOnceWith(url)
    expect(engine.getVideoInfoWithCommand).toHaveBeenCalledWith(url)
  })

  it('strips private URL components and suppresses unsafe redirects, host errors and rejected inputs', async () => {
    engine.resolveUrl
      .mockResolvedValueOnce(`${sensitive.url}#${secret}`)
      .mockResolvedValueOnce(`file:///tmp/${secret}`)
      .mockRejectedValueOnce(new Error(secret))
    expect(await invoke('resolve_download_url', { url })).toBe(url)
    for (const input of [
      { url },
      { url },
      { url: `https://user:${secret}@example.org` },
      { url, cookies: secret }
    ]) {
      await expect(invoke('resolve_download_url', input)).rejects.toThrow(
        /^resolve_download_url failed\. Check the tool arguments and Desktop state\.$/
      )
    }
    expect(engine.resolveUrl).toHaveBeenCalledTimes(3)
  })

  it('preserves playlist identity and selection while omitting execution and signed URL fields', async () => {
    const entry = { id: 'e', title: 'Episode', index: 1, ...sensitive }
    engine.getPlaylistInfo.mockResolvedValue({
      id: 'p',
      title: 'Series',
      entries: [entry],
      entryCount: 1,
      ...sensitive
    })
    expect(await invoke('get_playlist_info', { url })).toEqual({
      id: 'p',
      title: 'Series',
      entryCount: 1,
      items: [{ id: 'e', title: 'Episode', index: 1 }],
      total: 1,
      nextOffset: null
    })
    engine.startSelectedPlaylistDownload.mockResolvedValue({
      groupId: 'group',
      playlistId: 'p',
      totalCount: 1,
      entries: [{ ...entry, downloadId: 'd', entryId: 'e' }],
      ...sensitive
    })
    for (const selection of [{ entryIds: ['e'] }, { startIndex: 1, endIndex: 50 }]) {
      const input = { url, type: 'video', customDownloadPath: '/tmp/media', ...selection }
      const result = await invoke('start_playlist_download', input)
      expect(engine.startSelectedPlaylistDownload).toHaveBeenLastCalledWith(
        { ...input, format: buildVideoFormatPreference(saved), containerFormat: 'mkv' },
        expect.any(Function)
      )
      expect(result).toMatchObject({
        groupId: 'group',
        playlistId: 'p',
        totalCount: 1,
        entries: [{ downloadId: 'd', entryId: 'e' }]
      })
      expect(JSON.stringify(result)).not.toContain(secret)
    }
  })

  it('selects original indexes from the queued snapshot, including gaps and absent ranges', async () => {
    const a = { id: 'a', index: 2 }
    const b = { id: 'b', index: 3 }
    engine.startSelectedPlaylistDownload.mockImplementation((_, select) => {
      const entries = select([a, b])
      return { entries, totalCount: entries.length }
    })
    for (const [startIndex, endIndex, entries] of [
      [2, 2, [a]],
      [2, 3, [a, b]],
      [1, 1, []],
      [4, 5, []]
    ] as const) {
      expect(
        await invoke('start_playlist_download', { url, type: 'video', startIndex, endIndex })
      ).toMatchObject({
        entries: entries.map(({ index }) => ({ index })),
        totalCount: entries.length
      })
    }
    expect(engine.getPlaylistInfo).not.toHaveBeenCalled()
  })

  // One call is one group, as in the window, so a cap on the call splits long playlists.
  it('queues a long playlist as one group in one call and keeps the reply bounded', async () => {
    const entries = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${index + 1}`,
        index: index + 1,
        title: `Part ${index + 1}`
      }))
    const playlistOf = (count: number) =>
      engine.startSelectedPlaylistDownload.mockImplementationOnce(async (_, select) => {
        const selected: ReturnType<typeof entries> = select(entries(count))
        return {
          groupId: 'group',
          entries: selected.map((entry) => ({ ...entry, downloadId: `d${entry.id}` })),
          totalCount: selected.length
        }
      })
    for (const [count, selection, queued] of [
      [50, {}, 50],
      [240, {}, 240],
      [240, { startIndex: 11, endIndex: 220 }, 210],
      [240, { entryIds: entries(120).map((entry) => entry.id) }, 120],
      [5000, {}, 5000]
    ] as const) {
      playlistOf(count)
      const result = await invoke('start_playlist_download', { url, type: 'video', ...selection })
      expect(result).toMatchObject({ groupId: 'group', totalCount: queued, queuedCount: queued })
      const first = 'startIndex' in selection ? selection.startIndex : 1
      expect(result).toHaveProperty('entries.length', Math.min(queued, 100))
      expect(result).toHaveProperty('entries.0.downloadId', `d${first}`)
    }

    playlistOf(5001)
    await expect(invoke('start_playlist_download', { url, type: 'video' })).rejects.toThrow(
      /5001 entries.*5000.*startIndex and endIndex, or entryIds/
    )
  })

  // The queue answers media that it already has with the first task, which keeps its own group.
  it('counts entries that a task already had apart from the new downloads', async () => {
    const groups: Record<string, string | undefined> = {
      old: 'first',
      single: undefined,
      new: 'group'
    }
    queue.get.mockImplementation((id: string) =>
      id in groups ? { input: { playlistId: groups[id] } } : undefined
    )
    const downloadIds = ['old', 'single', 'new', 'new', 'finished-and-removed']
    engine.startSelectedPlaylistDownload.mockResolvedValue({
      groupId: 'group',
      totalCount: 6,
      entries: downloadIds.map((downloadId, index) => ({
        downloadId,
        entryId: `e${index}`,
        title: 'Part',
        index: index + 1
      }))
    })
    const result = await invoke('start_playlist_download', { url, type: 'video' })
    expect(result).toMatchObject({ totalCount: 6, queuedCount: 2, existingCount: 3 })
    expect(result).toHaveProperty(
      'entries',
      [false, false, true, false, true].map((created, index) =>
        expect.objectContaining({ downloadId: downloadIds[index], created })
      )
    )
  })

  it('queues nothing when the caller gives up while the playlist is still being read', async () => {
    const controller = new AbortController()
    let queued = false
    engine.startSelectedPlaylistDownload.mockImplementationOnce(async (_, select) => {
      controller.abort()
      select([{ id: 'a', index: 1 }])
      queued = true
    })
    await expect(
      invoke('start_playlist_download', { url, type: 'video' }, controller.signal)
    ).rejects.toThrow()
    expect(queued).toBe(false)
  })

  it('fills in the saved format preferences only where the caller left them out', async () => {
    engine.startSelectedPlaylistDownload.mockResolvedValue({ entries: [], totalCount: 0 })
    for (const [options, sent] of [
      [
        { type: 'audio' },
        { format: buildAudioFormatPreference(saved), containerFormat: undefined }
      ],
      [
        { type: 'audio', containerFormat: 'mp4' },
        { format: buildAudioFormatPreference(saved), containerFormat: undefined }
      ],
      [
        { type: 'video', format: '22', containerFormat: 'webm' },
        { format: '22', containerFormat: 'webm' }
      ]
    ] as const) {
      await invoke('start_playlist_download', { url, ...options })
      expect(engine.startSelectedPlaylistDownload.mock.lastCall?.[0]).toMatchObject(sent)
    }
  })

  it('checks cancellation again after asynchronous input validation', async () => {
    const controller = new AbortController()
    const response = invoke('cancel_all_downloads', { confirm: true }, controller.signal)
    controller.abort()
    await expect(response).rejects.toThrow()
    expect(engine.cancelAllDownloads).not.toHaveBeenCalled()
  })

  it('rejects unsafe arguments and aborted requests before any host call', async () => {
    for (const tool of tools) {
      await expect(tool.execute({}, AbortSignal.abort())).rejects.toThrow()
    }
    for (const input of [{}, { confirm: false }, { confirm: true, extra: 1 }]) {
      await expect(invoke('cancel_all_downloads', input)).rejects.toThrow()
    }
    for (const options of [
      { entryIds: [] },
      { entryIds: new Array(5001).fill('e') },
      { startIndex: 1 },
      { startIndex: 2, endIndex: 1 },
      { startIndex: 1, endIndex: 5001 },
      { entryIds: ['e'], startIndex: 1 },
      { entryIds: ['e'], customDownloadPath: 'relative' },
      { entryIds: ['e'], args: ['--exec'] }
    ]) {
      await expect(
        invoke('start_playlist_download', { url, type: 'audio', ...options })
      ).rejects.toThrow()
    }
    await expect(invoke('get_video_info', { url: 'file:///tmp/example' })).rejects.toThrow()
    await expect(invoke('list_active_downloads', { limit: 101 })).rejects.toThrow()
    await expect(invoke('get_download_queue_status', { extra: true })).rejects.toThrow()
    await expect(invoke('cancel_download', { id: '' })).rejects.toThrow()
    for (const method of Object.values(engine)) {
      expect(method).not.toHaveBeenCalled()
    }
  })
})

it('accounts for each Downloads, History and Files RPC once and names discoverable tools', () => {
  const ledger = readFileSync(
    new URL('../../../goals/mcp-agent-parity/history/2026-12-19-downloads.md', import.meta.url),
    'utf8'
  )
  const discovery: { result: { tools: { name: string }[] } } = JSON.parse(
    readFileSync(new URL('./golden/mcp--tools-list.json', import.meta.url), 'utf8')
  )
  const names = discovery.result.tools.map((tool) => tool.name)
  for (const [domain, group] of Object.entries({
    Downloads: DownloadsRpcs,
    History: HistoryRpcs,
    Files: FilesRpcs
  })) {
    const section = ledger.split(`## ${domain}\n`)[1]?.split('\n## ')[0] ?? ''
    const rows = [...section.matchAll(/^\| (\w+) \| (.+) \|$/gm)].filter(
      (row) => row[1] !== 'Procedure'
    )
    expect(rows.map((row) => `${domain}.${row[1]}`).sort()).toEqual(
      [...group.requests.keys()].sort()
    )
    for (const [, action, route] of rows) {
      const toolsInRow = [...route.matchAll(/`([a-z]+_\w+)`/g)]
      if (!toolsInRow.length) {
        expect(route, action).toMatch(/^(?:Window|Host no-op|Event replay)/)
      }
      for (const [, name] of toolsInRow) {
        expect(names, action).toContain(name)
      }
    }
  }
})
