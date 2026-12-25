import { layer } from '@vidbee/downloader-core/FailurePause.layer'
import {
  FailurePause,
  type FailurePauseShape,
  FailureQueue,
  type GroupPause
} from '@vidbee/downloader-core/FailurePause.service'
import { HostFailure } from '@vidbee/task-queue/TaskQueue.errors'
import type { Task, TaskInput, TaskQueueAPI } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { DesktopOperationError } from '../../../shared/DesktopOperation.errors'

interface FailurePauseHost {
  /** Tell the user once that a group waits. */
  readonly announce: (pause: GroupPause) => void
  /** The stored options of a download with the sign-in and proxy of this moment. */
  readonly options: (task: Readonly<Task>) => TaskInput['options']
  readonly queue: Pick<TaskQueueAPI, 'get' | 'list' | 'on' | 'pause' | 'resume' | 'retryManual'>
}

let active: FailurePauseShape | null = null

const command = (run: () => Promise<void>) =>
  Effect.tryPromise({
    try: run,
    catch: (original) => HostFailure.make({ original, legacyMessage: String(original) })
  })

/**
 * Pause the rest of a profile or playlist after five failures in a row with the same cause. Returns
 * the function that stops watching the queue.
 */
export const startFailurePause = ({ announce, options, queue }: FailurePauseHost): (() => void) => {
  const host = Layer.succeed(FailureQueue, {
    announce: (pause) => Effect.sync(() => announce(pause)),
    get: (id) => Effect.sync(() => queue.get(id)),
    list: (query) => Effect.sync(() => queue.list(query)),
    options: (task) => Effect.sync(() => options(task)),
    pause: (id, reason) => command(() => queue.pause(id, reason)),
    resume: (id, next) => command(() => queue.resume(id, next)),
    retry: (id, next) => command(() => queue.retryManual(id, next))
  })
  const monitor = Effect.runSync(Effect.provide(FailurePause, Layer.provide(layer, host)))
  const unsubscribe = queue.on('transition', (event) => {
    Effect.runFork(monitor.observe(event))
  })
  active = monitor
  return () => {
    unsubscribe()
    if (active === monitor) {
      active = null
    }
  }
}

/** The user goes on with these downloads on another page: their groups count five new failures. */
export const startOverFailedGroups = (taskIds: readonly string[]): Effect.Effect<void> =>
  Effect.suspend(() => active?.startOver(taskIds) ?? Effect.void)

/** Start the downloads of these groups again that failed or wait for this cause. */
export const resumeFailedGroups: (
  groups: readonly string[],
  causeKey: string
) => Effect.Effect<number, DesktopOperationError> = (groups, causeKey) =>
  Effect.suspend(() =>
    active === null
      ? Effect.fail(
          DesktopOperationError.make({
            operation: 'DownloadGroups.Resume',
            message: 'The download queue is not ready yet.'
          })
        )
      : active.resume(groups, causeKey)
  )
