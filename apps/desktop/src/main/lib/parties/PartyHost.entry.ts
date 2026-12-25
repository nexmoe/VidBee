import { isDownloadTaskKind } from "@vidbee/task-queue/types";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
import { PartyChosenPath } from "./PartyChosenPath.js";
import { curate, curationSource, previewCuration } from "./PartyCuration.js";
import { makeDownloadBatches } from "./PartyDownloadBatches.js";
import { readHealth } from "./PartyHealth.js";
import { makeHealthRecovery } from "./PartyHealthRecovery.js";
import { healthScan } from "./PartyHealthScan.js";
import { makeMaintenanceLog } from "./PartyMaintenanceLog.js";
import { isCurrentCompletion, scanLibrary } from "./PartyScan.js";
import { makePartyServices } from "./PartyServices.js";
import { isAgent } from "./PartySession.js";
import { fail, TextId } from "./PartyStore.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type {
  AddLinksResult,
  LinkResult,
  PartyFailure,
  Portrait,
  Request,
  Status,
} from "../../../shared/Parties.model.js";
import type { FolderResult, PartyFolders } from "../../../shared/PartyFolders.model.js";
import type { MaintenanceKind } from "../../../shared/PartyMaintenance.model.js";
import type { MapQueueResult, MapQueueStatus } from "../../../shared/PartyMapQueue.model.js";
import type { AccountPicture } from "./AccountPictures.js";
import type { MemberReport } from "./GalleryReports.js";
import type { CollectionJob, SocialEvent } from "./PartyCollection.model.js";
import type { CurationDraft, CurationReview, TrainingExport } from "./PartyCuration.service.js";
import type { Directory } from "./PartyDirectory.js";
import type { DownloadPort } from "./PartyDownloadPort.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { StorageOwner } from "./PartyRecovery.js";
import type { PartyQueue } from "./PartyScan.js";
import type { PartyServices } from "./PartyServices.js";

/** Both operations take their folder from PartyChosenPath. Without one they open the dialog themselves. */
interface FolderPort<I> {
  /** Refuse what cannot start. The library asks this before it opens the dialog. */
  readonly check: (db: PartyServices["db"], input: I) => Effect.Effect<void, PartyFailure>;
  /** Open the native folder dialog. It gives nothing when the user closes it. */
  readonly choose: Effect.Effect<string | undefined, PartyFailure>;
}

/**
 * Desktop adapters borrowed by the library. Queue ownership and the download database remain with the existing application.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyDesktop {
  readonly changes?: Pick<Directory, "prepare" | "commit">;
  readonly collection?: {
    readonly read: (job: CollectionJob) => Stream.Stream<SocialEvent, PartyFailure>;
    readonly exportGraph: Effect.Effect<{ readonly saved: boolean; readonly nodes: number }, PartyFailure>;
  };
  readonly curation?: {
    readonly layer: Layer.Layer<CurationDraft | CurationReview | TrainingExport>;
    readonly reconcile: (db: PartyServices["db"]) => Effect.Effect<void, PartyFailure>;
  };
  readonly destinations?: FolderPort<Request<"MoveMedia">> & {
    readonly move: (
      db: PartyServices["db"],
      input: Request<"MoveMedia">
    ) => Effect.Effect<{ moved: number; cancelled: boolean; incomplete?: number }, PartyFailure>;
    readonly nameImages: (db: PartyServices["db"]) => Effect.Effect<void, PartyFailure>;
  };
  readonly downloads?: DownloadPort;
  readonly files: PartyFiles & { readonly close: Effect.Effect<void> };
  readonly folders?: FolderPort<Request<"SetFolder">> & {
    readonly read: (db: PartyServices["db"], input: Request<"Folders">) => Effect.Effect<PartyFolders, PartyFailure>;
    readonly change: (
      db: PartyServices["db"],
      input: Request<"SetFolder">
    ) => Effect.Effect<FolderResult, PartyFailure>;
    /** Save which accounts follow a party folder, so that a dispatch needs no open library. */
    readonly refresh: (db: PartyServices["db"]) => Effect.Effect<void, PartyFailure>;
  };
  readonly links?: {
    /** Start or find the downloads of post links. Each one is linked before the next address is read. */
    readonly add: (
      input: Request<"AddLinks">,
      link: (taskIds: ReadonlyArray<string>) => Effect.Effect<LinkResult, PartyFailure>
    ) => Effect.Effect<AddLinksResult, PartyFailure>;
  };
  /** The shared mapping queue works without an open library, except for reading a party's accounts at a start. */
  readonly mapQueue?: {
    readonly status: Effect.Effect<MapQueueStatus, PartyFailure>;
    readonly control: (input: Request<"ControlMapQueue">) => Effect.Effect<MapQueueResult, PartyFailure>;
    /** Leave a paused run behind. Quitting waits for this, so it must end within a short time. */
    readonly stop: Effect.Effect<void>;
  };
  /** Call the listener when any mapper has saved and released a profile, whoever started it. */
  readonly observeMaps?: (listener: () => void) => () => void;
  readonly observeReports: (listener: (report: MemberReport) => void) => () => void;
  readonly pictures?: {
    readonly observe: (listener: (picture: AccountPicture) => void) => () => void;
    readonly read: (url: string, source: "network" | "cache") => Effect.Effect<Portrait | null, PartyFailure>;
  };
  readonly portraits?: Parameters<PartyServices["media"]["portrait"]>[1];
  readonly previewDownload?: (
    task: Readonly<Task>,
    paths: ReadonlyArray<{ readonly path: string; readonly stamp: string | null }>
  ) => Effect.Effect<"eligible" | "queued" | "failed" | "unavailable" | "replaced", PartyFailure>;
  readonly queue: PartyQueue & {
    readonly observe: (onComplete: () => void, onRemoved: (taskId: string) => void) => () => void;
  };
  readonly reconcileDownloads?: Effect.Effect<void>;
  readonly recoverDownload?: (
    task: Readonly<Task>,
    paths: ReadonlyArray<{ readonly path: string; readonly stamp: string | null }>
  ) => Effect.Effect<boolean, PartyFailure>;
  readonly storage: StorageOwner;
  readonly userData: string;
}

/**
 * Manage lazy database acquisition, queued observations, scans and exclusive recovery for one desktop lifetime.
 *
 * **Example** (Read status through the host's access gate)
 *
 * ```ts
 * import { makePartyHost } from "./PartyHost.entry.js"
 * import type { PartyDesktop } from "./PartyHost.entry.js"
 * export const status = (desktop: PartyDesktop) => {
 *   const host = makePartyHost(desktop)
 *   return { read: host.read(host.status), stop: host.stop }
 * }
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const makePartyHost = (desktop: PartyDesktop) => {
  const { storage, files, userData } = desktop;
  const batches = desktop.downloads === undefined ? undefined : makeDownloadBatches(desktop.downloads);
  const admissions = Semaphore.makeUnsafe(1);
  let downloadWorker: Fiber.Fiber<void> | undefined;
  const healthRecovery = makeHealthRecovery(desktop);
  const healthCommands = Semaphore.makeUnsafe(1);
  let healthWorker: Fiber.Fiber<void, PartyFailure> | undefined;
  let services: PartyServices | undefined;
  let stopped = false;
  let queue: PartyQueue | undefined;
  let unsubscribe: (() => void) | undefined;
  let scan: Fiber.Fiber<void, PartyFailure> | undefined;
  let requested = false;
  let reconciliation: Fiber.Fiber<void> | undefined;
  let maintaining = false;
  const maintenance = makeMaintenanceLog();
  let incomplete = false;
  let reader: Fiber.Fiber<boolean, PartyFailure> | undefined;
  let runningId: string | undefined;
  let enqueued = false;
  const opening = Semaphore.makeUnsafe(1);
  const gate = Semaphore.makeUnsafe(64);
  const exclusive = gate.withPermits(64);
  const events = Semaphore.makeUnsafe(1);
  const dialogs = Semaphore.makeUnsafe(1);
  // The download folders are not part of the graph, so an open editor must not see them as a new revision.
  let folderChanges = 0;
  // A stale projection sends new downloads to a former folder. It must not close the library.
  const refreshFolders = (db: PartyServices["db"]) =>
    (desktop.folders?.refresh(db) ?? Effect.void).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Party folders could not be refreshed", cause))
    );
  const acquire = opening.withPermit(
    Effect.gen(function* () {
      if (stopped) return yield* fail("cancelled");
      if (services !== undefined) return services;
      const db = yield* storage.open;
      const instance = makePartyServices({
        db,
        storage,
        files,
        liveTask: (id, path) => {
          const task = queue?.get(id);
          return task?.status === "completed" && task.output?.filePath === path;
        },
      });
      // Opening a store (including a restored backup) must never resume network access.
      yield* instance.collections.interrupted;
      yield* healthScan(instance).pause;
      if (batches !== undefined) yield* batches.interrupt(instance);
      // Draft recovery must not prevent browsing the graph. Resume independently
      // rejects a draft from a different database or cleanup generation.
      if (desktop.curation !== undefined) yield* desktop.curation.reconcile(db).pipe(Effect.ignore);
      // Also covers a restored backup and a transfer that was interrupted before its refresh.
      yield* refreshFolders(db);
      services = instance;
      return instance;
    })
  );
  const schedule = (): void => {
    if (stopped || maintaining) return;
    if (scan !== undefined) {
      requested = true;
      return;
    }
    const job = Effect.gen(function* () {
      yield* Effect.sleep(40);
      const app = yield* acquire;
      // All requests received during the debounce or store open are already
      // covered by this scan. Only later events require another pass.
      requested = false;
      const pictures = desktop.pictures;
      yield* scanLibrary({
        userData,
        files,
        queue,
        services: app,
        picture: pictures && ((url) => pictures.read(url, "cache")),
      });
      if (desktop.destinations !== undefined) yield* desktop.destinations.nameImages(app.db);
    }).pipe(Effect.catchDefect(() => fail("unavailable")));
    const fiber = Effect.runFork(job);
    scan = fiber;
    fiber.addObserver((exit) => {
      if (scan !== fiber) return;
      scan = undefined;
      incomplete = Exit.isFailure(exit);
      if (requested) {
        requested = false;
        schedule();
      }
    });
  };
  const cancelScan = Effect.gen(function* () {
    const active = scan;
    scan = undefined;
    requested = false;
    if (active !== undefined) yield* Fiber.interrupt(active);
  });
  const read = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
    gate.withPermit(
      Effect.gen(function* () {
        const initial = services === undefined;
        const app = yield* acquire;
        if (initial && scan === undefined) schedule();
        return yield* run(app);
      })
    );
  const withDownloads = <A>(
    run: (app: PartyServices, manager: ReturnType<typeof makeDownloadBatches>) => Effect.Effect<A, PartyFailure>
  ) => (batches === undefined ? fail("unavailable") : admissions.withPermit(read((app) => run(app, batches))));
  const interruptHealth = Effect.gen(function* () {
    const active = healthWorker;
    healthWorker = undefined;
    if (active !== undefined) yield* Fiber.interrupt(active);
  });
  const pauseHealth = healthCommands.withPermit(
    Effect.gen(function* () {
      if (healthWorker === undefined) return;
      yield* interruptHealth;
      if (services !== undefined) yield* healthScan(services).pause;
    })
  );
  const startHealth = (job: ReturnType<typeof healthScan>) => {
    const worker = Effect.runFork(job.run);
    healthWorker = worker;
    worker.addObserver(() => {
      if (healthWorker === worker) healthWorker = undefined;
    });
  };
  const scanHealth = (input: Request<"ScanHealth">) =>
    read((app) =>
      healthCommands.withPermit(
        Effect.gen(function* () {
          if (stopped) return yield* fail("cancelled");
          const job = healthScan(app);
          if (input.action !== "resume") {
            yield* interruptHealth;
            if (input.action === "start") yield* job.pause;
          }
          const progress = yield* job.command(input);
          if (progress.phase === "running" && healthWorker === undefined) {
            startHealth(job);
          }
          return progress;
        }).pipe(Effect.uninterruptible)
      )
    );
  // One explicitly admitted listing at a time. Only storage work uses the gate.
  // The reader's scope owns the entire child process group, including on interruption.
  const pump = (): void => {
    const port = desktop.collection;
    if (port === undefined || stopped || maintaining) return;
    if (reader !== undefined) {
      enqueued = true;
      return;
    }
    enqueued = false;
    const work = Effect.gen(function* () {
      yield* Effect.yieldNow;
      const next = yield* read((app) => app.collections.next);
      if (next === undefined) return false;
      runningId = next.id;
      yield* Effect.gen(function* () {
        const job = yield* read((app) => app.collections.start(next.id));
        let ended = false;
        yield* Stream.runForEach(port.read(job), (event) =>
          read((app) => app.collections.receive(job, event)).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                ended = event.type === "end";
              })
            )
          )
        );
        if (!ended) yield* read((app) => app.collections.failed(next.id, "incomplete"));
      }).pipe(
        Effect.catchDefect(() => fail("unavailable")),
        Effect.catch((error) =>
          error.code === "cancelled" ? Effect.void : read((app) => app.collections.failed(next.id, "reader"))
        )
      );
      return true;
    });
    const fiber = Effect.runFork(work);
    reader = fiber;
    fiber.addObserver((exit) => {
      if (reader !== fiber) return;
      reader = undefined;
      runningId = undefined;
      if (enqueued || (Exit.isSuccess(exit) && exit.value)) {
        enqueued = true;
        pump();
      }
    });
  };
  const stopReader = Effect.gen(function* () {
    const active = reader;
    reader = undefined;
    runningId = undefined;
    enqueued = false;
    if (active !== undefined) yield* Fiber.interrupt(active);
  });
  const collect = (input: Request<"Collect">) =>
    desktop.collection === undefined
      ? fail("unavailable")
      : read((app) => app.collections.enqueue(input).pipe(Effect.tap(() => Effect.sync(pump))));
  const cancelCollection = (input: Request<"CancelCollection">) =>
    read((app) =>
      app.collections.cancel(input).pipe(
        Effect.tap(() => {
          if (input.id !== runningId || reader === undefined) return Effect.void;
          enqueued = true;
          return Fiber.interrupt(reader);
        })
      )
    );
  const edits = Semaphore.makeUnsafe(1);
  const curation = <A>(
    job: Effect.Effect<
      A,
      PartyFailure,
      CurationDraft | CurationReview | TrainingExport | import("./PartyCuration.service.js").PartyCurationSource
    >
  ) =>
    read((app) =>
      desktop.curation === undefined
        ? fail("unavailable")
        : curationSource({ db: app.db, files }).pipe(
            Layer.merge(desktop.curation.layer),
            Layer.build,
            Effect.flatMap((ctx) => Effect.provide(job, ctx)),
            Effect.scoped
          )
    );
  const exportGraph = read(() => desktop.collection?.exportGraph ?? fail("unavailable"));
  const status = Effect.fnUntraced(function* (app: PartyServices): Effect.fn.Return<Status, PartyFailure> {
    const { db } = app;
    const meta = yield* db.metadata;
    const pending = yield* db.number(`SELECT count(*) n FROM content i WHERE sha IS NULL AND EXISTS(
      SELECT 1 FROM occurrence o WHERE o.item_id=i.id AND o.available=1 AND (
        EXISTS(SELECT 1 FROM observation s JOIN claim c ON c.account_id=s.account_id WHERE s.occurrence_id=o.id)
        OR EXISTS(SELECT 1 FROM party_item WHERE item_id=i.id)))`);
    const total = yield* db.number("SELECT count(*) n FROM content");
    const unverified = yield* db.number("SELECT count(*) n FROM content WHERE sha IS NULL");
    const withheld = yield* db.number("SELECT EXISTS(SELECT 1 FROM ignored) OR EXISTS(SELECT 1 FROM quarantine) n");
    return maintenance.remember({
      revision: meta.revision,
      folders: folderChanges,
      scanning: scan !== undefined,
      partial: meta.partial === 1 || incomplete,
      pending,
      verified: total - unverified,
      withheld: withheld === 1 && pending > 0,
      cleanup: meta.cleanup === 1,
      lastRefresh: meta.last_refresh,
      backup: storage.backupExists(),
    });
  });
  // The window waits for the library as before. An agent would run into its own time limit, so it gets the last
  // known counts together with the operation that holds the library.
  // An operation stops the scan and starts it again at its end, so a scan is owed for as long as it runs.
  const lastStatus = () =>
    maintenance.snapshot({
      folders: folderChanges,
      scanning: scan !== undefined || maintaining,
      backup: storage.backupExists(),
    });
  const currentStatus = (client: number) =>
    Effect.suspend(() =>
      isAgent(client) && maintenance.busy()
        ? Effect.sync(lastStatus)
        : read(status).pipe(
            Effect.map(maintenance.annotate),
            // After a failed restore the library cannot be read, yet the result of the restore has to stay readable.
            Effect.catch((failure) =>
              isAgent(client) && !stopped && maintenance.hasResults()
                ? Effect.succeed({ ...lastStatus(), error: failure.code })
                : Effect.fail(failure)
            )
          )
    );
  const maintain = <A>(
    kind: MaintenanceKind,
    body: Effect.Effect<A, PartyFailure>,
    subject: { readonly partyId?: string; readonly accountId?: string } = {}
  ) =>
    maintenance.track<A>(kind, subject, (observe) =>
      exclusive(
        Effect.gen(function* () {
          if (stopped) return yield* fail("cancelled");
          maintaining = true;
          return yield* cancelScan.pipe(
            Effect.andThen(pauseHealth),
            Effect.andThen(
              // Later answers come from this count, so it is read after all earlier work. Work on the store file
              // itself must not open the library first.
              Effect.suspend(() =>
                services === undefined && (kind === "backup" || kind === "restore" || kind === "retry")
                  ? Effect.void
                  : Effect.flatMap(acquire, status).pipe(Effect.ignore)
              )
            ),
            Effect.andThen(body),
            Effect.ensuring(
              Effect.sync(() => {
                maintaining = false;
                schedule();
                if (enqueued) pump();
              })
            ),
            observe
          );
        }).pipe(Effect.uninterruptible)
      )
    );
  /** Announce a folder change. A folder can be saved before moving its files fails, so a failure counts too. */
  const announceFolder = <A extends { readonly cancelled: boolean }>(job: Effect.Effect<A, PartyFailure>) =>
    Effect.onExit(job, (exit) =>
      Effect.sync(() => {
        if (Exit.isFailure(exit) || !exit.value.cancelled) folderChanges += 1;
      })
    );
  /**
   * Ask for the folder before the job takes the library, so that agents can work while the dialog is open.
   * An agent has already chosen one. `prepare` refuses what cannot start and gives the answer for a closed dialog.
   *
   * The dialog stays open when its window goes away, and what the user then chooses is still done. Only a job
   * that has begun holds up the end of the request: quitting must wait for moving files, but not for a dialog.
   */
  const withFolder = Effect.fnUntraced(function* <A>(
    choose: Effect.Effect<string | undefined, PartyFailure>,
    prepare: (app: PartyServices) => Effect.Effect<A, PartyFailure>,
    job: Effect.Effect<A, PartyFailure>
  ): Effect.fn.Return<A, PartyFailure> {
    const chosen = yield* PartyChosenPath;
    if (Option.isSome(chosen)) return yield* job;
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* restore(dialogs.take(1));
        const cancelled = yield* restore(read(prepare)).pipe(Effect.onError(() => dialogs.release(1)));
        let begun = false;
        const dialog = yield* choose.pipe(
          Effect.flatMap((path) => {
            if (path === undefined) return Effect.succeed(cancelled);
            begun = true;
            return Effect.provideService(job, PartyChosenPath, Option.some(path));
          }),
          Effect.ensuring(dialogs.release(1)),
          Effect.forkDetach
        );
        return yield* restore(Fiber.join(dialog)).pipe(
          Effect.onInterrupt(() => (begun ? Fiber.await(dialog) : Effect.void))
        );
      })
    );
  });
  const moveMedia = (input: Request<"MoveMedia">) => {
    const port = desktop.destinations;
    if (port === undefined) return fail("unavailable");
    const account = "accountId" in input.scope ? { accountId: input.scope.accountId } : undefined;
    return withFolder(
      port.choose,
      (app) => Effect.as(port.check(app.db, input), { moved: 0, cancelled: true }),
      maintain(
        "moveMedia",
        Effect.flatMap(acquire, (app) => {
          const move = port.move(app.db, input);
          // The account keeps the folder even if no file had to move. Selected files change no folder.
          return account === undefined ? move : announceFolder(Effect.tap(move, () => refreshFolders(app.db)));
        }),
        { partyId: input.partyId, ...account }
      )
    );
  };
  const setFolder = (input: Request<"SetFolder">) => {
    const port = desktop.folders;
    if (port === undefined) return fail("unavailable");
    const change = (app: PartyServices) => announceFolder(port.change(app.db, input));
    if (input.action === "clear") return read(change);
    return withFolder(
      port.choose,
      Effect.fnUntraced(function* (app) {
        yield* port.check(app.db, input);
        const folders = yield* port.read(app.db, { partyId: input.partyId });
        return { folders, moved: 0, cancelled: true };
      }),
      // Only moving files needs the library for itself. The claims behind the projection cannot change under a permit.
      input.moveExisting
        ? maintain("setFolder", Effect.flatMap(acquire, change), {
            partyId: input.partyId,
            ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
          })
        : read(change)
    );
  };
  const recovery = (action: Request<"Recovery">["action"]) =>
    maintain(
      action,
      Effect.gen(function* () {
        if (action === "restore") {
          yield* stopReader;
          batches?.clear();
          healthRecovery.clear();
          services?.session.clear();
          services = undefined;
          yield* storage.restore(
            (id, created, completed) => isCurrentCompletion({ task: desktop.queue.get(id), created, completed }),
            "preserve"
          );
        } else if (action === "backup") yield* storage.backup;
        else {
          yield* stopReader;
          batches?.clear();
          healthRecovery.clear();
          services?.session.clear();
          services = undefined;
          storage.close();
          yield* storage.finish;
        }
        const app = yield* acquire;
        return yield* status(app);
      })
    );
  const forget = (client: number, token: string) =>
    maintain(
      "forget",
      Effect.flatMap(acquire, (app) =>
        app.recovery.forget(client, token).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              healthRecovery.clear();
              batches?.clear();
            })
          ),
          Effect.tap(() => desktop.curation?.reconcile(app.db) ?? Effect.void)
        )
      )
    );
  const previewAccounts = (client: number, input: Request<"PreviewAccounts">) =>
    read((app) => app.directory.preview(client, input, desktop.changes?.prepare));
  const applyAccounts = (client: number, token: string) =>
    maintain(
      "applyAccounts",
      Effect.gen(function* () {
        const app = yield* acquire;
        const result = yield* app.directory.apply(client, token, desktop.changes?.commit);
        yield* refreshFolders(app.db);
        const id = runningId;
        if (
          id !== undefined &&
          (yield* app.db.number("SELECT EXISTS(SELECT 1 FROM social_run WHERE id=? AND status='running') n", id)) === 0
        ) {
          yield* stopReader;
          enqueued = true;
        }
        return result;
      })
    );
  const clearIgnore = (client: number, input: Request<"ClearIgnore">) =>
    maintain(
      "clearIgnore",
      Effect.flatMap(acquire, (app) =>
        app.recovery.clear(client, input).pipe(Effect.tap(() => desktop.curation?.reconcile(app.db) ?? Effect.void))
      )
    );
  const observe = (run: (app: PartyServices) => Effect.Effect<void, PartyFailure>) => {
    if (stopped) return;
    // Never throw from a queue event or perform a synchronous SQLite operation in its dispatch stack.
    Effect.runFork(
      Effect.gen(function* () {
        yield* Effect.yieldNow;
        if (stopped) return;
        yield* gate.withPermit(events.withPermit(Effect.flatMap(acquire, run)));
      }).pipe(
        Effect.catchCause(() =>
          Effect.sync(() => {
            incomplete = true;
          })
        )
      )
    );
  };
  // Links are admitted ahead of the slower library scan and in order with later removals.
  const settleLinks = () => observe((app) => app.links.settle({ get: desktop.queue.get, thorough: false }));
  const linkMedia = (input: Request<"LinkMedia">) =>
    read((app) =>
      app.links.link(input, desktop.queue).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            settleLinks();
            schedule();
          })
        )
      )
    );
  const detach = desktop.observeReports((report) => {
    // Capture the exact immutable completion while the validated dispatch still owns it.
    // A new dispatch can reuse both the task ID and attempt number before the deferred write.
    const completion = desktop.queue.get(report.taskId);
    if (completion?.status !== "completed" || completion.createdAt !== report.createdAt) return;
    observe((app) =>
      Effect.gen(function* () {
        if (desktop.queue.get(report.taskId) !== completion) return;
        yield* app.evidence.stage(report, completion.enteredStatusAt);
        if (desktop.queue.get(report.taskId) !== completion) {
          yield* app.evidence.removeTask(report.taskId);
          return;
        }
        if ((yield* app.db.number("SELECT EXISTS(SELECT 1 FROM claim) n")) === 1) schedule();
      })
    );
  });
  const pictures = desktop.pictures;
  const savedPictures = MutableHashMap.empty<string, number>();
  let announced = 0;
  const detachPictures = pictures?.observe(({ profileUrl, pictureUrl }) => {
    const profile = parsePartyProfile(profileUrl);
    if (stopped || profile === null) return;
    const key = `${profile.site}:${profile.account}`;
    const order = ++announced;
    // Download before taking a permit, even while the library is unopened: its first scan then finds the picture in
    // the cache. A missing picture is cosmetic and never marks the library partial.
    Effect.runFork(
      pictures.read(pictureUrl, "network").pipe(
        Effect.tap((picture) =>
          Effect.sync(() => {
            if (picture === null || (services === undefined && !storage.initialized())) return;
            observe((app) =>
              Effect.suspend(() => {
                // Downloads can finish out of order. Keep the picture that was announced last.
                if (order < Option.getOrElse(MutableHashMap.get(savedPictures, key), () => 0)) return Effect.void;
                MutableHashMap.set(savedPictures, key, order);
                return app.evidence.savePicture(profile, picture).pipe(Effect.ignore);
              })
            );
          })
        ),
        Effect.catchCause((cause) => Effect.logWarning("Account picture could not be saved", cause))
      )
    );
  });
  // Mapped posts reach the library only through a scan. An unopened library reads them with its first one.
  let mapped: Fiber.Fiber<void> | undefined;
  const detachMaps = desktop.observeMaps?.(() => {
    if (stopped || mapped !== undefined || !(services !== undefined || storage.initialized())) return;
    // Maps of one account often end close together, so one scan reads them all.
    mapped = Effect.sleep("3 seconds").pipe(
      Effect.andThen(
        Effect.sync(() => {
          mapped = undefined;
          schedule();
        })
      ),
      Effect.runFork
    );
  });
  const reconciliationPaths = (task: Readonly<Task>) =>
    gate.withPermit(
      Effect.suspend(() =>
        services === undefined
          ? Effect.succeed([])
          : services.evidence.reconciliationPaths(task.id, task.createdAt, task.enteredStatusAt, task.output?.filePath)
      )
    );
  const ready = () => {
    if (stopped || queue !== undefined) return;
    queue = desktop.queue;
    if (batches !== undefined) {
      // Always let startup finish opening the queue. An unopened library has no admitted work.
      downloadWorker = Effect.gen(function* () {
        yield* Effect.sleep("1 second");
        if (services === undefined || stopped || maintaining) return;
        yield* withDownloads((app, manager) => manager.step(app)).pipe(
          Effect.catchCause((cause) => Effect.logWarning("Party download scheduling failed", cause))
        );
      }).pipe(Effect.forever, Effect.runFork);
    }
    const reconcileDownloads = desktop.reconcileDownloads;
    if (reconcileDownloads !== undefined) {
      let after = "";
      reconciliation = Effect.gen(function* () {
        yield* Effect.sleep("5 seconds");
        yield* reconcileDownloads;
        yield* gate.withPermit(
          Effect.gen(function* () {
            const app = services;
            if (app === undefined || maintaining || stopped) return;
            const rows = yield* app.evidence.liveBatch(after, 8);
            for (const row of rows) {
              after = row.id;
              yield* app.media.reconcile(row).pipe(Effect.ignore);
            }
            if (rows.length < 8) after = "";
          })
        );
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("File reconciliation pass failed", cause)),
        Effect.forever,
        Effect.runFork
      );
    }
    unsubscribe = desktop.queue.observe(
      () => {
        if (services === undefined && !storage.initialized()) return;
        settleLinks();
        schedule();
      },
      (id) => {
        if (services !== undefined || storage.initialized()) observe((app) => app.evidence.removeTask(id));
      }
    );
    if (services !== undefined || storage.initialized()) schedule();
  };
  const stop = Effect.gen(function* () {
    if (stopped) return;
    stopped = true;
    detach();
    detachPictures?.();
    detachMaps?.();
    if (mapped !== undefined) yield* Fiber.interrupt(mapped);
    unsubscribe?.();
    if (desktop.mapQueue !== undefined) yield* desktop.mapQueue.stop;
    if (downloadWorker !== undefined) yield* Fiber.interrupt(downloadWorker);
    if (reconciliation !== undefined) yield* Fiber.interrupt(reconciliation);
    yield* cancelScan;
    yield* stopReader;
    yield* pauseHealth.pipe(Effect.ignore);
    yield* files.close;
    yield* Effect.gen(function* () {
      if (services !== undefined) yield* services.collections.interrupted.pipe(Effect.ignore);
      batches?.clear();
      healthRecovery.clear();
      services?.session.clear();
      services = undefined;
      storage.close();
    }).pipe(exclusive);
  });
  return {
    read,
    previewDownloads: (input: Request<"PreviewDownloads">, clientId: number) =>
      withDownloads((app, manager) => manager.preview(app, input, clientId)),
    startDownloads: (input: Request<"StartDownloads">, clientId: number) =>
      withDownloads((app, manager) => manager.start(app, input, clientId)),
    downloadBatches: (input: Request<"DownloadBatches">) => withDownloads((app, manager) => manager.list(app, input)),
    controlDownloads: (input: Request<"ControlDownloads">) =>
      withDownloads((app, manager) => manager.control(app, input)),
    health: (input: Request<"Health">) =>
      read((app) => Effect.flatMap(healthScan(app).status, (scan) => readHealth(app, input, scan))),
    scanHealth,
    previewRecovery: (input: Request<"PreviewRecovery">, clientId: number) =>
      read((app) => healthRecovery.preview(app, input, clientId)),
    applyRecovery: (input: Request<"ApplyRecovery">, clientId: number) =>
      read((app) => healthRecovery.apply(app, input, clientId)),
    reconciliationPaths,
    schedule,
    status,
    currentStatus,
    recovery,
    recoverPost: (input: Request<"RecoverPost">) =>
      read((app) =>
        Effect.gen(function* () {
          const recover = desktop.recoverDownload;
          if (recover === undefined || queue === undefined) return yield* fail("unavailable");
          const tasks = yield* app.evidence.missingTasks(input);
          let count = 0;
          for (const row of tasks) {
            const task = queue.get(row.id);
            if (task?.status !== "completed" || task.enteredStatusAt !== row.saved) continue;
            if (!isDownloadTaskKind(task.kind) || task.kind === "subtitles" || task.kind === "playlist") continue;
            // Reuse this read permit. Taking another permit here can deadlock a queued recovery writer.
            const paths = yield* app.evidence.reconciliationPaths(
              task.id,
              task.createdAt,
              task.enteredStatusAt,
              task.output?.filePath
            );
            if (yield* recover(task, paths)) count++;
          }
          return count;
        })
      ),
    moveMedia,
    linkMedia,
    folders: (input: Request<"Folders">) => read((app) => desktop.folders?.read(app.db, input) ?? fail("unavailable")),
    setFolder,
    addLinks: Effect.fn("PartyHost.addLinks")(function* (input: Request<"AddLinks">) {
      yield* read((app) => app.db.one(TextId, "SELECT id FROM party WHERE id=?", input.partyId));
      // Reading an address can take minutes. Library maintenance must not wait for it.
      return yield* desktop.links?.add(input, (taskIds) =>
        linkMedia({ partyIds: [input.partyId], taskIds, linked: true })
      ) ?? fail("unavailable");
    }),
    mapQueue: Effect.suspend(() => desktop.mapQueue?.status ?? fail("unavailable")),
    controlMapQueue: (input: Request<"ControlMapQueue">) => desktop.mapQueue?.control(input) ?? fail("unavailable"),
    previewAccounts,
    applyAccounts,
    forget,
    clearIgnore,
    setPortrait: (input: Request<"SetPortrait">) => read((app) => app.media.portrait(input, desktop.portraits)),
    collect,
    cancelCollection,
    curate: (input: Request<"Curate">) => edits.withPermit(curation(curate(input))),
    previewCrop: (input: Request<"PreviewCrop">) => curation(previewCuration(input)),
    exportGraph,
    ready,
    stop,
  };
};

/**
 * One desktop's shared library access gate, scan scheduler and shutdown action.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyHost = ReturnType<typeof makePartyHost>;
let host: PartyHost | undefined;
/**
 * Register the desktop host after the complete transport is ready. Subsequent calls leave the current host intact.
 *
 * **Example** (Supply adapters created by desktop boot)
 *
 * ```ts
 * import { startPartyHost } from "./PartyHost.entry.js"
 * import type { PartyDesktop } from "./PartyHost.entry.js"
 * export const start = (makeAdapters: () => PartyDesktop) => startPartyHost(makeAdapters())
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const startPartyHost = (desktop: PartyDesktop): void => {
  host ??= makePartyHost(desktop);
};
/**
 * Attach queue listeners only after task recovery has completed. A cold store stays closed until needed.
 *
 * **Example** (Connect the queue-ready callback)
 *
 * ```ts
 * import { partyQueueReady } from "./PartyHost.entry.js"
 * export const subscribe = (onReady: (listener: () => void) => void) =>
 *   onReady(partyQueueReady)
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const partyQueueReady = (): void => {
  host?.ready();
};
/**
 * Detach task observers and await the scan, file reader and database shutdown before the app quits.
 *
 * **Example** (Release the host before running the final quit hook)
 *
 * ```ts
 * import { stopPartyHost } from "./PartyHost.entry.js"
 * export const dispose = (finish: () => void) => stopPartyHost().then(finish)
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const stopPartyHost = (): Promise<void> => {
  const active = host;
  host = undefined;
  return Effect.runPromise(active?.stop ?? Effect.void);
};
/**
 * Resolve the active desktop host when the effect runs. Convert a missing host or an unexpected defect to a library error.
 *
 * **Example** (Read current indexing status for an RPC)
 *
 * ```ts
 * import { withPartyHost } from "./PartyHost.entry.js"
 * export const status = withPartyHost(host => host.read(host.status))
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const withPartyHost = <A>(run: (host: PartyHost) => Effect.Effect<A, PartyFailure>) =>
  Effect.suspend(() => (host === undefined ? fail("unavailable") : run(host))).pipe(
    Effect.catchDefect(() => fail("unavailable"))
  );
