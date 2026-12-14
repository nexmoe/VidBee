import type { DownloadItem, TaskIntent } from '@shared/types'
import type { TranscriptListState } from '../store/transcripts'

export type DetailPageMode = 'transcript-workspace' | 'media-result' | 'task-status'

export interface DetailCapabilities {
  mode: DetailPageMode
  hasPlayableMedia: boolean
  hasAudioTrack: boolean
  hasTranscriptContent: boolean
  isMediaTransform: boolean
  canTranscribeOnDemand: boolean
  canUseAudioTranscriptTools: boolean
}

interface DetailCapabilityInput {
  download?:
    | (Pick<
        DownloadItem,
        | 'status'
        | 'taskKind'
        | 'taskIntent'
        | 'hasAudioTrack'
        | 'transcribeFromUrl'
        | 'transcriptSkills'
      > & {
        mediaTransform?: Pick<NonNullable<DownloadItem['mediaTransform']>, 'hasAudio' | 'operation'>
        selectedFormat?: Pick<NonNullable<DownloadItem['selectedFormat']>, 'acodec'>
      })
    | null
  transcript?: {
    record?: { id: string } | null
    sources?: readonly unknown[]
    listState?: TranscriptListState
  } | null
  mediaPath?: string | null
  routeTab?: string
  transcriptRequested?: boolean
}

const TRANSCRIPT_INTENTS = new Set<TaskIntent>([
  'transcribe',
  'overview',
  'create-mindmap',
  'subtitles'
])
const TRANSCRIPT_STATES = new Set<TranscriptListState>([
  'queued',
  'running',
  'retry-scheduled',
  'completed',
  'no-speech',
  'failed'
])

/** Choose the detail surface and its media actions from the item's available outputs. */
export function resolveDetailCapabilities({
  download,
  transcript,
  mediaPath,
  routeTab,
  transcriptRequested
}: DetailCapabilityInput): DetailCapabilities {
  const isSubtitleOnly = download?.taskKind === 'subtitles'
  const isMediaTransform = download?.taskKind === 'conversion'
  const isDownloadTerminalSuccess = !download || download.status === 'completed'
  const hasPlayableMedia = !isSubtitleOnly && isDownloadTerminalSuccess && Boolean(mediaPath)
  const hasAudioTrack =
    hasPlayableMedia &&
    download?.hasAudioTrack !== false &&
    download?.mediaTransform?.hasAudio !== false &&
    download?.selectedFormat?.acodec !== 'none'
  const state = transcript?.listState ?? 'none'
  const hasRecord = Boolean(transcript?.record)
  const hasSources = Boolean(transcript?.sources?.length)
  const hasTranscriptIntent = Boolean(
    download?.transcribeFromUrl ||
      download?.transcriptSkills?.length ||
      (download?.taskIntent && TRANSCRIPT_INTENTS.has(download.taskIntent))
  )
  const explicitlyOpened = Boolean(routeTab || transcriptRequested)
  const hasTranscriptContent =
    hasRecord ||
    hasSources ||
    TRANSCRIPT_STATES.has(state) ||
    hasTranscriptIntent ||
    explicitlyOpened
  const transcriptIsActive = state === 'running' || state === 'queued'
  const isRegularPlayableDownload =
    !(isSubtitleOnly || isMediaTransform) && hasPlayableMedia && hasAudioTrack
  // A subtitles-only download with no captions still needs its task diagnostics.
  const canOpenWorkspace = isSubtitleOnly
    ? hasRecord || hasSources || transcriptIsActive || explicitlyOpened
    : isRegularPlayableDownload ||
      (hasTranscriptContent && (isDownloadTerminalSuccess || hasRecord || transcriptIsActive))

  let mode: DetailPageMode = 'task-status'
  if (canOpenWorkspace) {
    mode = 'transcript-workspace'
  } else if (hasPlayableMedia) {
    mode = 'media-result'
  }

  return {
    mode,
    hasPlayableMedia,
    hasAudioTrack,
    hasTranscriptContent,
    isMediaTransform,
    canTranscribeOnDemand: mode === 'media-result' && hasAudioTrack,
    canUseAudioTranscriptTools: hasPlayableMedia && hasAudioTrack
  }
}
