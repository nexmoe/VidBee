#!/usr/bin/env node
'use strict'

const { spawnSync } = require('node:child_process')
const { existsSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const { parseArgs } = require('node:util')
const { packagedProbeEnv } = require('./packaged-probe-env.cjs')
const { DEFAULT_DIST_ROOT, getPackagedTargets } = require('./packaged-targets.cjs')

const NODE_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/
const QUICKJS_VERSION = /^QuickJS-ng version (\S+)/m
const LINE_ENDING = /\r?\n/

/** Run an isolated command with strict exit status and captured diagnostics. */
function run(executable, args, options, allowedExitCode = 0) {
  const result = spawnSync(executable, args, options)
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0 && result.status !== allowedExitCode) {
    throw new Error(
      `${executable} exited with ${result.status ?? result.signal}: ${result.stderr.trim()}`
    )
  }
  return result
}

/** Keep probe configuration, caches, and PyInstaller extraction isolated. */
function withProbeDirectory(probe) {
  const directory = mkdtempSync(join(tmpdir(), 'vidbee-packaged-ytdlp-'))
  try {
    return probe({
      cwd: directory,
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
      env: packagedProbeEnv(directory)
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** Check the real Electron permission command and the bundled QuickJS-ng version. */
function probeRuntimes(electron, quickJs, options) {
  const electronOptions = {
    ...options,
    env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' }
  }
  const nodeVersion = run(electron, ['--version'], electronOptions).stdout.trim()
  const parts = NODE_VERSION.exec(nodeVersion)
  const major = Number(parts?.[1])
  const minor = Number(parts?.[2])
  if (!parts || major < 22) {
    throw new Error(`${electron} must report Node 22 or newer, received ${nodeVersion}`)
  }
  const flags =
    major === 22 || (major === 23 && minor < 5)
      ? ['--experimental-permission', '--no-warnings=ExperimentalWarning']
      : ['--permission']
  const permission = run(electron, [...flags, '-'], {
    ...electronOptions,
    input: "process.stdout.write('ok')"
  })
  if (permission.stdout.trim() !== 'ok' || permission.stderr.trim()) {
    throw new Error(
      `${electron} permission probe failed: ${permission.stderr.trim() || permission.stdout.trim()}`
    )
  }

  const help = run(quickJs, ['--help'], options, 1)
  const quickJsVersion = QUICKJS_VERSION.exec(`${help.stdout}\n${help.stderr}`)?.[1]
  const lock = require('./quickjs-runtime-lock.json')
  if (quickJsVersion !== lock.version) {
    throw new Error(
      `${quickJs} must report QuickJS-ng ${lock.version}, received ${quickJsVersion || 'no version'}`
    )
  }
  const evaluation = run(quickJs, ['-e', "console.log('ok')"], options)
  if (evaluation.stdout.trim() !== 'ok' || evaluation.stderr.trim()) {
    throw new Error(
      `${quickJs} evaluation failed: ${evaluation.stderr.trim() || evaluation.stdout.trim()}`
    )
  }
  return { nodeVersion, quickJsVersion }
}

/** Verify yt-dlp's actual runtime discovery against a local file with network and plugins disabled. */
function probeRuntimeDiscovery(ytDlp, electron, quickJs, versions, options) {
  const media = join(options.cwd, 'video.mp4')
  writeFileSync(media, 'Local input for runtime discovery')
  const url = pathToFileURL(media).href
  const args = [
    '--ignore-config',
    '--no-plugin-dirs',
    '--no-cache-dir',
    '--no-update',
    '--no-js-runtimes',
    '--verbose',
    '--simulate',
    '--enable-file-urls'
  ]
  const nodeArgs = ['--js-runtimes', `node:${electron}`]
  const quickJsArgs = ['--js-runtimes', `quickjs:${quickJs}`]
  const both = run(ytDlp, [...args, ...nodeArgs, ...quickJsArgs, url], {
    ...options,
    env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' }
  })
  const fallback = run(ytDlp, [...args, ...quickJsArgs, url], options)
  const node = `node-${versions.nodeVersion.slice(1)}`
  const quickjs = `quickjs-ng-${versions.quickJsVersion}`
  assertRuntimeDiscovery(both.stderr, `${node}, ${quickjs}`)
  assertRuntimeDiscovery(fallback.stderr, quickjs)
}

/** Require an exact runtime list, including fallback isolation, with native line endings. */
function assertRuntimeDiscovery(stderr, runtimes) {
  const expected = `[debug] JS runtimes: ${runtimes}`
  if (!stderr.split(LINE_ENDING).includes(expected)) {
    throw new Error(`yt-dlp did not report "${expected}": ${stderr.trim()}`)
  }
}

/** True when the current CI host can execute the packaged target natively without emulation. */
function canExecutePackagedTarget(
  target,
  hostPlatform = process.platform,
  hostArch = process.arch
) {
  return target.electronPlatform === hostPlatform && target.arch === hostArch
}

/** Verify final packaged engines and the EJS runtime pair in each release target. */
function checkPackagedYtDlp(distRoot, platform, arch) {
  const targets = getPackagedTargets(distRoot, platform, arch)
  withProbeDirectory((options) => {
    for (const target of targets) {
      const resources = join(target.resources, 'resources')
      const windows = target.electronPlatform === 'win32'
      const mac = target.electronPlatform === 'darwin'
      const engine = join(
        resources,
        windows ? 'yt-dlp.exe' : mac ? 'yt-dlp_macos/yt-dlp_macos' : 'yt-dlp_linux'
      )
      const quickJs = join(resources, 'quickjs', windows ? 'qjs.exe' : 'qjs')
      if (existsSync(join(resources, 'node'))) {
        throw new Error(`Standalone Node unexpectedly shipped in ${target.directory}`)
      }
      if (!existsSync(engine)) {
        throw new Error(`Missing packaged yt-dlp executable: ${engine}`)
      }
      if (!existsSync(quickJs)) {
        throw new Error(`Missing packaged QuickJS executable: ${quickJs}`)
      }
      if (!existsSync(target.electron)) {
        throw new Error(`Missing packaged Electron executable: ${target.electron}`)
      }
      if (mac) {
        if (!existsSync(join(resources, 'yt-dlp_macos', '_internal', 'Python'))) {
          throw new Error('Missing packaged yt-dlp Python runtime')
        }
        for (const engineArch of ['arm64', 'x86_64']) {
          run('lipo', [engine, '-verify_arch', engineArch], options)
        }
        run(
          'codesign',
          [
            '--verify',
            '--strict',
            '--deep',
            join(resources, 'yt-dlp_macos', '_internal', 'Python.framework')
          ],
          options
        )
        const lipoArch = target.arch === 'x64' ? 'x86_64' : target.arch
        for (const executable of [target.electron, engine, quickJs]) {
          run('lipo', [executable, '-verify_arch', lipoArch], options)
        }
      }
      if (!canExecutePackagedTarget(target)) {
        process.stdout.write(
          `${target.directory}: verified packaged binaries for ${target.arch} (skipped cross-arch execution on ${process.platform}/${process.arch})\n`
        )
        continue
      }
      const ytDlpVersion = run(engine, ['--ignore-config', '--version'], options).stdout.trim()
      if (!ytDlpVersion) {
        throw new Error(`${engine} did not report a version`)
      }
      const versions = probeRuntimes(target.electron, quickJs, options)
      probeRuntimeDiscovery(engine, target.electron, quickJs, versions, options)
      const { nodeVersion, quickJsVersion } = versions
      process.stdout.write(
        `${target.directory}: yt-dlp ${ytDlpVersion}, Electron-as-Node ${nodeVersion}, QuickJS-ng ${quickJsVersion} (dual-runtime and QuickJS-only discovery passed)\n`
      )
    }
  })
}

/** Support the existing positional dist root and an optional release platform. */
function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { platform: { type: 'string', default: 'macos' }, arch: { type: 'string' } }
  })
  if (positionals.length > 1 || !['macos', 'windows', 'linux'].includes(values.platform)) {
    throw new Error(
      'Usage: node check-packaged-ytdlp.cjs [distRoot] [--platform macos|windows|linux] [--arch x64|arm64]'
    )
  }
  checkPackagedYtDlp(positionals[0] ?? DEFAULT_DIST_ROOT, values.platform, values.arch)
}

module.exports = {
  assertRuntimeDiscovery,
  canExecutePackagedTarget,
  probeRuntimeDiscovery,
  probeRuntimes,
  withProbeDirectory
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message.split(LINE_ENDING).join(' ')}\n`)
    process.exitCode = 1
  }
}
