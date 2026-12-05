import { lstat, rm } from 'node:fs/promises'
import path from 'node:path'
import { buildMediaTransformArgs } from '../../shared/media-transform'

const MIN_VIDEO_BITRATE = 8000
const MIN_AUDIO_BITRATE = 16_000
const MAX_AUDIO_BITRATE = 128_000
const MAX_ENCODING_ATTEMPTS = 3

interface VideoCompressionOptions {
  source: string
  output: string
  maxBytes: number
  duration: number
  hasAudio: boolean
  encode: (args: string[], pass: 1 | 2, retry: boolean) => Promise<void>
}

/** Encode the whole video, reserving room for audio and the MP4 container. */
export async function encodeVideoToTargetSize({
  source,
  output,
  maxBytes,
  duration,
  hasAudio,
  encode
}: VideoCompressionOptions): Promise<void> {
  const logPath = path.join(path.dirname(output), 'compression')
  const containerAllowance = Math.max(1024, Math.ceil(maxBytes * 0.02))
  let bitrate = Math.floor(((maxBytes - containerAllowance) * 8) / duration)

  for (let attempt = 0; attempt < MAX_ENCODING_ATTEMPTS; attempt += 1) {
    const audioBitrate = hasAudio
      ? Math.min(MAX_AUDIO_BITRATE, Math.max(MIN_AUDIO_BITRATE, Math.floor(bitrate * 0.16)))
      : 0
    const videoBitrate = bitrate - audioBitrate
    if (videoBitrate < MIN_VIDEO_BITRATE) {
      break
    }

    const pass = { logPath, audioBitrate, videoBitrate }
    const format = { format: 'mp4' } as const
    const retry = attempt > 0
    await encode(buildMediaTransformArgs(format, source, '-', { ...pass, pass: 1 }), 1, retry)
    await encode(buildMediaTransformArgs(format, source, output, { ...pass, pass: 2 }), 2, retry)
    const { size } = await lstat(output)
    if (size <= maxBytes) {
      return
    }
    await rm(output)
    bitrate = Math.floor(bitrate * (maxBytes / size) * 0.95)
  }
  throw Object.assign(
    new Error('The target size is too small for the full video. Enter a larger target size.'),
    { code: 'EINVAL' }
  )
}
