import {
  buildDownloadArgs as buildSharedDownloadArgs,
  resolveAudioFormatSelector as resolveSharedAudioFormatSelector,
  resolveVideoFormatSelector as resolveSharedVideoFormatSelector,
  sanitizeFilenameTemplate as sanitizeSharedFilenameTemplate,
  type YtDlpDownloadOptions,
  type YtDlpDownloadSettings
} from '@vidbee/downloader-core/yt-dlp-args'
import type { AppSettings, DownloadOptions } from '../../shared/types'

type MediaDownloadOptions = DownloadOptions & Pick<YtDlpDownloadOptions, 'type'>

const toSharedOptions = (options: MediaDownloadOptions): YtDlpDownloadOptions => ({
  url: options.url,
  type: options.type,
  format: options.format,
  audioFormat: options.audioFormat,
  audioFormatIds: options.audioFormatIds,
  startTime: options.startTime,
  endTime: options.endTime,
  customDownloadPath: options.customDownloadPath,
  customFilenameTemplate: options.customFilenameTemplate,
  containerFormat: options.containerFormat
})

export const toSharedSettings = (settings: AppSettings): YtDlpDownloadSettings => ({
  downloadPath: settings.downloadPath,
  browserForCookies: settings.browserForCookies,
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
  shareWatermark: settings.shareWatermark
})

export const sanitizeFilenameTemplate = (template: string): string =>
  sanitizeSharedFilenameTemplate(template)

export const resolveVideoFormatSelector = (options: MediaDownloadOptions): string =>
  resolveSharedVideoFormatSelector(toSharedOptions(options))

export const resolveAudioFormatSelector = (options: MediaDownloadOptions): string =>
  resolveSharedAudioFormatSelector(toSharedOptions(options))

export const buildDownloadArgs = (
  options: MediaDownloadOptions,
  downloadPath: string,
  settings: AppSettings,
  jsRuntimeArgs: string[] = []
): string[] =>
  buildSharedDownloadArgs(
    toSharedOptions(options),
    downloadPath,
    toSharedSettings(settings),
    jsRuntimeArgs
  )
