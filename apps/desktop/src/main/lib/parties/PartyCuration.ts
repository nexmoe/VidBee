import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/PartyCuration.model.js";
import { CurationDraft, CurationReview, PartyCurationSource, TrainingExport } from "./PartyCuration.service.js";
import { fileVersion } from "./PartyEvidence.js";
import { fail } from "./PartyStore.js";
import type { Snapshot } from "./PartyCuration.service.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { Store } from "./PartyStore.js";

const $I = $DesktopId.create("main/lib/parties/PartyCuration");
const row = S.Struct({
  itemId: S.String,
  sha: M.Source.fields.sha,
  version: S.Int,
  answerVersion: S.Int,
  reference: S.BooleanFromBit,
  groupShot: S.BooleanFromBit,
}).pipe($I.annoteSchema("row", { description: "A positive appearance and its answer version." }));
const copy = S.Struct({
  itemId: S.String,
  id: S.String,
  path: S.String,
  stamp: S.String,
  available: S.BooleanFromBit,
}).pipe($I.annoteSchema("copy", { description: "One path and physical file stamp." }));
const origin = S.Struct({
  itemId: S.String,
  id: S.String,
  version: S.Int,
  copy: S.String,
  account: S.String,
  post: S.String,
  member: S.String,
}).pipe($I.annoteSchema("origin", { description: "A source observation or published member." }));
const matching = `FROM appearance a JOIN content i ON i.id=a.item_id
 LEFT JOIN answer_version v ON v.item_id=i.id AND v.party_id=a.party_id
 WHERE a.party_id=? AND a.verdict='appears' AND i.kind='image' AND i.sha IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM exclusion x WHERE x.party_id=a.party_id AND x.item_id=i.id)
 AND EXISTS(SELECT 1 FROM occurrence o WHERE o.item_id=i.id AND o.current=1 AND o.available=1)
`;

const sameLibrary = (
  a: { readonly generation: number; readonly revision: number },
  b: { readonly generation: number; readonly revision: number }
) => a.generation === b.generation && a.revision === b.revision;

/**
 * Seek by content identity independently of the current gallery, account filter and document cursor.
 *
 * **Example** (Build the read layer from the open library and its file inspector)
 *
 * ```ts
 * import { curationSource } from "./PartyCuration.js"
 * import type { PartyServices } from "./PartyServices.js"
 * import type { PartyFiles } from "./PartyMedia.js"
 * export const layer = (ports: { readonly db: PartyServices["db"]; readonly files: PartyFiles }) => curationSource(ports)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const curationSource = ({ db, files }: { readonly db: Store; readonly files: PartyFiles }) => {
  const recheck = Effect.fnUntraced(function* (expected: Snapshot) {
    const meta = yield* db.metadata;
    if (meta.cleanup !== 0) return yield* fail("cleanup");
    if (!sameLibrary(expected, meta)) return yield* fail("changed");
  });
  const snapshot = Effect.fnUntraced(function* (partyId: string, itemId?: string) {
    const condition = itemId === undefined ? "i.id>?" : "i.id=?";
    const page = `${matching} AND ${condition} ORDER BY i.id LIMIT 48`;
    const pageIds = `WITH page AS (SELECT i.id ${page})`;
    const { generation, revision } = yield* db.metadata;
    const sources: Array<M.Source> = [];
    const result = { partyId, generation, revision, sources };
    if ((yield* db.number("SELECT count(*) n FROM party WHERE id=? AND kind='person'", partyId)) !== 1)
      return yield* fail("invalid");
    let after = "";
    while (true) {
      const args = [partyId, itemId ?? after];
      const { items, copies, origins } = yield* db.read(
        Effect.gen(function* () {
          yield* recheck(result);
          const items = yield* db.rows(
            row,
            `SELECT i.id itemId,i.sha,i.version,coalesce(v.version,0) answerVersion,
     EXISTS(SELECT 1 FROM reference r WHERE r.item_id=i.id AND r.party_id=a.party_id) reference,
     EXISTS(SELECT 1 FROM appearance b WHERE b.item_id=i.id AND b.party_id<>a.party_id AND b.verdict='appears') groupShot
     ${page}`,
            ...args
          );
          const copies = yield* db.rows(
            copy,
            `${pageIds} SELECT o.item_id itemId,o.id,o.path,o.stamp,(o.available AND o.current) available
     FROM occurrence o JOIN page p ON p.id=o.item_id ORDER BY o.id`,
            ...args
          );
          const origins = yield* db.rows(
            origin,
            `${pageIds}
     SELECT o.item_id itemId,s.id,s.version,o.id copy,s.account_id account,s.post,s.member
     FROM page p JOIN occurrence o ON o.item_id=p.id JOIN observation s ON s.occurrence_id=o.id
     UNION ALL SELECT o.item_id,m.id,0,o.id,coalesce(t.author_id,''),t.post,m.member
     FROM page p JOIN occurrence o ON o.item_id=p.id JOIN social_member m ON m.occurrence_id=o.id
     JOIN social_post t ON t.id=m.post_id ORDER BY 1,2`,
            ...args
          );
          return { items, copies, origins };
        })
      );
      for (const item of items) {
        after = item.itemId;
        const locations = yield* Effect.forEach(
          A.filter(copies, (c) => c.itemId === item.itemId),
          Effect.fnUntraced(function* (c) {
            const found = c.available ? yield* files.inspect(c.path) : null;
            // Later checks compare with the drive's present number, even before a scan has saved it.
            return found !== null && fileVersion(found) === fileVersion(c.stamp)
              ? { id: c.id, path: c.path, stamp: found, available: true }
              : { id: c.id, path: c.path, stamp: c.stamp, available: false };
          }),
          { concurrency: 4 }
        );
        if (A.some(locations, (c) => c.available))
          sources.push({ ...item, copies: locations, origins: A.filter(origins, (o) => o.itemId === item.itemId) });
      }
      if (items.length < 48) break;
      yield* Effect.yieldNow;
    }
    yield* recheck(result);
    return result;
  });
  return Layer.succeed(PartyCurationSource)({ snapshot, recheck });
};

/**
 * Preview only an eligible source in the expected generation.
 *
 * **Example** (Request the left half of a versioned still)
 *
 * ```ts
 * import { previewCuration } from "./PartyCuration.js"
 * export const preview = previewCuration({ partyId: "P", itemId: "C", generation: 0, revision: 5, crop: { left: 0, top: 0, right: 50, bottom: 100 } })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const previewCuration = Effect.fnUntraced(function* (input: M.PreviewRequest) {
  const source = yield* PartyCurationSource;
  const snapshot = yield* source.snapshot(input.partyId, input.itemId);
  const item = A.findFirst(snapshot.sources, (s) => s.itemId === input.itemId);
  if (!sameLibrary(input, snapshot) || item._tag === "None") return yield* fail("changed");
  const review = yield* CurationReview;
  const preview = yield* review.preview(item.value, input.crop);
  yield* source.recheck(snapshot);
  return preview;
});

/**
 * All mutations use the draft version the operator saw. Only the host can derive a publishable selection.
 *
 * **Example** (Open the saved review for a person)
 *
 * ```ts
 * import { curate } from "./PartyCuration.js"
 * export const open = curate({ action: "resume", partyId: "P" })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const curate = Effect.fnUntraced(function* (input: M.CurationRequest) {
  const source = yield* PartyCurationSource;
  const store = yield* CurationDraft;
  const review = yield* CurationReview;
  const snapshot = yield* source.snapshot(input.partyId);
  let draft = yield* store.resume(snapshot);
  if (input.action === "resume") return review.freeze(snapshot, draft).dashboard;
  if (!sameLibrary(input, snapshot)) return yield* fail("changed");
  if (draft.draftVersion !== input.draftVersion) return yield* fail("conflict");
  if (input.action === "save") {
    let reviews = draft.reviews;
    if (input.edit !== null) {
      const edit = input.edit;
      const item = A.findFirst(snapshot.sources, (s) => s.itemId === edit.itemId);
      if (item._tag === "None") return yield* fail("changed");
      const assessment = yield* review.decide(item.value, edit, input.previewDigest);
      reviews = [...A.filter(reviews, (r) => r.edit.itemId !== edit.itemId), assessment];
    }
    yield* source.recheck(snapshot);
    const changed = { ...draft, reviews, trigger: Str.trim(input.trigger), use: Str.trim(input.use) };
    const selection = review.freeze(snapshot, changed);
    const confirmation = draft.confirmation?.digest === selection.dashboard.digest ? draft.confirmation : null;
    draft = yield* store.save({ ...changed, confirmation });
  } else {
    const selection = review.freeze(snapshot, draft);
    if (input.digest !== selection.dashboard.digest) return yield* fail("stalePreview");
    if (selection.dashboard.issues.length > 0) return yield* fail("invalid");
    if (draft.confirmation?.digest !== input.digest) {
      if (!input.confirm) return yield* fail("invalid");
      const confirmation = {
        digest: input.digest,
        use: draft.use,
        at: yield* Clock.currentTimeMillis,
        operator: "local" as const,
      };
      draft = yield* store.save({ ...draft, confirmation });
    }
    if (draft.confirmation === null) return yield* fail("invalid");
    const writer = yield* TrainingExport;
    const receipt = yield* writer.publish(snapshot, selection, draft.confirmation, source.recheck(snapshot));
    draft = yield* store.save({ ...draft, receipts: [receipt, ...draft.receipts] });
  }
  return review.freeze(snapshot, draft).dashboard;
});
