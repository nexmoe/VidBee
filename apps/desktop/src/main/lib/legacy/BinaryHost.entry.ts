import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { scopedLoggers } from '../../utils/logger'
import { BinaryRuntime } from '../DesktopBinaries.service'
/** Supplies qualified synchronous primitives only, with no binary lookup or caching policy. */
export const binaryHost = (overrides: Partial<typeof BinaryRuntime.Service> = {}) =>
  Layer.succeed(BinaryRuntime, {
    resources: {
      cwd: () => process.cwd(),
      resourcesPath: () => process.resourcesPath,
      exists: (file) => fs.existsSync(file),
      join: (...parts) => path.join(...parts)
    },
    platform: () => process.platform,
    osPlatform: () => os.platform(),
    env: (key) => process.env[key],
    exists: (file) => fs.existsSync(file),
    access: (file) => fs.accessSync(file, fs.constants.X_OK),
    chmod: (file) => fs.chmodSync(file, 0o755),
    lookup: (command) =>
      execFileSync(command, ['gallery-dl'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(),
    newWrapper: () => {
      throw new Error('yt-dlp wrapper primitive is not supplied')
    },
    cookieArgs: () => null,
    galleryArgs: () => Effect.succeed([]),
    moduleSources: (directory) => JSON.stringify([directory, null]),
    sourceMetadataPostprocessors: (hook) =>
      JSON.stringify([
        { name: 'python', event: 'after', function: hook },
        { name: 'python', event: 'skip', function: hook.replace(/:tag$/, ':inspect_saved') }
      ]),
    info: (message, ...args) => scopedLoggers.engine.info(message, ...args),
    warn: (message, ...args) => scopedLoggers.engine.warn(message, ...args),
    turn: Effect.callback<void>((resume) => {
      queueMicrotask(() => resume(Effect.void))
    }),
    ...overrides
  })
