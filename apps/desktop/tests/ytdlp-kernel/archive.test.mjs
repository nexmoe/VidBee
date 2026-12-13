// @surface macos-engine-archive; real archives, framework links and local signing tools.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { createJiti } from 'jiti'
import { extractYtDlpArchive, MAX_ARCHIVE_BYTES } from '../../scripts/ytdlp-archive.cjs'
import { normalizePythonFramework } from '../../scripts/ytdlp-framework.cjs'

const require = createRequire(import.meta.url)
const Zip = require('adm-zip')
const root = process.env.PROBE_ROOT
const profile = process.env.PROBE_PROFILE
const jiti = createJiti(import.meta.url, { fsCache: false })
const { hashKernel, copyDirectoryKernel } = await jiti.import(
  '../../src/main/lib/ytdlp-directory.ts'
)

await test('user packaged directory retains both architectures and a strictly signed framework', () => {
  // Given checksum-verified official macOS directory bytes in an empty private stage.
  const directory = join(profile, 'packaged')
  mkdirSync(directory)
  extractYtDlpArchive(join(root, 'assets/yt-dlp_macos.zip'), directory)
  // When the actual packaging signing helper normalizes and signs all nested code.
  const { signYtDlpDirectory } = require('../../build/after-pack.cjs')
  const entitlements = join(import.meta.dirname, '../../build/entitlements.mac.plist')
  signYtDlpDirectory(directory, entitlements)
  const framework = normalizePythonFramework(directory)
  // Then strict verification and native engine execution succeed with internal links.
  execFileSync('codesign', ['--verify', '--strict', '--deep', framework])
  const executable = join(directory, 'yt-dlp_macos')
  for (const arch of ['arm64', 'x86_64']) {
    execFileSync('lipo', [executable, '-verify_arch', arch])
  }
  const timings = []
  for (let index = 0; index < 3; index += 1) {
    const start = performance.now()
    assert.equal(
      execFileSync(executable, ['--ignore-config', '--version'], {
        encoding: 'utf8',
        timeout: 30_000
      }).trim(),
      '2026.11.23'
    )
    timings.push(performance.now() - start)
  }
  assert.equal(
    timings.slice(1).every((ms) => ms < 2000),
    true
  )
  assert.equal(statSync(join(directory, '_internal/Python')).isFile(), true)
  assert.equal(
    relative(directory, realpathSync(join(directory, '_internal/Python'))).startsWith('..'),
    false
  )
  assert.equal(
    readdirSync(profile).some((name) => name.startsWith('_MEI')),
    false
  )
  console.info(
    JSON.stringify({
      packagedVersionMs: timings,
      signing: 'ad hoc; Developer ID and notarization remain release checks'
    })
  )
  rmSync(join(root, 'assets/normalized-package'), { recursive: true, force: true })
  // The service suite uses this freshly produced signed package, never old diagnostic output.
  require('node:fs').cpSync(directory, join(root, 'assets/normalized-package'), {
    recursive: true,
    verbatimSymlinks: true
  })
})

for (const [name, entries] of [
  ['traversal', [['_internal/../../escape', 'x', 0o10_0644]]],
  ['absolute path', [['/escape', 'x', 0o10_0644]]],
  ['link', [['_internal/link', '/tmp', 0o12_0777]]],
  ['special file', [['_internal/pipe', '', 0o01_0644]]],
  [
    'duplicate path',
    [
      ['_internal/File', 'a', 0o10_0644],
      ['_internal/file', 'b', 0o10_0644]
    ]
  ],
  ['missing runtime', [['yt-dlp_macos', 'engine', 0o10_0755]]]
]) {
  await test(`user refuses a ${name} archive before publishing any runtime`, () => {
    // Given an owned archive that violates the accepted directory package contract.
    const zip = new Zip()
    for (const [file, content, mode] of entries) {
      zip.addFile(file, Buffer.from(content), '', mode)
    }
    const archive = join(profile, `unsafe-${name}.zip`)
    writeFileSync(archive, zip.toBuffer())
    const destination = join(profile, `unsafe-${name}`)
    mkdirSync(destination)
    // When the production extractor validates the candidate.
    assert.throws(() => extractYtDlpArchive(archive, destination), /Unsafe|runtime tree/)
    // Then the empty stage and its parent contain no escaped output.
    assert.deepEqual(readdirSync(destination), [])
    assert.equal(readdirSync(profile).includes('escape'), false)
  })
}

await test('user refuses oversized or cancelled archives without expanding them', () => {
  // Given sparse oversized bytes, an inflated size declaration and an aborted operation.
  const archive = join(profile, 'oversized.zip')
  writeFileSync(archive, '')
  truncateSync(archive, MAX_ARCHIVE_BYTES + 1)
  const destination = join(profile, 'limits')
  mkdirSync(destination)
  const zip = new Zip()
  zip.addFile('yt-dlp_macos', Buffer.from('engine'), '', 0o10_0755)
  zip.addFile('_internal/Python', Buffer.from('runtime'), '', 0o10_0644)
  const data = zip.toBuffer()
  const central = data.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  data.writeUInt32LE(257 * 1024 * 1024, central + 24)
  const expanded = join(profile, 'expanded.zip')
  writeFileSync(expanded, data)
  // When archive size limits or cancellation prohibit expansion.
  assert.throws(() => extractYtDlpArchive(archive, destination), /size limit/)
  assert.throws(() => extractYtDlpArchive(expanded, destination), /oversized/)
  assert.throws(
    () =>
      extractYtDlpArchive(join(root, 'assets/yt-dlp_macos.zip'), destination, AbortSignal.abort()),
    /abort/i
  )
  // Then no runtime is published or partially extracted.
  assert.deepEqual(readdirSync(destination), [])
})

await test('user detects same-size runtime damage and preserves internal framework links when copying', async () => {
  // Given a freshly signed directory package with framework links.
  const source = join(profile, 'packaged/yt-dlp_macos')
  const destination = join(profile, 'managed/yt-dlp')
  // When the complete tree is copied and a non-executable resource is damaged in place.
  await copyDirectoryKernel(source, destination)
  const before = await hashKernel(destination)
  const resource = join(profile, 'managed/_internal/base_library.zip')
  const data = readFileSync(resource)
  data[0] = (data[0] + 1) % 256
  writeFileSync(resource, data)
  // Then integrity changes despite the executable size staying equal and links stay internal.
  assert.notEqual(await hashKernel(destination), before)
  assert.equal(statSync(source).size, statSync(destination).size)
  assert.equal(
    relative(
      join(profile, 'managed'),
      realpathSync(join(profile, 'managed/_internal/Python'))
    ).startsWith('..'),
    false
  )
})
