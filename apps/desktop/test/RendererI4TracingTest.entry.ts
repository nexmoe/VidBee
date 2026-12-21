import { EventEmitter } from "node:events";
import { Task } from "@vidbee/task-queue/Task.model";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { DesktopApp } from "../src/main/App.service.js";
import { makeFoundationEvents } from "../src/main/FoundationEvents.service.js";
import { makeFoundationHandlers } from "../src/main/FoundationHandlers.layer.js";
import { ElectronRpcAdmission, makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcServer, ElectronRpcWire, makeServerProtocol } from "../src/main/ipc/ElectronRpcServer.layer.js";
import { makeOperations } from "../src/main/runtime/ApplicationOperations.layer.js";
import { ApplicationOperations } from "../src/main/runtime/ApplicationOperations.service.js";
import { DesktopSettings } from "../src/main/Settings.service.js";
import { DesktopWindow } from "../src/main/Window.service.js";
import {
  loadHistoryFromClients,
  loadHistoryFromDocument,
  loadLocalPoster,
  loadThumbnailPath,
  selectMediaFiles,
} from "../src/renderer/src/hooks/RendererDownload.program.js";
import { readExtensionConnection } from "../src/renderer/src/store/BrowserCookies.atoms.js";
import {
  acknowledgeCommand,
  acknowledgementFailure,
  exposeCompletion,
  startDownload,
} from "../src/renderer/src/store/Downloads.atoms.js";
import { hydrateHistory, readHistoryById, removeHistorySerial } from "../src/renderer/src/store/History.atoms.js";
import { fetchVideoInfo, makeMetadataSession } from "../src/renderer/src/store/Metadata.atoms.js";
import { failure } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { DocumentDelivery, makeDeliveryGate } from "../src/renderer/src/transport/DocumentDelivery.service.js";
import { Input, makeRetentionLedger, Output } from "../src/renderer/src/transport/ElectronRpc.model.js";
import {
  DesktopRpcClient,
  DesktopRpcConnection,
  makeClientProtocol,
} from "../src/renderer/src/transport/ElectronRpcClient.layer.js";
import { ObservedValue } from "../src/renderer/src/transport/RpcObservation.model.js";
import { BrowserCookiesRpcs } from "../src/shared/BrowserCookies.rpc.js";
import {
  AppIconMenuState,
  CountResult,
  DownloadOptions,
  MermaidImage,
  MermaidPayload,
  PathResult,
  PlayerAttachInput,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  SharePayload,
  ShareReady,
  Validation,
  VideoInfoCommandResult,
} from "../src/shared/Downloads.model.js";
import { DownloadsRpcs } from "../src/shared/Downloads.rpc.js";
import { FilesRpcs } from "../src/shared/Files.rpc.js";
import { HistoryRpcs } from "../src/shared/History.rpc.js";
import { PlayerRpcs } from "../src/shared/Player.rpc.js";
import { RendererTraceSelection } from "../src/shared/RendererTracePolicy.service.js";
import { SettingsRpcs } from "../src/shared/Settings.rpc.js";
import { ShareCaptureRpcs } from "../src/shared/ShareCapture.rpc.js";
import { ThumbnailRpcs } from "../src/shared/Thumbnail.rpc.js";
import { defaultSettings } from "../src/shared/types/index.js";
import { fromPromise } from "./LegacyRejectionTest.driver.js";
import type { CaptureDelivery } from "../src/main/ipc/CapabilityDelivery.service.js";
import type { Downloads } from "../src/main/lib/Downloads.service.js";
import type { DownloadDeeplinkPayload } from "../src/main/lib/DownloadsDeeplinkHost.service.js";
import type { DownloadsFacadeHost } from "../src/main/lib/DownloadsFacadeHost.service.js";
import type { Token } from "../src/renderer/src/transport/DocumentDelivery.model.js";

declare const __VIDBEE_TRACING_BASE__: boolean;

const reference = (span: Tracer.AnySpan) => ({
  tag: span._tag,
  name: span._tag === "Span" ? span.name : undefined,
  kind: span._tag === "Span" ? span.kind : undefined,
  traceId: span.traceId,
  spanId: span.spanId,
  sampled: span.sampled,
});

const stackFrames = (value: unknown): ReadonlyArray<string> => {
  const frames: string[] = [];
  let current = value;
  while (typeof current === "object" && current !== null && "name" in current && typeof current.name === "string") {
    frames.push(current.name);
    current = "parent" in current ? current.parent : undefined;
  }
  return frames;
};
const trace = Effect.fnUntraced(function* <A, E, R>(program: Effect.Effect<A, E, R>) {
  const spans: Tracer.NativeSpan[] = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      const id = (spans.length + 1).toString(16);
      span._spanId = Str.padStart(16, "0")(id);
      span._traceId = Option.getOrUndefined(options.parent)?.traceId ?? Str.padStart(32, "0")(id);
      spans.push(span);
      return span;
    },
  });
  const clock = yield* Clock.Clock;
  const value = yield* program.pipe(
    Effect.provideService(Tracer.Tracer, tracer),
    Effect.provideService(Clock.Clock, {
      ...clock,
      currentTimeNanosUnsafe: () => 0n,
      currentTimeNanos: Effect.succeed(0n),
    })
  );
  const records = A.map(spans, (span) => ({
    ...reference(span),
    parent: Option.map(span.parent, reference),
    attributes: Array.from(span.attributes),
    links: A.map(span.links, ({ span: linked, attributes }) => ({ span: reference(linked), attributes })),
    events: span.events,
    status:
      span.status._tag === "Ended"
        ? {
            ...span.status,
            exit: Exit.isFailure(span.status.exit)
              ? {
                  _tag: span.status.exit._tag,
                  reasons: A.map(span.status.exit.cause.reasons, (reason) => ({
                    tag: reason._tag,
                    // Stack suppliers close over bundle coordinates and cannot cross the fixture process.
                    annotations: Array.from(reason.annotations, ([key, value]) => [
                      key,
                      key === "effect/Cause/StackTrace" || key === "effect/Cause/InterruptorStackTrace"
                        ? stackFrames(value)
                        : value,
                    ]),
                    detail: Cause.isFailReason(reason)
                      ? reason.error
                      : Cause.isDieReason(reason)
                        ? reason.defect
                        : reason.fiberId,
                  })),
                }
              : span.status.exit._tag,
          }
        : span.status,
  }));
  return { value, records };
});

const token = { document: "test-document", client: "test-client", generation: 1, serial: 1, family: "downloads" };

const helperGroup = DownloadsRpcs.merge(HistoryRpcs, FilesRpcs, ThumbnailRpcs, BrowserCookiesRpcs);
const helperValues = {
  "History.GetHistory": [],
  "History.GetHistoryById": undefined,
  "Thumbnail.GetThumbnailPath": "/thumbnail",
  "Thumbnail.GetLocalPoster": "/poster",
  "Files.SelectMediaFiles": ["/selected"],
  "Downloads.StartDownload": false,
  "BrowserCookies.GetExtensionConnection": { connected: false, sites: [], sources: [] },
};

const helperRpc = Effect.fnUntraced(function* () {
  let deliver: (frame: unknown) => void = () => {};
  const requests: Array<{ readonly tag: string; readonly payload: unknown }> = [];
  const renderer = yield* makeClientProtocol().pipe(
    Effect.provideService(DesktopRpcConnection, {
      session: token.document,
      listen: (listener) =>
        Effect.sync(() => {
          deliver = listener;
        }),
      send: Effect.fnUntraced(function* (raw) {
        const frame = yield* S.decodeEffect(S.fromJsonString(Input))(raw).pipe(Effect.orDie);
        const request = frame.message;
        if (request._tag !== "Request") return;
        const rpc = helperGroup.requests.get(request.tag);
        if (rpc === undefined) return yield* Effect.die("unexpected helper request");
        requests.push({ tag: request.tag, payload: request.payload });
        const success = rpc.successSchema;
        const base = { session: frame.session, client: frame.client };
        const message = RpcSchema.isStreamSchema(success)
          ? {
              _tag: "Chunk" as const,
              requestId: request.id,
              values: [
                yield* S.encodeUnknownEffect(RpcSerialization.json.codecFor(success.success))({
                  _tag: "Registered",
                  token,
                  epoch: "epoch",
                }).pipe(Effect.orDie),
              ],
            }
          : {
              _tag: "Exit" as const,
              requestId: request.id,
              exit: yield* S.encodeUnknownEffect(RpcSerialization.json.codecFor(Rpc.exitSchema(rpc)))(
                Exit.succeed({
                  cuts: [],
                  exit: { _tag: "Success", value: Reflect.get(helperValues, request.tag) },
                })
              ).pipe(Effect.orDie),
            };
        const output = yield* S.encodeUnknownEffect(S.fromJsonString(Output))({ ...base, message }).pipe(Effect.orDie);
        deliver(output);
      }),
    })
  );
  const result = yield* Effect.gen(function* () {
    return {
      history: yield* loadHistoryFromDocument(),
      detail: yield* readHistoryById("item"),
      thumbnail: yield* loadThumbnailPath("https://example.test/thumbnail").pipe(
        Effect.result,
        Effect.map(Result.isSuccess)
      ),
      poster: yield* loadLocalPoster({ filePath: "/saved", directory: null }).pipe(
        Effect.result,
        Effect.map(Result.isSuccess)
      ),
      selected: yield* selectMediaFiles().pipe(Effect.result, Effect.map(Result.isSuccess)),
      started: yield* startDownload({
        id: "task",
        options: DownloadOptions.make({
          url: "https://example.test/video",
          type: "video",
        }),
      }),
      extension: yield* readExtensionConnection(),
    };
  }).pipe(
    Effect.provideService(DesktopRpcClient, renderer),
    Effect.provideService(DocumentDelivery, renderer.delivery)
  );
  return { result, requests };
});

const completion = { exit: { _tag: "Success", value: false }, cuts: [] } as const;

/**
 * Runs the real helper and atom programs with recorded reads, delivery and metadata inputs.
 *
 * **Example** (Select a tracing policy)
 * ```ts
 * import { helperTrace } from "./RendererI4TracingTest.entry.js"
 * export const report = helperTrace("Foundation")
 * ```
 * @category testing
 * @since 0.0.0
 */
export const helperTrace = (policy: typeof RendererTraceSelection.Service) =>
  trace(
    Effect.gen(function* () {
      const events: unknown[] = [];
      const reply = Effect.succeed(completion);
      const metadata = makeMetadataSession();
      const concluded = yield* acknowledgementFailure("rejected").pipe(Effect.fail, acknowledgeCommand, Effect.exit);
      const exposed = yield* exposeCompletion(completion);
      const serial = yield* removeHistorySerial([reply]);
      const hydrated = yield* hydrateHistory([reply, reply]);
      const history = yield* loadHistoryFromClients({
        apply: (cut) => {
          events.push(cut);
        },
        consume: (use) => use({ _tag: "Registered", token, epoch: "epoch" }),
        read: (registered) =>
          Effect.sync(() => {
            events.push(registered);
            return ["history"];
          }),
      });
      yield* fetchVideoInfo(metadata, "https://example.test", Effect.succeed({ info: null }), "missing");
      const wire = yield* Effect.scoped(helperRpc());
      return { failed: Exit.isFailure(concluded), exposed, serial, hydrated, history, events, wire };
    }).pipe(
      Effect.provideService(DocumentDelivery, makeDeliveryGate()),
      Effect.provideService(RendererTraceSelection, policy)
    )
  );

const session = "trace-document";
const account = "trace-account";
const requestTag = "App.GetVersion";

const version = Rpc.make(requestTag, { success: ObservedValue, error: S.String });
const watchTag = "Settings.WatchChanged";
const watch = Rpc.make(watchTag, { success: ObservedValue, error: S.String, stream: true });
const commandTag = "Thumbnail.GetThumbnailPath";
const command = Rpc.make(commandTag, { payload: { value: ObservedValue }, success: ObservedValue, error: S.String });
const group = RpcGroup.make(version, watch, command);

const settingsTraffic = Effect.fnUntraced(function* (
  side: "base" | "candidate",
  main: Effect.Success<ReturnType<typeof makeServerProtocol>>,
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  admission: ReturnType<typeof makeAdmission>
) {
  const events = makeFoundationEvents();
  const operations = yield* makeOperations({ reserve: () => true, release: () => {} });
  const settings = { ...defaultSettings, downloadPath: "/fixture/downloads" };
  const unused = Effect.die("Unexpected Foundation settings operation");
  const handlers = yield* Layer.build(
    makeFoundationHandlers({
      events,
      epoch: "fixture",
      settingsNative: () => {
        throw new Error("Unexpected native settings mutation");
      },
    }).pipe(
      Layer.provide(Layer.succeed(ElectronRpcServer, main)),
      Layer.provide(Layer.succeed(ElectronRpcAdmission, admission)),
      Layer.provide(Layer.succeed(ApplicationOperations, operations)),
      Layer.provide(
        Layer.succeed(DesktopSettings, {
          forCall: (call) => ({
            freshLocale: unused,
            get: () => unused,
            getAll: unused,
            getTyped: (key) => Effect.sync(() => call.use(() => settings[key])),
            initialize: unused,
            markWhatsNewSeen: unused,
            reset: unused,
            resetPreservingAgentPermission: unused,
            set: () => unused,
            setAll: () => unused,
            setTyped: () => unused,
            shouldPromptWhatsNew: unused,
            view: Effect.sync(() => call.use(() => settings)),
          }),
        })
      ),
      Layer.provide(
        Layer.succeed(DesktopApp, {
          forCall: () => {
            throw new Error("Unexpected application call");
          },
        })
      ),
      Layer.provide(
        Layer.succeed(DesktopWindow, {
          forCall: () => {
            throw new Error("Unexpected window call");
          },
        })
      )
    )
  );
  yield* Effect.forkScoped(
    RpcServer.make(SettingsRpcs, {
      disableFatalDefects: true,
      disableTracing: side === "candidate",
      onRequest: side === "base" ? main.onRequest : main.traceRequest,
    }).pipe(Effect.provideContext(handlers), Effect.provideService(RpcServer.Protocol, main.protocol))
  );
  const registered = Deferred.makeUnsafe<Token>();
  const changed = Deferred.makeUnsafe<number>();
  let serial = 0;
  const client = yield* renderer.makeClient(SettingsRpcs, { generateRequestId: () => RpcMessage.RequestId(++serial) });
  const watch = yield* Effect.forkScoped(
    renderer.consume(client["Settings.WatchChanged"](), (event) =>
      (event._tag === "Registered"
        ? Deferred.succeed(registered, event.token)
        : Deferred.succeed(changed, event.sequence)
      ).pipe(Effect.asVoid)
    )
  );
  const token = yield* Deferred.await(registered);
  const get = yield* client["Settings.Get"]({ key: "downloadPath", settings: token });
  yield* Effect.sync(() => events.settings.publish(session, undefined));
  const sequence = yield* Deferred.await(changed);
  const all = yield* client["Settings.GetAll"]({ settings: token });
  yield* Fiber.interrupt(watch);
  for (let turns = 0; turns < 32 && events.settings.size() > 0; turns++) yield* Effect.yieldNow;
  return { get, all, token, sequence, listeners: events.settings.size() };
});

const requireRpc = <R extends Rpc.Any, Tag extends R["_tag"]>(group: RpcGroup.RpcGroup<R>, tag: Tag) => {
  const rpc = group.requests.get(tag);
  const matches = (entry: R): entry is Extract<R, { readonly _tag: Tag }> => entry._tag === tag;
  if (rpc === undefined || !matches(rpc)) throw new Error(`Missing tracing declaration: ${tag}`);
  return rpc;
};
const downloadTag = "Downloads.Watch";
const deeplinkTag = "Downloads.WatchDeeplink";
const iconTag = "Player.WatchIconMenu";
const cardTag = "ShareCapture.Watch";
const mermaidTag = "ShareCapture.WatchMermaid";
const streamRpcs = RpcGroup.make(
  requireRpc(DownloadsRpcs, downloadTag),
  requireRpc(DownloadsRpcs, deeplinkTag),
  requireRpc(PlayerRpcs, iconTag),
  requireRpc(ShareCaptureRpcs, cardTag),
  requireRpc(ShareCaptureRpcs, mermaidTag)
);
const historyRpcs = HistoryRpcs.omit("History.AddHistoryItem", "History.ClearHistory", "History.GetHistoryCount");

const streamNarrative = [
  { tag: downloadTag, channel: "download:completed", value: ["download-id"] },
  { tag: deeplinkTag, channel: "download:deeplink", value: ["https://example.org/clip", "single"] },
  { tag: iconTag, channel: "playback:icon-menu", value: ["next"] },
  {
    tag: cardTag,
    channel: "share-capture:render",
    value: [{ requestId: 11, payload: { kind: "prompt", markdown: "card", promptTitle: "title", tagline: "tag" } }],
  },
  {
    tag: mermaidTag,
    channel: "share-capture:mermaid",
    value: [
      { requestId: 12, payload: MermaidPayload.make({ source: "graph TD; A-->B", format: "svg", theme: "light" }) },
    ],
  },
] as const;

const legacyStreamTraffic = Effect.fnUntraced(function* () {
  const native = new EventEmitter();
  const electron = { ipcRenderer: { invoke: () => Promise.reject(new Error("Unexpected legacy invoke")) } };
  const api = {
    on: (channel: string, callback: (...args: ReadonlyArray<unknown>) => void) => {
      const subscription = (_event: unknown, ...args: ReadonlyArray<unknown>) => callback(...args);
      native.on(channel, subscription);
      return subscription;
    },
    removeListener: (channel: string, subscription: (...args: ReadonlyArray<unknown>) => void) =>
      native.removeListener(channel, subscription),
  };
  Object.defineProperty(globalThis, "window", { value: { electron, api }, configurable: true });
  const legacyIpcModule = "../src/renderer/src/lib/ipc.js";
  const loaded: unknown = yield* fromPromise(() => import(legacyIpcModule));
  if (typeof loaded !== "object" || loaded === null || !("ipcEvents" in loaded)) {
    return yield* Effect.die("Historical event facade did not load");
  }
  const { ipcEvents } = loaded;
  if (
    typeof ipcEvents !== "object" ||
    ipcEvents === null ||
    !("on" in ipcEvents) ||
    typeof ipcEvents.on !== "function" ||
    !("removeListener" in ipcEvents) ||
    typeof ipcEvents.removeListener !== "function"
  )
    return yield* Effect.die("Historical event facade exports are missing");
  const observed: Array<unknown> = [];
  for (const event of streamNarrative) {
    const first = ipcEvents.on(event.channel, (...args: ReadonlyArray<unknown>) =>
      observed.push([event.tag, "first", args])
    );
    native.emit(event.channel, {}, ...event.value);
    ipcEvents.removeListener(event.channel, first);
    const second = ipcEvents.on(event.channel, (...args: ReadonlyArray<unknown>) =>
      observed.push([event.tag, "replacement", args])
    );
    native.emit(event.channel, {}, ...event.value);
    ipcEvents.removeListener(event.channel, second);
    native.emit(event.channel, {}, ...event.value);
  }
  return observed;
});

const thumbnailCalls = [
  { tag: "Thumbnail.GetThumbnailPath", channel: "thumbnail.getThumbnailPath", argument: "https://example.test/image" },
  {
    tag: "Thumbnail.GetLocalPoster",
    channel: "thumbnail.getLocalPoster",
    argument: { filePath: "/fixture/video.mp4", directory: null },
  },
] as const;
type ThumbnailCall = (typeof thumbnailCalls)[number];
const historyCalls = [
  { tag: "History.GetHistory", channel: "history.getHistory", arguments: [] },
  { tag: "History.GetHistoryById", channel: "history.getHistoryById", arguments: ["test-id"] },
  { tag: "History.RemoveHistoryItem", channel: "history.removeHistoryItem", arguments: ["test-id"] },
  { tag: "History.RemoveHistoryItems", channel: "history.removeHistoryItems", arguments: [["test-id", "another-id"]] },
  {
    tag: "History.RemoveHistoryByPlaylistId",
    channel: "history.removeHistoryByPlaylistId",
    arguments: ["test-playlist"],
  },
] as const;
type HistoryCall = (typeof historyCalls)[number];

const exerciseUnaryCalls = <Call extends { readonly tag: string }>(
  cases: ReadonlyArray<Call>,
  prepare: (call: Call) => void = () => {}
) => {
  const calls: unknown[] = [];
  let rejected = false;
  const owner = <Value>(tag: Call["tag"], argument: unknown, value: Value): Value => {
    calls.push({ tag, argument, rejected });
    if (rejected) throw `${tag} owner rejected`;
    return value;
  };
  return {
    owner,
    run: Effect.fnUntraced(function* <E, R>(invoke: (call: Call) => Effect.Effect<unknown, E, R>) {
      const outcomes: unknown[] = [];
      for (const call of cases) {
        prepare(call);
        rejected = false;
        outcomes.push([call.tag, yield* invoke(call)]);
        rejected = true;
        outcomes.push([call.tag, yield* invoke(call)]);
      }
      return { calls, outcomes };
    }),
  };
};

const setUpLegacyIpc = Effect.fnUntraced(function* (ports: Readonly<Record<string, unknown>>) {
  type NativeHandler = (event: { readonly sender: object }, ...args: ReadonlyArray<unknown>) => Promise<unknown>;
  const registered: Record<string, NativeHandler> = {};
  const invokeNative = (channel: string, ...args: ReadonlyArray<unknown>) => {
    const handler = registered[channel];
    if (handler === undefined) throw new Error(`Unexpected historical channel: ${channel}`);
    return handler({ sender: {} }, ...args);
  };
  Object.defineProperty(globalThis, "window", {
    value: { electron: { ipcRenderer: { invoke: invokeNative } } },
    configurable: true,
  });
  const legacyIpcModule = "../src/renderer/src/lib/ipc.js";
  const loaded: unknown = yield* fromPromise(() => import(legacyIpcModule));
  if (typeof loaded !== "object" || loaded === null || !("ipcServices" in loaded))
    return yield* Effect.die("Historical IPC facade did not load");
  const proxy = loaded.ipcServices;
  if (typeof proxy !== "object" || proxy === null) return yield* Effect.die("Historical IPC proxy did not load");
  const invoke = Effect.fnUntraced(function* (channel: string, args: ReadonlyArray<unknown>) {
    const [group, method] = Str.split(channel, ".");
    // The installed proxy resolves methods from property reads rather than own keys.
    const service: unknown = Reflect.get(proxy, group);
    if (typeof service !== "object" || service === null || method === undefined)
      return yield* Effect.die(`Historical group missing: ${channel}`);
    const call: unknown = Reflect.get(service, method);
    if (typeof call !== "function") return yield* Effect.die(`Historical method missing: ${channel}`);
    return yield* fromPromise(() =>
      Promise.resolve(call(...args)).then(
        (value) => ({ value }),
        (error: unknown) => ({ rejected: error })
      )
    );
  });
  Object.defineProperty(globalThis, "__vidbeeTracePorts", {
    value: {
      ...ports,
      handle: (channel: string, handler: NativeHandler) => {
        if (registered[channel] !== undefined) throw new Error(`Duplicate historical channel: ${channel}`);
        registered[channel] = handler;
      },
    },
    configurable: true,
  });
  return invoke;
});

const constructLegacyService = (module: unknown, name: string) => {
  if (typeof module !== "object" || module === null) throw new Error(`Historical module did not load: ${name}`);
  const service: unknown = Reflect.get(module, name);
  if (typeof service !== "function") throw new Error(`Historical service missing: ${name}`);
  Reflect.construct(service, []);
};

const thumbnailValue = (tag: ThumbnailCall["tag"]) => `/fixture/${tag}.png`;

const legacyThumbnailTraffic = Effect.fnUntraced(function* () {
  const fixture = exerciseUnaryCalls(thumbnailCalls);
  const invoke = yield* setUpLegacyIpc({
    thumbnail: (argument: unknown) =>
      fixture.owner("Thumbnail.GetThumbnailPath", argument, thumbnailValue("Thumbnail.GetThumbnailPath")),
    poster: (argument: unknown) =>
      fixture.owner("Thumbnail.GetLocalPoster", argument, thumbnailValue("Thumbnail.GetLocalPoster")),
  });
  const historicalThumbnailModule = "../src/main/ipc/services/thumbnail-service.ts";
  const historical: unknown = yield* fromPromise(() => import(historicalThumbnailModule));
  constructLegacyService(historical, "ThumbnailService");
  return yield* fixture.run((call) => invoke(call.channel, [call.argument]));
});

const historyValues = {
  "History.GetHistory": [],
  "History.GetHistoryById": undefined,
  "History.RemoveHistoryItem": true,
  "History.RemoveHistoryItems": 2,
  "History.RemoveHistoryByPlaylistId": 1,
} as const;

const legacyHistoryTraffic = Effect.fnUntraced(function* () {
  const fixture = exerciseUnaryCalls(historyCalls);
  const invoke = yield* setUpLegacyIpc({
    history: (method: string, ...args: ReadonlyArray<unknown>) => {
      const call = A.findFirst(historyCalls, ({ channel }) => channel === `history.${method}`);
      if (Option.isNone(call)) throw new Error(`Unexpected historical History owner: ${method}`);
      return fixture.owner(call.value.tag, args, historyValues[call.value.tag]);
    },
  });
  const historicalHistoryModule = "../src/main/ipc/services/history-service.ts";
  const historical: unknown = yield* fromPromise(() => import(historicalHistoryModule));
  constructLegacyService(historical, "HistoryService");
  return yield* fixture.run((call) => invoke(call.channel, call.arguments));
});

const videoUrl = "https://example.test/video";
const profileUrl = "https://www.tiktok.com/@fixture";
const subscriptionProfile = (profileUrl: string) => ({
  username: "fixture",
  profileUrl,
  state: "idle" as const,
  updatedAt: 0,
  pages: 0,
  items: [],
});
const socialItems = ["social-id"];
const socialProfile = {
  profileUrl,
  platform: "tiktok" as const,
  owner: "fixture",
  categories: {
    posts: {
      state: "complete" as const,
      items: [
        {
          id: "social-id",
          url: "https://www.tiktok.com/@fixture/video/123",
          author: "fixture",
          images: 0,
          videos: 1,
        },
      ],
    },
  },
  updatedAt: 0,
};
const downloadValues = {
  retryDownload: true,
  resolveUrl: videoUrl,
  fanslyProfileCommand: subscriptionProfile("https://fansly.com/fixture"),
  onlyFansProfileCommand: subscriptionProfile("https://onlyfans.com/fixture"),
  downloadFanslyProfile: { count: 1 },
  downloadOnlyFansProfile: { count: 2 },
  getPlaylistInfo: PlaylistInfo.make({ id: "fixture-playlist", title: "Playlist", entries: [], entryCount: 0 }),
  startPlaylistDownload: PlaylistDownloadResult.make({
    groupId: "playlist_group_17_i",
    playlistId: "fixture-playlist",
    playlistTitle: "Playlist",
    type: "video",
    totalCount: 0,
    startIndex: 0,
    endIndex: 0,
    entries: [],
  }),
  startDownload: false,
  inspectInstagramProfile: {
    inspectionId: "inspection",
    expiresAt: 1,
    complete: true,
    profile: { username: "fixture", profileUrl: "https://www.instagram.com/fixture/" },
    categories: [],
    totalSourceCount: 0,
    totalAssetCount: 0,
  },
  cancelInstagramProfileMapping: true,
  listMappingJobs: [],
  cancelMappingJob: true,
  startInstagramProfileDownload: {
    groupId: "fixture-group",
    username: "fixture",
    totalSourceCount: 0,
    totalAssetCount: 0,
    tasks: [],
  },
  listInstagramProfiles: [],
  listFanslyProfiles: [],
  listOnlyFansProfiles: [],
  listSocialProfiles: [],
  downloadSocialMedia: { groupId: "fixture-group", ids: ["fixture-id"] },
  inspectSocialMedia: {
    source: {
      platform: "tiktok" as const,
      url: profileUrl,
      kind: "profile" as const,
      category: "posts",
      owner: "fixture",
      supportsThread: false,
      requiresAuth: false,
      categories: [],
    },
    preview: { posts: 0, images: 0, videos: 0, limited: false },
  },
  downloadSocialProfileItems: CountResult.make({ count: 1 }),
  getSocialProfile: socialProfile,
  mapSocialProfile: socialProfile,
  openSocialProfileLogin: undefined,
  stopSocialProfile: socialProfile,
  cancelDownload: true,
  pauseDownload: false,
  resumeDownload: true,
  cancelAllDownloads: { cancelled: 0, failed: 0 },
  getActiveDownloads: [],
  getQueueStatus: { active: 2, pending: 3 },
  updateDownloadInfo: undefined,
  getVideoInfo: { title: "fixture", formats: [] },
  getVideoInfoWithCommand: VideoInfoCommandResult.make({ ytDlpCommand: "fixture metadata command" }),
};
const startOptions = DownloadOptions.make({ url: videoUrl, type: "video" });
const playlistOptions = PlaylistDownloadOptions.make({ url: videoUrl, type: "video" });
const fanslyInput = { url: "https://fansly.com/fixture", action: "get" as const, category: "media" as const };
const onlyFansInput = { ...fanslyInput, url: "https://onlyfans.com/fixture" };
const fanslyDownload = { url: fanslyInput.url, itemIds: ["19"] };
const onlyFansDownload = { url: onlyFansInput.url, itemIds: ["23"] };
const instagramUrl = "https://www.instagram.com/fixture/";
const instagramItems = { inspectionId: "inspection", categories: ["posts" as const] };
const socialRequest = { url: profileUrl };
const downloadUpdates = { title: "patched" };
const downloadId = "fixture-id";
const downloadArguments = {
  retryDownload: [downloadId],
  resolveUrl: [videoUrl],
  fanslyProfileCommand: [fanslyInput],
  onlyFansProfileCommand: [onlyFansInput],
  downloadFanslyProfile: [fanslyDownload],
  downloadOnlyFansProfile: [onlyFansDownload],
  getPlaylistInfo: [videoUrl],
  startPlaylistDownload: [playlistOptions],
  startDownload: [downloadId, startOptions],
  inspectInstagramProfile: [instagramUrl, undefined],
  cancelInstagramProfileMapping: [instagramUrl],
  listMappingJobs: [],
  cancelMappingJob: ["fixture-job"],
  startInstagramProfileDownload: [instagramItems],
  listInstagramProfiles: [],
  listFanslyProfiles: [],
  listOnlyFansProfiles: [],
  listSocialProfiles: [],
  downloadSocialMedia: [socialRequest],
  inspectSocialMedia: [profileUrl],
  downloadSocialProfileItems: [profileUrl, "posts", socialItems, undefined],
  getSocialProfile: [profileUrl],
  mapSocialProfile: [profileUrl, "posts"],
  openSocialProfileLogin: [profileUrl],
  stopSocialProfile: [profileUrl],
  cancelDownload: [downloadId],
  pauseDownload: [downloadId],
  resumeDownload: [downloadId],
  cancelAllDownloads: [],
  getActiveDownloads: [],
  getQueueStatus: [],
  updateDownloadInfo: [downloadId, downloadUpdates],
  getVideoInfo: [videoUrl],
  getVideoInfoWithCommand: [videoUrl],
} satisfies Record<keyof typeof downloadValues, ReadonlyArray<unknown>>;
// Owner-approved additions (PLAN.md amendments 2026-12-05): the historical
// engine predates the profile-mapping job queue, so only the candidate
// exercises these two procedures. The spec pins their candidate outcomes.
const amendedDownloadMethods: ReadonlyArray<string> = ["listMappingJobs", "cancelMappingJob"];
const downloadCalls = A.map(Record.keys(downloadArguments), (method) => ({
  method,
  tag: `Downloads.${Str.capitalize(method)}` as const,
  channel: `download.${method}`,
  args: downloadArguments[method],
}));
type DownloadMethod = keyof typeof downloadValues;

// Both engines see the same provider/queue observations. Each call has a single
// host failure point, including commands that would otherwise only return void.
const makeDownloadTracePorts = () => {
  let current: (typeof downloadCalls)[number] | undefined;
  const entered: Array<{ readonly method: string; readonly args: ReadonlyArray<unknown> }> = [];
  const observeEntry = (method: string, args: ReadonlyArray<unknown>) => {
    if (current?.method === method) entered.push({ method, args });
  };
  const exercised = __VIDBEE_TRACING_BASE__
    ? A.filter(downloadCalls, ({ method }) => !A.contains(amendedDownloadMethods, method))
    : downloadCalls;
  const fixture = exerciseUnaryCalls(exercised, (call) => {
    current = call;
  });
  const step = <Value>(method: DownloadMethod, value: Value): Value =>
    current?.method === method ? fixture.owner(current.tag, undefined, value) : value;
  const provider =
    <Method extends DownloadMethod>(method: Method) =>
    () =>
      step(method, downloadValues[method]);
  const asyncProvider =
    <Method extends DownloadMethod>(method: Method) =>
    () =>
      Promise.resolve().then(provider(method));
  const settings = { ...defaultSettings, downloadPath: "" };
  const task = Task.make({
    id: downloadId,
    kind: "video",
    parentId: null,
    input: { kind: "video", url: videoUrl, options: {} },
    priority: 0,
    groupKey: "fixture",
    status: "failed",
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
  const queue = {
    on: () => {},
    stats: () => step("getQueueStatus", { running: 2, queued: 3 }),
    list: () => {
      if (current?.method === "cancelAllDownloads") step("cancelAllDownloads", undefined);
      else step("getActiveDownloads", undefined);
      return { tasks: [], nextCursor: null };
    },
    get: () => {
      if (current?.method === "pauseDownload") return step("pauseDownload", undefined);
      if (current?.method === "resumeDownload") return step("resumeDownload", task);
      return step("cancelDownload", task);
    },
    cancel: () => Promise.resolve(),
    pause: () => Promise.resolve(),
    resume: () => Promise.resolve(),
    retryManual: () => Promise.resolve().then(() => step("retryDownload", undefined)),
    findDuplicateDownload: () => false,
  };
  const social = {
    get: provider("getSocialProfile"),
    list: provider("listSocialProfiles"),
    map: provider("mapSocialProfile"),
    stop: asyncProvider("stopSocialProfile"),
  };
  const fansly = {
    command: asyncProvider("fanslyProfileCommand"),
    list: provider("listFanslyProfiles"),
    enqueue: asyncProvider("downloadFanslyProfile"),
  };
  const onlyFans = {
    command: asyncProvider("onlyFansProfileCommand"),
    list: provider("listOnlyFansProfiles"),
    enqueue: asyncProvider("downloadOnlyFansProfile"),
  };
  const instagram = {
    inspect: asyncProvider("inspectInstagramProfile"),
    cancel: provider("cancelInstagramProfileMapping"),
    list: provider("listInstagramProfiles"),
  };
  const readSettings = () => step("startDownload", settings);
  const preview = asyncProvider("inspectSocialMedia");
  const enqueue = () =>
    Promise.resolve().then(() =>
      current?.method === "downloadSocialProfileItems"
        ? step("downloadSocialProfileItems", downloadValues.downloadSocialMedia)
        : provider("downloadSocialMedia")()
    );
  const playlist = () =>
    current?.method === "startPlaylistDownload"
      ? step("startPlaylistDownload", downloadValues.getPlaylistInfo)
      : provider("getPlaylistInfo")();
  const video = provider("getVideoInfo");
  const videoCommand = provider("getVideoInfoWithCommand");
  const runtimeSettings = { browserForCookies: "none" as const };
  const logger = {
    debug: () => {
      step("updateDownloadInfo", undefined);
    },
    warn: () => {},
    error: () => {},
  };
  const open = asyncProvider("openSocialProfileLogin");
  const resolveUrl = asyncProvider("resolveUrl");
  const enqueueInstagram = asyncProvider("startInstagramProfileDownload");
  const unused = () => {
    throw new Error("Unexpected Downloads trace host operation");
  };
  const noop = () => {};
  const asyncNoop = () => Promise.resolve();
  const host: Parameters<typeof DownloadsFacadeHost.of>[0] = {
    restoreActiveDownloads: noop,
    applyConcurrency: noop,
    queueStats: queue.stats,
    queueList: queue.list,
    projectActive: unused,
    debug: logger.debug,
    on: noop,
    off: noop,
    openSocialProfileLogin: open,
    getSocialProfile: social.get,
    listSocialProfiles: social.list,
    acquireSocialMapper: () => social.map,
    stopSocialProfile: social.stop,
    inspectSocialMedia: preview,
    acquireSocialEnqueue: () => enqueue,
    resolveUrl,
    acquireFanslyCommand: () => fansly.command,
    parseFanslyCommand: (input) => ({ ...input, category: input.category ?? "media" }),
    listFanslyProfiles: fansly.list,
    enqueueFanslyProfile: fansly.enqueue,
    acquireOnlyFansCommand: () => onlyFans.command,
    listOnlyFansProfiles: onlyFans.list,
    enqueueOnlyFansProfile: onlyFans.enqueue,
    listInstagramProfiles: instagram.list,
    cancelInstagramProfileMapping: instagram.cancel,
    listMappingJobs: provider("listMappingJobs"),
    cancelMappingJob: asyncProvider("cancelMappingJob"),
    acquireInstagramInspect: () => instagram.inspect,
    interactiveStartHost: () => ({
      restore: noop,
      build: () => {
        readSettings();
        return task.input;
      },
      identity: () => null,
      taskExists: (id) => queue.get() !== undefined && id === downloadId,
      duplicateExists: unused,
      pendingExists: unused,
      pendingIdentities: unused,
      queued: unused,
      register: unused,
      continue: unused,
    }),
    getPendingStart: () => undefined,
    deletePendingStart: unused,
    pendingStartIds: () => [],
    emitCancelled: unused,
    cancelTask: queue.cancel,
    pauseTask: queue.pause,
    resumeTask: queue.resume,
    error: logger.error,
    startQueue: asyncNoop,
    getTask: queue.get,
    addTask: unused,
    retryTask: queue.retryManual,
    parseSocialOptions: unused,
    readRuntimeSettings: () => runtimeSettings,
    readSettings,
    uuid: () => "fixed",
    now: () => 17,
    random: () => 0.5,
    joinPath: unused,
    mkdir: unused,
    warn: logger.warn,
    enqueueInstagramProfile: enqueueInstagram,
  };
  return {
    fixture,
    entered,
    observeEntry,
    host,
    open,
    social,
    fansly,
    onlyFans,
    instagram,
    preview,
    enqueue,
    readSettings,
    queue,
    logger,
    playlist,
    video,
    videoCommand,
    getRuntimeSettings: () => runtimeSettings,
    resolveUrl,
    enqueueInstagram,
  };
};

const legacyDownloadsTraffic = Effect.fnUntraced(function* () {
  const ports = makeDownloadTracePorts();
  const invoke = yield* setUpLegacyIpc({ downloadPorts: ports });
  const historicalDownloadsModule = "../src/main/ipc/services/download-service.ts";
  const historical: unknown = yield* fromPromise(() => import(historicalDownloadsModule));
  constructLegacyService(historical, "DownloadService");
  const report = yield* ports.fixture.run((call) => invoke(call.channel, call.args));
  return { ...report, entered: ports.entered };
});

const playerFile = PlayerAttachInput.make({ filePath: "/fixture/media.mp4" });
const playerMenu = AppIconMenuState.make({ canNext: true, canPrevious: false, canToggle: true, playing: false });
const profilePath = "/fixture/firefox/test.default-release";
const extensionSourceId = "source-2";
const extensionIds = [extensionSourceId, "source-1"];
const extensionConnection = { connected: false, sites: [], sources: [] };
const deviceCalls = [
  { tag: "Player.Attach", channel: "player.attach", args: [playerFile] },
  { tag: "Player.Detach", channel: "player.detach", args: [] },
  { tag: "Player.SyncIconMenu", channel: "player.syncIconMenu", args: [playerMenu] },
  { tag: "BrowserCookies.GetExtensionConnection", channel: "browserCookies.getExtensionConnection", args: [] },
  {
    tag: "BrowserCookies.SetExtensionSourceOrder",
    channel: "browserCookies.setExtensionSourceOrder",
    args: [extensionIds],
  },
  {
    tag: "BrowserCookies.RemoveExtensionSource",
    channel: "browserCookies.removeExtensionSource",
    args: [extensionSourceId],
  },
  { tag: "BrowserCookies.GetBrowserProfilePath", channel: "browserCookies.getBrowserProfilePath", args: ["firefox"] },
  {
    tag: "BrowserCookies.ValidateBrowserProfilePath",
    channel: "browserCookies.validateBrowserProfilePath",
    args: ["firefox", profilePath],
  },
] as const;
type DeviceTag = (typeof deviceCalls)[number]["tag"];

const legacyDeviceTraffic = Effect.fnUntraced(function* () {
  const fixture = exerciseUnaryCalls(deviceCalls);
  const invoke = yield* setUpLegacyIpc({
    player: (tag: DeviceTag, ...args: ReadonlyArray<unknown>) =>
      fixture.owner(tag, args, tag === "Player.Attach" ? { playablePath: playerFile.filePath } : undefined),
    cookies: (tag: DeviceTag, ...args: ReadonlyArray<unknown>) => fixture.owner(tag, args, extensionConnection),
    readProfiles: (target: string) =>
      fixture.owner("BrowserCookies.GetBrowserProfilePath", target, ["test.default-release"]),
    databaseExists: (target: string) => fixture.owner("BrowserCookies.ValidateBrowserProfilePath", target, true),
  });
  const historicalPlayerModule = "../src/main/ipc/services/player-service.ts";
  const historicalCookiesModule = "../src/main/ipc/services/browser-cookies-service.ts";
  const player: unknown = yield* fromPromise(() => import(historicalPlayerModule));
  const cookies: unknown = yield* fromPromise(() => import(historicalCookiesModule));
  constructLegacyService(player, "PlayerService");
  constructLegacyService(cookies, "BrowserCookiesService");
  return yield* fixture.run((call) => invoke(call.channel, call.args));
});

const fixtureFile = "/fixture/video.mp4";
const mediaFiles = [fixtureFile];
const textOptions = { content: "fixture text", defaultFileName: "transcript.txt" };
const pdfOptions = { markdown: "# Fixture", defaultFileName: "transcript.pdf" };
const pixels = new Uint8Array([1, 2, 3, 4]);
const binaryOptions = { data: pixels, defaultFileName: "capture.png" };
const shareOptions = { data: pixels, fileName: "capture.png" };
const splitOptions = {
  payload: SharePayload.make({ kind: "prompt", markdown: "fixture", promptTitle: "Fixture", tagline: "VidBee" }),
  defaultFileName: "capture.png",
};
const notification = { title: "Done", body: "Downloaded", filePaths: mediaFiles, downloadPath: "/fixture" };
const fileValues = {
  openMacFilesAndFoldersSettings: false,
  readClipboardFilePaths: mediaFiles,
  selectDirectory: "/fixture",
  fileExists: true,
  openFile: true,
  openFileLocation: true,
  copyFileToClipboard: true,
  deleteFile: true,
  saveTextFile: PathResult.make({ path: "/fixture/transcript.txt" }),
  selectFile: fixtureFile,
  validateCookiesFile: Validation.make({ valid: true }),
  saveMarkdownPdf: PathResult.make({ path: "/fixture/transcript.pdf" }),
  shareFile: false,
  saveSplitShareImage: { path: "/fixture/parts", count: 2 },
  saveBinaryFile: PathResult.make({ path: "/fixture/capture.png" }),
  showDownloadCompletedNotification: true,
  selectMediaFiles: mediaFiles,
};
type FileMethod = keyof typeof fileValues;
const fileArguments = {
  openMacFilesAndFoldersSettings: [],
  readClipboardFilePaths: [],
  selectDirectory: [],
  fileExists: [fixtureFile],
  openFile: [fixtureFile],
  openFileLocation: [fixtureFile],
  copyFileToClipboard: [fixtureFile],
  deleteFile: [fixtureFile, true],
  saveTextFile: [textOptions],
  selectFile: [],
  validateCookiesFile: [fixtureFile],
  saveMarkdownPdf: [pdfOptions],
  shareFile: [{ ...shareOptions, data: pixels.buffer }],
  saveSplitShareImage: [splitOptions],
  saveBinaryFile: [{ ...binaryOptions, data: pixels.buffer }],
  showDownloadCompletedNotification: [
    notification.title,
    notification.body,
    notification.filePaths,
    notification.downloadPath,
  ],
  selectMediaFiles: [],
} satisfies Record<FileMethod, ReadonlyArray<unknown>>;
const fileCalls = A.map(Record.keys(fileArguments), (method) => ({
  method,
  tag: `Files.${Str.capitalize(method)}` as const,
  channel: `fs.${method}`,
  args: fileArguments[method],
}));

const legacyFilesTraffic = Effect.fnUntraced(function* () {
  const fixture = exerciseUnaryCalls(fileCalls);
  const invoke = yield* setUpLegacyIpc({});
  const historicalFilesModule = "../src/main/ipc/legacy/Files.entry.ts";
  const historical: unknown = yield* fromPromise(() => import(historicalFilesModule));
  if (
    typeof historical !== "object" ||
    historical === null ||
    !("bindFiles" in historical) ||
    typeof historical.bindFiles !== "function"
  )
    return yield* Effect.die("Historical Files registrar did not load");
  // The native service is the injection seam on both sides. The historical
  // registrar and candidate adapter must still forward each method and argument.
  historical.bindFiles(
    Record.fromEntries(
      A.map(fileCalls, ({ method, tag }) => [
        method,
        (_context: unknown, ...args: ReadonlyArray<unknown>) => fixture.owner(tag, args, fileValues[method]),
      ])
    )
  );
  return yield* fixture.run((call) => invoke(call.channel, call.args));
});

const observeUnaryCompletion = Effect.fnUntraced(function* (reply: {
  readonly exit:
    | { readonly _tag: "Success"; readonly value: unknown }
    | { readonly _tag: "Failure"; readonly error: import("../src/shared/Downloads.model.js").DownloadsFailure };
}) {
  if (reply.exit._tag === "Success") return { value: reply.exit.value };
  const rejection = reply.exit.error.legacyRejection;
  if (rejection?._tag !== "Text") return yield* Effect.die(reply.exit.error);
  return { rejected: rejection.text };
});

const makeCandidateThumbnail = Effect.fnUntraced(function* (
  main: Effect.Success<ReturnType<typeof makeServerProtocol>>,
  operations: Effect.Success<ReturnType<typeof makeOperations>>,
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId
) {
  if (__VIDBEE_TRACING_BASE__) return yield* Effect.die("Selected Thumbnail needs the candidate handler graph");
  const { makeThumbnailHandlers } = yield* fromPromise(() => import("../src/main/ipc/ThumbnailRpc.layer.js"));
  const { layer } = yield* fromPromise(() => import("../src/main/lib/Thumbnail.layer.js"));
  const { ThumbnailCache } = yield* fromPromise(() => import("../src/main/lib/ThumbnailCache.service.js"));
  const { LocalPoster } = yield* fromPromise(() => import("../src/main/lib/LocalPoster.service.js"));
  const { ApplicationOperations, OperationCohortSelection } = yield* fromPromise(
    () => import("../src/main/runtime/ApplicationOperations.service.js")
  );
  const client = renderer
    .makeClient(ThumbnailRpcs, { generateRequestId: requestId })
    .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
  const fixture = exerciseUnaryCalls(thumbnailCalls);
  const handlers = yield* makeThumbnailHandlers.pipe(
    Layer.provide(
      layer.pipe(
        Layer.provide(
          Layer.succeed(ThumbnailCache, {
            pathFor: Effect.fnUntraced(function* (url) {
              return fixture.owner("Thumbnail.GetThumbnailPath", url, thumbnailValue("Thumbnail.GetThumbnailPath"));
            }),
          })
        ),
        Layer.provide(
          Layer.succeed(LocalPoster, {
            pathFor: Effect.fnUntraced(function* (request) {
              return fixture.owner("Thumbnail.GetLocalPoster", request, thumbnailValue("Thumbnail.GetLocalPoster"));
            }),
          })
        )
      )
    ),
    Layer.build,
    Effect.provideService(ElectronRpcServer, main),
    Effect.provideService(ApplicationOperations, operations),
    Effect.provideService(OperationCohortSelection, "transport")
  );
  const run = Effect.fnUntraced(function* () {
    const selected = yield* client;
    return yield* fixture.run(
      Effect.fnUntraced(function* (call) {
        const reply =
          call.tag === "Thumbnail.GetThumbnailPath"
            ? yield* selected[call.tag]({ url: call.argument })
            : yield* selected[call.tag]({ request: call.argument });
        return yield* observeUnaryCompletion(reply);
      })
    );
  });
  return { handlers, run };
});

const captureChannel = "share-capture:ready";
const captureDiagram = MermaidImage.make({ data: new Uint8Array([1, 3, 5]), width: 2, height: 1 });
const capturePayload = MermaidPayload.make({ source: "graph TD; A-->B", format: "png", theme: "light" });
const captureFailure = "fixture diagram rendering failed";
const requestShape = S.Struct({ requestId: S.Finite });

const makeReadyHost = Effect.fnUntraced(function* () {
  const captureWindowModule = "../src/main/lib/share-capture-window.ts";
  const loaded: unknown = yield* fromPromise(() => import(captureWindowModule));
  if (
    typeof loaded !== "object" ||
    loaded === null ||
    !("createShareCaptureHost" in loaded) ||
    typeof loaded.createShareCaptureHost !== "function"
  )
    return yield* Effect.die("Capture host module could not be loaded");
  const create = loaded.createShareCaptureHost;
  const requests = yield* Queue.unbounded<number>();
  const native = new EventEmitter();
  let sender: object | undefined;
  class FixtureWindow {
    private closed = false;
    readonly webContents = {
      isDestroyed: () => this.closed,
      setBackgroundThrottling: () => {},
      send: (channel: string, value: unknown) => {
        if (channel !== "share-capture:mermaid" || !S.is(requestShape)(value))
          throw new Error(`Unexpected hidden capture command: ${channel}`);
        Queue.offerUnsafe(requests, value.requestId);
      },
    };
    constructor() {
      sender = this.webContents;
    }
    loadURL() {
      Queue.offerUnsafe(requests, 0);
      return Promise.resolve();
    }
    isDestroyed() {
      return this.closed;
    }
    destroy() {
      this.closed = true;
    }
    on() {}
  }
  const host: unknown = create({ BrowserWindow: FixtureWindow, ipcMain: native, clipboard: {}, nativeImage: {} });
  if (
    typeof host !== "object" ||
    host === null ||
    !("exportMermaidDiagram" in host) ||
    typeof host.exportMermaidDiagram !== "function" ||
    !("destroyShareCaptureWindow" in host) ||
    typeof host.destroyShareCaptureWindow !== "function"
  )
    return yield* Effect.die("Invalid capture host");
  const exportDiagram = host.exportMermaidDiagram;
  const destroy = host.destroyShareCaptureWindow;
  const signal = yield* Effect.abortSignal;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      destroy();
    })
  );
  const script = Effect.fnUntraced(function* <E, R>(respond: (message: ShareReady) => Effect.Effect<void, E, R>) {
    const messages: ShareReady[] = [];
    const outcomes: unknown[] = [];
    for (const rejected of [false, true]) {
      const outcome = yield* Effect.forkScoped(
        fromPromise(() =>
          Promise.resolve(exportDiagram(capturePayload, signal)).then(
            (value) => ({ value }),
            (error: unknown) => ({ rejected: error instanceof Error ? error.message : error })
          )
        )
      );
      const load = yield* Queue.take(requests);
      if (load !== 0) return yield* Effect.die("Hidden capture did not report registration first");
      const loaded = ShareReady.make({ requestId: load, width: 0, height: 0 });
      messages.push(loaded);
      yield* respond(loaded);
      const requestId = yield* Queue.take(requests);
      if (requestId === 0) return yield* Effect.die("Hidden capture did not dispatch a diagram request");
      const message = rejected
        ? ShareReady.make({ requestId, width: 0, height: 0, error: captureFailure })
        : ShareReady.make({
            requestId,
            width: captureDiagram.width,
            height: captureDiagram.height,
            diagram: captureDiagram,
          });
      messages.push(message);
      yield* respond(message);
      const settled = yield* Fiber.join(outcome);
      outcomes.push(settled);
    }
    return { messages, outcomes };
  });
  const deliverLegacy = (message: ShareReady) => {
    if (!native.emit(captureChannel, { sender }, message)) throw new Error("No legacy listener for capture readiness");
  };
  const deliverRpc = (message: ShareReady) => {
    if (
      !("rpcDelivery" in host) ||
      typeof host.rpcDelivery !== "object" ||
      host.rpcDelivery === null ||
      !("ready" in host.rpcDelivery) ||
      typeof host.rpcDelivery.ready !== "function"
    )
      throw new Error("No candidate capture Ready owner");
    host.rpcDelivery.ready(sender, message);
  };
  return { script, deliverLegacy, deliverRpc };
});

const legacyReadyTraffic = Effect.fnUntraced(function* () {
  const fixture = yield* makeReadyHost();
  Object.defineProperty(globalThis, "window", {
    value: {
      electron: { ipcRenderer: { invoke: () => Promise.reject(new Error("Unexpected capture invoke")) } },
      api: {
        send: (channel: string, message: ShareReady) => {
          if (channel !== captureChannel) throw new Error(`Unexpected historical capture channel: ${channel}`);
          fixture.deliverLegacy(message);
        },
      },
    },
    configurable: true,
  });
  const legacyIpcModule = "../src/renderer/src/lib/ipc.js";
  const loaded: unknown = yield* fromPromise(() => import(legacyIpcModule));
  if (
    typeof loaded !== "object" ||
    loaded === null ||
    !("ipcEvents" in loaded) ||
    typeof loaded.ipcEvents !== "object" ||
    loaded.ipcEvents === null ||
    !("send" in loaded.ipcEvents) ||
    typeof loaded.ipcEvents.send !== "function"
  )
    return yield* Effect.die("Historical capture send facade did not load");
  const send = loaded.ipcEvents.send;
  return yield* fixture.script((message) =>
    Effect.sync(() => {
      send(captureChannel, message);
    })
  );
});

const makeCapabilityStreams = Effect.fnUntraced(function* (
  main: Effect.Success<ReturnType<typeof makeServerProtocol>>,
  operations: Effect.Success<ReturnType<typeof makeOperations>>,
  ready: CaptureDelivery["Service"]["ready"] = () => Effect.die("Unexpected Ready")
) {
  if (__VIDBEE_TRACING_BASE__) return yield* Effect.die("Expanded streams must use the candidate handler graph");
  const { makeDownloadsStreams } = yield* fromPromise(() => import("../src/main/DownloadsStreams.service.js"));
  const native = new EventEmitter();
  const addRaw: Downloads["Service"]["registerRaw"] = (event, receive) => {
    native.on(event, receive);
    return () => {
      native.removeListener(event, receive);
    };
  };
  const listener = <Value>(tag: string, receive: (value: Value) => void) => {
    native.on(tag, receive);
    return () => {
      native.removeListener(tag, receive);
    };
  };
  const streams = makeDownloadsStreams({
    server: main,
    epoch: "trace-epoch",
    coalesce: () => ({ push() {}, flush() {}, clear() {}, dispose() {} }),
  });
  const { makePlayerHandlers } = yield* fromPromise(() => import("../src/main/ipc/PlayerRpc.layer.js"));
  const { makeShareCaptureHandlers } = yield* fromPromise(() => import("../src/main/ipc/ShareCaptureRpc.layer.js"));
  const { CaptureDelivery, PlayerDelivery } = yield* fromPromise(
    () => import("../src/main/ipc/CapabilityDelivery.service.js")
  );
  const { Player } = yield* fromPromise(() => import("../src/main/lib/Player.service.js"));
  const { ApplicationOperations, OperationCohortSelection } = yield* fromPromise(
    () => import("../src/main/runtime/ApplicationOperations.service.js")
  );
  const downloads = yield* Layer.build(
    streamRpcs.toLayerHandler(downloadTag, (_, { headers }) => streams.watch(headers, addRaw))
  );
  const deeplinks = yield* Layer.build(
    streamRpcs.toLayerHandler(deeplinkTag, (_, { headers }) =>
      streams.watchDeeplink(headers, (receive: (value: DownloadDeeplinkPayload) => void) =>
        listener(deeplinkTag, receive)
      )
    )
  );
  const players = yield* Layer.build(makePlayerHandlers(streams)).pipe(
    Effect.provideService(ElectronRpcServer, main),
    Effect.provideService(ApplicationOperations, operations),
    Effect.provideService(OperationCohortSelection, "transport"),
    Effect.provideService(Player, {
      attach: Effect.fnUntraced(function* () {
        return yield* Effect.die("Unexpected attach");
      }),
      detach: Effect.die("Unexpected detach"),
      dispose: Effect.die("Unexpected dispose"),
      syncIconMenu: Effect.fnUntraced(function* () {
        return yield* Effect.die("Unexpected syncIconMenu");
      }),
    }),
    Effect.provideService(PlayerDelivery, { listen: (_document, receive) => listener(iconTag, receive) })
  );
  const captures = yield* Layer.build(makeShareCaptureHandlers(streams)).pipe(
    Effect.provideService(ElectronRpcServer, main),
    Effect.provideService(ApplicationOperations, operations),
    Effect.provideService(OperationCohortSelection, "transport"),
    Effect.provideService(CaptureDelivery, {
      listenCard: (_document, receive) => listener(cardTag, receive),
      listenMermaid: (_document, receive) => listener(mermaidTag, receive),
      ready,
    })
  );
  const handlers = Context.mergeAll(downloads, deeplinks, players, captures);
  const emitters = [
    () => native.emit("download-completed", ...streamNarrative[0].value),
    () => native.emit(deeplinkTag, { url: streamNarrative[1].value[0], type: streamNarrative[1].value[1] }),
    () => native.emit(iconTag, ...streamNarrative[2].value),
    () => native.emit(cardTag, ...streamNarrative[3].value),
  ];
  const emitMermaid = () => native.emit(mermaidTag, ...streamNarrative[4].value);
  const emit = (index: number) => {
    const publish = emitters[index] ?? emitMermaid;
    publish();
  };
  return {
    handlers,
    streams,
    emit,
    listeners: () => A.map(native.eventNames(), (name) => [name, native.listenerCount(name)]),
  };
});

const capabilityStreamTraffic = Effect.fnUntraced(function* (
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId,
  streams: Effect.Success<ReturnType<typeof makeCapabilityStreams>>
) {
  const makeClient = renderer
    .makeClient(streamRpcs, { generateRequestId: requestId })
    .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
  const primary = yield* makeClient;
  const deeplink = yield* makeClient;
  const observed: Array<unknown> = [];
  type Watch<Value, E> = Stream.Stream<
    { readonly _tag: "Registered" } | { readonly _tag: "Observation"; readonly value: Value },
    E
  >;
  const startWatch = Effect.fnUntraced(function* <Value, E>(
    stream: Watch<Value, E>,
    index: number,
    phase: string,
    project: (value: Value) => ReadonlyArray<unknown>
  ) {
    const registered = Deferred.makeUnsafe<void>();
    const delivered = Deferred.makeUnsafe<void>();
    const fiber = yield* Effect.forkScoped(
      renderer
        .consume(stream, (event) =>
          Effect.sync(() => {
            if (event._tag === "Registered") Deferred.doneUnsafe(registered, Exit.void);
            else {
              observed.push([streamNarrative[index]?.tag, phase, project(event.value)]);
              Deferred.doneUnsafe(delivered, Exit.void);
            }
          })
        )
        .pipe(
          Effect.onError((cause) =>
            Effect.sync(() => {
              const exit = cause.pipe(Cause.squash, Exit.die);
              Deferred.doneUnsafe(registered, exit);
              Deferred.doneUnsafe(delivered, exit);
            })
          )
        )
    );
    yield* Deferred.await(registered);
    return { fiber, delivered };
  });
  const watchPair = Effect.fnUntraced(function* <Value, E>(
    watch: () => Watch<Value, E>,
    index: number,
    project: (value: Value) => ReadonlyArray<unknown>
  ) {
    const first = yield* startWatch(watch(), index, "first", project);
    const source = streams.listeners();
    if (source.length === 0) return yield* Effect.die({ index, problem: "No source listener" });
    streams.emit(index);
    yield* Deferred.await(first.delivered);

    const replacement = yield* startWatch(watch(), index, "replacement", project);
    const replaced = yield* Fiber.await(first.fiber);
    if (Exit.isSuccess(replaced)) return yield* Effect.die({ index, problem: "Replacement left old stream live" });
    streams.emit(index);
    yield* Deferred.await(replacement.delivered);
    yield* Fiber.interrupt(replacement.fiber);
    for (let turns = 0; turns < 32 && streams.listeners().length > 0; turns++) yield* Effect.yieldNow;
    if (streams.listeners().length > 0) return yield* Effect.die({ index, listeners: streams.listeners() });
    streams.emit(index);
  });
  yield* watchPair(
    () => primary[downloadTag](),
    0,
    (value) => [value._tag === "Completed" ? value.id : value]
  );
  yield* watchPair(
    () => deeplink[deeplinkTag](),
    1,
    (value) => [value.url, value.type]
  );
  yield* watchPair(
    () => primary[iconTag](),
    2,
    (value) => [value]
  );
  yield* watchPair(
    () => primary[cardTag](),
    3,
    (value) => [value]
  );
  yield* watchPair(
    () => primary[mermaidTag](),
    4,
    (value) => [value]
  );
  return observed;
});

const makeCandidateHistory = Effect.fnUntraced(function* (
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId,
  subscriptions: Effect.Success<ReturnType<typeof makeCapabilityStreams>>,
  operations: Effect.Success<ReturnType<typeof makeOperations>>
) {
  if (__VIDBEE_TRACING_BASE__) return yield* Effect.die("Selected History needs the candidate handler graph");
  const { makeHistoryRpcHandlers } = yield* fromPromise(() => import("../src/main/ipc/HistoryRpc.layer.js"));
  const { History } = yield* fromPromise(() => import("../src/main/lib/History.service.js"));
  const { OperationCohortSelection } = yield* fromPromise(
    () => import("../src/main/runtime/ApplicationOperations.service.js")
  );
  const fixture = exerciseUnaryCalls(historyCalls);
  const owner = <Tag extends HistoryCall["tag"]>(tag: Tag, args: unknown) =>
    fixture.owner(tag, args, historyValues[tag]);
  const unused = Effect.die("Unexpected History owner operation");
  const get = Effect.fnUntraced(function* (headers: Readonly<Record<string, string>>) {
    const native = yield* subscriptions.streams.owner(headers);
    return yield* makeHistoryRpcHandlers({ subscriptions: native, operations, originAccount: session }).pipe(
      Effect.provideService(OperationCohortSelection, "transport"),
      Effect.provideService(History, {
        getHistory: Effect.sync(() => owner("History.GetHistory", [])),
        getHistoryById: Effect.fnUntraced(function* (id) {
          return owner("History.GetHistoryById", [id]);
        }),
        removeHistoryItem: Effect.fnUntraced(function* (id) {
          return owner("History.RemoveHistoryItem", [id]);
        }),
        removeHistoryItems: Effect.fnUntraced(function* (ids) {
          return owner("History.RemoveHistoryItems", [ids]);
        }),
        removeHistoryByPlaylistId: Effect.fnUntraced(function* (id) {
          return owner("History.RemoveHistoryByPlaylistId", [id]);
        }),
        addHistoryItem: () => unused,
        clearHistory: unused,
        getHistoryCount: unused,
        hasHistoryForUrl: () => unused,
      })
    );
  });
  const handlers = yield* Layer.build(
    historyRpcs.toLayer({
      "History.GetHistory": (payload, { headers }) =>
        Effect.flatMap(get(headers), (handlers) => handlers["History.GetHistory"](payload)),
      "History.GetHistoryById": (payload, { headers }) =>
        Effect.flatMap(get(headers), (handlers) => handlers["History.GetHistoryById"](payload)),
      "History.RemoveHistoryItem": (payload, { headers }) =>
        Effect.flatMap(get(headers), (handlers) => handlers["History.RemoveHistoryItem"](payload)),
      "History.RemoveHistoryItems": (payload, { headers }) =>
        Effect.flatMap(get(headers), (handlers) => handlers["History.RemoveHistoryItems"](payload)),
      "History.RemoveHistoryByPlaylistId": (payload, { headers }) =>
        Effect.flatMap(get(headers), (handlers) => handlers["History.RemoveHistoryByPlaylistId"](payload)),
    })
  );
  const run = Effect.fnUntraced(function* () {
    const client = yield* renderer
      .makeClient(streamRpcs.merge(historyRpcs), { generateRequestId: requestId })
      .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
    const registered = yield* Deferred.make<import("../src/renderer/src/transport/DocumentDelivery.model.js").Token>();
    const watch = yield* Effect.forkScoped(
      renderer.consume(client[downloadTag](), (event) =>
        event._tag === "Registered" ? Deferred.succeed(registered, event.token) : Effect.void
      )
    );
    const token = yield* Deferred.await(registered);
    const result = yield* fixture.run(
      Effect.fnUntraced(function* (call) {
        const reply =
          call.tag === "History.GetHistory"
            ? yield* client[call.tag]({ token })
            : call.tag === "History.GetHistoryById" || call.tag === "History.RemoveHistoryItem"
              ? yield* client[call.tag]({ id: call.arguments[0] })
              : call.tag === "History.RemoveHistoryItems"
                ? yield* client[call.tag]({ ids: call.arguments[0] })
                : yield* client[call.tag]({ playlistId: call.arguments[0] });
        return yield* observeUnaryCompletion(reply);
      })
    );
    yield* Fiber.interrupt(watch);
    return result;
  });
  return { handlers, run };
});

const makeCandidateDownloads = Effect.fnUntraced(function* (
  main: Effect.Success<ReturnType<typeof makeServerProtocol>>,
  operations: Effect.Success<ReturnType<typeof makeOperations>>,
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId,
  foundation: boolean
) {
  if (__VIDBEE_TRACING_BASE__) return yield* Effect.die("Selected Downloads needs the candidate handler graph");
  const { makeDownloadsHandlers } = yield* fromPromise(() => import("../src/main/ipc/DownloadsDelivery.layer.js"));
  const { DownloadsDeeplinkHost } = yield* fromPromise(
    () => import("../src/main/lib/DownloadsDeeplinkHost.service.js")
  );
  const { ApplicationOperations, OperationCohortSelection } = yield* fromPromise(
    () => import("../src/main/runtime/ApplicationOperations.service.js")
  );
  const { Downloads } = yield* fromPromise(() => import("../src/main/lib/Downloads.service.js"));
  const { layer: downloadsLayer } = yield* fromPromise(() => import("../src/main/lib/Downloads.layer.js"));
  const { DownloadsFacadeHost } = yield* fromPromise(() => import("../src/main/lib/DownloadsFacadeHost.service.js"));
  const { DesktopMetadata } = yield* fromPromise(() => import("../src/main/lib/DesktopMetadata.service.js"));
  const { LegacyOwnerRejection } = yield* fromPromise(() => import("../src/main/lib/LegacyOwnerRejection.model.js"));
  const { carry } = yield* fromPromise(() => import("../src/main/lib/MediaFiles.driver.js"));
  const ports = makeDownloadTracePorts();
  const attempt = <A>(operation: string, read: () => A) =>
    Effect.try({
      try: read,
      catch: (original) => LegacyOwnerRejection.make({ operation, original }),
    });
  const asFoundation = <A>(operation: string, read: () => A) =>
    Effect.try({
      try: read,
      catch: (original) => carry(operation, original),
    });
  const metadata: Parameters<typeof DesktopMetadata.of>[0] = {
    fetchVideoInfo: () => asFoundation("getVideoInfo", ports.video),
    fetchVideoInfoWithCommand: () => asFoundation("getVideoInfoWithCommand", ports.videoCommand),
    fetchPlaylistInfo: () => asFoundation("getPlaylistInfo", ports.playlist),
    fetchVideoInfoRaw: () => attempt("getVideoInfo", ports.video),
    fetchVideoInfoWithCommandRaw: () => attempt("getVideoInfoWithCommand", ports.videoCommand),
    fetchPlaylistInfoRaw: () => attempt("getPlaylistInfo", ports.playlist),
    hydrateDownloadMetadata: (options) => Effect.succeed(options),
  };
  // Application startup composes Downloads before a renderer can make a
  // request. Record the transport and the published service, from admission on.
  const ownerContext = yield* Layer.build(
    downloadsLayer.pipe(
      Layer.provide([Layer.succeed(DownloadsFacadeHost, ports.host), Layer.succeed(DesktopMetadata, metadata)])
    )
  ).pipe(Effect.provideService(Tracer.Tracer, Tracer.nativeTracer));
  // Observe the same positional calls as the historical decorator, while
  // letting the installed service execute the real operation.
  const owner = new Proxy(Context.get(ownerContext, Downloads), {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof property !== "string") return value;
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          if (property === "downloadSocialProfileItems") {
            const [input] = args;
            if (
              typeof input === "object" &&
              input !== null &&
              "url" in input &&
              "category" in input &&
              "ids" in input
            ) {
              ports.observeEntry(property, [
                input.url,
                input.category,
                input.ids,
                "destination" in input ? input.destination : undefined,
              ]);
            }
          } else {
            ports.observeEntry(property, args);
          }
          return Reflect.apply(value, target, args);
        };
      }
      ports.observeEntry(property, []);
      return value;
    },
  });
  const handlers = yield* Layer.build(
    makeDownloadsHandlers({
      epoch: "trace-epoch",
      coalesce: () => ({ push() {}, flush() {}, clear() {}, dispose() {} }),
    })
  ).pipe(
    Effect.provideService(Downloads, owner),
    Effect.provideService(DownloadsDeeplinkHost, { listen: () => () => {} }),
    Effect.provideService(ElectronRpcServer, main),
    Effect.provideService(ApplicationOperations, operations),
    Effect.provideService(OperationCohortSelection, "transport")
  );
  const run = Effect.fnUntraced(function* () {
    const client = yield* renderer
      .makeClient(DownloadsRpcs, { generateRequestId: requestId })
      .pipe(Effect.provideService(RendererTraceSelection, foundation ? "Foundation" : "LegacyCapability"));
    if (foundation) return yield* client["Downloads.CancelDownload"]({ id: downloadId });
    const registered = yield* Deferred.make<import("../src/renderer/src/transport/DocumentDelivery.model.js").Token>();
    const watch = yield* Effect.forkScoped(
      renderer.consume(client[downloadTag](), (event) =>
        event._tag === "Registered" ? Deferred.succeed(registered, event.token) : Effect.void
      )
    );
    const token = yield* Deferred.await(registered);
    const invoke = {
      retryDownload: () => client["Downloads.RetryDownload"]({ id: downloadId }),
      resolveUrl: () => client["Downloads.ResolveUrl"]({ url: videoUrl }),
      fanslyProfileCommand: () => client["Downloads.FanslyProfileCommand"]({ input: fanslyInput }),
      onlyFansProfileCommand: () => client["Downloads.OnlyFansProfileCommand"]({ input: onlyFansInput }),
      downloadFanslyProfile: () => client["Downloads.DownloadFanslyProfile"]({ input: fanslyDownload }),
      downloadOnlyFansProfile: () => client["Downloads.DownloadOnlyFansProfile"]({ input: onlyFansDownload }),
      getPlaylistInfo: () => client["Downloads.GetPlaylistInfo"]({ url: videoUrl }),
      startPlaylistDownload: () => client["Downloads.StartPlaylistDownload"]({ options: playlistOptions }),
      startDownload: () => client["Downloads.StartDownload"]({ id: downloadId, options: startOptions }),
      inspectInstagramProfile: () => client["Downloads.InspectInstagramProfile"]({ url: instagramUrl }),
      cancelInstagramProfileMapping: () => client["Downloads.CancelInstagramProfileMapping"]({ url: instagramUrl }),
      listMappingJobs: () => client["Downloads.ListMappingJobs"](),
      cancelMappingJob: () => client["Downloads.CancelMappingJob"]({ id: "fixture-job" }),
      startInstagramProfileDownload: () => client["Downloads.StartInstagramProfileDownload"]({ input: instagramItems }),
      listInstagramProfiles: () => client["Downloads.ListInstagramProfiles"](),
      listFanslyProfiles: () => client["Downloads.ListFanslyProfiles"](),
      listOnlyFansProfiles: () => client["Downloads.ListOnlyFansProfiles"](),
      listSocialProfiles: () => client["Downloads.ListSocialProfiles"](),
      downloadSocialMedia: () => client["Downloads.DownloadSocialMedia"]({ request: socialRequest }),
      inspectSocialMedia: () => client["Downloads.InspectSocialMedia"]({ url: profileUrl }),
      downloadSocialProfileItems: () =>
        client["Downloads.DownloadSocialProfileItems"]({
          url: profileUrl,
          category: "posts",
          ids: socialItems,
        }),
      getSocialProfile: () => client["Downloads.GetSocialProfile"]({ url: profileUrl }),
      mapSocialProfile: () => client["Downloads.MapSocialProfile"]({ url: profileUrl, category: "posts" }),
      openSocialProfileLogin: () => client["Downloads.OpenSocialProfileLogin"]({ url: profileUrl }),
      stopSocialProfile: () => client["Downloads.StopSocialProfile"]({ url: profileUrl }),
      cancelDownload: () => client["Downloads.CancelDownload"]({ id: downloadId }),
      pauseDownload: () => client["Downloads.PauseDownload"]({ id: downloadId }),
      resumeDownload: () => client["Downloads.ResumeDownload"]({ id: downloadId }),
      cancelAllDownloads: () => client["Downloads.CancelAllDownloads"](),
      getActiveDownloads: () => client["Downloads.GetActiveDownloads"]({ token }),
      getQueueStatus: () => client["Downloads.GetQueueStatus"](),
      updateDownloadInfo: () => client["Downloads.UpdateDownloadInfo"]({ id: downloadId, updates: downloadUpdates }),
      getVideoInfo: () => client["Downloads.GetVideoInfo"]({ url: videoUrl }),
      getVideoInfoWithCommand: () => client["Downloads.GetVideoInfoWithCommand"]({ url: videoUrl }),
    };
    const result = yield* ports.fixture.run(
      Effect.fnUntraced(function* ({ method }) {
        const reply = yield* invoke[method]();
        return yield* observeUnaryCompletion(reply);
      })
    );
    yield* Fiber.interrupt(watch);
    return { ...result, entered: ports.entered };
  });
  return { handlers, run };
});

const deviceRpcs = PlayerRpcs.merge(BrowserCookiesRpcs);

const makeCandidateDevices = Effect.fnUntraced(function* (
  main: Effect.Success<ReturnType<typeof makeServerProtocol>>,
  operations: Effect.Success<ReturnType<typeof makeOperations>>,
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId
) {
  if (__VIDBEE_TRACING_BASE__)
    return yield* Effect.die("Selected Player and BrowserCookies need the candidate handler graph");
  const { makeDownloadsStreams } = yield* fromPromise(() => import("../src/main/DownloadsStreams.service.js"));
  const { makePlayerHandlers } = yield* fromPromise(() => import("../src/main/ipc/PlayerRpc.layer.js"));
  const { makeBrowserCookiesHandlers } = yield* fromPromise(() => import("../src/main/ipc/BrowserCookiesRpc.layer.js"));
  const { browserCookiesOwnersLayer } = yield* fromPromise(() => import("../src/main/lib/BrowserCookies.layer.js"));
  const { PlayerDelivery } = yield* fromPromise(() => import("../src/main/ipc/CapabilityDelivery.service.js"));
  const { Player } = yield* fromPromise(() => import("../src/main/lib/Player.service.js"));
  const { ApplicationOperations, OperationCohortSelection } = yield* fromPromise(
    () => import("../src/main/runtime/ApplicationOperations.service.js")
  );
  const fixture = exerciseUnaryCalls(deviceCalls);
  const unused = Effect.die("Unexpected Player or BrowserCookies owner operation");
  const pathContext = yield* Layer.build(Path.layer);
  const paths = Context.get(pathContext, Path.Path);
  const streams = makeDownloadsStreams({
    server: main,
    epoch: "trace-epoch",
    coalesce: () => ({ push() {}, flush() {}, clear() {}, dispose() {} }),
  });
  const cookies = makeBrowserCookiesHandlers.pipe(
    Layer.provide(
      browserCookiesOwnersLayer({
        files: {
          home: "/fixture/home",
          platform: "linux",
          isDirectory: () => true,
          join: paths.join,
          exists: (target) => fixture.owner("BrowserCookies.ValidateBrowserProfilePath", target, true),
          includesSeparator: (target) => Str.includes("/")(target),
          isAbsolute: paths.isAbsolute,
          listDirectories: (target) =>
            fixture.owner("BrowserCookies.GetBrowserProfilePath", target, ["test.default-release"]),
          now: () => 0,
          openRead: () => "missing",
          readSample: () => undefined,
          readText: () => undefined,
        },
        connection: {
          connection: Effect.sync(() =>
            fixture.owner("BrowserCookies.GetExtensionConnection", [], extensionConnection)
          ),
          health: unused,
          setOrder: Effect.fnUntraced(function* (ids) {
            return fixture.owner("BrowserCookies.SetExtensionSourceOrder", [ids], extensionConnection);
          }),
          remove: Effect.fnUntraced(function* (id) {
            return fixture.owner("BrowserCookies.RemoveExtensionSource", [id], extensionConnection);
          }),
        },
      })
    )
  );
  const players = makePlayerHandlers(streams).pipe(
    Layer.provide(Layer.succeed(PlayerDelivery, { listen: () => () => {} })),
    Layer.provide(
      Layer.succeed(Player, {
        attach: Effect.fnUntraced(function* (input) {
          return fixture.owner("Player.Attach", [input], { playablePath: input.filePath });
        }),
        detach: Effect.sync(() => fixture.owner("Player.Detach", [], undefined)),
        dispose: unused,
        syncIconMenu: Effect.fnUntraced(function* (state) {
          return fixture.owner("Player.SyncIconMenu", [state], undefined);
        }),
      })
    )
  );
  const handlers = yield* Layer.build(Layer.merge(players, cookies)).pipe(
    Effect.provideService(ElectronRpcServer, main),
    Effect.provideService(ApplicationOperations, operations),
    Effect.provideService(OperationCohortSelection, "transport")
  );
  const run = Effect.fnUntraced(function* () {
    const client = yield* renderer
      .makeClient(deviceRpcs, { generateRequestId: requestId })
      .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
    const invoke = {
      "Player.Attach": () => client["Player.Attach"]({ input: playerFile }),
      "Player.Detach": () => client["Player.Detach"](),
      "Player.SyncIconMenu": () => client["Player.SyncIconMenu"]({ state: playerMenu }),
      "BrowserCookies.GetExtensionConnection": () => client["BrowserCookies.GetExtensionConnection"](),
      "BrowserCookies.SetExtensionSourceOrder": () =>
        client["BrowserCookies.SetExtensionSourceOrder"]({ sourceIds: extensionIds }),
      "BrowserCookies.RemoveExtensionSource": () =>
        client["BrowserCookies.RemoveExtensionSource"]({ sourceId: extensionSourceId }),
      "BrowserCookies.GetBrowserProfilePath": () =>
        client["BrowserCookies.GetBrowserProfilePath"]({ browser: "firefox" }),
      "BrowserCookies.ValidateBrowserProfilePath": () =>
        client["BrowserCookies.ValidateBrowserProfilePath"]({ browser: "firefox", profilePath }),
    };
    return yield* fixture.run(
      Effect.fnUntraced(function* ({ tag }) {
        const reply = yield* invoke[tag]();
        return yield* observeUnaryCompletion(reply);
      })
    );
  });
  return { handlers, run };
});

const makeCandidateFiles = Effect.fnUntraced(function* (
  main: Effect.Success<ReturnType<typeof makeServerProtocol>>,
  operations: Effect.Success<ReturnType<typeof makeOperations>>,
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId
) {
  if (__VIDBEE_TRACING_BASE__) return yield* Effect.die("Selected Files need the candidate handler graph");
  const { makeFilesHandlers } = yield* fromPromise(() => import("../src/main/ipc/FilesRpc.layer.js"));
  const { Files } = yield* fromPromise(() => import("../src/main/lib/Files.service.js"));
  const { ApplicationOperations, OperationCohortSelection } = yield* fromPromise(
    () => import("../src/main/runtime/ApplicationOperations.service.js")
  );
  const fixture = exerciseUnaryCalls(fileCalls);
  const owner = Effect.fnUntraced(function* <Method extends FileMethod>(
    method: Method,
    ...args: ReadonlyArray<unknown>
  ) {
    return fixture.owner(`Files.${Str.capitalize(method)}`, args, fileValues[method]);
  });
  const unused = Effect.die("Unexpected Files owner operation");
  const handlers = yield* Layer.build(makeFilesHandlers).pipe(
    Effect.provideService(Files, {
      openMacFilesAndFoldersSettings: owner("openMacFilesAndFoldersSettings"),
      readClipboardFilePaths: owner("readClipboardFilePaths"),
      selectDirectory: owner("selectDirectory"),
      fileExists: (path) => owner("fileExists", path),
      openFile: (path) => owner("openFile", path),
      openFileLocation: (path) => owner("openFileLocation", path),
      copyFileToClipboard: (path) => owner("copyFileToClipboard", path),
      deleteFile: (path, allowMissing) => owner("deleteFile", path, allowMissing),
      saveTextFile: (options) => owner("saveTextFile", options),
      selectFile: owner("selectFile"),
      validateCookiesFile: (path) => owner("validateCookiesFile", path),
      saveMarkdownPdf: (options) => owner("saveMarkdownPdf", options),
      shareFile: (options) => owner("shareFile", { ...options, data: options.data.slice().buffer }),
      saveSplitShareImage: (options) => owner("saveSplitShareImage", options),
      saveBinaryFile: (options) => owner("saveBinaryFile", { ...options, data: options.data.slice().buffer }),
      saveImageCopy: () => unused,
      showDownloadCompletedNotification: (input) =>
        owner("showDownloadCompletedNotification", input.title, input.body, input.filePaths, input.downloadPath),
      selectMediaFiles: owner("selectMediaFiles"),
      getDefaultDownloadPath: unused,
      openExternal: () => unused,
    }),
    Effect.provideService(ElectronRpcServer, main),
    Effect.provideService(ApplicationOperations, operations),
    Effect.provideService(OperationCohortSelection, "transport")
  );
  const run = Effect.fnUntraced(function* () {
    const client = yield* renderer
      .makeClient(FilesRpcs, { generateRequestId: requestId })
      .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
    const filePath = fixtureFile;
    const invoke = {
      openMacFilesAndFoldersSettings: () => client["Files.OpenMacFilesAndFoldersSettings"](),
      readClipboardFilePaths: () => client["Files.ReadClipboardFilePaths"](),
      selectDirectory: () => client["Files.SelectDirectory"](),
      fileExists: () => client["Files.FileExists"]({ filePath }),
      openFile: () => client["Files.OpenFile"]({ filePath }),
      openFileLocation: () => client["Files.OpenFileLocation"]({ filePath }),
      copyFileToClipboard: () => client["Files.CopyFileToClipboard"]({ filePath }),
      deleteFile: () => client["Files.DeleteFile"]({ filePath, allowMissing: true }),
      saveTextFile: () => client["Files.SaveTextFile"]({ options: textOptions }),
      selectFile: () => client["Files.SelectFile"](),
      validateCookiesFile: () => client["Files.ValidateCookiesFile"]({ filePath }),
      saveMarkdownPdf: () => client["Files.SaveMarkdownPdf"]({ options: pdfOptions }),
      shareFile: () => client["Files.ShareFile"]({ options: shareOptions }),
      saveSplitShareImage: () => client["Files.SaveSplitShareImage"]({ options: splitOptions }),
      saveBinaryFile: () => client["Files.SaveBinaryFile"]({ options: binaryOptions }),
      showDownloadCompletedNotification: () => client["Files.ShowDownloadCompletedNotification"](notification),
      selectMediaFiles: () => client["Files.SelectMediaFiles"](),
    };
    return yield* fixture.run(
      Effect.fnUntraced(function* ({ method }) {
        const reply = yield* invoke[method]();
        return yield* observeUnaryCompletion(reply);
      })
    );
  });
  return { handlers, run };
});

const candidateReadyTraffic = Effect.fnUntraced(function* (
  renderer: Effect.Success<ReturnType<typeof makeClientProtocol>>,
  requestId: () => RpcMessage.RequestId,
  fixture: Effect.Success<ReturnType<typeof makeReadyHost>>
) {
  const client = yield* renderer
    .makeClient(ShareCaptureRpcs, { generateRequestId: requestId })
    .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
  const cardRegistration = yield* Deferred.make<Token>();
  const diagramRegistration = yield* Deferred.make<Token>();
  const card = yield* Effect.forkScoped(
    renderer.consume(client[cardTag](), (event) =>
      event._tag === "Registered" ? Deferred.succeed(cardRegistration, event.token) : Effect.void
    )
  );
  const mermaid = yield* Effect.forkScoped(
    renderer.consume(client[mermaidTag](), (event) =>
      event._tag === "Registered" ? Deferred.succeed(diagramRegistration, event.token) : Effect.void
    )
  );
  const cardToken = yield* Deferred.await(cardRegistration);
  const diagramToken = yield* Deferred.await(diagramRegistration);
  const result = yield* fixture.script(
    Effect.fnUntraced(function* (message) {
      const reply = yield* client["ShareCapture.Ready"]({ message, tokens: [cardToken, diagramToken] });
      if (reply.exit._tag !== "Success" || reply.cuts.length !== 0)
        return yield* Effect.die({ problem: "Capture Ready did not acknowledge with empty cuts", reply });
    })
  );
  yield* Fiber.interrupt(card);
  yield* Fiber.interrupt(mermaid);
  return result;
});

const makeTransportScenario = Effect.fnUntraced(function* (
  side: "base" | "candidate",
  capability: boolean,
  ending:
    | "protocol-end"
    | "document-close"
    | "empty-document-close"
    | "foundation-settings"
    | "malformed"
    | "send-failure"
    | "owner-failure"
    | "late-response"
    | "selected-streams"
    | "selected-thumbnail"
    | "selected-history"
    | "selected-downloads"
    | "downloads-foundation-control"
    | "selected-devices"
    | "selected-files"
    | "selected-ready"
) {
  let receiveMain: (frame: unknown, session: string, account: string) => void = () => {};
  let receiveRenderer: (frame: unknown) => void = () => {};
  let depart: (session: string) => void = () => {};
  let selectedProtocolId: number | undefined;
  let emptyBeforeRetirement = false;
  const sendKinds: string[] = [];
  const receiveKinds: string[] = [];
  const emitted: Array<{ readonly client: number; readonly tag: string; readonly policy: string }> = [];
  const observed = { omitted: undefined, nan: Number.NaN, child: [null, { extra: false }] };
  const commands: unknown[] = [];
  const delivered = Deferred.makeUnsafe<void>();
  const requestSent = Deferred.makeUnsafe<void>();
  const physicallyClosed = Deferred.makeUnsafe<void>();
  const watchFinalized = Deferred.makeUnsafe<void>();
  const admission = makeAdmission();
  admission.connectNow(session, account);
  const main = yield* makeServerProtocol({
    isStream: (tag) => tag === watchTag || streamRpcs.requests.has(tag),
    tracePolicy: (tag) =>
      tag === commandTag ||
      streamRpcs.requests.has(tag) ||
      (ending === "selected-thumbnail" && ThumbnailRpcs.requests.has(tag)) ||
      (ending === "selected-history" && historyRpcs.requests.has(tag)) ||
      (ending === "selected-downloads" && DownloadsRpcs.requests.has(tag)) ||
      (ending === "selected-devices" && deviceRpcs.requests.has(tag)) ||
      (ending === "selected-files" && FilesRpcs.requests.has(tag)) ||
      (ending === "selected-ready" && tag === "ShareCapture.Ready")
        ? "LegacyCapability"
        : "Foundation",
    encodeFailure: () => Effect.succeed({ _tag: "Failure", cause: [] }),
  }).pipe(
    Effect.provideService(ElectronRpcAdmission, admission),
    Effect.provideService(ElectronRpcWire, {
      authorize: () => Effect.succeed(true),
      account: () => Effect.succeed(account),
      listen: (receive, close) =>
        Effect.sync(() => {
          receiveMain = receive;
          depart = close;
        }),
      send: Effect.fnUntraced(function* (_session, frame) {
        const output = yield* S.decodeEffect(S.fromJsonString(Output))(frame).pipe(Effect.orDie);
        sendKinds.push(output.message._tag);
        const policy = yield* Effect.serviceOption(RendererTraceSelection);
        emitted.push({
          client: output.client,
          tag: output.message._tag,
          policy: Option.getOrElse(policy, () => "Foundation"),
        });
        if (output.message._tag === "DocumentClosed") Deferred.doneUnsafe(physicallyClosed, Exit.void);
        if (ending === "send-failure" && output.client === 1 && output.message._tag === "Exit")
          return yield* failure("TransportClosed");
        receiveRenderer(frame);
      }),
    })
  );
  const rendererLedger = makeRetentionLedger();
  rendererLedger.connect(session, account);
  const retention = rendererLedger.document(session);
  if (retention === undefined) return yield* Effect.die("missing renderer retention");
  const renderer = yield* makeClientProtocol().pipe(
    Effect.provideService(DesktopRpcConnection, {
      retention,
      session,
      listen: (receive) =>
        Effect.sync(() => {
          receiveRenderer = receive;
        }),
      send: (frame) =>
        Effect.sync(() => {
          const input = S.decodeResult(S.fromJsonString(Input))(frame);
          if (Result.isFailure(input)) throw input.failure;
          receiveKinds.push(input.success.message._tag);
          receiveMain(frame, session, account);
          if (input.success.message._tag === "Request") Deferred.doneUnsafe(requestSent, Exit.void);
        }),
    })
  );
  if (ending === "foundation-settings") return yield* settingsTraffic(side, main, renderer, admission);
  const handlers = yield* Layer.build(
    group.toLayer({
      [requestTag]: () => Effect.succeed(observed),
      [watchTag]: () =>
        Stream.concat(Stream.succeed(observed), Stream.never).pipe(
          Stream.ensuring(Deferred.succeed(watchFinalized, undefined))
        ),
      [commandTag]: Effect.fnUntraced(function* ({ value }) {
        commands.push(value);
        if (ending === "owner-failure") return yield* Effect.fail("owner rejected");
        return value;
      }),
    })
  );
  let serial = 0;
  const requestId = () => RpcMessage.RequestId(++serial);
  const operations =
    ending === "selected-streams" ||
    ending === "selected-thumbnail" ||
    ending === "selected-history" ||
    ending === "selected-downloads" ||
    ending === "downloads-foundation-control" ||
    ending === "selected-devices" ||
    ending === "selected-files" ||
    ending === "selected-ready"
      ? yield* makeOperations({ reserve: () => true, release: () => {} })
      : undefined;
  // Start the shared Foundation request before any of the candidate-only layer
  // builds can allocate fibers. This also keeps the raw interruptor IDs comparable.
  const startUnary = Effect.fnUntraced(function* () {
    const client = yield* renderer.makeClient(group, { generateRequestId: requestId });
    const result = yield* Effect.forkScoped(client[requestTag]());
    yield* Deferred.await(requestSent);
    return { client, result };
  });
  const early =
    ending === "selected-downloads" ||
    ending === "downloads-foundation-control" ||
    ending === "selected-devices" ||
    ending === "selected-files" ||
    ending === "selected-ready"
      ? yield* startUnary()
      : undefined;
  const readyHost = side === "candidate" && ending === "selected-ready" ? yield* makeReadyHost() : undefined;
  const capabilities =
    side === "candidate" &&
    (ending === "selected-streams" || ending === "selected-history" || ending === "selected-ready") &&
    operations !== undefined
      ? yield* makeCapabilityStreams(
          main,
          operations,
          readyHost === undefined ? undefined : (_document, message) => Effect.sync(() => readyHost.deliverRpc(message))
        )
      : undefined;
  const thumbnails =
    side === "candidate" && ending === "selected-thumbnail" && operations !== undefined
      ? yield* makeCandidateThumbnail(main, operations, renderer, requestId)
      : undefined;
  const histories =
    ending === "selected-history" && capabilities !== undefined && operations !== undefined
      ? yield* makeCandidateHistory(renderer, requestId, capabilities, operations)
      : undefined;
  const downloads =
    side === "candidate" &&
    (ending === "selected-downloads" || ending === "downloads-foundation-control") &&
    operations !== undefined
      ? yield* makeCandidateDownloads(main, operations, renderer, requestId, ending === "downloads-foundation-control")
      : undefined;
  const devices =
    side === "candidate" && ending === "selected-devices" && operations !== undefined
      ? yield* makeCandidateDevices(main, operations, renderer, requestId)
      : undefined;
  const files =
    side === "candidate" && ending === "selected-files" && operations !== undefined
      ? yield* makeCandidateFiles(main, operations, renderer, requestId)
      : undefined;
  const serve = <R extends Rpc.Any>(rpcs: RpcGroup.RpcGroup<R>, context: Context.Context<Rpc.ToHandler<R>>) =>
    RpcServer.make(rpcs, {
      disableFatalDefects: true,
      disableTracing: side === "candidate",
      onRequest: side === "base" ? main.onRequest : main.traceRequest,
    }).pipe(
      Effect.provideContext(context),
      Effect.provideService(RpcServer.Protocol, {
        ...main.protocol,
        run: (write) =>
          main.protocol.run((id, message) => {
            if (message._tag === "Request" && message.tag === commandTag) selectedProtocolId = id;
            return write(id, message);
          }),
      })
    );
  const serveScenario = Effect.suspend(() => {
    if (files !== undefined) return serve(group.merge(FilesRpcs), Context.merge(handlers, files.handlers));
    if (devices !== undefined) return serve(group.merge(deviceRpcs), Context.merge(handlers, devices.handlers));
    if (downloads !== undefined) return serve(group.merge(DownloadsRpcs), Context.merge(handlers, downloads.handlers));
    if (thumbnails !== undefined)
      return serve(RpcGroup.make(version, watch).merge(ThumbnailRpcs), Context.merge(handlers, thumbnails.handlers));
    if (capabilities === undefined) return serve(group, handlers);
    if (histories !== undefined)
      return serve(
        group.merge(streamRpcs, historyRpcs),
        Context.mergeAll(handlers, capabilities.handlers, histories.handlers)
      );
    const captureHandlers = Context.merge(handlers, capabilities.handlers);
    return ending === "selected-ready"
      ? serve(group.merge(streamRpcs, ShareCaptureRpcs), captureHandlers)
      : serve(group.merge(streamRpcs), captureHandlers);
  });
  yield* Effect.forkScoped(serveScenario);
  const first = early?.client ?? (yield* renderer.makeClient(group, { generateRequestId: requestId }));
  const unary = early === undefined ? yield* first[requestTag]() : yield* Fiber.join(early.result);
  if (ending === "selected-thumbnail")
    return thumbnails === undefined ? yield* legacyThumbnailTraffic() : yield* thumbnails.run();
  if (ending === "selected-history")
    return histories === undefined ? yield* legacyHistoryTraffic() : yield* histories.run();
  if (ending === "downloads-foundation-control" && downloads !== undefined) return yield* downloads.run();
  if (ending === "selected-downloads")
    return downloads === undefined ? yield* legacyDownloadsTraffic() : yield* downloads.run();

  if (ending === "selected-devices") return devices === undefined ? yield* legacyDeviceTraffic() : yield* devices.run();

  if (ending === "selected-files") return files === undefined ? yield* legacyFilesTraffic() : yield* files.run();

  if (ending === "selected-ready")
    return readyHost === undefined
      ? yield* legacyReadyTraffic()
      : yield* candidateReadyTraffic(renderer, requestId, readyHost);

  const values: unknown[] = [];
  const watching = yield* Effect.forkScoped(
    renderer.consume(first[watchTag](), (value) =>
      Effect.sync(() => {
        values.push(value);
        Deferred.doneUnsafe(delivered, Exit.void);
      })
    )
  );
  yield* Deferred.await(delivered);
  if (ending === "selected-streams") {
    const callbacks =
      capabilities === undefined
        ? yield* legacyStreamTraffic()
        : yield* capabilityStreamTraffic(renderer, requestId, capabilities);
    yield* Fiber.interrupt(watching);
    yield* Deferred.await(watchFinalized);
    return callbacks;
  }
  let response: unknown;
  if (capability) {
    const selected = yield* renderer
      .makeClient(group, { generateRequestId: requestId })
      .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
    const result = yield* selected[commandTag]({ value: observed }).pipe(
      Effect.provideService(RendererTraceSelection, "Foundation"),
      Effect.exit
    );
    response = Exit.isSuccess(result) ? result.value : result.cause.pipe(Cause.findErrorOption, Option.getOrUndefined);
  }
  if (ending === "empty-document-close") {
    const second = yield* renderer
      .makeClient(group, { generateRequestId: requestId })
      .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
    const secondResponse = yield* second[commandTag]({ value: observed });
    yield* Fiber.interrupt(watching);
    yield* Deferred.await(watchFinalized);
    for (let turns = 0; turns < 32 && main.stats().executions > 0; turns++) yield* Effect.yieldNow;
    const beforeDeparture = main.stats();
    emptyBeforeRetirement =
      beforeDeparture.executions === 0 &&
      beforeDeparture.admission.appUnary === 0 &&
      beforeDeparture.admission.appStreams === 0;
    if (!emptyBeforeRetirement || beforeDeparture.clients !== 3)
      return yield* Effect.die({ problem: "Expected three clients with empty request maps", beforeDeparture });
    depart(session);
    yield* Deferred.await(physicallyClosed);
    return { unary, values, response, secondResponse, commands, emitted, emptyBeforeRetirement };
  }
  if (ending === "protocol-end" || ending === "owner-failure" || ending === "late-response") {
    yield* Fiber.interrupt(watching);
    yield* Deferred.await(watchFinalized);
    if (ending === "late-response") {
      const id = selectedProtocolId;
      if (id === undefined) return yield* Effect.die("capability request was not associated");
      for (let turns = 0; turns < 32 && main.stats().executions > 0; turns++) yield* Effect.yieldNow;
      emptyBeforeRetirement = main.stats().executions === 0;
      const clientCount = main.stats().clients;
      yield* main.protocol.end(id);
      if (main.stats().clients !== clientCount - 1) return yield* Effect.die("Protocol end did not retire client");
      yield* main.protocol
        .send(id, {
          _tag: "Exit",
          requestId: RpcMessage.RequestId(serial),
          exit: { _tag: "Success", value: "late" },
        })
        .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
    }
  } else if (ending === "malformed") {
    receiveMain("{}", session, account);
    yield* Deferred.await(physicallyClosed);
  } else if (ending === "document-close") {
    depart(session);
    yield* Deferred.await(watchFinalized);
  }
  return { unary, values, response, commands, sendKinds, receiveKinds, emitted, emptyBeforeRetirement };
});

/**
 * Exercises a serialized Foundation client and an optional second logical client
 * against the same native wire and admission ledger.
 *
 * **Example** (Observe Foundation-only traffic)
 * ```ts
 * import { transportTrace } from "./RendererI4TracingTest.entry.js"
 * export const report = transportTrace({ side: "candidate", capability: false, ending: "protocol-end" })
 * ```
 * @category testing
 * @since 0.0.0
 */
export const transportTrace = ({
  side,
  capability,
  ending,
}: {
  readonly side: "base" | "candidate";
  readonly capability: boolean;
  readonly ending: Parameters<typeof makeTransportScenario>[2];
}) => makeTransportScenario(side, capability, ending).pipe(Effect.scoped, trace);

/**
 * Exposes a runner for the esbuild plugin's native onLoad callback.
 *
 * **Example** (Adopt an Effect from a native callback)
 * ```ts
 * import * as Effect from "effect/Effect";
 * import { fixtureRunner } from "./RendererI4TracingTest.entry.js";
 * export const result = fixtureRunner()(Effect.succeed("ready"));
 * ```
 * @category testing
 * @since 0.0.0
 */
export const fixtureRunner = () => Effect.runPromise;
