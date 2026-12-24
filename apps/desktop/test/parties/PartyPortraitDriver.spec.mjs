import { execFileSync } from 'node:child_process'
import { lstatSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import {
  makeAccountPictures,
  makePartyPortraits
} from '../../src/main/lib/legacy/PartyPortrait.driver.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'

const native = vi.hoisted(() => ({
  showOpenDialog: vi.fn(),
  createFromBuffer: vi.fn()
}))
vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: { showOpenDialog: native.showOpenDialog },
  nativeImage: { createFromBuffer: native.createFromBuffer }
}))
const partyPortraits = makePartyPortraits(
  vi.fn().mockRejectedValue(new Error('Unexpected FFmpeg request'))
)

it.live('reads a confirmed file and normalizes its centered square into a small JPEG', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'vidbee-party-portrait-'))
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => rmSync(root, { force: true, recursive: true }))
      )
      const path = join(root, 'image.png')
      const bytes = Buffer.from('fixture photo')
      writeFileSync(path, bytes)
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
      const toJPEG = vi.fn(() => jpeg)
      const resize = vi.fn(() => ({ toJPEG }))
      const crop = vi.fn(() => ({ resize }))
      native.createFromBuffer.mockReturnValue({
        isEmpty: () => false,
        getSize: () => ({ width: 640, height: 480 }),
        crop
      })
      native.showOpenDialog
        .mockResolvedValueOnce({ canceled: true, filePaths: [] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [path] })
      expect(yield* partyPortraits.pick).toBeNull()
      expect(yield* partyPortraits.pick).toBe(path)
      const stamp = physicalStamp(lstatSync(path, { bigint: true }))
      expect(yield* partyPortraits.read(path, stamp)).toBe(
        `data:image/jpeg;base64,${jpeg.toString('base64')}`
      )
      expect(native.createFromBuffer).toHaveBeenCalledWith(bytes)
      expect(crop).toHaveBeenCalledWith({ x: 80, y: 0, width: 480, height: 480 })
      expect(resize).toHaveBeenCalledWith({ width: 192, height: 192, quality: 'best' })
      expect(toJPEG).toHaveBeenCalledWith(80)
    })
  )
)

it.effect('reads an account picture from the cache and downloads it only for a fresh map', () =>
  Effect.gen(function* () {
    const jpeg = 'data:image/jpeg;base64,/9j/2Q=='
    const read = vi.fn(() => Effect.succeed(jpeg))
    const getThumbnailUrl = vi.fn(async () => 'vidbee://thumbnails/a.jpg')
    const cachedPath = vi.fn(async () => null)
    const pictures = makeAccountPictures({ read }, { getThumbnailUrl, cachedPath })
    expect(yield* pictures.read('https://cdn.invalid/a', 'cache')).toBeNull()
    expect(getThumbnailUrl).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    cachedPath.mockResolvedValue('/thumbnails/a.jpg')
    expect(yield* pictures.read('https://cdn.invalid/a', 'network')).toBe(jpeg)
    expect(getThumbnailUrl).toHaveBeenCalledWith('https://cdn.invalid/a')
    expect(read).toHaveBeenCalledWith('/thumbnails/a.jpg')
  })
)

it.live('rejects changed, oversized, missing, and unsupported files', () =>
  Effect.scoped(
    Effect.gen(function* () {
      native.createFromBuffer.mockReset()
      const root = mkdtempSync(join(tmpdir(), 'vidbee-party-portrait-'))
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => rmSync(root, { force: true, recursive: true }))
      )
      const path = join(root, 'image.png')
      writeFileSync(path, 'original')
      const before = physicalStamp(lstatSync(path, { bigint: true }))
      writeFileSync(path, 'new file contents')
      expect(yield* Effect.flip(partyPortraits.read(path, before))).toMatchObject({
        code: 'changed'
      })
      truncateSync(path, 20 * 1024 * 1024 + 1)
      expect(yield* Effect.flip(partyPortraits.read(path))).toMatchObject({ code: 'oversize' })
      expect(native.createFromBuffer).not.toHaveBeenCalled()
      writeFileSync(path, 'not an image')
      native.createFromBuffer.mockReturnValueOnce({ isEmpty: () => true })
      expect(yield* Effect.flip(partyPortraits.read(path))).toMatchObject({ code: 'invalid' })
      rmSync(path)
      expect(yield* Effect.flip(partyPortraits.read(path))).toMatchObject({ code: 'missing' })
    })
  )
)

it.live('decodes a WebP photo through the existing FFmpeg binary', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'vidbee-party-portrait-'))
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => rmSync(root, { force: true, recursive: true }))
      )
      const path = join(root, 'photo.webp')
      writeFileSync(
        path,
        'UklGRk4AAABXRUJQVlA4IEIAAABQAwCdASooABQAPpFGnkslo6KhpWgAsBIJZwDO3oAAK/fDcAD+7tPf/2LOWwLx//7nA/7nA/7nA/jbB+29aoAAAAA=',
        'base64'
      )
      const adapter = makePartyPortraits(async () => 'ffmpeg')
      const picture = yield* adapter.read(path)
      expect(picture).toMatch(/^data:image\/jpeg;base64,\/9j\//)
    })
  )
)

// Both fixtures are 256 × 128, with red on the left and blue on the right.
// The HEIC stores each half in a separate tile. The JPEG has EXIF orientation 6.
for (const [name, red, blue] of [
  ['portrait-grid.heic', [32, 96], [160, 96]],
  ['portrait-rotated.jpg', [96, 32], [96, 160]]
]) {
  it.live(`preserves both halves and orientation when cropping ${name}`, () =>
    Effect.gen(function* () {
      const source = fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))
      const picture = yield* makePartyPortraits(async () => 'ffmpeg').read(source)
      const pixels = execFileSync(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          'pipe:1'
        ],
        { input: Buffer.from(picture.split(',')[1], 'base64') }
      )
      expect(pixels.length).toBe(192 * 192 * 3)
      const pixel = ([x, y]) => (y * 192 + x) * 3
      expect(pixels[pixel(red)]).toBeGreaterThan(200)
      expect(pixels[pixel(red) + 2]).toBeLessThan(40)
      expect(pixels[pixel(blue)]).toBeLessThan(40)
      expect(pixels[pixel(blue) + 2]).toBeGreaterThan(200)
    })
  )
}

it.live('says whether a picture path is wrong or its file is gone', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const root = mkdtempSync(join(tmpdir(), 'vidbee-party-portrait-'))
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => rmSync(root, { force: true, recursive: true }))
      )
      const path = join(root, 'image.png')
      writeFileSync(path, 'fixture photo')
      symlinkSync(path, join(root, 'link.png'))
      const code = (name, stamp) =>
        Effect.map(Effect.flip(partyPortraits.read(join(root, name), stamp)), (error) => error.code)
      expect(yield* code('absent.png')).toBe('missing')
      expect(yield* code('absent.png', '1:1:1:1')).toBe('changed')
      expect(yield* code('link.png')).toBe('folder')
      expect(yield* code('image.png/inside.png')).toBe('folder')
    })
  )
)
