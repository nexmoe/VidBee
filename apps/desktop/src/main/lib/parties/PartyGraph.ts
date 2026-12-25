import * as A from "effect/Array";
import * as Str from "effect/String";

const identities = "https://vidbee.org/id/parties/";
const operator = "_:operator";
/**
 * Serialized inline JSON-LD context for the parties projection. The graph needs no remote context.
 *
 * **Example** (Wrap rows in a JSON-LD document)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import { graphContext } from "./PartyGraph.js"
 * export const graphDocument = (nodes: ReadonlyArray<{ readonly node: string }>) =>
 *   '{"@context":' + graphContext + ',"@graph":[' + A.join(A.map(nodes, ({ node }) => node), ",") + ']}'
 * ```
 *
 * @category exports
 * @since 0.0.0
 */
export const graphContext: string = `{
  "@vocab": "https://vidbee.org/ns/parties#",
  "id": "@id",
  "type": "@type",
  "foaf": "http://xmlns.com/foaf/0.1/",
  "prov": "http://www.w3.org/ns/prov#",
  "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  "xsd": "http://www.w3.org/2001/XMLSchema#",
  "schema": "https://schema.org/",
  "vb": "https://vidbee.org/ns/parties#",
  "name": "foaf:name",
  "handle": "foaf:accountName",
  "standing": "vb:standing",
  "accounts": {"@id": "foaf:account", "@type": "@id", "@container": "@set"},
  "page": {"@id": "foaf:page", "@type": "@id"},
  "canonicalAccount": {"@id": "vb:canonicalAccount", "@type": "@id"},
  "boundAccount": {"@id": "vb:boundAccount", "@type": "@id"},
  "selectedAccount": {"@id": "vb:selectedAccount", "@type": "@id"},
  "observedAccount": {"@id": "vb:observedAccount", "@type": "@id"},
  "resolvedAccount": {"@id": "vb:resolvedAccount", "@type": "@id"},
  "publisher": {"@id": "vb:publisher", "@type": "@id"},
  "author": {"@id": "vb:author", "@type": "@id"},
  "actor": {"@id": "vb:actor", "@type": "@id"},
  "post": {"@id": "vb:post", "@type": "@id"},
  "member": {"@id": "vb:member", "@type": "@id"},
  "follower": {"@id": "vb:follower", "@type": "@id"},
  "followed": {"@id": "vb:followed", "@type": "@id"},
  "replyTo": {"@id": "vb:replyTo", "@type": "@id"},
  "mapping": {"@id": "vb:mapping", "@type": "@id"},
  "occurrence": {"@id": "vb:occurrence", "@type": "@id"},
  "content": {"@id": "vb:content", "@type": "@id"},
  "party": {"@id": "vb:party", "@type": "@id"},
  "sourceAccount": {"@id": "vb:sourceAccount", "@type": "@id"},
  "targetAccount": {"@id": "vb:targetAccount", "@type": "@id"},
  "previousAccount": {"@id": "vb:previousAccount", "@type": "@id"},
  "previousOwner": {"@id": "vb:previousOwner", "@type": "@id"},
  "newOwner": {"@id": "vb:newOwner", "@type": "@id"},
  "correction": {"@id": "vb:correction", "@type": "@id"},
  "observation": {"@id": "vb:observation", "@type": "@id"},
  "derivedFrom": {"@id": "prov:wasDerivedFrom", "@type": "@id"},
  "generatedBy": {"@id": "prov:wasGeneratedBy", "@type": "@id"},
  "attributedTo": {"@id": "prov:wasAttributedTo", "@type": "@id"},
  "associatedWith": {"@id": "prov:wasAssociatedWith", "@type": "@id"},
  "subject": {"@id": "rdf:subject", "@type": "@id"},
  "predicate": {"@id": "rdf:predicate", "@type": "@id"},
  "object": {"@id": "rdf:object", "@type": "@id"},
  "startedAt": {"@id": "prov:startedAtTime", "@type": "xsd:dateTime"},
  "finishedAt": {"@id": "prov:endedAtTime", "@type": "xsd:dateTime"},
  "observedAt": {"@id": "vb:observedAt", "@type": "xsd:dateTime"},
  "savedAt": {"@id": "vb:savedAt", "@type": "xsd:dateTime"},
  "publishedAt": {"@id": "schema:datePublished", "@type": "xsd:dateTime"},
  "caption": "schema:caption",
  "text": "schema:text",
  "hashtags": {"@id": "vb:hashtag", "@container": "@set"}
}`;

// Encode opaque store keys and delimit composite keys independently. SQLite's
// hex(NULL) is empty, so preserve SQL NULL before building optional links.
const identity = (kind: string, first: string, ...rest: ReadonlyArray<string>) =>
  `CASE WHEN ${first} IS NOT NULL THEN '${identities}${kind}/' ||
    ${A.join(
      A.map([first, ...rest], (column) => `lower(hex(${column}))`),
      " || '/' || "
    )} END`;
const time = (column: string) => `strftime('%Y-%m-%dT%H:%M:%fZ',${column}/1000.0,'unixepoch')`;
const bool = (condition: string) => `json(CASE WHEN ${condition} THEN 'true' ELSE 'false' END)`;
const token = (column: string) =>
  `CASE WHEN ${column}<>'' AND instr(${column},char(0))=0
    AND ${column} NOT GLOB '*[^a-zA-Z0-9_.:-]*' THEN ${column} END`;

// The store writes normalized source pages. Recheck the URL envelope at the
// export boundary, including legacy mapped URLs. Facebook's numeric post
// selectors are the only permitted query strings.
const socialHosts = [
  ["instagram", "www.instagram.com"],
  ["x", "x.com"],
  ["tiktok", "www.tiktok.com"],
  ["threads", "www.threads.com"],
  ["snapchat", "www.snapchat.com"],
  ["linkedin", "www.linkedin.com"],
  ["vsco", "vsco.co"],
  ["pinterest", "www.pinterest.com"],
  ["facebook", "www.facebook.com"],
  ["redgifs", "www.redgifs.com"],
  ["youtube", "www.youtube.com"],
  ["vk", "vk.com"],
  ["onlyfans", "onlyfans.com"],
  ["fansly", "fansly.com"],
] as const;
const facebookPost = (url: string, route: string) => {
  const prefix = `https://www.facebook.com/${route}=`;
  const glob = Str.replace("?", "[?]")(prefix);
  const suffix = `substr(${url},${prefix.length + 1})`;
  return `(${url} GLOB '${glob}[0-9]*' AND ${suffix} NOT GLOB '*[^0-9]*')`;
};
/** A handle in another script is percent-encoded: `@` and then only `%XX`, letters, digits, `.`, `_`, `-`. */
const youTubeEncodedHandle = (url: string) => {
  const prefix = "https://www.youtube.com/@";
  const suffix = `substr(${url},${prefix.length + 1})`;
  return `(substr(${url},1,${prefix.length})='${prefix}' AND ${suffix} GLOB '*%*' AND length(${suffix})<=270 AND ${suffix} NOT GLOB '*[^a-zA-Z0-9%._-]*' AND ${suffix} NOT GLOB '*%' AND ${suffix} NOT GLOB '*%?' AND ${suffix} NOT GLOB '*%[^0-9A-F]*' AND ${suffix} NOT GLOB '*%?[^0-9A-F]*')`;
};
/** A YouTube video page is `watch?v=` and an 11-character id. */
const youTubeWatch = (url: string) => {
  const prefix = "https://www.youtube.com/watch?v=";
  const suffix = `substr(${url},${prefix.length + 1})`;
  return `(substr(${url},1,${prefix.length})='${prefix}' AND length(${suffix})=11 AND ${suffix} NOT GLOB '*[^a-zA-Z0-9_-]*')`;
};
const safePage = (site: string, url: string) => `CASE
  WHEN instr(${url},char(0))<>0 THEN NULL
  WHEN ${url} NOT GLOB '*[^a-zA-Z0-9:/@._-]*'
    AND substr(${url},9) NOT GLOB '*//*'
    AND ${url} NOT GLOB '*/../*' AND ${url} NOT GLOB '*/..'
    AND ${url} NOT GLOB '*/./*' AND ${url} NOT GLOB '*/.'
    AND (${A.join(
      A.map(socialHosts, ([network, host]) => `(${site}='${network}' AND ${url} GLOB 'https://${host}/?*')`),
      " OR "
    )}) THEN ${url}
  WHEN ${site}='facebook' AND (${facebookPost(url, "photo/?fbid")} OR ${facebookPost(url, "watch/?v")})
    THEN ${url}
  WHEN ${site}='youtube' AND (${youTubeWatch(url)} OR ${youTubeEncodedHandle(url)}) THEN ${url} END`;

/**
 * Create the live party_graph(node) view. Each row is one JSON-LD node, with no filesystem locations.
 *
 * **Example** (Install and query the projection on the library connection)
 *
 * ```ts
 * import { graphSchema } from "./PartyGraph.js"
 * import type { Store } from "./PartyStore.js"
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * export const install = (db: Store) =>
 *   Effect.forEach(graphSchema, sql => db.exec(sql), { discard: true, concurrency: 1 })
 * export const read = (db: Store) =>
 *   db.rows(S.Struct({ node: S.String }), "SELECT node FROM party_graph")
 * ```
 *
 * @category migrations
 * @since 0.0.0
 */
export const graphSchema: ReadonlyArray<string> = [
  `CREATE VIEW IF NOT EXISTS party_graph(node) AS
  WITH RECURSIVE
  live_content AS (
    SELECT i.* FROM content i
    WHERE (i.sha IS NOT NULL OR NOT EXISTS(SELECT 1 FROM ignored))
      AND NOT EXISTS(SELECT 1 FROM ignored WHERE sha=i.sha)
      AND NOT EXISTS(SELECT 1 FROM quarantine WHERE item_id=i.id)
      AND EXISTS(SELECT 1 FROM occurrence o WHERE o.item_id=i.id AND o.available=1)
  ),
  -- Keep original evidence when another copy of the exact bytes is still available.
  live_occurrence AS (
    SELECT o.id,o.item_id,o.saved,o.available,o.current
    FROM occurrence o JOIN live_content i ON i.id=o.item_id
  ),
  live_observation AS (
    SELECT s.id,s.occurrence_id,s.observed_id,s.account_id,s.listing,s.post,s.member,s.reason,s.state
    FROM observation s JOIN live_occurrence o ON o.id=s.occurrence_id
  ),
  live_mapping AS (
    SELECT m.*, ${safePage("a.site", "m.url")} AS source_page
    FROM mapped_post m JOIN account a ON a.id=m.observed_id
    WHERE EXISTS (
      SELECT 1 FROM live_observation s WHERE s.observed_id=m.observed_id AND s.listing=m.listing AND s.post=m.post
    )
  ),
  live_member AS (
    SELECT m.* FROM social_member m JOIN live_occurrence o ON o.id=m.occurrence_id
  ),
  live_post AS (
    SELECT p.id, p.author_id, ${safePage("p.site", "p.page")} AS source_page
    FROM social_post p JOIN (SELECT DISTINCT post_id FROM live_member) m ON m.post_id=p.id
  ),
  live_source AS (
    SELECT s.* FROM social_source s JOIN live_member m ON m.id=s.member_id
  ),
  live_tag AS (
    SELECT t.*, a.account_id AS bound_id, a.native AS actor_native FROM social_tag t JOIN live_post p ON p.id=t.post_id
    JOIN social_actor a ON a.id=t.actor_id
    WHERE t.member_id IS NULL OR EXISTS (
      SELECT 1 FROM live_member m WHERE m.id=t.member_id AND m.post_id=t.post_id
    )
  ),
  live_comment AS (
    SELECT c.id,c.author_id,c.run_id FROM social_comment c JOIN live_post p ON p.id=c.post_id
  ),
  live_comment_state AS (
    SELECT s.* FROM social_comment_state s JOIN live_post p ON p.id=s.post_id
  ),
  live_follow AS (
    SELECT f.*, r.account_id, r.listing
    FROM social_follow f JOIN social_run r ON r.id=f.run_id
    WHERE r.account_id IS NOT NULL AND r.listing IN ('followers','following')
  ),
  evidence_run(id) AS (
    SELECT run_id FROM live_source
    UNION SELECT run_id FROM live_tag
    UNION SELECT run_id FROM live_comment
    UNION SELECT run_id FROM live_comment_state
    UNION SELECT run_id FROM live_follow
  ),
  live_run AS (
    SELECT r.*, ${safePage("r.site", "r.url")} AS source_page
    FROM social_run r LEFT JOIN evidence_run e ON e.id=r.id
    WHERE e.id IS NOT NULL OR (r.tool<>'download' AND r.status NOT IN ('queued','running'))
  ),
  actor_id(id) AS (
    SELECT author_id FROM live_post
    UNION SELECT actor_id FROM live_tag
    UNION SELECT author_id FROM live_comment
    UNION SELECT actor_id FROM live_follow
  ),
  live_actor AS (
    SELECT a.* FROM social_actor a JOIN actor_id used ON used.id=a.id
  ),
  live_correction_member AS (
    SELECT c.* FROM correction_member c JOIN live_observation o ON o.id=c.observation_id
  ),
  account_seed(id) AS (
    SELECT account_id FROM claim
    UNION SELECT observed_id FROM live_observation
    UNION SELECT account_id FROM live_observation
    UNION SELECT account_id FROM live_run
    UNION SELECT account_id FROM live_actor
    UNION SELECT source_id FROM correction
    UNION SELECT target_id FROM correction
    UNION SELECT before_id FROM live_correction_member
  ),
  account_id(id) AS (
    SELECT id FROM account_seed WHERE id IS NOT NULL
    UNION
    SELECT a.canonical FROM account a JOIN account_id used ON used.id=a.id WHERE a.canonical IS NOT NULL
  ),
  live_account AS (
    SELECT a.*, ${safePage("a.site", "a.url")} AS source_page
    FROM account a JOIN account_id used ON used.id=a.id
  ),
  source_page(id) AS (
    SELECT source_page FROM live_account
    UNION SELECT source_page FROM live_run
    UNION SELECT source_page FROM live_post
    UNION SELECT source_page FROM live_mapping
  ),
  nodes(node) AS (
    SELECT json_object('id',${identity("party", "p.id")},
      'type',CASE p.kind WHEN 'person' THEN 'foaf:Person' WHEN 'organization' THEN 'foaf:Organization'
        WHEN 'collective' THEN 'foaf:Group' END,
      'name',p.name,'accounts',json((SELECT json_group_array(${identity("account", "c.account_id")})
        FROM claim c WHERE c.party_id=p.id)))
    FROM party p
    UNION ALL
    SELECT json_object('id',${identity("account", "a.id")},'type','foaf:OnlineAccount',
      'site',a.site,'handle',a.handle,'standing',a.standing,'page',a.source_page,'canonicalAccount',${identity("account", "a.canonical")})
    FROM live_account a
    UNION ALL
    SELECT json_object('id',${identity("actor", "a.id")},'type','foaf:OnlineAccount',
      'site',a.site,'handle',a.handle,'nativeId',a.native,'boundAccount',${identity("account", "a.account_id")})
    FROM live_actor a
    UNION ALL
    SELECT json_object('id',id,'type','foaf:Document') FROM source_page WHERE id IS NOT NULL
    UNION ALL
    SELECT json_object('id',${identity("content", "i.id")},'type',json_array('prov:Entity',
        CASE i.kind WHEN 'image' THEN 'foaf:Image' WHEN 'video' THEN 'schema:VideoObject'
          WHEN 'audio' THEN 'schema:AudioObject' END),
      'mediaKind',i.kind,'sha256',i.sha)
    FROM live_content i
    UNION ALL
    SELECT json_object('id',${identity("occurrence", "o.id")},'type',json_array('vb:SavedOccurrence','prov:Entity'),
      'content',${identity("content", "o.item_id")},'savedAt',${time("o.saved")},
      'available',${bool("o.available=1")},'current',${bool("o.current=1")})
    FROM live_occurrence o
    UNION ALL
    SELECT json_object('id',${identity("mapping", "m.id")},'type',json_array('vb:SourceListingEntry','prov:Entity'),
      'page',m.source_page,'observedAccount',${identity("account", "m.observed_id")},
      'listing',${token("m.listing")},'postKey',${token("m.post")},'expected',m.expected,
      'authorHandle',${token("m.author")},'publishedAt',${time("m.published")})
    FROM live_mapping m
    UNION ALL
    SELECT json_object('id',${identity("observation", "s.id")},'type',json_array('vb:SourceObservation','prov:Entity'),
      'occurrence',${identity("occurrence", "s.occurrence_id")},'observedAccount',${identity("account", "s.observed_id")},
      'resolvedAccount',${identity("account", "s.account_id")},'mapping',${identity("mapping", "m.id")},
      'listing',${token("s.listing")},'postKey',${token("s.post")},'memberKey',${token("s.member")},
      'reason',${token("s.reason")},'state',s.state)
    FROM live_observation s LEFT JOIN live_mapping m ON m.observed_id=s.observed_id AND m.listing=s.listing AND m.post=s.post
    UNION ALL
    SELECT json_object('id',${identity("run", "r.id")},'type',json_array('vb:CollectionRun','prov:Activity'),
      'selectedAccount',${identity("account", "r.account_id")},'site',r.site,'handle',r.handle,'page',r.source_page,
      'listing',r.listing,'tool',${token("r.tool")},'toolVersion',${token("r.version")},'startedAt',${time("r.started")},
      'finishedAt',${time("r.finished")},'count',r.count,'status',r.status,'reason',${token("r.reason")})
    FROM live_run r
    UNION ALL
    SELECT json_object('id',${identity("post", "p.id")},'type',json_array('vb:SourcePost','prov:Entity'),
      'site',p.site,'postKey',p.post,'nativeId',p.native,'page',l.source_page,
      'publisher',${identity("actor", "p.author_id")},'caption',p.caption,
      'hashtags',json((SELECT json_group_array(h.value) FROM json_each(p.hashtags) h
        WHERE json_type(p.hashtags)='array' AND h.type='text')),
      'publishedAt',${time("p.published")},'expected',p.expected,'commentCount',p.comment_count)
    FROM live_post l JOIN social_post p ON p.id=l.id
    UNION ALL
    SELECT json_object('id',${identity("member", "m.id")},'type',json_array('vb:PostMember','prov:Entity'),
      'post',${identity("post", "m.post_id")},'occurrence',${identity("occurrence", "m.occurrence_id")},
      'derivedFrom',${identity("post", "m.post_id")},'memberKey',m.member,'ordinal',m.ordinal,'embedding',${token("m.embedding")})
    FROM live_member m
    UNION ALL
    SELECT json_object('id',${identity("source", "s.run_id", "s.member_id")},
      'type',json_array('vb:MemberSource','prov:Entity'),'member',${identity("member", "s.member_id")},
      'generatedBy',${identity("run", "s.run_id")},'observedAt',${time("s.observed")})
    FROM live_source s
    UNION ALL
    SELECT json_object('id',${identity("tag", "t.id")},
      'type',json_array(CASE t.scope WHEN 'coauthor' THEN 'vb:CoauthorObservation' ELSE 'vb:TagObservation' END,'prov:Entity'),
      'post',${identity("post", "t.post_id")},'member',${identity("member", "t.member_id")},
      'actor',${identity("actor", "t.actor_id")},'generatedBy',${identity("run", "t.run_id")},
      'recordedSuperseded',${bool("t.superseded=1")},
      'scope',t.scope,'superseded',${bool(`t.superseded=1 OR t.scope IN ('post','listing') AND EXISTS (
        SELECT 1 FROM live_tag specific WHERE specific.post_id=t.post_id AND specific.scope='file'
          AND (specific.actor_id=t.actor_id OR (specific.bound_id=t.bound_id
            AND (specific.actor_native IS NULL OR t.actor_native IS NULL OR specific.actor_native=t.actor_native)))
      )`)},'observedAt',${time("t.observed")})
    FROM live_tag t
    UNION ALL
    SELECT json_object('id',${identity("comment", "c.id")},'type',json_array('schema:Comment','prov:Entity'),
      'post',${identity("post", "c.post_id")},'nativeId',c.native,'parentNativeId',c.parent,
      'replyTo',${identity("comment", "parent.id")},'text',c.text,
      'author',${identity("actor", "c.author_id")},'generatedBy',${identity("run", "c.run_id")},
      'publishedAt',${time("c.published")},'observedAt',${time("c.observed")})
    FROM live_comment l JOIN social_comment c ON c.id=l.id
    LEFT JOIN social_comment parent ON parent.post_id=c.post_id AND parent.native=c.parent
    UNION ALL
    SELECT json_object('id',${identity("comment-state", "s.post_id", "s.run_id")},
      'type',json_array('vb:CommentCollection','prov:Entity'),'post',${identity("post", "s.post_id")},
      'generatedBy',${identity("run", "s.run_id")},'status',s.status,'reason',${token("s.reason")},'count',s.count)
    FROM live_comment_state s
    UNION ALL
    SELECT json_object('id',${identity("follow", "f.id")},'type',json_array('vb:FollowObservation','prov:Entity'),
      'actor',${identity("actor", "f.actor_id")},'generatedBy',${identity("run", "f.run_id")},
      'follower',CASE f.listing WHEN 'followers' THEN ${identity("actor", "f.actor_id")}
        ELSE ${identity("account", "f.account_id")} END,
      'followed',CASE f.listing WHEN 'followers' THEN ${identity("account", "f.account_id")}
        ELSE ${identity("actor", "f.actor_id")} END,
      'observedAt',${time("f.observed")})
    FROM live_follow f
    UNION ALL
    SELECT json_object('id',${identity("review", "a.party_id", "a.item_id")},
      'type',json_array('vb:AppearanceReview','prov:Entity'),'party',${identity("party", "a.party_id")},
      'content',${identity("content", "a.item_id")},'verdict',a.verdict,'attributedTo','${operator}')
    FROM appearance a JOIN live_content i ON i.id=a.item_id
    UNION ALL
    SELECT json_object('id',${identity("reference", "r.party_id", "r.item_id")},
      'type',json_array('vb:PartyReference','prov:Entity'),'party',${identity("party", "r.party_id")},
      'content',${identity("content", "r.item_id")},'cover',${bool("r.cover=1")},'attributedTo','${operator}')
    FROM reference r JOIN live_content i ON i.id=r.item_id
    UNION ALL
    SELECT json_object('id',${identity("exclusion", "e.party_id", "e.item_id")},
      'type',json_array('vb:PartyExclusion','prov:Entity'),'party',${identity("party", "e.party_id")},
      'content',${identity("content", "e.item_id")},'attributedTo','${operator}')
    FROM exclusion e JOIN live_content i ON i.id=e.item_id
    UNION ALL
    SELECT json_object('id',${identity("correction", "c.id")},'type',json_array('vb:SourceCorrection','prov:Activity'),
      'party',${identity("party", "c.party_id")},'action',c.action,'revision',c.revision,
      'sourceAccount',${identity("account", "c.source_id")},'targetAccount',${identity("account", "c.target_id")},
      'previousOwner',${identity("party", "c.old_owner")},'newOwner',${identity("party", "c.new_owner")},
      'associatedWith','${operator}')
    FROM correction c
    UNION ALL
    SELECT json_object('id',${identity("correction-member", "m.correction_id", "m.observation_id")},
      'type',json_array('vb:CorrectedObservation','prov:Entity'),'correction',${identity("correction", "m.correction_id")},
      'observation',${identity("observation", "m.observation_id")},
      'previousAccount',${identity("account", "m.before_id")},'version',m.version)
    FROM live_correction_member m
    UNION ALL
    SELECT json_object('id',${identity("assertion", "s.id")},'type',json_array('rdf:Statement','prov:Entity'),
      'subject',${identity("party", "s.subject_id")},'predicate','vb:'||s.predicate,
      'object',${identity("party", "s.object_id")},'observedAt',${time("s.observed")},'attributedTo','${operator}')
    FROM social_assertion s
    UNION ALL
    SELECT json_object('id','${operator}','type','prov:Agent')
    WHERE EXISTS(SELECT 1 FROM appearance a JOIN live_content i ON i.id=a.item_id)
      OR EXISTS(SELECT 1 FROM reference r JOIN live_content i ON i.id=r.item_id)
      OR EXISTS(SELECT 1 FROM exclusion e JOIN live_content i ON i.id=e.item_id)
      OR EXISTS(SELECT 1 FROM correction) OR EXISTS(SELECT 1 FROM social_assertion)
  )
  SELECT json_patch('{}',node) FROM nodes`,
];
