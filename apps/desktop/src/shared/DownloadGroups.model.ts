import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/DownloadGroups.model");

/**
 * Groups that start again after repeated failures. `cause` is the key that their failed and waiting downloads share.
 * One header of the list can stand for several groups, for example for every batch of a saved profile.
 *
 * **Example** (Resume one profile batch)
 *
 * ```ts
 * import type { DownloadGroupsResume } from "./DownloadGroups.model.js"
 * export const resume: DownloadGroupsResume = { cause: "browser-check", groups: ["batch:vsco-1"] }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadGroupsResume = S.Struct({
  cause: S.NonEmptyString.check(S.isMaxLength(200)),
  groups: S.Array(S.NonEmptyString.check(S.isMaxLength(512))).check(S.isMinLength(1), S.isMaxLength(5000)),
}).pipe(
  $I.annoteSchema("DownloadGroupsResume", {
    description: "The groups to start again and the key of the cause that stopped them.",
  })
);
/**
 * Decoded request. See {@link DownloadGroupsResume} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadGroupsResume = typeof DownloadGroupsResume.Type;

/**
 * How many downloads were retried or continued.
 *
 * **Example** (Tell whether anything started)
 *
 * ```ts
 * import type { DownloadGroupsResumed } from "./DownloadGroups.model.js"
 * export const started = (result: DownloadGroupsResumed) => result.resumed > 0
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadGroupsResumed = S.Struct({ resumed: S.Int.check(S.isGreaterThanOrEqualTo(0)) }).pipe(
  $I.annoteSchema("DownloadGroupsResumed", { description: "The number of downloads that started again." })
);
/**
 * Decoded result. See {@link DownloadGroupsResumed} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type DownloadGroupsResumed = typeof DownloadGroupsResumed.Type;
