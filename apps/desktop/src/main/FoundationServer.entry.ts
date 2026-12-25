import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import { failure } from "../renderer/src/transport/DocumentDelivery.errors.js";
import {
  DesktopPartiesRpcs,
  DesktopRpcs,
  DesktopSubscriptionsRpcs,
  DesktopTranscriptRpcs,
} from "../shared/Desktop.rpc.js";
import { DownloadsRpcs } from "../shared/Downloads.rpc.js";
import { FoundationRpcs } from "../shared/Foundation.rpc.js";
import { makeDownloadsStreams } from "./DownloadsStreams.service.js";
import { makeFoundationHandlers } from "./FoundationHandlers.layer.js";
import { makeDownloadsHandlers } from "./ipc/DownloadsDelivery.layer.js";
import { ElectronRpcAdmission } from "./ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcServer, ElectronRpcWire, makeServerProtocol } from "./ipc/ElectronRpcServer.layer.js";
import { OperationCohortSelection } from "./runtime/ApplicationOperations.service.js";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { TranscriptCapabilityRpcs } from "../shared/Desktop.rpc.js";
import type { DownloadGroupsRpcs } from "../shared/DownloadGroups.rpc.js";
import type { PartyRpcs } from "../shared/Parties.rpc.js";
import type { SubscriptionRpcs } from "../shared/subscriptions/Subscription.rpc.js";
import type { Coalesce } from "./DownloadsStreams.service.js";
import type { CapabilityRpcs } from "./ipc/CapabilityRpc.layer.js";
import type { ApplicationOperations } from "./runtime/ApplicationOperations.service.js";

const rpcForTag = (tag: string) => FoundationRpcs.requests.get(tag) ?? DownloadsRpcs.requests.get(tag);

const withServer =
  (server: ElectronRpcServer["Service"]) =>
  <A, E, R>(layer: Layer.Layer<A, E, R>): Layer.Layer<A, E, Exclude<R, ElectronRpcServer>> =>
    layer.pipe(Layer.provide(Layer.succeed(ElectronRpcServer, server)));

/** Starts one scoped foundation server on the supplied native wire, using the application's existing admission ledger and services. Ready runs only after the protocol and handler workers are installed; interrupt this effect during owned shutdown.
 * **Example** (Create the bootstrap Effect)
 * ```ts
 * import { runFoundationServer } from './FoundationServer.entry.js'
 * export const start=(options:Parameters<typeof runFoundationServer>[0])=>runFoundationServer(options)
 * // Provide the shared application service graph and fork once before creating renderer windows.
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const runFoundationServer = Effect.fn("FoundationServer.run")(function* (options: {
  readonly wire: ElectronRpcWire["Service"];
  readonly admission: ElectronRpcAdmission["Service"];
  readonly handlers: Parameters<typeof makeFoundationHandlers>[0];
  readonly mountDownloads?: boolean;
  readonly recipientDownloads?: boolean;
  readonly capabilities?: (
    streams: ReturnType<typeof makeDownloadsStreams>
  ) => Layer.Layer<
    Rpc.ToHandler<typeof CapabilityRpcs extends RpcGroup.RpcGroup<infer Member> ? Member : never>,
    never,
    ElectronRpcServer | ApplicationOperations
  >;
  readonly subscriptions?: (
    streams: ReturnType<typeof makeDownloadsStreams>
  ) => Layer.Layer<
    Rpc.ToHandler<typeof SubscriptionRpcs extends RpcGroup.RpcGroup<infer Member> ? Member : never>,
    never,
    ElectronRpcServer | ApplicationOperations
  >;
  readonly transcript?: (
    streams: ReturnType<typeof makeDownloadsStreams>
  ) => Layer.Layer<
    Rpc.ToHandler<typeof TranscriptCapabilityRpcs extends RpcGroup.RpcGroup<infer Member> ? Member : never>,
    never,
    ElectronRpcServer | ApplicationOperations
  >;
  readonly parties?: Layer.Layer<
    Rpc.ToHandler<RpcGroup.Rpcs<typeof PartyRpcs> | RpcGroup.Rpcs<typeof DownloadGroupsRpcs>>
  >;
  readonly coalesce: Coalesce;
  readonly ready: () => void;
}) {
  const mountDownloads = options.mountDownloads === true;
  if (options.parties !== undefined && options.transcript === undefined) {
    return yield* Effect.die(new Error("Parties requires the complete desktop transcript group"));
  }
  if (options.transcript !== undefined && (options.capabilities === undefined || options.subscriptions === undefined)) {
    return yield* Effect.die(new Error("Transcript requires the complete desktop capability group"));
  }
  const expandedRpcs =
    options.parties !== undefined
      ? DesktopPartiesRpcs
      : options.transcript !== undefined
        ? DesktopTranscriptRpcs
        : options.subscriptions === undefined
          ? DesktopRpcs
          : DesktopSubscriptionsRpcs;
  const scoped = Effect.scoped(
    Effect.gen(function* () {
      const server = yield* makeServerProtocol({
        tracePolicy: (tag) =>
          options.capabilities !== undefined && expandedRpcs.requests.has(tag) && !FoundationRpcs.requests.has(tag)
            ? "LegacyCapability"
            : "Foundation",
        isStream: (tag) => {
          if (options.capabilities !== undefined) {
            const declared = expandedRpcs.requests.get(tag);
            return declared !== undefined && RpcSchema.isStreamSchema(declared.successSchema);
          }
          const rpc = mountDownloads ? rpcForTag(tag) : FoundationRpcs.requests.get(tag);
          return rpc !== undefined && RpcSchema.isStreamSchema(rpc.successSchema);
        },
        encodeFailure: (tag, error) => {
          if (options.capabilities !== undefined) {
            const declaredFailure = expandedRpcs.requests.get(tag);
            if (declaredFailure === undefined) return Effect.fail(failure("UnknownProcedure"));
            const declaredExit = error.pipe(Exit.fail);
            const encoding = S.encodeEffect(RpcSerialization.json.codecFor(Rpc.exitSchema(declaredFailure)))(
              declaredExit
            );
            return Effect.mapError(encoding, () => failure("EncodeFailed"));
          }
          const rpc = mountDownloads ? rpcForTag(tag) : FoundationRpcs.requests.get(tag);
          if (rpc === undefined) return Effect.fail(failure("UnknownProcedure"));
          return S.encodeEffect(RpcSerialization.json.codecFor(Rpc.exitSchema(rpc)))(error.pipe(Exit.fail)).pipe(
            Effect.mapError(() => failure("EncodeFailed"))
          );
        },
      });
      const foundationHandlers = yield* Layer.build(makeFoundationHandlers(options.handlers).pipe(withServer(server)));
      const serve = <R extends Rpc.Any>(group: RpcGroup.RpcGroup<R>, handlers: Context.Context<Rpc.ToHandler<R>>) =>
        Effect.forkScoped(
          RpcServer.make(group, {
            disableFatalDefects: true,
            disableTracing: options.capabilities !== undefined,
            onRequest: options.capabilities === undefined ? server.onRequest : server.traceRequest,
          }).pipe(Effect.provideContext(handlers), Effect.provideService(RpcServer.Protocol, server.protocol))
        );
      const serveExpanded = Effect.fnUntraced(function* <R extends Rpc.Any>(
        group: RpcGroup.RpcGroup<R>,
        handlers: Context.Context<Rpc.ToHandler<R>>
      ) {
        // RpcServer resolves handlers lazily; validate complete membership before publication.
        for (const rpc of group.requests.values()) {
          const handler = Context.getOrUndefined(handlers, Context.Service<Rpc.ToHandler<typeof rpc>>(rpc.key));
          if (handler === undefined || typeof handler.handler !== "function") {
            return yield* Effect.die(new Error(`Missing capability handler: ${rpc._tag}`));
          }
        }
        yield* serve(group, handlers);
      });
      if (options.capabilities !== undefined) {
        const sharedStreams = makeDownloadsStreams({
          server,
          epoch: options.handlers.epoch,
          coalesce: options.coalesce,
          recipientSource: options.recipientDownloads === true,
        });
        const expandedDownloads = yield* Layer.build(
          makeDownloadsHandlers({
            epoch: options.handlers.epoch,
            coalesce: options.coalesce,
            streams: sharedStreams,
          }).pipe(withServer(server))
        );
        const expandedHandlers = yield* Layer.build(options.capabilities(sharedStreams).pipe(withServer(server)));
        const capabilities = Context.merge(Context.merge(foundationHandlers, expandedDownloads), expandedHandlers);
        const subscriptionHandlers =
          options.subscriptions === undefined
            ? undefined
            : yield* Layer.build(options.subscriptions(sharedStreams).pipe(withServer(server)));
        const transcriptHandlers =
          options.transcript === undefined
            ? undefined
            : yield* Layer.build(options.transcript(sharedStreams).pipe(withServer(server)));
        if (subscriptionHandlers === undefined) {
          yield* serveExpanded(DesktopRpcs, capabilities);
        } else {
          const subscribed = Context.merge(capabilities, subscriptionHandlers);
          if (transcriptHandlers === undefined) {
            yield* serveExpanded(DesktopSubscriptionsRpcs, subscribed);
          } else {
            const transcribed = Context.merge(subscribed, transcriptHandlers);
            if (options.parties === undefined) {
              yield* serveExpanded(DesktopTranscriptRpcs, transcribed);
            } else {
              const parties = yield* Layer.build(options.parties);
              yield* serveExpanded(DesktopPartiesRpcs, Context.merge(transcribed, parties));
            }
          }
        }
        yield* Effect.sync(() => options.ready());
        return yield* Effect.as(Effect.never, undefined);
      }
      if (mountDownloads) {
        const downloadsHandlers = yield* Layer.build(
          makeDownloadsHandlers({ epoch: options.handlers.epoch, coalesce: options.coalesce }).pipe(withServer(server))
        );
        yield* serve(FoundationRpcs.merge(DownloadsRpcs), Context.merge(foundationHandlers, downloadsHandlers));
      } else {
        yield* serve(FoundationRpcs, foundationHandlers);
      }
      yield* Effect.sync(options.ready);
      return yield* Effect.never;
    })
  );
  return yield* scoped.pipe(
    Effect.provideService(OperationCohortSelection, "transport"),
    Effect.provideService(ElectronRpcWire, options.wire),
    Effect.provideService(ElectronRpcAdmission, options.admission)
  );
});
