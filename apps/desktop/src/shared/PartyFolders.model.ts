import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyFolders.model");
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("count", { description: "A non-negative number of files." })
);
const id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("id", { description: "A nonempty local identifier." })
);
/** A change names a party and, for one linked account, that account. */
const target = { partyId: id, accountId: S.optionalKey(id) };

/**
 * Where new downloads of a party go. A linked account with its own folder uses that one. Everything else uses the
 * party's folder, or the general download folder while the party has none.
 *
 * **Example** (Find the folder of an account without a folder of its own)
 *
 * ```ts
 * import type { PartyFolders } from "./PartyFolders.model.js"
 * export const shared = (folders: PartyFolders) => folders.directory ?? folders.general
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const PartyFolders = S.Struct({
  partyId: id,
  general: S.String,
  directory: S.NullOr(S.String),
  accounts: S.Array(S.Struct({ accountId: id, directory: S.String })),
}).pipe(
  $I.annoteSchema("PartyFolders", {
    description:
      "The general download folder, the party's own folder or null, and the linked accounts that have a folder of their own.",
  })
);
/**
 * Decoded folders of one party. See {@link PartyFolders} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyFolders = typeof PartyFolders.Type;

/**
 * Choose or clear the folder of a party or of one linked account. The chosen path is not part of the payload: the window
 * asks with a folder dialog and an agent supplies the path through the host. Clearing never moves a file.
 *
 * **Example** (Send new downloads elsewhere and take the existing files along)
 *
 * ```ts
 * import type { FolderChange } from "./PartyFolders.model.js"
 * export const change: FolderChange = {
 *   partyId: "party-quartz",
 *   action: "choose",
 *   moveExisting: true,
 * }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FolderChange = S.Union([
  S.Struct({ ...target, action: S.Literal("choose"), moveExisting: S.Boolean }),
  S.Struct({ ...target, action: S.Literal("clear") }),
]).pipe(
  $I.annoteSchema("FolderChange", {
    description: "A folder choice, optionally with the existing files, or a return to the folder that applied before.",
  })
);
/**
 * Decoded folder change. See {@link FolderChange} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type FolderChange = typeof FolderChange.Type;

/**
 * Folders after a change and the outcome of moving existing files. The folder stays saved when some files could not
 * move, so `incomplete` counts the files that remain at their old place. `kept` counts files that stayed on purpose:
 * their account has its own folder, another party's folder holds them, or they lie outside the general folder and the
 * party's folders.
 *
 * **Example** (Check whether a dialog was closed without a choice)
 *
 * ```ts
 * import type { FolderResult } from "./PartyFolders.model.js"
 * export const unchanged = (result: FolderResult) => result.cancelled
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FolderResult = S.Struct({
  folders: PartyFolders,
  moved: count,
  cancelled: S.Boolean,
  incomplete: S.optionalKey(count),
  kept: S.optionalKey(count),
}).pipe(
  $I.annoteSchema("FolderResult", {
    description:
      "The folders after a change, with the number of existing files that moved, that could not move and that stayed on purpose.",
  })
);
/**
 * Decoded result of a folder change. See {@link FolderResult} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type FolderResult = typeof FolderResult.Type;
