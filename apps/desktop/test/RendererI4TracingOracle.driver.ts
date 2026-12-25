import { createRequire } from "node:module";
import { deserialize } from "node:v8";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { build } from "esbuild";
import { fixtureRunner } from "./RendererI4TracingTest.entry.js";

const entry = "apps/desktop/test/RendererI4TracingTest.entry.ts";
const promiseDriver = "apps/desktop/test/LegacyRejectionTest.driver.ts";
const tracingContract = "apps/desktop/src/shared/RendererTracePolicy.service.ts";
const historicalThumbnail = "apps/desktop/src/main/ipc/services/thumbnail-service.ts";
const historicalHistory = "apps/desktop/src/main/ipc/services/history-service.ts";
const historicalEngine = "apps/desktop/src/main/lib/download-facade.ts";
const historicalDownloads = "apps/desktop/src/main/ipc/services/download-service.ts";
const historicalPlayer = "apps/desktop/src/main/ipc/services/player-service.ts";
const historicalCookies = "apps/desktop/src/main/ipc/services/browser-cookies-service.ts";
const captureWindow = "apps/desktop/src/main/lib/share-capture-window.ts";
const historicalImports = [
  ["historicalThumbnailModule", "../src/main/ipc/services/thumbnail-service.ts"],
  ["historicalHistoryModule", "../src/main/ipc/services/history-service.ts"],
  ["historicalDownloadsModule", "../src/main/ipc/services/download-service.ts"],
  ["historicalPlayerModule", "../src/main/ipc/services/player-service.ts"],
  ["historicalCookiesModule", "../src/main/ipc/services/browser-cookies-service.ts"],
  ["historicalFilesModule", "../src/main/ipc/legacy/Files.entry.ts"],
] as const;
const historicalRegistrar = "apps/desktop/src/main/legacy/registrar.ts";
const nativePorts: Readonly<Record<string, string>> = {
  ipc: "export const ipcMain = { handle: (...args) => globalThis.__vidbeeTracePorts.handle(...args) };",
  history: `export const historyManager = Object.fromEntries(
    ["getHistory", "getHistoryById", "removeHistoryItem", "removeHistoryItems", "removeHistoryByPlaylistId"]
      .map((method) => [method, (...args) => globalThis.__vidbeeTracePorts.history(method, ...args)])
  );`,
  historicalDownloadOwner: `
    import { downloadEngine as engine } from "vidbee-test-historical-download-engine";
    export const downloadEngine = new Proxy(engine, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        return typeof value !== "function" ? value : (...args) => {
          globalThis.__vidbeeTracePorts.downloadPorts.observeEntry(property, args);
          return Reflect.apply(value, target, args);
        };
      }
    });
  `,
  downloadLegacy: `
    const ports = () => globalThis.__vidbeeTracePorts.downloadPorts;
    export const enqueueInstagramProfileDownload = (...args) => ports().enqueueInstagram(...args);
    export const expandTikTokShortLink = (...args) => ports().resolveUrl(...args);
    export const FanslyCommandSchema = { parse: (input) => input };
    export const SocialMediaOptionsSchema = { parse: (input) => input };
    export const downloadSocialMedia = (...args) => ports().enqueue(...args);
    export const previewSocialMedia = (...args) => ports().preview(...args);
  `,
  downloadHost: `
    const ports = () => globalThis.__vidbeeTracePorts.downloadPorts;
    export const settingsManager = { getAll: () => ports().readSettings() };
    export const scopedLoggers = { download: {
      debug: (...args) => ports().logger.debug(...args),
      error: (...args) => ports().logger.error(...args),
      warn: (...args) => ports().logger.warn(...args)
    } };
    export const socialSessionManager = { open: (...args) => ports().open(...args) };
    export const getSocialProfileManager = () => ports().social;
    export const getDesktopFanslyProfiles = () => ports().fansly;
    export const getDesktopOnlyFansProfiles = () => ports().onlyFans;
    export const getDesktopInstagramProfileInspector = () => ports().instagram;
    export const getDesktopTaskQueue = () => ports().queue;
    export const startDesktopTaskQueue = async () => {};
    export const applyDesktopQueueConcurrency = () => {};
    export const resolveDesktopDownloadDir = () => "";
    export const sourceAdmission = {};
    export const dispatchInput = (task) => task.input;
    export const galleryDlManager = {};
    export const toSharedSettings = () => ports().getRuntimeSettings();
    export const fetchPlaylistInfo = async () => ports().playlist();
    export const fetchVideoInfo = async () => ports().video();
    export const fetchVideoInfoWithCommand = async () => ports().videoCommand();
    export const hydrateDownloadMetadata = () => { throw new Error("Unexpected hydration"); };
    export const applyAutoVideoDownloadPath = () => { throw new Error("Unexpected path resolution"); };
    export const projectTaskForRenderer = () => { throw new Error("Unexpected active projection"); };
    export const projectProgressForRenderer = projectTaskForRenderer;
    export const appendCappedLog = projectTaskForRenderer;
    export const buildPendingDownloadItem = projectTaskForRenderer;
    export const cancelledPartTargets = projectTaskForRenderer;
    export const deleteCancelledDownloadParts = projectTaskForRenderer;
    export const shouldSurfaceQueuedDownload = projectTaskForRenderer;
  `,
  player: `export const getPlayerHost = () => ({
    attach: (...args) => globalThis.__vidbeeTracePorts.player("Player.Attach", ...args),
    detach: () => globalThis.__vidbeeTracePorts.player("Player.Detach")
  });`,
  iconMenu:
    'export const setAppIconMenuState = (state) => globalThis.__vidbeeTracePorts.player("Player.SyncIconMenu", state);',
  cookieOs: 'export default { platform: () => "linux", homedir: () => "/fixture/home" };',
  cookieFs: `export default {
    statSync: () => ({ isDirectory: () => true }),
    readdirSync: (target) => globalThis.__vidbeeTracePorts.readProfiles(target)
      .map((name) => ({ name, isDirectory: () => true })),
    existsSync: (target) => globalThis.__vidbeeTracePorts.databaseExists(target)
  };`,
  extension: `const owner = (...args) => globalThis.__vidbeeTracePorts.cookies(...args);
    export const getExtensionCookieConnection = () => owner("BrowserCookies.GetExtensionConnection");
    export const setExtensionCookieSourceOrder = (ids) => owner("BrowserCookies.SetExtensionSourceOrder", ids);
    export const removeExtensionCookieSource = (id) => owner("BrowserCookies.RemoveExtensionSource", id);
    export const extensionCookieHealth = () => { throw new Error("Unexpected cookie health"); };`,
  captureElectron: `export const BrowserWindow = class {
    constructor() { throw new Error("Unexpected native capture window"); }
  };
  export const nativeImage = {}, clipboard = {}, ipcMain = {};`,
  captureLogger: `export const scopedLoggers = { window: {
    warn: (...args) => { throw new Error("Unexpected capture warning", { cause: args }); }
  } };`,
  captureFoundation:
    'export const registerFoundationWindow = () => { throw new Error("Unexpected native capture registration"); };',
  captureSplit: 'export const splitShareImage = () => { throw new Error("Unexpected capture split"); };',
  unusedBrowserAccess:
    'export const inspectBrowserCookieAccess = () => { throw new Error("Unexpected cookie access"); };',
  thumbnail:
    "export const thumbnailCache = { getThumbnailUrl: (...args) => globalThis.__vidbeeTracePorts.thumbnail(...args) };",
  poster:
    "export const localPosterCache = { getPosterUrl: (...args) => globalThis.__vidbeeTracePorts.poster(...args) };",
};
const siteHit = S.Struct({
  site: S.String,
  detail: S.optional(S.String),
  procedure: S.optional(S.String),
  policy: S.Literals(["Foundation", "LegacyCapability"]),
  named: S.Boolean,
});
const report = S.Struct({
  sites: S.Array(siteHit),
  value: S.Unknown,
  records: S.Array(S.StructWithRest(S.Struct({ name: S.String }), [S.Record(S.String, S.Unknown)])),
});

/**
 * Compiles each side's recursive desktop and workspace graph with pinned external
 * dependencies. The test supplies its entry and local policy injection contract.
 *
 * **Example** (Read the historical tracing suite)
 * ```ts
 * import { loadTracingFixture } from "./RendererI4TracingOracle.driver.js"
 * export const oracle = loadTracingFixture("base")
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const loadTracingFixture = Effect.fnUntraced(function* (side: "base" | "candidate", instrument = false) {
  const spawner = yield* ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const root = yield* spawner
    .string(ChildProcess.make("git", ["rev-parse", "--show-toplevel"]))
    .pipe(Effect.map(Str.trim));
  const scratch = paths.join(root, ".cache");
  yield* fs.makeDirectory(scratch, { recursive: true });
  const directory = yield* fs.makeTempDirectoryScoped({ directory: scratch });
  const outfile = paths.join(directory, `${side}.mjs`);
  const runner = paths.join(directory, "run.mjs");
  const execute = fixtureRunner();
  const decorator = createRequire(paths.join(root, entry)).resolve("electron-ipc-decorator");
  const decoratorEsm = paths.join(paths.dirname(decorator), "index.js");
  const instrumentCandidate: boolean = instrument === true && side === "candidate";
  yield* Effect.promise(() =>
    build({
      absWorkingDir: root,
      entryPoints: [entry],
      outfile,
      bundle: true,
      define: { __VIDBEE_TRACING_BASE__: String(side === "base") },
      platform: "node",
      format: "esm",
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
      banner: {
        js: 'import { createRequire as requireForBundle } from "node:module"; const require = requireForBundle(import.meta.url);',
      },
      plugins: [
        {
          name: "git-tracing-fixture",
          setup(plugin) {
            plugin.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
              if (kind === "entry-point") return { path: entry, namespace: "tracing-fixture" };
              const historicalService =
                importer === historicalThumbnail ||
                importer === historicalHistory ||
                importer === historicalDownloads ||
                importer === historicalPlayer ||
                importer === historicalCookies;
              if (historicalService && path === "electron-ipc-decorator")
                return { path: decoratorEsm, namespace: "native-package" };
              if (importer === historicalThumbnail && path === "../../lib/thumbnail-cache")
                return { path: "thumbnail", namespace: "native-port" };
              if (importer === historicalThumbnail && path === "../../lib/local-poster")
                return { path: "poster", namespace: "native-port" };
              if (importer === historicalHistory && path === "../../lib/history-manager")
                return { path: "history", namespace: "native-port" };
              if (importer === historicalDownloads && path === "../../lib/download-facade")
                return { path: "historicalDownloadOwner", namespace: "native-port" };
              if (path === "vidbee-test-historical-download-engine")
                return { path: historicalEngine, namespace: "tracing-fixture" };
              if (importer === historicalEngine) {
                if (
                  path === "@vidbee/downloader-core-legacy" ||
                  Str.startsWith("@vidbee/downloader-core-legacy/")(path)
                )
                  return { path: "downloadLegacy", namespace: "native-port" };
                if (
                  A.contains(
                    [
                      "../settings.compatibility",
                      "../utils/logger",
                      "./cancelled-download-parts",
                      "../../compatibility/shared/live-log",
                      "../../compatibility/shared/utils/pending-download",
                      "./command-utils",
                      "./download-metadata",
                      "./download-queue-events",
                      "./gallery-dl-manager",
                      "./path-resolver",
                      "./projection",
                      "./social-profile-manager",
                      "./social-session-manager",
                      "./task-queue-host",
                      "./yt-dlp-info",
                    ],
                    path
                  )
                )
                  return { path: "downloadHost", namespace: "native-port" };
              }
              if (importer === historicalPlayer && path === "../../lib/player-host")
                return { path: "player", namespace: "native-port" };
              if (importer === historicalPlayer && path === "../../lib/app-icon-menu")
                return { path: "iconMenu", namespace: "native-port" };
              if (importer === historicalCookies && path === "node:os")
                return { path: "cookieOs", namespace: "native-port" };
              if (importer === historicalCookies && path === "node:fs")
                return { path: "cookieFs", namespace: "native-port" };
              if (importer === historicalCookies && path === "../../lib/extension-cookies")
                return { path: "extension", namespace: "native-port" };
              if (importer === historicalCookies && path === "../../lib/browser-cookie-access")
                return { path: "unusedBrowserAccess", namespace: "native-port" };
              if (importer === captureWindow) {
                if (path === "electron") return { path: "captureElectron", namespace: "native-port" };
                if (path === "../utils/logger") return { path: "captureLogger", namespace: "native-port" };
                if (path === "../legacy/foundation-windows")
                  return { path: "captureFoundation", namespace: "native-port" };
                if (path === "./share-image-split") return { path: "captureSplit", namespace: "native-port" };
                if (Str.startsWith("@shared/")(path))
                  return { path: `apps/desktop/src/shared/${Str.slice(8)(path)}.ts`, namespace: "tracing-fixture" };
              }
              if ((importer === historicalRegistrar || importer === decoratorEsm) && path === "electron")
                return { path: "ipc", namespace: "native-port" };
              if (Str.startsWith(".")(path)) {
                return {
                  path: paths.join(
                    paths.dirname(importer),
                    Str.endsWith(".json")(path) || Str.endsWith(".ts")(path)
                      ? path
                      : Str.replace(/(?:\.js)?$/, ".ts")(path)
                  ),
                  namespace: "tracing-fixture",
                };
              }
              if (Str.startsWith("@vidbee/")(path)) {
                const resolve = createRequire(paths.join(root, importer)).resolve;
                return { path: paths.relative(root, resolve(path)), namespace: "tracing-fixture" };
              }
              return { path, external: true };
            });
            plugin.onLoad({ filter: /.*/, namespace: "native-port" }, ({ path }) => ({
              contents: nativePorts[path] ?? "",
            }));
            plugin.onLoad({ filter: /.*/, namespace: "native-package" }, ({ path }) =>
              execute(fs.readFileString(path).pipe(Effect.map((contents) => ({ contents, loader: "js" as const }))))
            );
            plugin.onLoad({ filter: /.*/, namespace: "tracing-fixture" }, ({ path }) => {
              const content =
                side === "candidate" || path === entry || path === tracingContract || path === promiseDriver
                  ? fs.readFileString(paths.join(root, path))
                  : spawner.string(ChildProcess.make("git", ["show", `f28d553c:${path}`], { cwd: root }));
              return content.pipe(
                Effect.map(
                  (contents) =>
                    ({
                      contents:
                        path === entry
                          ? Str.replaceAll(
                              "import(legacyIpcModule)",
                              'import("../src/renderer/src/lib/ipc.js")'
                            )(
                              Str.replace(
                                "import(captureWindowModule)",
                                'import("../src/main/lib/share-capture-window.ts")'
                              )(
                                side === "base"
                                  ? A.reduce(historicalImports, contents, (source, [binding, target]) =>
                                      Str.replace(`import(${binding})`, `import("${target}")`)(source)
                                    )
                                  : contents
                              )
                            )
                          : path === historicalEngine && side === "base"
                            ? `const Date = { now: () => 17 }; const Math = Object.assign(Object.create(globalThis.Math), { random: () => 0.5 });
${contents}`
                            : instrumentCandidate
                              ? instrumentTracingSites(path)(contents)
                              : contents,
                      loader: Str.endsWith(".json")(path) ? "json" : Str.endsWith(".tsx")(path) ? "tsx" : "ts",
                    }) satisfies import("esbuild").OnLoadResult
                ),
                execute
              );
            });
          },
        },
      ],
    })
  );
  yield* fs.writeFileString(
    runner,
    `
import { serialize } from "node:v8";
import { channel } from "node:diagnostics_channel";
import { fixtureRunner, helperTrace, transportTrace } from "./${side}.mjs";
const [scenario, policy, ending] = process.argv.slice(2);
const program = scenario === "helper" ? helperTrace(policy) : transportTrace({ side: "${side}", capability: policy === "LegacyCapability", ending });
const sites = [];
const probeChannel = channel("vidbee.trace-site");
const collect = (hit) => sites.push(hit);
probeChannel.subscribe(collect);
const result = await fixtureRunner()(program);
probeChannel.unsubscribe(collect);
process.stdout.write(serialize({ ...result, sites }).toString("base64"));
`
  );
  // Bun and Node encode node:v8 payloads differently. Always use the
  // deserializing runtime for the child, even if PATH resolves node elsewhere.
  return (scenario: "helper" | "transport", policy: "Foundation" | "LegacyCapability", ending = "protocol-end") =>
    spawner.string(ChildProcess.make(process.execPath, [runner, scenario, policy, ending])).pipe(
      Effect.map((encoded) => {
        const value: unknown = deserialize(Buffer.from(encoded, "base64"));
        if (!S.is(report)(value)) throw new Error("Malformed tracing fixture report");
        return value;
      })
    );
});

const coreSites: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "ElectronRpcAdmission.service.ts": {
    admit: "ElectronRpcAdmission.admit",
    retainNative: "ElectronRpcAdmission.retainNative",
  },
  "ApplicationOperations.layer.ts": {
    accept: "ApplicationOperations.accept",
    settle: "ApplicationOperations.settle",
  },
  "DocumentSubscriptions.service.ts": {
    acquire: "DocumentSubscriptions.acquire",
    bind: "DocumentSubscriptions.bind",
    close: "DocumentSubscriptions.close",
  },
  "ElectronRpcClient.layer.ts": {
    close: "ElectronRpcClient.close",
    control: "ElectronRpcClient.control",
    run: "ElectronRpcClient.run",
    send: "ElectronRpcClient.send",
  },
  "ElectronRpcServer.layer.ts": {
    drop: "ElectronRpcServer.drop",
    force: "ElectronRpcServer.force",
    reject: "ElectronRpcServer.reject",
    response: "ElectronRpcServer.response",
    send: "ElectronRpcServer.send",
    terminate: "ElectronRpcServer.terminate",
  },
  "ElectronRpc.model.ts": { transform: "ElectronRpc.codec" },
  "RpcObservation.model.ts": { pack: "RpcObservation.pack", unpack: "RpcObservation.unpack" },
};

const addProbe = (source: string, anchor: RegExp, expression: string) => {
  const matches = Array.from(Str.matchAll(anchor)(source));
  const match = matches[0];
  if (match?.index === undefined || matches.length !== 1)
    throw new Error(`Expected one tracing probe anchor: ${anchor}`);
  const end = match.index + match[0].length;
  return Str.slice(0, end)(source) + expression + Str.slice(end)(source);
};

/**
 * Adds synchronous execution probes to candidate source in the test loader.
 * Each probe runs inside the core, with the executing fiber's policy and parent.
 *
 * **Example** (Instrument a module before compiling a tracing fixture)
 * ```ts
 * import { instrumentTracingSites } from "./RendererI4TracingOracle.driver.js";
 * export const instrument = instrumentTracingSites;
 * ```
 * @category testing
 * @since 0.0.0
 */
export const instrumentTracingSites = (file: string) => (source: string) => {
  const cores = A.findFirst(R.toEntries(coreSites), ([basename]) => Str.endsWith(`/${basename}`)(file)).pipe(
    Option.map(([, sites]) => sites),
    Option.getOrUndefined
  );
  const rollback = Str.endsWith("/ElectronRpcClient.layer.ts")(file);
  const observation = Str.endsWith("/RpcObservation.model.ts")(file);
  const selection = Str.endsWith("/RendererTracePolicy.service.ts")(file);
  if (cores === undefined && !selection) return source;

  let instrumented = source;
  for (const [core, site] of R.toEntries(cores ?? {})) {
    const variant =
      site === "ElectronRpc.codec"
        ? ', decode ? "decode" : "encode"'
        : site === "ElectronRpcServer.send"
          ? ", message._tag"
          : "";
    instrumented = addProbe(
      instrumented,
      new RegExp(`const ${core}Core = Effect\\.fnUntraced\\(function\\*[\\s\\S]*?[)>] \\{(?=\\n)`, "g"),
      `\n    __traceSite("${site}"${variant});`
    );
  }
  if (rollback)
    instrumented = addProbe(
      instrumented,
      /\(clientPolicy\(client\) === "Foundation" \? rollbackNamed : rollbackCore\)\(function\* \(\) \{/g,
      '\n                __traceSite("ElectronRpcClient.rollbackEncoding");'
    );
  if (observation) {
    instrumented = addProbe(
      instrumented,
      /const visitCore = Effect\.fnUntraced\(function\* \(\s*value: unknown,[\s\S]*?\{(?=\n)/g,
      '\n    __traceSite("RpcObservation.packNode");'
    );
    instrumented = addProbe(
      instrumented,
      /const visitCore = Effect\.fnUntraced\(function\* \(\s*node: WireValue,[\s\S]*?\{(?=\n)/g,
      '\n    __traceSite("RpcObservation.unpackNode");'
    );
    instrumented = addProbe(
      instrumented,
      /Effect\.fnUntraced\)\(function\* \(\[key, child\]\) \{/g,
      '\n        __traceSite("RpcObservation.entry");'
    );
  }
  if (Str.endsWith("/ElectronRpcServer.layer.ts")(file))
    instrumented = addProbe(
      instrumented,
      /borrow that parent while selecting their own request\/client policy\.\n +yield\* Effect\.gen\(function\* \(\) \{/g,
      '\n              __traceSite("ElectronRpcServer.dispatch", parsed.message._tag, parsed.message._tag === "Request" ? parsed.message.tag : undefined);'
    );
  if (Str.endsWith("/ApplicationOperations.layer.ts")(file)) {
    const run = "Effect.suspend(() => options.run(handle))";
    const observed = 'Effect.suspend(() => { __traceSite("ApplicationOperations.run"); return options.run(handle); })';
    if (!Str.includes(run)(instrumented)) throw new Error("Missing application run probe anchor");
    instrumented = Str.replace(run, observed)(instrumented);
  }
  if (selection)
    instrumented = Str.replace(
      "? named(effect) : effect",
      "? named(Effect.andThen(Effect.sync(() => __traceSite(name)), effect)) : Effect.andThen(Effect.sync(() => __traceSite(name)), effect)"
    )(instrumented);

  return `${instrumented}
import { channel as __traceChannel } from "node:diagnostics_channel";
import { getCurrent as __traceFiber } from "effect/Fiber";
const __traceSiteChannel = __traceChannel("vidbee.trace-site");
const __traceSite = (site, detail, procedure) => {
  const context = __traceFiber()?.context.mapUnsafe;
  const policy = context?.get("vidbee/shared/RendererTracePolicy.service/RendererTraceSelection") ?? "Foundation";
  const parent = context?.get("effect/Tracer/ParentSpan");
  __traceSiteChannel.publish({
    site,
    detail,
    procedure,
    policy,
    named: parent?._tag === "Span" && parent.name === site,
  });
};
`;
};
