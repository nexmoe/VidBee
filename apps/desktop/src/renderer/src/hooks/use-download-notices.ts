import { useAtomValue } from 'jotai'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { type DownloadNotice, type GroupNotices, groupNotices } from '../lib/DownloadNotices.model'
import { logger } from '../lib/logger'
import { resumeDownloadGroups } from '../runtime/DownloadGroupsClient.entry'
import { failureIndexAtom, noticeDismissalsAtom } from '../store/download-notices'
import type { DownloadRecord } from '../store/downloads'

/** The notices for the rows under one group header. */
export const useGroupNotices = (records: DownloadRecord[]): GroupNotices<DownloadRecord> => {
  const index = useAtomValue(failureIndexAtom)
  const dismissed = useAtomValue(noticeDismissalsAtom)
  return useMemo(() => groupNotices({ dismissed, index, records }), [dismissed, index, records])
}

/** Continue the paused downloads of these notices and retry the ones that failed for the same reason. */
export const useResumeNotices = (): ((notices: readonly DownloadNotice[]) => Promise<void>) => {
  const { t } = useTranslation()
  return useCallback(
    async (notices) => {
      try {
        await Promise.all(
          notices.flatMap(({ cause, entries }) =>
            cause
              ? [
                  resumeDownloadGroups({
                    cause: cause.key,
                    groups: entries.map((entry) => entry.group)
                  })
                ]
              : []
          )
        )
      } catch (error) {
        logger.error('Failed to resume a download group:', error)
        toast.error(t('downloadNotice.resumeFailed'))
      }
    },
    [t]
  )
}
