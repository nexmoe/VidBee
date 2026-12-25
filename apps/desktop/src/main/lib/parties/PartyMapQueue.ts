import { sanitizeOutput } from "@vidbee/task-queue/classifier";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Match from "effect/Match";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
import { CheckpointProblem, MapProblem, SavedMapQueue, WindowBatch } from "./PartyMapQueue.model.js";
import { fail } from "./PartyStore.js";
import type { PartyFailure } from "../../../shared/Parties.model.js";
import type {
  MapLabel,
  MapQueueChange,
  MapQueueResult,
  MapQueueState,
  MapQueueStatus,
} from "../../../shared/PartyMapQueue.model.js";
import type { MapAccount, MapBatch, MapEntry } from "./PartyMapQueue.model.js";

/**
 * One category of an account. `map` ends when the site is done with it, also after an interruption. Its result is true
 * when the media of this category must be downloaded later, once no mapper needs the browser session.
 *
 * @category models
 * @since 0.0.0
 */
export interface MapSource {
  readonly category: string;
  readonly key: string;
  readonly labelKey: string | null;
  readonly map: (wanted: Effect.Effect<boolean>) => Effect.Effect<boolean, MapProblem>;
}
/**
 * Everything the queue borrows from the application: a party's accounts, the mappers and the checkpoint file.
 *
 * @category models
 * @since 0.0.0
 */
export interface MapQueuePort {
  readonly accounts: (partyId: string) => Effect.Effect<ReadonlyArray<MapAccount>, MapProblem>;
  readonly canMap: (partyId: string | null, url: string) => Effect.Effect<boolean, MapProblem>;
  /** True once the application shuts its mappers down. A step that ends after that was cut off, not finished. */
  readonly closing: () => boolean;
  /** Name a category by the key of its source, or null when the address no longer offers it. */
  readonly describe: (url: string, key: string) => Pick<MapSource, "category" | "labelKey"> | null;
  /** Queue the media of one source whose map asked for a later download. */
  readonly download: (
    account: MapAccount,
    key: string,
    wanted: Effect.Effect<boolean>
  ) => Effect.Effect<void, MapProblem>;
  readonly sources: (account: MapAccount) => Stream.Stream<MapSource, MapProblem>;
  readonly store: {
    /** Null when no file exists. A failure means that the file may still be good, so it stays where it is. */
    readonly read: Effect.Effect<string | null, CheckpointProblem>;
    /** Move an unreadable file out of the way of the next write. */
    readonly setAside: Effect.Effect<void>;
    readonly write: (text: string) => Effect.Effect<void, CheckpointProblem>;
  };
}
/**
 * The shared queue as the host offers it, and the action that leaves a paused run behind when the application quits.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyMapQueue {
  readonly control: (input: MapQueueChange) => Effect.Effect<MapQueueResult, PartyFailure>;
  readonly status: Effect.Effect<MapQueueStatus, PartyFailure>;
  readonly stop: Effect.Effect<void>;
}

type Failure = MapQueueState["errors"][number];
type Owner = Pick<MapQueueState, "runId" | "partyId" | "url">;
type View = Omit<MapQueueState, keyof Owner | "stopping" | "errorCount" | "errors">;
const shownErrors = 100;
const shownText = 1000;
const partyScope = "party:";
const separator = " · ";
const encode = S.encodeEffect(SavedMapQueue);
const decode = S.decodeUnknownOption(SavedMapQueue);
const decodeChoice = S.decodeUnknownOption(S.fromJsonString(S.Struct({ autoDownload: S.NullOr(S.Boolean) })));
const decodeWindow = S.decodeUnknownOption(WindowBatch);
const newEntry = (account: MapAccount): MapEntry => ({ account, complete: false, done: [], failed: [], pending: [] });
const accountLabel = ({ name, site }: MapAccount): MapLabel => ({
  account: name,
  site,
  category: null,
  labelKey: null,
});
// The id lives in memory only: a client that saw a run before a restart has to read the queue again.
const newOwner = (partyId: string | null, url: string | null): Owner => ({ runId: uuidV4Unsafe(), partyId, url });
const has = (steps: MapEntry["failed"], key: string) => A.some(steps, (step) => step.key === key);
const unexpected = MapProblem.make({ code: "failed", state: null, message: null });
const guarded = <Value, Error>(job: Effect.Effect<Value, Error>) =>
  Effect.catchDefect(job, (defect) =>
    Effect.logWarning("A mapping step ended unexpectedly", defect).pipe(Effect.andThen(Effect.fail(unexpected)))
  );
const anyFailed = (batch: MapBatch | null) => A.some(batch?.entries ?? [], (entry) => entry.failed.length > 0);
// Only failures are left when every account is settled and each waiting download has already failed.
const onlyFailures = (batch: MapBatch) =>
  anyFailed(batch) &&
  A.every(
    batch.entries ?? [],
    (entry) => entry.complete && A.every(entry.pending, (step) => has(entry.failed, step.key))
  );

const fromWindow = (saved: WindowBatch, describe: MapQueuePort["describe"]): MapBatch => {
  const party = Str.startsWith(partyScope)(saved.scope);
  const entry = (old: NonNullable<WindowBatch["entries"]>[number]): MapEntry => {
    const { url, label, destination } = old.account;
    // The window stored a party account as its handle followed by the name of the site.
    const account: MapAccount = {
      url,
      name: party
        ? O.match(Str.lastIndexOf(separator)(label), { onNone: () => label, onSome: (end) => Str.slice(0, end)(label) })
        : label,
      site: party ? (parsePartyProfile(url)?.site ?? null) : null,
      ...(destination === undefined ? {} : { destination }),
    };
    const step = ({ key, label: text }: { readonly key: string; readonly label: string }) => {
      const known = key === "" ? null : describe(url, key);
      const category = key === "" ? null : Str.replace(`${label}${separator}`, "")(text);
      return { key, label: { ...accountLabel(account), category, ...known } };
    };
    return {
      account,
      complete: old.complete,
      done: old.done,
      failed: A.map(old.failed, step),
      pending: A.map(old.pending, step),
    };
  };
  return {
    partyId: party ? Str.slice(partyScope.length)(saved.scope) : null,
    url: party ? null : saved.scope,
    enabled: saved.enabled,
    entries: saved.entries === null ? null : A.map(saved.entries, entry),
  };
};

/**
 * Map every category of a list of accounts, one source at a time, for the window and for agents alike. The checkpoint
 * is the last settled source: an interrupted source runs again. The queue never starts by itself, so a run left by a
 * quit waits as paused.
 *
 * **Example** (Start a run for one party)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { makePartyMapQueue } from "./PartyMapQueue.js"
 * import type { MapQueuePort } from "./PartyMapQueue.js"
 * export const start = (port: MapQueuePort) => {
 *   const queue = makePartyMapQueue(port)
 *   return Effect.map(queue.control({ action: "start", partyId: "party-quartz" }), (result) => result.accepted)
 * }
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const makePartyMapQueue = (port: MapQueuePort): PartyMapQueue => {
  const opening = Semaphore.makeUnsafe(1);
  const commands = Semaphore.makeUnsafe(1);
  const writes = Semaphore.makeUnsafe(1);
  let opened = false;
  let stopped = false;
  let choice: boolean | null = null;
  let batch: MapBatch | null = null;
  // The owner outlives its batch: a finished or cancelled run stays visible until it is discarded.
  let owner = newOwner(null, null);
  let view: View | null = null;
  let errors: ReadonlyArray<Failure> = [];
  let worker: Fiber.Fiber<void> | undefined;
  let stopping = false;
  let discarding = false;
  let unsaved = false;

  const ending = () => stopped || port.closing();
  // A mapper can ask to download several times after it started. Check the
  // current claim each time, including after a pause or a library change.
  const wanted = (account: MapAccount) =>
    Effect.suspend(() =>
      !(stopping || ending()) && batch?.enabled === true && (choice ?? true)
        ? port.canMap(batch.partyId, account.url).pipe(Effect.orElseSucceed(() => false))
        : Effect.succeed(false)
    );
  const counts = () => {
    if (batch === null) return { total: view?.total ?? 0, processed: view?.processed ?? 0 };
    const entries = batch.entries ?? [];
    return { total: entries.length, processed: A.countBy(entries, (entry) => entry.complete) };
  };
  const show = (change: Partial<View>) => {
    view = { phase: "paused", current: null, problem: null, ...counts(), ...change };
  };
  const report = (): MapQueueStatus => ({
    autoDownload: choice ?? true,
    queue:
      view === null
        ? null
        : { ...owner, ...view, ...counts(), stopping, errorCount: errors.length, errors: A.take(errors, shownErrors) },
  });
  const save = writes.withPermit(
    Effect.suspend(() => encode({ version: 1, autoDownload: choice, batch: discarding ? null : batch })).pipe(
      Effect.mapError(() => CheckpointProblem.make({})),
      Effect.flatMap(port.store.write),
      Effect.uninterruptible
    )
  );
  const trySave = Effect.isSuccess(save);
  const adopt = (saved: MapBatch) => {
    batch = saved;
    owner = newOwner(saved.partyId, saved.url);
    errors = A.map(
      A.flatMap(saved.entries ?? [], (entry) => entry.failed),
      ({ label }, id): Failure => ({ id, label, code: "previousFailure", state: null, message: null })
    );
    show({ phase: onlyFailures(saved) ? "finished" : "paused" });
  };
  const load = opening.withPermit(
    Effect.gen(function* () {
      if (opened) return;
      // The next request reads again. Only a file that was read and makes no sense is set aside.
      const text = yield* Effect.catch(port.store.read, () => fail("unavailable"));
      const saved =
        text === null ? O.some<SavedMapQueue>({ version: 1, autoDownload: null, batch: null }) : decode(text);
      if (O.isSome(saved)) {
        choice = saved.value.autoDownload;
        if (saved.value.batch !== null) adopt(saved.value.batch);
      } else {
        choice = O.getOrElse(
          O.map(decodeChoice(text), (value) => value.autoDownload),
          () => null
        );
        yield* port.store.setAside;
        if (choice !== null) yield* trySave;
        show({ problem: "invalid" });
      }
      opened = true;
    }).pipe(Effect.uninterruptible)
  );

  const change = (index: number, edit: (entry: MapEntry) => MapEntry) => {
    if (batch === null || batch.entries === null) return;
    batch = {
      ...batch,
      entries: A.map(batch.entries, (entry, position) => (position === index ? edit(entry) : entry)),
    };
  };
  const entryAt = (index: number) => A.get(batch?.entries ?? [], index);
  const complain = (label: MapLabel | null, { code, state, message }: MapProblem) => {
    const text = message === null || message === "" ? null : Str.slice(0, shownText)(sanitizeOutput(message));
    errors = A.append(errors, { id: errors.length, label, code, state, message: text });
  };
  const failStep = (index: number, key: string, label: MapLabel, problem: MapProblem) => {
    change(index, (entry) => ({ ...entry, failed: A.append(entry.failed, { key, label }) }));
    complain(label, problem);
  };
  // Mappers stop before this queue does when the application quits. What they then return is not a result.
  const unlessEnding = Effect.suspend(() => (ending() ? Effect.interrupt : Effect.void));

  const mapSource = Effect.fnUntraced(function* (index: number, account: MapAccount, source: MapSource) {
    yield* unlessEnding;
    const { key } = source;
    const skip = O.exists(entryAt(index), (entry) => A.contains(entry.done, key) || has(entry.failed, key));
    if (skip || !(yield* port.canMap(batch?.partyId ?? null, account.url))) return;
    const label = { ...accountLabel(account), category: source.category, labelKey: source.labelKey };
    show({ phase: "mapping", current: label });
    const mapped = yield* source.map(wanted(account)).pipe(guarded, Effect.result);
    yield* unlessEnding;
    if (Result.isFailure(mapped)) failStep(index, key, label, mapped.failure);
    else {
      change(index, (entry) => ({
        ...entry,
        done: A.append(entry.done, key),
        pending: mapped.success ? A.append(entry.pending, { key, label }) : entry.pending,
      }));
    }
    yield* save;
  });
  const mapAccount = Effect.fnUntraced(function* (index: number, { account, complete }: MapEntry) {
    if (complete) return;
    if (!(yield* port.canMap(batch?.partyId ?? null, account.url))) {
      change(index, (entry) => ({ ...entry, complete: true, pending: [], failed: [] }));
      return;
    }
    yield* unlessEnding;
    const label = accountLabel(account);
    show({ phase: "mapping", current: label });
    yield* Stream.runForEach(port.sources(account), (source) => mapSource(index, account, source)).pipe(
      guarded,
      Effect.catchTag("MapProblem", (problem) =>
        Effect.andThen(
          unlessEnding,
          Effect.sync(() => failStep(index, "", label, problem))
        )
      )
    );
    change(index, (entry) => ({ ...entry, complete: true }));
    yield* save;
  });
  // Browser downloads share the mapper's session, so they wait until every map has ended.
  const downloadPending = Effect.fnUntraced(function* (index: number, { account, failed, pending }: MapEntry) {
    for (const { key, label } of pending) {
      if (has(failed, key)) continue;
      yield* unlessEnding;
      if (yield* wanted(account)) {
        show({ phase: "downloading", current: label });
        const queued = yield* port.download(account, key, wanted(account)).pipe(guarded, Effect.result);
        yield* unlessEnding;
        if (Result.isFailure(queued)) {
          const { state, message } = queued.failure;
          failStep(index, key, label, MapProblem.make({ code: "downloadFailed", state, message }));
          yield* save;
          continue;
        }
      }
      change(index, (entry) => ({ ...entry, pending: A.filter(entry.pending, (step) => step.key !== key) }));
      yield* save;
    }
  });
  const run = Effect.gen(function* () {
    yield* save;
    if (batch !== null && batch.entries === null) {
      const { partyId } = batch;
      if (partyId === null) return yield* MapProblem.make({ code: "invalid", state: null, message: null });
      const accounts = yield* guarded(port.accounts(partyId));
      yield* unlessEnding;
      batch = { ...batch, entries: A.map(accounts, newEntry) };
      yield* save;
    }
    yield* Effect.forEach(batch?.entries ?? [], (entry, index) => mapAccount(index, entry), {
      concurrency: 1,
      discard: true,
    });
    yield* Effect.forEach(batch?.entries ?? [], (entry, index) => downloadPending(index, entry), {
      concurrency: 1,
      discard: true,
    });
  });

  const settle = Effect.fnUntraced(function* (exit: Exit.Exit<void, MapProblem | CheckpointProblem>) {
    const failure = Exit.isFailure(exit) ? exit.cause.pipe(Cause.findErrorOption, O.getOrUndefined) : undefined;
    let phase: View["phase"] = Exit.isSuccess(exit) ? "finished" : "paused";
    let problem = unsaved || failure?._tag === "CheckpointProblem" ? ("storageError" as const) : null;
    if (discarding) phase = "cancelled";
    else if (failure?._tag === "MapProblem") complain(null, failure);
    if (discarding || (phase === "finished" && !anyFailed(batch))) {
      const settled = counts();
      const kept = batch;
      batch = null;
      const saved = yield* trySave;
      if (!saved) {
        batch = kept;
        phase = "paused";
        problem = "storageError";
      } else {
        problem = null;
        show(settled);
      }
    }
    show({ phase, problem });
    discarding = false;
    stopping = false;
    worker = undefined;
  });
  const begin = Effect.gen(function* () {
    stopping = false;
    discarding = false;
    unsaved = false;
    // Without entries the only error is that the accounts could not be read, and this run reads them again.
    if (batch?.entries === null) errors = [];
    show({ phase: batch?.entries === null ? "loading" : "mapping" });
    // Started at once so that a pause always reaches `settle`, but the first step waits until `worker` is set.
    worker = yield* Effect.andThen(Effect.yieldNow, run).pipe(
      Effect.onExit(settle),
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause) ? Effect.void : Effect.logWarning("The mapping queue is waiting", cause)
      ),
      Effect.forkDetach({ startImmediately: true })
    );
    return true;
  });
  const running = () => worker;
  // The mapper may need a moment to let go of its site. The run stays visible as stopping until then.
  const interrupt = (active: Fiber.Fiber<void>) => {
    stopping = true;
    active.interruptUnsafe();
    return true;
  };
  const start = Effect.fnUntraced(function* (partyId: string | null, account: MapAccount | null) {
    if (worker !== undefined || view?.phase === "paused" || ending()) return false;
    errors = [];
    view = null;
    const url = account?.url ?? null;
    owner = newOwner(partyId, url);
    batch = { partyId, url, enabled: choice ?? true, entries: account === null ? null : [newEntry(account)] };
    return yield* begin;
  });
  const retry = Effect.gen(function* () {
    if (worker !== undefined || ending() || batch === null || batch.entries === null) return false;
    if (!anyFailed(batch)) return false;
    batch = {
      ...batch,
      entries: A.map(batch.entries, (entry) => ({
        ...entry,
        // A failed download keeps its map. Every other failure has to visit the account again.
        complete: entry.complete && A.every(entry.failed, (step) => A.contains(entry.done, step.key)),
        failed: [],
      })),
    };
    errors = [];
    return yield* begin;
  });
  const discard = Effect.gen(function* () {
    if (view === null) return false;
    discarding = true;
    const saved = yield* trySave;
    discarding = false;
    if (!saved) {
      if (view !== null) view = { ...view, problem: "storageError" };
      return false;
    }
    batch = null;
    view = null;
    errors = [];
    return true;
  });
  const cancel = Effect.gen(function* () {
    if (worker === undefined) return yield* discard;
    if (stopping) return false;
    discarding = true;
    // Without this write a restart would bring the cancelled run back, so keep it as paused instead.
    const saved = yield* trySave;
    unsaved = !saved;
    if (unsaved) discarding = false;
    // The run may have ended by itself during the write.
    const active = running();
    return active === undefined ? yield* discard : interrupt(active);
  });
  // After a failed write the choice still counts until the application closes, but the caller has to know.
  const choose = (enabled: boolean) =>
    Effect.suspend(() => {
      choice = enabled;
      return save;
    }).pipe(
      Effect.catch(() => fail("unavailable")),
      Effect.as(true)
    );
  const adoptWindow = Effect.fnUntraced(function* (input: Extract<MapQueueChange, { readonly action: "import" }>) {
    // An agent may have started a run before the window's first request. The choice of the window counts for it too.
    const chosen = choice === null && input.autoDownload !== undefined;
    const free = worker === undefined && batch === null && view?.phase !== "paused";
    const taken = free && input.batch !== undefined;
    if (!(chosen || taken)) return false;
    const before = { owner, view, errors };
    if (chosen) choice = input.autoDownload;
    if (taken) {
      const saved = decodeWindow(input.batch);
      if (O.isSome(saved)) adopt(fromWindow(saved.value, port.describe));
      else {
        owner = newOwner(null, null);
        view = null;
        errors = [];
        show({ problem: "invalid" });
      }
    }
    const kept = yield* trySave;
    if (kept) return true;
    // The window keeps its copy after a failure and offers it again.
    if (chosen) choice = null;
    if (taken) {
      batch = null;
      ({ owner, view, errors } = before);
    }
    return yield* fail("unavailable");
  });
  const apply = Match.type<MapQueueChange>().pipe(
    Match.withReturnType<Effect.Effect<boolean, PartyFailure>>(),
    Match.discriminatorsExhaustive("action")({
      start: (input) =>
        "partyId" in input
          ? start(input.partyId, null)
          : start(null, {
              url: input.url,
              name: input.url,
              site: null,
              ...(input.destination === undefined ? {} : { destination: input.destination }),
            }),
      resume: () =>
        Effect.suspend(() =>
          batch !== null && worker === undefined && view?.phase === "paused" && !ending()
            ? begin
            : Effect.succeed(false)
        ),
      retry: () => retry,
      pause: () => Effect.sync(() => worker !== undefined && !stopping && interrupt(worker)),
      cancel: () => cancel,
      autoDownload: (input) => choose(input.enabled),
      import: adoptWindow,
    })
  );
  return {
    status: Effect.map(load, report),
    control: Effect.fn("PartyMapQueue.control")(function* (input: MapQueueChange) {
      const known = Effect.suspend(() =>
        "runId" in input && input.runId !== owner.runId ? Effect.succeed(false) : apply(input)
      );
      const change = Effect.map(Effect.andThen(load, known), (accepted) => ({ ...report(), accepted }));
      return yield* commands.withPermit(Effect.uninterruptible(change));
    }),
    // A mapper that does not let go in time dies with the application. The last settled source is already on disk.
    stop: Effect.suspend(() => {
      stopped = true;
      return worker === undefined ? Effect.void : Fiber.interrupt(worker);
    }).pipe(Effect.timeoutOption("1500 millis"), Effect.asVoid),
  };
};
