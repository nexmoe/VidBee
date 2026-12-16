import * as S from "effect/Schema";
import { AccountDraft, AccountPreview, Delta, FailureCode } from "../../../shared/Parties.model.js";

// Only a validated, bounded draft crosses the worker boundary. Document tokens stay in main.
const request = { userData: S.NonEmptyString, draft: AccountDraft };
/**
 * Decode an account correction for the worker. A commit carries the store revision seen in the preview.
 *
 * **Example** (Request the impact of an unlink)
 *
 * ```ts
 * import { Command } from "./PartyChangeWorker.model.js"
 * import * as S from "effect/Schema"
 * export const preview = S.decodeEffect(Command)({
 *   kind: "preview", userData: "/fixture",
 *   draft: { action: "unlink", partyId: "band", accountId: "band-x" }
 * })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Command = S.Union([
  S.Struct({ kind: S.Literal("preview"), ...request }),
  S.Struct({ kind: S.Literal("commit"), ...request, ...Delta.fields }),
]);
/**
 * An account preview or revision-checked commit accepted by the correction worker.
 *
 * @category models
 * @since 0.0.0
 */
export type Command = typeof Command.Type;
/**
 * Validate the worker's summary, committed revision or failure code before resolving the main-process request.
 *
 * **Example** (Check a successful commit)
 *
 * ```ts
 * import { Reply } from "./PartyChangeWorker.model.js"
 * import * as S from "effect/Schema"
 * export const committed = S.is(Reply)({ kind: "committed", revision: 4 })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const Reply = S.Union([
  S.Struct({ kind: S.Literal("preview"), summary: AccountPreview }),
  S.Struct({ kind: S.Literal("committed"), ...Delta.fields }),
  S.Struct({ kind: S.Literal("failed"), code: FailureCode }),
]);
/**
 * A decoded correction result. Preview tokens are issued separately in the requesting document's session.
 *
 * @category models
 * @since 0.0.0
 */
export type Reply = typeof Reply.Type;
