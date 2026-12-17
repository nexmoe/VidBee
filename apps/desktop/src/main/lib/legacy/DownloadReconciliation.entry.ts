import * as path from 'node:path'
import type { Task } from '@vidbee/task-queue/Task.model'
import * as Effect from 'effect/Effect'
import { app } from 'electron'
import { withPartyHost } from '../parties/PartyHost.entry'
import { getDesktopTaskQueueRef, peekDesktopTaskQueueRef } from '../queue-ref'
import {
  downloadReconciliation,
  type IndexedPath,
  restoreMissingDownload
} from './DownloadReconciliation.driver'

const localDownloads = (): string => {
  const home = app.getPath('home')
  const downloads = app.getPath('downloads')
  const relative = path.relative(home, downloads)
  // Never trust a configured external location without first seeing a file on that volume.
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    ? path.join(home, 'Downloads')
    : downloads
}

const indexedPaths = (task: Readonly<Task>) =>
  Effect.runPromise(
    withPartyHost((host) => host.reconciliationPaths(task)).pipe(Effect.orElseSucceed(() => []))
  )

export const reconcileSavedDownloads = Effect.promise((signal) =>
  downloadReconciliation.step(getDesktopTaskQueueRef(), localDownloads(), signal, indexedPaths)
)

export const savedDownloadIsMissing = (key: string): boolean => {
  const queue = peekDesktopTaskQueueRef()
  return queue !== null && downloadReconciliation.isMissing(queue, key)
}

export const recoverSavedDownload = (
  task: Readonly<Task>,
  options?: Task['input']['options'],
  knownPaths?: readonly IndexedPath[]
) =>
  restoreMissingDownload(
    getDesktopTaskQueueRef(),
    task,
    async (completion) => {
      const paths =
        knownPaths === undefined
          ? await indexedPaths(completion)
          : completion.id === task.id
            ? knownPaths
            : []
      return downloadReconciliation.inspect(completion, localDownloads(), undefined, paths)
    },
    options
  )
