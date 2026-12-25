import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as H from "effect/HashSet";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { Profile } from "../../../shared/Parties.model.js";
import { SourceProfile } from "../../../shared/PartySources.model.js";
import { readPost } from "./PartyCollection.model.js";
import { makeSocial } from "./PartySocial.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { PartyFailure, Portrait } from "../../../shared/Parties.model.js";
import type { SourceFile, SourcePost } from "../../../shared/PartySources.model.js";
import type { MemberReport } from "./GalleryReports.js";
import type { SocialMetadata } from "./PartyCollection.model.js";
import type { Store } from "./PartyStore.js";

/**
 * Decode a stored account together with its canonical alias and optional confirmed owner.
 *
 * **Example** (Recognize an unclaimed Instagram profile)
 *
 * ```ts
 * import { Account } from "./PartyEvidence.js"
 * import * as S from "effect/Schema"
 * export const available = S.is(Account)({
 *   id: "ig", site: "instagram", handle: "northline", url: "https://www.instagram.com/northline/",
 *   standing: "live", canonical: null, version: 1, owner: null
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Account = S.Struct({
  standing: Profile.fields.standing,
  id: S.String,
  site: S.String,
  handle: S.String,
  url: S.String,
  version: S.Int,
  canonical: S.NullOr(S.String),
  owner: S.NullOr(S.String),
});
/**
 * A decoded account. The observed handle survives later ownership changes.
 *
 * @category models
 * @since 0.0.0
 */
export type Account = typeof Account.Type;
type Standing = Account["standing"];
const $I = $DesktopId.create("main/lib/parties/PartyEvidence");

/**
 * Resolve or create a locator within one standing in the current store transaction.
 *
 * **Example** (Look up a former name)
 * ```ts
 * import type { AccountIdentity } from "./PartyEvidence.js"
 * import type { SourceProfile } from "../../../shared/PartySources.model.js"
 * export const former = (service: AccountIdentity["Service"]) => (profile: SourceProfile) =>
 *   service.accounts(profile, "historical")
 * ```
 * @category services
 * @since 0.0.0
 */
export class AccountIdentity extends Context.Service<
  AccountIdentity,
  {
    readonly accounts: (
      profile: SourceProfile,
      standing?: Standing
    ) => Effect.Effect<ReadonlyArray<Account>, PartyFailure>;
    readonly ensure: (
      profile: SourceProfile,
      standing?: Standing
    ) => Effect.Effect<{ readonly account: Account; readonly ambiguous: boolean }, PartyFailure>;
  }
>()($I`AccountIdentity`) {}

/**
 * Read original account identities and resolve claims through the canonical account when a rename has been joined.
 *
 * **Example** (Select one account by stable ID)
 *
 * ```ts
 * import { accountQuery } from "./PartyEvidence.js"
 * import { Account } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const lookup = (db: Store) => (id: string) =>
 *   db.first(Account, accountQuery + " WHERE a.id=?", id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const accountQuery = `SELECT a.id,a.site,a.handle,a.url,a.standing,a.version,a.canonical,c.party_id owner
  FROM account a LEFT JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)`;
const Location = S.Struct({
  id: S.String,
  itemId: S.String,
  path: S.String,
  stamp: S.String,
  available: S.Int,
  saved: S.Int,
  sha: S.NullOr(S.String),
  version: S.Int,
  kind: S.String,
});
/**
 * A file occurrence, its last physical version and the content identity to which it currently belongs.
 *
 * @category models
 * @since 0.0.0
 */
export type Location = typeof Location.Type;
/**
 * Read a file version without its drive number. Linux can give a mounted drive another number after a restart,
 * while the file number, size and times stay with the file.
 *
 * **Example** (Recognize a file after a restart)
 *
 * ```ts
 * import { fileVersion } from "./PartyEvidence.js"
 * export const same = fileVersion("1:54:9001:2048:17:18") === fileVersion("1:56:9001:2048:17:18")
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const fileVersion = (stamp: string) => Str.replace(/^1:\d+:/, "1:")(stamp);
/**
 * Join the file version at a path with its content and verification state. Callers choose whether to include obsolete versions.
 *
 * **Example** (Restrict a file lookup to the latest occurrence)
 *
 * ```ts
 * import { locationQuery } from "./PartyEvidence.js"
 * export const currentPath = locationQuery + " WHERE o.path=? AND o.current=1"
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const locationQuery = `SELECT o.id,o.item_id itemId,o.path,o.stamp,o.available,o.saved,i.sha,i.version,i.kind
  FROM occurrence o JOIN content i ON i.id=o.item_id`;
/**
 * Apply the ignore and quarantine rules to a content row aliased as i. Unverified arrivals stay hidden while protected.
 *
 * **Example** (Count content that may appear in source review)
 *
 * ```ts
 * import { visible } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const visibleCount = (db: Store) =>
 *   db.number("SELECT count(*) n FROM content i WHERE " + visible)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const visible = `(i.sha IS NOT NULL OR (NOT EXISTS(SELECT 1 FROM ignored)
  AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=i.id)))`;
/**
 * Apply the same visibility rule to a projected gallery row aliased as g, including after the final ignore is cleared.
 *
 * **Example** (Read the visible tile count for one party)
 *
 * ```ts
 * import { showTile } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const count = (db: Store) => (id: string) =>
 *   db.number("SELECT count(*) n FROM gallery g WHERE g.party_id=? AND g.excluded=0 AND " + showTile, id)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const showTile = `(g.verified=1 OR (NOT EXISTS(SELECT 1 FROM ignored)
  AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=g.item_id)))`;
const mediaKind = (path: string) =>
  /\.(?:jpe?g|png|webp|gif|avif|hei[cf]|bmp|tiff?|jxl)$/i.test(path)
    ? "image"
    : /\.(?:m4a|mp3|aac|opus|ogg|oga|wav|flac|alac|aiff|mka|wma)$/i.test(path)
      ? "audio"
      : "video";
const Item = S.Struct({ id: S.String, sha: S.NullOr(S.String), version: S.Int });
const Pending = S.Struct({ path: S.String, stamp: S.NullOr(S.String) });
const Located = S.Struct({ path: S.String, stamp: S.String, post: S.String, member: S.String });
const MappedMember = S.Struct({ member: S.String, listed: S.Int });
const encodeStaged = S.encodeOption(S.fromJsonString(S.Unknown));
const locator = (handle: string) => Str.toLowerCase(Str.trim(handle));
/**
 * An attributed file, its observed physical version and an optional digest verified for that version.
 *
 * @category models
 * @since 0.0.0
 */
export type ObservationInput = {
  readonly source: SourceFile;
  readonly stamp: string;
  readonly digest?: string;
  readonly social?: { readonly runId: string; readonly metadata: SocialMetadata };
};

/**
 * Record source facts and task-bound reports separately. Publishing a digest can collapse exact copies while retaining every occurrence.
 *
 * **Example** (Reconcile a previously indexed path)
 *
 * ```ts
 * import { makeEvidence } from "./PartyEvidence.js"
 * import type { Store } from "./PartyStore.js"
 * export const current = (db: Store) => (path: string) => makeEvidence(db).location(path)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeEvidence = (db: Store) => {
  const social = makeSocial(db);
  const accounts = (profile: SourceProfile, standing: Standing = "live") =>
    db.rows(
      Account,
      `${accountQuery} WHERE a.site=? AND a.handle=? AND a.standing=? ${standing === "historical" ? "AND a.canonical IS NULL" : ""} ORDER BY a.rowid LIMIT 2`,
      profile.site,
      locator(profile.account),
      standing
    );
  const createAccount = Effect.fnUntraced(function* (profile: SourceProfile, standing: Standing) {
    const account: Account = {
      standing,
      id: key(),
      site: profile.site,
      handle: locator(profile.account),
      url: profile.url,
      version: 1,
      canonical: null,
      owner: null,
    };
    yield* db.exec(
      "INSERT INTO account(id,site,handle,url,standing) VALUES(?,?,?,?,?)",
      account.id,
      account.site,
      account.handle,
      account.url,
      standing
    );
    return { account, ambiguous: false };
  });
  const ensure = Effect.fnUntraced(function* (profile: SourceProfile, standing: Standing = "live") {
    const found = yield* accounts(profile, standing);
    const first = found[0];
    if (first !== undefined) return { account: first, ambiguous: found.length > 1 };
    return yield* createAccount(profile, standing);
  });
  // Cached maps and completed tasks survive retirement. Replaying them must not
  // recreate a live row that would block restore. Explicit URL links still can.
  const observed = Effect.fnUntraced(function* (profile: SourceProfile) {
    const live = yield* accounts(profile);
    const first = live[0];
    if (first !== undefined) return { account: first, ambiguous: live.length > 1 };
    if ((yield* accounts(profile, "historical")).length > 0) return;
    return yield* createAccount(profile, "live");
  });
  const remember = Effect.fnUntraced(function* (post: SourcePost) {
    const found = yield* observed(post.profile);
    if (found === undefined) return;
    const { account } = found;
    yield* db.exec(
      `INSERT INTO mapped_post(id,observed_id,listing,post,url,expected,author,published,media)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(observed_id,listing,post) DO UPDATE SET
      url=excluded.url,expected=coalesce(excluded.expected,mapped_post.expected),
      media=coalesce(excluded.media,mapped_post.media),
      author=coalesce(excluded.author,mapped_post.author),published=coalesce(excluded.published,mapped_post.published)
      WHERE url IS NOT excluded.url OR (excluded.expected IS NOT NULL AND expected IS NOT excluded.expected)
      OR (excluded.media IS NOT NULL AND media IS NOT excluded.media)
      OR (excluded.author IS NOT NULL AND author IS NOT excluded.author)
      OR (excluded.published IS NOT NULL AND published IS NOT excluded.published)`,
      key(),
      account.id,
      post.listing,
      post.post,
      post.url,
      post.expected,
      post.author ?? null,
      post.publishedAt ?? null,
      post.media ?? null
    );
    // A listing that names its members replaces the current set. Keys it no
    // longer names stay as withdrawn rows so their files stop counting.
    const members = A.filter(post.members ?? [], (member) => member !== "");
    if (members.length === 0) return;
    const mapped = yield* db.first(
      TextId,
      "SELECT id FROM mapped_post WHERE observed_id=? AND listing=? AND post=?",
      account.id,
      post.listing,
      post.post
    );
    if (mapped === undefined) return;
    const current = H.fromIterable(members);
    const prior = yield* db.rows(MappedMember, "SELECT member,listed FROM mapped_member WHERE mapped_id=?", mapped.id);
    for (const row of prior) {
      if (row.listed === 1 && !H.has(current, row.member))
        yield* db.exec("UPDATE mapped_member SET listed=0 WHERE mapped_id=? AND member=?", mapped.id, row.member);
    }
    for (const member of current) {
      yield* db.exec(
        `INSERT INTO mapped_member(mapped_id,member,listed) VALUES(?,?,1)
        ON CONFLICT(mapped_id,member) DO UPDATE SET listed=1 WHERE listed=0`,
        mapped.id,
        member
      );
    }
  });
  const known = db.rows(SourceProfile, "SELECT site,handle account,url FROM account WHERE standing='live'");
  const linked = db.rows(
    SourceProfile,
    `SELECT a.site,a.handle account,a.url FROM account a
    JOIN claim c ON c.account_id=coalesce(a.canonical,a.id) WHERE a.standing='live'`
  );
  const changed = db.number("SELECT total_changes() n");
  const importInventory = (profiles: ReadonlyArray<SourceProfile>, posts: ReadonlyArray<SourcePost>) =>
    db.write(
      Effect.gen(function* () {
        const before = yield* changed;
        for (const profile of profiles) yield* observed(profile);
        for (const post of posts) yield* remember(post);
        if ((yield* changed) !== before) yield* db.advance();
      })
    );
  const hasPicture = (profile: SourceProfile) =>
    db.number(
      `SELECT EXISTS(SELECT 1 FROM account a JOIN account_picture t ON t.account_id=a.id
        WHERE a.standing='live' AND a.site=? AND a.handle=?) n`,
      profile.site,
      locator(profile.account)
    );
  // A recycled handle cannot say which of its accounts the picture shows.
  const writePicture = (profile: SourceProfile, picture: Portrait, replace: boolean) =>
    db.write(
      Effect.gen(function* () {
        const before = yield* changed;
        const found = yield* observed(profile);
        if (found === undefined || found.ambiguous) return;
        const { account } = found;
        yield* db.exec(
          `INSERT INTO account_picture(account_id,picture) VALUES(?,?)
          ON CONFLICT(account_id) DO UPDATE SET picture=excluded.picture WHERE ? AND picture<>excluded.picture`,
          account.id,
          picture,
          replace ? 1 : 0
        );
        if ((yield* changed) !== before) yield* db.advance();
      })
    );
  const savePicture = (profile: SourceProfile, picture: Portrait) => writePicture(profile, picture, true);
  // A fresh map can save a newer picture while a scan reads its cached one, so a backfill never replaces.
  const fillPicture = (profile: SourceProfile, picture: Portrait) => writePicture(profile, picture, false);
  const location = (path: string) => db.first(Location, `${locationQuery} WHERE o.path=? AND o.current=1`, path);
  const current = (id: string) => db.first(Location, `${locationQuery} WHERE o.id=? AND o.current=1`, id);
  const ignored = (sha: string) => db.number("SELECT EXISTS(SELECT 1 FROM ignored WHERE sha=?) n", sha);
  const hasIgnores = db.number("SELECT EXISTS(SELECT 1 FROM ignored) n");
  const sameLocation = (path: string, itemId: string) =>
    db.first(TextId, "SELECT id FROM occurrence WHERE path=? AND item_id=? ORDER BY saved DESC LIMIT 1", path, itemId);
  const reconnect = (id: string, stamp: string, saved: number) =>
    db.exec("UPDATE occurrence SET stamp=?,saved=max(saved,?),available=1,current=1 WHERE id=?", stamp, saved, id);
  const newOccurrence = Effect.fnUntraced(function* (path: string, stamp: string, saved: number, digest?: string) {
    const prev = yield* location(path);
    if (prev?.stamp === stamp) {
      if (prev.available !== 1) yield* db.exec("UPDATE occurrence SET available=1 WHERE id=?", prev.id);
      return prev;
    }
    if (prev !== undefined) yield* db.exec("UPDATE occurrence SET current=0,available=0 WHERE id=?", prev.id);
    const old = yield* db.first(Location, `${locationQuery} WHERE o.path=? AND o.stamp=?`, path, stamp);
    if (old !== undefined) {
      yield* db.exec("UPDATE occurrence SET current=1,available=1 WHERE id=?", old.id);
      return old;
    }
    const copy =
      digest === undefined
        ? undefined
        : yield* db.first(Item, "SELECT id,sha,version FROM content WHERE sha=?", digest);
    if (copy !== undefined) {
      const prior = yield* sameLocation(path, copy.id);
      if (prior !== undefined) {
        yield* reconnect(prior.id, stamp, saved);
        return yield* db.one(Location, `${locationQuery} WHERE o.id=?`, prior.id);
      }
    }
    const itemId = copy?.id ?? key();
    if (copy === undefined)
      yield* db.exec("INSERT INTO content(id,kind,sha) VALUES(?,?,?)", itemId, mediaKind(path), digest ?? null);
    const id = key();
    yield* db.exec(
      "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,?)",
      id,
      itemId,
      path,
      stamp,
      saved
    );
    return {
      id,
      itemId,
      path,
      stamp,
      saved,
      available: 1,
      sha: digest ?? null,
      version: copy?.version ?? 1,
      kind: mediaKind(path),
    };
  });
  const carryLinks = (from: string, to: string) =>
    db.exec(
      "INSERT OR IGNORE INTO party_item(party_id,item_id,task_id) SELECT party_id,?,task_id FROM party_item WHERE item_id=?",
      to,
      from
    );
  // Give one record the post evidence of another record of the same file. When both hold the same
  // post member, its tags and collection runs move to the member that stays.
  const carryPosts = Effect.fnUntraced(function* (from: string, to: string) {
    yield* db.exec("UPDATE OR IGNORE social_member SET occurrence_id=? WHERE occurrence_id=?", to, from);
    for (const table of ["social_source", "social_tag"])
      yield* db.exec(
        `UPDATE OR IGNORE ${table} AS evidence SET member_id=kept.id FROM social_member old JOIN social_member kept
        ON kept.post_id=old.post_id AND kept.member=old.member
        WHERE evidence.member_id=old.id AND old.occurrence_id=? AND kept.occurrence_id=?`,
        from,
        to
      );
  });
  // An edit creates a new file version. Carry acquisition evidence but never a judgment or cover.
  // The receipts move, because they name the one version that now stands for the completed download.
  const carryVersion = Effect.fnUntraced(function* (from: Location, to: Location) {
    if (from.id === to.id) return;
    // Another download can have saved the same bytes. A link that was made for that one stays with its file,
    // but only when the edited file is known to come from a different download. A post tag and the publisher
    // of a collection are no downloads.
    yield* db.exec(
      `INSERT OR IGNORE INTO party_item(party_id,item_id,task_id) SELECT l.party_id,?,l.task_id FROM party_item l
      WHERE l.item_id=? AND (
        EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND task_id=l.task_id)
        OR NOT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND task_id<>''
          AND task_id NOT GLOB 'publisher:*' AND task_id NOT GLOB 'tag:*')
        OR NOT EXISTS(SELECT 1 FROM occurrence o JOIN observation b ON b.occurrence_id=o.id
          WHERE o.item_id=l.item_id AND o.id<>? AND o.current=1 AND b.task_id=l.task_id))`,
      to.itemId,
      from.itemId,
      from.id,
      from.id,
      from.id
    );
    yield* db.exec(
      `INSERT OR IGNORE INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT lower(hex(randomblob(16))),?,observed_id,account_id,listing,post,member,task_id,reason,state
      FROM observation WHERE occurrence_id=?`,
      to.id,
      from.id
    );
    yield* db.exec("UPDATE OR IGNORE promoted_member SET occurrence_id=? WHERE occurrence_id=?", to.id, from.id);
    yield* carryPosts(from.id, to.id);
  });
  const record = Effect.fnUntraced(function* ({ source, stamp, digest, social: supplied }: ObservationInput) {
    const found = yield* observed(source.profile);
    if (found === undefined) return;
    const { account, ambiguous } = found;
    // A recycled locator can still be routed to source review after its original
    // account was unlinked. Retain the observed identity and never infer a claim.
    const reviewer =
      ambiguous && account.owner === null
        ? yield* db.first(
            Account,
            `${accountQuery} WHERE a.site=? AND a.handle=? AND a.standing='live' AND c.party_id IS NOT NULL
          ORDER BY a.rowid LIMIT 1`,
            account.site,
            account.handle
          )
        : account;
    // A file the user linked by hand keeps its source for captions and search. This claims no account.
    const manual =
      reviewer !== undefined &&
      reviewer.owner === null &&
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM party_item l JOIN occurrence o ON o.item_id=l.item_id
        WHERE o.path=? AND o.stamp=? AND o.current=1) n`,
        source.path,
        stamp
      )) === 1;
    if (reviewer === undefined || (reviewer.owner === null && !manual)) {
      // This temporary preview index is tied to a task, never included in a recovery copy.
      if ((yield* hasIgnores) === 0)
        yield* db.exec(
          `INSERT OR IGNORE INTO discovery(task_id,account_id,path,uncertain)
          VALUES(?,?,?,?)`,
          source.taskId,
          account.id,
          source.path,
          source.uncertain || ambiguous ? 1 : 0
        );
      return;
    }
    if (digest !== undefined && (yield* ignored(digest)) === 1) {
      yield* db.exec("DELETE FROM pending_member WHERE path=? AND stamp=?", source.path, stamp);
      return;
    }
    if (digest === undefined && (yield* hasIgnores) === 1) {
      const existing = yield* location(source.path);
      if (existing?.stamp !== stamp || existing.sha === null) return;
    }
    const before = yield* location(source.path);
    const file = yield* newOccurrence(source.path, stamp, source.savedAt, digest);
    // The task saved the known version of this file too, or a hand link names it for that task, so the
    // new bytes are an edit of it. Another drive number alone is no edit: both records stay as they are
    // until they are joined.
    if (
      before !== undefined &&
      fileVersion(before.stamp) !== fileVersion(stamp) &&
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND task_id=?)
        OR EXISTS(SELECT 1 FROM party_item WHERE item_id=? AND task_id=?) n`,
        before.id,
        source.taskId,
        before.itemId,
        source.taskId
      )) === 1
    )
      yield* carryVersion(before, file);
    const data = supplied?.metadata ?? (yield* social.staged(source.taskId, source.path, stamp, source.savedAt));
    const tagged =
      data === undefined
        ? source.listing === "tagged" &&
          (yield* db.number(
            `SELECT EXISTS(SELECT 1 FROM social_source ss JOIN social_run r ON r.id=ss.run_id
           JOIN social_member m ON m.id=ss.member_id JOIN social_post p ON p.id=m.post_id
           WHERE r.request_id=? AND r.listing='tagged' AND m.occurrence_id=? AND p.site=? AND (p.post=? OR p.native=?)) n`,
            `download:${source.taskId}:${source.savedAt}:${account.id}`,
            file.id,
            account.site,
            source.post,
            source.post
          )) === 1
        : yield* social.record(source, account, file.id, data, supplied?.runId);
    const alreadyPublished =
      Str.startsWith("publisher:")(source.reason) &&
      (yield* db.number(
        `SELECT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND observed_id=? AND post=?
        AND reason='collection-publisher') n`,
        file.id,
        account.id,
        source.post
      )) === 1;
    const previous = yield* db.first(
      TextId,
      `SELECT id FROM observation WHERE occurrence_id=? AND observed_id=? AND listing=? AND post=? AND member=? AND task_id=? AND reason=?`,
      file.id,
      account.id,
      source.listing,
      source.post,
      source.member ?? "",
      source.taskId,
      source.reason
    );
    if (previous === undefined && !tagged && !alreadyPublished) {
      yield* db.exec(
        `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        key(),
        file.id,
        account.id,
        reviewer.canonical ?? reviewer.id,
        source.listing,
        source.post,
        source.member ?? "",
        source.taskId,
        source.reason,
        source.uncertain || ambiguous ? "uncertain" : "supported"
      );
      if (source.listing === "tagged" && !source.uncertain && !ambiguous)
        yield* social.refine(file.id, account.site, source.post, source);
    }
    yield* db.exec(
      `INSERT OR IGNORE INTO promoted_member(task_id,created,completed,occurrence_id)
       SELECT task_id,created,completed,? FROM pending_member WHERE task_id=? AND path=? AND completed=? AND stamp=?`,
      file.id,
      source.taskId,
      source.path,
      source.savedAt,
      stamp
    );
    yield* db.exec(
      "DELETE FROM pending_member WHERE task_id=? AND path=? AND stamp=?",
      source.taskId,
      source.path,
      stamp
    );
    yield* db.exec("DELETE FROM discovery WHERE task_id=? AND path=?", source.taskId, source.path);
  });
  const ingest = (batch: ReadonlyArray<ObservationInput>) =>
    db.write(
      Effect.gen(function* () {
        const before = yield* changed;
        for (const input of batch) yield* record(input);
        if ((yield* changed) !== before) yield* db.advance();
      })
    );
  const probeState = (file: Location, state: "unavailable" | "changed" | null) =>
    state === null
      ? db.exec(
          `DELETE FROM health_probe WHERE occurrence_id=? AND EXISTS(
          SELECT 1 FROM occurrence WHERE id=? AND current=1 AND stamp=? AND path=?)`,
          file.id,
          file.id,
          file.stamp,
          file.path
        )
      : db.exec(
          `INSERT INTO health_probe(occurrence_id,state)
          SELECT id,? FROM occurrence WHERE id=? AND current=1 AND stamp=? AND path=?
          ON CONFLICT(occurrence_id) DO UPDATE SET state=excluded.state WHERE state<>excluded.state`,
          state,
          file.id,
          file.stamp,
          file.path
        );
  // Bring the decisions on two records of one file together before one of the rows is dropped.
  // The version cannot tell them apart: a copied decision starts again at version 1, and joining
  // two accounts raises the version without any decision.
  const carryDecisions = Effect.fnUntraced(function* (row: Location, older: Location) {
    const same = `p.observed_id=s.observed_id AND p.listing=s.listing AND p.post=s.post AND p.member=s.member
      AND p.task_id=s.task_id AND p.reason=s.reason`;
    // An earlier decision counts as long as the current record was never decided or reopened.
    yield* db.exec(
      `UPDATE observation AS s SET state=p.state FROM observation p WHERE s.occurrence_id=? AND p.occurrence_id=?
      AND ${same} AND p.state IN ('attached','dismissed') AND s.state IN ('supported','uncertain')
      AND s.version=1+(SELECT count(*) FROM correction_member WHERE observation_id=s.id)`,
      row.id,
      older.id
    );
    // A decision on the current record is always the later one. Keep the version, so undo still works.
    yield* db.exec(
      `UPDATE observation AS s SET state=p.state FROM observation p WHERE s.occurrence_id=? AND p.occurrence_id=?
      AND ${same} AND p.state IN ('attached','dismissed') AND s.state<>p.state`,
      older.id,
      row.id
    );
    // Keep the row that has an undo history.
    yield* db.exec(
      `DELETE FROM observation AS s WHERE occurrence_id=? AND version=1 AND EXISTS(
      SELECT 1 FROM observation p WHERE p.occurrence_id=? AND p.version>1 AND ${same})`,
      row.id,
      older.id
    );
    yield* db.exec("UPDATE OR IGNORE observation SET occurrence_id=? WHERE occurrence_id=?", row.id, older.id);
  });
  // A drive can get back a number that an older record of the same file still holds. Keep the
  // current record and give it the older evidence. Verified content wins, then the older one.
  const absorb = Effect.fnUntraced(function* (row: Location, older: Location) {
    yield* carryDecisions(row, older);
    yield* db.exec("UPDATE OR IGNORE promoted_member SET occurrence_id=? WHERE occurrence_id=?", row.id, older.id);
    yield* carryPosts(older.id, row.id);
    const [kept, dropped] = row.sha === null ? [older.itemId, row.itemId] : [row.itemId, older.itemId];
    yield* db.exec("UPDATE occurrence SET item_id=?,saved=max(saved,?) WHERE id=?", kept, older.saved, row.id);
    yield* db.exec("DELETE FROM occurrence WHERE id=?", older.id);
    if (dropped === kept) return;
    yield* carryLinks(dropped, kept);
    yield* db.exec("DELETE FROM content WHERE id=?", dropped);
  });
  // Save the drive's present number for files that are otherwise unchanged. Nothing the
  // library shows depends on it, so an open preview stays valid and no tile is rebuilt. Only
  // joining two records of one file is a change that the library can show.
  const renumber = Effect.fnUntraced(function* (
    files: ReadonlyArray<{ readonly path: string; readonly stamp: string; readonly found: string | null }>
  ) {
    const moved = A.filter(
      files,
      ({ stamp, found }) => found !== null && found !== stamp && fileVersion(found) === fileVersion(stamp)
    );
    if (moved.length === 0) return;
    yield* db.write(
      Effect.gen(function* () {
        const waiting = yield* db.number("SELECT EXISTS(SELECT 1 FROM dirty) n");
        let merged = false;
        for (const { path, stamp, found } of moved) {
          const older = yield* db.first(Location, `${locationQuery} WHERE o.path=? AND o.stamp=?`, path, found);
          const row = older === undefined ? undefined : yield* location(path);
          if (
            older !== undefined &&
            row?.stamp === stamp &&
            (row.sha === null || older.sha === null || row.itemId === older.itemId)
          ) {
            yield* absorb(row, older);
            merged = true;
          }
          // Records with different verified bytes are left for the usual replacement.
          yield* db.exec(
            `UPDATE occurrence SET stamp=? WHERE path=? AND stamp=? AND current=1
            AND NOT EXISTS(SELECT 1 FROM occurrence WHERE path=? AND stamp=?)`,
            found,
            path,
            stamp,
            path,
            found
          );
          yield* db.exec("UPDATE pending_member SET stamp=? WHERE path=? AND stamp=?", found, path, stamp);
        }
        if (merged) yield* db.advance();
        else if (waiting === 0) yield* db.exec("DELETE FROM dirty");
      })
    );
  });
  const replace = (old: Location, stamp: string | null, digest?: string, changedBytes = false) =>
    db.write(
      Effect.gen(function* () {
        const row = yield* current(old.id);
        if (row === undefined || row.stamp !== old.stamp || row.path !== old.path) return;
        yield* probeState(row, changedBytes || (stamp !== null && stamp !== row.stamp) ? "changed" : null);
        if (stamp === row.stamp) {
          if (row.available === 0) {
            yield* db.exec("UPDATE occurrence SET available=1 WHERE id=?", row.id);
            yield* db.advance();
          }
          return;
        }
        if (
          stamp === null ||
          (digest !== undefined && (yield* ignored(digest)) === 1) ||
          (digest === undefined && (yield* hasIgnores) === 1)
        ) {
          if (row.available === 1) {
            yield* db.exec("UPDATE occurrence SET available=0 WHERE id=?", row.id);
            yield* db.advance();
          }
          return;
        }
        const next = yield* newOccurrence(row.path, stamp, row.saved, digest);
        yield* probeState(next, "changed");
        yield* carryVersion(row, next);
        yield* db.advance();
      })
    );
  const forgetContent = Effect.fnUntraced(function* (id: string) {
    // A different live task may already have saved new bytes at this path.
    yield* db.exec(
      `DELETE FROM pending_member WHERE (path,stamp) IN (SELECT path,stamp FROM occurrence WHERE item_id=?)`,
      id
    );
    yield* db.exec(`DELETE FROM discovery WHERE path IN (SELECT path FROM occurrence WHERE item_id=?)`, id);
    yield* db.exec(
      `DELETE FROM correction WHERE id IN (SELECT m.correction_id FROM correction_member m
      JOIN observation s ON s.id=m.observation_id JOIN occurrence o ON s.occurrence_id=o.id WHERE o.item_id=?)`,
      id
    );
    yield* social.beforeForget(id);
    // A finished link ends with its last file, as it does after Unlink.
    yield* db.exec(
      `DELETE FROM party_link AS l WHERE completed IS NOT NULL
      AND EXISTS(SELECT 1 FROM party_item WHERE party_id=l.party_id AND task_id=l.task_id AND item_id=?)
      AND NOT EXISTS(SELECT 1 FROM party_item WHERE party_id=l.party_id AND task_id=l.task_id AND item_id<>?)`,
      id,
      id
    );
    yield* db.exec("DELETE FROM content WHERE id=?", id);
    yield* social.afterForget();
  });
  // A reconnect can change ctime while retaining the same path and bytes.
  // Keep the original observation IDs and correction history. Rehome any new
  // evidence and completion receipts before removing the provisional version.
  const mergeLocation = Effect.fnUntraced(function* (row: Location, target: string) {
    const prior = yield* sameLocation(row.path, target);
    const edited =
      prior === undefined
        ? 0
        : yield* db.number("SELECT EXISTS(SELECT 1 FROM observation WHERE occurrence_id=? AND version>1) n", row.id);
    if (prior === undefined || edited === 1) {
      // Concurrent manual decisions on the provisional version must survive.
      yield* db.exec("UPDATE occurrence SET item_id=? WHERE id=?", target, row.id);
    } else {
      yield* db.exec("UPDATE OR IGNORE observation SET occurrence_id=? WHERE occurrence_id=?", prior.id, row.id);
      yield* db.exec("UPDATE OR IGNORE promoted_member SET occurrence_id=? WHERE occurrence_id=?", prior.id, row.id);
      yield* carryPosts(row.id, prior.id);
    }
    yield* carryLinks(row.itemId, target);
    yield* db.exec("DELETE FROM content WHERE id=?", row.itemId);
    if (prior !== undefined && edited === 0) yield* reconnect(prior.id, row.stamp, row.saved);
  });
  const publish = (file: Location, digest: string) =>
    db.write(
      Effect.gen(function* () {
        const row = yield* current(file.id);
        if (row === undefined || row.available !== 1 || row.stamp !== file.stamp) return yield* fail("changed");
        if (row.sha !== null) {
          if (row.sha !== digest) return yield* fail("changed");
          return row.itemId;
        }
        if ((yield* ignored(digest)) === 1) {
          yield* forgetContent(row.itemId);
          yield* db.advance();
          return null;
        }
        const target = yield* db.first(TextId, "SELECT id FROM content WHERE sha=?", digest);
        if (target === undefined) {
          yield* db.exec("UPDATE content SET sha=?,version=version+1 WHERE id=?", digest, row.itemId);
          yield* db.exec("DELETE FROM quarantine WHERE item_id=?", row.itemId);
          yield* db.exec("INSERT OR IGNORE INTO dirty VALUES(?)", row.itemId);
        } else {
          yield* mergeLocation(row, target.id);
        }
        yield* db.advance();
        return target?.id ?? row.itemId;
      })
    );
  const stage = (report: MemberReport, completed: number) =>
    db.write(
      Effect.gen(function* () {
        yield* db.exec(
          "DELETE FROM pending_member WHERE task_id=? AND (created<>? OR completed<>? OR attempt_id<>?)",
          report.taskId,
          report.createdAt,
          completed,
          report.attemptId
        );
        yield* db.exec("DELETE FROM pending_gap WHERE task_id=?", report.taskId);
        let partial = report.partial === true;
        for (const { path, stamp, metadata } of report.members) {
          yield* db.exec(
            `INSERT OR IGNORE INTO pending_member(task_id,attempt_id,created,completed,path,stamp)
        VALUES(?,?,?,?,?,?)`,
            report.taskId,
            report.attemptId,
            report.createdAt,
            completed,
            path,
            stamp
          );
          // Only persist the allowlisted fields returned by the decoder.
          // A downloader frame can also carry transient request metadata.
          const receipt = metadata === undefined ? O.none() : readPost(metadata);
          const normalized = O.flatMap(receipt, encodeStaged);
          if (
            (metadata !== undefined && O.isNone(normalized)) ||
            (O.isSome(receipt) && receipt.value.embedding === "failed")
          )
            partial = true;
          if (O.isSome(normalized))
            yield* db.exec(
              `INSERT OR IGNORE INTO pending_social(task_id,path,metadata)
             SELECT task_id,path,? FROM pending_member WHERE task_id=? AND path=? AND stamp=? AND attempt_id=?`,
              normalized.value,
              report.taskId,
              path,
              stamp,
              report.attemptId
            );
        }
        if (partial)
          yield* db.exec("INSERT INTO pending_gap VALUES(?,?,?)", report.taskId, report.createdAt, completed);
      })
    );
  const pending = (taskId: string, created: number, completed: number) =>
    db.rows(
      Pending,
      "SELECT path,stamp FROM pending_member WHERE task_id=? AND created=? AND completed=?",
      taskId,
      created,
      completed
    );
  const promoted = (taskId: string, created: number, completed: number) =>
    db.rows(
      Location,
      `${locationQuery} JOIN promoted_member m ON m.occurrence_id=o.id
      WHERE m.task_id=? AND m.created=? AND m.completed=? AND o.current=1 AND o.available=1
      ORDER BY o.id LIMIT 256`,
      taskId,
      created,
      completed
    );
  const located = (taskId: string) =>
    db.rows(
      Located,
      `SELECT DISTINCT o.path,o.stamp,b.post,b.member FROM observation b JOIN occurrence o ON o.id=b.occurrence_id
      WHERE b.task_id=? AND o.current=1 ORDER BY b.member,o.path LIMIT 1024`,
      taskId
    );
  const missingTasks = (input: { readonly partyId: string; readonly mappedId: string; readonly accountId?: string }) =>
    db.rows(
      S.Struct({ id: S.String, saved: S.Int }),
      `SELECT DISTINCT b.task_id id,COALESCE(pm.completed,o.saved) saved FROM mapped_post m
      JOIN observation b ON b.observed_id=m.observed_id AND b.listing=m.listing AND b.post=m.post
      JOIN occurrence o ON o.id=b.occurrence_id JOIN claim c ON c.account_id=b.account_id
      LEFT JOIN promoted_member pm ON pm.task_id=b.task_id AND pm.occurrence_id=o.id
      JOIN account selected ON selected.id=b.account_id AND selected.standing='live'
      JOIN account origin ON origin.id=m.observed_id AND origin.standing='live'
      WHERE m.id=? AND c.party_id=? AND (? IS NULL OR b.account_id=?)
        AND b.state IN ('supported','attached') AND o.available=0 AND o.current=1 AND b.task_id<>''
        AND NOT EXISTS (SELECT 1 FROM health_probe WHERE occurrence_id=o.id)
        AND NOT EXISTS (SELECT 1 FROM quarantine WHERE item_id=o.item_id)
        AND NOT EXISTS (SELECT 1 FROM occurrence v WHERE v.item_id=o.item_id AND v.available=1)`,
      input.mappedId,
      input.partyId,
      input.accountId ?? null,
      input.accountId ?? null
    );
  const reconciliationPaths = (taskId: string, created: number, completed: number, primary?: string) =>
    db.rows(
      S.Struct({ path: S.String, stamp: S.NullOr(S.String) }),
      `SELECT path,stamp FROM pending_member WHERE task_id=? AND created=? AND completed=?
      UNION SELECT o.path,o.stamp FROM promoted_member m JOIN occurrence o ON o.id=m.occurrence_id
      WHERE m.task_id=? AND m.created=? AND m.completed=? AND o.current=1
      UNION SELECT o.path,o.stamp FROM observation b JOIN occurrence o ON o.id=b.occurrence_id
      WHERE b.task_id=? AND o.saved=? AND o.path=? AND o.current=1
      ORDER BY path LIMIT 256`,
      taskId,
      created,
      completed,
      taskId,
      created,
      completed,
      taskId,
      completed,
      primary ?? null
    );
  const linkedFile = (id: string) =>
    db.number(
      `SELECT EXISTS(SELECT 1 FROM observation s
    JOIN claim c ON c.account_id=s.account_id WHERE s.occurrence_id=?)
    OR EXISTS(SELECT 1 FROM party_item l JOIN occurrence o ON o.item_id=l.item_id WHERE o.id=?) n`,
      id,
      id
    );
  const removeTask = (taskId: string) =>
    db.write(
      Effect.gen(function* () {
        // Files that were already linked stay with the party.
        yield* db.exec("DELETE FROM party_link WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM pending_member WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM pending_gap WHERE task_id=?", taskId);
        yield* db.exec("DELETE FROM discovery WHERE task_id=?", taskId);
        if ((yield* db.number("SELECT changes() n")) > 0) yield* db.advance();
      })
    );
  const liveBatch = (after: string, limit = 48) =>
    db.rows(Location, `${locationQuery} WHERE o.current=1 AND o.id>? ORDER BY o.id LIMIT ?`, after, limit);
  const toVerify = (after: string) =>
    db.first(
      Location,
      `${locationQuery} WHERE i.sha IS NULL AND o.available=1 AND o.id>?
    AND (EXISTS(SELECT 1 FROM observation s JOIN claim c ON c.account_id=s.account_id WHERE s.occurrence_id=o.id)
      OR EXISTS(SELECT 1 FROM party_item WHERE item_id=o.item_id))
    ORDER BY o.id LIMIT 1`,
      after
    );
  const copies = (itemId: string, after?: Location) =>
    db.rows(
      Location,
      `${locationQuery}
      WHERE o.item_id=? AND o.available=1 AND (? IS NULL OR o.saved<? OR (o.saved=? AND o.id>?))
      ORDER BY o.saved DESC,o.id LIMIT 32`,
      itemId,
      after?.saved ?? null,
      after?.saved ?? null,
      after?.saved ?? null,
      after?.id ?? ""
    );
  const refresh = (time: number, partial: boolean) =>
    db.write(
      Effect.gen(function* () {
        const old = yield* db.metadata;
        yield* db.exec("UPDATE library SET last_refresh=?,partial=?", time, partial ? 1 : 0);
        if (old.partial !== (partial ? 1 : 0) || old.last_refresh === null) yield* db.advance();
      })
    );
  return {
    ...AccountIdentity.of({ accounts, ensure }),
    known,
    linked,
    importInventory,
    hasPicture,
    savePicture,
    fillPicture,
    remember,
    record,
    social,
    ingest,
    location,
    newOccurrence,
    ignored,
    current,
    renumber,
    replace,
    publish,
    stage,
    pending,
    promoted,
    located,
    missingTasks,
    probeState,
    reconciliationPaths,
    linkedFile,
    removeTask,
    liveBatch,
    toVerify,
    copies,
    refresh,
    hasIgnores,
    forgetContent,
  };
};
/**
 * Reads and transactional updates for source inventory, saved files and pending reports.
 *
 * @category models
 * @since 0.0.0
 */
export type Evidence = ReturnType<typeof makeEvidence>;
