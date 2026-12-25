import { TASK_QUEUE_DDL_V1 } from "@vidbee/db/task-queue";
import { TRANSCRIPT_DDL_V1 } from "@vidbee/db/transcripts";
import { HostFailure as DownloadHostFailure } from "@vidbee/downloader-core/Downloader.errors";
import { DownloadQueue } from "@vidbee/downloader-core/DownloadQueue.service";
import { restoreInstagramProfileGroupCaps } from "@vidbee/downloader-core/InstagramEnqueue.service";
import { restoreBrowserCaptureGroupCap } from "@vidbee/downloader-core/playlist-plan";
import { restoreSocialMediaGroupCaps } from "@vidbee/downloader-core/social-media-service";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { OutputProbe } from "@vidbee/task-queue/OutputProbe.service";
import { ProcessControl } from "@vidbee/task-queue/ProcessControl.service";
import { layer as randomLayer } from "@vidbee/task-queue/QueueRandom.layer";
import { QueueRandom } from "@vidbee/task-queue/QueueRandom.service";
import { layer as timersLayer } from "@vidbee/task-queue/QueueTimers.layer";
import { QueueTimers } from "@vidbee/task-queue/QueueTimers.service";
import { RegistryInspection } from "@vidbee/task-queue/RegistryInspection.service";
import { layerFromShared } from "@vidbee/task-queue/SourceAdmission.layer";
import { SourceAdmission } from "@vidbee/task-queue/SourceAdmission.service";
import { layer as eventsLayer } from "@vidbee/task-queue/TaskEvents.layer";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import { layerMemory } from "@vidbee/task-queue/TaskPersistence.layer";
import { HostFailure as QueueHostFailure } from "@vidbee/task-queue/TaskQueue.errors";
import { internalLayers, layer as queueLayer } from "@vidbee/task-queue/TaskQueue.layer";
import { TaskQueue } from "@vidbee/task-queue/TaskQueue.service";
import { layer as storeLayer } from "@vidbee/task-queue/TaskStore.layer";
import { TRANSCRIPTION_GROUP_KEY } from "@vidbee/task-queue/types";
import { clampMaxConcurrentDownloads, clampMaxConcurrentTranscriptions } from "@vidbee/transcription/concurrency";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Path, layer as pathLayer } from "effect/Path";
import * as Scheduler from "effect/Scheduler";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { layer as powerLayer } from "./DesktopPowerSave.layer.js";
import { DesktopPowerSave } from "./DesktopPowerSave.service.js";
import {
  ConstructionGroup,
  DedicatedBrowserGroup,
  DesktopQueueBlocker,
  DesktopQueueCaps,
  DesktopQueueDatabase,
  DesktopQueueLifecycle,
  DesktopQueueLog,
  DesktopQueueMemory,
  DesktopQueueObservation,
  DesktopQueuePaths,
  DesktopQueuePolicy,
  DesktopQueueProfiles,
  DesktopQueuePublication,
  DesktopQueueRouter,
  DesktopQueueSettings,
  DesktopQueueView,
  decideDownloadCap,
  desktopQueueGraphOptions,
  mergedTasksMessage,
  persistedStartMessage,
  RecoveredStartMessage,
  SqliteFallbackWarning,
} from "./DesktopQueueHost.model.js";
import { DesktopQueueHost } from "./DesktopQueueHost.service.js";
import { MainFailure } from "./MainFailure.errors.js";
import type { InstagramProfileInspector } from "@vidbee/downloader-core/instagram-profile";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type { QueueTraceEvent } from "./DesktopQueueHost.model.js";
import type { DedicatedProfileOwner } from "./DesktopQueueHost.service.js";

const isRecord = (value: unknown): value is { readonly [key: string]: unknown } =>
  typeof value === "object" && value !== null;

const failure = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({
    operation,
    legacyMessage: "queue host failed",
    original,
  });

const carry = (operation: string) => (error: unknown) => {
  if (S.is(MainFailure)(error) || S.is(QueueHostFailure)(error)) return failure(operation, error.original);
  return failure(`queue.${operation}`, error);
};

const asDownload = (operation: string, original: (error: unknown) => unknown) => (error: unknown) =>
  DownloadHostFailure.make({
    operation,
    legacyMessage:
      isRecord(error) && typeof error.legacyMessage === "string" ? error.legacyMessage : "queue request failed",
    cause: original(error),
  });

const tracePart = (value: unknown): string | number | boolean | null =>
  typeof value === "number" || typeof value === "string" || typeof value === "boolean" || value === null ? value : "";

const waitingAbort = (reason: unknown): Error =>
  Object.assign(new Error("The operation was aborted", { cause: reason }), { code: "ABORT_ERR", name: "AbortError" });

/** Adapt the installed queue to native downloader operations and preserve its deduplication identity.
 *
 * **Example** (Use the borrowed queue as its own identity)
 *
 * ```ts
 * import { downloadQueue } from "./DesktopQueueHost.layer.js"
 * export const adapt = (queue: Parameters<typeof downloadQueue>[0]["queue"]) =>
 *   downloadQueue({ queue, identity: queue })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadQueue = ({
  queue,
  identity,
  timing,
  original = (error) => error,
}: {
  readonly queue: TaskQueueShape;
  readonly identity: object;
  readonly timing?: LegacyTiming["Service"] | undefined;
  readonly original?: (error: unknown) => unknown;
}) => {
  const adopt = <A, E>(effect: Effect.Effect<A, E>, point: string) =>
    timing === undefined ? effect : effect.pipe(Effect.onExit(() => timing.turn(point)));
  return DownloadQueue.of({
    add: Effect.fnUntraced(function* (request) {
      return yield* adopt(queue.add(request), "desktop:profile:queue-add").pipe(
        Effect.mapError(asDownload("add", original))
      );
    }),
    get: Effect.fnUntraced(function* (id: string) {
      return yield* queue.get(id);
    }),
    identity,
    list: Effect.fnUntraced(function* (options: { readonly limit: number; readonly cursor: string | null }) {
      return yield* queue.list({ limit: options.limit, cursor: options.cursor });
    }),
    retryManual: Effect.fnUntraced(function* (id: string, options?: Parameters<TaskQueueShape["retryManual"]>[1]) {
      return yield* adopt(queue.retryManual(id, options), "desktop:profile:queue-retry").pipe(
        Effect.mapError(asDownload("retry", original))
      );
    }),
    setMaxPerGroup: Effect.fnUntraced(function* (group: string, maximum: number | null) {
      return yield* adopt(queue.setMaxPerGroup(group, maximum), "desktop:profile:queue-group-cap").pipe(
        Effect.mapError(asDownload("group", original))
      );
    }),
  });
};

const liveConstruction = Effect.fnUntraced(function* (
  queue: TaskQueueShape,
  downloads: unknown,
  transcriptions: unknown
) {
  const group = (name: string, maximum: number) =>
    queue.setMaxPerGroup(name, maximum).pipe(Effect.mapError(carry("group")));
  yield* group(ConstructionGroup.literals[0], 1);
  yield* group(ConstructionGroup.literals[1], 1);
  const downloadCap = clampMaxConcurrentDownloads(downloads);
  const transcriptionCap = clampMaxConcurrentTranscriptions(transcriptions);
  yield* queue.setMaxConcurrency(Math.max(downloadCap, transcriptionCap)).pipe(Effect.mapError(carry("transcription")));
  yield* queue.setMaxPerGroup(TRANSCRIPTION_GROUP_KEY, transcriptionCap).pipe(Effect.mapError(carry("transcription")));
  yield* queue.setMaxConcurrentDownloads(downloadCap).pipe(Effect.mapError(carry("transcription")));
});

const liveRestore = Effect.fnUntraced(function* (queue: TaskQueueShape) {
  const adapter = downloadQueue({ queue, identity: queue });
  const run = <A, E>(effect: Effect.Effect<A, E, DownloadQueue>) =>
    effect.pipe(Effect.provideService(DownloadQueue, adapter), Effect.mapError(carry("restore")));
  yield* run(restoreInstagramProfileGroupCaps());
  yield* run(restoreSocialMediaGroupCaps());
  yield* run(restoreBrowserCaptureGroupCap());
  yield* queue.setMaxPerGroup(DedicatedBrowserGroup.literals[0], 1).pipe(Effect.mapError(carry("group")));
  yield* queue.setMaxPerGroup(DedicatedBrowserGroup.literals[1], 1).pipe(Effect.mapError(carry("group")));
});

/**
 * Cap restoration that calls the ported download and transcription clamps.
 *
 * **Example** (Confirm the live cap layer is a layer)
 *
 * ```ts
 * import { liveCaps } from "./DesktopQueueHost.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(liveCaps) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const liveCaps = Layer.succeed(DesktopQueueCaps, {
  construction: liveConstruction,
  restore: liveRestore,
});

const silentObservation = Layer.succeed(DesktopQueueObservation, {
  event: Effect.fnUntraced(function* (event: QueueTraceEvent) {
    yield* Effect.sync(() => {
      void event;
    });
  }),
});

interface Graph {
  readonly constructionFailure?: Cause.Cause<MainFailure>;
  readonly queue: TaskQueueShape;
}

const make = Effect.fnUntraced(function* () {
  const settings = yield* DesktopQueueSettings;
  const paths = yield* DesktopQueuePaths;
  const database = yield* DesktopQueueDatabase;
  const log = yield* DesktopQueueLog;
  const publication = yield* DesktopQueuePublication;
  const lifecycle = yield* DesktopQueueLifecycle;
  const profiles = yield* DesktopQueueProfiles;
  const policy = yield* DesktopQueuePolicy;
  const observation = yield* DesktopQueueObservation;
  const caps = yield* DesktopQueueCaps;
  const memory = yield* DesktopQueueMemory;
  const power = yield* DesktopPowerSave;
  const blocker = yield* DesktopQueueBlocker;
  const admission = yield* SourceAdmission;
  const executor = yield* TaskExecutor;
  const router = yield* Effect.serviceOption(DesktopQueueRouter);
  const outputProbe = yield* OutputProbe;
  const processControl = yield* ProcessControl;
  const hostRandom = yield* Effect.serviceOption(QueueRandom);
  const hostTimers = yield* Effect.serviceOption(QueueTimers);
  const hostTiming = yield* Effect.serviceOption(LegacyTiming);
  const path = yield* Path;
  const inspection = yield* Effect.serviceOption(RegistryInspection);
  const disposedError = MainFailure.make({
    operation: "dispose",
    legacyMessage: "Desktop queue host is disposed",
    original: new Error("Desktop queue host is disposed"),
  });
  let owners = HashMap.empty<string, DedicatedProfileOwner>();
  let instagram: InstagramProfileInspector["Service"] | undefined;
  let slot: Deferred.Deferred<Graph, MainFailure> | undefined;
  let owned: Scope.Closeable | undefined;
  let starting: Deferred.Deferred<void, MainFailure> | undefined;
  let readyWait = Deferred.makeUnsafe<void, MainFailure>();
  let stopGuard: (() => void) | undefined;
  let attempts = 0;
  let started = false;
  let kernelStartAttempted = false;
  let startSealed = false;
  let stopPrepared = false;
  let ready = false;
  let disposed = false;
  let persistentFlag = false;
  let dbPathValue: string | null = null;
  const note = (event: QueueTraceEvent) => observation.event(event);
  const closeOwned = Effect.fnUntraced(function* () {
    const scope = owned;
    owned = undefined;
    if (scope !== undefined) {
      yield* Scope.close(scope, Exit.void);
      yield* note(["owned-closed"]);
    }
  });
  yield* Effect.addFinalizer(() => closeOwned());
  const profile = Effect.fnUntraced(function* (key: string, load: Effect.Effect<DedicatedProfileOwner, MainFailure>) {
    const existing = HashMap.get(owners, key);
    if (Option.isSome(existing)) return existing.value;
    const created = yield* load;
    owners = HashMap.set(owners, key, created);
    return created;
  });
  const applyCaps = Effect.fnUntraced(function* (queue: TaskQueueShape, downloads: unknown, transcriptions: unknown) {
    yield* note(["group", ConstructionGroup.literals[0], 1]);
    yield* note(["group", ConstructionGroup.literals[1], 1]);
    yield* note(["transcription-caps", tracePart(downloads), tracePart(transcriptions)]);
    yield* caps.construction(queue, downloads, transcriptions);
  });
  const restoreCaps = Effect.fnUntraced(function* (queue: TaskQueueShape) {
    yield* note(["restore", "instagram"]);
    yield* note(["restore", "social"]);
    yield* note(["restore", "capture"]);
    yield* note(["group", DedicatedBrowserGroup.literals[0], 1]);
    yield* note(["group", DedicatedBrowserGroup.literals[1], 1]);
    yield* caps.restore(queue);
  });
  const openPersistent = Effect.fnUntraced(function* () {
    const connection = yield* database.open;
    yield* connection.exec(TASK_QUEUE_DDL_V1);
    yield* connection.exec(TRANSCRIPT_DDL_V1);
    const merged = yield* connection.merge;
    if (merged.merged) yield* log.info(mergedTasksMessage(merged.tasksCopied));
    const persistence = yield* connection.borrow;
    return { path: connection.path, persistence };
  });
  const assemble = Effect.fnUntraced(function* (scope: Scope.Scope) {
    const opened = yield* Effect.exit(openPersistent());
    const persistence = Exit.isSuccess(opened) ? opened.value.persistence : memory.persistence;
    const kind = Exit.isSuccess(opened) ? "sqlite" : "memory";
    if (Exit.isFailure(opened)) {
      persistentFlag = false;
      dbPathValue = null;
      const error = Cause.squash(opened.cause);
      yield* log.warn(SqliteFallbackWarning.literals[0], S.is(MainFailure)(error) ? error.original : error);
    } else {
      persistentFlag = true;
      dbPathValue = opened.value.path;
    }
    const acquiredExecutor = Option.isSome(router) ? yield* router.value.acquire : executor;
    yield* profile("onlyfans", profiles.onlyFans);
    yield* profile("fansly", profiles.fansly);
    const downloads = yield* settings.get("maxConcurrentDownloads");
    const cap = decideDownloadCap(downloads);
    const options = desktopQueueGraphOptions({
      idleQueueKickMs: policy.idleQueueKickMs,
      maxConcurrency: cap,
      resumeOptions: policy.resumeOptions,
      sourceAdmission: true,
    });
    const dependencies = Layer.mergeAll(
      storeLayer,
      eventsLayer,
      persistence,
      layerFromShared(admission),
      Option.isSome(hostTimers) ? Layer.succeed(QueueTimers, hostTimers.value) : timersLayer,
      Option.isSome(hostRandom) ? Layer.succeed(QueueRandom, hostRandom.value) : randomLayer,
      Layer.succeed(OutputProbe, outputProbe),
      Layer.succeed(ProcessControl, processControl),
      Option.isSome(hostTiming) ? Layer.succeed(LegacyTiming, hostTiming.value) : LegacyTiming.layer,
      Layer.succeed(TaskExecutor, acquiredExecutor),
      Layer.succeed(Scheduler.PreventSchedulerYield, true),
      Option.isSome(inspection) ? Layer.succeed(RegistryInspection, inspection.value) : Layer.empty
    );
    const graphLayer = queueLayer(options).pipe(
      Layer.provide(Layer.mergeAll(dependencies, internalLayers(options).pipe(Layer.provide(dependencies))))
    );
    yield* note(["queue-construct", cap, kind]);
    const ownerContext = yield* Effect.context<never>();
    const graphContext = yield* Layer.buildWithScope(graphLayer, scope);
    const context = Context.merge(ownerContext, graphContext);
    const queue = Context.get(context, TaskQueue);
    const acquired = { queue, context, scope };
    if (publication.attach !== undefined) yield* publication.attach(acquired);
    // Base assigns its queue before cap suppliers can reenter the owner.
    if (caps.configure !== undefined && slot !== undefined) yield* Deferred.succeed(slot, acquired);
    const configured = yield* Effect.exit(
      Effect.gen(function* () {
        if (caps.configure !== undefined) yield* caps.configure(queue);
        else {
          const transcriptions = yield* settings.get("maxConcurrentTranscriptions");
          yield* applyCaps(queue, downloads, transcriptions);
        }
        yield* publication.publish(acquired);
      })
    );
    if (Exit.isFailure(configured)) {
      if (caps.configure !== undefined) {
        const retained: Graph = { ...acquired, constructionFailure: configured.cause };
        return retained;
      }
      return yield* Effect.failCause(configured.cause);
    }
    const graph: Graph = acquired;
    return graph;
  });
  const build = Effect.fnUntraced(function* () {
    const scope = Scope.makeUnsafe("sequential");
    owned = scope;
    const built = yield* Effect.exit(assemble(scope));
    if (Exit.isFailure(built)) {
      owned = undefined;
      yield* Scope.close(scope, built);
      return yield* Effect.failCause(built.cause);
    }
    if (disposed) {
      owned = undefined;
      yield* Scope.close(scope, Exit.void);
      return yield* disposedError;
    }
    return built.value;
  });
  const acquire = Effect.fnUntraced(function* () {
    if (disposed) return yield* disposedError;
    const reserved = yield* Effect.sync(() => {
      if (slot !== undefined) return { lead: false as const, deferred: slot };
      const deferred = Deferred.makeUnsafe<Graph, MainFailure>();
      slot = deferred;
      return { lead: true as const, deferred };
    });
    if (!reserved.lead) return yield* Deferred.await(reserved.deferred);
    const exit = yield* build().pipe(Effect.exit);
    if (Exit.isFailure(exit)) {
      yield* Deferred.failCause(reserved.deferred, exit.cause);
      slot = undefined;
      return yield* Effect.failCause(exit.cause);
    }
    yield* Deferred.succeed(reserved.deferred, exit.value);
    if (exit.value.constructionFailure !== undefined) return yield* Effect.failCause(exit.value.constructionFailure);
    return exit.value;
  });
  const initialize = Effect.fnUntraced(function* () {
    const current = yield* acquire();
    attempts += 1;
    yield* note(["start", attempts]);
    kernelStartAttempted = true;
    const recovered = yield* current.queue.start.pipe(Effect.mapError(carry("start")), Effect.exit);
    if (Option.isSome(hostTiming)) yield* hostTiming.value.turn("host.awaitQueueStart");
    yield* recovered;
    yield* restoreCaps(current.queue);
    const counted = yield* Effect.exit(
      Effect.flatMap(database.countTasks, (counted) => log.info(persistedStartMessage(counted.count, counted.path)))
    );
    if (Exit.isFailure(counted)) yield* log.info(RecoveredStartMessage.literals[0]);
    stopGuard = yield* power.startGuard(current.queue, blocker);
    started = true;
    ready = true;
    yield* Deferred.succeed(readyWait, undefined);
  });
  const start = Effect.fnUntraced(function* () {
    if (disposed) return yield* disposedError;
    if (startSealed) return yield* failure("start", new Error("Desktop task queue is shutting down"));
    if (started) return;
    const reserved = yield* Effect.sync(() => {
      if (starting !== undefined) return { lead: false as const, deferred: starting };
      const deferred = Deferred.makeUnsafe<void, MainFailure>();
      starting = deferred;
      return { lead: true as const, deferred };
    });
    if (!reserved.lead) return yield* Deferred.await(reserved.deferred);
    const exit = yield* initialize().pipe(Effect.exit);
    yield* Effect.sync(() => {
      starting = undefined;
    });
    if (Exit.isFailure(exit)) {
      yield* Deferred.failCause(reserved.deferred, exit.cause);
      return yield* Effect.failCause(exit.cause);
    }
    yield* Deferred.succeed(reserved.deferred, undefined);
  });
  const prepareStop = Effect.fnUntraced(function* () {
    if (disposed) return yield* disposedError;
    if (!started) return;
    const guard = stopGuard;
    if (guard !== undefined) guard();
    stopGuard = undefined;
    yield* lifecycle.stopAutoTranscription;
    stopPrepared = true;
  });
  const stopKernel = Effect.fnUntraced(function* () {
    stopPrepared = false;
    const current = yield* acquire();
    yield* note(["stop"]);
    yield* current.queue.stop.pipe(Effect.mapError(carry("stop")));
    kernelStartAttempted = false;
    started = false;
    ready = false;
    readyWait = Deferred.makeUnsafe<void, MainFailure>();
  });
  const stop = Effect.fnUntraced(function* () {
    if (disposed) return yield* disposedError;
    if (!started) return;
    if (!stopPrepared) yield* prepareStop();
    yield* stopKernel();
  });
  const stopAfterStart = Effect.fnUntraced(function* () {
    const startup = starting;
    if (startup !== undefined) yield* Deferred.await(startup).pipe(Effect.exit);
    // The kernel can be running even though recovery or later host setup failed.
    if (!kernelStartAttempted) return;
    const preparation = yield* Effect.exit(stopPrepared ? Effect.void : prepareStop());
    yield* stopKernel();
    yield* preparation;
  });
  const abortWait = (signal: AbortSignal) =>
    Effect.callback<never, MainFailure>((resume) => {
      const fail = () => {
        resume(Effect.fail(failure("waitReady", waitingAbort(signal.reason))));
      };
      if (signal.aborted) {
        fail();
        return Effect.void;
      }
      signal.addEventListener("abort", fail, { once: true });
      return Effect.sync(() => {
        signal.removeEventListener("abort", fail);
      });
    });
  const waitReady = Effect.fnUntraced(function* (signal: AbortSignal) {
    if (disposed) return yield* disposedError;
    yield* Effect.try({
      try: () => {
        signal.throwIfAborted();
      },
      catch: (error) => failure("waitReady", error),
    });
    const waiting = yield* Effect.sync(() => ({ ready, deferred: readyWait }));
    if (waiting.ready) return;
    yield* Deferred.await(waiting.deferred).pipe(Effect.raceFirst(abortWait(signal)));
  });
  const downloadDir = Effect.fnUntraced(function* () {
    const configured = yield* settings.get("downloadPath");
    if (typeof configured === "string" && Str.trim(configured).length > 0) return configured;
    const downloads = yield* paths.downloads;
    return path.join(downloads, "VidBee");
  });
  const instagramProfiles = Effect.fnUntraced(function* () {
    if (instagram !== undefined) return instagram;
    instagram = yield* profiles.instagram;
    return instagram;
  });
  const stopProfileMappings = Effect.fnUntraced(function* () {
    if (disposed) return yield* disposedError;
    yield* instagram === undefined ? Effect.void : instagram.stop;
    const onlyFans = HashMap.get(owners, "onlyfans");
    yield* Option.isSome(onlyFans) ? onlyFans.value.stop : Effect.void;
    const fansly = HashMap.get(owners, "fansly");
    yield* Option.isSome(fansly) ? fansly.value.stop : Effect.void;
  });
  const dispose = Effect.fnUntraced(function* () {
    if (disposed) return;
    disposed = true;
    started = false;
    ready = false;
    const guard = stopGuard;
    stopGuard = undefined;
    if (guard !== undefined) guard();
    yield* Deferred.fail(readyWait, disposedError).pipe(Effect.ignore);
    yield* closeOwned();
  });
  const host = DesktopQueueHost.of({
    queue: Effect.map(acquire(), (current) => current.queue),
    admission: Effect.succeed(admission),
    downloadDir: downloadDir(),
    fanslyProfiles: profile("fansly", profiles.fansly),
    onlyFansProfiles: profile("onlyfans", profiles.onlyFans),
    instagramProfiles: instagramProfiles(),
    start: start(),
    sealStart: Effect.sync(() => {
      startSealed = true;
      return starting !== undefined || kernelStartAttempted;
    }),
    prepareStop: prepareStop(),
    stop: stop(),
    stopAfterStart: stopAfterStart(),
    waitReady,
    persistent: Effect.sync(() => persistentFlag),
    dbPath: Effect.sync(() => dbPathValue),
    applyConcurrency: Effect.flatMap(acquire(), (current) =>
      caps.configure !== undefined
        ? caps.configure(current.queue)
        : Effect.flatMap(settings.get("maxConcurrentDownloads"), (downloads) =>
            Effect.flatMap(settings.get("maxConcurrentTranscriptions"), (transcriptions) =>
              applyCaps(current.queue, downloads, transcriptions).pipe(Effect.ignore)
            )
          )
    ),
    rawProfileStops: profiles.rawStops,
    stopProfileMappings: stopProfileMappings(),
    dispose: Effect.uninterruptible(dispose()),
  });
  return {
    host,
    view: DesktopQueueView.of({ queue: Effect.map(acquire(), (current) => current.queue) }),
  };
});

/**
 * Lazy queue host. Supply the root ports, the shared admission owner, and the executor.
 * This layer allocates one graph on the first acquisition.
 *
 * **Example** (Confirm the base layer is a layer)
 *
 * ```ts
 * import { base } from "./DesktopQueueHost.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(base) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const base = Layer.unwrap(
  Effect.map(make(), (services) =>
    Layer.mergeAll(Layer.succeed(DesktopQueueHost, services.host), Layer.succeed(DesktopQueueView, services.view))
  )
).pipe(Layer.provide(pathLayer));

/**
 * Base host plus the live cap restorers, power-save guard, runners, memory fallback, and today's idle interval.
 * Database, settings, profiles, admission, and the executor remain for lane I.
 *
 * **Example** (Confirm the host layer is a layer)
 *
 * ```ts
 * import { layer } from "./DesktopQueueHost.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(layer) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = base.pipe(
  Layer.provide(liveCaps),
  Layer.provide(powerLayer),
  Layer.provide(silentObservation),
  Layer.provide(Layer.succeed(DesktopQueueMemory, { persistence: layerMemory })),
  Layer.provide(Layer.succeed(DesktopQueuePolicy, { idleQueueKickMs: 15000 }))
);
