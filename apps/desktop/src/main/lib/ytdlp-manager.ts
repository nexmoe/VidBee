import { existsSync } from 'node:fs'
import { resolveYtDlpWrapCtor } from '@vidbee/downloader-core/yt-dlp-wrap'
import YTDlpWrap from 'yt-dlp-wrap-plus'
import { scopedLoggers } from '../utils/logger'
import {
  buildYtDlpJsRuntimeArgs,
  buildYtDlpSpawnEnv,
  type YtDlpJsRuntimePaths
} from './ytdlp-js-runtime'

const YTDlpWrapCtor = resolveYtDlpWrapCtor<typeof YTDlpWrap>(YTDlpWrap)
type YTDlpWrapInstance = InstanceType<typeof YTDlpWrapCtor>

export interface YtDlpActivation extends YtDlpJsRuntimePaths {
  ytDlpPath: string
}

interface YtDlpManagerLogger {
  info: (message: string) => void
  warn: (message: string) => void
}

/**
 * Hold the explicitly activated yt-dlp and JavaScript runtime pair.
 */
export class YtDlpManager {
  private jsRuntimeArgs: string[] = []
  private useElectronAsNode = false
  private readonly logger: YtDlpManagerLogger
  private ytdlpInstance: YTDlpWrapInstance | null = null
  private ytdlpPath: string | null = null

  /**
   * Create a manager with an overridable logger for isolated tests.
   */
  constructor(logger: YtDlpManagerLogger = scopedLoggers.engine) {
    this.logger = logger
  }

  /**
   * Atomically switch future commands to a verified kernel pair.
   */
  activate(paths: YtDlpActivation): void {
    const ytdlpInstance = new YTDlpWrapCtor(paths.ytDlpPath)
    const overridePath = process.env.YTDLP_JS_RUNTIME_PATH?.trim()
    if (
      overridePath &&
      process.env.YTDLP_JS_RUNTIME?.trim() !== 'none' &&
      !existsSync(overridePath)
    ) {
      this.logger.warn(`YTDLP_JS_RUNTIME_PATH does not exist; ignoring it: ${overridePath}`)
    }
    const { args, useElectronAsNode } = buildYtDlpJsRuntimeArgs(paths)
    this.ytdlpPath = paths.ytDlpPath
    this.ytdlpInstance = ytdlpInstance
    // yt-dlp enables Deno by default and gives it precedence over both runtimes.
    this.jsRuntimeArgs = args.length ? ['--no-js-runtimes', ...args] : []
    this.useElectronAsNode = useElectronAsNode
    this.logger.info(
      `yt-dlp kernel activated: yt-dlp=${paths.ytDlpPath} node=${paths.primaryNodePath} quickjs=${paths.fallbackQuickJsPath}`
    )
  }

  /**
   * Return the wrapper bound to the active bundle.
   */
  getInstance(): YTDlpWrapInstance {
    if (!this.ytdlpInstance) {
      throw new Error('yt-dlp kernel is not activated')
    }
    return this.ytdlpInstance
  }

  /**
   * Return the executable path bound to the active bundle.
   */
  getPath(): string {
    if (!this.ytdlpPath) {
      throw new Error('yt-dlp kernel is not activated')
    }
    return this.ytdlpPath
  }

  /**
   * Report whether a verified bundle has been activated.
   */
  isReady(): boolean {
    return Boolean(this.ytdlpPath && this.ytdlpInstance)
  }

  /**
   * Return a defensive copy of the active JavaScript runtime arguments.
   */
  getJsRuntimeArgs(): string[] {
    return [...this.jsRuntimeArgs]
  }

  /** Return the environment for a child using the active JavaScript runtimes. */
  getSpawnEnv(): NodeJS.ProcessEnv {
    return buildYtDlpSpawnEnv({ useElectronAsNode: this.useElectronAsNode })
  }
}

export const ytdlpManager = new YtDlpManager()
