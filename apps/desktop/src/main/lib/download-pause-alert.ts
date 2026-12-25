import { cookieBrowserLabel } from '@vidbee/downloader-core/cookie-setup'
import { failureLine } from '@vidbee/downloader-core/DownloadFailure.model'
import type { GroupPause } from '@vidbee/downloader-core/FailurePause.service'
import { type TranslationDictionary, translationResources } from '@vidbee/i18n'
import { normalizeLanguageCode } from '@vidbee/i18n/languages'
import { resolveDownloadPlatform } from '@vidbee/ui/lib/download-platform'
import { Notification } from 'electron'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { openAppWindow } from './agent-notifications'

const pauseCopy = ({ cause, latest }: GroupPause): { title: string; body: string } => {
  const language = normalizeLanguageCode(settingsManager.get('language'))
  const translation = (translationResources[language] ?? translationResources.en)
    .translation as TranslationDictionary
  const copy = translation.downloadNotice
  const site = resolveDownloadPlatform(latest.input.url).label
  const browser = cookieBrowserLabel(settingsManager.get('browserForCookies')) ?? copy.yourBrowser
  const fill = (text: string): string =>
    text.replaceAll('{{site}}', () => site).replaceAll('{{browser}}', () => browser)
  return {
    title: copy.paused.replaceAll('{{reason}}', () => fill(copy.reason[cause.kind])),
    body:
      cause.kind === 'other'
        ? failureLine(latest.lastError?.rawMessage ?? '')
        : fill(copy.step[cause.kind])
  }
}

/** Tell the user once that a group waits. A notification that cannot be shown never stops the queue. */
export const announceGroupPause = (pause: GroupPause): void => {
  try {
    if (!(settingsManager.get('enableDownloadNotifications') && Notification.isSupported())) {
      return
    }
    const notification = new Notification({ ...pauseCopy(pause), silent: false })
    notification.on('click', () => {
      openAppWindow().catch((error: unknown) => {
        scopedLoggers.download.warn(`Download notification navigation failed: ${String(error)}`)
      })
    })
    notification.on('failed', (_event, error) => {
      scopedLoggers.download.warn(`Download notification failed: ${error}`)
    })
    notification.show()
  } catch (error) {
    scopedLoggers.download.warn(`Download notification failed: ${String(error)}`)
  }
}
