import * as Effect from "effect/Effect";
import { PartyRpcs } from "../../shared/Parties.rpc.js";
import { withPartyHost } from "../lib/parties/PartyHost.entry.js";
import type { PartyFailure } from "../../shared/Parties.model.js";
import type { PartyServices } from "../lib/parties/PartyServices.js";

const library = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
  withPartyHost((host) => host.read(run));

/**
 * Register every Parties method before desktop transport readiness. A failed store open affects only the individual call.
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
    "Parties.Status": () => withPartyHost((host) => host.read(host.status)),
    "Parties.RecoverPost": (input) => withPartyHost((host) => host.recoverPost(input)),
    "Parties.MoveMedia": (input) => withPartyHost((host) => host.moveMedia(input)),
    "Parties.Refresh": () =>
      withPartyHost((host) => host.read((app) => Effect.sync(host.schedule).pipe(Effect.andThen(host.status(app))))),
    "Parties.Find": (input, { client }) => library((app) => app.directory.find(client.id, input)),
    "Parties.Get": (input) => library((app) => app.directory.get(input.partyId)),
    "Parties.Create": (input) => library((app) => app.directory.create(input)),
    "Parties.SetPortrait": (input) => withPartyHost((host) => host.setPortrait(input)),
    "Parties.Profiles": (input, { client }) => library((app) => app.directory.profiles(client.id, input)),
    "Parties.ResolveAccounts": (input) => library((app) => app.db.read(app.directory.resolve(input.urls))),
    "Parties.PreviewAccounts": (input, { client }) => withPartyHost((host) => host.previewAccounts(client.id, input)),
    "Parties.ApplyAccounts": (input, { client }) => withPartyHost((host) => host.applyAccounts(client.id, input.token)),
    "Parties.Library": (input, { client }) => library((app) => app.library.gallery(client.id, input, "library")),
    "Parties.Appearances": (input, { client }) =>
      library((app) => app.library.gallery(client.id, input, "appearances")),
    "Parties.Mapped": (input, { client }) => library((app) => app.library.mapped(client.id, input)),
    "Parties.Sources": (input, { client }) => library((app) => app.library.sources(client.id, input)),
    "Parties.Details": (input, { client }) => library((app) => app.library.details(client.id, input)),
    "Parties.OpenMedia": (input) => library((app) => app.media.open(input)),
    "Parties.ResolveSources": (input) => library((app) => app.library.resolveSources(input)),
    "Parties.Verify": (input) => library((app) => app.media.verify(input)),
    "Parties.Judge": (input) => library((app) => app.media.judge(input)),
    "Parties.SetReference": (input) => library((app) => app.media.reference(input)),
    "Parties.SetExcluded": (input) => library((app) => app.media.exclude(input)),
    "Parties.Exclusions": (input, { client }) => library((app) => app.library.gallery(client.id, input, "exclusions")),
    "Parties.Unavailable": (input, { client }) =>
      library((app) => app.library.gallery(client.id, input, "unavailable")),
    "Parties.PreviewForget": (input, { client }) => library((app) => app.library.previewForget(client.id, input)),
    "Parties.Forget": (input, { client }) => withPartyHost((host) => host.forget(client.id, input.token)),
    "Parties.ListIgnores": (input, { client }) => library((app) => app.recovery.list(client.id, input)),
    "Parties.ClearIgnore": (input, { client }) => withPartyHost((host) => host.clearIgnore(client.id, input)),
    "Parties.Recovery": (input) => withPartyHost((host) => host.recovery(input.action)),
    "Parties.Collect": (input) => withPartyHost((host) => host.collect(input)),
    "Parties.Collections": (input, { client }) => library((app) => app.collections.history(client.id, input)),
    "Parties.CancelCollection": (input) => withPartyHost((host) => host.cancelCollection(input)),
    "Parties.SocialEvidence": (input, { client }) => library((app) => app.collections.browse(client.id, input)),
    "Parties.Curate": (input) => withPartyHost((host) => host.curate(input)),
    "Parties.PreviewCrop": (input) => withPartyHost((host) => host.previewCrop(input)),
    "Parties.ExportGraph": () => withPartyHost((host) => host.exportGraph),
  })
);
