import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as N from "effect/Number";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import type { PartyServices } from "./PartyServices.js";

// Use the resolved owner, but match observations on the immutable locator.
// mapped_page also contains a synthetic all-accounts row for each Party.
/**
 * Build the shared health classification for a preview or a single mapped post.
 *
 * **Example** (Select an account)
 * ```ts
 * import { healthSelection } from "./PartyHealth.js"
 * export const account = healthSelection({ accountId: "a" })
 * ```
 * @category queries
 * @since 0.0.0
 */
export const healthSelection = (
  scope: M.HealthScope & { readonly filters?: M.DownloadScope }
): { readonly args: ReadonlyArray<string>; readonly sql: string } => {
  const { filters } = scope;
  const predicates = ["p.account_id<>''"];
  const args: Array<string> = [];
  const match = (column: string, value: string | undefined) => {
    if (value === undefined) return;
    predicates.push(`${column}=?`);
    args.push(value);
  };
  match("p.party_id", scope.partyId);
  match("p.account_id", scope.accountId);
  match("p.mapped_id", scope.mappedId);
  match("m.listing", scope.listing);
  const include = (column: string, values: ReadonlyArray<string>) => {
    if (values.length === 0) return;
    predicates.push(
      `${column} IN (${A.join(
        A.map(values, () => "?"),
        ","
      )})`
    );
    args.push(...values);
  };
  if (filters !== undefined) {
    include("p.party_id", filters.partyIds);
    include("p.account_id", filters.accountIds);
    include("m.listing", filters.listings);
  }
  // An item narrows the selected posts. Keep the rest of each gallery for coverage
  // and to detect other copies before narrowing the recovery receipts to that item.
  if (scope.itemId !== undefined) {
    predicates.push(`(p.mapped_id,p.account_id) IN (
      SELECT m.id,s.account_id FROM occurrence o CROSS JOIN observation s ON s.occurrence_id=o.id
      CROSS JOIN mapped_post m ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
      LEFT JOIN mapped_member l ON l.mapped_id=m.id AND l.member=s.member
      WHERE o.item_id=? AND o.current=1 AND s.state IN ('supported','attached') AND l.listed IS NOT 0
        AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id))`);
    args.push(scope.itemId);
  }
  // Prefer a listed member key over the fallback occurrence key. Within each
  // member, a live copy wins, then changed, unavailable and finally missing.
  return {
    args,
    sql: `WITH selected AS (
      SELECT p.party_id,p.account_id,p.mapped_id,m.observed_id,m.listing,m.post,m.expected
      FROM mapped_page p JOIN mapped_post m ON m.id=p.mapped_id
      WHERE ${A.join(predicates, " AND ")}
    ), evidence AS MATERIALIZED (
      SELECT d.account_id,d.mapped_id,o.id occurrence_id,o.item_id,
        CASE WHEN l.listed=1 THEN '0:'||s.member ELSE '1:'||o.id END slot,
        CASE WHEN h.state='changed' THEN 3 WHEN h.state='unavailable' THEN 2
          WHEN o.available=1 THEN 4 ELSE 1 END status,
        s.task_id
      FROM selected d JOIN observation s INDEXED BY observed_locator
        ON s.observed_id=d.observed_id AND s.listing=d.listing AND s.post=d.post AND s.account_id=d.account_id
      JOIN occurrence o ON o.id=s.occurrence_id AND o.current=1
      LEFT JOIN mapped_member l ON l.mapped_id=d.mapped_id AND l.member=s.member
      LEFT JOIN health_probe h ON h.occurrence_id=o.id
      WHERE s.state IN ('supported','attached') AND l.listed IS NOT 0
        AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=o.item_id)
    ), files AS (
      SELECT account_id,mapped_id,occurrence_id,item_id,min(slot) slot,status
      FROM evidence GROUP BY account_id,mapped_id,occurrence_id
    ), slots AS (
      SELECT account_id,mapped_id,slot,max(CASE WHEN status=1 AND EXISTS(
        SELECT 1 FROM occurrence v LEFT JOIN health_probe probe ON probe.occurrence_id=v.id
        WHERE v.item_id=f.item_id AND v.available=1 AND v.current=1 AND probe.state IS NULL
      ) THEN 4 ELSE status END) status
      FROM files f GROUP BY account_id,mapped_id,slot
    ), coverage AS (
    SELECT account_id,mapped_id,count(*) FILTER(WHERE status=4) saved,
      count(*) FILTER(WHERE status=1) missing,max(status=2) offline,max(status=3) changed
    FROM slots GROUP BY account_id,mapped_id
  ), posts AS MATERIALIZED (
    SELECT d.*,coalesce(c.saved,0) saved,coalesce(c.missing,0) missing,
      CASE WHEN c.changed THEN 'changed' WHEN c.offline THEN 'unavailable'
        WHEN c.saved>0 AND (c.missing>0 OR c.saved<d.expected) THEN 'partial'
        WHEN c.missing>0 THEN 'missing'
        WHEN c.saved IS NULL THEN CASE WHEN (SELECT partial FROM library)=1 THEN 'unknown' ELSE 'never' END
        WHEN d.expected IS NULL THEN 'unknown' ELSE 'present' END state
    FROM selected d LEFT JOIN coverage c USING(account_id,mapped_id)
  )`,
  };
};

const counts = `json_object('present',count(*) FILTER(WHERE state='present'),
  'missing',count(*) FILTER(WHERE state='missing'),'partial',count(*) FILTER(WHERE state='partial'),
  'never',count(*) FILTER(WHERE state='never'),'unavailable',count(*) FILTER(WHERE state='unavailable'),
  'unknown',count(*) FILTER(WHERE state='unknown'),'changed',count(*) FILTER(WHERE state='changed'))`;
const Report = S.Struct({
  counts: S.fromJsonString(M.HealthCounts),
  sources: S.fromJsonString(M.HealthReport.fields.sources),
  rows: S.fromJsonString(M.HealthReport.fields.rows),
  total: S.Int,
});

/**
 * Count mapped posts before filtering and fetch member labels only for the requested page.
 *
 * **Example** (Show the first page of partial galleries)
 * ```ts
 * import { readHealth } from "./PartyHealth.js"
 * export const partial = (app: Parameters<typeof readHealth>[0]) => (scan: Parameters<typeof readHealth>[2]) =>
 *   readHealth(app, { state: "partial" }, scan)
 * ```
 * @category queries
 * @since 0.0.0
 */
export const readHealth = Effect.fnUntraced(function* (
  app: PartyServices,
  input: M.Request<"Health">,
  scan: M.HealthScan
) {
  const query = healthSelection(input);
  const report = yield* app.db.one(
    Report,
    `${query.sql}, summary AS (
    SELECT party_id,account_id,listing,${counts} counts FROM posts GROUP BY party_id,account_id,listing
  ), sources AS (
    SELECT p.id partyId,p.name party,a.id accountId,a.handle account,a.site,coalesce(s.listing,'') listing,
      coalesce(s.counts,(SELECT ${counts} FROM posts WHERE 0)) counts
    FROM claim c JOIN party p ON p.id=c.party_id JOIN account a ON a.id=c.account_id
    LEFT JOIN summary s USING(party_id,account_id)
    WHERE (? IS NULL OR c.party_id=?) AND (? IS NULL OR c.account_id=?) AND (s.listing IS NOT NULL OR ?)
    ORDER BY p.name,p.id,a.site,a.handle,a.id,s.listing
  ), page AS MATERIALIZED (
    SELECT * FROM posts WHERE ? IS NULL OR state=? ORDER BY party_id,account_id,listing,mapped_id LIMIT ? OFFSET ?
  ), details AS (
    SELECT r.*,p.name party,a.site,a.handle account,
      (SELECT json_group_array(json_object('itemId',item_id,'name',path)) FROM (
        SELECT f.item_id,min(o.path) path FROM files f JOIN slots k USING(account_id,mapped_id,slot) JOIN occurrence o ON o.id=f.occurrence_id
        WHERE k.status=1 AND f.mapped_id=r.mapped_id AND f.account_id=r.account_id GROUP BY f.item_id ORDER BY f.item_id
      )) members
    FROM page r JOIN party p ON p.id=r.party_id JOIN account a ON a.id=r.account_id
    ORDER BY r.party_id,r.account_id,r.listing,r.mapped_id
  )
  SELECT ${counts} counts,count(*) FILTER(WHERE ? IS NULL OR state=?) total,
    (SELECT json_group_array(json_object('partyId',partyId,'party',party,'accountId',accountId,'account',account,
      'site',site,'listing',listing,'counts',json(counts))) FROM sources) sources,
    (SELECT json_group_array(json_object('partyId',party_id,'party',party,'accountId',account_id,'account',account,
      'site',site,'listing',listing,'mappedId',mapped_id,'post',post,'state',state,'expected',expected,
      'saved',saved,'missing',missing,'members',json(members))) FROM details) rows
  FROM posts`,
    ...query.args,
    input.partyId ?? null,
    input.partyId ?? null,
    input.accountId ?? null,
    input.accountId ?? null,
    input.listing === undefined && input.mappedId === undefined && input.itemId === undefined ? 1 : 0,
    input.state ?? null,
    input.state ?? null,
    N.min(input.limit ?? 50, 100),
    input.offset ?? 0,
    input.state ?? null,
    input.state ?? null
  );
  return {
    ...report,
    scan,
    rows: A.map(report.rows, (row) => ({
      ...row,
      members: A.map(row.members, (member) => ({ ...member, name: A.lastNonEmpty(Str.split(member.name, /[/\\]/)) })),
    })),
  };
});

/**
 * Return unique task receipts only for confirmed missing members in the selected scope.
 *
 * **Example** (Find receipts for one account)
 * ```ts
 * import { recoveryCandidates } from "./PartyHealth.js"
 * export const account = (app: Parameters<typeof recoveryCandidates>[0]) => (accountId: string) =>
 *   recoveryCandidates(app, { accountId })
 * ```
 * @category queries
 * @since 0.0.0
 */
export const recoveryCandidates = Effect.fnUntraced(function* (app: PartyServices, scope: M.HealthScope) {
  const query = healthSelection(scope);
  // Keep evidence on the outside of the join so SQLite seeks each slot by
  // account, post and member instead of scanning all missing slots per file.
  return yield* app.db.rows(
    S.Struct({ id: S.String, saved: S.Int }),
    `${query.sql}
    SELECT e.task_id id,max(coalesce(pm.completed,o.saved)) saved
    FROM evidence e CROSS JOIN slots s USING(account_id,mapped_id,slot)
    CROSS JOIN occurrence o ON o.id=e.occurrence_id
    LEFT JOIN promoted_member pm ON pm.task_id=e.task_id AND pm.occurrence_id=e.occurrence_id
    JOIN account a ON a.id=e.account_id AND a.standing='live'
    JOIN mapped_post m ON m.id=e.mapped_id JOIN account origin ON origin.id=m.observed_id AND origin.standing='live'
    WHERE s.status=1 AND e.status=1 AND e.task_id<>'' AND e.task_id NOT LIKE 'publisher:%'
      AND (? IS NULL OR e.item_id=?) GROUP BY e.task_id ORDER BY e.task_id`,
    ...query.args,
    scope.itemId ?? null,
    scope.itemId ?? null
  );
});
