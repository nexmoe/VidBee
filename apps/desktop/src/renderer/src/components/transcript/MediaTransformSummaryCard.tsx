import { formatBytes } from '@renderer/components/settings/asr-model-shared'
import { Button } from '@renderer/components/ui/button'
import type { DetailCapabilities } from '@renderer/lib/detail-capabilities'
import { formatClock } from '@renderer/lib/format-clock'
import { ipcServices } from '@renderer/lib/ipc'
import type { DownloadRecord } from '@renderer/store/downloads'
import type { MediaTransformSummary } from '@shared/types'
import { Captions, Copy, FolderOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { TaskDetailLogs } from './TaskStatusDetailView'

const OPERATION_LABELS = {
  'extract-audio': 'download.mediaReceipts.extractAudio',
  trim: 'download.mediaReceipts.trim',
  convert: 'download.mediaReceipts.convert',
  'compress-video': 'download.mediaReceipts.compressVideo'
} satisfies Record<MediaTransformSummary['operation'], string>

interface MediaTransformSummaryCardProps {
  capabilities: DetailCapabilities
  download: DownloadRecord | null
  loadingTranscript: boolean
  mediaPath: string
  onGenerateTranscript: () => void
}

/** Show the output's transform settings and actions for the resolved local file. */
export function MediaTransformSummaryCard({
  capabilities,
  download,
  loadingTranscript,
  mediaPath,
  onGenerateTranscript
}: MediaTransformSummaryCardProps) {
  const { t } = useTranslation()
  const summary = download?.mediaTransform
  const rows: { label: string; value: string }[] = []
  const sourceSize = summary?.sourceSizeBytes
  const outputSize = summary?.outputSizeBytes ?? download?.fileSize
  const outputFormat =
    summary?.outputFormat ??
    mediaPath
      .split(/[/\\]/)
      .at(-1)
      ?.match(/\.([^.]+)$/)?.[1]

  if (summary) {
    rows.push({
      label: t('download.detail.operation'),
      value: t(OPERATION_LABELS[summary.operation])
    })
  }
  if (outputSize != null) {
    const percent = sourceSize ? Math.round((1 - outputSize / sourceSize) * 100) : 0
    const size = formatBytes(outputSize)
    let value = size
    if (summary?.operation === 'compress-video' && sourceSize) {
      const before = formatBytes(sourceSize)
      value =
        percent > 0
          ? t('download.taskQueue.compressionRatio', { before, after: size, percent })
          : t('download.taskQueue.formatChange', { from: before, to: size })
    }
    rows.push({ label: t('download.detail.sizeComparison'), value })
  }
  if (outputFormat) {
    const to = outputFormat.toUpperCase()
    const from = summary?.sourceFormat?.toUpperCase()
    rows.push({
      label: t('download.detail.formatConversion'),
      value: from && from !== to ? t('download.taskQueue.formatChange', { from, to }) : to
    })
  }
  if (summary?.operation === 'trim') {
    const start = summary.startSeconds ?? 0
    const length = summary.durationSeconds ?? download?.duration
    rows.push({
      label: t('download.detail.clipRange'),
      value: t('download.taskQueue.trimRange', {
        start: formatClock(start),
        end: length == null ? '…' : formatClock(start + length)
      })
    })
  }
  if (summary?.targetSizeBytes !== undefined) {
    rows.push({
      label: t('download.detail.targetSize'),
      value: formatBytes(summary.targetSizeBytes)
    })
  }

  /** Open the exact file selected for playback in its containing folder. */
  const openFolder = async () => {
    try {
      if (await ipcServices.fs.openFileLocation(mediaPath)) {
        return
      }
    } catch {
      // The file may have been removed since the page was opened.
    }
    toast.error(t('notifications.openFolderFailed'))
  }

  /** Copy the output file and report success only after the OS accepts it. */
  const copyFile = async () => {
    try {
      if (await ipcServices.fs.copyFileToClipboard(mediaPath)) {
        toast.success(t('notifications.videoCopied'))
        return
      }
    } catch {
      // The platform clipboard may reject the file.
    }
    toast.error(t('notifications.copyFailed'))
  }

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <h2 className="font-semibold text-sm">{t('download.detail.mediaResultTitle')}</h2>
      {rows.length > 0 ? (
        <dl className="grid select-text grid-cols-2 gap-4">
          {rows.map(({ label, value }) => (
            <div className="min-w-0" key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="wrap-anywhere mt-1 text-sm tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <fieldset className="flex min-w-0 flex-wrap gap-2">
        <legend className="sr-only">{t('download.detail.fileActions')}</legend>
        <Button onClick={() => void openFolder()} size="sm" variant="outline">
          <FolderOpen aria-hidden />
          {t('history.openFolder')}
        </Button>
        <Button onClick={() => void copyFile()} size="sm" variant="outline">
          <Copy aria-hidden />
          {t('history.copyToClipboard')}
        </Button>
        {download ? <TaskDetailLogs download={download} presentation="sheet" /> : null}
        {capabilities.canTranscribeOnDemand ? (
          <Button
            disabled={loadingTranscript}
            onClick={onGenerateTranscript}
            size="sm"
            variant="outline"
          >
            <Captions aria-hidden />
            {t('download.detail.transcribeOnDemand')}
          </Button>
        ) : null}
      </fieldset>
      {capabilities.hasAudioTrack ? null : (
        <p className="text-muted-foreground text-xs">{t('download.detail.noAudioTrackHint')}</p>
      )}
    </section>
  )
}
