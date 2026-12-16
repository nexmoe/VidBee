---
type: Decision
title: "Confirm permitted use once for the exact selection and both profiles"
date: 2026-12-16
state: answered
options:
  - "Confirm once for the exact selection before exporting both profiles. Record the confirmation in the local receipt and ask again if the selected material or intended use changes. This keeps the check specific without per-file paperwork."
  - "Record allowed use by party and source. Block any sample without a matching record. This supports mixed permissions but adds a rights-management workflow."
  - "Keep permission tracking outside VidBee. Show the selected sources for review with no stored confirmation or export gate. This keeps the app simpler and leaves the audit trail elsewhere."
recommended: "Confirm once for the exact selection before exporting both profiles. Record the confirmation in the local receipt and ask again if the selected material or intended use changes. This keeps the check specific without per-file paperwork."
chose: benjamin
asked: dialog
answer: "Confirm once for the exact selection before exporting both profiles. Record the confirmation in the local receipt and ask again if the selected material or intended use changes. This keeps the check specific without per-file paperwork."
---

## Question

How should the first release handle permission to use the selected likeness and images for training?

## Answer

Confirm once for the exact selection before exporting both profiles. Record the confirmation in the local receipt and ask again if the selected material or intended use changes. This keeps the check specific without per-file paperwork.

## Rationale

A positive appearance verdict identifies a person in the file. The graph also records who published a post (`apps/desktop/src/main/lib/parties/PartyGraph.ts:295-305,347-350`). Neither establishes permitted use. One selection-specific confirmation is easy to review. Per-source records support granular controls at additional cost, while external tracking gives VidBee no confirmation history. An operator confirmation records a judgment and cannot independently establish rights.

## Reverse

Supersede this decision and revise the export and receipt schemas. Do not backfill permission confirmations for previous exports.
