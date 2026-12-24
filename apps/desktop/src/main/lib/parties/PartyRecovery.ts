import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PartyFailure } from "../../../shared/Parties.model.js";
import { probePartyLocation } from "./PartyMedia.js";
import { fail } from "./PartyStore.js";
import type { Request } from "../../../shared/Parties.model.js";
import type { Evidence } from "./PartyEvidence.js";
import type { Library } from "./PartyLibrary.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

/**
 * The exclusive owner of the library database, recovery generation, restore barrier and managed snapshots.
 *
 * @category models
 * @since 0.0.0
 */
export interface StorageOwner {
  readonly backup: Effect.Effect<void, PartyFailure>;
  readonly backupExists: () => boolean;
  readonly block: (generation: number) => Effect.Effect<void, PartyFailure>;
  readonly close: () => void;
  readonly finish: Effect.Effect<void, PartyFailure>;
  readonly initialized: () => boolean;
  readonly open: Effect.Effect<Store, PartyFailure>;
  readonly restore: (
    live?: (id: string, created: number, completed: number) => boolean,
    damage?: "preserve"
  ) => Effect.Effect<void, PartyFailure>;
}

const Fingerprint = S.Struct({ sha: S.String });
/**
 * Serialize protected forget and clear operations with the external restore barrier. Clear cached previews after a committed change.
 *
 * **Example** (Read the first page of abbreviated ignore fingerprints)
 *
 * ```ts
 * import { makeRecovery } from "./PartyRecovery.js"
 * export const ignored = (ports: Parameters<typeof makeRecovery>[0]) =>
 *   makeRecovery(ports).list(1, { limit: 12 })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeRecovery = ({
  storage,
  db,
  evidence,
  session,
  files,
  library,
}: {
  readonly storage: StorageOwner;
  readonly db: Store;
  readonly evidence: Evidence;
  readonly session: Session;
  readonly files: PartyFiles;
  readonly library: Library;
}) => {
  // Install the external restore barrier before the transaction can commit. If interrupted,
  // the next opener reconciles the committed generation before allowing any restore.
  const commit = Effect.fnUntraced(function* (revision: number, mutation: Effect.Effect<void, PartyFailure>) {
    const meta = yield* db.metadata;
    if (meta.revision !== revision) return yield* fail("stalePreview");
    if (meta.cleanup !== 0) return yield* fail("cleanup");
    yield* storage.block(meta.generation);
    const result = yield* db
      .write(
        Effect.gen(function* () {
          if ((yield* db.metadata).revision !== revision) return yield* fail("stalePreview");
          yield* mutation;
          yield* db.exec("UPDATE library SET generation=generation+1,cleanup=1");
          return yield* db.advance();
        })
      )
      .pipe(Effect.onError(() => storage.finish.pipe(Effect.ignore)));
    session.clear();
    yield* storage.finish.pipe(Effect.mapError(() => PartyFailure.make({ code: "cleanup" })));
    return result;
  });
  const forget = Effect.fnUntraced(function* (client: number, token: string) {
    const now = yield* Clock.currentTimeMillis;
    const prior = session.receipt(token, client, now);
    if (prior !== undefined) return prior;
    const meta = yield* db.metadata;
    const entry = yield* session.selection(client, token, "forget", meta.revision);
    if (entry.change.kind !== "forget") return yield* fail("invalid");
    const input = entry.change.draft;
    const sha = yield* library.forgettable(input);
    let copies = yield* evidence.copies(input.itemId);
    while (copies.length > 0) {
      for (const saved of copies) {
        const result = yield* probePartyLocation({ evidence, files, file: saved });
        const copy = result.file;
        if (result.state === "unavailable") {
          yield* evidence.probeState(copy, "unavailable");
          return yield* fail("unavailable");
        }
        if (result.state !== "present" || result.stamp !== copy.stamp) {
          yield* evidence.replace(copy, null, undefined, result.state === "present");
          return yield* fail("stalePreview");
        }
      }
      copies = yield* evidence.copies(input.itemId, copies[copies.length - 1]);
    }
    const delta = yield* commit(
      meta.revision,
      Effect.gen(function* () {
        yield* db.exec("INSERT OR IGNORE INTO ignored VALUES(?)", sha);
        // Clearing the last fingerprint must never unhide a pre-forget
        // provisional version. Publication releases it only after verification.
        yield* db.exec("INSERT OR IGNORE INTO quarantine SELECT id FROM content WHERE sha IS NULL");
        // A global scan cursor may itself be an occurrence of the forgotten item.
        yield* db.exec(
          "DELETE FROM health_scan WHERE cursor IN (SELECT id FROM occurrence WHERE item_id=?)",
          input.itemId
        );
        yield* evidence.forgetContent(input.itemId);
        yield* db.exec("DELETE FROM discovery");
      })
    );
    // Keep only the document-bound receipt, never the forgotten item or its preview.
    session.rememberForget(token, client, entry.expires, delta);
    return delta;
  });
  const list = (client: number, input: Request<"ListIgnores">) =>
    db.read(
      Effect.gen(function* () {
        const total = yield* db.number("SELECT count(*) n FROM ignored");
        const meta = yield* db.metadata;
        return yield* session.page(
          client,
          "ignore",
          input,
          meta,
          total,
          (after, limit) =>
            db
              .rows(Fingerprint, "SELECT sha FROM ignored WHERE sha>? ORDER BY sha LIMIT ?", after?.rank ?? "", limit)
              .pipe(
                Effect.flatMap(
                  Effect.forEach(
                    ({ sha }) =>
                      Effect.succeed({
                        id: session.rememberIgnore(client, sha, meta.revision),
                        prefix: Str.slice(0, 12)(sha),
                      }),
                    { concurrency: 1 }
                  )
                )
              ),
          (row) => ({ id: row.id, rank: session.ignoreDigest(client, row.id, meta.revision) ?? "" })
        );
      })
    );
  const clear = Effect.fnUntraced(function* (client: number, input: Request<"ClearIgnore">) {
    const sha = session.ignoreDigest(client, input.id, input.revision);
    if (sha === undefined) return yield* fail("stalePreview");
    return yield* commit(input.revision, db.exec("DELETE FROM ignored WHERE sha=?", sha));
  });
  return { forget, list, clear };
};
