import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import * as fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cases = [];
const it = (name, body) => {
  cases.push({ name, body });
};

import { sourceLoader } from "./source-harness.mjs";

const base = "apps/desktop/src/main/lib/";
const names = [
  "ffmpeg-manager",
  "gallery-dl-manager",
  "ytdlp-manager",
  "bundled-resources-path",
  "ytdlp-kernel-model",
  "browser-capture-sidecar-path",
  "ytdlp-kernel-command",
  "ytdlp-kernel-service",
  "ytdlp-kernel-host",
];
// The base gained the source-metadata postprocessor in 4045e7d2; every other original is unchanged since 16733cd2.
const revisions = { "gallery-dl-manager": "4045e7d2" };
const originals = Object.fromEntries(
  names.map((n) => [
    `${base + n}.ts`,
    execFileSync("git", ["show", `${revisions[n] ?? "16733cd2"}:${base}${n}.ts`], { encoding: "utf8" }),
  ])
);
originals["apps/desktop/src/main/utils/path-helpers.ts"] = execFileSync(
  "git",
  ["show", "16733cd2:apps/desktop/src/main/utils/path-helpers.ts"],
  { encoding: "utf8" }
);
function loader(old, overrides) {
  return sourceLoader({
    ...overrides,
    $kOriginalEntries: old,
    $transform: (s, f) => {
      const source = old ? (originals[f] ?? s) : s;
      return overrides.$transform ? overrides.$transform(source, f) : source;
    },
  });
}
// Put the clock and every observed Promise in the source realm. Host/test-runner
// Promise assimilation is outside the application contract and adds its own turns.
function settlementClock(load, promises, labels, trace, prefix, count) {
  return load.inRealm(`(async function(promises, labels, trace, prefix, count) {
    promises.forEach((promise, index) => promise.then(value => trace.push([labels[index], value])));
    for (let index=0; index<count; index++) {
      queueMicrotask(() => trace.push([prefix,index]));
      await Promise.resolve();
    }
    await Promise.all(promises);
  })`)(promises, labels, trace, prefix, count);
}
async function run(old, mode) {
  const trace = [];
  const scenario = mode.replace("initialize-", "");
  let available = scenario !== "missing";
  const log = {
    info: (...x) => trace.push(["info", ...x]),
    warn: (...x) => trace.push(["warn", ...x.map((y) => (y instanceof Error ? y.message : y))]),
  };
  const fake = {
    ...fs,
    existsSync: (file) => {
      trace.push(["exists", file]);
      return available;
    },
    accessSync: (file) => {
      trace.push(["access", file]);
      if (scenario === "permission") throw Error("access");
    },
    chmodSync: (...x) => {
      trace.push(["chmod", ...x]);
      if (scenario === "permission") throw Error("chmod");
    },
  };
  const load = loader(old, {
    "node:fs": fake,
    "node:os": {
      ...os,
      platform: () => {
        trace.push(["platform"]);
        return "linux";
      },
    },
    "../utils/logger": { scopedLoggers: { engine: log } },
    $process: { platform: "linux", env: {}, cwd: () => "/fixture", resourcesPath: "/ship" },
  });
  const api = load(`${base}ffmpeg-manager.ts`).ffmpegManager;
  let error;
  try {
    api.getPath();
  } catch (e) {
    error = e.message;
  }
  trace.push(["initial", error]);
  const start = () => (mode.startsWith("initialize-") ? api.initialize() : api.ensureInitialized());
  const a = start().catch((e) => e.message);
  const b = start().catch((e) => e.message);
  trace.push(["returned"]);
  await settlementClock(load, [a, b], ["settled-a", "settled-b"], trace, "turn", 10);
  trace.push(["result", await a.catch((e) => e.message), await b.catch((e) => e.message)]);
  const ready = api.isReady();
  await settlementClock(load, [ready], ["ready"], trace, "ready-turn", 12);
  available = true;
  await api.ensureInitialized();
  trace.push(["path", api.getPath()]);
  return JSON.parse(JSON.stringify(trace));
}
for (const mode of [
  "success",
  "missing",
  "permission",
  "initialize-success",
  "initialize-missing",
  "initialize-permission",
])
  it(`ffmpeg matches frozen original: ${mode}`, async () => {
    assert.deepEqual(await run(false, mode), await run(true, mode));
  });
const logValue = (value) => (typeof value === "string" ? value.replace(/\n\s+at [^\n]+/g, "") : value);
async function kernel(old, mode) {
  const root = path.resolve(".cache/kernel-oracle-work");
  await fsp.rm(root, { recursive: true, force: true });
  await fsp.mkdir(root, { recursive: true });
  const trace = [];
  let id = 0;
  let version = "2026.01.01";
  const timers = [];
  const logger = Object.fromEntries(
    ["info", "warn", "error"].map((level) => [level, (message) => trace.push([level, logValue(message)])])
  );
  const node = path.join(root, "node");
  const ytdlp = path.join(root, "yt-dlp");
  await fsp.writeFile(node, "node");
  await fsp.writeFile(ytdlp, "ytdlp");
  await fsp.chmod(node, 0o755);
  await fsp.chmod(ytdlp, 0o755);
  if (mode === "invalid") {
    await fsp.mkdir(path.join(root, "kernel"));
    await fsp.writeFile(path.join(root, "kernel/state.json"), "{}");
  }
  if (["persisted", "pointer", "recovery", "newer"].includes(mode)) {
    const makeBundle = async (id, version) => {
      const directory = path.join(root, "kernel/bundles", id);
      await fsp.mkdir(directory, { recursive: true });
      await fsp.writeFile(path.join(directory, "yt-dlp"), "saved");
      await fsp.chmod(path.join(directory, "yt-dlp"), 0o755);
      return { id, ytDlp: { relativePath: `bundles/${id}/yt-dlp`, sha256: "a".repeat(64), size: 5, version } };
    };
    const active = await makeBundle("active", mode === "newer" ? "2025.01.01" : version);
    const previous = mode === "pointer" || mode === "recovery" ? await makeBundle("previous", version) : null;
    if (mode === "recovery") await fsp.rm(path.join(root, "kernel/bundles/active/yt-dlp"));
    await fsp.writeFile(
      path.join(root, "kernel/state.json"),
      JSON.stringify({ active, previous, failureCount: 2, nextCheckAt: 2000, schemaVersion: 2 })
    );
    await fsp.mkdir(path.join(root, "kernel/.staging-stale"));
  }
  const load = loader(old, {
    "node:crypto": { createHash, randomUUID: () => `bundle-${++id}` },
    $setTimeout: (callback, ms) => {
      timers.push(ms);
      return setTimeout(callback, 2 ** 30);
    },
  });
  const { YtDlpKernelService } = load(`${base}ytdlp-kernel-service.ts`);
  const service = new YtDlpKernelService({
    kernelRoot: path.join(root, "kernel"),
    bundledNodePath: node,
    bundledYtDlpPath: ytdlp,
    platform: "linux",
    bundledOnly: mode === "bundled",
    logger,
    now: () => 1000,
    random: () => 0.5,
    activate: (value) => trace.push(["activate", value]),
    fetch: async () => {
      const response = new Response("mirror", { status: mode === "retry" ? 503 : 200 });
      const body = response.body;
      if (body !== null) {
        const getReader = body.getReader.bind(body);
        const iterate = body[Symbol.asyncIterator].bind(body);
        body.getReader = (...args) => {
          trace.push(["body-reader"]);
          return getReader(...args);
        };
        body[Symbol.asyncIterator] = (...args) => {
          trace.push(["body-iterator"]);
          return iterate(...args);
        };
      }
      Object.defineProperty(response, "body", {
        get: () => {
          trace.push(["response-body"]);
          return body;
        },
      });
      return response;
    },
    runCommand: async (file, args) => {
      trace.push(["command", path.relative(root, file), args]);
      if (args.includes("--update-to")) {
        if (mode === "mirror" || mode === "retry") throw Error("update sentinel");
        version = "2026.02.01";
      }
      return { stdout: file === node ? "v22.23.4\n" : `${version}\n`, stderr: "" };
    },
  });
  service.on("status", (value) => trace.push(["status", value]));
  const first = service.prepare();
  const second = service.prepare();
  trace.push(["same", first === second]);
  assert.equal(await first, true);
  trace.push(["prepared", service.getStatus()]);
  service.startBackgroundUpdates();
  await service.checkForUpdates();
  trace.push(["updated", service.getStatus()]);
  try {
    trace.push(["persisted", JSON.parse(await fsp.readFile(path.join(root, "kernel/state.json"), "utf8"))]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    trace.push(["persisted", null]);
  }
  service.stop();
  trace.push(["timers", timers]);
  await fsp.rm(root, { recursive: true, force: true });
  return JSON.parse(JSON.stringify(trace));
}
for (const mode of ["managed", "bundled", "mirror", "invalid", "persisted", "pointer", "recovery", "newer", "retry"])
  it(`kernel matches frozen original: ${mode}`, async () => {
    const old = await kernel(true, mode);
    const now = await kernel(false, mode);
    assert.deepEqual(now, old);
  });
async function command(old, mode) {
  const load = loader(old, {});
  const { runKernelCommand } = load(`${base}ytdlp-kernel-command.ts`);
  const controller = new AbortController();
  if (mode === "abort") controller.abort();
  const code =
    mode === "output"
      ? "process.stdout.write('\\uFEFFhéllo');process.stderr.write('tail');"
      : mode === "exit"
        ? "process.stderr.write('bad');process.exitCode=7"
        : "setInterval(()=>{},1000)";
  try {
    const value = await runKernelCommand(
      mode === "spawn" ? "/definitely/not-a-kernel" : process.execPath,
      ["-e", code],
      {
        timeoutMs: mode === "timeout" ? 20 : 2000,
        signal: controller.signal,
      }
    );
    return { keys: Object.keys(value), value: JSON.parse(JSON.stringify(value)) };
  } catch (error) {
    return { name: error.name, message: error.message, code: error.code, syscall: error.syscall, path: error.path };
  }
}
for (const mode of ["output", "exit", "spawn", "timeout", "abort"])
  it(`raw command matches frozen original: ${mode}`, async () =>
    assert.deepEqual(await command(false, mode), await command(true, mode)));
async function gallery(old, mode) {
  const trace = [];
  const present = true;
  const engine = {
    warn: (...v) => trace.push(["warn", ...v.map((x) => (x instanceof Error ? x.message : x))]),
    info: () => {},
  };
  const host = {
    ...fs,
    existsSync: (file) => {
      trace.push(["exists", file]);
      return mode === "lookup" ? file === "/system/gallery" : present;
    },
    chmodSync: (...args) => {
      trace.push(["chmod", ...args]);
      if (mode === "permission") throw Error("permission sentinel");
    },
  };
  const load = loader(old, {
    "node:fs": host,
    "node:os": { ...os, platform: () => "linux" },
    "node:child_process": {
      execFileSync: (...args) => {
        trace.push(["lookup", ...args]);
        return Buffer.from("/missing\n/system/gallery\n");
      },
    },
    "../utils/logger": { scopedLoggers: { engine } },
    "./social-session-manager": {
      socialSessionManager: {
        cookieArgs: (url) => {
          trace.push(["cookies", url]);
          return ["--cookies", "session"];
        },
      },
    },
    $process: {
      platform: "linux",
      env: mode === "override" ? { GALLERY_DL_PATH: " /override " } : {},
      cwd: () => "/fixture",
      resourcesPath: "/ship",
    },
  });
  const api = load(`${base}gallery-dl-manager.ts`).galleryDlManager;
  for (let i = 0; i < 2; i++) trace.push(["path", api.getPath()]);
  trace.push(["args", api.getRuntimeArgs({ browserForCookies: "chrome" }, "https://fixture.invalid")]);
  return JSON.parse(JSON.stringify(trace));
}
// Existing files get a read-only receipt. Pin that one extra hook without
// changing any other argument, lookup, or observer in the frozen trace.
function withSavedFileInspection(trace, resources = "/fixture/resources") {
  const source = `${resources}/gallery-dl-extractors/source_metadata.py`;
  const tag = { name: "python", event: "after", function: `${source}:tag` };
  const inspect = { name: "python", event: "skip", function: `${source}:inspect_saved` };
  const original = `extractor.postprocessors=${JSON.stringify([tag])}`;
  const expected = structuredClone(trace);
  const rows = expected.filter(
    ([method, status]) => method === "args" || (method === "getRuntimeArgs" && status === "return")
  );
  assert.equal(rows.length, 1);
  const args = rows[0].at(-1);
  assert.equal(args.filter((arg) => arg === original).length, 1);
  args[args.indexOf(original)] = `extractor.postprocessors=${JSON.stringify([tag, inspect])}`;
  return expected;
}
for (const mode of ["bundled", "permission", "lookup", "override"])
  it(`gallery discovery matches frozen original: ${mode}`, async () => {
    const actual = await gallery(false, mode);
    const frozen = await gallery(true, mode);
    // System lookup resolves metadata from the packaged resource directory.
    const resources = mode === "lookup" ? "/ship" : "/fixture/resources";
    assert.deepEqual(actual, withSavedFileInspection(frozen, resources));
  });
function ytdlp(old, runtime) {
  const trace = [];
  const original = Error("wrapper sentinel");
  class Wrapper {
    constructor(file) {
      trace.push(["wrapper", file]);
      if (file === "bad") throw original;
      this.file = file;
    }
  }
  const load = loader(old, {
    "yt-dlp-wrap-plus": Wrapper,
    "node:fs": {
      ...fs,
      existsSync: (file) => {
        trace.push(["exists", file]);
        return false;
      },
    },
    "../utils/logger": {
      scopedLoggers: { engine: { info: (v) => trace.push(["info", v]), warn: (v) => trace.push(["warn", v]) } },
    },
    $process: { env: { YTDLP_JS_RUNTIME: runtime, YTDLP_JS_RUNTIME_PATH: " /missing " } },
  });
  const api = load(`${base}ytdlp-manager.ts`).ytdlpManager;
  for (const key of ["getPath", "getInstance"])
    try {
      api[key]();
    } catch (e) {
      trace.push([key, e.message]);
    }
  trace.push(["ready", api.isReady()]);
  api.activate({ ytDlpPath: "good", jsRuntimePath: "node" });
  try {
    api.activate({ ytDlpPath: "bad", jsRuntimePath: "node" });
  } catch (e) {
    assert.equal(e, original);
    trace.push(["original", e.message]);
  }
  const args = api.getJsRuntimeArgs();
  args.push("mutated");
  trace.push(["current", api.getPath(), api.getInstance().file, api.getJsRuntimeArgs(), api.isReady()]);
  return JSON.parse(JSON.stringify(trace));
}
for (const mode of ["", " none ", "deno", "custom"])
  it(`yt-dlp activation matches frozen original: ${mode}`, () =>
    assert.deepEqual(ytdlp(false, mode), ytdlp(true, mode)));
function paths(old) {
  const trace = [];
  const load = loader(old, {
    "node:fs": {
      ...fs,
      existsSync: (file) => {
        trace.push(["exists", file]);
        return file === "/fixture/resources/marker";
      },
    },
    "node:os": {
      ...os,
      homedir: () => {
        trace.push(["home"]);
        return "/fixture/home";
      },
    },
    $process: {
      cwd: () => {
        trace.push(["cwd"]);
        return "/fixture";
      },
      get resourcesPath() {
        trace.push(["resources"]);
        return "/ship";
      },
    },
  });
  const bundled = load(`${base}bundled-resources-path.ts`);
  for (const markers of [[], ["marker"], ["missing"]])
    trace.push(["resolve", bundled.resolveBundledResourcesPath(markers)]);
  const models = load(`${base}ytdlp-kernel-model.ts`);
  for (const entry of ["inside", "../outside", "/absolute"])
    try {
      trace.push(["relative", models.resolveKernelRelativePath("/root", entry)]);
    } catch (e) {
      trace.push(["relativeError", e.message]);
    }
  const helper = load("apps/desktop/src/main/utils/path-helpers.ts");
  for (const raw of ["~", "~/here", "plain", "~other"]) trace.push(["homePath", helper.resolvePathWithHome(raw)]);
  return JSON.parse(JSON.stringify(trace));
}
it("resource and traversal primitives match frozen original", () => assert.deepEqual(paths(false), paths(true)));
async function filesystemIdentity(transform) {
  const load = loader(false, { $transform: transform });
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const ManagedRuntime = await import("effect/ManagedRuntime");
  const { KernelFiles, KernelRuntime } = load(`${base}DesktopKernel.service.ts`);
  const { kernelFilesLayer } = load(`${base}KernelFiles.driver.ts`);
  const { kernelError } = load(`${base}legacy/KernelRuntime.entry.ts`);
  const original = new TypeError("filesystem sentinel");
  original.code = "EACCES";
  const runtime = ManagedRuntime.make(
    kernelFilesLayer({ read: () => Promise.reject(original) }).pipe(
      Layer.provide(Layer.succeed(KernelRuntime, { format: String }))
    )
  );
  try {
    const result = await runtime.runPromiseExit(Effect.flatMap(KernelFiles, (files) => files.read("/fixture")));
    assert.equal(result._tag, "Failure");
    assert.equal(kernelError(result.cause), original);
    assert.equal(kernelError(result.cause).code, "EACCES");
  } finally {
    await runtime.dispose();
  }
}
it("filesystem driver preserves original failure identity until the legacy cut", () => filesystemIdentity());
it("rejects the IR-1 mutation that maps an original failure inside the shared driver", async () => {
  let injected = false;
  await assert.rejects(
    () =>
      filesystemIdentity((source, file) => {
        if (file !== `${base}KernelFiles.driver.ts`) return source;
        const anchor = "OriginalFailure.make({ original, operation,";
        assert(source.includes(anchor), "early mapping mutation must reach the shared driver");
        injected = true;
        return source.replace(anchor, 'OriginalFailure.make({ original: new Error("early mapping"), operation,');
      }),
    { code: "ERR_ASSERTION" }
  );
  assert(injected, "early mapping mutation must be applied");
});
it("native kernel scope closes an in-flight update and releases acquired timer/staging resources", async () => {
  const load = loader(false, {});
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const ManagedRuntime = await import("effect/ManagedRuntime");
  const Deferred = await import("effect/Deferred");
  const { KernelFiles, KernelRuntime, KernelHttp, KernelProcess, KernelOwner } = load(
    `${base}DesktopKernel.service.ts`
  );
  const { desktopKernelLayer } = load(`${base}DesktopKernel.layer.ts`);
  const trace = [];
  const begun = Deferred.makeUnsafe();
  let id = 0;
  const state = {
    schemaVersion: 2,
    active: {
      id: "active",
      ytDlp: { relativePath: "bundles/active/yt-dlp", sha256: "a".repeat(64), size: 5, version: "2026.01.01" },
    },
    previous: null,
    failureCount: 0,
    nextCheckAt: 0,
  };
  const files = Layer.succeed(KernelFiles, {
    read: () => Effect.succeed(JSON.stringify(state)),
    parse: (value) => Effect.sync(() => JSON.parse(value)),
    stringify: (value) => Effect.sync(() => JSON.stringify(value)),
    stat: () => Effect.succeed({ size: 5, mode: 0o755, isFile: () => true }),
    list: () => Effect.succeed([]),
    write: () => Effect.void,
    mkdir: () => Effect.void,
    copy: () => Effect.void,
    copyProgress: () => Effect.void,
    rename: () => Effect.void,
    chmod: () => Effect.void,
    hash: () => Effect.succeed("a".repeat(64)),
    remove: (file) =>
      Effect.sync(() => {
        trace.push(["remove", file]);
      }),
  });
  const host = Layer.succeed(KernelRuntime, {
    path,
    platform: "linux",
    root: "/fixture",
    bundledOnly: false,
    bundledYtDlpPath: "/ytdlp",
    bundledNodePath: "/node",
    now: Effect.succeed(1000),
    random: Effect.succeed(0),
    uuid: Effect.sync(() => String(++id)),
    activate: () => Effect.void,
    publish: () => Effect.void,
    info: () => Effect.void,
    warn: () => Effect.void,
    error: () => Effect.void,
    format: String,
    turn: Effect.void,
    deliver: () => {},
    newAbortController: () => {
      const controller = new AbortController();
      controller.signal.addEventListener("abort", () => trace.push(["abort"]));
      return controller;
    },
    abortTimeout: (controller) => controller.abort(),
    after: (ms) =>
      Effect.sync(() => {
        trace.push(["timer", ms]);
        return Effect.sync(() => {
          trace.push(["clear", ms]);
        });
      }),
  });
  const command = Layer.succeed(KernelProcess, {
    run: (file, args) =>
      args.includes("--update-to")
        ? Deferred.succeed(begun, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                trace.push(["interrupted"]);
              })
            )
          )
        : Effect.succeed({ stdout: file === "/node" ? "v22.23.4" : "2026.01.01", stderr: "" }),
  });
  const http = Layer.succeed(KernelHttp, { get: () => Effect.die("unexpected mirror") });
  const runtime = ManagedRuntime.make(
    desktopKernelLayer.pipe(Layer.provide(Layer.mergeAll(files, host, command, http)))
  );
  try {
    const owner = runtime.runSync(KernelOwner);
    assert.equal(await runtime.runPromise(owner.prepare), true);
    runtime.runFork(owner.checkForUpdates);
    await runtime.runPromise(Deferred.await(begun));
  } finally {
    await runtime.dispose();
  }
  assert(trace.some((item) => item[0] === "abort"));
  assert(trace.some((item) => item[0] === "clear" && item[1] === 600000));
  assert(trace.some((item) => item[0] === "interrupted"));
  assert(trace.some((item) => item[0] === "remove" && item[1].includes(".staging-")));
});
it("HTTP interruption aborts before joining the actual body-copy completion", async () => {
  const load = loader(false, {});
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const ManagedRuntime = await import("effect/ManagedRuntime");
  const Fiber = await import("effect/Fiber");
  const { KernelRuntime, KernelHttp } = load(`${base}DesktopKernel.service.ts`);
  const { kernelHttpLayer } = load(`${base}KernelHttp.driver.ts`);
  let complete;
  let started;
  const physical = new Promise((resolve) => {
    complete = resolve;
  });
  const entered = new Promise((resolve) => {
    started = resolve;
  });
  const trace = [];
  const runtime = ManagedRuntime.make(
    kernelHttpLayer(async () => ({
      ok: true,
      status: 200,
      hasBody: true,
      copyTo: () => {
        started();
        return physical;
      },
    })).pipe(Layer.provide(Layer.succeed(KernelRuntime, { format: String })))
  );
  try {
    const host = runtime.runSync(KernelHttp);
    const response = await runtime.runPromise(host.get("/fixture", new AbortController().signal, Effect.void));
    const fiber = runtime.runFork(
      response.copyTo(
        "/fixture",
        new AbortController().signal,
        Effect.sync(() => {
          trace.push("abort");
        })
      )
    );
    await entered;
    const interrupt = Effect.runPromise(Fiber.interrupt(fiber)).then(() => trace.push("released"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(trace, ["abort"]);
    complete();
    await interrupt;
    assert.deepEqual(trace, ["abort", "released"]);
  } finally {
    complete();
    await runtime.dispose();
  }
});
async function kernelNoop(old, mode) {
  const load = loader(old, {});
  const { YtDlpKernelService } = load(`${base}ytdlp-kernel-service.ts`);
  const service = new YtDlpKernelService({
    bundledOnly: mode === "bundled",
    kernelRoot: "/unused",
    bundledNodePath: "/unused/node",
    bundledYtDlpPath: "/unused/ytdlp",
    platform: "linux",
    activate: () => {},
    fetch: async () => {
      throw Error("unexpected fetch");
    },
    runCommand: async () => {
      throw Error("unexpected command");
    },
  });
  if (mode === "stopped") service.stop();
  const trace = [];
  const first = service.checkForUpdates();
  const second = service.checkForUpdates();
  trace.push(["identity", first === second]);
  await settlementClock(load, [first], ["settled"], trace, "turn", 8);
  service.stop();
  return JSON.parse(JSON.stringify(trace));
}
for (const mode of ["bundled", "stopped"])
  it(`kernel synchronous no-op retains async method adoption: ${mode}`, async () =>
    assert.deepEqual(await kernelNoop(false, mode), await kernelNoop(true, mode)));

async function receiverConventions(old) {
  const load = loader(old, {
    "node:fs": { ...fs, existsSync: () => true, accessSync: () => {}, chmodSync: () => {} },
    "node:os": { ...os, platform: () => "linux" },
    "../utils/logger": { scopedLoggers: { engine: { info: () => {}, warn: () => {} } } },
    "./social-session-manager": { socialSessionManager: { cookieArgs: () => null } },
    $process: { platform: "linux", env: {}, cwd: () => "/fixture", resourcesPath: "/ship" },
  });
  const ffmpeg = load(`${base}ffmpeg-manager.ts`).ffmpegManager;
  const gallery = load(`${base}gallery-dl-manager.ts`).galleryDlManager;
  const trace = [["constructors", ffmpeg.constructor.name, gallery.constructor.name]];
  await ffmpeg.initialize();
  for (const [api, methods] of [
    [ffmpeg, ["getPath", "initialize", "ensureInitialized", "isReady"]],
    [gallery, ["getPath", "getRuntimeArgs"]],
  ]) {
    for (const method of methods) {
      let value;
      try {
        value = Reflect.apply(api[method], undefined, []);
      } catch (error) {
        trace.push([method, "throw", error.name]);
        continue;
      }
      if (value !== null && typeof value === "object" && typeof value.then === "function") {
        try {
          trace.push([method, "resolve", await value]);
        } catch (error) {
          trace.push([method, "reject", error.name]);
        }
      } else trace.push([method, "return", value]);
    }
  }
  return JSON.parse(JSON.stringify(trace));
}
it("legacy binary facade retains receiver and constructor conventions", async () =>
  assert.deepEqual(await receiverConventions(false), withSavedFileInspection(await receiverConventions(true))));

const turns = async (count) => {
  for (let index = 0; index < count; index++) await new Promise((resolve) => setImmediate(resolve));
};
const failure = (error) => ({ name: error.name, message: error.message, code: error.code });
async function update(old, mode) {
  const root = path.resolve(`.cache/kernel-oracle-update-${process.pid}`);
  await fsp.rm(root, { recursive: true, force: true });
  await fsp.mkdir(root, { recursive: true });
  const trace = [];
  const timers = [];
  let id = 0;
  let version = "2026.01.01";
  let stackReads = 0;
  const node = path.join(root, "node");
  const ytdlp = path.join(root, "yt-dlp");
  for (const file of [node, ytdlp]) {
    await fsp.writeFile(file, path.basename(file));
    await fsp.chmod(file, 0o755);
  }
  if (mode === "persisted-retry") {
    const directory = path.join(root, "kernel/bundles/active");
    await fsp.mkdir(directory, { recursive: true });
    await fsp.writeFile(path.join(directory, "yt-dlp"), "saved");
    await fsp.chmod(path.join(directory, "yt-dlp"), 0o755);
    const active = {
      id: "active",
      ytDlp: { relativePath: "bundles/active/yt-dlp", sha256: "a".repeat(64), size: 5, version },
    };
    await fsp.writeFile(
      path.join(root, "kernel/state.json"),
      JSON.stringify({ active, previous: null, failureCount: 2, nextCheckAt: 2000, schemaVersion: 2 })
    );
  }
  const counted = Error("managed probe sentinel");
  Object.defineProperty(counted, "stack", {
    get: () => {
      stackReads++;
      return "managed probe stack";
    },
  });
  let release;
  const bodyAcquired = new Promise((resolve) => {
    release = resolve;
  });
  const load = loader(old, {
    "node:crypto": { createHash, randomUUID: () => `bundle-${++id}` },
    $setTimeout: (callback, ms) => {
      timers.push(ms);
      return setTimeout(callback, 2 ** 30);
    },
  });
  const { YtDlpKernelService } = load(`${base}ytdlp-kernel-service.ts`);
  const service = new YtDlpKernelService({
    kernelRoot: path.join(root, "kernel"),
    bundledNodePath: node,
    bundledYtDlpPath: ytdlp,
    platform: "linux",
    logger: Object.fromEntries(
      ["info", "warn", "error"].map((level) => [level, (message) => trace.push([level, logValue(message)])])
    ),
    now: () => 1000,
    random: () => 0.5,
    activate: (value) => trace.push(["activate", path.relative(root, value.ytDlpPath)]),
    fetch: async () => {
      trace.push(["fetch"]);
      if (mode === "persisted-retry") return new Response("unavailable", { status: 503 });
      if (mode === "mirror-nonweb") return { ok: true, status: 200, body: { fixture: true } };
      return new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array([1]));
            release();
            return new Promise(() => {});
          },
        }),
        { status: 200 }
      );
    },
    runCommand: async (file, args) => {
      trace.push(["command", path.relative(root, file), args]);
      if (mode === "stack-reads" && file.includes(".staging-")) throw counted;
      if (args.includes("--update-to")) {
        if (mode === "dir-new") {
          await fsp.mkdir(`${file}.new`, { recursive: true });
          await fsp.writeFile(path.join(`${file}.new`, "partial"), "partial");
          version = "2026.02.01";
        } else throw Error("update sentinel");
      }
      return { stdout: file === node ? "v22.23.4\n" : `${version}\n`, stderr: "" };
    },
  });
  service.on("status", (value) => trace.push(["status", value.state, value.source]));
  trace.push(["prepared", await service.prepare()]);
  if (mode === "stack-reads") trace.push(["stack-reads", stackReads]);
  service.startBackgroundUpdates();
  const checked = service.checkForUpdates().then(
    () => "resolved",
    (error) => failure(error)
  );
  if (mode === "mirror-stall") {
    await Promise.race([bodyAcquired, new Promise((resolve) => setTimeout(resolve, 3000))]);
    service.stop();
  }
  const settled = await Promise.race([checked, new Promise((resolve) => setTimeout(() => resolve("hung"), 3000))]);
  trace.push(["checked", settled]);
  if (mode === "managed-bytes" || mode === "persisted-retry")
    trace.push(["state-bytes", await fsp.readFile(path.join(root, "kernel/state.json"), "utf8")]);
  service.stop();
  trace.push(["timers", timers]);
  await fsp.rm(root, { recursive: true, force: true });
  return JSON.parse(JSON.stringify(trace));
}
for (const mode of ["managed-bytes", "persisted-retry", "mirror-stall", "mirror-nonweb", "dir-new", "stack-reads"])
  it(`kernel update matches frozen original: ${mode}`, async () =>
    assert.deepEqual(await update(false, mode), await update(true, mode)));

async function reentry(old) {
  const trace = [];
  const timers = [];
  const load = loader(old, {
    $setTimeout: (callback, ms) => {
      timers.push(callback);
      trace.push(["timer", ms]);
      return setTimeout(() => {}, 0);
    },
  });
  const { YtDlpKernelService } = load(`${base}ytdlp-kernel-service.ts`);
  const service = new YtDlpKernelService({
    kernelRoot: "/unused",
    bundledNodePath: "/unused/node",
    bundledYtDlpPath: "/unused/ytdlp",
    platform: "linux",
    now: () => 1000,
    activate: () => {},
    fetch: async () => {
      throw Error("unexpected fetch");
    },
    runCommand: async () => {
      throw Error("unexpected command");
    },
  });
  service.prepare = () => {
    trace.push(["prepare-override"]);
    return Promise.resolve(false);
  };
  await service.checkForUpdates();
  service.checkForUpdates = () => {
    trace.push(["check-override"]);
    return Promise.resolve();
  };
  trace.push(["timers", timers.length]);
  for (const callback of timers.splice(0)) callback();
  await turns(5);
  service.stop();
  return trace;
}
it("internal kernel re-entry routes through overridable facade methods", async () =>
  assert.deepEqual(await reentry(false), await reentry(true)));

function hostStop(old) {
  const trace = [];
  const load = loader(old, {
    electron: { app: { getPath: () => path.resolve(".cache/kernel-oracle-user") } },
    "../settings.compatibility": { settingsManager: { get: () => undefined } },
    "../../settings.compatibility": { settingsManager: { get: () => undefined } },
    "./system-locale": { readElectronLocaleHints: () => ({}) },
    "../utils/logger": { scopedLoggers: { engine: { info: () => {}, warn: () => {}, error: () => {} } } },
    "node:fs": { ...fs, existsSync: () => false },
    $process: { platform: "linux", env: {}, cwd: () => "/fixture", resourcesPath: "/ship" },
  });
  const host = load(`${base}ytdlp-kernel-host.ts`);
  try {
    host.getYtDlpKernelService();
  } catch (error) {
    trace.push(["get", error.message]);
  }
  const service = host.initializeYtDlpKernelService();
  trace.push(["same", host.initializeYtDlpKernelService() === service, host.getYtDlpKernelService() === service]);
  const stop = service.stop.bind(service);
  service.stop = () => {
    trace.push(["facade-stop"]);
    stop();
  };
  service.on("status", () => {});
  trace.push(["listeners", service.listenerCount("status")]);
  host.stopYtDlpKernelService();
  trace.push(["listeners", service.listenerCount("status")]);
  return trace;
}
it("kernel host stop routes through the facade and releases listeners", () =>
  assert.deepEqual(hostStop(false), hostStop(true)));

async function signalListeners(old) {
  const trace = [];
  const listeners = [];
  const signal = {
    get aborted() {
      trace.push(["aborted"]);
      return false;
    },
    addEventListener: (type, listener, options) => {
      listeners.push(listener);
      trace.push(["add", type, options]);
    },
    removeEventListener: (type, listener) => {
      trace.push(["remove", type, listeners.includes(listener)]);
    },
  };
  const { runKernelCommand } = loader(old, {})(`${base}ytdlp-kernel-command.ts`);
  trace.push(["result", await runKernelCommand(process.execPath, ["-e", ""], { timeoutMs: 2000, signal })]);
  return JSON.parse(JSON.stringify(trace));
}
it("kernel command releases its abort listener on close", async () =>
  assert.deepEqual(await signalListeners(false), await signalListeners(true)));

it("interrupting a native kernel command waits for the child to close", async () => {
  const Effect = await import("effect/Effect");
  const Fiber = await import("effect/Fiber");
  const { kernelCommandProcess } = loader(false, {})(`${base}legacy/KernelCommand.entry.ts`);
  const commands = typeof kernelCommandProcess === "function" ? kernelCommandProcess() : kernelCommandProcess;
  const marker = path.resolve(`.cache/kernel-oracle-pid-${process.pid}`);
  await fsp.rm(marker, { force: true });
  const fiber = Effect.runFork(
    commands.run(
      process.execPath,
      ["-e", "require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)", marker],
      { timeoutMs: 20000 }
    )
  );
  let pid;
  for (let attempt = 0; pid === undefined && attempt < 400; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    pid = Number(await fsp.readFile(marker, "utf8").catch(() => "")) || undefined;
  }
  assert(pid !== undefined, "child must start");
  await Effect.runPromise(Fiber.interrupt(fiber));
  let observed = "alive";
  try {
    process.kill(pid, 0);
  } catch (error) {
    observed = error.code;
  }
  await fsp.rm(marker, { force: true });
  assert.equal(observed, "ESRCH");
});

function homePaths(old) {
  const load = loader(old, {
    "node:os": { ...os, homedir: () => "/fixture/home" },
  });
  const { resolvePathWithHome } = load("apps/desktop/src/main/utils/path-helpers.ts");
  return ["~\\here", "~\\", " ~\\a\\b ", 42, {}, true].map((raw) => {
    try {
      return ["value", resolvePathWithHome(raw)];
    } catch (error) {
      return ["error", error.constructor.name, error.message];
    }
  });
}
it("home paths expand the backslash form and retain non-string failures", () =>
  assert.deepEqual(homePaths(false), homePaths(true)));

it("tilde slash expands to the joined home child", () => {
  const load = loader(false, {
    "node:os": { ...os, homedir: () => "/fixture/home" },
  });
  const { resolvePathWithHome } = load("apps/desktop/src/main/utils/path-helpers.ts");
  assert.equal(resolvePathWithHome("~/child"), path.join("/fixture/home", "child"));
});

async function moduleLoad(old) {
  const real = await import("effect/ManagedRuntime");
  let made = 0;
  const load = loader(old, {
    "effect/ManagedRuntime": {
      ...real,
      make: (...args) => {
        made++;
        return real.make(...args);
      },
    },
    electron: { app: { getPath: () => path.resolve(".cache/kernel-oracle-user") } },
    "../settings.compatibility": { settingsManager: { get: () => undefined } },
    "../../settings.compatibility": { settingsManager: { get: () => undefined } },
    "./system-locale": { readElectronLocaleHints: () => ({}) },
    "./social-session-manager": { socialSessionManager: { cookieArgs: () => null } },
  });
  const trace = [];
  for (const name of names) {
    load(`${base}${name}.ts`);
    trace.push([name, made]);
  }
  for (const [name, exported] of [
    ["ffmpeg-manager", "ffmpegManager"],
    ["gallery-dl-manager", "galleryDlManager"],
    ["ytdlp-manager", "ytdlpManager"],
  ]) {
    const instance = load(`${base}${name}.ts`)[exported];
    trace.push([name, Object.getOwnPropertyNames(Object.getPrototypeOf(instance))]);
  }
  return trace;
}
it("binary and kernel modules stay lazy at import and retain prototype shape", async () =>
  assert.deepEqual(await moduleLoad(false), await moduleLoad(true)));

it("strict kernel host stop releases listeners without the facade", async () => {
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const ManagedRuntime = await import("effect/ManagedRuntime");
  const Scheduler = await import("effect/Scheduler");
  let released = 0;
  const load = loader(false, {});
  const { makeKernelHost } = load("apps/desktop/src/main/lib/KernelHost.layer.ts");
  const { KernelHost } = load("apps/desktop/src/main/lib/DesktopKernel.service.ts");
  const runtime = ManagedRuntime.make(
    Layer.effect(
      KernelHost,
      makeKernelHost(
        Effect.sync(() => ({
          owner: { stop: Effect.void },
          releaseListeners: Effect.sync(() => {
            released++;
          }),
        }))
      )
    ).pipe(Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true)))
  );
  const host = runtime.runSync(KernelHost);
  runtime.runSync(host.initialize);
  runtime.runSync(host.stop);
  await runtime.dispose();
  assert.equal(released, 1);
});

it("strict kernel host stop runs the owner before releasing listeners", async () => {
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const ManagedRuntime = await import("effect/ManagedRuntime");
  const Scheduler = await import("effect/Scheduler");
  const trace = [];
  const load = loader(false, {});
  const { makeKernelHost } = load("apps/desktop/src/main/lib/KernelHost.layer.ts");
  const { KernelHost } = load("apps/desktop/src/main/lib/DesktopKernel.service.ts");
  const runtime = ManagedRuntime.make(
    Layer.effect(
      KernelHost,
      makeKernelHost(
        Effect.sync(() => ({
          owner: {
            stop: Effect.sync(() => {
              trace.push("owner-stop");
            }),
          },
          releaseListeners: Effect.sync(() => {
            trace.push("release");
          }),
        }))
      )
    ).pipe(Layer.provideMerge(Layer.succeed(Scheduler.PreventSchedulerYield, true)))
  );
  const host = runtime.runSync(KernelHost);
  runtime.runSync(host.initialize);
  runtime.runSync(host.stop);
  await runtime.dispose();
  assert.deepEqual(trace, ["owner-stop", "release"]);
});

it("abort failure is a KernelFailure before the legacy cut", async () => {
  const Cause = await import("effect/Cause");
  const Effect = await import("effect/Effect");
  const load = loader(false, {});
  const { kernelCommandProcess } = load(`${base}legacy/KernelCommand.entry.ts`);
  const { KernelFailure } = load("apps/desktop/src/main/lib/Kernel.errors.ts");
  const commands = kernelCommandProcess();
  const controller = new AbortController();
  controller.abort();
  const exit = await Effect.runPromise(
    Effect.exit(
      commands.run(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
        timeoutMs: 2000,
        signal: controller.signal,
      })
    )
  );
  assert.equal(exit._tag, "Failure");
  const error = Cause.squash(exit.cause);
  assert.equal(error instanceof KernelFailure, true);
  assert.equal(error.legacyMessage, `Kernel command aborted: ${process.execPath}`);
});

it("kernel update clears each armed timeout after stop", async () => {
  const handles = new Set();
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  let clears = 0;
  globalThis.setTimeout = (callback, delay, ...args) => {
    const handle = realSet(callback, delay, ...args);
    if (delay === 2 ** 30) handles.add(handle);
    return handle;
  };
  globalThis.clearTimeout = (timer) => {
    if (handles.has(timer)) clears += 1;
    return realClear(timer);
  };
  try {
    await update(false, "managed-bytes");
    assert.ok(handles.size > 0, "the update must arm a timeout");
    assert.equal(clears, handles.size);
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    for (const handle of handles) realClear(handle);
  }
});

it("ffmpeg getPath reads ffmpegPath once", () => {
  const load = loader(false, {
    "node:fs": { ...fs, existsSync: () => true, accessSync: () => {}, chmodSync: () => {} },
    "node:os": { ...os, platform: () => "linux" },
    "../utils/logger": { scopedLoggers: { engine: { info: () => {}, warn: () => {} } } },
    "./social-session-manager": { socialSessionManager: { cookieArgs: () => null } },
    $process: { platform: "linux", env: {}, cwd: () => "/fixture", resourcesPath: "/ship" },
  });
  const ffmpeg = load(`${base}ffmpeg-manager.ts`).ffmpegManager;
  let reads = 0;
  Object.defineProperty(ffmpeg, "ffmpegPath", {
    configurable: true,
    get() {
      reads += 1;
      return null;
    },
  });
  try {
    ffmpeg.getPath();
  } catch (error) {
    assert.equal(error instanceof Error, true);
  }
  assert.equal(reads, 1);
});

it("raw lifecycle stays stock unless exactly true and spans DownloadProcess.start", async () => {
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const ChildProcessSpawner = await import("effect/process/ChildProcessSpawner");
  const Tracer = await import("effect/Tracer");
  const load = sourceLoader({});
  const { ProcessRequests } = load("packages/task-queue/src/ProcessControl.service.ts");
  const { DownloadProcess, RawProcessPrimitive } = load("packages/downloader-core/src/DownloadProcess.service.ts");
  const { layer, rawLayer } = load("packages/downloader-core/src/Process.driver.ts");
  const spec = {
    command: "fixture",
    argv: [],
    env: undefined,
    extendEnv: false,
    cwd: undefined,
    detached: false,
    windowsHide: true,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  };
  const requests = Layer.succeed(ProcessRequests, {
    pid: Effect.fn("fixture.pid")(() => Effect.void),
    group: Effect.fn("fixture.group")(() => Effect.void),
    tree: Effect.fn("fixture.tree")(() => Effect.void),
  });
  const stock = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(Effect.fn("fixture.stock")(() => Effect.die("stock-selected")))
  );
  const raw = Layer.succeed(
    RawProcessPrimitive,
    DownloadProcess.of({ start: Effect.fn("fixture.raw")(() => Effect.die("raw-selected")) })
  );
  const sink = { abort: Effect.void, emit: Effect.fn("fixture.emit")(() => Effect.void) };
  const selected = (built, lifecycle) =>
    Effect.gen(function* () {
      const names = [];
      const tracer = Tracer.make({
        span(options) {
          names.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const service = yield* DownloadProcess;
      const input = lifecycle === "omitted" ? spec : { ...spec, rawLifecycle: lifecycle };
      const result = yield* Effect.withTracer(Effect.exit(service.start(input, sink)), tracer);
      const text = String(result);
      const choice = text.includes("raw-selected")
        ? "raw-selected"
        : text.includes("stock-selected")
          ? "stock-selected"
          : text.slice(0, 180);
      return { choice, span: names[0] };
    }).pipe(Effect.provide(built));
  const stockLayer = layer.pipe(Layer.provideMerge(Layer.mergeAll(requests, stock, raw)));
  const rawBuilt = rawLayer.pipe(Layer.provideMerge(Layer.mergeAll(requests, stock, raw)));
  const observed = await Effect.runPromise(
    Effect.gen(function* () {
      return {
        stockFalse: yield* selected(stockLayer, false),
        rawTrue: yield* selected(rawBuilt, true),
        rawFalse: yield* selected(rawBuilt, false),
        rawOmitted: yield* selected(rawBuilt, "omitted"),
      };
    })
  );
  assert.deepEqual(observed, {
    stockFalse: { choice: "stock-selected", span: "DownloadProcess.start" },
    rawTrue: { choice: "raw-selected", span: "fixture.raw" },
    rawFalse: { choice: "stock-selected", span: "DownloadProcess.start" },
    rawOmitted: { choice: "stock-selected", span: "DownloadProcess.start" },
  });
});

it("strict process redirect is opt-in and uses the raw layer", () => {
  const plain = sourceLoader({});
  const opted = sourceLoader({ $kStrictProcess: true });
  const legacy = plain("packages/downloader-core-legacy/src/Process.layer.ts");
  const strict = opted("packages/downloader-core-legacy/src/Process.layer.ts");
  assert.equal(typeof legacy.makeProcessLayer, "function");
  assert.equal(legacy.makeProcessLayer.name, "makeProcessLayer");
  assert.match(String(strict.makeProcessLayer), /rawLayer/);
  assert.doesNotMatch(String(legacy.makeProcessLayer), /rawLayer/);
});
/** Names of independent frozen-source qualification cases.
 * **Example** (Find a raw command case)
 * ```ts
 * import { caseNames } from "./KernelOracle.entry.mjs"
 * caseNames.includes("raw command matches frozen original: output") // => true
 * ```
 * @category testing
 * @since 0.0.0
 */
export const caseNames = cases.map((row) => row.name);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.equal(process.version, "v22.23.4", "K Promise clocks require the pinned Node engine");
  const selected = cases.find((row) => row.name === process.argv[2]);
  assert(selected, "Node oracle case must be registered");
  await selected.body();
  console.log(JSON.stringify({ case: selected.name, passed: true }));
}
