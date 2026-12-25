import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { failure } from "../transport/DocumentDelivery.errors.js";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { DesktopOperationError } from "../../../shared/DesktopOperation.errors.js";
import type { PartyRpcs } from "../../../shared/Parties.rpc.js";
import type { makeDesktopDocument } from "./DesktopAtomRuntime.entry.js";
import type { CapabilityCallError, RendererCapabilities } from "./RendererCapabilities.service.js";

type DesktopDocument = ReturnType<typeof makeDesktopDocument>;
type CapabilityClient = RendererCapabilities["Service"]["client"];
type PartyMethods = {
  readonly [R in RpcGroup.Rpcs<typeof PartyRpcs> as R["_tag"]]: (
    request: Rpc.PayloadConstructor<R>
  ) => Promise<Rpc.Success<R>>;
};

type Binding = Pick<DesktopDocument, "owner" | "capabilityGraph">;
let currentDocument: Binding | undefined;

/**
 * Binds the existing renderer document for Parties callers. The returned cleanup
 * releases only that document's binding.
 *
 * **Example** (Attach to renderer document lifetime)
 * ```ts
 * import { bindPartyDocument } from "./PartyClient.entry.js"
 * export const bind = bindPartyDocument
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const bindPartyDocument = (document: DesktopDocument): (() => void) => {
  // Each layer acquisition adds a finalizer to the document scope. Share one
  // successful acquisition across callers and allow a failed negotiation to retry.
  const binding = {
    owner: document.owner,
    capabilityGraph: Effect.runSync(
      Effect.cachedWithTTL(document.capabilityGraph, (exit) =>
        Exit.isSuccess(exit) ? Duration.infinity : Duration.zero
      )
    ),
  };
  currentDocument = binding;
  return () => {
    if (currentDocument === binding) currentDocument = undefined;
  };
};

const bindClient = (document: Binding, client: CapabilityClient): PartyMethods => {
  const invoke =
    <Request, A, E>(call: (request: Request) => Effect.Effect<A, E>) =>
    (request: Request): Promise<A> =>
      document.owner.invokePromise(Effect.suspend(() => call(request)));

  return {
    "Parties.Status": invoke(client["Parties.Status"]),
    "Parties.Health": invoke(client["Parties.Health"]),
    "Parties.ScanHealth": invoke(client["Parties.ScanHealth"]),
    "Parties.PreviewRecovery": invoke(client["Parties.PreviewRecovery"]),
    "Parties.ApplyRecovery": invoke(client["Parties.ApplyRecovery"]),
    "Parties.PreviewDownloads": invoke(client["Parties.PreviewDownloads"]),
    "Parties.StartDownloads": invoke(client["Parties.StartDownloads"]),
    "Parties.DownloadBatches": invoke(client["Parties.DownloadBatches"]),
    "Parties.ControlDownloads": invoke(client["Parties.ControlDownloads"]),
    "Parties.RecoverPost": invoke(client["Parties.RecoverPost"]),
    "Parties.MoveMedia": invoke(client["Parties.MoveMedia"]),
    "Parties.Refresh": invoke(client["Parties.Refresh"]),
    "Parties.Find": invoke(client["Parties.Find"]),
    "Parties.Get": invoke(client["Parties.Get"]),
    "Parties.Create": invoke(client["Parties.Create"]),
    "Parties.SetPortrait": invoke(client["Parties.SetPortrait"]),
    "Parties.Profiles": invoke(client["Parties.Profiles"]),
    "Parties.ResolveAccounts": invoke(client["Parties.ResolveAccounts"]),
    "Parties.PreviewAccounts": invoke(client["Parties.PreviewAccounts"]),
    "Parties.ApplyAccounts": invoke(client["Parties.ApplyAccounts"]),
    "Parties.Library": invoke(client["Parties.Library"]),
    "Parties.Mapped": invoke(client["Parties.Mapped"]),
    "Parties.Appearances": invoke(client["Parties.Appearances"]),
    "Parties.Sources": invoke(client["Parties.Sources"]),
    "Parties.Details": invoke(client["Parties.Details"]),
    "Parties.OpenMedia": invoke(client["Parties.OpenMedia"]),
    "Parties.ResolveSources": invoke(client["Parties.ResolveSources"]),
    "Parties.LinkMedia": invoke(client["Parties.LinkMedia"]),
    "Parties.UnlinkMedia": invoke(client["Parties.UnlinkMedia"]),
    "Parties.Verify": invoke(client["Parties.Verify"]),
    "Parties.Judge": invoke(client["Parties.Judge"]),
    "Parties.SetReference": invoke(client["Parties.SetReference"]),
    "Parties.SetExcluded": invoke(client["Parties.SetExcluded"]),
    "Parties.Exclusions": invoke(client["Parties.Exclusions"]),
    "Parties.Unavailable": invoke(client["Parties.Unavailable"]),
    "Parties.PreviewForget": invoke(client["Parties.PreviewForget"]),
    "Parties.Forget": invoke(client["Parties.Forget"]),
    "Parties.ListIgnores": invoke(client["Parties.ListIgnores"]),
    "Parties.ClearIgnore": invoke(client["Parties.ClearIgnore"]),
    "Parties.Recovery": invoke(client["Parties.Recovery"]),
    "Parties.Collect": invoke(client["Parties.Collect"]),
    "Parties.Collections": invoke(client["Parties.Collections"]),
    "Parties.CancelCollection": invoke(client["Parties.CancelCollection"]),
    "Parties.SocialEvidence": invoke(client["Parties.SocialEvidence"]),
    "Parties.Curate": invoke(client["Parties.Curate"]),
    "Parties.PreviewCrop": invoke(client["Parties.PreviewCrop"]),
    "Parties.ExportGraph": invoke(client["Parties.ExportGraph"]),
    "Parties.Folders": invoke(client["Parties.Folders"]),
    "Parties.SetFolder": invoke(client["Parties.SetFolder"]),
    "Parties.AddLinks": invoke(client["Parties.AddLinks"]),
    "Parties.MapQueue": invoke(client["Parties.MapQueue"]),
    "Parties.ControlMapQueue": invoke(client["Parties.ControlMapQueue"]),
  };
};

/**
 * Runs one call with the current document's client when the complete desktop group is mounted. Without a document, or
 * with a smaller group, the Promise rejects before anything is sent.
 *
 * **Example** (Reuse the binding for another capability)
 * ```ts
 * import { withMountedClient } from "./PartyClient.entry.js"
 * import * as Effect from "effect/Effect"
 * export const answer = () => withMountedClient(() => Effect.succeed(42))
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const withMountedClient = <A>(
  call: (client: CapabilityClient) => Effect.Effect<A, CapabilityCallError | DesktopOperationError>
): Promise<A> => {
  const document = currentDocument;
  if (document === undefined) return Promise.reject(failure("Disconnected"));
  const mounted = document.capabilityGraph.pipe(
    Effect.filterOrFail(
      ({ capabilities }) => capabilities.partiesMounted,
      () => failure("UnknownProcedure")
    )
  );
  return document.owner.invokePromise(Effect.flatMap(mounted, ({ capabilities }) => call(capabilities.client)));
};

/**
 * Acquires Promise calls backed by the current document's logical RPC client.
 * Domain failures reject with their decoded error, including its `code`.
 *
 * **Example** (Acquire the client after checking the mount)
 * ```ts
 * import { isPartyClientAvailable, partyClient } from "./PartyClient.entry.js"
 * export const acquire = () => isPartyClientAvailable().then(available => available ? partyClient() : undefined)
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const partyClient = (): Promise<PartyMethods> => {
  const document = currentDocument;
  return document === undefined
    ? Promise.reject(failure("Disconnected"))
    : withMountedClient((client) => Effect.succeed(bindClient(document, client)));
};

/**
 * Checks the current document's negotiated Parties capability before sending a request.
 *
 * **Example** (Decide whether to offer the Parties route)
 * ```ts
 * import { isPartyClientAvailable } from "./PartyClient.entry.js"
 * export const available = isPartyClientAvailable
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const isPartyClientAvailable = (): Promise<boolean> => {
  const document = currentDocument;
  if (document === undefined) return Promise.resolve(false);
  return document.owner
    .invokePromise(Effect.map(document.capabilityGraph, ({ capabilities }) => capabilities.partiesMounted))
    .catch(() => false);
};
