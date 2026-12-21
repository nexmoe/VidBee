import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'

const host = vi.hoisted(() => ({
  broadcastTranscript: vi.fn(),
  cancelAsrTier: vi.fn(),
  cancelTranscription: vi.fn(),
  deleteTranscriptSegments: vi.fn(),
  ensureAsrTier: vi.fn(),
  getTranscriptionModelStatus: vi.fn(),
  getTranscriptPartials: vi.fn(),
  getTranscriptSnapshot: vi.fn(),
  getTranscriptStatusMap: vi.fn(),
  importCaptionsForFinishedDownload: vi.fn(),
  importLocalMediaForTranscription: vi.fn(),
  insertTranscriptSegment: vi.fn(),
  overlayCaptionSpeakersIfNeeded: vi.fn(),
  readTranscriptDetail: vi.fn(),
  readTranscriptionModelPrep: vi.fn(),
  readTranscriptPlaybackCues: vi.fn(),
  readTranscriptSourceCues: vi.fn(),
  rediarizeTranscription: vi.fn(),
  redownloadTranscriptionModels: vi.fn(),
  retryTranscription: vi.fn(),
  selectTranscriptSource: vi.fn(),
  setActiveAsrTier: vi.fn(),
  startTranscriptionForDownload: vi.fn(),
  updateTranscriptSegment: vi.fn(),
  upgradeAndRetranscribe: vi.fn()
}))
const drivers = vi.hoisted(() => ({
  broadcastSettingsChanged: vi.fn(),
  loadCloudTranscriptionModels: vi.fn(),
  startDesktopTaskQueue: vi.fn(),
  cancelVideoSubtitleExport: vi.fn(),
  exportVideoWithSubtitles: vi.fn(),
  libraryExportPath: vi.fn(),
  manageAgentAsr: vi.fn()
}))
vi.mock('../src/main/lib/transcript-host', () => host)
vi.mock('../src/main/lib/settings-host', () => drivers)
vi.mock('../src/main/lib/task-queue-host', () => drivers)
vi.mock('../src/main/lib/cloud-transcription', () => drivers)
vi.mock('../src/main/lib/export-video-subtitles', () => drivers)
vi.mock('../src/main/lib/library-export', () => drivers)
vi.mock('../src/main/lib/agent-capability-host', () => drivers)
vi.mock('../src/main/lib/agent-management-host', () => ({}))

import { createMcpTranscriptTools } from '../src/main/mcp/transcript-tools'
import { TranscriptRpcs } from '../src/shared/Transcript.rpc'

const tools = createMcpTranscriptTools()
function invoke(name: string, input: unknown, signal = new AbortController().signal) {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}

const download = { downloadId: 'd' }
const tier = { tier: 'minimal' }
const confirmed = { confirm: true }
const manage = (action: string) => ({ ...download, action })
const routes = {
  GetCloudModels: ['get_cloud_transcription_models', {}, drivers.loadCloudTranscriptionModels],
  GetForDownload: ['prepare_transcript', download, host.getTranscriptSnapshot],
  GetDetail: ['get_transcript', download, host.readTranscriptDetail],
  GetPlaybackCues: ['get_transcript_playback_cues', download, host.readTranscriptPlaybackCues],
  GetSourceCues: [
    'get_transcript_source_cues',
    { ...download, key: 'en' },
    host.readTranscriptSourceCues
  ],
  GetStatusMap: ['list_transcripts', {}, host.getTranscriptStatusMap],
  ImportLocal: ['import_media', { paths: ['/a.wav'] }, host.importLocalMediaForTranscription],
  Start: ['start_transcription', download, host.startTranscriptionForDownload],
  Rediarize: [
    'manage_transcription',
    { ...manage('rediarize'), speakerCount: 2 },
    host.rediarizeTranscription
  ],
  SelectSource: [
    'manage_transcription',
    { ...manage('select_source'), key: 'en' },
    host.selectTranscriptSource
  ],
  Retry: ['manage_transcription', manage('retry'), host.retryTranscription],
  Cancel: ['manage_transcription', manage('cancel'), host.cancelTranscription],
  GetModelStatus: ['manage_asr_model', { action: 'status' }, host.getTranscriptionModelStatus],
  GetModelPrepStatus: ['get_transcription_model_prep', {}, host.readTranscriptionModelPrep],
  RedownloadModels: [
    'redownload_transcription_models',
    confirmed,
    host.redownloadTranscriptionModels
  ],
  GetPartials: ['get_transcript_partials', download, host.getTranscriptPartials],
  EnsureTier: ['ensure_asr_tier', tier, host.ensureAsrTier],
  SetTier: ['set_asr_tier', tier, host.setActiveAsrTier],
  DeleteTier: ['manage_asr_model', { ...tier, action: 'delete' }, drivers.manageAgentAsr],
  CancelTier: ['cancel_asr_tier', { ...tier, ...confirmed }, host.cancelAsrTier],
  Upgrade: ['manage_transcription', { ...manage('upgrade'), ...tier }, host.upgradeAndRetranscribe],
  UpdateSegment: [
    'update_transcript_segment',
    { ...download, segmentId: 's', text: 'A' },
    host.updateTranscriptSegment
  ],
  DeleteSegments: [
    'delete_transcript_segments',
    { ...download, segmentIds: ['s'] },
    host.deleteTranscriptSegments
  ],
  InsertSegment: [
    'insert_transcript_segment',
    { ...download, atMs: 10 },
    host.insertTranscriptSegment
  ],
  ExportVideo: ['export_subtitled_video', download, drivers.exportVideoWithSubtitles],
  CancelVideoExport: ['cancel_subtitled_video_export', confirmed, drivers.cancelVideoSubtitleExport]
} as const

const segments = [
  { startMs: 0, endMs: 200, text: 'One' },
  { startMs: 200, endMs: 500, text: 'Two' }
]
const snapshot = {
  listState: 'completed',
  transcriptId: 't',
  record: { sourceFilePath: '/video.mp4', segments }
}

describe('Desktop transcript MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    for (const method of Object.values(host)) {
      method.mockReturnValue(snapshot)
    }
    host.getTranscriptStatusMap.mockReturnValue({})
    host.insertTranscriptSegment.mockReturnValue({ snapshot, segmentId: 's' })
    host.readTranscriptPlaybackCues.mockReturnValue({ segments, transcriptId: 't' })
    host.readTranscriptSourceCues.mockReturnValue(segments)
    host.getTranscriptPartials.mockReturnValue(segments)
    host.overlayCaptionSpeakersIfNeeded.mockResolvedValue(false)
    drivers.loadCloudTranscriptionModels.mockResolvedValue({ models: [] })
    drivers.libraryExportPath.mockResolvedValue('/out/movie.mkv')
    drivers.exportVideoWithSubtitles.mockResolvedValue({ status: 'saved' })
  })

  it('routes all unary procedures and reserves exactly the three streams for replay', async () => {
    const names = [...Object.keys(routes), 'WatchChanges', 'WatchModels', 'WatchExportProgress']
    expect([...TranscriptRpcs.requests.keys()].sort()).toEqual(
      names.map((name) => `Transcript.${name}`).sort()
    )
    for (const [name, input, method] of Object.values(routes)) {
      vi.clearAllMocks()
      await invoke(name, input)
      expect(method, name).toHaveBeenCalledTimes(1)
      vi.clearAllMocks()
      await expect(invoke(name, { ...input, extra: true })).rejects.toThrow()
      expect(method, name).not.toHaveBeenCalled()
    }
  })

  it('keeps detail passive and broadcasts a fresh snapshot after caption import or overlay', async () => {
    await invoke('get_transcript', download)
    expect(drivers.startDesktopTaskQueue).not.toHaveBeenCalled()
    expect(host.getTranscriptSnapshot).not.toHaveBeenCalled()
    host.getTranscriptSnapshot.mockReturnValueOnce({ listState: 'none', sourceFilePath: '/movie' })
    host.importCaptionsForFinishedDownload.mockResolvedValue(true)
    expect(await invoke('prepare_transcript', download)).toMatchObject({ transcriptId: 't' })
    expect(drivers.startDesktopTaskQueue).toHaveBeenCalledBefore(host.getTranscriptSnapshot)
    expect(host.importCaptionsForFinishedDownload).toHaveBeenCalledExactlyOnceWith('d', '/movie')
    expect(host.overlayCaptionSpeakersIfNeeded).toHaveBeenCalledExactlyOnceWith('d')
    expect(host.broadcastTranscript).toHaveBeenCalledExactlyOnceWith(snapshot)
    host.overlayCaptionSpeakersIfNeeded.mockResolvedValueOnce(true)
    await invoke('prepare_transcript', download)
    await invoke('prepare_transcript', download)
    expect(host.importCaptionsForFinishedDownload).toHaveBeenCalledTimes(1)
    expect(host.broadcastTranscript).toHaveBeenCalledTimes(2)
    expect(host.getTranscriptSnapshot).toHaveBeenCalledTimes(5)
  })

  it('pages cues and partials without importing or switching source', async () => {
    const first = { ...download, limit: 1 }
    const page = { items: [segments[0]], total: 2, nextOffset: 1 }
    expect(await invoke('get_transcript_playback_cues', first)).toEqual({
      ...page,
      transcriptId: 't'
    })
    host.readTranscriptPlaybackCues.mockReturnValueOnce(null)
    expect(await invoke('get_transcript_playback_cues', first)).toBeNull()
    expect(await invoke('get_transcript_source_cues', { ...first, key: 'captions:en' })).toEqual(
      page
    )
    expect(host.readTranscriptSourceCues).toHaveBeenCalledExactlyOnceWith('d', 'captions:en')
    expect(await invoke('get_transcript_partials', { ...first, offset: 1 })).toEqual({
      items: [segments[1]],
      total: 2,
      nextOffset: null
    })
    expect(host.selectTranscriptSource).not.toHaveBeenCalled()
    expect(host.getTranscriptSnapshot).not.toHaveBeenCalled()
  })

  it('projects catalog fields and omits untrusted provider details on success and failure', async () => {
    const model = { id: 'speech', name: 'Speech', creditsPerSecond: 1 }
    drivers.loadCloudTranscriptionModels.mockResolvedValueOnce({
      defaultModelId: 'speech',
      models: [{ ...model, token: 'private' }],
      maxAudioBytes: 'private',
      maxAudioSeconds: 30,
      extra: 'private'
    })
    expect(await invoke('get_cloud_transcription_models', {})).toEqual({
      defaultModelId: 'speech',
      models: [model],
      maxAudioSeconds: 30
    })
    drivers.loadCloudTranscriptionModels.mockRejectedValueOnce(new Error('private'))
    await expect(invoke('get_cloud_transcription_models', {})).rejects.toThrow(
      'get_cloud_transcription_models failed. Check arguments and Desktop state.'
    )
  })

  it('waits for tier operations without returning download URLs', async () => {
    for (const [name, input, method] of [routes.EnsureTier, routes.SetTier, routes.CancelTier]) {
      method.mockResolvedValueOnce({ ready: true, downloads: [{ url: 'private' }] })
      expect(await invoke(name, input)).toEqual({ ready: true })
      expect(method).toHaveBeenCalledExactlyOnceWith('minimal')
    }
  })

  it('requires confirmed destructive actions and rejects invalid or aborted calls before work', async () => {
    for (const [name, input, method] of [
      routes.RedownloadModels,
      routes.CancelTier,
      routes.CancelVideoExport
    ]) {
      const tool = tools.find((entry) => entry.definition.name === name)
      expect(tool?.definition.annotations?.destructiveHint).toBe(true)
      await expect(invoke(name, { ...input, confirm: false })).rejects.toThrow()
      await expect(invoke(name, input, AbortSignal.abort())).rejects.toThrow()
      expect(method).not.toHaveBeenCalled()
    }
    await expect(invoke('ensure_asr_tier', { tier: 'unknown' })).rejects.toThrow()
    await expect(invoke('get_transcript_partials', { ...download, limit: 101 })).rejects.toThrow()
    await expect(invoke('prepare_transcript', { downloadId: ' ' })).rejects.toThrow()
    expect(host.ensureAsrTier).not.toHaveBeenCalled()
    expect(host.getTranscriptPartials).not.toHaveBeenCalled()
    expect(drivers.startDesktopTaskQueue).not.toHaveBeenCalled()
  })

  it('refreshes settings only after successful tier selection', async () => {
    host.setActiveAsrTier.mockRejectedValueOnce(new Error('cancelled'))
    await expect(invoke('set_asr_tier', tier)).rejects.toThrow()
    await invoke('ensure_asr_tier', tier)
    expect(drivers.broadcastSettingsChanged).not.toHaveBeenCalled()
    const pending = Promise.withResolvers<typeof snapshot>()
    host.setActiveAsrTier.mockReturnValueOnce(pending.promise)
    const result = invoke('set_asr_tier', tier)
    await vi.waitFor(() => expect(host.setActiveAsrTier).toHaveBeenCalledTimes(2))
    expect(drivers.broadcastSettingsChanged).not.toHaveBeenCalled()
    pending.resolve(snapshot)
    await result
    expect(drivers.broadcastSettingsChanged).toHaveBeenCalledTimes(1)
  })

  it('keeps short word timings for hard subtitles while retaining the ungrouped floor', async () => {
    host.readTranscriptDetail.mockReturnValue({
      record: {
        sourceFilePath: '/video.mp4',
        segments: [{ startMs: 0, endMs: 350, text: 'One Two' }]
      }
    })
    await invoke('export_subtitled_video', { ...download, mode: 'hard', grouping: 'words' })
    const text = drivers.exportVideoWithSubtitles.mock.calls[0]?.[0].subtitleText
    const events = text.split('\n').filter((line: string) => line.startsWith('Dialogue:'))
    expect(events).toHaveLength(2)
    expect(events[0].split(',')[2] <= events[1].split(',')[1]).toBe(true)
    expect(events[1]).toContain(',0:00:00.35,Default')
    await invoke('export_subtitled_video', { ...download, mode: 'hard' })
    expect(drivers.exportVideoWithSubtitles.mock.calls[1]?.[0].subtitleText).toContain(
      ',0:00:00.40,Default'
    )
  })

  it('exports grouped video subtitles to a chosen absolute directory without a dialog', async () => {
    await expect(
      invoke('export_subtitled_video', { ...download, directory: 'relative' })
    ).rejects.toThrow()
    expect(drivers.libraryExportPath).not.toHaveBeenCalled()
    host.readTranscriptDetail.mockReturnValueOnce({
      record: {
        sourceFilePath: '/video.mp4',
        segments: [{ startMs: 0, endMs: 900, text: 'One. Two.' }]
      }
    })
    await invoke('export_subtitled_video', {
      ...download,
      grouping: 'sentences',
      directory: '/out'
    })
    expect(drivers.libraryExportPath).toHaveBeenCalledExactlyOnceWith('subtitled', 'mkv', '/out')
    expect(drivers.exportVideoWithSubtitles).toHaveBeenCalledWith(
      expect.objectContaining({
        sourcePath: '/video.mp4',
        subtitleText: expect.stringMatching(/One\.\n\n2\n00:00:00,\d{3} --> 00:00:00,900\nTwo\./)
      }),
      expect.objectContaining({ outputPath: '/out/movie.mkv' })
    )
  })
})
