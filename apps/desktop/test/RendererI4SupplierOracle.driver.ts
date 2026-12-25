import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { projectTaskToLegacy } from "@vidbee/task-queue/projection";
import { isLibraryTaskKind } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as Str from "effect/String";
import { transformSync } from "esbuild";
import { DownloadsFacadeHost } from "../src/main/lib/DownloadsFacadeHost.service.js";
import { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import * as DownloadModels from "../src/shared/Downloads.model.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type * as Layer from "effect/Layer";
import type { MetadataProcessHost } from "../src/main/lib/MetadataProcessHost.service.js";

const nativeRequire = createRequire(import.meta.url);
const main = "apps/desktop/src/main";
const library = `${main}/lib`;

const readBase = Effect.fnUntraced(function* (file: string) {
  const spawner = yield* ChildProcessSpawner;
  return yield* spawner.string(ChildProcess.make("git", ["show", `4a112008:${file}`]));
});

const evaluate = (source: string, dependencies: Readonly<Record<string, unknown>>, globals: object = {}) => {
  const module: { exports: Record<string, unknown> } = { exports: {} };
  runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
    ...globals,
    Buffer,
    Error,
    TypeError,
    module,
    exports: module.exports,
    require: (name: string): unknown => {
      if (R.has(dependencies, name)) return dependencies[name];
      if (Str.startsWith(".")(name)) throw new Error(`Unexpected supplier oracle import: ${name}`);
      return nativeRequire(name);
    },
  });
  return module.exports;
};

/**
 * Executes the baseline PDF registration block with the native registration receiver supplied by the test.
 *
 * **Example** (Load the direct PDF override)
 * ```ts
 * import { makePdfOverrideOracle } from "./RendererI4SupplierOracle.driver.js";
 * void makePdfOverrideOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makePdfOverrideOracle = Effect.fnUntraced(function* (body: () => unknown) {
  const source = yield* readBase(`${main}/ipc/index.ts`);
  const begin = O.getOrThrow(Str.indexOf("ipcMain.removeHandler('fs.saveMarkdownPdf')")(source));
  const end = O.getOrThrow(Str.indexOf("// Generate type definition")(source));
  if (end <= begin) throw new Error("Baseline PDF override was not found");
  const channel = "fs.saveMarkdownPdf";
  let removed = false;
  let handler: ((event: { sender: object }, options: object) => unknown) | undefined;
  evaluate(
    Str.slice(begin, end)(source),
    {},
    {
      ipcMain: {
        removeHandler: (name: string) => {
          if (name !== channel) throw new Error("Unexpected override removal");
          removed = true;
        },
        handle: (name: string, installed: typeof handler) => {
          if (name !== channel || !removed || handler !== undefined)
            throw new Error("Unexpected override installation");
          handler = installed;
        },
      },
      services: { fs: { saveMarkdownPdf: body } },
    }
  );
  const installed = handler;
  if (installed === undefined) throw new Error("Baseline PDF override did not install");
  return () => installed({ sender: {} }, {});
});

/**
 * Runs the git-loaded metadata capture with the same primitive child and signal as the selected owner.
 *
 * **Example** (Load the process oracle)
 * ```ts
 * import { makeMetadataProcessOracle } from "./RendererI4SupplierOracle.driver.js";
 * void makeMetadataProcessOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeMetadataProcessOracle = Effect.fnUntraced(function* (
  host: Parameters<typeof MetadataProcessHost.of>[0]
) {
  const source = yield* readBase(`${library}/yt-dlp-metadata-command.ts`);
  const bufferFile = `${library}/bounded-output-buffer.ts`;
  const bufferSource = yield* readBase(bufferFile);
  const bufferModule = evaluate(bufferSource, {});
  if (!P.isFunction(bufferModule.createBoundedTextBuffer)) throw new Error("Baseline buffer did not load");
  const loaded = evaluate(source, {
    "node:child_process": { spawn: host.spawn },
    "@vidbee/task-queue-legacy/process": {
      backgroundChildSpawnOptions: () => ({}),
      lowerChildPriority: host.lowerPriority,
      killProcessTree: (pid: number | undefined, signal: string) => {
        if (signal !== "SIGKILL") throw new Error(`Unexpected baseline kill signal: ${signal}`);
        host.kill(pid);
      },
    },
    "./bounded-output-buffer": bufferModule,
  }).runYtDlpMetadataCommand;
  if (!P.isFunction(loaded)) throw new Error("Baseline process owner did not load");
  return (signal: AbortSignal) =>
    Effect.tryPromise({
      try: () => Promise.resolve(loaded("fixture", ["--fixture"], signal)),
      catch: (original) => LegacyOwnerRejection.make({ operation: "supplier oracle", original }),
    });
});

/**
 * Executes one fake child per process owner and retains the ordered listener and signal trace.
 *
 * **Example** (Create a fake process host)
 * ```ts
 * import { makeProcessFixture } from "./RendererI4SupplierOracle.driver.js";
 * void makeProcessFixture;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeProcessFixture = (acquisition?: "spawn" | "priority" | "stdout" | "stderr" | "child") => {
  const trace: unknown[][] = [];
  const error = new TypeError("fixture child failure");
  const listen = (source: string) => {
    const emitter = new EventEmitter();
    emitter.on("newListener", (event: string | symbol) => {
      trace.push([source, "listen", event]);
      if (acquisition === source) throw error;
    });
    return emitter;
  };
  const stdout = listen("stdout");
  const stderr = listen("stderr");
  const events = listen("child");
  const child: {
    pid: number;
    exitCode: number | null;
    signalCode: string | null;
    stdout: typeof stdout;
    stderr: typeof stderr;
    once: typeof events.once;
  } = {
    pid: 17,
    exitCode: null,
    signalCode: null,
    stdout,
    stderr,
    once: events.once.bind(events),
  };
  const controller = new AbortController();
  const signal = controller.signal;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (...args: Parameters<typeof add>) => {
    trace.push(["signal", "add", args[0]]);
    add(...args);
  };
  signal.removeEventListener = (...args: Parameters<typeof remove>) => {
    trace.push(["signal", "remove", args[0]]);
    remove(...args);
  };
  const host = {
    spawn: (executable: string, args: readonly string[]) => {
      trace.push(["spawn", executable, args]);
      if (acquisition === "spawn") throw error;
      return child;
    },
    lowerPriority: (pid: number | undefined) => {
      trace.push(["priority", pid]);
      if (acquisition === "priority") throw error;
    },
    kill: (pid: number | undefined) => trace.push(["kill", pid]),
  } satisfies Parameters<typeof MetadataProcessHost.of>[0];
  return {
    host,
    signal,
    trace,
    error,
    abort: (reason?: unknown) => controller.abort(reason),
    stdout: (value: Buffer) => stdout.emit("data", value),
    stderr: (value: string) => stderr.emit("data", Buffer.from(value)),
    fail: (source: "child" | "stdout" | "stderr") => {
      const target = source === "child" ? events : source === "stdout" ? stdout : stderr;
      target.emit("error", error);
    },
    close: (code: number | null, signalCode: string | null = null) => {
      child.exitCode = code;
      child.signalCode = signalCode;
      events.emit("close", code);
    },
  };
};

const makeQueue = (pages: readonly (readonly Task[])[], trace: unknown[][]) => {
  const events = new EventEmitter();
  const first = pages[0] ?? [];
  const second = pages[1] ?? [];
  const failure = new TypeError("durable cancellation refused");
  const queue = {
    on: (event: string, callback: (...args: unknown[]) => void) => {
      trace.push(["listen", event]);
      events.on(event, callback);
    },
    stats: () => {
      trace.push(["stats"]);
      return { running: 2, queued: 3 };
    },
    list: ({ limit, cursor }: { limit: number; cursor: string | null }) => {
      trace.push(["list", limit, cursor]);
      return cursor === null ? { tasks: first, nextCursor: "next" } : { tasks: second, nextCursor: null };
    },
    get: (id: string) => {
      trace.push(["get", id]);
      return O.getOrUndefined(A.findFirst([...first, ...second], (task) => task.id === id));
    },
    cancel: (id: string, reason: string) => {
      trace.push(["cancel", id, reason]);
      return id === "recover" ? Promise.reject(failure) : Promise.resolve();
    },
  };
  return { events, failure, queue };
};

/**
 * Loads independent git and current download engines over one retained queue per side.
 *
 * **Example** (Load the topology differential)
 * ```ts
 * import { makeQueueSupplierOracle } from "./RendererI4SupplierOracle.driver.js";
 * void makeQueueSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeQueueSupplierOracle = Effect.fnUntraced(function* ({
  baseline,
  pages,
}: {
  readonly baseline: boolean;
  readonly pages: readonly (readonly Task[])[];
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = `${library}/download-facade.ts`;
  const trace: unknown[][] = [];
  const { events, failure, queue } = makeQueue(pages, trace);
  const logger = {
    debug: (...args: unknown[]) => trace.push(["debug", ...args]),
    error: (...args: unknown[]) => trace.push(["error", ...args]),
  };
  const settings = { settingsManager: {} };
  const queueHost = {
    getDesktopTaskQueue: () => {
      trace.push(["acquire"]);
      return queue;
    },
  };
  const projectionPath = `${library}/projection.ts`;
  const projectionSource = baseline ? yield* readBase(projectionPath) : yield* fs.readFileString(projectionPath);
  const producers = evaluate(projectionSource, {
    "@vidbee/task-queue-legacy": { projectTaskToLegacy },
    "./social-media-file": { resolveLegacySocialMediaFile: () => null },
  });
  const project = producers.projectTaskForRenderer;
  if (!P.isFunction(project)) throw new Error("Active projector did not load");
  const projection = {
    projectTaskForRenderer: (task: Task) => {
      trace.push(["project", task.id]);
      return project(task);
    },
  };
  const recovery = {
    recoverSavedDownload: () => {
      throw new Error("Unexpected recovery during queue projection");
    },
  };
  const external = {
    "./legacy/DownloadReconciliation.entry": recovery,
    "./DownloadReconciliation.entry": recovery,
    "./legacy/DispatchFolders.driver": { shareSequentialNumbers: () => undefined },
    "@vidbee/downloader-core-legacy": {},
    "@vidbee/downloader-core-legacy/fansly-profile": {},
    "@vidbee/downloader-core-legacy/social-media": {},
    "@vidbee/downloader-core-legacy/social-media-service": {},
  };
  const pending = { cancelled: false, identity: "fixture/pending" };
  const engineSource = baseline ? yield* readBase(path) : yield* fs.readFileString(path);
  const engine = evaluate(
    `${engineSource}
    module.exports.downloadEngine.pendingStarts.set("pending", pending);
    module.exports.downloadEngine.on("download-cancelled", (id) =>
      recordCancelled(id, module.exports.downloadEngine.pendingStarts.has(id)));
    `,
    {
      ...external,
      "@vidbee/task-queue-legacy": { isLibraryTaskKind },
      "../../compatibility/shared/live-log": {},
      "../../compatibility/shared/utils/pending-download": {},
      "../../shared/PartySourceUrls.model": {},
      "../settings.compatibility": settings,
      "../utils/logger": { scopedLoggers: { download: logger } },
      "./cancelled-download-parts": {},
      "./command-utils": {},
      "./download-metadata": {},
      "./download-queue-events": {},
      "./gallery-dl-manager": {},
      "./path-resolver": {},
      "./projection": projection,
      "./social-profile-manager": {},
      "./social-session-manager": {},
      "./task-queue-host": queueHost,
      "./yt-dlp-info": {},
    },
    {
      pending,
      recordCancelled: (id: string, retained: boolean) =>
        trace.push(["cancelled-event", id, pending.cancelled, retained]),
    }
  ).downloadEngine;
  if (!P.isObject(engine)) throw new Error("Download engine did not load");
  const run = (method: string, ...args: readonly unknown[]) => {
    const fn: unknown = Reflect.get(engine, method);
    if (!P.isFunction(fn)) throw new Error(`Missing download engine method ${method}`);
    return Effect.tryPromise({
      try: () => Promise.resolve(Reflect.apply(fn, engine, args)),
      catch: (original) => LegacyOwnerRejection.make({ operation: "supplier oracle", original }),
    });
  };
  const supplier = Effect.fnUntraced(function* () {
    const source = yield* fs.readFileString(`${library}/legacy/DownloadsFacade.entry.ts`);
    let hostLayer: Layer.Layer<DownloadsFacadeHost> | undefined;
    evaluate(
      `${source}\nacceptLayer(module.exports.facadeHostLayer);`,
      {
        ...external,
        "../../../compatibility/shared/utils/pending-download": {},
        "../../../shared/Downloads.model.js": DownloadModels,
        "../../../shared/utils/video-info-metadata": {},
        "../../settings.compatibility": settings,
        "../../utils/logger": { scopedLoggers: { download: logger } },
        "../command-utils": {},
        "../DesktopMetadata.layer.js": {},
        "../DownloadsControl.driver.js": {},
        "../DownloadsFacadeHost.service.js": { DownloadsFacadeHost },
        "../gallery-dl-manager": {},
        "../MediaFiles.driver.js": {},
        "../projection": projection,
        "../social-profile-manager": {},
        "../social-session-manager": {},
        "../task-queue-host": queueHost,
        "../yt-dlp-info": {},
        "./DownloadsCleanup.entry": {},
        "./download-facade.js": { downloadEngine: engine },
      },
      {
        acceptLayer: (value: Layer.Layer<DownloadsFacadeHost>) => {
          hostLayer = value;
        },
      }
    );
    if (hostLayer === undefined) throw new Error("Current download supplier did not load");
    return hostLayer;
  });
  return { trace, events, failure, pending, run, supplier };
});
