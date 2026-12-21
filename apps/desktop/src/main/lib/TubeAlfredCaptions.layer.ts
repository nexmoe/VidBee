import { normalizeYouTubeUrl } from "@vidbee/downloader-core/youtube";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { RemoteCaptions } from "./RemoteCaptions.service.js";
import { TubeAlfred } from "./TubeAlfred.service.js";
import type { ExtractedCaptions } from "./RemoteCaptions.service.js";
import type { TubeAlfredTranscript } from "./TubeAlfred.model.js";

/** yt-dlp outcomes TubeAlfred can still answer. A private or removed video (`unavailable`) stays final. */
const RECOVERABLE = HashSet.make("noCaptions", "blocked", "network");
// The shared classifier reads "Sign in to confirm you're not a bot" as unavailable because of
// "sign in"; that is a bot challenge on this connection, which TubeAlfred's fetchers avoid.
const BOT_CHALLENGE = /confirm you['\u2019]re not a bot/i;
const recoverable = (result: ExtractedCaptions) =>
  result.errorCode !== null &&
  (HashSet.has(RECOVERABLE, result.errorCode) ||
    (result.errorCode === "unavailable" && result.error !== null && BOT_CHALLENGE.test(result.error)));

const trackId = (language: string, auto: boolean) => `tubealfred:${language}:${auto ? "auto" : "manual"}`;

/**
 * Express a TubeAlfred transcript as the caption snapshot yt-dlp would have produced.
 *
 * **Details**
 *
 * Times become seconds. Title, author and duration come from the yt-dlp
 * attempt, which reads them even when it finds no captions. Empty lines are
 * dropped; a transcript without lines yields `None`.
 *
 * **Example** (Convert a one-line transcript)
 *
 * ```ts
 * import { tubeAlfredSnapshot } from "./TubeAlfredCaptions.layer.js"
 * import * as Option from "effect/Option"
 * const base = { author: "", duration: 19, error: null, errorCode: "noCaptions" as const, segments: [], selectedTrackId: "", status: "error" as const, title: "Zoo", tracks: [], updatedAt: 0 }
 * const snapshot = tubeAlfredSnapshot(base, { video_id: "jNQXAC9IVRw", language_code: "en", is_auto_generated: false, transcript: [{ text: "Hi", start_ms: 1200, end_ms: 3360.5 }], available_tracks: [] }, 5)
 * Option.map(snapshot, (value) => value.segments[0]?.start) // => Option.some(1.2)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tubeAlfredSnapshot: {
  (transcript: TubeAlfredTranscript, now: number): (base: ExtractedCaptions) => Option.Option<ExtractedCaptions>;
  (base: ExtractedCaptions, transcript: TubeAlfredTranscript, now: number): Option.Option<ExtractedCaptions>;
} = dual(
  3,
  (base: ExtractedCaptions, transcript: TubeAlfredTranscript, now: number): Option.Option<ExtractedCaptions> => {
    const segments = A.flatMap(transcript.transcript, (segment) => {
      const text = Str.trim(segment.text);
      const start = Math.round(segment.start_ms) / 1000;
      const end = Math.round(segment.end_ms) / 1000;
      return Str.isNonEmpty(text) && end > start ? [{ start, end, text }] : [];
    });
    if (!A.isArrayNonEmpty(segments)) return Option.none();
    const selected = trackId(transcript.language_code, transcript.is_auto_generated);
    const offered = A.map(transcript.available_tracks, (track) => ({
      auto: track.kind === "auto",
      id: trackId(track.language_code, track.kind === "auto"),
      label: track.language_code,
      language: track.language_code,
    }));
    const tracks = A.some(offered, (track) => track.id === selected)
      ? offered
      : A.prepend(offered, {
          auto: transcript.is_auto_generated,
          id: selected,
          label: transcript.language_code,
          language: transcript.language_code,
        });
    return Option.some({
      ...base,
      status: "completed",
      error: null,
      errorCode: null,
      segments,
      selectedTrackId: selected,
      tracks,
      updatedAt: now,
    });
  }
);

/**
 * Wrap a caption extractor so YouTube videos fall back to TubeAlfred.
 *
 * **Details**
 *
 * yt-dlp runs first because it is free. TubeAlfred is asked only for a
 * YouTube video URL whose yt-dlp attempt found no captions, was blocked, or
 * failed on the network. When TubeAlfred has nothing either (no key, no
 * captions, out of credits, or an error) the yt-dlp result is returned
 * unchanged, so callers keep their existing error handling.
 *
 * **Example** (Layer over the yt-dlp extractor)
 *
 * ```ts
 * import { tubeAlfredCaptionsLayer } from "./TubeAlfredCaptions.layer.js"
 * export const layer = tubeAlfredCaptionsLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const tubeAlfredCaptionsLayer = Layer.effect(
  RemoteCaptions,
  Effect.gen(function* () {
    const inner = yield* RemoteCaptions;
    const tubeAlfred = yield* TubeAlfred;
    return RemoteCaptions.of({
      extract: Effect.fnUntraced(function* (url, options) {
        const first = yield* inner.extract(url, options);
        if (first.status === "completed" || !recoverable(first)) return first;
        const video = normalizeYouTubeUrl(url);
        const aborted = () => options.signal?.aborted === true;
        if (video === null || video.kind !== "video" || aborted()) return first;
        const language = options.language ?? "";
        const languages = language.length > 0 ? [language] : (options.languages ?? []);
        const lookup = tubeAlfred.transcript(video.id, languages).pipe(
          Effect.catchTag("TubeAlfredFailure", (error) =>
            Effect.logWarning("TubeAlfred returned no transcript", {
              reason: error.reason,
              status: error.status,
            }).pipe(Effect.as(Option.none<TubeAlfredTranscript>()))
          )
        );
        // Callers cancel through `signal` or by killing the child `onProcess` gave them.
        // The lookup stands in for that child, so either one interrupts the request.
        const cancelled = Effect.callback<Option.Option<TubeAlfredTranscript>>((resume) => {
          const stop = () => resume(Effect.succeedNone);
          options.onProcess?.({ kill: stop });
          options.signal?.addEventListener("abort", stop, { once: true });
          return Effect.sync(() => options.signal?.removeEventListener("abort", stop));
        });
        const found = yield* Effect.raceFirst(lookup, cancelled);
        if (Option.isNone(found) || aborted()) return first;
        const now = yield* Clock.currentTimeMillis;
        return Option.getOrElse(tubeAlfredSnapshot(first, found.value, now), () => first);
      }),
    });
  })
);
