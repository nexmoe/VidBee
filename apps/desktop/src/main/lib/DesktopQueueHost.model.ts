import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Context from "effect/Context";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import type { InstagramProfileInspector } from "@vidbee/downloader-core/instagram-profile";
import type { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import type { TaskPersistence } from "@vidbee/task-queue/TaskPersistence.service";
import type { TaskQueueOptions } from "@vidbee/task-queue/TaskQueue.layer";
import type { TaskQueue, TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type { PowerSaveBlocker } from "./DesktopPowerSave.service.js";
import type { DedicatedProfileOwner } from "./DesktopQueueHost.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopQueueHost.model");

/**
 * Persistence adapter selected for one acquisition.
 *
 * **Example** (Read the sqlite kind)
 *
 * ```ts
 * import { PersistenceKind } from "./DesktopQueueHost.model.js"
 * PersistenceKind.literals[0] === "sqlite"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PersistenceKind = LiteralKit(["sqlite", "memory"]).pipe(
  $I.annoteSchema("PersistenceKind", {
    description: "Whether this acquisition borrowed the shared database handle or fell back to memory.",
  })
);
/**
 * Dedicated browser groups restored after recovery, in today's order.
 *
 * **Example** (Read the first dedicated browser group)
 *
 * ```ts
 * import { DedicatedBrowserGroup } from "./DesktopQueueHost.model.js"
 * DedicatedBrowserGroup.literals[0] === "onlyfans-browser"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DedicatedBrowserGroup = LiteralKit(["onlyfans-browser", "fansly-browser"]).pipe(
  $I.annoteSchema("DedicatedBrowserGroup", {
    description: "Dedicated browser caps restored after the shared group restorers.",
  })
);
/**
 * Construction caps applied when the queue is first acquired.
 *
 * **Example** (Read the conversion group)
 *
 * ```ts
 * import { ConstructionGroup } from "./DesktopQueueHost.model.js"
 * ConstructionGroup.literals[0] === "conversion"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ConstructionGroup = LiteralKit(["conversion", "model-download"]).pipe(
  $I.annoteSchema("ConstructionGroup", {
    description: "Per-group caps of 1 applied while the desktop queue is acquired.",
  })
);
/**
 * Download cap used when the configured value is not a positive number. Zero falls back here.
 *
 * **Example** (Read the fallback cap)
 *
 * ```ts
 * import { FallbackDownloadCap } from "./DesktopQueueHost.model.js"
 * FallbackDownloadCap.literals[0] === 4
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FallbackDownloadCap = LiteralKit([4]).pipe(
  $I.annoteSchema("FallbackDownloadCap", {
    description: "Desktop download cap used when the setting is missing, zero, or not a positive number.",
  })
);
/**
 * Warning emitted when the shared database handle cannot back the queue.
 *
 * **Example** (Read the fallback warning)
 *
 * ```ts
 * import { SqliteFallbackWarning } from "./DesktopQueueHost.model.js"
 * import * as Str from "effect/String"
 * Str.startsWith("task-queue-host: SQLite adapter unavailable")(SqliteFallbackWarning.literals[0])
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SqliteFallbackWarning = LiteralKit([
  "task-queue-host: SQLite adapter unavailable, falling back to memory:",
]).pipe(
  $I.annoteSchema("SqliteFallbackWarning", {
    description: "Engine warning when queue acquisition keeps a memory adapter.",
  })
);
/**
 * Info line after a start that could not count persisted tasks.
 *
 * **Example** (Read the recovery line)
 *
 * ```ts
 * import { RecoveredStartMessage } from "./DesktopQueueHost.model.js"
 * RecoveredStartMessage.literals[0] === "task-queue-host: started and recovered in-flight tasks"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const RecoveredStartMessage = LiteralKit(["task-queue-host: started and recovered in-flight tasks"]).pipe(
  $I.annoteSchema("RecoveredStartMessage", {
    description: "Engine info line when the persisted task count cannot be read.",
  })
);

/**
 * Today's download cap: a positive number is kept, and every other value becomes 4.
 *
 * **Example** (Fall back when the setting is zero)
 *
 * ```ts
 * import { decideDownloadCap } from "./DesktopQueueHost.model.js"
 * decideDownloadCap(0) === 4
 * decideDownloadCap(3) === 3
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const decideDownloadCap = (value: unknown): number =>
  typeof value === "number" && value > 0 ? value : FallbackDownloadCap.literals[0];

/**
 * Graph options for the strict queue owner. The acquisition flag stays fixed for desktop.
 *
 * **Example** (Force the legacy acquisition flag on graph options)
 *
 * ```ts
 * import { desktopQueueGraphOptions } from "./DesktopQueueHost.model.js"
 * desktopQueueGraphOptions({ maxConcurrency: 4 }).legacyAcquisitionControls === true
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const desktopQueueGraphOptions = <Options extends Record<string, unknown>>(options: Options) => ({
  ...options,
  legacyAcquisitionControls: true as const,
});

/**
 * Strict publication payload after the queue graph is acquired.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface DesktopQueueAcquired {
  readonly context: Context.Context<TaskQueue>;
  readonly queue: TaskQueueShape;
  readonly scope: Scope.Scope;
}

/**
 * Info line after a start that counted rows in the shared database.
 *
 * **Example** (Format the persisted-task line)
 *
 * ```ts
 * import { persistedStartMessage } from "./DesktopQueueHost.model.js"
 * persistedStartMessage(7, "/fixture/db") === "task-queue-host: started with 7 persisted tasks at /fixture/db"
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const persistedStartMessage: {
  (dbPath: string): (count: number) => string;
  (count: number, dbPath: string): string;
} = dual(
  2,
  (count: number, dbPath: string): string => `task-queue-host: started with ${count} persisted tasks at ${dbPath}`
);

/**
 * Info line after a legacy database merge copies tasks into the shared database.
 *
 * **Example** (Format the merge line)
 *
 * ```ts
 * import { mergedTasksMessage } from "./DesktopQueueHost.model.js"
 * mergedTasksMessage(2) === "task-queue-host: merged 2 tasks from task-queue.db into vidbee.db"
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const mergedTasksMessage = (tasksCopied: number): string =>
  `task-queue-host: merged ${tasksCopied} tasks from task-queue.db into vidbee.db`;

/**
 * One structured trace part recorded by a host port.
 *
 * **Example** (Accept a string part)
 *
 * ```ts
 * import { QueueTracePart } from "./DesktopQueueHost.model.js"
 * import * as S from "effect/Schema"
 * S.is(QueueTracePart)("start") === true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const QueueTracePart = S.Union([S.String, S.Finite, S.Boolean, S.Null]).pipe(
  $I.annoteSchema("QueueTracePart", {
    description: "One part of a desktop queue-host trace event.",
  })
);
/**
 * One trace event. Tests compare these arrays with the legacy harness.
 *
 * **Example** (Decode a start event)
 *
 * ```ts
 * import { QueueTraceEvent } from "./DesktopQueueHost.model.js"
 * import * as S from "effect/Schema"
 * S.is(QueueTraceEvent)(["start", 1]) === true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const QueueTraceEvent = S.Array(QueueTracePart).pipe(
  $I.annoteSchema("QueueTraceEvent", {
    description: "Ordered trace event emitted by one desktop queue-host step.",
  })
);
/**
 * Trace event alias decoded from the schema.
 *
 * @category schemas
 * @since 0.0.0
 */
export type QueueTraceEvent = typeof QueueTraceEvent.Type;

/**
 * Result of copying the legacy task-queue database into the shared handle.
 *
 * **Example** (Read a merge that copied nothing)
 *
 * ```ts
 * import { LegacyMergeResult } from "./DesktopQueueHost.model.js"
 * import * as S from "effect/Schema"
 * S.is(LegacyMergeResult)({ merged: false, tasksCopied: 0 }) === true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LegacyMergeResult = S.Struct({
  merged: S.Boolean,
  tasksCopied: S.Finite,
}).pipe(
  $I.annoteSchema("LegacyMergeResult", {
    description: "Whether a legacy task-queue database was merged into the shared handle.",
  })
);
/**
 * Merge result alias decoded from the schema.
 *
 * @category schemas
 * @since 0.0.0
 */
export type LegacyMergeResult = typeof LegacyMergeResult.Type;

/**
 * Count of persisted tasks and the path those rows were read from.
 *
 * **Example** (Read a counted database)
 *
 * ```ts
 * import { PersistedTaskCount } from "./DesktopQueueHost.model.js"
 * import * as S from "effect/Schema"
 * S.is(PersistedTaskCount)({ count: 7, path: "/fixture/db" }) === true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PersistedTaskCount = S.Struct({
  count: S.Finite,
  path: S.String,
}).pipe(
  $I.annoteSchema("PersistedTaskCount", {
    description: "Row count and path reported after queue recovery.",
  })
);
/**
 * Persisted task count alias decoded from the schema.
 *
 * @category schemas
 * @since 0.0.0
 */
export type PersistedTaskCount = typeof PersistedTaskCount.Type;

/**
 * Open shared database. `borrow` returns the one persistence layer for this handle.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface BorrowedConnection {
  readonly borrow: Effect.Effect<Layer.Layer<TaskPersistence>, MainFailure>;
  readonly exec: (sql: string) => Effect.Effect<void, MainFailure>;
  readonly merge: Effect.Effect<LegacyMergeResult, MainFailure>;
  readonly path: string;
}

/**
 * Settings read at acquisition. Values stay unknown so today's fallback rules can see zero and non-numbers.
 *
 * **Example** (Read the settings port)
 *
 * ```ts
 * import { DesktopQueueSettings } from "./DesktopQueueHost.model.js"
 * void DesktopQueueSettings
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueSettings extends Context.Service<
  DesktopQueueSettings,
  {
    readonly get: (key: string) => Effect.Effect<unknown, MainFailure>;
  }
>()($I`DesktopQueueSettings`) {}

/**
 * Host paths used when a download directory setting is blank.
 *
 * **Example** (Read the path port)
 *
 * ```ts
 * import { DesktopQueuePaths } from "./DesktopQueueHost.model.js"
 * void DesktopQueuePaths
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueuePaths extends Context.Service<
  DesktopQueuePaths,
  {
    readonly downloads: Effect.Effect<string, MainFailure>;
    readonly userData: Effect.Effect<string, MainFailure>;
  }
>()($I`DesktopQueuePaths`) {}

/**
 * The process's one database handle. Opening it twice must not open a second connection.
 *
 * **Example** (Read the database port)
 *
 * ```ts
 * import { DesktopQueueDatabase } from "./DesktopQueueHost.model.js"
 * void DesktopQueueDatabase
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueDatabase extends Context.Service<
  DesktopQueueDatabase,
  {
    readonly open: Effect.Effect<BorrowedConnection, MainFailure>;
    readonly countTasks: Effect.Effect<PersistedTaskCount, MainFailure>;
  }
>()($I`DesktopQueueDatabase`) {}

/**
 * Engine log lines. The warning and info text match today's host.
 *
 * **Example** (Read the log port)
 *
 * ```ts
 * import { DesktopQueueLog } from "./DesktopQueueHost.model.js"
 * void DesktopQueueLog
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueLog extends Context.Service<
  DesktopQueueLog,
  {
    readonly info: (message: string) => Effect.Effect<void, MainFailure>;
    readonly warn: (message: string, original?: unknown) => Effect.Effect<void, MainFailure>;
  }
>()($I`DesktopQueueLog`) {}

/**
 * Publishes the one attached compatibility view.
 *
 * **Example** (Read the publication port)
 *
 * ```ts
 * import { DesktopQueuePublication } from "./DesktopQueueHost.model.js"
 * void DesktopQueuePublication
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueuePublication extends Context.Service<
  DesktopQueuePublication,
  {
    readonly attach?: (acquired: DesktopQueueAcquired) => Effect.Effect<void, MainFailure>;
    readonly publish: (acquired: DesktopQueueAcquired) => Effect.Effect<void, MainFailure>;
  }
>()($I`DesktopQueuePublication`) {}

/**
 * Stops automatic transcription during queue stop. It does not dispose the queue.
 *
 * **Example** (Read the lifecycle port)
 *
 * ```ts
 * import { DesktopQueueLifecycle } from "./DesktopQueueHost.model.js"
 * void DesktopQueueLifecycle
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueLifecycle extends Context.Service<
  DesktopQueueLifecycle,
  {
    readonly stopAutoTranscription: Effect.Effect<void, MainFailure>;
  }
>()($I`DesktopQueueLifecycle`) {}

/**
 * Raw optional manager getters for JavaScript's compatibility await boundary.
 * The getter never acquires an absent owner; stop is called with its manager receiver.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface RawProfileStops {
  readonly fansly: () => { stop(): unknown } | undefined;
  readonly instagram: () => { stop(): unknown } | undefined;
  readonly onlyFans: () => { stop(): unknown } | undefined;
}

/**
 * Profile owners. Acquisition constructs OnlyFans and then Fansly. Instagram stays lazy.
 *
 * **Example** (Read the profile port)
 *
 * ```ts
 * import { DesktopQueueProfiles } from "./DesktopQueueHost.model.js"
 * void DesktopQueueProfiles
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueProfiles extends Context.Service<
  DesktopQueueProfiles,
  {
    readonly rawStops: RawProfileStops;
    readonly onlyFans: Effect.Effect<DedicatedProfileOwner, MainFailure>;
    readonly fansly: Effect.Effect<DedicatedProfileOwner, MainFailure>;
    readonly instagram: Effect.Effect<InstagramProfileInspector["Service"], MainFailure>;
  }
>()($I`DesktopQueueProfiles`) {}

/**
 * Queue policy supplied with the graph. Tests use a zero idle interval. `resumeOptions` renews the
 * options of a paused task when it is resumed.
 *
 * **Example** (Read the policy port)
 *
 * ```ts
 * import { DesktopQueuePolicy } from "./DesktopQueueHost.model.js"
 * void DesktopQueuePolicy
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueuePolicy extends Context.Service<
  DesktopQueuePolicy,
  {
    readonly idleQueueKickMs: number;
    readonly resumeOptions?: TaskQueueOptions["resumeOptions"];
  }
>()($I`DesktopQueuePolicy`) {}

/**
 * Trace events that have no separate legacy fake: queue construction, start, and stop.
 *
 * **Example** (Read the observation port)
 *
 * ```ts
 * import { DesktopQueueObservation } from "./DesktopQueueHost.model.js"
 * void DesktopQueueObservation
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueObservation extends Context.Service<
  DesktopQueueObservation,
  {
    readonly event: (event: QueueTraceEvent) => Effect.Effect<void>;
  }
>()($I`DesktopQueueObservation`) {}

/**
 * Cap work. The host records today's trace around these calls. Neither method reads the observation port.
 *
 * **Example** (Read the cap port)
 *
 * ```ts
 * import { DesktopQueueCaps } from "./DesktopQueueHost.model.js"
 * void DesktopQueueCaps
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueCaps extends Context.Service<
  DesktopQueueCaps,
  {
    readonly configure?: (queue: TaskQueueShape) => Effect.Effect<void, MainFailure>;
    readonly construction: (
      queue: TaskQueueShape,
      downloads: unknown,
      transcriptions: unknown
    ) => Effect.Effect<void, MainFailure>;
    readonly restore: (queue: TaskQueueShape) => Effect.Effect<void, MainFailure>;
  }
>()($I`DesktopQueueCaps`) {}

/**
 * Memory persistence used when the shared handle cannot be borrowed. Tests replace it; production uses the memory adapter.
 *
 * **Example** (Read the memory port)
 *
 * ```ts
 * import { DesktopQueueMemory } from "./DesktopQueueHost.model.js"
 * void DesktopQueueMemory
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueMemory extends Context.Service<
  DesktopQueueMemory,
  {
    readonly persistence: Layer.Layer<TaskPersistence>;
  }
>()($I`DesktopQueueMemory`) {}

/**
 * Blocker passed to the power-save guard when the queue becomes ready.
 *
 * **Example** (Read the blocker port)
 *
 * ```ts
 * import { DesktopQueueBlocker } from "./DesktopQueueHost.model.js"
 * void DesktopQueueBlocker
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueBlocker extends Context.Service<DesktopQueueBlocker, PowerSaveBlocker>()(
  $I`DesktopQueueBlocker`
) {}

/**
 * The acquired strict queue graph. Compatibility attachment is built outside strict code.
 *
 * **Example** (Read the view port)
 *
 * ```ts
 * import { DesktopQueueView } from "./DesktopQueueHost.model.js"
 * void DesktopQueueView
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueView extends Context.Service<
  DesktopQueueView,
  {
    readonly queue: Effect.Effect<TaskQueueShape, MainFailure>;
  }
>()($I`DesktopQueueView`) {}

/**
 * Lazy acquisition of the existing executor router after database preparation.
 *
 * **Example** (Read the router port)
 *
 * ```ts
 * import { DesktopQueueRouter } from "./DesktopQueueHost.model.js"
 * void DesktopQueueRouter
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DesktopQueueRouter extends Context.Service<
  DesktopQueueRouter,
  { readonly acquire: Effect.Effect<TaskExecutor["Service"], MainFailure> }
>()($I`DesktopQueueRouter`) {}
