---
type: Exploration
title: Selecting a whole download group
description: How should one action select everything in a Home list group so it can be removed together?
status: active
stage: shape
next: Nothing open. Build and review the pull request.
---

# Selecting a whole download group

The [request](CAPTURE.md) concerns the Home list. Removing a group such as
@allybarian meant selecting each item. The shared selection, toolbar and Remove
dialog already accept any set of items, including those in collapsed groups.
Only the [group header](../../apps/desktop/src/renderer/src/components/download/DownloadHistoryVirtualList.tsx)
lacked a way to use them.

## Settled

- [A checkbox on the header selects the group](decisions/2026-12-24-group-gesture.md).
- [Only finished, failed and cancelled items are selected](decisions/2026-12-24-active-items.md).
- [Files stay on disk unless “Also delete files” is ticked, which deletes every file of an item](decisions/2026-12-24-delete-all-files.md).
- [The frozen history type admits the exact file list](decisions/2026-12-24-history-type.md).

Two defaults follow existing behavior. Every group header gets the checkbox:
profiles, batches, playlists and the posts nested inside them. A group selects
only items that match the current platform and source filters, as Select All does.

## Exact files

A multi-file item shows its first file, a file count and a folder that other items
can share. Its exact files are stored with the task when it [completes](../../packages/downloader-core/src/GalleryDlExecutor.layer.ts),
up to 256 of them. The history list omits them because large replies can exceed the
transport limit. Reading one item now includes them, so removal reads each selected
multi-file item first and then deletes its listed files. Files beyond a shortened or
missing list stay on disk and a message counts them.

## Trail

- 2026-12-24 — Benjamin settled the gesture, active items and file handling.
- 2026-12-24 — Built group selection with [tests](../../apps/desktop/test/renderer-download-group-selection.spec.ts).
- 2026-12-24 — Found that completed items already store their exact files. Benjamin [replaced the file ruling](decisions/2026-12-24-delete-all-files.md).
- 2026-12-24 — Benjamin approved [one added field on the frozen history type](decisions/2026-12-24-history-type.md).
