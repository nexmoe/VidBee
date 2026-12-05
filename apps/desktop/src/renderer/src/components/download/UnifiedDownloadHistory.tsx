import { Button } from '@renderer/components/ui/button'
import { CardContent } from '@renderer/components/ui/card'
import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/utils'
import { DownloadEmptyState } from '@vidbee/ui/components/ui/download-empty-state'
import {
  DownloadFilterBar,
  type DownloadFilterItem
} from '@vidbee/ui/components/ui/download-filter-bar'
import { DownloadSelectionToolbar } from '@vidbee/ui/components/ui/download-selection-toolbar'
import {
  ALL_DOWNLOAD_PLATFORM_FILTER,
  downloadPlatformDisplayLabel,
  listDownloadPlatformCounts,
  matchesDownloadPlatformFilter
} from '@vidbee/ui/lib/download-platform'
import { useAtomValue, useSetAtom } from 'jotai'
import { ChevronDown, Layers, LayoutDashboard, LayoutList, ListFilter } from 'lucide-react'
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  buildFilePathCandidates,
  normalizeSavedFileName
} from '../../../../shared/utils/download-file'
import { useDownloadOriginContexts } from '../../hooks/use-download-origin-contexts'
import { useDownloadSelection } from '../../hooks/use-download-selection'
import { useExtensionCookieConnection } from '../../hooks/use-extension-cookie-connection'
import {
  type DownloadListLayout,
  loadDownloadListLayout,
  saveDownloadListLayout
} from '../../lib/download-list-masonry'
import { buildDownloadListModel } from '../../lib/download-list-rows'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { isTaskRecordActive, matchesTaskCategoryFilter } from '../../lib/task-pipeline'
import { buildTranscriptPlaybackInput } from '../../lib/transcript-playback-source'
import { flyCoverToPlaylistButton } from '../../lib/transcript-playlist-fly'
import { agentTasksByDownloadAtom } from '../../store/agent-tasks'
import type { DownloadRecord } from '../../store/downloads'
import {
  downloadsArrayAtom,
  removeHistoryRecordsAtom,
  removeHistoryRecordsByPlaylistAtom
} from '../../store/downloads'
import { settingsAtom } from '../../store/settings'
import { takePlaybackSessionAtom } from '../../store/transcript-playback'
import { addPlaybackPlaylistItemsAtom } from '../../store/transcript-playlist'
import { transcriptMapAtom } from '../../store/transcripts'
import { ScrollArea } from '../ui/scroll-area'
import { DownloadHistoryMasonryList } from './DownloadHistoryMasonryList'
import { DownloadHistoryVirtualList } from './DownloadHistoryVirtualList'
import { DownloadSelectionContextMenuItems } from './DownloadSelectionContextMenuItems'
import { usePlaylistExpanded } from './playlist-expanded-state'

const SOURCE_FILTER_OPTIONS = [
  ['all', 'download.allSources'],
  ['manual', 'download.createdManually'],
  ['agent', 'download.createdByAgent'],
  ['subscription', 'download.createdBySubscription']
] as const

const TASK_FILTER_OPTIONS = [
  ['all', 'download.taskQueue.filters.all'],
  ['active', 'download.taskQueue.filters.active'],
  ['download', 'download.taskQueue.filters.download'],
  ['transcript', 'download.taskQueue.filters.transcript'],
  ['media', 'download.taskQueue.filters.media']
] as const

type ConfirmAction =
  | { type: 'delete-selected'; ids: string[] }
  | { type: 'delete-playlist'; playlistId: string; title: string; ids: string[] }

const tryFileOperation = async (
  paths: string[],
  operation: (filePath: string) => Promise<boolean>
): Promise<boolean> => {
  for (const filePath of paths) {
    const success = await operation(filePath)
    if (success) {
      return true
    }
  }
  return false
}

const getSavedFileExtension = (fileName?: string): string | undefined => {
  const normalized = normalizeSavedFileName(fileName)
  if (!normalized) {
    return undefined
  }
  if (!normalized.includes('.')) {
    return undefined
  }
  const ext = normalized.split('.').pop()
  return ext?.toLowerCase()
}

const resolveDownloadExtension = (download: DownloadRecord): string => {
  const savedExt = getSavedFileExtension(download.savedFileName)
  if (savedExt) {
    return savedExt
  }
  const selectedExt = download.selectedFormat?.ext?.toLowerCase()
  if (selectedExt) {
    return selectedExt
  }
  return download.type === 'audio' ? 'mp3' : 'mp4'
}

/** Ignore native text selection and editable controls when handling list shortcuts. */
const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target && target instanceof HTMLElement)) {
    return false
  }
  if (target.isContentEditable) {
    return true
  }
  const tagName = target.tagName
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT'
}

/** Render one compact library filter with a single selected option. */
function DownloadHistoryFilter<Value extends string>({
  name,
  label,
  options,
  value,
  onChange
}: {
  name: 'source' | 'task'
  label: string
  options: readonly [readonly [Value, string], ...(readonly [Value, string])[]]
  value: Value
  onChange: (value: Value) => void
}) {
  const { t } = useTranslation()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={label}
          className={cn(
            'h-7 max-w-40 gap-1.5 rounded-full border border-black/[0.08] px-2.5 text-xs dark:border-white/12 [&_svg]:size-3.5',
            value === 'all'
              ? 'text-muted-foreground'
              : 'border-transparent bg-muted text-foreground'
          )}
          data-testid={`download-${name}-filter`}
          size="sm"
          variant="ghost"
        >
          <ListFilter />
          <span className="truncate">
            {t(options.find(([option]) => option === value)?.[1] ?? options[0][1])}
          </span>
          <ChevronDown className="opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40 rounded-xl" sideOffset={6}>
        <DropdownMenuRadioGroup
          onValueChange={(nextValue) => {
            const option = options.find(([key]) => key === nextValue)
            if (option) {
              onChange(option[0])
            }
          }}
          value={value}
        >
          {options.map(([key, optionLabel]) => (
            <DropdownMenuRadioItem
              className="rounded-lg text-xs"
              data-source-filter={name === 'source' ? key : undefined}
              data-task-filter={name === 'task' ? key : undefined}
              key={key}
              value={key}
            >
              {t(optionLabel)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface UnifiedDownloadHistoryProps {
  topContent?: ReactNode
  onOpenSettings?: () => void
  onOpenCookiesSettings?: () => void
}

/** Render the desktop library with shared filtering and selection across layouts. */
export function UnifiedDownloadHistory({
  topContent,
  onOpenSettings,
  onOpenCookiesSettings
}: UnifiedDownloadHistoryProps) {
  const { t } = useTranslation()
  const allRecords = useAtomValue(downloadsArrayAtom)
  const transcriptMap = useAtomValue(transcriptMapAtom)
  const agentTasksByDownload = useAtomValue(agentTasksByDownloadAtom)
  const removeHistoryRecords = useSetAtom(removeHistoryRecordsAtom)
  const removeHistoryRecordsByPlaylist = useSetAtom(removeHistoryRecordsByPlaylistAtom)
  const addPlaylistItems = useSetAtom(addPlaybackPlaylistItemsAtom)
  const takePlaybackSession = useSetAtom(takePlaybackSessionAtom)
  const settings = useAtomValue(settingsAtom)
  const extensionConnection = useExtensionCookieConnection()
  const [platformFilter, setPlatformFilter] = useState(ALL_DOWNLOAD_PLATFORM_FILTER)
  const [originFilter, setOriginFilter] = useState<(typeof SOURCE_FILTER_OPTIONS)[number][0]>('all')
  const [taskFilter, setTaskFilter] = useState<(typeof TASK_FILTER_OPTIONS)[number][0]>('all')
  const [layout, setLayout] = useState<DownloadListLayout>(loadDownloadListLayout)
  const listRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const prefixRef = useRef<HTMLDivElement>(null)
  const filterBarRef = useRef<HTMLDivElement>(null)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [alsoDeleteFiles, setAlsoDeleteFiles] = useState(false)
  const alsoDeleteFilesId = useId()
  const hasCookieConfig = useMemo(() => {
    const cookiesPath = settings.cookiesPath?.trim()
    if (cookiesPath) {
      return true
    }
    const browserSetting = settings.browserForCookies?.trim()
    return Boolean(browserSetting && browserSetting !== 'none')
  }, [settings.browserForCookies, settings.cookiesPath])
  const showCookiesTip = !(hasCookieConfig || extensionConnection.connected)
  const canOpenCookiesSettings = Boolean(onOpenCookiesSettings ?? onOpenSettings)

  const historyRecords = useMemo(
    () => allRecords.filter((record) => record.entryType === 'history'),
    [allRecords]
  )

  const platformCounts = useMemo(
    () => listDownloadPlatformCounts(allRecords.map((record) => record.url)),
    [allRecords]
  )

  const filteredRecords = useMemo(() => {
    return allRecords.filter(
      (record) =>
        matchesDownloadPlatformFilter(record.url, platformFilter) &&
        (originFilter === 'all' || (record.origin ?? 'manual') === originFilter) &&
        matchesTaskCategoryFilter(
          taskFilter,
          record,
          transcriptMap[record.id],
          agentTasksByDownload[record.id]
        )
    )
  }, [agentTasksByDownload, allRecords, originFilter, platformFilter, taskFilter, transcriptMap])
  const originContexts = useDownloadOriginContexts(allRecords, originFilter, platformFilter)
  const { expand, isExpanded, toggle } = usePlaylistExpanded()
  const historyList = useMemo(() => {
    const contexts = originContexts.filter((record) =>
      matchesTaskCategoryFilter(
        taskFilter,
        record,
        transcriptMap[record.id],
        agentTasksByDownload[record.id]
      )
    )
    const input = {
      contexts,
      filtered: filteredRecords,
      isExpanded,
      records: allRecords
    }
    if (layout === 'masonry') {
      return { layout, model: buildDownloadListModel(input) }
    }
    const activeIds = new Set(
      [...filteredRecords, ...contexts]
        .filter((record) =>
          isTaskRecordActive(record, transcriptMap[record.id], agentTasksByDownload[record.id])
        )
        .map((record) => record.id)
    )
    return { layout, model: buildDownloadListModel({ ...input, activeIds }) }
  }, [
    agentTasksByDownload,
    allRecords,
    filteredRecords,
    isExpanded,
    layout,
    originContexts,
    taskFilter,
    transcriptMap
  ])
  const listModel = historyList.model

  const visibleHistoryIds = useMemo(
    () =>
      filteredRecords.filter((record) => record.entryType === 'history').map((record) => record.id),
    [filteredRecords]
  )

  const filters = useMemo((): DownloadFilterItem<string>[] => {
    const items: DownloadFilterItem<string>[] = [
      {
        key: ALL_DOWNLOAD_PLATFORM_FILTER,
        label: t('download.all'),
        count: allRecords.length,
        icon: <Layers className="size-3.5" />
      }
    ]
    for (const platform of platformCounts) {
      items.push({
        key: platform.key,
        label: downloadPlatformDisplayLabel(platform, {
          local: t('download.localSource'),
          other: t('download.otherSource')
        }),
        count: platform.count,
        domain: platform.domain
      })
    }
    return items
  }, [allRecords.length, platformCounts, t])

  useEffect(() => {
    if (platformFilter === ALL_DOWNLOAD_PLATFORM_FILTER) {
      return
    }
    if (platformCounts.some((platform) => platform.key === platformFilter)) {
      return
    }
    setPlatformFilter(ALL_DOWNLOAD_PLATFORM_FILTER)
  }, [platformCounts, platformFilter])

  const selectableIds = useMemo(() => {
    const matchingHistory = new Set(visibleHistoryIds)
    return [...listModel.locations.keys()].filter((id) => matchingHistory.has(id))
  }, [listModel.locations, visibleHistoryIds])
  const rangeIds = useMemo(() => {
    const selectable = new Set(selectableIds)
    return listModel.rows.flatMap((row) =>
      row.kind === 'task' && selectable.has(row.record.id) ? [row.record.id] : []
    )
  }, [listModel.rows, selectableIds])
  const {
    allSelected,
    clearSelection,
    selectAll,
    selectedIds,
    selectIds,
    selectItem,
    setSelectedIds,
    toggleSelectAll
  } = useDownloadSelection(selectableIds, rangeIds)
  const selectedCount = selectedIds.size
  const selectedRecords = useMemo(() => {
    const byId = new Map(historyRecords.map((record) => [record.id, record]))
    return selectableIds.flatMap((id) => {
      const record = byId.get(id)
      return record && selectedIds.has(id) ? [record] : []
    })
  }, [historyRecords, selectableIds, selectedIds])
  const selectionSummary = t('history.selectedCount', { count: selectedCount })

  /** Keep the selection on selected rows and retarget it when opening another row's menu. */
  const handleContextMenuSelect = (id: string): void => {
    if (selectedIds.has(id)) {
      return
    }
    if (selectableIds.includes(id)) {
      selectItem(id, { toggle: false })
    } else {
      clearSelection()
    }
  }

  /** Confirm removal of the same selection used by the toolbar and context menu. */
  const handleRequestDeleteSelected = () => {
    if (selectedIds.size === 0) {
      return
    }
    setAlsoDeleteFiles(false)
    setConfirmAction({ type: 'delete-selected', ids: Array.from(selectedIds) })
  }

  /**
   * Queue the selected downloads and start the first playable item.
   */
  const handleAddSelectedToPlaylist = (): void => {
    const selectedInOrder = selectedRecords.map((record) => record.id)
    if (selectedInOrder.length === 0) {
      return
    }
    addPlaylistItems(selectedInOrder)
    const recordsById = new Map(historyRecords.map((record) => [record.id, record]))
    const firstPlayable = selectedInOrder
      .map((id) => recordsById.get(id) ?? null)
      .find((record) => {
        if (!record) {
          return false
        }
        return Boolean(
          buildTranscriptPlaybackInput({
            download: record,
            downloadId: record.id,
            fallbackTitle: record.title,
            snapshot: transcriptMap[record.id] ?? null
          }).filePath
        )
      })
    if (firstPlayable) {
      const playbackInput = buildTranscriptPlaybackInput({
        download: firstPlayable,
        downloadId: firstPlayable.id,
        fallbackTitle: firstPlayable.title,
        snapshot: transcriptMap[firstPlayable.id] ?? null
      })
      takePlaybackSession(playbackInput)
      const row = listRef.current?.querySelector(`[data-download-id="${firstPlayable.id}"]`)
      const image = row?.querySelector('img')
      flyCoverToPlaylistButton({
        from:
          row
            ?.querySelector('[data-download-transfer-cover], .aspect-video')
            ?.getBoundingClientRect() ?? null,
        src: image?.currentSrc || image?.src || firstPlayable.thumbnail || null
      })
    }
    toast.success(t('transcript.player.playlist.addedCount', { count: selectedInOrder.length }))
    clearSelection()
  }

  const handleRequestDeletePlaylist = (playlistId: string, title: string, ids: string[]) => {
    if (ids.length === 0) {
      return
    }
    setConfirmAction({ type: 'delete-playlist', playlistId, title, ids })
  }

  const pruneSelectedIds = (ids: string[]) => {
    if (ids.length === 0) {
      return
    }
    setSelectedIds((prev) => {
      const next = new Set(prev)
      let changed = false
      ids.forEach((id) => {
        if (next.delete(id)) {
          changed = true
        }
      })
      return changed ? next : prev
    })
  }

  const confirmContent = useMemo(() => {
    if (!confirmAction) {
      return null
    }
    switch (confirmAction.type) {
      case 'delete-selected': {
        return {
          title: t('history.confirmDeleteSelectedTitle'),
          description: t('history.confirmDeleteSelectedDescription', {
            count: confirmAction.ids.length
          }),
          actionLabel: t('history.removeAction')
        }
      }
      case 'delete-playlist': {
        return {
          title: t('history.confirmDeletePlaylistTitle'),
          description: t('history.confirmDeletePlaylistDescription', {
            count: confirmAction.ids.length,
            title: confirmAction.title
          }),
          actionLabel: t('history.removeAction')
        }
      }
      default:
        return null
    }
  }, [confirmAction, t])

  const deleteHistoryFiles = async (records: DownloadRecord[]) => {
    const failedIds: string[] = []
    for (const record of records) {
      if (!record.title) {
        continue
      }
      const downloadPath = record.downloadPath || settings.downloadPath
      if (!downloadPath) {
        continue
      }
      const formatForPath = resolveDownloadExtension(record)
      const filePaths = buildFilePathCandidates(
        downloadPath,
        record.title,
        formatForPath,
        record.savedFileName
      )
      const deleted = await tryFileOperation(filePaths, (filePath) =>
        ipcServices.fs.deleteFile(filePath)
      )
      if (!deleted) {
        failedIds.push(record.id)
      }
    }
    if (failedIds.length > 0) {
      logger.warn('Failed to delete some playlist files:', failedIds)
    }
  }

  const handleConfirmAction = async () => {
    if (!confirmAction) {
      return
    }
    setConfirmBusy(true)
    try {
      if (confirmAction.type === 'delete-selected') {
        await ipcServices.history.removeHistoryItems(confirmAction.ids)
        removeHistoryRecords(confirmAction.ids)
        if (alsoDeleteFiles) {
          const idSet = new Set(confirmAction.ids)
          const recordsToDelete = historyRecords.filter((record) => idSet.has(record.id))
          await deleteHistoryFiles(recordsToDelete)
        }
        pruneSelectedIds(confirmAction.ids)
        toast.success(t('notifications.itemsRemoved', { count: confirmAction.ids.length }))
      }
      if (confirmAction.type === 'delete-playlist') {
        const idSet = new Set(confirmAction.ids)
        const playlistRecords = historyRecords.filter((record) => idSet.has(record.id))
        await ipcServices.history.removeHistoryByPlaylistId(confirmAction.playlistId)
        removeHistoryRecordsByPlaylist(confirmAction.playlistId)
        await deleteHistoryFiles(playlistRecords)
        pruneSelectedIds(confirmAction.ids)
        toast.success(
          t('notifications.playlistHistoryRemoved', { count: confirmAction.ids.length })
        )
      }
      setConfirmAction(null)
      setAlsoDeleteFiles(false)
    } catch (error) {
      if (confirmAction.type === 'delete-selected') {
        logger.error('Failed to remove selected history items:', error)
        toast.error(t('notifications.itemsRemoveFailed'))
      }
      if (confirmAction.type === 'delete-playlist') {
        logger.error('Failed to remove playlist history:', error)
        toast.error(t('notifications.playlistHistoryRemoveFailed'))
      }
    } finally {
      setConfirmBusy(false)
    }
  }

  /** Handle selection shortcuts only while focus belongs to the list or its toolbar. */
  const handleSelectionKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || confirmAction || isEditableTarget(event.target)) {
      return
    }
    const target = event.target
    if (!(target instanceof HTMLElement)) {
      return
    }
    if (
      !(
        listRef.current?.contains(target) ||
        target === viewport ||
        target.closest('[data-download-selection-toolbar]')
      )
    ) {
      return
    }
    if (target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) {
      return
    }
    if (event.key === 'Escape' && selectedCount > 0) {
      event.preventDefault()
      clearSelection()
      listRef.current?.focus({ preventScroll: true })
    } else if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === 'a' &&
      selectableIds.length > 0
    ) {
      event.preventDefault()
      selectAll()
    }
  }

  /** Switch between the default list layout and the masonry waterfall layout, persisting locally. */
  const handleLayoutChange = (nextLayout: DownloadListLayout): void => {
    setLayout(nextLayout)
    saveDownloadListLayout(nextLayout)
  }

  /** Clear the selection when clicking unused scrollport space rather than rows or controls. */
  const handleBackgroundClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) {
      return
    }
    if (
      event.target instanceof Element &&
      event.target.closest(
        '[data-download-id], button, a, input, [role="checkbox"], [data-download-list-prefix], [data-download-filter-bar]'
      )
    ) {
      return
    }
    if (!(event.metaKey || event.ctrlKey || event.shiftKey)) {
      clearSelection()
      listRef.current?.focus({ preventScroll: true })
    }
  }

  const listProps = {
    expandPlaylist: expand,
    isPlaylistExpanded: isExpanded,
    listRef,
    onContextMenuSelect: handleContextMenuSelect,
    onDeletePlaylist:
      originFilter === 'all' && taskFilter === 'all' ? handleRequestDeletePlaylist : undefined,
    onSelectIds: selectIds,
    onTogglePlaylist: toggle,
    onToggleSelect: selectItem,
    prefixRef,
    selectedIds,
    selectionActive: selectedCount > 0,
    selectionContextMenu:
      selectedRecords.length > 1 ? (
        <DownloadSelectionContextMenuItems
          onAddToPlaylist={handleAddSelectedToPlaylist}
          onDelete={handleRequestDeleteSelected}
          records={selectedRecords}
        />
      ) : undefined,
    stickyHeaderRef: filterBarRef,
    viewport
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: library group scopes keyboard events for the list and floating toolbar
    <div className={cn('flex h-full flex-col')} onKeyDown={handleSelectionKeyDown} role="group">
      <ScrollArea
        className="flex-1 overflow-y-auto"
        viewportProps={{ onClick: handleBackgroundClick }}
        viewportRef={setViewport}
      >
        <CardContent className="w-full overflow-x-clip p-0" data-download-transfer-list="">
          <div
            className={topContent || showCookiesTip ? 'pb-2' : undefined}
            data-download-list-prefix=""
            ref={prefixRef}
          >
            {topContent}
            {showCookiesTip && (
              <div
                className={cn('mx-6 mb-4 rounded-xl bg-muted/40 px-6 py-5', !topContent && 'mt-4')}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col items-start gap-2.5">
                    <div className="space-y-1">
                      <p className="font-bold text-[10px] text-muted-foreground/70 uppercase tracking-wider">
                        {t('history.cookiesTipTitle')}
                      </p>
                      <p className="max-w-[540px] text-foreground/85 text-sm leading-relaxed">
                        <Trans
                          components={{
                            strong: <strong className="font-semibold text-foreground" />
                          }}
                          i18nKey="history.cookiesTipDescription"
                        />
                      </p>
                    </div>
                    <Button
                      className="h-8 rounded-lg px-4 font-medium text-xs"
                      disabled={!canOpenCookiesSettings}
                      onClick={() => {
                        if (onOpenCookiesSettings) {
                          onOpenCookiesSettings()
                          return
                        }
                        onOpenSettings?.()
                      }}
                      size="sm"
                      variant="secondary"
                    >
                      {t('history.cookiesTipCta')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div
            className="sticky top-0 z-40 bg-background/95 px-6 py-3 backdrop-blur"
            data-download-filter-bar=""
            ref={filterBarRef}
          >
            <DownloadFilterBar
              actions={
                <div className="flex items-center gap-2">
                  <DownloadHistoryFilter
                    label={t('download.creationSource')}
                    name="source"
                    onChange={(value) => {
                      setOriginFilter(value)
                      clearSelection()
                    }}
                    options={SOURCE_FILTER_OPTIONS}
                    value={originFilter}
                  />
                  <DownloadHistoryFilter
                    label={t('download.taskQueue.filterLabel')}
                    name="task"
                    onChange={(value) => {
                      setTaskFilter(value)
                      clearSelection()
                    }}
                    options={TASK_FILTER_OPTIONS}
                    value={taskFilter}
                  />
                  {/* biome-ignore lint/a11y/useSemanticElements: segmented layout switcher groups two pressed toggle buttons */}
                  <div
                    aria-label={t('download.layout')}
                    className="relative grid h-7 grid-cols-2 items-center rounded-full border border-black/[0.08] bg-muted/40 p-0.5 dark:border-white/12"
                    data-testid="download-layout-toggle"
                    role="group"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'pointer-events-none absolute inset-y-0.5 start-0.5 w-[calc(50%-2px)] rounded-full bg-surface-3 shadow-surface-2 duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-safe:transition-transform',
                        layout === 'masonry'
                          ? 'translate-x-full rtl:-translate-x-full'
                          : 'translate-x-0'
                      )}
                    />
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          aria-label={t('download.layoutList')}
                          aria-pressed={layout === 'list'}
                          className={cn(
                            'relative z-10 inline-flex h-full w-7 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-1',
                            layout === 'list'
                              ? 'text-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                          data-layout-mode="list"
                          onClick={() => handleLayoutChange('list')}
                          type="button"
                        >
                          <LayoutList aria-hidden="true" className="size-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent sideOffset={6}>{t('download.layoutList')}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          aria-label={t('download.layoutMasonry')}
                          aria-pressed={layout === 'masonry'}
                          className={cn(
                            'relative z-10 inline-flex h-full w-7 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-1',
                            layout === 'masonry'
                              ? 'text-foreground'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                          data-layout-mode="masonry"
                          onClick={() => handleLayoutChange('masonry')}
                          type="button"
                        >
                          <LayoutDashboard aria-hidden="true" className="size-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent sideOffset={6}>{t('download.layoutMasonry')}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              }
              activeFilter={platformFilter}
              filters={filters}
              onFilterChange={(value) => {
                setPlatformFilter(value)
                clearSelection()
              }}
              overflowLabel={t('download.morePlatforms')}
            />
          </div>
          {listModel.rows.length === 0 ? (
            <DownloadEmptyState
              className="mx-6 mb-4"
              hint={t('download.ingestEmptyHint')}
              message={t('download.noItems')}
            />
          ) : historyList.layout === 'masonry' ? (
            <DownloadHistoryMasonryList {...listProps} model={historyList.model} />
          ) : (
            <DownloadHistoryVirtualList {...listProps} model={historyList.model} />
          )}
        </CardContent>
      </ScrollArea>
      {selectedCount > 0 && (
        <div
          className="fixed bottom-[calc(1rem+var(--playback-bar-height,0px))] left-1/2 z-40 -translate-x-1/2 sm:right-6 sm:left-auto sm:translate-x-0"
          data-download-selection-toolbar=""
        >
          <DownloadSelectionToolbar
            addToPlaylistLabel={t('transcript.player.playlist.add')}
            allSelected={allSelected}
            clearLabel={t('history.clearSelection')}
            countLabel={selectionSummary}
            deleteLabel={t('history.deleteSelected')}
            onAddToPlaylist={handleAddSelectedToPlaylist}
            onDelete={handleRequestDeleteSelected}
            onToggleSelectAll={toggleSelectAll}
            selectAllLabel={t('history.selectAll')}
          />
        </div>
      )}
      <Dialog
        onOpenChange={(open) => {
          if (!(open || confirmBusy)) {
            setConfirmAction(null)
            setAlsoDeleteFiles(false)
          }
        }}
        open={Boolean(confirmAction)}
      >
        {confirmContent && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{confirmContent.title}</DialogTitle>
              <DialogDescription>{confirmContent.description}</DialogDescription>
            </DialogHeader>
            {confirmAction?.type === 'delete-selected' && (
              <div className="flex items-center space-x-2">
                <Checkbox
                  checked={alsoDeleteFiles}
                  id={alsoDeleteFilesId}
                  onCheckedChange={(checked) => setAlsoDeleteFiles(checked === true)}
                />
                <label
                  className="cursor-pointer font-medium text-sm leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                  htmlFor={alsoDeleteFilesId}
                >
                  {t('history.alsoDeleteFiles')}
                </label>
              </div>
            )}
            <DialogFooter>
              <Button
                disabled={confirmBusy}
                onClick={() => {
                  setConfirmAction(null)
                  setAlsoDeleteFiles(false)
                }}
                variant="outline"
              >
                {t('download.cancel')}
              </Button>
              <Button disabled={confirmBusy} onClick={handleConfirmAction} variant="destructive">
                {confirmContent.actionLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
