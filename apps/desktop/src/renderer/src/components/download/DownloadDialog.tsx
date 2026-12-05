import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { DownloadDialogLayout } from '@renderer/components/ui/download-dialog-layout'
import { Label } from '@renderer/components/ui/label'
import type { HomeMediaTransformRequest } from '@shared/media-transform'
import { isTranscriptWorkflowSkill } from '@shared/transcript-workflow'
import type { DesktopDownloadType, PlaylistInfo } from '@shared/types'
import {
  buildAudioFormatPreference,
  buildPreferredDownloadOptions,
  buildVideoFormatPreference
} from '@shared/utils/format-preferences'
import { buildPendingDownloadItem } from '@shared/utils/pending-download'
import { buildVideoInfoDownloadMetadata } from '@shared/utils/video-info-metadata'
import {
  ONE_CLICK_CONTAINER_OPTIONS,
  type OneClickContainerOption,
  resolvePlaylistContainerFormat
} from '@vidbee/downloader-core/format-preferences'
import {
  buildSingleVideoFormatSelector,
  isMuxedVideoFormat
} from '@vidbee/downloader-core/format-selector'
import { DownloadContainerSelect } from '@vidbee/ui/components/ui/download-container-select'
import { useDownloadTransfer } from '@vidbee/ui/components/ui/download-transfer'
import { WebmThumbnailNotice } from '@vidbee/ui/components/ui/webm-thumbnail-notice'
import {
  createMetadataRequestCoordinator,
  hasPlaylistEntries
} from '@vidbee/ui/lib/download-metadata'
import { classifyIngestText } from '@vidbee/ui/lib/ingest'
import { isPlaylistLikeUrl } from '@vidbee/ui/lib/url-kind'
import { useHomeIngest } from '@vidbee/ui/lib/use-home-ingest'
import { useAtom, useSetAtom } from 'jotai'
import { FolderOpen, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useImportLocalMedia } from '../../hooks/use-import-local-media'
import { useUrlPreviewThumbnail } from '../../hooks/use-url-preview-thumbnail'
import { resolveDownloadTargetUrl } from '../../lib/download-url'
import { ipcEvents, ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { addDownloadAtom, removeDownloadAtom } from '../../store/downloads'
import { loadSettingsAtom, saveSettingAtom, settingsAtom } from '../../store/settings'
import {
  clearVideoInfoAtom,
  currentVideoInfoAtom,
  currentVideoInfoSourceUrlAtom,
  fetchVideoInfoAtom,
  pendingDownloadLinksAtom,
  videoInfoCommandAtom,
  videoInfoErrorAtom,
  videoInfoLoadingAtom
} from '../../store/video'
import { HomeDownloadComposer } from './HomeDownloadComposer'
import {
  DEFAULT_MEDIA_TRANSFORM_SETTINGS,
  getHomeMediaTransformOptions,
  HomeMediaTransformOptions
} from './HomeMediaTransformOptions'
import { findHomeReceipt, type HomeReceipt, type HomeReceiptId } from './home-receipts'
import { PlaylistDownload } from './PlaylistDownload'
import { SingleVideoDownload, type SingleVideoState } from './SingleVideoDownload'

const HOME_INPUT_PRESET_STORAGE_KEY = 'vidbee.home-input-preset'

/** Restore a supported receipt before rendering the homepage. */
function loadHomeReceipt(): HomeReceiptId {
  try {
    return findHomeReceipt(localStorage.getItem(HOME_INPUT_PRESET_STORAGE_KEY))?.id ?? 'download'
  } catch {
    return 'download'
  }
}

/** Handle homepage submissions and display format options for guided downloads. */
export function DownloadDialog() {
  const { contentRef, popoverRef: composerRef, transferToList } = useDownloadTransfer()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [activeReceipt, setActiveReceipt] = useState(loadHomeReceipt)
  const receipt = findHomeReceipt(activeReceipt)
  const mediaReceipt = receipt?.kind === 'media' ? receipt.id : null
  const [mediaSettings, setMediaSettings] = useState(DEFAULT_MEDIA_TRANSFORM_SETTINGS)
  const [localFiles, setLocalFiles] = useState<string[]>([])
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [queuedDownloadId, setQueuedDownloadId] = useState<string | null>(null)
  const submittingRef = useRef(false)
  const [addUrlValue, setAddUrlValue] = useState('')
  const [pendingLinks, setPendingLinks] = useAtom(pendingDownloadLinksAtom)
  const [forcedPlaylists, setForcedPlaylists] = useState<string[]>([])
  const [videoInfo, _setVideoInfo] = useAtom(currentVideoInfoAtom)
  const [videoInfoSourceUrl] = useAtom(currentVideoInfoSourceUrlAtom)
  const [videoInfoCommand] = useAtom(videoInfoCommandAtom)
  const [loading] = useAtom(videoInfoLoadingAtom)
  const [error] = useAtom(videoInfoErrorAtom)
  const [settings] = useAtom(settingsAtom)
  const fetchVideoInfo = useSetAtom(fetchVideoInfoAtom)
  const clearVideoInfo = useSetAtom(clearVideoInfoAtom)
  const loadSettings = useSetAtom(loadSettingsAtom)
  const addDownload = useSetAtom(addDownloadAtom)
  const removeDownload = useSetAtom(removeDownloadAtom)
  const saveSetting = useSetAtom(saveSettingAtom)
  const { applyImportResult } = useImportLocalMedia()

  /** Remember manual choices without persisting temporary deep-link changes. */
  const handleReceiptChange = (next: HomeReceiptId): void => {
    setActiveReceipt(next)
    try {
      localStorage.setItem(HOME_INPUT_PRESET_STORAGE_KEY, next)
    } catch {
      // The selected tab still works when storage is unavailable.
    }
  }

  // A submitted multiline draft can change the height of the composer and move the list.
  useLayoutEffect(() => {
    if (queuedDownloadId) {
      transferToList(queuedDownloadId, composerRef.current, false)
    }
  }, [composerRef, queuedDownloadId, transferToList])

  const [url, setUrl] = useState('')
  const [activeTab, setActiveTab] = useState<'single' | 'playlist'>('single')

  // Single video state
  const [singleVideoState, setSingleVideoState] = useState<SingleVideoState>({
    title: '',
    activeTab: 'video',
    selectedVideoFormat: '',
    selectedAudioFormat: '',
    customDownloadPath: '',
    startTime: '',
    endTime: '',
    selectedContainer: undefined,
    selectedCodec: undefined,
    selectedFps: undefined
  })

  // Playlist states
  const downloadTypeId = useId()
  const advancedOptionsId = useId()
  const [playlistUrl, setPlaylistUrl] = useState('')
  const [downloadType, setDownloadType] = useState<DesktopDownloadType>('video')
  const [playlistContainer, setPlaylistContainer] = useState<OneClickContainerOption>()
  const [startIndex, setStartIndex] = useState('1')
  const [endIndex, setEndIndex] = useState('')
  const [playlistCustomDownloadPath, setPlaylistCustomDownloadPath] = useState('')
  const [playlistInfo, setPlaylistInfo] = useState<PlaylistInfo | null>(null)
  const [playlistPreviewLoading, setPlaylistPreviewLoading] = useState(false)
  const [playlistDownloadLoading, setPlaylistDownloadLoading] = useState(false)
  const [playlistPreviewError, setPlaylistPreviewError] = useState<string | null>(null)
  const playlistBusy = playlistPreviewLoading || playlistDownloadLoading
  const [advancedOptionsOpen, setAdvancedOptionsOpen] = useState(false)
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(new Set())
  const lockDialogHeight = activeTab === 'playlist' && playlistPreviewLoading

  const computePlaylistRange = useCallback(
    (info: PlaylistInfo) => {
      const parsedStart = Math.max(Number.parseInt(startIndex, 10) || 1, 1)
      const rawEnd = endIndex ? Math.max(Number.parseInt(endIndex, 10), parsedStart) : undefined
      const start = info.entryCount > 0 ? Math.min(parsedStart, info.entryCount) : parsedStart
      const endValue =
        rawEnd === undefined
          ? undefined
          : info.entryCount > 0
            ? Math.min(rawEnd, info.entryCount)
            : rawEnd
      return { start, end: endValue }
    },
    [startIndex, endIndex]
  )

  const selectedPlaylistEntries = useMemo(() => {
    if (!playlistInfo) {
      return []
    }
    // If manual selection is active (has selected entries), use that
    if (selectedEntryIds.size > 0) {
      return playlistInfo.entries.filter((entry) => selectedEntryIds.has(entry.id))
    }
    // Otherwise, use range-based selection
    const range = computePlaylistRange(playlistInfo)
    const previewEnd = range.end ?? playlistInfo.entryCount
    return playlistInfo.entries.filter(
      (entry) => entry.index >= range.start && entry.index <= previewEnd
    )
  }, [playlistInfo, computePlaylistRange, selectedEntryIds])

  const [metadataRequests] = useState(createMetadataRequestCoordinator)

  const invalidateMetadataRequests = useCallback(() => {
    metadataRequests.invalidate()
    clearVideoInfo()
  }, [clearVideoInfo, metadataRequests])

  useEffect(() => () => invalidateMetadataRequests(), [invalidateMetadataRequests])

  const fetchPlaylistInfo = useCallback(
    async (targetUrl: string) => {
      const requestId = metadataRequests.beginRequest()
      setPlaylistInfo(null)
      setSelectedEntryIds(new Set())
      setPlaylistPreviewError(null)
      setPlaylistPreviewLoading(true)
      try {
        const info = await ipcServices.download.getPlaylistInfo(targetUrl)
        if (!metadataRequests.isCurrentRequest(requestId)) {
          return
        }
        if (!hasPlaylistEntries(info)) {
          setPlaylistPreviewError(t('playlist.noEntries'))
          return
        }
        setPlaylistInfo(info)
        toast.success(t('playlist.foundVideos', { count: info.entryCount }))
      } catch (error) {
        if (!metadataRequests.isCurrentRequest(requestId)) {
          return
        }
        logger.error('Failed to fetch playlist info:', error)
        const message =
          error instanceof Error && error.message ? error.message : t('playlist.previewFailed')
        setPlaylistPreviewError(message)
        toast.error(t('playlist.previewFailed'))
      } finally {
        if (metadataRequests.isCurrentRequest(requestId)) {
          setPlaylistPreviewLoading(false)
        }
      }
    },
    [metadataRequests, t]
  )

  useEffect(() => {
    if (!open) {
      return
    }
    loadSettings()
  }, [open, loadSettings])

  /**
   * Queue an explicit submission immediately so the row appears before metadata
   * hydration. The facade fills title/thumbnail in the background.
   */
  const startDirectDownload = useCallback(
    async (targetUrl: string, preset: Exclude<HomeReceipt, { kind: 'media' }>['id']) => {
      const trimmedUrl = targetUrl.trim()
      if (!trimmedUrl) {
        toast.error(t('errors.emptyUrl'))
        return null
      }

      const id = `download_${Date.now()}_${Math.random().toString(36).slice(7)}`
      const downloadOptions =
        preset === 'download'
          ? { url: trimmedUrl, ...buildPreferredDownloadOptions(settings) }
          : { url: trimmedUrl, type: 'audio' as const, transcribeFromUrl: true }

      // Insert the pending row first. Metadata hydration used to run here and
      // kept Bilibili (and similar) URLs out of the list for a long time.
      addDownload(
        buildPendingDownloadItem(id, { ...downloadOptions, title: t('download.fetchingVideoInfo') })
      )

      try {
        if (isTranscriptWorkflowSkill(preset)) {
          const taskId = await ipcServices.download.startTranscriptSkill(id, trimmedUrl, preset)
          if (taskId !== id) {
            removeDownload(id)
          }
          return taskId
        }
        const started = await ipcServices.download.startDownload(id, downloadOptions)
        if (!started) {
          removeDownload(id)
          toast.info(t('notifications.downloadAlreadyQueued'))
          return null
        }
        return id
      } catch (error) {
        removeDownload(id)
        logger.error('Failed to start download:', error)
        toast.error(t('notifications.downloadFailed'))
        return null
      }
    },
    [settings, addDownload, removeDownload, t]
  )

  const handleParsePlaylistUrl = useCallback(
    async (trimmedUrl: string) => {
      invalidateMetadataRequests()
      setOpen(true)
      setActiveTab('playlist')
      setPlaylistUrl(trimmedUrl)
      setDownloadType(settings.oneClickDownloadType)
      setPlaylistCustomDownloadPath('')
      await fetchPlaylistInfo(trimmedUrl)
    },
    [fetchPlaylistInfo, invalidateMetadataRequests, settings.oneClickDownloadType]
  )

  const handleParseSingleUrl = useCallback(
    async (trimmedUrl: string) => {
      // #379: reset stale info and invalidate in-flight fetches before re-fetch.
      invalidateMetadataRequests()
      setPlaylistPreviewLoading(false)
      setOpen(true)
      setActiveTab('single')
      setUrl(trimmedUrl)
      setSingleVideoState((prev) => ({
        ...prev,
        activeTab: settings.oneClickDownloadType === 'audio' ? 'audio' : 'video',
        selectedVideoFormat: '',
        selectedAudioFormat: '',
        startTime: '',
        endTime: '',
        selectedContainer: undefined,
        selectedCodec: undefined,
        selectedFps: undefined
      }))
      await fetchVideoInfo(trimmedUrl)
    },
    [invalidateMetadataRequests, fetchVideoInfo, settings.oneClickDownloadType]
  )

  const handleFetchVideo = useCallback(async () => {
    const trimmedUrl = url.trim()
    if (!trimmedUrl) {
      toast.error(t('errors.emptyUrl'))
      return
    }
    if (isPlaylistLikeUrl(trimmedUrl)) {
      await handleParsePlaylistUrl(trimmedUrl)
      return
    }
    await handleParseSingleUrl(trimmedUrl)
  }, [url, handleParsePlaylistUrl, handleParseSingleUrl, t])

  useEffect(() => {
    if (pendingLinks.length === 0) {
      return
    }
    setAddUrlValue((draft) =>
      [
        ...new Set([...classifyIngestText(draft).urls, ...pendingLinks.map((link) => link.url)])
      ].join('\n')
    )
    setForcedPlaylists((urls) => [
      ...new Set([...urls, ...pendingLinks.filter((link) => link.playlist).map((link) => link.url)])
    ])
    setActiveReceipt('download')
    setPendingLinks([])
  }, [pendingLinks, setPendingLinks])

  const urls = classifyIngestText(addUrlValue).urls
  const invalidUrlDraft = Boolean(addUrlValue.trim() && urls.length === 0)
  const mediaTransform = mediaReceipt
    ? getHomeMediaTransformOptions(mediaReceipt, mediaSettings)
    : null
  const playlistUrlFromDraft = urls.find(
    (link) => forcedPlaylists.includes(link) || isPlaylistLikeUrl(link)
  )
  const requiresSinglePlaylist =
    activeReceipt === 'download' && Boolean(playlistUrlFromDraft) && urls.length > 1
  const canSubmit =
    !(invalidUrlDraft || requiresSinglePlaylist) &&
    (urls.length > 0 || localFiles.length > 0) &&
    (!mediaReceipt || mediaTransform !== null)
  const advancedUrl =
    activeReceipt === 'download' &&
    settings.oneClickDownloadType !== 'subtitles' &&
    urls.length === 1 &&
    !playlistUrlFromDraft
      ? urls[0]
      : undefined

  /** Open the selected preview for the URL currently shown in the format dialog. */
  const handleActiveTabChange = (tab: 'single' | 'playlist'): void => {
    if (tab === activeTab || playlistBusy) {
      return
    }
    if (tab === 'playlist') {
      void handleParsePlaylistUrl(url)
    } else {
      void handleParseSingleUrl(playlistUrl)
    }
  }

  /** Accumulate dropped and selected files in the same draft without duplicate paths. */
  const handleMediaPaths = (paths: string[]): void => {
    if (!submittingRef.current && paths.length > 0) {
      setLocalFiles((files) => [...new Set([...files, ...paths])])
    }
  }

  /** Add a batch from the native picker without submitting the draft. */
  const handleAddLocalMedia = async (): Promise<void> => {
    try {
      handleMediaPaths(await ipcServices.fs.selectMediaFiles())
    } catch (error) {
      logger.error('Failed to select media files:', error)
      toast.error(t('download.mediaReceipts.queueFailed'))
    }
  }

  /** Import the staged files for transcription and attach the selected built-in skill, if any. */
  const submitLocalTranscripts = async (): Promise<string | null> => {
    if (localFiles.length === 0) {
      return null
    }
    try {
      const result = await ipcServices.transcript.importLocal({
        paths: localFiles,
        skill: isTranscriptWorkflowSkill(activeReceipt) ? activeReceipt : undefined
      })
      const imported = new Set(result.imported.map(({ path }) => path))
      setLocalFiles((files) => files.filter((file) => !imported.has(file)))
      await applyImportResult(result, { navigate: false })
      if (result.imported.length > 0 && result.rejected.length > 0) {
        toast.error(t('notifications.unsupportedDrop'))
      }
      return result.imported[0]?.downloadId ?? null
    } catch (error) {
      logger.error('Failed to import staged media files:', error)
      toast.error(t('notifications.transcriptionStartFailed'))
      return null
    }
  }

  /** Queue each input independently and retain any source that could not be admitted. */
  const submitMediaTransforms = async (): Promise<void> => {
    if (!(mediaTransform && canSubmit) || submittingRef.current) {
      return
    }
    const sources: HomeMediaTransformRequest['source'][] = [
      ...urls.map((url) => ({ kind: 'url' as const, url })),
      ...localFiles.map((path) => ({ kind: 'file' as const, path }))
    ]
    const acceptedUrls = new Set<string>()
    const acceptedFiles = new Set<string>()
    let firstQueuedId: string | null = null
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      for (const source of sources) {
        try {
          const id = await ipcServices.download.startMediaTransform({
            source,
            options: mediaTransform
          })
          firstQueuedId ??= id
          if (source.kind === 'file') {
            acceptedFiles.add(source.path)
          } else {
            acceptedUrls.add(source.url)
          }
        } catch (error) {
          logger.error('Failed to queue media processing:', error)
        }
      }
      if (acceptedUrls.size > 0) {
        setAddUrlValue((draft) =>
          draft === addUrlValue ? urls.filter((url) => !acceptedUrls.has(url)).join('\n') : draft
        )
      }
      setLocalFiles((files) => files.filter((path) => !acceptedFiles.has(path)))
      setQueuedDownloadId(firstQueuedId)
      if (acceptedUrls.size + acceptedFiles.size !== sources.length) {
        toast.error(t('download.mediaReceipts.queueFailed'))
      }
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  /** Confirm a playlist or start all explicitly submitted links with the visible preferences. */
  const submitDownloads = async (): Promise<void> => {
    if (submittingRef.current || !canSubmit) {
      return
    }
    if (receipt?.kind === 'media') {
      await submitMediaTransforms()
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      const localId = await submitLocalTranscripts()
      if (activeReceipt === 'download' && playlistUrlFromDraft) {
        setQueuedDownloadId(localId)
        await handleParsePlaylistUrl(playlistUrlFromDraft)
        return
      }
      const remaining: string[] = []
      let lastQueuedId = localId
      for (const nextUrl of urls) {
        const id = await startDirectDownload(nextUrl, receipt?.id ?? 'download')
        if (id) {
          lastQueuedId = id
        } else {
          remaining.push(nextUrl)
        }
      }
      setAddUrlValue((draft) => (draft === addUrlValue ? remaining.join('\n') : draft))
      setQueuedDownloadId(lastQueuedId)
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  /** Stage pasted or dropped links for review with the current home preset. */
  const ingestUrls = useCallback((links: string[]) => {
    setAddUrlValue(links.join('\n'))
  }, [])

  const previewThumbnail = useUrlPreviewThumbnail(urls.length === 1 ? (urls[0] ?? null) : null)

  const { dropKind, isDragging, isWindowDragging } = useHomeIngest({
    enabled: true,
    dropTargetRef: composerRef,
    resolveFilePath: (file) => ipcEvents.getPathForFile(file),
    readClipboardPaths: () => ipcServices.fs.readClipboardFilePaths(),
    onUrls: ingestUrls,
    onMediaPaths: handleMediaPaths,
    onUnsupported: () => {
      toast.error(t('notifications.unsupportedDrop'))
    }
  })

  // Playlist handlers
  const handleSelectPlaylistDirectory = useCallback(async () => {
    if (playlistBusy) {
      return
    }
    try {
      const path = await ipcServices.fs.selectDirectory()
      if (path) {
        setPlaylistCustomDownloadPath(path)
      }
    } catch (error) {
      logger.error('Failed to select directory:', error)
      toast.error(t('settings.directorySelectError'))
    }
  }, [playlistBusy, t])

  const handlePreviewPlaylist = useCallback(async () => {
    if (!playlistUrl.trim()) {
      toast.error(t('errors.emptyUrl'))
      return
    }
    invalidateMetadataRequests()
    await fetchPlaylistInfo(playlistUrl.trim())
  }, [fetchPlaylistInfo, invalidateMetadataRequests, playlistUrl, t])

  const handleDownloadPlaylist = useCallback(async () => {
    const trimmedUrl = playlistUrl.trim()
    if (!trimmedUrl) {
      toast.error(t('errors.emptyUrl'))
      return
    }

    if (!(hasPlaylistEntries(playlistInfo) && playlistInfo)) {
      toast.error(t('playlist.previewRequired'))
      return
    }

    setPlaylistPreviewError(null)
    setPlaylistDownloadLoading(true)
    try {
      const info = playlistInfo
      setPlaylistInfo(info)

      if (info.entryCount === 0) {
        toast.error(t('playlist.noEntries'))
        return
      }

      // Use manual selection if available, otherwise use range
      let startIndex: number | undefined
      let endIndex: number | undefined
      let entryIds: string[] | undefined

      if (selectedEntryIds.size > 0) {
        const selectedEntries = info.entries
          .filter((entry) => selectedEntryIds.has(entry.id))
          .sort((a, b) => a.index - b.index)
        const selectedIndices = selectedEntries.map((entry) => entry.index).sort((a, b) => a - b)

        if (selectedEntries.length === 0) {
          toast.error(t('playlist.noEntriesSelected'))
          return
        }

        entryIds = selectedEntries.map((entry) => entry.id)
        startIndex = selectedIndices[0]
        endIndex = selectedIndices.at(-1)
      } else {
        // Range-based selection
        const range = computePlaylistRange(info)
        const previewEnd = range.end ?? info.entryCount

        if (previewEnd < range.start || previewEnd === 0) {
          toast.error(t('playlist.noEntriesInRange'))
          return
        }

        startIndex = range.start
        endIndex = range.end
      }

      const format =
        downloadType === 'video'
          ? buildVideoFormatPreference(settings)
          : downloadType === 'audio'
            ? buildAudioFormatPreference(settings)
            : undefined
      const containerFormat =
        downloadType === 'video'
          ? resolvePlaylistContainerFormat(
              downloadType,
              playlistContainer,
              settings.oneClickContainer
            )
          : undefined

      const result = await ipcServices.download.startPlaylistDownload({
        url: trimmedUrl,
        type: downloadType,
        format,
        startIndex,
        endIndex,
        entryIds,
        customDownloadPath: playlistCustomDownloadPath.trim() || undefined,
        containerFormat
      })

      if (result.totalCount === 0) {
        toast.error(t('playlist.noEntriesInRange'))
        return
      }

      // Queue events preserve the actual state and group of reused download tasks.
      transferToList(result.entries[0]?.downloadId)
      setOpen(false) // Close dialog after download starts
    } catch (error) {
      logger.error('Failed to start playlist download:', error)
      toast.error(t('playlist.downloadFailed'))
    } finally {
      setPlaylistDownloadLoading(false)
    }
  }, [
    playlistUrl,
    playlistInfo,
    computePlaylistRange,
    downloadType,
    settings,
    t,
    playlistCustomDownloadPath,
    playlistContainer,
    selectedEntryIds,
    transferToList
  ])

  // Update single video title when videoInfo changes
  useEffect(() => {
    if (videoInfo) {
      setSingleVideoState((prev) => ({
        ...prev,
        title: videoInfo.title || prev.title
      }))
    }
  }, [videoInfo])

  const handleSingleVideoDownload = useCallback(async () => {
    if (!videoInfo) {
      return
    }
    // GitHub issue #379: the displayed info may belong to a previously fetched
    // URL; refuse to download when it no longer matches the current input so we
    // never download the wrong (stale) video.
    if (videoInfoSourceUrl !== url.trim()) {
      toast.error(t('errors.fetchInfoFailed'))
      return
    }

    const downloadTargetUrl = resolveDownloadTargetUrl({
      fallbackUrl: url,
      webpageUrl: videoInfo.webpage_url
    })
    if (!downloadTargetUrl) {
      toast.error(t('errors.invalidUrl'))
      return
    }

    const type = singleVideoState.activeTab
    const selectedFormat =
      type === 'video' ? singleVideoState.selectedVideoFormat : singleVideoState.selectedAudioFormat
    if (!selectedFormat) {
      return
    }
    const id = `download_${Date.now()}_${Math.random().toString(36).slice(7)}`

    const selectedVideoFormat =
      type === 'video'
        ? (videoInfo.formats || []).find((format) => format.format_id === selectedFormat)
        : undefined
    const selectedAudioFormat =
      type === 'audio'
        ? (videoInfo.formats || []).find((format) => format.format_id === selectedFormat)
        : undefined
    const selectedDownloadFormat = selectedVideoFormat ?? selectedAudioFormat
    const metadata = buildVideoInfoDownloadMetadata(videoInfo)
    const downloadItem = {
      id,
      url: downloadTargetUrl,
      title: singleVideoState.title || metadata.title || t('download.fetchingVideoInfo'),
      thumbnail: metadata.thumbnail,
      type,
      status: 'pending' as const,
      progress: { percent: 0 },
      duration: metadata.duration,
      description: metadata.description,
      channel: metadata.channel,
      uploader: metadata.uploader,
      viewCount: metadata.viewCount,
      selectedFormat: selectedDownloadFormat,
      createdAt: Date.now()
    }
    const resolvedFormat =
      type === 'video'
        ? buildSingleVideoFormatSelector(selectedFormat, selectedVideoFormat)
        : selectedFormat

    const options = {
      url: downloadTargetUrl,
      type,
      format: resolvedFormat || undefined,
      audioFormat: type === 'video' && isMuxedVideoFormat(selectedVideoFormat) ? '' : undefined,
      startTime: singleVideoState.startTime.trim() || undefined,
      endTime: singleVideoState.endTime.trim() || undefined,
      customDownloadPath: singleVideoState.customDownloadPath.trim() || undefined,
      // Pass renderer-fetched videoInfo through so the kernel's projection
      // round-trips it back instead of clobbering the optimistic row.
      ...metadata,
      title: singleVideoState.title || metadata.title,
      selectedFormat: selectedDownloadFormat
    }

    addDownload(downloadItem)
    try {
      const started = await ipcServices.download.startDownload(id, options)
      if (!started) {
        removeDownload(id)
        toast.info(t('notifications.downloadAlreadyQueued'))
        return
      }

      transferToList(id)
      setOpen(false) // Close dialog after download starts
    } catch (error) {
      removeDownload(id)
      logger.error('Failed to start download:', error)
      toast.error(t('notifications.downloadFailed'))
    }
  }, [
    videoInfo,
    videoInfoSourceUrl,
    singleVideoState,
    addDownload,
    removeDownload,
    t,
    url,
    transferToList
  ])

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        invalidateMetadataRequests()
        setPlaylistPreviewLoading(false)
      }
      setOpen(nextOpen)
    },
    [invalidateMetadataRequests]
  )

  const wasDialogOpenRef = useRef(open)

  // Reset form only when the dialog actually closes. `if (!open)` also ran
  // on the closed idle state and invalidated in-flight fetches started in
  // the same click as setOpen(true).
  useEffect(() => {
    const wasOpen = wasDialogOpenRef.current
    wasDialogOpenRef.current = open
    if (!(wasOpen && !open)) {
      return
    }

    invalidateMetadataRequests()
    setPlaylistPreviewLoading(false)
    setUrl('')
    setActiveTab('single')
    setSingleVideoState({
      title: '',
      activeTab: 'video',
      selectedVideoFormat: '',
      selectedAudioFormat: '',
      customDownloadPath: '',
      startTime: '',
      endTime: '',
      selectedContainer: undefined,
      selectedCodec: undefined,
      selectedFps: undefined
    })

    setPlaylistUrl('')
    setPlaylistContainer(undefined)
    setPlaylistInfo(null)
    setPlaylistPreviewError(null)
    setPlaylistCustomDownloadPath('')
    setStartIndex('1')
    setEndIndex('')
    setSelectedEntryIds(new Set())
  }, [open, invalidateMetadataRequests])

  const handleSingleVideoStateChange = useCallback(
    (updates: Partial<SingleVideoState>) => {
      setSingleVideoState((prev) => ({ ...prev, ...updates }))

      if (
        !(settings.rememberLastAudioLanguage && updates.selectedAudioFormat && videoInfo?.formats)
      ) {
        return
      }

      const selectedAudioFormat = videoInfo.formats.find(
        (format) => format.format_id === updates.selectedAudioFormat
      )
      const preferredAudioLanguage = selectedAudioFormat?.language?.trim()
      if (!(preferredAudioLanguage && preferredAudioLanguage !== settings.preferredAudioLanguage)) {
        return
      }

      void saveSetting({ key: 'preferredAudioLanguage', value: preferredAudioLanguage })
    },
    [
      saveSetting,
      settings.preferredAudioLanguage,
      settings.rememberLastAudioLanguage,
      videoInfo?.formats
    ]
  )
  const selectedSingleFormat =
    singleVideoState.activeTab === 'video'
      ? singleVideoState.selectedVideoFormat
      : singleVideoState.selectedAudioFormat

  return (
    <>
      <HomeDownloadComposer
        activeReceipt={activeReceipt}
        canSubmit={canSubmit}
        contentRef={composerRef}
        dropKind={dropKind}
        invalidMessage={
          requiresSinglePlaylist
            ? t('playlist.previewRequired')
            : invalidUrlDraft
              ? t('errors.invalidUrl')
              : undefined
        }
        isDropActive={isDragging}
        isWindowDragging={isWindowDragging}
        localFiles={localFiles}
        onAddLocalMedia={() => void handleAddLocalMedia()}
        onOpenDownloadOptions={
          advancedUrl ? () => void handleParseSingleUrl(advancedUrl) : undefined
        }
        onReceiptChange={handleReceiptChange}
        onRemoveLocalFile={(path) =>
          setLocalFiles((files) => files.filter((file) => file !== path))
        }
        onSubmit={() => void submitDownloads()}
        onValueChange={setAddUrlValue}
        previewThumbnail={previewThumbnail}
        receiptOptions={
          mediaReceipt && (
            <HomeMediaTransformOptions
              disabled={isSubmitting}
              onChange={(updates) => setMediaSettings((settings) => ({ ...settings, ...updates }))}
              receipt={mediaReceipt}
              settings={mediaSettings}
            />
          )
        }
        submitting={isSubmitting}
        value={addUrlValue}
      />
      <DownloadDialogLayout
        activeTab={activeTab}
        contentRef={contentRef}
        dialogSubtitle={t('download.dialogSubtitle')}
        dialogTitle={t('download.dialogTitle')}
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {/* Download Location - Single Video */}
              {activeTab === 'single' && videoInfo && !loading && (
                <div className="flex min-w-0 items-center gap-2">
                  <Button
                    className="h-9 max-w-[240px] justify-start gap-2 px-0 font-normal text-muted-foreground text-sm hover:bg-transparent hover:text-foreground"
                    onClick={async () => {
                      try {
                        const path = await ipcServices.fs.selectDirectory()
                        if (path) {
                          setSingleVideoState((prev) => ({
                            ...prev,
                            customDownloadPath: path
                          }))
                        }
                      } catch (error) {
                        logger.error('Failed to select directory:', error)
                        toast.error(t('settings.directorySelectError'))
                      }
                    }}
                    title={singleVideoState.customDownloadPath || settings.downloadPath}
                    variant="ghost"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {singleVideoState.customDownloadPath ||
                        settings.downloadPath ||
                        t('download.autoFolderPlaceholder')}
                    </span>
                  </Button>

                  {singleVideoState.customDownloadPath && (
                    <Button
                      className="h-8 shrink-0 text-xs"
                      onClick={() =>
                        setSingleVideoState((prev) => ({
                          ...prev,
                          customDownloadPath: ''
                        }))
                      }
                      size="sm"
                      variant="ghost"
                    >
                      {t('download.useAutoFolder')}
                    </Button>
                  )}
                </div>
              )}

              {activeTab === 'playlist' && playlistInfo && !playlistPreviewLoading && (
                <div className="flex min-w-0 items-center gap-2">
                  <Button
                    className="h-9 min-w-0 max-w-[220px] justify-start gap-2 px-0 font-normal text-muted-foreground text-sm hover:bg-transparent hover:text-foreground"
                    disabled={playlistBusy}
                    onClick={() => {
                      void handleSelectPlaylistDirectory()
                    }}
                    title={playlistCustomDownloadPath || settings.downloadPath}
                    variant="ghost"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {playlistCustomDownloadPath ||
                        settings.downloadPath ||
                        t('download.autoFolderPlaceholder')}
                    </span>
                  </Button>
                  {playlistCustomDownloadPath && (
                    <Button
                      className="h-8 shrink-0 text-xs"
                      disabled={playlistBusy}
                      onClick={() => setPlaylistCustomDownloadPath('')}
                      size="sm"
                      variant="ghost"
                    >
                      {t('download.useAutoFolder')}
                    </Button>
                  )}
                </div>
              )}

              {/* Advanced Options - Playlist (when no playlist info) */}
              {activeTab === 'playlist' && !playlistInfo && !playlistPreviewLoading && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={advancedOptionsOpen}
                    id={advancedOptionsId}
                    onCheckedChange={(checked) => {
                      setAdvancedOptionsOpen(checked === true)
                    }}
                  />
                  <Label className="cursor-pointer text-xs" htmlFor={advancedOptionsId}>
                    {t('advancedOptions.title')}
                  </Label>
                </div>
              )}
            </div>
            <div className="ml-auto flex gap-2">
              {activeTab === 'single' ? (
                videoInfo || loading ? (
                  !loading && videoInfo ? (
                    <Button
                      disabled={loading || !selectedSingleFormat}
                      onClick={handleSingleVideoDownload}
                    >
                      {singleVideoState.activeTab === 'video'
                        ? t('download.downloadVideo')
                        : t('download.downloadAudio')}
                    </Button>
                  ) : null
                ) : (
                  <Button disabled={loading || !url.trim()} onClick={handleFetchVideo}>
                    {t('download.startDownload')}
                  </Button>
                )
              ) : playlistInfo && !playlistPreviewLoading ? (
                <Button
                  className="shrink-0 whitespace-nowrap"
                  disabled={playlistDownloadLoading || selectedPlaylistEntries.length === 0}
                  onClick={handleDownloadPlaylist}
                >
                  {playlistDownloadLoading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    t('playlist.downloadCurrentRange')
                  )}
                </Button>
              ) : playlistPreviewLoading ? null : (
                <Button
                  disabled={playlistBusy || !playlistUrl.trim()}
                  onClick={handlePreviewPlaylist}
                >
                  {playlistPreviewLoading ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    t('download.startDownload')
                  )}
                </Button>
              )}
            </div>
          </div>
        }
        lockDialogHeight={lockDialogHeight}
        onActiveTabChange={handleActiveTabChange}
        onOpenChange={handleOpenChange}
        open={open}
        playlistTabContent={
          <PlaylistDownload
            advancedOptionsOpen={advancedOptionsOpen}
            containerSelect={
              downloadType === 'video' && (
                <>
                  <DownloadContainerSelect
                    disabled={playlistBusy}
                    onValueChange={setPlaylistContainer}
                    options={ONE_CLICK_CONTAINER_OPTIONS}
                    value={playlistContainer ?? settings.oneClickContainer ?? 'auto'}
                  />
                  <WebmThumbnailNotice
                    className="w-full"
                    container={resolvePlaylistContainerFormat(
                      downloadType,
                      playlistContainer,
                      settings.oneClickContainer
                    )}
                  />
                </>
              )
            }
            downloadType={downloadType}
            downloadTypeId={downloadTypeId}
            endIndex={endIndex}
            onAdvancedOpenChange={setAdvancedOptionsOpen}
            playlistBusy={playlistBusy}
            playlistInfo={playlistInfo}
            playlistPreviewError={playlistPreviewError}
            playlistPreviewLoading={playlistPreviewLoading}
            selectedEntryIds={selectedEntryIds}
            selectedPlaylistEntries={selectedPlaylistEntries}
            setDownloadType={setDownloadType}
            setEndIndex={setEndIndex}
            setSelectedEntryIds={setSelectedEntryIds}
            setStartIndex={setStartIndex}
            startIndex={startIndex}
          />
        }
        playlistTabLabel={t('download.metadata.playlist')}
        singleTabContent={
          <SingleVideoDownload
            error={error}
            feedbackSourceUrl={url}
            loading={loading}
            onStateChange={handleSingleVideoStateChange}
            state={singleVideoState}
            videoInfo={videoInfo}
            ytDlpCommand={videoInfoCommand ?? undefined}
          />
        }
        singleTabLabel={t('download.singleVideo')}
        tabsDisabled={playlistBusy}
      />
    </>
  )
}
