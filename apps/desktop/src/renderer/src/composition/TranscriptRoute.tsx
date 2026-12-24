import { TranscriptPlaybackSlot } from '@renderer/components/transcript/TranscriptPlaybackSlot'
import { TranscriptPlaybackStandby } from '@renderer/components/transcript/TranscriptPlaybackStandby'
import { Button } from '@renderer/components/ui/button'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup
} from '@renderer/components/ui/resizable'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { TranscriptCaptionsPane } from '@renderer/composition/TranscriptCaptions'
import { useTranscriptConversation } from '@renderer/composition/TranscriptConversation'
import { transcriptWidgetPorts } from '@renderer/composition/TranscriptWidgets'
import { DesktopChromeContext, useTitleBar } from '@renderer/desktop-chrome'
import { useCachedThumbnail } from '@renderer/hooks/use-cached-thumbnail'
import { plainTranslate } from '@renderer/lib/plain-translate'
import { buildTranscriptPlaybackInput } from '@renderer/lib/transcript-playback-source'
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
import { upsertTranscriptAtom } from '@renderer/store/transcripts'
import {
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
  useSearch
} from '@tanstack/react-router'
import { DragRegion, NoDrag } from '@vidbee/ui/components/ui/drag-region'
import {
  downloadPlatformDisplayLabel,
  resolveDownloadPlatform
} from '@vidbee/ui/lib/download-platform'
import { useAtomValue, useSetAtom } from 'jotai'
import { useCallback, useContext, useMemo } from 'react'
import { shareCardSourceByline } from '../../../compatibility/shared/types/share-card'
import {
  getCodecLabel,
  getFormatLabel,
  getQualityLabel
} from '../components/download/download-item-utils'
import { opensImageDetail } from '../lib/MediaKind.model'
import { partyLinkRequestAtom } from '../pages/parties/PartyLinkItem'
import { TranscriptPage } from '../pages/Transcript'
import type { TranscriptInfoFields } from '../pages/TranscriptInfo.model'
import type { TranscriptRouteProps } from '../pages/TranscriptRoute.props'
import { type DownloadRecord, downloadRecordsAtom } from '../store/downloads'
import {
  transcriptViewportPorts,
  useTranscriptActions,
  useTranscriptRefresh
} from './TranscriptViewport'

function useTranscriptRouteNavigation() {
  const { downloadId } = useParams({ from: '/downloads/$downloadId/transcript' })
  const { tab: routeTab, thread: routeThreadId } = useSearch({
    from: '/downloads/$downloadId/transcript'
  })
  const navigate = useNavigate({ from: '/downloads/$downloadId/transcript' })
  const router = useRouter()
  const fromParty = useLocation({
    select: ({ state }) => 'fromParty' in state && state.fromParty === true
  })
  const requestPartyLink = useSetAtom(partyLinkRequestAtom)
  const linkToParty = useCallback(
    () => requestPartyLink([downloadId]),
    [downloadId, requestPartyLink]
  )
  const goBack = useCallback(() => {
    if (fromParty && router.history.canGoBack()) {
      router.history.back()
      return
    }
    void navigate({ to: '/' })
  }, [fromParty, navigate, router])
  const selectTab = useCallback(
    (tab: string, threadId: string | null) => {
      void navigate({
        replace: true,
        state: true,
        search: transcriptTabSearch(tab, threadId),
        to: '/downloads/$downloadId/transcript'
      })
    },
    [navigate]
  )
  return {
    downloadId,
    fromParty,
    routeTab,
    routeThreadId,
    goBack,
    linkToParty,
    selectTab,
    openDownload: (id: string, conversation?: { promptId: string; threadId?: string }) => {
      void navigate({
        params: { downloadId: id },
        search: conversation
          ? transcriptTabSearch(conversation.promptId, conversation.threadId ?? null)
          : {},
        to: '/downloads/$downloadId/transcript'
      })
    }
  }
}

function useTranscriptDocumentWrites() {
  const chrome = useContext(DesktopChromeContext)
  const upsert = useSetAtom(upsertTranscriptAtom)
  return { upsert, useTitleBar, hasTitleBar: chrome != null }
}

function useTranscriptRoutePlayback() {
  const session = useAtomValue(playbackSessionAtom)
  const clock = useAtomValue(playbackClockAtom)
  const controls = useAtomValue(playbackControlsAtom)
  const ensureSession = useSetAtom(ensurePlaybackSessionAtom)
  const takeSession = useSetAtom(takePlaybackSessionAtom)
  const releaseIdle = useSetAtom(releaseIdlePlaybackAtom)
  const setPresentation = useSetAtom(playbackPresentationAtom)
  const seedCues = useSetAtom(seedPlaybackCuesAtom)
  return {
    session,
    clock,
    controls,
    ensureSession,
    takeSession,
    releaseIdle,
    setPresentation,
    seedCues
  }
}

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

const useTranscriptDownload: TranscriptRouteProps['useDownload'] = (downloadId) => {
  const records = useAtomValue(downloadRecordsAtom)
  const download = useMemo(() => {
    for (const record of records.values()) {
      if (record.id === downloadId) {
        return record
      }
    }
    return null
  }, [downloadId, records])

  return useMemo(
    () => ({
      byline: (t) =>
        download
          ? shareCardSourceByline(
              downloadPlatformDisplayLabel(resolveDownloadPlatform(download.url), {
                local: t('download.localSource'),
                other: t('download.otherSource')
              }),
              download.uploader || download.channel
            )
          : '',
      info: (t) => downloadFieldsForInfo(download, plainTranslate(t)),
      playbackInput: (cachedThumbnail, snapshot, fallbackTitle) =>
        buildTranscriptPlaybackInput({
          cachedThumbnail,
          download,
          downloadId,
          fallbackTitle,
          snapshot
        }),
      isSubtitleOnly: download?.taskKind === 'subtitles',
      channel: download?.channel || download?.uploader || null,
      duration: download?.duration,
      savedFileName: download?.savedFileName,
      fileSize:
        download?.fileSize ??
        download?.selectedFormat?.filesize ??
        download?.selectedFormat?.filesize_approx ??
        null,
      title: download?.title,
      thumbnail: download?.thumbnail,
      url: download?.url
    }),
    [download, downloadId]
  )
}

const sidePanelPorts = {
  CaptionsPane: TranscriptCaptionsPane,
  useConversation: useTranscriptConversation
}

/**
 * True when the record is a single saved still, which has no media to play or
 * transcribe and opens the image detail instead.
 */
const useIsSingleImage = (downloadId: string): boolean => {
  const records = useAtomValue(downloadRecordsAtom)
  return useMemo(() => {
    for (const record of records.values()) {
      if (record.id === downloadId) {
        return opensImageDetail(record)
      }
    }
    return false
  }, [downloadId, records])
}

/** Supply the existing playback and conversation views at the transcript route boundary. */
export function TranscriptRoute() {
  const { downloadId } = useParams({ from: '/downloads/$downloadId/transcript' })
  // Links from chats, playlists and older entry points still target the
  // transcript URL; images go to their own view instead of the video player.
  if (useIsSingleImage(downloadId)) {
    return <Navigate params={{ downloadId }} replace to="/downloads/$downloadId/image" />
  }
  return (
    <TranscriptPage
      Button={Button}
      DragRegion={DragRegion}
      NoDrag={NoDrag}
      PlaybackSlot={TranscriptPlaybackSlot}
      PlaybackStandby={TranscriptPlaybackStandby}
      ResizableHandle={ResizableHandle}
      ResizablePanel={ResizablePanel}
      ResizablePanelGroup={ResizablePanelGroup}
      sidePanelPorts={sidePanelPorts}
      Tooltip={Tooltip}
      TooltipContent={TooltipContent}
      TooltipTrigger={TooltipTrigger}
      useActions={useTranscriptActions}
      useDocumentWrites={useTranscriptDocumentWrites}
      useDownload={useTranscriptDownload}
      useNavigation={useTranscriptRouteNavigation}
      usePlayback={useTranscriptRoutePlayback}
      useRefresh={useTranscriptRefresh}
      useThumbnail={useCachedThumbnail}
      viewportPorts={transcriptViewportPorts}
      widgetPorts={transcriptWidgetPorts}
    />
  )
}
