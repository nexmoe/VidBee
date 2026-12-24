import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator
} from '@renderer/components/ui/context-menu'
import {
  LOCAL_DOWNLOAD_PLATFORM_KEY,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import * as Effect from 'effect/Effect'
import { useAtomValue, useSetAtom } from 'jotai'
import { Copy, ListPlus, RotateCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { PartyLinkItem } from '../../pages/parties/PartyLinkItem'
import { canLinkToParty } from '../../pages/parties/PartyShortcuts.model'
import { addDownloadAtom, type DownloadRecord } from '../../store/downloads'
import { transcriptMapAtom } from '../../store/transcripts'
import {
  runSelectionBulkRetry,
  runSelectionCopyLinks,
  selectionContextRemoteLinks,
  selectionContextRetryableDownloads,
  selectionContextRetryableTranscripts,
  selectionRemoteUrlPredicate
} from './DownloadSelectionContextMenuPresentation.model'

interface DownloadSelectionContextMenuItemsProps {
  records: DownloadRecord[]
  onAddToPlaylist: () => void
  onDelete: () => void
}

/** Apply history actions to the full selection, including unmounted virtual rows. */
export function DownloadSelectionContextMenuItems({
  records,
  onAddToPlaylist,
  onDelete
}: DownloadSelectionContextMenuItemsProps) {
  const { t } = useTranslation()
  const addDownload = useSetAtom(addDownloadAtom)
  const transcriptMap = useAtomValue(transcriptMapAtom)
  const isRemoteUrl = selectionRemoteUrlPredicate(
    resolveDownloadPlatform,
    LOCAL_DOWNLOAD_PLATFORM_KEY
  )
  const links = selectionContextRemoteLinks(records, isRemoteUrl)
  const retryableDownloads = selectionContextRetryableDownloads(records, isRemoteUrl)
  const retryableTranscripts = selectionContextRetryableTranscripts(records, transcriptMap)

  /** Copy selected source URLs in list order with one URL per line. */
  const handleCopyLinks = async (): Promise<void> => {
    await Effect.runPromise(
      runSelectionCopyLinks({
        links,
        clipboard:
          navigator.clipboard?.writeText === undefined
            ? undefined
            : {
                writeText: (text) =>
                  Effect.tryPromise({
                    try: () => navigator.clipboard.writeText(text),
                    catch: (error) => error
                  }).pipe(Effect.orDie)
              },
        t,
        toast: { error: (key) => toast.error(key), success: (key) => toast.success(key) },
        logError: (error) => logger.error('Failed to copy selected links:', error)
      })
    )
  }

  /** Retry eligible items serially and keep processing after an individual failure. */
  const handleRetry = async (kind: 'download' | 'transcript'): Promise<void> => {
    const targets = kind === 'download' ? retryableDownloads : retryableTranscripts
    await Effect.runPromise(
      runSelectionBulkRetry({
        kind,
        targets,
        retryDownload: (id) => {
          const record = { id }
          return Effect.tryPromise({
            try: () => ipcServices.download.retryDownload(record.id),
            catch: (error) => error
          }).pipe(Effect.orDie)
        },
        retryTranscript: (id) =>
          Effect.tryPromise({
            try: () => ipcServices.transcript.retry(id),
            catch: (error) => error
          }).pipe(Effect.orDie),
        addDownload: (record) =>
          addDownload({
            ...record,
            progress: record.progress ?? { percent: 0 },
            status: record.status ?? 'pending'
          } as DownloadRecord),
        t: (key) => t(key),
        toast: { info: (key) => toast.info(key), error: (key) => toast.error(key) },
        logError: (error, context) =>
          logger.error('Failed to retry selected item:', {
            downloadId: context.downloadId,
            kind: context.kind,
            error
          })
      })
    )
  }

  return (
    <>
      <ContextMenuLabel>{t('history.selectedCount', { count: records.length })}</ContextMenuLabel>
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onAddToPlaylist}>
        <ListPlus className="h-4 w-4" />
        {t('transcript.player.playlist.add')}
      </ContextMenuItem>
      <PartyLinkItem taskIds={records.filter(canLinkToParty).map((record) => record.id)} />
      <ContextMenuItem disabled={links.length === 0} onClick={() => void handleCopyLinks()}>
        <Copy className="h-4 w-4" />
        {t('history.copyUrl')}
      </ContextMenuItem>
      {retryableDownloads.length > 0 || retryableTranscripts.length > 0 ? (
        <ContextMenuSeparator />
      ) : null}
      {retryableDownloads.length > 0 ? (
        <ContextMenuItem onClick={() => void handleRetry('download')}>
          <RotateCw className="h-4 w-4" />
          {t('download.retry')}
        </ContextMenuItem>
      ) : null}
      {retryableTranscripts.length > 0 ? (
        <ContextMenuItem onClick={() => void handleRetry('transcript')}>
          <RotateCw className="h-4 w-4" />
          {t('transcript.retry')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem onClick={onDelete} variant="destructive">
        <Trash2 className="h-4 w-4" />
        {t('history.deleteSelected')}
      </ContextMenuItem>
    </>
  )
}
