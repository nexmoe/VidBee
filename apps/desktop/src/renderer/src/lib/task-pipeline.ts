import { AI_CHAT_PROMPT_ID } from '@shared/ai-prompts'
import type { AiSettingsSnapshot } from '@shared/ai-types'
import type { MediaTransformSummary, TaskIntent, TaskProgressStage } from '@shared/types'
import {
  LOCAL_DOWNLOAD_PLATFORM_KEY,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import { canRetryDownload } from '../components/download/download-item-utils'
import type { AgentTaskActivity } from '../store/agent-tasks'
import type { DownloadRecord } from '../store/downloads'
import type { TranscriptSnapshotView } from '../store/transcripts'
import { aiPromptLabel } from './ai-prompt-label'
import { formatClock } from './format-clock'
import { isInProgressTranscript, transcriptProgressLabelKey } from './transcript-library'

type TaskCategory = 'download' | 'transcript' | 'media'
type TaskCategoryFilter = 'all' | 'active' | TaskCategory
type ActivePhase = 'download' | 'transcription' | 'agent'
type PipelineProgress = { mode: 'indeterminate' } | { mode: 'determinate'; percent: number }
type Translate = (key: string, options?: Record<string, unknown>) => string
type PipelineTranscript = Pick<TranscriptSnapshotView, 'listState'> &
  Partial<Pick<TranscriptSnapshotView, 'stage' | 'progressPercent'>>
type AgentRun = Pick<AgentTaskActivity, 'downloadId' | 'threadId'>

interface TaskPipelineView {
  category: TaskCategory
  isActive: boolean
  activePhase: ActivePhase | null
  canPause: boolean
  canResume: boolean
  cancelTarget: ActivePhase | null
  agentRun: AgentRun | null
  retryTarget: 'download' | 'transcription' | null
  stageLabel: string | null
  progress: PipelineProgress | null
  transformSummary: string | null
  failureLabel: string | null
}

const STAGES = {
  'fetching-info': 'fetchingInfo',
  downloading: 'downloading',
  'downloading-source': 'downloadingSource',
  merging: 'merging',
  'fetching-subtitles': 'fetchingSubtitles',
  probing: 'probing',
  'extracting-audio': 'extractingAudio',
  trimming: 'trimming',
  converting: 'converting',
  'compressing-pass-1': 'compressingPass1',
  'compressing-pass-2': 'compressingPass2',
  'compressing-retry': 'compressingRetry'
} satisfies Record<TaskProgressStage, string>

const TRANSFORMS = {
  'extract-audio': {
    operation: 'extractAudio',
    stage: 'download.taskQueue.stages.extractingAudio'
  },
  trim: { operation: 'trim', stage: 'download.taskQueue.stages.trimming' },
  convert: { operation: 'convert', stage: 'download.taskQueue.stages.converting' },
  'compress-video': { operation: 'compressVideo', stage: 'download.mediaReceipts.compressVideo' }
} satisfies Record<MediaTransformSummary['operation'], { operation: string; stage: string }>

const TRANSCRIPT_INTENTS = new Set<TaskIntent>([
  'subtitles',
  'transcribe',
  'overview',
  'create-mindmap'
])

/** Resolve the saved operation or the intent of a media transform still in flight. */
function transformOperation(
  download: DownloadRecord
): MediaTransformSummary['operation'] | undefined {
  const intent = download.taskIntent
  if (intent && Object.hasOwn(TRANSFORMS, intent)) {
    return intent as MediaTransformSummary['operation']
  }
  return download.mediaTransform?.operation
}

/** Resolve the category consistently for the row and all library filters. */
function taskCategory(
  download: DownloadRecord,
  transcript?: PipelineTranscript | null,
  agentTasks?: readonly AgentTaskActivity[]
): TaskCategory {
  if (download.taskKind === 'conversion' || transformOperation(download)) {
    return 'media'
  }
  if (
    download.taskKind === 'subtitles' ||
    (download.taskIntent && TRANSCRIPT_INTENTS.has(download.taskIntent)) ||
    download.transcribeFromUrl ||
    download.transcriptSkills?.length ||
    (transcript &&
      (isInProgressTranscript(transcript.listState) || transcript.listState === 'completed')) ||
    agentTasks?.some(({ status }) => status === 'running' || status === 'completed')
  ) {
    return 'transcript'
  }
  return 'download'
}

/** Resolve a queue state marker across current and legacy download projections. */
function hasQueueState(download: DownloadRecord, state: 'paused' | 'retry-scheduled'): boolean {
  return download.subStatus === state || download.internalStatus === state
}

/** Resolve the first active phase in pipeline order. */
function activeTaskPhase(
  download: DownloadRecord,
  transcript?: PipelineTranscript | null,
  agentTasks?: readonly AgentTaskActivity[]
): ActivePhase | null {
  const { status } = download
  if (
    status === 'pending' ||
    status === 'downloading' ||
    status === 'processing' ||
    hasQueueState(download, 'paused') ||
    hasQueueState(download, 'retry-scheduled')
  ) {
    return 'download'
  }
  if (transcript && isInProgressTranscript(transcript.listState)) {
    return 'transcription'
  }
  return agentTasks?.some(({ status: agentStatus }) => agentStatus === 'running') ? 'agent' : null
}

/** Include downstream work even when its media row is already in history. */
export function isTaskRecordActive(
  download: DownloadRecord,
  transcript?: PipelineTranscript | null,
  agentTasks?: readonly AgentTaskActivity[]
): boolean {
  return activeTaskPhase(download, transcript, agentTasks) !== null
}

/** Match the task filter against the same category and activity shown on the row. */
export function matchesTaskCategoryFilter(
  filter: TaskCategoryFilter,
  download: DownloadRecord,
  transcript?: PipelineTranscript | null,
  agentTasks?: readonly AgentTaskActivity[]
): boolean {
  if (filter === 'active') {
    return isTaskRecordActive(download, transcript, agentTasks)
  }
  return filter === 'all' || filter === taskCategory(download, transcript, agentTasks)
}

/** Resolve an executor stage or infer a label for a legacy record. */
function downloadStage(download: DownloadRecord, t: Translate): string {
  const stage = download.progress?.stage
  if (stage && Object.hasOwn(STAGES, stage)) {
    return t(`download.taskQueue.stages.${STAGES[stage as TaskProgressStage]}`)
  }
  if (download.status === 'downloading') {
    return t('download.taskQueue.stages.downloading')
  }
  const operation = transformOperation(download)
  if (operation) {
    return t(TRANSFORMS[operation].stage)
  }
  if (download.taskKind === 'subtitles' || download.taskIntent === 'subtitles') {
    return t('download.taskQueue.stages.fetchingSubtitles')
  }
  if (download.taskKind === 'conversion') {
    return t('download.taskQueue.stages.converting')
  }
  return t(
    download.status === 'processing'
      ? 'download.processing'
      : 'download.taskQueue.stages.downloading'
  )
}

/** Format the running executor stage, including queue state and step number. */
function activeDownloadLabel(download: DownloadRecord, now: number, t: Translate): string {
  if (hasQueueState(download, 'paused')) {
    return t('download.taskQueue.stages.paused')
  }
  if (hasQueueState(download, 'retry-scheduled') && (download.nextRetryAt ?? 0) > now) {
    return t('download.taskQueue.stages.retryingIn', {
      seconds: Math.ceil(((download.nextRetryAt ?? now) - now) / 1000)
    })
  }
  if (download.status === 'pending' || hasQueueState(download, 'retry-scheduled')) {
    return t('download.taskQueue.stages.queued')
  }
  const label = downloadStage(download, t)
  const { stepIndex, stepTotal } = download.progress ?? {}
  return stepIndex !== undefined && stepTotal !== undefined && stepTotal > 1
    ? t('download.taskQueue.stepProgress', { current: stepIndex, total: stepTotal, label })
    : label
}

/** Resolve the current Agent skill or conversation name. */
function agentTitle(
  task: AgentTaskActivity,
  aiSnapshot: AiSettingsSnapshot | null | undefined,
  t: Translate
): string {
  const prompt =
    task.promptId === AI_CHAT_PROMPT_ID
      ? undefined
      : aiSnapshot?.prompts.find(({ name }) => name === task.promptId)
  return prompt ? aiPromptLabel(prompt, t) : task.title || t('transcript.promptHistoryChat')
}

/** Format byte counts used by the library row, with up to one decimal place. */
export function formatTaskFileSize(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return ''
  }
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(Math.max(0, Math.floor(Math.log2(bytes) / 10)), units.length - 1)
  return `${Number((bytes / 1024 ** index).toFixed(1))} ${units[index]}`
}

/** Describe the saved media or the requested transform when output is unavailable. */
function mediaSummary(transform: MediaTransformSummary, t: Translate): string {
  const {
    operation,
    sourceSizeBytes,
    outputSizeBytes,
    sourceFormat,
    outputFormat,
    startSeconds,
    durationSeconds,
    targetSizeBytes
  } = transform
  const outputSize = formatTaskFileSize(outputSizeBytes)
  const format = outputFormat?.toUpperCase()
  const label = t(`download.mediaReceipts.${TRANSFORMS[operation].operation}`)
  if (operation === 'compress-video') {
    if (sourceSizeBytes && outputSizeBytes && sourceSizeBytes > outputSizeBytes) {
      return t('download.taskQueue.compressionRatio', {
        before: formatTaskFileSize(sourceSizeBytes),
        after: outputSize,
        percent: Math.round(((sourceSizeBytes - outputSizeBytes) / sourceSizeBytes) * 100)
      })
    }
    return [label, outputSize || formatTaskFileSize(targetSizeBytes)].filter(Boolean).join(' · ')
  }
  if (operation === 'trim') {
    const range =
      startSeconds !== undefined && durationSeconds !== undefined
        ? t('download.taskQueue.trimRange', {
            start: formatClock(startSeconds),
            end: formatClock(startSeconds + durationSeconds)
          })
        : undefined
    return [label, range, format].filter(Boolean).join(' · ')
  }
  const conversion =
    operation === 'convert' && sourceFormat && format
      ? t('download.taskQueue.formatChange', { from: sourceFormat.toUpperCase(), to: format })
      : format
  return [label, conversion, outputSize].filter(Boolean).join(' · ')
}

/** Turn known values into a progress reading and leave unknown work indeterminate. */
function taskProgress(percent?: number | null): PipelineProgress {
  return typeof percent === 'number' && Number.isFinite(percent)
    ? { mode: 'determinate', percent }
    : { mode: 'indeterminate' }
}

/** Prefer retrying the upstream task when the record supports queue retries. */
function retryTaskPhase(
  download: DownloadRecord,
  transcript: PipelineTranscript | null | undefined
): TaskPipelineView['retryTarget'] {
  if (
    canRetryDownload(download.status) &&
    download.url &&
    (download.taskKind === 'conversion' ||
      transformOperation(download) ||
      resolveDownloadPlatform(download.url).key !== LOCAL_DOWNLOAD_PLATFORM_KEY)
  ) {
    return 'download'
  }
  return transcript?.listState === 'failed' ? 'transcription' : null
}

/** Describe the current step, output and actionable controls for one library record. */
export function resolveTaskPipelineView({
  download,
  transcript,
  agentTasks,
  aiSnapshot,
  now,
  t
}: {
  download: DownloadRecord
  transcript?: PipelineTranscript | null
  agentTasks?: readonly AgentTaskActivity[]
  aiSnapshot?: AiSettingsSnapshot | null
  now: number
  t: Translate
}): TaskPipelineView {
  const activePhase = activeTaskPhase(download, transcript, agentTasks)
  const paused = hasQueueState(download, 'paused')
  const category = taskCategory(download, transcript, agentTasks)
  const queueProgress = download.progress
  let stageLabel: string | null = null
  let progress: PipelineProgress | null = null
  let agentRun: AgentRun | null = null

  if (activePhase === 'download') {
    stageLabel = activeDownloadLabel(download, now, t)
    const percent =
      queueProgress?.indeterminate || queueProgress?.percent === undefined
        ? undefined
        : Math.round(queueProgress.percent)
    progress = taskProgress(percent)
  } else if (activePhase === 'transcription' && transcript) {
    stageLabel = t(transcriptProgressLabelKey(transcript.listState, transcript.stage))
    progress = taskProgress(transcript.progressPercent)
  } else if (activePhase === 'agent') {
    const task = agentTasks?.find(({ status }) => status === 'running')
    if (task) {
      stageLabel = t('download.taskQueue.stages.runningSkill', {
        name: agentTitle(task, aiSnapshot, t)
      })
      progress = { mode: 'indeterminate' }
      agentRun = { downloadId: task.downloadId, threadId: task.threadId }
    }
  }

  let failureLabel: string | null = null
  if (download.status === 'error') {
    failureLabel = t('download.taskQueue.failedAt', { stage: downloadStage(download, t) })
  } else if (transcript?.listState === 'failed') {
    failureLabel = t('download.taskQueue.failedAt', { stage: t('settings.transcriptionTab') })
  }
  return {
    activePhase,
    agentRun,
    canPause:
      activePhase === 'download' &&
      download.canPause !== false &&
      category !== 'media' &&
      !paused &&
      (download.status === 'downloading' || download.status === 'processing'),
    canResume: activePhase === 'download' && paused,
    cancelTarget: activePhase,
    category,
    failureLabel,
    isActive: activePhase !== null,
    progress,
    retryTarget: retryTaskPhase(download, transcript),
    stageLabel,
    transformSummary: download.mediaTransform ? mediaSummary(download.mediaTransform, t) : null
  }
}
