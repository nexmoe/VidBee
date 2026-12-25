import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import { MapErrorCode, MapLabel } from "../../../shared/PartyMapQueue.model.js";

const $I = $DesktopId.create("main/lib/parties/PartyMapQueue.model");
const Step = S.Struct({ key: S.String, label: MapLabel }).pipe(
  $I.annoteSchema("Step", { description: "One category of an account, by the key that its site adapter uses." })
);
/**
 * An account waiting in the mapping queue. Its name is the handle, or the address of a single profile.
 *
 * **Example** (Queue one profile address)
 *
 * ```ts
 * import type { MapAccount } from "./PartyMapQueue.model.js"
 * export const single = (url: string): MapAccount => ({ url, name: url, site: null })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapAccount = S.Struct({
  url: S.String,
  name: S.String,
  site: S.NullOr(S.String),
  destination: S.optionalKey(S.String),
}).pipe($I.annoteSchema("MapAccount", { description: "A profile to map, with an optional download folder." }));
/**
 * Decoded queued account. See {@link MapAccount} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapAccount = typeof MapAccount.Type;

const Entry = S.Struct({
  account: MapAccount,
  complete: S.Boolean,
  done: S.Array(S.String),
  failed: S.Array(Step),
  pending: S.Array(Step),
}).pipe($I.annoteSchema("Entry", { description: "Settled, failed and download-pending categories of one account." }));
/**
 * Decoded progress of one account.
 *
 * @category models
 * @since 0.0.0
 */
export type MapEntry = typeof Entry.Type;

/**
 * One run of the queue. `entries` stays null until the accounts of its party have been read, and `enabled` keeps the
 * automatic download choice made when the run started.
 *
 * **Example** (Count settled accounts)
 *
 * ```ts
 * import * as A from "effect/Array"
 * import type { MapBatch } from "./PartyMapQueue.model.js"
 * export const settled = (batch: MapBatch) =>
 *   A.countBy(batch.entries ?? [], (entry) => entry.complete)
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapBatch = S.Struct({
  partyId: S.NullOr(S.String),
  url: S.NullOr(S.String),
  enabled: S.Boolean,
  entries: Entry.pipe(S.Array, S.NullOr),
}).pipe($I.annoteSchema("MapBatch", { description: "A resumable mapping run for a party or a single profile." }));
/**
 * Decoded run. See {@link MapBatch} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapBatch = typeof MapBatch.Type;

/**
 * Contents of the checkpoint file. A null choice means that nobody has chosen yet, which counts as on.
 *
 * **Example** (Read the effective choice)
 *
 * ```ts
 * import type { SavedMapQueue } from "./PartyMapQueue.model.js"
 * export const downloads = (saved: SavedMapQueue) => saved.autoDownload ?? true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SavedMapQueue = S.fromJsonString(
  S.Struct({ version: S.Literal(1), autoDownload: S.NullOr(S.Boolean), batch: S.NullOr(MapBatch) })
).pipe(
  $I.annoteSchema("SavedMapQueue", { description: "The automatic download choice and the unfinished run on disk." })
);
/**
 * Decoded checkpoint. See {@link SavedMapQueue} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type SavedMapQueue = typeof SavedMapQueue.Type;

const WindowStep = S.Struct({ key: S.String, label: S.String }).pipe(
  $I.annoteSchema("WindowStep", { description: "A category with the translated label that the window stored." })
);
const WindowEntry = S.Struct({
  account: S.Struct({ url: S.String, label: S.String, destination: S.optional(S.String) }),
  complete: S.Boolean,
  done: S.Array(S.String),
  failed: S.Array(WindowStep),
  pending: S.Array(WindowStep),
}).pipe($I.annoteSchema("WindowEntry", { description: "The progress of one account that the window stored." }));
/**
 * The run that earlier versions kept in the window's storage. Its labels are translated text, and `scope` is
 * `party:` followed by a party id, or a profile address.
 *
 * **Example** (Read a stored run without failing on foreign data)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { WindowBatch } from "./PartyMapQueue.model.js"
 * export const stored = S.decodeOption(WindowBatch)("{}")
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const WindowBatch = S.fromJsonString(
  S.Struct({
    version: S.Literal(1),
    scope: S.String,
    enabled: S.Boolean,
    entries: WindowEntry.pipe(S.Array, S.NullOr),
  })
).pipe($I.annoteSchema("WindowBatch", { description: "The mapping run stored by a window of an earlier version." }));
/**
 * Decoded window run. See {@link WindowBatch} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type WindowBatch = typeof WindowBatch.Type;

/**
 * A step that a site could not finish, with the site's own state and text when it gave any.
 *
 * **Example** (Report an address that no mapper supports)
 *
 * ```ts
 * import { MapProblem } from "./PartyMapQueue.model.js"
 * export const unsupported = MapProblem.make({ code: "unsupported", state: null, message: null })
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class MapProblem extends S.TaggedError<MapProblem, { readonly brand: unique symbol }>()(
  "MapProblem",
  { code: MapErrorCode, state: S.NullOr(S.String), message: S.NullOr(S.String) },
  $I.annote("MapProblem", { description: "The reason why one account or category was not mapped." })
) {}

/**
 * The checkpoint could not be read or written. The run waits instead of continuing without a way to resume.
 *
 * **Example** (Fail a write to a full disk)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { CheckpointProblem } from "./PartyMapQueue.model.js"
 * export const full = Effect.fail(CheckpointProblem.make({}))
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class CheckpointProblem extends S.TaggedError<CheckpointProblem, { readonly brand: unique symbol }>()(
  "CheckpointProblem",
  {},
  $I.annote("CheckpointProblem", { description: "The mapping checkpoint could not be read or written." })
) {}
