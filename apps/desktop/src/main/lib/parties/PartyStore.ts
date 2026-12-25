import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import * as S from "effect/Schema";
import * as Client from "effect/sql/SqlClient";
import { PartyFailure } from "../../../shared/Parties.model.js";
import {
  eighthSchema,
  eleventhSchema,
  fifteenthSchema,
  fifthSchema,
  fourteenthSchema,
  fourthSchema,
  initialSchema,
  ninthSchema,
  rebuildAccounts,
  rebuildDirty,
  rebuildMapped,
  schemaVersion,
  secondSchema,
  seventhSchema,
  sixthSchema,
  tenthSchema,
  thirdSchema,
  thirteenthSchema,
  twelfthSchema,
} from "./PartySchema.js";
import type { FailureCode } from "../../../shared/Parties.model.js";

/**
 * Create a typed library failure without sending SQL text, paths or native errors to the renderer.
 *
 * **Example** (Refuse a superseded preview)
 *
 * ```ts
 * import { fail } from "./PartyStore.js"
 * export const expired = fail("stalePreview")
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const fail = (code: FailureCode) => Effect.fail(PartyFailure.make({ code }));
/**
 * Generate a non-reusable UUID for a new library identity or opaque selection.
 *
 * **Example** (Assign a fresh identity independently of a handle)
 *
 * ```ts
 * import { key } from "./PartyStore.js"
 * export const newAccount = (handle: string) => ({ id: key(), handle })
 * ```
 *
 * @category storage
 * @since 0.0.0
 */
export const key = () => SecureRandom.uuidV4Unsafe();
/**
 * Decode a single text ID selected by a store query.
 *
 * **Example** (Read an account identity from an alias)
 *
 * ```ts
 * import { TextId } from "./PartyStore.js"
 * import type { Store } from "./PartyStore.js"
 * export const alias = (db: Store) => (id: string) =>
 *   db.first(TextId, "SELECT canonical id FROM account WHERE id=? AND canonical IS NOT NULL", id)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TextId = S.Struct({ id: S.String });
const NumberRow = S.Struct({ n: S.Int });
const Check = S.Struct({ quick_check: S.String });
const Metadata = S.Struct({
  revision: S.Int,
  generation: S.Int,
  last_refresh: S.NullOr(S.Int),
  partial: S.Int,
  cleanup: S.Int,
});
/**
 * The store revision, recovery generation, last scan and outstanding recovery work.
 *
 * @category models
 * @since 0.0.0
 */
export type Metadata = typeof Metadata.Type;

/**
 * Bind the library to the supplied SQL client. Transactions refresh affected projections before publishing the new revision. Raw SQL errors stay in main.
 *
 * **Example** (Read metadata using the dedicated library connection)
 *
 * ```ts
 * import { makeStore } from "./PartyStore.js"
 * import * as Effect from "effect/Effect"
 * export const readMetadata = Effect.flatMap(makeStore(), db => db.metadata)
 * ```
 *
 * @category storage
 * @since 0.0.0
 */
export const makeStore = Effect.fnUntraced(function* () {
  const sql = yield* Client.SqlClient;
  const exec = (text: string, ...args: ReadonlyArray<unknown>) =>
    sql.unsafe(text, args).pipe(
      Effect.asVoid,
      Effect.mapError(() => PartyFailure.make({ code: "unavailable" }))
    );
  const rows = <A extends S.Constraint>(schema: A, text: string, ...args: ReadonlyArray<unknown>) =>
    sql.unsafe(text, args).pipe(
      Effect.flatMap(S.decodeUnknownEffect(S.Array(schema))),
      Effect.mapError(() => PartyFailure.make({ code: "unavailable" }))
    );
  const first = <A extends S.Constraint>(schema: A, text: string, ...args: ReadonlyArray<unknown>) =>
    rows(schema, text, ...args).pipe(Effect.map((values) => values[0]));
  const one = <A extends S.Constraint>(schema: A, text: string, ...args: ReadonlyArray<unknown>) =>
    first(schema, text, ...args).pipe(
      Effect.filterOrFail(
        (value) => value !== undefined,
        () => PartyFailure.make({ code: "missing" })
      )
    );
  const number = (text: string, ...args: ReadonlyArray<unknown>) =>
    one(NumberRow, text, ...args).pipe(Effect.map((r) => r.n));
  const metadata = one(
    Metadata,
    "SELECT revision,generation,last_refresh,partial,cleanup FROM library WHERE singleton=1"
  );
  const reindex = Effect.fnUntraced(function* () {
    if ((yield* number("SELECT EXISTS(SELECT 1 FROM dirty_map) n")) === 1) {
      for (const statement of rebuildMapped) yield* exec(statement);
    }
    if ((yield* number("SELECT EXISTS(SELECT 1 FROM dirty) n")) === 0) return;
    yield* exec("DELETE FROM gallery WHERE item_id IN (SELECT item_id FROM dirty)");
    yield* exec("DELETE FROM account_item WHERE item_id IN (SELECT item_id FROM dirty)");
    yield* exec(rebuildAccounts);
    yield* exec(rebuildDirty);
    yield* exec("DELETE FROM dirty");
  });
  const advance = Effect.fnUntraced(function* () {
    yield* reindex();
    const revision = yield* number("UPDATE library SET revision=revision+1 RETURNING revision n");
    return { revision };
  });
  const transact = <A, E>(mode: "BEGIN" | "BEGIN IMMEDIATE", body: Effect.Effect<A, E>) =>
    sql.withTransaction(body).pipe(
      Effect.provideService(Client.BeginTransaction, mode),
      Effect.provideService(Scheduler.PreventSchedulerYield, true),
      Effect.mapError((e) => (S.is(PartyFailure)(e) ? e : PartyFailure.make({ code: "unavailable" })))
    );
  const read = <A, E>(body: Effect.Effect<A, E>) => transact("BEGIN", body);
  const write = <A, E>(body: Effect.Effect<A, E>) => transact("BEGIN IMMEDIATE", body);
  const validate = Effect.fnUntraced(function* () {
    const result = yield* one(Check, "PRAGMA quick_check");
    if (result.quick_check !== "ok" || (yield* number("SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check) n")) !== 0)
      return yield* fail("recovery");
    return yield* metadata;
  });
  const initialize = Effect.fnUntraced(function* (fresh: boolean) {
    yield* exec("PRAGMA foreign_keys=ON");
    yield* exec("PRAGMA secure_delete=ON");
    if ((yield* number("SELECT foreign_keys n FROM pragma_foreign_keys")) !== 1) return yield* fail("unavailable");
    const current = yield* number("SELECT user_version n FROM pragma_user_version");
    if (current > schemaVersion) return yield* fail("newer");
    if (current === 0 && !fresh) return yield* fail("recovery");
    if (current < schemaVersion) {
      const statements = [
        ...(current === 0 ? initialSchema : []),
        ...(current < 2 ? secondSchema : []),
        ...(current < 3 ? thirdSchema : []),
        ...(current < 4 ? fourthSchema : []),
        ...(current < 5 ? fifthSchema : []),
        ...(current < 6 ? sixthSchema : []),
        ...(current < 7 ? seventhSchema : []),
        ...(current < 8 ? eighthSchema : []),
        ...(current < 9 ? ninthSchema : []),
        ...(current < 10 ? tenthSchema : []),
        ...(current < 11 ? eleventhSchema : []),
        ...(current < 12 ? twelfthSchema : []),
        ...(current < 13 ? thirteenthSchema : []),
        ...(current < 14 ? fourteenthSchema : []),
        ...fifteenthSchema,
      ];
      yield* write(
        Effect.gen(function* () {
          for (const statement of statements) yield* exec(statement);
          if ((yield* number("SELECT EXISTS(SELECT 1 FROM dirty) n")) === 1) yield* advance();
        })
      );
    }
    yield* exec("PRAGMA journal_mode=WAL");
    yield* exec("PRAGMA synchronous=FULL");
    yield* exec("PRAGMA temp_store=MEMORY");
    yield* exec(`CREATE TEMP TABLE IF NOT EXISTS discovery (
      task_id TEXT NOT NULL, account_id TEXT NOT NULL, path TEXT NOT NULL, uncertain INTEGER NOT NULL,
      PRIMARY KEY(task_id,account_id,path,uncertain)
    ) STRICT`);
    yield* exec("CREATE INDEX IF NOT EXISTS temp.discovery_account ON discovery(account_id)");
    return yield* metadata;
  });
  return { exec, rows, first, one, number, metadata, read, write, advance, reindex, initialize, validate };
});
/**
 * Typed statements, transactional projections and schema lifecycle for the dedicated SQLite connection.
 *
 * @category models
 * @since 0.0.0
 */
export type Store = Effect.Success<ReturnType<typeof makeStore>>;
