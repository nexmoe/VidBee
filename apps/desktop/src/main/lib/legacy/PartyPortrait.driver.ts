import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { BrowserWindow, dialog, nativeImage, type OpenDialogOptions } from 'electron'
import { PartyFailure, Portrait } from '../../../shared/Parties.model'
import { observeAccountPictures } from '../parties/AccountPictures'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import { namedStamp, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'
import type { PartyDesktop } from '../parties/PartyHost.entry'

const maxSourceBytes = 20n * 1024n * 1024n
const portraitSize = 192
const isPortrait = S.is(Portrait)
const nativeExtensions = ['jpg', 'jpeg', 'png']
const otherExtensions = ['webp', 'gif', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'jxl']
const execute = promisify(execFile)

const ask = Effect.tryPromise({
  try: async () => {
    const options: OpenDialogOptions = {
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: [...nativeExtensions, ...otherExtensions] }]
    }
    const window = BrowserWindow.getFocusedWindow()
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  },
  catch: () => PartyFailure.make({ code: 'unavailable' })
})

// An agent names the image itself because it cannot answer the open dialog.
const pick = Effect.flatMap(PartyChosenPath, (chosen) =>
  Option.isSome(chosen) ? Effect.succeed<string | null>(chosen.value) : ask
)

async function convertImage(
  executable: string,
  source: Buffer | string,
  signal: AbortSignal
): Promise<Buffer> {
  // FFmpeg joins HEIF tiles with its own complex filter graph. Crop the resulting
  // lossless frame in a separate pass so the two filter graphs cannot conflict.
  const assemble = typeof source === 'string'
  const crop = 'min(iw\\,ih)'
  const transform = assemble
    ? ['-c:v', 'png']
    : [
        '-vf',
        `crop=${crop}:${crop},scale=${portraitSize}:${portraitSize}:flags=lanczos,setsar=1`,
        '-c:v',
        'mjpeg',
        '-q:v',
        '5'
      ]
  const result = execute(
    executable,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-xerror',
      '-max_alloc',
      '268435456',
      '-max_pixels',
      '100000000',
      '-threads',
      '1',
      '-protocol_whitelist',
      assemble ? 'file,pipe' : 'pipe',
      '-format_whitelist',
      assemble
        ? 'mov'
        : 'image2pipe,jpeg_pipe,png_pipe,webp_pipe,webp_anim,gif,gif_pipe,bmp_pipe,tiff_pipe,jpegxl_pipe,jpegxl_anim',
      '-i',
      assemble ? source : 'pipe:0',
      '-an',
      '-sn',
      '-dn',
      '-filter_threads',
      '1',
      ...transform,
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-f',
      'image2pipe',
      'pipe:1'
    ],
    {
      encoding: 'buffer',
      maxBuffer: assemble ? 64 * 1024 * 1024 : 48 * 1024,
      signal,
      timeout: 15_000,
      windowsHide: true
    }
  )
  result.child.stdin?.on('error', () => {
    // The process's exit reports malformed or incomplete image input.
  })
  result.child.stdin?.end(assemble ? undefined : source)
  try {
    return (await result).stdout
  } catch {
    throw PartyFailure.make({ code: 'invalid' })
  }
}

// The MOV demuxer needs a seekable snapshot to read HEIF image grids.
async function decodeGrid(executable: string, bytes: Buffer, signal: AbortSignal) {
  const root = await mkdtemp(join(tmpdir(), 'vidbee-portrait-'))
  try {
    const input = join(root, 'image.heif')
    await writeFile(input, bytes, { flag: 'wx', mode: 0o600 })
    const frame = await convertImage(executable, input, signal)
    return await convertImage(executable, frame, signal)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function decodeNativeImage(bytes: Buffer): Buffer | null {
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) {
    return null
  }
  const { width, height } = image.getSize()
  const edge = Math.min(width, height)
  return image
    .crop({
      x: Math.floor((width - edge) / 2),
      y: Math.floor((height - edge) / 2),
      width: edge,
      height: edge
    })
    .resize({ width: portraitSize, height: portraitSize, quality: 'best' })
    .toJPEG(80)
}

const read = (resolveFfmpeg: () => Promise<string>, path: string, expectedStamp?: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const file = await openPhysicalFile(path)
      try {
        const stats = await file.stat({ bigint: true })
        const stamp = physicalStamp(stats)
        if (stamp === null || stats.size === 0n) {
          throw PartyFailure.make({ code: 'invalid' })
        }
        if (expectedStamp !== undefined && stamp !== expectedStamp) {
          throw PartyFailure.make({ code: 'changed' })
        }
        if (stats.size > maxSourceBytes) {
          throw PartyFailure.make({ code: 'oversize' })
        }
        // Read only the observed size from the secured descriptor.
        const bytes = Buffer.alloc(Number(stats.size))
        let offset = 0
        while (offset < bytes.length) {
          signal.throwIfAborted()
          const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
          if (bytesRead === 0) {
            throw PartyFailure.make({ code: 'changed' })
          }
          offset += bytesRead
        }
        if (
          physicalStamp(await file.stat({ bigint: true })) !== stamp ||
          (await namedStamp(path)) !== stamp
        ) {
          throw PartyFailure.make({ code: 'changed' })
        }
        signal.throwIfAborted()
        const extension = extname(path).slice(1).toLowerCase()
        const grid = ['heic', 'heif', 'avif'].includes(extension)
        const exif = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.includes('Exif\0\0')
        const jpeg = grid
          ? await decodeGrid(await resolveFfmpeg(), bytes, signal)
          : exif || otherExtensions.includes(extension)
            ? await convertImage(await resolveFfmpeg(), bytes, signal)
            : decodeNativeImage(bytes)
        if (!jpeg) {
          throw PartyFailure.make({ code: 'invalid' })
        }
        const picture = `data:image/jpeg;base64,${jpeg.toString('base64')}`
        if (!isPortrait(picture)) {
          throw PartyFailure.make({ code: jpeg.length === 0 ? 'invalid' : 'oversize' })
        }
        return picture
      } finally {
        await file.close()
      }
    },
    catch: (error) => {
      if (error instanceof PartyFailure) {
        return error
      }
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return PartyFailure.make({ code: expectedStamp === undefined ? 'missing' : 'changed' })
      }
      return PartyFailure.make({ code: 'unavailable' })
    }
  })

export const makePartyPortraits = (resolveFfmpeg: () => Promise<string>) => ({
  pick,
  read: (path: string, expectedStamp?: string) => read(resolveFfmpeg, path, expectedStamp)
})

/** Normalize an account's own picture through the shared thumbnail cache. Only a fresh map may use the network. */
export const makeAccountPictures = (
  portraits: Pick<ReturnType<typeof makePartyPortraits>, 'read'>,
  cache: {
    readonly getThumbnailUrl: (url: string) => Promise<string | null>
    readonly cachedPath: (url: string) => Promise<string | null>
  }
): NonNullable<PartyDesktop['pictures']> => ({
  observe: observeAccountPictures,
  read: (url, source) =>
    Effect.tryPromise({
      try: async () => {
        if (source === 'network') {
          await cache.getThumbnailUrl(url)
        }
        return cache.cachedPath(url)
      },
      catch: () => PartyFailure.make({ code: 'unavailable' })
    }).pipe(Effect.flatMap((path) => (path === null ? Effect.succeed(null) : portraits.read(path))))
})
