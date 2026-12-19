import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";

const $I = $DesktopId.create("shared/PartyCuration.model");
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("count", { description: "A non-negative count, revision or timestamp." })
);
const label = S.String.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("label", { description: "A bounded review label or optional setting." })
);
const id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("id", { description: "A nonempty local identifier or required setting." })
);
const digest = S.String.check(S.isPattern(/^[0-9a-f]{64}$/)).pipe(
  $I.annoteSchema("digest", { description: "A SHA-256 digest in lowercase hexadecimal." })
);
const percent = S.Int.check(S.isBetween({ minimum: 0, maximum: 100 })).pipe(
  $I.annoteSchema("percent", { description: "An integer percentage on the upright image." })
);
const caption = S.String.check(S.isMaxLength(4096)).pipe(
  $I.annoteSchema("caption", { description: "An editable caption before profile validation." })
);
const identity = { partyId: id, generation: count, revision: count };
const versioned = { ...identity, draftVersion: count };

/**
 * An upright percentage rectangle with exclusive right and bottom edges.
 *
 * **Example** (Check the region before requesting a preview)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { Crop } from "./PartyCuration.model.js"
 * export const result = S.is(Crop)({ left: 0, top: 0, right: 50, bottom: 100 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Crop = S.Struct({ left: percent, top: percent, right: percent, bottom: percent })
  .check(S.makeFilter((c) => c.left < c.right && c.top < c.bottom))
  .pipe(
    $I.annoteSchema("Crop", { description: "An upright percentage rectangle with exclusive right and bottom edges." })
  );
/**
 * Decoded Crop record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Crop = typeof Crop.Type;
/**
 * The default crop retains the entire upright source.
 *
 * **Example** (Start with the left half of a group photograph)
 *
 * ```ts
 * import { wholeImage } from "./PartyCuration.model.js"
 * export const leftHalf = { ...wholeImage, right: 50 }
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const wholeImage = { left: 0, top: 0, right: 100, bottom: 100 } as const;
/**
 * A verified positive appearance with all file occurrences and provenance.
 *
 * **Example** (Find the available copies of a verified appearance)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as A from "effect/Array"
 * import * as Effect from "effect/Effect"
 * import { Source } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Source)(input).pipe(Effect.map(value => A.filter(value.copies, c => c.available)))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Source = S.Struct({
  itemId: id,
  sha: digest,
  version: count,
  answerVersion: count,
  reference: S.Boolean,
  groupShot: S.Boolean,
  copies: S.Array(S.Struct({ id, stamp: S.String, path: S.String, available: S.Boolean })),
  origins: S.Array(
    S.Struct({ id: S.String, version: count, copy: S.String, account: S.String, post: S.String, member: S.String })
  ),
}).pipe(
  $I.annoteSchema("Source", { description: "A verified positive appearance with all file occurrences and provenance." })
);
/**
 * Decoded Source record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Source = typeof Source.Type;
/**
 * Pixel identity and diagnostic measurements for a decoded rendition.
 *
 * **Example** (Inspect the native width of a rendered crop)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Measurements } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Measurements)(input).pipe(Effect.map(value => value.width))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Measurements = S.Struct({
  sha256: digest,
  width: count,
  height: count,
  hash: S.String.check(S.isPattern(/^[01]{64}$/)),
  light: count,
  detail: count,
}).pipe(
  $I.annoteSchema("Measurements", {
    description: "Pixel identity and diagnostic measurements for a decoded rendition.",
  })
);
/**
 * Decoded Measurements record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Measurements = typeof Measurements.Type;

/**
 * Compare two decoded stills using the same rule for review warnings and export checks.
 *
 * **Example** (Check whether the crop matches the original)
 *
 * ```ts
 * import { type Measurements, similarStills } from "./PartyCuration.model.js"
 * export const compare = (original: Measurements) => similarStills(original)
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const similarStills: {
  (b: Measurements): (a: Measurements) => boolean;
  (a: Measurements, b: Measurements): boolean;
} = dual(2, (a: Measurements, b: Measurements): boolean => {
  if (a.sha256 === b.sha256) return true;
  if (Math.abs(a.light - b.light) > 28) return false;
  let differences = 0;
  for (let i = 0; i < 64; i++) {
    if (a.hash[i] !== b.hash[i]) differences++;
    if (differences > 6) return false;
  }
  return true;
});

/**
 * Check a training caption against VidBee's export rules and report its UTF-8 size.
 *
 * **Example** (Inspect a saved Krea caption)
 *
 * ```ts
 * import { inspectCaption } from "./PartyCuration.model.js"
 * export const result = inspectCaption({ profile: "krea", text: "vbx7, portrait", trigger: "vbx7" })
 * ```
 *
 * @category validation
 * @since 0.0.0
 */
export const inspectCaption = ({
  profile,
  text,
  trigger,
}: {
  readonly profile: "h3" | "krea";
  readonly text: string;
  readonly trigger: string;
}) => {
  const bytes = new TextEncoder().encode(text).length;
  const limit = profile === "h3" ? 4000 : 480;
  const problem = () => {
    if (Str.trim(text) === "") return "captionEmpty";
    if (!/^[a-zA-Z0-9_]{1,64}$/.test(trigger)) return "triggerFormat";
    if (Str.trim(text) !== text || /[\r\n\0]/.test(text)) return "captionFormat";
    if (bytes > limit) return "captionLong";
    const words = Str.split(text, /[^a-zA-Z0-9_]+/);
    if (A.filter(words, (word) => word === trigger).length !== 1) return "triggerCount";
    return null;
  };
  return { bytes, limit, issue: problem() };
};

/**
 * A single manual decision with crop, coverage labels and two captions.
 *
 * **Example** (Recover both profile captions for editing)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Edit } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Edit)(input).pipe(Effect.map(value => [value.h3, value.krea]))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Edit = S.Struct({
  itemId: id,
  crop: Crop,
  decision: LiteralKit(["review", "train", "evaluate", "skip"]),
  session: label,
  framing: label,
  angle: label,
  outfit: label,
  h3: caption,
  krea: caption,
  notes: label,
}).pipe(
  $I.annoteSchema("Edit", { description: "A single manual decision with crop, coverage labels and two captions." })
);
/**
 * Decoded Edit record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Edit = typeof Edit.Type;
/**
 * Review linked to a versioned source and rendered pixels.
 *
 * **Example** (Recover the PNG digest if a preview was reviewed)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Assessment } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Assessment)(input).pipe(Effect.map(value => value.rendered?.sha256))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Assessment = S.Struct({
  edit: Edit,
  sourceKey: digest,
  original: S.NullOr(Measurements),
  rendered: S.NullOr(Measurements),
  updated: count,
}).pipe($I.annoteSchema("Assessment", { description: "Review linked to a versioned source and rendered pixels." }));
/**
 * Decoded Assessment record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Assessment = typeof Assessment.Type;
/**
 * One local operator confirmation covering the exact material and intended use.
 *
 * **Example** (Read the intended use bound to a local confirmation)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Confirmation } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Confirmation)(input).pipe(Effect.map(value => value.use))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Confirmation = S.Struct({ digest, at: count, operator: S.Literal("local"), use: id }).pipe(
  $I.annoteSchema("Confirmation", {
    description: "One local operator confirmation covering the exact material and intended use.",
  })
);
/**
 * Decoded Confirmation record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Confirmation = typeof Confirmation.Type;
/**
 * One shared image stem, byte digest and the two approved captions.
 *
 * **Example** (Check one shared stem and its separate captions)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { Sample } from "./PartyCuration.model.js"
 * export const result = S.is(Sample)({ id: "A", sha256: "dbdc06495fef2beadea5cdd8d7d4817b85352022073da8e73cc439e6a18f38fc", h3: "abc in daylight", krea: "abc, daylight" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Sample = S.Struct({ id, sha256: digest, h3: caption, krea: caption }).pipe(
  $I.annoteSchema("Sample", { description: "One shared image stem, byte digest and the two approved captions." })
);
/**
 * Decoded Sample record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Sample = typeof Sample.Type;
/**
 * The public sample list and pinned reader revisions for a paired export.
 *
 * **Example** (List the paired sample identifiers)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as A from "effect/Array"
 * import * as Effect from "effect/Effect"
 * import { Manifest } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Manifest)(input).pipe(Effect.map(value => A.map(value.samples, s => s.id)))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Manifest = S.Struct({
  samples: S.Array(Sample).check(S.isMinLength(1)),
  trigger: id,
  h3Reader: S.Literal("012d09f68c13"),
  kreaReader: S.Literal("f8a1b03794a4"),
  warning: S.NullOr(S.Literal("no independent evaluation set")),
}).pipe(
  $I.annoteSchema("Manifest", {
    description: "The public sample list and pinned reader revisions for a paired export.",
  })
);
/**
 * Decoded Manifest record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Manifest = typeof Manifest.Type;
/**
 * Private record of a completed pair, its recipes, confirmation and split.
 *
 * **Example** (Look up the configuration digests for an earlier export)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Receipt } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Receipt)(input).pipe(Effect.map(value => value.recipes))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Receipt = S.Struct({
  ...identity,
  at: count,
  confirmation: Confirmation,
  manifest: Manifest,
  location: S.String,
  recipes: S.Array(S.Struct({ path: id, sha256: digest })),
  sources: S.Array(Source),
  selected: S.Array(Assessment),
  reserved: S.Array(id),
}).pipe(
  $I.annoteSchema("Receipt", {
    description: "Private record of a completed pair, its recipes, confirmation and split.",
  })
);
/**
 * Decoded Receipt record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Receipt = typeof Receipt.Type;
/**
 * Resumable work and export history for one party.
 *
 * **Example** (Recover the expected edit version for a saved draft)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Draft } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Draft)(input).pipe(Effect.map(value => value.draftVersion))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Draft = S.Struct({
  library: digest,
  partyId: id,
  generation: count,
  draftVersion: count,
  trigger: label,
  use: label,
  reviews: S.Array(Assessment),
  confirmation: S.NullOr(Confirmation),
  receipts: S.Array(Receipt),
  stale: count,
}).pipe($I.annoteSchema("Draft", { description: "Resumable work and export history for one party." }));
/**
 * Decoded Draft record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Draft = typeof Draft.Type;
const selection = S.Struct({
  ...versioned,
  trigger: label,
  use: label,
  edit: S.NullOr(Edit),
  previewDigest: S.NullOr(digest),
}).pipe(
  $I.annoteSchema("selection", {
    description: "A revision-bound edit, including the digest of the preview the operator saw.",
  })
);
/**
 * A read, conditional edit or confirmed paired publication.
 *
 * **Example** (Resume the only draft for one person)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { CurationRequest } from "./PartyCuration.model.js"
 * export const result = S.decodeEffect(CurationRequest)({ action: "resume", partyId: "P" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CurationRequest = S.Union([
  S.Struct({ action: S.Literal("resume"), partyId: id }),
  S.Struct({ action: S.Literal("save"), ...selection.fields }),
  S.Struct({ action: S.Literal("publish"), ...versioned, digest, confirm: S.Boolean }),
]).pipe(
  $I.annoteSchema("CurationRequest", { description: "A read, conditional edit or confirmed paired publication." })
);
/**
 * Decoded CurationRequest record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type CurationRequest = typeof CurationRequest.Type;
/**
 * A source and rectangle in the current library snapshot.
 *
 * **Example** (Recover the requested upright rectangle)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { PreviewRequest } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(PreviewRequest)(input).pipe(Effect.map(value => value.crop))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PreviewRequest = S.Struct({ ...identity, itemId: id, crop: Crop }).pipe(
  $I.annoteSchema("PreviewRequest", { description: "A source and rectangle in the current library snapshot." })
);
/**
 * Decoded PreviewRequest record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type PreviewRequest = typeof PreviewRequest.Type;
/**
 * The review image and measurements of the full-resolution PNG.
 *
 * **Example** (Read the thumbnail for the chosen crop)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Preview } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Preview)(input).pipe(Effect.map(value => value.image))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Preview = S.Struct({ image: S.String, rendered: Measurements }).pipe(
  $I.annoteSchema("Preview", { description: "The review image and measurements of the full-resolution PNG." })
);
/**
 * Decoded Preview record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Preview = typeof Preview.Type;
/**
 * Current review state, split conflicts and local receipt summaries.
 *
 * **Example** (Check which issues block paired publication)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import * as Effect from "effect/Effect"
 * import { Dashboard } from "./PartyCuration.model.js"
 * export const result = (input: unknown) => S.decodeUnknownEffect(Dashboard)(input).pipe(Effect.map(value => value.issues))
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Dashboard = S.Struct({
  ...versioned,
  trigger: label,
  use: label,
  stale: count,
  rows: S.Array(
    S.Struct({
      source: Source,
      assessment: S.NullOr(Assessment),
      group: id,
      duplicate: S.NullOr(id),
      reserved: S.Boolean,
    })
  ),
  issues: S.Array(LiteralKit(["empty", "caption", "leak", "duplicate", "use", "subject"])),
  digest,
  confirmed: S.Boolean,
  warning: S.Boolean,
  history: S.Array(S.Struct({ at: count, location: S.String, count, warning: S.Boolean })),
}).pipe(
  $I.annoteSchema("Dashboard", { description: "Current review state, split conflicts and local receipt summaries." })
);
/**
 * Decoded Dashboard record for the curation workflow.
 *
 * @category models
 * @since 0.0.0
 */
export type Dashboard = typeof Dashboard.Type;
