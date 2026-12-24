import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { app } from 'electron'
import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import { prepareAppQuit } from '../../lib/app-quit'
import { canUseAppAutoUpdater, isMicrosoftStore } from '../../lib/app-update-policy'

type UpdateInstallResult =
  | { success: true }
  | {
      success: false
      reason: 'appimage-unavailable' | 'already-installing' | 'disabled' | 'updater-error'
    }

const isOriginalAppImageAvailable = (): boolean => {
  const appImage = process.env.APPIMAGE
  if (!(appImage && isAbsolute(appImage)) || appImage.includes('\0')) {
    return false
  }

  try {
    return statSync(appImage).isFile()
  } catch {
    return false
  }
}

const isNewerVersion = (latest: string, current: string): boolean => {
  const toSegments = (version: string) =>
    version.split(/[.-]/).map((segment) => {
      const parsed = Number.parseInt(segment, 10)
      return Number.isNaN(parsed) ? 0 : parsed
    })

  const latestSegments = toSegments(latest)
  const currentSegments = toSegments(current)
  const maxLength = Math.max(latestSegments.length, currentSegments.length)

  for (let index = 0; index < maxLength; index += 1) {
    const latestValue = latestSegments[index] ?? 0
    const currentValue = currentSegments[index] ?? 0

    if (latestValue > currentValue) {
      return true
    }

    if (latestValue < currentValue) {
      return false
    }
  }

  return false
}

class UpdateService extends IpcService {
  static readonly groupName = 'update'

  private installInProgress = false

  @IpcMethod()
  async checkForUpdates(
    _context: IpcContext
  ): Promise<{ available: boolean; version?: string; error?: string }> {
    if (!canUseAppAutoUpdater) {
      return {
        available: false,
        version: app.getVersion()
      }
    }

    try {
      const { autoUpdater } = await import('electron-updater')
      const currentVersion = app.getVersion()
      const result = await autoUpdater.checkForUpdates()
      const latestVersion = result?.updateInfo?.version

      if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
        return {
          available: true,
          version: latestVersion
        }
      }

      return {
        available: false,
        version: latestVersion ?? currentVersion
      }
    } catch (error) {
      return {
        available: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  @IpcMethod()
  async downloadUpdate(_context: IpcContext): Promise<{ success: boolean; error?: string }> {
    if (!canUseAppAutoUpdater) {
      return {
        success: false,
        error: 'App auto-updates are disabled for this distribution'
      }
    }

    try {
      const { autoUpdater } = await import('electron-updater')
      await autoUpdater.downloadUpdate()
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  }

  /** Reject unavailable AppImages before shutdown; let the updater own installation and restart. */
  @IpcMethod()
  async quitAndInstall(_context: IpcContext): Promise<UpdateInstallResult> {
    if (!canUseAppAutoUpdater) {
      return { success: false, reason: 'disabled' }
    }
    if (this.installInProgress) {
      return { success: false, reason: 'already-installing' }
    }

    this.installInProgress = true
    let delegated = false
    try {
      const { autoUpdater, AppImageUpdater } = await import('electron-updater')
      if (
        process.platform === 'linux' &&
        autoUpdater instanceof AppImageUpdater &&
        !isOriginalAppImageAvailable()
      ) {
        return { success: false, reason: 'appimage-unavailable' }
      }

      await prepareAppQuit()
      let failed = false
      const onError = () => {
        failed = true
      }
      autoUpdater.once('error', onError)
      try {
        autoUpdater.quitAndInstall()
        delegated = !failed
      } finally {
        autoUpdater.removeListener('error', onError)
      }
      return failed ? { success: false, reason: 'updater-error' } : { success: true }
    } finally {
      if (!delegated) {
        this.installInProgress = false
      }
    }
  }

  @IpcMethod()
  getCurrentVersion(_context: IpcContext): string {
    return app.getVersion()
  }

  /** Identify installations whose application updates are managed by Microsoft Store. */
  @IpcMethod()
  isStoreManaged(_context: IpcContext): boolean {
    return isMicrosoftStore
  }

  @IpcMethod()
  isAutoUpdateEnabled(_context: IpcContext): boolean {
    return canUseAppAutoUpdater
  }
}

export { UpdateService }
