/**
 * Desktop renderer projection helpers.
 *
 * Narrow @vidbee/task-queue's host-neutral `LegacyTaskProjection` into the
 * concrete `DownloadItem` / `DownloadHistoryItem` shapes the renderer reads
 * via IPC. Renderer code stays unchanged after NEX-131; only the field
 * provenance moves from the legacy `download-engine` / `history-manager` to
 * the shared `tasks` table.
 *
 * Optional new fields (`subStatus`, `nextRetryAt`, `attempt`, `maxAttempts`,
 * `errorCategory`, `internalStatus`, `statusReason`) are surfaced verbatim
 * so renderer components that opt in can show retry/paused state without a
 * new component contract.
 */

import type { DownloadRuntimeSettings } from '@vidbee/downloader-core'
import { cookieSourcesFromArgs } from '@vidbee/downloader-core/yt-dlp-args'
import type { Task, TaskCreationMetadata } from '@vidbee/task-queue'
import { isDownloadTaskKind, projectTaskToLegacy } from '@vidbee/task-queue'

import {
  getMediaTransformOperation,
  queuedMediaTransformSchema
} from '../../shared/media-transform'
import { readTranscriptWorkflowSkills } from '../../shared/transcript-workflow'
import type {
  DownloadHistoryItem,
  DownloadItem,
  DownloadProgress,
  MediaTransformSummary,
  TaskIntent,
  VideoFormat
} from '../../shared/types'
import { isCaptionOnlyTask } from './source-file'

interface RendererTaskOptions {
  origin: TaskCreationMetadata['origin']
  agentConversation?: TaskCreationMetadata['agentConversation']
  selectedFormat?: VideoFormat
  ytDlpCommand?: string
  glitchTipEventId?: string
}

/** Ignore incomplete legacy provenance instead of navigating to a guessed conversation. */
function readAgentConversation(value: unknown): TaskCreationMetadata['agentConversation'] {
  if (!value || typeof value !== 'object') {
    return undefined
  }
  const record = value as Record<string, unknown>
  if (
    ![record.downloadId, record.threadId, record.promptId].every(
      (item) => typeof item === 'string' && item.length > 0
    )
  ) {
    return undefined
  }
  return {
    downloadId: record.downloadId as string,
    threadId: record.threadId as string,
    promptId: record.promptId as string
  }
}

/** Project creation provenance without exposing executor options. */
export function readTaskCreation(task: Readonly<Task>): TaskCreationMetadata {
  const opts = task.input.options ?? {}
  return {
    origin:
      opts.origin === 'agent'
        ? 'agent'
        : opts.origin === 'manual'
          ? 'manual'
          : opts.origin === 'subscription' || task.input.subscriptionId
            ? 'subscription'
            : 'manual',
    agentConversation:
      opts.origin === 'agent' ? readAgentConversation(opts.agentConversation) : undefined
  }
}

/** Read persisted creation metadata independently of the task's current lifecycle state. */
const readRendererOptions = (task: Readonly<Task>): RendererTaskOptions => {
  const opts = (task.input.options ?? {}) as Record<string, unknown>
  return {
    ...readTaskCreation(task),
    selectedFormat: opts.selectedFormat as VideoFormat | undefined,
    ytDlpCommand: typeof opts.ytDlpCommand === 'string' ? opts.ytDlpCommand : undefined,
    glitchTipEventId: typeof opts.glitchTipEventId === 'string' ? opts.glitchTipEventId : undefined
  }
}

/** Describe saved admission settings only when execution provenance is missing. */
const readConfiguredCookieSources = (
  task: Readonly<Task>
): DownloadItem['configuredCookieSources'] => {
  if (task.output?.cookieSources !== undefined || task.input.rawArgs?.length) {
    return undefined
  }
  const settings = task.input.options?.settings as DownloadRuntimeSettings | undefined
  if (!settings || typeof settings !== 'object') {
    return undefined
  }
  const args = ['--ignore-config']
  if (settings.browserForCookies && settings.browserForCookies !== 'none') {
    args.push('--cookies-from-browser', settings.browserForCookies)
  }
  if (settings.cookiesPath) {
    args.push('--cookies', settings.cookiesPath)
  }
  if (settings.configPath) {
    args.push('--config-location', settings.configPath)
  }
  return cookieSourcesFromArgs(args, settings)
}

/** Recover the requested settings from old and new conversion records. */
function readMediaTransform(
  task: Readonly<Task>,
  output: MediaTransformSummary | undefined
): MediaTransformSummary | undefined {
  if (task.kind !== 'conversion') {
    return output
  }
  const input = queuedMediaTransformSchema.safeParse(task.input.options?.transform)
  if (!input.success) {
    return output ?? { operation: 'convert' }
  }
  return {
    operation: getMediaTransformOperation(input.data),
    outputFormat: input.data.format,
    startSeconds: input.data.startSeconds,
    durationSeconds: input.data.durationSeconds,
    targetSizeBytes: input.data.targetSizeBytes,
    ...output
  }
}

type RendererTaskDetails = Pick<
  DownloadItem,
  | 'taskIntent'
  | 'mediaTransform'
  | 'hasAudioTrack'
  | 'transcribeFromUrl'
  | 'transcriptSkills'
  | 'canPause'
>

/** Keep the task intent and media capabilities consistent between active and historical rows. */
function readRendererTaskDetails(
  task: Readonly<Task>,
  proj: ReturnType<typeof projectTaskToLegacy>,
  selectedFormat: VideoFormat | undefined
): RendererTaskDetails {
  const options = task.input.options
  const transcribeFromUrl = options?.transcribeFromUrl === true
  const transcriptSkills = readTranscriptWorkflowSkills(options?.transcriptSkills)
  const captionOnly = isCaptionOnlyTask(task)
  const mediaTransform = readMediaTransform(task, proj.mediaTransform)
  let taskIntent: TaskIntent = 'download'
  if (task.kind === 'conversion') {
    taskIntent = mediaTransform?.operation ?? 'convert'
  } else if (transcriptSkills[0]) {
    taskIntent = transcriptSkills[0]
  } else if (transcribeFromUrl || task.kind === 'transcription') {
    taskIntent = 'transcribe'
  } else if (captionOnly) {
    taskIntent = 'subtitles'
  }
  return {
    taskIntent,
    mediaTransform,
    hasAudioTrack:
      proj.hasAudioTrack ?? (captionOnly || selectedFormat?.acodec === 'none' ? false : undefined),
    transcribeFromUrl: transcribeFromUrl || undefined,
    transcriptSkills: transcriptSkills.length > 0 ? transcriptSkills : undefined,
    canPause: isDownloadTaskKind(task.kind) && !captionOnly
  }
}

/** Copy the legacy percentage and per-stage transfer details into Desktop IPC. */
const buildProgress = (
  proj: ReturnType<typeof projectTaskToLegacy>
): DownloadProgress | undefined => {
  if (!proj.progress) {
    return undefined
  }
  return {
    percent: proj.progress.percent,
    stage: proj.progress.stage,
    stepIndex: proj.progress.stepIndex,
    stepTotal: proj.progress.stepTotal,
    indeterminate: proj.progress.indeterminate,
    currentSpeed: proj.progress.currentSpeed,
    eta: proj.progress.eta,
    downloaded: proj.progress.downloaded,
    total: proj.progress.total
  }
}

/** Use the saved filename for linked conversions once their output is available. */
function displayTaskTitle(
  task: Readonly<Task>,
  proj: ReturnType<typeof projectTaskToLegacy>
): string {
  const outputTitle = task.input.options?.downloadSource === true ? proj.savedFileName : undefined
  return proj.title ?? outputTitle ?? proj.url
}

/**
 * Project a Task into the renderer's `DownloadItem` shape (active queue
 * snapshot). Use this for `download:queued` / `download:updated` IPC
 * payloads and for `getActiveDownloads()` returns.
 */
export const projectTaskForRenderer = (task: Readonly<Task>): DownloadItem => {
  const proj = projectTaskToLegacy(task)
  const renderer = readRendererOptions(task)
  const item: DownloadItem = {
    ...readRendererTaskDetails(task, proj, renderer.selectedFormat),
    configuredCookieSources: readConfiguredCookieSources(task),
    id: proj.id,
    url: proj.url,
    title: displayTaskTitle(task, proj),
    type: proj.type,
    status: proj.status,
    createdAt: proj.createdAt
  }
  if (proj.thumbnail !== undefined) {
    item.thumbnail = proj.thumbnail
  }
  if (proj.startedAt !== undefined) {
    item.startedAt = proj.startedAt
  }
  if (proj.completedAt !== undefined) {
    item.completedAt = proj.completedAt
  }
  if (proj.duration !== undefined) {
    item.duration = proj.duration
  }
  if (proj.fileSize !== undefined) {
    item.fileSize = proj.fileSize
  }
  if (proj.savedFileName !== undefined) {
    item.savedFileName = proj.savedFileName
  }
  if (proj.resolvedFormatId !== undefined) {
    item.resolvedFormatId = proj.resolvedFormatId
  }
  if (proj.subtitleStatus !== undefined) {
    item.subtitleStatus = proj.subtitleStatus
  }
  if (proj.subtitleLanguages !== undefined) {
    item.subtitleLanguages = proj.subtitleLanguages
  }
  if (proj.cookieSources !== undefined) {
    item.cookieSources = proj.cookieSources
  }
  if (proj.speed !== undefined) {
    item.speed = proj.speed
  }
  if (proj.description !== undefined) {
    item.description = proj.description
  }
  if (proj.channel !== undefined) {
    item.channel = proj.channel
  }
  if (proj.uploader !== undefined) {
    item.uploader = proj.uploader
  }
  if (proj.viewCount !== undefined) {
    item.viewCount = proj.viewCount
  }
  if (proj.tags !== undefined) {
    item.tags = proj.tags
  }
  if (proj.playlistId !== undefined) {
    item.playlistId = proj.playlistId
  }
  if (proj.playlistTitle !== undefined) {
    item.playlistTitle = proj.playlistTitle
  }
  if (proj.playlistIndex !== undefined) {
    item.playlistIndex = proj.playlistIndex
  }
  if (proj.playlistSize !== undefined) {
    item.playlistSize = proj.playlistSize
  }
  if (proj.error !== undefined) {
    item.error = proj.error
  }
  if (renderer.origin !== undefined) {
    item.origin = renderer.origin
  }
  item.agentConversation = renderer.agentConversation
  item.parentId = task.parentId ?? undefined
  item.taskKind = isCaptionOnlyTask(task) ? 'subtitles' : task.kind
  if (task.input.subscriptionId !== undefined) {
    item.subscriptionId = task.input.subscriptionId
  }
  if (renderer.selectedFormat !== undefined) {
    item.selectedFormat = renderer.selectedFormat
  }
  if (renderer.ytDlpCommand !== undefined) {
    item.ytDlpCommand = renderer.ytDlpCommand
  }
  if (renderer.glitchTipEventId !== undefined) {
    item.glitchTipEventId = renderer.glitchTipEventId
  }
  const progress = buildProgress(proj)
  if (progress) {
    item.progress = progress
  }
  // NEX-131 §10.A.5 passthrough: surface the kernel-side state markers so
  // the renderer can show paused / retry-scheduled rows distinctly even
  // though the legacy `status` enum collapses both into 'pending'.
  item.internalStatus = task.status
  if (task.statusReason !== null && task.statusReason !== undefined) {
    item.statusReason = task.statusReason
  }
  if (task.status === 'paused' || task.status === 'retry-scheduled') {
    item.subStatus = task.status
  }
  if (task.nextRetryAt !== null && task.nextRetryAt !== undefined) {
    item.nextRetryAt = task.nextRetryAt
  }
  item.attempt = task.attempt
  item.maxAttempts = task.maxAttempts
  if (task.lastError?.category) {
    item.errorCategory = task.lastError.category
  }
  return item
}

/**
 * Project a terminal Task into the renderer's `DownloadHistoryItem` shape.
 * Returns null for non-terminal tasks (those should not surface in history).
 */
export const projectTaskForRendererHistory = (task: Readonly<Task>): DownloadHistoryItem | null => {
  const proj = projectTaskToLegacy(task)
  if (proj.status !== 'completed' && proj.status !== 'error' && proj.status !== 'cancelled') {
    return null
  }
  const renderer = readRendererOptions(task)
  const item: DownloadHistoryItem = {
    ...readRendererTaskDetails(task, proj, renderer.selectedFormat),
    configuredCookieSources: readConfiguredCookieSources(task),
    id: proj.id,
    url: proj.url,
    title: displayTaskTitle(task, proj),
    type: proj.type,
    status: proj.status,
    createdAt: proj.createdAt,
    startedAt: proj.startedAt,
    downloadedAt: proj.startedAt ?? proj.createdAt
  }
  if (proj.thumbnail !== undefined) {
    item.thumbnail = proj.thumbnail
  }
  if (proj.completedAt !== undefined) {
    item.completedAt = proj.completedAt
  }
  if (proj.duration !== undefined) {
    item.duration = proj.duration
  }
  if (proj.fileSize !== undefined) {
    item.fileSize = proj.fileSize
  }
  if (proj.downloadPath !== undefined) {
    item.downloadPath = proj.downloadPath
  }
  if (proj.savedFileName !== undefined) {
    item.savedFileName = proj.savedFileName
  }
  if (proj.resolvedFormatId !== undefined) {
    item.resolvedFormatId = proj.resolvedFormatId
  }
  if (proj.subtitleStatus !== undefined) {
    item.subtitleStatus = proj.subtitleStatus
  }
  if (proj.subtitleLanguages !== undefined) {
    item.subtitleLanguages = proj.subtitleLanguages
  }
  if (proj.cookieSources !== undefined) {
    item.cookieSources = proj.cookieSources
  }
  if (proj.error !== undefined) {
    item.error = proj.error
  }
  if (proj.description !== undefined) {
    item.description = proj.description
  }
  if (proj.channel !== undefined) {
    item.channel = proj.channel
  }
  if (proj.uploader !== undefined) {
    item.uploader = proj.uploader
  }
  if (proj.viewCount !== undefined) {
    item.viewCount = proj.viewCount
  }
  if (proj.tags !== undefined) {
    item.tags = proj.tags
  }
  if (proj.playlistId !== undefined) {
    item.playlistId = proj.playlistId
  }
  if (proj.playlistTitle !== undefined) {
    item.playlistTitle = proj.playlistTitle
  }
  if (proj.playlistIndex !== undefined) {
    item.playlistIndex = proj.playlistIndex
  }
  if (proj.playlistSize !== undefined) {
    item.playlistSize = proj.playlistSize
  }
  if (renderer.origin !== undefined) {
    item.origin = renderer.origin
  }
  item.agentConversation = renderer.agentConversation
  item.parentId = task.parentId ?? undefined
  item.taskKind = isCaptionOnlyTask(task) ? 'subtitles' : task.kind
  if (task.input.subscriptionId !== undefined) {
    item.subscriptionId = task.input.subscriptionId
  }
  if (renderer.selectedFormat !== undefined) {
    item.selectedFormat = renderer.selectedFormat
  }
  if (renderer.ytDlpCommand !== undefined) {
    item.ytDlpCommand = renderer.ytDlpCommand
  }
  if (renderer.glitchTipEventId !== undefined) {
    item.glitchTipEventId = renderer.glitchTipEventId
  }
  return item
}

/** Projected progress payload used by `download:progress` IPC events. */
export const projectProgressForRenderer = (task: Readonly<Task>): DownloadProgress | undefined =>
  buildProgress(projectTaskToLegacy(task))
