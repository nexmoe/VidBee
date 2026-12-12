import { DownloadTroubleshootButton } from '@renderer/components/download/DownloadTroubleshootButton'
import { canRetryDownload } from '@renderer/components/download/download-item-utils'
import { Button } from '@renderer/components/ui/button'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger
} from '@renderer/components/ui/sheet'
import { getDownloadErrorGuidance } from '@renderer/lib/download-error-guidance'
import { ipcServices } from '@renderer/lib/ipc'
import { cookieSetupRequestAtom } from '@renderer/store/cookie-setup'
import { downloadLivePatchesAtom } from '@renderer/store/download-live-patch'
import type { DownloadRecord } from '@renderer/store/downloads'
import type { TaskProgressStage } from '@shared/types'
import { getCookieSetupFailureKind } from '@vidbee/downloader-core/cookie-setup'
import { DownloadLogs } from '@vidbee/ui/components/ui/download-logs'
import { DownloadPlatformIcon } from '@vidbee/ui/components/ui/download-platform-icon'
import {
  LOCAL_DOWNLOAD_PLATFORM_KEY,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import { useAtomValue, useSetAtom } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { AlertCircle, FileText } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  isRemoteHttpUrl,
  type TranscriptInfoFields,
  TranscriptInfoPane
} from './TranscriptInfoPane'

const STAGE_LABELS: Readonly<Partial<Record<string, string>>> = {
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

const STATUS_LABELS = {
  pending: 'download.taskQueue.stages.queued',
  downloading: 'download.taskQueue.stages.downloading',
  processing: 'download.processing',
  completed: 'download.completed',
  error: 'download.error',
  cancelled: 'download.cancelled'
} satisfies Record<DownloadRecord['status'], string>

type TaskAction = 'pause' | 'resume' | 'cancel' | 'retry'

/** Subscribe to progress and logs for just the task currently on screen. */
function useTaskLivePatch(downloadId: string) {
  const patchAtom = useMemo(
    () => selectAtom(downloadLivePatchesAtom, (patches) => patches.get(downloadId)),
    [downloadId]
  )
  return useAtomValue(patchAtom)
}

/** Update retry time only while the task is waiting for its next attempt. */
function useRetrySeconds(retryAt?: number | null): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (retryAt == null) {
      return
    }
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [retryAt])

  return retryAt == null ? 0 : Math.max(0, Math.ceil((retryAt - now) / 1000))
}

interface TaskDetailLogsProps {
  download: DownloadRecord
  presentation: 'inline' | 'sheet'
}

/** Read saved diagnostics for one terminal task and show live logs while it runs. */
export function TaskDetailLogs({ download, presentation }: TaskDetailLogsProps) {
  const { t } = useTranslation()
  const patch = useTaskLivePatch(download.id)
  const isTerminal = download.status === 'completed' || canRetryDownload(download.status)
  const [savedLog, setSavedLog] = useState('')
  const [open, setOpen] = useState(false)
  const [autoScroll, setAutoScroll] = useState(true)
  const logRef = useRef<HTMLDivElement>(null)
  const logContent = patch?.ytDlpLog || download.ytDlpLog || (isTerminal ? savedLog : '')
  const hasLogs = Boolean(logContent.trim() || download.ytDlpCommand?.trim())

  useEffect(() => {
    setSavedLog('')
    if (!isTerminal || download.ytDlpLog?.trim()) {
      return
    }
    let active = true
    void ipcServices.history
      .getHistoryById(download.id)
      .then((item) => {
        if (active) {
          setSavedLog(item?.ytDlpLog ?? '')
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [download.id, download.ytDlpLog, isTerminal])

  useEffect(() => {
    const container = logRef.current
    if (open && autoScroll && logContent && container) {
      container.scrollTop = container.scrollHeight
    }
  }, [autoScroll, logContent, open])

  const logs = hasLogs ? (
    <DownloadLogs
      isLive={!isTerminal}
      logAutoScroll={autoScroll}
      logContainerRef={logRef}
      logContent={logContent}
      onLogScroll={(event) => {
        const { clientHeight, scrollHeight, scrollTop } = event.currentTarget
        setAutoScroll(scrollHeight - clientHeight - scrollTop < 24)
      }}
      ytDlpCommand={download.ytDlpCommand}
    />
  ) : (
    <p className="text-muted-foreground text-sm">{t('download.detail.noLogsYet')}</p>
  )

  if (presentation === 'inline') {
    return (
      <details
        className="rounded-lg border bg-card p-4"
        onToggle={(event) => {
          setOpen(event.currentTarget.open)
          setAutoScroll(true)
        }}
      >
        <summary className="cursor-pointer font-semibold text-sm">
          {t('download.detail.taskLogsTitle')}
        </summary>
        {open ? <div className="mt-3 flex max-h-80 min-w-0 flex-col gap-3">{logs}</div> : null}
      </details>
    )
  }

  if (!hasLogs) {
    return null
  }

  return (
    <Sheet
      onOpenChange={(next) => {
        setOpen(next)
        setAutoScroll(true)
      }}
      open={open}
    >
      <SheetTrigger asChild>
        <Button size="sm" variant="outline">
          <FileText aria-hidden />
          {t('download.viewLogs')}
        </Button>
      </SheetTrigger>
      <SheetContent className="flex flex-col sm:max-w-xl" side="right">
        <SheetHeader>
          <SheetTitle>{t('download.detail.taskLogsTitle')}</SheetTitle>
          <SheetDescription>{download.title}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">{logs}</div>
      </SheetContent>
    </Sheet>
  )
}

interface TaskStatusDetailViewProps {
  download: DownloadRecord
  info: TranscriptInfoFields
  thumbnail: string | null
}

/** Show a task's current execution state, controls and diagnostics. */
export function TaskStatusDetailView({ download, info, thumbnail }: TaskStatusDetailViewProps) {
  const { t } = useTranslation()
  const patch = useTaskLivePatch(download.id)
  const [actionPending, setActionPending] = useState(false)
  const { id, status, subStatus, taskKind } = download
  const isPaused = subStatus === 'paused'
  const isRetryScheduled = subStatus === 'retry-scheduled'
  const retrySeconds = useRetrySeconds(isRetryScheduled ? download.nextRetryAt : null)
  const isExecuting = status === 'downloading' || status === 'processing'
  const isActive = isExecuting || status === 'pending'
  const progress = patch?.progress ?? download.progress
  const speed = progress?.currentSpeed || patch?.speed || download.speed
  const stage = progress?.stage ? STAGE_LABELS[progress.stage] : undefined
  let stageLabel = t(STATUS_LABELS[status])
  if (isPaused) {
    stageLabel = t('download.taskQueue.stages.paused')
  } else if (isRetryScheduled && download.nextRetryAt != null) {
    stageLabel = t('download.taskQueue.stages.retryingIn', { seconds: retrySeconds })
  } else if (stage && isActive) {
    stageLabel = t(`download.taskQueue.stages.${stage}`)
  }
  if (isActive && !isPaused && !isRetryScheduled && progress?.stepIndex && progress.stepTotal) {
    stageLabel = t('download.taskQueue.stepProgress', {
      current: progress.stepIndex,
      total: progress.stepTotal,
      label: stageLabel
    })
  }

  const platform = resolveDownloadPlatform(download.url)
  const showRetry =
    canRetryDownload(status) &&
    (taskKind === 'conversion' || platform.key !== LOCAL_DOWNLOAD_PLATFORM_KEY)
  const determinate = progress && !progress.indeterminate && Number.isFinite(progress.percent)
  const showProgress = isExecuting && !isPaused
  const percent = determinate ? Math.min(100, Math.max(0, progress.percent)) : undefined

  /** Dispatch one queue action and wait for its IPC result before accepting another click. */
  const runAction = async (action: TaskAction) => {
    const service = ipcServices.download
    const operation = {
      pause: service.pauseDownload,
      resume: service.resumeDownload,
      cancel: service.cancelDownload,
      retry: service.retryDownload
    }[action]
    setActionPending(true)
    try {
      if (!(await operation(id))) {
        toast.error(t('error.unknownError'))
      }
    } catch {
      toast.error(t('error.unknownError'))
    } finally {
      setActionPending(false)
    }
  }

  return (
    <>
      <section className="flex items-center gap-4 rounded-lg border bg-card p-4">
        {thumbnail ? (
          <RemoteImage
            alt=""
            className="aspect-video w-24 shrink-0 rounded-md object-cover sm:w-36"
            src={thumbnail}
          />
        ) : null}
        <div className="min-w-0 select-text space-y-1">
          <h2 className="flex items-center gap-2 break-words font-semibold">
            <DownloadPlatformIcon className="size-4 shrink-0" domain={platform.domain} />
            <span className="wrap-anywhere min-w-0">{download.title}</span>
          </h2>
          {isRemoteHttpUrl(download.url) ? (
            <a
              className="wrap-anywhere block text-muted-foreground text-sm hover:underline"
              href={download.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              {download.url}
            </a>
          ) : null}
        </div>
      </section>
      <section className="space-y-4 rounded-lg border bg-card p-4">
        <h2 className="font-semibold text-sm">{t('download.detail.taskStatusTitle')}</h2>
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span aria-live={isRetryScheduled ? 'off' : 'polite'}>{stageLabel}</span>
            {showProgress && percent !== undefined ? (
              <span className="text-muted-foreground tabular-nums">{Math.round(percent)}%</span>
            ) : null}
          </div>
          {showProgress ? (
            <progress
              aria-label={stageLabel}
              className="block h-2 w-full overflow-hidden rounded-full accent-primary"
              max={100}
              value={percent}
            />
          ) : null}
          {showProgress && (speed || progress?.eta) ? (
            <div className="flex flex-wrap gap-3 text-muted-foreground text-xs tabular-nums">
              {speed ? <span>{speed}</span> : null}
              {progress?.eta ? <span>{progress.eta}</span> : null}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {isPaused ? (
            <Button disabled={actionPending} onClick={() => void runAction('resume')} size="sm">
              {t('download.resume')}
            </Button>
          ) : null}
          {isExecuting && !isPaused && download.canPause !== false && taskKind !== 'conversion' ? (
            <Button
              disabled={actionPending}
              onClick={() => void runAction('pause')}
              size="sm"
              variant="outline"
            >
              {t('download.pause')}
            </Button>
          ) : null}
          {isActive ? (
            <Button
              disabled={actionPending}
              onClick={() => void runAction('cancel')}
              size="sm"
              variant="outline"
            >
              {t('download.cancel')}
            </Button>
          ) : null}
          {showRetry ? (
            <Button disabled={actionPending} onClick={() => void runAction('retry')} size="sm">
              {t('download.taskQueue.actions.retryStep')}
            </Button>
          ) : null}
        </div>
      </section>
      {status === 'error' ? <TaskFailure download={download} /> : null}
      {status === 'completed' ? (
        <p className="rounded-lg border bg-card p-4 text-muted-foreground text-sm">
          {taskKind === 'subtitles' && download.subtitleStatus === 'unavailable'
            ? t('transcript.listHint.subtitlesUnavailable')
            : t('download.detail.fileMissing')}
        </p>
      ) : null}
      <TaskDetailLogs download={download} presentation="inline" />
      <div className="overflow-hidden rounded-lg border bg-card">
        <TranscriptInfoPane {...info} />
      </div>
    </>
  )
}

/** Present the task failure alongside its available troubleshooting actions. */
function TaskFailure({ download }: { download: DownloadRecord }) {
  const { t } = useTranslation()
  const requestCookieSetup = useSetAtom(cookieSetupRequestAtom)
  const failureKind = getCookieSetupFailureKind(download.error)
  const guidance =
    getDownloadErrorGuidance(download.error) ?? download.error ?? t('notifications.downloadFailed')

  return (
    <section className="space-y-3 rounded-lg border border-destructive/30 bg-card p-4">
      <p className="wrap-anywhere flex items-start gap-2 text-destructive text-sm">
        <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
        {guidance}
      </p>
      <div className="flex flex-wrap gap-2">
        {failureKind ? (
          <Button
            onClick={() => requestCookieSetup({ downloadId: download.id, failureKind })}
            size="sm"
            variant="outline"
          >
            {t('download.cookiesSetupAction')}
          </Button>
        ) : null}
        <DownloadTroubleshootButton taskId={download.id} />
      </div>
    </section>
  )
}
