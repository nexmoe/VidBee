import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as M from "../../../shared/Parties.model.js";
import { fail, TextId } from "./PartyStore.js";
import type { PartyServices } from "./PartyServices.js";

const Scope = S.fromJsonString(M.HealthScan.fields.scope);
const Progress = S.Struct({ ...M.HealthScan.fields, scope: Scope, cursor: S.String });
const selection = `FROM occurrence o WHERE o.current=1 AND o.id>?
  AND (? IS NULL OR o.item_id=?) AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id)
  AND EXISTS(SELECT 1 FROM observation s JOIN claim c ON c.account_id=s.account_id
    JOIN mapped_post m ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
    LEFT JOIN mapped_member l ON l.mapped_id=m.id AND l.member=s.member
    WHERE s.occurrence_id=o.id AND s.state IN ('supported','attached') AND l.listed IS NOT 0
      AND (? IS NULL OR c.party_id=?) AND (? IS NULL OR s.account_id=?)
      AND (? IS NULL OR s.listing=?) AND (? IS NULL OR m.id=?))`;
const args = (scope: M.HealthScope) => [
  scope.itemId ?? null,
  scope.itemId ?? null,
  scope.partyId ?? null,
  scope.partyId ?? null,
  scope.accountId ?? null,
  scope.accountId ?? null,
  scope.listing ?? null,
  scope.listing ?? null,
  scope.mappedId ?? null,
  scope.mappedId ?? null,
];

/**
 * Manage one local scan with a durable keyset cursor. Only the host starts a worker.
 *
 * **Example** (Read progress without touching files)
 * ```ts
 * import { healthScan } from "./PartyHealthScan.js"
 * export const progress = (app: Parameters<typeof healthScan>[0]) => healthScan(app).status
 * ```
 * @category services
 * @since 0.0.0
 */
export const healthScan = (app: PartyServices) => {
  const { db } = app;
  const read = db.first(Progress, "SELECT scope,phase,checked,total,updated updatedAt,cursor FROM health_scan");
  const status: Effect.Effect<M.HealthScan, M.PartyFailure> = Effect.gen(function* () {
    const row = yield* read;
    if (row === undefined) return { phase: "idle", checked: 0, total: 0, updatedAt: 0, scope: {} };
    const { phase, checked, total, updatedAt, scope } = row;
    return { phase, checked, total, updatedAt, scope };
  });
  const transition = (phase: "paused" | "running" | "failed") =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      db.exec(
        "UPDATE health_scan SET phase=?,updated=? WHERE phase=?",
        phase,
        now,
        phase === "running" ? "paused" : "running"
      )
    );
  const command = Effect.fnUntraced(function* (input: M.Request<"ScanHealth">) {
    if (input.action === "start") {
      const scope = yield* S.encodeEffect(Scope)(input).pipe(Effect.catch(() => fail("invalid")));
      const total = yield* db.number(`SELECT count(*) n ${selection}`, "", ...args(input));
      const now = yield* Clock.currentTimeMillis;
      yield* db.exec(
        `INSERT OR REPLACE INTO health_scan(singleton,scope,phase,checked,total,updated,cursor)
        VALUES(1,?,?,0,?,?,'')`,
        scope,
        total === 0 ? "complete" : "running",
        total,
        now
      );
    } else yield* transition(input.action === "pause" ? "paused" : "running");
    return yield* status;
  });
  const run = Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(8);
      const scan = yield* read;
      if (scan?.phase !== "running") return;
      const rows = yield* db.rows(
        TextId,
        `SELECT o.id ${selection} ORDER BY o.id LIMIT 16`,
        scan.cursor,
        ...args(scan.scope)
      );
      let cursor = scan.cursor;
      for (const row of rows) {
        cursor = row.id;
        const file = yield* app.evidence.current(row.id);
        if (file !== undefined) yield* app.media.checkHealth(file);
      }
      const checked = scan.checked + rows.length;
      const done = rows.length < 16 || checked >= scan.total;
      const now = yield* Clock.currentTimeMillis;
      yield* db.exec(
        `UPDATE health_scan SET cursor=?,checked=?,total=?,phase=?,updated=? WHERE phase='running'`,
        cursor,
        checked,
        done ? checked : scan.total,
        done ? "complete" : "running",
        now
      );
      if (done) return;
    }
  }).pipe(
    Effect.catchDefect(() => fail("unavailable")),
    Effect.catch(() => transition("failed"))
  );
  return { status, command, run, pause: transition("paused") };
};
