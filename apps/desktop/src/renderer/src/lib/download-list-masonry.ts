import type { DownloadRecord } from '../store/downloads'
import type { DownloadListLocation, DownloadListRow } from './download-list-rows'

export type DownloadListLayout = 'list' | 'masonry'

export const DOWNLOAD_LIST_LAYOUT_STORAGE_KEY = 'vidbee.download-list-layout'
export const DEFAULT_DOWNLOAD_LIST_LAYOUT: DownloadListLayout = 'list'

export const MASONRY_GAP = 16
export const MASONRY_ROW_GAP = 20
export const MASONRY_PADDING_X = 24
export const MASONRY_PADDING_BOTTOM = 20
export const MASONRY_MIN_COLUMN_WIDTH = 232
export const MASONRY_MAX_COLUMNS = 6
export const MASONRY_PLAYLIST_ESTIMATE = 56
export const MASONRY_CARD_BODY_ESTIMATE = 68
export const MASONRY_WIDTH_TOLERANCE_PX = 2

export const DEFAULT_MASONRY_VIDEO_ASPECT = 16 / 9
export const DEFAULT_MASONRY_NON_VIDEO_ASPECT = 2

export interface MasonryMeasuredSize {
  height: number
  width: number
}

export interface MasonryLayoutItem {
  column: number
  height: number
  index: number
  key: string
  row: DownloadListRow
  spanAll: boolean
  width: number
  x: number
  y: number
}

export interface MasonryLayoutResult {
  columns: number
  columnWidth: number
  itemByIndex: Map<number, MasonryLayoutItem>
  items: MasonryLayoutItem[]
  totalHeight: number
}

const coverAspectCache = new Map<string, number>()

/**
 * Type guard for persisted download list layout values.
 */
export const isDownloadListLayout = (value: unknown): value is DownloadListLayout =>
  value === 'list' || value === 'masonry'

/**
 * Read the saved home download list layout, falling back to the default list view.
 */
export const loadDownloadListLayout = (): DownloadListLayout => {
  try {
    const saved = localStorage.getItem(DOWNLOAD_LIST_LAYOUT_STORAGE_KEY)
    return isDownloadListLayout(saved) ? saved : DEFAULT_DOWNLOAD_LIST_LAYOUT
  } catch {
    return DEFAULT_DOWNLOAD_LIST_LAYOUT
  }
}

/**
 * Persist the user's selected home download list layout locally.
 */
export const saveDownloadListLayout = (layout: DownloadListLayout): void => {
  try {
    localStorage.setItem(DOWNLOAD_LIST_LAYOUT_STORAGE_KEY, layout)
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

/**
 * Validate a positive finite aspect ratio without cropping or clamping its original proportion.
 */
export const normalizeMasonryCoverAspect = (ratio: number): number => {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return DEFAULT_MASONRY_VIDEO_ASPECT
  }
  return ratio
}

/**
 * Cache a decoded thumbnail's original aspect ratio so scrolling and remounts stay steady.
 */
export const rememberMasonryCoverAspect = (
  thumbnail: string | undefined,
  width: number,
  height: number
): number | null => {
  if (!(width > 0 && height > 0)) {
    return null
  }
  const ratio = normalizeMasonryCoverAspect(width / height)
  if (thumbnail) {
    coverAspectCache.set(thumbnail, ratio)
  }
  return ratio
}

/**
 * Clear the in-memory masonry thumbnail aspect ratio cache. Tests only.
 */
export const resetMasonryCoverAspectCache = (): void => {
  coverAspectCache.clear()
}

/**
 * Resolve the cover aspect ratio for a masonry card from cache, format metadata, or media fallback.
 */
export const resolveMasonryCoverAspect = (
  record: Pick<DownloadRecord, 'selectedFormat' | 'thumbnail' | 'type'>,
  hasVideoMedia = record.type === 'video'
): number => {
  if (record.thumbnail) {
    const cached = coverAspectCache.get(record.thumbnail)
    if (cached !== undefined) {
      return cached
    }
  }
  const width = record.selectedFormat?.width
  const height = record.selectedFormat?.height
  if (width && height && width > 0 && height > 0) {
    return normalizeMasonryCoverAspect(width / height)
  }
  if (!record.thumbnail) {
    return hasVideoMedia ? DEFAULT_MASONRY_VIDEO_ASPECT : DEFAULT_MASONRY_NON_VIDEO_ASPECT
  }
  return DEFAULT_MASONRY_VIDEO_ASPECT
}

/**
 * Compute how many waterfall columns fit cleanly inside the available inner width.
 */
export const computeMasonryColumns = (
  innerWidth: number,
  minColumnWidth = MASONRY_MIN_COLUMN_WIDTH,
  gap = MASONRY_GAP,
  maxColumns = MASONRY_MAX_COLUMNS
): number => {
  if (innerWidth <= 0) {
    return 1
  }
  return Math.max(1, Math.min(maxColumns, Math.floor((innerWidth + gap) / (minColumnWidth + gap))))
}

/**
 * Estimate a masonry item's height before ResizeObserver measures its rendered box.
 */
export const estimateMasonryRowHeight = (row: DownloadListRow, width: number): number => {
  if (row.kind === 'playlist') {
    return MASONRY_PLAYLIST_ESTIMATE
  }
  const effectiveWidth = Math.max(width, MASONRY_MIN_COLUMN_WIDTH)
  const coverHeight = effectiveWidth / resolveMasonryCoverAspect(row.record)
  const extra = row.record.status === 'error' ? 20 : 0
  return Math.round(coverHeight + MASONRY_CARD_BODY_ESTIMATE + extra)
}

/**
 * Pick a cached height only when it was measured at essentially the same column width.
 */
const resolveMeasuredHeight = (
  measuredSizes: ReadonlyMap<string, MasonryMeasuredSize>,
  key: string,
  expectedWidth: number
): number | undefined => {
  const measured = measuredSizes.get(key)
  if (!measured || measured.height <= 0) {
    return undefined
  }
  if (Math.abs(measured.width - expectedWidth) > MASONRY_WIDTH_TOLERANCE_PX) {
    return undefined
  }
  return measured.height
}

/**
 * Pack download rows into shortest-column waterfall columns, keeping playlist headers full-width
 * and flushing columns when transitioning out of an expanded playlist block.
 */
export const computeMasonryLayout = (input: {
  containerWidth: number
  gap?: number
  locations: ReadonlyMap<string, DownloadListLocation>
  maxColumns?: number
  measuredSizes: ReadonlyMap<string, MasonryMeasuredSize>
  minColumnWidth?: number
  paddingBottom?: number
  paddingX?: number
  rowGap?: number
  rows: readonly DownloadListRow[]
}): MasonryLayoutResult => {
  const gap = input.gap ?? MASONRY_GAP
  const rowGap = input.rowGap ?? MASONRY_ROW_GAP
  const paddingX = input.paddingX ?? MASONRY_PADDING_X
  const paddingBottom = input.paddingBottom ?? MASONRY_PADDING_BOTTOM
  const minColumnWidth = input.minColumnWidth ?? MASONRY_MIN_COLUMN_WIDTH
  const maxColumns = input.maxColumns ?? MASONRY_MAX_COLUMNS

  const innerWidth = Math.max(0, input.containerWidth - paddingX * 2)
  const columns = computeMasonryColumns(innerWidth, minColumnWidth, gap, maxColumns)
  const columnWidth = innerWidth > 0 ? (innerWidth - gap * (columns - 1)) / columns : minColumnWidth
  const fullWidth = innerWidth > 0 ? innerWidth : columnWidth

  const columnHeights = new Array<number>(columns).fill(0)
  const columnHasItem = new Array<boolean>(columns).fill(false)
  const items: MasonryLayoutItem[] = []
  const itemByIndex = new Map<number, MasonryLayoutItem>()
  let activeGroupId: string | null = null
  let hasPlacedAny = false

  for (let index = 0; index < input.rows.length; index += 1) {
    const row = input.rows[index]
    if (!row) {
      continue
    }

    if (row.kind === 'playlist') {
      const y = hasPlacedAny ? Math.max(...columnHeights) + rowGap : 0
      const height =
        resolveMeasuredHeight(input.measuredSizes, row.key, fullWidth) ??
        estimateMasonryRowHeight(row, fullWidth)
      const placed: MasonryLayoutItem = {
        column: 0,
        height,
        index,
        key: row.key,
        row,
        spanAll: true,
        width: fullWidth,
        x: paddingX,
        y
      }
      items.push(placed)
      itemByIndex.set(index, placed)
      columnHeights.fill(y + height)
      columnHasItem.fill(true)
      activeGroupId = row.groupId
      hasPlacedAny = true
      continue
    }

    const rowGroupId = input.locations.get(row.record.id)?.groupId ?? null
    if (activeGroupId !== null && rowGroupId !== activeGroupId) {
      const flushY = Math.max(...columnHeights)
      columnHeights.fill(flushY)
      columnHasItem.fill(true)
      activeGroupId = rowGroupId
    }

    let targetColumn = 0
    let shortestY = columnHeights[0] ?? 0
    for (let column = 1; column < columns; column += 1) {
      const candidateY = columnHeights[column] ?? 0
      if (candidateY < shortestY) {
        shortestY = candidateY
        targetColumn = column
      }
    }

    const y = columnHasItem[targetColumn] ? shortestY + rowGap : 0
    const x = paddingX + targetColumn * (columnWidth + gap)
    const height =
      resolveMeasuredHeight(input.measuredSizes, row.key, columnWidth) ??
      estimateMasonryRowHeight(row, columnWidth)
    const placed: MasonryLayoutItem = {
      column: targetColumn,
      height,
      index,
      key: row.key,
      row,
      spanAll: false,
      width: columnWidth,
      x,
      y
    }
    items.push(placed)
    itemByIndex.set(index, placed)
    columnHeights[targetColumn] = y + height
    columnHasItem[targetColumn] = true
    hasPlacedAny = true
  }

  const totalHeight = hasPlacedAny ? Math.max(...columnHeights) + paddingBottom : 0
  return {
    columns,
    columnWidth,
    itemByIndex,
    items,
    totalHeight
  }
}

/**
 * Return only the masonry items overlapping the vertical overscan window.
 */
export const visibleMasonryItems = (
  items: readonly MasonryLayoutItem[],
  visibleStart: number,
  visibleEnd: number
): MasonryLayoutItem[] => {
  const visible: MasonryLayoutItem[] = []
  for (const item of items) {
    if (item.y + item.height >= visibleStart && item.y <= visibleEnd) {
      visible.push(item)
    }
  }
  return visible
}

/**
 * Client rects for every selectable history card in masonry layout, including unmounted cards.
 */
export const downloadMasonryGeometryRows = (input: {
  items: readonly MasonryLayoutItem[]
  listRect: { left: number; top: number }
  matchingIds: ReadonlySet<string>
}): Array<{ id: string; rect: { bottom: number; left: number; right: number; top: number } }> => {
  const rects: Array<{
    id: string
    rect: { bottom: number; left: number; right: number; top: number }
  }> = []
  for (const item of input.items) {
    if (item.row.kind !== 'task') {
      continue
    }
    if (item.row.record.entryType !== 'history' || !input.matchingIds.has(item.row.record.id)) {
      continue
    }
    const left = input.listRect.left + item.x
    const top = input.listRect.top + item.y
    rects.push({
      id: item.row.record.id,
      rect: {
        bottom: top + item.height,
        left,
        right: left + item.width,
        top
      }
    })
  }
  return rects
}

/**
 * Find the nearest selectable card above or below the current card in masonry layout.
 */
export const findMasonryVerticalNeighbor = (input: {
  direction: 'down' | 'up'
  id: string
  items: readonly MasonryLayoutItem[]
  selectableIds: ReadonlySet<string>
}): string | null => {
  const current = input.items.find(
    (item) => item.row.kind === 'task' && item.row.record.id === input.id
  )
  if (!current) {
    return null
  }
  const currentCenterX = current.x + current.width / 2
  let sameColumnBest: MasonryLayoutItem | null = null
  let fallbackBest: { distanceX: number; distanceY: number; item: MasonryLayoutItem } | null = null

  for (const candidate of input.items) {
    if (candidate.row.kind !== 'task') {
      continue
    }
    const candidateId = candidate.row.record.id
    if (candidateId === input.id || !input.selectableIds.has(candidateId)) {
      continue
    }
    const isInDirection =
      input.direction === 'down' ? candidate.y > current.y : candidate.y < current.y
    if (!isInDirection) {
      continue
    }
    const distanceY = Math.abs(candidate.y - current.y)
    if (candidate.column === current.column) {
      if (!sameColumnBest || distanceY < Math.abs(sameColumnBest.y - current.y)) {
        sameColumnBest = candidate
      }
      continue
    }
    const distanceX = Math.abs(candidate.x + candidate.width / 2 - currentCenterX)
    if (
      !fallbackBest ||
      distanceY < fallbackBest.distanceY ||
      (distanceY === fallbackBest.distanceY && distanceX < fallbackBest.distanceX)
    ) {
      fallbackBest = { distanceX, distanceY, item: candidate }
    }
  }

  const winner = sameColumnBest ?? fallbackBest?.item ?? null
  return winner?.row.kind === 'task' ? winner.row.record.id : null
}

/**
 * Format a duration in seconds as `m:ss` or `h:mm:ss` for media cover badges.
 */
export const formatMediaDuration = (seconds?: number): string | undefined => {
  if (!(typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0)) {
    return undefined
  }
  const totalSeconds = Math.floor(seconds)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60
  const paddedSecs = String(secs).padStart(2, '0')
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${paddedSecs}`
  }
  return `${minutes}:${paddedSecs}`
}
