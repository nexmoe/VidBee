import {
  buildAudioFormatPreference as buildSharedAudioFormatPreference,
  buildVideoFormatPreference as buildSharedVideoFormatPreference
} from '@vidbee/downloader-core/format-preferences'
import type { AppSettings, DownloadOptions } from '../types'

export const buildVideoFormatPreference = (settings: AppSettings): string =>
  buildSharedVideoFormatPreference({ oneClickQuality: settings.oneClickQuality })

export const buildAudioFormatPreference = (settings: AppSettings): string =>
  buildSharedAudioFormatPreference({ oneClickQuality: settings.oneClickQuality })

/** Build download options from the saved type and format preferences. */
export function buildPreferredDownloadOptions(
  settings: AppSettings
): Pick<DownloadOptions, 'type' | 'format' | 'containerFormat'> {
  const type = settings.oneClickDownloadType ?? 'video'
  if (type === 'subtitles') {
    return { type }
  }
  if (type === 'audio') {
    return { type, format: buildAudioFormatPreference(settings) }
  }
  return {
    type,
    format: buildVideoFormatPreference(settings),
    containerFormat: settings.oneClickContainer ?? 'auto'
  }
}
