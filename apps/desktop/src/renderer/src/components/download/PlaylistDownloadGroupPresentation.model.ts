import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Arr from "effect/Array";
import { dual } from "effect/Function";
import { isPausedRecord } from "../../lib/DownloadNotices.model.js";

type DownloadRecordShape = {
  readonly id: string;
  readonly status?: string;
  readonly progress?: { readonly percent?: number | null } | null;
};

type DownloadLivePatch = {
  readonly progress?: { readonly percent?: number | null } | null;
};

const aggregatePlaylistGroupPercentBody = (
  records: readonly DownloadRecordShape[],
  patches: ReadonlyMap<string, DownloadLivePatch>,
  totalCount: number
): number => {
  const totalProgress = Arr.reduce(records, 0, (sum, record) => {
    if (record.status === "completed") {
      return sum + 1;
    }
    const patch = patches.get(record.id);
    const percent = patch?.progress?.percent ?? record.progress?.percent;
    if (percent !== undefined && percent !== null && percent > 0) {
      return sum + Math.min(percent, 100) / 100;
    }
    return sum;
  });
  return totalCount > 0 ? Math.min((totalProgress / totalCount) * 100, 100) : 0;
};

/**
 * Sum structural completion with live percents for a playlist header.
 *
 * **Example** (One completed of two)
 *
 * ```ts
 * import { aggregatePlaylistGroupPercent } from "./PlaylistDownloadGroupPresentation.model.js"
 * void aggregatePlaylistGroupPercent
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const aggregatePlaylistGroupPercent: {
  (
    records: readonly DownloadRecordShape[],
    patches: ReadonlyMap<string, DownloadLivePatch>,
    totalCount: number
  ): number;
  (
    patches: ReadonlyMap<string, DownloadLivePatch>,
    totalCount: number
  ): (records: readonly DownloadRecordShape[]) => number;
} = dual(3, aggregatePlaylistGroupPercentBody);

/**
 * Active statuses counted toward the playlist header progress chip.
 *
 * **Example** (Pending is active)
 *
 * ```ts
 * import { playlistGroupActiveStatuses } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupActiveStatuses.includes("pending") // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const PlaylistGroupActiveStatus = LiteralKit(["downloading", "processing", "pending"]);
/**
 * Literal values for {@link PlaylistGroupActiveStatus}.
 *
 * **Example** (Pending is active)
 *
 * ```ts
 * import { playlistGroupActiveStatuses } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupActiveStatuses.includes("pending") // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const playlistGroupActiveStatuses = PlaylistGroupActiveStatus.literals;

/**
 * Whether a record counts as actively downloading for the group header.
 *
 * **Example** (Downloading row)
 *
 * ```ts
 * import { playlistGroupRecordIsActive } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupRecordIsActive("downloading") // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistGroupRecordIsActive = (status: string | undefined): boolean =>
  status !== undefined && Arr.some(playlistGroupActiveStatuses, (active) => active === status);

/**
 * The status a group header counts for a row. The queue reports a paused download as pending, so the header has to
 * tell the two apart.
 *
 * **Example** (A paused row)
 *
 * ```ts
 * import { playlistGroupRecordStatus } from "./PlaylistDownloadGroupPresentation.model.js"
 * playlistGroupRecordStatus({ status: "pending", internalStatus: "paused" }) // => "paused"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const playlistGroupRecordStatus = (record: Parameters<typeof isPausedRecord>[0]): string =>
  isPausedRecord(record) ? "paused" : record.status;

/**
 * Per-status counts for a group header. The buckets always add up to `total`:
 * statuses the header has no word for land in `other`, and members the group
 * expects but has not listed yet (a playlist still being expanded) land in
 * `notStarted`.
 *
 * **Example** (Every member is counted)
 *
 * ```ts
 * import { summarizePlaylistGroup } from "./PlaylistDownloadGroupPresentation.model.js"
 * summarizePlaylistGroup({ statuses: ["completed", "cancelled"], totalCount: 3 }).notStarted // => 1
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export type PlaylistGroupSummary = {
  readonly total: number;
  readonly completed: number;
  readonly active: number;
  readonly paused: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly other: number;
  readonly notStarted: number;
};

/**
 * Count a group's members by status so the header can account for every one.
 *
 * **Example** (Cancelled items are no longer dropped)
 *
 * ```ts
 * import { summarizePlaylistGroup } from "./PlaylistDownloadGroupPresentation.model.js"
 * summarizePlaylistGroup({ statuses: ["completed", "error", "cancelled", "pending"], totalCount: 4 })
 * // => { total: 4, completed: 1, active: 1, paused: 0, failed: 1, cancelled: 1, other: 0, notStarted: 0 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const summarizePlaylistGroup = (input: {
  readonly statuses: ReadonlyArray<string | undefined>;
  readonly totalCount: number;
}): PlaylistGroupSummary => {
  const counts = Arr.reduce(
    input.statuses,
    { active: 0, cancelled: 0, completed: 0, failed: 0, other: 0, paused: 0 },
    (sum, status) => {
      if (status === "completed") {
        return { ...sum, completed: sum.completed + 1 };
      }
      if (status === "error") {
        return { ...sum, failed: sum.failed + 1 };
      }
      if (status === "cancelled") {
        return { ...sum, cancelled: sum.cancelled + 1 };
      }
      if (status === "paused") {
        return { ...sum, paused: sum.paused + 1 };
      }
      if (playlistGroupRecordIsActive(status)) {
        return { ...sum, active: sum.active + 1 };
      }
      return { ...sum, other: sum.other + 1 };
    }
  );
  const listed = input.statuses.length;
  const total = Math.max(listed, Number.isFinite(input.totalCount) ? Math.trunc(input.totalCount) : 0);
  return { ...counts, notStarted: total - listed, total };
};
