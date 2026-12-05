import { cn } from '@renderer/lib/utils'
import { ListMarqueeBox } from '@vidbee/ui/components/ui/list-marquee-box'
import { registerDownloadTransferLocator } from '@vidbee/ui/lib/download-transfer-target'
import { isListIgnoreTarget } from '@vidbee/ui/lib/list-marquee'
import { useListMarqueeSelection } from '@vidbee/ui/lib/use-list-marquee'
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { DownloadSelectionModifiers } from '../../hooks/use-download-selection'
import {
  computeMasonryLayout,
  downloadMasonryGeometryRows,
  findMasonryVerticalNeighbor,
  type MasonryMeasuredSize,
  visibleMasonryItems
} from '../../lib/download-list-masonry'
import type { DownloadListModel } from '../../lib/download-list-rows'
import { readDownloadListScrollMargin } from '../../lib/download-list-scroll-margin'
import { locateDownloadTransferTarget } from '../../lib/download-transfer-locate'
import { DownloadTaskTree } from './DownloadTaskTree'
import { PlaylistDownloadGroup } from './PlaylistDownloadGroup'

const MASONRY_OVERSCAN_PX = 600
const SCROLL_BUCKET_PX = 100
const DEFAULT_VIEWPORT_HEIGHT = 600

interface DownloadHistoryMasonryListProps {
  expandPlaylist: (groupId: string) => void
  isPlaylistExpanded: (groupId: string) => boolean
  listRef: RefObject<HTMLDivElement | null>
  model: DownloadListModel
  onContextMenuSelect?: (id: string) => void
  onDeletePlaylist?: (playlistId: string, title: string, ids: string[]) => void
  onSelectIds: (ids: string[]) => void
  onTogglePlaylist: (groupId: string) => void
  onToggleSelect: (id: string, modifiers?: DownloadSelectionModifiers) => void
  prefixRef: RefObject<HTMLDivElement | null>
  selectedIds: Set<string>
  selectionActive: boolean
  selectionContextMenu?: ReactNode
  stickyHeaderRef?: RefObject<HTMLDivElement | null>
  viewport: HTMLDivElement | null
}

/**
 * Quantize scrollTop so virtualization renders smoothly without firing on every scroll pixel.
 */
const toScrollBucket = (scrollTop: number): number =>
  Math.max(0, Math.floor(scrollTop / SCROLL_BUCKET_PX) * SCROLL_BUCKET_PX)

/**
 * Read an element's rendered border-box size from a ResizeObserver entry or layout fallback.
 */
const readObservedSize = (entry: ResizeObserverEntry): MasonryMeasuredSize => {
  const borderBox = Array.isArray(entry.borderBoxSize)
    ? entry.borderBoxSize[0]
    : entry.borderBoxSize
  if (borderBox && borderBox.blockSize > 0 && borderBox.inlineSize > 0) {
    return {
      height: Math.round(borderBox.blockSize),
      width: Math.round(borderBox.inlineSize)
    }
  }
  const rect = entry.target.getBoundingClientRect()
  const htmlTarget = entry.target instanceof HTMLElement ? entry.target : null
  return {
    height: Math.round(rect.height || htmlTarget?.offsetHeight || 0),
    width: Math.round(rect.width || htmlTarget?.offsetWidth || 0)
  }
}

/**
 * Virtualized waterfall (masonry) history list. Cards pack into the shortest column at their
 * natural thumbnail aspect ratio while keeping playlist headers full-width.
 */
export function DownloadHistoryMasonryList({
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
}: DownloadHistoryMasonryListProps) {
  const [containerWidth, setContainerWidth] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT)
  const [scrollMargin, setScrollMargin] = useState(0)
  const [scrollPaddingStart, setScrollPaddingStart] = useState(0)
  const [scrollBucket, setScrollBucket] = useState(0)
  const [measuredSizes, setMeasuredSizes] = useState<Map<string, MasonryMeasuredSize>>(
    () => new Map()
  )
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const pendingFocusRef = useRef<string | null>(null)

  const { contextIds, locations, matchingIds, recordIds, rowIndexById, rows } = model
  const locationsRef = useRef(locations)
  const recordIdsRef = useRef(recordIds)
  const rowIndexRef = useRef(rowIndexById)
  const expandRef = useRef(expandPlaylist)
  const expandedRef = useRef(isPlaylistExpanded)
  const scrollMarginRef = useRef(scrollMargin)
  const scrollPaddingStartRef = useRef(scrollPaddingStart)
  locationsRef.current = locations
  recordIdsRef.current = recordIds
  rowIndexRef.current = rowIndexById
  expandRef.current = expandPlaylist
  expandedRef.current = isPlaylistExpanded
  scrollMarginRef.current = scrollMargin
  scrollPaddingStartRef.current = scrollPaddingStart

  const itemObserverRef = useRef<ResizeObserver | null>(null)
  const elementByKeyRef = useRef(new Map<string, HTMLDivElement>())
  const keyByElementRef = useRef(new WeakMap<Element, string>())
  const measureCallbacksRef = useRef(new Map<string, (node: HTMLDivElement | null) => void>())

  /**
   * Merge one or more newly measured item dimensions into layout state only when changed.
   */
  const recordMeasurements = useCallback((updates: [string, MasonryMeasuredSize][]): void => {
    if (updates.length === 0) {
      return
    }
    setMeasuredSizes((current) => {
      let next: Map<string, MasonryMeasuredSize> | null = null
      for (const [key, size] of updates) {
        if (!(size.height > 0 && size.width > 0)) {
          continue
        }
        const existing = current.get(key)
        if (
          existing &&
          Math.abs(existing.height - size.height) < 1 &&
          Math.abs(existing.width - size.width) < 1
        ) {
          continue
        }
        if (!next) {
          next = new Map(current)
        }
        next.set(key, size)
      }
      return next ?? current
    })
  }, [])

  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver((entries) => {
      const updates: [string, MasonryMeasuredSize][] = []
      for (const entry of entries) {
        const key = keyByElementRef.current.get(entry.target)
        if (!key) {
          continue
        }
        updates.push([key, readObservedSize(entry)])
      }
      recordMeasurements(updates)
    })
    itemObserverRef.current = observer
    for (const element of elementByKeyRef.current.values()) {
      observer.observe(element)
    }
    return () => {
      observer.disconnect()
      itemObserverRef.current = null
    }
  }, [recordMeasurements])

  /**
   * Return a stable ref callback per row key so ResizeObserver never churns on re-renders.
   */
  const getItemMeasureRef = useCallback(
    (key: string): ((node: HTMLDivElement | null) => void) => {
      const existing = measureCallbacksRef.current.get(key)
      if (existing) {
        return existing
      }
      const callback = (node: HTMLDivElement | null): void => {
        const previous = elementByKeyRef.current.get(key)
        if (previous && previous !== node) {
          itemObserverRef.current?.unobserve(previous)
          elementByKeyRef.current.delete(key)
        }
        if (!node) {
          measureCallbacksRef.current.delete(key)
          return
        }
        elementByKeyRef.current.set(key, node)
        keyByElementRef.current.set(node, key)
        itemObserverRef.current?.observe(node)
        const rect = node.getBoundingClientRect()
        const height = Math.round(rect.height || node.offsetHeight || 0)
        const width = Math.round(rect.width || node.offsetWidth || 0)
        if (height > 0 && width > 0) {
          recordMeasurements([[key, { height, width }]])
        }
      }
      measureCallbacksRef.current.set(key, callback)
      return callback
    },
    [recordMeasurements]
  )

  // Drop stale size entries when rows are removed from the list.
  useEffect(() => {
    const activeKeys = new Set(rows.map((row) => row.key))
    setMeasuredSizes((current) => {
      let pruned: Map<string, MasonryMeasuredSize> | null = null
      for (const key of current.keys()) {
        if (!activeKeys.has(key)) {
          if (!pruned) {
            pruned = new Map(current)
          }
          pruned.delete(key)
        }
      }
      return pruned ?? current
    })
  }, [rows])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!(list && viewport)) {
      return
    }
    /**
     * Keep container width, viewport height, scrollMargin, and sticky header offset synced.
     */
    const measure = (entries?: ResizeObserverEntry[]): void => {
      let observedListWidth = 0
      let observedViewportHeight = 0
      if (entries) {
        for (const entry of entries) {
          const size = readObservedSize(entry)
          if (entry.target === list && size.width > 0) {
            observedListWidth = size.width
          }
          if (entry.target === viewport && size.height > 0) {
            observedViewportHeight = size.height
          }
        }
      }
      const nextWidth = Math.round(
        list.getBoundingClientRect().width ||
          observedListWidth ||
          viewport.clientWidth ||
          list.offsetWidth
      )
      if (nextWidth > 0) {
        setContainerWidth((current) => (current === nextWidth ? current : nextWidth))
      }
      const nextViewportHeight = Math.round(
        viewport.clientHeight || observedViewportHeight || viewport.offsetHeight
      )
      if (nextViewportHeight > 0) {
        setViewportHeight((current) =>
          current === nextViewportHeight ? current : nextViewportHeight
        )
      }
      const nextMargin = Math.round(readDownloadListScrollMargin(list, viewport))
      setScrollMargin((current) => (current === nextMargin ? current : nextMargin))
      const nextStickyHeight = Math.round(
        stickyHeaderRef?.current?.getBoundingClientRect().height ?? 0
      )
      setScrollPaddingStart((current) =>
        current === nextStickyHeight ? current : nextStickyHeight
      )
      setScrollBucket((current) => {
        const nextBucket = toScrollBucket(viewport.scrollTop)
        return current === nextBucket ? current : nextBucket
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver((entries) => measure(entries))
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

  useEffect(() => {
    if (!viewport) {
      return
    }
    /** Update the quantized scroll window as the user scrolls the library viewport. */
    const handleScroll = (): void => {
      const nextBucket = toScrollBucket(viewport.scrollTop)
      setScrollBucket((current) => (current === nextBucket ? current : nextBucket))
    }
    handleScroll()
    viewport.addEventListener('scroll', handleScroll, { passive: true })
    return () => viewport.removeEventListener('scroll', handleScroll)
  }, [viewport])

  const layout = useMemo(
    () =>
      computeMasonryLayout({
        containerWidth,
        locations,
        measuredSizes,
        rows
      }),
    [containerWidth, locations, measuredSizes, rows]
  )
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  /**
   * Scroll the viewport just enough to reveal one masonry item below the sticky filter bar.
   */
  const scrollToIndex = useCallback(
    (index: number): void => {
      const item = layoutRef.current.itemByIndex.get(index)
      if (!(item && viewport)) {
        return
      }
      const itemTop = scrollMarginRef.current + item.y
      const itemBottom = itemTop + item.height
      const viewTop = viewport.scrollTop + scrollPaddingStartRef.current
      const viewBottom = viewport.scrollTop + (viewport.clientHeight || viewportHeight)
      let nextScrollTop = viewport.scrollTop
      if (itemTop < viewTop) {
        nextScrollTop = Math.max(0, itemTop - scrollPaddingStartRef.current)
      } else if (itemBottom > viewBottom) {
        nextScrollTop = Math.max(0, itemBottom - (viewport.clientHeight || viewportHeight))
      }
      if (nextScrollTop !== viewport.scrollTop) {
        viewport.scrollTop = nextScrollTop
      }
      const nextBucket = toScrollBucket(nextScrollTop)
      setScrollBucket((current) => (current === nextBucket ? current : nextBucket))
    },
    [viewport, viewportHeight]
  )

  useEffect(() => {
    return registerDownloadTransferLocator((downloadId, session) =>
      locateDownloadTransferTarget({
        downloadId,
        expandGroup: (groupId) => expandRef.current(groupId),
        getLocation: (id) => locationsRef.current.get(id),
        getRowIndex: (id) => rowIndexRef.current.get(id),
        hasRecord: (id) => recordIdsRef.current.has(id),
        isGroupExpanded: (groupId) => expandedRef.current(groupId),
        isRowMounted: (id) =>
          Boolean(listRef.current?.querySelector(`[data-download-id="${CSS.escape(id)}"]`)),
        scrollToIndex,
        session
      })
    )
  }, [listRef, scrollToIndex])

  const geometryRows = useCallback(() => {
    const list = listRef.current
    if (!list) {
      return []
    }
    const rect = list.getBoundingClientRect()
    return downloadMasonryGeometryRows({
      items: layoutRef.current.items,
      listRect: { left: rect.left, top: rect.top },
      matchingIds
    })
  }, [listRef, matchingIds])

  const {
    finishPointer,
    marquee,
    onClickCapture,
    onContextMenuCapture: handleMarqueeContextMenu,
    onPointerDown,
    onPointerMove
  } = useListMarqueeSelection({
    containerRef: listRef,
    geometryRows,
    onSelectIds,
    selectedIds,
    scrollElement: viewport
  })

  const visibleStart = Math.max(0, scrollBucket - scrollMargin - MASONRY_OVERSCAN_PX)
  const visibleEnd =
    scrollBucket + SCROLL_BUCKET_PX - scrollMargin + viewportHeight + MASONRY_OVERSCAN_PX
  const mountedItems = useMemo(
    () => visibleMasonryItems(layout.items, visibleStart, visibleEnd),
    [layout.items, visibleEnd, visibleStart]
  )

  const navigationIds = useMemo(
    () =>
      rows.flatMap((row) =>
        row.kind === 'task' && row.record.entryType === 'history' && matchingIds.has(row.record.id)
          ? [row.record.id]
          : []
      ),
    [matchingIds, rows]
  )
  const navigationSet = useMemo(() => new Set(navigationIds), [navigationIds])
  const mountedIds = mountedItems.flatMap((item) =>
    item.row.kind === 'task' && navigationSet.has(item.row.record.id) ? [item.row.record.id] : []
  )
  const tabStopId =
    focusedId && mountedIds.includes(focusedId)
      ? focusedId
      : (mountedIds.find((id) => selectedIds.has(id)) ?? mountedIds[0])

  useLayoutEffect(() => {
    const id = pendingFocusRef.current
    if (!id) {
      return
    }
    const card = listRef.current?.querySelector<HTMLElement>(
      `[data-download-id="${CSS.escape(id)}"]`
    )
    if (card) {
      card.focus({ preventScroll: true })
      pendingFocusRef.current = null
    }
  })

  /** Navigate across masonry columns and extend selection without entering nested controls. */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.altKey || !(event.target instanceof HTMLElement)) {
      return
    }
    if (event.key === 'Escape') {
      finishPointer()
      return
    }
    const card = event.target.closest<HTMLElement>('[data-download-id]')
    if (event.target !== card && event.target !== event.currentTarget) {
      return
    }
    const id = card?.dataset.downloadId ?? tabStopId
    if (!id || navigationIds.length === 0) {
      return
    }
    if (event.key === ' ') {
      event.preventDefault()
      onToggleSelect(id, {
        range: event.shiftKey,
        toggle: !event.shiftKey || event.metaKey || event.ctrlKey
      })
      return
    }

    const currentIndex = navigationIds.indexOf(id)
    let nextId: string | null = null
    switch (event.key) {
      case 'ArrowRight':
        nextId = navigationIds[Math.min(currentIndex + 1, navigationIds.length - 1)] ?? null
        break
      case 'ArrowLeft':
        nextId = navigationIds[Math.max(currentIndex - 1, 0)] ?? null
        break
      case 'ArrowDown':
        nextId =
          findMasonryVerticalNeighbor({
            direction: 'down',
            id,
            items: layout.items,
            selectableIds: navigationSet
          }) ?? id
        break
      case 'ArrowUp':
        nextId =
          findMasonryVerticalNeighbor({
            direction: 'up',
            id,
            items: layout.items,
            selectableIds: navigationSet
          }) ?? id
        break
      case 'Home':
        nextId = navigationIds[0] ?? null
        break
      case 'End':
        nextId = navigationIds.at(-1) ?? null
        break
      default:
        return
    }

    if (!nextId) {
      return
    }
    event.preventDefault()
    setFocusedId(nextId)
    pendingFocusRef.current = nextId
    const rowIndex = rowIndexById.get(nextId)
    if (rowIndex !== undefined) {
      scrollToIndex(rowIndex)
    }
    if (event.shiftKey || !(event.metaKey || event.ctrlKey)) {
      onToggleSelect(nextId, {
        anchorId: id,
        range: event.shiftKey,
        toggle: event.metaKey || event.ctrlKey
      })
    }
  }

  /** Update the selection before a card opens its right-click or overflow menu. */
  const handleContextMenuCapture = (event: MouseEvent<HTMLDivElement>): void => {
    handleMarqueeContextMenu(event)
    if (event.defaultPrevented) {
      return
    }
    if (!(event.target instanceof Element)) {
      return
    }
    const card = event.target.closest<HTMLElement>('[data-download-id]')
    const id = card?.dataset.downloadId
    if (id) {
      onContextMenuSelect?.(id)
    }
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: virtual masonry group contains cards and independent controls, not form fields
    <div
      className={cn('relative w-full select-none outline-none')}
      data-download-layout="masonry"
      data-download-masonry-columns={layout.columns}
      data-download-scroll-margin={scrollMargin}
      onClickCapture={onClickCapture}
      onContextMenuCapture={handleContextMenuCapture}
      onDragStartCapture={(event) => {
        if (!isListIgnoreTarget(event.target)) {
          event.preventDefault()
        }
      }}
      onFocusCapture={(event) => {
        if (event.target instanceof Element) {
          const id = event.target.closest<HTMLElement>('[data-download-id]')?.dataset.downloadId
          if (id && navigationSet.has(id)) {
            setFocusedId(id)
          }
        }
      }}
      onKeyDown={handleKeyDown}
      onPointerCancel={finishPointer}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishPointer}
      ref={listRef}
      role="group"
      style={{ height: layout.totalHeight }}
      tabIndex={-1}
    >
      {marquee ? <ListMarqueeBox marquee={marquee} /> : null}
      {mountedItems.map((item) => {
        const { row } = item
        return (
          <div
            data-index={item.index}
            data-masonry-column={item.column}
            key={item.key}
            ref={getItemMeasureRef(item.key)}
            style={{
              left: 0,
              position: 'absolute',
              top: 0,
              transform: `translate3d(${item.x}px, ${item.y}px, 0)`,
              width: `${item.width}px`
            }}
          >
            {row.kind === 'playlist' ? (
              <PlaylistDownloadGroup
                expanded={isPlaylistExpanded(row.groupId)}
                flush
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
                layout="masonry"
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
