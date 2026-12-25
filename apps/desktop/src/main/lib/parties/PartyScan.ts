import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as M from "effect/MutableHashMap";
import * as H from "effect/MutableHashSet";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { loadPartySourceIndex, matchPartySourceTasks, partySourceInventory } from "./PartySources.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { PartyFailure, Portrait } from "../../../shared/Parties.model.js";
import type { SourceProfile } from "../../../shared/PartySources.model.js";
import type { ObservationInput } from "./PartyEvidence.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { PartyServices } from "./PartyServices.js";
import type { Publication } from "./PartySocial.js";
import type { LocatedFile, PartySourceIndex } from "./PartySources.driver.js";

/**
 * A bounded page of completed tasks with a continuation provided by the desktop queue.
 *
 * @category models
 * @since 0.0.0
 */
export interface TaskPage {
  readonly nextCursor: string | null;
  readonly tasks: readonly Task[];
}
/**
 * Read-only queue and subscription lookups used to validate evidence and reconcile report lifetimes.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyQueue {
  readonly get: (taskId: string) => Readonly<Task> | undefined;
  readonly list: (cursor: string | null) => TaskPage;
  /** True while an accepted download is still being prepared and has no task yet. */
  readonly starting?: (taskId: string) => boolean;
  readonly subscription: (taskId: string, subscriptionId?: string) => SourceProfile | null;
}
/**
 * The saved profile directory, library services, file reader and optional recovered queue used for one scan.
 *
 * @category models
 * @since 0.0.0
 */
export interface ScanInputs {
  readonly files: PartyFiles;
  /** Read an account picture that is already on this computer. */
  readonly picture?: ((url: string) => Effect.Effect<Portrait | null, PartyFailure>) | undefined;
  readonly queue: PartyQueue | undefined;
  readonly services: PartyServices;
  readonly userData: string;
}
const PendingTask = S.Struct({ taskId: S.String, created: S.Int, completed: S.Int });
/**
 * Require the exact task lifetime and successful status transition before promoting a staged report.
 *
 * **Example** (Reject an already removed task)
 *
 * ```ts
 * import { isCurrentCompletion } from "./PartyScan.js"
 * export const stillLive = isCurrentCompletion({ task: undefined, created: 10, completed: 15 })
 * ```
 *
 * @category guards
 * @since 0.0.0
 */
export const isCurrentCompletion = ({
  task,
  created,
  completed,
}: {
  readonly task: Readonly<Task> | undefined;
  readonly created: number;
  readonly completed: number;
}) => task?.status === "completed" && task.createdAt === created && task.enteredStatusAt === completed;
const locator = (profile: SourceProfile) => `${profile.site}\0${profile.account}`;
const pause = Effect.sleep(1);

const reconcilePending = Effect.fnUntraced(function* (services: PartyServices, queue: PartyQueue) {
  const { db, evidence } = services;
  let after = "";
  while (true) {
    const rows = yield* db.rows(
      PendingTask,
      `SELECT task_id taskId,created,completed FROM pending_member WHERE task_id>?
       UNION SELECT task_id taskId,created,completed FROM pending_gap WHERE task_id>?
       ORDER BY taskId LIMIT 48`,
      after,
      after
    );
    for (const row of rows) {
      after = row.taskId;
      if (!isCurrentCompletion({ task: queue.get(row.taskId), ...row })) yield* evidence.removeTask(row.taskId);
    }
    if (rows.length < 48) break;
    yield* pause;
  }
});

const PendingFile = S.Struct({ id: S.Int, path: S.String, stamp: S.String });
// Follow new drive numbers before completed downloads are compared with saved versions.
// Otherwise a restart would make every unchanged file look like different bytes.
const renumberDrives = Effect.fnUntraced(function* ({ services, files }: ScanInputs) {
  const { db, evidence } = services;
  const follow = Effect.fnUntraced(function* (rows: ReadonlyArray<{ readonly path: string; readonly stamp: string }>) {
    const seen = yield* Effect.forEach(
      rows,
      ({ path, stamp }) => Effect.map(files.inspect(path), (found) => ({ path, stamp, found })),
      { concurrency: 4 }
    );
    yield* evidence.renumber(seen);
  });
  let after = "";
  while (true) {
    const rows = yield* evidence.liveBatch(after);
    yield* follow(rows);
    if (rows.length < 48) break;
    after = rows[rows.length - 1]?.id ?? after;
    yield* pause;
  }
  let last = 0;
  while (true) {
    const rows = yield* db.rows(
      PendingFile,
      "SELECT rowid id,path,stamp FROM pending_member WHERE stamp IS NOT NULL AND rowid>? ORDER BY rowid LIMIT 48",
      last
    );
    yield* follow(rows);
    if (rows.length < 48) break;
    last = rows[rows.length - 1]?.id ?? last;
    yield* pause;
  }
});

const refreshLocations = Effect.fnUntraced(function* ({ services }: ScanInputs) {
  const { evidence, media } = services;
  let after = "";
  let partial = false;
  while (true) {
    const rows = yield* evidence.liveBatch(after);
    for (const row of rows) {
      after = row.id;
      const result = yield* Effect.result(media.reconcile(row));
      if (Result.isFailure(result)) partial = true;
    }
    if (rows.length < 48) break;
    yield* pause;
  }
  return partial;
});

const matchCompleted = Effect.fnUntraced(function* (input: ScanInputs, queue: PartyQueue, index: PartySourceIndex) {
  const { services, files } = input;
  const { evidence, db, media } = services;
  const seen = H.empty<string>();
  let cursor: string | null = null;
  let partial = (yield* db.number("SELECT EXISTS(SELECT 1 FROM pending_gap) n")) === 1;
  do {
    const page: TaskPage = queue.list(cursor);
    const members = M.empty<string, readonly string[]>();
    const publications = M.empty<string, readonly Publication[]>();
    const located = M.empty<string, readonly LocatedFile[]>();
    const priorStamps = M.empty<string, string>();
    const edited = H.empty<string>();
    const tasks = M.empty<string, Task>();
    for (const task of page.tasks) {
      M.set(tasks, task.id, task);
      const pending = yield* evidence.pending(task.id, task.createdAt, task.enteredStatusAt);
      const proven: string[] = [];
      for (const { path, stamp } of pending) {
        // Keep the observed version through attribution and file I/O. Pre-v3
        // staging has no stamp and cannot attest to today's bytes.
        if (stamp === null) {
          partial = true;
          continue;
        }
        M.set(priorStamps, `${task.id}\0${path}`, stamp);
        proven.push(path);
      }
      const promoted = yield* evidence.promoted(task.id, task.createdAt, task.enteredStatusAt);
      for (const member of promoted) {
        if (member.path === task.output?.filePath || proven.includes(member.path)) continue;
        // A previous completion cannot vouch for new bytes at the same path.
        if ((yield* files.inspect(member.path)) !== member.stamp) continue;
        proven.push(member.path);
        M.set(priorStamps, `${task.id}\0${member.path}`, member.stamp);
      }
      if (pending.length > 0 || promoted.length > 0) {
        const receipts = yield* evidence.social.publications(task.id, task.createdAt, task.enteredStatusAt);
        for (const receipt of receipts) {
          const identity = `${task.id}\0${receipt.path}`;
          if (!M.has(priorStamps, identity)) M.set(priorStamps, identity, receipt.stamp);
        }
        M.set(publications, task.id, receipts);
      }
      if (proven.length > 0) M.set(members, task.id, proven);
      // The downloader's own list does not follow a file to another folder or name. The library does.
      if (task.output?.collectionSummary?.manifestPath !== undefined) {
        const found: LocatedFile[] = [];
        const queued = H.fromIterable([task.output.filePath, ...(task.output.memberPaths ?? [])]);
        for (const { member, path, post, stamp } of yield* evidence.located(task.id)) {
          const key = `${task.id}\0${path}`;
          const current = yield* files.inspect(path);
          if (current === stamp) M.set(priorStamps, key, stamp);
          // An edited file keeps its post and member only while the queue still names it.
          else if (current === null || !H.has(queued, path)) continue;
          else {
            // Replace the known version first. Only that keeps the member and the parties it was linked to by hand.
            const known = yield* evidence.location(path);
            if (known !== undefined) yield* Effect.result(media.reconcile(known));
            if ((yield* evidence.location(path))?.stamp === current) M.set(priorStamps, key, current);
            else H.add(edited, key);
          }
          found.push({ path, post, ...(member === "" ? {} : { member }) });
        }
        if (found.length > 0) M.set(located, task.id, found);
      }
    }
    // Without any ignored file nothing was forgotten. A named file that the library never held is then
    // one whose report got lost.
    const unread = H.empty<string>();
    if ((yield* evidence.hasIgnores) === 0) {
      for (const path of A.flatMap(page.tasks, (task) => task.output?.memberPaths ?? []))
        if ((yield* evidence.location(path)) === undefined) H.add(unread, path);
    }
    const batch = yield* matchPartySourceTasks(index, {
      tasks: page.tasks,
      unread: (path) => H.has(unread, path),
      members: (id) => O.getOrElse(M.get(members, id), () => []),
      publications: (id) => O.getOrElse(M.get(publications, id), () => []),
      located: (id) => O.getOrElse(M.get(located, id), () => []),
      subscription: queue.subscription,
    });
    partial = partial || batch.partial;
    const linkedProfiles = yield* evidence.linked;
    const linked = H.fromIterable(A.map(linkedProfiles, locator));
    for (const candidates of A.chunksOf(batch.files, 16)) {
      const guarded = (yield* evidence.hasIgnores) === 1;
      const generation = (yield* db.metadata).generation;
      const inputs: ObservationInput[] = [];
      for (const source of candidates) {
        // Its known version could not be replaced. The check of the known files tries again.
        if (H.has(edited, `${source.taskId}\0${source.path}`)) continue;
        const stamp = yield* files.inspect(source.path);
        const prior = O.getOrUndefined(M.get(priorStamps, `${source.taskId}\0${source.path}`));
        if (stamp === null || (prior !== undefined && prior !== stamp)) {
          partial = true;
          continue;
        }
        if (!guarded) {
          inputs.push({ source, stamp });
          continue;
        }
        const existing = yield* evidence.location(source.path);
        if (existing?.stamp === stamp && existing.sha !== null) {
          inputs.push({ source, stamp });
          continue;
        }
        if (!H.has(linked, locator(source.profile))) continue;
        const verified = yield* Effect.result(files.verify(source.path, stamp, false));
        if (Result.isFailure(verified) || (yield* files.inspect(source.path)) !== stamp) {
          partial = true;
          continue;
        }
        inputs.push({ source, stamp, digest: verified.success });
      }
      if ((yield* db.metadata).generation !== generation) {
        partial = true;
        continue;
      }
      // The queue is authoritative until promotion commits. Check the exact completion
      // after all file I/O and before entering the synchronous SQLite transaction.
      const valid = A.filter(inputs, ({ source }) => {
        const task = O.getOrUndefined(M.get(tasks, source.taskId));
        return (
          task !== undefined &&
          isCurrentCompletion({ task: queue.get(task.id), created: task.createdAt, completed: task.enteredStatusAt })
        );
      });
      if (valid.length !== inputs.length) partial = true;
      if (valid.length > 0) yield* evidence.ingest(valid);
      yield* pause;
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (H.has(seen, cursor) || page.tasks.length === 0) {
        partial = true;
        break;
      }
      H.add(seen, cursor);
      yield* pause;
    }
  } while (cursor !== null);
  return partial;
});

// Maps saved before the library kept pictures still name one. Its signed URL has
// usually expired, so use only a copy that this computer already downloaded.
const savePictures = Effect.fnUntraced(function* ({ picture, services }: ScanInputs, index: PartySourceIndex) {
  if (picture === undefined) return;
  for (const { profile, url } of M.values(index.pictures)) {
    if ((yield* services.evidence.hasPicture(profile)) === 1) continue;
    const saved = yield* Effect.result(picture(url));
    if (Result.isSuccess(saved) && saved.success !== null) yield* services.evidence.fillPicture(profile, saved.success);
    yield* pause;
  }
});

/**
 * Refresh from saved maps and completed tasks, then verify linked files in the background. Scanning cannot enqueue a download or initiate mapping.
 *
 * **Example** (Refresh the local inventory while queue recovery is pending)
 *
 * ```ts
 * import { scanLibrary } from "./PartyScan.js"
 * import type { ScanInputs } from "./PartyScan.js"
 * export const localOnly = (input: ScanInputs) => scanLibrary({ ...input, queue: undefined })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const scanLibrary = Effect.fnUntraced(function* (input: ScanInputs) {
  const { services, userData, queue } = input;
  const { evidence, media } = services;
  if (queue !== undefined) {
    yield* reconcilePending(services, queue);
    // Runs before sources are matched so that a linked file can also record where it came from.
    yield* services.links.settle({ get: queue.get, thorough: true });
  }
  const knownProfiles = yield* evidence.known;
  const index = yield* loadPartySourceIndex({ userData, knownProfiles });
  const inventory = partySourceInventory({ index });
  for (const batch of A.chunksOf(inventory.profiles, 32)) {
    yield* evidence.importInventory(batch, []);
    yield* pause;
  }
  for (const batch of A.chunksOf(inventory.posts, 32)) {
    yield* evidence.importInventory([], batch);
    yield* pause;
  }
  yield* savePictures(input, index);
  yield* renumberDrives(input);
  const taskPartial = queue === undefined ? true : yield* matchCompleted(input, queue, index);
  const locationPartial = yield* refreshLocations(input);
  let partial = inventory.partial || taskPartial || locationPartial;
  const refreshedAt = yield* Clock.currentTimeMillis;
  yield* evidence.refresh(refreshedAt, partial);
  let after = "";
  while (true) {
    const next = yield* evidence.toVerify(after);
    if (next === undefined) break;
    after = next.id;
    const result = yield* Effect.result(media.verifyLocation(next, false));
    if (Result.isFailure(result)) {
      partial = true;
      yield* Effect.result(media.reconcile(next));
    }
    yield* pause;
  }
  if (partial) yield* evidence.refresh(refreshedAt, true);
});
