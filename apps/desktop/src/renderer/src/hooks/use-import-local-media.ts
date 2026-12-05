import type { DownloadHistoryItem } from '@shared/types'
import { useNavigate } from '@tanstack/react-router'
import { useSetAtom } from 'jotai'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { addHistoryRecordAtom } from '../store/downloads'
import { loadTranscriptMapAtom } from '../store/transcripts'

interface ImportedLocalMedia {
  downloadId: string
  historyItem: DownloadHistoryItem
}

interface ImportLocalMediaResult {
  imported: ImportedLocalMedia[]
  rejected: Array<{ path: string; reason: string }>
}

/**
 * Apply a local-media import result to the download list, transcripts, and route.
 */
export const useImportLocalMedia = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const addHistoryRecord = useSetAtom(addHistoryRecordAtom)
  const loadTranscripts = useSetAtom(loadTranscriptMapAtom)

  const applyImportResult = useCallback(
    async (result: ImportLocalMediaResult, options?: { navigate?: boolean }) => {
      for (const item of result.imported) {
        addHistoryRecord(item.historyItem)
      }
      if (result.imported.length > 0) {
        await loadTranscripts()
        const firstId = result.imported[0]?.downloadId
        if (options?.navigate !== false && firstId) {
          await navigate({
            to: '/downloads/$downloadId/transcript',
            params: { downloadId: firstId }
          })
        }
        toast.success(
          result.imported.length === 1
            ? t('notifications.transcriptionStarted')
            : t('notifications.transcriptionStartedMany', { count: result.imported.length })
        )
      }
      if (result.rejected.length > 0 && result.imported.length === 0) {
        toast.error(t('notifications.unsupportedDrop'))
      }
    },
    [addHistoryRecord, loadTranscripts, navigate, t]
  )

  return { applyImportResult }
}
