import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { extractYtDlpArchive } from '../../scripts/ytdlp-archive.cjs'

const root =
  process.env.VIDBEE_KERNEL_FIXTURES || resolve(import.meta.dirname, '../../../../.cache/issue-542')
const fixtures = [
  [
    '2026.11.23/yt-dlp_macos',
    'yt-dlp_macos',
    '57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb'
  ],
  [
    '2026.11.23/yt-dlp_macos.zip',
    'yt-dlp_macos.zip',
    '43fc87fc581f64b48c366ce20b9cacb9c2949cc1ac4b9eca56fe25ac52dbb63b'
  ],
  [
    '2026.12.12/yt-dlp_macos.zip',
    'latest/yt-dlp_macos.zip',
    '29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991'
  ]
]
async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}
async function download(url, output, expected) {
  try {
    if ((await digest(output)) === expected) {
      return
    }
  } catch {}
  await mkdir(dirname(output), { recursive: true })
  const partial = `${output}.part`
  try {
    const signal = AbortSignal.timeout(120_000)
    const response = await fetch(url, { signal })
    if (!(response.ok && response.body)) {
      throw new Error(`Fixture HTTP ${response.status}`)
    }
    let bytes = 0
    await pipeline(
      Readable.fromWeb(response.body),
      new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length
          callback(
            bytes > 100 * 1024 * 1024 ? new Error('Fixture exceeds size limit') : null,
            chunk
          )
        }
      }),
      createWriteStream(partial),
      { signal }
    )
    if ((await digest(partial)) !== expected) {
      throw new Error('Official fixture checksum mismatch')
    }
    await rename(partial, output)
  } finally {
    await rm(partial, { force: true })
  }
}
for (const [asset, file, expected] of fixtures) {
  await download(
    `https://github.com/yt-dlp/yt-dlp/releases/download/${asset}`,
    join(root, 'assets', file),
    expected
  )
}
await download(
  'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/SHA2-256SUMS',
  join(root, 'assets/latest/SHA2-256SUMS'),
  '5c7f6f4e4a3be743b9e3bbf13f46a281e8441b8d921a4c4a55d639c0849b4949'
)
await download(
  'https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-darwin-arm64',
  join(root, 'assets/qjs-darwin-arm64'),
  '91fe89916d3b0a6c01c4dc8382a99c3c1fd91ecfc214aa81ca051902bcce590d'
)
for (const file of ['yt-dlp_macos', 'qjs-darwin-arm64']) {
  await chmod(join(root, 'assets', file), 0o755)
}
const directory = join(root, 'assets/onedir')
await rm(directory, { recursive: true, force: true })
await mkdir(directory)
extractYtDlpArchive(join(root, 'assets/yt-dlp_macos.zip'), directory)
await mkdir(join(root, 'receipts'), { recursive: true })
console.info(`Verified official macOS fixtures in ${root}`)
