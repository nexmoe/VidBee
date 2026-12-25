import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { constFalse } from "effect/Function";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import { SourceFiles } from "./SourceFiles.service.js";
import { VideoLibrary } from "./VideoLibrary.service.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { Path } from "effect/Path";
import type { MainFailure } from "./MainFailure.errors.js";
import type { VideoSkillDocument } from "./VideoLibrary.service.js";

/**
 * Borrowed queue operations used while grouping an owned video.
 * @category ports
 * @since 0.0.0
 */
export interface VideoSynchronizationQueue {
  readonly get: (id: string) => Task | undefined;
  readonly relocate: (from: string, to: string) => Effect.Effect<void, MainFailure>;
}

/**
 * Synchronous settings, filesystem and SQL observations. The database supplier
 * is acquired only after ownership checks, preserving the original guard order.
 * @category ports
 * @since 0.0.0
 */
export interface VideoSynchronizationHost {
  readonly database: () => {
    readonly running: (id: string) => unknown;
    readonly relocateTranscript: (from: string, to: string) => void;
  };
  /** Folders that take the place of the general one for some downloads, such as those of a party. */
  readonly folders?: () => ReadonlyArray<string>;
  /** Successful group await continuation supplied by the application boundary. */
  readonly grouped: Effect.Effect<void>;
  /** Rejected group await continuation retained by the Promise facade. */
  readonly groupRejected?: Effect.Effect<void>;
  readonly paths: Path;
  readonly queue: () => VideoSynchronizationQueue | undefined;
  readonly realpath: (file: string) => string;
  readonly root: () => unknown;
  readonly saved: (downloadId: string, skill: string, file: string) => void;
}

/**
 * Groups completed owned videos after the active-agent guard. A video is owned
 * inside the root or one of the folders that take its place. Queue references
 * move before transcript references; transcript failure reverses the queue move,
 * and a failed reverse move takes precedence. Documents publish serially after
 * grouping succeeds. This operation owns no queue, connection or runtime.
 *
 * **Example** (Bind the synchronization host)
 *
 * ```ts
 * import { makeVideoSynchronization } from "./VideoLibrarySynchronization.program.js"
 * import type { VideoSynchronizationHost } from "./VideoLibrarySynchronization.program.js"
 * export const bind = (host: VideoSynchronizationHost) => makeVideoSynchronization(host)
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const makeVideoSynchronization = Effect.fnUntraced(function* (host: VideoSynchronizationHost) {
  const sources = yield* SourceFiles;
  const library = yield* VideoLibrary;
  const observe = <A>(operation: string, read: () => A) =>
    Effect.try({ try: read, catch: (original) => carry(operation, original) });
  const holds = (folder: string, source: string) => {
    const relative = host.paths.relative(host.realpath(folder), host.realpath(source));
    return !(Str.isEmpty(relative) || Str.startsWith("..")(relative) || host.paths.isAbsolute(relative));
  };
  // A folder that is not there, such as one on a drive that is not connected, holds nothing.
  const reached = O.liftThrowable(holds);
  return Effect.fnUntraced(function* (downloadId: string, documents: ReadonlyArray<VideoSkillDocument>) {
    const queue = yield* observe("library.queue", host.queue);
    const task = yield* observe("library.task", () => queue?.get(downloadId));
    if (queue === undefined || task === undefined) return;
    if (task.kind !== "video" || task.status !== "completed") return;
    const source = yield* sources.resolve(task);
    if (source === null || Str.isEmpty(source)) return;
    const root = yield* observe("library.root", host.root);
    const general = yield* Effect.result(
      observe("library.ownership", () => P.isString(root) && !Str.isEmpty(root) && holds(root, source))
    );
    if (!Result.getOrElse(general, constFalse)) {
      const placed = yield* observe("library.folders", () =>
        A.some(host.folders?.() ?? [], (folder) => O.getOrElse(reached(folder, source), constFalse))
      );
      if (!placed) return yield* Effect.fromResult(general).pipe(Effect.asVoid);
    }
    const database = yield* observe("library.database", host.database);
    const running = yield* observe("library.running", () => database.running(downloadId));
    const hasRunning = Boolean(running);
    if (hasRunning) return;
    const media = yield* library
      .groupVideo(
        source,
        Effect.fnUntraced(function* (from, to) {
          yield* queue.relocate(from, to);
          yield* observe("library.relocateTranscript", () => database.relocateTranscript(from, to)).pipe(
            Effect.tapError(() => queue.relocate(to, from))
          );
        })
      )
      .pipe(Effect.tapError(() => host.groupRejected ?? Effect.void));
    // The historical group operation is awaited even when its grouped-file
    // branch performs no asynchronous I/O. Publish only after that boundary.
    yield* host.grouped;
    for (const document of documents) {
      const file = yield* library.writeSkillDocument(media, document);
      if (file !== null && !Str.isEmpty(file)) {
        yield* observe("library.saved", () => host.saved(downloadId, document.skill, file));
      }
    }
  });
});
