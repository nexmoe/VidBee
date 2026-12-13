import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, cp, lstat, readdir, readlink, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { extractYtDlpArchive, MAX_ARCHIVE_BYTES } from '../../../scripts/ytdlp-archive.cjs'
import { compareYtDlpVersions } from './ytdlp-kernel-model'

/** Recognize the runtime next to the inner executable, including managed copies. */
export async function isDirectoryKernel(executable: string): Promise<boolean> {
  try {
    return (await lstat(join(dirname(executable), '_internal'))).isDirectory()
  } catch {
    return false
  }
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

/** Record the full tree, including relative links and executable permissions. */
export async function hashKernel(executable: string): Promise<string> {
  if (!(await isDirectoryKernel(executable))) {
    return hashFile(executable)
  }
  const root = await realpath(dirname(executable))
  const hash = createHash('sha256')
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))
    for (const entry of entries) {
      const file = join(directory, entry.name)
      const name = relative(root, file)
      if (entry.isDirectory()) {
        hash.update(`${name}\0directory\0`)
        await visit(file)
      } else if (entry.isFile()) {
        // biome-ignore lint/suspicious/noBitwiseOperators: Persist the POSIX executable permission bits.
        const mode = (await lstat(file)).mode & 0o111
        hash.update(`${name}\0${mode}\0${await hashFile(file)}\0`)
      } else if (entry.isSymbolicLink()) {
        const link = await readlink(file)
        const inside = relative(root, await realpath(file))
        if (isAbsolute(link) || inside.startsWith('..') || isAbsolute(inside)) {
          throw new Error('Kernel symlink escapes its tree')
        }
        hash.update(`${name}\0link:${link}\0`)
      } else {
        throw new Error('Kernel tree contains a special file')
      }
    }
  }
  await visit(root)
  return hash.digest('hex')
}

/** Preserve signed framework links when installing the complete packaged tree. */
export async function copyDirectoryKernel(source: string, destination: string): Promise<void> {
  await hashKernel(source)
  await cp(dirname(source), dirname(destination), {
    recursive: true,
    force: false,
    verbatimSymlinks: true
  })
  if (basename(source) !== basename(destination)) {
    await rename(join(dirname(destination), basename(source)), destination)
  }
  await chmod(destination, 0o755)
}

async function releaseResponse(
  fetcher: typeof fetch,
  url: string,
  signal: AbortSignal
): Promise<Response> {
  const response = await fetcher(url, { headers: { 'User-Agent': 'VidBee-Desktop' }, signal })
  if (!(response.ok && response.body)) {
    throw new Error(`Directory download failed: HTTP ${response.status}`)
  }
  return response
}

async function releaseText(
  fetcher: typeof fetch,
  url: string,
  signal: AbortSignal
): Promise<string> {
  const response = await releaseResponse(fetcher, url, signal)
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of Readable.fromWeb(response.body as never)) {
    bytes += chunk.length
    if (bytes > 1024 * 1024) {
      throw new Error('Release metadata exceeds size limit')
    }
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Directory builds cannot self-update; verify a complete official Stable archive. */
export async function downloadDirectoryKernel(
  fetcher: typeof fetch,
  current: { version: string; layout?: 'directory' },
  staging: string,
  executable: string,
  signal: AbortSignal
): Promise<string | null> {
  const metadata: unknown = JSON.parse(
    await releaseText(fetcher, 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', signal)
  )
  const version =
    metadata && typeof metadata === 'object' && 'tag_name' in metadata ? metadata.tag_name : null
  if (typeof version !== 'string' || !/^\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/.test(version)) {
    throw new Error('Invalid Stable release version')
  }
  const comparison = compareYtDlpVersions(version, current.version)
  if (comparison < 0 || (comparison === 0 && current.layout === 'directory')) {
    return null
  }
  const base = `https://github.com/yt-dlp/yt-dlp/releases/download/${version}`
  const checksums = await releaseText(fetcher, `${base}/SHA2-256SUMS`, signal)
  const expected = /^([a-f0-9]{64})\s+\*?yt-dlp_macos\.zip\r?$/m.exec(checksums)?.[1]
  if (!expected) {
    throw new Error('Missing macOS archive checksum')
  }
  const archive = join(staging, '.archive.zip')
  try {
    const response = await releaseResponse(fetcher, `${base}/yt-dlp_macos.zip`, signal)
    let bytes = 0
    await pipeline(
      Readable.fromWeb(response.body as never),
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length
          callback(
            bytes > MAX_ARCHIVE_BYTES ? new Error('Directory archive exceeds size limit') : null,
            chunk
          )
        }
      }),
      createWriteStream(archive),
      { signal }
    )
    if ((await hashFile(archive)) !== expected) {
      throw new Error('Directory archive checksum mismatch')
    }
    signal.throwIfAborted()
    extractYtDlpArchive(archive, staging, signal)
    await rename(join(staging, 'yt-dlp_macos'), executable)
    signal.throwIfAborted()
    return version
  } finally {
    await rm(archive, { force: true })
  }
}
