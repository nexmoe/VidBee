import type { OnlyFansRecoveryRequest } from '@vidbee/downloader-core/onlyfans-profile'
import * as Effect from 'effect/Effect'
import { DesktopOperationError } from '../../../shared/DesktopOperation.errors'
import { getDesktopTaskQueueRef } from '../queue-ref'
import { getDesktopOnlyFansRecovery, startDesktopTaskQueue } from '../task-queue-host'

let observed: ReturnType<typeof getDesktopTaskQueueRef> | undefined
export const onlyFansRecovery = (input: OnlyFansRecoveryRequest) =>
  Effect.tryPromise({
    try: async () => {
      await startDesktopTaskQueue()
      const recovery = getDesktopOnlyFansRecovery()
      const queue = getDesktopTaskQueueRef()
      if (queue !== observed) {
        observed = queue
        queue.on('transition', ({ taskId }) => {
          const url = queue.get(taskId)?.input.options?.onlyFansProfile
          if (typeof url === 'string') {
            recovery.invalidate(url)
          }
        })
      }
      return recovery.command(input)
    },
    catch: () =>
      DesktopOperationError.make({
        operation: 'DownloadGroups.OnlyFansRecovery',
        message: 'Could not check the saved files or queue the selection.'
      })
  })
