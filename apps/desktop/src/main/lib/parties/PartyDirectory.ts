import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as M from "../../../shared/Parties.model.js";
import { parsePartyProfile, profileForAccount } from "../../../shared/PartySourceUrls.model.js";
import { Account, accountQuery, showTile, visible } from "./PartyEvidence.js";
import { fail, key } from "./PartyStore.js";
import type { SourceProfile } from "../../../shared/PartySources.model.js";
import type { Evidence } from "./PartyEvidence.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

const summaryColumns = `p.id,p.name,p.kind,
  coalesce((SELECT picture FROM party_portrait WHERE party_id=p.id),
    (SELECT t.picture FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
      JOIN account_picture t ON t.account_id=a.id
      WHERE c.party_id=p.id AND NOT EXISTS(SELECT 1 FROM party_portrait_removed WHERE party_id=p.id)
      ORDER BY c.rowid,a.rowid LIMIT 1)) portrait,
  (SELECT count(*) FROM claim c WHERE c.party_id=p.id) accounts,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=0 AND ${showTile}) items,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=0 AND g.verdict='appears') confirmed,
  (SELECT o.path FROM reference r JOIN occurrence o ON r.item_id=o.item_id AND o.available=1
    WHERE r.party_id=p.id AND r.cover=1 ORDER BY o.saved DESC LIMIT 1) cover`;
const partyQuery = `SELECT ${summaryColumns},
  (SELECT count(*) FROM mapped_page WHERE party_id=p.id AND account_id='') mapped,
  (SELECT count(*) FROM observation s JOIN claim c ON c.account_id=s.account_id
    JOIN occurrence o ON o.id=s.occurrence_id JOIN content i ON i.id=o.item_id
    WHERE c.party_id=p.id AND s.state='uncertain' AND o.available=1 AND ${visible}) uncertain,
  (SELECT count(*) FROM gallery g WHERE g.party_id=p.id AND g.excluded=1) excluded,
  (SELECT count(*) FROM unavailable_item g WHERE g.party_id=p.id AND ${showTile}) unavailable,
  (SELECT count(*) FROM reference r WHERE r.party_id=p.id) AS "references",
  (SELECT id FROM correction WHERE party_id=p.id ORDER BY revision DESC LIMIT 1) undoId
  FROM party p WHERE p.id=?`;
const CorrectionRow = S.Struct({
  id: S.String,
  party_id: S.String,
  action: S.String,
  source_id: S.String,
  target_id: S.NullOr(S.String),
  old_owner: S.NullOr(S.String),
  new_owner: S.NullOr(S.String),
  source_version: S.Int,
  target_version: S.NullOr(S.Int),
});
const searchText = (text?: string) => Str.toLowerCase(Str.trim(text ?? ""));
const unknownProfile = (url: string, profile: SourceProfile | null, standing: M.Profile["standing"]): M.Profile => ({
  standing,
  site: profile?.site ?? "",
  account: profile?.account ?? "",
  url: profile?.url ?? url,
  accountId: null,
  owner: null,
  files: 0,
  posts: 0,
  state: profile === null ? "invalid" : "unclaimed",
});
const placeholders = (ids: ReadonlyArray<string>) =>
  A.join(
    A.map(ids, () => "?"),
    ","
  );
const byAccount = `SELECT count(DISTINCT o.item_id) n FROM observation s JOIN occurrence o ON o.id=s.occurrence_id
  JOIN content i ON i.id=o.item_id WHERE s.account_id=? AND o.available=1 AND ${visible}`;

/**
 * Build the party directory over a single library. Claims are exclusive and correction drafts must match their preview revision.
 *
 * **Example** (List the first twelve parties for one document)
 *
 * ```ts
 * import { makeDirectory } from "./PartyDirectory.js"
 * export const firstPage = (ports: Parameters<typeof makeDirectory>[0]) =>
 *   makeDirectory(ports).find(1, { limit: 12 })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeDirectory = ({
  db,
  evidence,
  session,
}: {
  readonly db: Store;
  readonly evidence: Evidence;
  readonly session: Session;
}) => {
  const get = (partyId: string) => db.one(M.Party, partyQuery, partyId);
  const requireParty = (partyId: string) => db.one(M.PartyLabel, "SELECT id,name,kind FROM party WHERE id=?", partyId);
  const create = (input: M.Request<"Create">) =>
    db.write(
      Effect.gen(function* () {
        const name = Str.trim(input.name);
        if (name.length === 0) return yield* fail("invalid");
        const previous = yield* db.first(
          M.PartyLabel,
          "SELECT id,name,kind FROM party WHERE request_id=?",
          input.requestId
        );
        if (previous !== undefined) {
          if (previous.name !== name || previous.kind !== input.kind) return yield* fail("conflict");
          return yield* get(previous.id);
        }
        const id = key();
        yield* db.exec(
          "INSERT INTO party(id,name,kind,request_id) VALUES(?,?,?,?)",
          id,
          name,
          input.kind,
          input.requestId
        );
        yield* db.advance();
        return yield* get(id);
      })
    );
  const find = (client: number, input: M.Request<"Find">) =>
    db.read(
      Effect.gen(function* () {
        const search = searchText(input.search);
        const from = `FROM party p WHERE (instr(lower(p.name),?)>0 OR EXISTS(
      SELECT 1 FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
        WHERE c.party_id=p.id AND instr(lower(a.handle),?)>0))`;
        const total = yield* db.number(`SELECT count(*) n ${from}`, search, search);
        const meta = yield* db.metadata;
        return yield* session.page(
          client,
          "find",
          input,
          meta,
          total,
          (after, limit) =>
            db.rows(
              M.Summary,
              `SELECT ${summaryColumns} ${from} AND (p.name COLLATE NOCASE,p.id)>(?,?) ORDER BY p.name COLLATE NOCASE,p.id LIMIT ?`,
              search,
              search,
              after?.rank ?? "",
              after?.id ?? "",
              limit
            ),
          (row) => ({ id: row.id, rank: row.name })
        );
      })
    );
  const load = (id: string) => db.one(Account, `${accountQuery} WHERE a.id=?`, id);
  // Unlinked files are only known by path until verification. Match a path
  // already in the library to its item, then count each affected item once.
  const affectedItems = (ids: readonly string[]) => `WITH selected(id) AS (VALUES ${A.join(
    A.map(ids, () => "(?)"),
    ","
  )}), affected(item_id) AS (
    SELECT g.item_id FROM selected t JOIN account_item g ON g.account_id=t.id WHERE ${showTile}
    UNION SELECT coalesce(o.item_id,d.path) FROM selected t JOIN discovery d ON d.account_id=t.id
    LEFT JOIN occurrence o ON o.path=d.path AND o.current=1 AND o.available=1
    WHERE d.uncertain=0 AND NOT EXISTS(SELECT 1 FROM ignored)
      AND NOT EXISTS(SELECT 1 FROM claim WHERE account_id=d.account_id)
  )`;
  const additions = (ids: readonly string[], partyId: string) =>
    db.one(
      S.Struct({ files: S.Int, gained: S.Int, existing: S.Int }),
      `${affectedItems(ids)}
      SELECT count(*) files, count(*) FILTER (WHERE g.item_id IS NULL) gained,
        count(*) FILTER (WHERE g.excluded=0) existing FROM affected e
        LEFT JOIN gallery g ON g.party_id=? AND g.item_id=e.item_id`,
      ...ids,
      partyId
    );
  // Media linked by hand stays, so it is not leaving. Count each visible item once. A confirmed appearance takes precedence
  // when both a second source and a positive answer retain the item.
  const departures = (accountId: string) =>
    db.one(
      S.Struct({ leaving: S.Int, retainedByAccount: S.Int, retainedByAppearance: S.Int }),
      `SELECT count(*) leaving,
        count(*) FILTER (WHERE g.verdict<>'appears' AND EXISTS(
          SELECT 1 FROM account_item other WHERE other.item_id=g.item_id
          AND other.party_id=g.party_id AND other.account_id<>g.account_id)) retainedByAccount,
        count(*) FILTER (WHERE g.verdict='appears') retainedByAppearance
      FROM account_item g WHERE g.account_id=? AND g.party_id IS NOT NULL AND g.excluded=0 AND ${showTile}
        AND NOT EXISTS(SELECT 1 FROM party_item l WHERE l.party_id=g.party_id AND l.item_id=g.item_id)`,
      accountId
    );
  const profileFor = Effect.fnUntraced(function* (row: Account): Effect.fn.Return<M.Profile, M.PartyFailure> {
    const id = row.canonical ?? row.id;
    const owner = row.owner === null ? null : yield* requireParty(row.owner);
    const posts = yield* db.number(`SELECT count(*) n FROM mapped_account WHERE account_id=?`, id);
    const files =
      owner === null
        ? yield* db.number(`${affectedItems([id])} SELECT count(*) n FROM affected`, id)
        : yield* db.number(`SELECT count(*) n FROM account_item g WHERE g.account_id=? AND ${showTile}`, id);
    return {
      standing: row.standing,
      site: row.site,
      account: row.handle,
      url: row.url,
      accountId: id,
      owner,
      posts,
      files,
      state: owner === null ? "unclaimed" : "claimed",
    };
  });
  const profiles = (client: number, input: M.Request<"Profiles">) =>
    db.read(
      Effect.gen(function* () {
        const search = searchText(input.search);
        const where = `WHERE a.canonical IS NULL AND (? IS NULL OR c.party_id=?) AND
      (instr(lower(a.handle),?)>0 OR instr(a.site,?)>0 OR instr(lower(a.url),?)>0
       OR EXISTS(SELECT 1 FROM account b WHERE b.canonical=a.id AND (instr(lower(b.handle),?)>0 OR instr(lower(b.url),?)>0)))`;
        const args = [input.partyId ?? null, input.partyId ?? null, search, search, search, search, search];
        const total = yield* db.number(
          `SELECT count(*) n FROM account a LEFT JOIN claim c ON c.account_id=a.id ${where}`,
          ...args
        );
        const meta = yield* db.metadata;
        return yield* session.page(
          client,
          "profiles",
          input,
          meta,
          total,
          (after, limit) =>
            db
              .rows(
                Account,
                `${accountQuery} ${where} AND (a.handle,a.id)>(?,?) ORDER BY a.handle,a.id LIMIT ?`,
                ...args,
                after?.rank ?? "",
                after?.id ?? "",
                limit
              )
              .pipe(Effect.flatMap(Effect.forEach(profileFor, { concurrency: 1 }))),
          (row) => ({ id: row.accountId ?? "", rank: row.account })
        );
      })
    );
  const resolve = Effect.fnUntraced(function* (
    inputs: readonly string[] | NonNullable<M.AccountDraft["footprints"]>,
    draft?: boolean
  ) {
    let seen = HashSet.empty<string>();
    const rows: M.Profile[] = [];
    for (const item of inputs) {
      const standing = typeof item === "string" ? "live" : "historical";
      const url = typeof item === "string" ? item : "";
      const parsed =
        typeof item === "string"
          ? parsePartyProfile(Str.trim(item))
          : profileForAccount({ site: item.site, account: item.handle });
      if (parsed === null) {
        const invalid = unknownProfile(url, null, standing);
        rows.push(typeof item === "string" ? invalid : { ...invalid, site: item.site, account: item.handle });
        continue;
      }
      const candidates = yield* evidence.accounts(parsed, standing);
      const first = candidates[0];
      const value = first === undefined ? unknownProfile(url, parsed, standing) : yield* profileFor(first);
      const signature = value.accountId ?? `${parsed.site}/${Str.toLowerCase(parsed.account)}`;
      if (candidates.length > 1) rows.push({ ...value, accountId: null, owner: null, state: "ambiguous" });
      else if (draft === true && HashSet.has(seen, signature)) rows.push({ ...value, state: "duplicate" });
      else rows.push(value);
      seen = HashSet.add(seen, signature);
    }
    return rows;
  });
  // A saved queue can outlive a claim. Standalone URLs may also be new to this library.
  const canMap = Effect.fnUntraced(function* (partyId: string | null, url: string) {
    const profile = parsePartyProfile(url);
    if (profile === null) return partyId === null;
    return (
      (yield* db.number(
        `SELECT (EXISTS(SELECT 1 FROM account a LEFT JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
        WHERE a.site=? AND a.handle=? AND a.standing='live' AND (? IS NULL OR c.party_id=?))
        OR (? IS NULL AND NOT EXISTS(SELECT 1 FROM account WHERE site=? AND handle=?))) n`,
        profile.site,
        profile.account,
        partyId,
        partyId,
        partyId,
        profile.site,
        profile.account
      )) === 1
    );
  });
  const correction = (input: M.AccountDraft) =>
    db.one(
      CorrectionRow,
      `
    SELECT id,party_id,action,source_id,target_id,old_owner,new_owner,source_version,target_version
    FROM correction WHERE id=? AND party_id=?`,
      input.undoId ?? "",
      input.partyId
    );
  const checkStanding = Effect.fnUntraced(function* (source: Account, next: Account["standing"]) {
    if (
      source.standing === next ||
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM account a JOIN account b ON b.site=a.site AND b.handle=a.handle
       WHERE (a.id=? OR a.canonical=?) AND b.standing=? AND b.canonical IS NULL) n`,
        source.id,
        source.id,
        next
      )) !== 0
    )
      return yield* fail("conflict");
  });
  const validateUndo = Effect.fnUntraced(function* (input: M.AccountDraft) {
    const change = yield* correction(input);
    const source = yield* load(change.source_id);
    const target = change.target_id === null ? null : yield* load(change.target_id);
    if (source.version !== change.source_version || (target !== null && target.version !== change.target_version))
      return yield* fail("conflict");
    const conflicts = yield* db.number(
      `SELECT count(*) n FROM correction_member m JOIN observation s ON m.observation_id=s.id
      WHERE m.correction_id=? AND (s.version<>m.version OR s.account_id<>?)`,
      change.id,
      change.target_id
    );
    if (conflicts > 0) return yield* fail("conflict");
    if (change.action === "retire" || change.action === "restore")
      yield* checkStanding(source, change.action === "retire" ? "live" : "historical");
    // All footprints admitted together share a revision and undo atomically.
    const linked =
      change.action === "link"
        ? yield* db.rows(
            Account,
            `${accountQuery} JOIN correction h ON h.source_id=a.id
       WHERE h.revision=(SELECT revision FROM correction WHERE id=?) AND h.action='link'
         AND h.party_id=? AND h.source_version=a.version`,
            change.id,
            input.partyId
          )
        : [];
    if (
      change.action === "link" &&
      linked.length !==
        (yield* db.number(
          "SELECT count(*) n FROM correction WHERE revision=(SELECT revision FROM correction WHERE id=?) AND action='link' AND party_id=?",
          change.id,
          input.partyId
        ))
    )
      return yield* fail("conflict");
    return { source, target, change, linked };
  });
  const impact = Effect.fnUntraced(function* (input: M.AccountDraft) {
    yield* requireParty(input.partyId);
    let rows: M.Profile[] = [];
    let changes = 0;
    let uncertain = 0;
    let receiving = input.action === "transfer" || input.action === "link" ? input.partyId : null;
    let departing = input.action === "transfer" || input.action === "unlink" ? input.accountId : undefined;
    if (
      input.footprints !== undefined &&
      (input.action !== "link" || input.urls !== undefined || input.accountId !== undefined)
    )
      return yield* fail("invalid");
    if (input.action === "link") {
      if (input.accountId !== undefined) {
        if (input.urls !== undefined) return yield* fail("invalid");
        const selected = yield* load(input.accountId);
        if (selected.canonical !== null) return yield* fail("conflict");
        const profile = yield* profileFor(selected);
        rows.push(profile);
      } else {
        const items = input.footprints ?? input.urls;
        if (items === undefined || items.length === 0 || items.length > 100) return yield* fail("invalid");
        rows = yield* resolve(items, true);
      }
      for (const [index, row] of rows.entries()) {
        if (row.standing === "historical" && row.owner?.id === input.partyId && row.state === "claimed")
          rows[index] = { ...row, state: "duplicate" };
        if (row.state === "unclaimed") {
          if (
            row.standing === "historical" &&
            (yield* db.number(
              `SELECT EXISTS(SELECT 1 FROM account a JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
              WHERE a.site=? AND a.handle=? AND a.standing='live' AND c.party_id=?) n`,
              row.site,
              row.account,
              input.partyId
            )) !== 0
          )
            return yield* fail("conflict");
          changes++;
          if (row.accountId !== null) {
            uncertain += yield* db.number(
              `SELECT count(*) n FROM observation s JOIN occurrence o ON o.id=s.occurrence_id
              JOIN content i ON i.id=o.item_id WHERE s.account_id=? AND o.available=1 AND ${visible} AND s.state='uncertain'`,
              row.accountId
            );
            if ((yield* evidence.hasIgnores) === 0)
              uncertain += yield* db.number(
                "SELECT count(*) n FROM discovery WHERE account_id=? AND uncertain=1",
                row.accountId
              );
          }
        }
      }
      if (
        A.some(
          rows,
          (row) =>
            row.state === "ambiguous" ||
            row.state === "invalid" ||
            (row.state === "claimed" && row.owner?.id !== input.partyId)
        )
      )
        changes = 0;
    } else if (input.action === "undo") {
      const { source, target, change, linked } = yield* validateUndo(input);
      if (change.action === "transfer" || change.action === "unlink") {
        receiving = change.old_owner;
        if (change.action === "transfer") departing = source.id;
      }
      if (change.action === "link") {
        rows = yield* Effect.forEach(linked, profileFor, { concurrency: 1 });
      } else {
        const from = yield* profileFor(source);
        rows.push(from);
      }
      if (target !== null) {
        const to = yield* profileFor(target);
        rows.push(to);
      }
      changes = linked.length || 1;
    } else {
      const source = yield* load(input.accountId ?? "");
      if (source.canonical !== null || source.owner === null) return yield* fail("conflict");
      if (input.action === "transfer" ? source.owner === input.partyId : source.owner !== input.partyId)
        return yield* fail("conflict");
      const from = yield* profileFor(source);
      rows.push(from);
      if (input.action === "retire" || input.action === "restore") {
        yield* checkStanding(source, input.action === "retire" ? "historical" : "live");
      } else if (source.standing === "historical" && input.action !== "unlink") return yield* fail("conflict");
      else if (input.action === "join") {
        const target = yield* load(input.targetId ?? "");
        if (
          target.standing !== "live" ||
          target.id === source.id ||
          target.site !== source.site ||
          target.canonical !== null ||
          target.owner !== input.partyId
        )
          return yield* fail("conflict");
        if ((yield* db.number("SELECT count(*) n FROM account WHERE canonical=?", source.id)) > 0)
          return yield* fail("conflict");
        {
          const to = yield* profileFor(target);
          rows.push(to);
        }
      } else if (input.action === "split") {
        const ids = input.observationIds ?? [];
        if (ids.length === 0) return yield* fail("invalid");
        const count = yield* db.number(
          `SELECT count(*) n FROM observation WHERE account_id=? AND id IN (${placeholders(ids)})`,
          source.id,
          ...ids
        );
        if (count !== ids.length) return yield* fail("conflict");
      }
      changes = 1;
    }
    const affected: string[] = [];
    let posts = 0;
    for (const row of rows)
      if (row.state !== "duplicate" && (input.action !== "link" || row.state === "unclaimed")) {
        if (row.accountId !== null) affected.push(row.accountId);
        posts += row.posts;
      }
    const selection = input.observationIds ?? [];
    const size = affected.length === 0 ? 0 : affected.length === 1 ? (rows[0]?.files ?? 0) : undefined;
    const incoming = receiving !== null && affected.length > 0 ? yield* additions(affected, receiving) : undefined;
    const outgoing = departing === undefined ? undefined : yield* departures(departing);
    const files =
      input.action === "split"
        ? yield* db.number(`${byAccount} AND s.id IN (${placeholders(selection)})`, input.accountId, ...selection)
        : (incoming?.files ??
          size ??
          (yield* db.number(`${affectedItems(affected)} SELECT count(*) n FROM affected`, ...affected)));
    const retainedByAccount = outgoing?.retainedByAccount ?? 0;
    const retainedByAppearance = outgoing?.retainedByAppearance ?? 0;
    const lost = (outgoing?.leaving ?? 0) - retainedByAccount - retainedByAppearance;
    return {
      rows,
      files,
      posts,
      changes,
      uncertain,
      gained: incoming?.gained ?? 0,
      existing: incoming?.existing ?? 0,
      lost,
      retainedByAccount,
      retainedByAppearance,
    };
  });
  const prepare = (input: M.AccountDraft) =>
    db.read(
      Effect.gen(function* () {
        const summary: M.AccountPreview = {
          ...(yield* impact(input)),
          revision: (yield* db.metadata).revision,
          token: null,
        };
        return summary;
      })
    );
  const preview = Effect.fnUntraced(function* (
    client: number,
    input: M.AccountDraft,
    calculate: typeof prepare = prepare
  ) {
    // Unlinked discoveries are local to the admitting connection. All durable
    // correction previews can use a separate reader without copying file lists.
    const summary = yield* (input.action === "link" ? prepare : calculate)(input);
    const { revision } = summary;
    if ((yield* db.metadata).revision !== revision) return yield* fail("stalePreview");
    const token =
      summary.changes === 0 ? null : yield* session.preview(client, revision, { kind: "accounts", draft: input });
    return { ...summary, token };
  });
  const endCollection = Effect.fnUntraced(function* (accountId: string) {
    // A consent to fetch one linked profile cannot transfer to a different owner.
    const time = yield* Clock.currentTimeMillis;
    yield* db.exec(
      "UPDATE social_run SET status='cancelled',reason='changed',finished=? WHERE account_id=? AND status IN ('queued','running')",
      time,
      accountId
    );
  });
  const claim = Effect.fnUntraced(function* (id: string, partyId: string | null) {
    yield* endCollection(id);
    yield* db.exec("DELETE FROM claim WHERE account_id=?", id);
    if (partyId !== null) yield* db.exec("INSERT INTO claim(account_id,party_id) VALUES(?,?)", id, partyId);
    yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", id);
  });
  const setStanding = Effect.fnUntraced(function* (id: string, standing: Account["standing"]) {
    yield* endCollection(id);
    yield* db.exec("UPDATE account SET standing=?,version=version+1 WHERE id=? OR canonical=?", standing, id, id);
    yield* db.exec(
      `INSERT OR IGNORE INTO dirty_map SELECT m.id FROM account a
      JOIN account b ON b.site=a.site AND b.handle=a.handle JOIN mapped_post m ON m.observed_id=b.id
      WHERE a.id=? OR a.canonical=?`,
      id,
      id
    );
  });
  const reverse = Effect.fnUntraced(function* (input: M.AccountDraft) {
    const { source, target, change, linked } = yield* validateUndo(input);
    if (change.action === "link") {
      for (const account of linked) yield* claim(account.id, null);
      yield* db.exec(
        "DELETE FROM correction WHERE revision=(SELECT revision FROM correction WHERE id=?) AND action='link' AND party_id=?",
        change.id,
        input.partyId
      );
      return;
    }
    if (target !== null) {
      yield* db.exec(
        `UPDATE observation SET account_id=m.before_id,version=observation.version+1
        FROM correction_member m WHERE m.correction_id=? AND m.observation_id=observation.id`,
        change.id
      );
      if (change.action === "split") {
        if (
          (yield* db.number(
            "SELECT count(*) n FROM observation WHERE account_id=? OR observed_id=?",
            target.id,
            target.id
          )) > 0
        )
          return yield* fail("conflict");
        yield* claim(target.id, null);
      } else {
        yield* db.exec(
          `UPDATE observation SET account_id=?,version=version+1
          WHERE observed_id=? AND account_id=? AND version=1`,
          source.id,
          source.id,
          target.id
        );
        yield* db.exec("UPDATE account SET canonical=NULL WHERE id=?", source.id);
        yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", target.id);
      }
    }
    if (change.action === "retire" || change.action === "restore")
      yield* setStanding(source.id, change.action === "retire" ? "live" : "historical");
    else yield* claim(source.id, change.old_owner);
    yield* db.exec("DELETE FROM correction WHERE id=?", change.id);
    if (change.action === "split" && target !== null) yield* db.exec("DELETE FROM account WHERE id=?", target.id);
  });
  const change = Effect.fnUntraced(function* (input: M.AccountDraft, rows: ReadonlyArray<M.Profile>) {
    if (input.action === "link") {
      for (const row of rows) {
        if (row.state !== "unclaimed") continue;
        if (row.standing === "historical") {
          const { account, ambiguous } = yield* evidence.ensure(row, "historical");
          if (ambiguous || account.owner !== null || account.canonical !== null) return yield* fail("conflict");
          yield* claim(account.id, input.partyId);
          yield* db.exec(
            `INSERT INTO correction(id,party_id,action,source_id,new_owner,source_version,revision)
            SELECT ?,?,'link',a.id,?,a.version,l.revision+1 FROM account a CROSS JOIN library l WHERE a.id=?`,
            key(),
            input.partyId,
            input.partyId,
            account.id
          );
          continue;
        }
        if (input.accountId !== undefined) {
          yield* claim(input.accountId, input.partyId);
          continue;
        }
        const parsed = parsePartyProfile(row.url);
        if (parsed === null) return yield* fail("invalid");
        const { account, ambiguous } = yield* evidence.ensure(parsed);
        if (ambiguous || account.owner !== null) return yield* fail("conflict");
        yield* claim(account.canonical ?? account.id, input.partyId);
      }
      return;
    }
    if (input.action === "undo") return yield* reverse(input);
    const source = yield* load(input.accountId ?? "");
    const id = key();
    let targetId: string | null = null;
    if (input.action === "retire" || input.action === "restore") {
      yield* setStanding(source.id, input.action === "retire" ? "historical" : "live");
    } else if (input.action === "split") {
      yield* endCollection(source.id);
      targetId = key();
      yield* db.exec(
        "INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)",
        targetId,
        source.site,
        source.handle,
        source.url
      );
      yield* claim(targetId, input.partyId);
      yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", source.id);
    } else if (input.action === "join") {
      targetId = input.targetId ?? "";
      yield* claim(source.id, null);
      yield* db.exec("UPDATE account SET canonical=? WHERE id=?", targetId, source.id);
      yield* db.exec("UPDATE account SET version=version+1 WHERE id=?", targetId);
    } else yield* claim(source.id, input.action === "unlink" ? null : input.partyId);
    yield* db.exec(
      `INSERT INTO correction(id,party_id,action,source_id,target_id,old_owner,new_owner,source_version,target_version,revision)
      SELECT ?,?,?,?,?,?,?,(SELECT version FROM account WHERE id=?),(SELECT version FROM account WHERE id=?),revision+1 FROM library`,
      id,
      input.partyId,
      input.action,
      source.id,
      targetId,
      source.owner,
      input.action === "unlink" ? null : input.partyId,
      source.id,
      targetId
    );
    if (targetId !== null) {
      const ids = input.action === "split" ? (input.observationIds ?? []) : [];
      const where = ids.length > 0 ? ` AND id IN (${placeholders(ids)})` : "";
      yield* db.exec(
        `INSERT INTO correction_member(correction_id,observation_id,before_id,version)
        SELECT ?,id,account_id,version+1 FROM observation WHERE account_id=?${where}`,
        id,
        source.id,
        ...ids
      );
      yield* db.exec(
        `UPDATE observation SET account_id=?,version=version+1 WHERE id IN
        (SELECT observation_id FROM correction_member WHERE correction_id=?)`,
        targetId,
        id
      );
    }
  });
  const commit = (draft: M.AccountDraft, revision: number) =>
    db.write(
      Effect.gen(function* () {
        if ((yield* db.metadata).revision !== revision) return yield* fail("stalePreview");
        const summary = yield* impact(draft);
        if (summary.changes === 0) return yield* fail("stalePreview");
        yield* change(draft, summary.rows);
        return yield* db.advance();
      })
    );
  const apply = Effect.fnUntraced(function* (client: number, token: string, save: typeof commit = commit) {
    const meta = yield* db.metadata;
    const entry = yield* session.selection(client, token, "accounts", meta.revision);
    if (entry.result !== undefined) return entry.result;
    if (entry.change.kind !== "accounts") return yield* fail("invalid");
    const result = yield* save(entry.change.draft, entry.revision);
    entry.result = result;
    return result;
  });
  return { get, requireParty, create, find, profiles, resolve, canMap, prepare, preview, commit, apply };
};
/**
 * Directory reads, link previews, commits and undo for a single store.
 *
 * @category models
 * @since 0.0.0
 */
export type Directory = ReturnType<typeof makeDirectory>;
