import { emptyStreak, streakAfterFailure } from "@vidbee/downloader-core/DownloadFailure.model";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as M from "../../../shared/Parties.model.js";
import { candidates, currentCandidate } from "./PartyDownloadCandidates.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { FailureStreak } from "@vidbee/downloader-core/DownloadFailure.model";
import type { Candidate, DownloadPort, Outcome } from "./PartyDownloadPort.js";
import type { PartyServices } from "./PartyServices.js";
import type { Store } from "./PartyStore.js";

const windowSize = 4;
const lifetime = 300_000;
const Scope = S.fromJsonString(M.DownloadScope);
const Batch = S.Struct({ ...M.DownloadBatch.fields, scope: Scope });
const Active = S.Struct({ batch: S.String, task: S.String });
const Running = S.Struct({ ...Active.fields, site: S.String });
const Item = S.Struct({
  ...Active.fields,
  retry: S.Int,
  candidate: S.fromJsonString(
    S.Struct({
      member: S.optionalKey(S.String),
      key: S.String,
      partyId: S.String,
      accountId: S.String,
      mappedId: S.String,
      site: S.String,
      profile: S.String,
      listing: S.String,
      post: S.String,
      url: S.String,
      partial: S.Boolean,
      media: LiteralKit(["image", "video", "mixed", "unknown"]),
      bytes: S.NullOr(S.Int),
      receipt: S.NullOr(S.String),
      saved: S.NullOr(S.Int),
      kind: LiteralKit(["new", "missing", "partial", "excluded", "unavailable"]),
    })
  ),
  target: S.fromJsonString(S.Struct({ path: S.String, free: S.NullOr(S.Int), volume: S.String })),
});
const encode = S.encodeEffect(S.fromJsonString(S.Unknown));
const summary = `SELECT b.id,b.scope,b.created createdAt,b.phase,b.reason,count(i.task) total,
  count(*) FILTER(WHERE state='pending') pending,count(*) FILTER(WHERE state='active') active,
  count(*) FILTER(WHERE state='completed') completed,count(*) FILTER(WHERE state='failed') failed,
  count(*) FILTER(WHERE state='skipped') skipped
  FROM download_batch b LEFT JOIN download_item i ON b.id=i.batch WHERE b.phase<>'preview'`;
const read = (db: Store, id: string) => db.one(Batch, `${summary} AND b.id=? GROUP BY b.id`, id);
const itemLimit = 200;
const { inQueue: _inQueue, ...storedItem } = M.DownloadBatchItem.fields;
const Unsettled = S.Struct(storedItem);
const unsettled = (db: Store, id: string) =>
  db.rows(
    Unsettled,
    `SELECT task taskId,state,candidate->>'$.partyId' partyId,candidate->>'$.accountId' accountId,
    candidate->>'$.mappedId' mappedId,candidate->>'$.site' site,candidate->>'$.url' url
    FROM download_item WHERE batch=? AND state IN ('failed','active') ORDER BY state DESC,round,rowid LIMIT ?`,
    id,
    itemLimit
  );
const list = Effect.fnUntraced(function* (
  { db }: PartyServices,
  input: M.Request<"DownloadBatches">,
  port: DownloadPort
) {
  const batches: ReadonlyArray<M.DownloadBatch> = yield* db.rows(
    Batch,
    `${summary} AND (? IS NULL OR EXISTS(
    SELECT 1 FROM download_item x WHERE x.batch=b.id AND x.party=?))
    AND (? IS NULL OR b.id=?) AND (? IS NULL OR b.phase=?)
    GROUP BY b.id ORDER BY b.created DESC,b.rowid DESC LIMIT ?`,
    input.partyId ?? null,
    input.partyId ?? null,
    input.id ?? null,
    input.id ?? null,
    input.phase ?? null,
    input.phase ?? null,
    input.limit ?? -1
  );
  if (input.id === undefined) return batches;
  return yield* Effect.forEach(
    batches,
    (batch) =>
      Effect.map(
        unsettled(db, batch.id),
        (items): M.DownloadBatch => ({
          ...batch,
          items: A.map(items, (item) => ({ ...item, inQueue: port.status(item.taskId) !== "unavailable" })),
        })
      ),
    { concurrency: 1 }
  );
});

const finish = (db: Store, id: string) =>
  db.exec(
    `UPDATE download_batch SET phase='complete',
  reason=CASE WHEN EXISTS(SELECT 1 FROM download_item WHERE batch=download_batch.id AND state='failed')
    THEN reason ELSE NULL END
  WHERE id=? AND phase IN ('running','paused') AND NOT EXISTS(
    SELECT 1 FROM download_item WHERE batch=? AND state IN ('pending','active'))`,
    id,
    id
  );
const reserved = `EXISTS(SELECT 1 FROM download_item r WHERE r.identity=download_item.identity
  AND r.state IN ('pending','active'))`;
const nextTurn = "(SELECT coalesce(max(turn),0)+1 FROM download_batch)";
const matches = (scope: M.DownloadScope, row: Candidate) =>
  row.kind !== "excluded" &&
  (scope.media === "all" || scope.media === row.media) &&
  (scope.policy === "all" || scope.policy === row.kind || (scope.policy === "partial" && row.partial));

const stage = Effect.fnUntraced(function* (
  app: PartyServices,
  scope: M.DownloadScope,
  client: number,
  session: string,
  port: DownloadPort
) {
  const { db } = app;
  let excluded = 0;
  let unavailable = 0;
  let duplicates = 0;
  let prepared = 0;
  port.begin?.();
  const prepare = Effect.fnUntraced(function* (row: Candidate) {
    if (row.kind === "unavailable") {
      unavailable++;
      return [];
    }
    if (!matches(scope, row)) {
      excluded++;
      return [];
    }
    const result = yield* port.prepare(app, row).pipe(Effect.orElseSucceed(() => undefined));
    if (result === undefined || result.state === "unavailable") {
      unavailable++;
      return [];
    }
    if (result.state === "duplicate") {
      duplicates++;
      return [];
    }
    const targets = result.members === undefined ? [row] : A.map(result.members, (member) => ({ ...row, member }));
    prepared += targets.length;
    return A.map(targets, (candidate) => ({ row: candidate, target: result.target, task: key() }));
  });
  const rows = yield* candidates(app, scope);
  // This waits for files, so it must stay outside the transaction. Other library work would fail meanwhile.
  const items = yield* Effect.forEach(rows, prepare, { concurrency: 1 }).pipe(Effect.map(A.flatten));
  const token = key();
  const save = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* db.exec(
      `DELETE FROM download_batch WHERE phase='preview' AND (created<=? OR session<>? OR id IN
      (SELECT id FROM download_batch WHERE phase='preview' ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 7))`,
      now - lifetime,
      session
    );
    const encodedScope = yield* S.encodeEffect(Scope)(scope);
    yield* db.exec(
      "INSERT INTO download_batch(id,scope,created,phase,client,session) VALUES(?,?,?,'preview',?,?)",
      token,
      encodedScope,
      now,
      client,
      session
    );
    for (const chunk of A.chunksOf(items, 256)) {
      const encoded = yield* encode(chunk);
      yield* db.exec(
        `INSERT INTO download_item(batch,identity,party,round,candidate,target,task,state)
        SELECT ?,planned,value->>'$.row.partyId',0,value->'$.row',value->'$.target',value->>'$.task','preview'
        FROM (SELECT value,CASE WHEN value->>'$.row.member' IS NULL THEN value->>'$.row.key'
          ELSE json_array('member',value->>'$.row.site',value->>'$.row.member') END planned FROM json_each(?))
        WHERE NOT EXISTS(SELECT 1 FROM download_item r WHERE r.identity=planned AND r.state IN ('pending','active'))
        ON CONFLICT(batch,identity) DO NOTHING`,
        token,
        encoded
      );
    }
    const totals = yield* db.one(
      S.Struct({ eligible: S.Int, knownBytes: S.Int, unknownSizes: S.Int }),
      `SELECT count(*) eligible,coalesce(sum(candidate->>'$.bytes'),0) knownBytes,
      count(*) FILTER(WHERE candidate->>'$.bytes' IS NULL) unknownSizes FROM download_item WHERE batch=?`,
      token
    );
    const destinations = yield* db.rows(
      S.Struct({ path: S.String, free: S.NullOr(S.Int) }),
      "SELECT target->>'$.path' path,min(target->>'$.free') free FROM download_item WHERE batch=? GROUP BY path ORDER BY path",
      token
    );
    return { ...totals, destinations };
  });
  const saved = yield* db.write(save);
  return { token, ...saved, excluded, unavailable, duplicates: duplicates + prepared - saved.eligible };
});

const confirm = Effect.fnUntraced(function* (db: Store, id: string, client: number, session: string) {
  const now = yield* Clock.currentTimeMillis;
  const found = yield* db.first(
    TextId,
    `UPDATE download_batch SET phase='running',created=?,client=NULL,session=NULL,turn=${nextTurn}
    WHERE id=? AND phase='preview' AND client=? AND session=? AND created>? RETURNING id`,
    now,
    id,
    client,
    session,
    now - lifetime
  );
  if (found === undefined) return yield* fail("stalePreview");
  yield* db.exec(
    `WITH ranks AS MATERIALIZED (
      SELECT rowid item,row_number() OVER(PARTITION BY candidate->>'$.accountId' ORDER BY rowid) position
      FROM download_item WHERE batch=? AND NOT ${reserved})
    UPDATE download_item SET round=ranks.position,state='pending' FROM ranks WHERE download_item.rowid=ranks.item`,
    id
  );
  yield* db.exec("UPDATE download_item SET state='skipped' WHERE batch=? AND state='preview'", id);
  yield* finish(db, id);
  return yield* read(db, id);
});

const change = Effect.fnUntraced(function* (db: Store, { id, action }: M.Request<"ControlDownloads">) {
  const batch = yield* read(db, id);
  let changed = true;
  if (action === "cancel" && (batch.phase === "paused" || batch.phase === "running")) {
    yield* db.exec("UPDATE download_batch SET phase='cancelled',reason=NULL WHERE id=?", id);
    yield* db.exec("UPDATE download_item SET state='skipped' WHERE batch=? AND state='pending'", id);
  } else if (action === "pause" && batch.phase === "running") {
    yield* db.exec("UPDATE download_batch SET phase='paused',reason=NULL WHERE id=?", id);
  } else if (
    (action === "resume" && batch.phase === "paused") ||
    (action === "retry" && batch.failed > 0 && batch.phase !== "cancelled")
  ) {
    if (action === "retry")
      yield* db.exec(
        `UPDATE download_item SET retry=1,state=CASE WHEN ${reserved} THEN 'skipped' ELSE 'pending' END
      WHERE batch=? AND state='failed'`,
        id
      );
    yield* db.exec(`UPDATE download_batch SET phase='running',reason=NULL,turn=${nextTurn} WHERE id=?`, id);
    yield* finish(db, id);
  } else changed = false;
  const result: M.DownloadBatch = { ...(yield* read(db, id)), changed };
  return result;
});

/** A cancelled batch never goes on. An item that still waited in it would keep its post from every later batch. */
const skipCancelled = (db: Store) =>
  db.exec(
    `UPDATE download_item SET state='skipped' WHERE state='pending' AND batch IN (
    SELECT id FROM download_batch WHERE phase='cancelled')`
  );

const settle = Effect.fnUntraced(function* (
  db: Store,
  { task, batch }: typeof Active.Type,
  outcome: Outcome,
  polled: boolean,
  repeated: boolean
) {
  if (outcome === "queued") return;
  const settled = outcome === "completed" || outcome === "failed" || outcome === "skipped";
  // A vanished queue task may already have written files. Only explicit retry can re-admit it. One that waits after
  // repeated failures is still in the queue, so the batch goes on with it.
  const state = settled ? outcome : polled && outcome !== "repeated" ? "failed" : "pending";
  yield* db.exec("UPDATE download_item SET state=? WHERE task=?", state, task);
  yield* skipCancelled(db);
  if (!settled || repeated)
    yield* db.exec(
      "UPDATE download_batch SET phase='paused',reason=? WHERE id=? AND phase='running'",
      repeated ? "repeated" : polled && outcome === "unavailable" ? "interrupted" : outcome,
      batch
    );
  yield* finish(db, batch);
});

/** Failures of each site in a batch since its last finished download. They live in memory, as the queue's own do. */
type Streaks = MutableHashMap.MutableHashMap<string, HashMap.HashMap<string, FailureStreak>>;

/** Count one more result of a site. True when so many failed for one reason that the batch has to wait. */
const countResult = (
  streaks: Streaks,
  { batch, site, task }: typeof Running.Type,
  outcome: Outcome,
  port: DownloadPort
): boolean => {
  const cause = outcome === "failed" ? port.cause(task) : Option.none();
  if (outcome !== "completed" && Option.isNone(cause)) return false;
  const sites = Option.getOrElse(MutableHashMap.get(streaks, batch), () => HashMap.empty<string, FailureStreak>());
  const previous = Option.getOrElse(HashMap.get(sites, site), () => emptyStreak);
  const streak = Option.match(cause, {
    onNone: () => emptyStreak,
    onSome: (latest) => streakAfterFailure(previous, latest),
  });
  MutableHashMap.set(streaks, batch, HashMap.set(sites, site, streak));
  return streak.tripped !== null;
};

const reconcile = Effect.fnUntraced(function* (db: Store, port: DownloadPort, streaks: Streaks) {
  let active = 0;
  const running = yield* db.rows(
    Running,
    "SELECT task,batch,candidate->>'$.site' site FROM download_item WHERE state='active' ORDER BY rowid"
  );
  for (const row of running) {
    const outcome = port.status(row.task);
    if (outcome === "queued") active++;
    else yield* db.write(settle(db, row, outcome, true, countResult(streaks, row, outcome, port)));
  }
  return active;
});

const claim = Effect.fnUntraced(function* (db: Store) {
  const batch = yield* db.first(
    TextId,
    `SELECT id FROM download_batch b WHERE phase='running' AND EXISTS(
    SELECT 1 FROM download_item WHERE batch=b.id AND state='pending') ORDER BY turn,created,id LIMIT 1`
  );
  if (batch === undefined) return;
  const item = yield* db.one(
    Item,
    `SELECT batch,task,candidate,target,retry FROM download_item
    WHERE batch=? AND state='pending' ORDER BY round,rowid LIMIT 1`,
    batch.id
  );
  yield* db.exec(`UPDATE download_batch SET turn=${nextTurn} WHERE id=?`, batch.id);
  yield* db.exec("UPDATE download_item SET state='active' WHERE task=?", item.task);
  return item;
});

/**
 * Persist reviewed selections and rotate between running batches and accounts.
 * The host serializes commands and ticks. Commit the task identity before calling the queue.
 *
 * **Example** (Discard approvals when a store closes)
 * ```ts
 * import { makeDownloadBatches } from "./PartyDownloadBatches.js"
 * export const close = (port: Parameters<typeof makeDownloadBatches>[0]) => makeDownloadBatches(port).clear
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeDownloadBatches = (port: DownloadPort) => {
  let session = key();
  const streaks: Streaks = MutableHashMap.empty();
  const clear = () => {
    port.begin?.();
    MutableHashMap.clear(streaks);
    session = key();
  };
  const preview = (
    app: PartyServices,
    scope: M.DownloadScope,
    client: number
  ): Effect.Effect<M.DownloadPreview, M.PartyFailure> => stage(app, scope, client, session, port);
  const start = (app: PartyServices, input: M.Request<"StartDownloads">, client: number) =>
    app.db.write(confirm(app.db, input.token, client, session));
  const control = Effect.fnUntraced(function* (app: PartyServices, input: M.Request<"ControlDownloads">) {
    const batch = yield* app.db.write(change(app.db, input));
    // Whoever goes on with a batch gives its sites a new count, here and in the queue.
    MutableHashMap.remove(streaks, input.id);
    if (port.startOver !== undefined && batch.changed === true && batch.phase === "running") {
      const waiting = yield* app.db.rows(
        TextId,
        "SELECT task id FROM download_item WHERE batch=? AND state='pending'",
        input.id
      );
      yield* port.startOver(A.map(waiting, (item) => item.id));
    }
    return batch;
  });
  const interrupt = Effect.fnUntraced(function* ({ db }: PartyServices) {
    clear();
    yield* db.write(
      Effect.gen(function* () {
        yield* db.exec("DELETE FROM download_batch WHERE phase='preview'");
        yield* db.exec("UPDATE download_batch SET phase='paused',reason='interrupted' WHERE phase='running'");
        yield* skipCancelled(db);
      })
    );
    yield* reconcile(db, port, streaks);
  });
  const step = Effect.fnUntraced(function* (app: PartyServices) {
    const { db } = app;
    const active = yield* reconcile(db, port, streaks);
    for (let slot = active; slot < windowSize; slot++) {
      const item = yield* db.write(claim(db));
      if (item === undefined) return;
      // It can have finished in Home after the batch gave its place away.
      if (port.status(item.task) === "completed") {
        yield* db.write(settle(db, item, "completed", false, false));
        continue;
      }
      const current = yield* currentCandidate(app, item.candidate);
      const outcome = current
        ? yield* port
            .admit(app, item.candidate, item.target, item.task, item.retry === 1)
            .pipe(Effect.orElseSucceed(() => "unavailable" as const))
        : "skipped";
      if (outcome !== "queued") yield* db.write(settle(db, item, outcome, false, false));
    }
  });
  return {
    preview,
    start,
    list: (app: PartyServices, input: M.Request<"DownloadBatches">) => list(app, input, port),
    control,
    step,
    interrupt,
    clear,
  };
};
