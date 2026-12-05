import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { Progress } from '@renderer/components/ui/progress'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@renderer/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/utils'
import { useNavigate } from '@tanstack/react-router'
import { getCookieSetupFailureKind } from '@vidbee/downloader-core/cookie-setup'
import type { TaskCreationMetadata } from '@vidbee/task-queue'
import { DownloadContentStack } from '@vidbee/ui/components/ui/download-content-stack'
import { DownloadLogs } from '@vidbee/ui/components/ui/download-logs'
import { DownloadPlatformIcon } from '@vidbee/ui/components/ui/download-platform-icon'
import {
  DOWNLOAD_FEEDBACK_ISSUE_TITLE,
  FeedbackLinkButtons
} from '@vidbee/ui/components/ui/feedback-link-buttons'
import {
  downloadPlatformDisplayLabel,
  LOCAL_DOWNLOAD_PLATFORM_KEY,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import { isListIgnoreTarget } from '@vidbee/ui/lib/list-marquee'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  AlertCircle,
  Captions,
  FileAudio,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  RotateCw,
  X
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  buildFilePathCandidates,
  normalizeSavedFileName
} from '../../../../shared/utils/download-file'
import { useCachedThumbnail } from '../../hooks/use-cached-thumbnail'
import type { DownloadSelectionModifiers } from '../../hooks/use-download-selection'
import { getDownloadErrorGuidance } from '../../lib/download-error-guidance'
import {
  type DownloadListLayout,
  formatMediaDuration,
  rememberMasonryCoverAspect,
  resolveMasonryCoverAspect
} from '../../lib/download-list-masonry'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { openContextMenuFromClick } from '../../lib/open-context-menu'
import { formatTaskFileSize, resolveTaskPipelineView } from '../../lib/task-pipeline'
import { isNowPlayingLibraryItem } from '../../lib/transcript-playback'
import { buildTranscriptPlaybackInput } from '../../lib/transcript-playback-source'
import { flyCoverToPlaylistButton } from '../../lib/transcript-playlist-fly'
import { agentTaskAiSnapshotAtom, agentTasksByDownloadAtom } from '../../store/agent-tasks'
import { cookieSetupRequestAtom } from '../../store/cookie-setup'
import {
  type DownloadRecord,
  removeDownloadAtom,
  removeHistoryRecordAtom
} from '../../store/downloads'
import { settingsAtom } from '../../store/settings'
import {
  playbackPlayingAtom,
  playbackSessionAtom,
  takePlaybackSessionAtom
} from '../../store/transcript-playback'
import {
  type TranscriptSnapshotView,
  transcriptMapAtom,
  upsertTranscriptAtom
} from '../../store/transcripts'
import { useAppInfo } from '../feedback/FeedbackLinks'
import { TranscriptAudioEqualizer } from '../transcript/TranscriptAudioEqualizer'
import { AgentTaskIndicator } from './AgentTaskIndicator'
import { DownloadRecordContextMenuItems } from './DownloadRecordContextMenuItems'
import { DownloadTroubleshootButton } from './DownloadTroubleshootButton'
import { resolveDownloadContents } from './download-contents'
import { getQualityLabel } from './download-item-utils'

const tryFileOperation = async (
  paths: string[],
  operation: (filePath: string) => Promise<boolean>
): Promise<boolean> => {
  for (const filePath of paths) {
    const success = await operation(filePath)
    if (success) {
      return true
    }
  }
  return false
}

const getSavedFileExtension = (fileName?: string): string | undefined => {
  const normalized = normalizeSavedFileName(fileName)
  if (!normalized) {
    return undefined
  }
  if (!normalized.includes('.')) {
    return undefined
  }
  const ext = normalized.split('.').pop()
  return ext?.toLowerCase()
}

const resolveDownloadExtension = (download: DownloadRecord): string => {
  const savedExt = getSavedFileExtension(download.savedFileName)
  if (savedExt) {
    return savedExt
  }
  const selectedExt = download.selectedFormat?.ext?.toLowerCase()
  if (selectedExt) {
    return selectedExt
  }
  return download.type === 'audio' ? 'mp3' : 'mp4'
}

/**
 * True when yt-dlp's resolved format id does not include the user-picked
 * format id as a `+`-separated component. Used to surface the fallback
 * notice on completed rows so users know their preferred quality wasn't
 * actually delivered.
 */
const didFallbackFromPick = (download: DownloadRecord): boolean => {
  const picked = download.selectedFormat?.format_id
  const resolved = download.resolvedFormatId
  if (!(picked && resolved)) {
    return false
  }
  const parts = resolved
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean)
  return !parts.includes(picked)
}

interface DownloadItemProps {
  download: DownloadRecord
  compact?: boolean
  isSelected?: boolean
  isTabStop?: boolean
  layout?: DownloadListLayout
  selectionActive?: boolean
  selectionContextMenu?: ReactNode
  onToggleSelect?: (id: string, modifiers?: DownloadSelectionModifiers) => void
}

/** Format the timestamp shown next to a library task. */
const formatDateShort = (timestamp?: number) => {
  if (!timestamp) {
    return ''
  }
  const date = new Date(timestamp)
  return date.toLocaleString(undefined, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

/** Render the shared library row or masonry card, with a compact details link for Agent Chat cards. */
export function DownloadItem({
  download,
  compact = false,
  isSelected = false,
  isTabStop = true,
  layout = 'list',
  selectionActive = false,
  selectionContextMenu,
  onToggleSelect
}: DownloadItemProps) {
  const { t } = useTranslation()
  const appInfo = useAppInfo()
  const settings = useAtomValue(settingsAtom)
  const setCookieSetupRequest = useSetAtom(cookieSetupRequestAtom)
  const navigate = useNavigate()
  const transcriptMap = useAtomValue(transcriptMapAtom)
  const transcript = transcriptMap[download.id]
  const upsertTranscript = useSetAtom(upsertTranscriptAtom)
  const agentTasks = useAtomValue(agentTasksByDownloadAtom)[download.id]
  const agentTaskAiSnapshot = useAtomValue(agentTaskAiSnapshotAtom)
  const playbackSession = useAtomValue(playbackSessionAtom)
  const takePlaybackSession = useSetAtom(takePlaybackSessionAtom)
  const playbackPlaying = useAtomValue(playbackPlayingAtom)
  const isNowPlaying = isNowPlayingLibraryItem(playbackSession, download.id)
  const removeDownload = useSetAtom(removeDownloadAtom)
  const removeHistory = useSetAtom(removeHistoryRecordAtom)
  const isHistory = download.entryType === 'history'
  const [, refreshRetryLabel] = useState(0)
  const now = Date.now()
  const pipeline = compact
    ? null
    : resolveTaskPipelineView({
        agentTasks,
        aiSnapshot: agentTaskAiSnapshot,
        download,
        now,
        t,
        transcript
      })
  const retryAt = pipeline?.activePhase === 'download' ? download.nextRetryAt : null
  useEffect(() => {
    if (!retryAt || retryAt <= now) {
      return
    }
    const delay = (retryAt - now) % 1000 || 1000
    const timer = window.setTimeout(() => refreshRetryLabel((tick) => tick + 1), delay)
    return () => window.clearTimeout(timer)
  }, [now, retryAt])
  const timestamp = download.completedAt ?? download.downloadedAt ?? download.createdAt
  const resolvedExtension = resolveDownloadExtension(download)
  const selectionEnabled = isHistory && Boolean(onToggleSelect)
  const isMasonry = layout === 'masonry' && !compact
  const contents = resolveDownloadContents({ download, t, transcript })
  const durationLabel = formatMediaDuration(download.duration)
  const [coverAspectRatio, setCoverAspectRatio] = useState(() =>
    resolveMasonryCoverAspect(download, contents.media === 'video')
  )
  const [readyThumbnail, setReadyThumbnail] = useState<string | null>(null)
  const coverReady = Boolean(download.thumbnail && readyThumbnail === download.thumbnail)
  // Track if the file exists
  const [fileExists, setFileExists] = useState(false)
  const [existingFilePath, setExistingFilePath] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [logAutoScroll, setLogAutoScroll] = useState(true)
  // Saved yt-dlp log fetched on demand for terminal items (live stream is gone).
  const [savedLog, setSavedLog] = useState<string | null>(null)
  const logContainerRef = useRef<HTMLDivElement | null>(null)
  const coverRef = useRef<HTMLDivElement | null>(null)
  const lastSheetOpenRef = useRef(false)
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false)
  const cachedThumbnail = useCachedThumbnail(download.thumbnail)

  const formatHeight = download.selectedFormat?.height
  const formatWidth = download.selectedFormat?.width
  const downloadThumbnail = download.thumbnail
  const downloadType = download.type
  const hasVideoMedia = contents.media === 'video'

  useEffect(() => {
    if (!isMasonry) {
      return
    }
    setCoverAspectRatio(
      resolveMasonryCoverAspect(
        {
          selectedFormat:
            formatWidth && formatHeight
              ? { ext: '', format_id: '', height: formatHeight, width: formatWidth }
              : undefined,
          thumbnail: downloadThumbnail,
          type: downloadType
        },
        hasVideoMedia
      )
    )
  }, [downloadThumbnail, downloadType, formatHeight, formatWidth, hasVideoMedia, isMasonry])

  /**
   * Cache and apply the decoded thumbnail ratio so masonry cards preserve the cover's original ratio.
   */
  const handleCoverNaturalSize = useCallback(
    (size: { width: number; height: number }) => {
      const nextRatio = rememberMasonryCoverAspect(download.thumbnail, size.width, size.height)
      if (nextRatio !== null) {
        setReadyThumbnail(download.thumbnail ?? null)
        setCoverAspectRatio((current) =>
          Math.abs(current - nextRatio) > 0.001 ? nextRatio : current
        )
      }
    },
    [download.thumbnail]
  )

  /**
   * Restore the fallback placeholder box if the cover image fails to load.
   */
  const handleCoverError = useCallback(() => {
    setReadyThumbnail(null)
  }, [])
  const playbackInput = buildTranscriptPlaybackInput({
    cachedThumbnail,
    download,
    downloadId: download.id,
    fallbackTitle: t('transcript.title'),
    snapshot: transcript ?? null
  })

  // Check if file exists when download data changes
  useEffect(() => {
    const checkFileExists = async () => {
      if (!(download.title && download.downloadPath)) {
        setExistingFilePath(null)
        setFileExists(false)
        return
      }

      try {
        const formatForPath = resolvedExtension
        const filePaths = buildFilePathCandidates(
          download.downloadPath,
          download.title,
          formatForPath,
          download.savedFileName
        )
        for (const filePath of filePaths) {
          const exists = await ipcServices.fs.fileExists(filePath)
          if (exists) {
            setExistingFilePath(filePath)
            setFileExists(true)
            return
          }
        }
        setExistingFilePath(null)
        setFileExists(false)
      } catch (error) {
        logger.error('Failed to check file existence:', error)
        setExistingFilePath(null)
        setFileExists(false)
      }
    }

    checkFileExists()
  }, [download.title, download.downloadPath, download.savedFileName, resolvedExtension])

  /** Cancel the task and remove its row only after the main process confirms persistence. */
  const handleCancel = async (): Promise<void> => {
    if (isHistory) {
      return
    }
    try {
      const cancelled = await ipcServices.download.cancelDownload(download.id)
      if (cancelled) {
        removeDownload(download.id)
      }
    } catch (error) {
      logger.error('Failed to cancel download:', error)
    }
  }

  /**
   * Pause an in-flight download without dropping the queue row.
   */
  const handlePause = async () => {
    if (isHistory) {
      return
    }
    try {
      await ipcServices.download.pauseDownload(download.id)
    } catch (error) {
      logger.error('Failed to pause download:', error)
    }
  }

  /**
   * Resume a paused download from the preserved partial file.
   */
  const handleResume = async () => {
    if (isHistory) {
      return
    }
    try {
      await ipcServices.download.resumeDownload(download.id)
    } catch (error) {
      logger.error('Failed to resume download:', error)
    }
  }

  /** Requeue the original download or transform by its persisted task ID. */
  const handleRetryDownload = async () => {
    if (!download.url) {
      toast.error(t('errors.emptyUrl'))
      return
    }
    try {
      const retried = await ipcServices.download.retryDownload(download.id)
      if (!retried) {
        toast.info(t('notifications.downloadAlreadyQueued'))
      }
    } catch (error) {
      logger.error('Failed to retry download:', error)
      toast.error(t('notifications.downloadFailed'))
    }
  }

  /** Stop only the current pipeline phase, leaving its completed media in the library. */
  const handleStopPipeline = async (): Promise<void> => {
    try {
      if (pipeline?.cancelTarget === 'download') {
        await handleCancel()
      } else if (pipeline?.cancelTarget === 'transcription') {
        const snapshot = (await ipcServices.transcript.cancel(
          download.id
        )) as TranscriptSnapshotView
        upsertTranscript(snapshot)
      } else if (pipeline?.agentRun) {
        await ipcServices.ai.stopAgentRun(pipeline.agentRun.threadId)
      }
    } catch (error) {
      logger.error('Failed to stop task:', error)
      if (pipeline?.cancelTarget === 'transcription') {
        toast.error(t('transcript.stopFailed'))
      }
    }
  }

  /** Requeue ASR for the existing media record and use its returned queue snapshot. */
  const handleRetryTranscription = async (): Promise<void> => {
    try {
      const snapshot = (await ipcServices.transcript.retry(download.id)) as TranscriptSnapshotView
      upsertTranscript(snapshot)
    } catch (error) {
      logger.error('Failed to retry transcription:', error)
      toast.error(t('transcript.retryFailed'))
    }
  }

  /** Reveal the saved output in the system file manager. */
  const handleOpenFolder = async () => {
    try {
      const downloadPath = download.downloadPath || settings.downloadPath
      const format = resolvedExtension
      const filePaths = buildFilePathCandidates(
        downloadPath,
        download.title,
        format,
        download.savedFileName
      )

      const success = await tryFileOperation(filePaths, (filePath) =>
        ipcServices.fs.openFileLocation(filePath)
      )
      if (!success) {
        toast.error(t('notifications.openFolderFailed'))
      }
    } catch (error) {
      logger.error('Failed to open file location:', error)
      toast.error(t('notifications.openFolderFailed'))
    }
  }

  const handleOpenFile = async () => {
    try {
      const downloadPath = download.downloadPath || settings.downloadPath
      if (!(downloadPath && download.title)) {
        toast.error(t('notifications.openFileFailed'))
        return
      }
      const format = resolvedExtension
      const filePaths = buildFilePathCandidates(
        downloadPath,
        download.title,
        format,
        download.savedFileName
      )

      const success = await tryFileOperation(filePaths, (filePath) =>
        ipcServices.fs.openFile(filePath)
      )
      if (!success) {
        toast.error(t('notifications.openFileFailed'))
      }
    } catch (error) {
      logger.error('Failed to open file:', error)
      toast.error(t('notifications.openFileFailed'))
    }
  }

  const handleCopyLink = async () => {
    if (!download.url) {
      toast.error(t('notifications.copyFailed'))
      return
    }

    if (!navigator.clipboard?.writeText) {
      toast.error(t('notifications.copyFailed'))
      return
    }

    try {
      await navigator.clipboard.writeText(download.url)
      toast.success(t('notifications.urlCopied'))
    } catch (error) {
      logger.error('Failed to copy link:', error)
      toast.error(t('notifications.copyFailed'))
    }
  }
  // Check if copy to clipboard is available
  const canCopyToClipboard = () => {
    return Boolean(download.title && download.downloadPath && fileExists)
  }

  // need title, downloadPath, format
  const handleCopyToClipboard = async () => {
    if (!canCopyToClipboard()) {
      toast.error(t('notifications.copyFailed'))
      return
    }

    // Type guard: these values are guaranteed to exist after canCopyToClipboard() check
    const downloadPath = download.downloadPath
    const format = resolvedExtension
    const title = download.title
    if (!(downloadPath && title)) {
      toast.error(t('notifications.copyFailed'))
      return
    }

    try {
      // Generate file path using downloadPath + title + ext
      const filePaths = buildFilePathCandidates(downloadPath, title, format, download.savedFileName)
      const success = await tryFileOperation(filePaths, (filePath) =>
        ipcServices.fs.copyFileToClipboard(filePath)
      )
      if (!success) {
        toast.error(t('notifications.copyFailed'))
        return
      }
      toast.success(t('notifications.videoCopied'))
    } catch (error) {
      logger.error('Failed to copy file to clipboard:', error)
      toast.error(t('notifications.copyFailed'))
    }
  }

  /** Remove the resolved file and its record even if another action already deleted the file. */
  const handleDeleteFile = async () => {
    try {
      if (!existingFilePath) {
        toast.error(t('notifications.removeFailed'))
        return
      }
      const deleted = await ipcServices.history.removeHistoryItem(download.id, existingFilePath)

      if (!deleted) {
        toast.error(t('notifications.removeFailed'))
        return
      }

      setFileExists(false)
      setExistingFilePath(null)
      removeHistory(download.id)
      removeDownload(download.id)
    } catch (error) {
      logger.error('Failed to delete file:', error)
      toast.error(t('notifications.removeFailed'))
    }
  }

  const handleDeleteRecord = async () => {
    try {
      if (
        isHistory ||
        download.status === 'completed' ||
        download.status === 'error' ||
        download.status === 'cancelled'
      ) {
        await ipcServices.history.removeHistoryItem(download.id)
      }
      removeHistory(download.id)
      removeDownload(download.id)
    } catch (error) {
      logger.error('Failed to remove record:', error)
      toast.error(t('notifications.removeFailed'))
    }
  }

  /**
   * Open the transcript page. Captions vs ASR is decided after the page loads.
   */
  const handleOpenTranscript = () => {
    void navigate({
      to: '/downloads/$downloadId/transcript',
      params: { downloadId: download.id }
    })
  }

  const playableInput = {
    ...playbackInput,
    filePath: contents.media ? (playbackInput.filePath ?? existingFilePath) : null
  }

  /**
   * Fly this row's cover onto the playback-bar playlist button.
   */
  const flyCoverToPlaylist = (): void => {
    const cover = coverRef.current
    const image = cover?.querySelector('img')
    flyCoverToPlaylistButton({
      from: cover?.getBoundingClientRect() ?? null,
      src: image?.currentSrc || image?.src || cachedThumbnail || download.thumbnail || null
    })
  }

  /**
   * Put this media first in the playlist and start playing it immediately.
   */
  const handlePlayNow = (): boolean => {
    if (!playableInput.filePath) {
      toast.error(t('transcript.mediaMissing'))
      return false
    }
    takePlaybackSession(playableInput)
    flyCoverToPlaylist()
    return true
  }

  /**
   * Queue this media from the context menu and confirm it with a cover fly.
   */
  const handleAddToPlaylist = (): void => {
    handlePlayNow()
  }

  const isPausedDownload = download.subStatus === 'paused' || download.internalStatus === 'paused'

  const getStatusIcon = () => {
    switch (download.status) {
      case 'completed':
        return null
      case 'error':
        return <AlertCircle className="h-4 w-4 text-destructive" />
      case 'downloading':
      case 'processing':
        return <Loader2 className="h-4 w-4 animate-spin text-primary" />
      case 'pending':
        if (isPausedDownload) {
          return <Pause className="h-4 w-4 text-amber-500" />
        }
        return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      case 'cancelled':
        return <X className="h-4 w-4 text-muted-foreground" />
      default:
        return null
    }
  }

  const getStatusText = () => {
    switch (download.status) {
      case 'completed':
        return t('download.completed')
      case 'error':
        return t('download.error')
      case 'downloading':
        return t('download.downloading')
      case 'processing':
        return t('download.processing')
      case 'pending':
        if (isPausedDownload) {
          return t('download.paused')
        }
        return t('download.downloadPending')
      case 'cancelled':
        return t('download.cancelled')
      default:
        return ''
    }
  }

  const statusIcon = getStatusIcon()
  const statusText = getStatusText()
  const progressInfo = download.progress
  const isInProgressStatus = pipeline
    ? pipeline.activePhase === 'download'
    : download.status === 'downloading' ||
      download.status === 'processing' ||
      download.status === 'pending'
  const canPauseDownload = !isHistory && pipeline?.canPause === true
  const canResumeDownload = !isHistory && pipeline?.canResume === true
  const isCompletedStatus = download.status === 'completed'
  const isTerminalStatus =
    download.status === 'completed' ||
    download.status === 'error' ||
    download.status === 'cancelled'
  const platform = resolveDownloadPlatform(download.url)
  const isLocalMedia = platform.key === LOCAL_DOWNLOAD_PLATFORM_KEY
  const transcriptListState = transcript?.listState ?? 'none'
  const canRetry = pipeline?.retryTarget === 'download'
  const canRetryTranscription = pipeline?.retryTarget === 'transcription'
  const canPlayMedia = isCompletedStatus && Boolean(playableInput.filePath)
  const actionsAlwaysVisible = pipeline?.isActive ?? isInProgressStatus
  const cancelLabel = t(
    pipeline?.cancelTarget === 'transcription'
      ? 'download.taskQueue.actions.stopTranscription'
      : pipeline?.cancelTarget === 'agent'
        ? 'download.taskQueue.actions.stopAgentTask'
        : 'download.cancel'
  )
  const showOpenFolderAction = Boolean(
    contents.media && download.title && (download.downloadPath || settings.downloadPath)
  )
  const showLegacyProgress =
    compact &&
    Boolean(progressInfo && download.status !== 'completed' && download.status !== 'error')
  const progress = pipeline?.isActive ? pipeline.progress : null
  const transformSummary = isCompletedStatus ? pipeline?.transformSummary : null
  const transferDetails =
    pipeline?.activePhase === 'download' &&
    (download.status === 'downloading' || download.status === 'processing') &&
    !pipeline.canResume &&
    progressInfo?.currentSpeed
      ? [progressInfo.currentSpeed, progressInfo.eta].filter(Boolean).join(' · ')
      : null
  const canCopyLink = Boolean(download.url) && !isLocalMedia
  const canOpenFile = isCompletedStatus && fileExists
  const canDeleteFile = !isLocalMedia && isCompletedStatus && fileExists
  const platformLabel = downloadPlatformDisplayLabel(platform, {
    local: t('download.localSource'),
    other: t('download.otherSource')
  })
  const selectedFormatSize =
    download.selectedFormat?.filesize || download.selectedFormat?.filesize_approx
  const inlineFileSize = formatTaskFileSize(selectedFormatSize)
  const displayErrorMessage = getDownloadErrorGuidance(download.error) ?? download.error
  const cookieFailureKind = getCookieSetupFailureKind(download.error)
  const qualityLabel = getQualityLabel(download)
  const liveLog = download.ytDlpLog ?? ''
  const logContent = liveLog.trim().length > 0 ? liveLog : (savedLog ?? '')
  const hasLogContent = logContent.trim().length > 0
  const canShowSheet = isInProgressStatus || hasLogContent || isTerminalStatus
  const isSelectedHistory = selectionEnabled && isSelected
  useEffect(() => {
    const wasOpen = lastSheetOpenRef.current
    lastSheetOpenRef.current = sheetOpen
    if (!sheetOpen || wasOpen) {
      return
    }
    setLogAutoScroll(true)
  }, [sheetOpen])

  useEffect(() => {
    if (!(sheetOpen && logAutoScroll && logContent)) {
      return
    }
    const container = logContainerRef.current
    if (container) {
      container.scrollTop = container.scrollHeight
    }
  }, [logAutoScroll, logContent, sheetOpen])

  // Load persisted logs for failed rows before feedback opens, or when viewing terminal logs.
  useEffect(() => {
    if (
      !((sheetOpen || download.status === 'error') && isTerminalStatus) ||
      liveLog.trim().length > 0 ||
      savedLog !== null
    ) {
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const item = await ipcServices.history.getHistoryById(download.id)
        if (!cancelled) {
          setSavedLog(item?.ytDlpLog ?? '')
        }
      } catch {
        if (!cancelled) {
          setSavedLog('')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sheetOpen, isTerminalStatus, liveLog, savedLog, download.id, download.status])

  const handleLogScroll = () => {
    const container = logContainerRef.current
    if (!container) {
      return
    }
    const { scrollTop, scrollHeight, clientHeight } = container
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 24
    setLogAutoScroll(isNearBottom)
  }

  const openLogsSheet = () => {
    if (!canShowSheet) {
      return
    }
    setLogAutoScroll(true)
    setSheetOpen(true)
  }

  const metaItems: { key: string; node: ReactNode }[] = []
  if (pipeline?.stageLabel) {
    metaItems.push({
      key: 'stage',
      node: (
        <span className="truncate font-medium text-foreground" title={pipeline.stageLabel}>
          {pipeline.stageLabel}
        </span>
      )
    })
    if (progress?.mode === 'determinate') {
      metaItems.push({ key: 'progress', node: `${progress.percent}%` })
    }
    if (transferDetails) {
      metaItems.push({ key: 'transfer', node: transferDetails })
    }
  } else if (pipeline?.failureLabel) {
    metaItems.push({
      key: 'failure',
      node: (
        <span className="inline-flex items-center gap-1 text-destructive">
          <AlertCircle aria-hidden className="size-4 shrink-0" />
          {pipeline.failureLabel}
        </span>
      )
    })
  } else if (showLegacyProgress) {
    metaItems.push({
      key: 'progress',
      node: (
        <span className="inline-flex items-center gap-1 font-medium text-foreground">
          {statusIcon}
          {(progressInfo?.percent ?? 0).toFixed(0)}%
        </span>
      )
    })
    if (progressInfo?.currentSpeed) {
      metaItems.push({ key: 'speed', node: progressInfo.currentSpeed })
    }
  } else if (download.status !== 'completed' && statusText) {
    metaItems.push({
      key: 'status',
      node: (
        <span
          className={`inline-flex items-center gap-1 ${
            download.status === 'error' ? 'text-destructive' : ''
          }`}
        >
          {statusIcon}
          {statusText}
        </span>
      )
    })
  }
  if (agentTasks?.length) {
    metaItems.push({
      key: 'agent-tasks',
      node: <AgentTaskIndicator aiSnapshot={agentTaskAiSnapshot} tasks={agentTasks} />
    })
  }
  if (transformSummary) {
    metaItems.push({ key: 'transform', node: transformSummary })
  }
  const showFileMetadata = !(pipeline?.isActive || showLegacyProgress)
  if (timestamp && showFileMetadata) {
    metaItems.push({ key: 'date', node: formatDateShort(timestamp) })
  }
  if (qualityLabel && showFileMetadata) {
    metaItems.push({ key: 'quality', node: qualityLabel })
  }
  if (inlineFileSize && showFileMetadata && !transformSummary) {
    metaItems.push({ key: 'size', node: inlineFileSize })
  }
  if (download.origin === 'agent' || download.origin === 'subscription') {
    metaItems.push({
      key: 'origin',
      node: (
        <TaskOriginBadge agentConversation={download.agentConversation} origin={download.origin} />
      )
    })
  }
  const sameCreationSource =
    transcript?.creation?.origin === download.origin &&
    transcript?.creation?.agentConversation?.downloadId ===
      download.agentConversation?.downloadId &&
    transcript?.creation?.agentConversation?.threadId === download.agentConversation?.threadId &&
    transcript?.creation?.agentConversation?.promptId === download.agentConversation?.promptId
  if (
    transcriptListState !== 'none' &&
    transcript?.creation &&
    transcript.creation.origin !== 'manual' &&
    !sameCreationSource
  ) {
    metaItems.push({ key: 'transcript-origin', node: <TaskOriginBadge {...transcript.creation} /> })
  }

  const fallbackIconClass = isMasonry ? 'h-6 w-6' : 'h-4 w-4'
  const fallbackCoverIcon =
    contents.media === null ? (
      <Captions className={fallbackIconClass} />
    ) : contents.media === 'audio' ? (
      <FileAudio className={fallbackIconClass} />
    ) : (
      <Play className={fallbackIconClass} />
    )

  const selectionCheckbox = selectionEnabled ? (
    <div
      className={cn(
        'pointer-events-auto absolute z-30 rounded-md transition',
        isMasonry
          ? 'top-2 left-2 bg-background/85 p-0.5 shadow-xs backdrop-blur-xs'
          : 'top-1 left-1',
        isSelected || selectionActive
          ? 'opacity-100'
          : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
      )}
    >
      <Checkbox
        aria-label={t('history.selectItem')}
        checked={Boolean(isSelected)}
        onClick={(event) => {
          event.stopPropagation()
          onToggleSelect?.(download.id, {
            range: event.shiftKey,
            toggle: !event.shiftKey || event.metaKey || event.ctrlKey
          })
        }}
        onKeyDown={(event) => {
          if (event.key === ' ') {
            event.preventDefault()
            onToggleSelect?.(download.id, {
              range: event.shiftKey,
              toggle: !event.shiftKey || event.metaKey || event.ctrlKey
            })
          }
        }}
        onPointerDown={(event) => event.stopPropagation()}
      />
    </div>
  ) : null

  const nowPlayingOverlay = isNowPlaying ? (
    <span
      aria-hidden="true"
      className="transcript-library-now-playing"
      data-testid="transcript-library-now-playing"
    >
      <TranscriptAudioEqualizer playing={playbackPlaying} />
    </span>
  ) : null

  const actionButtonClass = isMasonry
    ? 'h-7 w-7 shrink-0 rounded-full text-white/90 hover:bg-white/20 hover:text-white'
    : 'h-8 w-8 shrink-0 rounded-full'
  const actionIconClass = isMasonry ? 'h-3.5 w-3.5' : 'h-4 w-4'

  const actionButtons = (
    <>
      {canRetryTranscription ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('transcript.retry')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                void handleRetryTranscription()
              }}
              size="icon"
              variant="ghost"
            >
              <RotateCw className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('transcript.retry')}</p>
          </TooltipContent>
        </Tooltip>
      ) : null}
      {canRetry ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('download.retry')}
              className={actionButtonClass}
              onClick={(e) => {
                e.stopPropagation()
                void handleRetryDownload()
              }}
              size="icon"
              variant="ghost"
            >
              <RotateCw className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('download.retry')}</p>
          </TooltipContent>
        </Tooltip>
      ) : null}
      {canPlayMedia && !(isMasonry && actionsAlwaysVisible) ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('transcript.player.play')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                handlePlayNow()
              }}
              size="icon"
              variant="ghost"
            >
              <Play className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('transcript.player.play')}</p>
          </TooltipContent>
        </Tooltip>
      ) : null}
      {isCompletedStatus && pipeline?.category === 'media' && showOpenFolderAction ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('history.openFolder')}
              className={cn(
                actionButtonClass,
                !isMasonry &&
                  'opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100'
              )}
              onClick={(event) => {
                event.stopPropagation()
                void handleOpenFolder()
              }}
              size="icon"
              variant="ghost"
            >
              <FolderOpen className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('history.openFolder')}</TooltipContent>
        </Tooltip>
      ) : null}
      {canPauseDownload && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('download.pause')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                void handlePause()
              }}
              size="icon"
              variant="ghost"
            >
              <Pause className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('download.pause')}</TooltipContent>
        </Tooltip>
      )}
      {canResumeDownload && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('download.resume')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                void handleResume()
              }}
              size="icon"
              variant="ghost"
            >
              <Play className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('download.resume')}</TooltipContent>
        </Tooltip>
      )}
      {pipeline?.cancelTarget && (pipeline.cancelTarget !== 'download' || !isHistory) ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={cancelLabel}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                void handleStopPipeline()
              }}
              size="icon"
              variant="ghost"
            >
              <X className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{cancelLabel}</TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={t('history.moreActions')}
            className={actionButtonClass}
            onClick={openContextMenuFromClick}
            size="icon"
            variant="ghost"
          >
            <MoreHorizontal className={actionIconClass} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <p>{t('history.moreActions')}</p>
        </TooltipContent>
      </Tooltip>
    </>
  )

  const masonryActionButtons = (
    <>
      {actionsAlwaysVisible ? (
        <>
          {canPauseDownload && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={t('download.pause')}
                  className={actionButtonClass}
                  onClick={(event) => {
                    event.stopPropagation()
                    void handlePause()
                  }}
                  size="icon"
                  variant="ghost"
                >
                  <Pause className={actionIconClass} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('download.pause')}</TooltipContent>
            </Tooltip>
          )}
          {canResumeDownload && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={t('download.resume')}
                  className={actionButtonClass}
                  onClick={(event) => {
                    event.stopPropagation()
                    void handleResume()
                  }}
                  size="icon"
                  variant="ghost"
                >
                  <Play className={actionIconClass} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('download.resume')}</TooltipContent>
            </Tooltip>
          )}
          {pipeline?.cancelTarget && (pipeline.cancelTarget !== 'download' || !isHistory) ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label={cancelLabel}
                  className={actionButtonClass}
                  onClick={(event) => {
                    event.stopPropagation()
                    void handleStopPipeline()
                  }}
                  size="icon"
                  variant="ghost"
                >
                  <X className={actionIconClass} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{cancelLabel}</TooltipContent>
            </Tooltip>
          ) : null}
        </>
      ) : canRetry ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('download.retry')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                void handleRetryDownload()
              }}
              size="icon"
              variant="ghost"
            >
              <RotateCw className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('download.retry')}</p>
          </TooltipContent>
        </Tooltip>
      ) : canRetryTranscription ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('transcript.retry')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                void handleRetryTranscription()
              }}
              size="icon"
              variant="ghost"
            >
              <RotateCw className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('transcript.retry')}</p>
          </TooltipContent>
        </Tooltip>
      ) : canPlayMedia ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={t('transcript.player.play')}
              className={actionButtonClass}
              onClick={(event) => {
                event.stopPropagation()
                handlePlayNow()
              }}
              size="icon"
              variant="ghost"
            >
              <Play className={actionIconClass} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('transcript.player.play')}</p>
          </TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={t('history.moreActions')}
            className={actionButtonClass}
            onClick={openContextMenuFromClick}
            size="icon"
            variant="ghost"
          >
            <MoreHorizontal className={actionIconClass} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          <p>{t('history.moreActions')}</p>
        </TooltipContent>
      </Tooltip>
    </>
  )

  const progressBar =
    progress || showLegacyProgress ? (
      progress?.mode === 'indeterminate' ? (
        <>
          <progress aria-label={t('agentChat.ui.progress')} className="sr-only" />
          <div
            aria-hidden
            className="h-1 w-full animate-[shimmer_1.6s_linear_infinite] bg-linear-to-r bg-size-[200%_100%] from-primary/20 via-primary to-primary/20 motion-reduce:animate-none"
          />
        </>
      ) : (
        <Progress
          aria-label={t('agentChat.ui.progress')}
          className="h-1 w-full"
          value={progress?.percent ?? progressInfo?.percent}
        />
      )
    ) : null

  const progressAndNotices = (
    <>
      {progressBar ? (
        <div className="mt-1.5 w-full overflow-hidden rounded-full bg-background/60">
          {progressBar}
        </div>
      ) : null}

      {/* Format-fallback hint: shown on completed rows when yt-dlp's
          resolved format id does not contain the user-picked id (e.g.
          user picked Bilibili 4K but only 1080p actually streamed). */}
      {download.status === 'completed' && didFallbackFromPick(download) && (
        <div className="flex flex-col gap-0.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5">
          <span className="font-medium text-amber-600 text-xs dark:text-amber-400">
            {t('download.formatFallbackTitle')}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {t('download.formatFallbackHint', {
              resolved: download.resolvedFormatId
            })}
          </span>
        </div>
      )}

      {/* Error message */}
      {download.status === 'error' && (
        <div className="flex flex-col gap-1.5">
          {displayErrorMessage ? (
            <p className="line-clamp-2 w-full overflow-hidden text-destructive text-xs">
              {displayErrorMessage}
            </p>
          ) : null}
          {cookieFailureKind ? (
            <div className="pointer-events-auto">
              <Button
                className="h-7 px-2 text-[11px]"
                onClick={(event) => {
                  event.stopPropagation()
                  setCookieSetupRequest({
                    downloadId: download.id,
                    failureKind: cookieFailureKind
                  })
                }}
                size="sm"
              >
                {t('download.cookiesSetupAction')}
              </Button>
            </div>
          ) : null}
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
            <DownloadTroubleshootButton taskId={download.id} />
            {canShowSheet && (
              <Button
                className="h-6 px-1.5 text-[10px]"
                onClick={(event) => {
                  event.stopPropagation()
                  openLogsSheet()
                }}
                size="sm"
                variant="outline"
              >
                {t('download.viewLogs')}
              </Button>
            )}
            <FeedbackLinkButtons
              appInfo={appInfo}
              buttonClassName="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3"
              buttonSize="sm"
              buttonVariant="outline"
              error={download.error}
              iconClassName="h-3 w-3"
              includeAppInfo
              issueTitle={DOWNLOAD_FEEDBACK_ISSUE_TITLE}
              onLinkClick={(event) => event.stopPropagation()}
              showGroupSeparator
              sourceUrl={download.url}
              stage="download"
              task={download}
              wrapperClassName="flex flex-wrap items-center gap-1.5"
              ytDlpCommand={download.ytDlpCommand}
              ytDlpLog={logContent}
            />
          </div>
        </div>
      )}
    </>
  )

  return (
    <ContextMenu onOpenChange={setIsContextMenuOpen}>
      <ContextMenuTrigger asChild disabled={compact}>
        {/* biome-ignore lint/a11y/useSemanticElements: composite row contains independent buttons and selection controls */}
        <div
          aria-current={isNowPlaying ? 'true' : undefined}
          aria-label={download.title}
          aria-pressed={selectionEnabled ? isSelected : undefined}
          className={cn(
            'group relative cursor-pointer text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
            isMasonry
              ? 'flex w-full flex-col rounded-xl focus-visible:outline-offset-2'
              : cn(
                  'overflow-hidden rounded-xl focus-visible:-outline-offset-2',
                  compact ? 'w-full max-w-full px-3 py-3 hover:bg-accent/50' : 'mx-3 px-3 py-2',
                  isSelectedHistory || isContextMenuOpen
                    ? 'bg-primary/10'
                    : !compact && 'hover:bg-muted/40'
                )
          )}
          data-download-id={download.id}
          data-download-layout={isMasonry ? 'masonry' : 'list'}
          data-download-selectable={selectionEnabled ? 'true' : undefined}
          data-now-playing={isNowPlaying ? 'true' : undefined}
          onClick={(event) => {
            if (
              !(event.target instanceof Node && event.currentTarget.contains(event.target)) ||
              isListIgnoreTarget(event.target)
            ) {
              return
            }
            event.currentTarget.focus({ preventScroll: true })
            if (selectionEnabled && (event.metaKey || event.ctrlKey || event.shiftKey)) {
              onToggleSelect?.(download.id, {
                range: event.shiftKey,
                toggle: event.metaKey || event.ctrlKey
              })
            } else {
              handleOpenTranscript()
            }
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) {
              return
            }
            if (event.key === 'Enter' || (!selectionEnabled && event.key === ' ')) {
              event.preventDefault()
              handleOpenTranscript()
            }
          }}
          role="button"
          tabIndex={selectionEnabled && !isTabStop ? -1 : 0}
        >
          {isMasonry ? (
            <>
              {/* Masonry Cover */}
              <div
                className={cn(
                  'relative z-20 w-full overflow-hidden rounded-xl bg-muted/50 transition-shadow',
                  isSelectedHistory || isContextMenuOpen
                    ? 'ring-2 ring-primary ring-offset-2 ring-offset-background'
                    : 'ring-1 ring-black/[0.06] ring-inset dark:ring-white/[0.08]'
                )}
                data-download-transfer-cover=""
                ref={coverRef}
                style={coverReady ? undefined : { aspectRatio: `${coverAspectRatio}` }}
              >
                {selectionCheckbox}
                <div
                  className={cn(
                    'pointer-events-auto absolute top-2 right-2 z-30 flex items-center gap-0.5 rounded-full bg-black/55 p-0.5 text-white backdrop-blur-sm transition-opacity',
                    actionsAlwaysVisible || isContextMenuOpen
                      ? 'opacity-100'
                      : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
                  )}
                  data-marquee-ignore=""
                >
                  {masonryActionButtons}
                </div>
                <RemoteImage
                  alt={download.title}
                  className={coverReady ? 'w-full' : 'h-full w-full'}
                  fallbackIcon={fallbackCoverIcon}
                  fit="natural"
                  imgClassName="motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.02]"
                  onError={handleCoverError}
                  onNaturalSize={handleCoverNaturalSize}
                  src={download.thumbnail}
                />
                {durationLabel && !isNowPlaying && !progressBar ? (
                  <span className="pointer-events-none absolute right-2 bottom-2 z-20 rounded-md bg-black/65 px-1.5 py-0.5 font-medium text-[11px] text-white tabular-nums backdrop-blur-xs">
                    {durationLabel}
                  </span>
                ) : null}
                {progressBar ? (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-1 bg-black/35">
                    {progressBar}
                  </div>
                ) : null}
                {nowPlayingOverlay}
              </div>

              {/* Masonry Caption */}
              <div className="mt-2 flex min-w-0 flex-col gap-1 px-0.5">
                <p
                  className={cn(
                    'line-clamp-2 min-w-0 font-medium text-[13px] text-foreground leading-[1.35]',
                    isNowPlaying && 'text-primary'
                  )}
                  title={download.title}
                >
                  {download.title}
                </p>
                <div
                  className="flex h-5 min-w-0 items-center justify-between gap-2 text-[12px] text-muted-foreground leading-none"
                  data-testid="download-item-meta"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      aria-label={platformLabel}
                      className="inline-flex size-3.5 shrink-0 items-center justify-center"
                      role="img"
                      title={platformLabel}
                    >
                      <DownloadPlatformIcon
                        className="block size-3.5 rounded-[3px]"
                        domain={platform.domain}
                      />
                    </span>
                    {pipeline?.stageLabel ? (
                      <>
                        <span
                          className="truncate font-medium text-foreground"
                          title={pipeline.stageLabel}
                        >
                          {pipeline.stageLabel}
                        </span>
                        {progress?.mode === 'determinate' ? (
                          <span className="shrink-0 tabular-nums">{progress.percent}%</span>
                        ) : null}
                      </>
                    ) : pipeline?.failureLabel ? (
                      <span className="truncate text-destructive">{pipeline.failureLabel}</span>
                    ) : transformSummary ? (
                      <span className="truncate" title={transformSummary}>
                        {transformSummary}
                      </span>
                    ) : download.status !== 'completed' && statusText ? (
                      <span className="truncate">{statusText}</span>
                    ) : timestamp ? (
                      <span className="truncate tabular-nums">{formatDateShort(timestamp)}</span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {download.status === 'error' ? (
                      cookieFailureKind ? (
                        <button
                          className="pointer-events-auto cursor-pointer font-medium text-[11px] text-primary hover:underline"
                          onClick={(event) => {
                            event.stopPropagation()
                            setCookieSetupRequest({
                              downloadId: download.id,
                              failureKind: cookieFailureKind
                            })
                          }}
                          type="button"
                        >
                          {t('download.cookiesSetupAction')}
                        </button>
                      ) : canShowSheet ? (
                        <button
                          className="pointer-events-auto cursor-pointer text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                          onClick={(event) => {
                            event.stopPropagation()
                            openLogsSheet()
                          }}
                          type="button"
                        >
                          {t('download.viewLogs')}
                        </button>
                      ) : null
                    ) : (
                      <>
                        {agentTasks?.length ? (
                          <AgentTaskIndicator aiSnapshot={agentTaskAiSnapshot} tasks={agentTasks} />
                        ) : null}
                        {contents.parts.length > 0 ? (
                          <DownloadContentStack notes={contents.notes} parts={contents.parts} />
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
                {download.status === 'error' && displayErrorMessage ? (
                  <p className="line-clamp-1 text-[11px] text-destructive/80 leading-snug">
                    {displayErrorMessage}
                  </p>
                ) : null}
              </div>
            </>
          ) : (
            <div className="flex w-full items-start gap-3">
              {/* Thumbnail */}
              <div
                className="relative z-20 aspect-video h-14 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-background/60"
                data-download-transfer-cover=""
                ref={coverRef}
              >
                {selectionCheckbox}
                <RemoteImage
                  alt={download.title}
                  className="h-full w-full object-cover"
                  fallbackIcon={fallbackCoverIcon}
                  src={download.thumbnail}
                />
                {nowPlayingOverlay}
              </div>

              {/* Content */}
              <div className="min-w-0 flex-1 overflow-hidden">
                <div className="flex min-h-14 items-center gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        aria-label={platformLabel}
                        className="inline-flex size-4 shrink-0 items-center justify-center"
                        role="img"
                        title={platformLabel}
                      >
                        <DownloadPlatformIcon className="block size-4" domain={platform.domain} />
                      </span>
                      <p
                        className={`min-w-0 truncate font-medium text-sm ${isNowPlaying ? 'text-primary' : ''}`}
                      >
                        {download.title}
                      </p>
                    </div>
                    <DownloadItemMeta
                      items={metaItems}
                      leading={
                        contents.parts.length > 0 ? (
                          <DownloadContentStack notes={contents.notes} parts={contents.parts} />
                        ) : undefined
                      }
                    />
                  </div>
                  <div
                    className={
                      compact
                        ? 'hidden'
                        : 'pointer-events-auto relative z-20 flex shrink-0 items-center justify-end gap-0.5 text-muted-foreground'
                    }
                  >
                    {actionButtons}
                  </div>
                </div>
                {progressAndNotices}
              </div>
            </div>
          )}

          {canShowSheet && (
            <Sheet onOpenChange={setSheetOpen} open={sheetOpen}>
              <SheetContent
                className="flex h-full min-h-0 w-full flex-col p-0 sm:max-w-lg"
                side="right"
              >
                <div className="flex h-full min-h-0 flex-col overflow-hidden">
                  <SheetHeader className="shrink-0 border-b px-6 pt-6 pb-4">
                    <SheetTitle className="line-clamp-2">{download.title}</SheetTitle>
                    <SheetDescription>{t('download.logsTab')}</SheetDescription>
                  </SheetHeader>
                  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-6 py-4">
                    <DownloadLogs
                      isLive={isInProgressStatus}
                      logAutoScroll={logAutoScroll}
                      logContainerRef={logContainerRef}
                      logContent={logContent}
                      onLogScroll={handleLogScroll}
                      ytDlpCommand={download.ytDlpCommand}
                    />
                  </div>
                </div>
              </SheetContent>
            </Sheet>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {isSelected && selectionContextMenu ? (
          selectionContextMenu
        ) : (
          <DownloadRecordContextMenuItems
            canCopyLink={canCopyLink}
            canCopyToClipboard={canCopyToClipboard()}
            canDeleteFile={canDeleteFile}
            canDeleteRecord={!isInProgressStatus}
            canOpenFile={canOpenFile}
            canPauseDownload={canPauseDownload}
            canResumeDownload={canResumeDownload}
            canRetry={canRetry}
            canShowOpenFolder={showOpenFolderAction}
            isInProgressStatus={isInProgressStatus}
            onAddToPlaylist={handleAddToPlaylist}
            onCancel={() => {
              void handleCancel()
            }}
            onCopyLink={() => {
              void handleCopyLink()
            }}
            onCopyToClipboard={() => {
              void handleCopyToClipboard()
            }}
            onDeleteFile={() => {
              void handleDeleteFile()
            }}
            onDeleteRecord={() => {
              void handleDeleteRecord()
            }}
            onOpenFile={() => {
              void handleOpenFile()
            }}
            onOpenFolder={() => {
              void handleOpenFolder()
            }}
            onPause={() => {
              void handlePause()
            }}
            onResume={() => {
              void handleResume()
            }}
            onRetry={() => {
              void handleRetryDownload()
            }}
            onTranscriptRetry={() => {
              void handleRetryTranscription()
            }}
            showTranscriptRetry={canRetryTranscription}
          />
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * One metadata line, with dots between the parts that are present.
 *
 * @param items Metadata fragments to join.
 * @param leading Fixed-width part shown first, separated by the same dot.
 */
function DownloadItemMeta({
  items,
  leading
}: {
  items: { key: string; node: ReactNode }[]
  leading?: ReactNode
}) {
  if (items.length === 0 && !leading) {
    return null
  }
  return (
    <div
      className="flex h-5 min-w-0 items-center overflow-hidden text-[12px] text-muted-foreground leading-none [&_img]:block [&_svg]:block"
      data-testid="download-item-meta"
    >
      {leading}
      {items.map((item, index) => (
        <span className="inline-flex h-4 min-w-0 items-center" key={item.key}>
          {index > 0 || leading ? (
            <span
              aria-hidden="true"
              className="mx-1.5 shrink-0 text-muted-foreground/40 leading-none"
            >
              ·
            </span>
          ) : null}
          <span className="inline-flex h-4 min-w-0 items-center truncate">{item.node}</span>
        </span>
      ))}
    </div>
  )
}

/** Label task provenance and link to the exact conversation that admitted it. */
function TaskOriginBadge({ origin, agentConversation }: Partial<TaskCreationMetadata>) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  if (origin === 'subscription') {
    return (
      <span className="text-muted-foreground text-xs">{t('download.createdBySubscription')}</span>
    )
  }
  if (origin !== 'agent') {
    return null
  }
  const className =
    'pointer-events-auto relative z-20 inline-flex rounded-sm text-muted-foreground text-xs'
  return agentConversation ? (
    <button
      aria-label={t('download.openSourceConversation')}
      className={`${className} hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      data-task-origin="agent"
      onClick={(event) => {
        event.stopPropagation()
        void navigate({
          to: '/downloads/$downloadId/transcript',
          params: { downloadId: agentConversation.downloadId },
          search: { tab: agentConversation.promptId, thread: agentConversation.threadId }
        })
      }}
      title={t('download.openSourceConversation')}
      type="button"
    >
      {t('download.createdByAgent')}
    </button>
  ) : (
    <span className={className}>{t('download.createdByAgent')}</span>
  )
}
