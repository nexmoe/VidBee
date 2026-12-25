import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyMapQueue.model");
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("count", { description: "A non-negative number of accounts or errors." })
);
const id = S.NonEmptyString.check(S.isMaxLength(160)).pipe(
  $I.annoteSchema("id", { description: "A nonempty local identifier." })
);
const url = S.NonEmptyString.check(S.isMaxLength(2048)).pipe(
  $I.annoteSchema("url", { description: "The address of one mapped profile." })
);

/**
 * One account, or one category of it, that the mapping queue is working on or could not map. The parts stay separate
 * so that each reader can put them in its own language: `labelKey` names the translation of the category.
 *
 * **Example** (Name the category for an agent)
 *
 * ```ts
 * import type { MapLabel } from "./PartyMapQueue.model.js"
 * export const describe = (label: MapLabel) =>
 *   label.category === null ? label.account : `${label.account} ${label.category}`
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapLabel = S.Struct({
  account: S.String,
  site: S.NullOr(S.String),
  category: S.NullOr(S.String),
  labelKey: S.NullOr(S.String),
}).pipe(
  $I.annoteSchema("MapLabel", {
    description: "An account name or address, its site, and the category with its translation key.",
  })
);
/**
 * Decoded label of one queue step. See {@link MapLabel} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapLabel = typeof MapLabel.Type;

/**
 * Why one queue step failed. `incomplete` means the site returned only a part, `chatMissing` that no chat of the
 * creator is saved yet, `downloadFailed` that the map worked but the downloads of its media did not start, and
 * `previousFailure` that the reason was not kept from an earlier session.
 *
 * **Example** (Ask for a sign-in)
 *
 * ```ts
 * import type { MapErrorCode } from "./PartyMapQueue.model.js"
 * export const needsSignIn = (code: MapErrorCode) => code === "authRequired"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapErrorCode = LiteralKit([
  "incomplete",
  "rateLimited",
  "authRequired",
  "unsupported",
  "invalid",
  "chatMissing",
  "downloadFailed",
  "previousFailure",
  "failed",
]).pipe(
  $I.annoteSchema("MapErrorCode", {
    description: "The reason why one account or category was not mapped or downloaded.",
  })
);
/**
 * Decoded failure reason. See {@link MapErrorCode} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapErrorCode = typeof MapErrorCode.Type;

/**
 * Progress of the one mapping queue that the window and agents share. It belongs to a party or to one profile address.
 * A queue restored after a restart waits as `paused`. `errors` holds the first hundred of `errorCount` failures.
 * `runId` names the run until it is replaced or the application restarts. A pause, resume or retry keeps it.
 *
 * **Example** (Check whether another start would be refused)
 *
 * ```ts
 * import type { MapQueueState } from "./PartyMapQueue.model.js"
 * export const occupied = (state: MapQueueState) =>
 *   state.phase !== "finished" && state.phase !== "cancelled"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapQueueState = S.Struct({
  runId: id,
  partyId: S.NullOr(id),
  url: S.NullOr(S.String),
  phase: LiteralKit(["loading", "mapping", "downloading", "finished", "cancelled", "paused"]),
  total: count,
  processed: count,
  current: S.NullOr(MapLabel),
  stopping: S.Boolean,
  problem: S.NullOr(LiteralKit(["storageError", "invalid"])),
  errorCount: count,
  errors: S.Array(
    S.Struct({
      id: count,
      label: S.NullOr(MapLabel),
      code: MapErrorCode,
      state: S.NullOr(S.String),
      message: S.NullOr(S.String),
    })
  ).check(S.isMaxLength(100)),
}).pipe(
  $I.annoteSchema("MapQueueState", {
    description: "The run, owner, phase, account counts, current step and failures of the shared mapping queue.",
  })
);
/**
 * Decoded queue progress. See {@link MapQueueState} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapQueueState = typeof MapQueueState.Type;

/**
 * The shared queue, or null when nothing was mapped or the last run was discarded, and the choice to download what a
 * map finds.
 *
 * **Example** (Read the choice before starting a queue)
 *
 * ```ts
 * import type { MapQueueStatus } from "./PartyMapQueue.model.js"
 * export const downloads = (status: MapQueueStatus) => status.autoDownload
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapQueueStatus = S.Struct({ autoDownload: S.Boolean, queue: S.NullOr(MapQueueState) }).pipe(
  $I.annoteSchema("MapQueueStatus", { description: "The shared mapping queue and the automatic download choice." })
);
/**
 * Decoded queue status. See {@link MapQueueStatus} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapQueueStatus = typeof MapQueueStatus.Type;

/**
 * Every way to change the shared queue. A start maps all categories of a party's linked accounts or of one profile.
 * `cancel` stops a running queue and discards a paused or finished one. With `runId` a change counts only for that run,
 * because another client may have started a new one since the caller read the queue. `import` hands over the state that
 * an earlier version kept in the window's storage, once.
 *
 * **Example** (Start the queue for one party)
 *
 * ```ts
 * import type { MapQueueChange } from "./PartyMapQueue.model.js"
 * export const start: MapQueueChange = { action: "start", partyId: "party-quartz" }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapQueueChange = S.Union([
  S.Struct({ action: S.Literal("start"), partyId: id }),
  S.Struct({
    action: S.Literal("start"),
    url,
    destination: S.optionalKey(S.NonEmptyString.check(S.isMaxLength(4096))),
  }),
  S.Struct({ action: LiteralKit(["pause", "resume", "retry", "cancel"]), runId: S.optionalKey(id) }),
  S.Struct({ action: S.Literal("autoDownload"), enabled: S.Boolean }),
  S.Struct({
    action: S.Literal("import"),
    autoDownload: S.optionalKey(S.Boolean),
    batch: S.optionalKey(S.String.check(S.isMaxLength(1024 * 1024))),
  }),
]).pipe(
  $I.annoteSchema("MapQueueChange", {
    description: "Start, pause, resume, retry or cancel the shared queue, or set the automatic download choice.",
  })
);
/**
 * Decoded queue change. See {@link MapQueueChange} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapQueueChange = typeof MapQueueChange.Type;

/**
 * Status right after a change. `accepted` is false when the queue was not in a state that allows the change, for
 * example a start while another run is active or paused, or when the change named a run that is not the current one.
 *
 * **Example** (Tell a refused start from an accepted one)
 *
 * ```ts
 * import type { MapQueueResult } from "./PartyMapQueue.model.js"
 * export const refused = (result: MapQueueResult) => !result.accepted
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MapQueueResult = S.Struct({ ...MapQueueStatus.fields, accepted: S.Boolean }).pipe(
  $I.annoteSchema("MapQueueResult", { description: "The queue status after a change and whether it was accepted." })
);
/**
 * Decoded result of a queue change. See {@link MapQueueResult} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MapQueueResult = typeof MapQueueResult.Type;
