import { $DownloaderCoreId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { TransitionEvent } from "@vidbee/task-queue/Events.model";
import type { Task, TaskInput } from "@vidbee/task-queue/Task.model";
import type { HostFailure } from "@vidbee/task-queue/TaskQueue.errors";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type * as Effect from "effect/Effect";
import type { FailureCause } from "./DownloadFailure.model.js";

const $I = $DownloaderCoreId.create("FailurePause.service");

/**
 * A group that stopped after repeated failures. `latest` is the download whose failure stopped it.
 *
 * **Example** (Name the site of the group)
 *
 * ```ts
 * import type { GroupPause } from "./FailurePause.service.js"
 * export const address = (pause: GroupPause) => pause.latest.input.url
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GroupPause {
  readonly cause: FailureCause;
  readonly latest: Readonly<Task>;
}

/**
 * The queue commands that {@link FailurePause} needs. The host supplies them from the queue it already owns.
 *
 * **Example** (Take one command)
 *
 * ```ts
 * import type { FailureQueueShape } from "./FailurePause.service.js"
 * export type Pause = FailureQueueShape["pause"]
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export interface FailureQueueShape {
  /** Tell the user once that a group waits. */
  readonly announce: (pause: GroupPause) => Effect.Effect<void>;
  readonly get: TaskQueueShape["get"];
  readonly list: TaskQueueShape["list"];
  /** The stored options of a download with the cookie and proxy settings of this moment. */
  readonly options: (task: Readonly<Task>) => Effect.Effect<TaskInput["options"]>;
  readonly pause: (id: string, reason: string) => Effect.Effect<void, HostFailure>;
  readonly resume: (id: string, options: TaskInput["options"]) => Effect.Effect<void, HostFailure>;
  readonly retry: (id: string, options: TaskInput["options"]) => Effect.Effect<void, HostFailure>;
}

/**
 * Host queue behind {@link FailurePause}.
 *
 * **Example** (Require the queue)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { FailureQueue } from "./FailurePause.service.js"
 * Effect.isEffect(FailureQueue) // => true
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class FailureQueue extends Context.Service<FailureQueue, FailureQueueShape>()($I`FailureQueue`) {}

/**
 * Pauses the rest of a group after {@link FAILURE_STREAK_LIMIT} failures with one cause, and starts it again.
 *
 * **Example** (Take the command behind the Resume button)
 *
 * ```ts
 * import type { FailurePauseShape } from "./FailurePause.service.js"
 * export type Resume = FailurePauseShape["resume"]
 * ```
 *
 * @see {@link FAILURE_STREAK_LIMIT} for the number of failures.
 * @category services
 * @since 0.0.0
 */
export interface FailurePauseShape {
  /** Count one state change of the queue, and pause the group when it fails for the same cause too often. */
  readonly observe: (event: TransitionEvent) => Effect.Effect<void>;
  /**
   * Retry the downloads of these groups that failed for this cause and continue those that wait for it. Downloads that
   * failed for another cause, or that a person paused, stay as they are. Returns how many downloads started again.
   */
  readonly resume: (groups: ReadonlyArray<string>, causeKey: string) => Effect.Effect<number>;
  /** The user goes on with these downloads in another place, so their groups count five new failures. */
  readonly startOver: (taskIds: ReadonlyArray<string>) => Effect.Effect<void>;
}

/**
 * Service that stops a group which keeps failing for one cause.
 *
 * **Example** (Require the service)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { FailurePause } from "./FailurePause.service.js"
 * Effect.isEffect(FailurePause) // => true
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class FailurePause extends Context.Service<FailurePause, FailurePauseShape>()($I`FailurePause`) {}
