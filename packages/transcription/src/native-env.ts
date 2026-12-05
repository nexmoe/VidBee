import { delimiter } from 'node:path'
import { resolveWorkerExecPath } from './runtime'
import {
  resolveSherpaLibraryDir,
  type SherpaLibraryOptions,
  sherpaNativePackageName
} from './sherpa-native'

export { resolveSherpaLibraryDir, resolveWorkerExecPath, sherpaNativePackageName }

const LIBRARY_PATH_VARIABLE: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'DYLD_LIBRARY_PATH',
  linux: 'LD_LIBRARY_PATH',
  win32: 'PATH'
}

/** Prepare the native library search path before the worker process starts. */
export function sherpaWorkerEnv(
  extra?: NodeJS.ProcessEnv,
  opts?: SherpaLibraryOptions & { electronAsNode?: boolean }
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extra
  }
  if (opts?.electronAsNode !== false) {
    env.ELECTRON_RUN_AS_NODE = '1'
  }
  const libDir = resolveSherpaLibraryDir({
    ...opts,
    nativeDir: opts?.nativeDir ?? extra?.VIDBEE_SHERPA_NATIVE_DIR
  })
  if (!libDir) {
    return env
  }
  env.VIDBEE_SHERPA_NATIVE_DIR = libDir
  const variable = LIBRARY_PATH_VARIABLE[process.platform]
  if (variable) {
    const key =
      process.platform === 'win32'
        ? (Object.keys(env).find((entry) => entry.toUpperCase() === 'PATH') ?? variable)
        : variable
    env[key] = [libDir, env[key]].filter(Boolean).join(delimiter)
  }
  return env
}
