import { virtualError } from "@vidbee/task-queue/classifier";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { DownloadFiles } from "./DownloadFiles.service.js";
import { DownloadTiming } from "./DownloadTiming.service.js";
import * as Helpers from "./YtDlpExecutor.helpers.js";
import { YtDlpExecutorHost } from "./YtDlpExecutorHost.service.js";
import {
  decodePublicationMember,
  publicationPrintTemplate,
  publicationSource,
  publicationStreamFilter,
  sanitizePublicationError,
} from "./YtDlpExecutorPublication.js";
import { YtDlpProcess } from "./YtDlpProcess.service.js";
import {
  isUnsupportedThumbnailEmbedOnlyFailure,
  THUMBNAIL_EMBED_UNSUPPORTED_LOG,
  DataFirst as YtDlpArgsFunctions,
} from "./yt-dlp-args.js";
import { DownloadProgressAggregator } from "./yt-dlp-progress.js";
import type { ExecutorFinishEvent } from "@vidbee/task-queue/Executor.model";
import type { TaskOutput } from "@vidbee/task-queue/Task.model";
import type { ExecutorHandle } from "@vidbee/task-queue/TaskExecutor.service";
import type * as FiberModel from "effect/Fiber";
import type { ProcessOutputChannel, SubtitleVisibility, YtDlpPreflightFailureKind } from "./DownloadLiterals.model.js";
import type { ProcessRun } from "./DownloadProcess.service.js";
import type { GalleryMemberMetadata } from "./GalleryDlExecutorHost.service.js";
import type { WrapperObservation } from "./YtDlpWrapper.model.js";

const noop: ExecutorHandle = { cancel: Effect.fn("YtDlpExecutor.noopCancel")(() => Effect.void), pause: Effect.void };

/** Native executor kernel; compatibility hosts provide synchronous effects for old hooks. */
export const layer = Layer.effect(
  TaskExecutor,
  Effect.gen(function* () {
    const host = yield* YtDlpExecutorHost;
    const process = yield* YtDlpProcess;
    const files = yield* DownloadFiles;
    const timing = yield* DownloadTiming;
    const scope = yield* Effect.scope;
    return TaskExecutor.of({
      run: Effect.fn("YtDlpExecutor.run")(function* (ctx, sink) {
        const stdoutTail = Helpers.createTailBuffer(Helpers.STDOUT_TAIL_BYTES);
        const stderrTail = Helpers.createTailBuffer(Helpers.STDERR_TAIL_BYTES);
        const processingLines = { stdout: "", stderr: "" };
        let postprocessSeen = false;
        let settled = false;
        let cancelRequested = false;
        let processRun: ProcessRun | undefined;
        let killTimer: FiberModel.Fiber<void> | undefined;
        let formatIdSeen: string | undefined;
        let filePathSeen: string | undefined;
        let outputPathProbe = "";
        let subtitleSignalProbe = "";
        let subtitleUnavailableSeen = false;
        let mediaDurationMs: number | null = null;
        let subtitleVisibility: typeof SubtitleVisibility.Type | undefined;
        let subtitleLanguagesSeen = HashSet.empty<string>();
        const subtitleLanguages: string[] = [];
        let progressAggregator = new DownloadProgressAggregator();
        let subtitleFallbackAttempted = false;
        const identity = { taskId: ctx.taskId, attemptId: ctx.attemptId };
        const finishOnce = Effect.fn("YtDlpExecutor.finishOnce")(function* (
          event: ExecutorFinishEvent,
          member?: GalleryMemberMetadata
        ) {
          if (settled) return;
          settled = true;
          if (killTimer !== undefined) {
            yield* Fiber.interrupt(killTimer);
            killTimer = undefined;
          }
          const offer = host.offerMembers;
          if (member !== undefined && offer !== undefined)
            yield* Effect.sync(() => offer({ ...identity, paths: [member.path], metadata: [member] })).pipe(
              Effect.catchDefect(() => Effect.void)
            );
          yield* sink.emit({ type: "finish", ...event });
        });
        const finishError = Effect.fn("YtDlpExecutor.finishError")(function* (message: string, binaryMissing: boolean) {
          yield* finishOnce({
            ...identity,
            closedAt: host.now(),
            stdoutTail: stdoutTail.read(),
            stderrTail: stderrTail.read(),
            result: cancelRequested
              ? { type: "cancelled" }
              : {
                  type: "error",
                  error: binaryMissing
                    ? virtualError("binary-missing", message)
                    : Helpers.classifyYtDlpExit({
                        exitCode: null,
                        stderr: `${stderrTail.read()}\n${message}`,
                        now: host.now(),
                        parseDate: host.parseDate,
                      }),
                  exitCode: null,
                },
          });
        });
        const preflightFailure = Effect.fn("YtDlpExecutor.preflightFailure")(function* (
          message: string,
          kind: typeof YtDlpPreflightFailureKind.Type,
          includeMessage: boolean
        ) {
          yield* finishOnce({
            ...identity,
            closedAt: host.now(),
            stdoutTail: includeMessage ? "" : stdoutTail.read(),
            stderrTail: includeMessage ? message : stderrTail.read(),
            result: { type: "error", error: virtualError(kind, message), exitCode: null },
          });
        });
        const capture = Effect.fn("YtDlpExecutor.capture")(function* (
          text: string,
          stream: typeof ProcessOutputChannel.Type
        ) {
          outputPathProbe = Str.slice(-Helpers.OUTPUT_PATH_SCAN_BYTES)(`${outputPathProbe}${text}`);
          filePathSeen = Helpers.extractSavedFilePath(outputPathProbe) ?? filePathSeen;
          subtitleSignalProbe = Str.slice(-Helpers.OUTPUT_PATH_SCAN_BYTES)(`${subtitleSignalProbe}${text}`);
          const duration = /VIDBEE_DURATION:(\d+(?:\.\d+)?)/.exec(subtitleSignalProbe);
          if (duration !== null) mediaDurationMs = Number(duration[1]) * 1000;
          const visibility = /VIDBEE_VISIBILITY:(public|private|unlisted)\b/.exec(subtitleSignalProbe)?.[1];
          if (visibility === "public" || visibility === "private" || visibility === "unlisted")
            subtitleVisibility = visibility;
          for (const language of Helpers.extractDownloadedSubtitleLanguages(subtitleSignalProbe)) {
            if (!HashSet.has(subtitleLanguagesSeen, language)) {
              subtitleLanguagesSeen = HashSet.add(subtitleLanguagesSeen, language);
              subtitleLanguages.push(language);
            }
          }
          if (Helpers.SUBTITLE_UNAVAILABLE_INFO.test(subtitleSignalProbe)) subtitleUnavailableSeen = true;
          if (postprocessSeen || settled || cancelRequested) return;
          const lines = Str.split(Helpers.OUTPUT_LINE_END)(`${processingLines[stream]}${text}`);
          processingLines[stream] = Str.slice(-Helpers.OUTPUT_PATH_SCAN_BYTES)(lines.pop() ?? "");
          if (A.some(lines, (line) => Helpers.PROCESSING_LINE.test(Str.trimStart(line)))) {
            postprocessSeen = true;
            yield* sink.emit({ type: "processing", ...identity });
          }
        });
        let launched: ExecutorHandle | undefined;
        const pendingCancel = Effect.fn("YtDlpExecutor.pendingCancel")(function* (timeout?: number) {
          if (settled) return;
          cancelRequested = true;
          if (launched !== undefined) return yield* launched.cancel(timeout);
          yield* finishOnce({
            ...identity,
            result: { type: "cancelled" },
            closedAt: host.now(),
            stdoutTail: stdoutTail.read(),
            stderrTail: stderrTail.read(),
          });
        });
        const launch = Effect.fn("YtDlpExecutor.launch")(function* (
          settings?: import("./types.js").DownloadRuntimeSettings
        ) {
          if (cancelRequested || settled) return noop;
          const command = yield* Effect.result(host.command(ctx.input, settings));
          if (Result.isFailure(command)) {
            yield* preflightFailure(command.failure.legacyMessage, "unknown", true);
            return noop;
          }
          const { args, initialSubtitleStatus, canRetryWithoutSubtitles } = command.success;
          const subtitlesRequested = Helpers.hasSubtitleDownloadArgs(args);
          const cookieSources = YtDlpArgsFunctions.cookieSourcesFromArgs(args, command.success.settings);
          const ffmpeg = yield* host.ffmpeg;
          if (ffmpeg === undefined || ffmpeg === "") {
            yield* finishOnce({
              ...identity,
              result: {
                type: "error",
                error: virtualError("binary-missing", Helpers.FFMPEG_NOT_FOUND_ERROR),
                exitCode: null,
              },
              closedAt: host.now(),
              stdoutTail: "",
              stderrTail: Helpers.FFMPEG_NOT_FOUND_ERROR,
            });
            return noop;
          }
          Helpers.insertFfmpegLocation({ args, ffmpegLocation: ffmpeg });
          const sourceUrl = args.at(-1);
          const publication =
            host.offerMembers !== undefined && sourceUrl === ctx.input.url ? publicationSource(ctx.input) : undefined;
          const publicationStarted =
            publication !== undefined && host.preparePublication !== undefined ? host.now() : 0;
          if (publication !== undefined && sourceUrl !== undefined) {
            args.pop();
            args.push("--print", publicationPrintTemplate(publication.site), sourceUrl);
          }
          const publicError = (message: string) =>
            publication === undefined ? message : sanitizePublicationError(message);
          const controller = yield* host.cancellation;
          const binary = yield* Effect.result(host.binary);
          if (Result.isFailure(binary)) {
            yield* preflightFailure(binary.failure.legacyMessage, "binary-missing", true);
            return noop;
          }
          const cancelRequest = Effect.fn("YtDlpExecutor.cancelRequest")(function* ({
            timeout,
            abortController,
          }: {
            readonly timeout: number | undefined;
            readonly abortController: boolean;
          }) {
            if (settled) return;
            cancelRequested = true;
            const grace = timeout ?? host.killGraceMs;
            if (abortController) yield* controller.abort;
            if (processRun !== undefined) yield* processRun.signalTree("SIGTERM").pipe(Effect.ignore);
            if (killTimer !== undefined) yield* Fiber.interrupt(killTimer);
            const kill = Effect.suspend(() =>
              processRun === undefined ? Effect.void : processRun.signalTree("SIGKILL").pipe(Effect.ignore)
            );
            if (grace > 0)
              killTimer = yield* Effect.forkIn(timing.sleep(grace).pipe(Effect.andThen(kill)), scope, {
                startImmediately: true,
              });
            else yield* kill;
          });
          const cancel = Effect.fn("YtDlpExecutor.cancel")((timeout?: number) =>
            cancelRequest({ timeout, abortController: true })
          );
          let nativeAbortRequested = false;
          const nativeAbort = Effect.fn("YtDlpExecutor.nativeAbort")(function* () {
            nativeAbortRequested = true;
            cancelRequested = true;
            if (processRun !== undefined) yield* processRun.signalChild("SIGTERM").pipe(Effect.ignore);
            yield* cancelRequest({ timeout: undefined, abortController: false });
          });
          const finishSuccessful = Effect.fn("YtDlpExecutor.finishSuccessful")(function* (
            closedAt: number,
            processOutput: string,
            member?: GalleryMemberMetadata
          ) {
            const stdout = stdoutTail.read();
            const stderr = stderrTail.read();
            const filePath = filePathSeen ?? Helpers.extractSavedFilePath(processOutput) ?? "";
            let realSize = 0;
            let confirmedFile = false;
            if (filePath !== "" && (yield* files.exists(filePath)))
              realSize = yield* files.stat(filePath).pipe(
                Effect.map((value) => {
                  confirmedFile = value.isFile;
                  return value.size;
                }),
                Effect.orElseSucceed(() => 0)
              );
            if (
              !cancelRequested &&
              !settled &&
              member?.path === filePath &&
              confirmedFile &&
              realSize > 0 &&
              host.preparePublication !== undefined
            ) {
              const prepare = host.preparePublication;
              const input = member;
              const result = yield* Effect.suspend(() =>
                prepare(input, ctx.input.url, publicationStarted, controller.signal)
              ).pipe(
                Effect.catch(() => Effect.undefined),
                Effect.catchDefect(() => Effect.undefined)
              );
              // The raw publication is an intermediate format. If the host
              // fails, keep the successful download and discard this receipt.
              member = result === undefined ? undefined : { path: filePath, metadata: result };
              if (result !== undefined) {
                realSize = yield* files.stat(filePath).pipe(
                  Effect.map((value) => value.size),
                  Effect.orElseSucceed(() => realSize)
                );
              }
            }
            const output: TaskOutput = {
              filePath,
              size: realSize,
              durationMs: mediaDurationMs,
              sha256: null,
              formatId: formatIdSeen ?? Helpers.extractFormatId(processOutput) ?? null,
            };
            const subtitleOutcome = Helpers.resolveSubtitleOutcome({
              downloadedLanguages: subtitleLanguages,
              fallbackAttempted: subtitleFallbackAttempted,
              initialStatus: initialSubtitleStatus,
              subtitlesRequested,
              unavailableSeen: subtitleUnavailableSeen,
            });
            if (cookieSources !== undefined) output.cookieSources = cookieSources;
            if (subtitleOutcome !== undefined) {
              output.subtitleStatus = subtitleOutcome.status;
              output.subtitleAcquisition = {
                id: ctx.attemptId,
                acquiredAt: closedAt,
                visibility: subtitleVisibility,
                credentialsUsed: A.contains(args, "--ignore-config")
                  ? A.some(args, (argument) =>
                      /^(?:--cookies|--cookies-from-browser|--username|--password|--netrc|--netrc-location|--netrc-cmd|--add-header)(?:=|$)/.test(
                        argument
                      )
                    )
                  : undefined,
              };
              if (subtitleOutcome.languages !== undefined) output.subtitleLanguages = subtitleOutcome.languages;
            }
            if (cancelRequested) {
              yield* finishOnce({
                ...identity,
                result: { type: "cancelled" },
                closedAt,
                stdoutTail: stdout,
                stderrTail: stderr,
              });
              return;
            }
            yield* finishOnce(
              {
                ...identity,
                result: { type: "success", output },
                closedAt,
                stdoutTail: stdout,
                stderrTail: stderr,
              },
              confirmedFile && realSize > 0 && member?.path === filePath ? member : undefined
            );
          });
          let currentAttempt = 0;
          const spawn = Effect.fn("YtDlpExecutor.spawn")(function* (
            processArgs: string[],
            notify: boolean
          ): Effect.fn.Return<void> {
            const attempt = ++currentAttempt;
            const processStderr = Helpers.createTailBuffer(Helpers.STDERR_TAIL_BYTES);
            const processStdout = Helpers.createTailBuffer(Helpers.STDOUT_TAIL_BYTES);
            let member: GalleryMemberMetadata | undefined;
            let multipleMembers = false;
            const stdoutFilter =
              publication === undefined
                ? undefined
                : publicationStreamFilter((frame) => {
                    if (settled || cancelRequested || multipleMembers) return;
                    const decoded = decodePublicationMember(publication)(frame);
                    if (decoded === undefined) return;
                    multipleMembers = member !== undefined;
                    member = multipleMembers ? undefined : decoded;
                  });
            const stderrFilter = publication === undefined ? undefined : publicationStreamFilter();
            const filterOutput =
              stdoutFilter === undefined || stderrFilter === undefined
                ? undefined
                : (stream: "stdout" | "stderr", chunk: Uint8Array) =>
                    stream === "stdout" ? stdoutFilter(chunk) : stderrFilter(chunk);
            const emit = Effect.fn("YtDlpExecutor.wrapperObservation")(function* (event: WrapperObservation) {
              if (attempt !== currentAttempt) return;
              if (event._tag === "stdout" || event._tag === "stderr") {
                const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(event.chunk);
                if (event._tag === "stdout") {
                  processStdout.append(text);
                  stdoutTail.append(text);
                  yield* capture(text, "stdout");
                  formatIdSeen = Helpers.extractFormatId(text) ?? formatIdSeen;
                } else {
                  processStderr.append(text);
                  stderrTail.append(text);
                  yield* capture(text, "stderr");
                }
                yield* sink.emit({
                  type: "std",
                  ...identity,
                  stream: event._tag,
                  line: Str.replace(/\r?\n$/, "")(text),
                });
              } else if (event._tag === "progress") {
                const progress = progressAggregator.apply(event.payload);
                if (progress !== null)
                  yield* sink.emit({ type: "progress", ...identity, progress, enteredProcessing: postprocessSeen });
              } else if (event._tag === "error" || event._tag === "close") {
                if (settled) return;
                const code = event._tag === "error" ? event.exitCode : event.code;
                if (
                  code != null &&
                  code > 0 &&
                  !cancelRequested &&
                  !subtitleFallbackAttempted &&
                  canRetryWithoutSubtitles &&
                  Helpers.hasSubtitleDownloadArgs(processArgs) &&
                  Helpers.SUBTITLE_DOWNLOAD_ERROR.test(processStderr.read())
                ) {
                  subtitleFallbackAttempted = true;
                  stderrTail.append(`${Helpers.SUBTITLE_FALLBACK_LOG}\n`);
                  yield* sink.emit({ type: "std", ...identity, stream: "stderr", line: Helpers.SUBTITLE_FALLBACK_LOG });
                  if (cancelRequested || settled) return yield* finishError("Download cancelled", false);
                  progressAggregator = new DownloadProgressAggregator();
                  postprocessSeen = false;
                  processingLines.stdout = "";
                  processingLines.stderr = "";
                  filePathSeen = undefined;
                  formatIdSeen = undefined;
                  outputPathProbe = "";
                  subtitleSignalProbe = "";
                  subtitleUnavailableSeen = false;
                  subtitleLanguagesSeen = HashSet.empty<string>();
                  subtitleLanguages.length = 0;
                  mediaDurationMs = null;
                  subtitleVisibility = undefined;
                  yield* spawn(Helpers.withoutSubtitleDownloadArgs(processArgs), false);
                  return;
                }
                if (event._tag === "error") {
                  const message = event.error instanceof Error ? event.error.message : String(event.error);
                  yield* finishError(publicError(message), false);
                  return;
                }
                const closedAt = host.now();
                const stdout = stdoutTail.read();
                const stderr = stderrTail.read();
                if (cancelRequested) {
                  yield* finishOnce({
                    ...identity,
                    result: { type: "cancelled" },
                    closedAt,
                    stdoutTail: stdout,
                    stderrTail: stderr,
                  });
                  return;
                }
                const ownStderr = processStderr.read();
                const processOutput = `${processStdout.read()}\n${ownStderr}`;
                if (event.code === 0) {
                  const finish = finishSuccessful(closedAt, processOutput, member);
                  // Legacy process notifications run synchronously. Only the
                  // opted-in desktop video writer may suspend after close.
                  if (member !== undefined && host.preparePublication !== undefined) {
                    processRun = undefined;
                    yield* Effect.forkIn(finish, scope, { startImmediately: true });
                  } else yield* finish;
                  return;
                }
                const savedPath = filePathSeen ?? Helpers.extractSavedFilePath(processOutput);
                const nonempty =
                  savedPath === undefined || savedPath === ""
                    ? false
                    : yield* files.stat(savedPath).pipe(
                        Effect.map((value) => value.size > 0),
                        Effect.orElseSucceed(() => false)
                      );
                if (nonempty && isUnsupportedThumbnailEmbedOnlyFailure(ownStderr || stderr)) {
                  stderrTail.append(`\n${THUMBNAIL_EMBED_UNSUPPORTED_LOG}\n`);
                  yield* finishSuccessful(closedAt, processOutput);
                  return;
                }
                yield* finishOnce({
                  ...identity,
                  result: {
                    type: "error",
                    error: Helpers.classifyYtDlpExit({
                      exitCode: event.code,
                      stderr: ownStderr || stderr,
                      now: host.now(),
                      parseDate: host.parseDate,
                    }),
                    exitCode: event.code,
                  },
                  closedAt,
                  stdoutTail: stdout,
                  stderrTail: stderr,
                });
              }
            });
            const started = yield* Effect.result(
              process.start(
                {
                  command: binary.success,
                  argv: processArgs,
                  env: undefined,
                  extendEnv: false,
                  cwd: undefined,
                  detached: host.platform !== "win32",
                  windowsHide: false,
                  stdin: "pipe",
                  stdout: "pipe",
                  stderr: "pipe",
                  abortSignal: controller.signal,
                },
                { emit, abort: nativeAbort(), ...(filterOutput === undefined ? {} : { filterOutput }) }
              )
            );
            if (Result.isFailure(started)) {
              if (notify) yield* preflightFailure(publicError(started.failure.legacyMessage), "unknown", false);
              else yield* finishError(publicError(started.failure.legacyMessage), false);
              return;
            }
            if (started.success._tag === "NativeSpawnFailure") {
              yield* finishError(publicError(started.success.error.message), false);
              return;
            }
            processRun = started.success.run;
            yield* host.lowerPriority(processRun.pid);
            if (notify)
              yield* sink.emit({
                type: "spawn",
                ...identity,
                pid: processRun.pid ?? -1,
                pidStartedAt: null,
                kind: "yt-dlp",
                spawnedAt: host.now(),
              });
            if (cancelRequested) {
              if (nativeAbortRequested) yield* nativeAbort();
              else yield* cancel();
            }
          });
          if (cancelRequested || settled) return noop;
          yield* spawn(args, true);
          return { cancel, pause: cancel(host.killGraceMs) };
        });
        if (host.prepareSettings === undefined) {
          const result = yield* Effect.result(launch());
          if (Result.isSuccess(result)) return result.success;
          yield* finishError(result.failure.legacyMessage, false);
          return noop;
        }
        const prepared = host.prepareSettings(ctx.input).pipe(
          Effect.matchEffect({
            onFailure: (error) => preflightFailure(error.legacyMessage, "unknown", true),
            onSuccess: Effect.fn("YtDlpExecutor.prepared")(function* (settings) {
              launched = yield* launch(settings);
            }),
          })
        );
        yield* Effect.forkIn(prepared, scope, { startImmediately: true });
        return { cancel: pendingCancel, pause: pendingCancel(host.killGraceMs) };
      }),
    });
  })
);
