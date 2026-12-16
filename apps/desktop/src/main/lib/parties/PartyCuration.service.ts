import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PartyFailure } from "../../../shared/Parties.model.js";
import type * as M from "../../../shared/PartyCuration.model.js";

const $I = $DesktopId.create("main/lib/parties/PartyCuration.service");
type Job<A> = Effect.Effect<A, PartyFailure>;
/**
 * One consistent view of all eligible images for a person.
 *
 * @category models
 * @since 0.0.0
 */
export interface Snapshot {
  readonly generation: number;
  readonly partyId: string;
  readonly revision: number;
  readonly sources: ReadonlyArray<M.Source>;
}
/**
 * Reviewed examples and isolated evaluation groups.
 *
 * @category models
 * @since 0.0.0
 */
export interface Selection {
  readonly dashboard: M.Dashboard;
  readonly reserved: ReadonlyArray<string>;
  readonly selected: ReadonlyArray<M.Assessment>;
}
/**
 * Read eligible source files and recheck the library without graph mutations.
 *
 * **Example** (Read a single eligible item for preview)
 *
 * ```ts
 * import { PartyCurationSource } from "./PartyCuration.service.js"
 * export const run = (service: PartyCurationSource["Service"]) => service.snapshot("P", "A")
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class PartyCurationSource extends Context.Service<
  PartyCurationSource,
  {
    readonly snapshot: (partyId: string, itemId?: string) => Job<Snapshot>;
    readonly recheck: (snapshot: Snapshot) => Job<void>;
  }
>()($I`PartyCurationSource`) {}
/**
 * Resume and conditionally save one party’s curation state.
 *
 * **Example** (Recover saved work for an eligible snapshot)
 *
 * ```ts
 * import { CurationDraft } from "./PartyCuration.service.js"
 * export const run = (service: CurationDraft["Service"]) => (...args: Parameters<CurationDraft["Service"]["resume"]>) => service.resume(...args)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class CurationDraft extends Context.Service<
  CurationDraft,
  {
    readonly resume: (snapshot: Snapshot) => Job<M.Draft>;
    readonly save: (draft: M.Draft) => Job<M.Draft>;
  }
>()($I`CurationDraft`) {}
/**
 * Render crop previews, record decisions and check selection invariants.
 *
 * **Example** (Assemble the split and inspect blocking issues)
 *
 * ```ts
 * import { CurationReview } from "./PartyCuration.service.js"
 * export const run = (service: CurationReview["Service"]) => (...args: Parameters<CurationReview["Service"]["freeze"]>) => service.freeze(...args).dashboard.issues
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class CurationReview extends Context.Service<
  CurationReview,
  {
    readonly preview: (source: M.Source, crop: M.Crop) => Job<M.Preview>;
    readonly decide: (source: M.Source, edit: M.Edit, previewDigest: string | null) => Job<M.Assessment>;
    readonly freeze: (snapshot: Snapshot, draft: M.Draft) => Selection;
  }
>()($I`CurationReview`) {}
/**
 * Publish two validated profiles and report a single private receipt.
 *
 * **Example** (Publish with a fresh library check before completion)
 *
 * ```ts
 * import { TrainingExport } from "./PartyCuration.service.js"
 * export const run = (service: TrainingExport["Service"]) => (...args: Parameters<TrainingExport["Service"]["publish"]>) => service.publish(...args)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class TrainingExport extends Context.Service<
  TrainingExport,
  {
    readonly publish: (
      snapshot: Snapshot,
      selection: Selection,
      confirmation: M.Confirmation,
      recheck: Job<void>
    ) => Job<M.Receipt>;
  }
>()($I`TrainingExport`) {}
