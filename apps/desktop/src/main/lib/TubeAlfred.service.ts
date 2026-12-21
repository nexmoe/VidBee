import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import type { TubeAlfredFailure } from "./TubeAlfred.errors.js";
import type { TubeAlfredKeyCheck, TubeAlfredTranscript } from "./TubeAlfred.model.js";

const $I = $DesktopId.create("main/lib/TubeAlfred.service");

/**
 * The saved TubeAlfred API key, if any. Reading it never logs the value.
 *
 * **Example** (Provide a fixed key)
 *
 * ```ts
 * import { TubeAlfredKey } from "./TubeAlfred.service.js"
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * export const none = TubeAlfredKey.of({ current: Effect.succeed(Option.none()) })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TubeAlfredKey extends Context.Service<
  TubeAlfredKey,
  { readonly current: Effect.Effect<Option.Option<Redacted.Redacted<string>>> }
>()($I`TubeAlfredKey`) {}

/**
 * YouTube caption tracks through TubeAlfred.
 *
 * **Details**
 *
 * `transcript` returns `None` when no key is saved or the video has no
 * captions; TubeAlfred charges neither. Every other outcome without a
 * transcript is a `TubeAlfredFailure`. `check` reads the credit balance,
 * which costs nothing.
 *
 * **Example** (Ask for a transcript)
 *
 * ```ts
 * import { TubeAlfred } from "./TubeAlfred.service.js"
 * export const english = TubeAlfred.use((service) => service.transcript("jNQXAC9IVRw", ["en"]))
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TubeAlfred extends Context.Service<
  TubeAlfred,
  {
    readonly transcript: (
      videoId: string,
      languages: ReadonlyArray<string>
    ) => Effect.Effect<Option.Option<TubeAlfredTranscript>, TubeAlfredFailure>;
    readonly check: (key: Option.Option<Redacted.Redacted<string>>) => Effect.Effect<TubeAlfredKeyCheck>;
  }
>()($I`TubeAlfred`) {}
