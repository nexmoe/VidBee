import {
  MAX_GALLERY_METADATA_BYTES,
  MAX_GALLERY_REPORT_METADATA_BYTES,
  MAX_GALLERY_REPORT_PATH_LENGTH,
  MAX_GALLERY_REPORT_PATHS,
} from "@vidbee/downloader-core/GalleryDlExecutorHost.service";
import * as Arr from "effect/Array";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { GalleryMemberOffer } from "@vidbee/downloader-core/GalleryDlExecutorHost.service";
import type { TaskQueueEvent } from "@vidbee/task-queue/Events.model";
import type { ExecutorContext, ExecutorFinishEvent } from "@vidbee/task-queue/Executor.model";
import type { Task, TaskOutput } from "@vidbee/task-queue/Task.model";
import type { TaskQueueListener } from "@vidbee/task-queue/TaskEvents.service";

interface GalleryReport extends Omit<GalleryMemberOffer, "metadata"> {
  readonly createdAt: number;
  readonly metadata?: MutableHashMap.MutableHashMap<string, string>;
}
type FileVersion = { readonly path: string; readonly stamp: string };
type Member = FileVersion & { readonly metadata?: string };
/**
 * A validated set of paths and physical versions tied to one successful dispatch. The task remains authoritative until promotion.
 *
 * @category models
 * @since 0.0.0
 */
export interface MemberReport {
  readonly attemptId: string;
  readonly createdAt: number;
  readonly members: readonly Member[];
  readonly partial?: boolean;
  readonly taskId: string;
}
interface Queue {
  readonly get: (id: string) => Readonly<Task> | undefined;
  readonly subscribe: (listener: TaskQueueListener) => () => void;
}
type Listener = (report: MemberReport) => void;
type CompletedTask = Extract<TaskQueueEvent, { type: "snapshot-changed" }>["task"];
interface GalleryReportHost {
  readonly expire: (drop: () => void) => () => void;
  readonly queue: () => Queue;
  readonly validate: (paths: readonly string[], done: (valid: readonly FileVersion[]) => void) => void;
}
interface Dispatch {
  readonly attemptId: string;
  readonly attemptNumber: number;
  cancelExpiry?: (() => void) | undefined;
  metadata?: GalleryReport["metadata"];
  output?: TaskOutput;
  partial?: boolean;
  paths?: readonly string[];
  transitionAt?: number;
}
interface Delivery {
  readonly cancelExpiry: () => void;
  readonly host: GalleryReportHost;
  invalidated: boolean;
  readonly queue: Queue;
  readonly report: GalleryReport;
  readonly sink: { readonly listener: Listener };
  readonly task: CompletedTask;
}

const MAX_DISPATCHES = 128;
const MAX_DELIVERIES = 16;
const utf8 = new TextEncoder();
const decodeMetadata = S.decodeOption(S.fromJsonString(S.Record(S.String, S.Unknown)));
const dispatches = MutableHashMap.empty<string, Dispatch>();
const deliveries: Delivery[] = [];
let installed: { readonly listener: Listener } | undefined;
let observedQueue: Queue | undefined;
let unsubscribe: (() => void) | undefined;
let reportHost: GalleryReportHost | undefined;
let inFlight: Delivery | undefined;

const lookup = (taskId: string) => Option.getOrUndefined(MutableHashMap.get(dispatches, taskId));

const drop = (taskId: string, dispatch: Dispatch): void => {
  dispatch.cancelExpiry?.();
  if (lookup(taskId) === dispatch) MutableHashMap.remove(dispatches, taskId);
};

/**
 * Release the borrowed queue subscription and invalidate any outstanding path checks when its owner shuts down.
 *
 * **Example** (Run cleanup before releasing the queue)
 *
 * ```ts
 * import { detachGalleryReports } from "./GalleryReports.js"
 * export const shutdown = (release: () => void) => {
 *   detachGalleryReports()
 *   release()
 * }
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export function detachGalleryReports(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  observedQueue = undefined;
  reportHost = undefined;
  for (const [taskId, dispatch] of dispatches) drop(taskId, dispatch);
  if (inFlight !== undefined) {
    inFlight.invalidated = true;
    inFlight.cancelExpiry();
  }
  for (const entry of deliveries) entry.cancelExpiry();
  deliveries.length = 0;
}

/**
 * Register an optional consumer for this desktop boot. The returned disposer only removes its own registration.
 *
 * **Example** (Observe counts without recording paths)
 *
 * ```ts
 * import { installGalleryReports } from "./GalleryReports.js"
 * export const follow = (count: (n: number) => void) =>
 *   installGalleryReports(report => count(report.members.length))
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export function installGalleryReports(listener: Listener): () => void {
  detachGalleryReports();
  const sink = { listener };
  installed = sink;
  return () => {
    if (installed !== sink) return;
    installed = undefined;
    detachGalleryReports();
  };
}

const isLive = (entry: Delivery): boolean =>
  !entry.invalidated &&
  installed === entry.sink &&
  observedQueue === entry.queue &&
  entry.queue.get(entry.report.taskId) === entry.task;

function drain(): void {
  if (inFlight !== undefined) return;
  const entry = deliveries.shift();
  if (entry === undefined) return;
  inFlight = entry;
  const finish = (members: readonly FileVersion[]) => {
    try {
      if (members.length > 0 && isLive(entry)) {
        const { taskId, attemptId, createdAt, metadata, partial } = entry.report;
        const reportMembers =
          metadata === undefined
            ? members
            : Arr.map(members, (member) => {
                const encoded = MutableHashMap.get(metadata, member.path);
                return Option.isSome(encoded) ? { ...member, metadata: encoded.value } : member;
              });
        void Promise.resolve(
          entry.sink.listener({
            taskId,
            attemptId,
            createdAt,
            members: reportMembers,
            ...(partial === true || members.length < entry.report.paths.length ? { partial: true } : {}),
          })
        ).catch(() => undefined);
      }
    } catch {
      // The borrowed queue or report consumer can close during validation.
    } finally {
      entry.cancelExpiry();
      inFlight = undefined;
      drain();
    }
  };
  try {
    if (entry.invalidated) finish([]);
    else entry.host.validate(entry.report.paths, finish);
  } catch {
    finish([]);
  }
}

function observe(event: TaskQueueEvent): void {
  if (event.type !== "transition" && event.type !== "task-removed" && event.type !== "snapshot-changed") return;
  const dispatch = lookup(event.taskId);
  if (dispatch === undefined) return;
  if (event.type === "transition") {
    if (event.to === "processing") return;
    if (event.to === "completed" && event.attempt === dispatch.attemptNumber && dispatch.output !== undefined) {
      dispatch.transitionAt = event.at;
    } else {
      drop(event.taskId, dispatch);
    }
    return;
  }
  if (event.type === "task-removed") {
    drop(event.taskId, dispatch);
    return;
  }
  if (event.type !== "snapshot-changed" || dispatch.transitionAt === undefined) return;
  drop(event.taskId, dispatch);
  const { task } = event;
  if (
    installed === undefined ||
    observedQueue === undefined ||
    reportHost === undefined ||
    deliveries.length >= MAX_DELIVERIES ||
    task.status !== "completed" ||
    task.updatedAt !== dispatch.transitionAt ||
    task.attempt !== dispatch.attemptNumber ||
    task.output !== dispatch.output ||
    dispatch.paths === undefined
  )
    return;
  const delivery: Delivery = {
    report: {
      taskId: task.id,
      attemptId: dispatch.attemptId,
      createdAt: task.createdAt,
      paths: dispatch.paths,
      ...(dispatch.partial === true ? { partial: true } : {}),
      ...(dispatch.metadata === undefined ? {} : { metadata: dispatch.metadata }),
    },
    task,
    queue: observedQueue,
    sink: installed,
    host: reportHost,
    invalidated: false,
    cancelExpiry: reportHost.expire(() => {
      delivery.invalidated = true;
    }),
  };
  deliveries.push(delivery);
  drain();
}

/**
 * Pass the executor's bounded observations to its active dispatch. Only a persisted success permits later delivery.
 *
 * **Example** (Offer two carousel members before the finish callback)
 *
 * ```ts
 * import { offerGalleryMembers } from "./GalleryReports.js"
 * export const report = (taskId: string) => (attemptId: string) =>
 *   offerGalleryMembers({ taskId, attemptId, paths: ["/fixture/a.jpg", "/fixture/b.jpg"] })
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export function offerGalleryMembers(offer: unknown): void {
  if (!Predicate.isReadonlyObject(offer)) return;
  const { taskId, attemptId, paths, partial } = offer;
  if (typeof taskId !== "string" || typeof attemptId !== "string") return;
  const dispatch = lookup(taskId);
  if (
    dispatch === undefined ||
    dispatch.attemptId !== attemptId ||
    dispatch.paths !== undefined ||
    (partial !== undefined && typeof partial !== "boolean") ||
    !Arr.isArray(paths) ||
    paths.length === 0 ||
    paths.length > MAX_GALLERY_REPORT_PATHS
  )
    return;
  const boundedPaths: string[] = [];
  for (const path of paths) {
    if (
      typeof path !== "string" ||
      path === "" ||
      path.length > MAX_GALLERY_REPORT_PATH_LENGTH ||
      Str.includes("\0")(path) ||
      utf8.encode(path).length > MAX_GALLERY_REPORT_PATH_LENGTH
    )
      return;
    boundedPaths.push(path);
  }
  const distinctPaths = Arr.dedupe(boundedPaths);
  const metadata = MutableHashMap.empty<string, string>();
  if (offer.metadata !== undefined) {
    if (!Arr.isArray(offer.metadata) || offer.metadata.length > distinctPaths.length) return;
    let totalBytes = 0;
    for (const entry of offer.metadata) {
      if (!Predicate.isReadonlyObject(entry)) return;
      const { path, metadata: encoded } = entry;
      if (
        typeof path !== "string" ||
        typeof encoded !== "string" ||
        encoded.length > MAX_GALLERY_METADATA_BYTES ||
        !Arr.contains(distinctPaths, path) ||
        MutableHashMap.has(metadata, path)
      )
        return;
      const bytes = utf8.encode(encoded).length;
      if (
        bytes > MAX_GALLERY_METADATA_BYTES ||
        totalBytes + bytes > MAX_GALLERY_REPORT_METADATA_BYTES ||
        Option.isNone(decodeMetadata(encoded))
      )
        return;
      MutableHashMap.set(metadata, path, encoded);
      totalBytes += bytes;
    }
  }
  dispatch.paths = distinctPaths;
  if (MutableHashMap.size(metadata) > 0) dispatch.metadata = metadata;
  if (partial === true) dispatch.partial = true;
  dispatch.cancelExpiry = reportHost?.expire(() => drop(taskId, dispatch));
}

/** Observe the actual invocation and preserve the router's synchronous execution contract. */
interface DispatchExecutor<Events, Handle> {
  readonly run: (context: ExecutorContext, events: Events) => Handle;
}
/**
 * Bind each invocation to its dispatch UUID and completion snapshot while preserving the executor's synchronous return value.
 *
 * **Example** (Decorate an executor with the borrowed queue hooks)
 *
 * ```ts
 * import { observeGalleryDispatches } from "./GalleryReports.js"
 * export const instrument = (host: Parameters<typeof observeGalleryDispatches>[0]): ReturnType<typeof observeGalleryDispatches> =>
 *   observeGalleryDispatches(host)
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const observeGalleryDispatches =
  (host: GalleryReportHost) =>
  <Events extends { readonly onFinish: (event: ExecutorFinishEvent) => void }, Handle>(
    executor: DispatchExecutor<Events, Handle>
  ): DispatchExecutor<Events, Handle> => ({
    run(context, events) {
      if (installed === undefined) return executor.run(context, events);
      try {
        const queue = host.queue();
        if (observedQueue !== queue) {
          detachGalleryReports();
          unsubscribe = queue.subscribe(observe);
          observedQueue = queue;
          reportHost = host;
        }
      } catch {
        return executor.run(context, events);
      }
      const { taskId, attemptId, attemptNumber } = context;
      if (inFlight?.report.taskId === taskId) inFlight.invalidated = true;
      for (const pending of deliveries) {
        if (pending.report.taskId === taskId) pending.invalidated = true;
      }
      const previous = lookup(taskId);
      if (previous !== undefined) drop(taskId, previous);
      if (MutableHashMap.size(dispatches) >= MAX_DISPATCHES) return executor.run(context, events);

      const dispatch: Dispatch = { attemptId, attemptNumber };
      MutableHashMap.set(dispatches, taskId, dispatch);
      try {
        return executor.run(context, {
          ...events,
          onFinish(event: ExecutorFinishEvent) {
            if (lookup(taskId) === dispatch && dispatch.output === undefined) {
              if (
                dispatch.paths !== undefined &&
                event.taskId === taskId &&
                event.attemptId === attemptId &&
                event.result.type === "success"
              ) {
                dispatch.output = event.result.output;
              } else {
                drop(taskId, dispatch);
              }
            }
            events.onFinish(event);
          },
        });
      } catch (error) {
        drop(taskId, dispatch);
        throw error;
      }
    },
  });
