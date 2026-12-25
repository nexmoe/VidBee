import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import { showTile, visible } from "./PartyEvidence.js";
import { fail } from "./PartyStore.js";
import type { Directory } from "./PartyDirectory.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

const TileRow = S.Struct({
  ...M.Tile.fields,
  verified: S.BooleanFromBit,
  excluded: S.BooleanFromBit,
  reference: S.BooleanFromBit,
  cover: S.BooleanFromBit,
  linked: S.BooleanFromBit,
  sources: M.Origin.pipe(S.Array, S.fromJsonString),
});
const tileFields = `g.item_id id, i.version,i.kind,g.saved savedAt,g.verified,g.verdict,g.excluded,
  coalesce((SELECT path FROM occurrence WHERE item_id=i.id AND available=1 ORDER BY saved DESC,id LIMIT 1),
    (SELECT path FROM occurrence WHERE item_id=i.id AND available=0 ORDER BY saved DESC,id LIMIT 1)) path,
  EXISTS(SELECT 1 FROM reference WHERE party_id=g.party_id AND item_id=i.id) reference,
  EXISTS(SELECT 1 FROM reference WHERE party_id=g.party_id AND item_id=i.id AND cover=1) cover,
  EXISTS(SELECT 1 FROM party_item WHERE party_id=g.party_id AND item_id=i.id) linked,
  (SELECT count(*) FROM occurrence WHERE item_id=i.id AND available=1) copies,
  (SELECT count(*) FROM occurrence o JOIN observation s ON s.occurrence_id=o.id
   WHERE o.item_id=i.id AND s.state IN ('supported','attached')) sourceCount,
  (SELECT json_group_array(json_object('site',site,'account',handle,'listing',listing))
    FROM (SELECT DISTINCT a.site,a.handle,s.listing FROM occurrence o
      JOIN observation s ON s.occurrence_id=o.id JOIN account a ON a.id=s.observed_id
      WHERE o.item_id=i.id AND s.state IN ('supported','attached') LIMIT 3)) sources`;
const tileFrom = "FROM gallery g JOIN content i ON i.id=g.item_id";
const sourceFields =
  "s.id,a.site,a.handle account,s.listing,s.post,s.reason,o.path,s.version,s.state,s.account_id accountId";
const sourceFrom = `FROM observation s JOIN account a ON a.id=s.observed_id
  JOIN occurrence o ON o.id=s.occurrence_id JOIN content i ON i.id=o.item_id`;
const detailParties = `WITH affected(id) AS (
    SELECT c.party_id FROM occurrence o JOIN observation s ON s.occurrence_id=o.id
      JOIN claim c ON c.account_id=s.account_id WHERE o.item_id=?
    UNION SELECT party_id FROM answer_version WHERE item_id=?
    UNION SELECT party_id FROM reference WHERE item_id=?
    UNION SELECT party_id FROM exclusion WHERE item_id=?
    UNION SELECT party_id FROM party_item WHERE item_id=?
  )`;
const PartyDetail = S.Struct({
  ...M.PartyLabel.fields,
  verdict: M.Tile.fields.verdict,
  version: S.Int,
  reference: S.BooleanFromBit,
  cover: S.BooleanFromBit,
  excluded: S.BooleanFromBit,
});
const CopyRow = S.Struct({ id: S.String, path: S.String, available: S.BooleanFromBit });
const mappedPosts = `SELECT m.id,a.standing,a.site,a.handle account,m.listing,m.post,m.url,a.url profileUrl,m.author,m.expected,
  p.saved,CASE WHEN p.coverage='missing' AND ?=1 THEN 'unknown' ELSE p.coverage END coverage
  FROM mapped_page p CROSS JOIN mapped_post m ON m.id=p.mapped_id CROSS JOIN account a ON a.id=m.observed_id`;
const ItemVersion = S.Struct({
  version: S.Int,
  kind: M.Tile.fields.kind,
  sha: S.NullOr(S.String),
  excluded: S.BooleanFromBit,
});
const ascending = (row: { readonly id: string }) => ({ id: row.id, rank: 0 });

/**
 * Read paged membership, mapped coverage and source evidence. Previewing a global forget requires a verified identity.
 *
 * **Example** (Show the first page of confirmed appearances)
 *
 * ```ts
 * import { makeLibrary } from "./PartyLibrary.js"
 * export const confirmed = (ports: Parameters<typeof makeLibrary>[0]) =>
 *   makeLibrary(ports).gallery(1, { partyId: "band", confirmed: true }, "library")
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeLibrary = ({
  db,
  session,
  directory,
}: {
  readonly db: Store;
  readonly session: Session;
  readonly directory: Directory;
}) => {
  const eligible = Effect.fnUntraced(function* (
    input: { readonly partyId: string; readonly itemId: string; readonly version?: number },
    allowExcluded = false
  ) {
    const item = yield* db.one(
      ItemVersion,
      `SELECT i.version,i.kind,i.sha,g.excluded ${tileFrom}
      WHERE g.party_id=? AND g.item_id=? AND ${showTile}`,
      input.partyId,
      input.itemId
    );
    if (item.excluded && allowExcluded !== true) return yield* fail("missing");
    if (input.version !== undefined && item.version !== input.version) return yield* fail("changed");
    return item;
  });
  const tile = (partyId: string, itemId: string) =>
    db.one(
      TileRow,
      `SELECT ${tileFields} ${tileFrom}
    WHERE g.party_id=? AND g.item_id=? AND g.excluded=0 AND ${showTile}`,
      partyId,
      itemId
    );
  const forgettable = Effect.fnUntraced(function* (input: M.Request<"PreviewForget">) {
    const row = yield* db.one(
      ItemVersion,
      `SELECT i.version,i.kind,i.sha,g.excluded ${tileFrom}
        WHERE g.party_id=? AND g.item_id=? AND ${showTile}
      UNION ALL SELECT i.version,i.kind,i.sha,g.excluded FROM unavailable_item g JOIN content i ON i.id=g.item_id
        WHERE g.party_id=? AND g.item_id=? AND ${showTile}`,
      input.partyId,
      input.itemId,
      input.partyId,
      input.itemId
    );
    if (row.version !== input.version) return yield* fail("changed");
    if (row.sha === null) return yield* fail("pending");
    return row.sha;
  });
  const gallery = (
    client: number,
    input: M.LibraryQuery,
    view: "library" | "appearances" | "exclusions" | "unavailable"
  ) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const where = ["g.party_id=?", showTile];
        const args: Array<string | number> = [input.partyId];
        if (view !== "unavailable") {
          where.push("g.excluded=?");
          args.push(view === "exclusions" ? 1 : 0);
        }
        if (view === "appearances") where.push("g.kind<>'audio'");
        if (input.kind !== undefined) {
          where.push("g.kind=?");
          args.push(input.kind);
        }
        if (input.confirmed === true) where.push("g.verdict='appears'");
        if (input.hideAbsent === true) where.push("g.verdict<>'absent'");
        const search = Str.trim(input.search ?? "");
        if (search !== "") {
          where.push(`EXISTS(SELECT 1 FROM occurrence so JOIN social_member sm ON sm.occurrence_id=so.id
            JOIN social_post sp ON sp.id=sm.post_id WHERE so.item_id=g.item_id
            AND (instr(lower(sp.caption||' '||sp.hashtags),lower(?))>0
              OR EXISTS(SELECT 1 FROM social_comment sc WHERE sc.post_id=sp.id AND instr(lower(sc.text),lower(?))>0)
              OR EXISTS(SELECT 1 FROM social_tag st JOIN social_actor sa ON sa.id=st.actor_id
                WHERE st.post_id=sp.id AND (st.member_id IS NULL OR st.member_id=sm.id)
                AND st.superseded=0 AND instr(lower('@'||sa.handle),lower(?))>0)))`);
          args.push(search, search, search);
        }
        if (input.verdict !== undefined) {
          where.push("g.verdict=?");
          args.push(input.verdict);
        }
        if (input.references === true)
          where.push("EXISTS(SELECT 1 FROM reference WHERE party_id=g.party_id AND item_id=g.item_id)");
        const table =
          view === "unavailable" ? "unavailable_item" : input.accountId === undefined ? "gallery" : "account_item";
        if (input.accountId !== undefined) {
          where.push("g.account_id=?");
          args.push(input.accountId);
        }
        const conditions = A.join(where, " AND ");
        const total = yield* db.number(`SELECT count(*) n FROM ${table} g WHERE ${conditions}`, ...args);
        const meta = yield* db.metadata;
        return yield* session.page(
          client,
          view,
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              TileRow,
              `SELECT ${tileFields} FROM ${table} g JOIN content i ON i.id=g.item_id WHERE ${conditions} AND (g.saved,g.item_id)<(?,?)
       ORDER BY g.saved DESC,g.item_id DESC LIMIT ?`,
              ...args,
              after?.rank ?? Number.MAX_SAFE_INTEGER,
              after?.id ?? "",
              limit
            ),
          (row) => ({ id: row.id, rank: row.savedAt })
        );
      })
    );
  const mapped = (client: number, input: M.Request<"Mapped">) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const meta = yield* db.metadata;
        const args = [input.partyId, input.accountId ?? ""];
        const where = `p.party_id=? AND p.account_id=?${input.missing === true ? " AND p.coverage<>'saved'" : ""}`;
        const total = yield* db.number(`SELECT count(*) n FROM mapped_page p WHERE ${where}`, ...args);
        return yield* session.page(
          client,
          "mapped",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.Post,
              `${mappedPosts} WHERE ${where} AND p.mapped_id>? ORDER BY p.mapped_id LIMIT ?`,
              meta.partial,
              ...args,
              after?.id ?? "",
              limit
            ),
          ascending
        );
      })
    );
  const sources = (client: number, input: M.Request<"Sources">) =>
    db.read(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const meta = yield* db.metadata;
        const args = [input.partyId, input.state ?? "uncertain", input.accountId ?? null, input.accountId ?? null];
        const from = `${sourceFrom} JOIN claim c ON c.account_id=s.account_id WHERE c.party_id=? AND s.state=?
      AND (? IS NULL OR s.account_id=?) AND o.available=1 AND ${visible}`;
        const total = yield* db.number(`SELECT count(*) n ${from}`, ...args);
        return yield* session.page(
          client,
          "sources",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.Association,
              `SELECT ${sourceFields} ${from} AND s.id>? ORDER BY s.id LIMIT ?`,
              ...args,
              after?.id ?? "",
              limit
            ),
          ascending
        );
      })
    );
  const resolveSources = (input: M.Request<"ResolveSources">) =>
    db.write(
      Effect.gen(function* () {
        yield* directory.requireParty(input.partyId);
        const changed: string[] = [];
        const skipped: string[] = [];
        const conflicted: string[] = [];
        for (const row of input.rows) {
          const match = yield* db.first(
            M.Association,
            `SELECT ${sourceFields} ${sourceFrom} JOIN claim c ON c.account_id=s.account_id
        WHERE s.id=? AND c.party_id=? AND o.available=1 AND ${visible}`,
            row.id,
            input.partyId
          );
          if (match === undefined || match.state === "supported") {
            skipped.push(row.id);
            continue;
          }
          if (match.version !== row.version) {
            conflicted.push(row.id);
            continue;
          }
          if (input.action === "reopen" ? match.state === "uncertain" : match.state !== "uncertain") {
            skipped.push(row.id);
            continue;
          }
          const state = input.action === "reopen" ? "uncertain" : input.action === "attach" ? "attached" : "dismissed";
          yield* db.exec("UPDATE observation SET state=?,version=version+1 WHERE id=?", state, row.id);
          changed.push(row.id);
        }
        const delta = changed.length === 0 ? yield* db.metadata : yield* db.advance();
        return { revision: delta.revision, changed, skipped, conflicted };
      })
    );
  const partyCount = (id: string) => db.number(`${detailParties} SELECT count(*) n FROM affected`, id, id, id, id, id);
  const section = Effect.fnUntraced(function* (client: number, input: M.Request<"Details">, view: string) {
    const meta = yield* db.metadata;
    const id = input.itemId;
    if (input.section === "parties") {
      const total = yield* partyCount(id);
      return yield* session.page(
        client,
        view,
        input,
        meta,
        total,
        (after, limit) =>
          db
            .rows(
              PartyDetail,
              `${detailParties} SELECT p.id,p.name,p.kind,coalesce(a.verdict,'unjudged') verdict,coalesce(v.version,0) version,
          r.item_id IS NOT NULL reference,coalesce(r.cover,0) cover,e.item_id IS NOT NULL excluded
          FROM affected k JOIN party p ON p.id=k.id
          LEFT JOIN appearance a ON a.party_id=p.id AND a.item_id=?
          LEFT JOIN answer_version v ON v.party_id=p.id AND v.item_id=?
          LEFT JOIN reference r ON r.party_id=p.id AND r.item_id=?
          LEFT JOIN exclusion e ON e.party_id=p.id AND e.item_id=?
          WHERE p.id>? ORDER BY p.id LIMIT ?`,
              id,
              id,
              id,
              id,
              id,
              id,
              id,
              id,
              id,
              after?.id ?? "",
              limit
            )
            .pipe(
              Effect.map(
                A.map(
                  (row): M.Detail => ({
                    id: row.id,
                    section: "parties",
                    party: { id: row.id, name: row.name, kind: row.kind },
                    verdict: row.verdict,
                    version: row.version,
                    cover: row.cover,
                    reference: row.reference,
                    excluded: row.excluded,
                  })
                )
              )
            ),
        ascending
      );
    }
    if (input.section === "copies") {
      const total = yield* db.number("SELECT count(*) n FROM occurrence WHERE item_id=?", id);
      return yield* session.page(
        client,
        view,
        input,
        meta,
        total,
        (after, limit) =>
          db
            .rows(
              CopyRow,
              "SELECT id,path,available FROM occurrence WHERE item_id=? AND id>? ORDER BY id LIMIT ?",
              id,
              after?.id ?? "",
              limit
            )
            .pipe(Effect.map(A.map((row): M.Detail => ({ ...row, section: "copies" })))),
        ascending
      );
    }
    const total = yield* db.number(`SELECT count(*) n ${sourceFrom} WHERE i.id=?`, id);
    return yield* session.page(
      client,
      view,
      input,
      meta,
      total,
      (after, limit) =>
        db
          .rows(
            M.Association,
            `SELECT ${sourceFields} ${sourceFrom} WHERE i.id=? AND s.id>? ORDER BY s.id LIMIT ?`,
            id,
            after?.id ?? "",
            limit
          )
          .pipe(Effect.map(A.map((source): M.Detail => ({ id: source.id, section: "sources", source })))),
      ascending
    );
  });
  const details = (client: number, input: M.Request<"Details">) =>
    db.read(
      Effect.gen(function* () {
        yield* eligible(input, true);
        return yield* section(client, input, "details");
      })
    );
  const previewForget = (client: number, input: M.Request<"PreviewForget">) =>
    db.read(
      Effect.gen(function* () {
        yield* forgettable(input);
        const page = yield* section(client, { ...input, section: input.section ?? "parties" }, "forget");
        const id = input.itemId;
        const copies = yield* db.number("SELECT count(*) n FROM occurrence WHERE item_id=?", id);
        const sources = yield* db.number(`SELECT count(*) n ${sourceFrom} WHERE i.id=?`, id);
        const parties = yield* partyCount(id);
        const judgments = yield* db.number("SELECT count(*) n FROM appearance WHERE item_id=?", id);
        const references = yield* db.number("SELECT count(*) n FROM reference WHERE item_id=?", id);
        const token = yield* session.preview(client, page.revision, { kind: "forget", draft: input });
        return { ...page, copies, sources, parties, judgments, references, token };
      })
    );
  return { eligible, forgettable, tile, gallery, mapped, sources, resolveSources, details, previewForget };
};
/**
 * Library queries, source decisions and forget previews bound to the same directory and session.
 *
 * @category models
 * @since 0.0.0
 */
export type Library = ReturnType<typeof makeLibrary>;
