import { DownloadPlatformIcon } from '@vidbee/ui/components/ui/download-platform-icon'
import { useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { ChevronDown, ChevronRight, Play, RotateCw, Trash2 } from 'lucide-react'
import { Fragment, type MouseEvent, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useGroupNotices, useResumeNotices } from '../../hooks/use-download-notices'
import { downloadLivePatchesAtom } from '../../store/download-live-patch'
import type { DownloadRecord } from '../../store/downloads'
import { Button } from '../ui/button'
import { Progress } from '../ui/progress'
import {
  aggregatePlaylistGroupPercent,
  playlistGroupRecordIsActive,
  playlistGroupRecordStatus,
  summarizePlaylistGroup
} from './PlaylistDownloadGroupPresentation.model'

interface PlaylistDownloadGroupProps {
  partyShortcut?: React.ReactNode
  expanded: boolean
  groupId: string
  isPlaylist?: boolean
  onDeletePlaylist?: (playlistId: string, title: string, ids: string[]) => void
  onRetryFailed?: (records: DownloadRecord[]) => void
  onToggle: (event: MouseEvent) => void
  platformDomain?: string | null
  platformLabel?: string | null
  records: DownloadRecord[]
  title: string
  totalCount: number
}

/** @deprecated Import `aggregatePlaylistGroupPercent` from the presentation model. */
export const aggregatePercent = aggregatePlaylistGroupPercent

/**
 * Playlist header. Child rows are rendered by the virtual list, not inside this component.
 */
export function PlaylistDownloadGroup({
  partyShortcut,
  expanded,
  groupId,
  onDeletePlaylist,
  onRetryFailed,
  onToggle,
  platformDomain,
  platformLabel,
  records,
  title,
  totalCount,
  isPlaylist = true
}: PlaylistDownloadGroupProps) {
  const { t } = useTranslation()
  const { uncovered, waiting } = useGroupNotices(records)
  const resume = useResumeNotices()
  const percentAtom = useMemo(
    () =>
      selectAtom(downloadLivePatchesAtom, (patches) =>
        aggregatePlaylistGroupPercent(records, patches, totalCount)
      ),
    [records, totalCount]
  )
  const percent = useAtomValue(percentAtom)
  // Every member lands in exactly one bucket, so the header adds up to the total.
  const summary = summarizePlaylistGroup({
    statuses: records.map(playlistGroupRecordStatus),
    totalCount
  })
  const completedCount = summary.completed
  const errorCount = summary.failed
  const activeRecords = records.filter((record) =>
    playlistGroupRecordIsActive(playlistGroupRecordStatus(record))
  )
  const activeCount = summary.active
  const inProgressPhotos = activeRecords.filter((record) => record.mediaKind === 'photo').length
  const inProgressVideos = activeRecords.filter((record) => record.mediaKind === 'video').length
  const inProgressRecordings = activeRecords.filter(
    (record) => record.mediaKind === 'recording'
  ).length
  // The media breakdown only replaces the active count when it covers every active item.
  const activeByKind =
    inProgressPhotos + inProgressVideos + inProgressRecordings === activeCount
      ? [
          inProgressPhotos > 0
            ? t('playlist.groupInProgressPhotos', { count: inProgressPhotos })
            : null,
          inProgressVideos > 0
            ? t('playlist.groupInProgressVideos', { count: inProgressVideos })
            : null,
          inProgressRecordings > 0
            ? t('playlist.groupInProgressRecordings', { count: inProgressRecordings })
            : null
        ]
          .filter(Boolean)
          .join(', ')
      : ''
  const remainderLabels = [
    summary.cancelled > 0 ? t('playlist.groupCancelled', { count: summary.cancelled }) : null,
    summary.notStarted > 0 ? t('playlist.groupNotStarted', { count: summary.notStarted }) : null,
    summary.other > 0 ? t('playlist.groupOther', { count: summary.other }) : null
  ].filter((label): label is string => label !== null)
  const displayTitle = title || t('playlist.untitled')
  const historyRecords = records.filter((record) => record.entryType === 'history')
  const canDeletePlaylist = historyRecords.length > 0 && Boolean(onDeletePlaylist)
  const toggleLabel = expanded ? t('playlist.groupCollapse') : t('playlist.groupExpand')

  return (
    <div className="mx-6 rounded-md bg-muted/30">
      <div className="flex items-center justify-between gap-2">
        <button
          aria-expanded={expanded}
          aria-label={toggleLabel}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1.5 px-3 transition-colors hover:bg-muted/40 active:bg-muted/60"
          onClick={onToggle}
          title={toggleLabel}
          type="button"
        >
          <div className="flex shrink-0 items-center justify-center text-muted-foreground">
            {expanded ? <ChevronDown className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
          </div>
          <div className="min-w-0 flex-1 text-left">
            <div className="flex min-w-0 items-center gap-1.5">
              <p className="truncate font-medium text-foreground text-sm">{displayTitle}</p>
              {platformLabel && (
                <span className="flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 py-px text-[10px] text-muted-foreground">
                  <DownloadPlatformIcon className="size-3 rounded-[2px]" domain={platformDomain} />
                  {platformLabel}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span>
                {t(isPlaylist ? 'playlist.collapsedProgress' : 'playlist.groupSummary', {
                  completed: completedCount,
                  total: totalCount
                })}
              </span>
              {activeCount > 0 && (
                <>
                  <span className="text-muted-foreground/50">•</span>
                  <span>{activeByKind || t('playlist.groupActive', { count: activeCount })}</span>
                </>
              )}
              {summary.paused > 0 && (
                <>
                  <span className="text-muted-foreground/50">•</span>
                  <span className="text-amber-700 dark:text-amber-400">
                    {t('playlist.groupPaused', { count: summary.paused })}
                  </span>
                </>
              )}
              {errorCount > 0 && (
                <>
                  <span className="text-muted-foreground/50">•</span>
                  <span className="text-destructive">
                    {t('playlist.groupErrors', { count: errorCount })}
                  </span>
                </>
              )}
              {remainderLabels.map((label) => (
                <Fragment key={label}>
                  <span className="text-muted-foreground/50">•</span>
                  <span>{label}</span>
                </Fragment>
              ))}
            </div>
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-1 pr-3">
          {partyShortcut}
          {waiting.length > 0 && (
            <Button
              className="h-6 gap-1 rounded-full px-2 text-xs"
              onClick={(event) => {
                event.stopPropagation()
                void resume(waiting)
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              <Play className="h-3.5 w-3.5" />
              {t('download.resume')}
            </Button>
          )}
          {uncovered > 0 && onRetryFailed && (
            <Button
              aria-label={t('playlist.groupRetryFailed', { count: errorCount })}
              className="h-6 gap-1 rounded-full px-2 text-xs"
              onClick={(event) => {
                event.stopPropagation()
                onRetryFailed(records)
              }}
              size="sm"
              title={t('playlist.groupRetryFailed', { count: errorCount })}
              type="button"
              variant="ghost"
            >
              <RotateCw className="h-3.5 w-3.5" />
              {t('playlist.groupRetryFailed', { count: errorCount })}
            </Button>
          )}
          {canDeletePlaylist && (
            <Button
              aria-label={t('history.deletePlaylist')}
              className="h-6 w-6 rounded-full"
              onClick={(event) => {
                event.stopPropagation()
                onDeletePlaylist?.(
                  groupId,
                  displayTitle,
                  historyRecords.map((record) => record.id)
                )
              }}
              size="icon"
              title={t('history.deletePlaylist')}
              type="button"
              variant="ghost"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
      {!expanded && totalCount > 0 && <Progress className="h-0.5 w-full" value={percent} />}
    </div>
  )
}
