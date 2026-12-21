import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { pipe } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { HostFailure } from "./Downloader.errors.js";
import { DownloadProcess } from "./DownloadProcess.service.js";
import { DownloadTiming } from "./DownloadTiming.service.js";
import { youTubeWatchUrl } from "./youtube.js";
import { normalizeBrowserCookiesSettingForYtDlp } from "./yt-dlp-args.js";
import type { ProcessRun } from "./DownloadProcess.service.js";
import type { GalleryDlProfileMapRuntime } from "./gallery-dl-json-run.js";
import type { SocialMappedItem } from "./ProfilePersistence.model.js";
import type { DownloadRuntimeSettings } from "./types.js";

/** A refresh stops after this many already-mapped videos in a row, like the other incremental mappers. */
const KNOWN_RUN_STOP = 12;
const MAX_LINE = 100_000;
/** yt-dlp names a tab the channel does not have; that tab is complete and empty. */
const MISSING_TAB = /does not have an? (?:videos|shorts|streams|live) tab/i;
const AUTH_REQUIRED = /Sign in to confirm|not a bot|--cookies/i;
const ERROR_LINE = /^ERROR:\s*(?:\[[^\]]+\]\s*)?(.+)$/;

const json = S.fromJsonString(S.Unknown);
const record = S.Record(S.String, S.Unknown);

export interface YouTubeChannelMapOptions {
  /** Video ids already saved for this tab; set only for a refresh of a complete map. */
  readonly knownIds?: readonly string[] | undefined;
  /** Receives the signed profile picture URL at most once per map. */
  readonly profilePicture?: ((pictureUrl: string) => void) | undefined;
}

export interface YouTubeChannelMapResult {
  readonly authRequired?: boolean | undefined;
  readonly complete: boolean;
  readonly error?: string | undefined;
}

/** Listing arguments: flat entries streamed as each page arrives, with dates YouTube shows as "2 weeks ago". */
const listingArgs = Effect.fn("YouTube.listingArgs")(function* (
  url: string,
  settings: DownloadRuntimeSettings | undefined
) {
  const args = [
    "--ignore-config",
    "--flat-playlist",
    "--lazy-playlist",
    "--dump-json",
    "--print",
    "playlist:%(.{thumbnails})j",
    "--no-progress",
    "--encoding",
    "utf-8",
    "--extractor-args",
    "youtubetab:approximate_date",
  ];
  const proxy = settings?.proxy === undefined ? "" : Str.trim(settings.proxy);
  if (proxy !== "") args.push("--proxy", proxy);
  const browser = yield* normalizeBrowserCookiesSettingForYtDlp(settings?.browserForCookies);
  if (browser !== "" && browser !== "none") args.push("--cookies-from-browser", browser);
  const cookiesPath = settings?.cookiesPath === undefined ? "" : Str.trim(settings.cookiesPath);
  if (cookiesPath !== "") args.push("--cookies", cookiesPath);
  args.push(url);
  return args;
});

const ChannelRecord = S.Struct({
  thumbnails: S.Array(S.Struct({ id: S.optional(S.String), url: S.String })),
});
/** The channel record follows the last entry. Ask for a 400-pixel picture in place of the original upload. */
const channelPicture = (entry: unknown): string | undefined =>
  pipe(
    S.decodeUnknownOption(ChannelRecord)(entry),
    Option.flatMap(({ thumbnails }) => A.findFirst(thumbnails, ({ id }) => id === "avatar_uncropped")),
    Option.map(({ url }) => Str.replace(/=s0$/, "=s400")(url)),
    Option.getOrUndefined
  );

/** One flat listing entry as a mapped video, or null for anything that is not a published upload. */
const mappedVideo = (owner: string, entry: { readonly [key: string]: unknown }): SocialMappedItem | null => {
  const id = entry.id;
  const key = entry.ie_key ?? entry.extractor_key;
  // An upcoming premiere or stream has no media yet; a later map lists it once it airs.
  if (key !== "Youtube" || typeof id !== "string" || entry.live_status === "is_upcoming") return null;
  const url = youTubeWatchUrl(id);
  if (url === null) return null;
  const item: SocialMappedItem = { id, url, author: owner, images: 0, videos: 1 };
  if (typeof entry.title === "string" && Str.trim(entry.title) !== "") item.title = Str.trim(entry.title);
  const timestamp = entry.timestamp ?? entry.release_timestamp;
  if (typeof timestamp === "number" && Number.isInteger(timestamp) && timestamp > 0)
    item.publishedAt = timestamp * 1000;
  return item;
};

/**
 * Lists one channel tab (Videos, Shorts or Live) with yt-dlp and streams each
 * video's watch page. Nothing is downloaded and no media URLs are kept.
 */
export const mapYouTubeChannel = Effect.fn("YouTube.map")(function* (
  url: string,
  owner: string,
  resolveYtDlpPath: () => string,
  admission: GalleryDlProfileMapRuntime["admission"],
  settings: DownloadRuntimeSettings | undefined,
  signal: AbortSignal,
  onItem: (item: SocialMappedItem) => Effect.Effect<void>,
  options: YouTubeChannelMapOptions = {}
) {
  const release = yield* admission?.acquire(url, signal) ?? Effect.undefined;
  return yield* Effect.gen(function* () {
    if (signal.aborted) return { complete: false } satisfies YouTubeChannelMapResult;
    const process = yield* DownloadProcess;
    const timing = yield* DownloadTiming;
    const argv = yield* listingArgs(url, settings);
    const known = HashSet.fromIterable(options.knownIds ?? []);
    const lines = yield* Queue.make<string | null>();
    const closed = yield* Deferred.make<number | null, HostFailure>();
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    const errorDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
    let pending = "";
    let errorPending = "";
    let lastError: string | undefined;
    let lastCrAt: number | undefined;
    let stdoutEnded = false;
    let exitCode: number | null = null;
    let stoppedEarly = false;
    let run: ProcessRun | undefined;
    const abort = Effect.fn("YouTube.abort")(() =>
      run === undefined ? Effect.void : run.signalChild("SIGTERM").pipe(Effect.orDie)
    );
    const consume = Effect.fn("YouTube.consume")(function* (chunk: string) {
      const now = yield* Clock.currentTimeMillis;
      for (const character of chunk) {
        if (character === "\n" && lastCrAt !== undefined && now - lastCrAt <= 100) {
          lastCrAt = undefined;
          continue;
        }
        if (character === "\r" || character === "\n") {
          yield* Queue.offer(lines, pending);
          pending = "";
          lastCrAt = character === "\r" ? now : undefined;
        } else {
          lastCrAt = undefined;
          pending += character;
        }
      }
    });
    /** Keeps yt-dlp's last `ERROR:` line, the reason a listing stopped. */
    const consumeError = (chunk: string, final: boolean): void => {
      const parts = Str.split(errorPending + chunk, /\r?\n|\r/);
      errorPending = final ? "" : A.lastNonEmpty(parts);
      for (const part of final ? parts : A.initNonEmpty(parts)) {
        const match = ERROR_LINE.exec(Str.trim(part));
        if (match?.[1] !== undefined) lastError = Str.trim(match[1]);
      }
    };
    const end = Effect.fn("YouTube.end")(function* () {
      if (stdoutEnded) return;
      stdoutEnded = true;
      yield* consume(decoder.decode());
      if (pending !== "") yield* Queue.offer(lines, pending);
      pending = "";
      yield* Queue.offer(lines, null);
    });
    const acquired = yield* process.start(
      {
        command: resolveYtDlpPath(),
        argv,
        env: undefined,
        extendEnv: true,
        cwd: undefined,
        detached: false,
        windowsHide: false,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
      {
        abort: abort(),
        emit: Effect.fn("YouTube.event")(function* (event) {
          if (event._tag === "stdout") yield* consume(decoder.decode(event.chunk, { stream: true }));
          else if (event._tag === "stdoutEnd") yield* end();
          else if (event._tag === "stderr") consumeError(errorDecoder.decode(event.chunk, { stream: true }), false);
          else if (event._tag === "stderrEnd") consumeError(errorDecoder.decode(), true);
          else if (event._tag === "rawExit") exitCode = event.code;
          else if (event._tag === "nativeExit" && event.result._tag === "ExitCode") exitCode = event.result.code;
          else if (event._tag === "rawError")
            yield* Deferred.fail(
              closed,
              HostFailure.make({
                operation: "youtube.spawn",
                legacyMessage: event.error instanceof Error ? event.error.message : String(event.error),
                cause: event.error,
              })
            );
          else if (event._tag === "complete") {
            yield* end();
            consumeError(errorDecoder.decode(), true);
            if (event.outcome._tag === "Raw") yield* Deferred.succeed(closed, event.outcome.code);
            else if (event.outcome.result._tag === "ExitCode")
              yield* Deferred.succeed(closed, event.outcome.result.code);
            else
              yield* Deferred.fail(
                closed,
                HostFailure.make({
                  operation: "youtube.process",
                  legacyMessage: event.outcome.result.error.message,
                  cause: event.outcome.result.error,
                })
              );
          }
        }),
      }
    );
    if (acquired._tag === "NativeSpawnFailure")
      return yield* HostFailure.make({
        operation: "youtube.spawn",
        legacyMessage: acquired.error.message,
        cause: acquired.error,
      });
    run = acquired.run;
    const cancellation = yield* Effect.forkChild(
      Effect.callback<void>((resume) => {
        const listener = () => resume(abort());
        signal.addEventListener("abort", listener, { once: true });
        if (signal.aborted) listener();
        return Effect.sync(() => signal.removeEventListener("abort", listener));
      }),
      { startImmediately: true }
    );
    return yield* Effect.gen(function* () {
      let knownRun = 0;
      while (true) {
        const line = yield* Queue.take(lines);
        if (line === null) break;
        yield* timing.turn("youtube.line");
        if (signal.aborted || stoppedEarly || line.length > MAX_LINE) continue;
        const parsed = S.decodeResult(json)(line);
        if (Result.isFailure(parsed)) continue;
        const entry = S.decodeUnknownOption(record)(parsed.success);
        if (Option.isNone(entry)) continue;
        const item = mappedVideo(owner, entry.value);
        if (item === null) {
          const picture = channelPicture(entry.value);
          if (picture !== undefined) options.profilePicture?.(picture);
          continue;
        }
        yield* onItem(item);
        if (HashSet.size(known) === 0) continue;
        knownRun = HashSet.has(known, item.id) ? knownRun + 1 : 0;
        if (knownRun >= KNOWN_RUN_STOP) {
          stoppedEarly = true;
          yield* abort();
        }
      }
      const code = yield* Deferred.await(closed);
      if (signal.aborted) return { complete: false } satisfies YouTubeChannelMapResult;
      if (stoppedEarly || code === 0) return { complete: true } satisfies YouTubeChannelMapResult;
      if (lastError !== undefined && MISSING_TAB.test(lastError))
        return { complete: true } satisfies YouTubeChannelMapResult;
      const error = lastError ?? "YouTube mapping stopped before the channel listing finished.";
      return AUTH_REQUIRED.test(error)
        ? ({ complete: false, authRequired: true, error } satisfies YouTubeChannelMapResult)
        : ({ complete: false, error } satisfies YouTubeChannelMapResult);
    }).pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          yield* Fiber.interrupt(cancellation);
          if (exitCode === null) yield* abort();
        })
      )
    );
  }).pipe(Effect.ensuring(release ?? Effect.void));
});
