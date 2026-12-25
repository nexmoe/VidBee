import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as O from "effect/Option";
import * as Str from "effect/String";
import { inspectCaption, similarStills, wholeImage } from "./PartyCuration.model.js";
import type { Crop, Dashboard, Measurements } from "./PartyCuration.model.js";

const $I = $DesktopId.create("shared/PartyCurationRules.model");

/**
 * One reviewed image of the curation dashboard with its assessment, similar-image group and reservation.
 *
 * @category models
 * @since 0.0.0
 */
export type CurationRow = Dashboard["rows"][number];

/**
 * One blocking reason of the curation dashboard.
 *
 * @category models
 * @since 0.0.0
 */
export type CurationIssue = Dashboard["issues"][number];

/**
 * The caption profiles, one per training package.
 *
 * **Example** (Count the profiles)
 *
 * ```ts
 * import { captionProfiles } from "./PartyCurationRules.model.js"
 * export const both = captionProfiles.length
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const captionProfiles = ["h3", "krea"] as const;

/**
 * The face angles that a training set should cover.
 *
 * **Example** (Count the required angles)
 *
 * ```ts
 * import { coverageAngles } from "./PartyCurationRules.model.js"
 * export const required = coverageAngles.length
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const coverageAngles = ["front", "quarter", "profile"] as const;

/**
 * A reason to look at an image again. None of them blocks publication.
 *
 * **Example** (Recognize an exposure warning)
 *
 * ```ts
 * import type { QualityWarning } from "./PartyCurationRules.model.js"
 * export const exposure = (warning: QualityWarning) => warning === "dim" || warning === "bright"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const QualityWarning = LiteralKit(["small", "dim", "bright", "soft"]).pipe(
  $I.annoteSchema("QualityWarning", {
    description: "A small, dark, very bright or soft image that deserves another look.",
  })
);
/**
 * Decoded quality warning. See {@link QualityWarning} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type QualityWarning = typeof QualityWarning.Type;

/**
 * Judge the pixels of one rendition. `small` means a short side below 512 pixels, `dim` and `bright` an average
 * light below 30 or above 225 of 255, and `soft` a detail value below 3.
 *
 * **Example** (Check a rendition)
 *
 * ```ts
 * import { qualityWarnings } from "./PartyCurationRules.model.js"
 * export const clean = (measured: Parameters<typeof qualityWarnings>[0]) => qualityWarnings(measured).length === 0
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const qualityWarnings = (measured: Measurements): ReadonlyArray<QualityWarning> => {
  const found: QualityWarning[] = [];
  if (Math.min(measured.width, measured.height) < 512) found.push("small");
  if (measured.light < 30) found.push("dim");
  if (measured.light > 225) found.push("bright");
  if (measured.detail < 3) found.push("soft");
  return found;
};

/**
 * The rows chosen for training, in dashboard order.
 *
 * **Example** (Count the training images)
 *
 * ```ts
 * import { trainingRows } from "./PartyCurationRules.model.js"
 * export const count = (rows: Parameters<typeof trainingRows>[0]) => trainingRows(rows).length
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const trainingRows = (rows: ReadonlyArray<CurationRow>): ReadonlyArray<CurationRow> =>
  A.filter(rows, (row) => row.assessment?.edit.decision === "train");

/**
 * Report captions of training images that break a rule, say nothing besides the trigger, or repeat another caption
 * in the same profile. Case and spacing do not count as a difference.
 *
 * **Example** (List the images whose captions need work)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import { auditCaptions } from "./PartyCurationRules.model.js"
 * export const affected = (review: Parameters<typeof auditCaptions>[0]) =>
 *   A.map(auditCaptions(review), (finding) => finding.row.source.itemId)
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const auditCaptions = ({ rows, trigger }: Pick<Dashboard, "rows" | "trigger">) =>
  A.flatMap(captionProfiles, (profile) => {
    const captions = A.map(trainingRows(rows), (row) => {
      const text = row.assessment?.edit[profile] ?? "";
      return { row, text, normalized: Str.toLowerCase(Str.replace(/\s+/gu, " ")(Str.trim(text))) };
    });
    return A.filter(
      A.map(captions, ({ row, text, normalized }) => {
        const { issue, bytes, limit } = inspectCaption({ profile, text, trigger });
        const repeated =
          normalized === ""
            ? undefined
            : A.findFirst(captions, (other) => other.row !== row && other.normalized === normalized).pipe(
                O.map((other) => other.row),
                O.getOrUndefined
              );
        // Only the trigger is left, so the caption says nothing about the picture.
        const bare = issue === null && !/[\p{L}\p{N}]/u.test(Str.replace(trigger, "")(text));
        return { row, profile, issue, bytes, limit, bare, repeated };
      }),
      (finding) => finding.issue !== null || finding.bare || finding.repeated !== undefined
    );
  });

const sessionName = (row: CurationRow) => Str.toLowerCase(Str.trim(row.assessment?.edit.session ?? ""));

/**
 * Find face angles without a training image and a session that supplies more than half of the training images.
 * Each gap names the saved drafts that could close it. Reserved images never count as drafts.
 *
 * **Example** (Check that all angles are covered)
 *
 * ```ts
 * import { coverageGaps } from "./PartyCurationRules.model.js"
 * export const balanced = (rows: Parameters<typeof coverageGaps>[0]) => {
 *   const gaps = coverageGaps(rows)
 *   return gaps.angles.length === 0 && gaps.session === null
 * }
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const coverageGaps = (rows: ReadonlyArray<CurationRow>) => {
  const selected = trainingRows(rows);
  if (selected.length === 0) return { angles: [], session: null };
  const drafts = A.filter(rows, (row) => !row.reserved && row.assessment?.edit.decision === "review");
  const angles = A.map(
    A.filter(coverageAngles, (angle) => !A.some(selected, (row) => row.assessment?.edit.angle === angle)),
    (angle) => ({ angle, drafts: A.filter(drafts, (row) => row.assessment?.edit.angle === angle) })
  );
  const main = A.findFirst(selected, (row) => {
    const count = A.filter(selected, (other) => sessionName(other) === sessionName(row)).length;
    return sessionName(row) !== "" && count >= 2 && count > selected.length / 2;
  }).pipe(O.map(sessionName), O.getOrNull);
  return {
    angles,
    session:
      main === null
        ? null
        : {
            name: main,
            count: A.filter(selected, (row) => sessionName(row) === main).length,
            total: selected.length,
            drafts: A.filter(drafts, (row) => sessionName(row) !== "" && sessionName(row) !== main),
          },
  };
};

const isWhole = (crop: Crop) =>
  crop.left === wholeImage.left &&
  crop.top === wholeImage.top &&
  crop.right === wholeImage.right &&
  crop.bottom === wholeImage.bottom;
const incomplete = ({ assessment, source }: CurationRow) =>
  assessment === null ||
  assessment.rendered === null ||
  A.some(
    [assessment.edit.session, assessment.edit.framing, assessment.edit.angle, assessment.edit.outfit],
    (label) => Str.trim(label) === ""
  ) ||
  (source.groupShot && isWhole(assessment.edit.crop));

/**
 * Name the training images behind one blocking reason. `empty` and `use` concern the whole set and name none.
 *
 * **Example** (Find the images that miss a label or a crop)
 *
 * ```ts
 * import { rowsWithIssue } from "./PartyCurationRules.model.js"
 * export const unfinished = (review: Omit<Parameters<typeof rowsWithIssue>[0], "issue">) =>
 *   rowsWithIssue({ ...review, issue: "subject" })
 * ```
 *
 * @category queries
 * @since 0.0.0
 */
export const rowsWithIssue = ({
  rows,
  trigger,
  issue,
}: Pick<Dashboard, "rows" | "trigger"> & { readonly issue: CurationIssue }): ReadonlyArray<CurationRow> => {
  const selected = trainingRows(rows);
  if (issue === "leak") return A.filter(selected, (row) => row.reserved);
  if (issue === "subject") return A.filter(selected, incomplete);
  if (issue === "caption")
    return A.filter(selected, ({ assessment }) =>
      A.some(
        captionProfiles,
        (profile) => inspectCaption({ profile, text: assessment?.edit[profile] ?? "", trigger }).issue !== null
      )
    );
  if (issue === "duplicate")
    return A.filter(selected, (row) => {
      const pixels = row.assessment?.rendered;
      return A.some(selected, (other) => {
        const compared = other.assessment?.rendered;
        return other !== row && pixels != null && compared != null && similarStills(pixels, compared);
      });
    });
  return [];
};
