import { ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import type { CookieSetupFailureKind } from '@vidbee/downloader-core/cookie-setup'
import { toast } from 'sonner'

const COOKIE_FAILURE_KEYS: Record<CookieSetupFailureKind, string> = {
  'macos-files-permission': 'download.cookiesSetupMacFiles',
  'browser-locked': 'download.cookiesSetupLocked',
  'browser-decrypt': 'download.cookiesSetupDecrypt',
  'file-invalid': 'download.cookiesSetupFileInvalid',
  'linux-keyring': 'download.cookiesSetupKeyring',
  stale: 'download.cookiesSetupStale',
  needed: 'download.cookiesSetupNeeded'
}

/**
 * Translate a classified cookie failure into user-facing setup copy.
 */
export function getCookieFailureCopy(
  kind: CookieSetupFailureKind,
  t: (key: string) => string
): string {
  return t(COOKIE_FAILURE_KEYS[kind] ?? 'download.cookiesSetupNeeded')
}

/**
 * Open macOS Privacy → Files & Folders settings and toast on failure.
 */
export async function openMacFilesAndFoldersSettings(
  t: (key: string) => string,
  source: string
): Promise<void> {
  try {
    const opened = await ipcServices.fs.openMacFilesAndFoldersSettings()
    if (!opened) {
      toast.error(t('settings.openLinkError'))
    }
  } catch (error) {
    logger.error(`[${source}] Failed to open Files & Folders settings:`, error)
    toast.error(t('settings.openLinkError'))
  }
}
