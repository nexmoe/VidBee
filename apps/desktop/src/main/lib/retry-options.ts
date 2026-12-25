import { pausedCauseKey } from '@vidbee/downloader-core/DownloadFailure.model'
import type { Task, TaskInput } from '@vidbee/task-queue-legacy'
import { settingsManager } from '../settings.compatibility'
import { toSharedSettings } from './command-utils'

/**
 * Try a download again with the current sign-in and proxy, and keep its own format and destination.
 * `DownloadFacade.retryDownload` follows the same rule in its own lines, because the port freezes
 * that text (`desktop-downloads-d1-legacy-lines.spec.mjs`). Change both together.
 */
export const retryOptions = (task: Pick<Task, 'input'>): TaskInput['options'] => {
  const options = task.input.options ?? {}
  const previousSettings = (options.settings ?? {}) as Record<string, unknown>
  const current = toSharedSettings(settingsManager.getAll())
  return {
    ...options,
    settings: {
      ...previousSettings,
      ...(current.tiktokSignIn !== undefined || Object.hasOwn(previousSettings, 'tiktokSignIn')
        ? { tiktokSignIn: current.tiktokSignIn ?? 'auto' }
        : {}),
      browserForCookies: current.browserForCookies,
      cookiesPath: current.cookiesPath,
      proxy: current.proxy
    }
  }
}

/**
 * What the queue asks when a paused download goes on without new options. One that waited because
 * its site refused five in a row gets the sign-in that was set up in the meantime; one the user
 * paused keeps what it has.
 */
export const resumeOptions = (
  task: Pick<Task, 'input' | 'statusReason'>
): TaskInput['options'] | undefined =>
  pausedCauseKey(task.statusReason) === null ? undefined : retryOptions(task)
