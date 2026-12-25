import { withMountedClient } from "./PartyClient.entry.js";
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
