import { FilenameStyle } from "@vidbee/downloader-core/filename-style";
import { OneClickContainerOption, OneClickQualityPreset } from "@vidbee/downloader-core/format-preferences";
import { TikTokSignIn } from "@vidbee/downloader-core/social-media";
import { resolveSubtitleLanguages } from "@vidbee/downloader-core/subtitle-languages";
import { sanitizeFilenameTemplate } from "@vidbee/downloader-core/yt-dlp-args";
import { buildSubscriptionDownloadOptions } from "@vidbee/subscriptions-core/download-options";
import { SubscriptionDownloadType } from "@vidbee/subscriptions-core/Subscription.model";
import { dual } from "effect/Function";
import * as MutableHashSet from "effect/MutableHashSet";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { YtDlpDownloadSettings } from "@vidbee/downloader-core/DownloadArguments.model";
import type { SubscriptionDownloadDefaults } from "@vidbee/subscriptions-core/Subscription.model";
import type { TaskCreationMetadata, TaskInput } from "@vidbee/task-queue/Task.model";

/**
 * Captured desktop settings used to build one subscription task.
 *
 * **Example** (Reject a non-object settings snapshot)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { SubscriptionTaskSettings } from "./SubscriptionEnqueue.model.js"
 * S.is(SubscriptionTaskSettings)(Symbol.for("settings")) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SubscriptionTaskSettings = S.Struct({
  browserForCookies: S.String.pipe(S.optional, S.mutableKey),
  tiktokSignIn: TikTokSignIn.pipe(S.optional, S.mutableKey),
  configPath: S.String.pipe(S.optional, S.mutableKey),
  cookiesPath: S.String.pipe(S.optional, S.mutableKey),
  downloadPath: S.String.pipe(S.mutableKey),
  downloadSubtitles: S.Boolean.pipe(S.optional, S.mutableKey),
  embedChapters: S.Boolean.pipe(S.optional, S.mutableKey),
  embedMetadata: S.Boolean.pipe(S.optional, S.mutableKey),
  embedSubs: S.Boolean.pipe(S.optional, S.mutableKey),
  embedThumbnail: S.Boolean.pipe(S.optional, S.mutableKey),
  filenameStyle: FilenameStyle.pipe(S.optional, S.mutableKey),
  filenameViaVidBee: S.Boolean.pipe(S.optional, S.mutableKey),
  language: S.String.pipe(S.optional, S.mutableKey),
  oneClickContainer: OneClickContainerOption.pipe(S.optional, S.mutableKey),
  oneClickDownloadType: SubscriptionDownloadType.pick(["video", "audio"]).pipe(S.optional, S.mutableKey),
  oneClickQuality: OneClickQualityPreset.pipe(S.optional, S.mutableKey),
  proxy: S.String.pipe(S.optional, S.mutableKey),
  shareWatermark: S.Boolean.pipe(S.optional, S.mutableKey),
  subscriptionOnlyLatestDefault: S.Boolean.pipe(S.optional, S.mutableKey),
  subtitleLanguages: S.Array(S.String).pipe(S.mutable, S.optional, S.mutableKey),
  writeAutoSubs: S.Boolean.pipe(S.optional, S.mutableKey),
});
/** Settings captured once for a subscription task.
 * @category type-level
 * @since 0.0.0
 */
export type SubscriptionTaskSettings = typeof SubscriptionTaskSettings.Type;

/**
 * Subscription fields that change the queued task input.
 *
 * **Example** (Reject a non-object subscription source)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { SubscriptionTaskSource } from "./SubscriptionEnqueue.model.js"
 * S.is(SubscriptionTaskSource)(null) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SubscriptionTaskSource = S.Struct({
  downloadContainer: S.String.pipe(S.optional, S.mutableKey),
  downloadDirectory: S.String.pipe(S.optional, S.mutableKey),
  downloadQuality: S.String.pipe(S.optional, S.mutableKey),
  downloadType: S.String.pipe(S.optional, S.mutableKey),
  id: S.String.pipe(S.mutableKey),
  namingTemplate: S.String.pipe(S.optional, S.mutableKey),
  platform: S.String.pipe(S.mutableKey),
  tags: S.Array(S.String).pipe(S.mutable, S.mutableKey),
});
/** Subscription identity and download overrides for one task.
 * @category type-level
 * @since 0.0.0
 */
export type SubscriptionTaskSource = typeof SubscriptionTaskSource.Type;

/**
 * Feed item fields copied onto a queued task.
 *
 * **Example** (Reject a non-object feed item)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { SubscriptionTaskItem } from "./SubscriptionEnqueue.model.js"
 * S.is(SubscriptionTaskItem)(undefined) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SubscriptionTaskItem = S.Struct({
  id: S.String.pipe(S.mutableKey),
  thumbnail: S.String.pipe(S.optional, S.mutableKey),
  title: S.String.pipe(S.mutableKey),
  url: S.String.pipe(S.mutableKey),
});
/** Item identity copied into the task input.
 * @category type-level
 * @since 0.0.0
 */
export type SubscriptionTaskItem = typeof SubscriptionTaskItem.Type;

/**
 * Task input plus the directory the host ensures before admission.
 *
 * **Example** (Reject a non-object task bundle)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { DesktopSubscriptionTaskInput } from "./SubscriptionEnqueue.model.js"
 * S.is(DesktopSubscriptionTaskInput)(0) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DesktopSubscriptionTaskInput = S.Struct({
  downloadDirectory: S.String.pipe(S.mutableKey),
  task: S.Unknown.pipe(S.mutableKey),
});
/** Built task and its download directory.
 * @category type-level
 * @since 0.0.0
 */
export interface DesktopSubscriptionTaskInput {
  readonly downloadDirectory: string;
  readonly task: TaskInput;
}

const defined = <A>(value: A | undefined): value is A => value !== undefined;

/** Copy the download-settings fields the legacy builder places on a task.
 *
 * **Example** (Keep the captured download path)
 *
 * ```ts
 * import { shareDownloadSettings } from "./SubscriptionEnqueue.model.js"
 * shareDownloadSettings({ downloadPath: "/videos" }).downloadPath // => "/videos"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const shareDownloadSettings = (settings: SubscriptionTaskSettings): YtDlpDownloadSettings => ({
  ...(defined(settings.browserForCookies) ? { browserForCookies: settings.browserForCookies } : {}),
  ...(defined(settings.tiktokSignIn) ? { tiktokSignIn: settings.tiktokSignIn } : {}),
  ...(defined(settings.configPath) ? { configPath: settings.configPath } : {}),
  ...(defined(settings.cookiesPath) ? { cookiesPath: settings.cookiesPath } : {}),
  downloadPath: settings.downloadPath,
  ...(defined(settings.downloadSubtitles) ? { downloadSubtitles: settings.downloadSubtitles } : {}),
  ...(defined(settings.embedChapters) ? { embedChapters: settings.embedChapters } : {}),
  ...(defined(settings.embedMetadata) ? { embedMetadata: settings.embedMetadata } : {}),
  ...(defined(settings.embedSubs) ? { embedSubs: settings.embedSubs } : {}),
  ...(defined(settings.embedThumbnail) ? { embedThumbnail: settings.embedThumbnail } : {}),
  ...(defined(settings.filenameStyle) ? { filenameStyle: settings.filenameStyle } : {}),
  ...(defined(settings.filenameViaVidBee) ? { filenameViaVidBee: settings.filenameViaVidBee } : {}),
  ...(defined(settings.language) ? { interfaceLanguage: settings.language } : {}),
  ...(defined(settings.proxy) ? { proxy: settings.proxy } : {}),
  ...(defined(settings.shareWatermark) ? { shareWatermark: settings.shareWatermark } : {}),
  ...(defined(settings.subtitleLanguages) ? { subtitleLanguages: settings.subtitleLanguages } : {}),
  ...(defined(settings.writeAutoSubs) ? { writeAutoSubs: settings.writeAutoSubs } : {}),
});

/** Preserve first-seen tag order: platform, then subscription tags.
 *
 * **Example** (Skip a repeated platform tag)
 *
 * ```ts
 * import { subscriptionTagOrder } from "./SubscriptionEnqueue.model.js"
 * subscriptionTagOrder("youtube", ["news", "youtube"]) // => ["youtube", "news"]
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const subscriptionTagOrder: {
  (platform: string, tags: ReadonlyArray<string>): Array<string>;
  (tags: ReadonlyArray<string>): (platform: string) => Array<string>;
} = dual(2, (platform: string, tags: ReadonlyArray<string>): Array<string> => {
  const seen = MutableHashSet.empty<string>();
  const ordered: Array<string> = [];
  const push = (tag: string) => {
    if (MutableHashSet.has(seen, tag)) return;
    MutableHashSet.add(seen, tag);
    ordered.push(tag);
  };
  push(platform);
  for (const tag of tags) push(tag);
  return ordered;
});

const preferencesOf = (subscription: SubscriptionTaskSource) => ({
  ...(S.is(SubscriptionDownloadType)(subscription.downloadType) ? { downloadType: subscription.downloadType } : {}),
  ...(S.is(OneClickQualityPreset)(subscription.downloadQuality)
    ? { downloadQuality: subscription.downloadQuality }
    : {}),
  ...(S.is(OneClickContainerOption)(subscription.downloadContainer)
    ? { downloadContainer: subscription.downloadContainer }
    : {}),
});

const defaultsOf = (settings: SubscriptionTaskSettings): SubscriptionDownloadDefaults => ({
  ...(defined(settings.oneClickContainer) ? { oneClickContainer: settings.oneClickContainer } : {}),
  ...(defined(settings.oneClickDownloadType) ? { oneClickDownloadType: settings.oneClickDownloadType } : {}),
  ...(defined(settings.oneClickQuality) ? { oneClickQuality: settings.oneClickQuality } : {}),
});

/** Build the feed task input from one already-captured settings snapshot.
 *
 * **Example** (Use the subscription directory when it is present)
 *
 * ```ts
 * import { buildSubscriptionTaskInput } from "./SubscriptionEnqueue.model.js"
 * const built = buildSubscriptionTaskInput({
 *   creation: undefined,
 *   item: { id: "item", thumbnail: undefined, title: "Title", url: "https://example.invalid/video" },
 *   settings: { downloadPath: "/videos" },
 *   subscription: {
 *     downloadDirectory: "/subscriptions",
 *     id: "sub",
 *     platform: "custom",
 *     tags: [],
 *   },
 *   trigger: "manual",
 * })
 * built.downloadDirectory // => "/subscriptions"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildSubscriptionTaskInput = (input: {
  readonly creation: TaskCreationMetadata | undefined;
  readonly item: SubscriptionTaskItem;
  readonly settings: SubscriptionTaskSettings;
  readonly subscription: SubscriptionTaskSource;
  readonly trigger: "auto" | "manual";
}): DesktopSubscriptionTaskInput => {
  const trimmed =
    input.subscription.downloadDirectory === undefined ? "" : Str.trim(input.subscription.downloadDirectory);
  const downloadDirectory = trimmed.length > 0 ? trimmed : input.settings.downloadPath;
  const suppliedName = input.subscription.namingTemplate;
  const namingTemplate =
    suppliedName !== undefined && suppliedName !== "" ? sanitizeFilenameTemplate(suppliedName) : undefined;
  const downloadOptions = buildSubscriptionDownloadOptions(
    preferencesOf(input.subscription),
    defaultsOf(input.settings)
  );
  const languages =
    downloadOptions.type === "subtitles"
      ? resolveSubtitleLanguages(input.settings.subtitleLanguages, input.settings.language)
      : undefined;
  const task: TaskInput = {
    url: input.item.url,
    kind: downloadOptions.type === "subtitles" ? "subtitles" : "subscription-item",
    title: input.item.title,
    ...(input.item.thumbnail === undefined ? {} : { thumbnail: input.item.thumbnail }),
    subscriptionId: input.subscription.id,
    options: {
      ...downloadOptions,
      ...(languages === undefined ? {} : { languages }),
      customDownloadPath: downloadDirectory,
      ...(namingTemplate !== undefined ? { customFilenameTemplate: namingTemplate } : {}),
      tags: subscriptionTagOrder(input.subscription.platform, input.subscription.tags),
      origin: input.trigger === "auto" ? "subscription" : "manual",
      ...(input.creation === undefined ? {} : input.creation),
      subscriptionId: input.subscription.id,
      itemId: input.item.id,
      settings: shareDownloadSettings(input.settings),
    },
  };
  return { downloadDirectory, task };
};
