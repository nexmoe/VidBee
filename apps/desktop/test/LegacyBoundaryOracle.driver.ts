import { createRequire } from "node:module";
import * as Url from "node:url";
import * as Vm from "node:vm";
import { cookieSourcesFromArgs, formatYtDlpCommand } from "@vidbee/downloader-core/yt-dlp-args";
import * as QueueProjection from "@vidbee/task-queue/projection";
import { Task } from "@vidbee/task-queue/Task.model";
import { isLibraryTaskKind, PRIORITY_USER } from "@vidbee/task-queue/types";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { transformSync } from "esbuild";
import { toSharedSettings } from "../src/main/download-engine/args-builder.js";
import * as BrowserCookiePolicy from "../src/main/lib/BrowserCookieFiles.driver.js";
import { browserCookiesOwnersLayer } from "../src/main/lib/BrowserCookies.layer.js";
import { DesktopMetadata } from "../src/main/lib/DesktopMetadata.service.js";
import * as HistoryProjection from "../src/main/lib/DownloadProjection.program.js";
import { layer as downloadsLayer } from "../src/main/lib/Downloads.layer.js";
import { DownloadsFacadeHost } from "../src/main/lib/DownloadsFacadeHost.service.js";
import { layer as filesLayer } from "../src/main/lib/Files.layer.js";
import * as FilesPolicy from "../src/main/lib/FilesPolicy.model.js";
import * as HistoryAlgorithm from "../src/main/lib/History.layer.js";
import * as HistoryService from "../src/main/lib/History.service.js";
import { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import { tryLegacyHost, tryLegacySync } from "../src/main/lib/LegacyRejection.driver.js";
import { LocalPoster } from "../src/main/lib/LocalPoster.service.js";
import { carry, tryHost, unwrapLegacy } from "../src/main/lib/MediaFiles.driver.js";
import { layer as playerLayer } from "../src/main/lib/Player.layer.js";
import { layer as thumbnailLayer } from "../src/main/lib/Thumbnail.layer.js";
import { ThumbnailCache } from "../src/main/lib/ThumbnailCache.service.js";
import * as HistoryShared from "../src/shared/Downloads.model.js";
import { defaultSettings } from "../src/shared/types/index.js";
import { ShareCardPayload } from "../src/shared/types/share-card.js";
import type { PlayerHostPort } from "../src/main/lib/Player.layer.js";
import type * as ThumbnailPolicy from "../src/main/lib/ThumbnailPolicy.model.js";

/**
 * Loads the registrar from git and the installed decorator independently of the candidate adapter.
 * Only Electron's registration host is faked; the captured handler executes the actual async catch/log/rethrow wrapper.
 *
 * **Example** (Register a failing base handler)
 * ```ts
 * import { makeLegacyBoundaryOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const oracle = makeLegacyBoundaryOracle({ kind: "registrar", channel: "thumbnail.getThumbnailPath",
 *   body: () => Promise.reject(undefined), diagnostic: () => {} });
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeLegacyBoundaryOracle = Effect.fnUntraced(function* ({
  kind,
  channel,
  body,
  diagnostic,
}: {
  readonly kind: "registrar" | "decorator";
  readonly channel: string;
  readonly body: () => Promise<unknown>;
  readonly diagnostic: (prefix: string, original: unknown) => void;
}) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner;
  const source =
    kind === "registrar"
      ? yield* spawner.string(ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/legacy/registrar.ts"]))
      : yield* fs.readFileString(Url.fileURLToPath(import.meta.resolve("electron-ipc-decorator")));
  const module = { exports: {} };
  let handler: ((event: { readonly sender: unknown }) => Promise<unknown>) | undefined;
  const host = {
    ipcMain: {
      handle: (name: string, callback: (event: { readonly sender: unknown }) => Promise<unknown>) => {
        if (name !== channel || handler !== undefined)
          throw new Error("Oracle registration differs from installed channel");
        handler = callback;
      },
    },
  };
  const register =
    kind === "registrar"
      ? "module.exports.registerLegacy(channel, body);"
      : `
    class OracleService extends module.exports.IpcService { static groupName = channel.slice(0, channel.lastIndexOf('.')); }
    const service = new OracleService();
    service.registerMethod(channel.slice(channel.lastIndexOf('.') + 1), body);`;
  Vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code + "\n" + register, {
    module,
    exports: module.exports,
    require: (name: string) => {
      if (name !== "electron") throw new Error(`Unexpected oracle dependency: ${name}`);
      return host;
    },
    channel,
    body,
    console: { error: diagnostic },
  });
  const registered = handler;
  if (registered === undefined) throw new Error("Base handler did not register");
  return () => registered({ sender: {} });
});

/**
 * Executes the git-loaded positional thumbnail owner and the current selected supplier
 * with the same cache singletons. Only the two caches are replaced; the candidate
 * imports the actual Thumbnail Layer and raw rejection driver.
 *
 * **Example** (Load the two thumbnail paths)
 * ```ts
 * import { makeThumbnailSupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const load = makeThumbnailSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeThumbnailSupplierOracle = Effect.fnUntraced(function* (hosts: {
  readonly thumbnail: { readonly getThumbnailUrl: (url: string) => Promise<string | null> };
  readonly poster: {
    readonly getPosterUrl: (
      request: Pick<import("../src/shared/Downloads.model.js").LocalPosterRequest, "filePath" | "directory">
    ) => Promise<string | null>;
  };
}) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner;
  const baseSource = yield* spawner.string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/ipc/legacy/ThumbnailActivation.entry.ts"])
  );
  const source = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/ipc/legacy/ThumbnailSupplier.entry.ts", import.meta.url))
  );
  const policySource = yield* spawner.string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/lib/ThumbnailPolicy.model.ts"])
  );
  let basePolicy: typeof ThumbnailPolicy | undefined;
  const policyModule = { exports: {} };
  Vm.runInNewContext(`${transformSync(policySource, { loader: "ts", format: "cjs" }).code}\ncapture(module.exports);`, {
    module: policyModule,
    exports: policyModule.exports,
    capture: (value: typeof ThumbnailPolicy) => {
      basePolicy = value;
    },
  });
  if (basePolicy === undefined) throw new Error("Base thumbnail policy did not load");

  let base:
    | {
        readonly getThumbnailPath: (context: unknown, url: string | null | undefined) => Promise<string | null>;
        readonly getLocalPoster: (
          context: unknown,
          request:
            | Pick<import("../src/shared/Downloads.model.js").LocalPosterRequest, "filePath" | "directory">
            | null
            | undefined
        ) => Promise<string | null>;
      }
    | undefined;
  let selected: import("effect/Layer").Layer<import("../src/main/lib/Thumbnail.service.js").Thumbnail> | undefined;
  for (const [text, suffix] of [
    [baseSource, "captureBase(module.exports.makeThumbnailEntry(hosts));"],
    [source, "captureSelected(module.exports.thumbnailSupplierLayer);"],
  ] satisfies ReadonlyArray<[string, string]>) {
    const module = { exports: {} };
    Vm.runInNewContext(transformSync(text, { loader: "ts", format: "cjs" }).code + "\n" + suffix, {
      module,
      exports: module.exports,
      hosts,
      captureBase: (value: typeof base) => {
        base = value;
      },
      captureSelected: (value: typeof selected) => {
        selected = value;
      },
      require: (name: string) => {
        if (name === "effect/Layer") return Layer;
        if (name === "../../lib/ThumbnailPolicy.model") return basePolicy;
        if (name === "../../lib/LocalPoster.service") return { LocalPoster };
        if (name === "../../lib/ThumbnailCache.service") return { ThumbnailCache };
        if (name === "../../lib/Thumbnail.layer") return { layer: thumbnailLayer };
        if (name === "../../lib/LegacyRejection.driver") return { tryLegacyHost };
        if (name === "../../lib/local-poster") return { localPosterCache: hosts.poster };
        if (name === "../../lib/thumbnail-cache") return { thumbnailCache: hosts.thumbnail };
        throw new Error(`Unexpected thumbnail dependency: ${name}`);
      },
    });
  }
  if (base === undefined || selected === undefined) throw new Error("Thumbnail paths did not load");
  return { base, selected };
});

const nativeRequire = createRequire(import.meta.url);
const baseModules = Effect.fnUntraced(function* (files: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner;
  const path = yield* Path.Path;
  const sources: Record<string, string> = {};
  for (const file of files) {
    sources[file] = yield* spawner.string(
      ChildProcess.make("git", ["show", `4a112008:apps/desktop/src/main/${file}.ts`])
    );
  }
  const load = (file: string, mocks: Readonly<Record<string, unknown>>): unknown => {
    const source = sources[file];
    if (source === undefined) throw new Error(`Missing git-base module: ${file}`);
    const module = { exports: {} };
    Vm.runInNewContext(
      transformSync(source, {
        loader: "ts",
        format: "cjs",
        tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
      }).code,
      {
        module,
        exports: module.exports,
        Buffer,
        TextEncoder,
        TextDecoder,
        require: (name: string): unknown => {
          if (Record.has(mocks, name)) return mocks[name];
          if (!Str.startsWith(".")(name)) return nativeRequire(name);
          return load(Str.replace(/\.js$/, "")(path.normalize(path.join(path.dirname(file), name))), mocks);
        },
      }
    );
    return module.exports;
  };
  return load;
});

/**
 * Executes the git-base player owner and the selected supplier against the same host primitives.
 * Generation counters are independent; neither path opens Electron or a profile.
 * **Example** (Read the player differential loader)
 * ```ts
 * import { makePlayerSupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * void makePlayerSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makePlayerSupplierOracle = Effect.fnUntraced(function* (host: PlayerHostPort) {
  const path = yield* Path.Path;
  const loadBase = yield* baseModules(["lib/player-host", "ipc/legacy/PlayerActivation.entry"]);
  const fs = yield* FileSystem.FileSystem;
  const source = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/ipc/legacy/PlayerSupplier.entry.ts", import.meta.url))
  );
  const logger = { info: host.logInfo, warn: host.logWarn };
  const ffmpegManager = { ensureInitialized: host.initialize, getPath: host.getPath };
  const preparePlayableMedia = (ffmpeg: string, file: string, options: { readonly cacheDir: string }) =>
    host.prepare(ffmpeg, file, options.cacheDir);
  const common = {
    "node:fs": { existsSync: host.exists },
    "node:path": path,
    electron: { app: { getPath: () => "/fixture" } },
  };
  const baseModule = loadBase("lib/player-host", {
    ...common,
    "../../shared/utils/native-playable": { isNativelyPlayableAudio: host.nativeAudio },
    "../utils/logger": { scopedLoggers: { player: logger } },
    "./ffmpeg-manager": { ffmpegManager },
    "./playable-media": { preparePlayableMedia },
  });
  let base:
    | {
        readonly attach: (
          input: import("../src/shared/Downloads.model.js").PlayerAttachInput
        ) => Promise<import("../src/main/lib/Player.service.js").PlayerPreparedResult>;
        readonly detach: () => Promise<void>;
      }
    | undefined;
  Vm.runInNewContext("capture(module.getPlayerHost());", {
    module: baseModule,
    capture: (value: typeof base) => {
      base = value;
    },
  });
  let generation = 0;
  const generationOwner = { advance: () => ++generation, current: () => generation };
  const mocks: Readonly<Record<string, unknown>> = {
    ...common,
    "../../../shared/utils/native-playable": { isNativelyPlayableAudio: host.nativeAudio },
    "../../utils/logger": { scopedLoggers: { player: logger } },
    "../../lib/ffmpeg-manager": { ffmpegManager },
    "../../lib/playable-media": { preparePlayableMedia },
    "../../lib/player-host": { getPlayerHost: () => ({ borrowRpcGeneration: () => generationOwner }) },
    "../../lib/app-icon-menu": { setAppIconMenuState: host.syncIconMenu },
    "../../lib/Player.layer": { layer: playerLayer },
  };
  const module = { exports: {} };
  let selected: Layer.Layer<import("../src/main/lib/Player.service.js").Player> | undefined;
  Vm.runInNewContext(
    transformSync(source, { loader: "ts", format: "cjs" }).code + "\ncapture(module.exports.playerSupplierLayer);",
    {
      module,
      exports: module.exports,
      require: (name: string) => {
        if (!Record.has(mocks, name)) throw new Error(`Unexpected player dependency: ${name}`);
        return mocks[name];
      },
      capture: (value: typeof selected) => {
        selected = value;
      },
    }
  );
  if (base === undefined || selected === undefined) throw new Error("Player paths did not load");
  const entryModule = loadBase("ipc/legacy/PlayerActivation.entry", {});
  let entry:
    | {
        readonly syncIconMenu: (
          context: unknown,
          state: import("../src/shared/Downloads.model.js").AppIconMenuState
        ) => void;
      }
    | undefined;
  Vm.runInNewContext("capture(module.makePlayerEntry(hosts));", {
    module: entryModule,
    hosts: { player: () => base, menu: host.syncIconMenu },
    capture: (value: typeof entry) => {
      entry = value;
    },
  });
  if (entry === undefined) throw new Error("Base player entry did not load");
  return { base, selected, entry };
});

/**
 * Loads the base cookie entry and its three policy dependencies from git, and the actual selected supplier.
 * Only Node filesystem/OS and the borrowed extension functions are replaced.
 * **Example** (Read the cookie differential loader)
 * ```ts
 * import { makeCookieSupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * void makeCookieSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeCookieSupplierOracle = Effect.fnUntraced(function* (hosts: {
  readonly exists: (path: string) => boolean;
  readonly home?: () => string;
  readonly connection: () => import("../src/main/lib/ExtensionCookies.service.js").ExtensionConnectionObservation;
  readonly order: (
    ids: string[]
  ) => import("../src/main/lib/ExtensionCookies.service.js").ExtensionConnectionObservation;
  readonly remove: (id: string) => import("../src/main/lib/ExtensionCookies.service.js").ExtensionConnectionObservation;
}) {
  const path = yield* Path.Path;
  const loadBase = yield* baseModules([
    "ipc/legacy/BrowserCookiesActivation.entry",
    "lib/BrowserCookieFiles.driver",
    "lib/CookieSample.model",
    "utils/HomePath.service",
  ]);
  const fs = yield* FileSystem.FileSystem;
  const source = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/ipc/legacy/BrowserCookiesSupplier.entry.ts", import.meta.url))
  );
  const mocks: Readonly<Record<string, unknown>> = {
    "node:fs": { existsSync: hosts.exists, statSync: () => ({ isDirectory: () => false }), readdirSync: () => [] },
    "node:os": { homedir: hosts.home ?? (() => "/fixture"), platform: () => "linux" },
    "node:path": path,
    "effect/Effect": Effect,
    "../../lib/BrowserCookies.layer": { browserCookiesOwnersLayer },
    "../../lib/BrowserCookieFiles.driver": BrowserCookiePolicy,
    "../../lib/MediaFiles.driver": { carry },
    "../../lib/LegacyRejection.driver": { tryLegacySync },
    "../../lib/extension-cookies": {
      getExtensionCookieConnection: hosts.connection,
      setExtensionCookieSourceOrder: hosts.order,
      removeExtensionCookieSource: hosts.remove,
      extensionCookieHealth: () => null,
    },
  };
  let selected: Layer.Layer<import("../src/main/lib/BrowserCookies.service.js").BrowserCookies> | undefined;
  let files: BrowserCookiePolicy.BrowserCookieFiles | undefined;
  const module = { exports: {} };
  Vm.runInNewContext(
    transformSync(source, { loader: "ts", format: "cjs" }).code +
      "\ncapture(module.exports.browserCookiesSupplierLayer, module.exports.browserCookiesSupplierFiles);",
    {
      module,
      exports: module.exports,
      Buffer,
      TextEncoder,
      TextDecoder,
      require: (name: string) => (Record.has(mocks, name) ? mocks[name] : nativeRequire(name)),
      capture: (layer: typeof selected, value: typeof files) => {
        selected = layer;
        files = value;
      },
    }
  );
  const baseModule = loadBase("ipc/legacy/BrowserCookiesActivation.entry", {});
  let base:
    | {
        readonly getExtensionConnection: (context: unknown) => ReturnType<typeof hosts.connection>;
        readonly setExtensionSourceOrder: (context: unknown, ids: string[]) => ReturnType<typeof hosts.order>;
        readonly removeExtensionSource: (context: unknown, id: string) => ReturnType<typeof hosts.remove>;
        readonly getBrowserProfilePath: (context: unknown, browser: string) => string;
        readonly validateBrowserProfilePath: (
          context: unknown,
          browser: string,
          profile: string
        ) => { readonly valid: boolean; readonly reason?: string };
        readonly listInstalledBrowsers: (
          context: unknown
        ) => ReadonlyArray<import("@vidbee/downloader-core/Cookie.model").InstalledCookieBrowser>;
      }
    | undefined;
  Vm.runInNewContext("capture(module.makeBrowserCookiesEntry(hosts));", {
    module: baseModule,
    hosts: { files, extension: { ...hosts, health: () => null }, asyncFiles: {} },
    capture: (value: typeof base) => {
      base = value;
    },
  });
  if (base === undefined || selected === undefined) throw new Error("Cookie paths did not load");
  return { base, selected };
});

/**
 * Loads the base Files entry, policy graph and public PDF owner from git, and the actual current supplier.
 * Both paths borrow the same host functions; no Electron application or real profile is opened.
 * **Example** (Read the Files differential loader)
 * ```ts
 * import { makeFilesSupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * void makeFilesSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeFilesSupplierOracle = Effect.fnUntraced(function* (
  hosts: import("../src/main/lib/Files.layer.js").FilesHosts
) {
  const path = yield* Path.Path;
  const loadBase = yield* baseModules([
    "ipc/legacy/FilesActivation.entry",
    "ipc/services/file-system-service",
    "lib/FilesPolicy.model",
    "lib/CookieSample.model",
    "lib/LocalMediaDialog.model",
  ]);
  const fs = yield* FileSystem.FileSystem;
  const source = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/ipc/legacy/FilesSupplier.entry.ts", import.meta.url))
  );
  const nativeFiles = {
    stat: hosts.stat,
    unlink: hosts.unlink,
    rmdir: hosts.rmdir,
    readdir: hosts.readdir,
    writeFile: (target: string, content: string | Uint8Array) =>
      typeof content === "string" ? hosts.writeText(target, content) : hosts.writeBytes(target, content),
    open: hosts.openCookieFile,
  };
  const electron = {
    BrowserWindow: { getFocusedWindow: () => (hosts.focused() ? {} : null) },
    clipboard: { read: hosts.clipboardRead, writeBuffer: hosts.writeClipboard },
    dialog: {
      showOpenDialog: (...args: ReadonlyArray<unknown>) => Reflect.apply(hosts.showOpen, undefined, [args.at(-1)]),
      showSaveDialog: (...args: ReadonlyArray<unknown>) => Reflect.apply(hosts.showSave, undefined, [args.at(-1)]),
    },
    shell: { openPath: hosts.openPath, openExternal: hosts.openExternal, showItemInFolder: hosts.reveal },
    Notification: class {
      static isSupported() {
        return true;
      }
      readonly notification: ReturnType<typeof hosts.notify>;
      constructor(options: { readonly title: string; readonly body: string }) {
        this.notification = hosts.notify(options.title, options.body);
      }
      on() {}
      show() {
        this.notification.show();
      }
    },
    ShareMenu: class {
      popup() {}
    },
  };
  const logger = { system: { error: hosts.logError, warn: hosts.logWarn } };
  const portable = { isPortableMode: hosts.portableDir !== null, getPortableDownloadsPath: () => hosts.portableDir };
  const markdown = { markdownWithEmbeddedImages: hosts.embedMarkdown, writeMarkdownPdf: hosts.writePdf };
  const attribution = {
    withVidBeeExportAttribution: hosts.attributeMarkdown,
    withVideoSourceLink: hosts.sourceMarkdown,
  };
  const capture = { captureShareCardPages: hosts.captureShare };
  const split = { saveSplitShareImageFiles: hosts.saveShareParts };
  const mocks: Record<string, unknown> = {
    "node:fs/promises": nativeFiles,
    "node:os": { homedir: hosts.homedir, tmpdir: () => "/fixture/tmp" },
    "node:path": path,
    "node:url": {
      fileURLToPath: hosts.fileUrlToPath,
      pathToFileURL: (target: string) => ({ toString: () => hosts.toFileUrl(target) }),
    },
    "node:child_process": { execSync: hosts.xdgDownload, execFile: () => {} },
    "node:util": { promisify: () => hosts.execFile },
    "@vidbee/ui/lib/url-kind": { isBrowserOpenableUrl: hosts.isWebUrl },
    electron,
    "electron-ipc-decorator": { IpcService: class {} },
    "../legacy/Files.entry": { bindFiles: () => {}, IpcMethod: () => () => {} },
    "../../portable": portable,
    "../../utils/logger": { scopedLoggers: logger },
    "../../lib/markdown-export": markdown,
    "../../lib/markdown-pdf": attribution,
    "../../lib/share-capture-window": capture,
    "../../lib/share-image-split": split,
  };
  let base:
    | {
        readonly validateCookiesFile: (
          context: unknown,
          path: string
        ) => Promise<{ readonly valid: boolean; readonly reason?: string }>;
        readonly openFile: (context: unknown, path: string) => Promise<boolean>;
        readonly openFileLocation: (context: unknown, path: string) => Promise<boolean>;
        readonly fileExists: (context: unknown, path: string) => Promise<boolean>;
        readonly deleteFile: (context: unknown, path: string, allowMissing?: boolean) => Promise<boolean>;
        readonly copyFileToClipboard: (context: unknown, path: string) => Promise<boolean>;
        readonly selectDirectory: (context: unknown) => Promise<string | null>;
        readonly selectFile: (context: unknown) => Promise<string | null>;
        readonly selectMediaFiles: (context: unknown) => Promise<ReadonlyArray<string>>;
        readonly saveTextFile: (
          context: unknown,
          options: import("../src/main/lib/Files.service.js").SaveTextOptions
        ) => Promise<{ readonly path: string } | null>;
        readonly saveBinaryFile: (
          context: unknown,
          options: { readonly data: ArrayBuffer; readonly defaultFileName: string }
        ) => Promise<{ readonly path: string } | null>;
      }
    | undefined;
  const entry = loadBase("ipc/legacy/FilesActivation.entry", mocks);
  const frame = {
    fs: nativeFiles,
    os: mocks["node:os"],
    path,
    process: { platform: hosts.platform, pid: 1 },
    clock: Date,
    fileURLToPath: hosts.fileUrlToPath,
    pathToFileURL: (target: string) => ({ toString: () => hosts.toFileUrl(target) }),
    execSync: hosts.xdgDownload,
    execFileAsync: hosts.execFile,
    ...electron,
    ...portable,
    ...markdown,
    ...attribution,
    ...capture,
    ...split,
    isBrowserOpenableUrl: hosts.isWebUrl,
    scopedLoggers: logger,
  };
  Vm.runInNewContext("capture(module.makeFilesEntry(hosts));", {
    module: entry,
    hosts: frame,
    capture: (value: typeof base) => {
      base = value;
    },
  });
  if (base === undefined) throw new Error("Base Files entry did not load");
  const publicModule = loadBase("ipc/services/file-system-service", {
    ...mocks,
    "../../lib/legacy/MediaActivationRegistry": { mediaActivation: { files: base } },
  });
  let pdf:
    | {
        readonly saveMarkdownPdf: (
          context: unknown,
          options: import("../src/main/lib/Files.service.js").SaveMarkdownOptions
        ) => Promise<{ readonly path: string } | null>;
      }
    | undefined;
  Vm.runInNewContext("capture(new module.FileSystemService());", {
    module: publicModule,
    capture: (value: typeof pdf) => {
      pdf = value;
    },
  });
  let selected: Layer.Layer<import("../src/main/lib/Files.service.js").Files> | undefined;
  const module = { exports: {} };
  const currentMocks: Readonly<Record<string, unknown>> = {
    ...mocks,
    "effect/Effect": Effect,
    "effect/Schema": nativeRequire("effect/Schema"),
    "../../lib/Files.layer": { layer: filesLayer },
    "../../lib/FilesPolicy.model": FilesPolicy,
    "../../lib/LegacyOwnerRejection.model": { LegacyOwnerRejection },
    "../../lib/MediaFiles.driver": { unwrapLegacy },
    "../../../shared/types/share-card": { ShareCardPayload },
  };
  Vm.runInNewContext(
    transformSync(source, { loader: "ts", format: "cjs" }).code + "\ncapture(module.exports.filesSupplierLayer);",
    {
      module,
      exports: module.exports,
      Buffer,
      process: { platform: hosts.platform, pid: 1 },
      require: (name: string) => {
        if (!Record.has(currentMocks, name)) throw new Error(`Unexpected Files dependency: ${name}`);
        return currentMocks[name];
      },
      capture: (value: typeof selected) => {
        selected = value;
      },
    }
  );
  if (selected === undefined || pdf === undefined) throw new Error("Files paths did not load");
  return { base, pdf, selected };
});

/**
 * Runs the git-base history algorithm and the current borrowed supplier over identical queue hosts.
 * The base compatibility carrier deliberately remains in this path, including its coercion turn.
 *
 * **Example** (Load history without a desktop process)
 * ```ts
 * import { makeHistorySupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const load = makeHistorySupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeHistorySupplierOracle = Effect.fnUntraced(function* (host: {
  readonly queue: () => {
    readonly get: (id: string) => import("@vidbee/task-queue/Task.model").Task | undefined;
    readonly list: (query: unknown) => {
      readonly tasks: ReadonlyArray<import("@vidbee/task-queue/Task.model").Task>;
      readonly nextCursor: string | null;
    };
    readonly getTaskLog: (id: string) => Promise<string | null>;
    readonly removeFromHistory: (id: string) => Promise<void>;
  };
  readonly warn: (message: string, metadata: unknown) => void;
}) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner;
  const loadBase = yield* baseModules(["lib/History.layer"]);
  const legacySource = yield* spawner.string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/lib/legacy/HistoryManager.entry.ts"])
  );
  const currentSource = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/lib/legacy/HistoryManager.entry.ts", import.meta.url))
  );
  const mocks: Readonly<Record<string, unknown>> = {
    "./DownloadProjection.service.js": {},
    "./History.service.js": HistoryService,
    "../../shared/Downloads.model.js": HistoryShared,
    "../../../shared/Downloads.model": HistoryShared,
    "../../utils/logger": { scopedLoggers: { engine: { warn: host.warn } } },
    "../DownloadProjection.program": HistoryProjection,
    "../database": { getDatabaseConnection: () => ({ sqlite: {} }) },
    "@vidbee/db/legacy": { runtimeForHandle: () => ({ runSync: () => ({}) }) },
    "../HistorySql.program": { deleteLegacyHistoryRows: () => Effect.void },
    "../MediaFiles.driver": { carry, tryHost, unwrapLegacy },
    "../social-media-file": { resolveLegacySocialMediaFile: () => null },
    "../task-queue-host": { getDesktopTaskQueue: host.queue },
    "../transcript-host": { deleteTranscriptsForDownload: () => {} },
  };
  const baseHistory = loadBase("lib/History.layer", mocks);
  const load = (source: string, algorithm: unknown) => {
    let loaded:
      | {
          readonly manager: {
            readonly getHistory: () => unknown;
            readonly getHistoryById: (id: string) => Promise<unknown>;
            readonly removeHistoryItem: (id: string) => Promise<boolean>;
            readonly removeHistoryItems: (ids: string[]) => Promise<number>;
            readonly removeHistoryByPlaylistId: (id: string) => Promise<number>;
            readonly clearHistory: () => Promise<void>;
            readonly getHistoryCount: () => HistoryService.HistoryCount;
            readonly addHistoryItem: (item: unknown) => void;
          };
          readonly owner: HistoryService.History["Service"];
          readonly dispose: () => Promise<void>;
        }
      | undefined;
    const module = { exports: {} };
    Vm.runInNewContext(
      transformSync(source, { loader: "ts", format: "cjs" }).code +
        "\ncapture({ manager: module.exports.historyManager, owner: module.exports.historySupplierOwner, dispose: () => runtime.dispose() });",
      {
        module,
        exports: module.exports,
        queueMicrotask,
        require: (name: string): unknown => {
          if (name === "../History.layer") return algorithm;
          if (Record.has(mocks, name)) return mocks[name];
          if (Str.startsWith(".")(name)) throw new Error(`Unexpected history dependency: ${name}`);
          return nativeRequire(name);
        },
        capture: (value: typeof loaded) => {
          loaded = value;
        },
      }
    );
    if (loaded === undefined) throw new Error("History owner did not load");
    return loaded;
  };
  const base = load(legacySource, baseHistory);
  const candidate = load(currentSource, HistoryAlgorithm);
  yield* Effect.addFinalizer(() => Effect.promise(() => base.dispose().then(() => candidate.dispose())));
  const supplierSource = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/ipc/legacy/HistorySupplier.entry.ts", import.meta.url))
  );
  let selected: Layer.Layer<import("../src/main/lib/History.service.js").History> | undefined;
  const module = { exports: {} };
  Vm.runInNewContext(
    transformSync(supplierSource, { loader: "ts", format: "cjs" }).code +
      "\ncapture(module.exports.historySupplierLayer);",
    {
      module,
      exports: module.exports,
      require: (name: string): unknown => {
        if (name === "../../lib/legacy/HistoryManager.entry") return { historySupplierOwner: candidate.owner };
        if (name === "../../lib/History.service") return HistoryService;
        if (name === "../../../shared/Downloads.model") return HistoryShared;
        return nativeRequire(name);
      },
      capture: (value: typeof selected) => {
        selected = value;
      },
    }
  );
  if (selected === undefined) throw new Error("History supplier did not load");
  return { base: base.manager, selected };
});

/**
 * Runs the git-base download facade and actual selected facade-host supplier with the same failing host primitives.
 * Only primitive providers are replaced; no queue, profile or desktop process is acquired.
 *
 * **Example** (Load both Downloads owners)
 * ```ts
 * import { makeDownloadsSupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const load = makeDownloadsSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeDownloadsSupplierOracle = Effect.fnUntraced(function* (
  original: unknown,
  rejected: boolean,
  controlSite?: string,
  metadataLayer?: Layer.Layer<DesktopMetadata>,
  fixture?: {
    readonly profile?: import("@vidbee/downloader-core/ProfilePersistence.model").SocialMappedProfile;
    readonly playlist?: HistoryShared.PlaylistInfo;
    readonly failureAt?: number;
    readonly diagnosticThrows?: boolean;
    readonly cancellation?: boolean;
    readonly afterCancellationFailure?: "completed" | "missing";
  }
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner;
  const source = yield* spawner.string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/lib/download-facade.ts"])
  );
  const supplier = yield* fs.readFileString(
    Url.fileURLToPath(new URL("../src/main/lib/legacy/DownloadsFacade.entry.ts", import.meta.url))
  );
  const fail = (): never => {
    throw original;
  };
  const asynchronous = () => (rejected ? Promise.reject(original) : fail());
  const trace: unknown[][] = [];
  const control = controlSite !== undefined;
  const task = Task.make({
    id: "fixture",
    kind: controlSite === "add" ? "social-media" : "video",
    parentId: null,
    input: {
      url: "https://example.org/video",
      kind: "video",
      options: { format: "saved", settings: { proxy: "old", retained: "yes" } },
    },
    priority: 0,
    groupKey: "fixture",
    status: controlSite === "add" ? "completed" : "failed",
    prevStatus: null,
    statusReason: null,
    enteredStatusAt: 1,
    attempt: 1,
    maxAttempts: 5,
    nextRetryAt: null,
    progress: { percent: null, bytesDownloaded: null, bytesTotal: null, speedBps: null, etaMs: null, ticks: 0 },
    output: null,
    lastError: null,
    pid: null,
    pidStartedAt: null,
    createdAt: 1,
    updatedAt: 1,
  });
  const pending = MutableHashMap.empty<string, { cancelled: boolean; identity: string | null }>();
  const pendingReferences: { cancelled: boolean; identity: string | null }[] = [];
  const seedPending = () => {
    MutableHashMap.clear(pending);
    pendingReferences.length = 0;
    for (const id of ["pending", "queued"]) {
      const value = { cancelled: false, identity: null };
      MutableHashMap.set(pending, id, value);
      pendingReferences.push(value);
    }
  };
  if (fixture?.cancellation === true) seedPending();
  const cancellationTasks = Arr.map(
    ["queued", "running", "processing", "paused", "retry-scheduled"] as const,
    (status, index) => Task.make({ ...task, id: status, status, createdAt: 10 - index })
  );
  const project = (value: Task) =>
    HistoryShared.DownloadItem.make({
      id: value.id,
      url: value.input.url,
      title: value.id,
      type: "video",
      status: "pending",
      createdAt: value.createdAt,
    });
  let failedCancellation: string | undefined;
  let uuidIndex = 0;
  let addIndex = 0;
  let socialIndex = 0;
  let siteIndex = 0;
  const shouldFail = (site: string) =>
    site === controlSite && (fixture === undefined || ++siteIndex === (fixture.failureAt ?? 1));
  const uuid = () => syncControl("uuid", `uuid-${++uuidIndex}`);
  const syncControl = <A>(site: string, value: A): A => {
    trace.push([site]);
    return shouldFail(site) ? fail() : value;
  };
  const asyncControl = <A>(site: string, value: A): Promise<A> => {
    trace.push([site]);
    return shouldFail(site) ? asynchronous() : Promise.resolve(value);
  };
  const queue = {
    on: () => {},
    list: () =>
      syncControl("list", { tasks: fixture?.cancellation === true ? cancellationTasks : [], nextCursor: null }),
    get: (id: string) => {
      if (fixture?.cancellation === true) {
        trace.push(["get-id", id]);
        const found = Arr.findFirst(cancellationTasks, (value) => value.id === id).pipe(Option.getOrUndefined);
        if (id === failedCancellation && fixture.afterCancellationFailure !== undefined)
          return fixture.afterCancellationFailure === "missing" || found === undefined
            ? undefined
            : Task.make({ ...found, status: "completed" });
        return found;
      }
      return syncControl("get", task);
    },
    cancel: (id: string) => {
      if (fixture?.cancellation === true) {
        trace.push(["cancel-id", id]);
        if (controlSite === "cancel" && failedCancellation === undefined) failedCancellation = id;
      }
      return asyncControl("cancel", undefined);
    },
    retryManual: (id: string, options: unknown) => {
      trace.push(["retry-options", id, options]);
      return asyncControl("retry", undefined);
    },
    add: (request: unknown) => {
      trace.push(["add-request", request]);
      return asyncControl("add", { id: fixture === undefined ? "new" : `added-${++addIndex}` });
    },
  };
  const acquireQueue = () => (control ? (controlSite === "restore" ? fail() : syncControl("queue", queue)) : fail());
  const startQueue = () => (control ? asyncControl("start", undefined) : asynchronous());
  const readSettings = () =>
    control
      ? syncControl("settings", {
          browserForCookies: "chrome",
          cookiesPath: "current",
          proxy: "new",
          ...(fixture === undefined
            ? {}
            : {
                ...defaultSettings,
                downloadPath: "/fixture/downloads",
                browserForCookies: "chrome",
                cookiesPath: "current",
                proxy: "new",
              }),
        })
      : fail();
  const restore = () => {
    if (control) {
      syncControl("restore", undefined);
    } else fail();
  };

  const provider = { command: asynchronous, list: fail, enqueue: asynchronous, cancel: fail, inspect: asynchronous };
  const social = {
    get: () =>
      control
        ? syncControl(
            "profile",
            fixture?.profile ?? {
              profileUrl: "https://www.instagram.com/fixture/",
              platform: "instagram",
              owner: "fixture",
              categories: {},
              updatedAt: 1,
            }
          )
        : fail(),
    list: fail,
    map: fail,
    stop: asynchronous,
  };
  const diagnostic = (message: string, value: unknown) => {
    trace.push([message, value]);
    if (fixture?.diagnosticThrows === true) fail();
  };
  const fetchPlaylist = () =>
    fixture?.playlist === undefined ? asynchronous() : asyncControl("fetch", fixture.playlist);
  const dependencies: Readonly<Record<string, unknown>> = {
    ...(fixture === undefined
      ? {}
      : {
          "node:crypto": { randomUUID: uuid },
          "node:fs": {
            mkdirSync: (directory: string) => {
              trace.push(["mkdir-path", directory]);
              syncControl("mkdir", undefined);
            },
          },
        }),
    "@vidbee/downloader-core-legacy": {
      expandTikTokShortLink: asynchronous,
      enqueueInstagramProfileDownload: asynchronous,
    },
    "@vidbee/downloader-core-legacy/fansly-profile": nativeRequire("@vidbee/downloader-core-legacy/fansly-profile"),
    // Owner-approved addition (PLAN.md amendments 2026-12-05): the profile-mapping job queue helpers.
    "@vidbee/downloader-core-legacy/mapping-jobs": nativeRequire("@vidbee/downloader-core-legacy/mapping-jobs"),
    "@vidbee/downloader-core-legacy/social-media": nativeRequire("@vidbee/downloader-core-legacy/social-media"),
    "@vidbee/downloader-core-legacy/social-media-service": {
      downloadSocialMedia:
        fixture === undefined
          ? asynchronous
          : (_queue: unknown, request: unknown, batch: unknown) => {
              trace.push(["social-request", request, batch]);
              socialIndex++;
              return asyncControl("social", { ids: socialIndex === 1 ? ["social-1", "social-2"] : ["social-3"] });
            },
      previewSocialMedia: asynchronous,
    },
    "@vidbee/task-queue-legacy": fixture === undefined ? {} : { PRIORITY_USER, isLibraryTaskKind },
    "compatibility/shared/live-log": {},
    "compatibility/shared/utils/pending-download": {},
    "settings.compatibility": { settingsManager: { getAll: readSettings } },
    "utils/logger": {
      scopedLoggers: {
        download: {
          debug: fail,
          warn: fixture === undefined ? fail : diagnostic,
          error: diagnostic,
        },
      },
    },
    "cancelled-download-parts": {},
    "command-utils": { toSharedSettings: fixture === undefined ? (value: unknown) => value : toSharedSettings },
    "download-metadata": {},
    "download-queue-events": {},
    "gallery-dl-manager": { galleryDlManager: {} },
    "path-resolver": {},
    projection: fixture?.cancellation === true ? { projectTaskForRenderer: project } : {},
    "social-profile-manager": { getSocialProfileManager: () => social },
    "social-session-manager": { socialSessionManager: { open: asynchronous } },
    "task-queue-host": {
      getDesktopTaskQueue: acquireQueue,
      startDesktopTaskQueue: startQueue,
      getDesktopFanslyProfiles: () => provider,
      getDesktopOnlyFansProfiles: () => provider,
      getDesktopInstagramProfileInspector: () => provider,
    },
    "yt-dlp-info": {
      fetchVideoInfo: asynchronous,
      fetchVideoInfoWithCommand: asynchronous,
      fetchPlaylistInfo: fetchPlaylist,
    },
    "shared/Downloads.model.js": HistoryShared,
    "shared/utils/video-info-metadata": {},
    "DesktopMetadata.layer.js": {},
    "DownloadsControl.driver.js": {},
    "DownloadsFacadeHost.service.js": { DownloadsFacadeHost },
    "MediaFiles.driver.js": { tryHost },
    "DownloadReconciliation.entry": {
      recoverSavedDownload: () => {
        throw new Error("Unexpected recovery outside a missing saved download");
      },
    },
    "DownloadsCleanup.entry": {},
    "download-facade.js": {
      downloadEngine: {
        restoreActiveDownloads: restore,
        getPendingStart: (id: string) =>
          fixture?.cancellation === true
            ? MutableHashMap.get(pending, id).pipe(Option.getOrUndefined)
            : syncControl("pending", undefined),
        deletePendingStart: (id: string) => {
          MutableHashMap.remove(pending, id);
        },
        pendingStartIds: () => Array.from(MutableHashMap.keys(pending)),
        emit: (event: string, id: string) => {
          trace.push([
            event,
            id,
            pendingReferences[id === "pending" ? 0 : 1]?.cancelled,
            MutableHashMap.has(pending, id),
          ]);
        },
        on: () => {},
        off: () => {},
      },
    },
  };
  const load = (text: string, capture: unknown) => {
    const module = { exports: {} };
    Vm.runInNewContext(
      transformSync(text, { loader: "ts", format: "cjs" }).code +
        (fixture?.cancellation === true && text === source
          ? `
      module.exports.downloadEngine.pendingStarts.set('pending', pendingReferences[0]);
      module.exports.downloadEngine.pendingStarts.set('queued', pendingReferences[1]);
      module.exports.downloadEngine.on('download-cancelled', (id) => recordCancellation(id, module.exports.downloadEngine.pendingStarts.has(id)));
      `
          : "") +
        "\ncapture(module.exports);",
      {
        pendingReferences,
        recordCancellation: (id: string, retained: boolean) => {
          trace.push(["download-cancelled", id, pendingReferences[id === "pending" ? 0 : 1]?.cancelled, retained]);
        },
        module,
        exports: module.exports,
        require: (name: string): unknown => {
          const key = Str.replace(/^(?:\.\.?\/)+/, "")(name);
          if (Record.has(dependencies, key)) return dependencies[key];
          if (
            Str.startsWith("node:")(name) ||
            Str.startsWith("effect/")(name) ||
            name === "@vidbee/downloader-core" ||
            name === "@vidbee/downloader-core/mapped-profile-source" ||
            name === "@vidbee/downloader-core/social-media"
          )
            return nativeRequire(name);
          throw new Error(`Unexpected download supplier dependency: ${name}`);
        },
        ...(fixture === undefined
          ? {}
          : { Date: { now: () => 1700000000000 }, Math: Object.assign(Object.create(Math), { random: () => 0.25 }) }),
        capture,
      }
    );
  };
  let base:
    | {
        readonly downloadEngine: {
          readonly cancelAllDownloads: () => unknown;
          readonly startPlaylistDownload: (
            options: Parameters<
              import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startPlaylistDownload"]
            >[0]
          ) => unknown;
          readonly downloadSocialProfileItems: (
            url: string,
            category: string,
            ids: string[],
            destination?: string
          ) => unknown;
          readonly retryDownload: (id: string) => unknown;
          readonly cancelDownload: (id: string) => unknown;
          readonly downloadSocialMedia: (request: { readonly url: string }) => unknown;
          readonly downloadFanslyProfile: (input: { readonly url: string; readonly itemIds: string[] }) => unknown;
          readonly downloadOnlyFansProfile: (input: { readonly url: string; readonly itemIds: string[] }) => unknown;
          readonly openSocialProfileLogin: (url: string) => unknown;
          readonly resolveUrl: (url: string) => unknown;
          readonly getSocialProfile: (url: string) => unknown;
          readonly listSocialProfiles: () => unknown;
          readonly stopSocialProfile: (url: string) => unknown;
          readonly fanslyProfileCommand: (
            input: Parameters<
              import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["fanslyProfileCommand"]
            >[0]
          ) => unknown;
          readonly listFanslyProfiles: () => unknown;
          readonly onlyFansProfileCommand: (
            input: Parameters<
              import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["onlyFansProfileCommand"]
            >[0]
          ) => unknown;
          readonly listOnlyFansProfiles: () => unknown;
          readonly listInstagramProfiles: () => unknown;
          readonly cancelInstagramProfileMapping: (url: string) => unknown;
        };
      }
    | undefined;
  let selected: { readonly facadeHostLayer: Layer.Layer<DownloadsFacadeHost> } | undefined;
  load(source, (value: typeof base) => {
    base = value;
  });
  load(supplier, (value: typeof selected) => {
    selected = value;
  });
  if (base === undefined || selected === undefined) throw new Error("Downloads owner paths did not load");
  const metadata = Layer.succeed(DesktopMetadata, {
    fetchVideoInfo: Effect.fnUntraced(function* () {
      return yield* Effect.die(new Error("Unexpected metadata"));
    }),
    fetchVideoInfoWithCommand: Effect.fnUntraced(function* () {
      return yield* Effect.die(new Error("Unexpected command metadata"));
    }),
    fetchPlaylistInfo: Effect.fnUntraced(function* () {
      return yield* Effect.die(new Error("Unexpected playlist metadata"));
    }),
    fetchVideoInfoRaw: Effect.fnUntraced(function* () {
      return yield* Effect.die(new Error("Unexpected raw metadata"));
    }),
    fetchVideoInfoWithCommandRaw: Effect.fnUntraced(function* () {
      return yield* Effect.die(new Error("Unexpected raw command metadata"));
    }),
    fetchPlaylistInfoRaw: Effect.fnUntraced(function* () {
      const playlist = fixture?.playlist;
      if (playlist !== undefined)
        return yield* tryLegacyHost({
          operation: "DesktopMetadata.fetchPlaylistInfoRaw",
          body: () => asyncControl("fetch", playlist),
        });
      return yield* Effect.die(new Error("Unexpected raw playlist metadata"));
    }),
    hydrateDownloadMetadata: Effect.succeed,
  });
  return {
    base: base.downloadEngine,
    pendingReferences,
    reset: () => {
      trace.length = 0;
      failedCancellation = undefined;
      uuidIndex = 0;
      addIndex = 0;
      socialIndex = 0;
      siteIndex = 0;
      if (fixture?.cancellation === true) seedPending();
    },
    trace,
    selected: downloadsLayer.pipe(Layer.provide(selected.facadeHostLayer), Layer.provide(metadataLayer ?? metadata)),
  };
});

/**
 * Executes git-loaded metadata producers with injected primitive hosts, preserving their raw results and throws.
 *
 * **Example** (Load a producer oracle)
 * ```ts
 * import { makeMetadataSupplierOracle } from "./LegacyBoundaryOracle.driver.js";
 * void makeMetadataSupplierOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeMetadataSupplierOracle = Effect.fnUntraced(function* (host: {
  readonly settings: () => import("../src/shared/types/index.js").AppSettings;
  readonly overlay: (url: string, settings: unknown) => Promise<unknown>;
  readonly probe: (browser: string | undefined) => string | null;
  readonly args: (url: string, settings: unknown) => string[];
  readonly executable: () => string;
  readonly run: (executable: string, args: readonly string[], signal?: AbortSignal) => Promise<string>;
  readonly error: (message: string, url: string, original: unknown) => void;
}) {
  const spawner = yield* ChildProcessSpawner;
  const source = yield* spawner.string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/lib/yt-dlp-info.ts"])
  );
  const mocks: Readonly<Record<string, unknown>> = {
    "../settings.compatibility": { settingsManager: { getAll: host.settings } },
    "../utils/logger": { scopedLoggers: { download: { error: host.error } } },
    "./browser-cookie-access": { probeConfiguredBrowserCookieAccess: host.probe },
    "./command-utils": { buildVideoInfoArgs: host.args, buildPlaylistInfoArgs: host.args, formatYtDlpCommand },
    "./extension-cookies": { applyExtensionCookieSettings: host.overlay },
    "./yt-dlp-metadata-command": { runYtDlpMetadataCommand: host.run },
    "./ytdlp-manager": { ytdlpManager: { getPath: host.executable } },
  };
  let loaded:
    | {
        readonly fetchVideoInfo: (url: string) => Promise<unknown>;
        readonly fetchVideoInfoWithCommand: (url: string) => Promise<unknown>;
        readonly fetchPlaylistInfo: (url: string) => Promise<unknown>;
      }
    | undefined;
  const module = { exports: {} };
  Vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code + "\ncapture(module.exports);", {
    module,
    exports: module.exports,
    Error,
    TypeError,
    require: (name: string): unknown => {
      if (Record.has(mocks, name)) return mocks[name];
      if (Str.startsWith(".")(name)) throw new Error(`Unexpected metadata dependency: ${name}`);
      return nativeRequire(name);
    },
    capture: (value: typeof loaded) => {
      loaded = value;
    },
  });
  if (loaded === undefined) throw new Error("Metadata oracle did not load");
  return loaded;
});

/**
 * Loads the three foundation-owner programs from the span baseline.
 * Boundary errors, resource and publication models are unchanged at that revision.
 * Registration policy adds later exports; the base exact-family predicate is unchanged.
 * These dependencies are shared, so this is an isolated owner comparison, not
 * the recursively loaded full transport differential.
 *
 * **Example** (Load the span baseline owners)
 * ```ts
 * import { makeTraceOwnerOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const load = makeTraceOwnerOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeTraceOwnerOracle = Effect.fnUntraced(function* () {
  const spawner = yield* ChildProcessSpawner;
  const require = createRequire(import.meta.url);
  let operations: typeof import("../src/main/runtime/ApplicationOperations.layer.js").makeOperations | undefined;
  let admission: typeof import("../src/main/ipc/ElectronRpcAdmission.service.js").makeAdmission | undefined;
  let subscriptions: typeof import("../src/main/ipc/DocumentSubscriptions.service.js").makeSubscriptions | undefined;
  let server: typeof import("../src/main/ipc/ElectronRpcServer.layer.js").makeServerProtocol | undefined;
  let codec: typeof import("../src/renderer/src/transport/ElectronRpc.model.js").makeCodecOwnership | undefined;
  let client: typeof import("../src/renderer/src/transport/ElectronRpcClient.layer.js").makeClientProtocol | undefined;
  let observation: typeof import("../src/renderer/src/transport/RpcObservation.model.js") | undefined;
  for (const path of [
    "apps/desktop/src/main/ipc/ElectronRpcServer.layer.ts",
    "apps/desktop/src/main/runtime/ApplicationOperations.layer.ts",
    "apps/desktop/src/main/ipc/ElectronRpcAdmission.service.ts",
    "apps/desktop/src/main/ipc/DocumentSubscriptions.service.ts",
    "apps/desktop/src/renderer/src/transport/RpcObservation.model.ts",
    "apps/desktop/src/renderer/src/transport/ElectronRpcClient.layer.ts",
    "apps/desktop/src/renderer/src/transport/ElectronRpc.model.ts",
  ]) {
    const source = yield* spawner.string(ChildProcess.make("git", ["show", `f28d553c:${path}`]));
    const module = { exports: {} };
    Vm.runInNewContext(
      transformSync(source, { loader: "ts", format: "cjs" }).code +
        "\nacceptBase(module.exports); if (module.exports.pack) captureObservation(module.exports);",
      {
        Object,
        module,
        exports: module.exports,
        captureObservation: (value: typeof observation) => {
          observation = value;
        },
        acceptBase: (exports: {
          readonly makeServerProtocol?: typeof server;
          readonly makeCodecOwnership?: typeof codec;
          readonly makeClientProtocol?: typeof client;
          readonly makeOperations?: typeof operations;
          readonly makeAdmission?: typeof admission;
          readonly makeSubscriptions?: typeof subscriptions;
        }) => {
          server = exports.makeServerProtocol ?? server;
          codec = exports.makeCodecOwnership ?? codec;
          client = exports.makeClientProtocol ?? client;
          operations = exports.makeOperations ?? operations;
          admission = exports.makeAdmission ?? admission;
          subscriptions = exports.makeSubscriptions ?? subscriptions;
        },
        require: (name: string) => {
          if (
            name === "../../renderer/src/transport/DocumentDelivery.errors.js" ||
            name === "./DocumentDelivery.errors.js"
          )
            return require("../src/renderer/src/transport/DocumentDelivery.errors.ts");
          if (name === "../../renderer/src/transport/ElectronRpc.model.js")
            return require("../src/renderer/src/transport/ElectronRpc.model.ts");
          if (name === "../../renderer/src/transport/DocumentDelivery.model.js")
            return require("../src/renderer/src/transport/DocumentDelivery.model.ts");
          if (name === "./DocumentDelivery.model.js")
            return require("../src/renderer/src/transport/DocumentDelivery.model.ts");
          if (name === "./DocumentDelivery.service.js")
            return require("../src/renderer/src/transport/DocumentDelivery.service.ts");
          if (name === "./ElectronRpc.model.js") return require("../src/renderer/src/transport/ElectronRpc.model.ts");
          if (name === "./ElectronRpcAdmission.service.js")
            return require("../src/main/ipc/ElectronRpcAdmission.service.ts");
          if (name === "./Publication.service.js") return require("../src/main/ipc/Publication.service.ts");
          if (name === "./RegistrationPolicy.model.js") return require("../src/main/ipc/RegistrationPolicy.model.ts");
          if (Str.startsWith(".")(name)) throw new Error(`Unexpected baseline owner dependency: ${name}`);
          return require(name);
        },
      }
    );
  }
  if (
    server === undefined ||
    codec === undefined ||
    client === undefined ||
    operations === undefined ||
    admission === undefined ||
    subscriptions === undefined ||
    observation === undefined
  )
    throw new Error("Baseline owners were not loaded");
  return { operations, admission, subscriptions, observation, client, codec, server };
});

/**
 * Executes the git-loaded I4 baseline's actual active/history producers over a persisted task.
 *
 * **Example** (Load the independent projection owner)
 * ```ts
 * import { makeProjectionObservationOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const load = makeProjectionObservationOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeProjectionObservationOracle = Effect.fnUntraced(function* () {
  const spawner = yield* ChildProcessSpawner;
  const path = yield* Path.Path;
  const source = yield* spawner.string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/lib/projection.ts"])
  );
  const missing = (_task: Task): unknown => {
    throw new Error("Projection oracle failed to load");
  };
  const module = { exports: { projectTaskForRenderer: missing, projectTaskForRendererHistory: missing } };
  Vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
    module,
    exports: module.exports,
    require: (id: string) => {
      if (id === "node:path") return { basename: path.basename };
      if (id === "@vidbee/task-queue-legacy") return QueueProjection;
      if (id === "@vidbee/downloader-core/yt-dlp-args") return { cookieSourcesFromArgs };
      if (id === "./social-media-file") return { resolveLegacySocialMediaFile: () => null };
      throw new Error(`Unexpected I4 projection dependency: ${id}`);
    },
  });
  return module.exports;
});

/**
 * Loads native Downloads/History helper wrappers from the I4 behavioral base.
 * These modules do not exist at f28d553c; this focused comparison preserves
 * their native default spans without claiming the full renderer trace gate.
 *
 * **Example** (Load native helper controls)
 * ```ts
 * import { makeCapabilityTraceOracle } from "./LegacyBoundaryOracle.driver.js";
 * export const load = makeCapabilityTraceOracle;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeCapabilityTraceOracle = Effect.fnUntraced(function* () {
  const spawner = yield* ChildProcessSpawner;
  const path = yield* Path.Path;
  let streams: typeof import("../src/main/DownloadsStreams.service.js").makeDownloadsStreams | undefined;
  let downloads: typeof import("../src/main/ipc/DownloadsDelivery.layer.js").makeDownloadsHandlers | undefined;
  let history: typeof import("../src/main/ipc/HistoryRpc.layer.js").historyRpcLayer | undefined;
  for (const file of [
    "apps/desktop/src/main/DownloadsStreams.service.ts",
    "apps/desktop/src/main/ipc/DownloadsDelivery.layer.ts",
    "apps/desktop/src/main/ipc/HistoryRpc.layer.ts",
  ]) {
    const source = yield* spawner.string(ChildProcess.make("git", ["show", `4a112008:${file}`]));
    const module = { exports: {} };
    Vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code + "\ncapture(module.exports);", {
      Object,
      module,
      exports: module.exports,
      require: (id: string): unknown => {
        if (id === "../DownloadsStreams.service.js") return { makeDownloadsStreams: streams };
        return nativeRequire(
          Str.startsWith(".")(id) ? path.resolve(path.dirname(file), Str.replace(/\.js$/, ".ts")(id)) : id
        );
      },
      capture: (value: {
        readonly makeDownloadsStreams?: typeof streams;
        readonly makeDownloadsHandlers?: typeof downloads;
        readonly historyRpcLayer?: typeof history;
      }) => {
        streams = value.makeDownloadsStreams ?? streams;
        downloads = value.makeDownloadsHandlers ?? downloads;
        history = value.historyRpcLayer ?? history;
      },
    });
  }
  if (streams === undefined || downloads === undefined || history === undefined)
    throw new Error("Native capability tracing controls did not load");
  return { streams, downloads, history };
});
