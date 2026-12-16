import * as S from "effect/Schema";

const ReadFailure = S.Literals(["changed", "missing", "unavailable"]);
const Digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));

/**
 * One request to read the next bounded chunk of a file whose path and physical version must still match.
 *
 * @category models
 * @since 0.0.0
 */
export type Chunk = {
  readonly kind: "chunk";
  readonly id: number;
  readonly path: string;
  readonly stamp: string;
};

/**
 * A chunk request, a reset that closes the current file, or a terminal stop.
 *
 * @category models
 * @since 0.0.0
 */
export type Command = Chunk | { readonly kind: "reset" } | { readonly kind: "stop" };

/**
 * Decode a reader response. A completed read must include an exact lowercase SHA-256 digest.
 *
 * **Example** (Check that a partial read still needs work)
 *
 * ```ts
 * import { Reply } from "./PartyFilesWorker.model.js"
 * import * as S from "effect/Schema"
 * export const needsNextChunk = S.is(Reply)({ kind: "more" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Reply = S.Union([
  S.Struct({ kind: S.Literal("more") }),
  S.Struct({ kind: S.Literal("idle") }),
  S.Struct({ kind: S.Literal("verified"), digest: Digest }),
  S.Struct({ kind: S.Literal("failed"), code: ReadFailure }),
]);
/**
 * An idle, partial, successful or failed response from the file reader.
 *
 * @category models
 * @since 0.0.0
 */
export type Reply = typeof Reply.Type;
/**
 * A changed, missing or inaccessible file. Native filesystem errors stay within the worker.
 *
 * @category models
 * @since 0.0.0
 */
export type ReadFailure = typeof ReadFailure.Type;
