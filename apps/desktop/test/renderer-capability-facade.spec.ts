import { strict as assert } from "node:assert";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { DownloadTiming } from "@vidbee/downloader-core/DownloadTiming.service";
import { SocialMappedProfile } from "@vidbee/downloader-core/ProfilePersistence.model";
import { Task } from "@vidbee/task-queue/Task.model";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as Result from "effect/Result";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { makeDownloadsStreams } from "../src/main/DownloadsStreams.service.js";
import { makeBrowserCookiesHandlers } from "../src/main/ipc/BrowserCookiesRpc.layer.js";
import { PlayerDelivery } from "../src/main/ipc/CapabilityDelivery.service.js";
import { makeSubscriptions } from "../src/main/ipc/DocumentSubscriptions.service.js";
import { makeDownloadsHandlers } from "../src/main/ipc/DownloadsDelivery.layer.js";
import { ElectronRpcAdmission, makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcServer, ElectronRpcWire, makeServerProtocol } from "../src/main/ipc/ElectronRpcServer.layer.js";
import { makeFilesHandlers } from "../src/main/ipc/FilesRpc.layer.js";
import { historyRpcLayer } from "../src/main/ipc/HistoryRpc.layer.js";
import { makePlayerHandlers } from "../src/main/ipc/PlayerRpc.layer.js";
import { makeThumbnailHandlers } from "../src/main/ipc/ThumbnailRpc.layer.js";
import { BrowserCookies } from "../src/main/lib/BrowserCookies.service.js";
import { DesktopMetadata } from "../src/main/lib/DesktopMetadata.service.js";
import { DesktopMetadataHost } from "../src/main/lib/DesktopMetadataHost.service.js";
import { layer as metadataImplementation } from "../src/main/lib/DesktopMetadataWire.layer.js";
import { Downloads } from "../src/main/lib/Downloads.service.js";
import { DownloadsDeeplinkHost } from "../src/main/lib/DownloadsDeeplinkHost.service.js";
import { History } from "../src/main/lib/History.service.js";
import { JsonSyntaxFailure } from "../src/main/lib/JsonSyntax.errors.js";
import { JsonSyntax } from "../src/main/lib/JsonSyntax.service.js";
import { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import { tryLegacyHost } from "../src/main/lib/LegacyRejection.driver.js";
import { carry, tryHost } from "../src/main/lib/MediaFiles.driver.js";
import { layer as metadataProcessImplementation } from "../src/main/lib/MetadataProcess.driver.js";
import { MetadataProcess } from "../src/main/lib/MetadataProcess.service.js";
import { MetadataProcessHost } from "../src/main/lib/MetadataProcessHost.service.js";
import { Player } from "../src/main/lib/Player.service.js";
import { Thumbnail } from "../src/main/lib/Thumbnail.service.js";
import { makeOperations } from "../src/main/runtime/ApplicationOperations.layer.js";
import { ApplicationOperations } from "../src/main/runtime/ApplicationOperations.service.js";
import { makeCapabilityFacade } from "../src/renderer/src/runtime/RendererCapabilities.entry.js";
import { BindingFailure } from "../src/renderer/src/runtime/RendererCapabilities.model.js";
import { RendererCapabilities } from "../src/renderer/src/runtime/RendererCapabilities.service.js";
import {
  failure,
  DeliveryError as importedDeliveryError,
} from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { Input, Output } from "../src/renderer/src/transport/ElectronRpc.model.js";
import { DesktopRpcConnection, makeClientProtocol } from "../src/renderer/src/transport/ElectronRpcClient.layer.js";
import { BrowserCookiesRpcs } from "../src/shared/BrowserCookies.rpc.js";
import { DesktopPartiesRpcs } from "../src/shared/Desktop.rpc.js";
import {
  AppIconMenuState,
  DownloadHistoryItem,
  DownloadItem,
  DownloadsFailure,
  ExtensionConnection,
  ExtensionSource,
  PlaylistEntry as importedPlaylistEntry,
  PlaylistInfo as importedPlaylistInfo,
  LocalPosterRequest,
  PathResult,
  PlayerAttachInput,
  PlaylistDownloadEntry,
  PlaylistDownloadResult,
} from "../src/shared/Downloads.model.js";
import { DownloadsRpcs } from "../src/shared/Downloads.rpc.js";
import { FilesRpcs } from "../src/shared/Files.rpc.js";
import { HistoryRpcs } from "../src/shared/History.rpc.js";
import { PlayerRpcs } from "../src/shared/Player.rpc.js";
import { RendererTraceSelection } from "../src/shared/RendererTracePolicy.service.js";
import { ThumbnailRpcs } from "../src/shared/Thumbnail.rpc.js";
import {
  DownloadHistoryItem as LegacyDownloadHistoryItem,
  DownloadItem as LegacyDownloadItem,
} from "../src/shared/types/Desktop.model.js";
import { defaultSettings } from "../src/shared/types/index.js";
import {
  makeCapabilityTraceOracle,
  makeCookieSupplierOracle,
  makeDownloadsSupplierOracle,
  makeFilesSupplierOracle,
  makeHistorySupplierOracle,
  makeLegacyBoundaryOracle,
  makeMetadataSupplierOracle,
  makePlayerSupplierOracle,
  makeProjectionObservationOracle,
  makeThumbnailSupplierOracle,
} from "./LegacyBoundaryOracle.driver.js";
import { drain, fromPromise, holdDocumentTasks, task } from "./LegacyRejectionTest.driver.js";
import { inertDocument, own } from "./LegacyRejectionTest.entry.js";
import type { LegacyCapabilityShape } from "../src/shared/types/CapabilityIpc.model.js";

const downloadsFault = (original: unknown, mode: "raw" | "die" | "construct" = "raw") => {
  const failed =
    mode === "raw"
      ? Effect.fail(LegacyOwnerRejection.make({ operation: "selected-download-owner", original }))
      : Effect.die(original);
  const invoke = () => {
    if (mode === "construct") throw original;
    return failed;
  };
  return Downloads.of({
    prepare: Effect.succeed,
    restoreActive: Effect.void,
    flushSession: Effect.void,
    updateMaxConcurrent: Effect.fnUntraced(function* (_max: number) {}),
    registerRaw: () => () => {},
    fanslyProfileCommand: invoke,
    listFanslyProfiles: Effect.suspend(invoke),
    downloadFanslyProfile: invoke,
    onlyFansProfileCommand: invoke,
    listOnlyFansProfiles: Effect.suspend(invoke),
    downloadOnlyFansProfile: invoke,
    inspectSocialMedia: invoke,
    openSocialProfileLogin: invoke,
    getSocialProfile: invoke,
    listSocialProfiles: Effect.suspend(invoke),
    mapSocialProfile: invoke,
    stopSocialProfile: invoke,
    downloadSocialProfileItems: invoke,
    downloadSocialMedia: invoke,
    getVideoInfo: invoke,
    resolveUrl: invoke,
    getVideoInfoWithCommand: invoke,
    getPlaylistInfo: invoke,
    listInstagramProfiles: Effect.suspend(invoke),
    cancelInstagramProfileMapping: invoke,
    listMappingJobs: Effect.suspend(invoke),
    cancelMappingJob: invoke,
    inspectInstagramProfile: invoke,
    startDownload: invoke,
    cancelDownload: invoke,
    cancelAllDownloads: Effect.suspend(invoke),
    pauseDownload: invoke,
    resumeDownload: invoke,
    retryDownload: invoke,
    getQueueStatus: Effect.suspend(invoke),
    getActiveDownloads: Effect.suspend(invoke),
    updateDownloadInfo: invoke,
    startPlaylistDownload: invoke,
    startInstagramProfileDownload: invoke,
  });
};

const pair = Effect.fnUntraced(function* (
  options: {
    readonly downloadsLayer?: Layer.Layer<Downloads>;
    readonly downloadsFactory?: typeof makeDownloadsHandlers;
    readonly historyFactory?: typeof historyRpcLayer;
    readonly tracePolicy?: typeof RendererTraceSelection.Service;
    readonly historyLayer?: Layer.Layer<import("../src/main/lib/History.service.js").History>;
    readonly pathResult?: PathResult | null;
    readonly splitResult?: { readonly path: string; readonly count: number } | null;
    readonly historyCounts?: {
      readonly active: number;
      readonly completed: number;
      readonly error: number;
      readonly cancelled: number;
      readonly total: number;
    };
    readonly extensionConnection?: ExtensionConnection;
    readonly rejection?: DownloadsFailure;
    readonly holdReply?: boolean;
    readonly holdDownloadCuts?: boolean;
    readonly validationResult?: { readonly valid: boolean; readonly reason?: string };
    readonly filesLayer?: Layer.Layer<import("../src/main/lib/Files.service.js").Files>;
    readonly playerLayer?: Layer.Layer<import("../src/main/lib/Player.service.js").Player>;
    readonly cookiesLayer?: Layer.Layer<import("../src/main/lib/BrowserCookies.service.js").BrowserCookies>;
    readonly thumbnailLayer?: Layer.Layer<import("../src/main/lib/Thumbnail.service.js").Thumbnail>;
  } = {}
) {
  const owned = own();
  yield* Effect.addFinalizer(() => {
    owned.document.close();
    return owned.runtime.disposeEffect;
  });
  let receiveMain: (frame: unknown, session: string, account: string) => void = () => {};
  let receiveRenderer: (frame: unknown) => void = () => {};
  const held = yield* Deferred.make<void>();
  const receivedCut = yield* Deferred.make<void>();
  const heldCuts: import("../src/renderer/src/transport/DocumentDelivery.model.js").Cut[] = [];
  let heldReply: string | undefined;
  const frames: string[] = [];
  const observations: unknown[] = [];
  const requests: string[] = [];
  const group = FilesRpcs.merge(ThumbnailRpcs, BrowserCookiesRpcs, PlayerRpcs, HistoryRpcs, DownloadsRpcs);
  const admission = makeAdmission();
  admission.connectNow("document", "window");
  const main = yield* makeServerProtocol({
    tracePolicy: () => options.tracePolicy ?? "LegacyCapability",
    isStream: (tag) => tag === "Downloads.Watch" || tag === "Downloads.WatchDeeplink",
    encodeFailure: (tag, error) => {
      const rpc = group.requests.get(tag);
      if (rpc === undefined) return Effect.fail(failure("UnknownProcedure"));
      return error.pipe(
        Exit.fail,
        S.encodeEffect(RpcSerialization.json.codecFor(Rpc.exitSchema(rpc))),
        Effect.mapError(() => failure("EncodeFailed"))
      );
    },
  }).pipe(
    Effect.provideService(ElectronRpcAdmission, admission),
    Effect.provideService(ElectronRpcWire, {
      authorize: () => Effect.succeed(true),
      account: () => Effect.succeed("window"),
      listen: (receive) =>
        Effect.sync(() => {
          receiveMain = receive;
        }),
      send: (_session, frame) =>
        Effect.sync(() => {
          const parsed = S.decodeResult(S.fromJsonString(Output))(frame);
          if (options.holdReply === true && Result.isSuccess(parsed) && parsed.success.message._tag === "Exit") {
            heldReply = frame;
            Deferred.doneUnsafe(held, Exit.void);
          } else receiveRenderer(frame);
        }),
    })
  );
  const renderer = yield* makeClientProtocol().pipe(
    Effect.provideService(DesktopRpcConnection, {
      session: "document",
      delivery: owned.document.delivery,
      listen: (receive) =>
        Effect.sync(() => {
          receiveRenderer = receive;
        }),
      send: (frame) =>
        Effect.sync(() => {
          frames.push(frame);
          const parsed = S.decodeResult(S.fromJsonString(Input))(frame);
          if (Result.isSuccess(parsed) && parsed.success.message._tag === "Request")
            requests.push(parsed.success.message.tag);
          receiveMain(frame, "document", "window");
        }),
    })
  );
  const success = <A>(value: A) =>
    Effect.succeed({
      exit: { _tag: "Success", value } satisfies { readonly _tag: "Success"; readonly value: A },
      cuts: [],
    });
  const capture = <A>(input: unknown, result: A) => {
    observations.push(input);
    return success(result);
  };
  const files = FilesRpcs.toLayer({
    "Files.ReadClipboardFilePaths": () =>
      options.rejection === undefined
        ? success(["clipboard"])
        : Effect.succeed({
            exit: { _tag: "Failure", error: options.rejection } satisfies {
              readonly _tag: "Failure";
              readonly error: DownloadsFailure;
            },
            cuts: [],
          }),
    "Files.SelectDirectory": () => success("directory"),
    "Files.SelectFile": () => success("file"),
    "Files.SelectMediaFiles": () => success(["media"]),
    "Files.GetDefaultDownloadPath": () => success("default"),
    "Files.OpenMacFilesAndFoldersSettings": () => success(true),
    "Files.OpenFileLocation": (input) => capture(input, true),
    "Files.OpenFile": (input) =>
      options.rejection === undefined
        ? capture(input, false)
        : Effect.succeed({
            exit: { _tag: "Failure", error: options.rejection } satisfies {
              readonly _tag: "Failure";
              readonly error: DownloadsFailure;
            },
            cuts: [],
          }),
    "Files.CopyFileToClipboard": (input) => capture(input, true),
    "Files.FileExists": (input) => capture(input, true),
    "Files.DeleteFile": (input) => capture(input, true),
    "Files.OpenExternal": () => Effect.die(new Error("legacy exception reached RPC")),
    "Files.ValidateCookiesFile": (input) => capture(input, options.validationResult ?? { valid: true }),
    "Files.SaveTextFile": (input) =>
      capture(input, options.pathResult === undefined ? PathResult.make({ path: "text" }) : options.pathResult),
    "Files.SaveMarkdownPdf": (input) =>
      capture(input, options.pathResult === undefined ? PathResult.make({ path: "pdf" }) : options.pathResult),
    "Files.SaveBinaryFile": (input) =>
      capture(input, options.pathResult === undefined ? PathResult.make({ path: "binary" }) : options.pathResult),
    "Files.SaveImageCopy": (input) =>
      capture(input, options.pathResult === undefined ? PathResult.make({ path: "edited" }) : options.pathResult),
    "Files.SaveSplitShareImage": (input) =>
      capture(input, options.splitResult === undefined ? { path: "split", count: 3 } : options.splitResult),
    "Files.ShareFile": (input) => capture(input, true),
    "Files.ShowDownloadCompletedNotification": (input) => capture(input, true),
  });
  const thumbnails = ThumbnailRpcs.toLayer({
    "Thumbnail.GetThumbnailPath": (input) => capture(input, "thumbnail"),
    "Thumbnail.GetLocalPoster": (input) => capture(input, "poster"),
  });
  const cookies = BrowserCookiesRpcs.toLayer({
    "BrowserCookies.ListInstalledBrowsers": () => success([]),
    "BrowserCookies.GetExtensionConnection": () =>
      success(options.extensionConnection ?? { connected: false, sites: [], sources: [] }),
    "BrowserCookies.SetExtensionSourceOrder": (input) =>
      capture(input, options.extensionConnection ?? { connected: false, sites: [], sources: [] }),
    "BrowserCookies.RemoveExtensionSource": (input) =>
      capture(input, options.extensionConnection ?? { connected: false, sites: [], sources: [] }),
    "BrowserCookies.InspectCookieHealth": () => Effect.die(new Error("health exception reached RPC")),
    "BrowserCookies.GetBrowserProfilePath": (input) => capture(input, "profile"),
    "BrowserCookies.ValidateBrowserProfilePath": (input) => capture(input, options.validationResult ?? { valid: true }),
  });
  const operations = yield* makeOperations(admission.operationAccount);
  const selectedThumbnails =
    options.thumbnailLayer === undefined
      ? thumbnails
      : makeThumbnailHandlers.pipe(
          Layer.provide(options.thumbnailLayer),
          Layer.provide(Layer.succeed(ElectronRpcServer, main)),
          Layer.provide(Layer.succeed(ApplicationOperations, operations))
        );
  const players = PlayerRpcs.toLayer({
    "Player.Attach": () => success({ playablePath: "playable" }),
    "Player.Detach": () => success(undefined),
    "Player.SyncIconMenu": () => success(undefined),
    "Player.WatchIconMenu": () => Stream.never,
  });
  const selectedPlayers =
    options.playerLayer === undefined
      ? players
      : makePlayerHandlers(
          makeDownloadsStreams({
            epoch: "epoch",
            server: main,
            coalesce: () => {
              throw new Error("Unexpected download coalescer");
            },
          })
        ).pipe(
          Layer.provide(options.playerLayer),
          Layer.provide(
            Layer.succeed(PlayerDelivery, {
              listen: () => {
                throw new Error("Unexpected player subscription");
              },
            })
          ),
          Layer.provide(Layer.succeed(ElectronRpcServer, main)),
          Layer.provide(Layer.succeed(ApplicationOperations, operations))
        );
  const selectedCookies =
    options.cookiesLayer === undefined
      ? cookies
      : makeBrowserCookiesHandlers.pipe(
          Layer.provide(options.cookiesLayer),
          Layer.provide(Layer.succeed(ElectronRpcServer, main)),
          Layer.provide(Layer.succeed(ApplicationOperations, operations))
        );
  const selectedFiles =
    options.filesLayer === undefined
      ? files
      : makeFilesHandlers.pipe(
          Layer.provide(options.filesLayer),
          Layer.provide(Layer.succeed(ElectronRpcServer, main)),
          Layer.provide(Layer.succeed(ApplicationOperations, operations))
        );
  const subscriptions = makeSubscriptions({
    identity: { document: "document", client: "history", generation: 1, epoch: "epoch" },
    onTerminal: () => {},
  });
  yield* Effect.addFinalizer(() => subscriptions.disconnect);
  const selectedHistory =
    options.historyLayer === undefined
      ? HistoryRpcs.toLayer({
          "History.GetHistory": () => success([]),
          "History.GetHistoryById": () => success(undefined),
          "History.AddHistoryItem": () => success(undefined),
          "History.RemoveHistoryItem": () => success(false),
          "History.RemoveHistoryItems": () => success(0),
          "History.RemoveHistoryByPlaylistId": () => success(0),
          "History.ClearHistory": () => success(undefined),
          "History.GetHistoryCount": () =>
            success(options.historyCounts ?? { active: 0, completed: 0, error: 0, cancelled: 0, total: 0 }),
        })
      : (options.historyFactory ?? historyRpcLayer)({
          subscriptions,
          operations,
          originAccount: "window",
        }).pipe(Layer.provide(options.historyLayer));
  const selectedDownloads = (options.downloadsFactory ?? makeDownloadsHandlers)({
    epoch: "epoch",
    coalesce: ({ emit }) => ({ push: emit, clear: () => {}, flush: () => {}, dispose: () => {} }),
  }).pipe(
    Layer.provide(
      options.downloadsLayer ?? Layer.succeed(Downloads, downloadsFault(new Error("Unexpected Downloads call")))
    ),
    Layer.provide(Layer.succeed(DownloadsDeeplinkHost, { listen: () => () => {} })),
    Layer.provide(Layer.succeed(ElectronRpcServer, main)),
    Layer.provide(Layer.succeed(ApplicationOperations, operations))
  );
  const handlers = yield* Layer.build(
    Layer.mergeAll(
      selectedFiles,
      selectedThumbnails,
      selectedPlayers,
      selectedCookies,
      selectedHistory,
      selectedDownloads
    )
  ).pipe(Effect.provideService(RendererTraceSelection, options.tracePolicy ?? "LegacyCapability"));
  yield* Effect.forkScoped(
    RpcServer.make(group, {
      disableFatalDefects: true,
      disableTracing: options.tracePolicy !== "Foundation",
      onRequest: main.onRequest,
    }).pipe(Effect.provideContext(handlers), Effect.provideService(RpcServer.Protocol, main.protocol))
  );
  const client = yield* renderer.makeClient(DesktopPartiesRpcs);
  const downloadsReady =
    yield* Deferred.make<import("../src/renderer/src/transport/DocumentDelivery.model.js").Token>();
  if (options.downloadsLayer !== undefined) {
    yield* Effect.forkScoped(
      renderer.consume(client["Downloads.Watch"](), (event) => {
        if (event._tag === "Registered") {
          owned.document.delivery.applied({ ...event, through: 0 });
          return Deferred.succeed(downloadsReady, event.token);
        }
        const cut = { token: event.token, epoch: event.epoch, through: event.sequence };
        if (options.holdDownloadCuts === true) heldCuts.push(cut);
        else owned.document.delivery.applied(cut);
        return Deferred.succeed(receivedCut, undefined);
      })
    );
    yield* Deferred.await(downloadsReady);
  }
  const historyRegistration =
    options.historyLayer === undefined
      ? undefined
      : yield* subscriptions.acquire<never>(
          "downloads",
          () => {},
          (value) => ({ value, bytes: 0 })
        );
  if (historyRegistration !== undefined)
    owned.document.delivery.applied({
      token: historyRegistration.token,
      epoch: historyRegistration.epoch,
      through: 0,
    });
  const receivedViews: unknown[] = [];
  const viewSuccess = S.Struct({ exit: S.TaggedStruct("Success", { value: S.Unknown }) });
  const observeView = <Value, Error>(effect: Effect.Effect<Value, Error>) =>
    effect.pipe(
      Effect.tap((reply) =>
        Effect.sync(() => {
          if (S.is(viewSuccess)(reply)) receivedViews.push(reply.exit.value);
        })
      )
    );
  const services = RendererCapabilities.of({
    partiesMounted: false,
    client: {
      ...client,
      "Downloads.CancelAllDownloads": () => observeView(client["Downloads.CancelAllDownloads"]()),
      "Downloads.GetQueueStatus": () => observeView(client["Downloads.GetQueueStatus"]()),
      "History.GetHistoryCount": () => observeView(client["History.GetHistoryCount"]()),
      "Downloads.InspectSocialMedia": (payload) => observeView(client["Downloads.InspectSocialMedia"](payload)),
      "Files.SaveSplitShareImage": (payload) => observeView(client["Files.SaveSplitShareImage"](payload)),
      "Downloads.GetActiveDownloads": (payload) => observeView(client["Downloads.GetActiveDownloads"](payload)),
      "History.GetHistory": (payload) => observeView(client["History.GetHistory"](payload)),
      "History.GetHistoryById": (payload) => observeView(client["History.GetHistoryById"](payload)),
      "Downloads.GetPlaylistInfo": (payload) => observeView(client["Downloads.GetPlaylistInfo"](payload)),
      "Downloads.StartPlaylistDownload": (payload) => observeView(client["Downloads.StartPlaylistDownload"](payload)),
      "Files.SaveTextFile": (payload) => observeView(client["Files.SaveTextFile"](payload)),
      "Files.SaveMarkdownPdf": (payload) => observeView(client["Files.SaveMarkdownPdf"](payload)),
      "Files.SaveBinaryFile": (payload) => observeView(client["Files.SaveBinaryFile"](payload)),
      "BrowserCookies.GetExtensionConnection": () => observeView(client["BrowserCookies.GetExtensionConnection"]()),
      "BrowserCookies.SetExtensionSourceOrder": (payload) =>
        observeView(client["BrowserCookies.SetExtensionSourceOrder"](payload)),
      "BrowserCookies.RemoveExtensionSource": (payload) =>
        observeView(client["BrowserCookies.RemoveExtensionSource"](payload)),
      "Downloads.DownloadSocialMedia": (payload) => observeView(client["Downloads.DownloadSocialMedia"](payload)),
      "Files.ValidateCookiesFile": (payload) => observeView(client["Files.ValidateCookiesFile"](payload)),
      "BrowserCookies.ValidateBrowserProfilePath": (payload) =>
        observeView(client["BrowserCookies.ValidateBrowserProfilePath"](payload)),
    },
    downloadsToken: () => historyRegistration?.token,
    downloadsRegistered:
      options.downloadsLayer !== undefined
        ? Deferred.await(downloadsReady)
        : historyRegistration === undefined
          ? Effect.fail(BindingFailure.make({ operation: "test", reason: "NotRegistered", message: "unmounted" }))
          : Effect.succeed(historyRegistration.token),
    startVisible: Effect.fnUntraced(function* () {}),
    stopIdleVisible: Effect.fnUntraced(function* () {}),
    stopCapture: Effect.void,
    startCapture: Effect.fnUntraced(function* () {
      return yield* Effect.never;
    }),
    complete: Effect.fnUntraced(function* (reply) {
      const result = yield* reply;
      yield* owned.document.delivery.awaitCuts(result.cuts);
      return result.exit._tag === "Success" ? result.exit.value : yield* result.exit.error;
    }),
  });
  const legacyCalls: unknown[] = [];
  const facade = (mode: "visible" | "capture") =>
    makeCapabilityFacade({
      document: owned.document,
      services,
      mode,
      legacy: {
        openExternal: (url) => {
          legacyCalls.push(["external", url]);
          return Promise.resolve(false);
        },
        inspectCookieHealth: (input) => {
          legacyCalls.push(input);
          return Promise.resolve({ status: "unconfigured", source: "none", sites: [] });
        },
        hiddenThumbnail: (url) => {
          legacyCalls.push(["hidden", url]);
          return Promise.resolve("hidden");
        },
      },
    });
  return {
    owned,
    operations,
    replyHeld: Deferred.await(held),
    cutReceived: Deferred.await(receivedCut),
    releaseCuts: () => {
      for (const cut of heldCuts) owned.document.delivery.applied(cut);
      heldCuts.length = 0;
    },
    releaseReply: () => {
      if (heldReply !== undefined) {
        const frame = heldReply;
        heldReply = undefined;
        receiveRenderer(frame);
      }
    },
    receivedViews,
    visible: facade("visible"),
    capture: facade("capture"),
    frames,
    observations,
    requests,
    legacyCalls,
    renderer,
    client,
  };
});

it.effect(
  "positional facade preserves Files payloads, optional keys and every binary byte over serialized transport",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const p = yield* pair();
        const fs = p.visible.fs;
        const observed1 = yield* fromPromise(fs.readClipboardFilePaths);
        assert.deepEqual(observed1, ["clipboard"]);
        const observed2 = yield* fromPromise(fs.selectDirectory);
        assert.equal(observed2, "directory");
        const observed3 = yield* fromPromise(fs.selectFile);
        assert.equal(observed3, "file");
        const observed4 = yield* fromPromise(fs.selectMediaFiles);
        assert.deepEqual(observed4, ["media"]);
        const observed5 = yield* fromPromise(fs.getDefaultDownloadPath);
        assert.equal(observed5, "default");
        const observed6 = yield* fromPromise(fs.openMacFilesAndFoldersSettings);
        assert.equal(observed6, true);
        for (const invoke of [fs.openFileLocation, fs.openFile, fs.copyFileToClipboard, fs.fileExists])
          yield* fromPromise(() => invoke("/media"));
        yield* fromPromise(() => fs.deleteFile("/media"));
        yield* fromPromise(() => fs.deleteFile("/media", undefined));
        yield* fromPromise(() => fs.deleteFile("/media", true));
        yield* fromPromise(() => fs.validateCookiesFile("/cookies"));
        yield* fromPromise(() => fs.saveTextFile({ content: "text", defaultFileName: "name" }));
        yield* fromPromise(() =>
          fs.saveMarkdownPdf({ markdown: "# title", defaultFileName: "name", threadId: "thread" })
        );
        const data = new Uint8Array([0, 1, 127, 128, 254, 255]).buffer;
        yield* fromPromise(() => fs.saveBinaryFile({ data, defaultFileName: "bytes" }));
        yield* fromPromise(() => fs.saveImageCopy({ data, sourcePath: "/media/a.jpg", extension: "jpg" }));
        yield* fromPromise(() => fs.shareFile({ data, fileName: "share" }));
        yield* fromPromise(() =>
          fs.saveSplitShareImage({
            payload: {
              kind: "caption",
              tagline: "tag",
              quote: { before: "", quote: "q", after: "", startMs: 0, endMs: 1 },
            },
            defaultFileName: "split",
            imageCount: 3,
          })
        );
        yield* fromPromise(() => fs.showDownloadCompletedNotification("title", "body", ["/media"], "/downloads"));
        assert.deepEqual(p.observations, [
          { filePath: "/media" },
          { filePath: "/media" },
          { filePath: "/media" },
          { filePath: "/media" },
          { filePath: "/media" },
          { filePath: "/media", allowMissing: undefined },
          { filePath: "/media", allowMissing: true },
          { filePath: "/cookies" },
          { options: { content: "text", defaultFileName: "name" } },
          { options: { markdown: "# title", defaultFileName: "name", threadId: "thread" } },
          { options: { data: new Uint8Array(data), defaultFileName: "bytes" } },
          { options: { data: new Uint8Array(data), sourcePath: "/media/a.jpg", extension: "jpg" } },
          { options: { data: new Uint8Array(data), fileName: "share" } },
          {
            options: {
              payload: {
                kind: "caption",
                tagline: "tag",
                quote: { before: "", quote: "q", after: "", startMs: 0, endMs: 1 },
              },
              defaultFileName: "split",
              imageCount: 3,
            },
          },
          { title: "title", body: "body", filePaths: ["/media"], downloadPath: "/downloads" },
        ]);
        assert.equal(p.requests.length, 21);
        assert.ok(p.frames.length > p.requests.length);
        assert.equal(p.renderer.stats().clients, 1);
      })
    )
);

it.effect(
  "weak path, thumbnail and browser guards avoid RPC; valid and unknown-browser values reach their exact procedures",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const p = yield* pair();
        // The public signature remains positional; Reflect.apply supplies the old untyped scalar observations.
        for (const value of ["", undefined, null, false, 0, Number.NaN]) {
          for (const invoke of [
            p.visible.fs.openFileLocation,
            p.visible.fs.openFile,
            p.visible.fs.copyFileToClipboard,
            p.visible.fs.fileExists,
            p.visible.fs.deleteFile,
          ]) {
            const result: unknown = yield* fromPromise(() => Reflect.apply(invoke, undefined, [value]));
            assert.equal(result, false);
          }
          const invalid: unknown = yield* fromPromise(() =>
            Reflect.apply(p.visible.fs.validateCookiesFile, undefined, [value])
          );
          assert.deepEqual(invalid, { valid: false, reason: "not-found" });
          const thumbnail: unknown = yield* fromPromise(() =>
            Reflect.apply(p.visible.thumbnail.getThumbnailPath, undefined, [value])
          );
          assert.equal(thumbnail, null);
          const browser: unknown = yield* fromPromise(() =>
            Reflect.apply(p.visible.browserCookies.getBrowserProfilePath, undefined, [value])
          );
          assert.equal(browser, "");
          const validated: unknown = yield* fromPromise(() =>
            Reflect.apply(p.visible.browserCookies.validateBrowserProfilePath, undefined, [value, "/profile"])
          );
          assert.deepEqual(validated, { valid: false, reason: "browserUnsupported" });
        }
        assert.equal(p.requests.length, 0);
        const observed7 = yield* fromPromise(() =>
          p.visible.browserCookies.validateBrowserProfilePath("none", "/profile")
        );
        assert.deepEqual(observed7, { valid: false, reason: "browserUnsupported" });
        const observed8 = yield* fromPromise(() => p.visible.browserCookies.getBrowserProfilePath("unknown-browser"));
        assert.equal(observed8, "profile");
        const observed9 = yield* fromPromise(() =>
          p.visible.browserCookies.validateBrowserProfilePath("unknown-browser", "/profile")
        );
        assert.deepEqual(observed9, { valid: true });
        const observed10 = yield* fromPromise(() => p.visible.thumbnail.getThumbnailPath("https://image"));
        assert.equal(observed10, "thumbnail");
        const observed11 = yield* fromPromise(() =>
          p.visible.thumbnail.getLocalPoster({ filePath: null, directory: "/directory" })
        );
        assert.equal(observed11, "poster");
        const observed12 = yield* fromPromise(() => p.visible.thumbnail.getLocalPoster({}));
        assert.equal(observed12, null);
        assert.deepEqual(p.requests, [
          "BrowserCookies.GetBrowserProfilePath",
          "BrowserCookies.ValidateBrowserProfilePath",
          "Thumbnail.GetThumbnailPath",
          "Thumbnail.GetLocalPoster",
        ]);
        assert.deepEqual(p.observations, [
          { browser: "unknown-browser" },
          { browser: "unknown-browser", profilePath: "/profile" },
          { url: "https://image" },
          { request: { filePath: null, directory: "/directory" } },
        ]);
      })
    )
);

it.effect("all-input route exceptions preserve original arguments and capture thumbnail authority", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const p = yield* pair();
      for (const value of [undefined, null, false, 0, Number.NaN, "", "bad", "https://valid"]) {
        yield* fromPromise(() => Reflect.apply(p.visible.fs.openExternal, undefined, [value]));
        yield* fromPromise(() => Reflect.apply(p.capture.thumbnail.getThumbnailPath, undefined, [value]));
      }
      const input = { browser: "", profile: "", cookiesPath: "" };
      yield* fromPromise(() => p.visible.browserCookies.inspectCookieHealth(input));
      assert.equal(p.requests.length, 0);
      assert.equal(p.legacyCalls.length, 17);
      assert.deepEqual(p.legacyCalls.at(-1), input);
      assert.equal(p.legacyCalls.at(-1), input);
    })
  )
);

for (const observation of [
  { _tag: "Text", text: "Error: sentinel" },
  { _tag: "Text", text: "TypeError: sentinel" },
  { _tag: "Text", text: "sentinel" },
  { _tag: "Text", text: "false" },
  { _tag: "Text", text: "0" },
  { _tag: "Text", text: "NaN" },
  { _tag: "AbsentResult" },
  { _tag: "SerializationFailed" },
] satisfies ReadonlyArray<import("../src/shared/LegacyRejection.model.js").LegacyRejectionObservation>) {
  it.effect(
    `actual facade and JSON protocol project ${observation._tag}${observation._tag === "Text" ? observation.text : ""}`,
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const rejection = DownloadsFailure.make({
            operation: "openFile",
            message: "diagnostic",
            kind: "file",
            legacyRejection: observation,
          });
          const p = yield* pair({ rejection });
          const promise = p.visible.fs.openFile("/file");
          if (observation._tag === "AbsentResult") {
            const value = yield* fromPromise(() => promise);
            assert.equal(value, undefined);
          } else {
            const text =
              observation._tag === "Text" ? observation.text : A.join(["reply", "was", "never", "sent"], " ");
            const assertion = assert.rejects(promise, (error: unknown) => {
              assert.ok(error instanceof Error);
              assert.equal(error.constructor, Error);
              assert.equal(error.message, `Error invoking remote method 'fs.openFile': ${text}`);
              return true;
            });
            yield* fromPromise(() => assertion);
          }
          assert.deepEqual(p.requests, ["Files.OpenFile"]);
        })
      )
  );
}

it.effect("facade payload validation rejects an existing Promise without a synchronous throw or host request", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const p = yield* pair();
      let promise: Promise<unknown> = Promise.resolve();
      assert.doesNotThrow(() => {
        promise = Reflect.apply(p.visible.fs.openFile, undefined, [true]);
      });
      const assertion = assert.rejects(promise);
      yield* fromPromise(() => assertion);
      assert.equal(p.requests.length, 0);
    })
  )
);

for (const observation of [
  { _tag: "Text", text: "TypeError: held" },
  { _tag: "AbsentResult" },
  { _tag: "SerializationFailed" },
] satisfies ReadonlyArray<import("../src/shared/LegacyRejection.model.js").LegacyRejectionObservation>) {
  it.effect(
    `departure before actual serialized ${observation._tag} envelope abandons the facade and releases invocation storage`,
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const rejection = DownloadsFailure.make({
            operation: "openFile",
            message: "held",
            kind: "file",
            legacyRejection: observation,
          });
          const p = yield* pair({ rejection, holdReply: true });
          const before = p.owned.ledger.stats();
          let settled = false;
          void p.visible.fs.openFile("/file").then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            }
          );
          yield* p.replyHeld;
          assert.equal(p.owned.document.pending(), 1);
          assert.equal(settled, false);
          p.owned.document.close();
          p.releaseReply();
          yield* drain;
          yield* task;
          assert.equal(settled, false);
          assert.equal(p.owned.document.pending(), 0);

          assert.equal(p.owned.document.taskStats(), 0);
          assert.deepEqual(p.owned.document.delivery.stats(), { pending: 0, tokens: 0 });
          assert.deepEqual(p.owned.ledger.stats(), { ...before, peak: 256 });
        })
      )
  );
}

it.effect("inert document graph acquires one transport and one ledger on its existing runtime and memo map", () =>
  Effect.gen(function* () {
    const p = inertDocument();
    assert.deepEqual(p.stats(), { connects: 0, subscribes: 0, disconnects: 0, releases: 0, frames: 0 });
    const first = yield* fromPromise(p.acquire);
    const second = yield* fromPromise(p.acquire);
    assert.equal(first.capabilities, second.capabilities);
    assert.equal(first.downloads, second.downloads);
    assert.equal(first.downloads.ledger, second.downloads.ledger);
    assert.equal(first.foundation, second.foundation);
    assert.equal(first.capabilities.client, second.capabilities.client);
    assert.equal(first.foundation.transport.stats().clients, 3);
    assert.equal(p.stats().connects, 1);
    assert.equal(p.stats().subscribes, 1);
    assert.equal(p.stats().frames, 0);
    yield* fromPromise(() => Promise.resolve(p.close()));
    assert.equal(p.stats().disconnects, 1);
    assert.equal(p.stats().releases, 1);
    assert.equal(first.foundation.transport.stats().clients, 0);
  })
);

it.effect("actual facade arrays and path results retain mutable legacy fields and absent-result arbitration", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const p = yield* pair();
      const oldClipboard: LegacyCapabilityShape["fs"]["readClipboardFilePaths"] = p.visible.fs.readClipboardFilePaths;
      const actualClipboard: typeof p.visible.fs.readClipboardFilePaths = oldClipboard;
      const files = yield* fromPromise(actualClipboard);
      files[0] = "changed";
      files.push("additional");
      assert.deepEqual(files, ["changed", "additional"]);
      const oldSave: LegacyCapabilityShape["fs"]["saveTextFile"] = p.visible.fs.saveTextFile;
      const path = yield* fromPromise(() => oldSave({ content: "content", defaultFileName: "file" }));
      assert.ok(path !== null);
      path.path = "changed";
      assert.equal(path.path, "changed");
      const absent = yield* pair({
        rejection: DownloadsFailure.make({
          operation: "clipboard",
          message: "",
          kind: "file",
          legacyRejection: { _tag: "AbsentResult" },
        }),
      });
      const result = yield* fromPromise(absent.visible.fs.readClipboardFilePaths);
      assert.equal(result, undefined);
    })
  )
);

it.layer(NodeServices.layer)((it) => {
  const diagnostics = Effect.fnUntraced(function* () {
    const previous = console.error;
    const events: unknown[][] = [];
    console.error = (prefix: unknown, original: unknown) => {
      events.push([prefix, original]);
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        console.error = previous;
      })
    );
    return events;
  });

  const fileHosts = (
    overrides: Partial<import("../src/main/lib/Files.layer.js").FilesHosts> = {}
  ): import("../src/main/lib/Files.layer.js").FilesHosts => ({
    platform: "linux",
    portableDir: "/fixture/downloads",
    homedir: () => "/fixture",
    xdgDownload: () => "/fixture/downloads",
    clipboardRead: () => "",
    fileUrlToPath: (value) => value,
    focused: () => false,
    showOpen: () => Promise.resolve({ canceled: false, filePaths: ["/fixture/media"] }),
    showSave: () => Promise.resolve({ canceled: false, filePath: "/fixture/out" }),
    stat: () => Promise.resolve({ isFile: () => true, isDirectory: () => false }),
    writeText: () => Promise.resolve(),
    writeBytes: () => Promise.resolve(),
    createBytes: () => Promise.resolve(true),
    writePdf: () => Promise.resolve(),
    readSample: () => Promise.resolve(new Uint8Array()),
    unlink: () => Promise.resolve(),
    rmdir: () => Promise.resolve(),
    readdir: () => Promise.resolve([]),
    openPath: () => Promise.resolve(""),
    openExternal: () => Promise.resolve(),
    reveal: () => {},
    isWebUrl: () => true,
    execFile: () => Promise.resolve(),
    logWarn: () => {},
    logError: () => {},
    toFileUrl: (value) => value,
    writeClipboard: () => {},
    share: () => Promise.resolve(true),
    notify: () => ({ supported: true, onClick: () => {}, show: () => {} }),
    trace: () => {},
    embedMarkdown: (value) => Promise.resolve(value),
    attributeMarkdown: (value) => value,
    sourceMarkdown: (value) => value,
    captureShare: () => Promise.resolve([]),
    saveShareParts: () => Promise.resolve({ path: "/fixture", count: 0 }),
    ...overrides,
  });

  for (const sample of [
    new Uint8Array(),
    new Uint8Array([0]),
    new TextEncoder().encode("SQLite format 3\0"),
    new TextEncoder().encode("# Netscape HTTP Cookie File\n.example.org\tTRUE\t/\tFALSE\t0\tname\tvalue\n"),
    new TextEncoder().encode("not cookies"),
  ]) {
    it.effect(`cookie validation view accepts git producer bytes ${sample.length}/${sample[0] ?? "empty"}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const handle = {
            read: (buffer: Uint8Array) => {
              buffer.set(sample);
              return Promise.resolve({ bytesRead: sample.length });
            },
            readSample: () => Promise.resolve(sample),
            close: () => Promise.resolve(),
          };
          const paths = yield* makeFilesSupplierOracle(fileHosts({ openCookieFile: () => Promise.resolve(handle) }));
          const p = yield* pair({ filesLayer: paths.selected });
          const expected = yield* fromPromise(() => paths.base.validateCookiesFile({}, "/cookies"));
          const observed = yield* fromPromise(() => p.visible.fs.validateCookiesFile("/cookies"));
          assert.equal(observed.valid, expected.valid);
          assert.equal(observed.reason, expected.reason);
          assert.deepEqual(Reflect.ownKeys(observed), Reflect.ownKeys(expected));
          assert.equal(observed, p.receivedViews[0]);
          observed.valid = false;
          observed.reason = "binary";
          assert.equal(observed.reason, "binary");
        })
      )
    );
  }

  for (const exists of [false, true]) {
    for (const browser of ["none", "unknown-browser", "chrome", "firefox"]) {
      for (const profile of ["", "Default", "/fixture/profile"]) {
        it.effect(`browser validation view accepts git producer ${exists}/${browser}/${profile}`, () =>
          Effect.scoped(
            Effect.gen(function* () {
              const connection = { connected: false, sites: [], sources: [] };
              const paths = yield* makeCookieSupplierOracle({
                exists: () => exists,
                connection: () => connection,
                order: () => connection,
                remove: () => connection,
              });
              const p = yield* pair({ cookiesLayer: paths.selected });
              const expected = paths.base.validateBrowserProfilePath({}, browser, profile);
              const observed = yield* fromPromise(() =>
                p.visible.browserCookies.validateBrowserProfilePath(browser, profile)
              );
              assert.equal(observed.valid, expected.valid);
              assert.equal(observed.reason, expected.reason);
              assert.deepEqual(Reflect.ownKeys(observed), Reflect.ownKeys(expected));
              if (browser !== "none") assert.equal(observed, p.receivedViews[0]);
              observed.valid = !expected.valid;
              observed.reason = "mutable";
              assert.equal(observed.reason, "mutable");
            })
          )
        );
      }
    }
  }

  for (const method of [
    "openFile",
    "openFileLocation",
    "fileExists",
    "copyFileToClipboard",
    "deleteFile",
  ] satisfies ReadonlyArray<keyof LegacyCapabilityShape["fs"]>) {
    for (const synchronous of [false, true]) {
      it.effect(
        `selected Files ${method} recovers raw stat ${synchronous ? "acquisition throws" : "Promise rejections"} without coercion`,
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              const logs = yield* diagnostics();
              const ownerLogs: unknown[][] = [];
              let coercions = 0;
              const original = {
                toString: () => {
                  coercions++;
                  return "once";
                },
              };
              const paths = yield* makeFilesSupplierOracle(
                fileHosts({
                  stat: () => {
                    if (synchronous) throw original;
                    return Promise.reject(original);
                  },
                  logError: (...args) => ownerLogs.push(args),
                })
              );
              const old = yield* fromPromise(() => paths.base[method]({}, "/fixture/media"));
              const baseLogs = ownerLogs.splice(0);
              const p = yield* pair({ filesLayer: paths.selected });
              const next = yield* fromPromise(() => p.visible.fs[method]("/fixture/media"));
              assert.equal(next, old);
              assert.deepEqual(ownerLogs, baseLogs);
              assert.equal(coercions, 0);
              assert.deepEqual(logs, []);
              assert.equal(p.owned.document.pending(), 0);
            })
          )
      );
    }
  }
  for (const method of ["selectDirectory", "saveTextFile", "saveBinaryFile", "saveMarkdownPdf"] satisfies ReadonlyArray<
    keyof LegacyCapabilityShape["fs"]
  >) {
    it.effect(
      `selected Files ${method} coerces once after raw diagnostics and preserves successful observed results`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const logs = yield* diagnostics();
            let failed = false;
            let coercions = 0;
            const original = {
              toString() {
                coercions++;
                assert.equal(logs.length, method === "saveMarkdownPdf" ? 1 : 2);
                for (const row of logs) assert.equal(row[1], original);
                return "once";
              },
            };
            const paths = yield* makeFilesSupplierOracle(
              fileHosts({
                showOpen: () =>
                  failed
                    ? Promise.reject(original)
                    : Promise.resolve({ canceled: false, filePaths: ["/fixture/media"] }),
                showSave: () =>
                  failed ? Promise.reject(original) : Promise.resolve({ canceled: false, filePath: "/fixture/out" }),
              })
            );
            const p = yield* pair({ filesLayer: paths.selected });
            const text = { content: "text", defaultFileName: "out.txt" };
            const pdf = { markdown: "text", defaultFileName: "out.pdf" };
            const binary = { data: new ArrayBuffer(4), defaultFileName: "out.png" };
            const base = () =>
              method === "selectDirectory"
                ? paths.base.selectDirectory({})
                : method === "saveTextFile"
                  ? paths.base.saveTextFile({}, text)
                  : method === "saveBinaryFile"
                    ? paths.base.saveBinaryFile({}, binary)
                    : paths.pdf.saveMarkdownPdf({}, pdf);
            const current = (): Promise<unknown> =>
              method === "selectDirectory"
                ? p.visible.fs.selectDirectory()
                : method === "saveTextFile"
                  ? p.visible.fs.saveTextFile(text)
                  : method === "saveBinaryFile"
                    ? p.visible.fs.saveBinaryFile(binary)
                    : p.visible.fs.saveMarkdownPdf(pdf);
            const old = yield* fromPromise<unknown>(base);
            const next = yield* fromPromise(current);
            const codec = S.fromJsonString(S.Unknown);
            const nextJson = yield* S.encodeEffect(codec)(next);
            const oldJson = yield* S.encodeEffect(codec)(old);
            assert.equal(nextJson, oldJson);
            assert.deepEqual(logs, []);
            failed = true;
            yield* fromPromise(() => assert.rejects(base(), (value: unknown) => Object.is(value, original)));
            assert.equal(coercions, 0);
            yield* fromPromise(() =>
              assert.rejects(current(), { message: `Error invoking remote method 'fs.${method}': once` })
            );
            assert.equal(coercions, 1);
          })
        )
    );
  }
  for (const method of [
    "selectDirectory",
    "selectFile",
    "selectMediaFiles",
    "saveTextFile",
    "saveBinaryFile",
    "saveMarkdownPdf",
  ] satisfies ReadonlyArray<keyof LegacyCapabilityShape["fs"]>) {
    for (const synchronous of [false, true]) {
      for (const outcome of [
        { label: "Error", value: new Error("files failed"), text: "Error: files failed" },
        { label: "TypeError", value: new TypeError("files failed"), text: "TypeError: files failed" },
        { label: "string", value: "files failed", text: "files failed" },
        { label: "false", value: false, text: "false" },
        { label: "zero", value: 0, text: "0" },
        { label: "NaN", value: Number.NaN, text: "NaN" },
        { label: "empty", value: "", text: "" },
        { label: "null", value: null, text: undefined },
        { label: "undefined", value: undefined, text: undefined },
        {
          label: "throwing",
          value: {
            toString: () => {
              throw new Error("coercion");
            },
          },
          text: undefined,
        },
      ]) {
        it.effect(
          `selected Files ${method} ${synchronous ? "throw" : "reject"} preserves ${outcome.label} through the base owner and serialized boundary`,
          () =>
            Effect.scoped(
              Effect.gen(function* () {
                const logs = yield* diagnostics();
                let calls = 0;
                const fail = () => {
                  calls++;
                  if (synchronous) throw outcome.value;
                  return Promise.reject(outcome.value);
                };
                const paths = yield* makeFilesSupplierOracle(
                  fileHosts(
                    method === "selectDirectory" || method === "selectFile" || method === "selectMediaFiles"
                      ? { showOpen: fail }
                      : method === "saveTextFile"
                        ? { writeText: fail }
                        : method === "saveBinaryFile"
                          ? { writeBytes: fail }
                          : { writePdf: fail }
                  )
                );
                const text = { content: "text", defaultFileName: "out.txt" };
                const pdf = { markdown: "text", defaultFileName: "out.pdf" };
                const binary = { data: new ArrayBuffer(4), defaultFileName: "out.png" };
                const old =
                  method === "saveTextFile"
                    ? paths.base.saveTextFile({}, text)
                    : method === "saveBinaryFile"
                      ? paths.base.saveBinaryFile({}, binary)
                      : method === "saveMarkdownPdf"
                        ? paths.pdf.saveMarkdownPdf({}, pdf)
                        : paths.base[method]({});
                yield* fromPromise(() => assert.rejects(old, (error: unknown) => Object.is(error, outcome.value)));
                const p = yield* pair({ filesLayer: paths.selected });
                const next =
                  method === "saveTextFile"
                    ? p.visible.fs.saveTextFile(text)
                    : method === "saveBinaryFile"
                      ? p.visible.fs.saveBinaryFile(binary)
                      : method === "saveMarkdownPdf"
                        ? p.visible.fs.saveMarkdownPdf(pdf)
                        : p.visible.fs[method]();
                if (outcome.text === "") {
                  const observed = yield* fromPromise<unknown>(() => next);
                  assert.equal(observed, undefined);
                } else
                  yield* fromPromise(() =>
                    assert.rejects(
                      next,
                      (error: unknown) =>
                        error instanceof Error &&
                        error.message ===
                          `Error invoking remote method 'fs.${method}': ${outcome.text ?? A.join(["reply", "was", "never", "sent"], " ")}`
                    )
                  );
                assert.equal(calls, 2);
                assert.deepEqual(
                  A.map(logs, (entry) => entry[0]),
                  method === "saveMarkdownPdf"
                    ? [`Error occurred in handler for 'fs.${method}':`]
                    : [`Error in IPC method fs.${method}:`, `Error occurred in handler for 'fs.${method}':`]
                );
                for (const entry of logs) assert.equal(entry[1], outcome.value);
                assert.equal(p.owned.document.pending(), 0);
              })
            )
        );
      }
    }
  }
  for (const synchronous of [false, true]) {
    for (const method of ["getThumbnailPath", "getLocalPoster"] satisfies ReadonlyArray<
      keyof LegacyCapabilityShape["thumbnail"]
    >) {
      for (const outcome of [
        { label: "Error", value: new Error("cache failed"), text: "Error: cache failed" },
        { label: "TypeError", value: new TypeError("cache failed"), text: "TypeError: cache failed" },
        { label: "string", value: "cache failed", text: "cache failed" },
        { label: "false", value: false, text: "false" },
        { label: "zero", value: 0, text: "0" },
        { label: "NaN", value: Number.NaN, text: "NaN" },
        { label: "empty", value: "", text: "" },
        { label: "null", value: null, text: undefined },
        { label: "undefined", value: undefined, text: undefined },
        {
          label: "throwing",
          value: {
            toString: () => {
              throw new Error("coercion");
            },
          },
          text: undefined,
        },
      ]) {
        it.effect(
          `selected ${method} ${synchronous ? "throw" : "reject"} transports ${outcome.label} after the git-base raw owner rejection`,
          () =>
            Effect.scoped(
              Effect.gen(function* () {
                const calls: unknown[] = [];
                const logs = yield* diagnostics();
                const paths = yield* makeThumbnailSupplierOracle({
                  thumbnail: {
                    getThumbnailUrl: (url) => {
                      calls.push(url);
                      if (synchronous) throw outcome.value;
                      return Promise.reject(outcome.value);
                    },
                  },
                  poster: {
                    getPosterUrl: (request) => {
                      calls.push(request);
                      if (synchronous) throw outcome.value;
                      return Promise.reject(outcome.value);
                    },
                  },
                });
                const request = { filePath: "media" };
                const old =
                  method === "getThumbnailPath"
                    ? paths.base.getThumbnailPath({}, "url")
                    : paths.base.getLocalPoster({}, request);
                yield* fromPromise(() => assert.rejects(old, (error: unknown) => Object.is(error, outcome.value)));
                const p = yield* pair({ thumbnailLayer: paths.selected });
                const next =
                  method === "getThumbnailPath"
                    ? p.visible.thumbnail.getThumbnailPath("url")
                    : p.visible.thumbnail.getLocalPoster(request);
                if (outcome.text === "") {
                  const result = yield* fromPromise(() => next);
                  assert.equal(result, undefined);
                } else {
                  const text = outcome.text ?? A.join(["reply", "was", "never", "sent"], " ");
                  yield* fromPromise(() =>
                    assert.rejects(
                      next,
                      (error: unknown) =>
                        error instanceof Error &&
                        error.message === `Error invoking remote method 'thumbnail.${method}': ${text}`
                    )
                  );
                }
                assert.deepEqual(calls, method === "getThumbnailPath" ? ["url", "url"] : [request, request]);
                assert.deepEqual(p.requests, [
                  method === "getThumbnailPath" ? "Thumbnail.GetThumbnailPath" : "Thumbnail.GetLocalPoster",
                ]);
                assert.equal(p.owned.document.pending(), 0);
                assert.deepEqual(
                  A.map(logs, (entry) => entry[0]),
                  [`Error in IPC method thumbnail.${method}:`, `Error occurred in handler for 'thumbnail.${method}':`]
                );
                for (const entry of logs) assert.equal(entry[1], outcome.value);
              })
            )
        );
      }
    }
  }
  it.effect(
    "selected thumbnail supplier borrows both caches, retains guards, identity and single boundary coercion",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const calls: unknown[] = [];
          let coercions = 0;
          const logs = yield* diagnostics();
          const original = {
            toString() {
              assert.equal(logs.length, 2);
              assert.equal(this, original);
              coercions++;
              return "once";
            },
          };
          let rejecting = false;
          const paths = yield* makeThumbnailSupplierOracle({
            thumbnail: {
              getThumbnailUrl: (url) => {
                calls.push(url);
                return rejecting ? Promise.reject(original) : Promise.resolve("thumbnail-path");
              },
            },
            poster: {
              getPosterUrl: (request) => {
                calls.push(request);
                return Promise.resolve("poster-path");
              },
            },
          });
          const p = yield* pair({ thumbnailLayer: paths.selected });
          const context = yield* Layer.build(paths.selected);
          const service = Context.get(context, Thumbnail);
          const oldThumbnail = yield* fromPromise(() => paths.base.getThumbnailPath({}, "url"));
          const newThumbnail = yield* fromPromise(() => p.visible.thumbnail.getThumbnailPath("url"));
          assert.equal(oldThumbnail, newThumbnail);
          const request = { filePath: "media", directory: "directory" };
          const oldPoster = yield* fromPromise(() => paths.base.getLocalPoster({}, request));
          const newPoster = yield* fromPromise(() => p.visible.thumbnail.getLocalPoster(request));
          assert.equal(oldPoster, newPoster);
          assert.deepEqual(calls, ["url", "url", request, request]);
          for (const value of [undefined, null, ""]) {
            const old = yield* fromPromise(() => paths.base.getThumbnailPath({}, value));
            const next = yield* fromPromise(() => p.visible.thumbnail.getThumbnailPath(value));
            const native = yield* service.getThumbnailPath(value);
            assert.equal(old, null);
            assert.equal(next, null);
            assert.equal(native, null);
          }
          for (const value of [undefined, null, {}, { filePath: "", directory: "" }]) {
            const old = yield* fromPromise(() => paths.base.getLocalPoster({}, value));
            const next = yield* fromPromise(() => p.visible.thumbnail.getLocalPoster(value));
            const native = yield* service.getLocalPoster(value == null ? value : LocalPosterRequest.make(value));
            assert.equal(old, null);
            assert.equal(next, null);
            assert.equal(native, null);
          }
          assert.equal(calls.length, 4);
          rejecting = true;
          yield* fromPromise(() =>
            assert.rejects(paths.base.getThumbnailPath({}, "url"), (error: unknown) => error === original)
          );
          assert.equal(coercions, 0);
          yield* fromPromise(() =>
            assert.rejects(p.visible.thumbnail.getThumbnailPath("url"), {
              message: "Error invoking remote method 'thumbnail.getThumbnailPath': once",
            })
          );
          assert.equal(coercions, 1);
        })
      )
  );
});

const thrownBy = (invoke: () => unknown) => {
  try {
    invoke();
  } catch (error) {
    return error;
  }
  return assert.fail("Git-base owner did not throw");
};

it.layer(NodeServices.layer)((it) => {
  for (const family of [
    "player-initialize",
    "player-prepare",
    "player-exists",
    "player-native",
    "player-path",
    "player-info",
    "player-menu",
    "cookie-connection",
    "cookie-order",
    "cookie-remove",
    "cookie-discovery",
    "cookie-path",
    "cookie-validation",
  ]) {
    for (const synchronous of [false, true]) {
      if (family !== "player-initialize" && family !== "player-prepare" && !synchronous) continue;
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(
          `selected ${family} ${synchronous ? "throw" : "reject"} preserves ${label} through the base owner and JSON`,
          () =>
            Effect.scoped(
              Effect.gen(function* () {
                const events: unknown[][] = [];
                const previous = console.error;
                console.error = (prefix: unknown, original: unknown) => {
                  events.push([prefix, original]);
                };
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    console.error = previous;
                  })
                );
                let coercions = 0;
                const counter = {
                  toString() {
                    assert.equal(this, counter);
                    coercions++;
                    assert.equal(events.length, family === "player-prepare" || family === "player-path" ? 3 : 2);
                    return "once";
                  },
                };
                const throwing = {
                  toString() {
                    throw new Error("coercion");
                  },
                };
                const outcomes: Readonly<Record<string, unknown>> = {
                  Error: new Error("host"),
                  TypeError: new TypeError("host"),
                  string: "host",
                  false: false,
                  zero: 0,
                  NaN: Number.NaN,
                  empty: "",
                  null: null,
                  undefined: undefined,
                  throwing,
                  counter,
                };
                const original = outcomes[label];
                const raw = () => {
                  if (synchronous) throw original;
                  return Promise.reject(original);
                };
                const rawSync = () => {
                  throw original;
                };
                let next: Promise<unknown>;
                let channel: string;
                let baseFailure: unknown;
                let ownerWarnings = 0;
                if (Str.startsWith("player-")(family)) {
                  const paths = yield* makePlayerSupplierOracle({
                    exists: () => (family === "player-exists" ? rawSync() : true),
                    nativeAudio: () => (family === "player-native" ? rawSync() : family === "player-info"),
                    cacheDir: () => "/fixture/html5-preview",
                    ffmpegPath: () => Promise.resolve("ffmpeg"),
                    initialize: () => (family === "player-initialize" ? raw() : Promise.resolve()),
                    getPath: () => (family === "player-path" ? rawSync() : "ffmpeg"),
                    prepare: () => raw(),
                    logInfo: () => {
                      if (family === "player-info") rawSync();
                    },
                    logWarn: (prefix, file, error) => {
                      assert.equal(prefix, "Failed to prepare in-page media:");
                      assert.equal(file, "/media");
                      assert.equal(error, original);
                      ownerWarnings++;
                      events.push(["owner", error]);
                    },
                    syncIconMenu: () => {
                      if (family === "player-menu") rawSync();
                    },
                  });
                  const state = AppIconMenuState.make({
                    canNext: false,
                    canPrevious: false,
                    canToggle: false,
                    playing: false,
                  });
                  if (family === "player-menu") baseFailure = thrownBy(() => paths.entry.syncIconMenu({}, state));
                  else {
                    const old = yield* fromPromise(() =>
                      paths.base.attach(PlayerAttachInput.make({ filePath: "/media" })).then(
                        (value) => ({ value }),
                        (thrown) => ({ thrown })
                      )
                    );
                    assert.ok("thrown" in old);
                    baseFailure = old.thrown;
                  }
                  assert.equal(ownerWarnings, family === "player-prepare" || family === "player-path" ? 1 : 0);
                  events.length = 0;
                  const p = yield* pair({ playerLayer: paths.selected });
                  next =
                    family === "player-menu"
                      ? p.visible.player.syncIconMenu(state)
                      : p.visible.player.attach({ filePath: "/media" });
                  channel = family === "player-menu" ? "player.syncIconMenu" : "player.attach";
                } else {
                  const connection = { connected: false, sites: [], sources: [] };
                  const paths = yield* makeCookieSupplierOracle({
                    exists: () => false,
                    home: () =>
                      family === "cookie-discovery" || family === "cookie-path" || family === "cookie-validation"
                        ? rawSync()
                        : "/fixture",
                    connection: () => (family === "cookie-connection" ? rawSync() : connection),
                    order: () => (family === "cookie-order" ? rawSync() : connection),
                    remove: () => (family === "cookie-remove" ? rawSync() : connection),
                  });
                  const method =
                    family === "cookie-connection"
                      ? "getExtensionConnection"
                      : family === "cookie-order"
                        ? "setExtensionSourceOrder"
                        : family === "cookie-remove"
                          ? "removeExtensionSource"
                          : family === "cookie-path"
                            ? "getBrowserProfilePath"
                            : family === "cookie-validation"
                              ? "validateBrowserProfilePath"
                              : "listInstalledBrowsers";
                  baseFailure = thrownBy(() => {
                    if (method === "setExtensionSourceOrder") paths.base.setExtensionSourceOrder({}, ["id"]);
                    else if (method === "removeExtensionSource") paths.base.removeExtensionSource({}, "id");
                    else if (method === "getBrowserProfilePath") paths.base.getBrowserProfilePath({}, "chrome");
                    else if (method === "validateBrowserProfilePath")
                      paths.base.validateBrowserProfilePath({}, "chrome", "Default");
                    else paths.base[method]({});
                  });
                  const p = yield* pair({ cookiesLayer: paths.selected });
                  next =
                    method === "setExtensionSourceOrder"
                      ? p.visible.browserCookies.setExtensionSourceOrder(["id"])
                      : method === "removeExtensionSource"
                        ? p.visible.browserCookies.removeExtensionSource("id")
                        : method === "getBrowserProfilePath"
                          ? p.visible.browserCookies.getBrowserProfilePath("chrome")
                          : method === "validateBrowserProfilePath"
                            ? p.visible.browserCookies.validateBrowserProfilePath("chrome", "Default")
                            : p.visible.browserCookies[method]();
                  channel = `browserCookies.${method}`;
                }
                assert.equal(baseFailure, original);
                assert.equal(coercions, 0);
                const text =
                  label === "empty"
                    ? ""
                    : label === "null" || label === "undefined" || label === "throwing"
                      ? A.join(["reply", "was", "never", "sent"], " ")
                      : label === "counter"
                        ? "once"
                        : label === "Error" || label === "TypeError"
                          ? `${label}: host`
                          : label === "string"
                            ? "host"
                            : label === "false"
                              ? "false"
                              : label === "zero"
                                ? "0"
                                : "NaN";
                if (text === "") {
                  const value = yield* fromPromise(() => next);
                  assert.equal(value, undefined);
                } else
                  yield* fromPromise(() =>
                    assert.rejects(
                      next,
                      (error: unknown) =>
                        error instanceof Error && error.message === `Error invoking remote method '${channel}': ${text}`
                    )
                  );
                assert.equal(coercions, label === "counter" ? 1 : 0);
                const expected = family === "player-prepare" || family === "player-path" ? [["owner", original]] : [];
                assert.deepEqual(events, [
                  ...expected,
                  [`Error in IPC method ${channel}:`, original],
                  [`Error occurred in handler for '${channel}':`, original],
                ]);
              })
            )
        );
      }
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "selected player and cookie suppliers preserve successful base results and never observe success as a rejection",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const calls: unknown[][] = [];
          const paths = yield* makePlayerSupplierOracle({
            exists: () => true,
            nativeAudio: () => false,
            cacheDir: () => "/fixture/html5-preview",
            ffmpegPath: () => Promise.resolve("ffmpeg"),
            initialize: () => Promise.resolve(),
            getPath: () => "ffmpeg",
            prepare: (ffmpeg, file, cacheDir) => {
              calls.push([ffmpeg, file, cacheDir]);
              return Promise.resolve({ mode: "remux", playablePath: "/playable" });
            },
            logInfo: (message, mode, file) => {
              calls.push([message, mode, file]);
            },
            logWarn: () => assert.fail("Unexpected player warning"),
            syncIconMenu: (state) => {
              calls.push([state]);
            },
          });
          const p = yield* pair({ playerLayer: paths.selected });
          const old = yield* fromPromise(() => paths.base.attach(PlayerAttachInput.make({ filePath: "/media" })));
          const next = yield* fromPromise(() => p.visible.player.attach({ filePath: "/media" }));
          assert.equal(next.playablePath, old.playablePath);
          assert.deepEqual(Reflect.ownKeys(next), Reflect.ownKeys(old));
          assert.deepEqual(calls, [
            ["ffmpeg", "/media", "/fixture/html5-preview"],
            ["Prepared in-page media:", "remux", "/playable"],
            ["ffmpeg", "/media", "/fixture/html5-preview"],
            ["Prepared in-page media:", "remux", "/playable"],
          ]);
          yield* fromPromise(() => paths.base.detach());
          yield* fromPromise(p.visible.player.detach);
          const connection = { connected: false, sites: [], sources: [], error: "successful data" };
          const cookieCalls: unknown[] = [];
          const cookies = yield* makeCookieSupplierOracle({
            exists: () => false,
            connection: () => connection,
            order: (ids) => {
              cookieCalls.push(ids);
              return connection;
            },
            remove: (id) => {
              cookieCalls.push(id);
              return connection;
            },
          });
          const c = yield* pair({ cookiesLayer: cookies.selected });
          assert.equal(cookies.base.getExtensionConnection({}), connection);
          const observed = yield* fromPromise(c.visible.browserCookies.getExtensionConnection);
          assert.deepEqual(observed, connection);
          const ids = ["b", "a"];
          assert.equal(cookies.base.setExtensionSourceOrder({}, ids), connection);
          const order = yield* fromPromise(() => c.visible.browserCookies.setExtensionSourceOrder(ids));
          assert.deepEqual(order, connection);
          assert.equal(cookieCalls[0], ids);
          assert.deepEqual(cookieCalls[1], ids);
          assert.equal(cookies.base.removeExtensionSource({}, "id"), connection);
          const removed = yield* fromPromise(() => c.visible.browserCookies.removeExtensionSource("id"));
          assert.deepEqual(removed, connection);
          const context = yield* Layer.build(cookies.selected);
          const native = Context.get(context, BrowserCookies);
          const direct = yield* native.getExtensionConnection;
          assert.equal(direct, connection);
          const listed = yield* fromPromise(c.visible.browserCookies.listInstalledBrowsers);
          assert.deepEqual(
            listed,
            A.map([...cookies.base.listInstalledBrowsers({})], (value) => ({
              id: value.id,
              supported: value.supported,
            }))
          );
          assert.deepEqual(p.requests, ["Player.Attach", "Player.Detach"]);
          assert.deepEqual(c.requests, [
            "BrowserCookies.GetExtensionConnection",
            "BrowserCookies.SetExtensionSourceOrder",
            "BrowserCookies.RemoveExtensionSource",
            "BrowserCookies.ListInstalledBrowsers",
          ]);
        })
      )
  );

  it.effect("selected reply validation failures retain native provenance, operation and zero legacy diagnostics", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const previous = console.error;
        const logs: unknown[] = [];
        console.error = (...args: unknown[]) => {
          logs.push(args);
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            console.error = previous;
          })
        );
        const raw = { playablePath: "valid" };
        Reflect.set(raw, "playablePath", undefined);
        const p = yield* pair({
          playerLayer: Layer.succeed(
            Player,
            Player.of({
              attach: Effect.fnUntraced(function* () {
                return raw;
              }),
              detach: Effect.void,
              dispose: Effect.void,
              syncIconMenu: Effect.fnUntraced(function* () {}),
            })
          ),
        });
        const reply = yield* p.client["Player.Attach"]({ input: PlayerAttachInput.make({ filePath: "/media" }) });
        assert.equal(reply.exit._tag, "Failure");
        if (reply.exit._tag !== "Failure") return assert.fail("Invalid reply was accepted");
        assert.equal(reply.exit.error.operation, "attach");
        assert.equal(reply.exit.error.kind, "file");
        assert.equal(reply.exit.error.legacyRejection, undefined);
        assert.match(reply.exit.error.message, /Expected string/);
        const connection = { connected: false, sites: [], sources: [] };
        Reflect.set(connection, "connected", "invalid");
        const cookies = yield* makeCookieSupplierOracle({
          exists: () => false,
          connection: () => connection,
          order: () => connection,
          remove: () => connection,
        });
        const c = yield* pair({ cookiesLayer: cookies.selected });
        const cookieReply = yield* c.client["BrowserCookies.GetExtensionConnection"]();
        assert.equal(cookieReply.exit._tag, "Failure");
        if (cookieReply.exit._tag !== "Failure") return assert.fail("Invalid connection was accepted");
        assert.equal(cookieReply.exit.error.operation, "getExtensionConnection");
        assert.equal(cookieReply.exit.error.legacyRejection, undefined);
        assert.deepEqual(logs, []);
      })
    )
  );
});

it.layer(NodeServices.layer)((it) => {
  it.effect("selected owner rejection retains its operation independently from the installed channel", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const previous = console.error;
        console.error = () => {};
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            console.error = previous;
          })
        );
        const original = new Error("prepare");
        const paths = yield* makePlayerSupplierOracle({
          exists: () => true,
          nativeAudio: () => false,
          cacheDir: () => "/fixture/html5-preview",
          ffmpegPath: () => Promise.resolve("ffmpeg"),
          initialize: () => Promise.resolve(),
          getPath: () => "ffmpeg",
          prepare: () => Promise.reject(original),
          logInfo: () => {},
          logWarn: () => {},
          syncIconMenu: () => {},
        });
        const p = yield* pair({ playerLayer: paths.selected });
        const reply = yield* p.client["Player.Attach"]({ input: PlayerAttachInput.make({ filePath: "/media" }) });
        assert.equal(reply.exit._tag, "Failure");
        if (reply.exit._tag !== "Failure") return assert.fail("Failed preparation succeeded");
        assert.equal(reply.exit.error.operation, "attach");
        assert.equal(reply.exit.error.message, "prepare");
        assert.equal(reply.exit.error.kind, "file");
        assert.deepEqual(reply.exit.error.legacyRejection, { _tag: "Text", text: "Error: prepare" });
      })
    )
  );
});

it.layer(NodeServices.layer)((it) => {
  for (const method of [
    "getHistory",
    "addHistoryItem",
    "getHistoryById",
    "removeHistoryItem",
    "removeHistoryItems",
    "removeHistoryByPlaylistId",
    "clearHistory",
    "getHistoryCount",
  ] satisfies ReadonlyArray<keyof LegacyCapabilityShape["history"]>) {
    for (const label of [
      "Error",
      "TypeError",
      "string",
      "false",
      "zero",
      "NaN",
      "empty",
      "null",
      "undefined",
      "throwing",
      "counter",
    ]) {
      it.effect(`selected History ${method} preserves base ${label} rejection and diagnostic order`, () =>
        Effect.scoped(
          Effect.gen(function* () {
            const events: unknown[][] = [];
            const previous = console.error;
            console.error = (prefix: unknown, value: unknown) => {
              events.push([prefix, value]);
            };
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                console.error = previous;
              })
            );
            let coercions = 0;
            const coercionOrder: number[] = [];
            const outcomes: Readonly<Record<string, unknown>> = {
              Error: new Error("history failed"),
              TypeError: new TypeError("history failed"),
              string: "history failed",
              false: false,
              zero: 0,
              NaN: Number.NaN,
              empty: "",
              null: null,
              undefined,
              throwing: {
                toString: () => {
                  throw new Error("coercion");
                },
              },
              counter: {
                toString: () => {
                  coercions++;
                  coercionOrder.push(events.length);
                  return "counter";
                },
              },
            };
            const original = outcomes[label];
            const item: Parameters<LegacyCapabilityShape["history"]["addHistoryItem"]>[0] = {
              id: "item",
              url: "https://example.org",
              title: "item",
              type: "video",
              status: "completed",
              downloadedAt: 1,
            };
            const hosts = yield* makeHistorySupplierOracle({
              queue: () => {
                throw original;
              },
              warn: () => {
                if (method === "addHistoryItem") throw original;
              },
            });
            const p = yield* pair({ historyLayer: hosts.selected });
            const base = () =>
              method === "getHistory"
                ? hosts.base.getHistory()
                : method === "addHistoryItem"
                  ? hosts.base.addHistoryItem(item)
                  : method === "getHistoryById"
                    ? hosts.base.getHistoryById("item")
                    : method === "removeHistoryItem"
                      ? hosts.base.removeHistoryItem("item")
                      : method === "removeHistoryItems"
                        ? hosts.base.removeHistoryItems(["item"])
                        : method === "removeHistoryByPlaylistId"
                          ? hosts.base.removeHistoryByPlaylistId("playlist")
                          : method === "clearHistory"
                            ? hosts.base.clearHistory()
                            : hosts.base.getHistoryCount();
            yield* fromPromise(() =>
              assert.rejects(Promise.resolve().then(base), (value: unknown) => Object.is(value, original))
            );
            const baseCoercions = coercions;
            assert.deepEqual(events, []);
            const current = () =>
              method === "getHistory"
                ? p.visible.history.getHistory()
                : method === "addHistoryItem"
                  ? p.visible.history.addHistoryItem(item)
                  : method === "getHistoryById"
                    ? p.visible.history.getHistoryById("item")
                    : method === "removeHistoryItem"
                      ? p.visible.history.removeHistoryItem("item")
                      : method === "removeHistoryItems"
                        ? p.visible.history.removeHistoryItems(["item"])
                        : method === "removeHistoryByPlaylistId"
                          ? p.visible.history.removeHistoryByPlaylistId("playlist")
                          : method === "clearHistory"
                            ? p.visible.history.clearHistory()
                            : p.visible.history.getHistoryCount();
            if (label === "empty") {
              const absent = yield* fromPromise<unknown>(current);
              assert.equal(absent, undefined);
            } else
              yield* fromPromise(() =>
                assert.rejects(current(), (value: unknown) => {
                  const text =
                    label === "Error"
                      ? "Error: history failed"
                      : label === "TypeError"
                        ? "TypeError: history failed"
                        : label === "string"
                          ? "history failed"
                          : label === "false"
                            ? "false"
                            : label === "zero"
                              ? "0"
                              : label === "NaN"
                                ? "NaN"
                                : label === "counter"
                                  ? "counter"
                                  : undefined;
                  return (
                    value instanceof Error &&
                    (text === undefined
                      ? value.message ===
                        `Error invoking remote method 'history.${method}': ${A.join(["reply", "was", "never", "sent"], " ")}`
                      : value.message === `Error invoking remote method 'history.${method}': ${text}`)
                  );
                })
              );
            assert.equal(events.length, 2);
            assert.equal(events[0]?.[0], `Error in IPC method history.${method}:`);
            assert.equal(events[1]?.[0], `Error occurred in handler for 'history.${method}':`);
            for (const event of events) assert.equal(event[1], original);
            if (label === "counter") {
              assert.equal(baseCoercions, 1);
              assert.equal(coercions, 3);
              assert.deepEqual(coercionOrder, [0, 0, 2]);
            }
            assert.equal(p.owned.document.pending(), 0);
            assert.equal(p.owned.document.taskStats(), 0);
          })
        )
      );
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  it.effect("selected History retains empty and recovered successful results without boundary diagnostics", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const warnings: unknown[][] = [];
        const paths = yield* makeHistorySupplierOracle({
          queue: () => ({
            get: () => undefined,
            list: () => ({ tasks: [], nextCursor: null }),
            getTaskLog: () => Promise.resolve(null),
            removeFromHistory: () => Promise.resolve(),
          }),
          warn: (...args) => {
            warnings.push(args);
          },
        });
        const p = yield* pair({ historyLayer: paths.selected });
        const previous = console.error;
        const logs: unknown[][] = [];
        console.error = (...args: unknown[]) => {
          logs.push(args);
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            console.error = previous;
          })
        );
        const history = yield* fromPromise(() => p.visible.history.getHistory());
        assert.deepEqual(history, paths.base.getHistory());
        const oldDetail = yield* fromPromise(() => paths.base.getHistoryById("absent"));
        const detail = yield* fromPromise(() => p.visible.history.getHistoryById("absent"));
        assert.equal(detail, oldDetail);
        const oldRemoval = yield* fromPromise(() => paths.base.removeHistoryItem("absent"));
        const removal = yield* fromPromise(() => p.visible.history.removeHistoryItem("absent"));
        assert.equal(removal, oldRemoval);
        const count = yield* fromPromise(() => p.visible.history.getHistoryCount());
        assert.deepEqual(count, { ...paths.base.getHistoryCount() });
        const cleared = yield* fromPromise(() => p.visible.history.clearHistory());
        const oldCleared = yield* fromPromise(() => paths.base.clearHistory());
        assert.equal(cleared, oldCleared);
        assert.deepEqual(logs, []);
        assert.deepEqual(warnings, []);
        assert.equal(p.owned.document.pending(), 0);
      })
    )
  );
});

const downloadBoundaryCases = [
  {
    name: "fanslyProfileCommand",
    invoke: (api) => api.fanslyProfileCommand({ url: "https://fansly.com/fixture", action: "get", category: "media" }),
  },
  { name: "listFanslyProfiles", invoke: (api) => api.listFanslyProfiles() },
  {
    name: "downloadFanslyProfile",
    invoke: (api) => api.downloadFanslyProfile({ url: "https://fansly.com/fixture", itemIds: ["1"] }),
  },
  {
    name: "onlyFansProfileCommand",
    invoke: (api) =>
      api.onlyFansProfileCommand({ url: "https://onlyfans.com/fixture", action: "get", category: "media" }),
  },
  { name: "listOnlyFansProfiles", invoke: (api) => api.listOnlyFansProfiles() },
  {
    name: "downloadOnlyFansProfile",
    invoke: (api) => api.downloadOnlyFansProfile({ url: "https://onlyfans.com/fixture", itemIds: ["1"] }),
  },
  { name: "inspectSocialMedia", invoke: (api) => api.inspectSocialMedia("https://example.org") },
  { name: "openSocialProfileLogin", invoke: (api) => api.openSocialProfileLogin("https://example.org") },
  { name: "getSocialProfile", invoke: (api) => api.getSocialProfile("https://example.org") },
  { name: "listSocialProfiles", invoke: (api) => api.listSocialProfiles() },
  { name: "mapSocialProfile", invoke: (api) => api.mapSocialProfile("https://example.org", "posts") },
  { name: "stopSocialProfile", invoke: (api) => api.stopSocialProfile("https://example.org") },
  {
    name: "downloadSocialProfileItems",
    invoke: (api) => api.downloadSocialProfileItems("https://example.org", "posts", ["1"]),
  },
  { name: "downloadSocialMedia", invoke: (api) => api.downloadSocialMedia({ url: "https://example.org" }) },
  { name: "getVideoInfo", invoke: (api) => api.getVideoInfo("https://example.org") },
  { name: "resolveUrl", invoke: (api) => api.resolveUrl("https://example.org") },
  { name: "getVideoInfoWithCommand", invoke: (api) => api.getVideoInfoWithCommand("https://example.org") },
  { name: "getPlaylistInfo", invoke: (api) => api.getPlaylistInfo("https://example.org") },
  { name: "listInstagramProfiles", invoke: (api) => api.listInstagramProfiles() },
  { name: "cancelInstagramProfileMapping", invoke: (api) => api.cancelInstagramProfileMapping("https://example.org") },
  { name: "listMappingJobs", invoke: (api) => api.listMappingJobs() },
  { name: "cancelMappingJob", invoke: (api) => api.cancelMappingJob("fixture-job") },
  { name: "inspectInstagramProfile", invoke: (api) => api.inspectInstagramProfile("https://example.org") },
  { name: "startDownload", invoke: (api) => api.startDownload("item", { url: "https://example.org", type: "video" }) },
  { name: "cancelDownload", invoke: (api) => api.cancelDownload("https://example.org") },
  { name: "cancelAllDownloads", invoke: (api) => api.cancelAllDownloads() },
  { name: "pauseDownload", invoke: (api) => api.pauseDownload("https://example.org") },
  { name: "resumeDownload", invoke: (api) => api.resumeDownload("https://example.org") },
  { name: "retryDownload", invoke: (api) => api.retryDownload("https://example.org") },
  { name: "getQueueStatus", invoke: (api) => api.getQueueStatus() },
  { name: "getActiveDownloads", invoke: (api) => api.getActiveDownloads() },
  { name: "updateDownloadInfo", invoke: (api) => api.updateDownloadInfo("item", { title: "updated" }) },
  {
    name: "startPlaylistDownload",
    invoke: (api) => api.startPlaylistDownload({ url: "https://example.org", type: "video" }),
  },
  {
    name: "startInstagramProfileDownload",
    invoke: (api) => api.startInstagramProfileDownload({ inspectionId: "inspection", categories: ["posts"] }),
  },
] satisfies ReadonlyArray<{
  readonly name: keyof LegacyCapabilityShape["download"];
  readonly invoke: (api: ReturnType<typeof makeCapabilityFacade>["download"]) => Promise<unknown>;
}>;

it.layer(NodeServices.layer)((it) => {
  for (const method of downloadBoundaryCases) {
    for (const label of [
      "Error",
      "TypeError",
      "string",
      "false",
      "zero",
      "NaN",
      "empty",
      "null",
      "undefined",
      "throwing",
      "counter",
    ]) {
      it.effect(`Downloads registrar ${method.name} retains ${label} through JSON and positional invocation`, () =>
        Effect.scoped(
          Effect.gen(function* () {
            const logs: unknown[][] = [];
            const previous = console.error;
            console.error = (prefix: unknown, original: unknown) => {
              logs.push([prefix, original]);
            };
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                console.error = previous;
              })
            );
            const coercionOrder: number[] = [];
            const outcomes: Readonly<Record<string, unknown>> = {
              Error: new Error("download failed"),
              TypeError: new TypeError("download failed"),
              string: "download failed",
              false: false,
              zero: 0,
              NaN: Number.NaN,
              empty: "",
              null: null,
              undefined,
              throwing: {
                toString: () => {
                  throw new Error("coercion");
                },
              },
              counter: {
                toString: () => {
                  coercionOrder.push(logs.length);
                  return "counter";
                },
              },
            };
            const original = outcomes[label];
            const channel = `download.${method.name}`;
            const base = yield* makeLegacyBoundaryOracle({
              kind: "registrar",
              channel,
              body: () => Promise.reject(original),
              diagnostic: (prefix, value) => {
                logs.push([prefix, value]);
              },
            });
            yield* fromPromise(() => assert.rejects(base(), (value: unknown) => Object.is(value, original)));
            const baseDiagnostic = logs[0];
            assert.deepEqual(logs, [[`Error in IPC method ${channel}:`, original]]);
            logs.length = 0;
            const p = yield* pair({ downloadsLayer: Layer.succeed(Downloads, downloadsFault(original)) });
            const call = () => method.invoke(p.visible.download);
            if (label === "empty") {
              const value = yield* fromPromise(call);
              assert.equal(value, undefined);
            } else
              yield* fromPromise(() =>
                assert.rejects(call(), (value: unknown) => {
                  const texts: Readonly<Record<string, string>> = {
                    Error: "Error: download failed",
                    TypeError: "TypeError: download failed",
                    string: "download failed",
                    false: "false",
                    zero: "0",
                    NaN: "NaN",
                    counter: "counter",
                  };
                  const text = texts[label] ?? A.join(["reply", "was", "never", "sent"], " ");
                  return (
                    value instanceof Error && value.message === `Error invoking remote method '${channel}': ${text}`
                  );
                })
              );
            assert.deepEqual(logs, [baseDiagnostic, [`Error occurred in handler for '${channel}':`, original]]);
            assert.deepEqual(coercionOrder, label === "counter" ? [2] : []);
            assert.equal(p.owned.document.pending(), 0);
            assert.equal(p.owned.document.taskStats(), 0);
            assert.equal(A.filter(p.requests, (name) => name === "Downloads.Watch").length, 1);
            assert.equal(
              p.requests[p.requests.length - 1],
              `Downloads.${Str.toUpperCase(method.name[0] ?? "")}${Str.slice(1)(method.name)}`
            );
          })
        )
      );
    }
    for (const mode of ["die", "construct"] satisfies ReadonlyArray<"die" | "construct">) {
      it.effect(`Downloads registrar ${method.name} retains synchronous ${mode} owner throws`, () =>
        Effect.scoped(
          Effect.gen(function* () {
            const logs: unknown[][] = [];
            const previous = console.error;
            console.error = (prefix: unknown, value: unknown) => {
              logs.push([prefix, value]);
            };
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                console.error = previous;
              })
            );
            const original = new TypeError("synchronous download");
            const p = yield* pair({ downloadsLayer: Layer.succeed(Downloads, downloadsFault(original, mode)) });
            yield* fromPromise(() =>
              assert.rejects(method.invoke(p.visible.download), {
                name: "Error",
                message: `Error invoking remote method 'download.${method.name}': TypeError: synchronous download`,
              })
            );
            assert.deepEqual(logs, [
              [`Error in IPC method download.${method.name}:`, original],
              [`Error occurred in handler for 'download.${method.name}':`, original],
            ]);
          })
        )
      );
    }
  }
});

for (const phase of ["frame", "cut"]) {
  for (const label of [
    "success",
    "Error",
    "TypeError",
    "string",
    "false",
    "zero",
    "NaN",
    "empty",
    "null",
    "undefined",
    "throwing",
    "counter",
  ]) {
    for (const depart of [false, true]) {
      it.effect(
        `actual Downloads failure cuts ${label} held ${phase} ${depart ? "abandon on departure" : "settle after release"}`,
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              const previous = console.error;
              const diagnostics: unknown[][] = [];
              console.error = (prefix: unknown, value: unknown) => {
                diagnostics.push([prefix, value]);
              };
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  console.error = previous;
                })
              );
              const values: Readonly<Record<string, unknown>> = {
                Error: new Error("held download"),
                TypeError: new TypeError("held download"),
                string: "held download",
                false: false,
                zero: 0,
                NaN: Number.NaN,
                empty: "",
                null: null,
                undefined,
                throwing: {
                  toString: () => {
                    throw new Error("coercion");
                  },
                },
                counter: { toString: () => "counter" },
              };
              const original = values[label];
              let publish: () => void = () => {
                throw new Error("Downloads Watch did not install before mutation");
              };
              const owner = Downloads.of({
                ...downloadsFault(original),
                registerRaw: (event, listener) => {
                  if (event === "download-log")
                    publish = () => {
                      Reflect.apply(listener, undefined, ["item", "committed-prefix"]);
                    };
                  return () => {
                    if (event === "download-log") publish = () => {};
                  };
                },
                cancelDownload: Effect.fnUntraced(function* () {
                  publish();
                  return label === "success"
                    ? false
                    : yield* Effect.fail(LegacyOwnerRejection.make({ operation: "cancelDownload", original }));
                }),
              });
              const p = yield* pair({
                downloadsLayer: Layer.succeed(Downloads, owner),
                holdReply: phase === "frame",
                holdDownloadCuts: true,
              });
              let settled = false;
              let observed: unknown;
              let rejected = false;
              const pending = p.visible.download.cancelDownload("item");
              pending.then(
                (value) => {
                  settled = true;
                  observed = value;
                },
                (error: unknown) => {
                  settled = true;
                  observed = error;
                  rejected = true;
                }
              );
              yield* p.cutReceived;
              if (phase === "frame") yield* p.replyHeld;
              yield* drain;
              assert.equal(settled, false);
              assert.equal(p.owned.document.pending(), 1);
              assert.equal(p.owned.document.taskStats(), 0);
              if (phase === "cut") {
                // The real Completion was decoded, but the stream prefix has not been applied.
                yield* Effect.yieldNow;
                assert.equal(p.owned.document.delivery.stats().pending, 1);
              }
              if (depart) p.owned.document.close();
              if (phase === "frame") p.releaseReply();
              p.releaseCuts();
              if (depart) {
                yield* drain;
                yield* task;
                assert.equal(settled, false);
                assert.equal(p.owned.document.pending(), 0);
                assert.equal(p.owned.document.delivery.stats().pending, 0);
                assert.equal(p.owned.document.taskStats(), 0);
                assert.equal(p.owned.ledger.stats().data, 0);
                assert.equal(p.owned.ledger.stats().control, 0);
                assert.equal(p.owned.ledger.stats().leases, 0);
              } else {
                yield* fromPromise(() =>
                  pending.then(
                    () => {},
                    () => {}
                  )
                );
                assert.equal(settled, true);
                assert.equal(rejected, label !== "success" && label !== "empty");
                if (label === "success") assert.equal(observed, false);
                else if (label === "empty") assert.equal(observed, undefined);
                else {
                  assert.ok(observed instanceof Error);
                  const texts: Readonly<Record<string, string>> = {
                    Error: "Error: held download",
                    TypeError: "TypeError: held download",
                    string: "held download",
                    false: "false",
                    zero: "0",
                    NaN: "NaN",
                    counter: "counter",
                  };
                  assert.equal(
                    observed.message,
                    `Error invoking remote method 'download.cancelDownload': ${texts[label] ?? A.join(["reply", "was", "never", "sent"], " ")}`
                  );
                }
                assert.equal(p.owned.document.pending(), 0);
                assert.equal(p.owned.document.delivery.stats().pending, 0);
                assert.equal(p.owned.document.taskStats(), 0);
              }
              assert.equal(diagnostics.length, label === "success" ? 0 : 2);
            })
          )
      );
    }
  }
}

const downloadSupplierCases = [
  { name: "openSocialProfileLogin", invoke: (api) => api.openSocialProfileLogin("https://example.org") },
  { name: "resolveUrl", invoke: (api) => api.resolveUrl("https://example.org") },
  { name: "getSocialProfile", invoke: (api) => api.getSocialProfile("https://example.org") },
  { name: "listSocialProfiles", invoke: (api) => api.listSocialProfiles() },
  { name: "stopSocialProfile", invoke: (api) => api.stopSocialProfile("https://example.org") },
  {
    name: "fanslyProfileCommand",
    invoke: (api) => api.fanslyProfileCommand({ url: "https://fansly.com/fixture", action: "get", category: "media" }),
  },
  { name: "listFanslyProfiles", invoke: (api) => api.listFanslyProfiles() },
  {
    name: "onlyFansProfileCommand",
    invoke: (api) =>
      api.onlyFansProfileCommand({ url: "https://onlyfans.com/fixture", action: "get", category: "media" }),
  },
  { name: "listOnlyFansProfiles", invoke: (api) => api.listOnlyFansProfiles() },
  { name: "listInstagramProfiles", invoke: (api) => api.listInstagramProfiles() },
  { name: "cancelInstagramProfileMapping", invoke: (api) => api.cancelInstagramProfileMapping("https://example.org") },
] satisfies ReadonlyArray<{
  readonly name: string;
  readonly invoke: (api: Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"]) => unknown;
}>;
it.layer(NodeServices.layer)((it) => {
  for (const method of downloadSupplierCases) {
    for (const rejected of [
      "openSocialProfileLogin",
      "resolveUrl",
      "stopSocialProfile",
      "fanslyProfileCommand",
      "onlyFansProfileCommand",
    ].includes(method.name)
      ? [false, true]
      : [false]) {
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(
          `selected Downloads supplier ${method.name} ${rejected ? "rejected" : "synchronous"} ${label} matches git-base owner`,
          () =>
            Effect.scoped(
              Effect.gen(function* () {
                const logs: unknown[][] = [];
                const previous = console.error;
                console.error = (prefix: unknown, value: unknown) => {
                  logs.push([prefix, value]);
                };
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    console.error = previous;
                  })
                );
                const coercions: number[] = [];
                const values: Readonly<Record<string, unknown>> = {
                  Error: new Error("supplier failure"),
                  TypeError: new TypeError("supplier failure"),
                  string: "supplier failure",
                  false: false,
                  zero: 0,
                  NaN: Number.NaN,
                  empty: "",
                  null: null,
                  undefined,
                  throwing: {
                    toString: () => {
                      throw new Error("coercion");
                    },
                  },
                  counter: {
                    toString: () => {
                      coercions.push(logs.length);
                      return "counter";
                    },
                  },
                };
                const original = values[label];
                const paths = yield* makeDownloadsSupplierOracle(original, rejected);
                yield* fromPromise(() =>
                  assert.rejects(
                    Promise.resolve().then(() => method.invoke(paths.base)),
                    (value: unknown) => Object.is(value, original)
                  )
                );
                assert.deepEqual(logs, []);
                assert.deepEqual(coercions, []);
                const p = yield* pair({ downloadsLayer: paths.selected });
                const call = () => Promise.resolve(method.invoke(p.visible.download));
                if (label === "empty") {
                  const value = yield* fromPromise(call);
                  assert.equal(value, undefined);
                } else
                  yield* fromPromise(() =>
                    assert.rejects(call(), (error: unknown) => {
                      const texts: Readonly<Record<string, string>> = {
                        Error: "Error: supplier failure",
                        TypeError: "TypeError: supplier failure",
                        string: "supplier failure",
                        false: "false",
                        zero: "0",
                        NaN: "NaN",
                        counter: "counter",
                      };
                      return (
                        error instanceof Error &&
                        error.message ===
                          `Error invoking remote method 'download.${method.name}': ${texts[label] ?? A.join(["reply", "was", "never", "sent"], " ")}`
                      );
                    })
                  );
                assert.deepEqual(logs, [
                  [`Error in IPC method download.${method.name}:`, original],
                  [`Error occurred in handler for 'download.${method.name}':`, original],
                ]);
                assert.deepEqual(coercions, label === "counter" ? [2] : []);
              })
            )
        );
      }
    }
  }
});

it.effect("Downloads operation admission refuses native work before owner diagnostics", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let started = 0;
      const logs: unknown[][] = [];
      const previous = console.error;
      console.error = (prefix: unknown, value: unknown) => {
        logs.push([prefix, value]);
      };
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          console.error = previous;
        })
      );
      const owner = Downloads.of({
        ...downloadsFault(new Error("unused")),
        resolveUrl: Effect.fnUntraced(function* () {
          started++;
          return "url";
        }),
      });
      const p = yield* pair({ downloadsLayer: Layer.succeed(Downloads, owner) });
      yield* p.operations.closeAdmission;
      yield* fromPromise(() =>
        assert.rejects(
          p.visible.download.resolveUrl("url"),
          (error: unknown) => S.is(importedDeliveryError)(error) && error.reason === "OperationCapacity"
        )
      );
      assert.equal(started, 0);
      assert.deepEqual(logs, []);
    })
  )
);

for (const label of ["null", "undefined", "throwing"]) {
  for (const depart of [false, true]) {
    it.effect(
      `actual Downloads fallback task ${label} ${depart ? "abandons after posting" : "settles on later dispatch"}`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const previous = console.error;
            console.error = () => {};
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                console.error = previous;
              })
            );
            const original =
              label === "null"
                ? null
                : label === "undefined"
                  ? undefined
                  : {
                      toString: () => {
                        throw new Error("coercion");
                      },
                    };
            const p = yield* pair({ downloadsLayer: Layer.succeed(Downloads, downloadsFault(original)) });
            const tasks = holdDocumentTasks();
            yield* Effect.addFinalizer(() => Effect.sync(tasks.restore));
            let settled = false;
            let observed: unknown;
            const pending = p.visible.download.resolveUrl("url");
            pending.then(
              () => {
                settled = true;
              },
              (error: unknown) => {
                settled = true;
                observed = error;
              }
            );
            yield* tasks.posted;
            assert.equal(settled, false);
            assert.equal(p.owned.document.taskStats(), 1);
            assert.equal(p.owned.document.pending(), 1);
            assert.equal(tasks.closedPorts(), 0);
            if (depart) p.owned.document.close();
            tasks.release();
            if (depart) {
              yield* drain;
              yield* task;
              assert.equal(settled, false);
              assert.equal(tasks.closedPorts(), 2);
              assert.deepEqual(tasks.portCloses(), [1, 1]);
              assert.equal(p.owned.ledger.stats().data, 0);
              assert.equal(p.owned.ledger.stats().control, 0);
              assert.equal(p.owned.ledger.stats().leases, 0);
            } else {
              yield* fromPromise(() =>
                pending.then(
                  () => {},
                  () => {}
                )
              );
              assert.equal(settled, true);
              assert.ok(observed instanceof Error);
              assert.equal(
                observed.message,
                `Error invoking remote method 'download.resolveUrl': ${A.join(["reply", "was", "never", "sent"], " ")}`
              );
              p.owned.document.close();
              assert.equal(tasks.closedPorts(), 2);
              assert.deepEqual(tasks.portCloses(), [1, 1]);
            }
            assert.equal(p.owned.document.taskStats(), 0);
            assert.equal(p.owned.document.pending(), 0);
            assert.equal(p.owned.document.delivery.stats().pending, 0);
          })
        )
    );
  }
}

const downloadControlSupplierCases = [
  {
    name: "cancelAllDownloads",
    site: "list",
    promise: false,
    invoke: (api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "cancelAllDownloads">) =>
      api.cancelAllDownloads(),
  },
  ...A.map(["restore", "start"], (site) => ({
    name: "startPlaylistDownload",
    site,
    promise: site === "start",
    invoke: (
      api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "startPlaylistDownload">
    ) => api.startPlaylistDownload({ url: "https://example.org/playlist", type: "video" }),
  })),
  ...A.map(["profile", "restore", "start"], (site) => ({
    name: "downloadSocialProfileItems",
    site,
    promise: site === "start",
    invoke: (
      api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "downloadSocialProfileItems">
    ) => api.downloadSocialProfileItems("https://www.instagram.com/fixture/", "posts", []),
  })),
  ...A.map(["restore", "start", "get", "settings", "retry", "add"], (site) => ({
    name: "retryDownload",
    site,
    promise: site === "start" || site === "retry" || site === "add",
    invoke: (api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "retryDownload">) =>
      api.retryDownload("fixture"),
  })),
  ...A.map(["restore", "get"], (site) => ({
    name: "cancelDownload",
    site,
    promise: false,
    invoke: (api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "cancelDownload">) =>
      api.cancelDownload("fixture"),
  })),
  ...A.map(["restore", "start", "queue"], (site) => ({
    name: "downloadSocialMedia",
    site,
    promise: site === "start",
    invoke: (
      api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "downloadSocialMedia">
    ) => api.downloadSocialMedia({ url: "https://x.com/i/web/status/123" }),
  })),
  ...A.map(["restore", "start", "queue"], (site) => ({
    name: "downloadFanslyProfile",
    site,
    promise: site === "start",
    invoke: (
      api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "downloadFanslyProfile">
    ) => api.downloadFanslyProfile({ url: "https://onlyfans.com/fixture", itemIds: ["123"] }),
  })),
  ...A.map(["restore", "start", "queue"], (site) => ({
    name: "downloadOnlyFansProfile",
    site,
    promise: site === "start",
    invoke: (
      api: Pick<Effect.Success<ReturnType<typeof makeDownloadsSupplierOracle>>["base"], "downloadOnlyFansProfile">
    ) => api.downloadOnlyFansProfile({ url: "https://onlyfans.com/fixture", itemIds: ["123"] }),
  })),
];
it.layer(NodeServices.layer)((it) => {
  for (const method of downloadControlSupplierCases) {
    for (const rejected of method.promise ? [false, true] : [false]) {
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(
          `selected Downloads control supplier ${method.name} ${method.site} ${rejected ? "rejected" : "synchronous"} ${label} matches git-base owner`,
          () =>
            Effect.scoped(
              Effect.gen(function* () {
                const logs: unknown[][] = [];
                const previous = console.error;
                console.error = (prefix: unknown, value: unknown) => {
                  logs.push([prefix, value]);
                };
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    console.error = previous;
                  })
                );
                const coercions: number[] = [];
                const values: Readonly<Record<string, unknown>> = {
                  Error: new Error("supplier failure"),
                  TypeError: new TypeError("supplier failure"),
                  string: "supplier failure",
                  false: false,
                  zero: 0,
                  NaN: Number.NaN,
                  empty: "",
                  null: null,
                  undefined,
                  throwing: {
                    toString: () => {
                      throw new Error("coercion");
                    },
                  },
                  counter: {
                    toString: () => {
                      coercions.push(logs.length);
                      return "counter";
                    },
                  },
                };
                const original = values[label];
                const paths = yield* makeDownloadsSupplierOracle(original, rejected, method.site);
                yield* fromPromise(() =>
                  assert.rejects(
                    Promise.resolve().then(() => method.invoke(paths.base)),
                    (value: unknown) => Object.is(value, original)
                  )
                );
                assert.deepEqual(logs, []);
                assert.deepEqual(coercions, []);
                paths.trace.length = 0;
                const p = yield* pair({ downloadsLayer: paths.selected });
                const call = () => Promise.resolve(method.invoke(p.visible.download));
                if (label === "empty") {
                  const value = yield* fromPromise(call);
                  assert.equal(value, undefined);
                } else
                  yield* fromPromise(() =>
                    assert.rejects(call(), (error: unknown) => {
                      const texts: Readonly<Record<string, string>> = {
                        Error: "Error: supplier failure",
                        TypeError: "TypeError: supplier failure",
                        string: "supplier failure",
                        false: "false",
                        zero: "0",
                        NaN: "NaN",
                        counter: "counter",
                      };
                      return (
                        error instanceof Error &&
                        error.message ===
                          `Error invoking remote method 'download.${method.name}': ${texts[label] ?? A.join(["reply", "was", "never", "sent"], " ")}`
                      );
                    })
                  );
                assert.deepEqual(logs, [
                  [`Error in IPC method download.${method.name}:`, original],
                  [`Error occurred in handler for 'download.${method.name}':`, original],
                ]);
                assert.deepEqual(coercions, label === "counter" ? [2] : []);
              })
            )
        );
      }
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const rejected of [false, true]) {
    for (const label of [
      "Error",
      "TypeError",
      "string",
      "false",
      "zero",
      "NaN",
      "empty",
      "null",
      "undefined",
      "throwing",
      "counter",
    ]) {
      it.effect(
        `selected Downloads control supplier cancellation recovers ${label} ${rejected ? "rejected" : "synchronous"} without coercion`,
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              let coercions = 0;
              const values: Readonly<Record<string, unknown>> = {
                Error: new Error("cancel"),
                TypeError: new TypeError("cancel"),
                string: "cancel",
                false: false,
                zero: 0,
                NaN: Number.NaN,
                empty: "",
                null: null,
                undefined,
                throwing: {
                  toString: () => {
                    throw new Error("coercion");
                  },
                },
                counter: {
                  toString: () => {
                    coercions++;
                    return "counter";
                  },
                },
              };
              const original = values[label];
              const paths = yield* makeDownloadsSupplierOracle(original, rejected, "cancel");
              const base = yield* fromPromise(() => Promise.resolve(paths.base.cancelDownload("fixture")));
              const expected = A.filter(paths.trace, (row) => row[0] === "download-facade: cancelDownload failed");
              paths.trace.length = 0;
              const p = yield* pair({ downloadsLayer: paths.selected });
              const actual = yield* fromPromise(() => p.visible.download.cancelDownload("fixture"));
              assert.equal(base, false);
              assert.equal(actual, base);
              assert.deepEqual(expected, [["download-facade: cancelDownload failed", original]]);
              assert.deepEqual(
                A.filter(paths.trace, (row) => row[0] === "download-facade: cancelDownload failed"),
                expected
              );
              assert.equal(coercions, 0);
            })
          )
      );
    }
  }
  it.effect("selected Downloads control supplier retry retains saved options and current authentication", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const paths = yield* makeDownloadsSupplierOracle(new Error("unused"), false, "success");
        const base = yield* fromPromise(() => Promise.resolve(paths.base.retryDownload("fixture")));
        const expected = A.filter(paths.trace, (row) => row[0] === "retry-options");
        paths.trace.length = 0;
        const p = yield* pair({ downloadsLayer: paths.selected });
        const actual = yield* fromPromise(() => p.visible.download.retryDownload("fixture"));
        assert.equal(base, true);
        assert.equal(actual, base);
        assert.deepEqual(structuredClone(expected), [
          [
            "retry-options",
            "fixture",
            {
              format: "saved",
              settings: { proxy: "new", retained: "yes", browserForCookies: "chrome", cookiesPath: "current" },
            },
          ],
        ]);
        assert.deepEqual(
          A.filter(paths.trace, (row) => row[0] === "retry-options"),
          structuredClone(expected)
        );
      })
    )
  );
});

// These are the actual constructed wrappers, in both directions; no handwritten adapters.
type Facade = ReturnType<typeof makeCapabilityFacade>;
type WireFacade = import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape;
const facadeForward = (value: Facade): WireFacade => value;
const facadeReverse = (value: WireFacade): Facade => value;
void [facadeForward, facadeReverse];

const socialForward = (
  value: Facade["download"]["downloadSocialMedia"]
): LegacyCapabilityShape["download"]["downloadSocialMedia"] => value;
const socialReverse = (
  value: LegacyCapabilityShape["download"]["downloadSocialMedia"]
): Facade["download"]["downloadSocialMedia"] => value;
const cookiesForward = (
  value: Facade["fs"]["validateCookiesFile"]
): LegacyCapabilityShape["fs"]["validateCookiesFile"] => value;
const cookiesReverse = (
  value: LegacyCapabilityShape["fs"]["validateCookiesFile"]
): Facade["fs"]["validateCookiesFile"] => value;
const browserForward = (
  value: Facade["browserCookies"]["validateBrowserProfilePath"]
): LegacyCapabilityShape["browserCookies"]["validateBrowserProfilePath"] => value;
const browserReverse = (
  value: LegacyCapabilityShape["browserCookies"]["validateBrowserProfilePath"]
): Facade["browserCookies"]["validateBrowserProfilePath"] => value;
void [socialForward, socialReverse, cookiesForward, cookiesReverse, browserForward, browserReverse];

it.effect("mutable social view retains the actual JSON observation, key order and nested ids", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const source = { ids: ["first", "second"], groupId: "group", extra: { retained: true } };
      const p = yield* pair({
        downloadsLayer: Layer.succeed(
          Downloads,
          Downloads.of({
            ...downloadsFault(new Error("Unexpected call")),
            downloadSocialMedia: Effect.fnUntraced(function* () {
              return source;
            }),
          })
        ),
      });
      const result = yield* fromPromise(() =>
        p.visible.download.downloadSocialMedia({ url: "https://x.com/i/web/status/123" })
      );
      assert.equal(result, p.receivedViews[0]);
      assert.deepEqual(Reflect.ownKeys(result), ["ids", "groupId", "extra"]);
      assert.deepEqual(Reflect.get(result, "extra"), source.extra);
      const ids = result.ids;
      result.groupId = "changed";
      result.ids.push("third");
      result.ids = ["replacement"];
      assert.deepEqual(ids, ["first", "second", "third"]);
      assert.equal(Reflect.get(result, "groupId"), "changed");
      assert.deepEqual(Reflect.get(result, "ids"), ["replacement"]);
    })
  )
);

for (const validation of [
  { valid: true },
  { valid: false, reason: "not-found" },
  { valid: false, reason: "sqlite" },
  { valid: false, reason: "binary" },
  { valid: false, reason: "not-netscape" },
]) {
  it.effect(`validation views retain actual JSON identity and optional keys ${validation.reason ?? "valid"}`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const p = yield* pair({ validationResult: validation });
        const file = yield* fromPromise(() => p.visible.fs.validateCookiesFile("/cookies"));
        const browser = yield* fromPromise(() =>
          p.visible.browserCookies.validateBrowserProfilePath("chrome", "Default")
        );
        assert.equal(file, p.receivedViews[0]);
        assert.equal(browser, p.receivedViews[1]);
        assert.deepEqual([file], [validation]);
        assert.deepEqual([browser], [validation]);
        assert.deepEqual(Reflect.ownKeys(file), Reflect.ownKeys(validation));
        assert.deepEqual(Reflect.ownKeys(browser), Reflect.ownKeys(validation));
        file.valid = false;
        file.reason = "binary";
        browser.valid = false;
        browser.reason = "browserUnsupported";
        assert.deepEqual(p.receivedViews, [
          { valid: false, reason: "binary" },
          { valid: false, reason: "browserUnsupported" },
        ]);
      })
    )
  );
}

it.effect("cookie validation view rejects out-of-producer reasons asynchronously", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const p = yield* pair({ validationResult: { valid: false, reason: "not-a-file-reason" } });
      const { promise } = yield* Effect.sync(() => ({ promise: p.visible.fs.validateCookiesFile("/cookies") }));
      const observed = yield* fromPromise(() =>
        promise.then(
          () => ({ rejected: false }),
          (error: unknown) => ({ rejected: S.isSchemaError(error) })
        )
      );
      assert.deepEqual(observed, { rejected: true });
      assert.equal(p.receivedViews.length, 1);
    })
  )
);

const metadataMethods = [
  { producer: "fetchVideoInfo", selected: "fetchVideoInfoRaw", facade: "getVideoInfo" },
  {
    producer: "fetchVideoInfoWithCommand",
    selected: "fetchVideoInfoWithCommandRaw",
    facade: "getVideoInfoWithCommand",
  },
  { producer: "fetchPlaylistInfo", selected: "fetchPlaylistInfoRaw", facade: "getPlaylistInfo" },
] satisfies ReadonlyArray<{
  readonly producer: "fetchVideoInfo" | "fetchVideoInfoWithCommand" | "fetchPlaylistInfo";
  readonly selected: "fetchVideoInfoRaw" | "fetchVideoInfoWithCommandRaw" | "fetchPlaylistInfoRaw";
  readonly facade: "getVideoInfo" | "getVideoInfoWithCommand" | "getPlaylistInfo";
}>;
const metadataFixture = (site: string, original: unknown, stdout = '{"id":"id","title":"title","formats":[]}') => {
  const trace: unknown[][] = [];
  const step = <Value>(name: string, value: Value): Value => {
    trace.push([name]);
    if (name === site) throw original;
    return value;
  };
  const host = {
    settings: () => step("settings", { ...defaultSettings, browserForCookies: "chrome" }),
    overlay: () => {
      trace.push(["overlay"]);
      return site === "overlay" ? Promise.reject(original) : Promise.resolve(undefined);
    },
    probe: () => step("probe", null),
    args: () => step("args", ["--dump-json", "https://example.test/video"]),
    executable: () => step("executable", "fixture-yt-dlp"),
    run: () => {
      trace.push(["run"]);
      return site === "run" || site === "logger" ? Promise.reject(original) : Promise.resolve(stdout);
    },
    error: (message: string, url: string, error: unknown) => {
      trace.push(["error", message, url, error]);
      if (site === "logger") throw original;
    },
  };
  const selected = metadataImplementation.pipe(
    Layer.provide(
      Layer.succeed(DesktopMetadataHost, {
        readSettings: host.settings,
        applyCookieSettings: host.overlay,
        probeCookieAccess: host.probe,
        buildVideoArgs: host.args,
        buildPlaylistArgs: host.args,
        executable: host.executable,
        error: host.error,
        warn: () => {},
      })
    ),
    Layer.provide(
      Layer.succeed(MetadataProcess, {
        run: Effect.fn("metadata-test")(() => tryHost("metadata-test", host.run)),
        runRaw: Effect.fn("metadata-test")(() => tryLegacyHost({ operation: "metadata-test", body: host.run })),
      })
    ),
    Layer.provide(
      Layer.succeed(JsonSyntax, {
        parse: Effect.fn("metadata-test")((text: string) =>
          S.decodeEffect(S.fromJsonString(S.Unknown))(text).pipe(
            Effect.mapError((defect) => JsonSyntaxFailure.make({ operation: "test", defect }))
          )
        ),
      })
    ),
    Layer.provide(
      Layer.succeed(DownloadTiming, {
        sleep: Effect.fn("metadata-test")(() => Effect.void),
        turn: Effect.fn("metadata-test")(() => Effect.void),
      })
    )
  );
  return { host, selected, trace };
};
it.layer(NodeServices.layer)((it) => {
  for (const method of metadataMethods) {
    for (const site of ["settings", "overlay", "probe", "args", "executable", "run", "logger"]) {
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(`selected metadata raw parity ${method.producer}/${site}/${label}`, () =>
          Effect.scoped(
            Effect.gen(function* () {
              let coerces = 0;
              const values: Readonly<Record<string, unknown>> = {
                Error: new Error("metadata failed"),
                TypeError: new TypeError("metadata failed"),
                string: "metadata failed",
                false: false,
                zero: 0,
                NaN: Number.NaN,
                empty: "",
                null: null,
                undefined,
                throwing: {
                  toString() {
                    throw new Error("coercion failed");
                  },
                },
                counter: {
                  toString() {
                    coerces += 1;
                    return "metadata failed";
                  },
                },
              };
              const original = values[label];
              const baseFixture = metadataFixture(site, original);
              const base = yield* makeMetadataSupplierOracle(baseFixture.host);
              const expected = yield* fromPromise(() =>
                base[method.producer]("https://example.test/video").then(
                  (value) => ({ ok: true, value }),
                  (error: unknown) => ({ ok: false, value: error })
                )
              );
              const expectedCoercions = coerces;
              coerces = 0;
              const candidate = metadataFixture(site, original);
              const context = yield* Layer.build(candidate.selected);
              const actual = yield* Effect.result(
                Effect.flatMap(DesktopMetadata, (service) =>
                  service[method.selected]("https://example.test/video")
                ).pipe(Effect.provideContext(context))
              );
              assert.equal(actual._tag === "Success", expected.ok);
              if (Result.isSuccess(actual)) assert.deepEqual(actual.success, structuredClone(expected.value));
              else {
                if (label === "throwing" && (site === "executable" || site === "run" || site === "logger")) {
                  assert.equal(actual.failure.original instanceof Error, true);
                  assert.equal(Reflect.get(Object(actual.failure.original), "message"), "coercion failed");
                } else assert.equal(actual.failure.original, expected.value);
              }
              assert.equal(coerces, expectedCoercions);
              assert.deepEqual(candidate.trace, baseFixture.trace);
            })
          )
        );
      }
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const method of metadataMethods) {
    for (const site of ["settings", "overlay", "probe", "args", "executable", "run", "logger"]) {
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(`selected metadata serialized boundary ${method.producer}/${site}/${label}`, () =>
          Effect.scoped(
            Effect.gen(function* () {
              const logs: unknown[][] = [];
              const previous = console.error;
              console.error = (...args: unknown[]) => {
                logs.push(args);
              };
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  console.error = previous;
                })
              );
              let coerces = 0;
              const conversionFailure = new Error("coercion failed");
              const values: Readonly<Record<string, unknown>> = {
                Error: new Error("metadata failed"),
                TypeError: new TypeError("metadata failed"),
                string: "metadata failed",
                false: false,
                zero: 0,
                NaN: Number.NaN,
                empty: "",
                null: null,
                undefined,
                throwing: {
                  toString() {
                    throw conversionFailure;
                  },
                },
                counter: {
                  toString() {
                    coerces += 1;
                    return "metadata failed";
                  },
                },
              };
              const original = values[label];
              const candidate = metadataFixture(site, original);
              const paths = yield* makeDownloadsSupplierOracle(original, false, undefined, candidate.selected);
              const p = yield* pair({ downloadsLayer: paths.selected });
              const observed = yield* fromPromise(() =>
                p.visible.download[method.facade]("https://example.test/video").then(
                  (value) => ({ ok: true, value }),
                  (error: unknown) => ({ ok: false, value: error })
                )
              );
              const retried = site === "executable" || site === "run" || site === "logger";
              const recovered = method.producer === "fetchVideoInfoWithCommand" && retried;
              if (recovered) {
                assert.equal(observed.ok, true);
                assert.deepEqual(observed.value, {
                  ytDlpCommand: "yt-dlp --dump-json https://example.test/video",
                  error:
                    label === "Error" || label === "TypeError"
                      ? "metadata failed"
                      : label === "throwing"
                        ? "coercion failed"
                        : "Failed to fetch video info",
                });
                assert.deepEqual(logs, []);
              } else if (label === "empty") {
                assert.deepEqual(observed, { ok: true, value: undefined });
              } else {
                assert.equal(observed.ok, false);
                const text: Readonly<Record<string, string>> = {
                  Error: "Error: metadata failed",
                  TypeError: "TypeError: metadata failed",
                  string: "metadata failed",
                  false: "false",
                  zero: "0",
                  NaN: "NaN",
                  counter: "metadata failed",
                };
                const expected =
                  label === "throwing" && retried
                    ? "Error: coercion failed"
                    : (text[label] ?? A.join(["reply", "was", "never", "sent"], " "));
                assert.equal(observed.value instanceof Error, true);
                assert.equal(
                  Reflect.get(Object(observed.value), "message"),
                  `Error invoking remote method 'download.${method.facade}': ${expected}`
                );
              }
              if (!recovered) {
                const escaped = label === "throwing" && retried ? conversionFailure : original;
                assert.deepEqual(logs, [
                  [`Error in IPC method download.${method.facade}:`, escaped],
                  [`Error occurred in handler for 'download.${method.facade}':`, escaped],
                ]);
              }
              assert.equal(coerces, label === "counter" ? (retried ? 1 : 0) + (recovered ? 0 : 1) : 0);
              assert.equal(p.owned.document.pending(), 0);
              assert.equal(p.owned.document.taskStats(), 0);
            })
          )
        );
      }
    }
  }
  for (const stdout of [
    "false",
    "0",
    '"raw"',
    "[]",
    "{}",
    '{"formats":{}}',
    '{"title":null,"duration":"2"}',
    '{"formats":[{"tbr":"4"}],"duration":2}',
    '{"id":"id","title":"title","formats":[],"extra":{"raw":true}}',
  ]) {
    for (const method of metadataMethods.slice(0, 2)) {
      it.effect(`metadata producer preserves base raw JSON ${method.producer}/${stdout}`, () =>
        Effect.scoped(
          Effect.gen(function* () {
            const fixture = metadataFixture("success", undefined, stdout);
            const base = yield* makeMetadataSupplierOracle(fixture.host);
            const expected = yield* fromPromise(() => base[method.producer]("https://example.test/video"));
            const paths = yield* makeDownloadsSupplierOracle(undefined, false, undefined, fixture.selected);
            const p = yield* pair({ downloadsLayer: paths.selected });
            const observed = yield* fromPromise(() => p.visible.download[method.facade]("https://example.test/video"));
            assert.deepEqual(observed, structuredClone(expected));
          })
        )
      );
    }
  }
});

for (const label of [
  "Error",
  "TypeError",
  "string",
  "false",
  "zero",
  "NaN",
  "empty",
  "null",
  "undefined",
  "throwing",
  "counter",
]) {
  it.effect(`metadata process raw spawn retains identity without coercion ${label}`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        let coerces = 0;
        const values: Readonly<Record<string, unknown>> = {
          Error: new Error("spawn failed"),
          TypeError: new TypeError("spawn failed"),
          string: "spawn failed",
          false: false,
          zero: 0,
          NaN: Number.NaN,
          empty: "",
          null: null,
          undefined,
          throwing: {
            toString() {
              throw new Error("unexpected coercion");
            },
          },
          counter: {
            toString() {
              coerces += 1;
              return "spawn failed";
            },
          },
        };
        const original = values[label];
        const context = yield* Layer.build(
          metadataProcessImplementation.pipe(
            Layer.provide(
              Layer.succeed(MetadataProcessHost, {
                spawn: () => {
                  throw original;
                },
                lowerPriority: () => {},
                kill: () => {},
              })
            )
          )
        );
        const result = yield* Effect.result(
          Effect.flatMap(MetadataProcess, (process) => process.runRaw("fixture", [])).pipe(
            Effect.provideContext(context)
          )
        );
        assert.equal(Result.isFailure(result), true);
        if (Result.isFailure(result)) assert.equal(result.failure.original, original);
        assert.equal(coerces, 0);
      })
    )
  );
}

const admissionPlaylist = () =>
  importedPlaylistInfo.make({
    id: "fixture-playlist",
    title: "Fixture / collection?",
    entryCount: 3,
    entries: [
      importedPlaylistEntry.make({
        id: "photo",
        title: "Photo",
        url: "https://example.org/photo",
        index: 1,
        mediaKind: "photo",
      }),
      importedPlaylistEntry.make({
        id: "video",
        title: "Video",
        url: "https://example.org/video",
        index: 2,
        mediaKind: "video",
        thumbnail: "https://example.org/thumb",
      }),
      importedPlaylistEntry.make({
        id: "recording",
        title: "Recording",
        url: "https://example.org/recording",
        index: 3,
        mediaKind: "recording",
      }),
    ],
  });
const admissionProfile = (platform: "x" | "tiktok" | "vsco") =>
  SocialMappedProfile.make({
    platform,
    profileUrl:
      platform === "x"
        ? "https://x.com/fixture"
        : platform === "tiktok"
          ? "https://www.tiktok.com/@fixture"
          : "https://vsco.co/fixture/gallery",
    owner: "fixture",
    updatedAt: 1,
    categories: {
      posts: {
        state: "complete",
        items: A.map([1, 2], (n) => ({
          id: `post-${n}`,
          author: "fixture",
          title: `Title ${n}`,
          images: n === 1 ? 1 : 0,
          videos: n === 1 ? 0 : 1,
          url:
            platform === "x"
              ? `https://x.com/fixture/status/${n}`
              : platform === "tiktok"
                ? `https://www.tiktok.com/@fixture/video/${n}`
                : `https://vsco.co/fixture/media/abcdef${n}`,
        })),
      },
    },
  });
const semanticAdmissionTrace = (trace: unknown[][]) =>
  structuredClone(
    A.filter(
      trace,
      (row) =>
        row[0] !== "queue" &&
        row[0] !== "restore" &&
        !(
          typeof row[0] === "string" &&
          (Str.startsWith("download-facade:")(row[0]) || row[0] === "Playlist has no entries:")
        )
    )
  );

// D7 permits one additive value in the request. Check it independently, then
// compare every other field and event to the original supplier trace unchanged.
const checkedProfileTrace = (trace: unknown[][], platform: "x" | "tiktok" | "vsco" | "playlist") => {
  const copy = semanticAdmissionTrace(trace);
  if (platform === "playlist") return copy;
  const isObject = S.is(S.Record(S.String, S.Unknown));
  let position = 0;
  for (const [event, request] of copy) {
    if (event !== "add-request" && event !== "social-request") continue;
    assert.ok(isObject(request));
    const input = request.input;
    const options = event === "add-request" && isObject(input) ? input.options : request;
    assert.ok(isObject(options));
    assert.deepEqual(options.sourceContext, {
      version: 1,
      site: platform,
      account: admissionProfile(platform).profileUrl,
      listing: "posts",
      post: `post-${++position}`,
    });
    assert.ok(Reflect.deleteProperty(options, "sourceContext"));
  }
  return copy;
};

it.layer(NodeServices.layer)((it) => {
  for (const platform of ["vsco", "x", "tiktok"] as const) {
    it.effect(`concrete saved admission ${platform} preserves batch order settings and count`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const profile = admissionProfile(platform);
          const paths = yield* makeDownloadsSupplierOracle(undefined, false, "none", undefined, { profile });
          const expected = yield* fromPromise(() =>
            Promise.resolve(
              paths.base.downloadSocialProfileItems(
                profile.profileUrl,
                "posts",
                ["post-2", "post-1", "post-1"],
                "/fixture/chosen"
              )
            )
          );
          const trace = semanticAdmissionTrace(paths.trace);
          paths.reset();
          const p = yield* pair({ downloadsLayer: paths.selected });
          const actual = yield* fromPromise(() =>
            p.visible.download.downloadSocialProfileItems(
              profile.profileUrl,
              "posts",
              ["post-2", "post-1", "post-1"],
              "/fixture/chosen"
            )
          );
          assert.deepEqual(actual, structuredClone(expected));
          assert.deepEqual(actual, { count: platform === "vsco" ? 2 : 3 });
          assert.deepEqual(checkedProfileTrace(paths.trace, platform), trace);
          const requests = A.filter(
            paths.trace,
            (row) => row[0] === (platform === "vsco" ? "add-request" : "social-request")
          );
          assert.equal(requests.length, 2);
        })
      )
    );
  }
  for (const options of [
    { url: "https://example.org/playlist", type: "video" as const },
    {
      url: "https://example.org/playlist",
      type: "audio" as const,
      format: "mp3",
      entryIds: ["photo", "recording", "photo"],
      customDownloadPath: " /fixture/chosen ",
    },
    {
      url: "https://example.org/playlist",
      type: "video" as const,
      startIndex: 3,
      endIndex: 1,
      containerFormat: "mkv" as const,
    },
    { url: "https://example.org/playlist", type: "video" as const, startIndex: 2, endIndex: 2 },
    { url: "https://example.org/playlist", type: "video" as const, entryIds: ["missing"] },
  ]) {
    it.effect(
      `concrete playlist admission selection ${options.type}/${options.startIndex ?? "all"}/${A.join(options.entryIds ?? [], ",")} preserves order and options`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const paths = yield* makeDownloadsSupplierOracle(undefined, false, "none", undefined, {
              playlist: admissionPlaylist(),
            });
            const expected = yield* fromPromise(() => Promise.resolve(paths.base.startPlaylistDownload(options)));
            const trace = semanticAdmissionTrace(paths.trace);
            paths.reset();
            const p = yield* pair({ downloadsLayer: paths.selected });
            const actual = yield* fromPromise(() => p.visible.download.startPlaylistDownload(options));
            assert.deepEqual(actual, structuredClone(expected));
            assert.deepEqual(semanticAdmissionTrace(paths.trace), trace);
          })
        )
    );
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const scenario of [
    { family: "vsco", site: "uuid", at: 1, recovered: false },
    { family: "vsco", site: "uuid", at: 3, recovered: false },
    { family: "vsco", site: "settings", at: 2, recovered: false },
    { family: "vsco", site: "add", at: 2, recovered: false },
    { family: "x", site: "settings", at: 1, recovered: false },
    { family: "x", site: "social", at: 2, recovered: false },
    { family: "tiktok", site: "social", at: 2, recovered: false },
    { family: "playlist", site: "fetch", at: 1, recovered: false },
    { family: "playlist", site: "settings", at: 1, recovered: false },
    { family: "playlist", site: "mkdir", at: 1, recovered: true },
    { family: "playlist", site: "add", at: 2, recovered: true },
    { family: "playlist", site: "mkdir", at: 1, recovered: false, diagnosticThrows: true },
    { family: "playlist", site: "add", at: 2, recovered: false, diagnosticThrows: true },
  ] as const) {
    for (const rejected of [false, true]) {
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(
          `concrete admission failure ${scenario.family}/${scenario.site}/${scenario.at}/${scenario.recovered}/${rejected}/${label}`,
          () =>
            Effect.scoped(
              Effect.gen(function* () {
                const logs: unknown[][] = [];
                const previous = console.error;
                console.error = (prefix: unknown, original: unknown) => {
                  logs.push([prefix, original]);
                };
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    console.error = previous;
                  })
                );
                let coercions = 0;
                const values: Readonly<Record<string, unknown>> = {
                  Error: new Error("admission failure"),
                  TypeError: new TypeError("admission failure"),
                  string: "admission failure",
                  false: false,
                  zero: 0,
                  NaN: Number.NaN,
                  empty: "",
                  null: null,
                  undefined,
                  throwing: {
                    toString: () => {
                      throw new Error("conversion");
                    },
                  },
                  counter: {
                    toString: () => {
                      coercions++;
                      return "counter";
                    },
                  },
                };
                const original = values[label];
                const paths = yield* makeDownloadsSupplierOracle(original, rejected, scenario.site, undefined, {
                  ...(scenario.family === "playlist"
                    ? { playlist: admissionPlaylist() }
                    : { profile: admissionProfile(scenario.family) }),
                  failureAt: scenario.at,
                  diagnosticThrows: "diagnosticThrows" in scenario && scenario.diagnosticThrows,
                });
                const invoke = (api: typeof paths.base | ReturnType<typeof makeCapabilityFacade>["download"]) =>
                  scenario.family === "playlist"
                    ? api.startPlaylistDownload({ url: "https://example.org/playlist", type: "video" })
                    : api.downloadSocialProfileItems(
                        admissionProfile(scenario.family).profileUrl,
                        "posts",
                        ["post-1", "post-2"],
                        "/fixture/chosen"
                      );
                const expected = yield* fromPromise(() =>
                  Promise.resolve()
                    .then(() => invoke(paths.base))
                    .then(
                      (value) => ({ success: true, value }),
                      (value: unknown) => ({ success: false, value })
                    )
                );
                assert.equal(expected.success, scenario.recovered);
                if (!scenario.recovered) assert.equal(expected.value, original);
                assert.equal(coercions, 0);
                const trace = semanticAdmissionTrace(paths.trace);
                const expectedDiagnostics = A.filter(
                  paths.trace,
                  (row) => typeof row[0] === "string" && Str.startsWith("download-facade:")(row[0])
                );
                paths.reset();
                const p = yield* pair({ downloadsLayer: paths.selected });
                if (scenario.recovered) {
                  const actual = yield* fromPromise(() => Promise.resolve(invoke(p.visible.download)));
                  assert.deepEqual(actual, structuredClone(expected.value));
                  assert.deepEqual(logs, []);
                  assert.equal(coercions, 0);
                } else {
                  if (label === "empty") {
                    const actual = yield* fromPromise(() => Promise.resolve(invoke(p.visible.download)));
                    assert.equal(actual, undefined);
                  } else
                    yield* fromPromise(() =>
                      assert.rejects(
                        Promise.resolve().then(() => invoke(p.visible.download)),
                        (error: unknown) => {
                          const texts: Readonly<Record<string, string>> = {
                            Error: "Error: admission failure",
                            TypeError: "TypeError: admission failure",
                            string: "admission failure",
                            false: "false",
                            zero: "0",
                            NaN: "NaN",
                            counter: "counter",
                          };
                          return (
                            error instanceof Error &&
                            error.message ===
                              `Error invoking remote method 'download.${scenario.family === "playlist" ? "startPlaylistDownload" : "downloadSocialProfileItems"}': ${texts[label] ?? A.join(["reply", "was", "never", "sent"], " ")}`
                          );
                        }
                      )
                    );
                  assert.equal(logs.length, 2);
                  for (const row of logs) assert.equal(row[1], original);
                  assert.equal(coercions, label === "counter" ? 1 : 0);
                }
                assert.deepEqual(checkedProfileTrace(paths.trace, scenario.family), trace);
                const diagnostics = A.filter(
                  paths.trace,
                  (row) => typeof row[0] === "string" && Str.startsWith("download-facade:")(row[0])
                );
                assert.equal(diagnostics.length, expectedDiagnostics.length);
                for (const [index, row] of diagnostics.entries()) {
                  assert.equal(row[0], expectedDiagnostics[index]?.[0]);
                  if (scenario.site === "add") {
                    const details = row[1];
                    assert.ok(S.is(S.Struct({ err: S.Unknown, entry: S.Struct({ id: S.String }) }))(details));
                    assert.equal(details.err, original);
                    assert.equal(details.entry.id, "video");
                  } else assert.equal(row[1], original);
                }
              })
            )
        );
      }
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const site of ["none", "cancel"]) {
    for (const rejected of [false, true]) {
      for (const label of [
        "Error",
        "TypeError",
        "string",
        "false",
        "zero",
        "NaN",
        "empty",
        "null",
        "undefined",
        "throwing",
        "counter",
      ]) {
        it.effect(`concrete cancellation snapshot ${site}/${rejected}/${label}`, () =>
          Effect.scoped(
            Effect.gen(function* () {
              let coercions = 0;
              const values: Readonly<Record<string, unknown>> = {
                Error: new Error("cancel"),
                TypeError: new TypeError("cancel"),
                string: "cancel",
                false: false,
                zero: 0,
                NaN: Number.NaN,
                empty: "",
                null: null,
                undefined,
                throwing: {
                  toString: () => {
                    throw new Error("conversion");
                  },
                },
                counter: {
                  toString: () => {
                    coercions++;
                    return "counter";
                  },
                },
              };
              const original = values[label];
              const paths = yield* makeDownloadsSupplierOracle(original, rejected, site, undefined, {
                cancellation: true,
              });
              const expected = yield* fromPromise(() => Promise.resolve(paths.base.cancelAllDownloads()));
              const trace = semanticAdmissionTrace(paths.trace);
              assert.deepEqual(structuredClone(expected), {
                cancelled: site === "none" ? 6 : 5,
                failed: site === "none" ? 0 : 1,
              });
              assert.deepEqual(
                A.map(paths.pendingReferences, (pending) => pending.cancelled),
                [true, true]
              );
              assert.deepEqual(
                A.filter(paths.trace, (row) => row[0] === "download-cancelled"),
                [
                  ["download-cancelled", "queued", true, false],
                  ["download-cancelled", "pending", true, false],
                ]
              );
              paths.reset();
              const p = yield* pair({ downloadsLayer: paths.selected });
              const actual = yield* fromPromise(() => p.visible.download.cancelAllDownloads());
              assert.deepEqual(actual, structuredClone(expected));
              assert.deepEqual(semanticAdmissionTrace(paths.trace), trace);
              assert.deepEqual(
                A.map(paths.pendingReferences, (pending) => pending.cancelled),
                [true, true]
              );
              assert.equal(coercions, 0);
              const diagnostics = A.filter(paths.trace, (row) => row[0] === "download-facade: cancelDownload failed");
              assert.equal(diagnostics.length, site === "cancel" ? 1 : 0);
              for (const row of diagnostics) assert.equal(row[1], original);
            })
          )
        );
      }
    }
  }
  it.effect("concrete pending cancellation deletes and emits before any queue cancellation", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const paths = yield* makeDownloadsSupplierOracle(undefined, false, "none", undefined, { cancellation: true });
        const base = paths.base.cancelDownload("pending");
        assert.equal(paths.pendingReferences[0]?.cancelled, true);
        assert.deepEqual(
          A.filter(paths.trace, (row) => row[0] === "download-cancelled"),
          [["download-cancelled", "pending", true, false]]
        );
        const baseValue = yield* fromPromise(() => Promise.resolve(base));
        assert.equal(baseValue, true);
        const trace = semanticAdmissionTrace(paths.trace);
        paths.reset();
        const p = yield* pair({ downloadsLayer: paths.selected });
        const actual = yield* fromPromise(() => p.visible.download.cancelDownload("pending"));
        assert.equal(actual, true);
        assert.deepEqual(semanticAdmissionTrace(paths.trace), trace);
        assert.equal(paths.pendingReferences[0]?.cancelled, true);
        assert.deepEqual(
          A.filter(paths.trace, (row) => row[0] === "cancel-id"),
          []
        );
      })
    )
  );
});

it.layer(NodeServices.layer)((it) => {
  for (const afterCancellationFailure of ["completed", "missing"] as const) {
    it.effect(`concrete cancellation excludes ${afterCancellationFailure} from failed count`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const original = new Error("cancel");
          const paths = yield* makeDownloadsSupplierOracle(original, true, "cancel", undefined, {
            cancellation: true,
            afterCancellationFailure,
          });
          const expected = yield* fromPromise(() => Promise.resolve(paths.base.cancelAllDownloads()));
          assert.deepEqual(structuredClone(expected), { cancelled: 5, failed: 0 });
          const trace = semanticAdmissionTrace(paths.trace);
          paths.reset();
          const p = yield* pair({ downloadsLayer: paths.selected });
          const actual = yield* fromPromise(() => p.visible.download.cancelAllDownloads());
          assert.deepEqual(actual, structuredClone(expected));
          assert.deepEqual(semanticAdmissionTrace(paths.trace), trace);
        })
      )
    );
  }
  for (const invalid of ["missing", "invalid-url", "empty"] as const) {
    it.effect(`concrete saved admission ${invalid} selection keeps base validation`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const profile = admissionProfile("vsco");
          if (invalid === "invalid-url" && profile.categories.posts?.items[0] !== undefined)
            profile.categories.posts.items[0].url = "https://example.org/unrelated";
          const paths = yield* makeDownloadsSupplierOracle(undefined, false, "none", undefined, { profile });
          const ids = invalid === "empty" ? [] : invalid === "missing" ? ["absent"] : ["post-1"];
          if (invalid === "empty") {
            const expected = yield* fromPromise(() =>
              Promise.resolve(paths.base.downloadSocialProfileItems(profile.profileUrl, "posts", ids))
            );
            paths.reset();
            const p = yield* pair({ downloadsLayer: paths.selected });
            const actual = yield* fromPromise(() =>
              p.visible.download.downloadSocialProfileItems(profile.profileUrl, "posts", ids)
            );
            assert.deepEqual(actual, structuredClone(expected));
          } else {
            const expected = yield* fromPromise(() =>
              Promise.resolve(paths.base.downloadSocialProfileItems(profile.profileUrl, "posts", ids)).then(
                () => "success",
                (error: unknown) => error
              )
            );
            assert.ok(S.is(S.Struct({ message: S.String }))(expected));
            paths.reset();
            const p = yield* pair({ downloadsLayer: paths.selected });
            yield* fromPromise(() =>
              assert.rejects(
                p.visible.download.downloadSocialProfileItems(profile.profileUrl, "posts", ids),
                (error: unknown) => error instanceof Error && Str.endsWith(expected.message)(error.message)
              )
            );
          }
          assert.deepEqual(
            A.filter(paths.trace, (row) => row[0] === "add-request" || row[0] === "social-request"),
            []
          );
        })
      )
    );
  }
  for (const throws of [false, true]) {
    it.effect(`concrete playlist admission empty warning ${throws}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const original = new Error("warning failed");
          const playlist = importedPlaylistInfo.make({ id: "empty", title: "Empty", entries: [], entryCount: 0 });
          const paths = yield* makeDownloadsSupplierOracle(original, false, "none", undefined, {
            playlist,
            diagnosticThrows: throws,
          });
          const expected = yield* fromPromise(() =>
            Promise.resolve(
              paths.base.startPlaylistDownload({ url: "https://example.org/playlist", type: "video" })
            ).then(
              (value) => ({ value }),
              (error: unknown) => ({ error })
            )
          );
          paths.reset();
          const p = yield* pair({ downloadsLayer: paths.selected });
          if ("value" in expected) {
            const actual = yield* fromPromise(() =>
              p.visible.download.startPlaylistDownload({ url: "https://example.org/playlist", type: "video" })
            );
            assert.deepEqual(actual, structuredClone(expected.value));
          } else {
            assert.equal(expected.error, original);
            yield* fromPromise(() =>
              assert.rejects(
                p.visible.download.startPlaylistDownload({ url: "https://example.org/playlist", type: "video" }),
                /Error: warning failed/
              )
            );
          }
          assert.deepEqual(
            A.filter(paths.trace, (row) => row[0] === "Playlist has no entries:"),
            [["Playlist has no entries:", "https://example.org/playlist"]]
          );
          assert.deepEqual(
            A.filter(paths.trace, (row) => row[0] === "settings" || row[0] === "add-request" || row[0] === "mkdir"),
            []
          );
        })
      )
    );
  }
});

// Round-12 ruling: these two methods implement the decoded wire observations.
// The narrow legacy declaration is not total over the git-base successes above.
const videoObservationForward = (
  value: Facade["download"]["getVideoInfo"]
): import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfo"] => value;
const videoObservationReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfo"]
): Facade["download"]["getVideoInfo"] => value;
const videoCommandObservationForward = (
  value: Facade["download"]["getVideoInfoWithCommand"]
): import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfoWithCommand"] =>
  value;
const videoCommandObservationReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfoWithCommand"]
): Facade["download"]["getVideoInfoWithCommand"] => value;
void [videoObservationForward, videoObservationReverse, videoCommandObservationForward, videoCommandObservationReverse];

// Compile every actual constructed method in both assignment directions.
const checkdownloadfanslyProfileCommandForward = (
  value: Facade["download"]["fanslyProfileCommand"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["fanslyProfileCommand"] =>
  value;
const checkdownloadfanslyProfileCommandReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["fanslyProfileCommand"]
): Facade["download"]["fanslyProfileCommand"] => value;
void [checkdownloadfanslyProfileCommandForward, checkdownloadfanslyProfileCommandReverse];
const checkdownloadlistFanslyProfilesForward = (
  value: Facade["download"]["listFanslyProfiles"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listFanslyProfiles"] =>
  value;
const checkdownloadlistFanslyProfilesReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listFanslyProfiles"]
): Facade["download"]["listFanslyProfiles"] => value;
void [checkdownloadlistFanslyProfilesForward, checkdownloadlistFanslyProfilesReverse];
const checkdownloaddownloadFanslyProfileForward = (
  value: Facade["download"]["downloadFanslyProfile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadFanslyProfile"] =>
  value;
const checkdownloaddownloadFanslyProfileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadFanslyProfile"]
): Facade["download"]["downloadFanslyProfile"] => value;
void [checkdownloaddownloadFanslyProfileForward, checkdownloaddownloadFanslyProfileReverse];
const checkdownloadonlyFansProfileCommandForward = (
  value: Facade["download"]["onlyFansProfileCommand"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["onlyFansProfileCommand"] =>
  value;
const checkdownloadonlyFansProfileCommandReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["onlyFansProfileCommand"]
): Facade["download"]["onlyFansProfileCommand"] => value;
void [checkdownloadonlyFansProfileCommandForward, checkdownloadonlyFansProfileCommandReverse];
const checkdownloadlistOnlyFansProfilesForward = (
  value: Facade["download"]["listOnlyFansProfiles"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listOnlyFansProfiles"] =>
  value;
const checkdownloadlistOnlyFansProfilesReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listOnlyFansProfiles"]
): Facade["download"]["listOnlyFansProfiles"] => value;
void [checkdownloadlistOnlyFansProfilesForward, checkdownloadlistOnlyFansProfilesReverse];
const checkdownloaddownloadOnlyFansProfileForward = (
  value: Facade["download"]["downloadOnlyFansProfile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadOnlyFansProfile"] =>
  value;
const checkdownloaddownloadOnlyFansProfileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadOnlyFansProfile"]
): Facade["download"]["downloadOnlyFansProfile"] => value;
void [checkdownloaddownloadOnlyFansProfileForward, checkdownloaddownloadOnlyFansProfileReverse];
const checkdownloadinspectSocialMediaForward = (
  value: Facade["download"]["inspectSocialMedia"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["inspectSocialMedia"] =>
  value;
const checkdownloadinspectSocialMediaReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["inspectSocialMedia"]
): Facade["download"]["inspectSocialMedia"] => value;
void [checkdownloadinspectSocialMediaForward, checkdownloadinspectSocialMediaReverse];
const checkdownloadopenSocialProfileLoginForward = (
  value: Facade["download"]["openSocialProfileLogin"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["openSocialProfileLogin"] =>
  value;
const checkdownloadopenSocialProfileLoginReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["openSocialProfileLogin"]
): Facade["download"]["openSocialProfileLogin"] => value;
void [checkdownloadopenSocialProfileLoginForward, checkdownloadopenSocialProfileLoginReverse];
const checkdownloadgetSocialProfileForward = (
  value: Facade["download"]["getSocialProfile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["getSocialProfile"] => value;
const checkdownloadgetSocialProfileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["getSocialProfile"]
): Facade["download"]["getSocialProfile"] => value;
void [checkdownloadgetSocialProfileForward, checkdownloadgetSocialProfileReverse];
const checkdownloadlistSocialProfilesForward = (
  value: Facade["download"]["listSocialProfiles"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listSocialProfiles"] =>
  value;
const checkdownloadlistSocialProfilesReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listSocialProfiles"]
): Facade["download"]["listSocialProfiles"] => value;
void [checkdownloadlistSocialProfilesForward, checkdownloadlistSocialProfilesReverse];
const checkdownloadmapSocialProfileForward = (
  value: Facade["download"]["mapSocialProfile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["mapSocialProfile"] => value;
const checkdownloadmapSocialProfileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["mapSocialProfile"]
): Facade["download"]["mapSocialProfile"] => value;
void [checkdownloadmapSocialProfileForward, checkdownloadmapSocialProfileReverse];
const checkdownloadstopSocialProfileForward = (
  value: Facade["download"]["stopSocialProfile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["stopSocialProfile"] => value;
const checkdownloadstopSocialProfileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["stopSocialProfile"]
): Facade["download"]["stopSocialProfile"] => value;
void [checkdownloadstopSocialProfileForward, checkdownloadstopSocialProfileReverse];
const checkdownloaddownloadSocialProfileItemsForward = (
  value: Facade["download"]["downloadSocialProfileItems"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadSocialProfileItems"] =>
  value;
const checkdownloaddownloadSocialProfileItemsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadSocialProfileItems"]
): Facade["download"]["downloadSocialProfileItems"] => value;
void [checkdownloaddownloadSocialProfileItemsForward, checkdownloaddownloadSocialProfileItemsReverse];
const checkdownloaddownloadSocialMediaForward = (
  value: Facade["download"]["downloadSocialMedia"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadSocialMedia"] =>
  value;
const checkdownloaddownloadSocialMediaReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["downloadSocialMedia"]
): Facade["download"]["downloadSocialMedia"] => value;
void [checkdownloaddownloadSocialMediaForward, checkdownloaddownloadSocialMediaReverse];
const checkdownloadgetVideoInfoForward = (
  value: Facade["download"]["getVideoInfo"]
): import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfo"] => value;
const checkdownloadgetVideoInfoReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfo"]
): Facade["download"]["getVideoInfo"] => value;
void [checkdownloadgetVideoInfoForward, checkdownloadgetVideoInfoReverse];
const checkdownloadresolveUrlForward = (
  value: Facade["download"]["resolveUrl"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["resolveUrl"] => value;
const checkdownloadresolveUrlReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["resolveUrl"]
): Facade["download"]["resolveUrl"] => value;
void [checkdownloadresolveUrlForward, checkdownloadresolveUrlReverse];
const checkdownloadgetVideoInfoWithCommandForward = (
  value: Facade["download"]["getVideoInfoWithCommand"]
): import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfoWithCommand"] =>
  value;
const checkdownloadgetVideoInfoWithCommandReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").RendererCapabilityShape["download"]["getVideoInfoWithCommand"]
): Facade["download"]["getVideoInfoWithCommand"] => value;
void [checkdownloadgetVideoInfoWithCommandForward, checkdownloadgetVideoInfoWithCommandReverse];
const checkdownloadgetPlaylistInfoForward = (
  value: Facade["download"]["getPlaylistInfo"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["getPlaylistInfo"] => value;
const checkdownloadgetPlaylistInfoReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["getPlaylistInfo"]
): Facade["download"]["getPlaylistInfo"] => value;
void [checkdownloadgetPlaylistInfoForward, checkdownloadgetPlaylistInfoReverse];
const checkdownloadlistInstagramProfilesForward = (
  value: Facade["download"]["listInstagramProfiles"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listInstagramProfiles"] =>
  value;
const checkdownloadlistInstagramProfilesReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listInstagramProfiles"]
): Facade["download"]["listInstagramProfiles"] => value;
void [checkdownloadlistInstagramProfilesForward, checkdownloadlistInstagramProfilesReverse];
const checkdownloadcancelInstagramProfileMappingForward = (
  value: Facade["download"]["cancelInstagramProfileMapping"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelInstagramProfileMapping"] =>
  value;
const checkdownloadcancelInstagramProfileMappingReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelInstagramProfileMapping"]
): Facade["download"]["cancelInstagramProfileMapping"] => value;
void [checkdownloadcancelInstagramProfileMappingForward, checkdownloadcancelInstagramProfileMappingReverse];
const checkdownloadlistMappingJobsForward = (
  value: Facade["download"]["listMappingJobs"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listMappingJobs"] => value;
const checkdownloadlistMappingJobsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["listMappingJobs"]
): Facade["download"]["listMappingJobs"] => value;
void [checkdownloadlistMappingJobsForward, checkdownloadlistMappingJobsReverse];
const checkdownloadcancelMappingJobForward = (
  value: Facade["download"]["cancelMappingJob"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelMappingJob"] => value;
const checkdownloadcancelMappingJobReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelMappingJob"]
): Facade["download"]["cancelMappingJob"] => value;
void [checkdownloadcancelMappingJobForward, checkdownloadcancelMappingJobReverse];
const checkdownloadinspectInstagramProfileForward = (
  value: Facade["download"]["inspectInstagramProfile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["inspectInstagramProfile"] =>
  value;
const checkdownloadinspectInstagramProfileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["inspectInstagramProfile"]
): Facade["download"]["inspectInstagramProfile"] => value;
void [checkdownloadinspectInstagramProfileForward, checkdownloadinspectInstagramProfileReverse];
const checkdownloadstartDownloadForward = (
  value: Facade["download"]["startDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startDownload"] => value;
const checkdownloadstartDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startDownload"]
): Facade["download"]["startDownload"] => value;
void [checkdownloadstartDownloadForward, checkdownloadstartDownloadReverse];
const checkdownloadcancelDownloadForward = (
  value: Facade["download"]["cancelDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelDownload"] => value;
const checkdownloadcancelDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelDownload"]
): Facade["download"]["cancelDownload"] => value;
void [checkdownloadcancelDownloadForward, checkdownloadcancelDownloadReverse];
const checkdownloadcancelAllDownloadsForward = (
  value: Facade["download"]["cancelAllDownloads"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelAllDownloads"] =>
  value;
const checkdownloadcancelAllDownloadsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["cancelAllDownloads"]
): Facade["download"]["cancelAllDownloads"] => value;
void [checkdownloadcancelAllDownloadsForward, checkdownloadcancelAllDownloadsReverse];
const checkdownloadpauseDownloadForward = (
  value: Facade["download"]["pauseDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["pauseDownload"] => value;
const checkdownloadpauseDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["pauseDownload"]
): Facade["download"]["pauseDownload"] => value;
void [checkdownloadpauseDownloadForward, checkdownloadpauseDownloadReverse];
const checkdownloadresumeDownloadForward = (
  value: Facade["download"]["resumeDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["resumeDownload"] => value;
const checkdownloadresumeDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["resumeDownload"]
): Facade["download"]["resumeDownload"] => value;
void [checkdownloadresumeDownloadForward, checkdownloadresumeDownloadReverse];
const checkdownloadretryDownloadForward = (
  value: Facade["download"]["retryDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["retryDownload"] => value;
const checkdownloadretryDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["retryDownload"]
): Facade["download"]["retryDownload"] => value;
void [checkdownloadretryDownloadForward, checkdownloadretryDownloadReverse];
const checkdownloadgetQueueStatusForward = (
  value: Facade["download"]["getQueueStatus"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["getQueueStatus"] => value;
const checkdownloadgetQueueStatusReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["getQueueStatus"]
): Facade["download"]["getQueueStatus"] => value;
void [checkdownloadgetQueueStatusForward, checkdownloadgetQueueStatusReverse];
const checkdownloadupdateDownloadInfoForward = (
  value: Facade["download"]["updateDownloadInfo"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["updateDownloadInfo"] =>
  value;
const checkdownloadupdateDownloadInfoReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["updateDownloadInfo"]
): Facade["download"]["updateDownloadInfo"] => value;
void [checkdownloadupdateDownloadInfoForward, checkdownloadupdateDownloadInfoReverse];
const checkdownloadstartPlaylistDownloadForward = (
  value: Facade["download"]["startPlaylistDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startPlaylistDownload"] =>
  value;
const checkdownloadstartPlaylistDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startPlaylistDownload"]
): Facade["download"]["startPlaylistDownload"] => value;
void [checkdownloadstartPlaylistDownloadForward, checkdownloadstartPlaylistDownloadReverse];
const checkdownloadstartInstagramProfileDownloadForward = (
  value: Facade["download"]["startInstagramProfileDownload"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startInstagramProfileDownload"] =>
  value;
const checkdownloadstartInstagramProfileDownloadReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["download"]["startInstagramProfileDownload"]
): Facade["download"]["startInstagramProfileDownload"] => value;
void [checkdownloadstartInstagramProfileDownloadForward, checkdownloadstartInstagramProfileDownloadReverse];
const checkhistoryaddHistoryItemForward = (
  value: Facade["history"]["addHistoryItem"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["addHistoryItem"] => value;
const checkhistoryaddHistoryItemReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["addHistoryItem"]
): Facade["history"]["addHistoryItem"] => value;
void [checkhistoryaddHistoryItemForward, checkhistoryaddHistoryItemReverse];
const checkhistoryremoveHistoryItemForward = (
  value: Facade["history"]["removeHistoryItem"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["removeHistoryItem"] => value;
const checkhistoryremoveHistoryItemReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["removeHistoryItem"]
): Facade["history"]["removeHistoryItem"] => value;
void [checkhistoryremoveHistoryItemForward, checkhistoryremoveHistoryItemReverse];
const checkhistoryremoveHistoryItemsForward = (
  value: Facade["history"]["removeHistoryItems"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["removeHistoryItems"] => value;
const checkhistoryremoveHistoryItemsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["removeHistoryItems"]
): Facade["history"]["removeHistoryItems"] => value;
void [checkhistoryremoveHistoryItemsForward, checkhistoryremoveHistoryItemsReverse];
const checkhistoryremoveHistoryByPlaylistIdForward = (
  value: Facade["history"]["removeHistoryByPlaylistId"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["removeHistoryByPlaylistId"] =>
  value;
const checkhistoryremoveHistoryByPlaylistIdReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["removeHistoryByPlaylistId"]
): Facade["history"]["removeHistoryByPlaylistId"] => value;
void [checkhistoryremoveHistoryByPlaylistIdForward, checkhistoryremoveHistoryByPlaylistIdReverse];
const checkhistoryclearHistoryForward = (
  value: Facade["history"]["clearHistory"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["clearHistory"] => value;
const checkhistoryclearHistoryReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["clearHistory"]
): Facade["history"]["clearHistory"] => value;
void [checkhistoryclearHistoryForward, checkhistoryclearHistoryReverse];
const checkhistorygetHistoryCountForward = (
  value: Facade["history"]["getHistoryCount"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["getHistoryCount"] => value;
const checkhistorygetHistoryCountReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["history"]["getHistoryCount"]
): Facade["history"]["getHistoryCount"] => value;
void [checkhistorygetHistoryCountForward, checkhistorygetHistoryCountReverse];
const checkfsreadClipboardFilePathsForward = (
  value: Facade["fs"]["readClipboardFilePaths"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["readClipboardFilePaths"] => value;
const checkfsreadClipboardFilePathsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["readClipboardFilePaths"]
): Facade["fs"]["readClipboardFilePaths"] => value;
void [checkfsreadClipboardFilePathsForward, checkfsreadClipboardFilePathsReverse];
const checkfsselectDirectoryForward = (
  value: Facade["fs"]["selectDirectory"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["selectDirectory"] => value;
const checkfsselectDirectoryReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["selectDirectory"]
): Facade["fs"]["selectDirectory"] => value;
void [checkfsselectDirectoryForward, checkfsselectDirectoryReverse];
const checkfsselectFileForward = (
  value: Facade["fs"]["selectFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["selectFile"] => value;
const checkfsselectFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["selectFile"]
): Facade["fs"]["selectFile"] => value;
void [checkfsselectFileForward, checkfsselectFileReverse];
const checkfsselectMediaFilesForward = (
  value: Facade["fs"]["selectMediaFiles"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["selectMediaFiles"] => value;
const checkfsselectMediaFilesReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["selectMediaFiles"]
): Facade["fs"]["selectMediaFiles"] => value;
void [checkfsselectMediaFilesForward, checkfsselectMediaFilesReverse];
const checkfssaveTextFileForward = (
  value: Facade["fs"]["saveTextFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveTextFile"] => value;
const checkfssaveTextFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveTextFile"]
): Facade["fs"]["saveTextFile"] => value;
void [checkfssaveTextFileForward, checkfssaveTextFileReverse];
const checkfssaveMarkdownPdfForward = (
  value: Facade["fs"]["saveMarkdownPdf"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveMarkdownPdf"] => value;
const checkfssaveMarkdownPdfReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveMarkdownPdf"]
): Facade["fs"]["saveMarkdownPdf"] => value;
void [checkfssaveMarkdownPdfForward, checkfssaveMarkdownPdfReverse];
const checkfssaveBinaryFileForward = (
  value: Facade["fs"]["saveBinaryFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveBinaryFile"] => value;
const checkfssaveBinaryFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveBinaryFile"]
): Facade["fs"]["saveBinaryFile"] => value;
void [checkfssaveBinaryFileForward, checkfssaveBinaryFileReverse];
const checkfssaveSplitShareImageForward = (
  value: Facade["fs"]["saveSplitShareImage"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveSplitShareImage"] => value;
const checkfssaveSplitShareImageReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["saveSplitShareImage"]
): Facade["fs"]["saveSplitShareImage"] => value;
void [checkfssaveSplitShareImageForward, checkfssaveSplitShareImageReverse];
const checkfsshareFileForward = (
  value: Facade["fs"]["shareFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["shareFile"] => value;
const checkfsshareFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["shareFile"]
): Facade["fs"]["shareFile"] => value;
void [checkfsshareFileForward, checkfsshareFileReverse];
const checkfsvalidateCookiesFileForward = (
  value: Facade["fs"]["validateCookiesFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["validateCookiesFile"] => value;
const checkfsvalidateCookiesFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["validateCookiesFile"]
): Facade["fs"]["validateCookiesFile"] => value;
void [checkfsvalidateCookiesFileForward, checkfsvalidateCookiesFileReverse];
const checkfsgetDefaultDownloadPathForward = (
  value: Facade["fs"]["getDefaultDownloadPath"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["getDefaultDownloadPath"] => value;
const checkfsgetDefaultDownloadPathReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["getDefaultDownloadPath"]
): Facade["fs"]["getDefaultDownloadPath"] => value;
void [checkfsgetDefaultDownloadPathForward, checkfsgetDefaultDownloadPathReverse];
const checkfsopenFileLocationForward = (
  value: Facade["fs"]["openFileLocation"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openFileLocation"] => value;
const checkfsopenFileLocationReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openFileLocation"]
): Facade["fs"]["openFileLocation"] => value;
void [checkfsopenFileLocationForward, checkfsopenFileLocationReverse];
const checkfsopenFileForward = (
  value: Facade["fs"]["openFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openFile"] => value;
const checkfsopenFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openFile"]
): Facade["fs"]["openFile"] => value;
void [checkfsopenFileForward, checkfsopenFileReverse];
const checkfscopyFileToClipboardForward = (
  value: Facade["fs"]["copyFileToClipboard"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["copyFileToClipboard"] => value;
const checkfscopyFileToClipboardReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["copyFileToClipboard"]
): Facade["fs"]["copyFileToClipboard"] => value;
void [checkfscopyFileToClipboardForward, checkfscopyFileToClipboardReverse];
const checkfsopenMacFilesAndFoldersSettingsForward = (
  value: Facade["fs"]["openMacFilesAndFoldersSettings"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openMacFilesAndFoldersSettings"] =>
  value;
const checkfsopenMacFilesAndFoldersSettingsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openMacFilesAndFoldersSettings"]
): Facade["fs"]["openMacFilesAndFoldersSettings"] => value;
void [checkfsopenMacFilesAndFoldersSettingsForward, checkfsopenMacFilesAndFoldersSettingsReverse];
const checkfsshowDownloadCompletedNotificationForward = (
  value: Facade["fs"]["showDownloadCompletedNotification"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["showDownloadCompletedNotification"] =>
  value;
const checkfsshowDownloadCompletedNotificationReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["showDownloadCompletedNotification"]
): Facade["fs"]["showDownloadCompletedNotification"] => value;
void [checkfsshowDownloadCompletedNotificationForward, checkfsshowDownloadCompletedNotificationReverse];
const checkfsfileExistsForward = (
  value: Facade["fs"]["fileExists"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["fileExists"] => value;
const checkfsfileExistsReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["fileExists"]
): Facade["fs"]["fileExists"] => value;
void [checkfsfileExistsForward, checkfsfileExistsReverse];
const checkfsdeleteFileForward = (
  value: Facade["fs"]["deleteFile"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["deleteFile"] => value;
const checkfsdeleteFileReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["deleteFile"]
): Facade["fs"]["deleteFile"] => value;
void [checkfsdeleteFileForward, checkfsdeleteFileReverse];
const checkfsopenExternalForward = (
  value: Facade["fs"]["openExternal"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openExternal"] => value;
const checkfsopenExternalReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["fs"]["openExternal"]
): Facade["fs"]["openExternal"] => value;
void [checkfsopenExternalForward, checkfsopenExternalReverse];
const checkplayerattachForward = (
  value: Facade["player"]["attach"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["player"]["attach"] => value;
const checkplayerattachReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["player"]["attach"]
): Facade["player"]["attach"] => value;
void [checkplayerattachForward, checkplayerattachReverse];
const checkplayerdetachForward = (
  value: Facade["player"]["detach"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["player"]["detach"] => value;
const checkplayerdetachReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["player"]["detach"]
): Facade["player"]["detach"] => value;
void [checkplayerdetachForward, checkplayerdetachReverse];
const checkplayersyncIconMenuForward = (
  value: Facade["player"]["syncIconMenu"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["player"]["syncIconMenu"] => value;
const checkplayersyncIconMenuReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["player"]["syncIconMenu"]
): Facade["player"]["syncIconMenu"] => value;
void [checkplayersyncIconMenuForward, checkplayersyncIconMenuReverse];
const checkbrowserCookieslistInstalledBrowsersForward = (
  value: Facade["browserCookies"]["listInstalledBrowsers"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["listInstalledBrowsers"] =>
  value;
const checkbrowserCookieslistInstalledBrowsersReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["listInstalledBrowsers"]
): Facade["browserCookies"]["listInstalledBrowsers"] => value;
void [checkbrowserCookieslistInstalledBrowsersForward, checkbrowserCookieslistInstalledBrowsersReverse];
const checkbrowserCookiesgetExtensionConnectionForward = (
  value: Facade["browserCookies"]["getExtensionConnection"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["getExtensionConnection"] =>
  value;
const checkbrowserCookiesgetExtensionConnectionReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["getExtensionConnection"]
): Facade["browserCookies"]["getExtensionConnection"] => value;
void [checkbrowserCookiesgetExtensionConnectionForward, checkbrowserCookiesgetExtensionConnectionReverse];
const checkbrowserCookiessetExtensionSourceOrderForward = (
  value: Facade["browserCookies"]["setExtensionSourceOrder"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["setExtensionSourceOrder"] =>
  value;
const checkbrowserCookiessetExtensionSourceOrderReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["setExtensionSourceOrder"]
): Facade["browserCookies"]["setExtensionSourceOrder"] => value;
void [checkbrowserCookiessetExtensionSourceOrderForward, checkbrowserCookiessetExtensionSourceOrderReverse];
const checkbrowserCookiesremoveExtensionSourceForward = (
  value: Facade["browserCookies"]["removeExtensionSource"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["removeExtensionSource"] =>
  value;
const checkbrowserCookiesremoveExtensionSourceReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["removeExtensionSource"]
): Facade["browserCookies"]["removeExtensionSource"] => value;
void [checkbrowserCookiesremoveExtensionSourceForward, checkbrowserCookiesremoveExtensionSourceReverse];
const checkbrowserCookiesgetBrowserProfilePathForward = (
  value: Facade["browserCookies"]["getBrowserProfilePath"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["getBrowserProfilePath"] =>
  value;
const checkbrowserCookiesgetBrowserProfilePathReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["getBrowserProfilePath"]
): Facade["browserCookies"]["getBrowserProfilePath"] => value;
void [checkbrowserCookiesgetBrowserProfilePathForward, checkbrowserCookiesgetBrowserProfilePathReverse];
const checkbrowserCookiesvalidateBrowserProfilePathForward = (
  value: Facade["browserCookies"]["validateBrowserProfilePath"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["validateBrowserProfilePath"] =>
  value;
const checkbrowserCookiesvalidateBrowserProfilePathReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["validateBrowserProfilePath"]
): Facade["browserCookies"]["validateBrowserProfilePath"] => value;
void [checkbrowserCookiesvalidateBrowserProfilePathForward, checkbrowserCookiesvalidateBrowserProfilePathReverse];
const checkbrowserCookiesinspectCookieHealthForward = (
  value: Facade["browserCookies"]["inspectCookieHealth"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["inspectCookieHealth"] =>
  value;
const checkbrowserCookiesinspectCookieHealthReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["browserCookies"]["inspectCookieHealth"]
): Facade["browserCookies"]["inspectCookieHealth"] => value;
void [checkbrowserCookiesinspectCookieHealthForward, checkbrowserCookiesinspectCookieHealthReverse];
const checkthumbnailgetThumbnailPathForward = (
  value: Facade["thumbnail"]["getThumbnailPath"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["thumbnail"]["getThumbnailPath"] => value;
const checkthumbnailgetThumbnailPathReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["thumbnail"]["getThumbnailPath"]
): Facade["thumbnail"]["getThumbnailPath"] => value;
void [checkthumbnailgetThumbnailPathForward, checkthumbnailgetThumbnailPathReverse];
const checkthumbnailgetLocalPosterForward = (
  value: Facade["thumbnail"]["getLocalPoster"]
): import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["thumbnail"]["getLocalPoster"] => value;
const checkthumbnailgetLocalPosterReverse = (
  value: import("../src/shared/types/CapabilityIpc.model.js").LegacyCapabilityShape["thumbnail"]["getLocalPoster"]
): Facade["thumbnail"]["getLocalPoster"] => value;
void [checkthumbnailgetLocalPosterForward, checkthumbnailgetLocalPosterReverse];

for (const save of ["saveTextFile", "saveMarkdownPdf", "saveBinaryFile"] as const) {
  for (const pathResult of [
    null,
    Object.assign(PathResult.make({ path: "saved" }), { extra: { nested: [undefined, Number.NaN] } }),
  ]) {
    it.effect(`structural saved-path view retains wire identity and mutable path ${save}/${pathResult === null}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const p = yield* pair({ pathResult });
          const result = yield* fromPromise(() =>
            save === "saveTextFile"
              ? p.visible.fs.saveTextFile({ content: "body", defaultFileName: "text" })
              : save === "saveMarkdownPdf"
                ? p.visible.fs.saveMarkdownPdf({ markdown: "body", defaultFileName: "pdf" })
                : p.visible.fs.saveBinaryFile({ data: new ArrayBuffer(0), defaultFileName: "binary" })
          );
          assert.equal(result, p.receivedViews[0]);
          assert.deepEqual(result, pathResult);
          if (result !== null) {
            assert.deepEqual(Reflect.ownKeys(result), ["path", "extra"]);
            result.path = "changed";
            assert.equal(Reflect.get(result, "path"), "changed");
          }
        })
      )
    );
  }
}

it.effect("structural playlist views retain original entries, extras and mutable fields through JSON", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const entry = importedPlaylistEntry.make({
        id: "entry",
        title: "title",
        url: "https://example.org/video",
        index: 1,
      });
      Object.assign(entry, { extra: { retained: true }, thumbnail: undefined });
      const info = importedPlaylistInfo.make({ id: "playlist", title: "title", entryCount: 1, entries: [entry] });
      const batch = PlaylistDownloadResult.make({
        groupId: "group",
        playlistId: "playlist",
        playlistTitle: "title",
        type: "video",
        totalCount: 1,
        startIndex: 1,
        endIndex: 1,
        entries: [
          PlaylistDownloadEntry.make({
            downloadId: "download",
            entryId: "entry",
            index: 1,
            title: "title",
            url: "https://example.org/video",
          }),
        ],
      });
      const infoEntry = info.entries[0];
      assert.ok(infoEntry !== undefined);
      Object.assign(infoEntry, { extra: { retained: true } });
      Object.assign(info, { extra: "info" });
      Object.assign(batch, { extra: "batch" });
      const p = yield* pair({
        downloadsLayer: Layer.succeed(
          Downloads,
          Downloads.of({
            ...downloadsFault(new Error("unused")),
            getPlaylistInfo: Effect.fnUntraced(function* () {
              return yield* Effect.succeed(info);
            }),
            startPlaylistDownload: Effect.fnUntraced(function* () {
              return yield* Effect.succeed(batch);
            }),
          })
        ),
      });
      const actualInfo = yield* fromPromise(() => p.visible.download.getPlaylistInfo("https://example.org/list"));
      const actualBatch = yield* fromPromise(() =>
        p.visible.download.startPlaylistDownload({ url: "https://example.org/list", type: "video" })
      );
      assert.equal(actualInfo, p.receivedViews[0]);
      assert.equal(actualBatch, p.receivedViews[1]);
      assert.deepEqual([actualInfo], [info]);
      assert.deepEqual([actualBatch], [batch]);
      assert.deepEqual(Reflect.ownKeys(actualInfo), Reflect.ownKeys(info));
      assert.deepEqual(Reflect.ownKeys(actualBatch), Reflect.ownKeys(batch));
      const entries = actualInfo.entries;
      const first = actualInfo.entries[0];
      assert.ok(first !== undefined);
      first.title = "changed";
      first.thumbnail = "thumbnail";
      actualInfo.title = "changed playlist";
      actualInfo.entries.push({ id: "second", title: "second", url: "url", index: 2 });
      actualInfo.entries = [];
      assert.equal(entries.length, 2);
      assert.equal(first.title, "changed");
      assert.deepEqual(Reflect.get(first, "extra"), { retained: true });
      const batchFirst = actualBatch.entries[0];
      assert.ok(batchFirst !== undefined);
      batchFirst.title = "changed batch entry";
      actualBatch.entries = [];
      assert.equal(batchFirst.title, "changed batch entry");
    })
  )
);

for (const method of ["getExtensionConnection", "setExtensionSourceOrder", "removeExtensionSource"] as const) {
  it.effect(`structural extension view retains nested source identity and mutable arrays ${method}`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const connection = Object.assign(
          ExtensionConnection.make({
            connected: true,
            sites: [{ id: "site", label: "Site", expired: false }],
            sources: [
              ExtensionSource.make({
                id: "source",
                browser: "chrome",
                connected: true,
                sites: [{ id: "site", label: "Site", expired: false }],
              }),
            ],
          }),
          { extra: { retained: true } }
        );
        const p = yield* pair({ extensionConnection: connection });
        const result = yield* fromPromise(() =>
          method === "getExtensionConnection"
            ? p.visible.browserCookies.getExtensionConnection()
            : method === "setExtensionSourceOrder"
              ? p.visible.browserCookies.setExtensionSourceOrder(["source"])
              : p.visible.browserCookies.removeExtensionSource("other")
        );
        assert.equal(result, p.receivedViews[0]);
        assert.deepEqual([result], [connection]);
        assert.deepEqual(Reflect.ownKeys(result), Reflect.ownKeys(connection));
        const source = result.sources[0];
        assert.ok(source !== undefined);
        source.browser = "firefox";
        source.sites.push({ id: "second", label: "Second", expired: true });
        result.sources = [];
        result.sites.push({ id: "third", label: "Third", expired: false });
        assert.equal(source.browser, "firefox");
        assert.equal(source.sites.length, 2);
        assert.equal(result.sites.length, 2);
        assert.deepEqual(Reflect.get(result, "extra"), { retained: true });
      })
    )
  );
}

it.layer(NodeServices.layer)((it) => {
  const cases = [
    ...A.map([undefined, null, false, 0, Number.NaN, "", "raw", { codec: "unknown" }], (selectedFormat) => ({
      name: `selectedFormat ${String(selectedFormat)}`,
      options: { selectedFormat },
    })),
    { name: "description false", options: { selectedFormat: undefined, description: false } },
  ];
  for (const { name, options } of cases) {
    it.effect(`git-base active/history preserve weak persisted ${name}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const base = yield* makeProjectionObservationOracle();
          const row = Task.make({
            id: "row",
            kind: "video",
            parentId: null,
            input: { kind: "video", url: "https://example.org/video", options },
            priority: 0,
            groupKey: "fixture",
            status: "running",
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
          const active = yield* S.decodeUnknownEffect(S.toType(DownloadItem))(base.projectTaskForRenderer(row));
          const history = yield* S.decodeUnknownEffect(S.toType(DownloadHistoryItem))(
            base.projectTaskForRendererHistory({ ...row, status: "completed" })
          );
          assert.equal(active.selectedFormat, options.selectedFormat);
          assert.equal(history.selectedFormat, options.selectedFormat);
          assert.equal(active.description, Reflect.get(options, "description"));
          assert.equal(history.description, Reflect.get(options, "description"));
          const p = yield* pair({
            downloadsLayer: Layer.succeed(
              Downloads,
              Downloads.of({ ...downloadsFault(new Error("unused")), getActiveDownloads: Effect.succeed([active]) })
            ),
          });
          const h = yield* pair({
            historyLayer: Layer.succeed(
              History,
              History.of({
                getHistory: Effect.succeed([history]),
                getHistoryById: Effect.fnUntraced(function* () {
                  return yield* Effect.succeed(history);
                }),
                addHistoryItem: Effect.fnUntraced(function* () {
                  return yield* Effect.void;
                }),
                removeHistoryItem: Effect.fnUntraced(function* () {
                  return yield* Effect.succeed(false);
                }),
                removeHistoryItems: Effect.fnUntraced(function* () {
                  return yield* Effect.succeed(0);
                }),
                removeHistoryByPlaylistId: Effect.fnUntraced(function* () {
                  return yield* Effect.succeed(0);
                }),
                clearHistory: Effect.void,
                getHistoryCount: Effect.succeed({ active: 0, cancelled: 0, completed: 1, error: 0, total: 1 }),
                hasHistoryForUrl: Effect.fnUntraced(function* () {
                  return yield* Effect.succeed(false);
                }),
              })
            ),
          });
          const actualActive = yield* fromPromise(() => p.visible.download.getActiveDownloads());
          const actualHistory = yield* fromPromise(() => h.visible.history.getHistory());
          const actualDetail = yield* fromPromise(() => h.visible.history.getHistoryById("row"));
          assert.deepEqual(actualActive, [active]);
          assert.deepEqual(actualHistory, [history]);
          assert.deepEqual(actualDetail, history);
          assert.equal(actualActive, p.receivedViews[0]);
          assert.equal(actualHistory, h.receivedViews[0]);
          assert.equal(actualDetail, h.receivedViews[1]);
          assert.equal(
            S.is(LegacyDownloadItem)(active),
            options.selectedFormat === undefined && name !== "description false"
          );
          assert.equal(
            S.is(LegacyDownloadHistoryItem)(history),
            options.selectedFormat === undefined && name !== "description false"
          );
          const activeRow = actualActive[0];
          const historyRow = actualHistory[0];
          assert.ok(activeRow !== undefined && historyRow !== undefined && actualDetail !== undefined);
          activeRow.selectedFormat = { retained: true };
          historyRow.selectedFormat = false;
          actualDetail.selectedFormat = Number.NaN;
          activeRow.description = "edited";
          historyRow.description = "edited";
          actualDetail.description = "edited detail";
          actualActive.push(activeRow);
          actualHistory.push(historyRow);
          assert.deepEqual(actualActive[1]?.selectedFormat, { retained: true });
          assert.equal(actualHistory[1]?.selectedFormat, false);
          assert.ok(Number.isNaN(actualDetail.selectedFormat));
          assert.equal(actualDetail.description, "edited detail");
        })
      )
    );
  }
});

it.effect("mutable summary views preserve original JSON observations and every writable slot", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const cancellation = { failed: 2, cancelled: 3, extra: { retained: true } };
      const queue = { pending: 4, active: 5, extra: { retained: true } };
      const history = { total: 15, cancelled: 1, error: 2, completed: 3, active: 9, extra: { retained: true } };
      const p = yield* pair({
        historyCounts: history,
        downloadsLayer: Layer.succeed(
          Downloads,
          Downloads.of({
            ...downloadsFault(new Error("unused")),
            cancelAllDownloads: Effect.succeed(cancellation),
            getQueueStatus: Effect.succeed(queue),
          })
        ),
      });
      const cancelled = yield* fromPromise(() => p.visible.download.cancelAllDownloads());
      const status = yield* fromPromise(() => p.visible.download.getQueueStatus());
      const counts = yield* fromPromise(() => p.visible.history.getHistoryCount());
      for (const [index, actual, expected] of [
        [0, cancelled, cancellation],
        [1, status, queue],
        [2, counts, history],
      ] as const) {
        assert.equal(actual, p.receivedViews[index]);
        assert.deepEqual(actual, expected);
        assert.deepEqual(Reflect.ownKeys(actual), Reflect.ownKeys(expected));
        assert.deepEqual(Reflect.get(actual, "extra"), { retained: true });
      }
      cancelled.cancelled = 7;
      cancelled.failed = 8;
      status.active = 10;
      status.pending = 11;
      counts.active = 1;
      counts.completed = 2;
      counts.error = 3;
      counts.cancelled = 4;
      counts.total = 10;
      assert.deepEqual([cancelled.cancelled, cancelled.failed, status.active, status.pending], [7, 8, 10, 11]);
      assert.deepEqual(
        [counts.active, counts.completed, counts.error, counts.cancelled, counts.total],
        [1, 2, 3, 4, 10]
      );
    })
  )
);

for (const splitResult of [null, { count: 3, path: "split", extra: { retained: true } }]) {
  it.effect(`mutable split-image view preserves JSON identity and null ${splitResult === null}`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const p = yield* pair({ splitResult });
        const result = yield* fromPromise(() =>
          p.visible.fs.saveSplitShareImage({
            payload: {
              kind: "caption",
              tagline: "tag",
              quote: { before: "", quote: "q", after: "", startMs: 0, endMs: 1 },
            },
            defaultFileName: "split",
          })
        );
        assert.equal(result, p.receivedViews[0]);
        assert.deepEqual(result, splitResult);
        if (result !== null) {
          assert.deepEqual(Reflect.ownKeys(result), ["count", "path", "extra"]);
          result.path = "changed";
          result.count = 9;
          assert.deepEqual([result.path, result.count], ["changed", 9]);
          assert.deepEqual(Reflect.get(result, "extra"), { retained: true });
        }
      })
    )
  );
}

it.effect("mutable inspection view preserves nested JSON identity and replaceable envelope fields", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const source = {
        platform: "x",
        url: "https://x.com/i/web/status/123",
        kind: "post",
        category: "posts",
        owner: "owner",
        supportsThread: true,
        requiresAuth: false,
        categories: [],
      } satisfies Awaited<ReturnType<LegacyCapabilityShape["download"]["inspectSocialMedia"]>>["source"];
      const preview = { posts: 1, images: 2, videos: 3, limited: false, extra: { retained: true } };
      const inspection = { preview, source, extra: { retained: true } };
      const p = yield* pair({
        downloadsLayer: Layer.succeed(
          Downloads,
          Downloads.of({
            ...downloadsFault(new Error("unused")),
            inspectSocialMedia: Effect.fnUntraced(function* () {
              return inspection;
            }),
          })
        ),
      });
      const result = yield* fromPromise(() => p.visible.download.inspectSocialMedia(source.url));
      assert.equal(result, p.receivedViews[0]);
      assert.deepEqual([result], [inspection]);
      assert.deepEqual(Reflect.ownKeys(result), ["preview", "source", "extra"]);
      const received = p.receivedViews[0];
      assert.ok(S.is(S.Struct({ source: S.Unknown, preview: S.Unknown }))(received));
      assert.equal(result.source, received.source);
      assert.equal(result.preview, received.preview);
      const originalPreview = result.preview;
      const originalSource = result.source;
      originalPreview.posts = 4;
      originalSource.owner = "changed";
      result.preview = { posts: 0, images: 0, videos: 0, limited: true };
      result.source = { ...source, owner: "replacement" };
      assert.equal(originalPreview.posts, 4);
      assert.equal(originalSource.owner, "changed");
      assert.equal(result.source.owner, "replacement");
      assert.equal(result.preview.limited, true);
      assert.deepEqual(Reflect.get(originalPreview, "extra"), { retained: true });
    })
  )
);

// Focused native helper controls. Full recursive f28d553c transport parity stays
// a separate obligation; these tests execute all ten Downloads/History sites.
const traceCapabilityHelpers = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const spans: Tracer.Span[] = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const value = yield* effect.pipe(Effect.provideService(Tracer.Tracer, tracer));
  return {
    value,
    records: A.map(spans, (span) => ({
      name: span.name,
      parent: O.map(span.parent, (parent) => (parent._tag === "Span" ? parent.name : "external")),
      kind: span.kind,
      attributes: Array.from(span.attributes),
      links: A.map(span.links, (link) => ({
        span: link.span._tag === "Span" ? link.span.name : "external",
        attributes: link.attributes,
      })),
      status: span.status._tag === "Ended" ? span.status.exit._tag : span.status._tag,
    })),
  };
});

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const rejected of [false, true]) {
      it.effect(`capability helper tracing ${policy}/rejected=${rejected}`, () =>
        Effect.gen(function* () {
          const base = yield* makeCapabilityTraceOracle();
          const run = Effect.fnUntraced(function* (factories: {
            readonly downloads: typeof makeDownloadsHandlers;
            readonly history: typeof historyRpcLayer;
          }) {
            return yield* Effect.scoped(
              Effect.gen(function* () {
                const empty = downloadsFault(new Error("unused"));
                const p = yield* pair({
                  tracePolicy: policy,
                  downloadsFactory: factories.downloads,
                  historyFactory: factories.history,
                  downloadsLayer: Layer.succeed(Downloads, {
                    ...empty,
                    getActiveDownloads: Effect.succeed([]),
                    getQueueStatus: Effect.succeed({ pending: 0, active: 0 }),
                  }),
                });
                const h = yield* pair({
                  tracePolicy: policy,
                  historyFactory: factories.history,
                  historyLayer: Layer.succeed(History, {
                    getHistory: Effect.succeed([]),
                    getHistoryById: Effect.fnUntraced(function* () {
                      return yield* Effect.undefined;
                    }),
                    addHistoryItem: Effect.fnUntraced(function* () {
                      return yield* Effect.void;
                    }),
                    removeHistoryItem: Effect.fnUntraced(function* () {
                      return yield* Effect.succeed(false);
                    }),
                    removeHistoryItems: Effect.fnUntraced(function* () {
                      return yield* Effect.succeed(0);
                    }),
                    removeHistoryByPlaylistId: Effect.fnUntraced(function* () {
                      return yield* Effect.succeed(0);
                    }),
                    clearHistory: rejected
                      ? Effect.fail(carry("history.clearHistory", new Error("fixture")))
                      : Effect.void,
                    getHistoryCount: Effect.succeed({ active: 0, completed: 0, error: 0, cancelled: 0, total: 0 }),
                    hasHistoryForUrl: Effect.fnUntraced(function* () {
                      return yield* Effect.succeed(false);
                    }),
                  }),
                });
                const active = yield* fromPromise(() => p.visible.download.getActiveDownloads());
                const queue = yield* fromPromise(() => p.visible.download.getQueueStatus());
                const history = yield* fromPromise(() => h.visible.history.getHistory());
                const cleared = yield* Effect.exit(fromPromise(() => h.visible.history.clearHistory()));
                return { active, queue, history, cleared: cleared._tag };
              })
            );
          });
          const actual = yield* traceCapabilityHelpers(
            run({ downloads: makeDownloadsHandlers, history: historyRpcLayer })
          );
          assert.deepEqual(actual.value, {
            active: [],
            queue: { pending: 0, active: 0 },
            history: [],
            cleared: rejected ? "Failure" : "Success",
          });
          const sites = [
            "Downloads.run",
            "Downloads.complete",
            "Downloads.GetActiveDownloads",
            "DownloadsStreams.owner",
            "DownloadsStreams.bindOptional",
            "HistoryRpc.make",
            "HistoryRpc.GetHistory",
            "HistoryRpc.complete",
            "HistoryRpc.execute",
            "HistoryRpc.run",
          ];
          if (policy === "Foundation") {
            const expected = yield* traceCapabilityHelpers(run(base));
            assert.deepEqual(actual.value, expected.value);
            assert.deepEqual(actual.records, expected.records);
            for (const name of sites)
              assert.ok(
                A.some(actual.records, (record) => record.name === name),
                name
              );
          } else {
            for (const name of sites)
              assert.equal(
                A.some(actual.records, (record) => record.name === name),
                false,
                name
              );
          }
        })
      );
    }
  }
});
