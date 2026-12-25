---
type: Research
title: What the mapper and checker count
description: Source and test evidence from adc92cef and limits of the screenshot.
---

The screenshot shows 106 mapped items, 37 selected, and the Posts step active.
It cannot establish how long the step ran or whether the displayed items were
found during this run. No live profile was inspected.

- packages/ui/src/components/ui/onlyfans-profile-dialog.tsx renders downloaded as Completed, even for an unavailable item. It gates checkboxes on availability and submission on busy, mapping and selection size. The selected count can survive refreshes.
- packages/browser-capture/src/BrowserProfiles.layer.ts projects a missing file onto a copy. The persisted flag records history. apps/desktop/src/main/lib/legacy/DownloadReconciliation.driver.ts waits for an entire first pass before reporting any missing file. The PartyHost.entry.ts loop sleeps five seconds before each page of up to eight completed tasks. Unknown, inaccessible and present can all leave Completed on screen.
- apps/desktop/test/parties/DownloadReconciliation.spec.mjs covers a deleted file after reconciliation, manual restoration, duplicate prevention and newOnly skipping it. Check before the first pass, with changed destinations, absent receipts and disconnected storage too.
- apps/desktop/src/main/lib/parties/PartyMapQueue.ts counts complete entries. ProfileMapBatchStatus.tsx shows this batch count even for one profile. The legacy PartyMapQueue.driver.ts polls while mapping and requires a complete map for automatic downloads. ProfileMapQueue.spec.ts covers pause and cancellation. Test no-progress and recovery paths with synthetic input.

BrowserProfiles.layer.ts resets pages at map start. The response handler increments
pages and refreshes lastResponse after reading a matching payload. The scroll
loop has an eight-minute inactivity guard and a two-hour deadline. Neither
guarantees that cleanup and pending response handlers have finished. Use the
current run's page activity for progress. Never use a saved item's age or
the profile's persisted updatedAt as evidence of a live response.
