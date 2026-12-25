import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/PartyMaintenance.model");
const count = S.Int.check(S.isGreaterThanOrEqualTo(0)).pipe(
  $I.annoteSchema("count", { description: "A nonnegative file count or timestamp in milliseconds." })
);
/** What the operation works on. Work on the whole library, or behind a confirmation token, names nothing. */
const subject = { partyId: S.optionalKey(S.String), accountId: S.optionalKey(S.String) };

/**
 * Library work that holds every other Parties operation until it is done.
 *
 * **Example** (Recognize work that replaces the library)
 *
 * ```ts
 * import type { MaintenanceKind } from "./PartyMaintenance.model.js"
 * export const replacesLibrary = (kind: MaintenanceKind) => kind === "restore"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MaintenanceKind = LiteralKit([
  "applyAccounts",
  "forget",
  "clearIgnore",
  "moveMedia",
  "setFolder",
  "backup",
  "restore",
  "retry",
]).pipe(
  $I.annoteSchema("MaintenanceKind", { description: "The operation that holds the whole party library while it runs." })
);
/**
 * Decoded maintenance operation. See {@link MaintenanceKind} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MaintenanceKind = typeof MaintenanceKind.Type;

/**
 * The maintenance operation at the head of the line. It is `waiting` while earlier reads and writes finish.
 *
 * **Example** (Describe current work)
 *
 * ```ts
 * import type { Maintenance } from "./PartyMaintenance.model.js"
 * export const describe = (work: Maintenance) => `${work.kind} ${work.state}`
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Maintenance = S.Struct({
  kind: MaintenanceKind,
  state: LiteralKit(["waiting", "running"]),
  since: count,
  ...subject,
}).pipe(
  $I.annoteSchema("Maintenance", {
    description: "The maintenance operation in progress, its party or account, and when it was requested.",
  })
);
/**
 * Decoded maintenance operation in progress. See {@link Maintenance} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type Maintenance = typeof Maintenance.Type;

/**
 * How one maintenance operation ended. It stays readable until the app closes or newer results replace it, so a caller
 * that stopped waiting can still learn the result. `notStarted` means that the caller left before the operation got the
 * library, so nothing was changed. `error` holds a Parties failure code.
 *
 * **Example** (Check for files that stayed behind)
 *
 * ```ts
 * import type { MaintenanceOutcome } from "./PartyMaintenance.model.js"
 * export const complete = (last: MaintenanceOutcome) => last.result === "done" && (last.incomplete ?? 0) === 0
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MaintenanceOutcome = S.Struct({
  kind: MaintenanceKind,
  ...subject,
  requestedAt: count,
  startedAt: S.optionalKey(count),
  finishedAt: count,
  result: LiteralKit(["done", "cancelled", "failed", "notStarted"]),
  error: S.optionalKey(S.String),
  moved: S.optionalKey(count),
  incomplete: S.optionalKey(count),
  kept: S.optionalKey(count),
}).pipe(
  $I.annoteSchema("MaintenanceOutcome", {
    description: "The result of one maintenance operation with its party, file counts or failure code.",
  })
);
/**
 * Decoded result of one maintenance operation. See {@link MaintenanceOutcome} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type MaintenanceOutcome = typeof MaintenanceOutcome.Type;
