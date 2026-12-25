import { Button } from '@renderer/components/ui/button'
import { CardContent, CardHeader } from '@renderer/components/ui/card'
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
import { cn } from '@renderer/lib/utils'
import { DownloadEmptyState } from '@vidbee/ui/components/ui/download-empty-state'
import {
  DownloadFilterBar,
  type DownloadFilterItem
} from '@vidbee/ui/components/ui/download-filter-bar'
import { DownloadQueueStatus } from '@vidbee/ui/components/ui/download-queue-status'
import { DownloadSelectionToolbar } from '@vidbee/ui/components/ui/download-selection-toolbar'
import { MappingQueuePanel } from '@vidbee/ui/components/ui/mapping-queue-panel'
import {
  ALL_DOWNLOAD_PLATFORM_FILTER,
  downloadPlatformDisplayLabel,
  listDownloadPlatformCounts,
  matchesDownloadPlatformFilter
} from '@vidbee/ui/lib/download-platform'
import { getDownloadQueueProgress } from '@vidbee/ui/lib/download-queue-progress'
import { prepareDownloadTransferTarget } from '@vidbee/ui/lib/download-transfer-target'
import {
  indexOnlyFansChatOwners,
  indexSavedSocialProfileGroups
} from '@vidbee/ui/lib/saved-social-profile-groups'
import * as Effect from 'effect/Effect'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { ChevronDown, Layers, ListFilter } from 'lucide-react'
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { buildFilePathCandidates } from '../../../../compatibility/shared/utils/download-file'
import { useDownloadOriginContexts } from '../../hooks/use-download-origin-contexts'
import { useDownloadSelection } from '../../hooks/use-download-selection'
import { useExtensionCookieConnection } from '../../hooks/use-extension-cookie-connection'
import { cancelMappingJob, useMappingJobs } from '../../hooks/use-mapping-jobs'
import { takeDownloadListFocus } from '../../lib/download-list-focus'
import { buildDownloadListModel } from '../../lib/download-list-rows'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { buildTranscriptPlaybackInput } from '../../lib/transcript-playback-source'
import { flyCoverToPlaylistButton } from '../../lib/transcript-playlist-fly'
import { partyLinkRequestAtom } from '../../pages/parties/PartyLinkItem'
import { PartyHistoryNotice } from '../../pages/parties/PartyShortcuts'
import { canLinkToParty } from '../../pages/parties/PartyShortcuts.model'
import {
  failureIndexAtom,
  markFailuresSeenAtom,
  savedProfilesAtom
} from '../../store/download-notices'
import type { DownloadRecord } from '../../store/downloads'
import {
  addDownloadAtom,
  downloadsArrayAtom,
  removeHistoryRecordsAtom,
  removeHistoryRecordsByPlaylistAtom
} from '../../store/downloads'
import { settingsAtom } from '../../store/settings'
import { takePlaybackSessionAtom } from '../../store/transcript-playback'
import { addPlaybackPlaylistItemsAtom } from '../../store/transcript-playlist'
import { transcriptMapAtom } from '../../store/transcripts'
import { ScrollArea } from '../ui/scroll-area'
import { DownloadDialog } from './DownloadDialog'
import { isEditableKeyboardTarget } from './DownloadEditableTarget.web.model'
import { DownloadHistoryVirtualList } from './DownloadHistoryVirtualList'
import { StartFailureNotices } from './DownloadNotices'
import {
  type DownloadHistoryConfirmAction,
  downloadHistorySourceFilterOptions,
  downloadListFocusRestoreTimeoutMs,
  resolveDownloadExtensionModel,
  tryFileOperationPaths
} from './DownloadRowOperations.model'
import { DownloadSelectionContextMenuItems } from './DownloadSelectionContextMenuItems'
import { usePlaylistExpanded } from './playlist-expanded-state'
import {
  deleteDownloadHistoryFiles,
  downloadHistoryBackgroundClickClearsSelection,
  downloadHistoryConfirmDialogCopy,
  downloadHistoryContextMenuSelectDecision,
  downloadHistoryFilteredRecords,
  downloadHistoryGroupIds,
  downloadHistoryPruneSelectedIds,
  downloadHistoryRangeIds,
  downloadHistorySelectableIds,
  downloadHistorySelectedRecords,
  downloadHistorySelectionKeyAction,
  downloadHistorySeveralFilesCount,
  downloadHistoryToggleGroup,
  downloadHistoryVisibleIds,
  runDownloadHistoryConfirmAction,
  runDownloadHistoryRetryGroupFailed,
  shouldResetDownloadPlatformFilter
} from './UnifiedDownloadHistoryPresentation.model'

const SOURCE_FILTER_OPTIONS = downloadHistorySourceFilterOptions

type ConfirmAction = DownloadHistoryConfirmAction

const tryFileOperation = async (
  paths: string[],
  operation: (filePath: string) => Promise<boolean>
): Promise<boolean> =>
  Effect.runPromise(
    tryFileOperationPaths(paths, (filePath) =>
      Effect.tryPromise({
        try: () => operation(filePath),
        catch: (error) => error
      }).pipe(Effect.orDie)
    )
  )

const resolveDownloadExtension = resolveDownloadExtensionModel

const FOCUS_RESTORE_TIMEOUT_MS = downloadListFocusRestoreTimeoutMs

interface UnifiedDownloadHistoryProps {
  topContent?: ReactNode
  onOpenSupportedSites?: () => void
  onOpenSettings?: () => void
  onOpenCookiesSettings?: () => void
}

export function UnifiedDownloadHistory({
  topContent,
  onOpenSupportedSites,
  onOpenSettings,
  onOpenCookiesSettings
}: UnifiedDownloadHistoryProps) {
  const { t } = useTranslation()
  const translate = useCallback(
    (key: string, opts?: Record<string, unknown>): string => {
      if (opts === undefined) {
        return t(key)
      }
      const result = t(key, opts as never)
      return typeof result === 'string' ? result : String(result)
    },
    [t]
  )
  const matchDownloadPlatform = useCallback(
    (url: string | null | undefined, filter: string): boolean =>
      matchesDownloadPlatformFilter(url ?? '', filter),
    []
  )
  const allRecords = useAtomValue(downloadsArrayAtom)
  const addDownload = useSetAtom(addDownloadAtom)
  const removeHistoryRecords = useSetAtom(removeHistoryRecordsAtom)
  const removeHistoryRecordsByPlaylist = useSetAtom(removeHistoryRecordsByPlaylistAtom)
  const addPlaylistItems = useSetAtom(addPlaybackPlaylistItemsAtom)
  const takePlaybackSession = useSetAtom(takePlaybackSessionAtom)
  const store = useStore()
  const requestPartyLink = useSetAtom(partyLinkRequestAtom)
  const settings = useAtomValue(settingsAtom)
  const extensionConnection = useExtensionCookieConnection()
  const [platformFilter, setPlatformFilter] = useState(ALL_DOWNLOAD_PLATFORM_FILTER)
  const [savedProfiles, setSavedProfiles] = useAtom(savedProfilesAtom)
  const [originFilter, setOriginFilter] = useState('all')
  const [stopAllOpen, setStopAllOpen] = useState(false)
  const [stoppingAll, setStoppingAll] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled = false
    void Promise.all([
      ipcServices.download.listSocialProfiles(),
      ipcServices.download.listOnlyFansProfiles()
    ])
      .then(([profiles, onlyFansProfiles]) => {
        if (!cancelled) {
          setSavedProfiles({
            onlyFansChatOwners: indexOnlyFansChatOwners(onlyFansProfiles),
            savedProfileGroups: indexSavedSocialProfileGroups(profiles)
          })
        }
      })
      .catch((error: unknown) => logger.warn('Failed to list saved profile groups:', error))
    return () => {
      cancelled = true
    }
  }, [setSavedProfiles])
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const prefixRef = useRef<HTMLDivElement>(null)
  const { latestSingle } = useAtomValue(failureIndexAtom)
  const markFailuresSeen = useSetAtom(markFailuresSeenAtom)

  useEffect(() => markFailuresSeen(latestSingle), [latestSingle, markFailuresSeen])

  const mappingJobs = useMappingJobs()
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
  const queueProgress = useMemo(() => getDownloadQueueProgress(allRecords), [allRecords])

  const handleStopAll = async () => {
    setStoppingAll(true)
    try {
      const result = await ipcServices.download.cancelAllDownloads()
      if (result.failed > 0) {
        toast.error(t('download.stopAllFailed', { count: result.failed }))
      } else {
        toast.success(t('download.jobsStopped', { count: result.cancelled }))
      }
      setStopAllOpen(false)
    } catch (error) {
      logger.error('Failed to stop all downloads:', error)
      toast.error(t('download.stopAllFailed', { count: queueProgress?.active ?? 0 }))
    } finally {
      setStoppingAll(false)
    }
  }

  const platformCounts = useMemo(
    () => listDownloadPlatformCounts(allRecords.map((record) => record.url)),
    [allRecords]
  )

  const filteredRecords = useMemo(
    () =>
      downloadHistoryFilteredRecords(
        allRecords,
        platformFilter,
        originFilter,
        matchDownloadPlatform
      ),
    [allRecords, platformFilter, originFilter]
  )
  const originContexts = useDownloadOriginContexts(allRecords, originFilter, platformFilter)
  const { expand, isExpanded, toggle } = usePlaylistExpanded()
  const listModel = useMemo(
    () =>
      buildDownloadListModel({
        contexts: originContexts,
        filtered: [...filteredRecords],
        isExpanded,
        records: allRecords,
        ...savedProfiles
      }),
    [allRecords, filteredRecords, isExpanded, originContexts, savedProfiles]
  )

  const restoredFocusRef = useRef(false)
  const hasRows = listModel.rows.length > 0
  // Returning from a detail page: reveal the row it was opened from, once.
  useEffect(() => {
    if (restoredFocusRef.current || !(viewport && hasRows)) {
      return
    }
    restoredFocusRef.current = true
    const downloadId = takeDownloadListFocus()
    if (!downloadId) {
      return
    }
    void prepareDownloadTransferTarget(downloadId, {
      align: 'center',
      timeoutMs: FOCUS_RESTORE_TIMEOUT_MS
    })
  }, [hasRows, viewport])

  const visibleHistoryIds = useMemo(
    () => downloadHistoryVisibleIds(filteredRecords),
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
    if (
      !shouldResetDownloadPlatformFilter(
        platformFilter,
        ALL_DOWNLOAD_PLATFORM_FILTER,
        platformCounts
      )
    ) {
      return
    }
    setPlatformFilter(ALL_DOWNLOAD_PLATFORM_FILTER)
  }, [platformCounts, platformFilter])

  const selectableIds = useMemo(
    () => downloadHistorySelectableIds(listModel.locations.keys(), visibleHistoryIds),
    [listModel.locations, visibleHistoryIds]
  )
  const groupIds = useMemo(
    () => downloadHistoryGroupIds(listModel.locations, selectableIds),
    [listModel.locations, selectableIds]
  )
  const rangeIds = useMemo(
    () => downloadHistoryRangeIds(listModel.rows, selectableIds),
    [listModel.rows, selectableIds]
  )
  const {
    allSelected,
    clearSelection,
    selectAll,
    selectedIds,
    selectIds,
    selectItem,
    setSelectedIds,
    toggleSelectAll
  } = useDownloadSelection([...selectableIds], [...rangeIds])
  const selectedCount = selectedIds.size
  const selectedRecords = useMemo(
    () => downloadHistorySelectedRecords(historyRecords, selectableIds, selectedIds),
    [historyRecords, selectableIds, selectedIds]
  )
  const selectionSummary = t('history.selectedCount', { count: selectedCount })

  /** Keep the selection on selected rows and retarget it when opening another row's menu. */
  const handleContextMenuSelect = (id: string): void => {
    const decision = downloadHistoryContextMenuSelectDecision(id, selectedIds, selectableIds)
    if (decision === 'keep') {
      return
    }
    if (decision === 'select') {
      selectItem(id, { toggle: false })
      return
    }
    clearSelection()
  }

  /** Select every finished member of a group, or clear them when all are selected. */
  const handleToggleGroup = (ids: string[]): void => {
    setSelectedIds((previous) => new Set(downloadHistoryToggleGroup(previous, ids)))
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
    const transcriptMap = store.get(transcriptMapAtom)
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
        from: row?.querySelector('.aspect-video')?.getBoundingClientRect() ?? null,
        src: image?.currentSrc || image?.src || firstPlayable.thumbnail || null
      })
    }
    toast.success(t('transcript.player.playlist.addedCount', { count: selectedInOrder.length }))
    clearSelection()
  }

  /**
   * Retry every failed download in one profile or playlist group.
   */
  const handleRetryGroupFailed = async (records: DownloadRecord[]) => {
    await Effect.runPromise(
      runDownloadHistoryRetryGroupFailed({
        records,
        retryDownload: (id) => {
          const record = { id }
          return Effect.tryPromise({
            try: () => ipcServices.download.retryDownload(record.id),
            catch: (error) => error
          }).pipe(Effect.orDie)
        },
        addDownload: (record) =>
          addDownload({
            ...record,
            progress: record.progress ?? { percent: 0 },
            status: record.status ?? 'pending'
          } as DownloadRecord),
        t: translate,
        toast: { info: (key) => toast.info(key), success: (key, opts) => toast.success(key, opts) },
        logError: (error) => logger.error('Failed to retry download:', error)
      })
    )
  }

  const handleRequestDeletePlaylist = (playlistId: string, title: string, ids: string[]) => {
    if (ids.length === 0) {
      return
    }
    setConfirmAction({ type: 'delete-playlist', playlistId, title, ids })
  }

  const pruneSelectedIds = (ids: string[]) => {
    setSelectedIds((prev) => {
      const next = downloadHistoryPruneSelectedIds(prev, ids)
      return next === undefined ? prev : new Set(next)
    })
  }

  const confirmContent = useMemo(
    () => downloadHistoryConfirmDialogCopy(confirmAction, translate),
    [confirmAction, translate]
  )

  // Removing one group can delete far more files than items, so name the number.
  const multiFileCount = useMemo(() => {
    if (confirmAction?.type !== 'delete-selected') {
      return 0
    }
    const ids = new Set(confirmAction.ids)
    return downloadHistorySeveralFilesCount(historyRecords.filter((record) => ids.has(record.id)))
  }, [confirmAction, historyRecords])

  const deleteHistoryFiles = (
    records: DownloadRecord[],
    keeps: (record: DownloadRecord, path: string) => boolean
  ): Promise<{ readonly failed: number; readonly kept: number }> =>
    Effect.runPromise(
      deleteDownloadHistoryFiles({
        records,
        downloadPath: settings.downloadPath,
        keeps,
        // A recorded file is exact. Only older items without one need a guess from the name.
        paths: (record, downloadPath) =>
          record.filePath
            ? [record.filePath]
            : buildFilePathCandidates(
                downloadPath,
                record.title ?? '',
                resolveDownloadExtension(record),
                record.savedFileName
              ),
        remove: (filePaths, record) =>
          Effect.tryPromise({
            try: async () =>
              (await tryFileOperation([...filePaths], (filePath) =>
                ipcServices.fs.deleteFile(filePath)
              )) ||
              // A recorded file that is already gone needs no deletion.
              Boolean(record.filePath && !(await ipcServices.fs.fileExists(record.filePath))),
            catch: (error) => error
          }).pipe(Effect.orDie),
        warn: (failedIds) => logger.warn('Failed to delete some playlist files:', failedIds)
      })
    )

  const handleConfirmAction = async () => {
    if (!confirmAction) {
      return
    }
    setConfirmBusy(true)
    const activeAction = confirmAction
    try {
      await Effect.runPromise(
        runDownloadHistoryConfirmAction({
          confirmAction: activeAction,
          alsoDeleteFiles,
          historyRecords,
          removeHistoryItems: () =>
            Effect.tryPromise({
              try: () => ipcServices.history.removeHistoryItems(confirmAction.ids),
              catch: (error) => error
            }).pipe(Effect.orDie),
          removeHistoryByPlaylist: () =>
            Effect.tryPromise({
              try: async () => {
                if (confirmAction.type !== 'delete-playlist') {
                  return
                }
                await ipcServices.history.removeHistoryByPlaylistId(confirmAction.playlistId)
              },
              catch: (error) => error
            }).pipe(Effect.orDie),
          removeHistoryRecords: (ids) => removeHistoryRecords([...ids]),
          removeHistoryRecordsByPlaylist,
          activeRecords: allRecords.filter((record) => record.entryType !== 'history'),
          deleteHistoryFiles: (records, keeps) =>
            Effect.tryPromise({
              try: () => deleteHistoryFiles([...records] as DownloadRecord[], keeps),
              catch: (error) => error
            }).pipe(Effect.orDie),
          readMemberPaths: (id) =>
            Effect.tryPromise({
              try: async () => (await ipcServices.history.getHistoryById(id))?.memberPaths,
              catch: (error) => error
            }).pipe(Effect.orDie),
          deleteMemberFile: (filePath) =>
            Effect.tryPromise({
              try: () => ipcServices.fs.deleteFile(filePath, true),
              catch: (error) => error
            }).pipe(Effect.orDie),
          onPruneSelected: (ids) => pruneSelectedIds([...ids]),
          t: translate,
          toast: {
            success: (key, opts) => toast.success(key, opts),
            error: (key) => toast.error(key),
            info: (key) => toast.info(key)
          },
          logError: (message, error) => logger.error(message, error)
        })
      )
      setConfirmAction(null)
      setAlsoDeleteFiles(false)
    } catch (error) {
      if (activeAction.type === 'delete-selected') {
        logger.error('Failed to remove selected history items:', error)
        toast.error(t('notifications.itemsRemoveFailed'))
      }
      if (activeAction.type === 'delete-playlist') {
        logger.error('Failed to remove playlist history:', error)
        toast.error(t('notifications.playlistHistoryRemoveFailed'))
      }
    } finally {
      setConfirmBusy(false)
    }
  }

  /** Handle selection shortcuts only while focus belongs to the list or its toolbar. */
  const handleSelectionKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target
    const targetIsElement = target instanceof HTMLElement
    const action = downloadHistorySelectionKeyAction({
      defaultPrevented: event.defaultPrevented,
      confirmActionActive: confirmAction !== null,
      editableTarget: isEditableKeyboardTarget(event.target),
      targetIsElement,
      inListScope:
        targetIsElement &&
        Boolean(
          listRef.current?.contains(target) ||
            target === viewport ||
            target.closest('[data-download-selection-toolbar]')
        ),
      inOverlayRole:
        targetIsElement &&
        Boolean(target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')),
      key: event.key,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      selectedCount,
      selectableCount: selectableIds.length
    })
    if (action === 'clear-selection') {
      event.preventDefault()
      clearSelection()
      listRef.current?.focus({ preventScroll: true })
      return
    }
    if (action === 'select-all') {
      event.preventDefault()
      selectAll()
    }
  }

  /** Clear the selection when clicking unused scrollport space rather than rows or controls. */
  const handleBackgroundClick = (event: MouseEvent<HTMLDivElement>): void => {
    const clears = downloadHistoryBackgroundClickClearsSelection({
      contained: event.target instanceof Node && event.currentTarget.contains(event.target),
      interactiveTarget:
        event.target instanceof Element &&
        Boolean(
          event.target.closest(
            '[data-download-id], [data-download-group-id], button, a, input, [role="checkbox"], [data-download-list-prefix]'
          )
        ),
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey
    })
    if (clears) {
      clearSelection()
      listRef.current?.focus({ preventScroll: true })
    }
  }

  const linkableIds = selectedRecords.filter(canLinkToParty).map((record) => record.id)
  const selectionMenu =
    selectedRecords.length > 0 ? (
      <DownloadSelectionContextMenuItems
        onAddToPlaylist={handleAddSelectedToPlaylist}
        onDelete={handleRequestDeleteSelected}
        records={[...selectedRecords] as DownloadRecord[]}
      />
    ) : undefined

  return (
    // biome-ignore lint/a11y/useSemanticElements: library group scopes keyboard events for the list and floating toolbar
    <div className={cn('flex h-full flex-col')} onKeyDown={handleSelectionKeyDown} role="group">
      <CardHeader className="z-50 gap-4 bg-background p-0 px-6 py-4 backdrop-blur">
        <DownloadFilterBar
          actions={
            <div className="flex items-center gap-2">
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label={t('download.creationSource')}
                    className={cn(
                      'h-7 max-w-40 gap-1.5 rounded-full border border-black/[0.08] px-2.5 text-xs dark:border-white/12 [&_svg]:size-3.5',
                      originFilter === 'all'
                        ? 'text-muted-foreground'
                        : 'border-transparent bg-muted text-foreground'
                    )}
                    data-testid="download-source-filter"
                    size="sm"
                    variant="ghost"
                  >
                    <ListFilter />
                    <span className="truncate">
                      {t(
                        SOURCE_FILTER_OPTIONS.find(([value]) => value === originFilter)?.[1] ??
                          'download.allSources'
                      )}
                    </span>
                    <ChevronDown className="opacity-50" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-40 rounded-xl" sideOffset={6}>
                  <DropdownMenuRadioGroup
                    onValueChange={(value) => {
                      setOriginFilter(value)
                      clearSelection()
                    }}
                    value={originFilter}
                  >
                    {SOURCE_FILTER_OPTIONS.map(([value, label]) => (
                      <DropdownMenuRadioItem
                        className="rounded-lg text-xs"
                        data-source-filter={value}
                        key={value}
                        value={value}
                      >
                        {t(label)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DownloadDialog
                onOpenSettings={onOpenSettings}
                onOpenSupportedSites={onOpenSupportedSites}
              />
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
        {queueProgress && (
          <DownloadQueueStatus
            active={queueProgress.active}
            label={[
              t('download.queueProgress', {
                finished: queueProgress.finished,
                total: queueProgress.total
              }),
              queueProgress.active > queueProgress.paused
                ? t('download.queueActive', {
                    active: queueProgress.active - queueProgress.paused
                  })
                : null,
              queueProgress.paused > 0
                ? t('playlist.groupPaused', { count: queueProgress.paused })
                : null,
              queueProgress.failed > 0
                ? t('download.queueFailed', { count: queueProgress.failed })
                : null,
              queueProgress.cancelled > 0
                ? t('download.queueCancelled', { count: queueProgress.cancelled })
                : null
            ]
              .filter(Boolean)
              .join(' · ')}
            onStopAll={() => setStopAllOpen(true)}
            percent={queueProgress.percent}
            stopLabel={t('download.stopAllJobs')}
            stopping={stoppingAll}
            title={t('download.queueTitle')}
          />
        )}
      </CardHeader>
      <ScrollArea
        className="flex-1 overflow-y-auto"
        viewportProps={{ onClick: handleBackgroundClick }}
        viewportRef={setViewport}
      >
        <CardContent
          className="w-full space-y-3 overflow-x-hidden p-0"
          data-download-transfer-list=""
        >
          <div data-download-list-prefix="" ref={prefixRef}>
            {topContent}
            <StartFailureNotices />
            <MappingQueuePanel
              className="mx-6 mt-4"
              jobs={mappingJobs}
              onCancel={(job) => {
                cancelMappingJob(job.id).catch((error: unknown) => {
                  toast.error(
                    error instanceof Error ? error.message : t('notifications.downloadFailed')
                  )
                })
              }}
              onOpen={(job) => {
                window.dispatchEvent(
                  new CustomEvent('vidbee:open-profile-mapper', { detail: job.profileUrl })
                )
              }}
            />
            {showCookiesTip && (
              <div className="mx-6 mt-4 rounded-xl bg-muted/40 px-6 py-5">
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
          {listModel.rows.length === 0 ? (
            <DownloadEmptyState
              className="mx-6 mb-4"
              hint={t('download.ingestEmptyHint')}
              message={t('download.noItems')}
            />
          ) : (
            <DownloadHistoryVirtualList
              expandPlaylist={expand}
              groupContextMenu={selectionMenu}
              groupIds={groupIds}
              isPlaylistExpanded={isExpanded}
              listRef={listRef}
              model={listModel}
              onContextMenuSelect={handleContextMenuSelect}
              onDeletePlaylist={originFilter === 'all' ? handleRequestDeletePlaylist : undefined}
              onRetryGroupFailed={(records) => {
                void handleRetryGroupFailed(records)
              }}
              onSelectIds={selectIds}
              onToggleGroup={handleToggleGroup}
              onTogglePlaylist={toggle}
              onToggleSelect={selectItem}
              prefixRef={prefixRef}
              selectedIds={selectedIds}
              selectionActive={selectedCount > 0}
              selectionContextMenu={selectedRecords.length > 1 ? selectionMenu : undefined}
              viewport={viewport}
            />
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
            linkToPartyLabel={t('partyMedia.link')}
            onAddToPlaylist={handleAddSelectedToPlaylist}
            onDelete={handleRequestDeleteSelected}
            onLinkToParty={linkableIds.length > 0 ? () => requestPartyLink(linkableIds) : undefined}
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
              <DialogDescription>
                {alsoDeleteFiles && confirmAction?.type === 'delete-selected'
                  ? t('history.confirmDeleteSelectedFilesDescription', {
                      count: confirmAction.ids.length
                    })
                  : confirmContent.description}
              </DialogDescription>
              {confirmAction && <PartyHistoryNotice />}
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
            {alsoDeleteFiles && multiFileCount > 0 && (
              <p className="text-muted-foreground text-sm">
                {t('history.multiFileDeleteCount', { count: multiFileCount })}
              </p>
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
      <Dialog
        onOpenChange={(open) => {
          if (!stoppingAll) {
            setStopAllOpen(open)
          }
        }}
        open={stopAllOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('download.stopAllConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('download.stopAllConfirmDescription', { count: queueProgress?.active ?? 0 })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button disabled={stoppingAll} onClick={() => setStopAllOpen(false)} variant="outline">
              {t('download.cancel')}
            </Button>
            <Button
              disabled={stoppingAll}
              onClick={() => void handleStopAll()}
              variant="destructive"
            >
              {t('download.stopAllJobs')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
