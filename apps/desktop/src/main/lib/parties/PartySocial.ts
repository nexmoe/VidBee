import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { profileForAccount } from "../../../shared/PartySourceUrls.model.js";
import { readPost } from "./PartyCollection.model.js";
import { projectPublisher } from "./PartySchema.js";
import { fail, key, TextId } from "./PartyStore.js";
import type { SourceFile } from "../../../shared/PartySources.model.js";
import type { CollectionJob, SocialEvent, SocialMetadata } from "./PartyCollection.model.js";
import type { Account } from "./PartyEvidence.js";
import type { Store } from "./PartyStore.js";

const Binding = S.Struct({ id: S.String, accountId: S.NullOr(S.String) });
const Staged = S.Struct({ metadata: S.String });
const Publication = S.Struct({
  path: S.String,
  stamp: S.String,
  site: S.String,
  post: S.String,
  native: S.NullOr(S.String),
  member: S.String,
  page: S.String,
  author: S.NullOr(S.String),
  authorId: S.NullOr(S.String),
  expected: S.NullOr(S.Int),
});
/**
 * Stable identifiers from a successful, versioned per-file publication report.
 * @category models
 * @since 0.0.0
 */
export type Publication = typeof Publication.Type;
const hashtags = S.encodeEffect(S.fromJsonString(S.Array(S.String)));
type Person = SocialMetadata["author"];
const idFor = (who: Person) =>
  who.native === null ? `handle:${Str.toLowerCase(who.handle ?? "")}` : `native:${who.native}`;
const locator = (who: Person) => (who.handle === null ? null : Str.toLowerCase(who.handle));

// Keep the tagged listing as discovery evidence. It can only support an
// entire post while there is no more precise tag for this account.
const supersede = `UPDATE social_tag AS t SET superseded=1
  WHERE post_id=? AND scope IN ('post','listing') AND superseded=0 AND EXISTS (
    SELECT 1 FROM social_tag fine JOIN social_actor a ON fine.actor_id=a.id
      JOIN social_actor b ON t.actor_id=b.id
    WHERE fine.post_id=t.post_id AND (fine.scope='file' OR fine.superseded=1)
      AND (fine.actor_id=t.actor_id OR (a.account_id=b.account_id AND (a.native IS NULL OR b.native IS NULL OR a.native=b.native))))`;
const dropBroader = `DELETE FROM observation WHERE task_id=? AND reason='structured-tag-post' AND version=1
  AND observed_id IN (SELECT a.account_id FROM social_tag t JOIN social_actor a ON a.id=t.actor_id
    WHERE t.post_id=? AND t.superseded=1)`;
const projectTags = `INSERT OR IGNORE INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
  SELECT lower(hex(randomblob(16))),m.occurrence_id,a.id,coalesce(a.canonical,a.id),'tagged',p.post,m.member,?,
    CASE WHEN t.scope='file' THEN 'structured-tag-file' ELSE 'structured-tag-post' END,'supported'
    FROM social_member m JOIN social_post p ON p.id=m.post_id
    JOIN social_tag t ON t.post_id=m.post_id AND (t.member_id=m.id OR t.member_id IS NULL)
    JOIN social_actor x ON x.id=t.actor_id JOIN account a ON a.id=x.account_id AND a.standing='live'
    WHERE m.post_id=? AND t.scope<>'coauthor' AND t.superseded=0
    AND NOT EXISTS(SELECT 1 FROM account b WHERE b.standing='live' AND b.site=a.site AND b.handle=a.handle
      AND coalesce(b.canonical,b.id)<>coalesce(a.canonical,a.id))`;

/**
 * Write only validated evidence inside the surrounding library transaction.
 * The only human assertions made here are explicit ownership decisions held
 * elsewhere. Tags and comments never write appearance verdicts.
 *
 * **Example** (Read optional staging for the exact completion)
 * ```ts
 * import { makeSocial } from "./PartySocial.js"
 * import type { Store } from "./PartyStore.js"
 * export const staged = (db:Store) => makeSocial(db).staged("task","/library/demo.jpg","version",10)
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeSocial = (db: Store) => {
  // The first scan uses the private report. Subsequent scans use only its
  // normalized rows, scoped to the original completion. An occurrence may
  // also be present in unrelated runs, even for a different post.
  const publications = (taskId: string, created: number, completed: number) =>
    db.rows(
      Publication,
      `SELECT p.path,p.stamp,json_extract(s.metadata,'$.site') site,json_extract(s.metadata,'$.post') post,
        json_extract(s.metadata,'$.nativePost') native,json_extract(s.metadata,'$.member') member,
        json_extract(s.metadata,'$.page') page,json_extract(s.metadata,'$.author.handle') author,
        json_extract(s.metadata,'$.author.native') authorId,json_extract(s.metadata,'$.expected') expected
       FROM pending_member p JOIN pending_social s USING(task_id,path)
       WHERE p.task_id=? AND p.created=? AND p.completed=? AND p.stamp IS NOT NULL
       UNION
       SELECT o.path,o.stamp,p.site,p.post,p.native,m.member,p.page,a.handle,a.native,p.expected
       FROM promoted_member k JOIN occurrence o ON o.id=k.occurrence_id
       JOIN social_member m ON m.occurrence_id=o.id JOIN social_post p ON p.id=m.post_id
       JOIN social_source s ON s.member_id=m.id JOIN social_run r ON r.id=s.run_id
       LEFT JOIN social_actor a ON a.id=p.author_id
       WHERE k.task_id=? AND k.created=? AND k.completed=? AND o.available=1 AND o.current=1
         AND r.tool='download' AND r.request_id='download:'||k.task_id||':'||k.completed||':'||r.account_id`,
      taskId,
      created,
      completed,
      taskId,
      created,
      completed
    );
  const staged = Effect.fnUntraced(function* (taskId: string, path: string, stamp: string, completed: number) {
    const row = yield* db.first(
      Staged,
      `SELECT s.metadata FROM pending_social s JOIN pending_member p USING(task_id,path)
      WHERE p.task_id=? AND p.path=? AND p.stamp=? AND p.completed=?`,
      taskId,
      path,
      stamp,
      completed
    );
    return row === undefined ? undefined : O.getOrUndefined(readPost(row.metadata));
  });
  const actor = Effect.fnUntraced(function* (site: string, who: Person, bind: boolean) {
    if (who.native === null && who.handle === null) return null;
    const handle = locator(who);
    const code = idFor(who);
    let accountId: string | null = null;
    if (bind && handle !== null) {
      const profile = profileForAccount({ site, account: handle });
      if (profile !== null) {
        // A structured tag may introduce an unclaimed profile, but can never
        // assign an owner or merge a second native ID into a reused handle.
        const rows = yield* db.rows(
          TextId,
          "SELECT id FROM account WHERE standing='live' AND site=? AND handle=? LIMIT 2",
          site,
          handle
        );
        if (
          rows.length === 0 &&
          (yield* db.number(
            "SELECT EXISTS(SELECT 1 FROM account WHERE site=? AND handle=? AND standing='historical') n",
            site,
            handle
          )) === 0
        ) {
          accountId = key();
          yield* db.exec(
            "INSERT INTO account(id,site,handle,url) VALUES(?,?,?,?)",
            accountId,
            site,
            handle,
            profile.url
          );
        } else if (rows.length === 1) {
          const first = rows[0];
          if (
            first !== undefined &&
            (who.native === null ||
              (yield* db.number(
                "SELECT EXISTS(SELECT 1 FROM social_actor WHERE account_id=? AND native IS NOT NULL AND native<>?) n",
                first.id,
                who.native
              )) === 0)
          )
            accountId = first.id;
        }
      }
    }
    yield* db.exec(
      `INSERT INTO social_actor(id,site,locator,handle,native,account_id) VALUES(?,?,?,?,?,?)
      ON CONFLICT(site,locator) DO UPDATE SET handle=coalesce(social_actor.handle,excluded.handle),
      account_id=coalesce(social_actor.account_id,excluded.account_id)
      WHERE social_actor.handle IS NULL OR (social_actor.account_id IS NULL AND excluded.account_id IS NOT NULL
      AND social_actor.handle=excluded.handle)`,
      key(),
      site,
      code,
      handle,
      who.native,
      accountId
    );
    return yield* db.one(
      Binding,
      "SELECT id,account_id accountId FROM social_actor WHERE site=? AND locator=?",
      site,
      code
    );
  });
  const link = Effect.fnUntraced(function* (
    postId: string,
    memberId: string,
    runId: string,
    time: number,
    site: string,
    who: Person,
    scope: "file" | "post" | "listing" | "coauthor"
  ) {
    const identity = yield* actor(site, who, scope !== "coauthor");
    if (identity === null) return;
    yield* db.exec(
      `INSERT OR IGNORE INTO social_tag(id,post_id,member_id,actor_id,run_id,observed,scope)
      VALUES(?,?,?,?,?,?,?)`,
      key(),
      postId,
      scope === "file" ? memberId : null,
      identity.id,
      runId,
      time,
      scope
    );
  });
  const project = Effect.fnUntraced(function* (postId: string) {
    // A later refresh can repeat an old Tagged page, including after the
    // operator forgot the only tagged member. A narrower scope stays narrow.
    yield* db.exec(supersede, postId);
    const task = `tag:${postId}`;
    yield* db.exec(dropBroader, task, postId);
    yield* db.exec(projectTags, task, postId);
    yield* db.exec(`${projectPublisher} AND p.id=?`, postId);
  });
  const ReportedListing = S.Struct({
    id: S.String,
    task: S.String,
    account: S.String,
    handle: S.String,
    url: S.String,
    saved: S.Int,
  });
  const KnownMember = S.Struct({
    postId: S.String,
    memberId: S.String,
    site: S.String,
    post: S.String,
    native: S.NullOr(S.String),
  });
  // Before per-file evidence arrived, a Tagged map could have supplied an
  // ordinary listing observation. Preserve that discovery and its task, but
  // let the structured tag projector decide membership. Never rewrite an
  // operator's review or a corrected account.
  const refine = Effect.fnUntraced(function* (occurrence: string, site: string, post: string, current?: SourceFile) {
    const member = yield* db.first(
      KnownMember,
      `SELECT p.id postId,m.id memberId,p.site,p.post,p.native
      FROM social_member m JOIN social_post p ON p.id=m.post_id
      WHERE m.occurrence_id=? AND p.site=? AND (p.post=? OR p.native=?)`,
      occurrence,
      site,
      post,
      post
    );
    if (member === undefined) return;
    const rows = yield* db.rows(
      ReportedListing,
      `SELECT s.id,s.task_id task,a.id account,a.handle,a.url,o.saved
      FROM observation s JOIN account a ON a.id=s.observed_id JOIN occurrence o ON o.id=s.occurrence_id
      WHERE s.occurrence_id=? AND a.site=? AND a.standing='live' AND s.listing='tagged' AND s.post IN (?,?)
      AND s.version=1 AND s.state='supported' AND s.account_id=coalesce(a.canonical,a.id)
      AND s.reason NOT IN ('structured-tag-file','structured-tag-post')
      AND NOT EXISTS(SELECT 1 FROM account b WHERE b.standing='live' AND b.site=a.site AND b.handle=a.handle AND b.id<>a.id)`,
      occurrence,
      site,
      member.post,
      member.native
    );
    for (const row of rows) {
      const saved = current?.taskId === row.task ? current.savedAt : row.saved;
      const request = `download:${row.task}:${saved}:${row.account}`;
      yield* db.exec(
        `INSERT OR IGNORE INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,finished,status)
        VALUES(?,?,?,?,?,?,'tagged','download','1',?,?,'observed')`,
        key(),
        request,
        row.account,
        site,
        row.handle,
        row.url,
        saved,
        saved
      );
      const run = yield* db.one(TextId, "SELECT id FROM social_run WHERE request_id=? AND listing='tagged'", request);
      yield* db.exec("INSERT OR IGNORE INTO social_source VALUES(?,?,?)", run.id, member.memberId, saved);
      yield* db.exec(
        "UPDATE social_run SET count=(SELECT count(*) FROM social_source WHERE run_id=?) WHERE id=?",
        run.id,
        run.id
      );
      yield* link(member.postId, member.memberId, run.id, saved, site, { handle: row.handle, native: null }, "listing");
      yield* db.exec("DELETE FROM observation WHERE id=?", row.id);
    }
    if (rows.length > 0) yield* project(member.postId);
  });
  const record = Effect.fnUntraced(function* (
    source: SourceFile,
    account: Account,
    occurrenceId: string,
    data: SocialMetadata,
    suppliedRun?: string
  ) {
    const { site, post, member, author } = data;
    if (
      site !== account.site ||
      (suppliedRun === undefined && source.post !== "" && source.post !== post && source.post !== data.nativePost)
    )
      return false;
    let runId = suppliedRun;
    if (runId === undefined) {
      const request = `download:${source.taskId}:${source.savedAt}:${account.id}`;
      yield* db.exec(
        `INSERT OR IGNORE INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,finished,status)
        VALUES(?,?,?,?,?,?,?,'download','1',?,?,'observed')`,
        key(),
        request,
        account.id,
        site,
        account.handle,
        account.url,
        source.listing,
        source.savedAt,
        source.savedAt
      );
      runId = (yield* db.one(
        TextId,
        "SELECT id FROM social_run WHERE request_id=? AND listing=?",
        request,
        source.listing
      )).id;
    }
    const publisher = yield* actor(site, author, true);
    const tokens = yield* hashtags(data.hashtags).pipe(Effect.catch(() => fail("invalid")));
    yield* db.exec(
      `INSERT INTO social_post(id,site,post,native,page,author_id,caption,hashtags,published,expected,comment_count)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(site,post) DO UPDATE SET
      native=coalesce(social_post.native,excluded.native),author_id=coalesce(social_post.author_id,excluded.author_id),
      caption=CASE WHEN excluded.caption='' THEN social_post.caption ELSE excluded.caption END,
      hashtags=CASE WHEN excluded.hashtags='[]' THEN social_post.hashtags ELSE excluded.hashtags END,
      published=coalesce(social_post.published,excluded.published),expected=coalesce(excluded.expected,social_post.expected),
      comment_count=coalesce(excluded.comment_count,social_post.comment_count)`,
      key(),
      site,
      post,
      data.nativePost,
      data.page,
      publisher?.id ?? null,
      data.caption,
      tokens,
      data.publishedAt,
      data.expected,
      data.commentCount
    );
    const postId = (yield* db.one(TextId, "SELECT id FROM social_post WHERE site=? AND post=?", site, post)).id;
    // A later receipt for these exact bytes can fill gaps. Keep the member
    // identity, existing position and verified source across partial replays.
    yield* db.exec(
      `INSERT INTO social_member(id,post_id,occurrence_id,member,ordinal,embedding)
      VALUES(?,?,?,?,?,?) ON CONFLICT(occurrence_id,post_id,member) DO UPDATE SET
      ordinal=coalesce(social_member.ordinal,excluded.ordinal),
      embedding=CASE WHEN social_member.embedding='failed' THEN excluded.embedding ELSE social_member.embedding END
      WHERE (social_member.ordinal IS NULL AND excluded.ordinal IS NOT NULL)
        OR (social_member.embedding='failed' AND excluded.embedding<>'failed')`,
      key(),
      postId,
      occurrenceId,
      member,
      data.ordinal,
      data.embedding
    );
    const memberId = (yield* db.one(
      TextId,
      "SELECT id FROM social_member WHERE occurrence_id=? AND post_id=? AND member=?",
      occurrenceId,
      postId,
      member
    )).id;
    yield* db.exec("INSERT OR IGNORE INTO social_source VALUES(?,?,?)", runId, memberId, source.savedAt);
    if (suppliedRun === undefined) {
      yield* db.exec(
        "UPDATE social_run SET count=(SELECT count(*) FROM social_source WHERE run_id=?) WHERE id=?",
        runId,
        runId
      );
    }
    const tagged = source.listing === "tagged";
    if (tagged) {
      yield* link(postId, memberId, runId, source.savedAt, site, { handle: account.handle, native: null }, "listing");
    }
    for (const who of data.coauthors) yield* link(postId, memberId, runId, source.savedAt, site, who, "coauthor");
    for (const who of data.postTags) yield* link(postId, memberId, runId, source.savedAt, site, who, "post");
    for (const who of data.fileTags) yield* link(postId, memberId, runId, source.savedAt, site, who, "file");
    yield* refine(occurrenceId, site, post);
    yield* project(postId);
    return tagged;
  });
  const note = Effect.fnUntraced(function* (
    job: CollectionJob,
    event: Exclude<SocialEvent, { type: "member" | "end" }>,
    observed: number
  ) {
    if (event.type === "follow") {
      if (job.listing !== "followers" && job.listing !== "following") return yield* fail("invalid");
      const other = yield* actor(job.site, event.account, false);
      if (other !== null)
        yield* db.exec("INSERT OR IGNORE INTO social_follow VALUES(?,?,?,?)", key(), job.id, other.id, observed);
      return;
    }
    if (job.listing !== "comments" || !job.posts.includes(event.post)) return yield* fail("invalid");
    const target = yield* db.first(TextId, "SELECT id FROM social_post WHERE site=? AND post=?", job.site, event.post);
    if (target === undefined) return;
    if (event.type === "comments") {
      yield* db.exec(
        `INSERT INTO social_comment_state VALUES(?,?,?,?,?) ON CONFLICT(post_id,run_id)
        DO UPDATE SET status=excluded.status,reason=excluded.reason,count=excluded.count`,
        target.id,
        job.id,
        event.status,
        event.reason,
        event.count
      );
      return;
    }
    const by = yield* actor(job.site, event.author, false);
    yield* db.exec(
      `INSERT INTO social_comment(id,post_id,native,parent,text,author_id,published,run_id,observed)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(post_id,native) DO UPDATE SET text=excluded.text,parent=excluded.parent,
      author_id=coalesce(excluded.author_id,social_comment.author_id),observed=excluded.observed,run_id=excluded.run_id`,
      key(),
      target.id,
      event.id,
      event.parent,
      event.text,
      by?.id ?? null,
      event.publishedAt,
      job.id,
      observed
    );
  });
  // Remember only the identities affected by this deletion, in the same
  // transaction as the cascade. The rest of the library can contain a large
  // independent set of follow observations.
  const beforeForget = Effect.fnUntraced(function* (item: string) {
    yield* db.exec(`CREATE TEMP TABLE IF NOT EXISTS social_retirement (
      kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(kind,id)
    ) STRICT`);
    yield* db.exec("DELETE FROM social_retirement");
    yield* db.exec(
      `WITH affected AS (
      SELECT m.id,m.post_id FROM occurrence o JOIN social_member m ON m.occurrence_id=o.id WHERE o.item_id=?
    ), posts AS (SELECT DISTINCT post_id FROM affected),
    actors(id) AS (
      SELECT p.author_id FROM posts x JOIN social_post p ON p.id=x.post_id
      UNION SELECT t.actor_id FROM posts x JOIN social_tag t ON t.post_id=x.post_id
      UNION SELECT c.author_id FROM posts x JOIN social_comment c ON c.post_id=x.post_id
    )
    INSERT OR IGNORE INTO social_retirement
      SELECT 'actor',id FROM actors WHERE id IS NOT NULL
      UNION ALL SELECT 'account',a.account_id FROM actors x JOIN social_actor a ON a.id=x.id WHERE a.account_id IS NOT NULL
      UNION ALL SELECT 'run',s.run_id FROM affected m JOIN social_source s ON s.member_id=m.id
      UNION ALL SELECT 'run',t.run_id FROM posts x JOIN social_tag t ON t.post_id=x.post_id`,
      item
    );
  });
  const afterForget = Effect.fnUntraced(function* () {
    yield* db.exec(`DELETE FROM social_run AS r WHERE tool='download'
      AND id IN (SELECT id FROM social_retirement WHERE kind='run')
      AND NOT EXISTS(SELECT 1 FROM social_source WHERE run_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM social_tag WHERE run_id=r.id)`);
    yield* db.exec(`DELETE FROM social_actor AS a WHERE id IN (SELECT id FROM social_retirement WHERE kind='actor')
      AND NOT EXISTS(SELECT 1 FROM social_post WHERE author_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM social_tag WHERE actor_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM social_comment WHERE author_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM social_follow WHERE actor_id=a.id)`);
    // Only untouched, unclaimed profiles may disappear. An account that was
    // linked and later unlinked has an independent history and a new version.
    yield* db.exec(`DELETE FROM account AS a WHERE id IN (SELECT id FROM social_retirement WHERE kind='account')
      AND version=1 AND canonical IS NULL
      AND NOT EXISTS(SELECT 1 FROM account WHERE canonical=a.id)
      AND NOT EXISTS(SELECT 1 FROM claim WHERE account_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM social_actor WHERE account_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM social_run WHERE account_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM mapped_post WHERE observed_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM observation WHERE account_id=a.id OR observed_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM correction WHERE source_id=a.id OR target_id=a.id)
      AND NOT EXISTS(SELECT 1 FROM correction_member WHERE before_id=a.id)`);
    yield* db.exec("DELETE FROM social_retirement");
  });
  return { actor, staged, publications, refine, record, note, beforeForget, afterForget };
};
