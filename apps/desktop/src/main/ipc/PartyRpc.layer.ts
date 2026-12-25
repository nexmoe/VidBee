import { PartyRpcs } from "../../shared/Parties.rpc.js";
import { partyOperations as op } from "../lib/parties/PartyOperations.js";

/**
 * Register every Parties method before desktop transport readiness. A failed store open affects only the individual call.
 * Each handler forwards to the shared operation table that the MCP server also calls.
 *
 * **Example** (Merge handlers with the other desktop capabilities)
 *
 * ```ts
 * import { partyHandlers } from "./PartyRpc.layer.js"
 * import * as Layer from "effect/Layer"
 * export const desktop = <A, E, R>(existing: Layer.Layer<A, E, R>) =>
 *   Layer.merge(existing, partyHandlers)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const partyHandlers = PartyRpcs.toLayer(
  PartyRpcs.of({
    "Parties.Status": (input, { client }) => op.Status(input, client.id),
    "Parties.Health": (input, { client }) => op.Health(input, client.id),
    "Parties.ScanHealth": (input, { client }) => op.ScanHealth(input, client.id),
    "Parties.PreviewRecovery": (input, { client }) => op.PreviewRecovery(input, client.id),
    "Parties.ApplyRecovery": (input, { client }) => op.ApplyRecovery(input, client.id),
    "Parties.PreviewDownloads": (input, { client }) => op.PreviewDownloads(input, client.id),
    "Parties.StartDownloads": (input, { client }) => op.StartDownloads(input, client.id),
    "Parties.DownloadBatches": (input, { client }) => op.DownloadBatches(input, client.id),
    "Parties.ControlDownloads": (input, { client }) => op.ControlDownloads(input, client.id),
    "Parties.RecoverPost": (input, { client }) => op.RecoverPost(input, client.id),
    "Parties.MoveMedia": (input, { client }) => op.MoveMedia(input, client.id),
    "Parties.Refresh": (input, { client }) => op.Refresh(input, client.id),
    "Parties.Find": (input, { client }) => op.Find(input, client.id),
    "Parties.Get": (input, { client }) => op.Get(input, client.id),
    "Parties.Create": (input, { client }) => op.Create(input, client.id),
    "Parties.SetPortrait": (input, { client }) => op.SetPortrait(input, client.id),
    "Parties.Profiles": (input, { client }) => op.Profiles(input, client.id),
    "Parties.ResolveAccounts": (input, { client }) => op.ResolveAccounts(input, client.id),
    "Parties.PreviewAccounts": (input, { client }) => op.PreviewAccounts(input, client.id),
    "Parties.ApplyAccounts": (input, { client }) => op.ApplyAccounts(input, client.id),
    "Parties.Library": (input, { client }) => op.Library(input, client.id),
    "Parties.Appearances": (input, { client }) => op.Appearances(input, client.id),
    "Parties.Mapped": (input, { client }) => op.Mapped(input, client.id),
    "Parties.Sources": (input, { client }) => op.Sources(input, client.id),
    "Parties.Details": (input, { client }) => op.Details(input, client.id),
    "Parties.OpenMedia": (input, { client }) => op.OpenMedia(input, client.id),
    "Parties.ResolveSources": (input, { client }) => op.ResolveSources(input, client.id),
    "Parties.LinkMedia": (input, { client }) => op.LinkMedia(input, client.id),
    "Parties.UnlinkMedia": (input, { client }) => op.UnlinkMedia(input, client.id),
    "Parties.Verify": (input, { client }) => op.Verify(input, client.id),
    "Parties.Judge": (input, { client }) => op.Judge(input, client.id),
    "Parties.SetReference": (input, { client }) => op.SetReference(input, client.id),
    "Parties.SetExcluded": (input, { client }) => op.SetExcluded(input, client.id),
    "Parties.Exclusions": (input, { client }) => op.Exclusions(input, client.id),
    "Parties.Unavailable": (input, { client }) => op.Unavailable(input, client.id),
    "Parties.PreviewForget": (input, { client }) => op.PreviewForget(input, client.id),
    "Parties.Forget": (input, { client }) => op.Forget(input, client.id),
    "Parties.ListIgnores": (input, { client }) => op.ListIgnores(input, client.id),
    "Parties.ClearIgnore": (input, { client }) => op.ClearIgnore(input, client.id),
    "Parties.Recovery": (input, { client }) => op.Recovery(input, client.id),
    "Parties.Collect": (input, { client }) => op.Collect(input, client.id),
    "Parties.Collections": (input, { client }) => op.Collections(input, client.id),
    "Parties.CancelCollection": (input, { client }) => op.CancelCollection(input, client.id),
    "Parties.SocialEvidence": (input, { client }) => op.SocialEvidence(input, client.id),
    "Parties.Curate": (input, { client }) => op.Curate(input, client.id),
    "Parties.PreviewCrop": (input, { client }) => op.PreviewCrop(input, client.id),
    "Parties.ExportGraph": (input, { client }) => op.ExportGraph(input, client.id),
    "Parties.Folders": (input, { client }) => op.Folders(input, client.id),
    "Parties.SetFolder": (input, { client }) => op.SetFolder(input, client.id),
    "Parties.AddLinks": (input, { client }) => op.AddLinks(input, client.id),
    "Parties.MapQueue": (input, { client }) => op.MapQueue(input, client.id),
    "Parties.ControlMapQueue": (input, { client }) => op.ControlMapQueue(input, client.id),
  })
);
