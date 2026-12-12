#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { log } from '@vidbee/logger/script'
import { expandGithubMirrors } from './github-mirrors.js'

const lock = JSON.parse(await readFile(new URL('./quickjs-runtime-lock.json', import.meta.url)))
const runtimeDir = fileURLToPath(new URL('../resources/quickjs/', import.meta.url))
const versionPattern = /^QuickJS-ng version (\S+)/m

/** Check the locked version, accounting for qjs returning 1 for help. */
function hasLockedVersion(executable) {
  const result = spawnSync(executable, ['--help'], {
    encoding: 'utf8',
    timeout: 8000,
    windowsHide: true
  })
  return (
    !result.error &&
    (result.status === 0 || result.status === 1) &&
    versionPattern.exec(`${result.stdout}\n${result.stderr}`)?.[1] === lock.version
  )
}

/** Check a local macOS binary for both release architectures. */
function isUniversal(executable) {
  return (
    spawnSync('lipo', [executable, '-verify_arch', 'arm64', 'x86_64'], {
      stdio: 'ignore',
      timeout: 8000
    }).status === 0
  )
}

/** Download and authenticate a single release asset before making it executable. */
async function fetchAsset(key, directory) {
  const asset = lock.assets[key]
  if (!asset) {
    throw new Error(`No locked QuickJS-ng asset for ${key}`)
  }
  const output = join(directory, asset.file)
  let lastError
  for (const url of expandGithubMirrors(`${lock.baseUrl}/${asset.file}`)) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (digest !== asset.sha256) {
        throw new Error(`Checksum mismatch for ${asset.file}: ${digest}`)
      }
      await writeFile(output, bytes, { mode: 0o755 })
      return output
    } catch (error) {
      lastError = error
      log.warn(`QuickJS-ng download failed from ${new URL(url).hostname}: ${String(error)}`)
    }
  }
  throw new Error(`Could not download QuickJS-ng asset ${asset.file}`, { cause: lastError })
}

/** Install the locked QuickJS-ng fallback without replacing a usable binary on failure. */
export async function downloadQuickJsRuntime() {
  const { platform, arch } = process
  const universal =
    platform === 'darwin' &&
    [process.env.VIDBEE_MAC_QUICKJS_MODE, process.env.VIDBEE_MAC_FFMPEG_MODE].some(
      (mode) => mode?.trim().toLowerCase() === 'universal'
    )
  const dest = join(runtimeDir, platform === 'win32' ? 'qjs.exe' : 'qjs')
  if (hasLockedVersion(dest) && (!universal || isUniversal(dest))) {
    log.info(`QuickJS-ng ${lock.version} already installed`)
    return
  }

  await mkdir(runtimeDir, { recursive: true })
  const stagingDir = await mkdtemp(join(runtimeDir, '.setup-'))
  try {
    let stagedBinary = await fetchAsset(
      universal ? 'darwin-arm64' : `${platform}-${arch}`,
      stagingDir
    )
    if (universal) {
      const x64 = await fetchAsset('darwin-x64', stagingDir)
      const combined = join(stagingDir, basename(dest))
      execFileSync('lipo', ['-create', stagedBinary, x64, '-output', combined], {
        timeout: 8000
      })
      await chmod(combined, 0o755)
      stagedBinary = combined
    }
    if (!hasLockedVersion(stagedBinary)) {
      throw new Error(`QuickJS-ng executable did not report version ${lock.version}`)
    }
    await rename(stagedBinary, dest)
    log.info(`Installed QuickJS-ng ${lock.version} at ${dest}`)
  } finally {
    await rm(stagingDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await downloadQuickJsRuntime()
  } catch (error) {
    log.error(`QuickJS-ng setup failed: ${String(error)}`)
    process.exitCode = 1
  }
}
