// @surface managed-engine-service; real filesystem/processes and an owned release HTTP server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { createJiti } from 'jiti'

const root = process.env.PROBE_ROOT
const profile = process.env.PROBE_PROFILE
const workspace = new URL('../../../../', import.meta.url).pathname
assert.equal(process.version, 'v22.22.3')
const require = createRequire(join(workspace, 'apps/desktop/package.json'))
const jiti = createJiti(import.meta.url, { fsCache: false, alias: { zod: require.resolve('zod') } })
const { runKernelCommand } = await jiti.import(
  join(workspace, 'apps/desktop/src/main/lib/ytdlp-kernel-command.ts')
)
const { YtDlpKernelService: Service } = await jiti.import(
  join(workspace, 'apps/desktop/src/main/lib/ytdlp-kernel-service.ts')
)
const ownedServices = []
const AdmZip = require('adm-zip')
assert.equal(process.platform, 'darwin', 'This native macOS suite must run on macOS')
for (const [asset, expected] of [
  ['assets/yt-dlp_macos', '57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb'],
  ['assets/yt-dlp_macos.zip', '43fc87fc581f64b48c366ce20b9cacb9c2949cc1ac4b9eca56fe25ac52dbb63b'],
  [
    'assets/latest/yt-dlp_macos.zip',
    '29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991'
  ],
  ['assets/qjs-darwin-arm64', '91fe89916d3b0a6c01c4dc8382a99c3c1fd91ecfc214aa81ca051902bcce590d']
]) {
  assert.equal(
    createHash('sha256')
      .update(await readFile(join(root, asset)))
      .digest('hex'),
    expected,
    asset
  )
}
const archive = await readFile(join(root, 'assets/latest/yt-dlp_macos.zip'))
const oldArchive = await readFile(join(root, 'assets/yt-dlp_macos.zip'))
const checksum = await readFile(join(root, 'assets/latest/SHA2-256SUMS'), 'utf8')
const invalidZip = new AdmZip()
invalidZip.addFile(
  'yt-dlp_macos',
  await readFile(join(root, 'assets/onedir/yt-dlp_macos')),
  '',
  0o10_0755
)
const missingRuntime = invalidZip.toBuffer()
const traversalZip = new AdmZip()
traversalZip.addFile('../escape', Buffer.from('forbidden'), '', 0o10_0644)
const unsafeArchive = traversalZip.toBuffer()
const state = { mode: 'valid', requested: null }
const server = http.createServer((req, res) => {
  if (state.mode === 'offline') {
    res.writeHead(503)
    res.end()
    return
  }
  if (req.url.endsWith('/releases/latest')) {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ tag_name: '2026.12.12' }))
    return
  }
  const selected =
    state.mode === 'version-mismatch'
      ? oldArchive
      : state.mode === 'missing-runtime'
        ? missingRuntime
        : state.mode === 'traversal'
          ? unsafeArchive
          : archive
  if (req.url.endsWith('/SHA2-256SUMS')) {
    const digest =
      state.mode === 'bad-checksum'
        ? '0'.repeat(64)
        : createHash('sha256').update(selected).digest('hex')
    res.end(
      state.mode === 'valid' || state.mode === 'hold' || state.mode === 'truncated'
        ? checksum
        : `${digest}  yt-dlp_macos.zip\n`
    )
    return
  }
  if (req.url.endsWith('/yt-dlp_macos.zip')) {
    state.requested?.()
    if (state.mode === 'hold') {
      req.on('close', () => res.destroy())
      return
    }
    if (state.mode === 'truncated') {
      res.writeHead(200, { 'content-length': archive.length })
      const socket = res.socket
      res.end(archive.subarray(0, 100), () => socket.destroy())
      return
    }
    res.end(selected)
    return
  }
  res.writeHead(404)
  res.end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const endpoint = `http://127.0.0.1:${server.address().port}`
// The fake implements the needed GitHub release/status/body/abort protocol over actual HTTP.
const releaseFetch = (url, options) => fetch(`${endpoint}${new URL(url).pathname}`, options)

async function service(name, overrides = {}) {
  const warnings = []
  let paths
  const kernelRoot = join(profile, name)
  const instance = new Service({
    kernelRoot,
    platform: 'darwin',
    bundledYtDlpPath: join(root, 'assets/normalized-package/yt-dlp_macos'),
    electronNodePath: process.execPath,
    bundledQuickJsPath: join(profile, 'missing-qjs'),
    fetch: releaseFetch,
    runCommand: runKernelCommand,
    activate: (next) => {
      paths = next
    },
    logger: {
      warn: (line) => warnings.push(line),
      error: (line) => warnings.push(line),
      info: () => {}
    },
    random: () => 0,
    ...overrides
  })
  ownedServices.push(instance)
  return { instance, kernelRoot, warnings, paths: () => paths }
}
async function diskState(owned) {
  return JSON.parse(await readFile(join(owned.kernelRoot, 'state.json'), 'utf8'))
}
async function version(path) {
  return (await runKernelCommand(path, ['--version'], { timeoutMs: 30_000 })).stdout.trim()
}
async function ready(name) {
  const owned = await service(name)
  assert.equal(await owned.instance.prepare(), true)
  assert.equal(owned.instance.getStatus().source, 'managed')
  return owned
}

try {
  await test('user prepares a complete managed directory engine offline and reuses it at cold start', async () => {
    // Given the official directory package with network unavailable.
    const first = await service('fresh', {
      fetch: () => {
        throw new Error('offline')
      }
    })
    // When first preparation and a fresh service cold start run.
    assert.equal(await first.instance.prepare(), true)
    assert.equal(first.instance.getStatus().source, 'managed', first.warnings.join('\n'))
    const initial = await diskState(first)
    assert.equal(initial.active.ytDlp.layout, 'directory')
    assert.match(initial.active.ytDlp.sha256, /^[a-f0-9]{64}$/)
    const restarted = await service('fresh', {
      fetch: () => {
        throw new Error('offline')
      }
    })
    assert.equal(await restarted.instance.prepare(), true)
    // Then the same executable/tree/version remains active, with no staging remnants.
    assert.equal(restarted.paths().ytDlpPath, first.paths().ytDlpPath)
    assert.equal(await version(restarted.paths().ytDlpPath), '2026.11.23')
    assert.deepEqual((await readdir(first.kernelRoot)).sort(), ['bundles', 'state.json'])
    return { version: '2026.11.23', layout: initial.active.ytDlp.layout, samePath: true }
  })
  await test('user old single-file state migrates to a same-version directory package offline', async () => {
    // Given a valid legacy schema-2 pointer to the actual one-file binary.
    const owned = await service('migration')
    const previous = join(owned.kernelRoot, 'bundles/legacy/yt-dlp')
    await mkdir(dirname(previous), { recursive: true })
    await copyFile(join(root, 'assets/yt-dlp_macos'), previous)
    await chmod(previous, 0o755)
    const contents = await readFile(previous)
    await writeFile(
      join(owned.kernelRoot, 'state.json'),
      JSON.stringify({
        schemaVersion: 2,
        failureCount: 0,
        nextCheckAt: 0,
        previous: null,
        active: {
          id: 'legacy',
          ytDlp: {
            relativePath: relative(owned.kernelRoot, previous),
            sha256: createHash('sha256').update(contents).digest('hex'),
            size: contents.length,
            version: '2026.11.23'
          }
        }
      })
    )
    // When the current same-version directory package is prepared.
    assert.equal(await owned.instance.prepare(), true)
    const saved = await diskState(owned)
    // Then equal version does not prevent layout migration.
    assert.equal(saved.active.ytDlp.layout, 'directory')
    assert.notEqual(saved.active.id, 'legacy')
    assert.equal(await version(owned.paths().ytDlpPath), '2026.11.23')
    return { oldVersion: '2026.11.23', newVersion: saved.active.ytDlp.version, migrated: true }
  })
  await test('user falls back to a complete bundled directory when managed storage is unusable', async () => {
    // Given a regular file where the managed root directory is required.
    const owned = await service('unwritable')
    await writeFile(owned.kernelRoot, 'not-a-directory')
    // When local preparation fails without network.
    assert.equal(await owned.instance.prepare(), true)
    // Then packaged fallback remains runnable.
    assert.equal(owned.instance.getStatus().source, 'bundled')
    assert.equal(await version(owned.paths().ytDlpPath), '2026.11.23')
    return owned.instance.getStatus()
  })
  for (const mode of [
    'bad-checksum',
    'missing-runtime',
    'traversal',
    'offline',
    'truncated',
    'version-mismatch'
  ]) {
    await test(`user keeps the working engine after ${mode} update rejection`, async () => {
      // Given an active directory engine and the named release-protocol failure.
      const owned = await ready(`failure-${mode}`)
      const previous = await diskState(owned)
      const path = owned.paths().ytDlpPath
      state.mode = mode
      // When the public update operation encounters that failure.
      await owned.instance.checkForUpdates()
      owned.instance.stop()
      // Then pointer, runtime tree and version remain usable; retry is persisted.
      const saved = await diskState(owned)
      assert.equal(saved.active.id, previous.active.id)
      assert.equal(saved.failureCount, 1)
      assert.equal(owned.instance.getStatus().state, 'retry-scheduled')
      assert.equal(await version(path), '2026.11.23')
      assert.equal(saved.active.ytDlp.sha256, previous.active.ytDlp.sha256)
      assert.equal(
        (await readdir(owned.kernelRoot)).some((name) => name.startsWith('.staging-')),
        false
      )
      return {
        mode,
        state: owned.instance.getStatus().state,
        activeUnchanged: true,
        warnings: owned.warnings
      }
    })
  }
  await test('user successful update activates a checksum-verified newer official tree and retains old children resources', async () => {
    // Given the official 2026.11.23 tree and checksum-verified official 2026.12.12 archive.
    const owned = await ready('success')
    const previousPath = owned.paths().ytDlpPath
    const previous = await diskState(owned)
    state.mode = 'valid'
    // When an archive update succeeds.
    await owned.instance.checkForUpdates()
    const saved = await diskState(owned)
    // Then only the new tree is selected and the old tree remains executable for in-flight children.
    assert.equal(saved.active.ytDlp.version, '2026.12.12')
    assert.equal(saved.active.ytDlp.layout, 'directory')
    assert.equal(saved.previous.id, previous.active.id)
    assert.equal(await version(owned.paths().ytDlpPath), '2026.12.12')
    assert.equal(await version(previousPath), '2026.11.23')
    assert.notEqual(saved.active.ytDlp.sha256, previous.active.ytDlp.sha256)
    await owned.instance.checkForUpdates()
    assert.equal((await diskState(owned)).active.id, saved.active.id)
    assert.equal(await owned.instance.prepare(), true)
    assert.equal((await diskState(owned)).previous.id, previous.active.id)
    assert.equal(await version(previousPath), '2026.11.23')
    owned.instance.stop()
    return { previous: '2026.11.23', active: '2026.12.12', oldTreeRetained: true }
  })
  await test('user failed activation rolls back the persisted pointer and keeps the prior engine runnable', async () => {
    // Given a working tree and an activation boundary that rejects its next switch.
    let failActivation = false
    let active
    const owned = await service('activation-rollback', {
      activate: (paths) => {
        if (failActivation) {
          failActivation = false
          throw new Error('fixture activation denied')
        }
        active = paths
      }
    })
    assert.equal(await owned.instance.prepare(), true)
    const before = await diskState(owned)
    failActivation = true
    state.mode = 'valid'
    // When the candidate cannot be activated after pointer persistence.
    await owned.instance.checkForUpdates()
    owned.instance.stop()
    // Then both disk and current activation retain the prior engine.
    assert.equal((await diskState(owned)).active.id, before.active.id)
    assert.equal(await version(active.ytDlpPath), '2026.11.23')
    assert.equal(owned.instance.getStatus().state, 'retry-scheduled')
    return { version: '2026.11.23', activePointerRolledBack: true }
  })
  for (const damage of ['missing runtime', 'same-size change']) {
    await test(`user cold launch recovers the previous tree after ${damage}`, async () => {
      // Given a successful update with a retained previous bundle.
      const owned = await ready(`cold-rollback-${damage}`)
      state.mode = 'valid'
      await owned.instance.checkForUpdates()
      owned.instance.stop()
      if (damage === 'missing runtime') {
        await rm(join(dirname(owned.paths().ytDlpPath), '_internal'), { recursive: true })
      } else {
        const resource = join(dirname(owned.paths().ytDlpPath), '_internal/base_library.zip')
        const data = await readFile(resource)
        data[0] = (data[0] + 1) % 256
        await writeFile(resource, data)
      }
      // When a new service starts against the damaged current tree.
      const restarted = await service(`cold-rollback-${damage}`)
      assert.equal(await restarted.instance.prepare(), true)
      // Then the previous tree is recovered and orphaned artifacts are cleaned.
      assert.equal(restarted.instance.getStatus().ytDlpVersion, '2026.11.23')
      assert.equal(await version(restarted.paths().ytDlpPath), '2026.11.23')
      assert.equal((await diskState(restarted)).previous, null)
      assert.equal((await readdir(join(restarted.kernelRoot, 'bundles'))).length, 1)
      return { recoveredVersion: '2026.11.23', bundles: 1 }
    })
  }
  await test('user cancellation aborts an owned update request without losing the current engine', async () => {
    // Given a working tree and a release server holding an archive request open.
    const owned = await ready('cancellation')
    const before = await diskState(owned)
    state.mode = 'hold'
    let requested
    const waiting = new Promise((resolve) => {
      requested = resolve
    })
    state.requested = requested
    const updating = owned.instance.checkForUpdates()
    await waiting
    // When the owning service stops.
    owned.instance.stop()
    await updating
    // Then the owned request is aborted and no incomplete candidate is active.
    assert.equal((await diskState(owned)).active.id, before.active.id)
    assert.equal(
      (await readdir(owned.kernelRoot)).some((name) => name.startsWith('.staging-')),
      false
    )
    assert.equal(await version(owned.paths().ytDlpPath), '2026.11.23')
    state.requested = null
    return { cancelled: true, currentVersion: '2026.11.23' }
  })
  await test('user probe timeout and cancellation remain finite with real child processes', async () => {
    // Given an owned Node process that would otherwise wait indefinitely.
    const args = ['-e', 'setInterval(() => {}, 1000)']
    // When timeout or cancellation is applied through the production command runner.
    await assert.rejects(
      runKernelCommand(process.execPath, args, { timeoutMs: 50 }),
      /timed out after 50ms/
    )
    await assert.rejects(
      runKernelCommand(process.execPath, args, {
        timeoutMs: 1000,
        signal: AbortSignal.timeout(50)
      }),
      /aborted/
    )
    // Then both reject through their finite lifecycle controls.
    return { timeout: '50ms', abort: '50ms' }
  })
  await test('user receives an unavailable diagnostic when packaged files and runtimes are missing', async () => {
    // Given missing local files and no usable EJS runtime.
    const owned = await service('unavailable', {
      bundledYtDlpPath: join(profile, 'absent-engine'),
      electronNodePath: join(profile, 'absent-node'),
      logger: undefined
    })
    owned.instance.startBackgroundUpdates()
    // When preparation and update are requested.
    assert.equal(await owned.instance.prepare(), false)
    await owned.instance.checkForUpdates()
    owned.instance.stop()
    await owned.instance.checkForUpdates()
    // Then failure is explicit and no managed engine is falsely reported ready.
    const status = owned.instance.getStatus()
    assert.equal(status.ready, false)
    assert.equal(status.state, 'unavailable')
    assert.match(status.error, /Managed preparation failed:/)
    return { state: status.state, ready: status.ready }
  })
  await test('user can use the locked QuickJS fallback when the primary Node runtime is unavailable', async () => {
    // Given unwritable managed storage, a complete package, and real checksum-locked QuickJS.
    const owned = await service('quickjs-fallback', {
      electronNodePath: join(profile, 'absent-node'),
      bundledQuickJsPath: join(root, 'assets/qjs-darwin-arm64')
    })
    await writeFile(owned.kernelRoot, 'not-a-directory')
    // When bundled fallback probes both runtimes.
    assert.equal(await owned.instance.prepare(), true)
    // Then the verified QuickJS path is retained and primary Node is omitted.
    assert.equal(owned.paths().primaryNodePath, null)
    assert.equal(owned.paths().fallbackQuickJsPath, join(root, 'assets/qjs-darwin-arm64'))
    assert.equal(owned.instance.getStatus().source, 'bundled')
    return { node: null, quickJs: '0.18.0', source: 'bundled' }
  })
  await test('user file-layout compatibility preserves bounded self-update on other platform adapters', async () => {
    // Given a real owned CLI protocol process; --version and update output shapes match observed official contracts.
    // This is adapter/filesystem coverage, not native Linux/Windows packaging or extractor validation.
    const executable = join(profile, 'protocol-engine.cjs')
    await writeFile(
      executable,
      `#!${process.execPath}\nconst fs=require('node:fs');const VERSION='2026.01.01';if(process.argv.includes('--version')){process.stdout.write(VERSION+'\\n')}else if(process.argv.includes('--update-to')){fs.writeFileSync(__filename,fs.readFileSync(__filename,'utf8').replace("VERSION='2026.01.01'","VERSION='2026.02.01'"));process.stdout.write('Updated yt-dlp\\n')}else{process.exitCode=2}\n`,
      { mode: 0o755 }
    )
    const owned = await service('file-compatibility', {
      platform: 'linux',
      bundledYtDlpPath: executable,
      now: () => 1_000_000,
      random: () => 0
    })
    // When the existing file-only preparation and updater operate through real child processes.
    assert.equal(await owned.instance.prepare(), true)
    const oldPath = owned.paths().ytDlpPath
    assert.equal(await version(oldPath), '2026.01.01')
    owned.instance.startBackgroundUpdates()
    await owned.instance.checkForUpdates()
    owned.instance.stop()
    // Then version changes atomically and file-layout state remains backward compatible.
    const saved = await diskState(owned)
    assert.equal(saved.active.ytDlp.version, '2026.02.01')
    assert.equal(saved.active.ytDlp.layout, undefined)
    assert.equal(await version(owned.paths().ytDlpPath), '2026.02.01')
    assert.equal(await version(oldPath), '2026.01.01')
    return {
      source: 'CLI protocol fixture',
      from: '2026.01.01',
      to: '2026.02.01',
      nativePlatformTest: false
    }
  })
} finally {
  for (const instance of ownedServices) {
    instance.stop()
  }
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
