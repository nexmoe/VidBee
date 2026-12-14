import { z } from 'zod'
import {
  isAudioTransformFormat,
  MEDIA_TRANSFORM_FORMATS,
  VIDEO_COMPRESSION_LEVELS
} from './media-transform-formats'

const transformOptionsSchema = z.object({
  format: z.enum(MEDIA_TRANSFORM_FORMATS),
  startSeconds: z.number().min(0).max(864_000).optional(),
  durationSeconds: z.number().positive().max(864_000).optional(),
  height: z.number().int().min(144).max(4320).multipleOf(2).optional()
})

/** Structured Agent operations only target an existing library item. */
export const mediaTransformSchema = transformOptionsSchema
  .extend({
    parentId: z.string().min(1).max(200),
    title: z.string().min(1).max(200).optional()
  })
  .strict()
export type MediaTransformInput = z.infer<typeof mediaTransformSchema>

export const mediaTransformOptionsSchema = transformOptionsSchema.extend({
  format: z.enum([...MEDIA_TRANSFORM_FORMATS, 'auto']),
  targetSizeBytes: z.number().int().positive().optional()
})
export type MediaTransformOptions = z.infer<typeof mediaTransformOptionsSchema>

/** Accept the old settings when resuming saved compression tasks. */
export const queuedMediaTransformSchema = mediaTransformOptionsSchema.extend({
  compression: z.enum(VIDEO_COMPRESSION_LEVELS).optional()
})
/** Identify the requested operation, including settings saved by older versions. */
export function getMediaTransformOperation(
  input: z.infer<typeof queuedMediaTransformSchema>
): 'compress-video' | 'trim' | 'extract-audio' | 'convert' {
  if (input.targetSizeBytes !== undefined || input.compression) {
    return 'compress-video'
  }
  if (input.startSeconds !== undefined || input.durationSeconds !== undefined) {
    return 'trim'
  }
  if (input.format !== 'auto' && isAudioTransformFormat(input.format)) {
    return 'extract-audio'
  }
  return 'convert'
}

type ResolvedMediaTransformOptions = z.infer<typeof queuedMediaTransformSchema> &
  Pick<MediaTransformInput, 'format'>

/** Validate a single homepage source and its processing options at the IPC boundary. */
export const homeMediaTransformSchema = z
  .object({
    source: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('url'), url: z.url({ protocol: /^https?$/ }) }).strict(),
      z.object({ kind: z.literal('file'), path: z.string().min(1) }).strict()
    ]),
    options: mediaTransformOptionsSchema.strict()
  })
  .strict()
  .refine(({ options }) => options.format !== 'auto' || options.durationSeconds !== undefined, {
    message: 'Automatic output format requires a clip duration'
  })
  .refine(
    ({ options }) =>
      options.targetSizeBytes === undefined ||
      (options.format === 'mp4' &&
        options.startSeconds === undefined &&
        options.durationSeconds === undefined &&
        options.height === undefined),
    { message: 'Target-size compression requires a full-length MP4 output' }
  )
export type HomeMediaTransformRequest = z.infer<typeof homeMediaTransformSchema>

const compressionSettings = {
  light: { crf: '24', audioBitrate: '128k' },
  balanced: { crf: '29', audioBitrate: '96k' },
  strong: { crf: '35', audioBitrate: '64k' }
}

export interface VideoBitratePass {
  videoBitrate: number
  audioBitrate: number
  pass: 1 | 2
  logPath: string
}

/** Produce deterministic output codecs and optional trim/scale arguments. */
export function buildMediaTransformArgs(
  input: ResolvedMediaTransformOptions & Partial<MediaTransformInput>,
  source: string,
  output: string,
  bitratePass?: VideoBitratePass,
  encodeThreads = '0'
): string[] {
  const args = ['-nostdin', '-hide_banner', '-n', '-protocol_whitelist', 'file,pipe', '-i', source]
  if (input.startSeconds !== undefined) {
    args.push('-ss', String(input.startSeconds))
  }
  if (input.durationSeconds !== undefined) {
    args.push('-t', String(input.durationSeconds))
  }
  if (isAudioTransformFormat(input.format)) {
    args.push(
      '-map',
      '0:a:0',
      '-vn',
      '-c:a',
      { mp3: 'libmp3lame', m4a: 'aac', wav: 'pcm_s16le', flac: 'flac' }[input.format] ?? 'aac'
    )
  } else {
    args.push(
      '-map',
      '0:V:0',
      '-map',
      '0:a:0?',
      '-c:v',
      input.format === 'webm' ? 'libvpx' : 'libx264',
      '-c:a',
      input.format === 'webm' ? 'libopus' : 'aac'
    )
    if (input.height) {
      args.push('-vf', `scale=-2:${input.height}`)
    }
    if (bitratePass) {
      args.push(
        '-b:v',
        String(bitratePass.videoBitrate),
        '-pass',
        String(bitratePass.pass),
        '-passlogfile',
        bitratePass.logPath
      )
      if (bitratePass.pass === 1) {
        args.push('-an')
      } else if (bitratePass.audioBitrate) {
        args.push('-b:a', String(bitratePass.audioBitrate))
      }
    } else if (input.compression) {
      const compression = compressionSettings[input.compression]
      args.push('-crf', compression.crf, '-b:a', compression.audioBitrate)
    }
    args.push('-pix_fmt', 'yuv420p')
  }
  if (bitratePass?.pass === 1) {
    args.push('-f', 'null')
  } else if (input.format === 'mp4' || input.format === 'm4a') {
    args.push('-movflags', '+faststart')
  }
  args.push('-threads', encodeThreads)
  return [...args, '-progress', 'pipe:1', '-nostats', output]
}

/** Plan the first two-pass encoding attempt with the same reservation used by Desktop. */
export function planTwoPassVideoBitrate(input: {
  durationSeconds: number
  targetSizeBytes: number
  hasAudio: boolean
  sourceSizeBytes?: number
}): {
  videoBitrate: number
  audioBitrate: number
  totalBitrate: number
  containerAllowance: number
} {
  const { durationSeconds, targetSizeBytes, hasAudio } = input
  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    !Number.isFinite(targetSizeBytes) ||
    targetSizeBytes <= 0
  ) {
    throw new RangeError('Duration and target size must be positive finite numbers')
  }
  const containerAllowance = Math.max(1024, Math.ceil(targetSizeBytes * 0.02))
  const totalBitrate = Math.floor(((targetSizeBytes - containerAllowance) * 8) / durationSeconds)
  const audioBitrate = hasAudio
    ? Math.min(128_000, Math.max(16_000, Math.floor(totalBitrate * 0.16)))
    : 0
  const videoBitrate = totalBitrate - audioBitrate
  if (videoBitrate < 8000) {
    throw new RangeError(
      'The target size is too small for the full video. Enter a larger target size.'
    )
  }
  return { videoBitrate, audioBitrate, totalBitrate, containerAllowance }
}
