import { registerDownloadTransferLocator } from '@vidbee/ui/lib/download-transfer-target'
import { isListIgnoreTarget } from '@vidbee/ui/lib/list-marquee'
import { useListMarqueeSelection } from '@vidbee/ui/lib/use-list-marquee'
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type {
  DownloadListDisplayRow,
  DownloadListModel,
  DownloadListRow
} from '../lib/download-list-rows'
import { locateDownloadTransferTarget } from '../lib/download-transfer-locate'
import type { DownloadSelectionModifiers } from './use-download-selection'

export interface DownloadHistoryListProps<Row extends DownloadListDisplayRow = DownloadListRow> {
  expandPlaylist: (groupId: string) => void
  isPlaylistExpanded: (groupId: string) => boolean
  listRef: RefObject<HTMLDivElement | null>
  model: DownloadListModel<Row>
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

interface UseDownloadListBehaviorOptions<Row extends DownloadListDisplayRow> {
  expandPlaylist: (groupId: string) => void
  geometryRows: Parameters<typeof useListMarqueeSelection>[0]['geometryRows']
  isPlaylistExpanded: (groupId: string) => boolean
  listRef: RefObject<HTMLDivElement | null>
  model: DownloadListModel<Row>
  mountedRowIds: string[]
  onContextMenuSelect?: (id: string) => void
  onSelectIds: (ids: string[]) => void
  onToggleSelect: (id: string, modifiers?: DownloadSelectionModifiers) => void
  resolveNextId: (input: {
    currentIndex: number
    id: string
    key: string
    navigationIds: string[]
    navigationSet: Set<string>
  }) => string | null
  scrollToIndex: (index: number) => void
  selectedIds: Set<string>
  viewport: HTMLDivElement | null
}

/**
 * Compute selectable history ids and lookup set for keyboard and tab-stop navigation.
 */
export function useDownloadListNavigation<Row extends DownloadListDisplayRow>(
  rows: readonly Row[],
  matchingIds: ReadonlySet<string>
): { navigationIds: string[]; navigationSet: Set<string> } {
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
  return { navigationIds, navigationSet }
}

/**
 * Shared transfer locator, marquee selection, focus handoff, keyboard navigation,
 * and context-menu selection across virtual list and masonry download layouts.
 */
export function useDownloadListBehavior<Row extends DownloadListDisplayRow>({
  expandPlaylist,
  geometryRows,
  isPlaylistExpanded,
  listRef,
  model,
  mountedRowIds,
  onContextMenuSelect,
  onSelectIds,
  onToggleSelect,
  resolveNextId,
  scrollToIndex,
  selectedIds,
  viewport
}: UseDownloadListBehaviorOptions<Row>) {
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const pendingFocusRef = useRef<string | null>(null)
  const { locations, matchingIds, recordIds, rowIndexById, rows } = model

  const locationsRef = useRef(locations)
  const recordIdsRef = useRef(recordIds)
  const rowIndexRef = useRef(rowIndexById)
  const expandRef = useRef(expandPlaylist)
  const expandedRef = useRef(isPlaylistExpanded)
  const scrollToIndexRef = useRef(scrollToIndex)
  locationsRef.current = locations
  recordIdsRef.current = recordIds
  rowIndexRef.current = rowIndexById
  expandRef.current = expandPlaylist
  expandedRef.current = isPlaylistExpanded
  scrollToIndexRef.current = scrollToIndex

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
        scrollToIndex: (index) => scrollToIndexRef.current(index),
        session
      })
    )
  }, [listRef])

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

  const { navigationIds, navigationSet } = useDownloadListNavigation(rows, matchingIds)
  const mountedIds = mountedRowIds.filter((id) => navigationSet.has(id))
  const tabStopId =
    focusedId && mountedIds.includes(focusedId)
      ? focusedId
      : (mountedIds.find((id) => selectedIds.has(id)) ?? mountedIds[0])

  useLayoutEffect(() => {
    const id = pendingFocusRef.current
    if (!id) {
      return
    }
    const item = listRef.current?.querySelector<HTMLElement>(
      `[data-download-id="${CSS.escape(id)}"]`
    )
    if (item) {
      item.focus({ preventScroll: true })
      pendingFocusRef.current = null
    }
  })

  /** Navigate items in layout order and extend selection without entering nested controls. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.altKey || !(event.target instanceof HTMLElement)) {
      return
    }
    if (event.key === 'Escape') {
      finishPointer()
      return
    }
    const item = event.target.closest<HTMLElement>('[data-download-id]')
    if (event.target !== item && event.target !== event.currentTarget) {
      return
    }
    const id = item?.dataset.downloadId ?? tabStopId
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
    const nextId = resolveNextId({
      currentIndex: navigationIds.indexOf(id),
      id,
      key: event.key,
      navigationIds,
      navigationSet
    })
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

  /** Update selection before an item opens its right-click or overflow menu. */
  const onContextMenuCapture = (event: MouseEvent<HTMLDivElement>): void => {
    handleMarqueeContextMenu(event)
    if (event.defaultPrevented || !(event.target instanceof Element)) {
      return
    }
    const id = event.target.closest<HTMLElement>('[data-download-id]')?.dataset.downloadId
    if (id) {
      onContextMenuSelect?.(id)
    }
  }

  /** Block browser drag ghosts on non-interactive list surfaces. */
  const onDragStartCapture = (event: MouseEvent<HTMLDivElement>): void => {
    if (!isListIgnoreTarget(event.target)) {
      event.preventDefault()
    }
  }

  /** Track the active roving tab stop when focus enters an item. */
  const onFocusCapture = (event: FocusEvent<HTMLDivElement>): void => {
    if (event.target instanceof Element) {
      const id = event.target.closest<HTMLElement>('[data-download-id]')?.dataset.downloadId
      if (id && navigationSet.has(id)) {
        setFocusedId(id)
      }
    }
  }

  return {
    containerProps: {
      onClickCapture,
      onContextMenuCapture,
      onDragStartCapture,
      onFocusCapture,
      onKeyDown,
      onPointerCancel: finishPointer,
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPointer,
      ref: listRef,
      role: 'group' as const,
      tabIndex: -1
    },
    marquee,
    navigationSet,
    tabStopId
  }
}
