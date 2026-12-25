---
type: History
title: Party actions outside the Parties RPC
description: What a person does on and around the Parties pages, the MCP route for each action, and what stays open.
---

# Party actions outside the Parties RPC

The [Parties capability map](2026-12-16-parties.md) covers the 37 `PartyRpcs` procedures of 2026-12-18. This ledger covers the 15 procedures added since, and the rest: actions that the window performs through other services, through its own state or by showing something, and tools whose answer or description was not enough to act on.

The census ran on commit `4d36a060`. Four readers compared the window with the tools, a second reader checked each row and one more looked for missing ground. It has 120 rows: 6 were covered, 57 needed several tools, 43 were partial and 14 were missing. Rows with the same route are joined here. The tools live in [`apps/desktop/src/main/mcp/`](../../../apps/desktop/src/main/mcp/).

## Folders

New in the window and in the tools together, after the decisions on [layout](../../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-layout.md), [existing files](../../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-existing-files.md) and [scope](../../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-scope.md).

| Window action | Agent route |
| --- | --- |
| See where new downloads of a party go, with the accounts that have their own folder | `get_party_folders` |
| Choose or clear the folder of a party | `set_party_folder` |
| Clear the folder of one account | `set_party_folder` with `accountId` |
| Move the files that are already there as well | `set_party_folder` with `moveExisting` |
| Move one account or selected files elsewhere | `move_party_media` |

## Mapping queue

One queue in the main process, after the [shared queue decision](../../../explorations/mcp-agent-parity/decisions/2026-12-24-shared-mapping-queue.md). It replaces the window-only loop of the older map.

| Window action | Agent route |
| --- | --- |
| Map all accounts of a party, or every category of one account | `control_map_queue` start with `partyId` or `url` |
| Choose the folder that automatic downloads of this run use | `control_map_queue` start with `destination` |
| See phase, progress, current account, errors and the party a run belongs to | `get_map_queue` |
| Pause, resume, retry failed accounts, cancel or discard | `control_map_queue`, with `runId` so that the action never reaches a run that someone else started since |
| Turn “download what a map finds” on or off | `control_map_queue` set_auto_download, `get_map_queue` autoDownload |
| Map one category of one account | `map_party_account` |
| See that a category needs a sign-in | `get_social_profile` requiresAuth |
| Map OnlyFans chat and purchased tabs | `browser_profile_command` lists them as `sources` with address and category |
| See the posts a finished map found | A scan imports them after the map ends. `refresh_parties` starts it at once. |

## Links and downloads

| Window action | Agent route |
| --- | --- |
| Paste post or media links on a party page | `add_party_links`, with the one-click settings and the folder of the party |
| Undo a paste | `cancel_download` for the ids in `started`, `link_party_media` with `linked=false`, `unlink_party_item` for restored files |
| Paste a profile address | `resolve_party_accounts`, then `preview_party_accounts` and `apply_party_accounts` |
| Link selected downloads, a playlist or a post group | `list_download_history` with `playlistId` or `batchId`, then `link_party_media` |
| Undo a link made from the dialog | `link_party_media` reports `already` and `restored`, which name what to take back |
| Plan downloads for a party, its accounts and listings, then start them | `preview_party_downloads`, then `start_party_downloads` |
| Pause, resume, cancel or retry a planned download | `list_party_download_batches`, then `control_party_downloads` |
| Start a download and link it at once | `download_media` and `download_batch` with `partyIds` |
| Open the party of a history row or subscription | `resolve_party_accounts` with the profile address, then `get_party` |
| Follow a profile with categories and an interval | `create_subscription` and `update_subscription` |
| Read what failed in a batch download | `list_party_download_batches` with `id` returns failed and active posts with task ids |
| Read the notice about Parties before deleting history or a file | The deletion tools say what stays in Parties and what becomes unavailable |

## Library, viewer and curation

| Window action | Agent route |
| --- | --- |
| See the profile picture | `get_party_picture` returns an image. `find_parties` and `get_party` report `hasPortrait` instead of the data. |
| Look at a file, play a video | `get_party_media` returns a checked path |
| Review a library page by answer | `list_party_appearances` and `list_party_library` with `verdict` |
| Verify a file before the first edit | `verify_party_item`. The pending answer names it. |
| Look at a crop with its size and warnings | `preview_party_crop` returns an image and the measurements |
| Read coverage gaps, caption problems and what blocks the export | `get_party_curation` |
| Run the quality check over all originals | `check_party_curation_quality` |
| Check the files of a party, stop or resume the check | `scan_party_health`, then `get_party_health` |
| Download posts with missing files again | `preview_party_recovery`, then `apply_party_recovery` |
| Page the coverage table of the file check | `get_party_health` with `includeSources` and `sourcesOffset` |
| Restore the backup after a warning | `run_party_recovery` restore requires `confirm=true` |
| See what a long move or recovery did after a timeout | `get_party_status` maintenance and recentMaintenance |
| Keep reading a long list while the library changes | Cursors continue and answers carry `changed=true` |
| Follow the usual path from a new party to its files | Prompt `grow_party_library` |

## Window-only

| Window action | Reason |
| --- | --- |
| Gallery thumbnails, zoom, theater, page layout | Presentation only. An agent opens the file. |
| Open a party page from a shortcut | Navigation. The agent reads the party instead. |
| Notices and toasts | The tool answer carries the same facts. |

## Open

| Gap | Where it belongs |
| --- | --- |
| Install an AI skill from GitHub, import a skill file or ZIP, change which skills transcripts show | [Step 12](../PLAN.md). Saving a prompt works through `manage_ai_settings`. |
| Read the AI credit history, cancel a pending credit reservation | [Step 12](../PLAN.md) |
| Learn of a finished map, batch or scan without polling | [Step 15](../PLAN.md) |
| Look up the parties of a download, or the links that still wait | Not in the window either. `get_party_item_details` answers it from the party side. |
| Rename, merge or delete a party, change its kind | Not in the window either |

## Limits

- The queue keeps one run. A second start is refused while a run is active or paused.
- `recentMaintenance` lives in memory and is empty after a restart.
- `create_task` takes no `partyIds`. Link its task with `link_party_media`.
- While two parties hold accounts with the same name on a site, neither account's own folder can change. Joining or unlinking one of them frees the name.
- `control_map_queue` refuses addresses that contain a sign-in and addresses that no mapper supports.
- Error texts and logs hide the user name and password of an address. A password with a plain space or quotation mark can stay readable, and so can one with an encoded "/", "?" or "#" inside an address that is itself encoded.
