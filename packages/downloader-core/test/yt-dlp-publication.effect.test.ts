import { expect, layer } from "@effect/vitest";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import * as A from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { DownloadFiles } from "../src/DownloadFiles.service.js";
import { DownloadProcess } from "../src/DownloadProcess.service.js";
import { DownloadTiming } from "../src/DownloadTiming.service.js";
import { layer as executorLayer } from "../src/YtDlpExecutor.layer.js";
import { YtDlpExecutorHost } from "../src/YtDlpExecutorHost.service.js";
import { layer as wrapperLayer } from "../src/YtDlpProcess.layer.js";
import type { ExecutorEvent } from "@vidbee/task-queue/TaskExecutor.service";
import type { ProcessSink } from "../src/DownloadProcess.service.js";
import type { GalleryMemberOffer } from "../src/GalleryDlExecutorHost.service.js";

const facebook = "https://www.facebook.com/reel/123/?fixture=1";
const tiktok = "https://www.tiktok.com/@fixture/video/123";
const savedPath = "/fixture/final.mp4";
const marker = "__VIDBEE_YTDLP_PUBLICATION__";
const privateRecord = `${marker}\t{"id":"123","filepath":"${savedPath}","description":"private café 😀\\ncaption","timestamp":150,"comment_count":0,"uploader_id":"456","uploader":"fixture","tags":["topic"],"creator":"music credit","url":"private direct media URL"}\n`;
const existingArgv = ["--no-quiet", "--write-subs", "--ffmpeg-location", "/fixture/ffmpeg"];
const utf8 = new TextEncoder();
const send =
  (sink: ProcessSink) =>
  (text: string, stream: "stdout" | "stderr" = "stdout") =>
    sink.emit({ _tag: stream, chunk: utf8.encode(text) });
const close = (sink: ProcessSink) => (code: number) =>
  sink.emit({ _tag: "complete", outcome: { _tag: "Raw", code, killed: false, signal: null } });

const fixture = (withOffer: boolean, preparation?: "ready" | "unavailable" | "cancelled") => {
  const offers: GalleryMemberOffer[] = [];
  const events: ExecutorEvent[] = [];
  const prepared = Deferred.makeUnsafe<void>();
  const release = Deferred.makeUnsafe<void>();
  const finished = Deferred.makeUnsafe<void>();
  let size = 5;
  const attempts: { readonly argv: readonly string[]; readonly output: ProcessSink }[] = [];
  const process = Layer.succeed(DownloadProcess, {
    start: Effect.fn("publicationFixture.start")(function* (spec, output) {
      yield* Effect.sync(() => attempts.push({ argv: spec.argv, output }));
      return {
        _tag: "Acquired" as const,
        run: {
          pid: 10,
          writeStdin: () => Effect.void,
          observeClose: Effect.void,
          signalChild: () => Effect.void,
          signalPid: () => Effect.void,
          signalGroup: () => Effect.void,
          signalTree: () => Effect.void,
        },
      };
    }),
  });
  const host = Layer.succeed(YtDlpExecutorHost, {
    now: () => 1000,
    parseDate: () => Number.NaN,
    killGraceMs: 0,
    platform: "linux",
    prepareSettings: undefined,
    offerMembers: withOffer ? (report) => void offers.push(report) : undefined,
    preparePublication:
      preparation === undefined
        ? undefined
        : Effect.fn("publicationFixture.prepare")(function* (member, url, started, signal) {
            expect(member.path).toBe(savedPath);
            expect(url).toBe(facebook);
            expect(started).toBe(1000);
            yield* Deferred.succeed(prepared, undefined);
            yield* Deferred.await(release);
            if (preparation === "unavailable") return yield* Effect.die("optional writer failed");
            expect(signal.aborted).toBe(preparation === "cancelled");
            size = 42;
            return '{"embedding":"quicktime"}';
          }),
    command: Effect.fn("publicationFixture.command")((input) =>
      Effect.succeed({
        args: ["--no-quiet", "--write-subs", input.url],
        initialSubtitleStatus: undefined,
        canRetryWithoutSubtitles: true,
        settings: {},
      })
    ),
    binary: Effect.succeed("/fixture/yt-dlp"),
    ffmpeg: Effect.succeed("/fixture/ffmpeg"),
    cancellation: Effect.sync(() => {
      const controller = new AbortController();
      return { signal: controller.signal, abort: Effect.sync(() => controller.abort()) };
    }),
    lowerPriority: Effect.fn("publicationFixture.lowerPriority")(() => Effect.void),
  });
  const files = Layer.succeed(DownloadFiles, {
    exists: Effect.fn("publicationFixture.exists")((path) => Effect.succeed(path === savedPath)),
    stat: Effect.fn("publicationFixture.stat")(() => Effect.succeed({ size, isFile: true })),
    read: Effect.fn("publicationFixture.read")(() => Effect.die("unexpected read")),
    write: Effect.fn("publicationFixture.write")(() => Effect.die("unexpected write")),
    makeDirectory: Effect.fn("publicationFixture.makeDirectory")(() => Effect.die("unexpected mkdir")),
    makeTempDirectory: Effect.fn("publicationFixture.makeTempDirectory")(() => Effect.die("unexpected mktemp")),
    rename: Effect.fn("publicationFixture.rename")(() => Effect.die("unexpected rename")),
    readDirectory: Effect.fn("publicationFixture.readDirectory")(() => Effect.die("unexpected readdir")),
    remove: Effect.fn("publicationFixture.remove")(() => Effect.die("unexpected remove")),
    chmod: Effect.fn("publicationFixture.chmod")(() => Effect.die("unexpected chmod")),
  });
  const timing = Layer.succeed(DownloadTiming, {
    turn: Effect.fn("publicationFixture.turn")(() => Effect.void),
    sleep: Effect.fn("publicationFixture.sleep")(() => Effect.void),
  });
  const dependencies = Layer.mergeAll(host, files, timing, wrapperLayer.pipe(Layer.provide(process)));
  const dispatch = Effect.fn("publicationFixture.dispatch")(function* (url: string, kind: "video" | "audio" = "video") {
    const executor = yield* TaskExecutor;
    return yield* executor.run(
      { taskId: "task", attemptId: "dispatch", attemptNumber: 1, input: { url, kind } },
      {
        emit: (event) =>
          Effect.sync(() => void events.push(event)).pipe(
            Effect.andThen(
              event.type === "finish" ? Deferred.succeed(finished, undefined).pipe(Effect.asVoid) : Effect.void
            )
          ),
      }
    );
  });
  const attempt = (index = 0) => {
    const started = attempts[index];
    if (started === undefined) throw new Error("Fixture expected a spawned attempt");
    return {
      argv: started.argv,
      send: send(started.output),
      receive: started.output.emit,
      close: close(started.output),
    };
  };
  return {
    service: executorLayer.pipe(Layer.provide(dependencies)),
    offers,
    events,
    dispatch,
    attempt,
    prepared,
    release,
    finished,
  };
};

for (const preparation of ["ready", "unavailable", "cancelled"] as const) {
  const video = fixture(true, preparation);
  layer(video.service)(`ordinary publication writer ${preparation}`, (it) => {
    it.effect("waits for preparation, reports the final size, and settles exactly once", () =>
      Effect.gen(function* () {
        const run = yield* video.dispatch(facebook);
        const child = video.attempt();
        yield* child.send(`__VIDBEE_OUTPUT_PATH__:${savedPath}\n${privateRecord}`);
        yield* child.close(0);
        yield* Deferred.await(video.prepared);
        expect(video.offers).toEqual([]);
        expect(video.events.at(-1)?.type).not.toBe("finish");
        if (preparation === "cancelled") yield* run.cancel(0);
        yield* Deferred.succeed(video.release, undefined);
        yield* Deferred.await(video.finished);
        expect(A.filter(video.events, (event) => event.type === "finish")).toEqual([
          expect.objectContaining({
            result:
              preparation === "cancelled"
                ? { type: "cancelled" }
                : {
                    type: "success",
                    output: expect.objectContaining({ filePath: savedPath, size: preparation === "ready" ? 42 : 5 }),
                  },
          }),
        ]);
        expect(video.offers).toEqual(
          preparation === "ready"
            ? [
                {
                  taskId: "task",
                  attemptId: "dispatch",
                  paths: [savedPath],
                  metadata: [{ path: savedPath, metadata: '{"embedding":"quicktime"}' }],
                },
              ]
            : []
        );
      })
    );
  });
}

const enabled = fixture(true);
layer(enabled.service)("private yt-dlp publication transport", (it) => {
  it.effect("offers one allowlisted TikTok record and hides split private output", () =>
    Effect.gen(function* () {
      yield* enabled.dispatch(tiktok);
      const child = enabled.attempt();
      expect(child.argv).toEqual([
        ...existingArgv,
        "--print",
        `after_move:${marker}\t%(.{id,filepath,description,timestamp,comment_count,uploader_id,tags,uploader})j`,
        tiktok,
      ]);
      yield* child.send(`[download]  100% of 5B\n__VIDBEE_OUTPUT_PATH__:${savedPath}\n`);
      // Drive every marker, JSON and UTF-8 byte boundary.
      for (const byte of utf8.encode(privateRecord))
        yield* child.receive({ _tag: "stdout", chunk: Uint8Array.of(byte) });
      yield* child.send(`stderr before\n${Str.slice(0, 5)(marker)}`, "stderr");
      yield* child.send(`${Str.slice(5)(marker)} malformed private stderr\nstderr after\n`, "stderr");
      yield* child.close(0);
      expect(enabled.offers).toEqual([
        {
          taskId: "task",
          attemptId: "dispatch",
          paths: [savedPath],
          metadata: [
            {
              path: savedPath,
              metadata:
                '{"site":"tiktok","kind":"video-publication","id":"123","description":"private café 😀\\ncaption","timestamp":150,"comment_count":0,"uploader_id":"456","tags":["topic"],"uploader":"fixture"}',
            },
          ],
        },
      ]);
      expect(enabled.events.at(-1)).toMatchObject({
        type: "finish",
        result: { type: "success", output: { filePath: savedPath, size: 5 } },
        stderrTail: "stderr before\nstderr after\n",
      });
      expect(enabled.events).not.toContainEqual(expect.objectContaining({ line: expect.stringContaining(marker) }));
      expect(enabled.events).not.toContainEqual(
        expect.objectContaining({ stdoutTail: expect.stringContaining("private") })
      );
    })
  );
});

for (const [path, id, expected] of [
  [savedPath, "123", true],
  ["/fixture/other.mp4", "123", false],
  [savedPath, "999", false],
] as const) {
  const verified = fixture(true);
  layer(verified.service)(`Facebook publication path ${path} and id ${id}`, (it) => {
    it.effect("offers only a publication matching the observed final path and URL id", () =>
      Effect.gen(function* () {
        yield* verified.dispatch(facebook);
        const child = verified.attempt();
        yield* child.send(`__VIDBEE_OUTPUT_PATH__:${savedPath}\n`);
        yield* child.send(`${marker}\tmalformed private stdout\n`);
        yield* child.send(
          `${marker}\t{"id":"${id}","filepath":"${path}","uploader":"page title","uploader_id":"456"}\n`
        );
        yield* child.close(0);
        expect(verified.offers).toEqual(
          expected
            ? [
                {
                  taskId: "task",
                  attemptId: "dispatch",
                  paths: [savedPath],
                  metadata: [
                    {
                      path: savedPath,
                      metadata: '{"site":"facebook","kind":"video-publication","id":"123","uploader_id":"456"}',
                    },
                  ],
                },
              ]
            : []
        );
        expect(verified.events.at(-1)).toMatchObject({ stdoutTail: `__VIDBEE_OUTPUT_PATH__:${savedPath}\n` });
      })
    );
  });
}

const retry = fixture(true);
layer(retry.service)("private yt-dlp retry and failure", (it) => {
  it.effect("strips oversized and unfinished records and discards metadata from the failed process", () =>
    Effect.gen(function* () {
      yield* retry.dispatch(facebook);
      const first = retry.attempt();
      expect(first.argv.at(-2)).toBe(
        `after_move:${marker}\t%(.{id,filepath,description,timestamp,comment_count,uploader_id,tags})j`
      );
      yield* first.send(privateRecord);
      yield* first.send("Unable to download video subtitles for en\n", "stderr");
      yield* first.send(`${marker}\t${Str.repeat(8000)("private-oversize")}`, "stderr");
      yield* first.send("private-overflow\n", "stderr");
      yield* first.close(7);
      const second = retry.attempt(1);
      expect(second.argv.at(-2)).toBe("--no-embed-subs");
      expect(second.argv).toContain(first.argv.at(-2));
      yield* second.send(`__VIDBEE_OUTPUT_PATH__:${savedPath}\n`);
      yield* second.send(`${marker}\tprivate-incomplete`);
      yield* second.close(0);
      expect(retry.offers).toEqual([]);
      expect(retry.events.at(-1)).toMatchObject({ type: "finish", result: { type: "success" } });
      expect(retry.events).not.toContainEqual(expect.objectContaining({ line: expect.stringContaining("private-") }));
      expect(retry.events).not.toContainEqual(
        expect.objectContaining({ stderrTail: expect.stringContaining("private-") })
      );
    })
  );
});

for (const cancelled of [true, false]) {
  const interrupted = fixture(true);
  layer(interrupted.service)(cancelled ? "private yt-dlp cancellation" : "private yt-dlp nonzero exit", (it) => {
    it.effect("keeps metadata out of error aggregation and never offers a member", () =>
      Effect.gen(function* () {
        const run = yield* interrupted.dispatch(facebook);
        const child = interrupted.attempt();
        yield* child.send(`__VIDBEE_OUTPUT_PATH__:${savedPath}\n${privateRecord}`);
        if (cancelled) yield* run.cancel(0);
        yield* child.send(`stderr visible\nwarning: ${marker}\tprivate-runtime-failure`, "stderr");
        yield* child.close(7);
        expect(interrupted.offers).toEqual([]);
        expect(interrupted.events.at(-1)).toMatchObject({
          type: "finish",
          result: { type: cancelled ? "cancelled" : "error" },
          stderrTail: "stderr visible\nwarning: ",
        });
        expect(interrupted.events).not.toContainEqual(
          expect.objectContaining({
            result: expect.objectContaining({
              error: expect.objectContaining({ rawMessage: expect.stringContaining("private-runtime-failure") }),
            }),
          })
        );
      })
    );
  });
}

for (const [url, kind, withOffer] of [
  [facebook, "video", false],
  [facebook, "audio", true],
  ["https://www.tiktok.com/@fixture/photo/123", "video", true],
  ["https://vm.tiktok.com/Zfixture/", "video", true],
  ["https://facebook.com.example.org/reel/123", "video", true],
] as const) {
  const unchanged = fixture(withOffer);
  layer(unchanged.service)(`yt-dlp baseline argv for ${kind} ${url}`, (it) => {
    it.effect("keeps ordinary argv and public output byte-for-byte", () =>
      Effect.gen(function* () {
        yield* unchanged.dispatch(url, kind);
        const child = unchanged.attempt();
        yield* child.send("stdout fixture\n");
        yield* child.close(0);
        expect(child.argv).toEqual([...existingArgv, url]);
        expect(unchanged.events.at(-1)).toMatchObject({ stdoutTail: "stdout fixture\n" });
        expect(unchanged.offers).toEqual([]);
      })
    );
  });
}
