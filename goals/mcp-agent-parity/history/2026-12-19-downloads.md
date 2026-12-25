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
| StartPlaylistDownload | `start_playlist_download` queues the whole playlist, a one-based inclusive range or chosen entry IDs as one group, up to 5000 entries per call. The reply lists the first 100 downloads and counts all of them. queuedCount counts new downloads and existingCount those that a task already had; if they add up to less than totalCount, the rest was not queued. |
| GetActiveDownloads | `list_active_downloads` pages live tasks and pending metadata IDs independently. Restart paging when a job appears to be missing. |
| GetQueueStatus | `get_download_queue_status` returns the host’s running and queued counts. |
| PauseDownload | `manage_task` pause |
| ResumeDownload | `manage_task` resume |
| RetryDownload | `manage_task` retry |
| CancelDownload | `cancel_download` handles both queue tasks and IDs awaiting metadata. |
| CancelAllDownloads | `cancel_all_downloads` requires explicit confirmation and uses the host snapshot. |
| UpdateDownloadInfo | `manage_task` rename persists title changes. The compatibility patch handler only logs and drops input. No renderer action currently calls it. |
| GetVideoInfo | `get_video_info` pages formats and returns selected metadata. |
| GetVideoInfoWithCommand | `get_video_info` with diagnostics uses the command probe. Raw commands, logs and credentials stay private. |
| GetPlaylistInfo | `get_playlist_info` pages entries for selection by ID or original index. Ranges match those indexes even when unresolved entries leave gaps. |
| ResolveUrl | `resolve_download_url` expands TikTok short links and returns the public URL with selected video and playlist query fields. |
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
| Watch | `get_task` and `list_active_downloads` provide current state. Event replay remains in step 15. |
| WatchDeeplink | Event replay in step 15. This transient event cannot be recovered by reading queue state. |

Each page reflects the live queue. An earlier job leaving can shift a later job behind the offset. Restart at offset 0 before concluding a job is missing. After `map_party_account`, match profile URL and category before cancelling a job. A job disappearing can mean completion, cancellation or failure. Read the saved map for the outcome. Browser maps use `browser_profile_command` get or stop. The restartable batch queue added in PR #45 belonged to the renderer until 2026-12-24. The main process now keeps it, and agents follow and control it with `get_map_queue` and `control_map_queue`. See the [Party actions](2026-12-24-party-actions.md#mapping-queue).

## History

| Procedure | Agent route or gap |
| --- | --- |
| GetHistory | `list_download_history` paginates and omits raw commands and logs. |
| GetHistoryCount | `get_download_history_count` reads active, completed, error, cancelled and total together before projection. |
| GetHistoryById | `get_download_history_item` returns exact terminal metadata, omitting source URLs, commands and logs. |
| AddHistoryItem | Host no-op. The queue persists library items and the compatibility handler only warns. |
| RemoveHistoryItem | `remove_download_history_item` removes a terminal record and keeps its media. |
| RemoveHistoryItems | `remove_download_history_items` handles up to 100 IDs per call. |
| RemoveHistoryByPlaylistId | `remove_download_history_by_playlist` uses the exact playlist ID. |
| ClearHistory | `clear_download_history` requires confirmation and the current total. A same-count replacement cannot be detected by this check. |

## Files

| Procedure | Agent route or gap |
| --- | --- |
| GetDefaultDownloadPath | `get_default_download_path` resolves the platform or portable default independently of the saved preference. |
| FileExists | `file_exists` checks an absolute local path. |
| DeleteFile | `preview_delete_download_file` then `delete_download_file` with the returned filePath as expectedPath, revision and explicit confirmation. One call covers every recorded file of the download, as in the window. Files that another item or a running download still uses stay and are listed in keptFiles. Repeat per download for selections. The history record goes last, and only when no file failed. |
| OpenFile | `open_download_file` launches the default handler for a completed library media file at the user’s request. |
| OpenFileLocation | Window-only file manager selection. |
| OpenExternal | Window-only browser launch. |
| OpenMacFilesAndFoldersSettings | Window-only OS permissions surface. |
| CopyFileToClipboard | Window-only clipboard. |
| ReadClipboardFilePaths | Window-only clipboard. Agents supply paths directly. |
| SelectDirectory | Window-only picker. Accept absolute paths on consuming actions. |
| SelectFile | Window-only picker. Accept absolute paths on consuming actions. |
| SelectMediaFiles | Window-only picker. `import_media` accepts up to 50 absolute audio or video paths. |
| SaveTextFile | `export_transcript` with saveToFile, `export_skill_result` as Markdown and `export_skill_document` for configured skills. |
| SaveMarkdownPdf | `export_skill_result` as PDF for a saved assistant reply. |
| SaveBinaryFile | `export_caption_share_image` or `export_skill_result` in long PNG mode. |
| SaveImageCopy | `save_edited_image_copy` takes an edited PNG/JPEG path, re-encodes the image and saves a numbered copy next to the original. |
| SaveSplitShareImage | `export_caption_share_image` or `export_skill_result` with imageMode pages writes numbered PNGs to a new folder. |
| ShareFile | Window-only native share target selection. |
| ShowDownloadCompletedNotification | Window notification. Agent can inspect task completion. |
| ValidateCookiesFile | `validate_cookies_file` returns validity and an optional reason without contents. |

### File and history safeguards

All history removals require confirmation. They can remove dependent transcripts and prompt runs while retaining media. When a user requests physical deletion, review the exact path first, especially for imported originals or files shared by multiple records. The tool rejects non-regular files, symlinks and stale previews. It reports a failed history cleanup separately after a successful file deletion. A missing file can be handled with history-only removal.

Deletion moves the selected directory entry into a private sibling folder and checks its identity again before removal. If deletion fails or the moved file differs, restoration uses a hard link to avoid overwriting a new arrival. If that fails, the error gives the recovery path and history stays intact. After an interrupted operation, check for a sibling `.vidbee-delete-*` folder before removing history.

Text, PDF and share-image exporters accept an optional absolute directory and keep their existing unique names. Without a directory they use the library Exports folder. The image editor always saves beside the source. Native file pickers, clipboard actions, notifications and OS share sheets stay in the window.

## Mapping queue verification (earlier slice)

Compared the ledger against distinct procedure names in each RPC source. The rows match all 36 Downloads, 8 History and 20 Files names exactly once. The social MCP spec exercises paging, selected-ID cancellation, a stale ID, invalid input and pre-aborted requests with a stubbed host.

Two fresh, offline Linux unpacked profiles ran a focused probe using the golden launcher, client and normalizer. The first recorded three responses and the second matched them. The tool list grew from 105 to 107 with all previous definitions unchanged. The fixture returned an empty page and false for a missing job. A running network map was outside this check.

## Downloads, History and Files verification

The ledger test checks each of the 64 RPC names exactly once and verifies the referenced tools against packaged discovery. Discovery grew from 111 to 133 tools. Three existing export tools gained an optional destination directory.

An isolated Linux unpacked profile matched discovery and 22 new response fixtures. A separate loopback exercise read video metadata with both probe modes, admitted and completed two playlist entries, removed their grouped history and cancelled two active jobs with zero failures. Disposable media checks covered history removal with the file retained, rejection of a stale file revision, confirmed deletion with history cleanup and clearing history with the current count.

The same exercise wrote a transcript, a skill document, a Markdown reply, a PDF and paginated caption PNGs to a supplied directory. Native application launch, successful image editing and authenticated remote services were outside this packaged check. The clear guard checks the total only. A replacement that preserves the count is invisible to it.

The packaged Linux MCP subset passed all 236 comparisons after waiting for the synthetic queue and Party scan to settle. Local ASR models were outside this subset.
