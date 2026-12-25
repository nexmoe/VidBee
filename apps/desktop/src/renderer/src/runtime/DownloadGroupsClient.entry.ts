import { withMountedClient } from "./PartyClient.entry.js";
import type { OnlyFansRecoveryRequest, OnlyFansRecoveryView } from "@vidbee/downloader-core/onlyfans-profile";
import type { DownloadGroupsResume, DownloadGroupsResumed } from "../../../shared/DownloadGroups.model.js";

/**
 * Retry the downloads of these groups that failed for one cause and continue those that wait for it.
 *
 * **Example** (Resume one profile batch)
 * ```ts
 * import { resumeDownloadGroups } from "./DownloadGroupsClient.entry.js"
 * export const resume = () => resumeDownloadGroups({ cause: "browser-check", groups: ["batch:vsco-1"] })
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const resumeDownloadGroups = (request: DownloadGroupsResume): Promise<DownloadGroupsResumed> =>
  withMountedClient((client) => client["DownloadGroups.Resume"](request));

/**
 * Check local files or submit a selection to the desktop browser queue.
 *
 * **Example** (Read pending selections)
 * ```ts
 * import { onlyFansRecovery } from "./DownloadGroupsClient.entry.js"
 * export const read = (url: string) => onlyFansRecovery({ url, action: "status" })
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const onlyFansRecovery = (request: OnlyFansRecoveryRequest): Promise<OnlyFansRecoveryView> =>
  withMountedClient((client) => client["DownloadGroups.OnlyFansRecovery"](request));
