import * as Tabs from '@radix-ui/react-tabs'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { findHomeReceipt, HOME_RECEIPTS, type HomeReceiptId } from './home-receipts'

const ORDER_KEY = 'vidbee.home-receipt-order'
const DRAG_THRESHOLD = 6
const SCROLL_EDGE = 32
const TAB_CORNER = 18
const TAB_REORDER_ANIMATION = { duration: 180, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' }

interface TabDrag {
  element: HTMLButtonElement
  id: HomeReceiptId
  pointerId: number
  startX: number
  startScrollLeft: number
  x: number
  y: number
  started: boolean
}

/** Keep known saved IDs and append receipts introduced since the last visit. */
function loadReceiptOrder(): HomeReceiptId[] {
  const defaults = HOME_RECEIPTS.map(({ id }) => id)
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(ORDER_KEY) ?? 'null')
    if (Array.isArray(saved)) {
      const known = saved.flatMap((value: unknown) => {
        const receipt = typeof value === 'string' ? findHomeReceipt(value) : undefined
        return receipt ? [receipt.id] : []
      })
      return [...new Set([...known, ...defaults])]
    }
  } catch {
    return defaults
  }
  return defaults
}

interface HomeReceiptTabsProps {
  activeReceipt: HomeReceiptId
  onReceiptChange: (receipt: HomeReceiptId) => void
}

/** Keep receipt navigation and reordering inside a single horizontal strip. */
export function HomeReceiptTabs({ activeReceipt, onReceiptChange }: HomeReceiptTabsProps) {
  const { i18n, t } = useTranslation()
  const direction = i18n.dir() === 'rtl' ? -1 : 1
  const listId = useId()
  const shellRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<TabDrag | null>(null)
  const frameRef = useRef(0)
  const previousTabPositions = useRef<Map<string, { tab: HTMLElement; left: number }> | null>(null)
  const tabAnimations = useRef<Animation[]>([])
  const suppressClick = useRef(false)
  const [order, setOrder] = useState(loadReceiptOrder)
  const [overflowing, setOverflowing] = useState(false)
  const [edges, setEdges] = useState({ previous: false, next: false })
  const [draggedTab, setDraggedTab] = useState<{ id: HomeReceiptId; width: number } | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const draggedIndex = draggedTab ? order.indexOf(draggedTab.id) : -1

  /** Update both buttons without making either gutter shift at a scroll edge. */
  const measureEdges = useCallback((list: HTMLDivElement): void => {
    const offset = Math.abs(list.scrollLeft)
    const previous = offset > 1
    const next = list.scrollWidth - list.clientWidth - offset > 1
    setEdges((edges) =>
      edges.previous === previous && edges.next === next ? edges : { previous, next }
    )
  }, [])

  useLayoutEffect(() => {
    const shell = shellRef.current
    const list = listRef.current
    const track = trackRef.current
    if (!(shell && list && track)) {
      return
    }
    /** Measure the full track separately from the space taken by the arrows. */
    const measure = (): void => {
      setOverflowing(track.getBoundingClientRect().width > shell.clientWidth + 1)
      measureEdges(list)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(shell)
    observer.observe(list)
    observer.observe(track)
    return () => observer.disconnect()
  }, [measureEdges])

  useLayoutEffect(() => {
    const list = listRef.current
    const tab = list?.querySelector(`[data-receipt="${activeReceipt}"]`)
    if (!(list && tab)) {
      return
    }
    const viewport = list.getBoundingClientRect()
    const bounds = tab.getBoundingClientRect()
    const startGap = direction === 1 ? bounds.left - viewport.left : viewport.right - bounds.right
    const endGap = direction === 1 ? viewport.right - bounds.right : bounds.left - viewport.left
    const inset = overflowing ? TAB_CORNER : 0
    if (startGap < 0) {
      list.scrollBy({ left: direction * (startGap - inset) })
    } else if (endGap < 0) {
      list.scrollBy({ left: direction * (inset - endGap) })
    }
    measureEdges(list)
  }, [activeReceipt, direction, measureEdges, overflowing])

  useLayoutEffect(() => {
    const positions = previousTabPositions.current
    previousTabPositions.current = null
    if (!positions || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    for (const id of order) {
      const position = positions.get(id)
      if (!position) {
        continue
      }
      const { tab, left } = position
      const offset = left - tab.getBoundingClientRect().left
      if (Math.abs(offset) > 0.5) {
        tabAnimations.current.push(
          tab.animate(
            [{ transform: `translateX(${offset}px)` }, { transform: 'translateX(0)' }],
            TAB_REORDER_ANIMATION
          )
        )
      }
    }
  }, [order])

  /** Settle earlier motion before calculating the next drag target. */
  const stopTabAnimations = useCallback((): void => {
    for (const animation of tabAnimations.current) {
      animation.cancel()
    }
    tabAnimations.current = []
  }, [])

  /** Scroll the strip by most of its visible width, keeping some context. */
  const scrollTabs = (step: -1 | 1): void => {
    const list = listRef.current
    if (list) {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      list.scrollBy({
        behavior: reduceMotion ? 'instant' : 'smooth',
        left: step * direction * Math.max(48, list.clientWidth - 48)
      })
    }
  }

  /** Find a drop slot from the tabs' original positions so animated offsets do not affect hit testing. */
  const getDropIndex = (drag: TabDrag): number | null => {
    const shell = shellRef.current?.getBoundingClientRect()
    const track = trackRef.current
    if (
      !(shell && track) ||
      drag.x < shell.left ||
      drag.x > shell.right ||
      drag.y < shell.top ||
      drag.y > shell.bottom
    ) {
      return null
    }
    let index = 0
    const { left } = track.getBoundingClientRect()
    for (const tab of track.querySelectorAll<HTMLElement>('[data-receipt]')) {
      if (tab === drag.element) {
        continue
      }
      const midpoint = left + tab.offsetLeft + tab.offsetWidth / 2
      if (direction * (drag.x - midpoint) < 0) {
        break
      }
      index += 1
    }
    return index
  }

  /** Move the dragged tab with the pointer and preview the new slot while scrolling. */
  const updateDrag = (): void => {
    frameRef.current = 0
    const drag = dragRef.current
    const list = listRef.current
    const track = trackRef.current
    if (!(drag?.started && list && track)) {
      return
    }
    const bounds = list.getBoundingClientRect()
    const edge = Math.min(SCROLL_EDGE, bounds.width / 3)
    const step = drag.x < bounds.left + edge ? -7 : drag.x > bounds.right - edge ? 7 : 0
    let nextDropIndex = getDropIndex(drag)
    if (step !== 0 && nextDropIndex !== null) {
      const offset = list.scrollLeft
      list.scrollBy({ left: step })
      if (list.scrollLeft !== offset) {
        nextDropIndex = getDropIndex(drag)
        frameRef.current = requestAnimationFrame(updateDrag)
      }
    }
    const tabLeft = drag.element.offsetLeft
    const delta = drag.x - drag.startX + list.scrollLeft - drag.startScrollLeft
    const offset = Math.max(
      -tabLeft,
      Math.min(delta, track.clientWidth - tabLeft - drag.element.offsetWidth)
    )
    drag.element.style.setProperty('--receipt-drag-x', `${offset}px`)
    setDropIndex(nextDropIndex)
  }

  /** Release pointer capture and discard the insertion preview. */
  const clearDrag = useCallback((): void => {
    const drag = dragRef.current
    dragRef.current = null
    cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
    if (drag?.element.hasPointerCapture(drag.pointerId)) {
      drag.element.releasePointerCapture(drag.pointerId)
    }
    drag?.element.style.removeProperty('--receipt-drag-x')
    setDraggedTab(null)
    setDropIndex(null)
  }, [])

  useEffect(() => {
    /** Cancel a pending gesture when the window loses focus or Escape is pressed. */
    const cancel = (event: Event): void => {
      if (dragRef.current && (!(event instanceof KeyboardEvent) || event.key === 'Escape')) {
        clearDrag()
      }
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', cancel)
      cancelAnimationFrame(frameRef.current)
      stopTabAnimations()
    }
  }, [clearDrag, stopTabAnimations])

  /** Ignore interruptions for another pointer while one tab is being dragged. */
  const cancelPointerDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    if (dragRef.current?.pointerId === event.pointerId) {
      clearDrag()
    }
  }

  /** Arm a primary pointer gesture without changing the selected receipt. */
  const beginDrag = (event: PointerEvent<HTMLButtonElement>, id: HomeReceiptId): void => {
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey) {
      return
    }
    stopTabAnimations()
    suppressClick.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      element: event.currentTarget,
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: listRef.current?.scrollLeft ?? 0,
      x: event.clientX,
      y: event.clientY,
      started: false
    }
  }

  /** Start dragging only after horizontal motion passes the click threshold. */
  const moveDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (drag?.pointerId !== event.pointerId) {
      return
    }
    drag.x = event.clientX
    drag.y = event.clientY
    if (!drag.started && Math.abs(drag.x - drag.startX) >= DRAG_THRESHOLD) {
      drag.started = true
      suppressClick.current = true
      setDraggedTab({ id: drag.id, width: drag.element.offsetWidth })
    }
    if (drag.started && !frameRef.current) {
      frameRef.current = requestAnimationFrame(updateDrag)
    }
  }

  /** Save a completed reorder and keep it usable if local storage is unavailable. */
  const reorder = (id: HomeReceiptId, index: number): void => {
    if (order[index] === id) {
      return
    }
    previousTabPositions.current = new Map(
      Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-receipt]') ?? [], (tab) => [
        tab.dataset.receipt ?? '',
        { tab, left: tab.getBoundingClientRect().left }
      ])
    )
    const next = order.filter((tab) => tab !== id)
    next.splice(index, 0, id)
    setOrder(next)
    try {
      localStorage.setItem(ORDER_KEY, JSON.stringify(next))
    } catch {
      // The custom order remains available during this visit.
    }
  }

  /** Commit a drag only when released over the tab strip. */
  const finishDrag = (event: PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current
    if (drag?.pointerId !== event.pointerId) {
      return
    }
    const target = drag.started
      ? getDropIndex({ ...drag, x: event.clientX, y: event.clientY })
      : null
    if (target !== null) {
      reorder(drag.id, target)
    }
    clearDrag()
  }

  /** Offset neighboring tabs by the width of the dragged tab as its slot changes. */
  const getPreviewOffset = (index: number): number => {
    if (!draggedTab || dropIndex === null) {
      return 0
    }
    if (draggedIndex < index && index <= dropIndex) {
      return -direction * draggedTab.width
    }
    if (dropIndex <= index && index < draggedIndex) {
      return direction * draggedTab.width
    }
    return 0
  }

  return (
    <div
      className="peer flex min-w-0 items-center"
      data-flush-start={!overflowing && order[0] === activeReceipt}
      ref={shellRef}
    >
      {overflowing && (
        <Button
          aria-controls={listId}
          aria-label={t('download.mediaReceipts.scrollPrevious')}
          className="size-8 shrink-0 text-muted-foreground"
          disabled={!edges.previous}
          onClick={() => scrollTabs(-1)}
          size="icon"
          title={t('download.mediaReceipts.scrollPrevious')}
          type="button"
          variant="ghost"
        >
          <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
        </Button>
      )}
      <Tabs.List
        aria-label={t('download.dialogTitle')}
        className="scrollbar-hide min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain"
        id={listId}
        onScroll={(event) => measureEdges(event.currentTarget)}
        ref={listRef}
      >
        <div className="relative isolate flex w-max pe-4.5" ref={trackRef}>
          {order.map((id, index) => {
            const receipt = findHomeReceipt(id)
            if (!receipt) {
              return null
            }
            const { icon: Icon, label } = receipt
            const dragging = draggedTab?.id === id
            const previewOffset = getPreviewOffset(index)
            return (
              <Tabs.Trigger
                className={cn(
                  'relative flex min-h-12 shrink-0 cursor-grab touch-pan-y select-none items-center gap-2 whitespace-nowrap rounded-t-[20px] px-5 py-2 font-medium text-muted-foreground text-sm underline-offset-4 hover:text-foreground focus-visible:underline focus-visible:outline-none active:cursor-grabbing data-[state=active]:bg-(--composer-surface) data-[state=active]:text-foreground',
                  'data-[state=active]:after:pointer-events-none data-[state=active]:after:absolute data-[state=active]:after:start-full data-[state=active]:after:bottom-0 data-[state=active]:after:size-4.5 data-[state=active]:after:bg-[radial-gradient(circle_at_top_right,transparent_18px,var(--composer-surface)_18px)] rtl:after:-scale-x-100',
                  index > 0 &&
                    'data-[state=active]:before:pointer-events-none data-[state=active]:before:absolute data-[state=active]:before:end-full data-[state=active]:before:bottom-0 data-[state=active]:before:size-4.5 data-[state=active]:before:bg-[radial-gradient(circle_at_top_left,transparent_18px,var(--composer-surface)_18px)] rtl:before:-scale-x-100',
                  dragging && 'z-20 bg-(--composer-surface) text-foreground opacity-95 shadow-sm',
                  draggedTab &&
                    !dragging &&
                    'motion-safe:transition-[translate] motion-safe:duration-150'
                )}
                data-receipt={id}
                key={id}
                onClick={(event) => {
                  if (event.detail === 0 || !(suppressClick.current || event.ctrlKey)) {
                    onReceiptChange(id)
                    event.currentTarget.focus({ preventScroll: true })
                  }
                }}
                onLostPointerCapture={cancelPointerDrag}
                onMouseDown={(event) => {
                  // Radix normally selects on mouse down, before a drag can be distinguished from a click.
                  event.preventDefault()
                }}
                onPointerCancel={cancelPointerDrag}
                onPointerDown={(event) => beginDrag(event, id)}
                onPointerMove={moveDrag}
                onPointerUp={finishDrag}
                style={{
                  translate: dragging
                    ? 'var(--receipt-drag-x, 0px)'
                    : previewOffset
                      ? `${previewOffset}px`
                      : undefined
                }}
                value={id}
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 [button[data-state=active]_&]:text-primary"
                />
                {t(label)}
              </Tabs.Trigger>
            )
          })}
        </div>
      </Tabs.List>
      {overflowing && (
        <Button
          aria-controls={listId}
          aria-label={t('download.mediaReceipts.scrollNext')}
          className="size-8 shrink-0 text-muted-foreground"
          disabled={!edges.next}
          onClick={() => scrollTabs(1)}
          size="icon"
          title={t('download.mediaReceipts.scrollNext')}
          type="button"
          variant="ghost"
        >
          <ChevronRight aria-hidden="true" className="rtl:rotate-180" />
        </Button>
      )}
    </div>
  )
}
