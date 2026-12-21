import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { TubeAlfredFailure } from "./TubeAlfred.errors.js";
import { TubeAlfredTranscriptResponse, TubeAlfredUsageResponse } from "./TubeAlfred.model.js";
import { TubeAlfred, TubeAlfredKey } from "./TubeAlfred.service.js";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import type * as Redacted from "effect/Redacted";
import type { TubeAlfredFailureReason, TubeAlfredKeyCheck } from "./TubeAlfred.model.js";

const API = "https://api.tubealfred.com/v1";
const TIMEOUT = "30 seconds";
const DISCARD_TIMEOUT = "5 seconds";

/** Map a documented error status to a failure reason. */
const reasonFor = (status: number): TubeAlfredFailureReason => {
  if (status === 401) return "unauthorized";
  if (status === 402) return "outOfCredits";
  if (status === 403) return "restricted";
  if (status === 429) return "rateLimited";
  return status >= 500 ? "upstream" : "invalidResponse";
};

const failure = (reason: TubeAlfredFailureReason, message: string, status?: number) =>
  TubeAlfredFailure.make({ reason, message, ...(status === undefined ? {} : { status }) });

/**
 * Call TubeAlfred over the Effect HTTP client with the saved key.
 *
 * **Details**
 *
 * One request per transcript, in the first preferred language when one is
 * given, accepting manual or generated captions. The key travels only as a
 * `Redacted` bearer token and never enters a log or an error message.
 *
 * **Example** (Provide the live layer)
 *
 * ```ts
 * import { TubeAlfredLive } from "./TubeAlfred.layer.js"
 * export const layer = TubeAlfredLive
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const TubeAlfredLive = Layer.effect(
  TubeAlfred,
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const keys = yield* TubeAlfredKey;
    const send = (key: Redacted.Redacted<string>, path: string, params: Record<string, string>) =>
      client
        .execute(
          HttpClientRequest.get(`${API}${path}`).pipe(
            HttpClientRequest.bearerToken(key),
            HttpClientRequest.acceptJson,
            HttpClientRequest.setUrlParams(params)
          )
        )
        .pipe(
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.mapError((error) => failure("network", error.message))
        );
    // Status-only answers still release their body, within a short limit of their own.
    const discard = (response: HttpClientResponse.HttpClientResponse) =>
      response.text.pipe(Effect.timeout(DISCARD_TIMEOUT), Effect.ignore);
    // The limit covers the response body too: fetch resolves once headers arrive.
    const bounded = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: TIMEOUT,
          orElse: () => Effect.fail(failure("network", "TubeAlfred did not answer within 30 seconds")),
        })
      );
    return TubeAlfred.of({
      transcript: Effect.fn("TubeAlfred.transcript")(function* (videoId, languages) {
        const key = yield* keys.current;
        if (Option.isNone(key)) return Option.none();
        const language = A.head(languages);
        const response = yield* send(key.value, `/youtube/video/${encodeURIComponent(videoId)}/transcript/fast`, {
          kind: "any",
          ...(Option.isSome(language) ? { language: language.value } : {}),
        });
        // A missing caption track is a 404, which TubeAlfred does not charge.
        if (response.status !== 200) yield* discard(response);
        if (response.status === 404) return Option.none();
        if (response.status !== 200) {
          return yield* failure(reasonFor(response.status), `TubeAlfred answered ${response.status}`, response.status);
        }
        const body = yield* HttpIncomingMessage.schemaBodyJson(TubeAlfredTranscriptResponse)(response).pipe(
          Effect.mapError(() => failure("invalidResponse", "TubeAlfred sent a transcript VidBee cannot read", 200))
        );
        return Option.some(body.data);
      }, bounded),
      check: Effect.fn("TubeAlfred.check")(function* (key) {
        if (Option.isNone(key)) return { status: "missing" } satisfies TubeAlfredKeyCheck;
        return yield* send(key.value, "/billing/usage", {}).pipe(
          Effect.flatMap((response) => {
            if (response.status === 401 || response.status === 403) {
              return discard(response).pipe(Effect.as<TubeAlfredKeyCheck>({ status: "invalid" }));
            }
            if (response.status !== 200) {
              return discard(response).pipe(Effect.as<TubeAlfredKeyCheck>({ status: "unreachable" }));
            }
            return HttpIncomingMessage.schemaBodyJson(TubeAlfredUsageResponse)(response).pipe(
              Effect.map((body): TubeAlfredKeyCheck => ({ status: "valid", balance: body.data.balance }))
            );
          }),
          bounded,
          Effect.orElseSucceed((): TubeAlfredKeyCheck => ({ status: "unreachable" }))
        );
      }),
    });
  })
);
