import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import { TubeAlfredFailureReason } from "./TubeAlfred.model.js";

const $I = $DesktopId.create("main/lib/TubeAlfred.errors");

/**
 * A TubeAlfred request that returned no transcript for a reason other than missing captions.
 *
 * **Example** (Build an out-of-credits failure)
 *
 * ```ts
 * import { TubeAlfredFailure } from "./TubeAlfred.errors.js"
 * const failure = TubeAlfredFailure.make({ reason: "outOfCredits", status: 402, message: "No credits" })
 * failure.reason // => "outOfCredits"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class TubeAlfredFailure extends S.TaggedError<TubeAlfredFailure, { readonly brand: unique symbol }>()(
  "TubeAlfredFailure",
  {
    reason: TubeAlfredFailureReason,
    status: S.optionalKey(S.Finite),
    message: S.String,
  },
  $I.annoteError("TubeAlfredFailure", { description: "TubeAlfred returned no transcript." })
) {}
