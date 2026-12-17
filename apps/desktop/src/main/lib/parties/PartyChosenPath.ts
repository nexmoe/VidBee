import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import * as O from "effect/Option";

const $I = $DesktopId.create("main/lib/parties/PartyChosenPath");

/**
 * An absolute path the caller chose in place of a native file dialog: the file an export writes, the folder media
 * moves to, or the image a portrait is read from. When it is absent, the Desktop driver opens its dialog, as it
 * always has. An agent supplies the path because it cannot answer a native dialog.
 *
 * **Example** (Export to a known file without a dialog)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as O from "effect/Option"
 * import { PartyChosenPath } from "./PartyChosenPath.js"
 * export const withTarget = <A, E, R>(job: Effect.Effect<A, E, R>) =>
 *   Effect.provideService(job, PartyChosenPath, O.some("/tmp/Parties.jsonld"))
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const PartyChosenPath = Context.Reference<O.Option<string>>($I`PartyChosenPath`, {
  defaultValue: O.none,
});
