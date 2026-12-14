export const VIDEO_TRANSFORM_FORMATS = ['mp4', 'mkv', 'webm'] as const
export const AUDIO_TRANSFORM_FORMATS = ['mp3', 'm4a', 'wav', 'flac'] as const
export const MEDIA_TRANSFORM_FORMATS = [
  ...VIDEO_TRANSFORM_FORMATS,
  ...AUDIO_TRANSFORM_FORMATS
] as const
export const VIDEO_COMPRESSION_LEVELS = ['light', 'balanced', 'strong'] as const

/** Identify formats that contain only audio. */
export function isAudioTransformFormat(
  format: (typeof MEDIA_TRANSFORM_FORMATS)[number]
): format is (typeof AUDIO_TRANSFORM_FORMATS)[number] {
  return AUDIO_TRANSFORM_FORMATS.some((audioFormat) => audioFormat === format)
}
