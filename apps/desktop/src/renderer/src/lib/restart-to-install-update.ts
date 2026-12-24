import { ipcServices } from '@renderer/lib/ipc'
import i18n from 'i18next'
import { toast } from 'sonner'

/** Keep every update restart control's recovery message and IPC error handling consistent. */
export const restartToInstallUpdate = async (): Promise<void> => {
  try {
    const result = await ipcServices.update.quitAndInstall()
    if (!result.success && result.reason === 'appimage-unavailable') {
      toast.error(i18n.t('about.notifications.appImageUnavailable'))
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : i18n.t('about.notifications.unknownErrorFallback')
    toast.error(i18n.t('about.notifications.updateInstallError', { error: message }))
  }
}
