import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/TubeAlfred.model");

/** TubeAlfred sends caption times as numbers or as decimal strings such as `"3360.0000000000005"`. */
const Milliseconds = S.Union([S.Finite, S.FiniteFromString]);

/**
 * Caption kinds TubeAlfred reports for a YouTube track.
 *
 * **Example** (Check a track kind)
 *
 * ```ts
 * import { TubeAlfredTrackKind } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.is(TubeAlfredTrackKind)("auto") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredTrackKind = LiteralKit(["manual", "auto"]).pipe(
  $I.annoteSchema("TubeAlfredTrackKind", { description: "Whether a YouTube caption track was uploaded or generated." })
);
/** Caption track kind: uploaded (`manual`) or generated (`auto`).
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredTrackKind = typeof TubeAlfredTrackKind.Type;

/**
 * One timed caption line from the TubeAlfred transcript endpoint.
 *
 * **Example** (Decode string times)
 *
 * ```ts
 * import { TubeAlfredSegment } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.decodeUnknownSync(TubeAlfredSegment)({ text: "Hi", start_ms: "1200", end_ms: "3360.5" }).end_ms // => 3360.5
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredSegment = S.Struct({
  text: S.String,
  start_ms: Milliseconds,
  end_ms: Milliseconds,
}).pipe($I.annoteSchema("TubeAlfredSegment", { description: "One timed YouTube caption line." }));
/** One decoded caption line with times in milliseconds.
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredSegment = typeof TubeAlfredSegment.Type;

/**
 * A caption track the video offers.
 *
 * **Example** (Decode an available track)
 *
 * ```ts
 * import { TubeAlfredTrack } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.decodeUnknownSync(TubeAlfredTrack)({ language_code: "de", kind: "manual" }).language_code // => "de"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredTrack = S.Struct({
  language_code: S.String,
  kind: TubeAlfredTrackKind,
}).pipe($I.annoteSchema("TubeAlfredTrack", { description: "A YouTube caption track offered by the video." }));
/** One decoded available caption track.
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredTrack = typeof TubeAlfredTrack.Type;

/**
 * The selected caption track of one YouTube video.
 *
 * **Example** (Decode a transcript)
 *
 * ```ts
 * import { TubeAlfredTranscript } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * const transcript = S.decodeUnknownSync(TubeAlfredTranscript)({
 *   video_id: "jNQXAC9IVRw",
 *   language_code: "en",
 *   is_auto_generated: false,
 *   transcript: [{ text: "Hi", start_ms: "0", end_ms: "900" }],
 *   available_tracks: [{ language_code: "en", kind: "manual" }],
 * })
 * transcript.transcript.length // => 1
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredTranscript = S.Struct({
  video_id: S.String,
  language_code: S.String,
  is_auto_generated: S.Boolean,
  transcript: S.Array(TubeAlfredSegment),
  available_tracks: S.Array(TubeAlfredTrack).pipe(S.withDecodingDefault(Effect.succeed([]))),
}).pipe($I.annoteSchema("TubeAlfredTranscript", { description: "The selected caption track of one YouTube video." }));
/** Decoded transcript payload for one video.
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredTranscript = typeof TubeAlfredTranscript.Type;

/**
 * The success envelope around a transcript.
 *
 * **Example** (Read the payload)
 *
 * ```ts
 * import { TubeAlfredTranscriptResponse } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.is(TubeAlfredTranscriptResponse)({}) // => false
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredTranscriptResponse = S.Struct({
  status: S.Literal("success"),
  data: TubeAlfredTranscript,
}).pipe($I.annoteSchema("TubeAlfredTranscriptResponse", { description: "TubeAlfred success envelope." }));

/**
 * Why a TubeAlfred request produced no transcript.
 *
 * **Details**
 *
 * The reasons follow the documented statuses: 401 `unauthorized`, 402
 * `outOfCredits`, 403 `restricted`, 429 `rateLimited`, 5xx `upstream`. A 404
 * is not a failure: it means the video has no captions.
 *
 * **Example** (Check a reason)
 *
 * ```ts
 * import { TubeAlfredFailureReason } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.is(TubeAlfredFailureReason)("outOfCredits") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredFailureReason = LiteralKit([
  "unauthorized",
  "outOfCredits",
  "restricted",
  "rateLimited",
  "upstream",
  "invalidResponse",
  "network",
]).pipe($I.annoteSchema("TubeAlfredFailureReason", { description: "Why TubeAlfred returned no transcript." }));
/** Why a TubeAlfred call produced no usable transcript.
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredFailureReason = typeof TubeAlfredFailureReason.Type;

/**
 * Whether a configured key works, from a request that TubeAlfred does not charge.
 *
 * **Example** (Check a status)
 *
 * ```ts
 * import { TubeAlfredKeyStatus } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.is(TubeAlfredKeyStatus)("valid") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredKeyStatus = LiteralKit(["missing", "valid", "invalid", "unreachable"]).pipe(
  $I.annoteSchema("TubeAlfredKeyStatus", { description: "Result of checking the saved TubeAlfred key." })
);
/** Outcome of checking the saved TubeAlfred key.
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredKeyStatus = typeof TubeAlfredKeyStatus.Type;

/**
 * The part of `GET /v1/billing/usage` VidBee reads: the team's credit balance.
 *
 * **Example** (Read the balance)
 *
 * ```ts
 * import { TubeAlfredUsageResponse } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.decodeUnknownSync(TubeAlfredUsageResponse)({ data: { balance: 49 } }).data.balance // => 49
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredUsageResponse = S.Struct({
  data: S.Struct({ balance: S.Finite }),
}).pipe(
  $I.annoteSchema("TubeAlfredUsageResponse", { description: "TubeAlfred billing usage, reduced to the balance." })
);

/**
 * Outcome of a key check, with the credit balance when the key works.
 *
 * **Example** (A working key)
 *
 * ```ts
 * import { TubeAlfredKeyCheck } from "./TubeAlfred.model.js"
 * import * as S from "effect/Schema"
 * S.is(TubeAlfredKeyCheck)({ status: "valid", balance: 49 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const TubeAlfredKeyCheck = S.Struct({
  status: TubeAlfredKeyStatus,
  balance: S.optionalKey(S.Finite),
}).pipe($I.annoteSchema("TubeAlfredKeyCheck", { description: "Saved TubeAlfred key status and credit balance." }));
/** Decoded key check: status and, when valid, the credit balance.
 *
 * @category models
 * @since 0.0.0
 */
export type TubeAlfredKeyCheck = typeof TubeAlfredKeyCheck.Type;
