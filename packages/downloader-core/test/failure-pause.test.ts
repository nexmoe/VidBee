import { expect, layer } from "@effect/vitest";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { pauseReason } from "../src/DownloadFailure.model.js";
import { layer as pauseLayer } from "../src/FailurePause.layer.js";
import { FailurePause, FailureQueue } from "../src/FailurePause.service.js";
import type { Task, TaskInput, TaskStatus } from "@vidbee/task-queue/Task.model";
import type { GroupPause } from "../src/FailurePause.service.js";

const CLOUDFLARE = "[vsco][error] ChallengeError: Cloudflare challenge (403 Forbidden) for 'https://vsco.co/a'";
const NETWORK = "ERROR: Unable to download webpage: Name or service not known";
const DELETED = "ERROR: [vsco] a1: This post has been removed";
const REASON = pauseReason("browser-check");
const GROUP = "batch:vsco-1";

const entry = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  kind: "video",
  parentId: null,
  input: { kind: "video", url: `https://vsco.co/a/media/${id}`, options: { batchId: "vsco-1", settings: "old" } },
  priority: 0,
  groupKey: "vsco.co",
  status: "queued",
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 5,
  nextRetryAt: null,
  progress: { ...EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});
const numbered = (count: number, overrides: Partial<Task> = {}) =>
  A.makeBy(count, (index) => entry(`t${index + 1}`, { createdAt: index, ...overrides }));

const makeHost = () => {
  const state: {
    early: string | null;
    notices: ReadonlyArray<GroupPause>;
    refused: string | null;
    started: ReadonlyArray<string>;
    tasks: ReadonlyArray<Task>;
    whenStarted: ((id: string) => Effect.Effect<void>) | null;
  } = { early: null, notices: [], refused: null, started: [], tasks: [], whenStarted: null };
  const find = (id: string) => Option.getOrUndefined(A.findFirst(state.tasks, (task) => task.id === id));
  const change = (id: string, next: Partial<Task>) => {
    state.tasks = A.map(state.tasks, (task) => (task.id === id ? { ...task, ...next } : task));
  };
  const ids = (status: TaskStatus) =>
    A.map(
      A.filter(state.tasks, (task) => task.status === status),
      (task) => task.id
    );
  return { change, find, ids, state };
};

/** A queue that only keeps states: the tests decide when a download ends and pass on its event. */
class Host extends Context.Service<Host, ReturnType<typeof makeHost>>()(
  "@vidbee/downloader-core/test/failure-pause.test/Host"
) {}

const queueLayer = Layer.effect(
  FailureQueue,
  Effect.gen(function* () {
    const { change, find, state } = yield* Host;
    const start = Effect.fnUntraced(function* (id: string, options: TaskInput["options"]) {
      const task = find(id);
      if (task === undefined) return;
      change(id, { status: "queued", statusReason: null, input: { ...task.input, options } });
      state.started = A.append(state.started, id);
      if (state.whenStarted !== null) yield* state.whenStarted(id);
    });
    return FailureQueue.of({
      announce: Effect.fnUntraced(function* (pause) {
        state.notices = A.append(state.notices, pause);
      }),
      get: Effect.fnUntraced(function* (id) {
        return find(id);
      }),
      list: Effect.fnUntraced(function* (options) {
        // Pages of two prove that every page is read.
        const matching = A.filter(state.tasks, (task) => task.status === options?.status);
        const from = Number(options?.cursor ?? 0);
        const nextCursor = from + 2 < matching.length ? String(from + 2) : null;
        return { tasks: matching.slice(from, from + 2), nextCursor };
      }),
      options: Effect.fnUntraced(function* (task) {
        return { ...task.input.options, settings: "new" };
      }),
      pause: Effect.fnUntraced(function* (id, reason) {
        if (id === state.refused) return yield* Effect.die("refused");
        if (id === state.early) return change(id, { status: "running" });
        change(id, { status: "paused", statusReason: reason });
      }),
      resume: start,
      retry: start,
    });
  })
);

const end = Effect.fnUntraced(function* (id: string, to: TaskStatus, message: string | null = null) {
  const host = yield* Host;
  const pause = yield* FailurePause;
  const lastError: Task["lastError"] =
    message === null
      ? null
      : {
          category: "unknown",
          exitCode: 1,
          rawMessage: message,
          uiMessageKey: "",
          uiActionHints: [],
          retryable: false,
          suggestedRetryAfterMs: null,
        };
  host.change(id, { status: to, lastError });
  yield* pause.observe({ type: "transition", taskId: id, from: "running", to, reason: null, attempt: 1, at: 1 });
});
const fail = Effect.fnUntraced(function* (selected: ReadonlyArray<string>, message: string) {
  for (const id of selected) yield* end(id, "failed", message);
});

/** The user adds a download, retries a failed one, or resumes a single waiting one. */
const begin = Effect.fnUntraced(function* (id: string, from: TaskStatus | null) {
  const host = yield* Host;
  const pause = yield* FailurePause;
  const reason = from === null ? null : from === "paused" ? "resume" : "manual";
  host.change(id, { status: "queued", statusReason: reason });
  yield* pause.observe({ type: "transition", taskId: id, from, to: "queued", reason, attempt: 1, at: 1 });
});

const testLayer = pauseLayer.pipe(Layer.provide(queueLayer), Layer.provideMerge(Layer.sync(Host, makeHost)));

layer(testLayer, { buildPerTest: true })("FailurePause", (it) => {
  it.effect(
    "pauses the rest of the group after five equal failures and tells it once",
    Effect.fnUntraced(function* () {
      const { find, ids, state } = yield* Host;
      state.tasks = [
        ...numbered(8),
        entry("again", { status: "retry-scheduled" }),
        entry("running", { status: "running" }),
        entry("other", { input: { kind: "video", url: "https://example.com/1", options: { batchId: "other" } } }),
        entry("single", { input: { kind: "video", url: "https://example.com/2" } }),
      ];
      yield* fail(["t1", "t2", "t3", "t4"], CLOUDFLARE);
      expect(ids("paused")).toEqual([]);
      yield* fail(["t5"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t6", "t7", "t8", "again"]);
      expect(find("t6")?.statusReason).toBe(REASON);
      expect(ids("queued")).toEqual(["other", "single"]);
      expect(ids("running")).toEqual(["running"]);
      yield* fail(["running"], CLOUDFLARE);
      expect(state.notices).toHaveLength(1);
      expect(state.notices[0]).toMatchObject({ cause: { kind: "browser-check" }, latest: { id: "t5" } });
    })
  );

  it.effect(
    "starts counting again after a finished download or another cause",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      state.tasks = numbered(14);
      yield* fail(["t1", "t2", "t3", "t4"], CLOUDFLARE);
      yield* end("t5", "completed");
      yield* fail(["t6", "t7", "t8", "t9"], CLOUDFLARE);
      yield* fail(["t10"], NETWORK);
      yield* fail(["t11", "t12"], CLOUDFLARE);
      expect(ids("paused")).toEqual([]);
      expect(state.notices).toEqual([]);
    })
  );

  it.effect(
    "ignores errors of one post, single downloads and tasks that are no downloads",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      const single = (index: number) => entry(`s${index}`, { input: { kind: "video", url: "https://example.com/1" } });
      state.tasks = [
        ...numbered(8),
        ...A.makeBy(6, single),
        ...A.makeBy(6, (index) => entry(`c${index}`, { kind: "transcription" })),
        ...A.makeBy(6, (index) => entry(`p${index}`, { parentId: "parent" })),
      ];
      yield* fail(["t1", "t2", "t3", "t4", "t5", "t6"], DELETED);
      for (const prefix of ["s", "c", "p"]) {
        const six = A.makeBy(6, (index) => `${prefix}${index}`);
        yield* fail(six, CLOUDFLARE);
      }
      expect(ids("paused")).toEqual([]);
    })
  );

  it.effect(
    "keeps a download that is scheduled to try again out of a stopped group",
    Effect.fnUntraced(function* () {
      const { change, ids, state } = yield* Host;
      state.tasks = [...numbered(5), entry("late", { status: "running" })];
      yield* end("late", "retry-scheduled", CLOUDFLARE);
      expect(ids("paused")).toEqual([]);
      change("late", { status: "running" });
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      expect(state.notices).toEqual([]);
      yield* end("late", "retry-scheduled", CLOUDFLARE);
      expect(ids("paused")).toEqual(["late"]);
      expect(state.notices).toHaveLength(1);
    })
  );

  it.effect(
    "resumes the waiting downloads and retries only the failures of that cause",
    Effect.fnUntraced(function* () {
      const { find, ids, state } = yield* Host;
      const pause = yield* FailurePause;
      state.tasks = [...numbered(9), entry("mine", { status: "paused", statusReason: "user" })];
      yield* fail(["t1"], NETWORK);
      yield* fail(["t2"], DELETED);
      yield* fail(["t3", "t4", "t5", "t6", "t7"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t8", "t9", "mine"]);
      const resumed = yield* pause.resume([GROUP, GROUP], "browser-check");
      expect(resumed).toBe(7);
      expect(state.started).toEqual(["t3", "t4", "t5", "t6", "t7", "t8", "t9"]);
      expect(ids("failed")).toEqual(["t1", "t2"]);
      expect(ids("paused")).toEqual(["mine"]);
      expect(find("t8")?.input.options).toEqual({ batchId: "vsco-1", settings: "new" });
      yield* fail(["t3", "t4", "t5", "t6"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["mine"]);
      yield* fail(["t7"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t8", "t9", "mine"]);
      expect(state.notices).toHaveLength(2);
    })
  );

  it.effect(
    "stops a resume that runs into five new failures",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      const pause = yield* FailurePause;
      state.tasks = [...numbered(5), ...A.makeBy(20, (index) => entry(`w${index}`, { createdAt: 10 + index }))];
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      const services = yield* Effect.context<FailurePause | Host>();
      state.whenStarted = (id) => end(id, "failed", CLOUDFLARE).pipe(Effect.provideContext(services));
      const resumed = yield* pause.resume([GROUP], "browser-check");
      expect(resumed).toBe(5);
      expect(ids("paused")).toHaveLength(20);
      expect(ids("queued")).toEqual([]);
    })
  );

  it.effect(
    "resumes a group that was paused before a restart",
    Effect.fnUntraced(function* () {
      const { state } = yield* Host;
      const pause = yield* FailurePause;
      state.tasks = numbered(3, { status: "paused", statusReason: REASON });
      const forAnother = yield* pause.resume([GROUP], "network");
      const forThis = yield* pause.resume([GROUP], "browser-check");
      expect([forAnother, forThis]).toEqual([0, 3]);
    })
  );

  it.effect(
    "counts from zero when the user goes on without Resume",
    Effect.fnUntraced(function* () {
      const { change, ids, state } = yield* Host;
      state.tasks = numbered(7);
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t6", "t7"]);
      yield* begin("t1", "failed");
      yield* fail(["t1"], CLOUDFLARE);
      // Something still waits for this reason, so one more failure keeps the group stopped.
      state.tasks = A.append(state.tasks, entry("early", { createdAt: 20 }));
      yield* fail(["t2"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t6", "t7", "early"]);
      for (const id of ["t6", "t7", "early"]) change(id, { status: "cancelled", statusReason: "user" });

      state.tasks = A.appendAll(
        state.tasks,
        A.makeBy(7, (index) => entry(`n${index + 1}`, { createdAt: 30 + index }))
      );
      yield* begin("n1", null);
      yield* fail(["n1", "n2", "n3", "n4"], CLOUDFLARE);
      expect(ids("paused")).toEqual([]);
      expect(state.notices).toHaveLength(1);
      yield* fail(["n5"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["n6", "n7"]);
      expect(state.notices).toHaveLength(2);
    })
  );

  it.effect(
    "counts from zero when the user resumes every waiting download one by one",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      state.tasks = numbered(16);
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      const waiting = ids("paused");
      expect(waiting).toHaveLength(11);
      yield* begin("t6", "paused");
      yield* fail(["t6"], CLOUDFLARE);
      expect(ids("queued")).toEqual([]);
      for (const id of waiting.slice(1)) yield* begin(id, "paused");
      yield* fail(["t7", "t8", "t9", "t10"], CLOUDFLARE);
      expect(ids("paused")).toEqual([]);
      yield* fail(["t11"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t12", "t13", "t14", "t15", "t16"]);
      expect(state.notices).toHaveLength(2);
    })
  );

  it.effect(
    "counts from zero when the user goes on with some of its downloads on another page",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      const pause = yield* FailurePause;
      state.tasks = numbered(12);
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      // Only one of these is in the queue, and others still wait.
      yield* pause.startOver(["t1", "unknown"]);
      yield* begin("t6", "paused");
      yield* fail(["t6"], CLOUDFLARE);
      yield* begin("t1", "failed");
      yield* fail(["t1"], CLOUDFLARE);
      expect(state.notices).toHaveLength(1);
      for (const id of ["t7", "t8", "t9"]) yield* begin(id, "paused");
      yield* fail(["t7", "t8"], CLOUDFLARE);
      expect(ids("queued")).toEqual(["t9"]);
      yield* fail(["t2"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t9", "t10", "t11", "t12"]);
      expect(state.notices).toHaveLength(2);
    })
  );

  it.effect(
    "tells nothing when the last waiting download started before its pause",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      state.tasks = numbered(6);
      state.early = "t6";
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      expect(ids("running")).toEqual(["t6"]);
      expect(state.notices).toEqual([]);
    })
  );

  it.effect(
    "goes on when the queue refuses one command",
    Effect.fnUntraced(function* () {
      const { ids, state } = yield* Host;
      state.tasks = numbered(8);
      state.refused = "t6";
      yield* fail(["t1", "t2", "t3", "t4", "t5"], CLOUDFLARE);
      expect(ids("paused")).toEqual(["t7", "t8"]);
      expect(state.notices).toHaveLength(1);
    })
  );
});
