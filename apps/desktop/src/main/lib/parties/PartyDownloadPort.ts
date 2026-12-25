import type { FailureCause } from "@vidbee/downloader-core/DownloadFailure.model";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { PartyFailure } from "../../../shared/Parties.model.js";
import type { PartyServices } from "./PartyServices.js";
/**
 * One mapped post or recovery receipt with local coverage evidence.
 * @category models
 * @since 0.0.0
 */
export type Candidate = {
  readonly member?: string;
  readonly partial: boolean;
  readonly key: string;
  readonly partyId: string;
  readonly accountId: string;
  readonly mappedId: string;
  readonly site: string;
  readonly profile: string;
  readonly listing: string;
  readonly post: string;
  readonly url: string;
  readonly media: "image" | "video" | "mixed" | "unknown";
  readonly bytes: number | null;
  readonly receipt: string | null;
  readonly saved: number | null;
  readonly kind: "new" | "missing" | "partial" | "excluded" | "unavailable";
};
/**
 * Destination and observed volume at confirmation.
 * @category models
 * @since 0.0.0
 */
export type Target = { readonly path: string; readonly free: number | null; readonly volume: string };
/**
 * Queue state or a reason to hold further work. `repeated` is a download that waits in the queue, because others of
 * its site failed for the same reason again and again.
 * @category models
 * @since 0.0.0
 */
export type Outcome =
  | "queued"
  | "completed"
  | "failed"
  | "skipped"
  | "storage"
  | "space"
  | "network"
  | "session"
  | "rate"
  | "repeated"
  | "unavailable";
/**
 * Read-only eligibility and capacity snapshot.
 * @category models
 * @since 0.0.0
 */
export type Prepared = {
  readonly members?: ReadonlyArray<string>;
  readonly state: "eligible" | "duplicate" | "unavailable";
  readonly target: Target;
};
/**
 * Adapter to the desktop queue and physical storage.
 * @category models
 * @since 0.0.0
 */
export type DownloadPort = {
  readonly begin?: () => void;
  readonly prepare: (app: PartyServices, row: Candidate) => Effect.Effect<Prepared, PartyFailure>;
  readonly admit: (
    app: PartyServices,
    row: Candidate,
    target: Target,
    taskId: string,
    retry: boolean
  ) => Effect.Effect<Outcome, PartyFailure>;
  readonly status: (taskId: string) => Outcome;
  /** Why a download failed, when other posts of its site can fail for the same reason. */
  readonly cause: (taskId: string) => Option.Option<FailureCause>;
  /** The user goes on with these downloads, so what the queue counted for their groups no longer holds. */
  readonly startOver?: (taskIds: ReadonlyArray<string>) => Effect.Effect<void>;
};
