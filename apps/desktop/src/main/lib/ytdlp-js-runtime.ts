import { existsSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import type { KernelCommandOptions, KernelCommandRunner } from './ytdlp-kernel-service'

const NODE_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/
const QUICKJS_VERSION = /^QuickJS(-ng)?\s+version\s+(\S+)/m
const SEMVER = /^(\d+)\.(\d+)\.\d+$/
const DATE_VERSION = /^\d{4}-\d{2}-\d{2}$/
const PROBE_TIMEOUT_MS = 8000

export interface YtDlpJsRuntimePaths {
  primaryNodePath: string | null
  fallbackQuickJsPath: string | null
}

/** Prefer the macOS Helper to keep Node-mode subprocesses out of the Dock. */
export function resolveElectronNodePath(
  execPath = process.execPath,
  platform = process.platform
): string {
  if (platform === 'darwin') {
    const helper = `${basename(execPath)} Helper`
    const helperPath = resolve(
      dirname(execPath),
      '../Frameworks',
      `${helper}.app`,
      'Contents/MacOS',
      helper
    )
    if (existsSync(helperPath)) {
      return helperPath
    }
  }
  return execPath
}

/** Return the version of a QuickJS implementation supported for EJS. */
export function parseQuickJsVersion(output: string): string | null {
  const banner = QUICKJS_VERSION.exec(output)
  const version = banner?.[2]
  if (!version) {
    return null
  }
  if (banner[1]) {
    const parts = SEMVER.exec(version)
    return parts && (Number(parts[1]) > 0 || Number(parts[2]) >= 12) ? version : null
  }
  return DATE_VERSION.test(version) && version >= '2025-04-26' ? version : null
}

/** Verify that Electron can execute the same Node permission command as yt-dlp's EJS provider. */
export async function probeElectronAsNode(
  executable: string,
  runCommand: KernelCommandRunner,
  signal?: AbortSignal
): Promise<string> {
  const options: KernelCommandOptions = {
    env: { ELECTRON_RUN_AS_NODE: '1' },
    signal,
    timeoutMs: PROBE_TIMEOUT_MS
  }
  const { stdout } = await runCommand(executable, ['--version'], options)
  const version = stdout.trim()
  const parts = NODE_VERSION.exec(version)
  const major = Number(parts?.[1])
  const minor = Number(parts?.[2])
  if (!parts || major < 22) {
    throw new Error(
      `Electron-as-Node requires Node 22 or newer (received ${version || 'no version'})`
    )
  }
  const permissionArgs =
    major === 22 || (major === 23 && minor < 5)
      ? ['--experimental-permission', '--no-warnings=ExperimentalWarning']
      : ['--permission']
  const result = await runCommand(executable, [...permissionArgs, '-'], {
    ...options,
    stdin: "process.stdout.write('ok')"
  })
  if (result.stderr.trim() || result.stdout.trim() !== 'ok') {
    const details = result.stderr.trim() || result.stdout.trim() || 'no output'
    throw new Error(`Electron-as-Node permission probe failed: ${details.replaceAll(/\s+/g, ' ')}`)
  }
  return version.slice(1)
}

/** Probe QuickJS help, which may report its version before exiting with code 1. */
export async function probeQuickJs(
  executable: string,
  runCommand: KernelCommandRunner,
  signal?: AbortSignal
): Promise<string> {
  const result = await runCommand(executable, ['--help'], {
    allowedExitCode: 1,
    signal,
    timeoutMs: PROBE_TIMEOUT_MS
  })
  const version = parseQuickJsVersion(`${result.stdout}\n${result.stderr}`)
  if (!version) {
    throw new Error('Expected QuickJS-ng 0.12.0 or newer, or QuickJS 2025-04-26 or newer')
  }
  return version
}

/** Pair the selected CLI arguments with whether their Node executable is Electron. */
export function buildYtDlpJsRuntimeArgs({
  primaryNodePath,
  fallbackQuickJsPath,
  env = process.env
}: YtDlpJsRuntimePaths & { env?: NodeJS.ProcessEnv }): {
  args: string[]
  useElectronAsNode: boolean
} {
  const override = (env.YTDLP_JS_RUNTIME || 'node').trim()
  if (!override || override === 'none') {
    return { args: [], useElectronAsNode: false }
  }

  const overridePath = env.YTDLP_JS_RUNTIME_PATH?.trim()
  if (overridePath && existsSync(overridePath)) {
    return {
      args: ['--js-runtimes', `${override}:${overridePath}`],
      useElectronAsNode: override === 'node' && resolve(overridePath) === primaryNodePath
    }
  }
  if (override !== 'node') {
    return {
      args: [
        '--js-runtimes',
        override === 'quickjs' && fallbackQuickJsPath ? `quickjs:${fallbackQuickJsPath}` : override
      ],
      useElectronAsNode: false
    }
  }

  const args: string[] = []
  if (primaryNodePath) {
    args.push('--js-runtimes', `node:${primaryNodePath}`)
  }
  if (fallbackQuickJsPath) {
    args.push('--js-runtimes', `quickjs:${fallbackQuickJsPath}`)
  }
  return { args, useElectronAsNode: Boolean(primaryNodePath) }
}

/** Scope Electron's Node mode to the yt-dlp child and its runtime subprocesses. */
export function buildYtDlpSpawnEnv({
  useElectronAsNode,
  baseEnv = process.env
}: {
  useElectronAsNode: boolean
  baseEnv?: NodeJS.ProcessEnv
}): NodeJS.ProcessEnv {
  if (useElectronAsNode) {
    return { ...baseEnv, ELECTRON_RUN_AS_NODE: '1' }
  }
  const { ELECTRON_RUN_AS_NODE: _runAsNode, ...env } = baseEnv
  return env
}
