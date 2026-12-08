import { cn } from '@renderer/lib/utils'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ListMarqueeBox } from '@vidbee/ui/components/ui/list-marquee-box'
import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type DownloadHistoryListProps,
  useDownloadListBehavior
} from '../../hooks/use-download-list-behavior'
import { downloadListGeometryRows, downloadListRowOffset } from '../../lib/download-list-geometry'
import type { DownloadListDisplayRow } from '../../lib/download-list-rows'
import { readDownloadListScrollMargin } from '../../lib/download-list-scroll-margin'
import { DownloadTaskTree } from './DownloadTaskTree'
import { PlaylistDownloadGroup } from './PlaylistDownloadGroup'

const TASK_ROW_ESTIMATE = 96
const PLAYLIST_ROW_ESTIMATE = 56
const VIRTUAL_OVERSCAN = 8

/**
 * Estimate a row before it has been measured.
 */
const estimateRowSize = (row: DownloadListDisplayRow | undefined): number => {
  if (row?.kind === 'section') {
    return 32
  }
  if (row?.kind === 'playlist') {
    return PLAYLIST_ROW_ESTIMATE
  }
  if (row && row.depth > 0) {
    return 72
  }
  return TASK_ROW_ESTIMATE
}

/** Label the pinned active tasks without making the heading part of selection. */
function ActiveTaskSection({ count }: { count: number }) {
  const { t, i18n } = useTranslation()
  return (
    <h2 className="flex h-8 items-center gap-1.5 px-6 pt-2 pb-1 font-medium text-muted-foreground text-xs">
      <span
        aria-hidden
        className="size-1.5 animate-pulse rounded-full bg-primary/65 motion-reduce:animate-none"
      />
      <span aria-hidden>
        {t('download.taskQueue.activeSection')} · {count.toLocaleString(i18n.language)}
      </span>
      <span className="sr-only">{t('download.taskQueue.activeCount', { count })}</span>
    </h2>
  )
}

/**
 * Virtual history list. Only the window around the viewport is mounted.
 */
export function DownloadHistoryVirtualList({
  expandPlaylist,
  isPlaylistExpanded,
  listRef,
  model,
  onContextMenuSelect,
  onDeletePlaylist,
  onSelectIds,
  onTogglePlaylist,
  onToggleSelect,
  prefixRef,
  selectedIds,
  selectionActive,
  selectionContextMenu,
  stickyHeaderRef,
  viewport
}: DownloadHistoryListProps<DownloadListDisplayRow>) {
  const [scrollMargin, setScrollMargin] = useState(0)
  const [scrollPaddingStart, setScrollPaddingStart] = useState(0)
  const { contextIds, matchingIds, rows } = model
  const recordRows = useMemo(() => rows.filter((row) => row.kind !== 'section'), [rows])

  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: (index) => estimateRowSize(rows[index]),
    getItemKey: (index) => rows[index]?.key ?? index,
    followOnAppend: false,
    getScrollElement: () => viewport,
    overscan: VIRTUAL_OVERSCAN,
    scrollMargin,
    scrollPaddingStart,
    useFlushSync: false
  })

  useLayoutEffect(() => {
    const list = listRef.current
    if (!(list && viewport)) {
      return
    }
    /** Keep scrollMargin and sticky offset aligned with content above the virtual rows. */
    const measure = () => {
      const next = Math.round(readDownloadListScrollMargin(list, viewport))
      setScrollMargin((current) => (current === next ? current : next))
      const nextStickyHeight = Math.round(
        stickyHeaderRef?.current?.getBoundingClientRect().height ?? 0
      )
      setScrollPaddingStart((current) =>
        current === nextStickyHeight ? current : nextStickyHeight
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(list)
    const prefix = prefixRef.current
    if (prefix) {
      observer.observe(prefix)
    }
    const stickyHeader = stickyHeaderRef?.current
    if (stickyHeader) {
      observer.observe(stickyHeader)
    }
    return () => observer.disconnect()
  }, [listRef, prefixRef, stickyHeaderRef, viewport])

  const geometryRows = useCallback(() => {
    const list = listRef.current
    if (!list) {
      return []
    }
    virtualizer.getTotalSize()
    const rect = list.getBoundingClientRect()
    // The virtualizer measures the section, while marquee geometry only accepts record rows.
    return downloadListGeometryRows({
      listRect: { left: rect.left, right: rect.right, top: rect.top },
      matchingIds,
      measurements: virtualizer.measurementsCache.slice(rows.length - recordRows.length),
      rows: recordRows,
      scrollMargin
    })
  }, [listRef, matchingIds, recordRows, rows.length, scrollMargin, virtualizer])

  const virtualRows = virtualizer.getVirtualItems()
  const mountedRowIds = virtualRows.flatMap(({ index }) => {
    const row = rows[index]
    return row?.kind === 'task' ? [row.record.id] : []
  })

  const { containerProps, marquee, tabStopId } = useDownloadListBehavior({
    expandPlaylist,
    geometryRows,
    isPlaylistExpanded,
    listRef,
    model,
    mountedRowIds,
    onContextMenuSelect,
    onSelectIds,
    onToggleSelect,
    resolveNextId: ({ currentIndex, key, navigationIds }) => {
      switch (key) {
        case 'ArrowDown':
          return navigationIds[Math.min(currentIndex + 1, navigationIds.length - 1)] ?? null
        case 'ArrowUp':
          return navigationIds[Math.max(currentIndex - 1, 0)] ?? null
        case 'Home':
          return navigationIds[0] ?? null
        case 'End':
          return navigationIds.at(-1) ?? null
        default:
          return null
      }
    },
    scrollToIndex: (index) => {
      virtualizer.scrollToIndex(index, { align: 'auto' })
    },
    selectedIds,
    viewport
  })

  return (
    <div
      {...containerProps}
      className={cn('relative w-full select-none pb-4 outline-none')}
      data-download-layout="list"
      data-download-scroll-margin={scrollMargin}
      style={{ height: virtualizer.getTotalSize() }}
    >
      {marquee ? <ListMarqueeBox marquee={marquee} /> : null}
      {virtualRows.map((virtualRow) => {
        const row = rows[virtualRow.index]
        if (!row) {
          return null
        }
        return (
          <div
            data-index={virtualRow.index}
            key={virtualRow.key}
            ref={virtualizer.measureElement}
            style={{
              left: 0,
              position: 'absolute',
              top: 0,
              transform: `translateY(${downloadListRowOffset(virtualRow.start, scrollMargin)}px)`,
              width: '100%'
            }}
          >
            {row.kind === 'section' ? (
              <ActiveTaskSection count={row.count} />
            ) : row.kind === 'playlist' ? (
              <PlaylistDownloadGroup
                expanded={isPlaylistExpanded(row.groupId)}
                groupId={row.groupId}
                onDeletePlaylist={onDeletePlaylist}
                onToggle={() => onTogglePlaylist(row.groupId)}
                records={row.records}
                title={row.title}
                totalCount={row.totalCount}
              />
            ) : (
              <DownloadTaskTree
                contextIds={contextIds}
                depth={row.depth}
                download={row.record}
                isTabStop={row.record.id === tabStopId}
                matchingIds={matchingIds}
                onToggleSelect={onToggleSelect}
                selectedIds={selectedIds}
                selectionActive={selectionActive}
                selectionContextMenu={selectionContextMenu}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
