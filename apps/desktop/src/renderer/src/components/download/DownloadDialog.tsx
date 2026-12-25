import { AddUrlPopover } from '@renderer/components/ui/add-url-popover'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { DownloadDialogLayout } from '@renderer/components/ui/download-dialog-layout'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import type { PlaylistInfo } from '@shared/types'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '@shared/utils/format-preferences'
import { buildVideoInfoDownloadMetadata } from '@shared/utils/video-info-metadata'
import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import {
  ONE_CLICK_CONTAINER_OPTIONS,
  type OneClickContainerOption,
  resolvePlaylistContainerFormat
} from '@vidbee/downloader-core/format-preferences'
import {
  buildSingleVideoFormatSelector,
  isMuxedVideoFormat
} from '@vidbee/downloader-core/format-selector'
import {
  MAPPED_PROFILE_SITE_LABELS,
  resolveMappedProfileSource
} from '@vidbee/downloader-core/mapped-profile-source'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { DownloadContainerSelect } from '@vidbee/ui/components/ui/download-container-select'
import { useDownloadTransfer } from '@vidbee/ui/components/ui/download-transfer'
import { IngestDropOverlay } from '@vidbee/ui/components/ui/ingest-drop-overlay'
import { InstagramProfilePreview } from '@vidbee/ui/components/ui/instagram-profile-preview'
import { OnlyFansProfileDialog } from '@vidbee/ui/components/ui/onlyfans-profile-dialog'
import { ProfileCollectionDialog } from '@vidbee/ui/components/ui/profile-collection-dialog'
import { SavedInstagramProfiles } from '@vidbee/ui/components/ui/saved-instagram-profiles'
import { SocialMediaDialog } from '@vidbee/ui/components/ui/social-media-dialog'
import { SocialProfileDialog } from '@vidbee/ui/components/ui/social-profile-dialog'
import { WebmThumbnailNotice } from '@vidbee/ui/components/ui/webm-thumbnail-notice'
import {
  createMetadataRequestCoordinator,
  hasPlaylistEntries
} from '@vidbee/ui/lib/download-metadata'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import { jobsByCategory } from '@vidbee/ui/lib/mapping-queue'
import { savedOnlyFansProfiles } from '@vidbee/ui/lib/saved-onlyfans-profiles'
import {
  type CollectionProfile,
  isPlaylistLikeUrl,
  resolveCollectionProfile
} from '@vidbee/ui/lib/url-kind'
import { useAddUrlInteraction } from '@vidbee/ui/lib/use-add-url-interaction'
import { useHomeIngest } from '@vidbee/ui/lib/use-home-ingest'
import { useAtom, useSetAtom } from 'jotai'
import { FolderOpen, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useImportLocalMedia } from '../../hooks/use-import-local-media'
import { cancelMappingJob, refreshMappingJobs, useMappingJobs } from '../../hooks/use-mapping-jobs'
import { browserProfileCommand, browserProfileDownload } from '../../lib/browser-profile-command'
import { resolveDownloadTargetUrl } from '../../lib/download-url'
import { ipcEvents, ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import {
  downloadBrowserProfileWhenMapped,
  downloadInstagramWhenMapped,
  downloadSocialWhenMapped,
  mapIds
} from '../../lib/map-auto-download'
import {
  mapAllProfileSources,
  profileMapBusy,
  profileMapScope,
  useProfileMapQueue
} from '../../lib/map-queue-client'
import { onlyFansRecovery } from '../../runtime/DownloadGroupsClient.entry'
import { clearStartFailures } from '../../store/download-notices'
import { addDownloadAtom, removeDownloadAtom } from '../../store/downloads'
import {
  loadSettingsAtom,
  saveSettingAtom,
  saveTikTokSignInAtom,
  settingsAtom
} from '../../store/settings'
import {
  clearVideoInfoAtom,
  currentVideoInfoAtom,
  currentVideoInfoSourceUrlAtom,
  fetchVideoInfoAtom,
  videoInfoCommandAtom,
  videoInfoErrorAtom,
  videoInfoLoadingAtom
} from '../../store/video'
import { useProfileSubscribe } from '../subscription/useProfileSubscribe'
import { MapAutoDownloadToggle } from './MapAutoDownloadToggle'
import { PlaylistDownload } from './PlaylistDownload'
import { ProfileMapBatchStatus } from './ProfileMapBatchStatus'
import { SingleVideoDownload, type SingleVideoState } from './SingleVideoDownload'

interface DownloadDialogProps {
  /** Only handle explicit profile launches outside Home. */
  profilesOnly?: boolean
  onOpenSupportedSites?: () => void
  onOpenSettings?: () => void
}

const resolveShortLink = (url: string): Promise<string> => ipcServices.download.resolveUrl(url)

/** A finished browser-profile map hands its new media to the downloader. */
const followOnlyFansMap = (url: string, customDownloadPath?: string): void => {
  downloadBrowserProfileWhenMapped(
    url,
    customDownloadPath,
    browserProfileCommand,
    browserProfileDownload
  )
}

export function DownloadDialog({
  profilesOnly = false,
  onOpenSupportedSites,
  onOpenSettings: _onOpenSettings
}: DownloadDialogProps) {
  const { contentRef, popoverRef, transferToList } = useDownloadTransfer()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [onlyFansUrl, setOnlyFansUrl] = useState<string | null>(null)

  const [socialUrl, setSocialUrl] = useState<string | null>(null)
  const [socialProfileUrl, setSocialProfileUrl] = useState<string | null>(null)
  const [socialProfileDestination, setSocialProfileDestination] = useState('')
  const profileSubscribe = useProfileSubscribe()
  const socialProfileSource = socialProfileUrl ? resolveMappedProfileSource(socialProfileUrl) : null
  const [collectionProfile, setCollectionProfile] = useState<CollectionProfile | null>(null)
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
  const saveTikTokSignIn = useSetAtom(saveTikTokSignInAtom)
  const { importMediaPaths, pickAndImportMedia } = useImportLocalMedia()

  const [url, setUrl] = useState('')
  const [activeTab, setActiveTab] = useState<'single' | 'playlist' | 'profile'>('single')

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
  const [downloadType, setDownloadType] = useState<'video' | 'audio'>('video')
  const [playlistContainer, setPlaylistContainer] = useState<OneClickContainerOption>()
  const [startIndex, setStartIndex] = useState('1')
  const [endIndex, setEndIndex] = useState('')
  const [playlistCustomDownloadPath, setPlaylistCustomDownloadPath] = useState('')
  const [playlistInfo, setPlaylistInfo] = useState<PlaylistInfo | null>(null)
  const [playlistPreviewLoading, setPlaylistPreviewLoading] = useState(false)
  const [playlistDownloadLoading, setPlaylistDownloadLoading] = useState(false)
  const [playlistPreviewError, setPlaylistPreviewError] = useState<string | null>(null)
  const playlistBusy = playlistPreviewLoading || playlistDownloadLoading
  const [profileUrl, setProfileUrl] = useState('')
  const [profileCustomDownloadPath, setProfileCustomDownloadPath] = useState('')
  const profileRequestId = useRef(0)
  const [profileMappingStopping, setProfileMappingStopping] = useState(false)
  const [selectedProfileItems, setSelectedProfileItems] = useState<Set<string>>(new Set())
  const [mappingCategory, setMappingCategory] = useState<InstagramProfileCategory | null>(null)
  const [profileInspection, setProfileInspection] = useState<InstagramProfileInspection | null>(
    null
  )
  const [profileInspectionLoading, setProfileInspectionLoading] = useState(false)
  const [profileDownloadLoading, setProfileDownloadLoading] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [selectedProfileCategories, setSelectedProfileCategories] = useState<
    Set<InstagramProfileCategory>
  >(new Set())
  const profileBusy = profileInspectionLoading || profileDownloadLoading
  const [advancedOptionsOpen, setAdvancedOptionsOpen] = useState(false)
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(new Set())
  const lockDialogHeight =
    (activeTab === 'playlist' && (playlistPreviewLoading || playlistInfo !== null)) ||
    (activeTab === 'profile' && (profileInspectionLoading || profileInspection !== null))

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
  const deepLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const invalidateMetadataRequests = useCallback(() => {
    if (deepLinkTimerRef.current !== null) {
      clearTimeout(deepLinkTimerRef.current)
      deepLinkTimerRef.current = null
    }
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
   * Queue a one-click download immediately so the row appears before metadata
   * hydration. The facade fills title/thumbnail in the background.
   */
  const startOneClickDownload = useCallback(
    async (
      targetUrl: string,
      options?: {
        clearInput?: boolean
        setInputValue?: boolean
        customDownloadPath?: string
        collection?: boolean
      }
    ) => {
      const trimmedUrl = targetUrl.trim()
      if (!trimmedUrl) {
        toast.error(t('errors.emptyUrl'))
        return false
      }

      const source = popoverRef.current ?? contentRef.current
      if (options?.setInputValue) {
        setUrl(trimmedUrl)
      }

      const requestedType = options?.collection ? 'video' : settings.oneClickDownloadType
      const format =
        requestedType === 'video'
          ? buildVideoFormatPreference(settings)
          : buildAudioFormatPreference(settings)
      const containerFormat = requestedType === 'video' ? settings.oneClickContainer : undefined

      if (isPlaylistLikeUrl(trimmedUrl)) {
        toast.info(t('playlist.fetchingInfo'))
        try {
          const result = await ipcServices.download.startPlaylistDownload({
            url: trimmedUrl,
            type: requestedType,
            format,
            containerFormat,
            customDownloadPath: options?.customDownloadPath
          })
          if (result.totalCount === 0) {
            if (options?.collection) {
              throw new Error(t('playlist.noEntries'))
            }
            toast.error(t('playlist.noEntries'))
            return
          }
          const baseCreatedAt = Date.now()
          for (const [index, entry] of result.entries.entries()) {
            addDownload({
              id: entry.downloadId,
              url: entry.url,
              title: entry.title || t('download.fetchingVideoInfo'),
              type: requestedType,
              status: 'pending',
              progress: { percent: 0 },
              createdAt: baseCreatedAt + index,
              playlistId: result.groupId,
              playlistTitle: result.playlistTitle,
              playlistIndex: entry.index,
              playlistSize: result.totalCount
            })
          }
          toast.success(t('playlist.foundVideos', { count: result.totalCount }))
          if (options?.clearInput) {
            setUrl('')
          }
        } catch (error) {
          if (options?.collection) {
            throw error
          }
          logger.error('Failed to start one-click playlist download:', error)
          toast.error(t('playlist.downloadFailed'))
        }
        return
      }

      const id = `download_${Date.now()}_${Math.random().toString(36).slice(7)}`

      // Insert the pending row first. Metadata hydration used to run here and
      // kept Bilibili (and similar) URLs out of the list for a long time.
      const downloadItem = {
        id,
        url: trimmedUrl,
        title: t('download.fetchingVideoInfo'),
        type: requestedType,
        status: 'pending' as const,
        progress: { percent: 0 },
        createdAt: Date.now()
      }
      addDownload(downloadItem)

      try {
        const started = await ipcServices.download.startDownload(id, {
          url: trimmedUrl,
          type: requestedType,
          format,
          containerFormat,
          customDownloadPath: options?.customDownloadPath
        })
        if (!started) {
          removeDownload(id)
          toast.info(t('notifications.downloadAlreadyQueued'))
          return false
        }

        toast.success(t('download.oneClickDownloadStarted'))
        transferToList(id, source)
        if (options?.clearInput) {
          setUrl('')
        }
        return true
      } catch (error) {
        removeDownload(id)
        if (options?.collection) {
          throw error
        }
        logger.error('Failed to start one-click download:', error)
        toast.error(t('notifications.downloadFailed'))
        return false
      }
    },
    [settings, addDownload, removeDownload, t, transferToList, popoverRef, contentRef]
  )

  const handleParsePlaylistUrl = useCallback(
    async (trimmedUrl: string) => {
      invalidateMetadataRequests()
      setOpen(true)
      setActiveTab('playlist')
      setPlaylistUrl(trimmedUrl)
      setPlaylistCustomDownloadPath('')
      await fetchPlaylistInfo(trimmedUrl)
    },
    [fetchPlaylistInfo, invalidateMetadataRequests]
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
    [invalidateMetadataRequests, fetchVideoInfo]
  )

  // Read when a map is requested, so a map queued earlier keeps the folder chosen then.
  const profileDownloadPathRef = useRef<string | undefined>(undefined)
  profileDownloadPathRef.current = profileCustomDownloadPath.trim() || undefined
  const inspectInstagramProfile = useCallback(
    async (targetUrl: string, category?: InstagramProfileCategory) => {
      const requestId = ++profileRequestId.current
      setProfileInspectionLoading(true)
      setMappingCategory(category ?? null)
      setProfileError(null)
      try {
        const pending = ipcServices.download.inspectInstagramProfile(
          targetUrl,
          category ? [category] : []
        )
        if (category) {
          downloadInstagramWhenMapped(pending, category, profileDownloadPathRef.current)
        }
        const inspection = await pending
        if (requestId !== profileRequestId.current) {
          return
        }
        setProfileInspection(inspection)
        if (category) {
          const mapped = inspection.categories.find((entry) => entry.category === category)
          if (mapped?.items?.some((item) => !item.downloaded)) {
            setSelectedProfileCategories((previous) => new Set([...previous, category]))
            setSelectedProfileItems(
              (previous) =>
                new Set([
                  ...previous,
                  ...(mapped.items ?? []).filter((item) => !item.downloaded).map((item) => item.id)
                ])
            )
          }
        }
      } catch (failure) {
        if (requestId !== profileRequestId.current) {
          return
        }
        setProfileError(
          failure instanceof Error ? failure.message : t('instagramProfile.scanFailed')
        )
      } finally {
        if (requestId === profileRequestId.current) {
          setProfileInspectionLoading(false)
          setMappingCategory(null)
        }
      }
    },
    [t]
  )

  const mappingJobs = useMappingJobs()
  const profileBatch = useProfileMapQueue()
  const batchMapping = profileMapBusy(profileBatch)
  const instagramBatchPhase =
    profileBatch && profileMapScope(profileBatch) === profileUrl ? profileBatch.phase : undefined
  const inspectedProfileUrl = profileInspection?.profile.profileUrl
  const profileCategoryJobs = useMemo(
    () =>
      jobsByCategory(
        mappingJobs,
        (job) =>
          job.mapper === 'instagram' &&
          inspectedProfileUrl !== undefined &&
          job.profileUrl.toLowerCase() === inspectedProfileUrl.toLowerCase()
      ),
    [mappingJobs, inspectedProfileUrl]
  )
  // Until the shared job list reports a job for the open profile (the first poll
  // lags a map request by up to one interval), the Instagram mapper keeps its
  // historical single-map controls: the in-flight request shows Stop and the scan status.
  const profileQueueKnown = profileCategoryJobs.size > 0
  const socialProfilePlatform = socialProfileSource?.platform
  const socialProfileOwner = socialProfileSource?.owner.toLowerCase()
  const socialProfileJobs = useMemo(
    () =>
      jobsByCategory(
        mappingJobs,
        (job) =>
          job.mapper === 'social' &&
          job.platform === socialProfilePlatform &&
          job.owner.toLowerCase() === socialProfileOwner
      ),
    [mappingJobs, socialProfilePlatform, socialProfileOwner]
  )
  const profileUrlRef = useRef(profileUrl)
  profileUrlRef.current = profileUrl

  /** Queues one category; the shared job list and the inspection poll show its progress. */
  const queueInstagramCategory = useCallback(
    async (targetUrl: string, category: InstagramProfileCategory) => {
      setProfileError(null)
      // Reopening the dialog starts a new inspection, so a late result from before is dropped
      // even when the profile URL is the same.
      const session = profileRequestId.current
      const current = () =>
        profileRequestId.current === session && profileUrlRef.current === targetUrl
      const pending = ipcServices.download.inspectInstagramProfile(targetUrl, [category])
      downloadInstagramWhenMapped(pending, category, profileDownloadPathRef.current)
      void refreshMappingJobs()
      try {
        const inspection = await pending
        if (!current()) {
          return
        }
        setProfileInspection(inspection)
        const mapped = inspection.categories.find((entry) => entry.category === category)
        if (mapped?.items?.some((item) => !item.downloaded)) {
          setSelectedProfileCategories((previous) => new Set([...previous, category]))
          setSelectedProfileItems(
            (previous) =>
              new Set([
                ...previous,
                ...(mapped.items ?? []).filter((item) => !item.downloaded).map((item) => item.id)
              ])
          )
        }
      } catch (failure) {
        if (current()) {
          setProfileError(
            failure instanceof Error ? failure.message : t('instagramProfile.scanFailed')
          )
        }
      } finally {
        void refreshMappingJobs()
      }
    },
    [t]
  )

  const handleParseProfileUrl = useCallback(
    async (trimmedUrl: string) => {
      if (resolveMappedProfileSource(trimmedUrl)) {
        setOpen(false)
        setSocialProfileUrl(trimmedUrl)
        return
      }
      if (resolveDownloadWorkflow(trimmedUrl).surface === 'browser-profile') {
        setOpen(false)
        setOnlyFansUrl(trimmedUrl)
        return
      }

      setOpen(true)
      setActiveTab('profile')
      setProfileUrl(trimmedUrl)
      setProfileCustomDownloadPath('')
      setProfileInspection(null)
      setSelectedProfileCategories(new Set())
      setSelectedProfileItems(new Set())
      await inspectInstagramProfile(trimmedUrl)
    },
    [inspectInstagramProfile]
  )

  // Any list row can ask for its profile's mapper; the parse route picks the right one.
  useEffect(() => {
    const openProfileMapper = (event: Event) => {
      const url: unknown = (event as CustomEvent<unknown>).detail
      if (typeof url === 'string') {
        void handleParseProfileUrl(url)
      }
    }
    window.addEventListener('vidbee:open-profile-mapper', openProfileMapper)
    return () => window.removeEventListener('vidbee:open-profile-mapper', openProfileMapper)
  }, [handleParseProfileUrl])

  const handleFetchVideo = useCallback(async () => {
    const trimmedUrl = url.trim()
    if (!trimmedUrl) {
      toast.error(t('errors.emptyUrl'))
      return
    }
    if (resolveMappedProfileSource(trimmedUrl)) {
      setOpen(false)
      setSocialProfileUrl(trimmedUrl)
      return
    }
    const social = resolveSocialSource(trimmedUrl)
    if (social) {
      setOpen(false)
      if (social.categories.length && ['x', 'tiktok'].includes(social.platform)) {
        setSocialProfileUrl(trimmedUrl)
      } else {
        setSocialUrl(trimmedUrl)
      }
      return
    }
    if (isPlaylistLikeUrl(trimmedUrl)) {
      await handleParsePlaylistUrl(trimmedUrl)
      return
    }
    await handleParseSingleUrl(trimmedUrl)
  }, [url, handleParsePlaylistUrl, handleParseSingleUrl, t])

  // Deep links share the manual parsers, but their deferred start is owned by this dialog.
  useEffect(() => {
    if (profilesOnly) {
      return
    }
    const handleDeepLink = (data: unknown) => {
      let targetUrl = ''
      let type: 'single' | 'playlist' = 'single'
      if (typeof data === 'string') {
        targetUrl = data.trim()
      } else if (data && typeof data === 'object' && 'url' in data) {
        targetUrl = typeof data.url === 'string' ? data.url.trim() : ''
        if ('type' in data && data.type === 'playlist') {
          type = 'playlist'
        }
      }
      if (!targetUrl) {
        return
      }
      if (resolveMappedProfileSource(targetUrl)) {
        setOpen(false)
        setSocialProfileUrl(targetUrl)
        return
      }
      const social = resolveSocialSource(targetUrl)
      if (social) {
        setOpen(false)
        if (social.categories.length && ['x', 'tiktok'].includes(social.platform)) {
          setSocialProfileUrl(targetUrl)
        } else {
          setSocialUrl(targetUrl)
        }
        return
      }
      invalidateMetadataRequests()
      const requestId = metadataRequests.beginRequest()
      setOpen(true)
      setActiveTab(type)
      setPlaylistInfo(null)
      setPlaylistPreviewError(null)
      setPlaylistPreviewLoading(false)
      if (type === 'playlist') {
        setPlaylistUrl(targetUrl)
      } else {
        setUrl(targetUrl)
      }
      deepLinkTimerRef.current = setTimeout(() => {
        deepLinkTimerRef.current = null
        if (!metadataRequests.isCurrentRequest(requestId)) {
          return
        }
        if (type === 'playlist') {
          void handleParsePlaylistUrl(targetUrl)
        } else {
          void handleParseSingleUrl(targetUrl)
        }
      }, 100)
    }
    ipcEvents.on('download:deeplink', handleDeepLink)
    return () => ipcEvents.removeListener('download:deeplink', handleDeepLink)
  }, [
    profilesOnly,
    handleParsePlaylistUrl,
    handleParseSingleUrl,
    invalidateMetadataRequests,
    metadataRequests
  ])

  const handleOneClickFromAddUrl = useCallback(
    async (trimmedUrl: string) => {
      return await startOneClickDownload(trimmedUrl, { setInputValue: false, clearInput: false })
    },
    [startOneClickDownload]
  )

  const {
    addUrlPopoverOpen,
    addUrlValue,
    batchRequiresOneClick,
    canConfirmAddUrl,
    handleActiveTabChange,
    handleConfirmAddUrl,
    handleOpenAddUrlPopover,
    hasAddUrlValue,
    isSubmitting,
    setAddUrlPopoverOpen,
    setAddUrlValue,
    submitUrl
  } = useAddUrlInteraction({
    activeTab,
    sourceUrl: activeTab === 'playlist' ? playlistUrl : url,
    isOneClickDownloadEnabled: settings.oneClickDownload,
    isPlaylistBusy: playlistBusy,
    isProfileBusy: profileBusy,
    onActiveTabChange: setActiveTab,
    onEmptyUrl: () => {
      toast.error(t('errors.emptyUrl'))
    },
    onInvalidUrl: () => {
      toast.error(t('errors.invalidUrl'))
    },
    onOneClickDownload: handleOneClickFromAddUrl,
    onParseCollection: (value) => {
      setOpen(false)
      const mappedSource = resolveMappedProfileSource(value)
      if (mappedSource && mappedSource.platform !== 'facebook') {
        setSocialProfileUrl(value)
      } else {
        setCollectionProfile(resolveCollectionProfile(value))
      }
    },
    onParseSocial: (value) => {
      setOpen(false)
      if (resolveMappedProfileSource(value)) {
        setSocialProfileUrl(value)
      } else {
        setSocialUrl(value)
      }
    },
    onParseProfile: handleParseProfileUrl,
    onParsePlaylist: handleParsePlaylistUrl,
    onParseSingle: handleParseSingleUrl,
    onResolveUrl: resolveShortLink
  })

  const stopProfileMapping = async () => {
    setProfileMappingStopping(true)
    try {
      await ipcServices.download.cancelInstagramProfileMapping(profileUrl)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('instagramProfile.scanFailed'))
    } finally {
      setProfileMappingStopping(false)
      void refreshMappingJobs()
    }
  }

  useEffect(() => {
    const mapping =
      profileInspectionLoading ||
      Boolean(profileInspection?.mapping?.state) ||
      profileCategoryJobs.size > 0 ||
      (instagramBatchPhase !== undefined &&
        instagramBatchPhase !== 'finished' &&
        instagramBatchPhase !== 'cancelled')
    if (!open || activeTab !== 'profile' || !(mapping || inspectedProfileUrl)) {
      return
    }
    let disposed = false
    let polling = false
    const refresh = async () => {
      if (polling) {
        return
      }
      polling = true
      try {
        const inspection = await ipcServices.download.inspectInstagramProfile(profileUrl, [])
        if (!disposed) {
          setProfileInspection(inspection)
        }
      } catch (failure) {
        if (!disposed) {
          setProfileError(
            failure instanceof Error ? failure.message : t('instagramProfile.scanFailed')
          )
        }
      } finally {
        polling = false
      }
    }
    const timer = setInterval(() => void refresh(), mapping ? 1000 : 5000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [
    open,
    activeTab,
    profileUrl,
    profileInspection?.mapping?.state,
    profileInspectionLoading,
    inspectedProfileUrl,
    profileCategoryJobs.size,
    instagramBatchPhase,
    t
  ])

  const handleDownloadProfile = useCallback(async () => {
    if (!(profileInspection && selectedProfileCategories.size > 0)) {
      toast.error(t('instagramProfile.selectAtLeastOne'))
      return
    }

    setProfileDownloadLoading(true)
    try {
      const result = await ipcServices.download.startInstagramProfileDownload({
        inspectionId: profileInspection.inspectionId,
        itemIds: [...selectedProfileItems],
        categories: [...selectedProfileCategories],
        customDownloadPath: profileCustomDownloadPath.trim() || undefined
      })
      const { username } = profileInspection.profile
      clearStartFailures(
        [...selectedProfileCategories].map((category) => mapIds.instagram(username, category))
      )
      if (result.tasks.length === 0) {
        toast.info(t('instagramResume.alreadySaved'))
        return
      }
      toast.success(
        t('instagramProfile.downloadStarted', {
          count: result.totalAssetCount
        })
      )
    } catch (downloadError) {
      logger.error('Failed to start Instagram profile download:', downloadError)
      toast.error(t('instagramProfile.downloadFailed'))
    } finally {
      setProfileDownloadLoading(false)
    }
  }, [
    profileCustomDownloadPath,
    profileInspection,
    selectedProfileItems,
    selectedProfileCategories,
    t
  ])

  /**
   * Send pasted or dropped URLs through the existing download flow.
   */
  const ingestUrls = useCallback(
    async (urls: string[]) => {
      for (const nextUrl of urls) {
        await submitUrl(nextUrl)
      }
    },
    [submitUrl]
  )

  const { dropKind, isDragging } = useHomeIngest({
    enabled: !profilesOnly,
    resolveFilePath: (file) => ipcEvents.getPathForFile(file),
    readClipboardPaths: () => ipcServices.fs.readClipboardFilePaths(),
    onUrls: ingestUrls,
    onMediaPaths: importMediaPaths,
    onUnsupported: () => {
      toast.error(t('notifications.unsupportedDrop'))
    }
  })

  const handleOneClickDownload = useCallback(async () => {
    await startOneClickDownload(url, { clearInput: true })
    setOpen(false) // Close dialog after download starts
  }, [startOneClickDownload, url])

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
          : buildAudioFormatPreference(settings)
      const containerFormat = resolvePlaylistContainerFormat(
        downloadType,
        playlistContainer,
        settings.oneClickContainer
      )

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
      singleVideo: true,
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

    try {
      const started = await ipcServices.download.startDownload(id, options)
      if (!started) {
        toast.info(t('notifications.downloadAlreadyQueued'))
        return
      }
      addDownload(downloadItem)

      transferToList(id)
      setOpen(false) // Close dialog after download starts
    } catch (error) {
      logger.error('Failed to start download:', error)
      toast.error(t('notifications.downloadFailed'))
    }
  }, [videoInfo, videoInfoSourceUrl, singleVideoState, addDownload, t, url, transferToList])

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
    setProfileUrl('')
    setProfileCustomDownloadPath('')
    setProfileInspection(null)
    setProfileInspectionLoading(false)
    setProfileDownloadLoading(false)
    setProfileError(null)
    setSelectedProfileCategories(new Set())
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
      <DownloadDialogLayout
        activeTab={activeTab}
        addUrlPopover={
          profilesOnly ? null : (
            <div className="flex items-center gap-2">
              <SavedInstagramProfiles
                loadProfiles={async () => [
                  ...(await ipcServices.download.listInstagramProfiles()).map((profile) => ({
                    ...profile,
                    platform: 'instagram',
                    platformLabel: 'Instagram'
                  })),
                  ...(await ipcServices.download.listFanslyProfiles()).map((profile) => ({
                    inspectionId: profile.profileUrl,
                    platform: 'fansly',
                    platformLabel: 'Fansly',
                    mapping:
                      profile.state === 'mapping' ? ({ state: 'running' } as const) : undefined,
                    profile: {
                      username: profile.username,
                      profileUrl: profile.profileUrl
                    },
                    totalAssetCount: profile.items.length
                  })),
                  ...savedOnlyFansProfiles(
                    await ipcServices.download.listOnlyFansProfiles(),
                    (id) => t('onlyFans.chat', { id })
                  ),
                  ...(await ipcServices.download.listSocialProfiles()).map((profile) => ({
                    inspectionId: profile.profileUrl,
                    platform: profile.platform,
                    platformLabel: MAPPED_PROFILE_SITE_LABELS[profile.platform],
                    mapping: Object.values(profile.categories).some(
                      (category) => category.state === 'mapping'
                    )
                      ? ({ state: 'running' } as const)
                      : undefined,
                    profile: {
                      username: profile.owner,
                      profileUrl: profile.profileUrl
                    },
                    totalAssetCount: Object.values(profile.categories).reduce(
                      (total, category) => total + category.items.length,
                      0
                    )
                  }))
                ]}
                onSelect={(profileUrl) => {
                  void handleParseProfileUrl(profileUrl)
                }}
              />
              <AddUrlPopover
                addLocalMediaLabel={t('transcript.library.addMedia')}
                cancelLabel={t('download.cancel')}
                confirmDisabled={!canConfirmAddUrl}
                confirmLabel={t('download.fetch')}
                contentRef={popoverRef}
                description={t('download.enterUrlDescription')}
                invalidMessage={
                  batchRequiresOneClick
                    ? t('errors.batchRequiresOneClick')
                    : hasAddUrlValue && !canConfirmAddUrl
                      ? t('errors.invalidUrl')
                      : undefined
                }
                moreActionsLabel={t('download.moreAddActions')}
                onAddLocalMedia={() => {
                  void pickAndImportMedia()
                }}
                onCancel={() => {
                  setAddUrlPopoverOpen(false)
                }}
                onConfirm={() => {
                  void handleConfirmAddUrl()
                }}
                oneClickDownloadDescription={t('download.oneClickDownloadTooltip')}
                oneClickDownloadEnabled={settings.oneClickDownload}
                oneClickDownloadLabel={t('download.oneClickDownload')}
                onOpenChange={setAddUrlPopoverOpen}
                onOpenSupportedSites={onOpenSupportedSites}
                onToggleOneClickDownload={() => {
                  saveSetting({ key: 'oneClickDownload', value: !settings.oneClickDownload })
                }}
                onTriggerClick={() => {
                  void handleOpenAddUrlPopover()
                }}
                onValueChange={setAddUrlValue}
                open={addUrlPopoverOpen}
                placeholder={t('download.urlPlaceholder')}
                submitting={isSubmitting}
                supportedSitesLabel={t('menu.supportedSites')}
                title={t('download.enterUrl')}
                triggerLabel={t('download.pasteUrlButton')}
                value={addUrlValue}
              />
            </div>
          )
        }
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

              {activeTab === 'profile' && !profileInspection && !profileInspectionLoading && (
                <Input
                  className="h-9 w-[320px] text-sm"
                  onChange={(event) => setProfileUrl(event.target.value)}
                  placeholder={t('instagramProfile.urlPlaceholder')}
                  value={profileUrl}
                />
              )}

              {activeTab === 'profile' && profileInspection && !profileInspectionLoading && (
                <div className="flex min-w-0 items-center gap-2">
                  <Button
                    className="h-9 min-w-0 max-w-[220px] justify-start gap-2 px-0 font-normal text-muted-foreground text-sm hover:bg-transparent hover:text-foreground"
                    disabled={profileBusy}
                    onClick={async () => {
                      try {
                        const selectedPath = await ipcServices.fs.selectDirectory()
                        if (selectedPath) {
                          setProfileCustomDownloadPath(selectedPath)
                        }
                      } catch (selectError) {
                        logger.error('Failed to select directory:', selectError)
                        toast.error(t('settings.directorySelectError'))
                      }
                    }}
                    title={profileCustomDownloadPath || settings.downloadPath}
                    variant="ghost"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {profileCustomDownloadPath ||
                        settings.downloadPath ||
                        t('download.autoFolderPlaceholder')}
                    </span>
                  </Button>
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
                  <Button
                    disabled={loading || !url.trim()}
                    onClick={settings.oneClickDownload ? handleOneClickDownload : handleFetchVideo}
                  >
                    {settings.oneClickDownload
                      ? t('download.oneClickDownloadNow')
                      : t('download.startDownload')}
                  </Button>
                )
              ) : activeTab === 'profile' ? (
                profileInspection ? (
                  <Button
                    disabled={profileDownloadLoading || selectedProfileCategories.size === 0}
                    onClick={handleDownloadProfile}
                  >
                    {profileDownloadLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {t('instagramProfile.downloadSelected')}
                  </Button>
                ) : profileInspectionLoading ? null : (
                  <Button
                    disabled={profileBusy || !profileUrl.trim()}
                    onClick={() => {
                      void inspectInstagramProfile(profileUrl)
                    }}
                  >
                    {t('instagramProfile.scan')}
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
        profileTabContent={
          <InstagramProfilePreview
            batchMapping={batchMapping}
            categoryJobs={profileQueueKnown ? profileCategoryJobs : undefined}
            error={profileError}
            inspection={profileInspection}
            loading={
              profileInspectionLoading ||
              (!profileQueueKnown && Boolean(profileInspection?.mapping))
            }
            mapOptions={
              <>
                <MapAutoDownloadToggle />
                <ProfileMapBatchStatus scope={profileUrl} />
              </>
            }
            mappingCategory={
              profileQueueKnown
                ? mappingCategory
                : (profileInspection?.mapping?.category ?? mappingCategory)
            }
            onCancelCategory={(category) => {
              const job = profileCategoryJobs.get(category)?.job
              if (job) {
                cancelMappingJob(job.id).catch((error: unknown) => {
                  toast.error(
                    error instanceof Error ? error.message : t('instagramProfile.scanFailed')
                  )
                })
              }
            }}
            onMapAll={() => mapAllProfileSources(profileUrl, profileDownloadPathRef.current)}
            onMapCategory={(category) => {
              void (profileQueueKnown ? queueInstagramCategory : inspectInstagramProfile)(
                profileUrl,
                category
              )
            }}
            onStopMapping={() => {
              void stopProfileMapping()
            }}
            onSubscribe={
              profileInspection
                ? () => profileSubscribe.openSubscribe(profileInspection.profile.profileUrl)
                : undefined
            }
            onToggleCategory={(category, selected) => {
              setSelectedProfileCategories((previous) => {
                const next = new Set(previous)
                if (selected) {
                  next.add(category)
                } else {
                  next.delete(category)
                }
                return next
              })
              setSelectedProfileItems((previous) => {
                const next = new Set(previous)
                for (const item of profileInspection?.categories.find(
                  (entry) => entry.category === category
                )?.items ?? []) {
                  if (selected && !item.downloaded) {
                    next.add(item.id)
                  } else {
                    next.delete(item.id)
                  }
                }
                return next
              })
            }}
            onToggleItem={(category, id, selected) => {
              const items = new Set(selectedProfileItems)
              if (selected) {
                items.add(id)
              } else {
                items.delete(id)
              }
              setSelectedProfileItems(items)
              setSelectedProfileCategories((previous) => {
                const next = new Set(previous)
                if (
                  profileInspection?.categories
                    .find((entry) => entry.category === category)
                    ?.items?.some((item) => items.has(item.id))
                ) {
                  next.add(category)
                } else {
                  next.delete(category)
                }
                return next
              })
            }}
            renderAvatar={(avatarUrl) => (
              <RemoteImage
                alt=""
                className="h-full w-full object-cover"
                placeholderClassName="h-full w-full"
                src={avatarUrl}
              />
            )}
            selectedCategories={selectedProfileCategories}
            selectedItems={selectedProfileItems}
            stopping={profileMappingStopping}
            subscribed={profileSubscribe.isSubscribed(
              'instagram',
              profileInspection?.profile.username
            )}
          />
        }
        profileTabLabel={t('instagramProfile.tab')}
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
        tabsDisabled={playlistBusy || profileBusy}
      />
      {onlyFansUrl && (
        <OnlyFansProfileDialog
          batchMapping={batchMapping}
          command={browserProfileCommand}
          destination={settings.downloadPath}
          download={async (input) => {
            const result = await browserProfileDownload(input)
            clearStartFailures([mapIds.browser(input.url)])
            return result
          }}
          key={onlyFansUrl}
          mapOptions={
            <>
              <MapAutoDownloadToggle />
              <ProfileMapBatchStatus scope={onlyFansUrl} />
            </>
          }
          onClose={() => setOnlyFansUrl(null)}
          onMapAll={(directory) => mapAllProfileSources(onlyFansUrl, directory)}
          onMapStarted={followOnlyFansMap}
          recovery={onlyFansRecovery}
          url={onlyFansUrl}
        />
      )}
      {collectionProfile && (
        <ProfileCollectionDialog
          destination={settings.downloadPath}
          key={`${collectionProfile.platform}-${collectionProfile.owner}-${collectionProfile.selected}`}
          onClose={() => setCollectionProfile(null)}
          onDownload={async (collection, destination) => {
            if (collectionProfile.platform === 'TikTok') {
              await ipcServices.download.downloadSocialMedia({
                url: collection.url,
                customDownloadPath: destination || undefined
              })
            } else {
              await startOneClickDownload(collection.url, {
                collection: true,
                customDownloadPath: destination || undefined
              })
            }
          }}
          onInspect={
            collectionProfile.platform === 'TikTok'
              ? (url) => ipcServices.download.inspectSocialMedia(url)
              : undefined
          }
          onMap={async (collection, destination) => {
            setCollectionProfile(null)
            if (collection.mapping === 'profile') {
              setSocialProfileDestination(destination)
              setSocialProfileUrl(collection.url)
              return
            }
            await handleParsePlaylistUrl(collection.url)
            setPlaylistCustomDownloadPath(destination)
          }}
          profile={collectionProfile}
        />
      )}
      {socialUrl && (
        <SocialMediaDialog
          destination={settings.downloadPath}
          key={socialUrl}
          onClose={() => setSocialUrl(null)}
          onDownload={(request) => ipcServices.download.downloadSocialMedia(request)}
          onInspect={(url) => ipcServices.download.inspectSocialMedia(url)}
          onVideoOptions={handleParseSingleUrl}
          url={socialUrl}
        />
      )}
      {socialProfileUrl && (
        <SocialProfileDialog
          batchMapping={batchMapping}
          cancelJob={async (category) => {
            const job = socialProfileJobs.get(category)?.job
            if (job) {
              await cancelMappingJob(job.id)
            }
          }}
          destination={socialProfileDestination || settings.downloadPath}
          downloadItems={async (profileUrl, category, ids, destination) => {
            const result = await ipcServices.download.downloadSocialProfileItems(
              profileUrl,
              category,
              ids,
              destination
            )
            if (socialProfileSource) {
              const { owner, platform } = socialProfileSource
              clearStartFailures([mapIds.social(platform, owner, category)])
            }
            return result
          }}
          getProfile={(profileUrl) => ipcServices.download.getSocialProfile(profileUrl)}
          jobs={socialProfileJobs}
          key={socialProfileUrl}
          mapOptions={
            <>
              <MapAutoDownloadToggle />
              <ProfileMapBatchStatus scope={socialProfileUrl} />
            </>
          }
          mapProfile={async (profileUrl, category, directory) => {
            const profile = await ipcServices.download.mapSocialProfile(profileUrl, category)
            downloadSocialWhenMapped(profileUrl, category, profile, directory)
            void refreshMappingJobs()
            return profile
          }}
          onClose={() => {
            setSocialProfileUrl(null)
            setSocialProfileDestination('')
          }}
          onMapAll={(directory) => mapAllProfileSources(socialProfileUrl, directory)}
          onSubscribe={(profileUrl) => profileSubscribe.openSubscribe(profileUrl)}
          openLogin={(profileUrl) => ipcServices.download.openSocialProfileLogin(profileUrl)}
          stopProfile={async (profileUrl) => {
            const profile = await ipcServices.download.stopSocialProfile(profileUrl)
            void refreshMappingJobs()
            return profile
          }}
          subscribed={profileSubscribe.isSubscribed(
            socialProfileSource?.platform,
            socialProfileSource?.owner
          )}
          tiktokSignIn={
            socialProfileSource?.platform === 'tiktok'
              ? {
                  value: settings.tiktokSignIn,
                  browserForCookies: settings.browserForCookies,
                  hasFile: Boolean(settings.cookiesPath?.trim()),
                  save: saveTikTokSignIn
                }
              : undefined
          }
          transcribeItems={(profileUrl, category, ids, destination) =>
            ipcServices.ai.queueYouTubeTranscripts(profileUrl, category, ids, destination)
          }
          url={socialProfileUrl}
        />
      )}
      {profileSubscribe.dialog}
      <IngestDropOverlay
        description={t('download.ingestDropDescription')}
        kind={dropKind}
        mediaTitle={t('download.ingestDropMedia')}
        mixedTitle={t('download.ingestDropMixed')}
        urlTitle={t('download.ingestDropUrl')}
        visible={isDragging}
      />
    </>
  )
}
