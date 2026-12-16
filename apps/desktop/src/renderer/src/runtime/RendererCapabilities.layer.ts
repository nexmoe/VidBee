import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import { DesktopPartiesRpcs } from "../../../shared/Desktop.rpc.js";
import { DownloadsRpcs } from "../../../shared/Downloads.rpc.js";
import { RendererTraceSelection } from "../../../shared/RendererTracePolicy.service.js";
import { RendererDownloads } from "../store/RendererDownloads.service.js";
import { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import { FoundationClient } from "./FoundationClient.service.js";
import { BindingFailure, CaptureTokens } from "./RendererCapabilities.model.js";
import { RendererCapabilities } from "./RendererCapabilities.service.js";
import type * as Stream from "effect/Stream";
import type { Registered, Token } from "../transport/DocumentDelivery.model.js";
import type { IdleVisibleObservers } from "./RendererCapabilities.model.js";
import type {
  CapabilityCallError,
  CaptureApplicationPorts,
  VisibleApplicationPorts,
} from "./RendererCapabilities.service.js";

/**
 * Visible ports with an optional notice that a Downloads.Watch generation ended on its own (after Registered, or with a real failure before it), so the legacy binding can return to positional download events, and an optional resync the binding runs once after that switch.
 *
 * **Example** (Return to positional events when the Watch ends)
 * ```ts
 * import type { VisibleBindingPorts } from "./RendererCapabilities.layer.js";
 * export const ports: VisibleBindingPorts = {
 *   prefix: () => {},
 *   deeplink: () => {},
 *   iconMenu: () => {},
 *   downloadsEnded: () => {},
 * };
 * ```
 * @category models
 * @since 0.0.0
 */
export interface VisibleBindingPorts extends VisibleApplicationPorts {
  readonly downloadsEnded?: () => void;
  /** Reloads history and active downloads into the store once the positional listeners are attached. */
  readonly downloadsResync?: () => void;
}

// A stop, rollback or close detaches with Replaced or DocumentClosed and interrupts the stream.
const endedByOwner = (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ||
  O.exists(Cause.findErrorOption(cause), (error) => S.is(BindingFailure)(error) && error.reason === "Replaced");

const makeCapabilityClient = DesktopRpcClient.use((transport) =>
  transport
    .makeClient(DesktopPartiesRpcs, { disableTracing: true })
    .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"))
);

/** Logical client shared by the visible Downloads observer and the subscription AtomRpc service.
 *
 * **Example** (Acquire the document capability client)
 *
 * ```ts
 * import { RendererCapabilityClient } from "./RendererCapabilities.layer.js"
 * export const client = RendererCapabilityClient.layer
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class RendererCapabilityClient extends Context.Service<
  RendererCapabilityClient,
  Effect.Success<typeof makeCapabilityClient>
>()("vidbee/renderer/src/runtime/RendererCapabilities.layer/RendererCapabilityClient") {
  static readonly layer = Layer.effect(this)(makeCapabilityClient);
}

const make = Effect.fnUntraced(function* () {
  const foundation = yield* FoundationClient;
  yield* RendererDownloads;
  const transport = foundation.transport;
  const client = yield* RendererCapabilityClient;
  const deeplink = yield* transport
    .makeClient(DownloadsRpcs, { disableTracing: true })
    .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
  const documentScope = yield* Scope.Scope;
  let closed = false;
  const closedError = BindingFailure.make({ operation: "close", reason: "DocumentClosed", message: "DocumentClosed" });
  const makeObserver = <A>(
    operation: string,
    stream: () => Stream.Stream<
      | Registered
      | {
          readonly _tag: "Observation";
          readonly token: Token;
          readonly epoch: string;
          readonly sequence: number;
          readonly value: A;
        },
      CapabilityCallError
    >,
    apply: (value: A) => void,
    inline = false,
    ended?: () => void
  ) => {
    const replaced = BindingFailure.make({ operation, reason: "Replaced", message: "Observer generation ended" });
    const missing = BindingFailure.make({ operation, reason: "NotRegistered", message: "Observer did not register" });
    const gate = () => Deferred.makeUnsafe<Token, CapabilityCallError>();
    let next = gate();
    // After a detach no gate is owed until another start; a fresh start clears this.
    let detached = false;
    interface Generation {
      ended: boolean;
      readonly registration: Deferred.Deferred<Token, CapabilityCallError>;
      readonly retirement: Deferred.Deferred<never, CapabilityCallError>;
      readonly scope: Scope.Closeable;
      token?: Token;
    }
    let current: Generation | undefined;
    // Detach synchronously because scope teardown can yield while another layout opens a generation.
    const detach = (generation: Generation, error: BindingFailure) => {
      if (current !== generation) return Effect.void;
      current = undefined;
      detached = true;
      next = gate();
      return Deferred.fail(generation.registration, error).pipe(
        Effect.andThen(Deferred.fail(generation.retirement, error)),
        Effect.andThen(Scope.close(generation.scope, Exit.fail(error)))
      );
    };
    const awaitLive = () => (current?.ended === true ? Effect.fail(replaced) : Deferred.await(next));
    const start = Effect.gen(function* () {
      const existing = current;
      if (existing !== undefined) {
        return {
          registered: existing.ended ? Effect.fail(replaced) : Deferred.await(existing.registration),
          retired: Deferred.await(existing.retirement),
          rollback: Effect.void,
        };
      }
      const generation: Generation = {
        scope: Scope.forkUnsafe(documentScope),
        registration: next,
        retirement: Deferred.makeUnsafe<never, CapabilityCallError>(),
        ended: false,
      };
      current = generation;
      detached = false;
      let registered = false;
      const observe = transport
        .consume(
          stream(),
          Effect.fnUntraced(function* (event) {
            if (current !== generation) return;
            if (event._tag === "Registered") {
              transport.delivery.applied({ ...event, through: 0 });
              registered = true;
              generation.token = event.token;
              yield* Deferred.succeed(generation.registration, event.token);
            } else {
              yield* Effect.sync(() => {
                apply(event.value);
                if (current === generation)
                  transport.delivery.applied({ token: event.token, epoch: event.epoch, through: event.sequence });
              });
            }
          }),
          inline
        )
        .pipe(
          Effect.andThen(Effect.fail(missing)),
          Effect.onExit((exit) =>
            Effect.sync(() => {
              generation.ended = true;
              // A stop, rollback or close detaches first; only an end of the
              // registered stream itself is announced.
              if (registered && current === generation) ended?.();
              // A real failure before Registered is announced as well.
              else if (current === generation && Exit.isFailure(exit) && !endedByOwner(exit.cause)) ended?.();
            })
          ),
          Effect.catchCause((cause) =>
            Deferred.failCause(generation.registration, cause).pipe(
              Effect.andThen(Deferred.failCause(generation.retirement, cause))
            )
          ),
          Effect.interruptible
        );
      yield* Effect.forkIn(observe, generation.scope);
      return {
        registered: Deferred.await(generation.registration),
        retired: Deferred.await(generation.retirement),
        rollback: Effect.suspend(() => detach(generation, replaced)),
      };
    });
    return {
      start,
      registered: Effect.suspend(() =>
        current === undefined && detached
          ? // A start in the same turn still owns the gate; otherwise no generation will complete it.
            Effect.yieldNow.pipe(
              Effect.andThen(Effect.suspend(() => (current === undefined ? Effect.fail(missing) : awaitLive())))
            )
          : awaitLive()
      ),
      token: () => (current?.ended === true ? undefined : current?.token),
      stop: () => (current === undefined ? Effect.void : detach(current, replaced)),
      close: Effect.gen(function* () {
        if (current !== undefined) yield* detach(current, closedError);
        yield* Deferred.fail(next, closedError);
      }),
    };
  };

  let visible: VisibleBindingPorts | undefined;
  const watch = makeObserver(
    "Downloads.Watch",
    () => client["Downloads.Watch"](),
    (value) => visible?.prefix(value),
    true,
    () => visible?.downloadsEnded?.()
  );
  const links = makeObserver(
    "Downloads.WatchDeeplink",
    () => deeplink["Downloads.WatchDeeplink"](),
    (value) => visible?.deeplink(value.url, value.type),
    true
  );
  const menus = makeObserver(
    "Player.WatchIconMenu",
    () => client["Player.WatchIconMenu"](),
    (value) => visible?.iconMenu(value),
    true
  );
  let capture: CaptureApplicationPorts | undefined;
  const cards = makeObserver(
    "ShareCapture.Watch",
    () => client["ShareCapture.Watch"](),
    (value) => capture?.card(value)
  );
  const mermaids = makeObserver(
    "ShareCapture.WatchMermaid",
    () => client["ShareCapture.WatchMermaid"](),
    (value) => capture?.mermaid(value)
  );
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closed = true;
      visible = undefined;
      capture = undefined;
      yield* Effect.all([watch.close, links.close, menus.close, cards.close, mermaids.close], {
        discard: true,
        concurrency: 1,
      });
    })
  );
  const startVisible = (ports: VisibleBindingPorts) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (closed) return yield* closedError;
        visible = ports;
        const downloads = yield* watch.start;
        const deeplinks = yield* links.start;
        const iconMenu = yield* menus.start;
        // A retirement already observed at startup takes precedence over cached registrations.
        yield* restore(
          Effect.raceAllFirst([
            downloads.retired,
            deeplinks.retired,
            iconMenu.retired,
            Effect.all([downloads.registered, deeplinks.registered, iconMenu.registered], {
              concurrency: "unbounded",
              discard: true,
            }),
          ])
        ).pipe(
          Effect.onError(() =>
            Effect.all([downloads.rollback, deeplinks.rollback, iconMenu.rollback], { discard: true, concurrency: 1 })
          )
        );
      })
    );
  const startCapture = (ports: CaptureApplicationPorts) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (closed) return yield* closedError;
        capture = ports;
        const card = yield* cards.start;
        const mermaid = yield* mermaids.start;
        return yield* restore(
          Effect.raceAllFirst([
            card.retired,
            mermaid.retired,
            Effect.all(
              { card: card.registered, mermaid: mermaid.registered },
              {
                concurrency: "unbounded",
              }
            ),
          ])
        ).pipe(
          Effect.filterOrFail(S.is(CaptureTokens), () =>
            BindingFailure.make({
              operation: "capture",
              reason: "NotRegistered",
              message: "Capture families do not share a logical owner",
            })
          ),
          Effect.onError(() => Effect.all([card.rollback, mermaid.rollback], { discard: true, concurrency: 1 }))
        );
      })
    );
  return RendererCapabilities.of({
    client,
    partiesMounted: transport.partiesMounted,
    downloadsRegistered: watch.registered,
    downloadsToken: watch.token,
    startVisible,
    stopIdleVisible: Effect.fnUntraced(function* (idle: typeof IdleVisibleObservers.Type) {
      yield* Effect.all(
        [
          idle.downloads ? watch.stop() : Effect.void,
          idle.deeplink ? links.stop() : Effect.void,
          idle.iconMenu ? menus.stop() : Effect.void,
        ],
        { discard: true, concurrency: 1 }
      );
    }, Effect.uninterruptible),
    startCapture,
    stopCapture: Effect.suspend(() =>
      Effect.all([cards.stop(), mermaids.stop()], { discard: true, concurrency: 1 })
    ).pipe(Effect.uninterruptible),
    complete: Effect.fnUntraced(function* (reply) {
      const completion = yield* reply;
      yield* transport.delivery.awaitCuts(completion.cuts);
      return completion.exit._tag === "Success" ? completion.exit.value : yield* completion.exit.error;
    }),
  });
});

/**
 * Acquires two cached logical clients over the borrowed document Protocol. No observers or production selection start on import.
 *
 * **Example** (Provide the existing document services)
 * ```ts
 * import { RendererCapabilitiesLive } from "./RendererCapabilities.layer.js";
 * import * as Layer from "effect/Layer";
 * export const acquire = Layer.build(RendererCapabilitiesLive);
 * ```
 * @category layers
 * @since 0.0.0
 */
export const RendererCapabilitiesLive = Layer.effect(RendererCapabilities)(make());
