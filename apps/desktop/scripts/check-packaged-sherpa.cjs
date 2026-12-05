#!/usr/bin/env node
'use strict'

const { execFile } = require('node:child_process')
const { once } = require('node:events')
const { createReadStream } = require('node:fs')
const { mkdtemp, rm, stat } = require('node:fs/promises')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pipeline } = require('node:stream/promises')
const { parseArgs, promisify } = require('node:util')
const { extractFile, listPackage } = require('@electron/asar')
const { packagedProbeEnv } = require('./packaged-probe-env.cjs')
const { DEFAULT_DIST_ROOT, getPackagedTargets } = require('./packaged-targets.cjs')
const { assertPackagedSherpa } = require('./sherpa-natives.cjs')

const runElectron = promisify(execFile)
const GLOBAL_REGISTRY = 'https://registry.npmjs.org'
const WRAPPER_MANIFEST = join('node_modules', 'sherpa-onnx-node', 'package.json')
const WORKER = join('out', 'main', 'transcription-worker.js')
const MAIN_CHUNK = /^out\/main\/[^/]+\.js$/
const ASAR_PREFIX = /^\//
const LINE_ENDING = /\r?\n/

/** Convert an ASAR entry path to platform-native separators required by @electron/asar extractFile. */
function toAsarEntryPath(entryPath) {
  return join(...entryPath.replaceAll('\\', '/').replace(ASAR_PREFIX, '').split('/'))
}
const PLATFORM_ALIASES = new Map([
  ['macos', 'macos'],
  ['mac', 'macos'],
  ['darwin', 'macos'],
  ['windows', 'windows'],
  ['win', 'windows'],
  ['win32', 'windows'],
  ['linux', 'linux']
])

/** Locate the actual built chunks without depending on electron-vite's hashes. */
function findRuntimeChunks(archive) {
  let runtime
  let workerEnv
  for (const entry of listPackage(archive)) {
    const normalized = entry.replaceAll('\\', '/').replace(ASAR_PREFIX, '')
    if (!MAIN_CHUNK.test(normalized)) {
      continue
    }
    const archivePath = toAsarEntryPath(normalized)
    const source = extractFile(archive, archivePath).toString()
    if (source.includes('sherpa-onnx-node/addon.js') && source.includes('ensureSherpaNative(')) {
      runtime = join(archive, archivePath)
    }
    if (
      source.includes('function sherpaWorkerEnv(') &&
      source.includes('VIDBEE_SHERPA_NATIVE_DIR')
    ) {
      workerEnv = join(archive, archivePath)
    }
    if (runtime && workerEnv) {
      return { runtime, workerEnv }
    }
  }
  throw new Error(`Missing Sherpa runtime or worker environment chunk in ${archive}`)
}

/** Serve only the pinned package URL and verify that the second preparation reuses the cache. */
async function withTarballRegistry(tarball, packagePath, smoke) {
  if (!tarball) {
    return smoke(GLOBAL_REGISTRY)
  }
  const { size } = await stat(tarball)
  let requests = 0
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== packagePath) {
      response.writeHead(404).end()
      return
    }
    requests += 1
    response.writeHead(200, { 'content-length': size })
    pipeline(createReadStream(tarball), response).catch((error) => response.destroy(error))
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const result = await smoke(`http://127.0.0.1:${server.address().port}`)
    if (requests !== 1) {
      throw new Error(`Expected one Sherpa tarball request, received ${requests}`)
    }
    return result
  } finally {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
}

/** Load the actual addon in a fresh process with the worker's native library search path. */
function loadAddon() {
  const { loadSherpaAddon } = require(process.argv[1])
  const addon = loadSherpaAddon()
  process.stdout.write(
    JSON.stringify({
      version: addon.version,
      recognizer: typeof addon.OfflineRecognizer,
      tts: typeof addon.OfflineTts
    })
  )
}

/** Run inside packaged Electron-as-Node so ASAR paths resolve as they do in the app. */
async function prepareAndProbe() {
  const assert = require('node:assert/strict')
  const { execFileSync } = require('node:child_process')
  const [runtime, workerEnv, worker, modelsDir, version, load] = process.argv.slice(1)
  const { ModelManager } = require(runtime)
  const { sherpaWorkerEnv } = require(workerEnv)
  const manager = new ModelManager({ modelsDir })
  const nativeDir = await manager.ensureSherpaNative()
  const cached = await new ModelManager({ modelsDir }).ensureSherpaNative({
    /** Cache hits must finish before any download progress is emitted. */
    onProgress() {
      throw new Error('Sherpa native cache miss on second preparation')
    }
  })
  assert.equal(cached, nativeDir)

  const options = {
    encoding: 'utf8',
    env: sherpaWorkerEnv(undefined, { modelsDir, nativeDir }),
    killSignal: 'SIGKILL',
    timeout: 20_000,
    windowsHide: true
  }
  const probe = execFileSync(process.execPath, [worker], {
    ...options,
    input: `${JSON.stringify({ type: 'probe', modelsDir })}\n`
  })
  assert.ok(
    probe.includes('"type":"probe-ok"'),
    `Packaged transcription worker failed: ${probe.trim()}`
  )
  const loaded = execFileSync(process.execPath, ['-e', load, '--', runtime], options)
  assert.deepEqual(JSON.parse(loaded), { version, recognizer: 'function', tts: 'function' })
  process.stdout.write(loaded)
}

/** Exercise the published native cache, transcription worker, and addon without opening Electron UI. */
async function assertPackagedSherpaRuntime(target, tarball) {
  const archive = join(target.resources, 'app.asar')
  const { version } = JSON.parse(extractFile(archive, WRAPPER_MANIFEST).toString())
  const { runtime, workerEnv } = findRuntimeChunks(archive)
  const worker = join(archive, WORKER)
  const directory = await mkdtemp(join(tmpdir(), 'vidbee-packaged-sherpa-'))
  const os = target.electronPlatform === 'win32' ? 'win' : target.electronPlatform
  const packageName = `sherpa-onnx-${os}-${target.arch}`
  const packagePath = `/${packageName}/-/${packageName}-${version}.tgz`
  try {
    return await withTarballRegistry(tarball, packagePath, async (registry) => {
      const modelsDir = join(directory, 'models')
      const { stdout } = await runElectron(
        target.electron,
        [
          '-e',
          `(${prepareAndProbe.toString()})().catch((error) => { process.stderr.write(String(error) + '\\n'); process.exitCode = 1 })`,
          '--',
          runtime,
          workerEnv,
          worker,
          modelsDir,
          version,
          `(${loadAddon.toString()})()`
        ],
        {
          cwd: directory,
          encoding: 'utf8',
          env: {
            ...packagedProbeEnv(directory),
            ELECTRON_RUN_AS_NODE: '1',
            VIDBEE_SHERPA_IGNORE_BUNDLED: '1',
            VIDBEE_SHERPA_NATIVE_DIR: '',
            VIDBEE_SHERPA_NATIVE_REGISTRY: registry,
            VIDBEE_TRANSCRIPTION_BACKEND: 'sherpa'
          },
          killSignal: 'SIGKILL',
          timeout: 180_000,
          windowsHide: true
        }
      )
      return JSON.parse(stdout)
    })
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}

/** Parse the existing platform argument and options for isolated or static-only builds. */
function parseSherpaArgs(args) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      arch: { type: 'string' },
      dist: { type: 'string' },
      'static-only': { type: 'boolean', default: false },
      tarball: { type: 'string' }
    }
  })
  const platform = PLATFORM_ALIASES.get(positionals[0])
  if (positionals.length !== 1 || !platform) {
    throw new Error(
      'Usage: node check-packaged-sherpa.cjs macos|windows|linux [--dist path] [--arch x64|arm64] [--static-only] [--tarball path]'
    )
  }
  const dist = values.dist ?? DEFAULT_DIST_ROOT
  const tarball = values.tarball ?? process.env.VIDBEE_TEST_SHERPA_TARBALL
  return {
    targets: getPackagedTargets(dist, platform, values.arch),
    staticOnly: values['static-only'],
    tarball: tarball ? resolve(tarball) : undefined
  }
}

/** Check all archive layouts and run one native smoke test for a host-matching package. */
async function main() {
  const { targets, staticOnly, tarball } = parseSherpaArgs(process.argv.slice(2))
  for (const target of targets) {
    assertPackagedSherpa(target.resources)
    process.stdout.write(`${target.directory}: Sherpa wrapper present, native runtime excluded\n`)
  }
  for (const target of targets) {
    if (
      !staticOnly &&
      target.arch === process.arch &&
      target.electronPlatform === process.platform
    ) {
      const { version } = await assertPackagedSherpaRuntime(target, tarball)
      process.stdout.write(
        `${target.directory}: Sherpa ${version} downloaded, cache reused, worker probe-ok, OfflineRecognizer and OfflineTts loaded\n`
      )
    }
  }
}

module.exports = { assertPackagedSherpaRuntime, findRuntimeChunks, toAsarEntryPath }

if (require.main === module) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message.split(LINE_ENDING).join(' ')}\n`)
    process.exitCode = 1
  })
}
