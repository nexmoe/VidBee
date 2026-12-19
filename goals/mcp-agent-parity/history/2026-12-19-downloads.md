---
type: History
title: Downloads, History and Files action ledger
description: Renderer procedures, equivalent MCP calls and open gaps for the second parity slice.
---

# Downloads, History and Files

Each row names the procedure after its group prefix in `apps/desktop/src/shared/*.rpc.ts`. Count each legacy history-service or file-system-service handler with its corresponding RPC once. Tool names refer to `apps/desktop/src/main/mcp/`. A match describes the action, without claiming every optional argument or event is covered.

## Downloads

| Procedure | Agent route or gap |
| --- | --- |
| StartDownload | `download_media` or `create_task` |
| StartPlaylistDownload | Gap. `download_batch` queues individual URLs without playlist identity. |
| GetActiveDownloads | `list_tasks` with status filters |
| GetQueueStatus | `get_queue_stats` |
| PauseDownload | `manage_task` pause |
| ResumeDownload | `manage_task` resume |
| RetryDownload | `manage_task` retry |
| CancelDownload | Partial. `manage_task` cancel requires a persisted queue task. The window can also cancel a pending ID while metadata loads, before queue admission. |
| CancelAllDownloads | Gap. Cancelling individual IDs can miss a concurrent admission. |
| UpdateDownloadInfo | Partial. `manage_task` rename covers title changes. |
| GetVideoInfo | Partial. `inspect_media_engine` formats |
| GetVideoInfoWithCommand | Partial. Keep execution arguments and credentials out of agent replies. |
| GetPlaylistInfo | `inspect_media_engine` playlist |
| ResolveUrl | Gap. No standalone resolution tool. |
| ListMappingJobs | `list_mapping_jobs` lists queued and running Instagram and social category jobs. |
| CancelMappingJob | `cancel_mapping_job` stops one job by opaque ID. |
| ListSocialProfiles | `list_social_profiles` |
| GetSocialProfile | `get_social_profile` |
| MapSocialProfile | `map_social_profile` |
| StopSocialProfile | `stop_social_profile` |
| OpenSocialProfileLogin | `open_social_profile_login` opens the human sign-in surface. |
| DownloadSocialProfileItems | `download_social_profile_items` |
| InspectSocialMedia | `inspect_social_media` |
| DownloadSocialMedia | `download_social_media` |
| ListInstagramProfiles | `list_instagram_profiles` |
| InspectInstagramProfile | `inspect_instagram_profile` |
| CancelInstagramProfileMapping | `stop_instagram_profile` for a whole profile |
| StartInstagramProfileDownload | `download_instagram_profile` |
| ListOnlyFansProfiles | `list_browser_profiles` onlyfans |
| OnlyFansProfileCommand | `browser_profile_command` onlyfans |
| DownloadOnlyFansProfile | `download_browser_profile` onlyfans |
| ListFanslyProfiles | `list_browser_profiles` fansly |
| FanslyProfileCommand | `browser_profile_command` fansly |
| DownloadFanslyProfile | `download_browser_profile` fansly |
| Watch | Partial. Poll `get_task` or `list_tasks` for current state. Intermediate events can be lost. |
| WatchDeeplink | Gap. Window receives single or playlist URLs. No replay channel. |

Each page reflects the live queue. An earlier job leaving can shift a later job behind the offset. Restart at offset 0 before concluding a job is missing. After `map_party_account`, match profile URL and category before cancelling a job. A job disappearing can mean completion, cancellation or failure. Read the saved map for the outcome. Browser maps use `browser_profile_command` get or stop. The restartable batch queue added in PR #45 belongs to the renderer. Its saved checkpoints and deferred downloads remain a separate gap. Agents still queue downloads explicitly per the [Party decision](2026-12-16-parties.md#window-only).

## History

| Procedure | Agent route or gap |
| --- | --- |
| GetHistory | `list_download_history` paginates and omits raw commands and logs. |
| GetHistoryCount | Partial. Unfiltered `list_download_history` returns a total for projected items. Read filtered totals for `completed`, `error` and `cancelled`. The host also returns `active`, currently zero because it counts only terminal library rows before projection. Separate filtered reads can drift. |
| GetHistoryById | Partial. Search by ID and verify exact equality across pages. |
| AddHistoryItem | Host persistence. No independent window action found. |
| RemoveHistoryItem | Partial. `manage_task` remove retains files for queue tasks. Check history-only records separately. |
| RemoveHistoryItems | Gap. No bulk history operation. |
| RemoveHistoryByPlaylistId | Gap. Preserve playlist grouping. |
| ClearHistory | Gap. Keep removal separate from deleting files. |

## Files

| Procedure | Agent route or gap |
| --- | --- |
| GetDefaultDownloadPath | Verify resolved fallback separately from the saved preference. |
| FileExists | Gap. No standalone check. |
| DeleteFile | Gap. Keep physical deletion distinct from removing history. |
| OpenFile | Window launch. Review allowed media types before exposing external handlers. |
| OpenFileLocation | Window-only file manager selection. |
| OpenExternal | Window-only browser launch. |
| OpenMacFilesAndFoldersSettings | Window-only OS permissions surface. |
| CopyFileToClipboard | Window-only clipboard. |
| ReadClipboardFilePaths | Window-only clipboard. Agents supply paths directly. |
| SelectDirectory | Window-only picker. Accept absolute paths on consuming actions. |
| SelectFile | Window-only picker. Accept absolute paths on consuming actions. |
| SelectMediaFiles | Window-only picker. Verify multi-file admission separately. |
| SaveTextFile | Partial. Content-specific exports exist. Check remaining text sources. |
| SaveMarkdownPdf | Gap. Verify PDF rendering and explicit destination. |
| SaveBinaryFile | Gap. Inventory producing actions before exposing writes. |
| SaveImageCopy | Gap. Verify source and destination safeguards. |
| SaveSplitShareImage | Partial. Check split output against `export_caption_share_image`. |
| ShareFile | Window-only native share target selection. |
| ShowDownloadCompletedNotification | Window notification. Agent can inspect task completion. |
| ValidateCookiesFile | Gap. Return validation state only, never cookie contents. |

## Verification

Compared the ledger against distinct procedure names in each RPC source. The rows match all 36 Downloads, 8 History and 20 Files names exactly once. The social MCP spec exercises paging, selected-ID cancellation, a stale ID, invalid input and pre-aborted requests with a stubbed host.

Two fresh, offline Linux unpacked profiles ran a focused probe using the golden launcher, client and normalizer. The first recorded three responses and the second matched them. The tool list grew from 105 to 107 with all previous definitions unchanged. The fixture returned an empty page and false for a missing job. A running network map was outside this check.
