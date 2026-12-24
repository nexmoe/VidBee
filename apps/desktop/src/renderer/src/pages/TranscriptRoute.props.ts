import type { TFunction } from "i18next";
import type { ButtonHTMLAttributes, ComponentProps, ComponentType, ReactNode } from "react";
import type { Group, Panel, Separator } from "react-resizable-panels";
import type { TranscriptWidgetPorts } from "../components/transcript/TranscriptWidgets.props.js";
import type { TranscriptViewportPorts } from "../hooks/use-transcript-viewport.js";
import type {
  TranscriptSegmentView,
  TranscriptSnapshotView,
  TranscriptSpeakerView,
} from "../store/TranscriptLibrary.model.js";
import type {
  EnsurePlaybackSessionInput,
  PlaybackSlotId,
  TakePlaybackSessionInput,
  TranscriptPlaybackClock,
  TranscriptPlaybackPresentation,
  TranscriptPlaybackSession,
  TranscriptPlayerControls,
} from "../store/transcript-playback.js";
import type { TranscriptInfoFields } from "./TranscriptInfo.model.js";

/**
 * Inputs and actions exposed by the conversation and captions shell on a transcript.
 *
 * **Example** (Identify the required caption rows)
 *
 * ```ts
 * import type { TranscriptSidePanelProps } from "./TranscriptRoute.props.js"
 * export const rows: TranscriptSidePanelProps["segments"] = []
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptSidePanelProps {
  collapsed: boolean;
  currentSegmentId: string | null;
  currentTimeMs: number;
  downloadId: string;
  /** Worker/task error text when local ASR failed. */
  error?: string | null | undefined;
  /** Local ASR ended in a failed task state. */
  failed?: boolean | undefined;
  /** True when Desktop already has a stored transcript record. */
  hasStoredTranscript?: boolean | undefined;
  noSpeech: boolean;
  noSpeechDetail: string;
  /** Stop an in-flight local ASR run. */
  onCancel?: (() => void) | undefined;
  /** Open another video's transcript from conversation history. */
  onOpenDownload?: (downloadId: string, conversation?: { promptId: string; threadId?: string }) => void;
  /** Retry a failed local ASR run. */
  onRetry?: (() => void) | undefined;
  /** Persist the visible tab on the transcript route. */
  onRouteTabChange?: (tab: string, threadId: string | null) => void;
  onSeek: (seconds: number) => void;
  /** Start local ASR from the idle empty state. */
  onStart?: (() => void) | undefined;
  /**
   * Whether AI prompts may run. False during first-pass ASR even if live
   * lines are already on screen. Speaker overlay of a finished transcript
   * stays true so existing prompt results remain reachable.
   */
  promptsReady?: boolean | undefined;
  ready: boolean;
  resolveColorIndex: (speakerId: string | null) => number | null;
  resolveSpeaker: (speakerId: string | null) => string;
  /** Active conversation id from the transcript route search. */
  routeTab?: string | undefined;
  /** Chat thread id from the transcript route search. */
  routeThreadId?: string | undefined;
  running: boolean;
  runningLabel: string;
  segments: TranscriptSegmentView[];
  /** Platform and channel printed under the share card title. */
  sourceByline?: string | undefined;
  /** Cached local cover URL printed on the share card. */
  sourceCover?: string | null | undefined;
  /** Media duration for the share-card progress bar. */
  sourceDurationMs?: number | undefined;
  /** Available subtitle sources for bilingual reading. */
  sources?: TranscriptSnapshotView["sources"] | undefined;
  /** Media title printed on the share card header. */
  sourceTitle?: string | undefined;
  /** Public video URL used as the Cloud cache identity. */
  sourceUrl?: string | null | undefined;
  /** Speakers used when relabeling a caption. */
  speakers?: TranscriptSpeakerView[] | undefined;
  /** Live transcription pipeline stage from the worker. */
  stage?: string | null | undefined;
  /** Persisted stage timings so the clock survives navigation and restarts. */
  stageHistory?: Array<{ stage: string; startedAt: number }> | undefined;
  /** Typewriter incoming ASR lines. Off when viewing a finished caption track. */
  streamLive?: boolean | undefined;
  /** ISO 639 / BCP-47 language of the visible captions. */
  transcriptLanguage?: string | null | undefined;
  /** Whether these captions came from ASR / platform-auto or a human track. */
  transcriptOrigin?: "ai" | "human" | undefined;
}

/**
 * Components and playback state supplied by the transcript route assembly.
 *
 * **Example** (Build a stand-in for the page's player slot)
 *
 * ```ts
 * import type { TranscriptRouteProps } from "./TranscriptRoute.props.js"
 * export const StandIn: TranscriptRouteProps["PlaybackSlot"] = () => null
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptRouteProps {
  readonly Button: ComponentType<
    ButtonHTMLAttributes<HTMLButtonElement> & {
      readonly size?: "icon" | "sm";
      readonly variant?: "ghost" | "outline";
    }
  >;
  readonly DragRegion: ComponentType<{ readonly className: string; readonly children?: ReactNode }>;
  readonly NoDrag: ComponentType<{ readonly className: string; readonly children?: ReactNode }>;
  readonly PlaybackSlot: ComponentType<{ readonly className?: string; readonly slot: PlaybackSlotId }>;
  readonly PlaybackStandby: ComponentType<{
    readonly isAudio: boolean;
    readonly onPlay: () => void;
    readonly subtitle: string | null;
    readonly thumbnail: string | null;
    readonly title: string;
  }>;
  readonly ResizableHandle: ComponentType<ComponentProps<typeof Separator> & { readonly autoHide?: boolean }>;
  readonly ResizablePanel: ComponentType<ComponentProps<typeof Panel>>;
  readonly ResizablePanelGroup: ComponentType<ComponentProps<typeof Group>>;
  readonly sidePanelPorts: TranscriptSidePanelPorts;
  readonly Tooltip: ComponentType<{ readonly children?: ReactNode }>;
  readonly TooltipContent: ComponentType<{ readonly side?: "bottom"; readonly children?: ReactNode }>;
  readonly TooltipTrigger: ComponentType<{ readonly asChild?: boolean; readonly children?: ReactNode }>;
  readonly useActions: (input: {
    readonly downloadId: string;
    readonly snapshot: TranscriptSnapshotView | null;
    readonly invalidateDetail: () => void;
    readonly setHoldingAsrIdle: (holding: boolean) => void;
    readonly applyLoaded: (snapshot: TranscriptSnapshotView) => void;
  }) => {
    readonly handleRetry: () => Promise<void>;
    readonly handleForce: () => Promise<void>;
    readonly handleSelectSource: (key: string) => Promise<void>;
    readonly handleCancel: () => Promise<void>;
  };
  readonly useDocumentWrites: () => {
    readonly upsert: (snapshot: TranscriptSnapshotView) => void;
    readonly useTitleBar: (header: ReactNode) => void;
    readonly hasTitleBar: boolean;
  };
  readonly useDownload: (downloadId: string) => {
    readonly title: string | null | undefined;
    readonly thumbnail: string | null | undefined;
    readonly url: string | null | undefined;
    readonly isSubtitleOnly: boolean;
    readonly channel: string | null;
    readonly duration: number | null | undefined;
    readonly savedFileName: string | null | undefined;
    readonly fileSize: number | null;
    readonly byline: (t: TFunction) => string;
    readonly info: (t: TFunction) => Partial<TranscriptInfoFields>;
    readonly playbackInput: (
      cachedThumbnail: string | null | undefined,
      snapshot: TranscriptSnapshotView | null,
      fallbackTitle: string
    ) => EnsurePlaybackSessionInput;
  };
  readonly useNavigation: () => {
    readonly downloadId: string;
    readonly fromParty?: boolean;
    readonly routeTab: string | undefined;
    readonly routeThreadId: string | undefined;
    readonly goBack: () => void;
    readonly linkToParty: () => void;
    readonly selectTab: (tab: string, threadId: string | null) => void;
    readonly openDownload: (id: string, conversation?: { promptId: string; threadId?: string }) => void;
  };
  readonly usePlayback: () => {
    readonly session: TranscriptPlaybackSession | null;
    readonly clock: TranscriptPlaybackClock;
    readonly controls: Pick<TranscriptPlayerControls, "seek"> | null;
    readonly ensureSession: (input: EnsurePlaybackSessionInput) => void;
    readonly takeSession: (input: TakePlaybackSessionInput) => void;
    readonly releaseIdle: (downloadId: string) => void;
    readonly setPresentation: (presentation: TranscriptPlaybackPresentation) => void;
    readonly seedCues: (snapshot: TranscriptSnapshotView) => void;
  };
  readonly useRefresh: (downloadId: string) => () => Promise<TranscriptSnapshotView>;
  readonly useThumbnail: (url: string | null | undefined) => string | null | undefined;
  readonly viewportPorts: TranscriptViewportPorts;
  readonly widgetPorts: TranscriptWidgetPorts;
}

/**
 * Props shared by the transcript caption editor and its host pane.
 *
 * **Example** (Read the caption segment selection field)
 *
 * ```ts
 * import type { TranscriptCaptionsPaneProps } from "./TranscriptRoute.props.js"
 * export const active: TranscriptCaptionsPaneProps["currentSegmentId"] = null
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptCaptionsPaneProps {
  collapsed: boolean;
  currentSegmentId: string | null;
  currentTimeMs: number;
  /** Download this transcript belongs to, used to remember thinking-step collapse. */
  downloadId?: string | undefined;
  /** Hide the outer border and Transcript tab when hosted inside TranscriptSidePanel. */
  embedded?: boolean | undefined;
  /** Worker/task error text when local ASR failed. */
  error?: string | null | undefined;
  /** Local ASR ended in a failed task state. */
  failed?: boolean | undefined;
  noSpeech: boolean;
  noSpeechDetail: string;
  /** Stop an in-flight local ASR run. */
  onCancel?: (() => void) | undefined;
  /** Retry a failed local ASR run. */
  onRetry?: (() => void) | undefined;
  onSeek: (seconds: number) => void;
  /** Start local ASR from the idle empty state. */
  onStart?: (() => void) | undefined;
  /** Open a new video chat with an editable translation request, without submitting it. */
  onTranslate?: (() => void) | undefined;
  ready: boolean;
  resolveColorIndex: (speakerId: string | null) => number | null;
  resolveSpeaker: (speakerId: string | null) => string;
  running: boolean;
  runningLabel: string;
  segments: TranscriptSegmentView[];
  /** Platform and channel printed under the share card title. */
  sourceByline?: string | null | undefined;
  /** Cached local cover URL printed on the share card. */
  sourceCover?: string | null | undefined;
  /** Media duration for the share-card progress bar. */
  sourceDurationMs?: number | undefined;
  /** Subtitle sources and the currently selected original source. */
  sources?: TranscriptSnapshotView["sources"] | undefined;
  /** Media title printed on the share card header. */
  sourceTitle?: string | undefined;
  /** Speakers used in the speaker-change context menu. */
  speakers?: TranscriptSpeakerView[] | undefined;
  /** Live transcription pipeline stage from the worker. */
  stage?: string | null | undefined;
  /** Persisted stage timings so the clock survives navigation and restarts. */
  stageHistory?: Array<{ stage: string; startedAt: number }> | undefined;
  /** Typewriter incoming ASR lines. Off when viewing a finished caption track. */
  streamLive?: boolean | undefined;
}

/**
 * The caption editor and conversation content mounted by the transcript sidebar.
 *
 * **Example** (Type the optional active conversation node)
 *
 * ```ts
 * import type { TranscriptSidePanelPorts } from "./TranscriptRoute.props.js"
 * export const none: NonNullable<ReturnType<TranscriptSidePanelPorts["useConversation"]>>["activePrompt"] = null
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptSidePanelPorts {
  readonly CaptionsPane: ComponentType<TranscriptCaptionsPaneProps>;
  readonly useConversation: (
    props: TranscriptSidePanelProps,
    captionTab: {
      readonly id: "transcript";
      readonly label: string;
      readonly icon: ReactNode;
    }
  ) => {
    readonly tabs: ReactNode;
    readonly activePrompt: ReactNode;
    readonly history: ReactNode;
    readonly onTranslate: () => void;
  } | null;
}
