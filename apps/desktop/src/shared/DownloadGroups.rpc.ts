import { OnlyFansRecoveryRequestSchema, OnlyFansRecoveryViewSchema } from "@vidbee/downloader-core/onlyfans-profile";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { DesktopOperationError } from "./DesktopOperation.errors.js";
import { DownloadGroupsResume, DownloadGroupsResumed } from "./DownloadGroups.model.js";

/**
 * Commands for a group of downloads that share one cause of failure.
 *
 * **Example** (Find the command behind the Resume button)
 *
 * ```ts
 * import { DownloadGroupsRpcs } from "./DownloadGroups.rpc.js"
 * DownloadGroupsRpcs.requests.has("DownloadGroups.Resume") // => true
 * ```
 *
 * @category rpc
 * @since 0.0.0
 */
export const DownloadGroupsRpcs = RpcGroup.make(
  Rpc.make("DownloadGroups.OnlyFansRecovery", {
    payload: OnlyFansRecoveryRequestSchema,
    success: OnlyFansRecoveryViewSchema,
    error: DesktopOperationError,
  }),
  Rpc.make("DownloadGroups.Resume", {
    payload: DownloadGroupsResume,
    success: DownloadGroupsResumed,
    error: DesktopOperationError,
  })
);
