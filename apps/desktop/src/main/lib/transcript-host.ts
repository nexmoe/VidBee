import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TaskCreationMetadata } from '@vidbee/task-queue'
import { type Task, TRANSCRIBABLE_TASK_KINDS } from '@vidbee/task-queue'
import {
  type AsrTierId,
  AutoTranscriptionCoordinator,
  captionLanguageKey,
  preferredCaptionLanguages as captionLanguagePreference,
  captionRecordNeedsSpeakers,
  collectGpuDevices,
  DEFAULT_ASR_TIER,
  DEFAULT_SPEAKER_COUNT,
  type ExtractedCaptionTrack,
  enqueueTranscription,
  extractEmbeddedCaptionTracks,
  findActiveTranscription,
  findSidecarCaptionTracks,
  type GpuKind,
  gpuKindFromHint,
  groupTranscriptHeads,
  type InsertTranscriptSegmentInput,
  importCaptionsForDownload,
  importSidecarCaptionsIfPresent,
  isAsrTierId,
  latestTranscriptHead,
  listTranscriptionChildren,
  MINIMAL_MODEL_GROUPS,
  ModelManager,
  type ModelPrepStatus,
  type ModelStatus,
  type PipelineSegment,
  parseAsrTier,
  parseCaptionTrack,
  parseSpeakerCount,
  readMachineProfile,
  recommendAsrModels,
  recordForTranscriptSource,
  resolveTranscriptHeads,
  type SpeakerCount,
  startMinimalModelFill,
  switchToCaptionLanguage,
  type TranscriptHead,
  type TranscriptionStage,
  type TranscriptPlaybackCue,
  type TranscriptRecord,
  type TranscriptSegmentPatch,
  type TranscriptSourceKind,
  type TranscriptSourceOption,
  type TranscriptStageTiming,
  TranscriptStore,
  toModelPrepStatus,
  transcriptionPartials
} from '@vidbee/transcription'
import { preferChinaMirrors } from '@vidbee/transcription/download-mirrors'
import { app, BrowserWindow } from 'electron'
import {
  readTranscriptWorkflowSkills,
  type TranscriptWorkflowSkill
} from '../../shared/transcript-workflow'
import { settingsManager } from '../settings'
import { scopedLoggers } from '../utils/logger'
import { deletePersistedPromptRunsForDownload } from './ai-prompt-store'
import { enqueueAsrModelDownload, listAsrModelTasks, waitForAsrModelTask } from './asr-model-task'
import { getDatabaseConnection } from './database'
import { ffmpegManager } from './ffmpeg-manager'
import { type ImportLocalMediaResult, importLocalMediaFiles } from './import-local-media'
import { createKeyedCoalescer, PROGRESS_IPC_INTERVAL_MS } from './ipc-coalescer'
import { getDesktopTaskQueueRef, peekDesktopTaskQueueRef } from './queue-ref'
import { resolveTaskSourceFile } from './source-file'
import { readElectronLocaleHints } from './system-locale'
import {
  buildTranscriptListSnapshot,
  isRediarizeTask,
  stageFromTask,
  type TranscriptListSnapshot,
  type TranscriptListState,
  type TranscriptViewModel,
  toTranscriptListSnapshot
} from './transcript-list-snapshot'
import { readTranscriptQueueIndex, type TranscriptQueueChildren } from './transcript-queue-index'
import { transcriptStageHistory } from './transcript-stage-history'
import { resolveWorkerBundle } from './transcription-worker-path'

export type { TranscriptListSnapshot, TranscriptListState }

const logger = scopedLoggers.engine

export interface TranscriptSnapshot {
  creation?: TaskCreationMetadata
  downloadTaskId: string
  transcriptionTaskId: string | null
  transcriptId: string | null
  listState: TranscriptListState
  progressPercent: number | null
  stage: TranscriptionStage | null
  stageHistory: TranscriptStageTiming[]
  error: string | null
  sourceFilePath: string | null
  title: string | null
  updatedAt: number
  record: TranscriptRecord | null
  asrTier: AsrTierId | null
  speakerCount: SpeakerCount
  sourceKind: TranscriptSourceKind | null
  sources: TranscriptSourceOption[]
  /** True while a speaker overlay task is queued or running. Recognition is not re-run. */
  rediarize: boolean
}

/**
 * Prefer the download title, then the local file name.
 *
 * @param download Parent download task, if present.
 * @param sourceFilePath Resolved media path.
 */
const titleFromDownload = (
  download: Task | undefined,
  sourceFilePath: string | null
): string | null => {
  const fromTask = download?.input.title?.trim()
  if (fromTask) {
    return fromTask
  }
  if (!sourceFilePath) {
    return null
  }
  const name = basename(sourceFilePath).trim()
  return name || null
}

export interface TranscriptPartialEvent {
  downloadTaskId: string
  taskId: string
  segments: PipelineSegment[]
}

let store: TranscriptStore | null = null
let models: ModelManager | null = null
let coordinator: AutoTranscriptionCoordinator | null = null
let unsubscribeLinkTranscriptions: (() => void) | null = null
let modelFillStarted = false
let unsubscribeModelProgress: (() => void) | null = null
const viewingKeys = new Map<string, string>()

/**
 * Remember which captions-language or ASR source the user last opened.
 *
 * @param downloadTaskId Parent download id.
 * @param key `asr` or `captions:<language>`.
 */
const rememberTranscriptView = (downloadTaskId: string, key: string): void => {
  viewingKeys.set(downloadTaskId, key)
}

/**
 * Keep the captions language selected while speakers are overlaid.
 *
 * @param record Current captions transcript.
 */
const rememberCaptionView = (record: TranscriptRecord | null): void => {
  if (record?.sourceKind !== 'captions') {
    return
  }
  rememberTranscriptView(record.downloadTaskId, `captions:${captionLanguageKey(record.language)}`)
}

/**
 * Queue speaker diarization on a captions transcript that has no speaker labels.
 *
 * @param downloadTaskId Parent download id.
 * @returns True when a rediarize task was created.
 */
export const overlayCaptionSpeakersIfNeeded = async (downloadTaskId: string): Promise<boolean> => {
  if (settingsManager.get('transcriptionProvider') === 'cloud') {
    return false
  }
  const queue = getDesktopTaskQueueRef()
  if (queue.isRemoving(downloadTaskId) || findActiveTranscription(queue, downloadTaskId)) {
    return false
  }
  const record = getTranscriptStore().getLatestForDownload(downloadTaskId)
  if (!captionRecordNeedsSpeakers(record)) {
    return false
  }
  const download = queue.get(downloadTaskId)
  const source = download ? resolveTaskSourceFile(download) : record?.sourceFilePath
  if (!source) {
    return false
  }
  rememberCaptionView(record)
  logger.info('transcription: caption speaker overlay queued', { downloadTaskId })
  await enqueueTranscription({
    queue,
    store: getTranscriptStore(),
    downloadTaskId,
    sourceFilePath: source,
    title: download?.input.title,
    trigger: 'force',
    rediarize: true,
    asrTier: readActiveAsrTierForDownload(downloadTaskId),
    language: readUiLanguage(),
    speakerCount: DEFAULT_SPEAKER_COUNT
  })
  return true
}

/**
 * Drop a live ASR view after cancel when no finished ASR row exists.
 *
 * @param downloadTaskId Parent download id.
 */
const clearLiveAsrView = (downloadTaskId: string): void => {
  if (viewingKeys.get(downloadTaskId) !== 'asr') {
    return
  }
  const hasAsr = getTranscriptStore()
    .listHeadsForDownload(downloadTaskId)
    .some((row) => row.sourceKind === 'asr' && row.resultKind === 'transcript')
  if (!hasAsr) {
    viewingKeys.delete(downloadTaskId)
  }
}

export const getTranscriptStore = (): TranscriptStore => {
  if (store) {
    return store
  }
  const { sqlite } = getDatabaseConnection()
  store = new TranscriptStore({ db: sqlite })
  return store
}

export const getModelManager = (): ModelManager => {
  if (models) {
    return models
  }
  models = new ModelManager({
    modelsDir:
      process.env.VIDBEE_TRANSCRIPTION_MODELS_DIR ??
      join(app.getPath('userData'), 'models', 'transcription'),
    preferChina: () =>
      preferChinaMirrors({
        ...readElectronLocaleHints(),
        mirror: settingsManager.get('downloadMirror')
      })
  })
  return models
}

/**
 * Path to the isolated AI worker bundle emitted next to the main process.
 */
export const resolveTranscriptionWorkerScript = (): string => {
  return resolveWorkerBundle(dirname(fileURLToPath(import.meta.url)))
}

export const resolveTranscriptionBackend = (): 'sherpa' | 'fake' =>
  process.env.VIDBEE_TRANSCRIPTION_BACKEND === 'fake' ? 'fake' : 'sherpa'

/**
 * Language tags used to pick a caption track, UI language first then English.
 */
export const preferredCaptionLanguages = (language = readUiLanguage()): string[] =>
  captionLanguagePreference(language)

/**
 * Extract text subtitle streams from a local file. Missing ffmpeg is a skip.
 *
 * @param sourceFilePath Resolved media path.
 * @returns Parsed caption tracks, or an empty list when extract is unavailable.
 */
const extractEmbeddedCaptions = async (
  sourceFilePath: string,
  signal: AbortSignal
): Promise<ExtractedCaptionTrack[]> => {
  try {
    const ffmpegPath = await ffmpegManager.ensureInitialized()
    return extractEmbeddedCaptionTracks({
      ffmpegPath,
      filePath: sourceFilePath,
      preferredLanguages: preferredCaptionLanguages(),
      signal
    })
  } catch (error) {
    logger.warn('caption extract skipped', error)
    return []
  }
}

const captionImports = new Map<string, { controller: AbortController; done: Promise<boolean> }>()

/**
 * Import sidecar or embedded captions for a finished download.
 *
 * @param downloadTaskId Parent download id.
 * @param sourceFilePath Resolved media path.
 */
export const importCaptionsForFinishedDownload = async (
  downloadTaskId: string,
  sourceFilePath: string
): Promise<boolean> => {
  const queue = getDesktopTaskQueueRef()
  if (!queue.get(downloadTaskId) || queue.isRemoving(downloadTaskId)) {
    return false
  }
  const existing = captionImports.get(downloadTaskId)
  if (existing) {
    return await existing.done
  }
  const controller = new AbortController()
  const done = (async () => {
    const record = await importCaptionsForDownload({
      downloadTaskId,
      extractEmbedded: () => extractEmbeddedCaptions(sourceFilePath, controller.signal),
      preferredLanguages: preferredCaptionLanguages(),
      signal: controller.signal,
      sourceFilePath,
      store: getTranscriptStore()
    })
    return !controller.signal.aborted && record?.sourceKind === 'captions'
  })()
  captionImports.set(downloadTaskId, { controller, done })
  try {
    return await done
  } finally {
    captionImports.delete(downloadTaskId)
  }
}

export const startAutoTranscription = (): void => {
  startHostGpuProbe()
  if (coordinator) {
    return
  }
  const queue = getDesktopTaskQueueRef()
  const pending = new Set<string>()
  /** Resume the explicit local handoff, including downloads completed just before a restart. */
  const continueLinkTranscription = async (task: Readonly<Task>): Promise<void> => {
    if (
      task.kind !== 'audio' ||
      task.input.options?.transcribeFromUrl !== true ||
      task.output?.transcript ||
      pending.has(task.id) ||
      listTranscriptionChildren(queue, task.id).length > 0
    ) {
      return
    }
    pending.add(task.id)
    try {
      await startTranscriptionForDownload(task.id, false, readActiveAsrTier())
    } catch (error) {
      logger.warn('Link transcription could not be queued', error)
    } finally {
      pending.delete(task.id)
    }
  }
  unsubscribeLinkTranscriptions = queue.subscribe((event) => {
    if (event.type === 'transition' && event.to === 'completed') {
      const task = queue.get(event.taskId)
      if (task) {
        void continueLinkTranscription(task)
      }
    }
  })
  for (const kind of ['audio', 'video'] as const) {
    for (const task of queue.list({ kind, status: 'completed', limit: Number.MAX_SAFE_INTEGER })
      .tasks) {
      if (kind === 'audio') {
        void continueLinkTranscription(task)
      }
      if (readTranscriptWorkflowSkills(task.input.options?.transcriptSkills).length > 0) {
        runRequestedTranscriptSkills(task.id)
      }
    }
  }
  coordinator = new AutoTranscriptionCoordinator({
    queue,
    store: getTranscriptStore(),
    isEnabled: () => settingsManager.get('autoTranscribeAfterDownload') === true,
    isModelsReady: () => readTranscriptionModelPrep().ready,
    resolveSourceFile: (task) =>
      task.input.options?.transcribeFromUrl === true ? null : resolveTaskSourceFile(task),
    resolveAsrTier: () => readActiveAsrTier(),
    resolveProvider: () => settingsManager.get('transcriptionProvider'),
    resolveCloudModelId: () => settingsManager.get('cloudTranscriptionModelId'),
    resolveLanguage: () => readUiLanguage(),
    tryImportCaptions: async ({ downloadTaskId, sourceFilePath }) => {
      const imported = await importCaptionsForFinishedDownload(downloadTaskId, sourceFilePath)
      if (imported) {
        if (settingsManager.get('autoTranscribeAfterDownload') === true) {
          await overlayCaptionSpeakersIfNeeded(downloadTaskId)
        }
        broadcastTranscript(getTranscriptSnapshot(downloadTaskId))
      }
      return imported
    },
    logger
  })
  coordinator.start()
}

export const stopAutoTranscription = (): void => {
  unsubscribeLinkTranscriptions?.()
  unsubscribeLinkTranscriptions = null
  coordinator?.stop()
  coordinator = null
}

/** Cue text for the transcript source the snapshot would select. Words are omitted. */
export interface TranscriptPlaybackCueSnapshot {
  language: string | null
  segments: TranscriptPlaybackCue[]
  sourceKind: TranscriptSourceKind
  snapshotSourceKind: TranscriptSourceKind | null
  transcriptId: string
  updatedAt: number
}

/**
 * Resolve the viewed transcript from heads.
 * List reads pass `scanSidecars: false` and choose only from stored heads plus `viewingKeys`.
 * Detail reads may scan sibling subtitle files and, when asked, import one.
 *
 * @param downloadTaskId Parent download id.
 * @param options Preloaded heads and sidecar import/scan flags.
 */
const readTranscriptView = (
  downloadTaskId: string,
  options: {
    heads?: TranscriptHead[]
    importSidecars: boolean
    scanSidecars: boolean
    /** Library reads pass children from one queue pass. Detail omits this and reads one download. */
    transcription?: TranscriptQueueChildren
  }
): TranscriptViewModel => {
  const queue = getDesktopTaskQueueRef()
  const store = getTranscriptStore()
  let heads = options.heads ?? store.listHeadsForDownload(downloadTaskId)
  const download = queue.get(downloadTaskId)
  const children =
    options.transcription?.children ?? listTranscriptionChildren(queue, downloadTaskId)
  const active =
    options.transcription === undefined
      ? findActiveTranscription(queue, downloadTaskId)
      : options.transcription.active
  const latestTask = children[0]
  const latestBeforeImport = latestTranscriptHead(heads, latestTask?.id ?? null)
  const sourceFilePath = download
    ? resolveTaskSourceFile(download)
    : (latestBeforeImport?.sourceFilePath ?? null)
  if (
    options.importSidecars &&
    !queue.isRemoving(downloadTaskId) &&
    !latestBeforeImport &&
    sourceFilePath
  ) {
    importSidecarCaptionsIfPresent({
      downloadTaskId,
      preferredLanguages: preferredCaptionLanguages(),
      sourceFilePath,
      store
    })
    heads = store.listHeadsForDownload(downloadTaskId)
  }
  const resolved = resolveTranscriptHeads({
    asrActive: Boolean(active && !isRediarizeTask(active)),
    heads,
    latestTaskId: latestTask?.id ?? null,
    preferredKey: viewingKeys.get(downloadTaskId),
    tracks: options.scanSidecars && sourceFilePath ? findSidecarCaptionTracks(sourceFilePath) : []
  })
  return {
    active,
    download,
    downloadTaskId,
    latest: resolved.latest,
    selected: resolved.selected,
    sourceFilePath,
    sources: resolved.sources,
    task: active ?? latestTask,
    title: titleFromDownload(download, sourceFilePath)
  }
}

/**
 * Turn a resolved view into a snapshot, hydrating only the selected row when asked.
 *
 * @param view Selection for one download.
 * @param hydrate When true, load speakers and segments for the selected row only.
 */
const finishTranscriptSnapshot = (
  view: TranscriptViewModel,
  hydrate: boolean
): TranscriptSnapshot => {
  const record = hydrate && view.selected ? getTranscriptStore().getById(view.selected.id) : null
  return {
    ...projectTranscriptListView(view),
    record,
    sources: view.sources,
    transcriptId: record?.id ?? null
  }
}

/**
 * Read one transcript without importing sidecars or starting work.
 *
 * @param downloadTaskId Parent download id.
 */
export const readTranscriptDetail = (downloadTaskId: string): TranscriptSnapshot =>
  finishTranscriptSnapshot(
    readTranscriptView(downloadTaskId, { importSidecars: false, scanSidecars: true }),
    true
  )

/**
 * Read playback cues for the selected source. This does not hydrate word timestamps.
 *
 * @param downloadTaskId Parent download id.
 */
export const readTranscriptPlaybackCues = (
  downloadTaskId: string
): TranscriptPlaybackCueSnapshot | null => {
  const view = readTranscriptView(downloadTaskId, { importSidecars: false, scanSidecars: true })
  if (!view.selected) {
    return null
  }
  const selectedOption = view.sources.find((item) => item.selected)
  return {
    language: view.selected.language,
    segments: getTranscriptStore().listPlaybackCues(view.selected.id),
    sourceKind: view.selected.sourceKind,
    snapshotSourceKind: selectedOption?.kind ?? view.selected.sourceKind,
    transcriptId: view.selected.id,
    updatedAt: view.selected.updatedAt
  }
}

/** Read one subtitle source without activating it, importing records, or starting tasks. */
export const readTranscriptSourceCues = (
  downloadTaskId: string,
  key: string
): Array<{ startMs: number; endMs: number; text: string }> => {
  const view = readTranscriptView(downloadTaskId, { importSidecars: false, scanSidecars: true })
  const source = view.sources.find((option) => option.key === key)
  if (!source) {
    return []
  }
  const stored = recordForTranscriptSource(
    source,
    getTranscriptStore().listHeadsForDownload(downloadTaskId),
    null
  )
  if (stored) {
    return getTranscriptStore().listPlaybackCues(stored.id)
  }
  if (source.kind !== 'captions') {
    return []
  }
  const language = captionLanguageKey(source.language)
  const track = view.sourceFilePath
    ? findSidecarCaptionTracks(view.sourceFilePath).find(
        (item) => captionLanguageKey(item.language) === language
      )
    : undefined
  return track ? parseCaptionTrack(track.text, track.format) : []
}

export const getTranscriptSnapshot = (downloadTaskId: string): TranscriptSnapshot =>
  finishTranscriptSnapshot(
    readTranscriptView(downloadTaskId, { importSidecars: true, scanSidecars: true }),
    true
  )

/**
 * Switch the visible transcript between caption languages and local ASR.
 * Switching to ASR does not start transcription; the user starts it from the empty pane.
 * Viewing captions does not cancel an in-flight ASR run.
 *
 * @param downloadTaskId Parent download id.
 * @param key `asr` or `captions:<language>`.
 */
export const selectTranscriptSource = async (
  downloadTaskId: string,
  key: string
): Promise<TranscriptSnapshot> => {
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  const source = snapshot.sources.find((item) => item.key === key)
  if (!source) {
    return snapshot
  }
  rememberTranscriptView(downloadTaskId, key)
  if (source.kind === 'asr') {
    const stored = getTranscriptStore()
      .listHeadsForDownload(downloadTaskId)
      .find((row) => row.sourceKind === 'asr' && row.resultKind === 'transcript')
    if (stored) {
      getTranscriptStore().activate(downloadTaskId, stored.id)
    }
    const next = getTranscriptSnapshot(downloadTaskId)
    broadcastTranscript(next)
    return next
  }
  const sourceFilePath = snapshot.sourceFilePath
  if (sourceFilePath) {
    switchToCaptionLanguage({
      downloadTaskId,
      language: source.language ?? 'und',
      preferredLanguages: preferredCaptionLanguages(),
      sourceFilePath,
      store: getTranscriptStore()
    })
  }
  await overlayCaptionSpeakersIfNeeded(downloadTaskId)
  const next = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(next)
  return next
}

/**
 * Build one list snapshot from preloaded heads.
 * Does not import sidecars, scan sibling files, or hydrate bodies.
 *
 * @param downloadTaskId Parent download id.
 * @param heads Newest-first heads for that download.
 */
const readTranscriptListSnapshot = (
  downloadTaskId: string,
  heads: TranscriptHead[],
  transcription: TranscriptQueueChildren
): TranscriptListSnapshot => {
  const view = readTranscriptView(downloadTaskId, {
    heads,
    importSidecars: false,
    scanSidecars: false,
    transcription
  })
  return projectTranscriptListView(view)
}

/** Project a library snapshot without loading transcript bodies. */
function projectTranscriptListView(view: TranscriptViewModel): TranscriptListSnapshot {
  const partial = view.task ? transcriptionPartials.getByTask(view.task.id) : null
  const stage = partial?.stage ?? stageFromTask(view.task)
  return buildTranscriptListSnapshot(
    view,
    stage,
    transcriptStageHistory(view.task, stage, partial?.stageHistory)
  )
}

export const getTranscriptStatusMap = (): Record<string, TranscriptListSnapshot> => {
  const grouped = groupTranscriptHeads(getTranscriptStore().listHeads())
  const { childrenByParent, tasks } = readTranscriptQueueIndex(getDesktopTaskQueueRef())
  const emptyChildren: TranscriptQueueChildren = { active: undefined, children: [] }
  const out: Record<string, TranscriptListSnapshot> = {}
  const put = (downloadTaskId: string, skipEmpty: boolean): void => {
    if (out[downloadTaskId]) {
      return
    }
    const snapshot = readTranscriptListSnapshot(
      downloadTaskId,
      grouped.get(downloadTaskId) ?? [],
      childrenByParent.get(downloadTaskId) ?? emptyChildren
    )
    if (skipEmpty && snapshot.listState === 'none') {
      return
    }
    out[downloadTaskId] = snapshot
  }
  for (const task of tasks) {
    if (task.kind === 'transcription' && task.parentId) {
      put(task.parentId, false)
    }
    if (TRANSCRIBABLE_TASK_KINDS.has(task.kind) && task.status === 'completed') {
      put(task.id, true)
    }
  }
  for (const [downloadTaskId, heads] of grouped) {
    if (heads.some((head) => head.supersededAt == null)) {
      put(downloadTaskId, false)
    }
  }
  return out
}

/**
 * Import local audio/video files as completed downloads and start transcription.
 */
export const importLocalMediaForTranscription = async (
  paths: string[],
  skill?: TranscriptWorkflowSkill
): Promise<ImportLocalMediaResult> => {
  const result = await importLocalMediaFiles({
    queue: getDesktopTaskQueueRef(),
    store: getTranscriptStore(),
    paths,
    skill,
    language: readUiLanguage(),
    asrTier: readActiveAsrTier(),
    provider: settingsManager.get('transcriptionProvider'),
    cloudModelId: settingsManager.get('cloudTranscriptionModelId')
  })
  for (const item of result.imported) {
    broadcastTranscript(getTranscriptSnapshot(item.downloadId))
  }
  return result
}

/**
 * Enqueue a transcript for a finished download. `asrTier` pins the model on the task.
 * Caption import happens when the transcript page opens, not here.
 */
export const startTranscriptionForDownload = async (
  downloadTaskId: string,
  force = false,
  asrTier?: AsrTierId,
  speakerCount?: SpeakerCount,
  creation?: TaskCreationMetadata
): Promise<TranscriptSnapshot> => {
  const queue = getDesktopTaskQueueRef()
  const download = queue.get(downloadTaskId)
  if (!download) {
    throw new Error(`download not found: ${downloadTaskId}`)
  }
  const source = resolveTaskSourceFile(download)
  if (!source) {
    throw new Error('source file missing')
  }
  if (!force) {
    const latestRecord = getTranscriptStore().getLatestForDownload(downloadTaskId)
    if (latestRecord?.sourceKind === 'captions' && latestRecord.resultKind === 'transcript') {
      const snapshot = getTranscriptSnapshot(downloadTaskId)
      broadcastTranscript(snapshot)
      return snapshot
    }
  }
  await enqueueTranscription({
    queue,
    creation,
    store: getTranscriptStore(),
    downloadTaskId,
    sourceFilePath: source,
    title: download.input.title,
    trigger: force ? 'force' : 'manual',
    asrTier: asrTier ?? readActiveAsrTier(),
    provider:
      asrTier || download.input.options?.transcribeFromUrl === true
        ? 'local'
        : settingsManager.get('transcriptionProvider'),
    cloudModelId: settingsManager.get('cloudTranscriptionModelId'),
    language: readUiLanguage(),
    speakerCount: parseSpeakerCount(speakerCount, DEFAULT_SPEAKER_COUNT)
  })
  rememberTranscriptView(downloadTaskId, 'asr')
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(snapshot)
  return snapshot
}

/** Retry with the selected model, creating a fresh task when the model changed. */
export const retryTranscription = async (downloadTaskId: string): Promise<TranscriptSnapshot> => {
  const queue = getDesktopTaskQueueRef()
  const provider =
    queue.get(downloadTaskId)?.input.options?.transcribeFromUrl === true
      ? 'local'
      : settingsManager.get('transcriptionProvider')
  const latest = listTranscriptionChildren(queue, downloadTaskId)[0]
  if (latest && (latest.status === 'failed' || latest.status === 'cancelled')) {
    if (
      parseAsrTier(latest.input.options?.asrTier) !== readActiveAsrTier() ||
      (latest.input.options?.provider ?? 'local') !== provider ||
      (provider === 'cloud' &&
        latest.input.options?.cloudModelId !== settingsManager.get('cloudTranscriptionModelId'))
    ) {
      return startTranscriptionForDownload(downloadTaskId, true)
    }
    await queue.retryManual(latest.id)
  } else {
    return startTranscriptionForDownload(downloadTaskId, false)
  }
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(snapshot)
  return snapshot
}

export const cancelTranscription = async (downloadTaskId: string): Promise<TranscriptSnapshot> => {
  const active = findActiveTranscription(getDesktopTaskQueueRef(), downloadTaskId)
  if (active) {
    await getDesktopTaskQueueRef().cancel(active.id, 'user')
  }
  clearLiveAsrView(downloadTaskId)
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(snapshot)
  return snapshot
}

/**
 * Build an empty snapshot so the renderer can drop a deleted transcript row.
 *
 * @param downloadTaskId Parent download id.
 */
export const emptyTranscriptSnapshot = (downloadTaskId: string): TranscriptSnapshot => ({
  downloadTaskId,
  transcriptionTaskId: null,
  transcriptId: null,
  listState: 'none',
  progressPercent: null,
  stage: null,
  stageHistory: [],
  error: null,
  sourceFilePath: null,
  title: null,
  updatedAt: Date.now(),
  record: null,
  asrTier: null,
  speakerCount: DEFAULT_SPEAKER_COUNT,
  sourceKind: null,
  sources: [],
  rediarize: false
})

/** Stop caption imports and legacy prompts before releasing a download's source. */
export const stopTranscriptWorkForDownload = async (downloadTaskId: string): Promise<void> => {
  const captions = captionImports.get(downloadTaskId)
  captions?.controller.abort()
  await Promise.all([
    captions?.done,
    import('./ai-prompt-runner').then((mod) => mod.stopPromptRunsForDownload(downloadTaskId))
  ])
}

/** Drop stored transcripts, prompt runs, and live buffers after their writers stop. */
export const deleteTranscriptsForDownload = (downloadTaskId: string): void => {
  transcriptionPartials.clearByDownload(downloadTaskId)
  viewingKeys.delete(downloadTaskId)
  getTranscriptStore().deleteByDownload(downloadTaskId)
  deletePersistedPromptRunsForDownload(downloadTaskId)
  broadcastTranscript(emptyTranscriptSnapshot(downloadTaskId))
}

interface HostGpuProbe {
  gpu: GpuKind
  gpuKinds: GpuKind[]
  gpuName: string | null
}

let gpuProbe: Promise<HostGpuProbe> | null = null

/**
 * Read Chromium GPU info once and cache the vendor used for recommendations.
 */
const probeHostGpu = async (): Promise<HostGpuProbe> => {
  if (!gpuProbe) {
    gpuProbe = (async () => {
      try {
        const info = await app.getGPUInfo('complete')
        const devices = collectGpuDevices(info)
        const machine = readMachineProfile({ devices })
        const gpuKinds = [
          ...new Set(devices.map(gpuKindFromHint).filter((kind) => kind !== 'unknown'))
        ]
        return { gpu: machine.gpu, gpuKinds, gpuName: machine.gpuName }
      } catch (error) {
        logger.warn('transcription: gpu probe failed', error)
        return { gpu: 'unknown', gpuKinds: [], gpuName: null }
      }
    })()
  }
  return gpuProbe
}

/**
 * Kick off GPU detection so the first settings open is not blocked.
 */
export const startHostGpuProbe = (): void => {
  void probeHostGpu()
}

/**
 * Return every detected GPU vendor so provider selection does not ignore inactive adapters.
 */
export const resolveTranscriptionGpuKinds = async (): Promise<readonly GpuKind[]> =>
  (await probeHostGpu()).gpuKinds

/**
 * Return on-disk model status plus a machine/language recommendation.
 */
export const getTranscriptionModelStatus = async (): Promise<ModelStatus> => {
  const status = getModelManager().status()
  const probed = await probeHostGpu()
  const machine = readMachineProfile(probed)
  const language = readUiLanguage()
  return {
    ...status,
    ready: readTranscriptionModelPrep().ready,
    pendingTiers: peekDesktopTaskQueueRef()
      ? listAsrModelTasks().flatMap((task) => {
          const tier = task.input.options?.asrTier
          return isAsrTierId(tier) &&
            ['queued', 'running', 'processing', 'retry-scheduled'].includes(task.status)
            ? [tier]
            : []
        })
      : [],
    language,
    machine,
    recommended: recommendAsrModels({
      arch: machine.arch,
      cpuCount: machine.cpuCount,
      gpu: machine.gpu,
      language,
      os: machine.os,
      ramBytes: machine.ramBytes
    })
  }
}

export const redownloadTranscriptionModels = (): Promise<ModelStatus> =>
  getModelManager().redownload()

export const readActiveAsrTier = (): AsrTierId => {
  const stored = settingsManager.get('asrTier')
  return parseAsrTier(stored, DEFAULT_ASR_TIER)
}

/**
 * Return the Desktop UI language selected in settings.
 */
export const readUiLanguage = (): string => String(settingsManager.get('language') ?? 'en')

/** Select a model after its queue-owned package download is ready. */
export const setActiveAsrTier = async (tier: AsrTierId): Promise<ModelStatus> => {
  const status = await ensureAsrTier(tier)
  if (status.tiers.find((item) => item.id === tier)?.ready !== true) {
    throw Object.assign(new Error('ASR model download cancelled or paused'), { name: 'AbortError' })
  }
  settingsManager.set('asrTier', tier)
  settingsManager.set('transcriptionProvider', 'local')
  broadcastModelPrep()
  return getModelManager().status(undefined, [tier])
}

/** Await a durable package task, preserving the Settings download API. */
export const ensureAsrTier = async (tier: AsrTierId): Promise<ModelStatus> => {
  const ready = getModelManager().status(['asr'], [tier])
  if (ready.ready) {
    return ready
  }
  const { task } = await enqueueAsrModelDownload(tier)
  if (task.status === 'paused') {
    await getDesktopTaskQueueRef().resume(task.id)
  }
  await waitForAsrModelTask(task.id)
  return getModelManager().status(['asr'], [tier])
}

/**
 * Stop an in-flight ASR model download and drop its partial files.
 */
export const cancelAsrTier = async (tier: AsrTierId): Promise<ModelStatus> => {
  const tasks = listAsrModelTasks(tier).filter(
    (task) => !['completed', 'failed', 'cancelled'].includes(task.status)
  )
  for (const task of tasks) {
    await getDesktopTaskQueueRef().cancel(task.id)
  }
  getModelManager().cancelDownload(tier)
  return getTranscriptionModelStatus()
}

/**
 * Remove one downloaded ASR model. The model currently in use cannot be deleted.
 */
export const deleteAsrTier = async (tier: AsrTierId): Promise<ModelStatus> => {
  if (readActiveAsrTier() === tier) {
    throw new Error('cannot delete the active ASR model')
  }
  if (
    listAsrModelTasks(tier).some(
      (task) => !['completed', 'failed', 'cancelled'].includes(task.status)
    )
  ) {
    throw new Error('Cancel the queued ASR download before deleting its model')
  }
  getModelManager().removeTier(tier)
  broadcastModelPrep()
  return getTranscriptionModelStatus()
}

export const getTranscriptPartials = (downloadTaskId: string): PipelineSegment[] => {
  const fromMemory = transcriptionPartials.getByDownload(downloadTaskId)
  if (fromMemory) {
    return fromMemory.segments
  }
  const active = findActiveTranscription(getDesktopTaskQueueRef(), downloadTaskId)
  if (!active) {
    return []
  }
  return transcriptionPartials.getByTask(active.id)?.segments ?? []
}

/**
 * Persist the new default model and enqueue a retranscribe immediately.
 * Model download happens inside the queued task, so leaving the page is safe.
 */
export const upgradeAndRetranscribe = async (
  downloadTaskId: string,
  tier: AsrTierId
): Promise<TranscriptSnapshot> => {
  settingsManager.set('asrTier', tier)
  settingsManager.set('transcriptionProvider', 'local')
  logger.info('transcription: upgrade queued', { downloadTaskId, tier })
  return startTranscriptionForDownload(downloadTaskId, true, tier)
}

/**
 * Re-cluster speakers on the existing ASR words. Recognition is not run again.
 *
 * @param downloadTaskId Parent download id.
 * @param speakerCount Auto or an explicit speaker count from the detail page.
 */
export const rediarizeTranscription = async (
  downloadTaskId: string,
  speakerCount: SpeakerCount
): Promise<TranscriptSnapshot> => {
  const queue = getDesktopTaskQueueRef()
  const download = queue.get(downloadTaskId)
  if (!download) {
    throw new Error(`download not found: ${downloadTaskId}`)
  }
  const source = resolveTaskSourceFile(download)
  if (!source) {
    throw new Error('source file missing')
  }
  logger.info('transcription: rediarize queued', { downloadTaskId, speakerCount })
  const viewed = getTranscriptSnapshot(downloadTaskId).record
  if (viewed) {
    getTranscriptStore().activate(downloadTaskId, viewed.id)
  }
  const current = viewed ?? getTranscriptStore().getLatestForDownload(downloadTaskId)
  await enqueueTranscription({
    queue,
    store: getTranscriptStore(),
    downloadTaskId,
    sourceFilePath: source,
    title: download.input.title,
    trigger: 'force',
    rediarize: true,
    asrTier: readActiveAsrTierForDownload(downloadTaskId),
    language: readUiLanguage(),
    speakerCount: parseSpeakerCount(speakerCount, DEFAULT_SPEAKER_COUNT)
  })
  if (current?.sourceKind === 'captions') {
    rememberCaptionView(current)
  } else {
    rememberTranscriptView(downloadTaskId, 'asr')
  }
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(snapshot)
  return snapshot
}

/**
 * Prefer the ASR model already used on this download so a speaker re-run does not switch models.
 *
 * @param downloadTaskId Parent download id.
 */
const readActiveAsrTierForDownload = (downloadTaskId: string): AsrTierId => {
  const latest = getTranscriptStore()
    .listHeadsForDownload(downloadTaskId)
    .find((row) => row.sourceKind === 'asr' && isAsrTierId(row.asrTier))
  return latest?.asrTier && isAsrTierId(latest.asrTier) ? latest.asrTier : readActiveAsrTier()
}

/**
 * Current default model and shared prerequisite readiness and download percent.
 */
export const readTranscriptionModelPrep = (): ModelPrepStatus =>
  settingsManager.get('transcriptionProvider') === 'cloud'
    ? { ready: true, downloading: false, percent: 100 }
    : toModelPrepStatus(getModelManager().status(MINIMAL_MODEL_GROUPS, [readActiveAsrTier()]))

/**
 * Push current default model prep progress to every renderer window.
 */
const broadcastModelPrep = (status = readTranscriptionModelPrep()): void => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('transcript:models', status)
    }
  }
}

/**
 * Start listening for model download progress and notify the UI.
 */
const subscribeModelProgressBroadcasts = (): void => {
  if (unsubscribeModelProgress) {
    return
  }
  unsubscribeModelProgress = getModelManager().subscribe(() => {
    broadcastModelPrep()
  })
  broadcastModelPrep()
}

/**
 * Enqueue downloads that finished while the boot models were still arriving.
 */
export const flushDeferredAutoTranscriptions = (): void => {
  broadcastModelPrep()
  if (!coordinator) {
    return
  }
  void coordinator.flushPending()
}

export const startIdleMinimalModelFill = (): void => {
  subscribeModelProgressBroadcasts()
  if (settingsManager.get('transcriptionProvider') === 'cloud') {
    return
  }
  if (modelFillStarted) {
    return
  }
  modelFillStarted = true
  startMinimalModelFill({
    models: getModelManager(),
    logger,
    onReady: flushDeferredAutoTranscriptions
  })
}

/**
 * Transcript id currently shown on the detail page.
 *
 * @param downloadTaskId Parent download id.
 */
const viewedTranscriptId = (downloadTaskId: string): string | null => {
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  return snapshot.record?.id ?? snapshot.transcriptId
}

/**
 * Persist an edit on the transcript the user is viewing and broadcast it.
 *
 * @param downloadTaskId Parent download id.
 * @param segmentId Caption to change.
 * @param patch Text, speaker, or times.
 */
export const updateTranscriptSegment = (
  downloadTaskId: string,
  segmentId: string,
  patch: TranscriptSegmentPatch
): TranscriptSnapshot => {
  const transcriptId = viewedTranscriptId(downloadTaskId)
  if (!transcriptId) {
    throw new Error('Transcript is not ready to edit')
  }
  const record = getTranscriptStore().updateSegment(transcriptId, segmentId, patch)
  if (!record) {
    throw new Error('Caption could not be updated')
  }
  const next = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(next)
  return next
}

/**
 * Delete captions on the transcript the user is viewing and broadcast it.
 *
 * @param downloadTaskId Parent download id.
 * @param segmentIds Caption ids to drop.
 */
export const deleteTranscriptSegments = (
  downloadTaskId: string,
  segmentIds: string[]
): TranscriptSnapshot => {
  const transcriptId = viewedTranscriptId(downloadTaskId)
  if (!transcriptId) {
    throw new Error('Transcript is not ready to edit')
  }
  const record = getTranscriptStore().deleteSegments(transcriptId, segmentIds)
  if (!record) {
    throw new Error('Captions could not be deleted')
  }
  const next = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(next)
  return next
}

/**
 * Insert a caption on the transcript the user is viewing and broadcast it.
 *
 * @param downloadTaskId Parent download id.
 * @param input Neighbor, playhead, or explicit times.
 */
export const insertTranscriptSegment = (
  downloadTaskId: string,
  input: InsertTranscriptSegmentInput
): { segmentId: string; snapshot: TranscriptSnapshot } => {
  const transcriptId = viewedTranscriptId(downloadTaskId)
  if (!transcriptId) {
    throw new Error('Transcript is not ready to edit')
  }
  const inserted = getTranscriptStore().insertSegment(transcriptId, input)
  if (!inserted) {
    throw new Error('Caption could not be added')
  }
  const snapshot = getTranscriptSnapshot(downloadTaskId)
  broadcastTranscript(snapshot)
  return { segmentId: inserted.segmentId, snapshot }
}

export const broadcastTranscriptPartials = (
  downloadTaskId: string,
  segments: PipelineSegment[]
): void => {
  const payload: TranscriptPartialEvent = {
    downloadTaskId,
    taskId: transcriptionPartials.getByDownload(downloadTaskId)?.taskId ?? '',
    segments
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('transcript:partial', payload)
    }
  }
}

/** Publish transcript changes and admit any configured automatic skill runs. */
export const broadcastTranscript = (snapshot: TranscriptSnapshot): void => {
  if (
    snapshot.record?.resultKind === 'transcript' &&
    snapshot.record.segments.some((segment) => segment.text.trim())
  ) {
    void import('./ai-skill-auto-run')
      .then((mod) => mod.runAutoSkillsForTranscript(snapshot))
      .catch((error: unknown) => {
        logger.warn('Automatic transcript skills could not be started', error)
      })
  }
  sendTranscriptUpdate(toTranscriptListSnapshot(snapshot), snapshot.sources)
}

/** Send the compact snapshot to both the library and open transcript pages. */
function sendTranscriptUpdate(
  snapshot: TranscriptListSnapshot,
  sources: TranscriptSourceOption[]
): void {
  const list = { ...snapshot, sources }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('transcript:updated', list)
    }
  }
}

/** Reconcile an explicit preset without replaying unrelated global auto-runs. */
export const runRequestedTranscriptSkills = (downloadId: string): void => {
  try {
    const snapshot = readTranscriptDetail(downloadId)
    if (
      snapshot.record?.resultKind !== 'transcript' ||
      !snapshot.record.segments.some((segment) => segment.text.trim())
    ) {
      return
    }
    void import('./ai-skill-auto-run')
      .then((mod) => mod.runAutoSkillsForTranscript(snapshot, true))
      .catch((error: unknown) => {
        logger.warn('Requested transcript skills could not be resumed', error)
      })
  } catch (error) {
    logger.warn('Requested transcript skills could not be resumed', error)
  }
}

const transcriptProgressBroadcasts = createKeyedCoalescer<string>({
  intervalMs: PROGRESS_IPC_INTERVAL_MS,
  merge: (_pending, downloadId) => downloadId,
  /** Read current queue progress after the executor and queue have both applied the event. */
  emit: (taskId, downloadId) => {
    const view = readTranscriptView(downloadId, { importSidecars: false, scanSidecars: false })
    if (view.active?.id === taskId) {
      sendTranscriptUpdate(projectTranscriptListView(view), view.sources)
    }
  }
})

/** Coalesce both queue progress and executor stage notifications for the same task. */
export const broadcastTranscriptProgress = (taskId: string, downloadId: string): void => {
  transcriptProgressBroadcasts.push(taskId, downloadId)
}

/** Publish transcription progress and retain immediate lifecycle notifications. */
export const subscribeTranscriptBroadcasts = (): void => {
  const queue = getDesktopTaskQueueRef()
  queue.subscribe((event) => {
    if (event.type === 'progress') {
      const task = queue.get(event.taskId)
      if (
        task?.kind === 'transcription' &&
        task.parentId &&
        (task.status === 'running' || task.status === 'processing')
      ) {
        broadcastTranscriptProgress(task.id, task.parentId)
      }
      return
    }
    if (event.type !== 'transition' && event.type !== 'snapshot-changed') {
      return
    }
    const taskId = event.type === 'transition' ? event.taskId : event.task.id
    const task = queue.get(taskId)
    if (!task) {
      return
    }
    const downloadId = task.kind === 'transcription' ? task.parentId : task.id
    if (!downloadId) {
      return
    }
    if (task.kind === 'transcription') {
      transcriptProgressBroadcasts.clear(taskId)
    } else if (event.type === 'snapshot-changed') {
      return
    }
    broadcastTranscript(
      finishTranscriptSnapshot(
        readTranscriptView(downloadId, { importSidecars: false, scanSidecars: false }),
        true
      )
    )
  })
}
