import { AsrUpgradeDialog } from '@renderer/components/transcript/AsrUpgradeDialog'
import { MediaTransformSummaryCard } from '@renderer/components/transcript/MediaTransformSummaryCard'
import { SpeakerCountDialog } from '@renderer/components/transcript/SpeakerCountDialog'
import { TaskStatusDetailView } from '@renderer/components/transcript/TaskStatusDetailView'
import { TranscriptExportDialog } from '@renderer/components/transcript/TranscriptExportDialog'
import {
  fileNameFromPath,
  type TranscriptInfoFields,
  TranscriptInfoPane
} from '@renderer/components/transcript/TranscriptInfoPane'
import { TranscriptPlaybackSlot } from '@renderer/components/transcript/TranscriptPlaybackSlot'
import { TranscriptPlaybackStandby } from '@renderer/components/transcript/TranscriptPlaybackStandby'
import { TranscriptSidePanel } from '@renderer/components/transcript/TranscriptSidePanel'
import { TranscriptSourceSwitch } from '@renderer/components/transcript/TranscriptSourceSwitch'
import { TranscriptSpeakersPane } from '@renderer/components/transcript/TranscriptSpeakersPane'
import { Button } from '@renderer/components/ui/button'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup
} from '@renderer/components/ui/resizable'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { DesktopChromeContext, useTitleBar } from '@renderer/desktop-chrome'
import { useCachedThumbnail } from '@renderer/hooks/use-cached-thumbnail'
import { resolveDetailCapabilities } from '@renderer/lib/detail-capabilities'
import { ipcEvents, ipcServices } from '@renderer/lib/ipc'
import {
  bumpDetailRequest,
  detailVersionMoved,
  mergeTranscriptDetail,
  takeDetailResponse,
  transcriptBodyKey
} from '@renderer/lib/transcript-detail-merge'
import { segmentAtTime } from '@renderer/lib/transcript-index'
import {
  isAsrTaskInFlight,
  isInProgressTranscript,
  isListedTranscript,
  needsTranscriptRetry,
  resolveTranscriptWorkspaceView,
  shouldOfferAsrStart,
  shouldShowNoSubtitlesEmptyState,
  transcriptProgressLabelKey
} from '@renderer/lib/transcript-library'
import {
  buildTranscriptPlaybackInput,
  findDownloadRecord
} from '@renderer/lib/transcript-playback-source'
import { resolveMediaDurationMs } from '@renderer/lib/transcript-speakers'
import {
  type PartialTranscriptRow,
  speakersFromSegments,
  toPartialSegmentViews
} from '@renderer/lib/transcript-stream'
import { transcriptTabSearch } from '@renderer/lib/transcript-tab-search'
import {
  ensurePlaybackSessionAtom,
  playbackClockAtom,
  playbackControlsAtom,
  playbackPresentationAtom,
  playbackSessionAtom,
  releaseIdlePlaybackAtom,
  takePlaybackSessionAtom
} from '@renderer/store/transcript-playback'
import { seedPlaybackCuesAtom } from '@renderer/store/transcript-playback-cues'
import { pendingPromptTabAtom } from '@renderer/store/transcript-prompt-tab'
import {
  type TranscriptSegmentView,
  type TranscriptSnapshotView,
  type TranscriptSpeakerView,
  upsertTranscriptAtom
} from '@renderer/store/transcripts'
import { buildPromptTranscriptText } from '@shared/ai-prompt-text'
import { shareCardSourceByline } from '@shared/types/share-card'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { DragRegion, NoDrag } from '@vidbee/ui/components/ui/drag-region'
import {
  downloadPlatformDisplayLabel,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  Captions,
  ChevronLeft,
  PanelRightClose,
  PanelRightOpen,
  RotateCw,
  Sparkles
} from 'lucide-react'
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { type PanelImperativeHandle, useDefaultLayout, usePanelRef } from 'react-resizable-panels'
import { toast } from 'sonner'
import {
  getCodecLabel,
  getFormatLabel,
  getQualityLabel
} from '../components/download/download-item-utils'
import { type DownloadRecord, downloadRecordsAtom } from '../store/downloads'

const EMPTY_SEGMENTS: TranscriptSegmentView[] = []
const EMPTY_SPEAKERS: TranscriptSpeakerView[] = []
const WIDE_LAYOUT_QUERY = '(min-width: 1024px)'

/**
 * Map a download record onto Info tab fields that used to live in the details drawer.
 */
const downloadFieldsForInfo = (
  download: DownloadRecord | null,
  t: (key: string, options?: Record<string, unknown>) => string
): Partial<TranscriptInfoFields> => {
  if (!download) {
    return {}
  }
  const platform = resolveDownloadPlatform(download.url)
  const format = download.selectedFormat
  const quality = getQualityLabel(download)
  const playlistTitle = download.playlistTitle || download.playlistId
  const playlist = playlistTitle
    ? `${download.playlistTitle || t('playlist.untitled')}${
        download.playlistIndex !== undefined && download.playlistSize !== undefined
          ? ` ${t('playlist.positionLabel', {
              index: download.playlistIndex,
              total: download.playlistSize
            })}`
          : ''
      }`
    : null
  return {
    audioCodec: format?.acodec && format.acodec !== 'none' ? format.acodec : null,
    codec: getCodecLabel(download) ?? null,
    completedAt: download.completedAt ?? null,
    cookieSources: download.cookieSources ?? null,
    configuredCookieSources: download.configuredCookieSources,
    description: download.description ?? null,
    downloadPath: download.downloadPath ?? null,
    downloadedAt: download.createdAt ?? download.downloadedAt ?? null,
    format: getFormatLabel(download) ?? null,
    formatNote: format?.format_note ?? null,
    fps: format?.fps ? String(format.fps) : null,
    platformDomain: platform.domain,
    platformLabel: downloadPlatformDisplayLabel(platform, {
      local: t('download.localSource'),
      other: t('download.otherSource')
    }),
    playlist,
    protocol: format?.protocol ? format.protocol.toUpperCase() : null,
    quality: quality ?? null,
    startedAt: download.startedAt ?? null,
    subscription:
      download.origin === 'subscription'
        ? (download.subscriptionId ?? t('subscriptions.labels.unknown'))
        : null,
    tags: download.tags && download.tags.length > 0 ? download.tags.join(', ') : null,
    videoCodec: format?.vcodec && format.vcodec !== 'none' ? format.vcodec : null,
    views: download.viewCount == null ? null : download.viewCount.toLocaleString(),
    width: format?.width && !quality ? `${format.width}px` : null
  }
}

/**
 * Track whether the transcript workspace has room for a side-by-side layout.
 *
 * @returns True when the window is at the `lg` breakpoint or wider.
 */
const useWideTranscriptLayout = (): boolean => {
  const [isWide, setIsWide] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia(WIDE_LAYOUT_QUERY).matches
  )

  useEffect(() => {
    const media = window.matchMedia(WIDE_LAYOUT_QUERY)
    const sync = (): void => {
      setIsWide(media.matches)
    }
    sync()
    media.addEventListener('change', sync)
    return () => {
      media.removeEventListener('change', sync)
    }
  }, [])

  return isWide
}

interface TranscriptSplitProps {
  captions: ReactNode
  captionsRef: RefObject<PanelImperativeHandle | null>
  media: ReactNode
  onCaptionsResize: () => void
  orientation: 'horizontal' | 'vertical'
  resizeLabel: string
}

/**
 * Split the media player and transcript list with a draggable, collapsible handle.
 */
function TranscriptSplit({
  captions,
  captionsRef,
  media,
  onCaptionsResize,
  orientation,
  resizeLabel
}: TranscriptSplitProps) {
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: `vidbee-transcript-${orientation}`,
    onlySaveAfterUserInteractions: true
  })
  const isHorizontal = orientation === 'horizontal'
  return (
    <ResizablePanelGroup
      className="min-h-0 flex-1"
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      orientation={orientation}
    >
      <ResizablePanel
        className="min-h-0 min-w-0"
        defaultSize={isHorizontal ? '52%' : '38%'}
        id="transcript-media"
        minSize={isHorizontal ? '28%' : '22%'}
      >
        {media}
      </ResizablePanel>
      <ResizableHandle aria-label={resizeLabel} autoHide />
      <ResizablePanel
        className="min-h-0 min-w-0"
        collapsedSize="0px"
        collapsible
        defaultSize={isHorizontal ? '48%' : '62%'}
        id="transcript-captions"
        minSize={isHorizontal ? '24%' : '30%'}
        onResize={onCaptionsResize}
        panelRef={captionsRef}
      >
        {captions}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

interface TranscriptHeaderProps {
  backLabel: string
  canExport: boolean
  canForce: boolean
  canUpgrade: boolean
  captionsCollapsed: boolean
  collapseLabel: string
  expandLabel: string
  exportLabel: string
  failed: boolean
  onBack: () => void
  onExport: () => void
  onForce: () => void
  onRetry: () => void
  onToggleCaptions: () => void
  onUpgrade: () => void
  retryLabel: string
  sourceKind?: 'asr' | 'captions' | null
  sourceLabel?: string
  sourceSwitch?: ReactNode
  stillTranscribeLabel: string
  title: string
  upgradeLabel: string
}

/**
 * Caption / AI source mark: icon only, source name in a tooltip.
 */
function TranscriptSourceIcon({
  sourceKind,
  sourceLabel
}: Pick<TranscriptHeaderProps, 'sourceKind' | 'sourceLabel'>) {
  const icon =
    sourceKind === 'captions' ? (
      <Captions className="block size-4 text-muted-foreground" />
    ) : sourceKind === 'asr' ? (
      <Sparkles className="block size-4 text-violet-500" />
    ) : null
  if (!icon) {
    return null
  }
  if (!sourceLabel) {
    return (
      <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center">
        {icon}
      </span>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={sourceLabel}
          className="inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          type="button"
        >
          {icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{sourceLabel}</TooltipContent>
    </Tooltip>
  )
}

interface DetailHeaderProps {
  backLabel: string
  onBack: () => void
  title: string
  children?: ReactNode
}

/** Render the title and navigation shared by all three detail modes. */
function DetailHeader({ backLabel, onBack, title, children }: DetailHeaderProps) {
  return (
    <>
      <NoDrag className="inline-flex items-center">
        <Button
          aria-label={backLabel}
          className="h-8 w-8"
          onClick={onBack}
          size="icon"
          variant="ghost"
        >
          <ChevronLeft className="block size-4" />
        </Button>
      </NoDrag>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {children}
        <h1 className="truncate font-semibold text-sm leading-none">{title}</h1>
      </div>
    </>
  )
}

/**
 * Compact document header hosted in the window drag region.
 */
function TranscriptHeader({
  backLabel,
  canExport,
  canForce,
  canUpgrade,
  captionsCollapsed,
  collapseLabel,
  expandLabel,
  exportLabel,
  failed,
  onBack,
  onExport,
  onForce,
  onRetry,
  onToggleCaptions,
  onUpgrade,
  retryLabel,
  sourceKind,
  sourceLabel,
  sourceSwitch,
  stillTranscribeLabel,
  title,
  upgradeLabel
}: TranscriptHeaderProps) {
  return (
    <>
      <DetailHeader backLabel={backLabel} onBack={onBack} title={title}>
        {!sourceSwitch && (sourceKind === 'captions' || sourceKind === 'asr') ? (
          <NoDrag className="inline-flex items-center">
            <TranscriptSourceIcon sourceKind={sourceKind} sourceLabel={sourceLabel} />
          </NoDrag>
        ) : null}
      </DetailHeader>
      <NoDrag className="flex shrink-0 items-center gap-1.5">
        {sourceSwitch}
        {canUpgrade ? (
          <Button onClick={onUpgrade} size="sm" variant="ghost">
            {upgradeLabel}
          </Button>
        ) : null}
        {canExport ? (
          <Button onClick={onExport} size="sm" variant="outline">
            {exportLabel}
          </Button>
        ) : null}
        <Button
          aria-label={captionsCollapsed ? expandLabel : collapseLabel}
          className="h-8 w-8"
          onClick={onToggleCaptions}
          size="icon"
          type="button"
          variant="ghost"
        >
          {captionsCollapsed ? <PanelRightOpen /> : <PanelRightClose />}
        </Button>
        {failed ? (
          <Button onClick={onRetry} size="sm">
            <RotateCw />
            {retryLabel}
          </Button>
        ) : null}
        {canForce ? (
          <Button onClick={onForce} size="sm">
            <Sparkles />
            {stillTranscribeLabel}
          </Button>
        ) : null}
      </NoDrag>
    </>
  )
}

/** Open an isolated detail view for each library item. */
export function TranscriptPage() {
  const { downloadId } = useParams({ from: '/downloads/$downloadId/transcript' })
  return <TranscriptDetailPage downloadId={downloadId} key={downloadId} />
}

/** Resolve the local file before enabling playback or audio tools. */
function useAvailableMediaPath(candidate: string | null, completedAt?: number) {
  const [checked, setChecked] = useState<{ path: string; completedAt?: number; exists: boolean }>()
  useEffect(() => {
    if (!candidate) {
      return
    }
    let active = true
    /** Recheck the current output when returning from an external file manager. */
    const check = async () => {
      const exists = await ipcServices.fs.fileExists(candidate).catch(() => false)
      if (active) {
        setChecked({ path: candidate, completedAt, exists })
      }
    }
    void check()
    window.addEventListener('focus', check)
    return () => {
      active = false
      window.removeEventListener('focus', check)
    }
  }, [candidate, completedAt])
  const verified = checked?.path === candidate && checked?.completedAt === completedAt
  return {
    mediaPath: verified && checked.exists ? candidate : null,
    checkingMedia: Boolean(candidate && !verified)
  }
}

/** Display the task, playable result or full workspace for the current item. */
function TranscriptDetailPage({ downloadId }: { downloadId: string }) {
  const { tab: routeTab, thread: routeThreadId } = useSearch({
    from: '/downloads/$downloadId/transcript'
  })
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/downloads/$downloadId/transcript' })

  /**
   * Persist the visible conversation on the transcript route.
   *
   * @param tab Transcript tab, prompt id, or chat prompt id.
   * @param threadId Chat thread when the tab is a conversation.
   */
  const onRouteTabChange = useCallback(
    (tab: string, threadId: string | null): void => {
      void navigate({
        replace: true,
        search: transcriptTabSearch(tab, threadId),
        to: '/downloads/$downloadId/transcript'
      })
    },
    [navigate]
  )
  const chrome = useContext(DesktopChromeContext)
  const isWide = useWideTranscriptLayout()
  const records = useAtomValue(downloadRecordsAtom)
  const pendingPromptTab = useAtomValue(pendingPromptTabAtom)
  const upsert = useSetAtom(upsertTranscriptAtom)
  const detailRequestRef = useRef(0)
  const detailExpectRef = useRef({ identity: null as string | null, updatedAt: 0 })
  const [transcriptRequested, setTranscriptRequested] = useState(false)
  const [startingAsr, setStartingAsr] = useState(false)
  const [transcriptLoading, setTranscriptLoading] = useState(true)
  const [snapshot, setSnapshot] = useState<TranscriptSnapshotView | null>(null)
  const [holdingAsrIdle, setHoldingAsrIdle] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [speakerCountOpen, setSpeakerCountOpen] = useState(false)
  const [partials, setPartials] = useState<TranscriptSegmentView[]>(EMPTY_SEGMENTS)
  const [captionsCollapsed, setCaptionsCollapsed] = useState(false)
  const session = useAtomValue(playbackSessionAtom)
  const clock = useAtomValue(playbackClockAtom)
  const controls = useAtomValue(playbackControlsAtom)
  const ensureSession = useSetAtom(ensurePlaybackSessionAtom)
  const takeSession = useSetAtom(takePlaybackSessionAtom)
  const releaseIdle = useSetAtom(releaseIdlePlaybackAtom)
  const setPresentation = useSetAtom(playbackPresentationAtom)
  const hadListedTranscript = useRef(false)
  const captionsRef = usePanelRef()
  const syncCaptionsCollapsed = useCallback(() => {
    setCaptionsCollapsed(captionsRef.current?.isCollapsed() ?? false)
  }, [captionsRef])

  const toggleCaptions = useCallback(() => {
    const panel = captionsRef.current
    if (!panel) {
      return
    }
    if (panel.isCollapsed()) {
      panel.expand()
    } else {
      panel.collapse()
    }
    setCaptionsCollapsed(panel.isCollapsed())
  }, [captionsRef])

  const currentDownload = findDownloadRecord(records, downloadId)
  const [savedDownload, setSavedDownload] = useState<DownloadRecord | null>(null)
  const download = currentDownload ?? savedDownload

  useEffect(() => {
    if (currentDownload) {
      setSavedDownload(null)
      return
    }
    let active = true
    // Cancellation removes the active row; the terminal task is still available by ID.
    void ipcServices.history
      .getHistoryById(downloadId)
      .then((item) => {
        if (active && item) {
          setSavedDownload({
            ...item,
            createdAt: item.createdAt ?? item.downloadedAt,
            entryType: 'history'
          })
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [currentDownload, downloadId])

  const sourceByline = useMemo(() => {
    if (!download) {
      return ''
    }
    const platform = resolveDownloadPlatform(download.url)
    return shareCardSourceByline(
      downloadPlatformDisplayLabel(platform, {
        local: t('download.localSource'),
        other: t('download.otherSource')
      }),
      download.uploader || download.channel
    )
  }, [download, t])

  /**
   * Commit a full snapshot and ignore any detail fetch still in flight.
   *
   * @param next RPC snapshot that includes caption text, or `record: null`.
   */
  const applyLoaded = useCallback(
    (next: TranscriptSnapshotView) => {
      detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
      setSnapshot((current) => mergeTranscriptDetail(current, next))
      upsert(next)
    },
    [upsert]
  )

  useEffect(() => {
    let active = true
    let loadVersion = 0
    /** Load existing transcript text and import available sidecar captions. */
    const load = async () => {
      const version = ++loadVersion
      setTranscriptLoading(true)
      try {
        const next = (await ipcServices.transcript.getForDownload(
          downloadId
        )) as TranscriptSnapshotView
        if (!active || version !== loadVersion) {
          return
        }
        if (isListedTranscript(next.listState)) {
          hadListedTranscript.current = true
        }
        applyLoaded(next)
      } catch {
        // The download record can still provide a local playback path.
      } finally {
        if (active && version === loadVersion) {
          setTranscriptLoading(false)
        }
      }
    }
    void load()
    const offCompleted = ipcEvents.on('download:completed', (id: unknown) => {
      if (id === downloadId) {
        void load()
      }
    })
    const offUpdated = ipcEvents.on('transcript:updated', (...args: unknown[]) => {
      const next = args[0] as TranscriptSnapshotView
      if (next?.downloadTaskId !== downloadId) {
        return
      }
      if (isListedTranscript(next.listState)) {
        hadListedTranscript.current = true
      }
      setSnapshot((current) => {
        if (detailVersionMoved(current, next)) {
          detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
        }
        return mergeTranscriptDetail(current, next)
      })
      upsert(next)
      if (hadListedTranscript.current && next.listState === 'none') {
        void navigate({ to: '/' })
      }
    })
    const offPartial = ipcEvents.on('transcript:partial', (...args: unknown[]) => {
      const payload = args[0] as {
        downloadTaskId?: string
        segments?: PartialTranscriptRow[]
      }
      if (payload?.downloadTaskId !== downloadId || !payload.segments) {
        return
      }
      setPartials(toPartialSegmentViews(payload.segments))
    })
    return () => {
      active = false
      detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
      ipcEvents.removeListener('download:completed', offCompleted)
      ipcEvents.removeListener('transcript:updated', offUpdated as (...args: unknown[]) => void)
      ipcEvents.removeListener('transcript:partial', offPartial as (...args: unknown[]) => void)
    }
  }, [applyLoaded, downloadId, navigate, upsert])

  const detailFetchKey = snapshot?.record
    ? [
        snapshot.record.id,
        snapshot.record.sourceKind ?? '',
        snapshot.record.language ?? '',
        snapshot.record.updatedAt ?? 0,
        snapshot.record.segmentsLoaded ? 1 : 0,
        snapshot.bodyStale ? 1 : 0,
        snapshot.bodyUpdatedAt ?? '',
        snapshot.sourceKind ?? ''
      ].join('|')
    : ''
  const needsDetailBody = Boolean(
    snapshot?.record && (snapshot.record.segmentsLoaded !== true || snapshot.bodyStale === true)
  )
  detailExpectRef.current = {
    identity: transcriptBodyKey(snapshot),
    updatedAt: snapshot?.record?.updatedAt ?? 0
  }

  useEffect(() => {
    if (!(needsDetailBody && detailFetchKey)) {
      return
    }
    const requestId = bumpDetailRequest(detailRequestRef.current)
    detailRequestRef.current = requestId
    const expected = detailExpectRef.current
    let cancelled = false
    void ipcServices.transcript
      .getDetail(downloadId)
      .then((detail) => {
        if (cancelled) {
          return
        }
        const next = detail as TranscriptSnapshotView
        let applied = false
        setSnapshot((current) => {
          const taken = takeDetailResponse(
            detailRequestRef.current,
            requestId,
            current,
            next,
            expected
          )
          applied = !taken.stale
          return taken.stale ? current : taken.snapshot
        })
        if (applied) {
          upsert(next)
        }
      })
      .catch(() => {
        // Keep the body already on screen. A later list revision starts another read.
      })
    return () => {
      cancelled = true
      detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
    }
  }, [detailFetchKey, downloadId, needsDetailBody, upsert])

  const seedCues = useSetAtom(seedPlaybackCuesAtom)
  useEffect(() => {
    if (session?.downloadId !== downloadId || !snapshot || snapshot.bodyStale === true) {
      return
    }
    seedCues(snapshot)
  }, [downloadId, seedCues, session?.downloadId, snapshot])

  useEffect(() => {
    if (!(snapshot?.listState && isInProgressTranscript(snapshot.listState))) {
      return
    }
    void ipcServices.transcript.getPartials(downloadId).then((rows) => {
      setPartials(toPartialSegmentViews(rows as PartialTranscriptRow[]))
    })
  }, [downloadId, snapshot?.listState])

  const committedSegments = holdingAsrIdle
    ? EMPTY_SEGMENTS
    : (snapshot?.record?.segments ?? EMPTY_SEGMENTS)
  const sources = useMemo(() => {
    const raw = snapshot?.sources ?? []
    if (!holdingAsrIdle) {
      return raw
    }
    return raw.map((source) => ({ ...source, selected: source.key === 'asr' }))
  }, [holdingAsrIdle, snapshot?.sources])
  const selectedSourceKind =
    sources.find((source) => source.selected)?.kind ?? snapshot?.sourceKind ?? null
  const viewingCaptions = holdingAsrIdle ? false : selectedSourceKind === 'captions'
  const workspace = resolveTranscriptWorkspaceView({
    committed: committedSegments,
    hasRecord: holdingAsrIdle ? false : Boolean(snapshot?.record),
    listState: snapshot?.listState ?? 'none',
    partials,
    rediarize: snapshot?.rediarize,
    viewingCaptions
  })
  const running = startingAsr || workspace.running
  const streamLive = workspace.streamLive
  const segments = workspace.segments
  const liveSpeakers = useMemo(() => speakersFromSegments(segments), [segments])
  const speakers =
    snapshot?.record?.speakers && snapshot.record.speakers.length > 0
      ? snapshot.record.speakers
      : liveSpeakers.length > 0
        ? liveSpeakers
        : EMPTY_SPEAKERS
  const speakerName = useCallback(
    (speakerId: string | null): string => {
      if (!speakerId) {
        return t('transcript.unknownSpeaker')
      }
      return (
        speakers.find((speaker) => speaker.id === speakerId || speaker.speakerKey === speakerId)
          ?.displayName ?? t('transcript.unknownSpeaker')
      )
    },
    [speakers, t]
  )
  const speakerColorIndex = useCallback(
    (speakerId: string | null): number | null => {
      if (!speakerId) {
        return null
      }
      return (
        speakers.find((speaker) => speaker.id === speakerId || speaker.speakerKey === speakerId)
          ?.sortIndex ?? null
      )
    },
    [speakers]
  )

  const cachedThumbnail = useCachedThumbnail(download?.thumbnail)
  const playbackInput = useMemo(
    () =>
      buildTranscriptPlaybackInput({
        cachedThumbnail,
        download,
        downloadId,
        fallbackTitle: t('transcript.title'),
        snapshot
      }),
    [cachedThumbnail, download, downloadId, snapshot, t]
  )
  const { filePath, isAudio, subtitle, thumbnail, title } = playbackInput
  const { mediaPath, checkingMedia } = useAvailableMediaPath(
    !download || download.status === 'completed' ? filePath : null,
    download?.completedAt
  )
  const capabilities = resolveDetailCapabilities({
    download,
    transcript: snapshot,
    mediaPath,
    routeTab:
      routeTab ??
      (pendingPromptTab?.downloadId === downloadId ? pendingPromptTab.promptId : undefined),
    transcriptRequested
  })
  const isTranscriptWorkspace = capabilities.mode === 'transcript-workspace'
  const canUseAudioTools = capabilities.canUseAudioTranscriptTools
  const currentTime = session?.downloadId === downloadId ? clock.currentTime : 0
  const duration = session?.downloadId === downloadId ? clock.duration : 0
  const durationMs = useMemo(
    () => resolveMediaDurationMs(duration * 1000, segments),
    [duration, segments]
  )
  const currentTimeMs = Math.round(currentTime * 1000)
  const currentSegment = useMemo(
    () => segmentAtTime(segments, currentTimeMs),
    [currentTimeMs, segments]
  )
  useEffect(() => {
    if (!capabilities.hasPlayableMedia) {
      return
    }
    ensureSession({
      downloadId,
      filePath: mediaPath,
      isAudio,
      subtitle,
      thumbnail,
      title
    })
    return () => {
      releaseIdle(downloadId)
    }
  }, [
    capabilities.hasPlayableMedia,
    downloadId,
    ensureSession,
    isAudio,
    mediaPath,
    releaseIdle,
    subtitle,
    thumbnail,
    title
  ])

  const sessionInput = useMemo(
    () => ({ ...playbackInput, filePath: mediaPath }),
    [mediaPath, playbackInput]
  )
  const ownsPlayer = session?.downloadId === downloadId
  const seek = useCallback(
    (seconds: number) => {
      if (!sessionInput.filePath) {
        return
      }
      if (ownsPlayer) {
        controls?.seek(seconds)
        return
      }
      takeSession({ ...sessionInput, seekTo: seconds })
    },
    [controls, ownsPlayer, sessionInput, takeSession]
  )

  const handlePlayThis = useCallback(() => {
    takeSession(sessionInput)
  }, [sessionInput, takeSession])

  /** Retry audio transcription for an existing workspace. */
  const handleRetry = useCallback(async () => {
    if (!canUseAudioTools) {
      return
    }
    detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
    try {
      const next = (await ipcServices.transcript.retry(downloadId)) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
    }
  }, [applyLoaded, canUseAudioTools, downloadId, t])

  /**
   * Start local ASR from the idle empty state or the no-speech "transcribe anyway" action.
   */
  const handleForce = useCallback(async () => {
    if (!canUseAudioTools) {
      return
    }
    setHoldingAsrIdle(false)
    detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
    try {
      const next = (await ipcServices.transcript.start({
        downloadId,
        force: true
      })) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      setHoldingAsrIdle(true)
      toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
    }
  }, [applyLoaded, canUseAudioTools, downloadId, t])

  /** Start AI transcription on demand from the no-subtitles empty state. */
  const handleGenerateAiSubtitles = useCallback(async () => {
    if (startingAsr || transcriptLoading || !canUseAudioTools) {
      return
    }
    setStartingAsr(true)
    detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
    try {
      const next = (await ipcServices.transcript.start({ downloadId })) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('notifications.transcriptionStartFailed')
      )
    } finally {
      setStartingAsr(false)
    }
  }, [applyLoaded, canUseAudioTools, downloadId, startingAsr, t, transcriptLoading])

  /** Open the workspace and request a transcript for this playable output. */
  const handleStartAsr = useCallback(async () => {
    if (startingAsr || transcriptLoading || !capabilities.canTranscribeOnDemand) {
      return
    }
    setTranscriptRequested(true)
    setStartingAsr(true)
    try {
      const next = (await ipcServices.transcript.start({ downloadId })) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      setTranscriptRequested(false)
      toast.error(
        error instanceof Error ? error.message : t('notifications.transcriptionStartFailed')
      )
    } finally {
      setStartingAsr(false)
    }
  }, [
    applyLoaded,
    capabilities.canTranscribeOnDemand,
    downloadId,
    startingAsr,
    t,
    transcriptLoading
  ])

  /**
   * Switch captions language, or hold the AI transcript idle empty state until the user starts ASR.
   *
   * Older hosts still start ASR on this IPC. Cancel that run unless ASR was already in flight.
   */
  const handleSelectSource = useCallback(
    async (key: string) => {
      const asrAlreadyInFlight = isAsrTaskInFlight(snapshot ?? {})
      detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
      try {
        const next = (await ipcServices.transcript.selectSource({
          downloadId,
          key
        })) as TranscriptSnapshotView
        if (key !== 'asr') {
          setHoldingAsrIdle(false)
          applyLoaded(next)
          return
        }
        const asrReady =
          next.sourceKind === 'asr' &&
          Boolean(next.record) &&
          !isInProgressTranscript(next.listState)
        if (asrReady || asrAlreadyInFlight) {
          setHoldingAsrIdle(false)
          applyLoaded(next)
          return
        }
        if (isAsrTaskInFlight(next)) {
          const cancelled = (await ipcServices.transcript.cancel(
            downloadId
          )) as TranscriptSnapshotView
          applyLoaded(cancelled)
        } else {
          applyLoaded(next)
        }
        setHoldingAsrIdle(true)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t('transcript.retryFailed'))
      }
    },
    [applyLoaded, downloadId, snapshot, t]
  )

  /**
   * Stop the in-flight local ASR run and return to captions when no AI transcript exists.
   */
  const handleCancel = useCallback(async () => {
    detailRequestRef.current = bumpDetailRequest(detailRequestRef.current)
    try {
      const next = (await ipcServices.transcript.cancel(downloadId)) as TranscriptSnapshotView
      applyLoaded(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('transcript.stopFailed'))
    }
  }, [applyLoaded, downloadId, t])

  const handleBack = useCallback(() => {
    void navigate({ to: '/' })
  }, [navigate])

  const handleExport = useCallback(() => {
    setExportOpen(true)
  }, [])

  const noSpeech = holdingAsrIdle || startingAsr ? false : snapshot?.listState === 'no-speech'
  const failed =
    holdingAsrIdle || startingAsr
      ? false
      : needsTranscriptRetry(
          snapshot?.listState ?? 'none',
          Boolean(snapshot?.record),
          segments.length
        )
  const ready = workspace.ready
  const selectedTranscriptSource = sources.find((source) => source.selected)
  const transcriptLanguage =
    selectedTranscriptSource?.languageCode ??
    selectedTranscriptSource?.language ??
    snapshot?.record?.language ??
    null
  const transcriptOrigin: 'ai' | 'human' =
    snapshot?.sourceKind === 'asr' || selectedTranscriptSource?.auto ? 'ai' : 'human'
  const fromCaptions = viewingCaptions
  const noSubtitles = shouldShowNoSubtitlesEmptyState({
    canUseAudioTools,
    failed,
    loading: transcriptLoading,
    noSpeech,
    ready,
    running,
    selectedSourceKind,
    sourcesCount: sources.length
  })
  const canStartAsr =
    canUseAudioTools &&
    !startingAsr &&
    (holdingAsrIdle ||
      shouldOfferAsrStart({
        failed,
        noSpeech,
        ready,
        running,
        selectedSourceKind
      }))
  const sourceSwitch =
    sources.length > 1 ? (
      <TranscriptSourceSwitch onSelect={(key) => void handleSelectSource(key)} sources={sources} />
    ) : null

  const header = useMemo(
    () =>
      isTranscriptWorkspace ? (
        <TranscriptHeader
          backLabel={t('transcript.back')}
          canExport={Boolean(ready && segments.length > 0)}
          canForce={noSpeech && canUseAudioTools}
          canUpgrade={canUseAudioTools && !fromCaptions && !startingAsr && !noSubtitles}
          captionsCollapsed={captionsCollapsed}
          collapseLabel={t('transcript.collapsePanel')}
          expandLabel={t('transcript.expandPanel')}
          exportLabel={t('transcript.export.action')}
          failed={failed && canUseAudioTools}
          onBack={handleBack}
          onExport={handleExport}
          onForce={() => void handleForce()}
          onRetry={() => void handleRetry()}
          onToggleCaptions={toggleCaptions}
          onUpgrade={() => setUpgradeOpen(true)}
          retryLabel={t('transcript.retry')}
          sourceKind={snapshot?.sourceKind}
          sourceLabel={
            fromCaptions
              ? t('transcript.sourceCaptions')
              : ready
                ? t('transcript.sourceAi')
                : undefined
          }
          sourceSwitch={sourceSwitch}
          stillTranscribeLabel={t('transcript.stillTranscribe')}
          title={title}
          upgradeLabel={t('transcript.changeModel')}
        />
      ) : (
        <DetailHeader backLabel={t('transcript.back')} onBack={handleBack} title={title} />
      ),
    [
      canUseAudioTools,
      captionsCollapsed,
      failed,
      fromCaptions,
      handleBack,
      handleExport,
      handleForce,
      handleRetry,
      isTranscriptWorkspace,
      noSpeech,
      noSubtitles,
      ready,
      segments.length,
      snapshot?.sourceKind,
      sourceSwitch,
      startingAsr,
      t,
      title,
      toggleCaptions
    ]
  )
  useTitleBar(header)
  const orientation = isWide ? 'horizontal' : 'vertical'
  const currentSpeakerId = currentSegment?.speakerId ?? null
  useEffect(() => {
    if (session?.downloadId !== downloadId) {
      return
    }
    setPresentation({
      currentSpeakerName: currentSpeakerId ? speakerName(currentSpeakerId) : null,
      currentSpeakerSortIndex: speakerColorIndex(currentSpeakerId)
    })
  }, [
    currentSpeakerId,
    downloadId,
    session?.downloadId,
    setPresentation,
    speakerColorIndex,
    speakerName
  ])

  const fileInfo: TranscriptInfoFields = {
    ...downloadFieldsForInfo(download, t),
    channel: download?.channel || download?.uploader || null,
    durationMs: durationMs > 0 ? durationMs : (download?.duration ?? 0) * 1000,
    fileName: fileNameFromPath(mediaPath) ?? download?.savedFileName,
    fileSize:
      download?.mediaTransform?.outputSizeBytes ??
      download?.fileSize ??
      download?.selectedFormat?.filesize ??
      download?.selectedFormat?.filesize_approx ??
      null,
    segmentCount: 0,
    speakerCount: 0,
    url: download?.url
  }
  const player =
    ownsPlayer || !session?.started ? (
      <TranscriptPlaybackSlot className="contents" slot="page" />
    ) : (
      <TranscriptPlaybackStandby
        isAudio={isAudio}
        onPlay={handlePlayThis}
        subtitle={subtitle}
        thumbnail={thumbnail}
        title={title}
      />
    )
  const mediaPane = (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {capabilities.hasPlayableMedia ? (
        <div
          className={
            isAudio
              ? isWide
                ? 'min-h-0 w-full min-w-0 shrink-0'
                : 'min-h-0 min-w-0 flex-1'
              : 'min-h-0 w-full min-w-0 shrink overflow-hidden'
          }
        >
          {player}
        </div>
      ) : null}
      <TranscriptSpeakersPane
        canAdjustSpeakers={
          canUseAudioTools && ready && !isInProgressTranscript(snapshot?.listState ?? 'none')
        }
        compact={isWide === false && capabilities.hasPlayableMedia}
        currentSpeakerId={currentSegment?.speakerId ?? null}
        currentTimeMs={currentTimeMs}
        durationMs={durationMs}
        info={{
          ...fileInfo,
          asrTier: snapshot?.record?.asrTier ?? snapshot?.asrTier,
          createdAt: snapshot?.record?.createdAt ?? snapshot?.updatedAt ?? null,
          language: snapshot?.record?.language ?? null,
          segmentCount: segments.length,
          sourceKind: snapshot?.sourceKind ?? null,
          speakerCount: speakers.length
        }}
        onAdjustSpeakers={() => setSpeakerCountOpen(true)}
        onSeek={seek}
        resolveSpeaker={speakerName}
        segments={segments}
        showTopBorder={capabilities.hasPlayableMedia}
        speakers={speakers}
      />
    </div>
  )

  const fallbackHeader = chrome ? null : (
    <DragRegion className="flex h-12 shrink-0 items-center gap-2 border-border/60 border-b px-3">
      {header}
    </DragRegion>
  )

  const loadingMedia =
    checkingMedia || (transcriptLoading && !filePath && download?.status === 'completed')

  if (!isTranscriptWorkspace) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        {fallbackHeader}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-6">
            {loadingMedia ? (
              <p className="text-muted-foreground text-sm" role="status">
                {t('download.loading')}
              </p>
            ) : capabilities.mode === 'media-result' && mediaPath ? (
              <>
                <div
                  className={
                    isAudio
                      ? 'min-h-48 overflow-hidden rounded-lg'
                      : 'aspect-video min-h-0 overflow-hidden rounded-lg bg-black'
                  }
                >
                  {player}
                </div>
                <MediaTransformSummaryCard
                  capabilities={capabilities}
                  download={download}
                  loadingTranscript={transcriptLoading}
                  mediaPath={mediaPath}
                  onGenerateTranscript={() => void handleStartAsr()}
                />
                <div className="overflow-hidden rounded-lg border bg-card">
                  <TranscriptInfoPane {...fileInfo} />
                </div>
              </>
            ) : download ? (
              <TaskStatusDetailView download={download} info={fileInfo} thumbnail={thumbnail} />
            ) : (
              <p className="text-muted-foreground text-sm">{t('download.noItems')}</p>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {fallbackHeader}
      <TranscriptSplit
        captions={
          <TranscriptSidePanel
            collapsed={captionsCollapsed}
            currentSegmentId={currentSegment?.id ?? null}
            currentTimeMs={currentTimeMs}
            downloadId={downloadId}
            error={snapshot?.error ?? null}
            failed={failed}
            hasStoredTranscript={!holdingAsrIdle && Boolean(snapshot?.record)}
            noSpeech={noSpeech}
            noSpeechDetail={t('transcript.noSpeechDetail')}
            noSubtitles={noSubtitles}
            onCancel={workspace.running ? () => void handleCancel() : undefined}
            onOpenDownload={(id, conversation) => {
              void navigate({
                params: { downloadId: id },
                search: conversation
                  ? transcriptTabSearch(conversation.promptId, conversation.threadId ?? null)
                  : {},
                to: '/downloads/$downloadId/transcript'
              })
            }}
            onRetry={failed && canUseAudioTools ? () => void handleRetry() : undefined}
            onRouteTabChange={onRouteTabChange}
            onSeek={seek}
            onStart={
              noSubtitles
                ? () => void handleGenerateAiSubtitles()
                : canStartAsr
                  ? () => void handleForce()
                  : undefined
            }
            promptsReady={Boolean(ready)}
            ready={Boolean(ready) || segments.length > 0}
            resolveColorIndex={speakerColorIndex}
            resolveSpeaker={speakerName}
            routeTab={routeTab}
            routeThreadId={routeThreadId}
            running={running}
            runningLabel={t(
              transcriptProgressLabelKey(
                startingAsr ? 'queued' : snapshot?.listState,
                snapshot?.stage,
                segments.length > 0
              )
            )}
            segments={segments}
            sourceByline={sourceByline}
            sourceCover={thumbnail}
            sourceDurationMs={durationMs}
            sources={sources}
            sourceTitle={download?.title ?? title}
            sourceUrl={download?.url ?? null}
            speakers={speakers}
            stage={
              startingAsr || snapshot?.listState === 'queued'
                ? 'queued'
                : snapshot?.listState === 'retry-scheduled'
                  ? 'retry-scheduled'
                  : snapshot?.stage
            }
            stageHistory={snapshot?.stageHistory ?? []}
            streamLive={streamLive}
            transcriptLanguage={transcriptLanguage}
            transcriptOrigin={transcriptOrigin}
            transcriptText={buildPromptTranscriptText(segments, speakerName)}
          />
        }
        captionsRef={captionsRef}
        key={orientation}
        media={mediaPane}
        onCaptionsResize={syncCaptionsCollapsed}
        orientation={orientation}
        resizeLabel={t('transcript.resizeHandle')}
      />
      <TranscriptExportDialog
        isAudio={isAudio}
        mediaPath={mediaPath}
        onOpenChange={setExportOpen}
        open={exportOpen}
        resolveSpeaker={speakerName}
        segments={committedSegments}
        sourceUrl={download?.url ?? null}
        title={title}
      />
      <AsrUpgradeDialog
        currentTier={snapshot?.asrTier}
        downloadId={downloadId}
        onOpenChange={setUpgradeOpen}
        onUpgraded={(next) => applyLoaded(next)}
        open={upgradeOpen && canUseAudioTools}
      />
      <SpeakerCountDialog
        currentCount={snapshot?.speakerCount}
        downloadId={downloadId}
        onOpenChange={setSpeakerCountOpen}
        onUpdated={(next) => {
          applyLoaded(next)
        }}
        open={speakerCountOpen && canUseAudioTools}
      />
    </div>
  )
}
