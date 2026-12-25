import { RemoteImage } from '@renderer/components/ui/remote-image'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Play,
  RotateCw
} from 'lucide-react'
import { Fragment, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useGroupNotices } from '../../hooks/use-download-notices'
import { useRowThumbnail } from '../../hooks/use-row-thumbnail'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { describeSourcePost, resolveMediaKind } from '../../lib/MediaKind.model'
import type { DownloadRecord } from '../../store/downloads'
import { Button } from '../ui/button'
import {
  playlistGroupRecordStatus,
  summarizePlaylistGroup
} from './PlaylistDownloadGroupPresentation.model'

/** Thumbnails shown in a post header before the "+N" counter. */
const POST_STRIP_LIMIT = 6

interface PostDownloadGroupProps {
  partyShortcut?: React.ReactNode
  expanded: boolean
  onRetryFailed?: (records: DownloadRecord[]) => void
  onToggle: (event: MouseEvent) => void
  records: DownloadRecord[]
  url: string
}

/** One square of the post's thumbnail strip. */
function PostThumbnail({ record }: { record: DownloadRecord }) {
  const picture = useRowThumbnail({
    collectionSummary: record.collectionSummary,
    existingFilePath: record.status === 'completed' ? (record.filePath ?? null) : null,
    fileCount: record.fileCount,
    outputDirectory: record.outputDirectory,
    thumbnail: record.thumbnail
  })
  return (
    <span className="relative block size-9 shrink-0 overflow-hidden rounded bg-muted">
      <RemoteImage
        alt=""
        className="h-full w-full object-cover"
        fallbackIcon={
          resolveMediaKind(record) === 'image' ? (
            <ImageIcon className="h-3.5 w-3.5" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )
        }
        onError={picture.onError}
        src={picture.src}
      />
      {record.status === 'error' ? (
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-destructive" />
      ) : null}
    </span>
  )
}

/**
 * Header for the items one source post saved, nested inside a profile or batch
 * group. Its member rows are separate virtual rows rendered below it.
 */
export function PostDownloadGroup({
  partyShortcut,
  expanded,
  onRetryFailed,
  onToggle,
  records,
  url
}: PostDownloadGroupProps) {
  const { t } = useTranslation()
  const summary = summarizePlaylistGroup({
    statuses: records.map(playlistGroupRecordStatus),
    totalCount: records.length
  })
  const post = describeSourcePost({ title: records[0]?.title, url })
  const title = post.postId ? t('playlist.postTitle', { id: post.postId }) : url
  const toggleLabel = expanded ? t('playlist.groupCollapse') : t('playlist.groupExpand')
  // The notices under the header above already retry the rest.
  const { uncovered } = useGroupNotices(records)
  const retryLabel = t('playlist.groupRetryFailed', { count: uncovered.length })
  const canOpen = isBrowserOpenableUrl(url)
  const counts: { key: string; label: string; failed?: boolean }[] = [
    { key: 'items', label: t('playlist.postItems', { count: summary.total }) },
    {
      key: 'completed',
      label: t('playlist.groupSummary', { completed: summary.completed, total: summary.total })
    }
  ]
  if (summary.active > 0) {
    counts.push({ key: 'active', label: t('playlist.groupActive', { count: summary.active }) })
  }
  if (summary.paused > 0) {
    counts.push({ key: 'paused', label: t('playlist.groupPaused', { count: summary.paused }) })
  }
  if (summary.failed > 0) {
    counts.push({
      failed: true,
      key: 'failed',
      label: t('playlist.groupErrors', { count: summary.failed })
    })
  }
  if (summary.cancelled > 0) {
    counts.push({
      key: 'cancelled',
      label: t('playlist.groupCancelled', { count: summary.cancelled })
    })
  }
  if (summary.other > 0) {
    counts.push({ key: 'other', label: t('playlist.groupOther', { count: summary.other }) })
  }

  const openInBrowser = async () => {
    try {
      if (!(await ipcServices.fs.openExternal(url))) {
        toast.error(t('notifications.openInBrowserFailed'))
      }
    } catch (error) {
      logger.error('Failed to open the post in the browser:', error)
      toast.error(t('notifications.openInBrowserFailed'))
    }
  }

  return (
    <div className="mr-6 ml-12 rounded-md border border-border/50 bg-muted/20" data-post-group="">
      <div className="flex items-center justify-between gap-2">
        <button
          aria-expanded={expanded}
          aria-label={`${toggleLabel}: ${title}`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1.5 px-3 text-left transition-colors hover:bg-muted/40 active:bg-muted/60"
          onClick={onToggle}
          title={toggleLabel}
          type="button"
        >
          <span className="flex shrink-0 items-center justify-center text-muted-foreground">
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-foreground text-xs">{title}</span>
            <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
              {counts.map((count, index) => (
                <Fragment key={count.key}>
                  {index > 0 ? <span className="text-muted-foreground/50">•</span> : null}
                  <span className={count.failed ? 'text-destructive' : undefined}>
                    {count.label}
                  </span>
                </Fragment>
              ))}
            </span>
          </span>
          <span aria-hidden="true" className="hidden shrink-0 items-center gap-1 sm:flex">
            {records.slice(0, POST_STRIP_LIMIT).map((record) => (
              <PostThumbnail key={record.id} record={record} />
            ))}
            {records.length > POST_STRIP_LIMIT ? (
              <span className="px-1 text-[11px] text-muted-foreground tabular-nums">
                +{records.length - POST_STRIP_LIMIT}
              </span>
            ) : null}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1 pr-2">
          {partyShortcut}
          {uncovered.length > 0 && onRetryFailed ? (
            <Button
              aria-label={retryLabel}
              className="h-6 gap-1 rounded-full px-2 text-xs"
              onClick={(event) => {
                event.stopPropagation()
                onRetryFailed([...uncovered])
              }}
              size="sm"
              title={retryLabel}
              type="button"
              variant="ghost"
            >
              <RotateCw className="h-3.5 w-3.5" />
              {retryLabel}
            </Button>
          ) : null}
          {canOpen ? (
            <Button
              aria-label={t('history.openSourceInBrowser')}
              className="h-6 w-6 rounded-full"
              onClick={(event) => {
                event.stopPropagation()
                void openInBrowser()
              }}
              size="icon"
              title={t('history.openSourceInBrowser')}
              type="button"
              variant="ghost"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
