import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import { healthSelection } from "./PartyHealth.js";
import type { DownloadScope } from "../../../shared/Parties.model.js";
import type { Candidate } from "./PartyDownloadPort.js";
import type { PartyServices } from "./PartyServices.js";

const Row = S.Struct({
  key: S.String,
  partyId: S.String,
  accountId: S.String,
  mappedId: S.String,
  site: S.String,
  profile: S.String,
  listing: S.String,
  post: S.String,
  url: S.String,
  media: LiteralKit(["image", "video", "mixed", "unknown"]),
  receipt: S.NullOr(S.String),
  saved: S.NullOr(S.Int),
  partial: S.BooleanFromBit,
  kind: LiteralKit(["new", "missing", "partial", "excluded", "unavailable"]),
  stamps: S.String.pipe(S.Array, S.fromJsonString, S.NullOr),
});

// A prior physical file stamp gives a size estimate. Legacy and synthetic
// stamps have no reliable size. Never count a partially known receipt as exact.
const estimate = (stamps: ReadonlyArray<string> | null) => {
  if (stamps === null) return null;
  let bytes = 0;
  for (const stamp of stamps) {
    const size = /^1:\d+:\d+:(\d+):-?\d+:-?\d+$/.exec(stamp)?.[1];
    if (size === undefined) return null;
    bytes += Number(size);
    if (!Number.isSafeInteger(bytes)) return null;
  }
  return bytes;
};

const queryRows = (app: PartyServices, selection: ReturnType<typeof healthSelection>) =>
  app.db
    .rows(
      Row,
      `${selection.sql}, lost AS (
    SELECT DISTINCT e.account_id,e.mapped_id,e.task_id,e.occurrence_id,
      coalesce(pm.completed,o.saved) saved,o.stamp,c.kind
    FROM evidence e CROSS JOIN slots s USING(account_id,mapped_id,slot)
    CROSS JOIN occurrence o ON o.id=e.occurrence_id
    CROSS JOIN content c ON c.id=o.item_id
    LEFT JOIN promoted_member pm ON pm.task_id=e.task_id AND pm.occurrence_id=e.occurrence_id
    WHERE s.status=1 AND e.status=1 AND e.task_id<>'' AND e.task_id NOT LIKE 'publisher:%'
  ), receipts AS (
    SELECT account_id,mapped_id,task_id,max(saved) saved,json_group_array(stamp) stamps,
      CASE WHEN min(kind)<>max(kind) THEN 'mixed' WHEN min(kind) IN ('image','video') THEN min(kind) ELSE 'unknown' END media
    FROM lost GROUP BY account_id,mapped_id,task_id
  )
  SELECT CASE WHEN r.task_id IS NOT NULL THEN json_array('receipt',r.task_id)
      -- Browser maps can divide the same post into disjoint photo and video queues.
      WHEN a.site IN ('onlyfans','fansly') THEN json_array('post',a.site,d.post,m.media)
      ELSE json_array('post',a.site,d.post) END key,
    d.party_id partyId,d.account_id accountId,d.mapped_id mappedId,a.site,a.url profile,d.listing,d.post,m.url,
    coalesce(nullif(m.media,'unknown'),r.media,'unknown') media,r.task_id receipt,r.saved,r.stamps,
    d.state='partial' partial,
    CASE WHEN d.state='never' THEN 'new'
      WHEN d.state IN ('missing','partial') AND d.missing>0 THEN 'missing'
      WHEN d.state='partial' THEN 'partial'
      WHEN d.state='present' THEN 'excluded' ELSE 'unavailable' END kind
  FROM posts d JOIN mapped_post m ON m.id=d.mapped_id JOIN account a ON a.id=d.observed_id AND a.standing='live'
  JOIN account selected ON selected.id=d.account_id AND selected.standing='live'
  LEFT JOIN receipts r ON r.account_id=d.account_id AND r.mapped_id=d.mapped_id AND d.state IN ('missing','partial')
  ORDER BY d.party_id,d.account_id,d.listing,d.mapped_id,r.task_id`,
      ...selection.args
    )
    .pipe(Effect.map((rows) => A.map(rows, ({ stamps, ...row }) => ({ ...row, bytes: estimate(stamps) }))));

/**
 * Return every scoped post and distinct recovery receipt before policy filtering.
 *
 * **Example** (Read the rows for a preview)
 * ```ts
 * import { candidates } from "./PartyDownloadCandidates.js"
 * export const preview = (app: Parameters<typeof candidates>[0]) =>
 *   candidates(app, {partyIds: [], accountIds: [], listings: [], policy: "all", media: "all"})
 * ```
 * @category queries
 * @since 0.0.0
 */
export const candidates = Effect.fnUntraced(function* (app: PartyServices, scope: DownloadScope) {
  return yield* queryRows(app, healthSelection({ filters: scope }));
});

/**
 * Recheck ownership, locator and eligibility for one reviewed admission.
 *
 * **Example** (Verify a pending row)
 * ```ts
 * import { currentCandidate } from "./PartyDownloadCandidates.js"
 * export const check = (app: Parameters<typeof currentCandidate>[0]) =>
 *   (row: Parameters<typeof currentCandidate>[1]) => currentCandidate(app, row)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const currentCandidate = Effect.fnUntraced(function* (app: PartyServices, row: Candidate) {
  const rows = yield* queryRows(
    app,
    healthSelection({ partyId: row.partyId, accountId: row.accountId, mappedId: row.mappedId, listing: row.listing })
  );
  return A.some(
    rows,
    (next) =>
      next.key === row.key &&
      // A sibling browser download can turn a new post into a partial one.
      ((next.kind === row.kind && next.partial === row.partial) ||
        (row.member !== undefined && row.kind === "new" && next.kind === "partial")) &&
      next.kind !== "unavailable" &&
      next.kind !== "excluded" &&
      next.saved === row.saved &&
      next.media === row.media &&
      next.profile === row.profile &&
      next.url === row.url &&
      next.post === row.post &&
      next.site === row.site &&
      next.bytes === row.bytes
  );
});
