import { strict as assert } from "node:assert";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it } from "@effect/vitest";
import { SocialMediaOptionsSchema } from "@vidbee/downloader-core/social-media";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MainFailure as MainFailureValue } from "../src/main/lib/MainFailure.errors.js";
import { BrowserCookiesRpcs } from "../src/shared/BrowserCookies.rpc.js";
import { DownloadOptions, DownloadProgress as ObservedProgress } from "../src/shared/Downloads.model.js";
import {
  DownloadsRpcs,
  ProcedureDependency,
  procedureDependencies,
  StreamDependency,
  streamDependencies,
} from "../src/shared/Downloads.rpc.js";
import { FilesRpcs } from "../src/shared/Files.rpc.js";
import { HistoryRpcs } from "../src/shared/History.rpc.js";
import { PlayerRpcs } from "../src/shared/Player.rpc.js";
import { ShareCaptureRpcs } from "../src/shared/ShareCapture.rpc.js";
import { ThumbnailRpcs } from "../src/shared/Thumbnail.rpc.js";
import {
  DownloadProgress as ConstructionProgress,
  VideoInfo as ConstructionVideoInfo,
} from "../src/shared/types/Desktop.model.js";
import { ObservedDownloadProgress } from "../src/shared/types/ObservedDownloads.model.js";
import type { BrowserCookies } from "../src/main/lib/BrowserCookies.service.js";
import type { DedicatedSession } from "../src/main/lib/DedicatedSession.service.js";
import type { DesktopExport } from "../src/main/lib/DesktopExport.service.js";
import type { DesktopMetadata } from "../src/main/lib/DesktopMetadata.service.js";
import type { DesktopPowerSave } from "../src/main/lib/DesktopPowerSave.service.js";
import type { RawProfileStops } from "../src/main/lib/DesktopQueueHost.model.js";
import type { DedicatedProfileOwner, DesktopQueueHost } from "../src/main/lib/DesktopQueueHost.service.js";
import type { DownloadProjection } from "../src/main/lib/DownloadProjection.service.js";
import type { Downloads } from "../src/main/lib/Downloads.service.js";
import type { ExtensionCookies } from "../src/main/lib/ExtensionCookies.service.js";
import type { Files } from "../src/main/lib/Files.service.js";
import type { History } from "../src/main/lib/History.service.js";
import type { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import type { LocalImport } from "../src/main/lib/LocalImport.service.js";
import type { LocalPoster } from "../src/main/lib/LocalPoster.service.js";
import type { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import type { PlayableMedia } from "../src/main/lib/PlayableMedia.service.js";
import type { Player } from "../src/main/lib/Player.service.js";
import type { ShareCapture } from "../src/main/lib/ShareCapture.service.js";
import type { SourceFiles } from "../src/main/lib/SourceFiles.service.js";
import type { TaskQueueMigration } from "../src/main/lib/TaskQueueMigration.service.js";
import type { Thumbnail } from "../src/main/lib/Thumbnail.service.js";
import type { ThumbnailCache } from "../src/main/lib/ThumbnailCache.service.js";
import type { TranscriptEnqueue } from "../src/main/lib/TranscriptEnqueue.service.js";
import type { VideoLibrary } from "../src/main/lib/VideoLibrary.service.js";
import type { Token } from "../src/renderer/src/transport/DocumentDelivery.model.js";
import type { DownloadsFailure } from "../src/shared/Downloads.errors.js";

/**
 * One mechanically discovered source anchor.
 *
 * **Example** (Read an anchor)
 *
 * ```ts
 * import type { CensusAnchor } from "./downloads-contract-census.spec.js"
 * const anchor: CensusAnchor = { path: "apps/desktop/src/preload/index.ts", line: 1, kind: "invoke-proxy" };
 * anchor.kind
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CensusAnchor {
  readonly kind: string;
  readonly line: number;
  readonly path: string;
}
/**
 * One procedure row. Producers, the wire declaration and consumers are source anchors, not a hand-typed census.
 *
 * **Example** (Read a row kind)
 *
 * ```ts
 * import type { CensusRow } from "./downloads-contract-census.spec.js"
 * const kind: CensusRow["kind"] = "unary";
 * kind
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CensusRow {
  readonly channelGaps: ReadonlyArray<{ readonly channel: string; readonly missing: "producer" | "renderer" | "both" }>;
  readonly channels: ReadonlyArray<string>;
  readonly kind: "unary" | "stream";
  readonly preload: ReadonlyArray<CensusAnchor>;
  readonly procedure: string;
  readonly producer: ReadonlyArray<CensusAnchor>;
  readonly producerGap: string | null;
  readonly renderer: ReadonlyArray<CensusAnchor>;
  readonly rendererGap: string | null;
  readonly wire: CensusAnchor;
}
/**
 * Text of one repository source file.
 *
 * @category models
 * @since 0.0.0
 */
export interface CensusSource {
  readonly path: string;
  readonly text: string;
}

const RowKind = LiteralKit(["unary", "stream"]);
const GapKind = LiteralKit(["producer", "renderer", "both"]);
const AnchorSchema = S.Struct({ path: S.String, line: S.Int, kind: S.String });
const RowSchema = S.Struct({
  procedure: S.String,
  kind: RowKind,
  wire: AnchorSchema,
  producer: S.Array(AnchorSchema),
  producerGap: S.NullOr(S.String),
  preload: S.Array(AnchorSchema),
  renderer: S.Array(AnchorSchema),
  rendererGap: S.NullOr(S.String),
  channels: S.Array(S.String),
  channelGaps: S.Array(S.Struct({ channel: S.String, missing: GapKind })),
});
const LedgerRowSchema = S.Struct({
  procedure: S.String,
  families: S.Array(S.String),
  requiredTokens: S.Array(S.String),
});
const OrderSchema = S.Struct({
  Downloads: S.Array(S.String),
  History: S.Array(S.String),
  Thumbnail: S.Array(S.String),
  Player: S.Array(S.String),
  Files: S.Array(S.String),
  BrowserCookies: S.Array(S.String),
  ShareCapture: S.Array(S.String),
});
const FixtureSchema = S.Struct({
  frozenOrderCommit: S.Literals(["9d53b79b"]),
  order: OrderSchema,
  procedureDependencies: S.Array(LedgerRowSchema),
  streamDependencies: S.Array(S.Struct({ procedure: S.String })),
  rows: S.Array(RowSchema),
});

type EffectErrorOf<T> = T extends (...args: never[]) => Effect.Effect<infer _A, infer E, infer _R>
  ? E
  : T extends Effect.Effect<infer _A, infer E, infer _R>
    ? E
    : never;
type ExactError<T, Expected> = [EffectErrorOf<T>] extends [Expected]
  ? [Expected] extends [EffectErrorOf<T>]
    ? true
    : never
  : never;
type ParamsOf<T> = T extends (...args: infer P) => unknown ? P : readonly [];
type IsDeliveryToken<P> = [P] extends [Token] ? ([Token] extends [P] ? true : false) : false;
type TokenInTuple<P> = P extends readonly unknown[]
  ? {
      [I in Exclude<keyof P, keyof unknown[]>]: IsDeliveryToken<P[I]>;
    }[Exclude<keyof P, keyof unknown[]>] extends false
    ? false
    : true
  : false;
type NoDeliveryToken<T> = TokenInTuple<ParamsOf<T>> extends false ? true : never;
type And<A, B> = A extends true ? (B extends true ? true : never) : never;
type ReturnsUnsubscribe<T> = T extends (...args: never[]) => infer R
  ? [R] extends [() => void]
    ? [() => void] extends [R]
      ? true
      : never
    : never
  : never;
type ReturnsBoolean<T> = T extends (...args: never[]) => infer R
  ? [R] extends [boolean]
    ? [boolean] extends [R]
      ? true
      : never
    : never
  : never;
type PublicFailureExcluded<T> = [DownloadsFailure] extends [EffectErrorOf<T>] ? never : true;
type RawStopsContract<M> = [M] extends [RawProfileStops] ? ([RawProfileStops] extends [M] ? true : never) : never;
type Expectation<K extends string, M, E = MainFailure> = K extends "rawProfileStops"
  ? RawStopsContract<M>
  : And<
      K extends "registerRaw"
        ? ReturnsUnsubscribe<M>
        : K extends "isAppWindow" | "isShareCaptureWindow"
          ? ReturnsBoolean<M>
          : K extends "persistent" | "dbPath" | "sealStart"
            ? ExactError<M, never>
            : ExactError<M, E>,
      And<NoDeliveryToken<M>, PublicFailureExcluded<M>>
    >;
type SignalParam<T, I extends number, Required extends boolean> = T extends (...args: infer P) => unknown
  ? `${I}` extends keyof P
    ? AbortSignal extends NonNullable<P[`${I}` & keyof P]>
      ? Required extends true
        ? undefined extends P[`${I}` & keyof P]
          ? never
          : true
        : true
      : never
    : never
  : never;

const channels =
  <S, E = MainFailure>() =>
  <A extends { readonly [K in keyof S]: Expectation<K & string, S[K], E> }>(
    value: keyof A extends keyof S ? (keyof S extends keyof A ? A : never) : never
  ): A =>
    value;

const downloadChannels = {
  ...channels<
    Pick<Downloads["Service"], "prepare" | "restoreActive" | "flushSession" | "updateMaxConcurrent" | "registerRaw">
  >()({
    prepare: true,
    restoreActive: true,
    flushSession: true,
    updateMaxConcurrent: true,
    registerRaw: true,
  }),
  ...channels<
    Omit<Downloads["Service"], "prepare" | "restoreActive" | "flushSession" | "updateMaxConcurrent" | "registerRaw">,
    MainFailure | LegacyOwnerRejection
  >()({
    openSocialProfileLogin: true,
    getSocialProfile: true,
    listSocialProfiles: true,
    mapSocialProfile: true,
    stopSocialProfile: true,
    downloadSocialProfileItems: true,
    inspectSocialMedia: true,
    downloadSocialMedia: true,
    resolveUrl: true,
    getVideoInfo: true,
    getVideoInfoWithCommand: true,
    getPlaylistInfo: true,
    fanslyProfileCommand: true,
    listFanslyProfiles: true,
    downloadFanslyProfile: true,
    onlyFansProfileCommand: true,
    listOnlyFansProfiles: true,
    downloadOnlyFansProfile: true,
    listInstagramProfiles: true,
    cancelInstagramProfileMapping: true,
    listMappingJobs: true,
    cancelMappingJob: true,
    inspectInstagramProfile: true,
    startDownload: true,
    cancelDownload: true,
    cancelAllDownloads: true,
    pauseDownload: true,
    resumeDownload: true,
    retryDownload: true,
    getQueueStatus: true,
    getActiveDownloads: true,
    updateDownloadInfo: true,
    startPlaylistDownload: true,
    startInstagramProfileDownload: true,
  }),
};
const historyChannels = channels<History["Service"]>()({
  getHistory: true,
  getHistoryById: true,
  addHistoryItem: true,
  removeHistoryItem: true,
  removeHistoryItems: true,
  removeHistoryByPlaylistId: true,
  clearHistory: true,
  getHistoryCount: true,
  hasHistoryForUrl: true,
});
const filesChannels = channels<Files["Service"], MainFailure | LegacyOwnerRejection>()({
  readClipboardFilePaths: true,
  selectDirectory: true,
  selectFile: true,
  selectMediaFiles: true,
  saveTextFile: true,
  saveMarkdownPdf: true,
  saveBinaryFile: true,
  saveImageCopy: true,
  saveSplitShareImage: true,
  shareFile: true,
  validateCookiesFile: true,
  getDefaultDownloadPath: true,
  openFileLocation: true,
  openFile: true,
  copyFileToClipboard: true,
  openExternal: true,
  openMacFilesAndFoldersSettings: true,
  showDownloadCompletedNotification: true,
  fileExists: true,
  deleteFile: true,
});
const playerChannels = channels<Player["Service"], MainFailure | LegacyOwnerRejection>()({
  attach: true,
  detach: true,
  dispose: true,
  syncIconMenu: true,
});
const thumbnailChannels = channels<Thumbnail["Service"], MainFailure | LegacyOwnerRejection>()({
  getThumbnailPath: true,
  getLocalPoster: true,
});
const cookieChannels = {
  ...channels<Pick<BrowserCookies["Service"], "inspectCookieHealth">>()({ inspectCookieHealth: true }),
  ...channels<Omit<BrowserCookies["Service"], "inspectCookieHealth">, MainFailure | LegacyOwnerRejection>()({
    listInstalledBrowsers: true,
    getExtensionConnection: true,
    setExtensionSourceOrder: true,
    removeExtensionSource: true,
    getBrowserProfilePath: true,
    validateBrowserProfilePath: true,
  }),
};
const captureChannels = channels<ShareCapture["Service"]>()({
  captureCardPng: true,
  captureCardPages: true,
  exportMermaidDiagram: true,
  destroy: true,
  isAppWindow: true,
  isShareCaptureWindow: true,
  writeShareImagePng: true,
});
const queueChannels = channels<DesktopQueueHost["Service"]>()({
  queue: true,
  admission: true,
  downloadDir: true,
  fanslyProfiles: true,
  onlyFansProfiles: true,
  instagramProfiles: true,
  start: true,
  sealStart: true,
  prepareStop: true,
  stop: true,
  stopAfterStart: true,
  waitReady: true,
  persistent: true,
  dbPath: true,
  applyConcurrency: true,
  rawProfileStops: true,
  stopProfileMappings: true,
  dispose: true,
});
const profileStop: ExactError<DedicatedProfileOwner["stop"], MainFailure> = true;
type RawMetadataMethods = "fetchVideoInfoRaw" | "fetchVideoInfoWithCommandRaw" | "fetchPlaylistInfoRaw";
const rawMetadataChannels = channels<Pick<DesktopMetadata["Service"], RawMetadataMethods>, LegacyOwnerRejection>()({
  fetchVideoInfoRaw: true,
  fetchVideoInfoWithCommandRaw: true,
  fetchPlaylistInfoRaw: true,
});
void rawMetadataChannels;
const metadataChannels = channels<Omit<DesktopMetadata["Service"], RawMetadataMethods>>()({
  fetchVideoInfo: true,
  fetchVideoInfoWithCommand: true,
  fetchPlaylistInfo: true,
  hydrateDownloadMetadata: true,
});
const playableChannels = channels<PlayableMedia["Service"]>()({ probe: true, prepare: true });
const posterChannels = channels<LocalPoster["Service"], MainFailure | LegacyOwnerRejection>()({ pathFor: true });
const importChannels = channels<LocalImport["Service"]>()({ importPaths: true });
const sourceChannels = channels<SourceFiles["Service"]>()({ resolve: true });
const libraryChannels = channels<VideoLibrary["Service"]>()({
  groupVideo: true,
  writeSkillDocument: true,
});
const projectionChannels = channels<DownloadProjection["Service"]>()({
  readCreation: true,
  projectActive: true,
  projectHistory: true,
  projectProgress: true,
});
const cacheChannels = channels<ThumbnailCache["Service"], MainFailure | LegacyOwnerRejection>()({ pathFor: true });
const enqueueChannels = channels<TranscriptEnqueue["Service"]>()({ enqueueForDownload: true, enqueueImported: true });
const exportChannels = channels<DesktopExport["Service"]>()({
  markdownWithImages: true,
  writePdf: true,
});
const powerChannels = channels<DesktopPowerSave["Service"]>()({
  readActive: true,
  startGuard: true,
});
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
type LegacyPowerBlocker = {
  readonly isStarted: (id: number) => Effect.Effect<boolean, MainFailure>;
  readonly start: (type: "prevent-app-suspension") => Effect.Effect<number, MainFailure>;
  readonly stop: (id: number) => Effect.Effect<boolean, MainFailure>;
};
const powerBlocker: Same<Parameters<DesktopPowerSave["Service"]["startGuard"]>[1], LegacyPowerBlocker> = true;
const extensionChannels = channels<ExtensionCookies["Service"]>()({
  connection: true,
  setOrder: true,
  remove: true,
  health: true,
  applySettings: true,
  clear: true,
  connect: true,
  waitForCookies: true,
  fulfil: true,
});
const sessionChannels = channels<DedicatedSession["Service"]>()({ open: true, cookieArgs: true });
const migrationChannels = channels<TaskQueueMigration["Service"]>()({ migrate: true });
const waitReadySignal: SignalParam<DesktopQueueHost["Service"]["waitReady"], 0, true> = true;
const mermaidSignal: SignalParam<ShareCapture["Service"]["exportMermaidDiagram"], 1, true> = true;
const videoSignal: SignalParam<DesktopMetadata["Service"]["fetchVideoInfo"], 1, false> = true;
const playlistSignal: SignalParam<DesktopMetadata["Service"]["fetchPlaylistInfo"], 1, false> = true;
const hydrateSignal: SignalParam<DesktopMetadata["Service"]["hydrateDownloadMetadata"], 1, false> = true;
const pdfSignal: SignalParam<DesktopExport["Service"]["writePdf"], 2, false> = true;
const readyOmitsDeliveryToken: "ready" extends keyof ShareCapture["Service"] ? never : true = true;

const nativeChannelGroups = [
  downloadChannels,
  historyChannels,
  filesChannels,
  playerChannels,
  thumbnailChannels,
  cookieChannels,
  captureChannels,
  queueChannels,
  metadataChannels,
  playableChannels,
  posterChannels,
  importChannels,
  sourceChannels,
  libraryChannels,
  projectionChannels,
  cacheChannels,
  enqueueChannels,
  exportChannels,
  powerChannels,
  extensionChannels,
  sessionChannels,
  migrationChannels,
] as const;

const ipcServices = {
  Downloads: { file: "apps/desktop/src/main/ipc/services/download-service.ts", api: "download" },
  History: { file: "apps/desktop/src/main/ipc/services/history-service.ts", api: "history" },
  Thumbnail: { file: "apps/desktop/src/main/ipc/services/thumbnail-service.ts", api: "thumbnail" },
  Player: { file: "apps/desktop/src/main/ipc/services/player-service.ts", api: "player" },
  Files: { file: "apps/desktop/src/main/ipc/services/file-system-service.ts", api: "fs" },
  BrowserCookies: { file: "apps/desktop/src/main/ipc/services/browser-cookies-service.ts", api: "browserCookies" },
} as const;
const wireFiles = {
  Downloads: "apps/desktop/src/shared/Downloads.rpc.ts",
  History: "apps/desktop/src/shared/History.rpc.ts",
  Thumbnail: "apps/desktop/src/shared/Thumbnail.rpc.ts",
  Player: "apps/desktop/src/shared/Player.rpc.ts",
  Files: "apps/desktop/src/shared/Files.rpc.ts",
  BrowserCookies: "apps/desktop/src/shared/BrowserCookies.rpc.ts",
  ShareCapture: "apps/desktop/src/shared/ShareCapture.rpc.ts",
} as const;
const wireFileByOwner = HashMap.fromIterable<string, string>(Record.toEntries(wireFiles));
const ipcServiceByOwner = HashMap.fromIterable<string, (typeof ipcServices)[keyof typeof ipcServices]>(
  Record.toEntries(ipcServices)
);

const repoPath = (relative: string) => new URL(`../../../${relative}`, import.meta.url).pathname;
const sourcePath = (prefix: string, name: string) =>
  Str.endsWith("/")(prefix) ? `${prefix}${name}` : `${prefix}/${name}`;
const anchorOrder = Order.combine(
  Order.mapInput(Order.String, (item: CensusAnchor) => item.path),
  Order.combine(
    Order.mapInput(Order.Number, (item: CensusAnchor) => item.line),
    Order.mapInput(Order.String, (item: CensusAnchor) => item.kind)
  )
);

/** Blank fenced example bodies. Newlines stay so later line numbers still match the file. */
const stripExampleFences = (source: string): string => {
  let out = "";
  let index = 0;
  while (index < source.length) {
    if (Str.startsWith("```")(Str.slice(index)(source))) {
      const rest = Str.slice(index + 3)(source);
      const end = Str.indexOf("```")(rest);
      const close = Option.isNone(end) ? source.length : index + 3 + end.value + 3;
      while (index < close) {
        const char = source[index] ?? "";
        out += char === "\n" ? "\n" : " ";
        index += 1;
      }
      continue;
    }
    out += source[index] ?? "";
    index += 1;
  }
  return out;
};

const stripComments = (source: string): string => {
  let out = "";
  let index = 0;
  let mode: "code" | "line" | "block" = "code";
  while (index < source.length) {
    const pair = Str.slice(index, index + 2)(source);
    const char = source[index] ?? "";
    if (mode === "line") {
      if (char === "\n") {
        mode = "code";
        out += "\n";
      } else out += " ";
      index += 1;
      continue;
    }
    if (mode === "block") {
      if (pair === "*/") {
        mode = "code";
        out += "  ";
        index += 2;
        continue;
      }
      out += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }
    if (pair === "//") {
      mode = "line";
      out += "  ";
      index += 2;
      continue;
    }
    if (pair === "/*") {
      mode = "block";
      out += "  ";
      index += 2;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      out += char;
      index += 1;
      while (index < source.length) {
        const next = source[index] ?? "";
        out += next;
        if (next === "\\") {
          index += 1;
          if (index < source.length) out += source[index] ?? "";
          index += 1;
          continue;
        }
        index += 1;
        if (next === char) break;
      }
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
};

const lineAt = (text: string, index: number): number => {
  let line = 1;
  const end = Math.min(index, text.length);
  for (let cursor = 0; cursor < end; cursor += 1) if (text[cursor] === "\n") line += 1;
  return line;
};

const matchLines = (text: string, pattern: RegExp): ReadonlyArray<number> => {
  const flags = Str.includes("g")(pattern.flags) ? pattern.flags : `${pattern.flags}g`;
  const expression = new RegExp(pattern.source, flags);
  const lines: number[] = [];
  for (const match of Str.matchAll(expression)(text)) {
    const start = match.index ?? 0;
    lines.push(lineAt(text, start + match[0].length - 1));
  }
  return lines;
};

const uniqueSorted = (anchors: ReadonlyArray<CensusAnchor>): ReadonlyArray<CensusAnchor> => {
  let seen = HashSet.empty<string>();
  const copy = A.filter(anchors, (anchor) => {
    const key = `${anchor.path}:${anchor.line}:${anchor.kind}`;
    if (HashSet.has(seen, key)) return false;
    seen = HashSet.add(seen, key);
    return true;
  });
  return A.sort(copy, anchorOrder);
};

const textOf = (sources: ReadonlyArray<CensusSource>, path: string): string => {
  const found = A.findFirst(sources, (source) => source.path === path);
  return Option.isSome(found) ? found.value.text : "";
};

const camel = (name: string): string => `${Str.toLowerCase(Str.slice(0, 1)(name))}${Str.slice(1)(name)}`;
const groupOf = (procedure: string): string => {
  const dot = Str.indexOf(".")(procedure);
  return Option.isSome(dot) ? Str.slice(0, dot.value)(procedure) : procedure;
};
const localOf = (procedure: string): string => {
  const dot = Str.indexOf(".")(procedure);
  return Option.isSome(dot) ? Str.slice(dot.value + 1)(procedure) : procedure;
};

const downloadEventChannels = (modelText: string): ReadonlyArray<string> => {
  const marker = "export const DownloadEvent = S.TaggedUnion({";
  const start = Str.indexOf(marker)(modelText);
  if (Option.isNone(start)) return [];
  const fromMarker = Str.slice(start.value)(modelText);
  const relativeEnd = Str.indexOf("}).pipe(")(fromMarker);
  const body = Option.isNone(relativeEnd) ? fromMarker : Str.slice(0, relativeEnd.value)(fromMarker);
  const channelsFound: string[] = [];
  for (const match of Str.matchAll(/^\s+([A-Z][A-Za-z0-9]*)\s*:/gm)(body)) {
    const tag = match[1] ?? "";
    channelsFound.push(`download:${Str.toLowerCase(Str.slice(0, 1)(tag))}${Str.slice(1)(tag)}`);
  }
  return channelsFound;
};

const constantTable = (sources: ReadonlyArray<CensusSource>): HashMap.HashMap<string, string> => {
  let table = HashMap.empty<string, string>();
  const pattern = /(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*['"]([^'"]+)['"]/g;
  for (const source of sources) {
    const text = stripComments(source.text);
    for (const match of Str.matchAll(pattern)(text)) {
      const name = match[1];
      const value = match[2];
      if (name !== undefined && value !== undefined) table = HashMap.set(table, name, value);
    }
  }
  return table;
};

const namesFor = (table: HashMap.HashMap<string, string>, includes: ReadonlyArray<string>): ReadonlyArray<string> =>
  A.filter(
    A.map(HashMap.toEntries(table), ([name]) => name),
    (name) => A.every(includes, (part) => Str.includes(part)(name))
  );

const channelsFor = (
  procedure: string,
  stream: boolean,
  table: HashMap.HashMap<string, string>,
  eventChannels: ReadonlyArray<string>
): ReadonlyArray<string> => {
  if (!stream && procedure !== "ShareCapture.Ready") return [];
  if (procedure === "Downloads.Watch") return eventChannels;
  if (procedure === "Downloads.WatchDeeplink") {
    const rest = Str.slice("Watch".length)(localOf(procedure));
    return [`download:${Str.toLowerCase(Str.slice(0, 1)(rest))}${Str.slice(1)(rest)}`];
  }
  if (procedure === "Player.WatchIconMenu") {
    return A.flatMap(namesFor(table, ["ICON_MENU", "COMMAND"]), (name) => {
      const value = HashMap.get(table, name);
      return Option.isSome(value) ? [value.value] : [];
    });
  }
  if (procedure === "ShareCapture.WatchMermaid") {
    return A.flatMap(namesFor(table, ["MERMAID"]), (name) => {
      const value = HashMap.get(table, name);
      return Option.isSome(value) && Str.includes(":")(value.value) ? [value.value] : [];
    });
  }
  if (procedure === "ShareCapture.Watch") {
    return A.flatMap(namesFor(table, ["SHARE_CAPTURE", "RENDER"]), (name) => {
      const value = HashMap.get(table, name);
      return Option.isSome(value) ? [value.value] : [];
    });
  }
  if (procedure === "ShareCapture.Ready") {
    return A.flatMap(namesFor(table, ["SHARE_CAPTURE", "READY"]), (name) => {
      const value = HashMap.get(table, name);
      return Option.isSome(value) ? [value.value] : [];
    });
  }
  return [];
};

const constantNamesForValues = (
  table: HashMap.HashMap<string, string>,
  values: ReadonlyArray<string>
): ReadonlyArray<string> =>
  A.map(
    A.filter(HashMap.toEntries(table), ([, value]) => A.some(values, (item) => item === value)),
    ([name]) => name
  );

const ipcMethodLines = (text: string, method: string): ReadonlyArray<number> => {
  const lines = Str.split("\n")(stripComments(text));
  const found: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const current = lines[index];
    if (current === undefined || !Str.includes("@IpcMethod")(current)) continue;
    for (let cursor = index + 1; cursor < Math.min(index + 12, lines.length); cursor += 1) {
      const line = Str.trim(lines[cursor] ?? "");
      if (Str.isEmpty(line) || Str.startsWith("*")(line) || Str.startsWith("@")(line)) continue;
      if (new RegExp(`^(?:async\\s+)?${method}\\s*\\(`).test(line)) found.push(cursor + 1);
      break;
    }
  }
  return found;
};

const downloadRegistrationLines = (
  sources: ReadonlyArray<CensusSource>,
  service: string,
  method: string
): ReadonlyArray<number> => {
  const binder = stripComments(textOf(sources, "apps/desktop/src/main/ipc/legacy/Downloads.entry.ts"));
  const registered = new RegExp(
    `once\\(\\s*['"]download\\.${method}['"],\\s*\\([^)]*\\)\\s*=>\\s*service\\.${method}\\(`
  );
  if (!registered.test(binder) || !/bindDownloads\(this\)/.test(stripComments(service))) return [];
  return matchLines(stripComments(service), new RegExp(`^\\s*(?:async\\s+)?${method}\\s*\\(`, "gm"));
};

const anchor = (path: string, line: number, kind: string): CensusAnchor => ({ path, line, kind });

const callSites = (
  strippedSources: ReadonlyArray<CensusSource>,
  predicate: (path: string) => boolean,
  pattern: RegExp,
  kind: string
): ReadonlyArray<CensusAnchor> => {
  const found: CensusAnchor[] = [];
  for (const source of strippedSources) {
    if (!predicate(source.path)) continue;
    for (const line of matchLines(source.text, pattern)) found.push(anchor(source.path, line, kind));
  }
  return found;
};

/**
 * Builds the producer, wire and consumer rows from source text.
 *
 * The group-to-service table is the only fixed map. Procedure rows, handler lines, channel names and call sites are read from the supplied sources.
 *
 * **Example** (Derive an empty census)
 *
 * ```ts
 * import { deriveCensus } from "./downloads-contract-census.spec.js"
 * deriveCensus({ procedures: [], sources: [] }).length // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const deriveCensus = (input: {
  readonly procedures: ReadonlyArray<{ readonly procedure: string; readonly stream: boolean }>;
  readonly sources: ReadonlyArray<CensusSource>;
}): ReadonlyArray<CensusRow> => {
  const stripped = A.map(input.sources, (source) => ({
    path: source.path,
    text: stripExampleFences(stripComments(source.text)),
  }));
  const table = constantTable(input.sources);
  const eventChannels = downloadEventChannels(textOf(input.sources, "apps/desktop/src/shared/Downloads.model.ts"));
  const preloadText = textOf(stripped, "apps/desktop/src/preload/index.ts");
  const rendererProxyText = textOf(stripped, "apps/desktop/src/renderer/src/lib/ipc.ts");
  const invokeProxy = A.map(matchLines(preloadText, /createIpcProxy\s*<[^>\n]*>\s*\(/), (line) =>
    anchor("apps/desktop/src/preload/index.ts", line, "invoke-proxy")
  );
  const subscribeProxy = A.map(matchLines(preloadText, /ipcRenderer\.on\s*\(\s*channel\b/), (line) =>
    anchor("apps/desktop/src/preload/index.ts", line, "subscribe-proxy")
  );
  const sendProxy = A.map(matchLines(preloadText, /ipcRenderer\.send\s*\(\s*channel\b/), (line) =>
    anchor("apps/desktop/src/preload/index.ts", line, "send-proxy")
  );
  const rendererInvokeProxy = A.map(matchLines(rendererProxyText, /createIpcProxy\s*<[^>\n]*>\s*\(/), (line) =>
    anchor("apps/desktop/src/renderer/src/lib/ipc.ts", line, "invoke-proxy")
  );
  let invokes = HashMap.empty<string, ReadonlyArray<CensusAnchor>>();
  let bracketInvokes = HashMap.empty<string, ReadonlyArray<CensusAnchor>>();
  const invokePattern =
    /(?:ipcServices|window\.api)\s*\.\s*(download|history|thumbnail|player|fs|browserCookies)\s*\.\s*([A-Za-z0-9_]+)\b/g;
  // Property access only. LiteralKit(["Group.Method"]) and example fences are not calls.
  const bracketPattern = /[A-Za-z0-9_$]\s*\[\s*["']([A-Za-z][A-Za-z0-9]*\.[A-Za-z0-9_]+)["']\s*\]/g;
  for (const source of stripped) {
    if (!Str.includes("/renderer/")(source.path) && !Str.includes("/preload/")(source.path)) continue;
    for (const match of Str.matchAll(invokePattern)(source.text)) {
      const api = match[1];
      const method = match[2];
      if (api === undefined || method === undefined) continue;
      const line = lineAt(source.text, (match.index ?? 0) + match[0].length - 1);
      const key = `${api}.${method}`;
      const current = HashMap.get(invokes, key);
      const list = Option.isSome(current) ? current.value : [];
      invokes = HashMap.set(invokes, key, [...list, anchor(source.path, line, "invoke")]);
    }
    // Subscription UI callers now borrow filesystem methods from the document provider.
    for (const [, fields] of Str.matchAll(/const\s*\{([^{}]+)\}\s*=\s*useSubscriptionCapabilities\(\)/g)(source.text)) {
      for (const field of ["selectDirectory", "openExternal"]) {
        if (fields === undefined || !A.some(Str.split(fields, ","), (name) => Str.trim(name) === field)) continue;
        const key = `fs.${field}`;
        const sites = matchLines(source.text, new RegExp(`\\bawait\\s+${field}\\s*\\(`));
        const current = Option.getOrElse(HashMap.get(invokes, key), () => []);
        invokes = HashMap.set(
          invokes,
          key,
          uniqueSorted([...current, ...A.map(sites, (line) => anchor(source.path, line, "invoke"))])
        );
      }
    }
    for (const match of Str.matchAll(bracketPattern)(source.text)) {
      const procedure = match[1];
      if (procedure === undefined) continue;
      const line = lineAt(source.text, (match.index ?? 0) + match[0].length - 1);
      const current = HashMap.get(bracketInvokes, procedure);
      const list = Option.isSome(current) ? current.value : [];
      bracketInvokes = HashMap.set(bracketInvokes, procedure, [...list, anchor(source.path, line, "invoke")]);
    }
  }
  return A.map(input.procedures, (item) => {
    const owner = groupOf(item.procedure);
    const wireFileFound = HashMap.get(wireFileByOwner, owner);
    if (Option.isNone(wireFileFound)) throw new Error(`no wire file for ${owner}`);
    const wireFile = wireFileFound.value;
    const wireText = textOf(stripped, wireFile);
    const wireLines = matchLines(wireText, new RegExp(`Rpc\\.make\\("${item.procedure}"`));
    const wire = anchor(wireFile, wireLines[0] ?? 0, "rpc-make");
    const channels = channelsFor(item.procedure, item.stream, table, eventChannels);
    const names = constantNamesForValues(table, channels);
    const namePattern = names.length === 0 ? null : new RegExp(`\\b(?:${A.join(names, "|")})\\b`);
    const producer: CensusAnchor[] = [];
    const renderer: CensusAnchor[] = [];
    const preload: CensusAnchor[] = [];
    const serviceFound = HashMap.get(ipcServiceByOwner, owner);
    if (!item.stream && Option.isSome(serviceFound)) {
      const service = serviceFound.value;
      const method = camel(localOf(item.procedure));
      const serviceText = textOf(input.sources, service.file);
      const lines =
        owner === "Downloads"
          ? downloadRegistrationLines(input.sources, serviceText, method)
          : ipcMethodLines(serviceText, method);
      for (const line of lines) {
        producer.push(anchor(service.file, line, "ipc-method"));
      }
      const found = HashMap.get(invokes, `${service.api}.${method}`);
      renderer.push(...(Option.isSome(found) ? found.value : []));
      renderer.push(...rendererInvokeProxy);
      preload.push(...invokeProxy);
    }
    const channelHits: Array<{
      readonly channel: string;
      readonly produced: boolean;
      readonly consumed: boolean;
    }> = [];
    for (const channel of channels) {
      const quoted = Str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")(channel);
      const sendPattern = new RegExp(
        `sendToRenderer\\s*\\(\\s*['"]${quoted}['"]|\\.send\\s*\\(\\s*['"]${quoted}['"]|ipcMain\\.on\\s*\\(\\s*['"]${quoted}['"]`
      );
      const sent = callSites(stripped, (path) => Str.startsWith("apps/desktop/src/main/")(path), sendPattern, "send");
      producer.push(...sent);
      const named =
        namePattern === null
          ? []
          : callSites(
              stripped,
              (path) => Str.startsWith("apps/desktop/src/main/")(path),
              new RegExp(`\\.send\\s*\\(\\s*${namePattern.source}|ipcMain\\.on\\s*\\(\\s*${namePattern.source}`),
              "send"
            );
      producer.push(...named);
      const subscribePattern = new RegExp(`\\.(?:on|send)\\s*\\(\\s*['"]${quoted}['"]`);
      const subscribed = callSites(
        stripped,
        (path) => Str.includes("/renderer/")(path) || Str.includes("/preload/")(path),
        subscribePattern,
        channel === "share-capture:ready" ? "send" : "subscribe"
      );
      renderer.push(...subscribed);
      const namedSubscribers =
        namePattern === null
          ? []
          : callSites(
              stripped,
              (path) => Str.includes("/renderer/")(path) || Str.includes("/preload/")(path),
              new RegExp(`\\.on\\s*\\(\\s*${namePattern.source}`),
              "subscribe"
            );
      const namedSends =
        namePattern === null
          ? []
          : callSites(
              stripped,
              (path) => Str.includes("/renderer/")(path) || Str.includes("/preload/")(path),
              new RegExp(`\\.send\\s*\\(\\s*${namePattern.source}`),
              "send"
            );
      renderer.push(...namedSubscribers, ...namedSends);
      const literals: CensusAnchor[] = [];
      for (const source of stripped) {
        if (!Str.includes("/renderer/")(source.path) && !Str.includes("/preload/")(source.path)) continue;
        if (!/ipcEvents\s*\.\s*on|window\.api\s*\.\s*on/.test(source.text)) continue;
        const literal = new RegExp(`^\\s*['"]${quoted}['"]\\s*,?\\s*$`);
        const lines = Str.split("\n")(source.text);
        for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index];
          if (line !== undefined && literal.test(line))
            literals.push(anchor(source.path, index + 1, "channel-literal"));
        }
      }
      renderer.push(...literals);
      channelHits.push({
        channel,
        produced: sent.length + named.length > 0,
        consumed: subscribed.length + namedSubscribers.length + namedSends.length + literals.length > 0,
      });
    }
    if (item.stream) preload.push(...subscribeProxy);
    if (item.procedure === "ShareCapture.Ready") preload.push(...sendProxy);
    const bracketFound = HashMap.get(bracketInvokes, item.procedure);
    if (Option.isSome(bracketFound)) renderer.push(...bracketFound.value);
    const direct = A.filter(renderer, (itemAnchor) => itemAnchor.kind !== "invoke-proxy");
    const producerGap =
      producer.length === 0
        ? item.stream
          ? `no main send or ipcMain.on anchor for ${item.procedure}`
          : `no download-service handler for ${camel(localOf(item.procedure))}`
        : wireLines.length === 0
          ? `no Rpc.make for ${item.procedure}`
          : null;
    const rendererGap = direct.length === 0 ? `no direct preload or renderer call for ${item.procedure}` : null;
    const channelGaps: CensusRow["channelGaps"] = A.flatMap(channelHits, (hit) => {
      if (hit.produced && hit.consumed) return [];
      const missing = !hit.produced && !hit.consumed ? "both" : !hit.produced ? "producer" : "renderer";
      return [{ channel: hit.channel, missing }];
    });
    return {
      procedure: item.procedure,
      kind: item.stream ? "stream" : "unary",
      wire,
      producer: uniqueSorted(producer),
      producerGap,
      preload: uniqueSorted(preload),
      renderer: uniqueSorted(renderer),
      rendererGap,
      channels,
      channelGaps,
    };
  });
};

const readSources = Effect.fnUntraced(function* (
  roots: ReadonlyArray<{ readonly disk: string; readonly prefix: string }>
) {
  const fs = yield* FileSystem.FileSystem;
  const pending = [...roots];
  const found: CensusSource[] = [];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) continue;
    const names = yield* fs.readDirectory(next.disk);
    for (const name of names) {
      if (name === "node_modules" || name === "dist") continue;
      const disk = `${next.disk}/${name}`;
      const info = yield* fs.stat(disk);
      if (info.type === "Directory") {
        pending.push({ disk, prefix: sourcePath(next.prefix, name) });
        continue;
      }
      if (!Str.endsWith(".ts")(name) && !Str.endsWith(".tsx")(name)) continue;
      if (Str.endsWith(".d.ts")(name)) continue;
      found.push({ path: sourcePath(next.prefix, name), text: yield* fs.readFileString(disk) });
    }
  }
  return found;
});

const everyTrue = (record: { readonly [key: string]: true }) => {
  for (const key of Record.keys(record)) assert.equal(record[key], true, key);
};

const owners = [
  ["Downloads", DownloadsRpcs],
  ["History", HistoryRpcs],
  ["Thumbnail", ThumbnailRpcs],
  ["Player", PlayerRpcs],
  ["Files", FilesRpcs],
  ["BrowserCookies", BrowserCookiesRpcs],
  ["ShareCapture", ShareCaptureRpcs],
] as const;

// The frozen fixture retains pre-activation source coordinates. Guard-only
// additions preserve every original cookie line but move these declarations.
// Keep exact old/new coordinates here: every other census field and anchor
// remains an exact fixture comparison, and later source drift still fails.
// I4a adds these inert typed consumers without selecting production routes.
// Preserve every frozen anchor and compare the complete row with only the
// explicit addition; any unlisted renderer drift still fails the comparison.
const inertCapabilityRendererSites = [
  { procedure: "Downloads.Watch", line: 216 },
  { procedure: "Downloads.WatchDeeplink", line: 223 },
  { procedure: "Player.WatchIconMenu", line: 229 },
  { procedure: "ShareCapture.Watch", line: 236 },
  { procedure: "ShareCapture.WatchMermaid", line: 241 },
  {
    procedure: "ShareCapture.Ready",
    line: 404,
    path: "apps/desktop/src/renderer/src/legacy/RendererBinding.entry.ts",
  },
];
// The original fixture retains the pre-cutover source locations. Keep the exact
// procedure, file, kind and occurrence for every call moved by phase 9.2.
const rendererRoot = "apps/desktop/src/renderer/src/";
const layoutSite = `${rendererRoot}app-layout.tsx`;
const pageSite = `${rendererRoot}pages/Subscriptions.tsx`;
const formSite = `${rendererRoot}components/subscription/SubscriptionFormDialog.tsx`;
const bindingSite = `${rendererRoot}legacy/RendererBinding.entry.ts`;
const subscriptionRendererMoves = [
  { procedure: "Downloads.WatchDeeplink", path: layoutSite, from: 362, to: 374 },
  { procedure: "Downloads.GetActiveDownloads", path: layoutSite, from: 85, to: 91 },
  { procedure: "History.GetHistoryById", path: pageSite, from: 560, to: 146, destination: layoutSite },
  { procedure: "Files.SelectDirectory", path: formSite, from: 46, to: 47 },
  { procedure: "Files.OpenExternal", path: formSite, from: 56, to: 57 },
  { procedure: "Files.OpenExternal", path: pageSite, from: 380, to: 391 },
  { procedure: "Files.OpenExternal", path: pageSite, from: 619, to: 635 },
  { procedure: "ShareCapture.Watch", path: bindingSite, from: 507, to: 519 },
  { procedure: "ShareCapture.WatchMermaid", path: bindingSite, from: 526, to: 538 },
];
// Phase 9.3 moves existing call sites and supplies both export reveal actions
// through the same renderer callback. The frozen rows still check the full census.
type SiteMove = readonly [path: string, kind: string, from: number, to: number, destination?: string];
const ipcProxySite = `${rendererRoot}lib/ipc.ts`;
const capabilitySite = `${rendererRoot}runtime/RendererCapabilities.layer.ts`;
const exportDialogSite = `${rendererRoot}components/transcript/TranscriptExportDialog.tsx`;
const exportCompositionSite = `${rendererRoot}composition/TranscriptWidgets.ts`;
const mainSite = "apps/desktop/src/main/index.ts";
const transcriptionRendererMoves: ReadonlyArray<SiteMove> = [
  [ipcProxySite, "invoke-proxy", 55, 56],
  [ipcProxySite, "invoke-proxy", 156, 164],
  [layoutSite, "invoke", 91, 95],
  [layoutSite, "invoke", 146, 166],
  [layoutSite, "subscribe", 374, 394],
  [capabilitySite, "invoke", 216, 219],
  [capabilitySite, "invoke", 223, 226],
  [capabilitySite, "invoke", 229, 232],
  [capabilitySite, "invoke", 236, 239],
  [capabilitySite, "invoke", 241, 244],
  [exportDialogSite, "invoke", 171, 118, exportCompositionSite],
  [exportDialogSite, "invoke", 183, 119, exportCompositionSite],
  [exportDialogSite, "invoke", 229, 119, exportCompositionSite],
];
const transcriptionProducerMoves: ReadonlyArray<SiteMove> = [
  [mainSite, "send", 405, 409],
  [mainSite, "send", 422, 426],
  [mainSite, "send", 760, 764],
  [mainSite, "send", 768, 772],
  [mainSite, "send", 799, 803],
  [mainSite, "send", 807, 819],
  [mainSite, "send", 828, 832],
  [mainSite, "send", 833, 837],
  [mainSite, "send", 838, 842],
];
const relocateSites = (sites: ReadonlyArray<CensusAnchor>, moves: ReadonlyArray<SiteMove>) =>
  uniqueSorted(
    A.map(sites, (site) => {
      const move = A.findFirst(
        moves,
        ([path, kind, from]) => path === site.path && kind === site.kind && from === site.line
      );
      if (Option.isNone(move)) return site;
      const [, , , to, destination] = move.value;
      return anchor(destination ?? site.path, to, site.kind);
    })
  );
// Owner-approved additions (PLAN.md amendments 2026-12-05): the profile-mapping job queue.
// The frozen census stays immutable. The two procedures are pinned in full, and the frozen
// anchors below the inserted lines shift by a fixed count per file:
// [path, first frozen line, last frozen line, shift].
type LineShift = readonly [path: string, from: number, through: number, by: number];
const mappingDialogSite = `${rendererRoot}components/download/DownloadDialog.tsx`;
const mappingHistorySite = `${rendererRoot}components/download/UnifiedDownloadHistory.tsx`;
const mappingCapabilitySite = `${rendererRoot}runtime/RendererCapabilities.entry.ts`;
const mappingHookSite = `${rendererRoot}hooks/use-mapping-jobs.ts`;
const mappingServiceSite = "apps/desktop/src/main/ipc/services/download-service.ts";
const mappingWireSite = "apps/desktop/src/shared/Downloads.rpc.ts";
const mappingQueueLineShifts: ReadonlyArray<LineShift> = [
  // Plasma tray registration and the shutdown guard move existing send sites.
  [mainSite, 764, 842, 4],
  ["apps/desktop/src/main/lib/app-icon-menu.ts", 122, 122, 6],
  // The MappingJob import, then the two Rpc.make declarations after CancelInstagramProfileMapping.
  [mappingWireSite, 45, 123, 1],
  [mappingWireSite, 128, 240, 11],
  // The legacy service: its import, then the two decorated methods.
  [mappingServiceSite, 30, 113, 1],
  [mappingServiceSite, 117, 189, 9],
  // The dialog: imports, the job-list hooks and queue callback, and the queue-aware props.
  // 2026-12-06 (feat/map-autodownload): the follow-up imports, the OnlyFans command wrapper,
  // the download-path ref, the map option slots and the dialog folder add to every shift below.
  [mappingDialogSite, 83, 96, 8],
  [mappingDialogSite, 97, 430, 12],
  [mappingDialogSite, 431, 438, 15],
  [mappingDialogSite, 596, 660, 94],
  [mappingDialogSite, 684, 684, 99],
  [mappingDialogSite, 712, 1304, 107],
  [mappingDialogSite, 1552, 1587, 138],
  [mappingDialogSite, 1596, 1598, 144],
  [mappingDialogSite, 1601, 1601, 146],
  [mappingDialogSite, 1608, 1608, 149],
  [mappingDialogSite, 1609, 1609, 150],
  // The home list: two imports, then the job-list hook.
  [mappingHistorySite, 178, 179, 2],
  [mappingHistorySite, 218, 513, 3],
  // The renderer capabilities: the two facade methods after cancelInstagramProfileMapping.
  // 2026-12-06 (feat/image-editor): the saveImageCopy facade method after saveBinaryFile adds 7.
  [mappingCapabilitySite, 166, 248, 3],
  [mappingCapabilitySite, 249, 344, 10],
  // 2026-12-06 (feat/image-editor): Files.SaveImageCopy follows Files.SaveBinaryFile in the wire
  // group and in the legacy file system service.
  ["apps/desktop/src/shared/Files.rpc.ts", 118, 138, 12],
  ["apps/desktop/src/main/ipc/services/file-system-service.ts", 411, 1399, 42], // 2026-12-05 (fix/media-kind-ui): the history row gains the media-kind and image-detail
  // imports and helpers, then the reveal and open-detail rules.
  // 2026-12-06 (fix/image-view-load): the first file check moves inside a try block.
  [`${rendererRoot}components/download/DownloadItem.tsx`, 249, 249, 11],
  [`${rendererRoot}components/download/DownloadItem.tsx`, 250, 541, 17],
  [`${rendererRoot}components/download/DownloadItem.tsx`, 750, 750, 41],
];
// Parties adds a navigation destination, account controls and a history notice.
// These are the exact ranges of existing calls after the mapping queue changes.
const partyLineShifts: ReadonlyArray<LineShift> = [
  [mainSite, 409, 426, 3],
  [mainSite, 768, 846, 3],
  [layoutSite, 394, 394, 6],
  [mappingDialogSite, 91, 104, 2],
  [mappingDialogSite, 246, 537, 3],
  [mappingDialogSite, 690, 690, 6],
  [mappingDialogSite, 754, 1092, 12],
  [mappingDialogSite, 1204, 1209, 13],
  [mappingDialogSite, 1221, 1224, 14],
  [mappingDialogSite, 1306, 1759, 15],
  [mappingHistorySite, 180, 516, 1],
  [`${rendererRoot}components/download/DownloadItem.tsx`, 260, 791, 2],
  [`${rendererRoot}components/download/PostDownloadGroup.tsx`, 116, 116, 2],
  [pageSite, 391, 391, 5],
  [pageSite, 635, 635, 22],
];
const shiftSite =
  (shifts: ReadonlyArray<LineShift>) =>
  (site: CensusAnchor): CensusAnchor => {
    const shift = A.findFirst(
      shifts,
      ([path, from, through]) => path === site.path && site.line >= from && site.line <= through
    );
    return Option.isNone(shift) ? site : anchor(site.path, site.line + shift.value[3], site.kind);
  };
const shiftMappingQueueSite = shiftSite(mappingQueueLineShifts);
const shiftPartySite = shiftSite(partyLineShifts);
// The TikTok preference adds an import and a save hook on each screen.
// These ranges use the post-Parties coordinates. No download call changed.
const shiftTikTokSignInSite = shiftSite([
  [mappingDialogSite, 93, 106, 5],
  [mappingDialogSite, 249, 1774, 6],
  [`${rendererRoot}pages/SettingsScreen.tsx`, 121, 133, 7],
]);
// The profile dialog shares the two browser command adapters.
const browserCommandSite = `${rendererRoot}lib/browser-profile-command.ts`;
const shiftBatchDialog = shiftSite([
  [mappingDialogSite, 98, 98, 5],
  [mappingDialogSite, 255, 462, -2],
  [mappingDialogSite, 546, 772, 1],
  [mappingDialogSite, 837, 1432, 3],
  [mappingDialogSite, 1711, 1746, 12],
  [mappingDialogSite, 1761, 1763, 13],
  [mappingDialogSite, 1768, 1768, 18],
  [mappingDialogSite, 1778, 1780, 21],
]);
const batchConsumer = (site: CensusAnchor) => {
  if (site.path === mappingDialogSite) {
    if (site.line === 104 || site.line === 105) return anchor(browserCommandSite, site.line - 96, site.kind);
    if (site.line === 110 || site.line === 111) return anchor(browserCommandSite, site.line - 97, site.kind);
  }
  return shiftBatchDialog(site);
};
// 2026-12-21 (feat/tubealfred-transcripts): the TubeAlfred settings import and panel, and the
// mapper's transcribeItems prop. No download call changed.
const shiftTubeAlfredSite = shiftSite([
  [`${rendererRoot}pages/SettingsScreen.tsx`, 6, 759, 1],
  [`${rendererRoot}pages/SettingsScreen.tsx`, 760, 99_999, 2],
  [mappingDialogSite, 1819, 99_999, 3],
]);
// 2026-12-24 (fix/home-thumbnails): history rows queue their file and picture requests. Calls only
// move; no procedure or consumer is added.
const downloadItemSite = `${rendererRoot}components/download/DownloadItem.tsx`;
const shiftThumbnailSite = shiftSite([
  [downloadItemSite, 262, 262, 3],
  [downloadItemSite, 289, 289, -10],
  [downloadItemSite, 290, 600, -3],
  [downloadItemSite, 601, 1000, -9],
  [downloadItemSite, 1001, 99_999, -8],
  [`${rendererRoot}components/download/PostDownloadGroup.tsx`, 1, 99_999, -2],
  [`${rendererRoot}components/ui/remote-image.tsx`, 1, 81, 18],
  [`${rendererRoot}components/ui/remote-image.tsx`, 82, 99_999, 20],
  [`${rendererRoot}hooks/use-cached-thumbnail.ts`, 1, 99_999, 3],
  [`${rendererRoot}hooks/use-local-poster.ts`, 1, 99_999, 5],
]);
// 2026-12-24 (feat/download-group-selection): the group selection imports, handler and
// multi-file count on the home list. The existing calls did not change.
const shiftGroupSelectionSite = shiftSite([
  [mappingHistorySite, 181, 222, 3],
  [mappingHistorySite, 435, 435, 12],
  [mappingHistorySite, 487, 487, 28],
  [mappingHistorySite, 508, 517, 31],
]);
// 2026-12-24 (feat/party-media-links): the "Link to party" imports, atom and actions.
// The existing calls did not change.
const shiftPartyLinkSite = shiftSite([
  [layoutSite, 1, 99_999, 1],
  [mappingHistorySite, 1, 99_999, 3],
  [`${rendererRoot}components/download/DownloadSelectionContextMenuItems.tsx`, 1, 99_999, 2],
  [`${rendererRoot}pages/ImageDetail.tsx`, 1, 169, 3],
  [`${rendererRoot}pages/ImageDetail.tsx`, 170, 99_999, 4],
]);
// 2026-12-24 (party-map-queue): the "map all" queue runs in the main process, so the window's own
// mapping calls are gone and the dialog imports the shared queue instead.
const shiftSharedQueueSite = shiftSite([
  [mappingDialogSite, 65, 73, -5],
  [mappingDialogSite, 74, 505, 1],
  [mappingDialogSite, 506, 1604, 2],
  [mappingDialogSite, 1798, 99_999, -2],
]);
// 2026-12-25 (download-failure-notices): failed downloads show in the list and no longer raise a
// toast, so the event hook loses its toast and cookie prompt code, and the list, its rows and the
// main process gain imports. The existing calls did not change.
const shiftNoticeSite = shiftSite([
  [mainSite, 60, 1121, 5],
  [mainSite, 1166, 99_999, 10],
  [downloadItemSite, 60, 99_999, 1],
  [`${rendererRoot}components/download/PostDownloadGroup.tsx`, 96, 99_999, 6],
  [mappingHistorySite, 86, 202, 2],
  [mappingHistorySite, 203, 268, 9],
  [mappingHistorySite, 269, 99_999, 1],
  [`${rendererRoot}hooks/use-download-events.ts`, 26, 164, -7],
  [`${rendererRoot}hooks/use-download-events.ts`, 208, 99_999, -38],
  [`${rendererRoot}lib/map-auto-download.ts`, 97, 97, 7],
  [`${rendererRoot}lib/map-auto-download.ts`, 107, 145, 5],
  [`${rendererRoot}lib/map-auto-download.ts`, 146, 163, 6],
  [`${rendererRoot}lib/map-auto-download.ts`, 164, 173, 4],
]);
// 2026-12-25 (download-notices-follow-up): a download by hand clears the notice of the same map, so
// the dialog and the follow-up of a map share its name. The existing calls did not change.
const shiftNoticeFollowUpSite = shiftSite([
  [mappingDialogSite, 75, 847, 2],
  [mappingDialogSite, 848, 1702, 6],
  [mappingDialogSite, 1703, 1775, 10],
  [mappingDialogSite, 1776, 99_999, 20],
  [`${rendererRoot}components/download/PostDownloadGroup.tsx`, 89, 99_999, 3],
  [`${rendererRoot}lib/map-auto-download.ts`, 104, 104, 13],
  [`${rendererRoot}lib/map-auto-download.ts`, 109, 99_999, 14],
]);
const shiftFailureNoticeSite = (site: CensusAnchor) => shiftNoticeFollowUpSite(shiftNoticeSite(site));
const mappingQueueTags = ["Downloads.ListMappingJobs", "Downloads.CancelMappingJob"];
const mappingQueueRow = (
  procedure: string,
  wire: number,
  producer: number,
  hook: number,
  capability: number,
  extra: ReadonlyArray<CensusAnchor> = []
) => ({
  procedure,
  kind: "unary",
  wire: anchor(mappingWireSite, wire, "rpc-make"),
  producer: [anchor(mappingServiceSite, producer, "ipc-method")],
  producerGap: null,
  preload: [anchor("apps/desktop/src/preload/index.ts", 18, "invoke-proxy")],
  renderer: [
    anchor(mappingHookSite, hook, "invoke"),
    anchor(ipcProxySite, 56, "invoke-proxy"),
    anchor(ipcProxySite, 164, "invoke-proxy"),
    anchor(mappingCapabilitySite, capability, "invoke"),
    ...extra,
  ],
  rendererGap: null,
  channels: [],
  channelGaps: [],
});
const mappingQueueRows = [
  // 2026-12-06 (feat/map-autodownload): the follow-up reads the job list to see a social map end.
  mappingQueueRow("Downloads.ListMappingJobs", 130, 118, 30, 164, [
    anchor(`${rendererRoot}lib/map-auto-download.ts`, 167, "invoke"),
  ]),
  mappingQueueRow("Downloads.CancelMappingJob", 134, 122, 71, 165),
];
const imageDetailSite = `${rendererRoot}pages/ImageDetail.tsx`;
const imageEditorSite = `${rendererRoot}components/media/ImageEditorDialog.tsx`;
// Mapping one Instagram category now also inspects through the queue callback.
const mapFollowSite = `${rendererRoot}lib/map-auto-download.ts`;
const partyPasteSite = `${rendererRoot}pages/parties/usePartyPaste.ts`;
const mappingQueueRendererSites = [
  { procedure: "Downloads.InspectInstagramProfile", site: anchor(mappingDialogSite, 537, "invoke") },
  // 2026-12-06 (feat/map-autodownload): a finished map queues its downloads through existing
  // procedures; no procedure is added.
  { procedure: "Downloads.StartInstagramProfileDownload", site: anchor(mapFollowSite, 97, "invoke") },
  { procedure: "Downloads.GetSocialProfile", site: anchor(mapFollowSite, 162, "invoke") },
  // It skips posts the download list already holds.
  { procedure: "History.GetHistory", site: anchor(mapFollowSite, 114, "invoke") },
  { procedure: "Downloads.GetActiveDownloads", site: anchor(mapFollowSite, 115, "invoke") },
  { procedure: "Downloads.DownloadSocialProfileItems", site: anchor(mapFollowSite, 167, "invoke") }, // 2026-12-05 (fix/media-kind-ui): the image detail view and the post group reuse existing
  // file procedures; no procedure is added.
  // 2026-12-06 (feat/image-editor): the editor import, icon and state move these down.
  { procedure: "Files.CopyFileToClipboard", site: anchor(imageDetailSite, 87, "invoke") },
  { procedure: "Files.FileExists", site: anchor(imageDetailSite, 170, "invoke") },
  { procedure: "Files.OpenExternal", site: anchor(imageDetailSite, 297, "invoke") },
  { procedure: "Files.OpenFile", site: anchor(imageDetailSite, 423, "invoke") },
  { procedure: "Files.OpenFileLocation", site: anchor(imageDetailSite, 431, "invoke") },
  // 2026-12-06 (feat/image-editor): the saved-copy toast reveals the new file.
  { procedure: "Files.OpenFileLocation", site: anchor(imageEditorSite, 212, "invoke") },
  {
    procedure: "Files.OpenExternal",
    site: anchor(`${rendererRoot}components/download/PostDownloadGroup.tsx`, 116, "invoke"),
  }, // 2026-12-24 (feat/download-group-selection): bulk removal reads and deletes exact file lists.
  { procedure: "History.GetHistoryById", site: anchor(mappingHistorySite, 562, "invoke") },
  { procedure: "Files.FileExists", site: anchor(mappingHistorySite, 518, "invoke") },
  { procedure: "Files.DeleteFile", site: anchor(mappingHistorySite, 567, "invoke") },
  // 2026-12-25 (download-failure-notices): the notice opens the site for its browser check.
  {
    procedure: "Files.OpenExternal",
    site: anchor(`${rendererRoot}components/download/DownloadNotices.tsx`, 79, "invoke"),
  },
  // 2026-12-24 (feat/party-folders): a link pasted on a party page starts in the main process.
  // The page only cancels what its Undo names.
  { procedure: "Downloads.CancelDownload", site: anchor(partyPasteSite, 39, "invoke") },
];
const withMappingQueueTags = <Entry>(
  entries: ReadonlyArray<Entry>,
  key: (entry: Entry) => string,
  added: ReadonlyArray<Entry>
) => {
  const anchorIndex = A.findFirstIndex(entries, (entry) => key(entry) === "Downloads.CancelInstagramProfileMapping");
  if (Option.isNone(anchorIndex)) throw new Error("Missing frozen Downloads.CancelInstagramProfileMapping");
  const at = anchorIndex.value + 1;
  return [...entries.slice(0, at), ...added, ...entries.slice(at)];
};
// Owner-approved addition (PLAN.md amendments 2026-12-06): the image editor saves an edited copy
// through one new procedure, pinned in full here; it follows Files.SaveBinaryFile in every order.
const imageEditorTag = "Files.SaveImageCopy";
const withImageEditorTag = <Entry>(entries: ReadonlyArray<Entry>, key: (entry: Entry) => string, added: Entry) => {
  const anchorIndex = A.findFirstIndex(entries, (entry) => key(entry) === "Files.SaveBinaryFile");
  if (Option.isNone(anchorIndex)) throw new Error("Missing frozen Files.SaveBinaryFile");
  const at = anchorIndex.value + 1;
  return [...entries.slice(0, at), added, ...entries.slice(at)];
};
const imageEditorRow = {
  procedure: imageEditorTag,
  kind: "unary",
  wire: anchor("apps/desktop/src/shared/Files.rpc.ts", 119, "rpc-make"),
  producer: [anchor("apps/desktop/src/main/ipc/services/file-system-service.ts", 418, "ipc-method")],
  producerGap: null,
  preload: [anchor("apps/desktop/src/preload/index.ts", 18, "invoke-proxy")],
  renderer: [
    anchor(imageEditorSite, 201, "invoke"),
    anchor(ipcProxySite, 56, "invoke-proxy"),
    anchor(ipcProxySite, 164, "invoke-proxy"),
    anchor(mappingCapabilitySite, 254, "invoke"),
  ],
  rendererGap: null,
  channels: [],
  channelGaps: [],
};
const inertCapabilityFacadeSites = [
  { procedure: "Downloads.FanslyProfileCommand", line: 109 },
  { procedure: "Downloads.ListFanslyProfiles", line: 113 },
  { procedure: "Downloads.DownloadFanslyProfile", line: 115 },
  { procedure: "Downloads.OnlyFansProfileCommand", line: 117 },
  { procedure: "Downloads.ListOnlyFansProfiles", line: 119 },
  { procedure: "Downloads.DownloadOnlyFansProfile", line: 121 },
  { procedure: "Downloads.InspectSocialMedia", line: 124 },
  { procedure: "Downloads.OpenSocialProfileLogin", line: 127 },
  { procedure: "Downloads.GetSocialProfile", line: 128 },
  { procedure: "Downloads.ListSocialProfiles", line: 130 },
  { procedure: "Downloads.MapSocialProfile", line: 132 },
  { procedure: "Downloads.StopSocialProfile", line: 134 },
  { procedure: "Downloads.DownloadSocialProfileItems", line: 140 },
  { procedure: "Downloads.DownloadSocialMedia", line: 149 },
  { procedure: "Downloads.GetVideoInfo", line: 151 },
  { procedure: "Downloads.ResolveUrl", line: 152 },
  { procedure: "Downloads.GetVideoInfoWithCommand", line: 154 },
  { procedure: "Downloads.GetPlaylistInfo", line: 156 },
  { procedure: "Downloads.ListInstagramProfiles", line: 158 },
  { procedure: "Downloads.CancelInstagramProfileMapping", line: 161 },
  { procedure: "Downloads.InspectInstagramProfile", line: 166 },
  { procedure: "Downloads.StartDownload", line: 169 },
  { procedure: "Downloads.CancelDownload", line: 170 },
  { procedure: "Downloads.CancelAllDownloads", line: 173 },
  { procedure: "Downloads.PauseDownload", line: 175 },
  { procedure: "Downloads.ResumeDownload", line: 176 },
  { procedure: "Downloads.RetryDownload", line: 177 },
  { procedure: "Downloads.GetQueueStatus", line: 179 },
  { procedure: "Downloads.GetActiveDownloads", line: 184 },
  { procedure: "Downloads.UpdateDownloadInfo", line: 188 },
  { procedure: "Downloads.StartPlaylistDownload", line: 191 },
  { procedure: "Downloads.StartInstagramProfileDownload", line: 195 },
  { procedure: "History.GetHistory", line: 203 },
  { procedure: "History.GetHistoryById", line: 208 },
  { procedure: "History.AddHistoryItem", line: 210 },
  { procedure: "History.RemoveHistoryItem", line: 211 },
  { procedure: "History.RemoveHistoryItems", line: 213 },
  { procedure: "History.RemoveHistoryByPlaylistId", line: 215 },
  { procedure: "History.ClearHistory", line: 216 },
  { procedure: "History.GetHistoryCount", line: 218 },
  { procedure: "Files.ReadClipboardFilePaths", line: 222 },
  { procedure: "Files.SelectDirectory", line: 223 },
  { procedure: "Files.SelectFile", line: 224 },
  { procedure: "Files.SelectMediaFiles", line: 225 },
  { procedure: "Files.SaveTextFile", line: 230 },
  { procedure: "Files.SaveMarkdownPdf", line: 237 },
  { procedure: "Files.SaveBinaryFile", line: 244 },
  { procedure: "Files.SaveSplitShareImage", line: 249 },
  { procedure: "Files.ShareFile", line: 253 },
  { procedure: "Files.ValidateCookiesFile", line: 261 },
  { procedure: "Files.GetDefaultDownloadPath", line: 264 },
  { procedure: "Files.OpenFileLocation", line: 267 },
  { procedure: "Files.OpenFile", line: 271 },
  { procedure: "Files.CopyFileToClipboard", line: 275 },
  { procedure: "Files.OpenMacFilesAndFoldersSettings", line: 278 },
  { procedure: "Files.ShowDownloadCompletedNotification", line: 281 },
  { procedure: "Files.FileExists", line: 285 },
  { procedure: "Files.DeleteFile", line: 292 },
  { procedure: "Player.Attach", line: 297 },
  { procedure: "Player.Detach", line: 298 },
  { procedure: "Player.SyncIconMenu", line: 299 },
  { procedure: "BrowserCookies.ListInstalledBrowsers", line: 304 },
  { procedure: "BrowserCookies.GetExtensionConnection", line: 308 },
  { procedure: "BrowserCookies.SetExtensionSourceOrder", line: 312 },
  { procedure: "BrowserCookies.RemoveExtensionSource", line: 316 },
  { procedure: "BrowserCookies.GetBrowserProfilePath", line: 320 },
  { procedure: "BrowserCookies.ValidateBrowserProfilePath", line: 328 },
  { procedure: "Thumbnail.GetThumbnailPath", line: 338 },
  { procedure: "Thumbnail.GetLocalPoster", line: 344 },
];

const cookieActivationProducerMoves = [
  { procedure: "BrowserCookies.ListInstalledBrowsers", from: 110, to: 113 },
  { procedure: "BrowserCookies.GetExtensionConnection", from: 133, to: 139 },
  { procedure: "BrowserCookies.SetExtensionSourceOrder", from: 139, to: 148 },
  { procedure: "BrowserCookies.RemoveExtensionSource", from: 145, to: 157 },
  { procedure: "BrowserCookies.InspectCookieHealth", from: 156, to: 171 },
  { procedure: "BrowserCookies.GetBrowserProfilePath", from: 184, to: 215 },
  { procedure: "BrowserCookies.ValidateBrowserProfilePath", from: 210, to: 244 },
];

// Exact producer-only moves caused by the retained Files guards; no fixture key or codec changes.
const filesActivationProducerMoves = [
  { procedure: "Files.ReadClipboardFilePaths", from: 32, to: 80 },
  { procedure: "Files.SelectDirectory", from: 61, to: 112 },
  { procedure: "Files.SelectFile", from: 74, to: 134 },
  { procedure: "Files.SelectMediaFiles", from: 90, to: 159 },
  { procedure: "Files.GetDefaultDownloadPath", from: 340, to: 614 },
  { procedure: "Files.OpenMacFilesAndFoldersSettings", from: 501, to: 926 },
  { procedure: "Files.OpenFileLocation", from: 365, to: 642 },
  { procedure: "Files.OpenFile", from: 411, to: 742 },
  { procedure: "Files.CopyFileToClipboard", from: 440, to: 801 },
  { procedure: "Files.FileExists", from: 661, to: 1246 },
  { procedure: "Files.DeleteFile", from: 681, to: 1286 },
  { procedure: "Files.OpenExternal", from: 482, to: 889 },
  { procedure: "Files.ValidateCookiesFile", from: 290, to: 534 },
  { procedure: "Files.SaveTextFile", from: 111, to: 191 },
  { procedure: "Files.SaveMarkdownPdf", from: 157, to: 285 },
  { procedure: "Files.SaveBinaryFile", from: 198, to: 352 },
  { procedure: "Files.SaveSplitShareImage", from: 227, to: 413 },
  { procedure: "Files.ShareFile", from: 249, to: 455 },
  { procedure: "Files.ShowDownloadCompletedNotification", from: 523, to: 964 },
];

const runtime = NodeFileSystem.layer;

declare global {
  var VIDBEE_CENSUS_DERIVE_ONLY: boolean | undefined;
}

it("census skips comments, example fences, and procedure-name literals", () => {
  const text = A.join(
    [
      "/**",
      " * ```ts",
      ' * client["Thumbnail.GetThumbnailPath"]()',
      " * ```",
      " */",
      'export const ThumbnailPathProcedure = LiteralKit(["Thumbnail.GetThumbnailPath"]);',
      "```ts",
      'client["Thumbnail.GetLocalPoster"]({ request })',
      "```",
      'export const load = client["Thumbnail.GetThumbnailPath"]({ url });',
    ],
    "\n"
  );
  const derived = deriveCensus({
    procedures: [
      { procedure: "Thumbnail.GetThumbnailPath", stream: false },
      { procedure: "Thumbnail.GetLocalPoster", stream: false },
    ],
    sources: [{ path: "apps/desktop/src/renderer/src/hooks/RendererDownload.program.ts", text }],
  });
  const thumbnail = A.findFirst(derived, (row) => row.procedure === "Thumbnail.GetThumbnailPath");
  const poster = A.findFirst(derived, (row) => row.procedure === "Thumbnail.GetLocalPoster");
  const thumbnailRenderer = Option.isSome(thumbnail) ? thumbnail.value.renderer : [];
  const posterRenderer = Option.isSome(poster) ? poster.value.renderer : [];
  const invokes = A.filter(thumbnailRenderer, (anchor) => anchor.kind === "invoke");
  assert.deepEqual(
    A.map(invokes, (anchor) => anchor.line),
    [10]
  );
  assert.equal(
    A.some(posterRenderer, (anchor) => anchor.kind === "invoke"),
    false
  );
});

if (globalThis.VIDBEE_CENSUS_DERIVE_ONLY !== true) {
  it.layer(runtime)((test) => {
    test.effect(
      "downloads contract census keeps codecs, order, ledger, consumers and native channels",
      Effect.fnUntraced(function* () {
        for (const group of nativeChannelGroups) everyTrue(group);
        assert.equal(profileStop && waitReadySignal && mermaidSignal && videoSignal && powerBlocker, true);
        assert.equal(playlistSignal && hydrateSignal && pdfSignal && readyOmitsDeliveryToken, true);

        const fs = yield* FileSystem.FileSystem;
        const sources = yield* readSources([
          { disk: repoPath("apps/desktop/src/main"), prefix: "apps/desktop/src/main" },
          { disk: repoPath("apps/desktop/src/preload"), prefix: "apps/desktop/src/preload" },
          { disk: repoPath("apps/desktop/src/renderer"), prefix: "apps/desktop/src/renderer" },
          { disk: repoPath("apps/desktop/src/shared"), prefix: "apps/desktop/src/shared" },
        ]);
        let streamNames = HashSet.empty<string>();
        for (const row of streamDependencies) streamNames = HashSet.add(streamNames, row.procedure);
        const procedures = A.flatMap(owners, ([, group]) =>
          A.map([...group.requests.keys()], (procedure) => ({
            procedure,
            stream: HashSet.has(streamNames, procedure),
          }))
        );
        const derived = deriveCensus({ procedures, sources });
        assert.equal(derived.length, 77 + mappingQueueRows.length + 1);
        assert.equal(
          A.some(
            derived,
            (row) =>
              row.procedure === "Downloads.Watch" &&
              A.some(row.renderer, (item) => Str.endsWith("use-download-events.ts")(item.path))
          ),
          true
        );
        assert.equal(
          A.every(derived, (row) => row.preload.length > 0 && row.wire.line > 0),
          true
        );

        const order = {
          Downloads: [...DownloadsRpcs.requests.keys()],
          History: [...HistoryRpcs.requests.keys()],
          Thumbnail: [...ThumbnailRpcs.requests.keys()],
          Player: [...PlayerRpcs.requests.keys()],
          Files: [...FilesRpcs.requests.keys()],
          BrowserCookies: [...BrowserCookiesRpcs.requests.keys()],
          ShareCapture: [...ShareCaptureRpcs.requests.keys()],
        };
        const ledger = A.map(procedureDependencies, (row) => ({
          procedure: row.procedure,
          families: [...row.families],
          requiredTokens: [...row.requiredTokens],
        }));
        const streams = A.map(streamDependencies, (row) => ({ ...row }));
        const fixtureText = yield* fs.readFileString(
          repoPath("apps/desktop/test/downloads-contract-census.fixture.json")
        );
        const fixture = yield* S.decodeEffect(S.fromJsonString(FixtureSchema))(fixtureText);
        assert.deepEqual(order, {
          ...fixture.order,
          Downloads: withMappingQueueTags(fixture.order.Downloads, (tag) => tag, mappingQueueTags),
          Files: withImageEditorTag(fixture.order.Files, (tag) => tag, imageEditorTag),
        });
        assert.deepEqual(
          ledger,
          withImageEditorTag(
            withMappingQueueTags(
              fixture.procedureDependencies,
              (row) => row.procedure,
              A.map(mappingQueueTags, (procedure) => ({ procedure, families: [], requiredTokens: [] }))
            ),
            (row) => row.procedure,
            { procedure: imageEditorTag, families: [], requiredTokens: [] }
          )
        );
        assert.deepEqual(streams, fixture.streamDependencies);
        assert.equal(derived.length, fixture.rows.length + mappingQueueRows.length + 1);
        for (const row of derived) {
          const pinned = A.findFirst(
            [...mappingQueueRows, imageEditorRow],
            (candidate) => candidate.procedure === row.procedure
          );
          if (Option.isSome(pinned)) {
            assert.deepEqual(row, { ...pinned.value, renderer: uniqueSorted(pinned.value.renderer) }, row.procedure);
            continue;
          }
          const expected = A.findFirst(fixture.rows, (candidate) => candidate.procedure === row.procedure);
          let expectedRow = Option.getOrUndefined(expected);
          if (expectedRow !== undefined) {
            expectedRow = {
              ...expectedRow,
              renderer: uniqueSorted(
                A.map(expectedRow.renderer, (site) => {
                  const move = A.findFirst(
                    subscriptionRendererMoves,
                    (entry) => entry.procedure === row.procedure && entry.path === site.path && entry.from === site.line
                  );
                  return Option.isNone(move)
                    ? site
                    : anchor(move.value.destination ?? site.path, move.value.to, site.kind);
                })
              ),
            };
          }
          const move = A.findFirst(cookieActivationProducerMoves, (item) => item.procedure === row.procedure);
          if (Option.isSome(move)) {
            assert.notEqual(expectedRow, undefined, row.procedure);
            if (expectedRow === undefined) throw new Error(`Missing frozen row ${row.procedure}`);
            const path = "apps/desktop/src/main/ipc/services/browser-cookies-service.ts";
            assert.deepEqual(expectedRow.producer, [anchor(path, move.value.from, "ipc-method")]);
            expectedRow = { ...expectedRow, producer: [anchor(path, move.value.to, "ipc-method")] };
          }
          const fileMove = A.findFirst(filesActivationProducerMoves, (item) => item.procedure === row.procedure);
          if (Option.isSome(fileMove)) {
            assert.notEqual(expectedRow, undefined, row.procedure);
            if (expectedRow === undefined) throw new Error(`Missing frozen row ${row.procedure}`);
            const path = "apps/desktop/src/main/ipc/services/file-system-service.ts";
            assert.deepEqual(expectedRow.producer, [anchor(path, fileMove.value.from, "ipc-method")]);
            expectedRow = { ...expectedRow, producer: [anchor(path, fileMove.value.to, "ipc-method")] };
          }
          const inertSite = A.findFirst(inertCapabilityRendererSites, (item) => item.procedure === row.procedure);
          if (Option.isSome(inertSite)) {
            if (expectedRow === undefined) throw new Error(`Missing frozen row ${row.procedure}`);
            expectedRow = {
              ...expectedRow,
              renderer: uniqueSorted(
                A.append(
                  expectedRow.renderer,
                  anchor(
                    inertSite.value.path ?? "apps/desktop/src/renderer/src/runtime/RendererCapabilities.layer.ts",
                    inertSite.value.line,
                    "invoke"
                  )
                )
              ),
            };
          }
          const facadeSite = A.findFirst(inertCapabilityFacadeSites, (item) => item.procedure === row.procedure);
          if (Option.isSome(facadeSite)) {
            if (expectedRow === undefined) throw new Error(`Missing frozen row ${row.procedure}`);
            expectedRow = {
              ...expectedRow,
              rendererGap: null,
              renderer: uniqueSorted(
                A.append(
                  expectedRow.renderer,
                  anchor(
                    "apps/desktop/src/renderer/src/runtime/RendererCapabilities.entry.ts",
                    facadeSite.value.line,
                    "invoke"
                  )
                )
              ),
            };
          }
          if (expectedRow !== undefined) {
            expectedRow = {
              ...expectedRow,
              producer: relocateSites(expectedRow.producer, transcriptionProducerMoves),
              renderer: relocateSites(expectedRow.renderer, transcriptionRendererMoves),
            };
            const added = A.map(
              A.filter(mappingQueueRendererSites, (entry) => entry.procedure === row.procedure),
              (entry) => entry.site
            );
            expectedRow = {
              ...expectedRow,
              wire: shiftMappingQueueSite(expectedRow.wire),
              producer: uniqueSorted(
                A.map(expectedRow.producer, (site) =>
                  shiftFailureNoticeSite(shiftPartySite(shiftMappingQueueSite(site)))
                )
              ),
              renderer: uniqueSorted(
                A.map([...A.map(expectedRow.renderer, shiftMappingQueueSite), ...added], (site) =>
                  shiftFailureNoticeSite(
                    shiftSharedQueueSite(
                      shiftPartyLinkSite(
                        shiftGroupSelectionSite(
                          shiftThumbnailSite(
                            shiftTubeAlfredSite(batchConsumer(shiftTikTokSignInSite(shiftPartySite(site))))
                          )
                        )
                      )
                    )
                  )
                )
              ),
            };
          }
          assert.deepEqual(row, expectedRow, row.procedure);
        }
        const decodedLedger = yield* S.decodeEffect(S.Array(ProcedureDependency))([...procedureDependencies]);
        const decodedStreams = yield* S.decodeEffect(S.Array(StreamDependency))([...streamDependencies]);
        assert.equal(decodedLedger.length, 72 + mappingQueueTags.length + 1);
        assert.equal(decodedStreams.length, 5);

        const nanProgress = { percent: { t: "n", v: "NaN" } } as const;
        const observed = yield* S.decodeEffect(ObservedProgress)(nanProgress);
        const reexported = yield* S.decodeEffect(ObservedDownloadProgress)(nanProgress);
        assert.equal(Number.isNaN(observed.percent) && Number.isNaN(reexported.percent), true);
        const rejectedProgress = yield* Effect.result(S.decodeEffect(ConstructionProgress)({ percent: Number.NaN }));
        assert.equal(Result.isFailure(rejectedProgress), true);
        const constructed = yield* S.decodeEffect(ConstructionVideoInfo)({ id: "1", title: "clip", formats: [] });
        constructed.formats.push({ format_id: "18", ext: "mp4" });
        assert.equal(constructed.formats.length, 1);
        assert.equal(constructed.formats[0]?.format_id, "18");
        const options = yield* S.decodeEffect(DownloadOptions)({
          url: "https://example.test/watch",
          type: "video",
          socialMedia: { _tag: "RpcValue", value: { t: "o", v: [] } },
        });
        const admitted = yield* S.decodeEffect(SocialMediaOptionsSchema)({});
        assert.equal(admitted.media, "all");
        assert.equal(admitted.linkedMedia, true);
        const social = options.socialMedia ?? {};
        assert.equal("media" in social, false);
        assert.equal("scope" in social, false);
        assert.equal("authorOnly" in social, false);
        assert.equal("expandThreads" in social, false);
        assert.equal("linkedMedia" in social, false);
        assert.equal("slideshowAudio" in social, false);
        const original = Object.assign(new Error("filesystem"), { code: "EIO" });
        const carried = MainFailureValue.make({ operation: "read", legacyMessage: original.message, original });
        assert.equal(carried.original, original);
        assert.equal(carried._tag, "MainFailure");
        const encoded = yield* S.encodeEffect(MainFailureValue)(carried);
        const roundTripped = yield* S.decodeEffect(MainFailureValue)(encoded);
        assert.notEqual(roundTripped.original, original);
        assert.equal(roundTripped.legacyMessage, "filesystem");
      }),
      // 2× worst measured full-census wall (5732ms) under CI=true parallel load, rounded up.
      12_000
    );
  });
}
