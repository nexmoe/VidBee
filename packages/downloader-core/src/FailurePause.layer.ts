import { isLibraryTaskKind } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import {
  causeFromKey,
  emptyStreak,
  failureCause,
  failureGroup,
  pausedCauseKey,
  pauseReason,
  streakAfterFailure,
} from "./DownloadFailure.model.js";
import { FailurePause, FailureQueue } from "./FailurePause.service.js";
import type { TransitionEvent } from "@vidbee/task-queue/Events.model";
import type { Task, TaskStatus } from "@vidbee/task-queue/Task.model";
import type { FailureStreak } from "./DownloadFailure.model.js";

interface GroupState {
  /** The user was told about the current pause. */
  readonly announced: boolean;
  /** Counts the resumes, so that a pause in progress stops when the user starts the group again. */
  readonly round: number;
  readonly streak: FailureStreak;
}

const idle: GroupState = { announced: false, round: 0, streak: emptyStreak };

const groupOf = (task: Readonly<Task>): string | null => {
  const batchId = task.input.options?.batchId;
  return failureGroup({
    batchId: P.isString(batchId) ? batchId : undefined,
    playlistId: task.input.playlistId,
    url: task.input.url,
  });
};

const failedFor = (task: Readonly<Task>): string | null =>
  Option.getOrNull(Option.map(failureCause(task.lastError?.rawMessage), (cause) => cause.key));

/** The download that would start next comes first. */
const byTurn = Order.combine(
  Order.mapInput(Order.Number, (task: Readonly<Task>) => task.priority),
  Order.mapInput(Order.Number, (task: Readonly<Task>) => task.createdAt)
);

/**
 * Build the counter over the host queue. Counts live in memory: after a restart the waiting downloads keep their pause
 * reason, and the next five failures count again.
 *
 * **Example** (Build over a host queue)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { make } from "./FailurePause.layer.js"
 * Effect.isEffect(make) // => true
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const make = Effect.gen(function* () {
  const queue = yield* FailureQueue;
  const groups = MutableHashMap.empty<string, GroupState>();
  const stateOf = (group: string): GroupState => Option.getOrElse(MutableHashMap.get(groups, group), () => idle);

  const members = Effect.fnUntraced(function* (selected: HashSet.HashSet<string>, status: TaskStatus) {
    const found: Readonly<Task>[] = [];
    let cursor: string | null = null;
    do {
      const page: Effect.Success<ReturnType<typeof queue.list>> = yield* queue.list({ status, limit: 1000, cursor });
      for (const task of page.tasks) {
        const group = task.parentId === null ? groupOf(task) : null;
        if (group !== null && HashSet.has(selected, group)) found.push(task);
      }
      cursor = page.nextCursor;
    } while (cursor !== null);
    return found;
  });

  /** Whether a download of this group still waits after repeated failures. */
  const isWaiting = Effect.fnUntraced(function* (group: string) {
    const paused = yield* members(HashSet.make(group), "paused");
    return A.some(paused, (task) => pausedCauseKey(task.statusReason) !== null);
  });

  /** One refused command must not keep the other downloads from their pause or their retry. */
  const attempt = <E>(command: Effect.Effect<void, E>): Effect.Effect<boolean> =>
    command.pipe(
      Effect.as(true),
      Effect.catchCause((cause) => Effect.as(Effect.logWarning("download_group_command_failed", cause), false))
    );

  const hold = Effect.fnUntraced(function* (group: string, causeKey: string, latest: Readonly<Task>) {
    const { round } = stateOf(group);
    const queued = yield* members(HashSet.make(group), "queued");
    const scheduled = yield* members(HashSet.make(group), "retry-scheduled");
    let waits = false;
    for (const task of A.sort(A.appendAll(queued, scheduled), byTurn)) {
      if (stateOf(group).round !== round) return;
      // A download that started since the list was read runs to its end.
      const status = (yield* queue.get(task.id))?.status;
      if (status !== "queued" && status !== "retry-scheduled") continue;
      const accepted = yield* attempt(queue.pause(task.id, pauseReason(causeKey)));
      // It can also start or end while the pause waits for its turn in the queue.
      if (accepted && (yield* queue.get(task.id))?.status === "paused") waits = true;
    }
    const state = stateOf(group);
    if (!waits || state.announced || state.round !== round) return;
    MutableHashMap.set(groups, group, { ...state, announced: true });
    yield* queue.announce({ cause: causeFromKey(causeKey), latest });
  });

  /** Five new failures count until the next pause, and a pause in progress stops. */
  const reset = (group: string): void => {
    MutableHashMap.set(groups, group, { ...idle, round: stateOf(group).round + 1 });
  };

  /** The user goes on without the group's Resume, and nothing waits any more. */
  const goOn = Effect.fnUntraced(function* (group: string) {
    const { announced, round, streak } = stateOf(group);
    if (!announced && streak.tripped === null) return;
    if (!(yield* isWaiting(group))) MutableHashMap.set(groups, group, { ...idle, round });
  });

  const observe = Effect.fn("FailurePause.observe")(function* (event: TransitionEvent) {
    const byUser = event.from === null || event.reason === "manual" || event.reason === "resume";
    const started = event.to === "queued" && byUser;
    if (!started && event.to !== "completed" && event.to !== "failed" && event.to !== "retry-scheduled") return;
    const task = yield* queue.get(event.taskId);
    if (task === undefined || task.parentId !== null || !isLibraryTaskKind(task.kind)) return;
    const group = groupOf(task);
    if (group === null) return;
    if (started) return yield* goOn(group);
    const state = stateOf(group);
    if (event.to === "completed") {
      if (state.streak !== emptyStreak)
        MutableHashMap.set(groups, group, { ...state, announced: false, streak: emptyStreak });
      return;
    }
    const cause = failureCause(task.lastError?.rawMessage);
    if (Option.isNone(cause)) return;
    // A download that will be tried again has not failed yet, but it has to wait when the group already does.
    const streak = event.to === "failed" ? streakAfterFailure(state.streak, cause.value) : state.streak;
    if (event.to === "failed") MutableHashMap.set(groups, group, { ...state, streak });
    if (streak.tripped === cause.value.key) yield* hold(group, cause.value.key, task);
  });

  const resumeGroup = Effect.fnUntraced(function* (group: string, again: ReadonlyArray<Readonly<Task>>) {
    reset(group);
    let resumed = 0;
    for (const task of again) {
      const { tripped } = stateOf(group).streak;
      if (tripped !== null) {
        // The group stopped again while this loop still started downloads: those wait as well.
        yield* hold(group, tripped, task);
        break;
      }
      // Someone may have retried or cancelled it since the list was read.
      const current = yield* queue.get(task.id);
      if (current?.status !== task.status) continue;
      const options = yield* queue.options(current);
      const command = task.status === "failed" ? queue.retry(task.id, options) : queue.resume(task.id, options);
      if (yield* attempt(command)) resumed += 1;
    }
    return resumed;
  });

  const resume = Effect.fn("FailurePause.resume")(function* (selected: ReadonlyArray<string>, causeKey: string) {
    const wanted = HashSet.fromIterable(selected);
    const failed = yield* members(wanted, "failed");
    const paused = yield* members(wanted, "paused");
    const again = A.appendAll(
      A.filter(failed, (task) => failedFor(task) === causeKey),
      A.filter(paused, (task) => pausedCauseKey(task.statusReason) === causeKey)
    );
    let resumed = 0;
    for (const [group, tasks] of R.toEntries(A.groupBy(again, (task) => groupOf(task) ?? ""))) {
      resumed += yield* resumeGroup(group, tasks);
    }
    return resumed;
  });

  const startOver = Effect.fn("FailurePause.startOver")(function* (taskIds: ReadonlyArray<string>) {
    for (const id of taskIds) {
      const task = yield* queue.get(id);
      const group = task === undefined ? null : groupOf(task);
      if (group !== null && MutableHashMap.has(groups, group)) reset(group);
    }
  });

  return FailurePause.of({ observe, resume, startOver });
});

/**
 * The counter as a layer over the host queue.
 *
 * **Example** (Provide the host queue)
 *
 * ```ts
 * import * as Layer from "effect/Layer"
 * import { layer } from "./FailurePause.layer.js"
 * Layer.isLayer(layer) // => true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(FailurePause, make);
