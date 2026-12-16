import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { DesktopPartiesRpcs } from "../../../shared/Desktop.rpc.js";
import type { DownloadEvent, DownloadsFailure, MermaidPayload, SharePayload } from "../../../shared/Downloads.model.js";
import type { DeliveryError } from "../transport/DocumentDelivery.errors.js";
import type { Cut, Token } from "../transport/DocumentDelivery.model.js";
import type { BindingFailure, CaptureTokens, IdleVisibleObservers } from "./RendererCapabilities.model.js";

/** Synchronous visible application prefixes, installed before consuming registrations.
 * @category type-level
 * @since 0.0.0
 */
export interface VisibleApplicationPorts {
  readonly deeplink: (url: string, type: "single" | "playlist") => void;
  readonly iconMenu: (command: "next" | "previous" | "toggle") => void;
  readonly prefix: (event: DownloadEvent) => void;
}

/** Synchronous capture prefixes; detached rendering remains owned by page logic.
 * @category type-level
 * @since 0.0.0
 */
export interface CaptureApplicationPorts {
  readonly card: (message: { readonly requestId: number; readonly payload: SharePayload }) => void;
  readonly mermaid: (message: { readonly requestId: number; readonly payload: MermaidPayload }) => void;
}

/** Capability owner and transport failures remain distinct from observed legacy handler rejections.
 * @category type-level
 * @since 0.0.0
 */
export type CapabilityCallError = DownloadsFailure | DeliveryError | RpcClientError | BindingFailure;

/**
 * Borrows the document transport and owns cached capability/deeplink clients and Registered-before-read gates.
 * The service is inert until an entry explicitly starts an observer family.
 *
 * **Example** (Read the cached capability client)
 * ```ts
 * import { RendererCapabilities } from "./RendererCapabilities.service.js";
 * export const registered = RendererCapabilities.use((owner) => owner.downloadsRegistered);
 * ```
 * @category services
 * @since 0.0.0
 */
export class RendererCapabilities extends Context.Service<
  RendererCapabilities,
  {
    readonly client: RpcClient.FromGroup<typeof DesktopPartiesRpcs, RpcClientError>;
    readonly partiesMounted: boolean;
    readonly downloadsToken: () => Token | undefined;
    readonly downloadsRegistered: Effect.Effect<
      Token,
      BindingFailure | DeliveryError | DownloadsFailure | RpcClientError
    >;
    readonly startVisible: (ports: VisibleApplicationPorts) => Effect.Effect<void, CapabilityCallError>;
    readonly stopIdleVisible: (idle: typeof IdleVisibleObservers.Type) => Effect.Effect<void>;
    readonly startCapture: (
      ports: CaptureApplicationPorts
    ) => Effect.Effect<typeof CaptureTokens.Type, CapabilityCallError>;
    readonly stopCapture: Effect.Effect<void>;
    readonly complete: <A, E>(
      reply: Effect.Effect<
        {
          readonly exit:
            | { readonly _tag: "Success"; readonly value: A }
            | { readonly _tag: "Failure"; readonly error: DownloadsFailure };
          readonly cuts: ReadonlyArray<Cut>;
        },
        E
      >
    ) => Effect.Effect<A, E | DownloadsFailure | DeliveryError>;
  }
>()("vidbee/renderer/src/runtime/RendererCapabilities.service/RendererCapabilities") {}
