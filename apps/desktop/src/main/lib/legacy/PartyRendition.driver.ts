import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { PartyFailure } from '../../../shared/Parties.model'
import type * as M from '../../../shared/PartyCuration.model'
import { namedStamp, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'

export const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
export const fingerprint = (value: unknown) => sha(JSON.stringify(value))
export const failure = (error: unknown) =>
  error instanceof PartyFailure ? error : PartyFailure.make({ code: 'unavailable' })

// Read by descriptor and check the name again. Never hand a library path to a decoder.
export async function original(source: M.Source) {
  for (const copy of source.copies) {
    if (!copy.available) {
      continue
    }
    const data = await readCopy(copy).catch((error: unknown) => {
      if (error instanceof PartyFailure) {
        throw error
      }
      return undefined
    })
    if (data && sha(data) === source.sha) {
      return data
    }
  }
  throw PartyFailure.make({ code: 'changed' })
}

async function readCopy(copy: M.Source['copies'][number]) {
  const file = await openPhysicalFile(copy.path)
  try {
    const stats = await file.stat({ bigint: true })
    if (physicalStamp(stats) !== copy.stamp) {
      return
    }
    if (stats.size > 96n * 1024n * 1024n) {
      throw PartyFailure.make({ code: 'oversize' })
    }
    const data = await file.readFile()
    if (
      physicalStamp(await file.stat({ bigint: true })) === copy.stamp &&
      (await namedStamp(copy.path)) === copy.stamp
    ) {
      return data
    }
    return undefined
  } finally {
    await file.close()
  }
}

// Use the same decoded, oriented RGB frame for the PNG, review preview and measurements.
async function decode(binary: string, data: Buffer, crop: M.Crop, signal: AbortSignal) {
  const { left, top, right, bottom } = crop
  const x = `floor(iw*${left}/100)`
  const y = `floor(ih*${top}/100)`
  const region = `crop=ceil(iw*${right}/100)-${x}:ceil(ih*${bottom}/100)-${y}:${x}:${y}:exact=1`
  const filters =
    `[0:v]format=rgb24,${region},setsar=1,split=3[full][small][sample];` +
    "[small]scale='min(iw,1400)':'min(ih,1400)':force_original_aspect_ratio=decrease[p];" +
    '[sample]scale=72:64:flags=area,format=gray[m]'
  return new Promise<{ png: Buffer; thumbnail: Buffer; pixels: Buffer }>((resolve, reject) => {
    const job = spawn(
      binary,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-xerror',
        '-max_alloc',
        '268435456',
        '-threads',
        '1',
        '-protocol_whitelist',
        'pipe',
        '-f',
        'image2pipe',
        '-i',
        'pipe:0',
        '-filter_complex_threads',
        '1',
        '-filter_complex',
        filters,
        '-map',
        '[full]',
        '-map_metadata',
        '-1',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-c:v',
        'png',
        '-f',
        'image2pipe',
        'pipe:1',
        '-map',
        '[p]',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-c:v',
        'png',
        '-f',
        'image2pipe',
        'pipe:3',
        '-map',
        '[m]',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-f',
        'rawvideo',
        'pipe:4'
      ],
      {
        stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe'],
        signal,
        timeout: 30_000,
        windowsHide: true
      }
    )
    const collect = (index: number, limit: number) => {
      const chunks: Buffer[] = []
      let size = 0
      job.stdio[index]?.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) {
          job.kill()
          reject(PartyFailure.make({ code: 'oversize' }))
        } else {
          chunks.push(chunk)
        }
      })
      return chunks
    }
    const png = collect(1, 128 * 1024 * 1024)
    const preview = collect(3, 10 * 1024 * 1024)
    const gray = collect(4, 72 * 64)
    job.on('error', reject)
    job.on('close', (code) => {
      const pixels = Buffer.concat(gray)
      if (code !== 0 || pixels.length !== 72 * 64 || !png.length || !preview.length) {
        reject(PartyFailure.make({ code: 'invalid' }))
      } else {
        resolve({ png: Buffer.concat(png), thumbnail: Buffer.concat(preview), pixels })
      }
    })
    job.stdin?.on('error', () => {
      /* child close reports invalid image input */
    })
    job.stdin?.end(data)
  })
}

export async function render(binary: string, source: M.Source, crop: M.Crop, signal: AbortSignal) {
  const { png, thumbnail, pixels } = await decode(binary, await original(source), crop, signal)
  let light = 0
  let detail = 0
  const cells = new Float64Array(72)
  for (const [i, v] of pixels.entries()) {
    const x = i % 72
    const y = Math.floor(i / 72)
    cells[Math.floor(y / 8) * 9 + Math.floor(x / 8)] += v
    light += v
    if (x) {
      detail += Math.abs(v - pixels[i - 1])
    }
    if (y) {
      detail += Math.abs(v - pixels[i - 72])
    }
  }
  let hash = ''
  for (const [i, v] of cells.entries()) {
    if (i % 9 !== 8) {
      hash += v > cells[i + 1] ? '1' : '0'
    }
  }
  const rendered = {
    sha256: sha(png),
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    hash,
    light: Math.round(light / pixels.length),
    detail: Math.round(detail / (2 * pixels.length))
  }
  return { png, rendered, image: `data:image/png;base64,${thumbnail.toString('base64')}` }
}
