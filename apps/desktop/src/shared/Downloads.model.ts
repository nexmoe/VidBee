import * as C from "@vidbee/downloader-core/Cookie.model";
import * as D from "@vidbee/downloader-core/Download.model";
import { OneClickContainerOption } from "@vidbee/downloader-core/format-preferences";
import * as Social from "@vidbee/downloader-core/social-media";
import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Q from "@vidbee/task-queue/Task.model";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Struct from "effect/Struct";
import { RpcArray, RpcMutableArray, RpcOptional } from "../renderer/src/transport/RpcField.model.js";
import { ObservedValue, RpcObserved } from "../renderer/src/transport/RpcObservation.model.js";
import { LegacyRejectionObservation } from "./LegacyRejection.model.js";

const $I = $DesktopId.create("shared/Downloads.model");

/**
 * Defines the download states exposed to renderer clients, including cancellation and processing.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadStatus } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadStatus)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadStatus = LiteralKit([
  "pending",
  "downloading",
  "processing",
  "completed",
  "error",
  "cancelled",
]).pipe($I.annoteSchema("DownloadStatus", { description: "Desktop projected status." }));
/**
 * Decoded representation validated by {@link DownloadStatus}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DownloadStatus = typeof DownloadStatus.Type;
/**
 * Describes a selectable media format and its codec, size, resolution and language metadata.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { VideoFormat } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(VideoFormat)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class VideoFormat extends S.Opaque<VideoFormat, { readonly brand: unique symbol }>()(
  S.StructWithRest(
    S.Struct({
      format_id: S.String.pipe(S.mutableKey),
      ext: S.String.pipe(S.mutableKey),
      height: ObservedValue.pipe(RpcOptional),
      width: ObservedValue.pipe(RpcOptional),
      fps: ObservedValue.pipe(RpcOptional),
      vcodec: ObservedValue.pipe(RpcOptional),
      acodec: ObservedValue.pipe(RpcOptional),
      filesize: ObservedValue.pipe(RpcOptional),
      filesize_approx: ObservedValue.pipe(RpcOptional),
      format_note: ObservedValue.pipe(RpcOptional),
      video_ext: ObservedValue.pipe(RpcOptional),
      audio_ext: ObservedValue.pipe(RpcOptional),
      tbr: ObservedValue.pipe(RpcOptional),
      quality: ObservedValue.pipe(RpcOptional),
      protocol: ObservedValue.pipe(RpcOptional),
      language: ObservedValue.pipe(RpcOptional),
    }),
    [S.Record(S.String, S.Unknown)]
  ).pipe(RpcObserved, $I.annoteSchema("VideoFormat", { description: "Desktop VideoFormat boundary value." }))
) {}
/**
 * Preserves extracted video metadata and available formats used to construct a download request.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { VideoInfo } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(VideoInfo)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class VideoInfo extends S.Opaque<VideoInfo, { readonly brand: unique symbol }>()(
  S.StructWithRest(
    S.Struct({
      id: S.String.pipe(S.mutableKey),
      title: S.String.pipe(S.mutableKey),
      thumbnail: ObservedValue.pipe(RpcOptional),
      duration: ObservedValue.pipe(RpcOptional),
      formats: RpcMutableArray(VideoFormat).pipe(S.mutableKey),
      extractor_key: ObservedValue.pipe(RpcOptional),
      webpage_url: ObservedValue.pipe(RpcOptional),
      description: ObservedValue.pipe(RpcOptional),
      view_count: ObservedValue.pipe(RpcOptional),
      uploader: ObservedValue.pipe(RpcOptional),
    }),
    [S.Record(S.String, S.Unknown)]
  ).pipe(RpcObserved, $I.annoteSchema("VideoInfo", { description: "Desktop VideoInfo boundary value." }))
) {}
/**
 * Validates an authored download command, including URL, output choices and optional batch or subscription context.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadOptions } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadOptions)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class DownloadOptions extends S.Opaque<DownloadOptions, { readonly brand: unique symbol }>()(
  S.Struct({
    batchId: S.String.pipe(RpcOptional),
    batchTitle: S.String.pipe(RpcOptional),
    batchOrder: S.Finite.pipe(RpcOptional),
    socialMedia: Social.SocialMediaOptionsSchema.pipe(S.toEncoded, RpcObserved, RpcOptional),
    singleVideo: S.Boolean.pipe(RpcOptional),
    url: S.String.pipe(S.mutableKey),
    type: D.DownloadType.pipe(S.mutableKey),
    format: S.String.pipe(RpcOptional),
    audioFormat: S.String.pipe(RpcOptional),
    audioFormatIds: RpcMutableArray(S.String).pipe(RpcOptional),
    startTime: S.String.pipe(RpcOptional),
    endTime: S.String.pipe(RpcOptional),
    downloadSubs: S.Boolean.pipe(RpcOptional),
    customDownloadPath: S.String.pipe(RpcOptional),
    customFilenameTemplate: S.String.pipe(RpcOptional),
    containerFormat: OneClickContainerOption.pipe(RpcOptional),
    tags: RpcMutableArray(S.String).pipe(RpcOptional),
    origin: Q.TaskOrigin.pipe(RpcOptional),
    subscriptionId: S.String.pipe(RpcOptional),
    title: ObservedValue.pipe(RpcOptional),
    thumbnail: ObservedValue.pipe(RpcOptional),
    description: ObservedValue.pipe(RpcOptional),
    channel: ObservedValue.pipe(RpcOptional),
    uploader: ObservedValue.pipe(RpcOptional),
    viewCount: ObservedValue.pipe(RpcOptional),
    duration: ObservedValue.pipe(RpcOptional),
    selectedFormat: ObservedValue.pipe(RpcOptional),
  }).pipe($I.annoteSchema("DownloadOptions", { description: "Desktop DownloadOptions boundary value." }))
) {}
/**
 * Describes a selectable playlist member with its source URL and playlist position.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlaylistEntry } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlaylistEntry)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlaylistEntry extends S.Opaque<PlaylistEntry, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.String.pipe(S.mutableKey),
    title: S.String.pipe(S.mutableKey),
    url: S.String.pipe(S.mutableKey),
    index: S.Finite.pipe(S.mutableKey),
    thumbnail: S.String.pipe(RpcOptional),
    mediaKind: D.PlaylistMediaKind.pipe(RpcOptional),
  }).pipe($I.annoteSchema("PlaylistEntry", { description: "Desktop PlaylistEntry boundary value." }))
) {}
/**
 * Describes a playlist and its entries before a batch download is admitted.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlaylistInfo } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlaylistInfo)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlaylistInfo extends S.Opaque<PlaylistInfo, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.String.pipe(S.mutableKey),
    title: S.String.pipe(S.mutableKey),
    entries: RpcMutableArray(PlaylistEntry).pipe(S.mutableKey),
    entryCount: S.Finite.pipe(S.mutableKey),
  }).pipe($I.annoteSchema("PlaylistInfo", { description: "Desktop PlaylistInfo boundary value." }))
) {}
/**
 * Validates playlist selection, range and output naming choices for a batch download.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlaylistDownloadOptions } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlaylistDownloadOptions)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlaylistDownloadOptions extends S.Opaque<PlaylistDownloadOptions, { readonly brand: unique symbol }>()(
  S.Struct({
    url: S.String.pipe(S.mutableKey),
    type: D.DownloadType.pipe(S.mutableKey),
    format: S.String.pipe(RpcOptional),
    entryIds: RpcMutableArray(S.String).pipe(RpcOptional),
    startIndex: S.Finite.pipe(RpcOptional),
    endIndex: S.Finite.pipe(RpcOptional),
    filenameFormat: S.String.pipe(RpcOptional),
    folderFormat: S.String.pipe(RpcOptional),
    customDownloadPath: S.String.pipe(RpcOptional),
    containerFormat: OneClickContainerOption.pipe(RpcOptional),
  }).pipe(
    $I.annoteSchema("PlaylistDownloadOptions", { description: "Desktop PlaylistDownloadOptions boundary value." })
  )
) {}
/**
 * Relates a created download to its originating playlist entry and position.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlaylistDownloadEntry } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlaylistDownloadEntry)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlaylistDownloadEntry extends S.Opaque<PlaylistDownloadEntry, { readonly brand: unique symbol }>()(
  S.Struct({
    downloadId: S.String.pipe(S.mutableKey),
    entryId: S.String.pipe(S.mutableKey),
    title: S.String.pipe(S.mutableKey),
    url: S.String.pipe(S.mutableKey),
    index: S.Finite.pipe(S.mutableKey),
  }).pipe($I.annoteSchema("PlaylistDownloadEntry", { description: "Desktop PlaylistDownloadEntry boundary value." }))
) {}
/**
 * Describes the batch created from a playlist, including the selected range and resulting downloads.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlaylistDownloadResult } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlaylistDownloadResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlaylistDownloadResult extends S.Opaque<PlaylistDownloadResult, { readonly brand: unique symbol }>()(
  S.Struct({
    groupId: S.String.pipe(S.mutableKey),
    playlistId: S.String.pipe(S.mutableKey),
    playlistTitle: S.String.pipe(S.mutableKey),
    type: D.DownloadType.pipe(S.mutableKey),
    totalCount: S.Finite.pipe(S.mutableKey),
    startIndex: S.Finite.pipe(S.mutableKey),
    endIndex: S.Finite.pipe(S.mutableKey),
    entries: RpcMutableArray(PlaylistDownloadEntry).pipe(S.mutableKey),
  }).pipe($I.annoteSchema("PlaylistDownloadResult", { description: "Desktop PlaylistDownloadResult boundary value." }))
) {}
/**
 * Preserves observed numeric download metadata, including exceptional numeric values that plain JSON would alter.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ObservedNumber } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ObservedNumber)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ObservedNumber = S.declare(P.isNumber).pipe(
  RpcObserved,
  $I.annoteSchema("ObservedNumber", { description: "A retained numeric projector observation, including NaN." })
);
/**
 * Decoded representation validated by {@link ObservedNumber}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ObservedNumber = typeof ObservedNumber.Type;
/**
 * Preserves current transfer progress, speed, estimated time and observed byte counts.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadProgress } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadProgress)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class DownloadProgress extends S.Opaque<DownloadProgress, { readonly brand: unique symbol }>()(
  S.Struct({
    percent: ObservedNumber.pipe(S.mutableKey),
    indeterminate: S.Boolean.pipe(RpcOptional),
    currentSpeed: S.String.pipe(RpcOptional),
    eta: S.String.pipe(RpcOptional),
    downloaded: S.String.pipe(RpcOptional),
    total: S.String.pipe(RpcOptional),
  }).pipe(
    $I.annoteSchema("DownloadProgress", { description: "Renderer progress with original optional property presence." })
  )
) {}
/**
 * Preserves the live download task view, including progress, retry state, output metadata and source context.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadItem } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadItem)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class DownloadItem extends S.Opaque<DownloadItem, { readonly brand: unique symbol }>()(
  S.Struct({
    sourceMediaKind: ObservedValue.pipe(RpcOptional),
    collectionSummary: ObservedValue.pipe(RpcOptional),
    id: S.String.pipe(S.mutableKey),
    url: S.String.pipe(S.mutableKey),
    title: S.Unknown.pipe(S.mutableKey),
    type: D.DownloadType.pipe(S.mutableKey),
    status: DownloadStatus.pipe(S.mutableKey),
    createdAt: S.Finite.pipe(S.mutableKey),
    thumbnail: ObservedValue.pipe(RpcOptional),
    startedAt: ObservedValue.pipe(RpcOptional),
    completedAt: ObservedValue.pipe(RpcOptional),
    duration: ObservedValue.pipe(RpcOptional),
    fileSize: ObservedValue.pipe(RpcOptional),
    savedFileName: ObservedValue.pipe(RpcOptional),
    filePath: ObservedValue.pipe(RpcOptional),
    resolvedFormatId: ObservedValue.pipe(RpcOptional),
    subtitleStatus: ObservedValue.pipe(RpcOptional),
    subtitleLanguages: ObservedValue.pipe(RpcOptional),
    cookieSources: ObservedValue.pipe(RpcOptional),
    configuredCookieSources: ObservedValue.pipe(RpcOptional),
    speed: ObservedValue.pipe(RpcOptional),
    description: ObservedValue.pipe(RpcOptional),
    channel: ObservedValue.pipe(RpcOptional),
    uploader: ObservedValue.pipe(RpcOptional),
    viewCount: ObservedValue.pipe(RpcOptional),
    tags: ObservedValue.pipe(RpcOptional),
    playlistId: ObservedValue.pipe(RpcOptional),
    playlistTitle: ObservedValue.pipe(RpcOptional),
    playlistIndex: ObservedValue.pipe(RpcOptional),
    playlistSize: ObservedValue.pipe(RpcOptional),
    mediaKind: ObservedValue.pipe(RpcOptional),
    batchId: ObservedValue.pipe(RpcOptional),
    batchKind: ObservedValue.pipe(RpcOptional),
    batchTitle: ObservedValue.pipe(RpcOptional),
    batchCategory: ObservedValue.pipe(RpcOptional),
    batchOrder: ObservedValue.pipe(RpcOptional),
    batchSourceCount: ObservedValue.pipe(RpcOptional),
    batchAssetCount: ObservedValue.pipe(RpcOptional),
    outputDirectory: ObservedValue.pipe(RpcOptional),
    fileCount: ObservedValue.pipe(RpcOptional),
    downloadedCount: ObservedValue.pipe(RpcOptional),
    skippedCount: ObservedValue.pipe(RpcOptional),
    failedCount: ObservedValue.pipe(RpcOptional),
    totalSize: ObservedValue.pipe(RpcOptional),
    error: ObservedValue.pipe(RpcOptional),
    origin: Q.TaskOrigin.pipe(RpcOptional),
    agentConversation: Q.TaskCreationMetadata.fields.agentConversation.pipe(RpcOptional),
    parentId: S.String.pipe(RpcOptional),
    taskKind: Q.TaskKind.pipe(RpcOptional),
    subscriptionId: ObservedValue.pipe(RpcOptional),
    selectedFormat: ObservedValue.pipe(RpcOptional),
    ytDlpCommand: S.String.pipe(RpcOptional),
    ytDlpLog: S.String.pipe(RpcOptional),
    progress: DownloadProgress.pipe(RpcOptional),
    internalStatus: Q.TaskStatus.pipe(RpcOptional),
    statusReason: S.String.pipe(RpcOptional),
    subStatus: S.Literals(["paused", "retry-scheduled"]).pipe(RpcOptional),
    nextRetryAt: S.Finite.pipe(RpcOptional),
    attempt: S.Finite.pipe(RpcOptional),
    maxAttempts: S.Finite.pipe(RpcOptional),
    errorCategory: Q.ErrorCategory.pipe(RpcOptional),
  }).pipe($I.annoteSchema("DownloadItem", { description: "Desktop DownloadItem boundary value." }))
) {}

const historyNumber = S.toType(ObservedNumber).pipe(
  $I.annoteSchema("HistoryNumber", { description: "A history read number, including nonfinite values." })
);
const historyJson = S.Tree(S.Union([S.Null, S.String, S.Boolean, historyNumber])).pipe(
  $I.annoteSchema("HistoryJson", { description: "Values retained from the Automation JSON parser." })
);

const annotateHistoryItem = $I.annoteSchema("DownloadHistoryItem", {
  description: "Desktop DownloadHistoryItem boundary value.",
});

/**
 * Preserves a persisted download history row with output paths, source metadata and task relationships.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadHistoryItem } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadHistoryItem)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class DownloadHistoryItem extends S.Opaque<DownloadHistoryItem, { readonly brand: unique symbol }>()(
  S.Struct({
    sourceMediaKind: ObservedValue.pipe(RpcOptional),
    collectionSummary: ObservedValue.pipe(RpcOptional),
    id: S.String.pipe(S.mutableKey),
    // Prefer the frozen wire forms before encoding retained Automation input.
    url: S.Union([S.String, S.UndefinedOr(historyJson).pipe(RpcObserved)]).pipe(S.mutableKey),
    title: S.Unknown.pipe(S.mutableKey),
    type: D.DownloadType.pipe(S.mutableKey),
    status: DownloadStatus.pipe(S.mutableKey),
    thumbnail: ObservedValue.pipe(RpcOptional),
    startedAt: ObservedValue.pipe(RpcOptional),
    completedAt: ObservedValue.pipe(RpcOptional),
    duration: ObservedValue.pipe(RpcOptional),
    fileSize: ObservedValue.pipe(RpcOptional),
    savedFileName: ObservedValue.pipe(RpcOptional),
    filePath: ObservedValue.pipe(RpcOptional),
    resolvedFormatId: ObservedValue.pipe(RpcOptional),
    subtitleStatus: ObservedValue.pipe(RpcOptional),
    subtitleLanguages: ObservedValue.pipe(RpcOptional),
    cookieSources: ObservedValue.pipe(RpcOptional),
    configuredCookieSources: ObservedValue.pipe(RpcOptional),
    description: ObservedValue.pipe(RpcOptional),
    channel: ObservedValue.pipe(RpcOptional),
    uploader: ObservedValue.pipe(RpcOptional),
    viewCount: ObservedValue.pipe(RpcOptional),
    tags: ObservedValue.pipe(RpcOptional),
    playlistId: ObservedValue.pipe(RpcOptional),
    playlistTitle: ObservedValue.pipe(RpcOptional),
    playlistIndex: ObservedValue.pipe(RpcOptional),
    playlistSize: ObservedValue.pipe(RpcOptional),
    mediaKind: ObservedValue.pipe(RpcOptional),
    batchId: ObservedValue.pipe(RpcOptional),
    batchKind: ObservedValue.pipe(RpcOptional),
    batchTitle: ObservedValue.pipe(RpcOptional),
    batchCategory: ObservedValue.pipe(RpcOptional),
    batchOrder: ObservedValue.pipe(RpcOptional),
    batchSourceCount: ObservedValue.pipe(RpcOptional),
    batchAssetCount: ObservedValue.pipe(RpcOptional),
    outputDirectory: ObservedValue.pipe(RpcOptional),
    fileCount: ObservedValue.pipe(RpcOptional),
    memberPaths: ObservedValue.pipe(RpcOptional),
    downloadedCount: ObservedValue.pipe(RpcOptional),
    skippedCount: ObservedValue.pipe(RpcOptional),
    failedCount: ObservedValue.pipe(RpcOptional),
    totalSize: ObservedValue.pipe(RpcOptional),
    error: ObservedValue.pipe(RpcOptional),
    origin: Q.TaskOrigin.pipe(RpcOptional),
    agentConversation: Q.TaskCreationMetadata.fields.agentConversation.pipe(RpcOptional),
    parentId: S.String.pipe(RpcOptional),
    // History keeps the value passed through queue admission and persisted by the producer.
    taskKind: S.Union([Q.TaskKind, S.Union([S.String, historyNumber, S.Array(historyJson)]).pipe(RpcObserved)]).pipe(
      RpcOptional
    ),
    subscriptionId: ObservedValue.pipe(RpcOptional),
    selectedFormat: ObservedValue.pipe(RpcOptional),
    ytDlpCommand: S.String.pipe(RpcOptional),
    ytDlpLog: S.String.pipe(RpcOptional),
    createdAt: S.Finite.pipe(RpcOptional),
    downloadedAt: S.Unknown.pipe(S.mutableKey),
    downloadPath: ObservedValue.pipe(RpcOptional),
  }).pipe(annotateHistoryItem)
) {
  static writeCodec(schema: HistoryWriteFields): HistoryWriteCodec {
    return S.Opaque<DownloadHistoryItemInput, HistoryItemBrand>()(schema);
  }
}

const makeHistoryWriteFields = () =>
  // Exact files are only read back, so the write input keeps its frozen fields.
  DownloadHistoryItem.mapFields((fields) => ({
    ...Struct.omit(fields, ["memberPaths"]),
    url: S.String.pipe(S.mutableKey),
    taskKind: Q.TaskKind.pipe(RpcOptional),
  }));
type HistoryWriteFields = ReturnType<typeof makeHistoryWriteFields>;
type HistoryItemBrand = Pick<DownloadHistoryItem, "brand">;
type HistoryWriteCodec = S.Opaque<DownloadHistoryItemInput, HistoryWriteFields, HistoryItemBrand> &
  Omit<HistoryWriteFields, keyof S.Top>;

/**
 * Retains the original write-only history command payload.
 *
 * **Example** (Use the unchanged add-history input)
 *
 * ```ts
 * import { DownloadHistoryItemInput } from "./Downloads.model.js"
 * void DownloadHistoryItemInput
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class DownloadHistoryItemInput extends DownloadHistoryItem.writeCodec(
  makeHistoryWriteFields().pipe(annotateHistoryItem)
) {}

/**
 * Returns extracted video information together with the yt-dlp command or extraction error.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { VideoInfoCommandResult } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(VideoInfoCommandResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class VideoInfoCommandResult extends S.Opaque<VideoInfoCommandResult, { readonly brand: unique symbol }>()(
  S.Struct({
    info: ObservedValue.pipe(RpcOptional),
    ytDlpCommand: S.String.pipe(S.mutableKey),
    error: S.String.pipe(RpcOptional),
  }).pipe($I.annoteSchema("VideoInfoCommandResult", { description: "Desktop VideoInfoCommandResult boundary value." }))
) {}
/**
 * Selects a local media file and optional output directory for poster generation.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { LocalPosterRequest } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(LocalPosterRequest)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class LocalPosterRequest extends S.Opaque<LocalPosterRequest, { readonly brand: unique symbol }>()(
  S.Struct({
    filePath: S.NullOr(S.String).pipe(RpcOptional),
    directory: S.NullOr(S.String).pipe(RpcOptional),
  }).pipe($I.annoteSchema("LocalPosterRequest", { description: "Desktop LocalPosterRequest boundary value." }))
) {}
/**
 * Selects the local file to attach to the player.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlayerAttachInput } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlayerAttachInput)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlayerAttachInput extends S.Opaque<PlayerAttachInput, { readonly brand: unique symbol }>()(
  S.Struct({
    filePath: S.String.pipe(S.mutableKey),
  }).pipe($I.annoteSchema("PlayerAttachInput", { description: "Desktop PlayerAttachInput boundary value." }))
) {}
/**
 * Reports a playable local path or the reason the player could not attach the file.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PlayerAttachResult } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PlayerAttachResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PlayerAttachResult extends S.Opaque<PlayerAttachResult, { readonly brand: unique symbol }>()(
  S.Struct({
    playablePath: S.String.pipe(S.mutableKey),
    reason: S.String.pipe(RpcOptional),
  }).pipe($I.annoteSchema("PlayerAttachResult", { description: "Desktop PlayerAttachResult boundary value." }))
) {}
/**
 * Describes available player actions and playback state for the application icon menu.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { AppIconMenuState } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(AppIconMenuState)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class AppIconMenuState extends S.Opaque<AppIconMenuState, { readonly brand: unique symbol }>()(
  S.Struct({
    canNext: S.Boolean.pipe(S.mutableKey),
    canPrevious: S.Boolean.pipe(S.mutableKey),
    canToggle: S.Boolean.pipe(S.mutableKey),
    playing: S.Boolean.pipe(S.mutableKey),
  }).pipe($I.annoteSchema("AppIconMenuState", { description: "Desktop AppIconMenuState boundary value." }))
) {}
/**
 * Wraps a native path result without treating the path as a URI.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { PathResult } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(PathResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class PathResult extends S.Opaque<PathResult, { readonly brand: unique symbol }>()(
  S.Struct({
    path: S.String.pipe(S.mutableKey),
  }).pipe($I.annoteSchema("PathResult", { description: "Desktop PathResult boundary value." }))
) {}
/**
 * Returns a numeric count from a native capability operation.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { CountResult } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(CountResult)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class CountResult extends S.Opaque<CountResult, { readonly brand: unique symbol }>()(
  S.Struct({
    count: S.Finite.pipe(S.mutableKey),
  }).pipe($I.annoteSchema("CountResult", { description: "Desktop CountResult boundary value." }))
) {}
/**
 * Describes one browser-extension source, its connection timestamps and supported sites.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ExtensionSource } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ExtensionSource)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ExtensionSource extends S.Opaque<ExtensionSource, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.String.pipe(S.mutableKey),
    browser: S.String.pipe(S.mutableKey),
    variant: S.Literals(["dev", "store"]).pipe(RpcOptional),
    lastConnectedAt: S.Finite.pipe(RpcOptional),
    legacy: S.Boolean.pipe(RpcOptional),
    connected: S.Boolean.pipe(S.mutableKey),
    lastSeenAt: S.Finite.pipe(RpcOptional),
    sites: RpcMutableArray(C.CookieSiteMatch).pipe(S.mutableKey),
  }).pipe($I.annoteSchema("ExtensionSource", { description: "Desktop ExtensionSource boundary value." }))
) {}
/**
 * Preserves aggregate extension connectivity and the active and known browser sources.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ExtensionConnection } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ExtensionConnection)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ExtensionConnection extends S.Opaque<ExtensionConnection, { readonly brand: unique symbol }>()(
  S.Struct({
    connected: S.Boolean.pipe(S.mutableKey),
    browser: S.String.pipe(RpcOptional),
    lastSeenAt: S.Finite.pipe(RpcOptional),
    sites: RpcMutableArray(C.CookieSiteMatch).pipe(S.mutableKey),
    activeSourceId: S.String.pipe(RpcOptional),
    sources: RpcMutableArray(ExtensionSource).pipe(S.mutableKey),
  }).pipe($I.annoteSchema("ExtensionConnection", { description: "Desktop ExtensionConnection boundary value." }))
) {}
/**
 * Returns a validation decision with an optional explanation for rejection.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { Validation } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(Validation)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class Validation extends S.Opaque<Validation, { readonly brand: unique symbol }>()(
  S.Struct({
    valid: S.Boolean.pipe(S.mutableKey),
    reason: S.String.pipe(RpcOptional),
  }).pipe($I.annoteSchema("Validation", { description: "Desktop Validation boundary value." }))
) {}
/**
 * Pairs a video source URL with a display label for export selection.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ExportVideoSource } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ExportVideoSource)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ExportVideoSource extends S.Opaque<ExportVideoSource, { readonly brand: unique symbol }>()(
  S.Struct({
    url: S.String,
    label: S.String.pipe(RpcOptional),
  }).pipe($I.annoteSchema("ExportVideoSource", { description: "Desktop ExportVideoSource boundary value." }))
) {}
/**
 * Describes an image or video artifact produced by an agent run, including its path and media dimensions.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { AgentArtifact } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(AgentArtifact)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class AgentArtifact extends S.Opaque<AgentArtifact, { readonly brand: unique symbol }>()(
  S.Struct({
    id: S.String,
    threadId: S.String,
    runId: S.String,
    sourceDownloadId: S.String.pipe(RpcOptional),
    kind: S.Literals(["image", "video"]),
    name: S.String,
    path: S.String,
    posterPath: S.String.pipe(RpcOptional),
    start: S.Finite,
    end: S.Finite.pipe(RpcOptional),
    width: S.Finite.pipe(RpcOptional),
    height: S.Finite.pipe(RpcOptional),
  }).pipe($I.annoteSchema("AgentArtifact", { description: "Existing share artifact links." }))
) {}
/**
 * Pairs an agent skill identifier with its display label.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { AgentSkillLabel } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(AgentSkillLabel)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class AgentSkillLabel extends S.Opaque<AgentSkillLabel, { readonly brand: unique symbol }>()(
  S.Struct({ name: S.String, label: S.String.pipe(RpcOptional) }).pipe(
    $I.annoteSchema("AgentSkillLabel", { description: "Saved skill label." })
  )
) {}
/**
 * Describes the source content and attribution rendered in a share capture.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { SharePayload } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(SharePayload)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SharePayload = S.Union([
  S.Struct({
    kind: S.tag("caption"),
    coverSrc: S.String.pipe(S.NullOr, RpcOptional),
    durationMs: S.Finite.pipe(RpcOptional),
    quote: S.Struct({ after: S.String, before: S.String, endMs: S.Finite, quote: S.String, startMs: S.Finite }),
    sourceByline: S.String.pipe(S.NullOr, RpcOptional),
    sourceTitle: S.String.pipe(S.NullOr, RpcOptional),
    tagline: S.String,
  }),
  S.Struct({
    kind: S.tag("prompt"),
    artifacts: AgentArtifact.pipe(RpcArray, RpcOptional),
    runId: S.String.pipe(RpcOptional),
    coverSrc: S.String.pipe(S.NullOr, RpcOptional),
    markdown: S.String,
    promptTitle: S.String,
    sourceByline: S.String.pipe(S.NullOr, RpcOptional),
    sourceTitle: S.String.pipe(S.NullOr, RpcOptional),
    tagline: S.String,
    thinkingLabel: S.String.pipe(RpcOptional),
    userText: S.String.pipe(S.NullOr, RpcOptional),
    userSkills: AgentSkillLabel.pipe(RpcArray, RpcOptional),
  }),
]).pipe(
  S.toTaggedUnion("kind"),
  $I.annoteSchema("SharePayload", { description: "Existing caption or prompt share request." })
);
/**
 * Decoded representation validated by {@link SharePayload}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type SharePayload = typeof SharePayload.Type;
/**
 * Validates a diagram source, export format and optional theme before rendering.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { MermaidPayload } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(MermaidPayload)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class MermaidPayload extends S.Opaque<MermaidPayload, { readonly brand: unique symbol }>()(
  S.Struct({ source: S.String, format: S.Literals(["svg", "png", "jpg"]), theme: S.Literals(["light", "dark"]) }).pipe(
    $I.annoteSchema("MermaidPayload", { description: "Existing diagram export." })
  )
) {}
/**
 * Returns rendered diagram image data and dimensions.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { MermaidImage } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(MermaidImage)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class MermaidImage extends S.Opaque<MermaidImage, { readonly brand: unique symbol }>()(
  S.Struct({ data: S.Uint8ArrayFromBase64, width: S.Finite, height: S.Finite }).pipe(
    $I.annoteSchema("MermaidImage", { description: "Rendered diagram bytes and dimensions." })
  )
) {}
/**
 * Acknowledges a share capture request with dimensions, layout or a capture error.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { ShareReady } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(ShareReady)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class ShareReady extends S.Opaque<ShareReady, { readonly brand: unique symbol }>()(
  S.Struct({
    requestId: S.Finite,
    width: S.Finite,
    height: S.Finite,
    error: S.String.pipe(RpcOptional),
    layout: S.Struct({
      width: S.Finite,
      height: S.Finite,
      padding: S.Finite,
      footerTop: S.Finite.pipe(RpcOptional),
      safeBreaks: RpcArray(S.Finite),
      preferredBreaks: RpcArray(S.Finite),
    }).pipe(RpcOptional),
    diagram: MermaidImage.pipe(RpcOptional),
  }).pipe($I.annoteSchema("ShareReady", { description: "Hidden renderer layout or diagram completion." }))
) {}
/**
 * Classifies download capability failures by the native stage that failed.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { FailureKind } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(FailureKind)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FailureKind = LiteralKit([
  "validation",
  "metadata",
  "profile",
  "cookie",
  "file",
  "process",
  "persistence",
  "capture",
]).pipe($I.annoteSchema("FailureKind", { description: "Failure Kind boundary in the desktop transport contract." }));
/**
 * Decoded representation validated by {@link FailureKind}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type FailureKind = typeof FailureKind.Type;
/**
 * Carries a classified download operation failure while preserving the declared legacy failure data.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadsFailure } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadsFailure)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export class DownloadsFailure extends S.TaggedError<DownloadsFailure, { readonly brand: unique symbol }>(
  $I`DownloadsFailure`
)(
  "DownloadsFailure",
  {
    operation: S.String,
    message: S.String,
    kind: FailureKind,
    legacyRejection: LegacyRejectionObservation.pipe(S.optionalKey),
  },
  $I.annoteError("DownloadsFailure", { description: "Serializable desktop failure; original cause remains main-only." })
) {}
/**
 * Preserves the download event variants consumed by the live task subscription.
 *
 * **Details**
 *
 * The example handles a non-JSON value at the boundary; decoding fails before a capability handler receives a value.
 *
 * **Example** (Handle invalid boundary input)
 *
 * ```ts
 * import { DownloadEvent } from "./Downloads.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadEvent)(Symbol("not-wire-data"));
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadEvent = S.TaggedUnion({
  Queued: { item: DownloadItem },
  Updated: { id: S.String, updates: S.Record(S.String, ObservedValue) },
  Started: { id: S.String },
  Progress: { id: S.String, progress: DownloadProgress },
  Log: { id: S.String, chunk: S.String },
  Completed: { id: S.String },
  Error: { id: S.String, error: S.String },
  Cancelled: { id: S.String },
  Removed: { id: S.String },
}).pipe($I.annoteSchema("DownloadEvent", { description: "Ordered live application download notifications." }));
/**
 * Decoded representation validated by {@link DownloadEvent}; use the runtime codec at untrusted boundaries before passing values to typed consumers.
 *
 * @category type-level
 * @since 0.0.0
 */
export type DownloadEvent = typeof DownloadEvent.Type;

export { LegacyRejectionKind, LegacyRejectionObservation } from "./LegacyRejection.model.js";
