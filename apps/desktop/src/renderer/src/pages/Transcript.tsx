import { AsrUpgradeDialog } from "@renderer/components/transcript/AsrUpgradeDialog";
import { SpeakerCountDialog } from "@renderer/components/transcript/SpeakerCountDialog";
import { TranscriptExportDialog } from "@renderer/components/transcript/TranscriptExportDialog";
import { TranscriptSidePanel } from "@renderer/components/transcript/TranscriptSidePanel";
import { TranscriptSourceSwitch } from "@renderer/components/transcript/TranscriptSourceSwitch";
import { TranscriptSpeakersPane } from "@renderer/components/transcript/TranscriptSpeakersPane";
import { segmentAtTime } from "@renderer/lib/transcript-index";
import {
  isInProgressTranscript,
  needsTranscriptRetry,
  resolveTranscriptWorkspaceView,
  shouldOfferAsrStart,
  transcriptProgressLabelKey,
} from "@renderer/lib/transcript-library";
import { resolveMediaDurationMs } from "@renderer/lib/transcript-speakers";
import { speakersFromSegments } from "@renderer/lib/transcript-stream";
import * as A from "effect/Array";
import * as O from "effect/Option";
import { Captions, ChevronLeft, PanelRightClose, PanelRightOpen, RotateCw, Sparkles, UsersRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";
import { useTranscriptViewport } from "../hooks/use-transcript-viewport";
import { fileNameFromPath } from "./TranscriptInfo.model";
import type { ReactNode, RefObject } from "react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import type { TranscriptSegmentView, TranscriptSpeakerView } from "../store/TranscriptLibrary.model";
import type { TranscriptRouteProps } from "./TranscriptRoute.props";

const EMPTY_SEGMENTS: TranscriptSegmentView[] = [];
const EMPTY_SPEAKERS: TranscriptSpeakerView[] = [];
const WIDE_LAYOUT_QUERY = "(min-width: 1024px)";

/**
 * Track whether the transcript workspace has room for a side-by-side layout.
 *
 * @returns True when the window is at the `lg` breakpoint or wider.
 */
const useWideTranscriptLayout = (): boolean => {
  const [isWide, setIsWide] = useState(() =>
    typeof window === "undefined" ? true : window.matchMedia(WIDE_LAYOUT_QUERY).matches
  );

  useEffect(() => {
    const media = window.matchMedia(WIDE_LAYOUT_QUERY);
    const sync = (): void => {
      setIsWide(media.matches);
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
    };
  }, []);

  return isWide;
};

interface TranscriptSplitProps
  extends Pick<TranscriptRouteProps, "ResizableHandle" | "ResizablePanel" | "ResizablePanelGroup"> {
  captions: ReactNode;
  captionsRef: RefObject<PanelImperativeHandle | null>;
  media: ReactNode;
  onCaptionsResize: () => void;
  orientation: "horizontal" | "vertical";
  resizeLabel: string;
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
  resizeLabel,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
}: TranscriptSplitProps) {
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: `vidbee-transcript-${orientation}`,
    onlySaveAfterUserInteractions: true,
  });
  const isHorizontal = orientation === "horizontal";
  return (
    <ResizablePanelGroup
      className="min-h-0 flex-1"
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      orientation={orientation}
    >
      <ResizablePanel
        className="min-h-0 min-w-0"
        defaultSize={isHorizontal ? "52%" : "38%"}
        id="transcript-media"
        minSize={isHorizontal ? "28%" : "22%"}
      >
        {media}
      </ResizablePanel>
      <ResizableHandle aria-label={resizeLabel} autoHide />
      <ResizablePanel
        className="min-h-0 min-w-0"
        collapsedSize="0px"
        collapsible
        defaultSize={isHorizontal ? "48%" : "62%"}
        id="transcript-captions"
        minSize={isHorizontal ? "24%" : "30%"}
        onResize={onCaptionsResize}
        panelRef={captionsRef}
      >
        {captions}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

interface TranscriptHeaderProps
  extends Pick<TranscriptRouteProps, "Button" | "NoDrag" | "Tooltip" | "TooltipTrigger" | "TooltipContent"> {
  backLabel: string;
  canExport: boolean;
  canForce: boolean;
  canUpgrade: boolean;
  captionsCollapsed: boolean;
  collapseLabel: string;
  expandLabel: string;
  exportLabel: string;
  failed: boolean;
  linkPartyLabel: string;
  onBack: () => void;
  onExport: () => void;
  onForce: () => void;
  onLinkParty: () => void;
  onRetry: () => void;
  onToggleCaptions: () => void;
  onUpgrade: () => void;
  retryLabel: string;
  sourceKind?: "asr" | "captions" | null | undefined;
  sourceLabel?: string | undefined;
  sourceSwitch?: ReactNode;
  stillTranscribeLabel: string;
  title: string;
  upgradeLabel: string;
}

/**
 * Caption / AI source mark: icon only, source name in a tooltip.
 */
function TranscriptSourceIcon({
  sourceKind,
  sourceLabel,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
}: Pick<TranscriptHeaderProps, "sourceKind" | "sourceLabel" | "Tooltip" | "TooltipTrigger" | "TooltipContent">) {
  const icon =
    sourceKind === "captions" ? (
      <Captions className="block size-4 text-muted-foreground" />
    ) : sourceKind === "asr" ? (
      <Sparkles className="block size-4 text-violet-500" />
    ) : null;
  if (icon === null) {
    return null;
  }
  if (sourceLabel == null || sourceLabel === "") {
    return (
      <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center">
        {icon}
      </span>
    );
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
  );
}

/**
 * Compact document header hosted in the window drag region.
 */
function TranscriptHeader({
  backLabel,
  Button,
  NoDrag,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  canExport,
  canForce,
  canUpgrade,
  captionsCollapsed,
  collapseLabel,
  expandLabel,
  exportLabel,
  failed,
  linkPartyLabel,
  onBack,
  onExport,
  onForce,
  onLinkParty,
  onRetry,
  onToggleCaptions,
  onUpgrade,
  retryLabel,
  sourceKind,
  sourceLabel,
  sourceSwitch,
  stillTranscribeLabel,
  title,
  upgradeLabel,
}: TranscriptHeaderProps) {
  return (
    <>
      <NoDrag className="inline-flex items-center">
        <Button aria-label={backLabel} className="h-8 w-8" onClick={onBack} size="icon" variant="ghost">
          <ChevronLeft className="block size-4" />
        </Button>
      </NoDrag>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {sourceSwitch == null && (sourceKind === "captions" || sourceKind === "asr") ? (
          <NoDrag className="inline-flex items-center">
            <TranscriptSourceIcon
              sourceKind={sourceKind}
              sourceLabel={sourceLabel}
              Tooltip={Tooltip}
              TooltipTrigger={TooltipTrigger}
              TooltipContent={TooltipContent}
            />
          </NoDrag>
        ) : null}
        <h1 className="truncate font-semibold text-sm leading-none">{title}</h1>
      </div>
      <NoDrag className="flex shrink-0 items-center gap-1.5">
        {sourceSwitch}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button aria-label={linkPartyLabel} className="h-8 w-8" onClick={onLinkParty} size="icon" variant="ghost">
              <UsersRound />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{linkPartyLabel}</TooltipContent>
        </Tooltip>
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
  );
}

/**
 * Render and synchronize the open transcript workspace.
 *
 * **Example** (Use the workspace with the document's route ports)
 *
 * ```ts
 * import { TranscriptPage } from "./Transcript.js"
 * export const Workspace = TranscriptPage
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptPage({
  Button,
  DragRegion,
  NoDrag,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  PlaybackSlot,
  PlaybackStandby,
  sidePanelPorts,
  widgetPorts,
  viewportPorts,
  useNavigation,
  useDocumentWrites,
  useDownload,
  useThumbnail,
  useRefresh,
  useActions,
  usePlayback,
}: TranscriptRouteProps) {
  const {
    downloadId,
    fromParty,
    routeTab,
    routeThreadId,
    goBack,
    linkToParty,
    selectTab: onRouteTabChange,
    openDownload,
  } = useNavigation();
  const { t } = useTranslation();
  const { hasTitleBar, useTitleBar, upsert } = useDocumentWrites();
  const isWide = useWideTranscriptLayout();
  const [exportOpen, setExportOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [speakerCountOpen, setSpeakerCountOpen] = useState(false);
  const [captionsCollapsed, setCaptionsCollapsed] = useState(false);
  const { session, clock, controls, ensureSession, takeSession, releaseIdle, setPresentation, seedCues } =
    usePlayback();
  const captionsRef = usePanelRef();
  const syncCaptionsCollapsed = useCallback(() => {
    setCaptionsCollapsed(captionsRef.current?.isCollapsed() ?? false);
  }, [captionsRef]);

  const toggleCaptions = useCallback(() => {
    const panel = captionsRef.current;
    if (panel === null) {
      return;
    }
    if (panel.isCollapsed()) {
      panel.expand();
    } else {
      panel.collapse();
    }
    setCaptionsCollapsed(panel.isCollapsed());
  }, [captionsRef]);

  const download = useDownload(downloadId);
  const sourceByline = useMemo(() => download.byline(t), [download, t]);

  const refresh = useRefresh(downloadId);
  const { snapshot, partials, holdingAsrIdle, setHoldingAsrIdle, applyLoaded, invalidateDetail } =
    useTranscriptViewport({
      downloadId,
      ports: viewportPorts,
      refresh,
      upsert,
      onRemoved: goBack,
      playbackDownloadId: session?.downloadId,
      seedCues,
    });

  const committedSegments = holdingAsrIdle ? EMPTY_SEGMENTS : (snapshot?.record?.segments ?? EMPTY_SEGMENTS);
  const sources = useMemo(() => {
    const raw = snapshot?.sources ?? [];
    if (!holdingAsrIdle) {
      return raw;
    }
    return A.map(raw, (source) => ({ ...source, selected: source.key === "asr" }));
  }, [holdingAsrIdle, snapshot?.sources]);
  const selectedTranscriptSource = O.getOrUndefined(A.findFirst(sources, (source) => source.selected));
  const selectedSourceKind = selectedTranscriptSource?.kind ?? snapshot?.sourceKind ?? null;
  const viewingCaptions = holdingAsrIdle ? false : selectedSourceKind === "captions";
  const workspace = resolveTranscriptWorkspaceView({
    committed: committedSegments,
    hasRecord: holdingAsrIdle ? false : Boolean(snapshot?.record),
    listState: snapshot?.listState ?? "none",
    partials,
    rediarize: snapshot?.rediarize,
    viewingCaptions,
  });
  const running = workspace.running;
  const streamLive = workspace.streamLive;
  const segments = workspace.segments;
  const liveSpeakers = useMemo(() => speakersFromSegments(segments), [segments]);
  const storedSpeakers = snapshot?.record?.speakers;
  const speakers =
    storedSpeakers != null && storedSpeakers.length > 0
      ? storedSpeakers
      : liveSpeakers.length > 0
        ? liveSpeakers
        : EMPTY_SPEAKERS;
  const speakerName = useCallback(
    (speakerId: string | null): string => {
      if (speakerId === null || speakerId === "") {
        return t("transcript.unknownSpeaker");
      }
      return (
        O.getOrUndefined(
          A.findFirst(speakers, (speaker) => speaker.id === speakerId || speaker.speakerKey === speakerId)
        )?.displayName ?? t("transcript.unknownSpeaker")
      );
    },
    [speakers, t]
  );
  const speakerColorIndex = useCallback(
    (speakerId: string | null): number | null => {
      if (speakerId === null || speakerId === "") {
        return null;
      }
      return (
        O.getOrUndefined(
          A.findFirst(speakers, (speaker) => speaker.id === speakerId || speaker.speakerKey === speakerId)
        )?.sortIndex ?? null
      );
    },
    [speakers]
  );

  const cachedThumbnail = useThumbnail(download.thumbnail);
  const playbackInput = useMemo(
    () => download.playbackInput(cachedThumbnail, snapshot, t("transcript.title")),
    [cachedThumbnail, download, snapshot, t]
  );
  const { filePath: mediaPath, isAudio, subtitle, thumbnail, title } = playbackInput;
  const isSubtitleOnly = download.isSubtitleOnly;
  const currentTime = session?.downloadId === downloadId ? clock.currentTime : 0;
  const duration = session?.downloadId === downloadId ? clock.duration : 0;
  const durationMs = useMemo(() => resolveMediaDurationMs(duration * 1000, segments), [duration, segments]);
  const currentTimeMs = Math.round(currentTime * 1000);
  const currentSegment = useMemo(() => segmentAtTime(segments, currentTimeMs), [currentTimeMs, segments]);
  useEffect(() => {
    if (isSubtitleOnly) {
      return;
    }
    ensureSession({
      downloadId,
      filePath: mediaPath,
      isAudio,
      subtitle,
      thumbnail,
      title,
    });
    return () => {
      releaseIdle(downloadId);
    };
  }, [downloadId, ensureSession, isAudio, isSubtitleOnly, mediaPath, releaseIdle, subtitle, thumbnail, title]);

  const sessionInput = playbackInput;
  const ownsPlayer = session?.downloadId === downloadId;
  const seek = useCallback(
    (seconds: number) => {
      if (sessionInput.filePath === null || sessionInput.filePath === "") {
        return;
      }
      if (ownsPlayer) {
        controls?.seek(seconds);
        return;
      }
      takeSession({ ...sessionInput, seekTo: seconds });
    },
    [controls, ownsPlayer, sessionInput, takeSession]
  );

  const handlePlayThis = useCallback(() => {
    takeSession(sessionInput);
  }, [sessionInput, takeSession]);

  const { handleRetry, handleForce, handleSelectSource, handleCancel } = useActions({
    downloadId,
    snapshot,
    invalidateDetail,
    setHoldingAsrIdle,
    applyLoaded,
  });

  const handleExport = useCallback(() => {
    setExportOpen(true);
  }, []);

  const noSpeech = holdingAsrIdle ? false : snapshot?.listState === "no-speech";
  const failed = holdingAsrIdle
    ? false
    : needsTranscriptRetry(snapshot?.listState ?? "none", Boolean(snapshot?.record), segments.length);
  const ready = workspace.ready;
  const transcriptLanguage =
    selectedTranscriptSource?.languageCode ?? selectedTranscriptSource?.language ?? snapshot?.record?.language ?? null;
  const transcriptOrigin: "ai" | "human" =
    snapshot?.sourceKind === "asr" || selectedTranscriptSource?.auto === true ? "ai" : "human";
  const fromCaptions = viewingCaptions;
  const canStartAsr =
    holdingAsrIdle ||
    shouldOfferAsrStart({
      failed,
      noSpeech,
      ready,
      running,
      selectedSourceKind,
    });
  const sourceSwitch =
    sources.length > 1 ? (
      <TranscriptSourceSwitch
        ports={widgetPorts.source}
        onSelect={(key) => void handleSelectSource(key)}
        sources={sources}
      />
    ) : null;

  const header = useMemo(
    () => (
      <TranscriptHeader
        backLabel={t(fromParty === true ? "partyAccounts.nav" : "transcript.back")}
        Button={Button}
        NoDrag={NoDrag}
        Tooltip={Tooltip}
        TooltipTrigger={TooltipTrigger}
        TooltipContent={TooltipContent}
        canExport={Boolean(ready && segments.length > 0)}
        canForce={noSpeech}
        canUpgrade={mediaPath != null && mediaPath !== "" && !fromCaptions}
        captionsCollapsed={captionsCollapsed}
        collapseLabel={t("transcript.collapsePanel")}
        expandLabel={t("transcript.expandPanel")}
        exportLabel={t("transcript.export.action")}
        failed={failed}
        onBack={goBack}
        onExport={handleExport}
        linkPartyLabel={t("partyMedia.link")}
        onForce={() => void handleForce()}
        onLinkParty={linkToParty}
        onRetry={() => void handleRetry()}
        onToggleCaptions={toggleCaptions}
        onUpgrade={() => setUpgradeOpen(true)}
        retryLabel={t("transcript.retry")}
        sourceKind={snapshot?.sourceKind}
        sourceLabel={fromCaptions ? t("transcript.sourceCaptions") : ready ? t("transcript.sourceAi") : undefined}
        sourceSwitch={sourceSwitch}
        stillTranscribeLabel={t("transcript.stillTranscribe")}
        title={title}
        upgradeLabel={t("transcript.changeModel")}
      />
    ),
    [
      Button,
      NoDrag,
      Tooltip,
      TooltipTrigger,
      TooltipContent,
      captionsCollapsed,
      failed,
      fromParty,
      fromCaptions,
      goBack,
      handleExport,
      handleForce,
      handleRetry,
      linkToParty,
      mediaPath,
      noSpeech,
      ready,
      segments.length,
      snapshot?.sourceKind,
      sourceSwitch,
      t,
      title,
      toggleCaptions,
    ]
  );
  useTitleBar(header);
  const orientation = isWide ? "horizontal" : "vertical";
  const currentSpeakerId = currentSegment?.speakerId ?? null;
  useEffect(() => {
    if (session?.downloadId !== downloadId) {
      return;
    }
    setPresentation({
      currentSpeakerName: currentSpeakerId != null && currentSpeakerId !== "" ? speakerName(currentSpeakerId) : null,
      currentSpeakerSortIndex: speakerColorIndex(currentSpeakerId),
    });
  }, [currentSpeakerId, downloadId, session?.downloadId, setPresentation, speakerColorIndex, speakerName]);

  const mediaPane = (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {isSubtitleOnly ? null : (
        <div
          className={
            isAudio
              ? isWide
                ? "min-h-0 w-full min-w-0 shrink-0"
                : "min-h-0 min-w-0 flex-1"
              : "min-h-0 w-full min-w-0 shrink overflow-hidden"
          }
        >
          {ownsPlayer || session?.started !== true ? (
            <PlaybackSlot className="contents" slot="page" />
          ) : (
            <PlaybackStandby
              isAudio={isAudio}
              onPlay={handlePlayThis}
              subtitle={subtitle}
              thumbnail={thumbnail}
              title={title}
            />
          )}
        </div>
      )}
      <TranscriptSpeakersPane
        ports={widgetPorts.speakers}
        canAdjustSpeakers={
          mediaPath != null && mediaPath !== "" && ready && !isInProgressTranscript(snapshot?.listState ?? "none")
        }
        compact={!(isWide || isSubtitleOnly)}
        currentSpeakerId={currentSegment?.speakerId ?? null}
        currentTimeMs={currentTimeMs}
        durationMs={durationMs}
        info={{
          ...download.info(t),
          asrTier: snapshot?.record?.asrTier ?? snapshot?.asrTier,
          channel: download.channel,
          createdAt: snapshot?.record?.createdAt ?? snapshot?.updatedAt ?? null,
          durationMs: durationMs > 0 ? durationMs : (download.duration ?? 0) * 1000,
          fileName: download.savedFileName ?? fileNameFromPath(snapshot?.sourceFilePath),
          fileSize: download.fileSize,
          language: snapshot?.record?.language ?? null,
          segmentCount: segments.length,
          sourceKind: snapshot?.sourceKind ?? null,
          speakerCount: speakers.length,
          url: download.url ?? null,
        }}
        onAdjustSpeakers={() => setSpeakerCountOpen(true)}
        onSeek={seek}
        resolveSpeaker={speakerName}
        segments={segments}
        showTopBorder={!isSubtitleOnly}
        speakers={speakers}
      />
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {hasTitleBar ? null : (
        <DragRegion className="flex h-12 items-center gap-2 border-border/60 border-b px-3">{header}</DragRegion>
      )}
      <TranscriptSplit
        ResizableHandle={ResizableHandle}
        ResizablePanel={ResizablePanel}
        ResizablePanelGroup={ResizablePanelGroup}
        captions={
          <TranscriptSidePanel
            ports={sidePanelPorts}
            collapsed={captionsCollapsed}
            currentSegmentId={currentSegment?.id ?? null}
            currentTimeMs={currentTimeMs}
            downloadId={downloadId}
            error={snapshot?.error ?? null}
            failed={failed}
            hasStoredTranscript={!holdingAsrIdle && Boolean(snapshot?.record)}
            noSpeech={noSpeech}
            noSpeechDetail={t("transcript.noSpeechDetail")}
            onCancel={running ? () => void handleCancel() : undefined}
            onOpenDownload={openDownload}
            onRetry={failed ? () => void handleRetry() : undefined}
            onRouteTabChange={onRouteTabChange}
            onSeek={seek}
            onStart={canStartAsr ? () => void handleForce() : undefined}
            promptsReady={Boolean(ready)}
            ready={Boolean(ready) || segments.length > 0}
            resolveColorIndex={speakerColorIndex}
            resolveSpeaker={speakerName}
            routeTab={routeTab}
            routeThreadId={routeThreadId}
            running={running}
            runningLabel={t(transcriptProgressLabelKey(snapshot?.listState, snapshot?.stage, segments.length > 0))}
            segments={segments}
            sourceByline={sourceByline}
            sourceCover={thumbnail}
            sourceDurationMs={durationMs}
            sources={sources}
            sourceTitle={download.title ?? title}
            sourceUrl={download.url ?? null}
            speakers={speakers}
            stage={
              snapshot?.listState === "queued"
                ? "queued"
                : snapshot?.listState === "retry-scheduled"
                  ? "retry-scheduled"
                  : snapshot?.stage
            }
            stageHistory={snapshot?.stageHistory ?? []}
            streamLive={streamLive}
            transcriptLanguage={transcriptLanguage}
            transcriptOrigin={transcriptOrigin}
          />
        }
        captionsRef={captionsRef}
        key={orientation}
        media={mediaPane}
        onCaptionsResize={syncCaptionsCollapsed}
        orientation={orientation}
        resizeLabel={t("transcript.resizeHandle")}
      />
      <TranscriptExportDialog
        ports={widgetPorts.export}
        isAudio={isAudio}
        mediaPath={mediaPath}
        onOpenChange={setExportOpen}
        open={exportOpen}
        resolveSpeaker={speakerName}
        segments={committedSegments}
        sourceUrl={download.url ?? null}
        title={title}
      />
      <AsrUpgradeDialog
        ports={widgetPorts.upgrade}
        currentTier={snapshot?.asrTier}
        downloadId={downloadId}
        onOpenChange={setUpgradeOpen}
        onUpgraded={(next) => applyLoaded(next)}
        open={upgradeOpen}
      />
      <SpeakerCountDialog
        ports={widgetPorts.speakerCount}
        currentCount={snapshot?.speakerCount}
        downloadId={downloadId}
        onOpenChange={setSpeakerCountOpen}
        onUpdated={(next) => {
          applyLoaded(next);
        }}
        open={speakerCountOpen}
      />
    </div>
  );
}
