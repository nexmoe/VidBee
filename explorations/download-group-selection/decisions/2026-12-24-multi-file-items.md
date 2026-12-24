---
type: Decision
title: Multi-file items keep their files on removal
date: 2026-12-24
state: superseded
superseded_by: ["explorations/download-group-selection/decisions/2026-12-24-delete-all-files"]
chose: benjamin
asked: dialog
options:
  - "Keep files and say so"
  - "Full deletion now"
  - "Leave as is"
recommended: "Keep files and say so"
answer: "Keep files and say so"
---

## Question

What should “Also delete files” do for items that contain several files?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). Bulk removal skips the files of multi-file items and the dialog states how many are affected. Single-file items are still deleted.

## Rationale

These items record a count and a folder that others can share, so the app cannot tell which files belong to which item. Bulk removal deleted at most one file per item and reported success. Full deletion needs downloader and storage changes and could not cover existing items. Leaving it alone would repeat the partial deletion across whole groups.

## Reverse

Record exact files for each item, then delete that list when the option is ticked. Items without a list should keep the current rule.
