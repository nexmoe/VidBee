import { shouldUseGalleryDl, sourceContextOptions } from "@vidbee/downloader-core";
import { isMappedProfilePostUrl } from "@vidbee/downloader-core/mapped-profile-source";
import { planPlaylistDownloadOrder, playlistEntryGroupKey } from "@vidbee/downloader-core/playlist-plan";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { dual, pipe } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as P from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { parsePartyProfile } from "../../shared/PartySourceUrls.model.js";
import { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
import type { resolveDownloadTaskKind } from "@vidbee/downloader-core";
import type { DownloadRuntimeSettings } from "@vidbee/downloader-core/Download.model";
import type { SocialMappedProfile } from "@vidbee/downloader-core/ProfilePersistence.model";
import type { resolveSocialSource, SocialMediaOptions } from "@vidbee/downloader-core/social-media";
import type { SocialMediaDownloadRequest } from "@vidbee/downloader-core/social-media-service";
import type { Task, TaskStatus } from "@vidbee/task-queue/Task.model";
import type { AddTaskRequest } from "@vidbee/task-queue/TaskQueue.model";
import type {
  AppSettings,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
} from "../../shared/types/index.js";
import type { MainFailure } from "./MainFailure.errors.js";
import type { applyAutoVideoDownloadPath } from "./path-resolver.js";

type ControlFailure = { readonly original: unknown };
type ControlFailureMapper<E> = (operation: string, original: unknown) => E;
const rawControlFailure = (operation: string, original: unknown) => LegacyOwnerRejection.make({ operation, original });
const adoptControlHost = <A, E>(operation: string, run: () => Promise<A>, failure: ControlFailureMapper<E>) =>
  Effect.tryPromise({ try: () => Promise.resolve(run()), catch: (original) => failure(operation, original) });

// Admission receives encoded social options; buildTaskInput parses them at the original boundary.
type DownloadOptions = typeof import("../../shared/types/Desktop.model.js").DownloadOptions.Encoded;

const startHostBody = (operation: string, run: () => Promise<void>, onError: (error: unknown) => void) =>
  Effect.try({
    try: () => {
      void run().catch(onError);
    },
    catch: (original) => carry(operation, original),
  });

/**
 * Start one host action synchronously and observe its eventual rejection without awaiting it.
 * A synchronous throw still fails the caller; the rejection callback runs on the host Promise turn.
 *
 * **Example** (Create a detached primitive action)
 *
 * ```ts
 * import { startHost } from "./DownloadsControl.driver.js";
 * const action = startHost("pause", () => Promise.resolve(), () => {});
 * void action;
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const startHost: {
  (
    run: () => Promise<void>,
    onError: (error: unknown) => void
  ): (operation: string) => Effect.Effect<void, MainFailure>;
  (operation: string, run: () => Promise<void>, onError: (error: unknown) => void): Effect.Effect<void, MainFailure>;
} = Object.defineProperty(dual(3, startHostBody), "name", { value: "startHost" });

/**
 * Preserve the Promise continuation between each legacy cancel-all acknowledgement.
 *
 * **Example** (Resume on the next host microtask)
 *
 * ```ts
 * import { controlTurn } from "./DownloadsControl.driver.js";
 * const continuation = controlTurn;
 * void continuation;
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const controlTurn: Effect.Effect<void> = Effect.callback((resume) => {
  queueMicrotask(() => resume(Effect.void));
});

/**
 * Existing cancellation file owner and queue primitives borrowed by cleanup.
 *
 * @category models
 * @since 0.0.0
 */
export interface CancelledPartsHost {
  readonly deleteParts: (directory: string, basenames: ReadonlyArray<string>) => Promise<unknown>;
  readonly getTaskLog: (id: string) => Promise<string | null>;
  readonly targets: (input: {
    readonly downloadDir: string;
    readonly filePath: string | null | undefined;
    readonly log: string | null;
    readonly outputTemplate: string | null;
  }) => ReadonlyArray<{ readonly directory: string; readonly basenames: ReadonlyArray<string> }>;
  readonly warn: (message: string, original: unknown) => void;
}

/**
 * Remove partials serially after cancellation, with the historical subtitle guard
 * and one warning boundary around log lookup, target planning and deletion.
 *
 * **Example** (Read the cancellation cleanup program)
 *
 * ```ts
 * import { removeCancelledPartialFiles } from "./DownloadsControl.driver.js";
 * void removeCancelledPartialFiles;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const removeCancelledPartialFiles = Effect.fnUntraced(function* (
  task: Readonly<Task>,
  host: CancelledPartsHost
) {
  const operation = "Downloads.removeCancelledPartialFiles";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => carry(operation, original) });
  const subtitles = yield* sync(() => task.kind === "subtitles");
  if (subtitles) return;
  const cleanup = Effect.fnUntraced(function* () {
    const options = yield* sync(() => task.input.options ?? {});
    const configured = yield* sync(() => {
      let directory = "";
      if (typeof options.customDownloadPath === "string") directory = options.customDownloadPath;
      else if (typeof options.downloadPath === "string") directory = options.downloadPath;
      return Str.trim(directory);
    });
    const log = yield* tryHost(operation, () => host.getTaskLog(task.id));
    const targets = yield* sync(() =>
      host.targets({
        downloadDir: configured,
        filePath: task.output?.filePath,
        log,
        outputTemplate: typeof options.customFilenameTemplate === "string" ? options.customFilenameTemplate : null,
      })
    );
    for (const target of targets) {
      yield* tryHost(operation, () => host.deleteParts(target.directory, target.basenames));
    }
  });
  yield* cleanup().pipe(
    Effect.catch((failure) =>
      sync(() => host.warn("download-facade: failed to remove cancelled partial files", failure.original))
    )
  );
});

/**
 * Primitive settings and codec capabilities for the existing task-input boundary.
 *
 * @category models
 * @since 0.0.0
 */
export interface TaskInputHost {
  readonly parseSocialOptions: (value: unknown) => SocialMediaOptions;
  readonly readSettings: () => AppSettings;
  readonly resolveKind: typeof resolveDownloadTaskKind;
  readonly resolveSource: typeof resolveSocialSource;
  readonly runtimeSettings: (settings: AppSettings) => DownloadRuntimeSettings;
}

const trimOptional = (value: string | null | undefined): string | undefined =>
  value == null ? undefined : Str.trim(value);

const buildDownloadTaskInputBody = (id: string, options: DownloadOptions, host: TaskInputHost) => {
  const settings = host.readSettings();
  const downloadPath = trimOptional(options.customDownloadPath) || settings.downloadPath || "";
  return {
    url: options.url,
    kind: P.isTruthy(options.singleVideo) ? options.type : host.resolveKind(options.url, options.type),
    subscriptionId: options.subscriptionId,
    title: options.title,
    thumbnail: options.thumbnail,
    options: {
      type: options.type,
      singleVideo: options.singleVideo,
      socialMedia: P.isTruthy(host.resolveSource(options.url))
        ? host.parseSocialOptions(options.socialMedia ?? {})
        : undefined,
      sourceMediaKind:
        P.isTruthy(host.resolveSource(options.url)) && !P.isTruthy(options.singleVideo)
          ? options.socialMedia?.media === "images"
            ? "image"
            : options.socialMedia?.media === "videos"
              ? "video"
              : "mixed"
          : undefined,
      format: options.format,
      audioFormat: options.audioFormat,
      audioFormatIds: options.audioFormatIds,
      startTime: options.startTime,
      endTime: options.endTime,
      customDownloadPath: options.customDownloadPath || downloadPath,
      customFilenameTemplate: options.customFilenameTemplate,
      containerFormat: options.containerFormat,
      settings: host.runtimeSettings(settings),
      clientId: id,
      origin: options.origin ?? "manual",
      tags: options.tags,
      downloadPath,
      description: options.description,
      channel: options.channel,
      uploader: options.uploader,
      viewCount: options.viewCount,
      duration: options.duration,
      selectedFormat: options.selectedFormat,
      batchId: options.batchId,
      batchKind: P.isTruthy(options.batchId) ? "social-media" : undefined,
      batchTitle: options.batchTitle,
      batchOrder: options.batchOrder,
    },
  };
};

/**
 * Construct queue input without dropping explicit undefined properties or the
 * original metadata, array and selected-format references.
 *
 * **Example** (Read the shared task-input builder)
 *
 * ```ts
 * import { buildDownloadTaskInput } from "./DownloadsControl.driver.js";
 * void buildDownloadTaskInput;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const buildDownloadTaskInput: {
  (options: DownloadOptions, host: TaskInputHost): (id: string) => ReturnType<typeof buildDownloadTaskInputBody>;
  (id: string, options: DownloadOptions, host: TaskInputHost): ReturnType<typeof buildDownloadTaskInputBody>;
} = Object.defineProperty(dual(3, buildDownloadTaskInputBody), "name", { value: "buildDownloadTaskInput" });
/**
 * Borrow the existing directory reservation owner and synchronous filesystem.
 * The commit capability stores the successor of the selected index.
 *
 * @category models
 * @since 0.0.0
 */
export interface SequentialFilenameHost {
  readonly commit: (directory: string, selectedIndex: number) => void;
  readonly listNames: (directory: string) => ReadonlyArray<string>;
  readonly readSettings: () => AppSettings;
  readonly reserved: (directory: string) => number | undefined;
}

const reserveDownloadIndexBody = (directory: string, host: SequentialFilenameHost): number => {
  let max = -1;
  try {
    for (const name of host.listNames(directory)) {
      const match = /^(\d+)\./.exec(name);
      if (match === null) continue;
      const index = Number.parseInt(match[1] ?? "", 10);
      if (Number.isFinite(index) && index > max) max = index;
    }
  } catch {
    // The historical directory scan treats missing/unreadable destinations as empty.
  }
  const reserved = host.reserved(directory) ?? 0;
  const next = Math.max(max + 1, reserved);
  host.commit(directory, next);
  return next;
};

/**
 * Select the next filename from both current directory contents and the borrowed
 * reservation owner, treating an unreadable directory as empty.
 *
 * **Example** (Read sequential selection)
 *
 * ```ts
 * import { reserveDownloadIndex } from "./DownloadsControl.driver.js";
 * void reserveDownloadIndex;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const reserveDownloadIndex: {
  (host: SequentialFilenameHost): (directory: string) => ReturnType<typeof reserveDownloadIndexBody>;
  (directory: string, host: SequentialFilenameHost): ReturnType<typeof reserveDownloadIndexBody>;
} = Object.defineProperty(dual(2, reserveDownloadIndexBody), "name", { value: "reserveDownloadIndex" });
const applyDownloadSequentialFilenameBody = (
  options: DownloadOptions,
  host: SequentialFilenameHost
): DownloadOptions => {
  const settings = host.readSettings();
  if (!P.isTruthy(settings.sequentialFilenames) || P.isTruthy(trimOptional(options.customFilenameTemplate)))
    return options;
  const directory = trimOptional(options.customDownloadPath) || settings.downloadPath || "";
  if (directory.length === 0) return options;
  return { ...options, customFilenameTemplate: `${reserveDownloadIndex(directory, host)}.%(ext)s` };
};

/**
 * Preserve identity for explicit templates, disabled numbering and empty paths;
 * otherwise reserve once and attach the sequential output template.
 *
 * **Example** (Read sequential filename preparation)
 *
 * ```ts
 * import { applyDownloadSequentialFilename } from "./DownloadsControl.driver.js";
 * void applyDownloadSequentialFilename;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const applyDownloadSequentialFilename: {
  (host: SequentialFilenameHost): (options: DownloadOptions) => ReturnType<typeof applyDownloadSequentialFilenameBody>;
  (options: DownloadOptions, host: SequentialFilenameHost): ReturnType<typeof applyDownloadSequentialFilenameBody>;
} = Object.defineProperty(dual(2, applyDownloadSequentialFilenameBody), "name", {
  value: "applyDownloadSequentialFilename",
});

/**
 * Existing metadata owner and synchronous providers used by awaited preparation.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadPreparationHost extends TaskInputHost {
  readonly applyPath: typeof applyAutoVideoDownloadPath;
  readonly hydrate: (options: DownloadOptions) => Promise<DownloadOptions>;
  readonly mkdir: (directory: string) => void;
  readonly warn: (message: string, original: unknown) => void;
}

/**
 * Hydrate eligible media, resolve its destination, create that directory and
 * snapshot task input in the original order. Directory failures only warn.
 *
 * **Example** (Read awaited admission preparation)
 *
 * ```ts
 * import { prepareDownloadInput } from "./DownloadsControl.driver.js";
 * void prepareDownloadInput;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const prepareDownloadInput = Effect.fnUntraced(function* (
  id: string,
  options: DownloadOptions,
  host: DownloadPreparationHost,
  adopt: (run: () => DownloadOptions | Promise<DownloadOptions>) => Promise<DownloadOptions>
) {
  const operation = "Downloads.prepareDownloadInput";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => carry(operation, original) });
  // Keep the async-return adoption at this Promise-provider boundary. A fixed
  // number of yields cannot preserve both resolved and held provider timing.
  const hydrated = yield* tryHost(operation, () =>
    adopt(() => (host.resolveKind(options.url, options.type) === options.type ? host.hydrate(options) : options))
  );
  const resolved = yield* sync(() => host.applyPath(hydrated, host.readSettings()));
  yield* sync(() => {
    const directory = resolved.customDownloadPath;
    if (directory === undefined || directory.length === 0) return;
    try {
      host.mkdir(directory);
    } catch (original) {
      host.warn("download-facade: failed to ensure download directory", original);
    }
  });
  return yield* sync(() => buildDownloadTaskInput(id, resolved, host));
});

/**
 * Borrow pending-state identity, queue operations and publication from the
 * existing facade owner. Acquisition callbacks preserve receiver binding.
 *
 * @category models
 * @since 0.0.0
 */
export interface InteractiveDownloadHost extends DownloadPreparationHost, SequentialFilenameHost {
  readonly acquireAdd: () => (
    request: import("@vidbee/task-queue/TaskQueue.model").AddTaskRequest
  ) => Promise<{ readonly id: string }>;
  readonly cancel: (id: string) => Promise<void>;
  readonly cancelled: () => boolean;
  readonly emitError: (id: string, error: Error) => void;
  readonly emitRemoved: (id: string) => void;
  readonly error: (message: string, original: unknown) => void;
  readonly expand: (url: string) => Promise<string>;
  readonly finalize: () => void;
  readonly priority: NonNullable<import("@vidbee/task-queue/TaskQueue.model").AddTaskRequest["priority"]>;
  readonly startQueue: () => Promise<void>;
}

/**
 * Continue an already published and registered optimistic start. Cancellation
 * checks bracket each admitted host await, and identity cleanup always runs.
 *
 * **Example** (Read the interactive continuation)
 *
 * ```ts
 * import { continueInteractiveDownload } from "./DownloadsControl.driver.js";
 * void continueInteractiveDownload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const continueInteractiveDownload = Effect.fnUntraced(function* (
  id: string,
  options: DownloadOptions,
  host: InteractiveDownloadHost,
  adopt: (run: () => DownloadOptions | Promise<DownloadOptions>) => Promise<DownloadOptions>
) {
  const operation = "Downloads.continueInteractiveDownload";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => carry(operation, original) });
  const work = Effect.fnUntraced(function* () {
    yield* tryHost(operation, () => host.startQueue());
    if (yield* sync(() => host.cancelled())) return;
    const snapshot = yield* sync(() => ({ ...options }));
    const url = yield* tryHost(operation, () => host.expand(options.url));
    const resolvedOptions = { ...snapshot, url };
    if (yield* sync(() => host.cancelled())) return;
    const hydrated = yield* tryHost(operation, () =>
      adopt(() =>
        host.resolveKind(resolvedOptions.url, resolvedOptions.type) === resolvedOptions.type
          ? host.hydrate(resolvedOptions)
          : resolvedOptions
      )
    );
    if (yield* sync(() => host.cancelled())) return;
    const pathResolved = yield* sync(() =>
      P.isTruthy(host.resolveSource(hydrated.url)) && !P.isTruthy(hydrated.singleVideo)
        ? hydrated
        : host.applyPath(hydrated, host.readSettings())
    );
    const finalOptions = yield* sync(() => applyDownloadSequentialFilename(pathResolved, host));
    yield* sync(() => {
      const directory = finalOptions.customDownloadPath;
      if (directory === undefined || directory.length === 0) return;
      try {
        host.mkdir(directory);
      } catch (original) {
        host.warn("download-facade: failed to ensure download directory", original);
      }
    });
    const add = yield* sync(() => host.acquireAdd());
    const result = yield* tryHost(operation, () =>
      add({
        id,
        input: buildDownloadTaskInput(id, finalOptions, host),
        groupKey:
          P.isTruthy(host.resolveSource(finalOptions.url)) && !P.isTruthy(finalOptions.singleVideo)
            ? `social:${host.resolveSource(finalOptions.url)?.platform}`
            : undefined,
        priority: host.priority,
      })
    );
    if (yield* sync(() => result.id !== id)) {
      yield* sync(() => host.emitRemoved(id));
      return;
    }
    if (yield* sync(() => host.cancelled())) yield* tryHost(operation, () => host.cancel(id));
  });
  yield* work().pipe(
    Effect.catch((failure) =>
      sync(() => {
        if (host.cancelled()) return;
        host.error("download-facade: startDownload failed", failure.original);
        host.emitError(id, failure.original instanceof Error ? failure.original : new Error(String(failure.original)));
      })
    ),
    Effect.ensuring(Effect.sync(() => host.finalize()))
  );
});

/**
 * Read only the existing queue and pending owner during synchronous admission.
 *
 * @category models
 * @since 0.0.0
 */
export interface InteractiveAdmissionHost {
  readonly duplicateExists: (input: import("@vidbee/task-queue/Task.model").TaskInput) => boolean;
  readonly pendingExists: (id: string) => boolean;
  readonly pendingIdentities: () => ReadonlyArray<{ readonly identity: string | null }>;
  readonly taskExists: (id: string) => boolean;
}

const canAdmitInteractiveDownloadBody = (
  id: string,
  input: import("@vidbee/task-queue/Task.model").TaskInput,
  identity: string | null,
  host: InteractiveAdmissionHost
): boolean =>
  !(
    host.taskExists(id) ||
    host.duplicateExists(input) ||
    host.pendingExists(id) ||
    (P.isTruthy(identity) && Arr.some(host.pendingIdentities(), (pending) => pending.identity === identity))
  );

/**
 * Reject persisted and pending duplicates in the original short-circuit order,
 * before any optimistic publication or metadata work.
 *
 * **Example** (Read the synchronous admission predicate)
 *
 * ```ts
 * import { canAdmitInteractiveDownload } from "./DownloadsControl.driver.js";
 * void canAdmitInteractiveDownload;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const canAdmitInteractiveDownload: {
  (
    input: import("@vidbee/task-queue/Task.model").TaskInput,
    identity: string | null,
    host: InteractiveAdmissionHost
  ): (id: string) => boolean;
  (
    id: string,
    input: import("@vidbee/task-queue/Task.model").TaskInput,
    identity: string | null,
    host: InteractiveAdmissionHost
  ): boolean;
} = Object.defineProperty(dual(4, canAdmitInteractiveDownloadBody), "name", { value: "canAdmitInteractiveDownload" });

/**
 * Primitive observations and writes borrowed from the existing optimistic row owner.
 * The continuation starts only after publication and registration both succeed.
 *
 * @category models
 * @since 0.0.0
 */
export interface InteractiveStartHost<Options> extends InteractiveAdmissionHost {
  readonly build: (id: string, options: Options) => import("@vidbee/task-queue/Task.model").TaskInput;
  readonly continue: (id: string, options: Options, pending: { cancelled: boolean; identity: string | null }) => void;
  readonly identity: (input: import("@vidbee/task-queue/Task.model").TaskInput) => string | null;
  readonly queued: (id: string, options: Options) => void;
  readonly register: (id: string, pending: { cancelled: boolean; identity: string | null }) => void;
  readonly restore: () => void;
}

const startInteractiveDownloadBody = <Options>(
  id: string,
  options: Options,
  host: InteractiveStartHost<Options>
): boolean => {
  host.restore();
  const input = host.build(id, options);
  const identity = host.identity(input);
  if (!canAdmitInteractiveDownload(id, input, identity, host)) return false;
  host.queued(id, options);
  const pending = { cancelled: false, identity };
  host.register(id, pending);
  host.continue(id, options, pending);
  return true;
};

/**
 * Own the synchronous start sequence, including same-stack duplicate rejection,
 * optimistic publication before pending registration, and continuation admission.
 * Callback failures escape unchanged before any subsequent stage can run.
 *
 * **Example** (Read the synchronous start owner)
 *
 * ```ts
 * import { startInteractiveDownload } from "./DownloadsControl.driver.js";
 * void startInteractiveDownload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const startInteractiveDownload: {
  <Options>(options: Options, host: InteractiveStartHost<Options>): (id: string) => boolean;
  <Options>(id: string, options: Options, host: InteractiveStartHost<Options>): boolean;
} = Object.defineProperty(dual(3, startInteractiveDownloadBody), "name", { value: "startInteractiveDownload" });

const activeReadStatuses = HashSet.fromIterable<TaskStatus>([
  "queued",
  "running",
  "processing",
  "paused",
  "retry-scheduled",
]);

/**
 * Borrow queue reads, projection and diagnostics from the existing facade owner.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadReadsHost<Item extends { readonly createdAt: number }> {
  readonly applyConcurrency: () => void;
  readonly debug: (message: string, details: { readonly id: string; readonly updates: Partial<Item> }) => void;
  readonly isLibrary: (kind: Task["kind"]) => boolean;
  readonly list: (options: { readonly limit: number; readonly cursor: string | null }) => {
    readonly tasks: ReadonlyArray<Readonly<Task>>;
    readonly nextCursor: string | null;
  };
  readonly project: (task: Readonly<Task>) => Item;
  readonly stats: () => { readonly running: number; readonly queued: number };
}

/**
 * Share synchronous facade reads and settings diagnostics without adding a Promise boundary.
 *
 * **Example** (Read the shared synchronous programs)
 *
 * ```ts
 * import { makeDownloadReads } from "./DownloadsControl.driver.js";
 * void makeDownloadReads;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeDownloadReads = <Item extends { readonly createdAt: number }>(host: DownloadReadsHost<Item>) => ({
  getQueueStatus: (): { active: number; pending: number } => {
    const stats = host.stats();
    return { active: stats.running, pending: stats.queued };
  },
  getActiveDownloads: (): Item[] => {
    const active: Item[] = [];
    let cursor: string | null = null;
    do {
      const page = host.list({ limit: 200, cursor });
      for (const task of page.tasks) {
        if (HashSet.has(activeReadStatuses, task.status) && host.isLibrary(task.kind)) active.push(host.project(task));
      }
      cursor = page.nextCursor;
    } while (cursor);
    return active.sort((a, b) => b.createdAt - a.createdAt);
  },
  updateMaxConcurrent: (max: number): void => {
    if (typeof max !== "number" || max <= 0) return;
    host.applyConcurrency();
  },
  updateDownloadInfo: (id: string, updates: Partial<Item>): void => {
    if (Record.keys(updates).length === 0) return;
    host.debug("download-facade: updateDownloadInfo dropped", { id, updates });
  },
});

/**
 * Existing queue primitives for pause, resume and retry; getters retain acquisition order.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadControlsHost {
  readonly add: (request: { readonly input: Task["input"]; readonly groupKey: Task["groupKey"] }) => Promise<unknown>;
  readonly completedSocial: (task: Readonly<Task> | undefined) => boolean;
  readonly error: (message: string, original: unknown) => void;
  readonly getTask: (id: string) => Readonly<Task> | undefined;
  readonly pause: (id: string, reason: string) => Promise<void>;
  readonly restore: () => void;
  readonly resume: (id: string) => Promise<void>;
  readonly retry: (id: string, options: Task["input"]["options"]) => Promise<void>;
  readonly settings: () => DownloadRuntimeSettings;
  readonly start: () => Promise<void>;
}

const pauseOrResumeBody = (id: string, pause: boolean, host: DownloadControlsHost): boolean => {
  if (!canControlDownload(id, host)) return false;
  if (pause) {
    void host.pause(id, "user").catch((original) => {
      host.error("download-facade: pauseDownload failed", original);
    });
  } else {
    void host.resume(id).catch((original) => {
      host.error("download-facade: resumeDownload failed", original);
    });
  }
  return true;
};

/**
 * Acknowledge existence synchronously and observe the detached primitive rejection.
 *
 * **Example** (Read the control owner)
 *
 * ```ts
 * import { pauseOrResumeDownload } from "./DownloadsControl.driver.js";
 * void pauseOrResumeDownload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const pauseOrResumeDownload: {
  (pause: boolean, host: DownloadControlsHost): (id: string) => boolean;
  (id: string, pause: boolean, host: DownloadControlsHost): boolean;
} = dual(3, pauseOrResumeBody);

const spreadSavedSettings = (value: unknown): object => {
  if (typeof value === "string") return value.length === 0 ? {} : { ...Str.split(value, "") };
  if (typeof value === "function") return { ...value };
  return typeof value === "object" && value !== null ? { ...value } : {};
};

/**
 * Retry with current authentication, retaining completed-social admission and saved options.
 *
 * **Example** (Read the shared retry program)
 *
 * ```ts
 * import { retryDownloadTask } from "./DownloadsControl.driver.js";
 * void retryDownloadTask;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
const retryDownloadTaskWith = Effect.fnUntraced(function* <F extends ControlFailure>(
  id: string,
  host: DownloadControlsHost,
  failure: ControlFailureMapper<F>
) {
  const adopt = <Value>(operation: string, run: () => Promise<Value>) => adoptControlHost(operation, run, failure);
  const operation = "Downloads.retryDownload";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => failure(operation, original) });
  yield* sync(() => host.restore());
  yield* adopt(operation, () => host.start());
  const task = yield* sync(() => host.getTask(id));
  if (yield* sync(() => host.completedSocial(task))) {
    if (task === undefined) return false;
    yield* adopt(operation, () =>
      host.add({
        input: { ...task.input, options: { ...task.input.options, settings: host.settings() } },
        groupKey: task.groupKey,
      })
    );
    return true;
  }
  if (task === undefined || (task.status !== "failed" && task.status !== "cancelled")) return false;
  const saved = yield* sync(() => {
    const options = task.input.options ?? {};
    return { options, previousSettings: options.settings ?? {} };
  });
  const current = yield* sync(() => host.settings());
  yield* adopt(operation, () =>
    host.retry(id, {
      ...saved.options,
      settings: {
        ...spreadSavedSettings(saved.previousSettings),
        ...(current.tiktokSignIn !== undefined ||
        (P.isObject(saved.previousSettings) && "tiktokSignIn" in saved.previousSettings)
          ? { tiktokSignIn: current.tiktokSignIn ?? "auto" }
          : {}),
        browserForCookies: current.browserForCookies,
        cookiesPath: current.cookiesPath,
        proxy: current.proxy,
      },
    })
  );
  return true;
});

/**
 * Runs the shared control algorithm with the existing native failure carrier.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { retryDownloadTask } from "./DownloadsControl.driver.js";
 * void retryDownloadTask;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const retryDownloadTask = Effect.fnUntraced(function* (id: string, host: DownloadControlsHost) {
  return yield* retryDownloadTaskWith(id, host, carry);
});

/**
 * Runs the selected control algorithm retaining raw escaping host failures and recovery diagnostics.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { retryDownloadTaskRaw } from "./DownloadsControl.driver.js";
 * void retryDownloadTaskRaw;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const retryDownloadTaskRaw = Effect.fnUntraced(function* (id: string, host: DownloadControlsHost) {
  return yield* retryDownloadTaskWith(id, host, rawControlFailure);
});

/**
 * Subscribe once and test existence before any detached control primitive runs.
 *
 * **Example** (Read the synchronous admission decision)
 *
 * ```ts
 * import { canControlDownload } from "./DownloadsControl.driver.js";
 * void canControlDownload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const canControlDownload: {
  (host: DownloadControlsHost): (id: string) => boolean;
  (id: string, host: DownloadControlsHost): boolean;
} = dual(2, (id: string, host: DownloadControlsHost) => {
  host.restore();
  return P.isTruthy(host.getTask(id));
});

/**
 * Borrow the facade's existing pending registry and durable queue cancellation.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadCancellationHost {
  readonly cancel: (id: string, reason: string) => Promise<void>;
  readonly deletePending: (id: string) => void;
  readonly emitCancelled: (id: string) => void;
  readonly error: (message: string, original: unknown) => void;
  readonly getTask: (id: string) => Readonly<Task> | undefined;
  readonly pending: (id: string) => { cancelled: boolean } | undefined;
  readonly restore: () => void;
}

/**
 * Cancel a pending identity synchronously, or await persisted queue cancellation.
 *
 * **Example** (Read the shared cancellation owner)
 *
 * ```ts
 * import { cancelDownloadTask } from "./DownloadsControl.driver.js";
 * void cancelDownloadTask;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
const cancelDownloadTaskWith = Effect.fnUntraced(function* <F extends ControlFailure>(
  id: string,
  host: DownloadCancellationHost,
  failure: ControlFailureMapper<F>
) {
  const adopt = <Value>(operation: string, run: () => Promise<Value>) => adoptControlHost(operation, run, failure);
  const operation = "Downloads.cancelDownload";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => failure(operation, original) });
  yield* sync(() => host.restore());
  const pending = yield* sync(() => host.pending(id));
  if (P.isTruthy(pending)) {
    yield* sync(() => {
      if (pending === undefined) return;
      pending.cancelled = true;
      host.deletePending(id);
      host.emitCancelled(id);
    });
    return true;
  }
  const task = yield* sync(() => host.getTask(id));
  if (!P.isTruthy(task)) return false;
  return yield* adopt(operation, () => host.cancel(id, "user")).pipe(
    Effect.as(true),
    Effect.catch((failure) =>
      sync(() => {
        host.error("download-facade: cancelDownload failed", failure.original);
        return false;
      })
    )
  );
});

/**
 * Runs the shared control algorithm with the existing native failure carrier.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { cancelDownloadTask } from "./DownloadsControl.driver.js";
 * void cancelDownloadTask;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const cancelDownloadTask = Effect.fnUntraced(function* (id: string, host: DownloadCancellationHost) {
  return yield* cancelDownloadTaskWith(id, host, carry);
});

/**
 * Runs the selected control algorithm retaining raw escaping host failures and recovery diagnostics.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { cancelDownloadTaskRaw } from "./DownloadsControl.driver.js";
 * void cancelDownloadTaskRaw;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const cancelDownloadTaskRaw = Effect.fnUntraced(function* (id: string, host: DownloadCancellationHost) {
  return yield* cancelDownloadTaskWith(id, host, rawControlFailure);
});

const cancellationNonTerminal = HashSet.fromIterable<TaskStatus>([
  "queued",
  "running",
  "processing",
  "paused",
  "retry-scheduled",
]);

/**
 * Snapshot accessors over the existing active and pending owners.
 *
 * @category models
 * @since 0.0.0
 */
export interface CancelAllHost {
  readonly active: () => ReadonlyArray<{ readonly id: string }>;
  readonly getTask: (id: string) => Readonly<Task> | undefined;
  readonly pendingIds: () => ReadonlyArray<string>;
}

/**
 * Cancel the ordered union serially and count failed nonterminal rows after acknowledgement.
 *
 * **Example** (Read the serial cancellation owner)
 *
 * ```ts
 * import { cancelAllDownloadTasks } from "./DownloadsControl.driver.js";
 * void cancelAllDownloadTasks;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
const cancelAllDownloadTasksWith = Effect.fnUntraced(function* <E, F extends ControlFailure>(
  host: CancelAllHost,
  cancel: (id: string) => Effect.Effect<boolean, E>,
  failure: ControlFailureMapper<F>
) {
  const operation = "Downloads.cancelAllDownloads";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => failure(operation, original) });
  const ids = yield* sync(() => Arr.dedupe([...Arr.map(host.active(), (item) => item.id), ...host.pendingIds()]));
  let cancelled = 0;
  let failed = 0;
  for (const id of ids) {
    if (yield* cancel(id)) cancelled += 1;
    else {
      const task = yield* sync(() => host.getTask(id));
      if (task !== undefined && HashSet.has(cancellationNonTerminal, task.status)) failed += 1;
    }
  }
  return { cancelled, failed };
});

/**
 * Runs the shared control algorithm with the existing native failure carrier.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { cancelAllDownloadTasks } from "./DownloadsControl.driver.js";
 * void cancelAllDownloadTasks;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const cancelAllDownloadTasks = Effect.fnUntraced(function* <E>(
  host: CancelAllHost,
  cancel: (id: string) => Effect.Effect<boolean, E>
) {
  return yield* cancelAllDownloadTasksWith(host, cancel, carry);
});

/**
 * Runs the selected control algorithm retaining raw escaping host failures and recovery diagnostics.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { cancelAllDownloadTasksRaw } from "./DownloadsControl.driver.js";
 * void cancelAllDownloadTasksRaw;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const cancelAllDownloadTasksRaw = Effect.fnUntraced(function* <E>(
  host: CancelAllHost,
  cancel: (id: string) => Effect.Effect<boolean, E>
) {
  return yield* cancelAllDownloadTasksWith(host, cancel, rawControlFailure);
});

/**
 * Subscribe and await startup before acquiring and invoking a profile enqueue primitive.
 * The admission handle retains the primitive Promise for immediate adoption by the caller.
 * Compatibility adopts it at the original async-return boundary; native callers await it through their driver.
 *
 * **Example** (Read the shared profile admission program)
 *
 * ```ts
 * import { admitProfileDownload } from "./DownloadsControl.driver.js";
 * void admitProfileDownload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
const admitProfileDownloadWith = Effect.fnUntraced(function* <A, F extends ControlFailure>(
  operation: string,
  restore: () => void,
  start: () => Promise<void>,
  enqueue: () => Promise<A>,
  failure: ControlFailureMapper<F>
) {
  const adopt = <Value>(operation: string, run: () => Promise<Value>) => adoptControlHost(operation, run, failure);
  const sync = <Value>(run: () => Value) => Effect.try({ try: run, catch: (original) => failure(operation, original) });
  yield* sync(restore);
  yield* adopt(operation, start);
  return yield* sync(() => ({ pending: enqueue() }));
});

/**
 * Runs the shared control algorithm with the existing native failure carrier.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { admitProfileDownload } from "./DownloadsControl.driver.js";
 * void admitProfileDownload;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const admitProfileDownload = Effect.fnUntraced(function* <A>(
  operation: string,
  restore: () => void,
  start: () => Promise<void>,
  enqueue: () => Promise<A>
) {
  return yield* admitProfileDownloadWith(operation, restore, start, enqueue, carry);
});

/**
 * Runs the selected control algorithm retaining raw escaping host failures and recovery diagnostics.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { admitProfileDownloadRaw } from "./DownloadsControl.driver.js";
 * void admitProfileDownloadRaw;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const admitProfileDownloadRaw = Effect.fnUntraced(function* <A>(
  operation: string,
  restore: () => void,
  start: () => Promise<void>,
  enqueue: () => Promise<A>
) {
  return yield* admitProfileDownloadWith(operation, restore, start, enqueue, rawControlFailure);
});

/**
 * Playlist admission fields shared by the decoded compatibility and wire contracts.
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistAdmissionOptions = Omit<PlaylistDownloadOptions, "containerFormat"> & {
  readonly containerFormat?:
    | PlaylistDownloadOptions["containerFormat"]
    | import("../../shared/Downloads.model.js").PlaylistDownloadOptions["containerFormat"];
};

/**
 * Primitive providers borrowed by the shared playlist admission owner.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlaylistAdmissionHost {
  readonly acquireAdd: () => (request: AddTaskRequest) => Promise<{ readonly id: string }>;
  readonly error: (message: string, original: unknown) => void;
  readonly joinPath: (...parts: string[]) => string;
  readonly mkdir: (directory: string) => void;
  readonly now: () => number;
  readonly priority: AddTaskRequest["priority"];
  readonly random: () => number;
  readonly readSettings: () => AppSettings;
  readonly restore: () => void;
  readonly runtimeSettings: (settings: AppSettings) => DownloadRuntimeSettings;
  readonly start: () => Promise<void>;
  readonly warn: (message: string, original: unknown) => void;
}

const sanitizePathSegment = (value: string): string =>
  pipe(value, Str.replace(/[\\/:*?"<>|]+/g, " "), Str.replace(/\s+/g, " "), Str.trim, Str.slice(0, 120)) || "Playlist";

/**
 * Select playlist entries, prepare the destination and admit entries serially,
 * retaining successful entries and reporting each individual admission failure.
 *
 * **Example** (Read the shared playlist owner)
 *
 * ```ts
 * import { startPlaylistDownloadTask } from "./DownloadsControl.driver.js";
 * void startPlaylistDownloadTask;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
const startPlaylistDownloadTaskWith = Effect.fnUntraced(function* <E, F extends ControlFailure>(
  options: PlaylistAdmissionOptions,
  host: PlaylistAdmissionHost,
  acquireFetch: () => (url: string) => Effect.Effect<PlaylistInfo, E>,
  failure: ControlFailureMapper<F>
) {
  const adopt = <Value>(operation: string, run: () => Promise<Value>) => adoptControlHost(operation, run, failure);
  const fromSync = <A>(operation: string, run: () => A) =>
    Effect.try({ try: run, catch: (original) => failure(operation, original) });
  const operation = "Downloads.startPlaylistDownload";
  yield* fromSync(operation, host.restore);
  yield* adopt(operation, () => host.start());
  const fetch = yield* fromSync(operation, acquireFetch);
  const url = yield* fromSync(operation, () => options.url);
  const fetching = yield* fromSync(operation, () => fetch(url));
  const playlist = yield* fetching;
  const groupId = yield* fromSync(
    operation,
    () => `playlist_group_${host.now()}_${pipe(host.random().toString(36), Str.slice(2, 8))}`
  );
  if (playlist.entryCount === 0) {
    yield* fromSync(operation, () => host.warn("Playlist has no entries:", options.url));
    return {
      groupId,
      playlistId: playlist.id,
      playlistTitle: playlist.title,
      type: options.type,
      totalCount: 0,
      startIndex: 0,
      endIndex: 0,
      entries: [],
    };
  }
  const selected = yield* fromSync(operation, () => {
    if (P.isNotNullish(options.entryIds) && options.entryIds.length > 0) {
      const ids = HashSet.fromIterable(options.entryIds);
      return Arr.filter(playlist.entries, (entry, index) => index in playlist.entries && HashSet.has(ids, entry.id));
    }
    const requestedStart = Math.max((options.startIndex ?? 1) - 1, 0);
    const hasEnd = Boolean(options.endIndex);
    const requestedEnd = hasEnd
      ? Math.min((options.endIndex ?? 0) - 1, playlist.entryCount - 1)
      : playlist.entryCount - 1;
    return playlist.entries.slice(Math.min(requestedStart, requestedEnd), Math.max(requestedStart, requestedEnd) + 1);
  });
  const settings = yield* fromSync(operation, host.readSettings);
  const resolvedDownloadPath = yield* fromSync(operation, () => {
    const custom = options.customDownloadPath;
    return (
      (P.isNotNullish(custom) ? Str.trim(custom) : "") ||
      host.joinPath(settings.downloadPath, "Playlists", sanitizePathSegment(playlist.title))
    );
  });
  if (resolvedDownloadPath.length > 0) {
    yield* fromSync(operation, () => host.mkdir(resolvedDownloadPath)).pipe(
      Effect.catch((failure) =>
        fromSync(operation, () => host.warn("download-facade: failed to ensure download directory", failure.original))
      )
    );
  }
  // The entries of a channel carry no author. Its address decides whose folder they go to.
  const channel = parsePartyProfile(url);
  const entries: PlaylistDownloadResult["entries"] = [];
  const ordered = yield* fromSync(operation, () => planPlaylistDownloadOrder(selected));
  for (const entry of ordered) {
    yield* adopt(operation, () => {
      const add = host.acquireAdd();
      return add({
        input: {
          url: entry.url,
          kind: options.type === "audio" ? "audio" : "video",
          title: entry.title,
          thumbnail: entry.thumbnail,
          playlistId: groupId,
          playlistIndex: entry.index,
          options: {
            type: options.type,
            format: options.format,
            audioFormat: options.type === "audio" ? options.format : undefined,
            customDownloadPath: resolvedDownloadPath,
            containerFormat: options.containerFormat,
            settings: host.runtimeSettings(settings),
            title: entry.title,
            thumbnail: entry.thumbnail,
            playlistTitle: playlist.title,
            playlistSize: selected.length,
            mediaKind: entry.mediaKind,
            origin: "manual",
            ...(channel === null ? {} : { playlistUrl: channel.url }),
          },
        },
        priority: host.priority,
        groupKey: playlistEntryGroupKey(entry, `playlist:${groupId}`),
      });
    }).pipe(
      Effect.flatMap((result) =>
        fromSync(operation, () => {
          entries.push({
            downloadId: result.id,
            entryId: entry.id,
            title: entry.title,
            url: entry.url,
            index: entry.index,
          });
        })
      ),
      Effect.catch((failure) =>
        fromSync(operation, () =>
          host.error("download-facade: failed to enqueue playlist entry", { entry, err: failure.original })
        )
      )
    );
  }
  return {
    groupId,
    playlistId: playlist.id,
    playlistTitle: playlist.title,
    type: options.type,
    totalCount: selected.length,
    startIndex: selected[0]?.index ?? 0,
    endIndex: selected.at(-1)?.index ?? 0,
    entries,
  };
});

/**
 * Runs the shared control algorithm with the existing native failure carrier.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { startPlaylistDownloadTask } from "./DownloadsControl.driver.js";
 * void startPlaylistDownloadTask;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const startPlaylistDownloadTask = Effect.fnUntraced(function* <E>(
  options: PlaylistAdmissionOptions,
  host: PlaylistAdmissionHost,
  acquireFetch: () => (url: string) => Effect.Effect<PlaylistInfo, E>
) {
  return yield* startPlaylistDownloadTaskWith(options, host, acquireFetch, carry);
});

/**
 * Runs the selected control algorithm retaining raw escaping host failures and recovery diagnostics.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { startPlaylistDownloadTaskRaw } from "./DownloadsControl.driver.js";
 * void startPlaylistDownloadTaskRaw;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const startPlaylistDownloadTaskRaw = Effect.fnUntraced(function* <E>(
  options: PlaylistAdmissionOptions,
  host: PlaylistAdmissionHost,
  acquireFetch: () => (url: string) => Effect.Effect<PlaylistInfo, E>
) {
  return yield* startPlaylistDownloadTaskWith(options, host, acquireFetch, rawControlFailure);
});

/**
 * Borrowed profile inventory, task-input builder and queue primitives for saved selection.
 *
 * @category models
 * @since 0.0.0
 */
export interface SavedProfileAdmissionHost {
  readonly acquireAdd: () => (request: AddTaskRequest) => Promise<{ readonly id: string }>;
  readonly buildInput: (id: string, options: DownloadOptions) => AddTaskRequest["input"];
  readonly getProfile: (url: string) => SocialMappedProfile;
  readonly priority: AddTaskRequest["priority"];
  readonly restore: () => void;
  readonly runtimeSettings: () => DownloadRuntimeSettings;
  readonly start: () => Promise<void>;
  readonly uuid: () => string;
}

/**
 * Validate saved selection, assign one batch and admit posts serially through
 * the platform's existing queue or social download primitive.
 *
 * **Example** (Read saved-profile admission)
 *
 * ```ts
 * import { downloadSavedProfileTasks } from "./DownloadsControl.driver.js";
 * void downloadSavedProfileTasks;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
const downloadSavedProfileTasksWith = Effect.fnUntraced(function* <E, F extends ControlFailure>(
  input: {
    readonly url: string;
    readonly category: string;
    readonly ids: ReadonlyArray<string>;
    readonly destination?: string | undefined;
  },
  host: SavedProfileAdmissionHost,
  acquireSocial: () => (
    request: Pick<SocialMediaDownloadRequest, "url" | "customDownloadPath" | "settings" | "sourceContext">,
    batch: { readonly id: string; readonly title: string; readonly order: number }
  ) => Effect.Effect<{ readonly ids: ReadonlyArray<string> }, E>,
  failure: ControlFailureMapper<F>
) {
  const adopt = <Value>(operation: string, run: () => Promise<Value>) => adoptControlHost(operation, run, failure);
  const operation = "Downloads.downloadSocialProfileItems";
  const sync = <A>(run: () => A) => Effect.try({ try: run, catch: (original) => failure(operation, original) });
  const profile = yield* sync(() => host.getProfile(input.url));
  const items = yield* sync(() => {
    const category = profile.categories[input.category];
    const saved = category === undefined || category === null ? [] : category.items;
    const selected = Arr.filter(saved, (item, index) => index in saved && input.ids.includes(item.id));
    if (selected.length !== HashSet.size(HashSet.fromIterable(input.ids))) {
      throw new Error("Some selected posts are no longer in the saved profile map.");
    }
    if (Arr.some(selected, (item) => !isMappedProfilePostUrl(profile.platform, item.url))) {
      throw new Error("Saved profile contains an invalid post URL.");
    }
    return selected;
  });
  const batch = yield* sync(() => ({ id: `social_profile_${host.uuid()}`, title: `@${profile.owner}` }));
  const sourceFor = (post: string) =>
    sourceContextOptions({
      version: 1,
      site: profile.platform,
      account: profile.profileUrl,
      listing: input.category,
      post,
    });
  if (profile.platform !== "x" && profile.platform !== "tiktok") {
    yield* sync(host.restore);
    yield* adopt(operation, () => host.start());
    for (const [index, item] of items.entries()) {
      const id = yield* sync(host.uuid);
      yield* adopt(operation, () => {
        const add = host.acquireAdd();
        const taskInput = host.buildInput(id, {
          url: item.url,
          type: "video",
          singleVideo: !shouldUseGalleryDl(item.url) && item.videos > 0,
          title: item.title,
          customDownloadPath: input.destination,
          batchId: batch.id,
          batchTitle: batch.title,
          batchOrder: index,
        });
        const source = sourceFor(item.id);
        return add({
          id,
          input:
            source.sourceContext === undefined
              ? taskInput
              : { ...taskInput, options: { ...taskInput.options, ...source } },
          priority: host.priority,
        });
      });
    }
    return { count: items.length };
  }
  let count = 0;
  for (const [index, item] of items.entries()) {
    const download = yield* sync(acquireSocial);
    const pending = yield* sync(() =>
      download(
        {
          url: item.url,
          customDownloadPath: input.destination,
          settings: host.runtimeSettings(),
          ...sourceFor(item.id),
        },
        { ...batch, order: index }
      )
    );
    const result = yield* pending;
    yield* sync(() => {
      count += result.ids.length;
    });
  }
  return { count };
});

/**
 * Runs the shared control algorithm with the existing native failure carrier.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { downloadSavedProfileTasks } from "./DownloadsControl.driver.js";
 * void downloadSavedProfileTasks;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const downloadSavedProfileTasks = Effect.fnUntraced(function* <E>(
  input: {
    readonly url: string;
    readonly category: string;
    readonly ids: ReadonlyArray<string>;
    readonly destination?: string | undefined;
  },
  host: SavedProfileAdmissionHost,
  acquireSocial: () => (
    request: Pick<SocialMediaDownloadRequest, "url" | "customDownloadPath" | "settings" | "sourceContext">,
    batch: { readonly id: string; readonly title: string; readonly order: number }
  ) => Effect.Effect<{ readonly ids: ReadonlyArray<string> }, E>
) {
  return yield* downloadSavedProfileTasksWith(input, host, acquireSocial, carry);
});

/**
 * Runs the selected control algorithm retaining raw escaping host failures and recovery diagnostics.
 *
 * **Example** (Read the admission program)
 * ```ts
 * import { downloadSavedProfileTasksRaw } from "./DownloadsControl.driver.js";
 * void downloadSavedProfileTasksRaw;
 * ```
 * @category programs
 * @since 0.0.0
 */
export const downloadSavedProfileTasksRaw = Effect.fnUntraced(function* <E>(
  input: {
    readonly url: string;
    readonly category: string;
    readonly ids: ReadonlyArray<string>;
    readonly destination?: string | undefined;
  },
  host: SavedProfileAdmissionHost,
  acquireSocial: () => (
    request: Pick<SocialMediaDownloadRequest, "url" | "customDownloadPath" | "settings" | "sourceContext">,
    batch: { readonly id: string; readonly title: string; readonly order: number }
  ) => Effect.Effect<{ readonly ids: ReadonlyArray<string> }, E>
) {
  return yield* downloadSavedProfileTasksWith(input, host, acquireSocial, rawControlFailure);
});

/**
 * Capture a provider method before parsing its input, retaining its original
 * synchronous throw or Promise result without adding an adoption turn.
 *
 * **Example** (Read the profile command owner)
 *
 * ```ts
 * import { makeProfileCommand } from "./DownloadsControl.driver.js";
 * void makeProfileCommand;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeProfileCommand = <Input, Parsed, Output>(host: {
  readonly acquire: () => (input: Parsed) => Output;
  readonly parse: (input: Input) => Parsed;
}) => ({
  run: (input: Input): Output => {
    const command = host.acquire();
    return command(host.parse(input));
  },
});

/**
 * Snapshot and convert settings before acquiring the inspection provider.
 * Return its exact result so the compatibility caller owns Promise adoption.
 *
 * **Example** (Read the profile inspection owner)
 *
 * ```ts
 * import { makeProfileInspection } from "./DownloadsControl.driver.js";
 * void makeProfileInspection;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeProfileInspection = <Settings, Runtime, Categories, Output>(host: {
  readonly readSettings: () => Settings;
  readonly runtimeSettings: (settings: Settings) => Runtime;
  readonly acquire: () => (url: string, settings: Runtime, categories: Categories) => Output;
}) => ({
  run: (url: string, categories: Categories): Output => {
    const settings = host.runtimeSettings(host.readSettings());
    const inspect = host.acquire();
    return inspect(url, settings, categories);
  },
});

/**
 * Acquire the mapper before observing current settings, then forward the same
 * URL and category with the converted settings snapshot.
 *
 * **Example** (Read the mapping owner)
 *
 * ```ts
 * import { makeProfileMapping } from "./DownloadsControl.driver.js";
 * void makeProfileMapping;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeProfileMapping = <Settings, Runtime, Output>(host: {
  readonly readSettings: () => Settings;
  readonly runtimeSettings: (settings: Settings) => Runtime;
  readonly acquire: () => (url: string, category: string, settings: Runtime) => Output;
}) => ({
  run: (url: string, category: string): Output => {
    const map = host.acquire();
    return map(url, category, host.runtimeSettings(host.readSettings()));
  },
});
