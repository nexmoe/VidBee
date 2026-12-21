import { expect, layer } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { RemoteCaptions } from "../../src/main/lib/RemoteCaptions.service.js";
import { TubeAlfredFailure } from "../../src/main/lib/TubeAlfred.errors.js";
import { TubeAlfredLive } from "../../src/main/lib/TubeAlfred.layer.js";
import { TubeAlfred, TubeAlfredKey } from "../../src/main/lib/TubeAlfred.service.js";
import { tubeAlfredCaptionsLayer } from "../../src/main/lib/TubeAlfredCaptions.layer.js";
import type { CaptionExtractOptions, ExtractedCaptions } from "../../src/main/lib/RemoteCaptions.service.js";
import type { TubeAlfredTranscript } from "../../src/main/lib/TubeAlfred.model.js";

const KEY = "ta_live_fixture";

/** What the fake API answers next and what it saw; each test sets it first. */
const api = {
  status: 200,
  body: {} as unknown,
  key: Option.some(KEY) as Option.Option<string>,
  /** Send headers, then never finish the body. */
  stall: false,
  seen: [] as Array<{ url: string; authorization: string | undefined }>,
};
const answer = (status: number, body: unknown, key: Option.Option<string> = Option.some(KEY)) =>
  Effect.sync(() => {
    api.status = status;
    api.body = body;
    api.key = key;
    api.stall = false;
    api.seen = [];
  });

const transport = HttpClient.make((request, url) =>
  Effect.sync(() => {
    api.seen.push({ url: url.toString(), authorization: request.headers.authorization });
    const body = api.stall
      ? new Response(new ReadableStream({ start: () => undefined }), { status: 200 })
      : Response.json(api.body, { status: api.status });
    return HttpClientResponse.fromWeb(request, body);
  })
);
const fakeKey = TubeAlfredKey.of({ current: Effect.sync(() => Option.map(api.key, (key) => Redacted.make(key))) });

const transcriptBody = {
  status: "success",
  data: {
    video_id: "jNQXAC9IVRw",
    language_code: "en",
    is_auto_generated: false,
    transcript: [
      { text: "All right, so here we are", start_ms: "1200", end_ms: "3360.0000000000005", start_time_text: "0:01" },
      { text: "  ", start_ms: "3400", end_ms: "3500", start_time_text: "0:03" },
    ],
    available_tracks: [
      { language_code: "en", language_name: "English", kind: "manual", is_translatable: true },
      { language_code: "de", language_name: "German", kind: "manual", is_translatable: true },
    ],
  },
};

layer(
  TubeAlfredLive.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, transport)),
    Layer.provide(Layer.succeed(TubeAlfredKey, fakeKey))
  )
)("TubeAlfred HTTP layer", (it) => {
  it.effect("reads string and decimal caption times with a bearer key", () =>
    Effect.gen(function* () {
      yield* answer(200, transcriptBody);
      const found = yield* TubeAlfred.use((service) => service.transcript("jNQXAC9IVRw", ["en"]));
      expect(Option.map(found, (value) => value.transcript[0]?.end_ms)).toEqual(Option.some(3360.0000000000005));
      expect(api.seen).toEqual([
        {
          url: "https://api.tubealfred.com/v1/youtube/video/jNQXAC9IVRw/transcript/fast?kind=any&language=en",
          authorization: `Bearer ${KEY}`,
        },
      ]);
    })
  );

  it.effect("treats a missing caption track as no transcript, not a failure", () =>
    Effect.gen(function* () {
      yield* answer(404, { code: "YOUTUBE_VIDEO_NOT_FOUND", message: "This video is unavailable" });
      const found = yield* TubeAlfred.use((service) => service.transcript("AAAAAAAAAA_", []));
      expect(found).toEqual(Option.none());
    })
  );

  it.effect("skips the request entirely without a saved key", () =>
    Effect.gen(function* () {
      yield* answer(200, transcriptBody, Option.none());
      const found = yield* TubeAlfred.use((service) => service.transcript("jNQXAC9IVRw", ["en"]));
      expect(found).toEqual(Option.none());
      expect(api.seen).toEqual([]);
    })
  );

  it.effect("names an empty wallet and keeps the key out of the error", () =>
    Effect.gen(function* () {
      yield* answer(402, { message: "Team wallet is out of credits" });
      const error = yield* Effect.flip(TubeAlfred.use((service) => service.transcript("jNQXAC9IVRw", [])));
      expect([error.reason, error.status, Str.includes(KEY)(error.message)]).toEqual(["outOfCredits", 402, false]);
    })
  );

  it.effect("times out a body that stalls after the headers", () =>
    Effect.gen(function* () {
      yield* answer(200, transcriptBody);
      api.stall = true;
      const fiber = yield* Effect.forkChild(
        TubeAlfred.use((service) => service.transcript("jNQXAC9IVRw", ["en"])).pipe(Effect.flip)
      );
      yield* TestClock.adjust("31 seconds");
      const error = yield* Fiber.join(fiber);
      expect([error.reason, error.message]).toEqual(["network", "TubeAlfred did not answer within 30 seconds"]);
    })
  );

  it.effect("checks a key through the free usage endpoint", () =>
    Effect.gen(function* () {
      const key = Option.some(Redacted.make(KEY));
      yield* answer(200, { data: { balance: 49, lifetime_credited: 50 } });
      const valid = yield* TubeAlfred.use((service) => service.check(key));
      expect(valid).toEqual({ status: "valid", balance: 49 });
      expect(A.map(api.seen, (request) => request.url)).toEqual(["https://api.tubealfred.com/v1/billing/usage"]);
      yield* answer(401, { message: "Invalid or missing API key." });
      const invalid = yield* TubeAlfred.use((service) => service.check(key));
      expect(invalid).toEqual({ status: "invalid" });
      const missing = yield* TubeAlfred.use((service) => service.check(Option.none()));
      expect(missing).toEqual({ status: "missing" });
    })
  );
});

const ytDlpResult = (errorCode: ExtractedCaptions["errorCode"]): ExtractedCaptions => ({
  author: "jawed",
  duration: 19,
  error: errorCode === null ? null : "No captions available",
  errorCode,
  segments: [],
  selectedTrackId: "",
  status: errorCode === null ? "completed" : "error",
  title: "Me at the zoo",
  tracks: [],
  updatedAt: 0,
});

const transcript: TubeAlfredTranscript = {
  video_id: "jNQXAC9IVRw",
  language_code: "en",
  is_auto_generated: true,
  transcript: [{ text: "All right", start_ms: 1200, end_ms: 3360.4 }],
  available_tracks: [],
};

/** The yt-dlp result and TubeAlfred answer the fallback sees next; each test sets them first. */
const fallback = {
  inner: ytDlpResult("noCaptions"),
  answer: Effect.succeedNone as Effect.Effect<Option.Option<TubeAlfredTranscript>, TubeAlfredFailure>,
  asked: [] as string[],
};
const given = (
  inner: ExtractedCaptions,
  result: Effect.Effect<Option.Option<TubeAlfredTranscript>, TubeAlfredFailure>
) =>
  Effect.sync(() => {
    fallback.inner = inner;
    fallback.answer = result;
    fallback.asked = [];
  });
/** Aborted by the cancellation test; built outside Effect code because the caller owns it. */
const controller = new AbortController();
const extract = (url: string, options: CaptionExtractOptions = {}) =>
  RemoteCaptions.use((service) => service.extract(url, { languages: ["en"], ...options }));

layer(
  tubeAlfredCaptionsLayer.pipe(
    Layer.provide(
      Layer.succeed(
        RemoteCaptions,
        RemoteCaptions.of({
          extract: Effect.fn("RemoteCaptions.extract")(function* () {
            return fallback.inner;
          }),
        })
      )
    ),
    Layer.provide(
      Layer.succeed(
        TubeAlfred,
        TubeAlfred.of({
          transcript: Effect.fn("TubeAlfred.transcript")(function* (videoId: string) {
            fallback.asked.push(videoId);
            return yield* fallback.answer;
          }),
          check: Effect.fn("TubeAlfred.check")(function* () {
            return yield* Effect.die("unused");
          }),
        })
      )
    )
  )
)("TubeAlfred caption fallback", (it) => {
  it.effect("fills a YouTube video yt-dlp found no captions for", () =>
    Effect.gen(function* () {
      yield* given(ytDlpResult("noCaptions"), Effect.succeedSome(transcript));
      const result = yield* extract("https://youtu.be/jNQXAC9IVRw?si=share");
      expect(fallback.asked).toEqual(["jNQXAC9IVRw"]);
      expect([result.status, result.errorCode, result.title]).toEqual(["completed", null, "Me at the zoo"]);
      expect(result.segments).toEqual([{ start: 1.2, end: 3.36, text: "All right" }]);
      expect(result.tracks).toEqual([{ auto: true, id: "tubealfred:en:auto", label: "en", language: "en" }]);
      expect(result.selectedTrackId).toBe("tubealfred:en:auto");
    })
  );

  it.effect("leaves completed, unavailable and non-YouTube results alone", () =>
    Effect.gen(function* () {
      for (const [inner, url] of [
        [ytDlpResult(null), "https://www.youtube.com/watch?v=jNQXAC9IVRw"],
        [ytDlpResult("unavailable"), "https://www.youtube.com/watch?v=jNQXAC9IVRw"],
        [ytDlpResult("noCaptions"), "https://vimeo.com/76979871"],
        [ytDlpResult("noCaptions"), "https://www.youtube.com/@YouTube"],
      ] as const) {
        yield* given(inner, Effect.succeedSome(transcript));
        const result = yield* extract(url);
        expect(result).toEqual(inner);
        expect(fallback.asked).toEqual([]);
      }
    })
  );

  it.effect("treats a bot challenge as blocked but keeps private videos final", () =>
    Effect.gen(function* () {
      const url = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
      for (const message of [
        "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot. Use --cookies-from-browser",
        "ERROR: [youtube] jNQXAC9IVRw: Sign in to confirm you\u2019re not a bot",
      ]) {
        yield* given({ ...ytDlpResult("unavailable"), error: message }, Effect.succeedSome(transcript));
        const filled = yield* extract(url);
        expect(filled.status).toBe("completed");
      }
      const privateVideo = { ...ytDlpResult("unavailable"), error: "ERROR: [youtube] jNQXAC9IVRw: Private video" };
      yield* given(privateVideo, Effect.succeedSome(transcript));
      const kept = yield* extract(url);
      expect(kept).toEqual(privateVideo);
      expect(fallback.asked).toEqual([]);
    })
  );

  it.effect("returns the yt-dlp result when TubeAlfred has nothing or fails", () =>
    Effect.gen(function* () {
      const inner = ytDlpResult("blocked");
      yield* given(inner, Effect.succeedNone);
      const empty = yield* extract("https://www.youtube.com/watch?v=jNQXAC9IVRw");
      expect(empty).toEqual(inner);
      yield* given(inner, Effect.fail(TubeAlfredFailure.make({ reason: "outOfCredits", message: "empty" })));
      const failed = yield* extract("https://www.youtube.com/watch?v=jNQXAC9IVRw");
      expect(failed).toEqual(inner);
      expect(fallback.asked).toEqual(["jNQXAC9IVRw"]);
    })
  );

  it.effect("stops the lookup when the caller kills its child or aborts", () =>
    Effect.gen(function* () {
      const inner = ytDlpResult("network");
      const url = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
      yield* given(inner, Effect.never);
      const children: Array<{ kill: () => void }> = [];
      const killed = yield* Effect.forkChild(extract(url, { onProcess: (child) => children.push(child) }));
      while (A.isReadonlyArrayEmpty(children)) yield* Effect.yieldNow;
      for (const child of children) child.kill();
      const afterKill = yield* Fiber.join(killed);
      expect(afterKill).toEqual(inner);

      const aborted = yield* Effect.forkChild(extract(url, { signal: controller.signal }));
      while (A.isReadonlyArrayEmpty(fallback.asked) || fallback.asked.length < 2) yield* Effect.yieldNow;
      controller.abort();
      const afterAbort = yield* Fiber.join(aborted);
      expect(afterAbort).toEqual(inner);
    })
  );
});
