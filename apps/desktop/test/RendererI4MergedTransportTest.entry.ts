import { EventEmitter } from "node:events";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DesktopApp } from "../src/main/App.service.js";
import { makeFoundationEvents } from "../src/main/FoundationEvents.service.js";
import { runFoundationServer } from "../src/main/FoundationServer.entry.js";
import { CaptureDelivery, PlayerDelivery } from "../src/main/ipc/CapabilityDelivery.service.js";
import { makeCapabilityHandlers } from "../src/main/ipc/CapabilityRpc.layer.js";
import { makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { allowsCaptureProcedure } from "../src/main/ipc/RegistrationPolicy.model.js";
import { subscriptionDeliveryLayer } from "../src/main/ipc/SubscriptionDelivery.layer.js";
import { BrowserCookies } from "../src/main/lib/BrowserCookies.service.js";
import { DesktopSubscriptions } from "../src/main/lib/DesktopSubscriptions.service.js";
import { Downloads } from "../src/main/lib/Downloads.service.js";
import { DownloadsDeeplinkHost } from "../src/main/lib/DownloadsDeeplinkHost.service.js";
import { Files } from "../src/main/lib/Files.service.js";
import { History } from "../src/main/lib/History.service.js";
import { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import { Player } from "../src/main/lib/Player.service.js";
import { Thumbnail } from "../src/main/lib/Thumbnail.service.js";
import { makeOperations } from "../src/main/runtime/ApplicationOperations.layer.js";
import { ApplicationOperations } from "../src/main/runtime/ApplicationOperations.service.js";
import { DesktopSettings } from "../src/main/Settings.service.js";
import { DesktopWindow } from "../src/main/Window.service.js";
import { makePreloadBridge } from "../src/preload/DesktopRpcBridge.driver.js";
import { makeDesktopDocument } from "../src/renderer/src/runtime/DesktopAtomRuntime.entry.js";
import { makeCapabilityFacade } from "../src/renderer/src/runtime/RendererCapabilities.entry.js";
import { failure } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { channels, Input, Output } from "../src/renderer/src/transport/ElectronRpc.model.js";
import { CountResult, PathResult, Validation, VideoInfoCommandResult } from "../src/shared/Downloads.model.js";
import { defaultSettings } from "../src/shared/types/index.js";
import { fromPromise } from "./LegacyRejectionTest.driver.js";
import type { CardCommand, MermaidCommand, PlayerCommand } from "../src/main/ipc/CapabilityDelivery.model.js";
import type { ElectronRpcWire } from "../src/main/ipc/ElectronRpcServer.layer.js";
import type { RawDownloadListeners } from "../src/main/lib/Downloads.service.js";
import type { DownloadDeeplinkPayload } from "../src/main/lib/DownloadsDeeplinkHost.service.js";
import type { DesktopSubscriptionList } from "../src/shared/subscriptions/Subscription.model.js";

const wireInput = S.decodeUnknownResult(S.fromJsonString(Input));
const wireOutput = S.decodeUnknownResult(S.fromJsonString(Output));
const unused = Effect.die(new Error("Unexpected Foundation host operation"));
const ports = { prefix: () => {}, deeplink: () => {}, iconMenu: () => {}, card: () => {}, mermaid: () => {} };
type Family = "downloads" | "deeplink" | "menu" | "card" | "mermaid";
type Role = "visible" | "capture";

const makeHosts = (trace: unknown[][], failRegistration: () => Family | undefined) => {
  let directory: string | null | Error = "/fixture";
  let removeDownload: RawDownloadListeners["download-removed"] | undefined;
  const listen = (family: Family, name = family.toString()) => {
    trace.push(["install", name]);
    if (failRegistration() === family) throw new Error(`failed ${name}`);
    return () => {
      trace.push(["release", name]);
    };
  };
  const observer = <A>(family: Family) => {
    let current: ((value: A) => void) | undefined;
    return {
      install: (receive: (value: A) => void) => {
        const release = listen(family);
        current = receive;
        return () => {
          if (current === receive) current = undefined;
          release();
        };
      },
      emit: (value: A) => current?.(value),
    };
  };
  const deeplink = observer<DownloadDeeplinkPayload>("deeplink");
  const menu = observer<PlayerCommand>("menu");
  const card = observer<CardCommand>("card");
  const mermaid = observer<MermaidCommand>("mermaid");
  const returns = <A>(name: string, value: A, ...args: ReadonlyArray<unknown>) =>
    Effect.sync(() => {
      trace.push(["host", name, ...args]);
      return value;
    });
  const reject = (name: string, ...args: ReadonlyArray<unknown>) =>
    returns(name, undefined, ...args).pipe(
      Effect.andThen(Effect.fail(LegacyOwnerRejection.make({ operation: name, original: name })))
    );
  const outcomes: Readonly<Record<string, unknown>> = {
    error: new Error("fixture"),
    typeError: new TypeError("fixture"),
    string: "fixture",
    false: false,
    zero: 0,
    NaN: Number.NaN,
    empty: "",
    counter: {
      toString: () => {
        trace.push(["coercion", "counter"]);
        return "counter";
      },
    },
    null: null,
    undefined,
    throwing: {
      toString: () => {
        throw new Error("cannot stringify");
      },
    },
  };
  const downloads = Downloads.of({
    prepare: Effect.succeed,
    restoreActive: Effect.void,
    flushSession: Effect.void,
    updateMaxConcurrent: Effect.fnUntraced(function* () {
      return yield* Effect.void;
    }),
    registerRaw: (name, listener) => {
      const release = listen("downloads", name);
      if (name === "download-removed") {
        removeDownload = (id) => Reflect.apply(listener, undefined, [id]);
      }
      return () => {
        if (name === "download-removed") removeDownload = undefined;
        release();
      };
    },
    openSocialProfileLogin: Effect.fnUntraced(function* (url) {
      return yield* returns("openSocialProfileLogin", undefined, url);
    }),
    getSocialProfile: Effect.fnUntraced(function* (url) {
      return yield* reject("getSocialProfile", url);
    }),
    listSocialProfiles: returns("listSocialProfiles", []),
    mapSocialProfile: Effect.fnUntraced(function* (url, category) {
      return yield* reject("mapSocialProfile", url, category);
    }),
    stopSocialProfile: Effect.fnUntraced(function* (url) {
      return yield* reject("stopSocialProfile", url);
    }),
    downloadSocialProfileItems: Effect.fnUntraced(function* (input) {
      return yield* returns("downloadSocialProfileItems", CountResult.make({ count: 2 }), input);
    }),
    inspectSocialMedia: Effect.fnUntraced(function* (url) {
      return yield* reject("inspectSocialMedia", url);
    }),
    downloadSocialMedia: Effect.fnUntraced(function* (request) {
      return yield* returns("downloadSocialMedia", { groupId: "fixture", ids: ["id"] }, request);
    }),
    resolveUrl: Effect.fnUntraced(function* (url) {
      return yield* returns("resolveUrl", url, url);
    }),
    getVideoInfo: Effect.fnUntraced(function* (url) {
      return yield* returns("getVideoInfo", { error: "value", fields: [undefined, Number.NaN, { extra: false }] }, url);
    }),
    getVideoInfoWithCommand: Effect.fnUntraced(function* (url) {
      return yield* returns(
        "getVideoInfoWithCommand",
        VideoInfoCommandResult.make({ info: { extra: true }, ytDlpCommand: "fixture" }),
        url
      );
    }),
    getPlaylistInfo: Effect.fnUntraced(function* (url) {
      return yield* reject("getPlaylistInfo", url);
    }),
    fanslyProfileCommand: Effect.fnUntraced(function* (input) {
      return yield* reject("fanslyProfileCommand", input);
    }),
    listFanslyProfiles: returns("listFanslyProfiles", []),
    downloadFanslyProfile: Effect.fnUntraced(function* (input) {
      return yield* returns("downloadFanslyProfile", { count: 3 }, input);
    }),
    onlyFansProfileCommand: Effect.fnUntraced(function* (input) {
      return yield* reject("onlyFansProfileCommand", input);
    }),
    listOnlyFansProfiles: returns("listOnlyFansProfiles", []),
    downloadOnlyFansProfile: Effect.fnUntraced(function* (input) {
      return yield* returns("downloadOnlyFansProfile", { count: 4 }, input);
    }),
    listInstagramProfiles: returns("listInstagramProfiles", []),
    cancelInstagramProfileMapping: Effect.fnUntraced(function* (url) {
      return yield* returns("cancelInstagramProfileMapping", false, url);
    }),
    listMappingJobs: returns("listMappingJobs", []),
    cancelMappingJob: Effect.fnUntraced(function* (id) {
      return yield* returns("cancelMappingJob", false, id);
    }),
    inspectInstagramProfile: Effect.fnUntraced(function* (url, categories) {
      return yield* reject("inspectInstagramProfile", url, categories);
    }),
    startDownload: Effect.fnUntraced(function* (id, options) {
      return yield* returns("startDownload", true, id, options);
    }),
    cancelDownload: Effect.fnUntraced(function* (id) {
      return yield* Effect.sync(() => removeDownload?.(id)).pipe(
        Effect.andThen(id === "false" ? returns("cancelDownload", false, id) : reject("cancelDownload", id))
      );
    }),
    cancelAllDownloads: returns("cancelAllDownloads", { cancelled: 0, failed: 0 }),
    pauseDownload: Effect.fnUntraced(function* (id) {
      return yield* returns("pauseDownload", false, id);
    }),
    resumeDownload: Effect.fnUntraced(function* (id) {
      return yield* returns("resumeDownload", true, id);
    }),
    retryDownload: Effect.fnUntraced(function* (id) {
      return yield* returns("retryDownload", true, id);
    }),
    getQueueStatus: returns("getQueueStatus", { active: 0, pending: 1 }),
    getActiveDownloads: returns("getActiveDownloads", []),
    updateDownloadInfo: Effect.fnUntraced(function* (id, updates) {
      return yield* returns("updateDownloadInfo", undefined, id, updates);
    }),
    startPlaylistDownload: Effect.fnUntraced(function* (options) {
      return yield* reject("startPlaylistDownload", options);
    }),
    startInstagramProfileDownload: Effect.fnUntraced(function* (input) {
      return yield* reject("startInstagramProfileDownload", input);
    }),
  });
  const files = Files.of({
    readClipboardFilePaths: returns("readClipboardFilePaths", ["/fixture"]),
    selectDirectory: Effect.suspend(() =>
      directory instanceof Error ? reject("selectDirectory", directory.message) : returns("selectDirectory", directory)
    ),
    selectFile: returns("selectFile", null),
    selectMediaFiles: returns("selectMediaFiles", []),
    saveTextFile: Effect.fnUntraced(function* (options) {
      return yield* returns("saveTextFile", PathResult.make({ path: "/fixture/text" }), options);
    }),
    saveMarkdownPdf: Effect.fnUntraced(function* (options) {
      return yield* reject("saveMarkdownPdf", options);
    }),
    saveBinaryFile: Effect.fnUntraced(function* (options) {
      return yield* returns("saveBinaryFile", PathResult.make({ path: "/fixture/binary" }), options);
    }),
    saveImageCopy: Effect.fnUntraced(function* (options) {
      return yield* returns("saveImageCopy", PathResult.make({ path: "/fixture/image-edited.png" }), options);
    }),
    saveSplitShareImage: Effect.fnUntraced(function* (options) {
      return yield* returns("saveSplitShareImage", null, options);
    }),
    shareFile: Effect.fnUntraced(function* (options) {
      return yield* returns("shareFile", true, options);
    }),
    validateCookiesFile: Effect.fnUntraced(function* (file) {
      return yield* returns("validateCookiesFile", Validation.make({ valid: true }), file);
    }),
    getDefaultDownloadPath: returns("getDefaultDownloadPath", "/fixture"),
    openFileLocation: Effect.fnUntraced(function* (file) {
      return yield* returns("openFileLocation", true, file);
    }),
    openFile: Effect.fnUntraced(function* (file) {
      return yield* returns("openFile", true, file);
    }),
    copyFileToClipboard: Effect.fnUntraced(function* (file) {
      return yield* returns("copyFileToClipboard", true, file);
    }),
    openExternal: Effect.fnUntraced(function* (url) {
      return yield* returns("openExternal", true, url);
    }),
    openMacFilesAndFoldersSettings: returns("openMacFilesAndFoldersSettings", false),
    showDownloadCompletedNotification: Effect.fnUntraced(function* (input) {
      return yield* returns("showDownloadCompletedNotification", true, input);
    }),
    fileExists: Effect.fnUntraced(function* (file) {
      return yield* returns("fileExists", true, file);
    }),
    deleteFile: Effect.fnUntraced(function* (file, allowMissing) {
      return yield* returns("deleteFile", true, file, allowMissing);
    }),
  });
  const connection = { connected: false, sources: [], sites: [] };
  const layer = Layer.mergeAll(
    Layer.succeed(Downloads, downloads),
    Layer.succeed(DownloadsDeeplinkHost, { listen: deeplink.install }),
    Layer.succeed(Files, files),
    Layer.succeed(History, {
      getHistory: returns("getHistory", []),
      getHistoryById: Effect.fnUntraced(function* (id) {
        return yield* returns("getHistoryById", undefined, id);
      }),
      addHistoryItem: Effect.fnUntraced(function* (item) {
        return yield* returns("addHistoryItem", undefined, item);
      }),
      removeHistoryItem: Effect.fnUntraced(function* (id) {
        return yield* returns("removeHistoryItem", true, id);
      }),
      removeHistoryItems: Effect.fnUntraced(function* (ids) {
        return yield* returns("removeHistoryItems", 1, ids);
      }),
      removeHistoryByPlaylistId: Effect.fnUntraced(function* (id) {
        return yield* returns("removeHistoryByPlaylistId", 2, id);
      }),
      clearHistory: returns("clearHistory", undefined),
      getHistoryCount: returns("getHistoryCount", { active: 0, completed: 1, cancelled: 0, error: 0, total: 1 }),
      hasHistoryForUrl: Effect.fnUntraced(function* (url) {
        return yield* returns("hasHistoryForUrl", true, url);
      }),
    }),
    Layer.succeed(Thumbnail, {
      getThumbnailPath: Effect.fnUntraced(function* (url) {
        const label = url == null ? "" : Str.slice(1)(new URL(url).pathname);
        yield* returns("getThumbnailPath", undefined, url);
        if (R.has(outcomes, label)) {
          return yield* Effect.fail(
            LegacyOwnerRejection.make({ operation: "getThumbnailPath", original: outcomes[label] })
          );
        }
        return "/fixture/thumb";
      }),
      getLocalPoster: Effect.fnUntraced(function* (request) {
        return yield* returns("getLocalPoster", "/fixture/poster", request);
      }),
    }),
    Layer.succeed(Player, {
      attach: Effect.fnUntraced(function* (input) {
        return yield* reject("attach", input);
      }),
      detach: returns("detach", undefined),
      dispose: Effect.void,
      syncIconMenu: Effect.fnUntraced(function* (state) {
        return yield* returns("syncIconMenu", undefined, state);
      }),
    }),
    Layer.succeed(BrowserCookies, {
      listInstalledBrowsers: returns("listInstalledBrowsers", []),
      getExtensionConnection: returns("getExtensionConnection", connection),
      setExtensionSourceOrder: Effect.fnUntraced(function* (ids) {
        return yield* returns("setExtensionSourceOrder", connection, ids);
      }),
      removeExtensionSource: Effect.fnUntraced(function* (id) {
        return yield* returns("removeExtensionSource", connection, id);
      }),
      inspectCookieHealth: Effect.fnUntraced(function* (input) {
        return yield* returns(
          "inspectCookieHealth",
          { status: "unconfigured" as const, source: "none" as const, sites: [] },
          input
        );
      }),
      getBrowserProfilePath: Effect.fnUntraced(function* (browser) {
        return yield* returns("getBrowserProfilePath", "/fixture/profile", browser);
      }),
      validateBrowserProfilePath: Effect.fnUntraced(function* (browser, profilePath) {
        return yield* returns("validateBrowserProfilePath", Validation.make({ valid: true }), browser, profilePath);
      }),
    }),
    Layer.succeed(PlayerDelivery, { listen: (_document, receive) => menu.install(receive) }),
    Layer.succeed(CaptureDelivery, {
      listenCard: (_document, receive) => card.install(receive),
      listenMermaid: (_document, receive) => mermaid.install(receive),
      ready: Effect.fnUntraced(function* (sender, message) {
        return yield* returns("ready", undefined, sender, message);
      }),
    }),
    Layer.succeed(DesktopApp, {
      forCall: () => ({
        getDownloaderStatus: unused,
        getOsVersion: returns("getOsVersion", "Fixture OS"),
        getPlatform: returns("getPlatform", "linux"),
        getSiteIcon: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
        getVersion: returns("getVersion", "1.2.3"),
        getYtDlpKernelStatus: unused,
        quit: unused,
        retryYtDlpKernelPreparation: unused,
        showMessageBox: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
      }),
    }),
    Layer.succeed(DesktopWindow, {
      forCall: () => ({
        captureShareCard: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
        close: unused,
        isMaximized: unused,
        maximize: unused,
        minimize: unused,
        writeShareImage: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
      }),
    }),
    Layer.succeed(DesktopSettings, {
      forCall: () => ({
        freshLocale: unused,
        get: Effect.fnUntraced(function* (key) {
          return yield* returns("settingsGet", "fixture", key);
        }),
        getAll: returns("settingsGetAll", {}),
        getTyped: Effect.fnUntraced(function* (key) {
          return yield* returns("settingsGetTyped", defaultSettings[key], key);
        }),
        initialize: unused,
        markWhatsNewSeen: unused,
        reset: unused,
        resetPreservingAgentPermission: unused,
        set: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
        setAll: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
        setTyped: Effect.fnUntraced(function* () {
          return yield* unused;
        }),
        shouldPromptWhatsNew: unused,
        view: returns("settingsView", defaultSettings),
      }),
    })
  );
  return {
    layer,
    setDirectory: (value: string | null | Error) => {
      directory = value;
    },
    emit: {
      download: (id: string) => removeDownload?.(id),
      deeplink: deeplink.emit,
      menu: menu.emit,
      card: card.emit,
      mermaid: mermaid.emit,
    },
  };
};

type SubscriptionFixture = {
  readonly service: DesktopSubscriptions["Service"];
  readonly listen: (publish: (value: DesktopSubscriptionList) => void) => () => void;
};

/**
 * Boots the expanded server over a controllable native-wire port with the renderer's actual document, facade, and JSON transport.
 *
 * **Example** (Open a scoped fixture)
 * ```ts
 * import { makeMergedTransport } from "./RendererI4MergedTransportTest.entry.js";
 * import * as Effect from "effect/Effect";
 * export const fixture = Effect.scoped(makeMergedTransport("visible"));
 * ```
 * @category testing
 * @since 0.0.0
 */
export const makeMergedTransport = Effect.fnUntraced(function* (
  role: Role,
  subscriptions?: SubscriptionFixture,
  mounts?: Pick<Parameters<typeof runFoundationServer>[0], "subscriptions" | "transcript" | "parties">
) {
  const session = `window-${role}/1`;
  const account = `window-${role}`;
  const trace: unknown[][] = [];
  const inputs: Input[] = [];
  const outputs: Output[] = [];
  const held: { packet: Output; deliver: () => void }[] = [];
  let failingFamily: Family | undefined;
  let hold = (_packet: Output) => false;
  let receiveMain: Parameters<ElectronRpcWire["Service"]["listen"]>[0] | undefined;
  let closeMain: Parameters<ElectronRpcWire["Service"]["listen"]>[1] | undefined;
  const renderer = new EventEmitter();
  let connections = 0;
  let disconnects = 0;
  const wire: ElectronRpcWire["Service"] = {
    listen: (receive, close) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          receiveMain = receive;
          closeMain = close;
        }),
        () =>
          Effect.sync(() => {
            receiveMain = undefined;
            closeMain = undefined;
          })
      ),
    authorize: (current, tag) => Effect.succeed(current === session && allowsCaptureProcedure(role, tag)),
    account: (current) =>
      current === session ? Effect.succeed(account) : Effect.fail(failure("UnauthorizedDocument")),
    send: (_session, raw) =>
      Effect.sync(() => {
        const packet = Result.getOrThrow(wireOutput(raw));
        outputs.push(packet);
        const listeners = renderer.listeners(channels.message);
        const deliver = () => {
          for (const listener of listeners) Reflect.apply(listener, renderer, [{}, raw]);
        };
        if (hold(packet)) held.push({ packet, deliver });
        else deliver();
      }),
  };
  const ipc = Object.assign(renderer, {
    invoke: () => {
      connections++;
      return Promise.resolve({
        session,
        generation: 1,
        version: 1,
        ...(role === "visible" && mounts?.transcript !== undefined ? { transcript: true } : {}),
        ...(role === "visible" && mounts?.parties !== undefined ? { parties: true } : {}),
      });
    },
    send: (channel: string, raw: unknown) => {
      if (channel === channels.end) {
        disconnects++;
        closeMain?.(session);
      } else {
        inputs.push(Result.getOrThrow(wireInput(raw)));
        receiveMain?.(raw, session, account);
      }
    },
    sendSync: () => {
      throw new Error("Unexpected synchronous IPC");
    },
    sendToHost: () => {
      throw new Error("Unexpected host IPC");
    },
    postMessage: () => {
      throw new Error("Unexpected message port IPC");
    },
  });
  const bridge = makePreloadBridge(ipc);
  const admission = makeAdmission();
  const operations = yield* makeOperations(admission.operationAccount);
  const hosts = makeHosts(trace, () => failingFamily);
  const context = yield* Layer.build(Layer.merge(hosts.layer, Layer.succeed(ApplicationOperations, operations)));
  const ready = yield* Deferred.make();
  yield* Effect.forkScoped(
    runFoundationServer({
      wire,
      admission,
      handlers: {
        epoch: "merged-epoch",
        events: makeFoundationEvents(),
        settingsNative: () => ({
          broadcast: () => {},
          dock: () => {},
          entries: () => [],
          followup: () => {},
          keys: () => [],
          language: () => {},
          login: () => {},
          needsFollowup: () => false,
          queue: () => {},
        }),
      },
      capabilities: (streams) => makeCapabilityHandlers(streams).pipe(Layer.provide(hosts.layer)),
      ...(subscriptions === undefined
        ? {}
        : {
            subscriptions: (streams: Parameters<typeof makeCapabilityHandlers>[0]) =>
              subscriptionDeliveryLayer({ streams, listen: (_account, publish) => subscriptions.listen(publish) }).pipe(
                Layer.provide(Layer.succeed(DesktopSubscriptions, subscriptions.service))
              ),
          }),
      ...mounts,
      coalesce: () => ({ clear() {}, flush() {}, push() {}, dispose() {} }),
      ready: () => Deferred.doneUnsafe(ready, Exit.void),
    }).pipe(
      Effect.provideContext(context),
      Effect.onError((cause) => Effect.sync(() => Deferred.doneUnsafe(ready, Exit.failCause(cause))))
    )
  );
  yield* Deferred.await(ready);
  const document = makeDesktopDocument({ bridge, sendLog: () => {} });
  yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(document.close())));
  const graph = yield* document.capabilityGraph;
  const facade = makeCapabilityFacade({
    document: document.owner,
    services: graph.capabilities,
    mode: role,
    legacy: {
      openExternal: (url) => {
        trace.push(["legacy", "openExternal", url]);
        return Promise.resolve(false);
      },
      inspectCookieHealth: (input) => {
        trace.push(["legacy", "inspectCookieHealth", input]);
        return Promise.resolve({ status: "unconfigured", source: "none", sites: [] });
      },
      hiddenThumbnail: (url) => {
        trace.push(["legacy", "hiddenThumbnail", url]);
        return Promise.resolve("/fixture/hidden");
      },
    },
  });
  return {
    document,
    runFoundation: document.runtime.runPromise,
    facade,
    graph,
    admission,
    inputs,
    outputs,
    trace,
    held,
    ports,
    emit: hosts.emit,
    setDirectory: hosts.setDirectory,
    session,
    fail: (family: Family) => {
      failingFamily = family;
    },
    hold: (predicate: (packet: Output) => boolean) => {
      hold = predicate;
    },
    injectMain: (raw: string, trustedSession = session) => receiveMain?.(raw, trustedSession, account),
    counters: () => ({ connections, disconnects, listening: renderer.listenerCount(channels.message) === 1 }),
  };
});
