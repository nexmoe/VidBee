---
type: Decision
title: Deleting files is off by default and covers every file of an item
date: 2026-12-24
state: answered
chose: benjamin
asked: dialog
options:
  - "Delete all their files"
  - "Keep files and say so"
  - "Ship now, delete later"
recommended: "Delete all their files"
answer: "Default no delete files. Just like the regular delete"
supersedes: ["explorations/download-group-selection/decisions/2026-12-24-multi-file-items"]
---

## Question

Completed multi-file items do store their exact files. What should “Also delete files” do for them?

## Answer

Benjamin answered in his [own words](../CAPTURE.md). The option stays off, so removal keeps files on disk. Ticking it deletes every listed file of an item, as a regular delete does for a single file.

## Rationale

The [earlier ruling](2026-12-24-multi-file-items.md) assumed the app stored only a count. The 191 multi-file items in the library at the time all had a complete list, and no path belonged to two items. Keeping the files would leave the option without effect on most of a profile group. A list is capped at 256 files, so the dialog result reports any file it could not delete.

Later review showed that restoring a gallery or downloading it twice does put one file in two items. A file that a remaining item records is kept and reported. The same holds when that item's list is incomplete and the file is in its folder, or when the same link is still downloading. A failed or cancelled item without a recorded file deletes nothing.

## Reverse

Skip multi-file items when deleting files. The off-by-default option and single-file deletion are unaffected.
