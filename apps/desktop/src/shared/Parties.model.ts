import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import { CurationRequest, PreviewRequest } from "./PartyCuration.model.js";
import { FolderChange } from "./PartyFolders.model.js";
import { Maintenance, MaintenanceOutcome } from "./PartyMaintenance.model.js";
import { MapQueueChange } from "./PartyMapQueue.model.js";

const $I = $DesktopId.create("shared/Parties.model");
const Count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("Count", { description: "A nonnegative item count, timestamp or revision." })
);
const Id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("Id", { description: "A bounded identifier for a local record or an opaque session token." })
);
const Locator = S.String.check(S.isMaxLength(2048)).pipe(
  $I.annoteSchema("Locator", { description: "An account URL supplied for validation before linking." })
);
const Search = S.String.check(S.isMaxLength(256)).pipe(
  $I.annoteSchema("Search", { description: "A bounded label or search string for the party directory." })
);
const ActionToken = S.Struct({ token: Id }).pipe(
  $I.annoteSchema("ActionToken", { description: "A single preview token scoped to the requesting document." })
);
const paging = {
  cursor: S.optionalKey(Id),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
};
const optionalParty = { partyId: S.optionalKey(Id) };
const party = { partyId: Id };
const entity = { ...party, itemId: Id };
const version = { ...entity, version: Count };
const kinds = LiteralKit(["image", "video", "audio"]).pipe(
  $I.annoteSchema("kinds", { description: "The media types available in a local library." })
);
const batchPhase = LiteralKit(["running", "paused", "complete", "cancelled"]).pipe(
  $I.annoteSchema("batchPhase", { description: "Whether a download batch runs, is paused or has ended." })
);
const verdicts = LiteralKit(["appears", "absent", "unjudged"]).pipe(
  $I.annoteSchema("verdicts", {
    description: "An appearance judgment, with unjudged denoting a cleared or missing answer.",
  })
);

/**
 * Bounded JPEG snapshot stored with a party and rendered by directory cards.
 *
 * **Example** (Validate a stored JPEG before display)
 *
 * ```ts
 * import { Portrait } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isPortrait = S.is(Portrait)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Portrait = S.String.check(
  S.isMaxLength(48 * 1024),
  S.isPattern(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
).pipe($I.annoteSchema("Portrait", { description: "A normalized party profile picture." }));

/**
 * Normalized JPEG snapshot accepted by {@link Portrait}.
 *
 * @category models
 * @since 0.0.0
 */
export type Portrait = typeof Portrait.Type;

/**
 * Closed choice used when creating a directory entry.
 *
 * **Example** (Validate the kind selected on the create form)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyKind } from "./Parties.model.js"
 *
 * export const draft = Effect.gen(function* () {
 *   const kind = yield* S.decodeEffect(PartyKind)("organization")
 *   return { name: "Quartz Demo Studio", kind, requestId: "create-17" }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartyKind = LiteralKit(["person", "organization", "collective"]).pipe(
  $I.annoteSchema("PartyKind", { description: "The kind selected by the operator when creating a party." })
);
/**
 * Kind carried by a decoded create request or directory entry. See {@link PartyKind} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyKind = typeof PartyKind.Type;
/**
 * Minimal identity suitable for naming a party in the directory or a claim conflict.
 *
 * **Example** (Render a claim holder)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyLabel } from "./Parties.model.js"
 *
 * export const claimNotice = Effect.gen(function* () {
 *   const holder = yield* S.decodeEffect(PartyLabel)({ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization" })
 *   return "Already linked to " + holder.name
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartyLabel = S.Struct({ id: Id, name: Search, kind: PartyKind }).pipe(
  $I.annoteSchema("PartyLabel", {
    description: "The minimal identity needed to name a party or disclose the holder of an account.",
  })
);
/**
 * Identity fields available when rendering a party or account holder. See {@link PartyLabel} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyLabel = typeof PartyLabel.Type;
/**
 * Stable failure codes a view can use to choose a recovery action. A stale preview requires a fresh preview before attempting the mutation again.
 *
 * **Example** (Select recovery after an expired preview)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { FailureCode } from "./Parties.model.js"
 *
 * export const reopenPreview = Effect.gen(function* () {
 *   const code = yield* S.decodeEffect(FailureCode)("stalePreview")
 *   return code === "stalePreview"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FailureCode = LiteralKit([
  "invalid",
  "claimed",
  "stalePreview",
  "staleCursor",
  "conflict",
  "changed",
  "missing",
  "pending",
  "partial",
  "unavailable",
  "cleanup",
  "newer",
  "recovery",
  "oversize",
  "cancelled",
  "folder",
]).pipe(
  $I.annoteSchema("FailureCode", {
    description: "Recoverable conditions that a Parties view can handle without exposing database details.",
  })
);
/**
 * Code used by the renderer to handle a decoded Parties failure. See {@link FailureCode} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type FailureCode = typeof FailureCode.Type;

/**
 * Recoverable library failure with a safe code and an optional label for the existing claim holder.
 *
 * **Example** (Carry the current holder through a claim conflict)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyFailure } from "./Parties.model.js"
 *
 * export const holderName = Effect.gen(function* () {
 *   const failure = PartyFailure.make({
 *     code: "claimed",
 *     holder: { id: "party-quartz", name: "Quartz Demo Studio", kind: "organization" },
 *   })
 *   const payload = yield* S.encodeEffect(PartyFailure)(failure)
 *   const conflict = yield* S.decodeEffect(PartyFailure)(payload)
 *   return conflict.holder?.name
 * })
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class PartyFailure extends S.TaggedError<PartyFailure, { readonly brand: unique symbol }>()(
  "PartyFailure",
  { code: FailureCode, holder: S.optionalKey(PartyLabel) },
  $I.annoteError("PartyFailure", {
    description: "A recoverable library failure with no private file or database details.",
  })
) {}

/**
 * Directory card data with local account and item counts. A null cover calls for the directory placeholder.
 *
 * **Example** (Render a directory card without a cover)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Summary } from "./Parties.model.js"
 *
 * export const card = Effect.gen(function* () {
 *   const summary = yield* S.decodeEffect(Summary)({
 *     id: "party-quartz", name: "Quartz Demo Studio", kind: "organization",
 *     accounts: 1,
 *     items: 3,
 *     cover: null,
 *     confirmed: 1,
 *   })
 *   return { title: summary.name, count: summary.items, showPlaceholder: summary.cover === null }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Summary = S.Struct({
  ...PartyLabel.fields,
  accounts: Count,
  items: Count,
  cover: S.NullOr(S.String),
  portrait: Portrait.pipe(S.NullOr, S.optionalKey),
  confirmed: Count,
}).pipe(
  $I.annoteSchema("Summary", { description: "A directory entry with library counts and an optional cover path." })
);
/**
 * Decoded directory row for a card or search result. See {@link Summary} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Summary = typeof Summary.Type;
/**
 * Scan and recovery state at a committed library revision. A partial scan has incomplete coverage.
 *
 * **Example** (Show progress while a local scan runs)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Status } from "./Parties.model.js"
 *
 * export const progress = Effect.gen(function* () {
 *   const status = yield* S.decodeEffect(Status)({
 *     revision: 8,
 *     folders: 1,
 *     scanning: true,
 *     partial: true,
 *     pending: 2,
 *     verified: 6,
 *     withheld: false,
 *     cleanup: false,
 *     lastRefresh: 1_700_000_000_000,
 *     backup: true,
 *   })
 *   return status.scanning ? `${status.pending} items pending` : "Scan idle"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Status = S.Struct({
  revision: Count,
  /** Rises when a download folder changes while the app runs. The revision does not, because no media changed. */
  folders: Count,
  scanning: S.Boolean,
  partial: S.Boolean,
  pending: Count,
  verified: Count,
  withheld: S.Boolean,
  cleanup: S.Boolean,
  lastRefresh: S.NullOr(Count),
  backup: S.Boolean,
  maintenance: S.optionalKey(Maintenance),
  recentMaintenance: MaintenanceOutcome.pipe(S.Array, S.optionalKey),
  error: S.optionalKey(FailureCode),
}).pipe(
  $I.annoteSchema("Status", {
    description: "Local scan progress, coverage and recovery state at a committed revision.",
  })
);
/**
 * Decoded scan, coverage and recovery indicators for a committed revision. See {@link Status} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Status = typeof Status.Type;
/**
 * Account lookup row with a claim state and optional local account ID and holder. Unclaimed accounts have a null owner.
 *
 * **Example** (Render an unclaimed account match)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Profile } from "./Parties.model.js"
 *
 * export const canOfferLink = Effect.gen(function* () {
 *   const match = yield* S.decodeEffect(Profile)({
 *     site: "x",
 *     account: "quartz_demo",
 *     url: "https://x.com/quartz_demo",
 *     accountId: "acct-41",
 *     owner: null,
 *     standing: "live",
 *     state: "unclaimed",
 *     files: 3,
 *     posts: 2,
 *   })
 *   return match.state === "unclaimed"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Profile = S.Struct({
  standing: LiteralKit(["live", "historical"]),
  site: S.String,
  account: S.String,
  url: S.String,
  accountId: S.NullOr(Id),
  owner: S.NullOr(PartyLabel),
  state: LiteralKit(["unclaimed", "claimed", "ambiguous", "invalid", "duplicate"]),
  files: Count,
  posts: Count,
}).pipe(
  $I.annoteSchema("Profile", {
    description: "An account locator and its current claim, including ambiguous and duplicate inputs.",
  })
);
/**
 * Decoded account match shown during lookup or ownership review. See {@link Profile} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Profile = typeof Profile.Type;
/**
 * Selected directory entry with counts for its library views. The nullable undo ID identifies an available account correction to reverse.
 *
 * **Example** (Render the selected party's review badges)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Party } from "./Parties.model.js"
 *
 * export const badges = Effect.gen(function* () {
 *   const selected = yield* S.decodeEffect(Party)({
 *     ...{ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization", accounts: 1, items: 3, cover: null, confirmed: 1 },
 *     mapped: 2,
 *     uncertain: 1,
 *     excluded: 0,
 *     unavailable: 0,
 *     references: 1,
 *     undoId: null,
 *   })
 *   return { mappedPosts: selected.mapped, sourcesToReview: selected.uncertain }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Party = S.Struct({
  ...Summary.fields,
  mapped: Count,
  uncertain: Count,
  excluded: Count,
  unavailable: Count,
  references: Count,
  undoId: S.NullOr(Id),
}).pipe(
  $I.annoteSchema("Party", {
    description: "The selected party and its view counts, with the latest available account correction.",
  })
);
/**
 * Decoded selected-party view with library counts and the available undo handle. See {@link Party} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Party = typeof Party.Type;
/**
 * Proposed account or identity change to preview. Supply the fields for the requested action, such as URLs for linking or an account for a transfer to the named party. Only a join takes a target party.
 *
 * **Example** (Prepare an account link for preview)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { AccountDraft } from "./Parties.model.js"
 *
 * export const previewPayload = Effect.gen(function* () {
 *   const draft = yield* S.decodeEffect(AccountDraft)({
 *     partyId: "party-quartz",
 *     action: "link",
 *     urls: ["https://x.com/quartz_demo"],
 *   })
 *   return yield* S.encodeEffect(AccountDraft)(draft)
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AccountDraft = S.Struct({
  ...party,
  action: LiteralKit(["link", "unlink", "transfer", "join", "split", "retire", "restore", "undo"]),
  footprints: S.optionalKey(
    S.Array(S.Struct({ site: Locator, handle: Locator })).check(S.isMinLength(1), S.isMaxLength(100))
  ),
  urls: S.optionalKey(S.Array(Locator).check(S.isMaxLength(100))),
  accountId: S.optionalKey(Id),
  targetId: S.optionalKey(Id),
  undoId: S.optionalKey(Id),
  observationIds: S.optionalKey(S.Array(Id).check(S.isMaxLength(100))),
})
  .check(
    S.makeFilter(
      (draft) =>
        draft.footprints === undefined ||
        (draft.action === "link" && draft.urls === undefined && draft.accountId === undefined)
    )
  )
  .pipe(
    $I.annoteSchema("AccountDraft", {
      description: "A proposed ownership or identity change that needs an impact preview.",
    })
  );
/**
 * Decoded proposal sent to the account impact preview. See {@link AccountDraft} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type AccountDraft = typeof AccountDraft.Type;
/**
 * Impact of an account change, including which items would enter, leave or stay in the library. A null token means there is no change to apply from this preview.
 *
 * **Example** (Prepare confirmation from a link preview)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { AccountPreview } from "./Parties.model.js"
 *
 * export const confirmation = Effect.gen(function* () {
 *   const preview = yield* S.decodeEffect(AccountPreview)({
 *     token: "preview-4",
 *     revision: 4,
 *     rows: [{
 *       site: "x",
 *       account: "quartz_demo",
 *       url: "https://x.com/quartz_demo",
 *       accountId: "acct-41",
 *       owner: null,
 *       standing: "live",
 *       state: "unclaimed",
 *       files: 3,
 *       posts: 2,
 *     }],
 *     files: 3,
 *     posts: 2,
 *     uncertain: 0,
 *     changes: 1,
 *     gained: 3,
 *     existing: 0,
 *     lost: 0,
 *     retainedByAccount: 0,
 *     retainedByAppearance: 0,
 *   })
 *   return preview.token === null ? null : {
 *     label: "Link account and add " + preview.gained + " items",
 *     payload: { token: preview.token },
 *   }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AccountPreview = S.Struct({
  revision: Count,
  token: S.NullOr(Id),
  rows: S.Array(Profile).check(S.isMaxLength(100)),
  files: Count,
  posts: Count,
  uncertain: Count,
  changes: Count,
  gained: Count,
  existing: Count,
  lost: Count,
  retainedByAccount: Count,
  retainedByAppearance: Count,
}).pipe(
  $I.annoteSchema("AccountPreview", {
    description: "The affected accounts and media counts at the revision used for this preview.",
  })
);
/**
 * Decoded impact and confirmation token returned before an account change. See {@link AccountPreview} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type AccountPreview = typeof AccountPreview.Type;
/**
 * Display identity for the account and listing through which a local item or mapped post was found.
 *
 * **Example** (Name the listing that supplied a file)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Origin } from "./Parties.model.js"
 *
 * export const attribution = Effect.gen(function* () {
 *   const source = yield* S.decodeEffect(Origin)({ site: "x", account: "quartz_demo", listing: "media" })
 *   return source.site + "/" + source.account + " · " + source.listing
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Origin = S.Struct({ site: S.String, account: S.String, listing: S.String }).pipe(
  $I.annoteSchema("Origin", {
    description: "An account and listing through which a file or mapped post was discovered.",
  })
);
/**
 * Decoded listing identity used for source attribution. See {@link Origin} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Origin = typeof Origin.Type;
/**
 * One local media item in the selected party's view. The tile carries up to three origin summaries and a separate source count.
 *
 * **Example** (Render a reviewed image with linked provenance)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Tile } from "./Parties.model.js"
 *
 * export const card = Effect.gen(function* () {
 *   const tile = yield* S.decodeEffect(Tile)({
 *     id: "item-17",
 *     version: 3,
 *     kind: "image",
 *     path: "/library/demo/quartz-17.jpg",
 *     savedAt: 1_700_000_000_000,
 *     verified: true,
 *     verdict: "appears",
 *     excluded: false,
 *     reference: false,
 *     cover: false,
 *     sources: [{ site: "x", account: "quartz_demo", listing: "media" }],
 *     sourceCount: 1,
 *     copies: 1,
 *   })
 *   return { image: tile.path, confirmed: tile.verdict === "appears", sources: tile.sources }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Tile = S.Struct({
  id: Id,
  version: Count,
  kind: kinds,
  path: S.String,
  savedAt: Count,
  verified: S.Boolean,
  verdict: verdicts,
  excluded: S.Boolean,
  reference: S.Boolean,
  cover: S.Boolean,
  linked: S.optionalKey(S.Boolean),
  sources: S.Array(Origin).check(S.isMaxLength(3)),
  sourceCount: Count,
  copies: Count,
}).pipe(
  $I.annoteSchema("Tile", {
    description: "A local media item with a short source list and the selected party’s review state.",
  })
);
/**
 * Decoded gallery item and its review state for the selected party. See {@link Tile} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Tile = typeof Tile.Type;
/**
 * Mapped publication with the original listing context and local coverage. Expected count and author can be unknown.
 *
 * **Example** (Show partial local coverage for a mapped post)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Post } from "./Parties.model.js"
 *
 * export const coverageLabel = Effect.gen(function* () {
 *   const post = yield* S.decodeEffect(Post)({
 *     id: "mapped-17",
 *     site: "x", account: "quartz_demo", listing: "media",
 *     url: "https://x.com/quartz_demo/status/17",
 *     profileUrl: "https://x.com/quartz_demo",
 *     standing: "live",
 *     post: "17",
 *     author: "quartz_demo",
 *     expected: 3,
 *     saved: 1,
 *     coverage: "partial",
 *   })
 *   return post.expected === null ? "Unknown total" : post.saved + "/" + post.expected + " saved"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Post = S.Struct({
  standing: Profile.fields.standing,
  id: Id,
  ...Origin.fields,
  url: S.String,
  profileUrl: S.String,
  post: S.String,
  author: S.NullOr(S.String),
  expected: S.NullOr(Count),
  saved: Count,
  coverage: LiteralKit(["saved", "partial", "missing", "unknown", "unavailable"]),
}).pipe(
  $I.annoteSchema("Post", {
    description: "A saved mapping entry with local coverage and the original listing context.",
  })
);
/**
 * Decoded mapped publication and its current local coverage. See {@link Post} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Post = typeof Post.Type;
/**
 * A source observation with its attribution state and version. Use the row version when applying a source correction.
 *
 * **Example** (Select an uncertain observation for review)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Association } from "./Parties.model.js"
 *
 * export const selection = Effect.gen(function* () {
 *   const observation = yield* S.decodeEffect(Association)({
 *     id: "obs-17",
 *     site: "x", account: "quartz_demo", listing: "media",
 *     post: "17",
 *     reason: "author-url:task-output",
 *     path: "/library/demo/quartz-17.jpg",
 *     version: 3,
 *     state: "uncertain",
 *     accountId: "acct-41",
 *   })
 *   return { id: observation.id, version: observation.version }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Association = S.Struct({
  id: Id,
  ...Origin.fields,
  post: S.String,
  reason: S.String,
  path: S.String,
  version: Count,
  state: LiteralKit(["supported", "uncertain", "attached", "dismissed"]),
  accountId: Id,
}).pipe(
  $I.annoteSchema("Association", { description: "A source observation with its own decision and concurrency version." })
);
/**
 * Decoded observation displayed and selected in source review. See {@link Association} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Association = typeof Association.Type;
/**
 * A row of an item inspection page. Its section identifies the payload fields for a source, a saved copy or a party relationship.
 *
 * **Example** (Render a saved copy whose file is unavailable)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Detail } from "./Parties.model.js"
 *
 * export const copyLabel = Effect.gen(function* () {
 *   const copy = yield* S.decodeEffect(Detail)({
 *     id: "copy-17",
 *     section: "copies",
 *     path: "/library/demo/quartz-17.jpg",
 *     available: false,
 *   })
 *   return copy.available === true ? copy.path : "File unavailable"
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Detail = S.Struct({
  id: Id,
  section: LiteralKit(["sources", "copies", "parties"]),
  source: S.optionalKey(Association),
  path: S.optionalKey(S.String),
  available: S.optionalKey(S.Boolean),
  party: S.optionalKey(PartyLabel),
  verdict: S.optionalKey(verdicts),
  version: S.optionalKey(Count),
  reference: S.optionalKey(S.Boolean),
  cover: S.optionalKey(S.Boolean),
  excluded: S.optionalKey(S.Boolean),
}).pipe(
  $I.annoteSchema("Detail", { description: "One source, copy or party relationship from a paged item inspection." })
);
/**
 * Decoded item-inspection row with fields for the requested section. See {@link Detail} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Detail = typeof Detail.Type;
/**
 * Resolved local file and any surviving task identity for opening the desktop viewer.
 *
 * **Example** (Open a local image whose original task is gone)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Media } from "./Parties.model.js"
 *
 * export const viewerInput = Effect.gen(function* () {
 *   const media = yield* S.decodeEffect(Media)({
 *     id: "item-17",
 *     version: 3,
 *     kind: "image",
 *     path: "/library/demo/quartz-17.jpg",
 *     savedAt: 1_700_000_000_000,
 *     verified: true,
 *     verdict: "appears",
 *     excluded: false,
 *     reference: false,
 *     cover: false,
 *     sources: [{ site: "x", account: "quartz_demo", listing: "media" }],
 *     sourceCount: 1,
 *     copies: 1,
 *     taskId: null,
 *   })
 *   return { path: media.path, kind: media.kind, taskId: media.taskId }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Media = S.Struct({ ...Tile.fields, taskId: S.NullOr(S.String) }).pipe(
  $I.annoteSchema("Media", {
    description: "An available file and any surviving task identity for the existing viewer.",
  })
);
/**
 * Decoded viewer input returned by a successful media lookup. See {@link Media} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Media = typeof Media.Type;
/**
 * Committed revision returned after a mutation so the view can refresh its prior snapshot.
 *
 * **Example** (Detect a snapshot that predates a mutation)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Delta } from "./Parties.model.js"
 *
 * export const refreshNeeded = Effect.gen(function* () {
 *   const snapshotRevision = 8
 *   const delta = yield* S.decodeEffect(Delta)({ revision: 9 })
 *   return delta.revision > snapshotRevision
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Delta = S.Struct({ revision: Count }).pipe(
  $I.annoteSchema("Delta", { description: "The committed revision to read after a library mutation." })
);
/**
 * Decoded commit revision used to decide whether to refresh a view. See {@link Delta} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Delta = typeof Delta.Type;
/**
 * Observed source ID and version captured together when choosing a row for a correction.
 *
 * **Example** (Build a versioned selection for bulk source review)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Correction } from "./Parties.model.js"
 *
 * export const reviewDraft = Effect.gen(function* () {
 *   const selection = yield* S.decodeEffect(Correction)({ id: "obs-17", version: 3 })
 *   return { partyId: "party-quartz", action: "attach", rows: [selection] }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Correction = S.Struct({ id: Id, version: Count }).pipe(
  $I.annoteSchema("Correction", { description: "A source row and the version seen when it was selected for review." })
);
/**
 * Decoded optimistic-concurrency selection for a source correction. See {@link Correction} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Correction = typeof Correction.Type;
/**
 * Outcome of a bulk review. Individual row IDs identify applied, skipped and conflicting selections.
 *
 * **Example** (Keep conflicting selections visible after applying a review)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { CorrectionResult } from "./Parties.model.js"
 *
 * export const reviewOutcome = Effect.gen(function* () {
 *   const result = yield* S.decodeEffect(CorrectionResult)({
 *     revision: 9,
 *     changed: ["obs-17"],
 *     skipped: [],
 *     conflicted: ["obs-18"],
 *   })
 *   const retrySelection = result.conflicted
 *   const refreshRevision = result.revision
 *   return { retrySelection, refreshRevision }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CorrectionResult = S.Struct({
  ...Delta.fields,
  changed: S.Array(Id),
  skipped: S.Array(Id),
  conflicted: S.Array(Id),
}).pipe(
  $I.annoteSchema("CorrectionResult", {
    description: "The changed, skipped and conflicting observations from a bulk source review.",
  })
);
/**
 * Decoded bulk correction outcome, including any rows that need review again. See {@link CorrectionResult} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type CorrectionResult = typeof CorrectionResult.Type;
/**
 * Library ignore entry with an opaque handle for clearing it and a short fingerprint for display.
 *
 * **Example** (Build a clear action from an ignore-list row)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { Ignore } from "./Parties.model.js"
 *
 * export const action = Effect.gen(function* () {
 *   const ignore = yield* S.decodeEffect(Ignore)({ id: "ignore-17", prefix: "cafe17ba91ac" })
 *   return { label: "Clear " + ignore.prefix, payload: { id: ignore.id, revision: 9 } }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Ignore = S.Struct({ id: Id, prefix: S.String }).pipe(
  $I.annoteSchema("Ignore", { description: "An opaque handle and short fingerprint for a local ignore entry." })
);
/**
 * Decoded ignore-list row displayed at a library revision. See {@link Ignore} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type Ignore = typeof Ignore.Type;
/**
 * Builds the bounded response schema for a list operation. Use the opaque next cursor with the same view to read another slice.
 *
 * **Example** (Decode a directory page and carry its cursor forward)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { page, Summary, type Page } from "./Parties.model.js"
 *
 * export const nextPage = Effect.gen(function* () {
 *   const directory: Page<Summary> = yield* S.decodeEffect(page(Summary))({
 *     rows: [{ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization", accounts: 1, items: 3, cover: null, confirmed: 1 }],
 *     total: 2,
 *     next: "directory-page-2",
 *     revision: 8,
 *     partial: false,
 *   })
 *   return directory.next === null ? null : { cursor: directory.next, limit: 1 }
 * })
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const page = <A extends S.Top>(row: A) =>
  S.Struct({
    rows: S.Array(row).check(S.isMaxLength(100)),
    total: Count,
    next: S.NullOr(Id),
    revision: Count,
    partial: S.Boolean,
    changed: S.optionalKey(S.Boolean),
  });
/**
 * Decoded page with the total matching rows, the snapshot's revision and coverage, and a nullable continuation cursor. See {@link page} for an example.
 *
 * @category models
 * @since 0.0.0
 */
export type Page<A> = {
  readonly rows: ReadonlyArray<A>;
  readonly total: number;
  readonly next: string | null;
  readonly revision: number;
  readonly partial: boolean;
  /** The library changed since the previous page. Only callers that may continue over a change see it. */
  readonly changed?: boolean;
};
/**
 * Affected relationships and library-wide totals before explicit forgetting. The confirmation token belongs to this preview.
 *
 * **Example** (Summarize what forgetting a local item will remove)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { ForgetPreview } from "./Parties.model.js"
 *
 * export const confirmation = Effect.gen(function* () {
 *   const preview = yield* S.decodeEffect(ForgetPreview)({
 *     rows: [{
 *       id: "copy-17",
 *       section: "copies",
 *       path: "/library/demo/quartz-17.jpg",
 *       available: true,
 *     }],
 *     total: 1,
 *     next: null,
 *     revision: 8,
 *     partial: false,
 *     token: "forget-preview-17",
 *     copies: 1,
 *     sources: 1,
 *     parties: 1,
 *     judgments: 1,
 *     references: 0,
 *   })
 *   const impact = { localCopies: preview.copies, judgments: preview.judgments }
 *   const confirm = { token: preview.token }
 *   return { impact, confirm }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ForgetPreview = S.Struct({
  ...page(Detail).fields,
  token: Id,
  copies: Count,
  sources: Count,
  parties: Count,
  judgments: Count,
  references: Count,
}).pipe(
  $I.annoteSchema("ForgetPreview", {
    description: "A page of affected relationships and library-wide totals for explicit forgetting.",
  })
);
/**
 * Decoded page and counts shown before confirming a forget operation. See {@link ForgetPreview} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type ForgetPreview = typeof ForgetPreview.Type;
/**
 * Request filters for one party's local media. Omitting the cursor starts a fresh view with the selected filters.
 *
 * **Example** (Prepare the first page of confirmed images)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { LibraryQuery } from "./Parties.model.js"
 *
 * export const payload = Effect.gen(function* () {
 *   const query = yield* S.decodeEffect(LibraryQuery)({
 *     partyId: "party-quartz",
 *     accountId: "acct-41",
 *     kind: "image",
 *     confirmed: true,
 *     limit: 24,
 *   })
 *   return yield* S.encodeEffect(LibraryQuery)(query)
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LibraryQuery = S.Struct({
  ...party,
  ...paging,
  search: S.optionalKey(Search),
  accountId: S.optionalKey(Id),
  confirmed: S.optionalKey(S.Boolean),
  hideAbsent: S.optionalKey(S.Boolean),
  kind: S.optionalKey(kinds),
  references: S.optionalKey(S.Boolean),
  verdict: S.optionalKey(verdicts),
}).pipe(
  $I.annoteSchema("LibraryQuery", {
    description: "Account, media and appearance filters for the selected party’s local files.",
  })
);
/**
 * Decoded request filters shared by the library and appearance views. See {@link LibraryQuery} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type LibraryQuery = typeof LibraryQuery.Type;

const collectionListings = LiteralKit([
  "highlights",
  "posts",
  "tagged",
  "gallery",
  "photos",
  "albums",
  "reels",
  "comments",
  "followers",
  "following",
]).pipe($I.annoteSchema("collectionListings", { description: "Listings selected for an explicit collection." }));

const bySite: Readonly<Record<string, readonly (typeof collectionListings.Type)[]>> = {
  instagram: ["posts", "highlights", "tagged", "comments", "followers", "following"],
  facebook: ["photos", "albums", "reels"],
  vsco: ["gallery"],
  tiktok: ["posts"],
};

/**
 * Listings available for an account, shared by the picker and the desktop queue.
 * Unknown sites have no actions.
 *
 * **Example** (Show only supported galleries)
 * ```ts
 * import { listingsForSite } from "./Parties.model.js"
 * export const listings = listingsForSite("vsco")
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const listingsForSite = (site: string) => (R.has(bySite, site) ? (bySite[site] ?? []) : []);

/**
 * Progress for one explicitly selected listing, independent of download history.
 *
 * **Example** (Recognize a partial collection)
 * ```ts
 * import { Collection } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const known = S.is(Collection)({id:"run",accountId:"a",site:"instagram",handle:"quartz_demo",listing:"posts",status:"partial",count:2,startedAt:10,reason:"rate"})
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const Collection = S.Struct({
  id: Id,
  accountId: Id,
  site: Id,
  handle: Id,
  listing: collectionListings,
  status: LiteralKit(["queued", "running", "partial", "observed", "unavailable", "cancelled"]),
  count: Count,
  startedAt: Count,
  reason: S.NullOr(Id),
}).pipe($I.annoteSchema("Collection", { description: "Progress and coverage of one selected listing." }));
/**
 * A single listing in the local collection log.
 * @category models
 * @since 0.0.0
 */
export type Collection = typeof Collection.Type;

/**
 * A source observation for a party or a file. Remote text is always plain text.
 *
 * **Example** (Decode a per-file tag)
 * ```ts
 * import { SocialRecord } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const tag = S.is(SocialRecord)({id:"tag",site:"instagram",account:"quartz_demo",kind:"file",text:"",observedAt:20,url:null,parent:null})
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SocialRecord = S.Struct({
  id: Id,
  site: Id,
  account: S.NullOr(Id),
  kind: LiteralKit(["caption", "comment", "file", "post", "coauthor", "followers", "following"]),
  text: S.String,
  observedAt: Count,
  url: S.NullOr(Locator),
  parent: S.NullOr(Id),
}).pipe(
  $I.annoteSchema("SocialRecord", {
    description: "One stored caption, reply, structured association or directional follow.",
  })
);
/**
 * A decoded piece of local social evidence.
 * @category models
 * @since 0.0.0
 */
export type SocialRecord = typeof SocialRecord.Type;

const healthScope = {
  ...optionalParty,
  accountId: S.optionalKey(Id),
  listing: S.optionalKey(Search),
  mappedId: S.optionalKey(Id),
  itemId: S.optionalKey(Id),
};
const source = {
  partyId: S.String,
  party: S.String,
  accountId: S.String,
  account: S.String,
  site: S.String,
  listing: S.String,
};

/**
 * Intersect the supplied library filters, with an empty selection covering all Parties.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthScope } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthScope = S.is(HealthScope)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthScope = S.Struct(healthScope).pipe(
  $I.annoteSchema("HealthScope", {
    description: "Intersect the supplied library filters, with an empty selection covering all Parties.",
  })
);
/**
 * Intersect the supplied library filters, with an empty selection covering all Parties.
 * @category models
 * @since 0.0.0
 */
export type HealthScope = typeof HealthScope.Type;

/**
 * Best available evidence for a mapped post.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthState } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthState = S.is(HealthState)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthState = LiteralKit([
  "present",
  "missing",
  "partial",
  "never",
  "unavailable",
  "unknown",
  "changed",
]).pipe($I.annoteSchema("HealthState", { description: "Best available evidence for a mapped post." }));
/**
 * Best available evidence for a mapped post.
 * @category models
 * @since 0.0.0
 */
export type HealthState = typeof HealthState.Type;

/**
 * Mapped posts grouped by evidence state.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthCounts } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthCounts = S.is(HealthCounts)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthCounts = S.Struct({
  present: Count,
  missing: Count,
  partial: Count,
  never: Count,
  unavailable: Count,
  unknown: Count,
  changed: Count,
}).pipe($I.annoteSchema("HealthCounts", { description: "Mapped posts grouped by evidence state." }));
/**
 * Mapped posts grouped by evidence state.
 * @category models
 * @since 0.0.0
 */
export type HealthCounts = typeof HealthCounts.Type;

/**
 * Progress and scope of the latest filesystem check.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthScan } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthScan = S.is(HealthScan)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthScan = S.Struct({
  phase: LiteralKit(["idle", "running", "paused", "complete", "failed"]),
  checked: Count,
  total: Count,
  updatedAt: Count,
  scope: HealthScope,
}).pipe($I.annoteSchema("HealthScan", { description: "Progress and scope of the latest filesystem check." }));
/**
 * Progress and scope of the latest filesystem check.
 * @category models
 * @since 0.0.0
 */
export type HealthScan = typeof HealthScan.Type;

/**
 * Coverage of a mapped post and its missing members.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthRow } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthRow = S.is(HealthRow)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthRow = S.Struct({
  ...source,
  mappedId: Id,
  post: S.String,
  state: HealthState,
  expected: S.NullOr(Count),
  saved: Count,
  missing: Count,
  members: S.Array(S.Struct({ itemId: Id, name: S.String })),
}).pipe($I.annoteSchema("HealthRow", { description: "Coverage of a mapped post and its missing members." }));
/**
 * Coverage of a mapped post and its missing members.
 * @category models
 * @since 0.0.0
 */
export type HealthRow = typeof HealthRow.Type;

/**
 * Coverage totals, source breakdown and a page of mapped posts.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthReport } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthReport = S.is(HealthReport)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthReport = S.Struct({
  counts: HealthCounts,
  sources: S.Array(S.Struct({ ...source, counts: HealthCounts })),
  rows: S.Array(HealthRow),
  total: Count,
  scan: HealthScan,
}).pipe(
  $I.annoteSchema("HealthReport", { description: "Coverage totals, source breakdown and a page of mapped posts." })
);
/**
 * Coverage totals, source breakdown and a page of mapped posts.
 * @category models
 * @since 0.0.0
 */
export type HealthReport = typeof HealthReport.Type;

/**
 * One-use approval token and counts of saved download tasks.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthPreview } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthPreview = S.is(HealthPreview)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthPreview = S.Struct({
  token: Id,
  eligible: Count,
  queued: Count,
  unavailable: Count,
  failed: Count,
}).pipe(
  $I.annoteSchema("HealthPreview", { description: "One-use approval token and counts of saved download tasks." })
);
/**
 * One-use approval token and counts of saved download tasks.
 * @category models
 * @since 0.0.0
 */
export type HealthPreview = typeof HealthPreview.Type;

/**
 * Queue admissions after rechecking a confirmed selection.
 *
 * **Example** (Check a response field)
 * ```ts
 * import { HealthResult } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isHealthResult = S.is(HealthResult)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HealthResult = S.Struct({ admitted: Count, skipped: Count, failed: Count }).pipe(
  $I.annoteSchema("HealthResult", { description: "Queue admissions after rechecking a confirmed selection." })
);
/**
 * Queue admissions after rechecking a confirmed selection.
 * @category models
 * @since 0.0.0
 */
export type HealthResult = typeof HealthResult.Type;

/**
 * Choose whether to acquire new posts, recover loss or complete galleries.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadPolicy } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadPolicy = S.is(DownloadPolicy)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadPolicy = LiteralKit(["new", "missing", "partial", "all"]).pipe(
  $I.annoteSchema("DownloadPolicy", {
    description: "Choose whether to acquire new posts, recover loss or complete galleries.",
  })
);
/**
 * Choose whether to acquire new posts, recover loss or complete galleries.
 * @category models
 * @since 0.0.0
 */
export type DownloadPolicy = typeof DownloadPolicy.Type;

/**
 * Select whole posts whose known media matches this filter.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadMedia } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadMedia = S.is(DownloadMedia)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadMedia = LiteralKit(["all", "image", "video"]).pipe(
  $I.annoteSchema("DownloadMedia", { description: "Select whole posts whose known media matches this filter." })
);
/**
 * Select whole posts whose known media matches this filter.
 * @category models
 * @since 0.0.0
 */
export type DownloadMedia = typeof DownloadMedia.Type;

/**
 * Intersect owner, account and listing selections. Empty lists allow all values.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadScope } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadScope = S.is(DownloadScope)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadScope = S.Struct({
  partyIds: S.Array(Id),
  accountIds: S.Array(Id),
  listings: S.Array(Search),
  policy: DownloadPolicy,
  media: DownloadMedia,
}).pipe(
  $I.annoteSchema("DownloadScope", {
    description: "Intersect owner, account and listing selections. Empty lists allow all values.",
  })
);
/**
 * Intersect owner, account and listing selections. Empty lists allow all values.
 * @category models
 * @since 0.0.0
 */
export type DownloadScope = typeof DownloadScope.Type;

/**
 * Task counts and destination capacity for a short-lived selection.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadPreview } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadPreview = S.is(DownloadPreview)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadPreview = S.Struct({
  token: Id,
  eligible: Count,
  excluded: Count,
  unavailable: Count,
  duplicates: Count,
  knownBytes: Count,
  unknownSizes: Count,
  destinations: S.Array(S.Struct({ path: S.String, free: S.NullOr(Count) })),
}).pipe(
  $I.annoteSchema("DownloadPreview", {
    description: "Task counts and destination capacity for a short-lived selection.",
  })
);
/**
 * Task counts and destination capacity for a short-lived selection.
 * @category models
 * @since 0.0.0
 */
export type DownloadPreview = typeof DownloadPreview.Type;

/**
 * One unfinished or failed post of a batch with the queue task that downloads it. `inQueue` is false when the task was
 * never added or was removed, so nothing can be read about it.
 *
 * **Example** (Collect the tasks that need a look)
 * ```ts
 * import type { DownloadBatchItem } from "./Parties.model.js"
 * export const failed = (item: DownloadBatchItem) => item.state === "failed"
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadBatchItem = S.Struct({
  taskId: Id,
  state: LiteralKit(["active", "failed"]),
  ...party,
  accountId: Id,
  mappedId: Id,
  site: S.String,
  url: S.String,
  inQueue: S.Boolean,
}).pipe(
  $I.annoteSchema("DownloadBatchItem", {
    description: "One active or failed post of a batch, its queue task and whether the queue holds that task.",
  })
);
/**
 * One unfinished or failed post of a batch. See {@link DownloadBatchItem} for the codec.
 * @category models
 * @since 0.0.0
 */
export type DownloadBatchItem = typeof DownloadBatchItem.Type;

/**
 * Durable acquisition progress for a confirmed scope. `items` accompanies a single requested batch, and `changed`
 * a control request.
 *
 * **Example** (Check a download value)
 * ```ts
 * import { DownloadBatch } from "./Parties.model.js"
 * import * as S from "effect/Schema"
 * export const isDownloadBatch = S.is(DownloadBatch)
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DownloadBatch = S.Struct({
  id: Id,
  scope: DownloadScope,
  createdAt: Count,
  phase: batchPhase,
  reason: S.NullOr(S.String),
  total: Count,
  pending: Count,
  active: Count,
  completed: Count,
  failed: Count,
  skipped: Count,
  changed: S.optionalKey(S.Boolean),
  items: DownloadBatchItem.pipe(S.Array, S.optionalKey),
}).pipe($I.annoteSchema("DownloadBatch", { description: "Durable acquisition progress for a confirmed scope." }));
/**
 * Durable acquisition progress for a confirmed scope.
 * @category models
 * @since 0.0.0
 */
export type DownloadBatch = typeof DownloadBatch.Type;

/**
 * Result of linking downloads to parties by hand. Files join a party once their download has finished.
 *
 * **Example** (Count accepted downloads)
 *
 * ```ts
 * import type { LinkResult } from "./Parties.model.js"
 * export const accepted = (result: LinkResult) => result.linked + result.waiting
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LinkResult = S.Struct({
  linked: Count,
  waiting: Count,
  missing: Count,
  already: S.Array(S.Struct({ partyId: Id, taskIds: S.Array(Id) })),
  restored: S.Array(S.Struct({ partyId: Id, itemId: Id, version: Count })),
}).pipe(
  $I.annoteSchema("LinkResult", {
    description:
      "Downloads that have finished, still have to finish or no longer exist, the links each party already had, and the unlinked files that those links bring back.",
  })
);
/**
 * Decoded result of a manual link request. See {@link LinkResult} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LinkResult = typeof LinkResult.Type;

/**
 * Address of a post or media file to download into a party. It may be much longer than an account address, because file
 * servers put a signature into it. The window sorts out longer addresses with this codec before it sends the rest.
 *
 * **Example** (Keep the addresses that one request accepts)
 *
 * ```ts
 * import * as Arr from "effect/Array"
 * import * as S from "effect/Schema"
 * import { MediaAddress } from "./Parties.model.js"
 * export const accepted = (urls: ReadonlyArray<string>) => Arr.filter(urls, S.is(MediaAddress))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MediaAddress = S.String.check(S.isMaxLength(8192)).pipe(
  $I.annoteSchema("MediaAddress", { description: "The full http or https address of a post or media file." })
);
/**
 * Decoded address of a post or media file. See {@link MediaAddress} for the codec and example.
 *
 * @category models
 * @since 0.0.0
 */
export type MediaAddress = typeof MediaAddress.Type;

/**
 * Outcome of adding post and media links to a party. `started` downloads are new, `existing` ones were already saved or
 * under way. `unlinked` names the downloads that the library refused to link and why; the links after them were not
 * tried. A skipped profile link carries its resolved address, because linking that account is a separate step.
 *
 * **Example** (Find the profile links that still need an account link)
 *
 * ```ts
 * import * as Arr from "effect/Array"
 * import type { AddLinksResult } from "./Parties.model.js"
 * export const profiles = (result: AddLinksResult) =>
 *   Arr.filter(result.skipped, (row) => row.reason === "profile")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AddLinksResult = S.Struct({
  started: S.Array(Id),
  existing: S.Array(Id),
  link: LinkResult,
  unlinked: S.optionalKey(S.Struct({ code: FailureCode, taskIds: S.Array(Id) })),
  skipped: S.Array(
    S.Struct({
      url: S.String,
      reason: LiteralKit(["profile", "collection", "failed"]),
      message: S.NullOr(S.String),
    })
  ),
}).pipe(
  $I.annoteSchema("AddLinksResult", {
    description:
      "Downloads started or found for the links, their party links or refusal, and the links that were not downloaded.",
  })
);
/**
 * Decoded outcome of adding links to a party. See {@link AddLinksResult} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type AddLinksResult = typeof AddLinksResult.Type;

/**
 * Payload codecs for the Parties procedures, keyed by their short method names. Each codec validates the shape used by its RPC.
 *
 * **Example** (Validate directory creation and versioned source review payloads)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { requests, type Request } from "./Parties.model.js"
 *
 * export const payloads = Effect.gen(function* () {
 *   const create: Request<"Create"> = yield* S.decodeEffect(requests.Create)({
 *     name: "  Quartz Demo Studio  ",
 *     kind: "organization",
 *     requestId: "create-17",
 *   })
 *   const review: Request<"ResolveSources"> = yield* S.decodeEffect(requests.ResolveSources)({
 *     partyId: "party-quartz",
 *     action: "attach",
 *     rows: [{ id: "obs-17", version: 3 }],
 *   })
 *   return { create, review }
 * })
 * ```
 *
 * @category contracts
 * @since 0.0.0
 */
export const requests = {
  Status: S.Struct(optionalParty),
  Health: S.Struct({
    ...healthScope,
    offset: S.optionalKey(Count),
    limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
    state: S.optionalKey(HealthState),
  }),
  ScanHealth: S.Struct({ ...healthScope, action: LiteralKit(["start", "pause", "resume"]) }),
  PreviewRecovery: HealthScope,
  ApplyRecovery: ActionToken,
  PreviewDownloads: DownloadScope,
  StartDownloads: ActionToken,
  DownloadBatches: S.Struct({
    ...optionalParty,
    id: S.optionalKey(Id),
    phase: S.optionalKey(batchPhase),
    limit: paging.limit,
  }),
  ControlDownloads: S.Struct({ id: Id, action: LiteralKit(["pause", "resume", "cancel", "retry"]) }),
  RecoverPost: S.Struct({ ...party, mappedId: Id, accountId: S.optionalKey(Id) }),
  MoveMedia: S.Struct({
    ...party,
    scope: S.Union([
      S.Struct({ accountId: Id }),
      S.Struct({ items: S.Array(S.Struct({ id: Id, version: Count })).check(S.isMinLength(1), S.isMaxLength(500)) }),
    ]),
  }),
  Refresh: S.Struct(optionalParty),
  Find: S.Struct({ ...paging, search: S.optionalKey(Search) }),
  Get: S.Struct(party),
  Create: S.Struct({ name: S.Trim.check(S.isMinLength(1), S.isMaxLength(160)), kind: PartyKind, requestId: Id }),
  SetPortrait: S.Union([
    S.Struct({ ...version, action: S.Literal("library") }),
    S.Struct({ ...party, action: S.Literal("file") }),
    S.Struct({ ...party, action: S.Literal("remove") }),
  ]),
  Profiles: S.Struct({ ...paging, ...optionalParty, search: S.optionalKey(Search) }),
  ResolveAccounts: S.Struct({ urls: S.Array(Locator).check(S.isMaxLength(100)) }),
  PreviewAccounts: AccountDraft,
  ApplyAccounts: ActionToken,
  Library: LibraryQuery,
  Mapped: S.Struct({ ...party, ...paging, accountId: S.optionalKey(Id), missing: S.optionalKey(S.Boolean) }),
  Appearances: LibraryQuery,
  Sources: S.Struct({
    ...party,
    ...paging,
    accountId: S.optionalKey(Id),
    state: S.optionalKey(
      Association.fields.state.annotate({
        description:
          "supported: the app knows the account from the download. uncertain: it needs an answer. attached and dismissed: a person or agent answered. Default uncertain.",
      })
    ),
  }),
  Details: S.Struct({ ...entity, ...paging, section: Detail.fields.section }),
  OpenMedia: S.Struct(version),
  ResolveSources: S.Struct({
    ...party,
    rows: S.Array(Correction).check(S.isMinLength(1), S.isMaxLength(100)),
    action: LiteralKit(["attach", "dismiss", "reopen"]),
  }),
  LinkMedia: S.Struct({
    partyIds: S.Array(Id).check(S.isMinLength(1), S.isMaxLength(20)),
    taskIds: S.Array(Id).check(S.isMinLength(1), S.isMaxLength(500)),
    linked: S.Boolean,
  }),
  UnlinkMedia: S.Struct(version),
  Verify: S.Struct(version),
  Judge: S.Struct({ ...version, targetId: Id, verdict: verdicts, expected: verdicts, expectedVersion: Count }),
  SetReference: S.Struct({ ...version, action: LiteralKit(["add", "cover", "remove", "uncover"]) }),
  SetExcluded: S.Struct({ ...version, excluded: S.Boolean }),
  Exclusions: S.Struct({ ...party, ...paging }),
  Unavailable: S.Struct({ ...party, ...paging }),
  PreviewForget: S.Struct({ ...version, ...paging, section: S.optionalKey(Detail.fields.section) }),
  Forget: ActionToken,
  ListIgnores: S.Struct(paging),
  ClearIgnore: S.Struct({ id: Id, revision: Count }),
  Recovery: S.Struct({ action: LiteralKit(["backup", "restore", "retry"]) }),
  Collect: S.Struct({
    ...party,
    accountId: Id,
    requestId: Id,
    listings: S.Array(collectionListings).check(S.isMinLength(1), S.isMaxLength(10)),
  }),
  Collections: S.Struct({ ...party, ...paging }),
  CancelCollection: S.Struct({ ...party, id: Id }),
  SocialEvidence: S.Struct({
    ...party,
    ...paging,
    itemId: S.optionalKey(Id),
    accountId: S.optionalKey(Id),
    section: LiteralKit(["posts", "comments", "tags", "followers", "following"]),
    search: S.optionalKey(Search),
  }),
  Curate: CurationRequest,
  PreviewCrop: PreviewRequest,
  ExportGraph: S.Struct({}),
  Folders: S.Struct(party),
  SetFolder: FolderChange,
  AddLinks: S.Struct({ ...party, urls: S.Array(MediaAddress).check(S.isMinLength(1), S.isMaxLength(50)) }),
  MapQueue: S.Struct({}),
  ControlMapQueue: MapQueueChange,
};
/**
 * Decoded input for one Parties method, selected by its key in {@link requests}.
 *
 * @category models
 * @since 0.0.0
 */
export type Request<K extends keyof typeof requests> = (typeof requests)[K]["Type"];
