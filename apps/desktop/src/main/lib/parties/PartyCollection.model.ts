import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as S from "effect/Schema";
import { listingsForSite } from "../../../shared/Parties.model.js";
import { parsePartyPost } from "../../../shared/PartySourceUrls.model.js";
import type { Collection } from "../../../shared/Parties.model.js";

const Name = S.NonEmptyString.check(S.isMaxLength(160), S.isPattern(/^[a-z0-9_.-]+$/i));
const Native = S.NonEmptyString.check(S.isMaxLength(192), S.isPattern(/^[a-z0-9_-]+$/i));
const Count = S.Int.check(S.isGreaterThanOrEqualTo(0));
const Account = S.Struct({ handle: S.NullOr(Name), native: S.NullOr(Native) });
const Accounts = S.Array(Account).check(S.isMaxLength(256));
const Text = S.String.check(S.isMaxLength(65536));
const Site = LiteralKit(["instagram", "facebook", "tiktok", "vsco"]);
const Metadata = S.Struct({
  site: Site,
  page: S.NonEmptyString.check(S.isMaxLength(2048)),
  post: S.NonEmptyString.check(S.isMaxLength(256)),
  nativePost: S.NullOr(Native),
  member: Native,
  ordinal: S.NullOr(Count),
  expected: S.NullOr(Count),
  publishedAt: S.NullOr(Count),
  author: Account,
  caption: Text,
  commentCount: S.NullOr(Count),
  hashtags: S.Array(S.String.check(S.isMaxLength(512))).check(S.isMaxLength(2048)),
  coauthors: Accounts,
  fileTags: Accounts,
  postTags: Accounts,
  embedding: LiteralKit(["exif", "quicktime", "xmp", "sidecar", "failed"]),
}).check(
  S.makeFilter((record) => {
    const parsed = parsePartyPost(record.page);
    return parsed !== null && parsed.site === record.site && parsed.post === record.post && parsed.url === record.page;
  })
);
const Summary = { status: LiteralKit(["observed", "partial", "unavailable"]), reason: S.NullOr(Name) };
const parseMetadata = S.decodeUnknownOption(S.fromJsonString(Metadata));
/**
 * Private postprocessor data. Page identifiers must round-trip through the same parser used by the library.
 *
 * **Example** (Ignore malformed optional evidence)
 * ```ts
 * import { readPost } from "./PartyCollection.model.js"
 * export const missing = readPost("{}")
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const readPost = (value: string) => parseMetadata(value);
/**
 * A stable publication with separate file and post evidence.
 * @category models
 * @since 0.0.0
 */
export type SocialMetadata = typeof Metadata.Type;
/**
 * A closed set of events from a single explicitly selected source.
 *
 * **Example** (Decode a directional list member)
 * ```ts
 * import { SocialEvent } from "./PartyCollection.model.js"
 * import * as S from "effect/Schema"
 * export const seen = S.is(SocialEvent)({type:"follow", account:{handle:"quartz_demo",native:"24"}})
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SocialEvent = S.Union([
  S.Struct({
    type: S.Literal("member"),
    metadata: Metadata,
    path: S.NonEmptyString.check(S.isMaxLength(4096)),
    stamp: S.NonEmptyString.check(S.isMaxLength(256)),
    sha256: S.String.check(S.isPattern(/^[a-f0-9]{64}$/)),
    bytes: Count,
    savedAt: Count,
  }),
  S.Struct({ type: S.Literal("follow"), account: Account }),
  S.Struct({
    type: S.Literal("comment"),
    post: Native,
    id: Native,
    parent: S.NullOr(Native),
    author: Account,
    text: Text,
    publishedAt: S.NullOr(Count),
  }),
  S.Struct({ type: S.Literal("comments"), post: Native, ...Summary, count: Count }),
  S.Struct({ type: S.Literal("end"), ...Summary, count: S.optionalKey(Count) }),
]);
/**
 * One validated event. The reader cannot select or change the receiving account.
 * @category models
 * @since 0.0.0
 */
export type SocialEvent = typeof SocialEvent.Type;
/**
 * Trusted input resolved by main from an existing account and an operator selection.
 * @category models
 * @since 0.0.0
 */
export interface CollectionJob
  extends Pick<Collection, "id" | "site" | "handle" | "listing" | "accountId" | "startedAt"> {
  readonly posts: readonly string[];
  readonly url: string;
}
/**
 * Categories offered by the four readers. An unknown site cannot enqueue collection work.
 *
 * **Example** (Check a selected listing)
 * ```ts
 * import { permitsListing } from "./PartyCollection.model.js"
 * export const allowed = permitsListing({ site: "instagram", listing: "tagged" })
 * ```
 * @category guards
 * @since 0.0.0
 */
export const permitsListing = ({ site, listing }: { readonly site: string; readonly listing: string }) =>
  A.some(listingsForSite(site), (value) => value === listing);
