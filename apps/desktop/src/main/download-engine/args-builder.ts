import {
  resolveAudioFormatSelector as resolveSharedAudioFormatSelector,
  resolveVideoFormatSelector as resolveSharedVideoFormatSelector,
  sanitizeFilenameTemplate as sanitizeSharedFilenameTemplate,
} from "@vidbee/downloader-core/yt-dlp-args";
import type { YtDlpDownloadOptions, YtDlpDownloadSettings } from "@vidbee/downloader-core/yt-dlp-args";
import type { AppSettings, DownloadOptions } from "../../shared/types/index.js";

/**
 * Maps desktop download options into shared yt-dlp option shape.
 *
 * **Example** (Map a video download)
 *
 * ```ts
 * import { toSharedOptions } from "./args-builder.js";
 * toSharedOptions({ url: "https://example.com", type: "video", format: "137" });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toSharedOptions = (options: DownloadOptions): YtDlpDownloadOptions => ({
  url: options.url,
  type: options.type,
  format: options.format,
  audioFormat: options.audioFormat,
  audioFormatIds: options.audioFormatIds,
  startTime: options.startTime,
  endTime: options.endTime,
  customDownloadPath: options.customDownloadPath,
  customFilenameTemplate: options.customFilenameTemplate,
  containerFormat: options.containerFormat,
});

/**
 * Maps desktop settings into yt-dlp download settings for shared arg builders.
 *
 * **Example** (Map download path)
 *
 * ```ts
 * import { toSharedSettings } from "./args-builder.js";
 * import type { AppSettings } from "../../shared/types/index.js";
 * const shared = toSharedSettings({ downloadPath: "/dl", browserForCookies: "chrome" } as AppSettings);
 * shared.downloadPath === "/dl";
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toSharedSettings = (settings: AppSettings): YtDlpDownloadSettings => ({
  downloadPath: settings.downloadPath,
  browserForCookies: settings.browserForCookies,
  ...(settings.tiktokSignIn !== undefined ? { tiktokSignIn: settings.tiktokSignIn } : {}),
  cookiesPath: settings.cookiesPath,
  proxy: settings.proxy,
  configPath: settings.configPath,
  downloadSubtitles: settings.downloadSubtitles,
  subtitleLanguages: settings.subtitleLanguages,
  interfaceLanguage: settings.language,
  embedSubs: settings.embedSubs,
  writeAutoSubs: settings.writeAutoSubs,
  embedThumbnail: settings.embedThumbnail,
  embedMetadata: settings.embedMetadata,
  embedChapters: settings.embedChapters,
  filenameStyle: settings.filenameStyle,
  filenameViaVidBee: settings.filenameViaVidBee,
  shareWatermark: settings.shareWatermark,
});

/**
 * Sanitize a filename template before passing it to yt-dlp.
 *
 * **Example** (Strip unsafe characters)
 *
 * ```ts
 * import { sanitizeFilenameTemplate } from "./args-builder.js";
 * sanitizeFilenameTemplate(" %(title)s ");
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const sanitizeFilenameTemplate = (template: string): string => sanitizeSharedFilenameTemplate(template);

/**
 * Resolve the video format selector string from download options.
 *
 * **Example** (Resolve a format id)
 *
 * ```ts
 * import { resolveVideoFormatSelector } from "./args-builder.js";
 * resolveVideoFormatSelector({ url: "u", type: "video", format: "137" });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveVideoFormatSelector = (options: DownloadOptions): string =>
  resolveSharedVideoFormatSelector(toSharedOptions(options));

/**
 * Resolve the audio format selector string from download options.
 *
 * **Example** (Resolve an audio format id)
 *
 * ```ts
 * import { resolveAudioFormatSelector } from "./args-builder.js";
 * resolveAudioFormatSelector({ url: "u", type: "audio", format: "140" });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const resolveAudioFormatSelector = (options: DownloadOptions): string =>
  resolveSharedAudioFormatSelector(toSharedOptions(options));

export { buildDownloadArgs } from "./args-builder.entry.js";
