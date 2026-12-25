---
type: Brief
title: OnlyFans file recovery and visible progress
description: Confirmed first slice for the desktop mapper and checker.
---

## Problem

The dialog can present historical downloads as present, with no obvious way to recover missing files. A single check can show zero finished accounts for the whole run. See [the findings](research/01-status.md).

## Appetite

One desktop repair covering the OnlyFans dialog, its queue and local file checks. Prove the flow with synthetic profiles, a temporary directory and a controlled mapping clock.

## Sketch

Check the open profile promptly on open and on demand, independently of the background sweep. Match by source and media ID across recorded destinations and replacements. Show Present only with evidence, Missing for confirmed absence, and Checking, Unverified or Storage unavailable otherwise. Show the recorded path when known. Keep access eligibility separate. Explain why an item cannot be restored.

[Restore missing](decisions/2026-12-25-restore.md) opens a counted selection. Preserve download history. Automatic downloads stay new-only.

[Queue selected downloads and restorations](decisions/2026-12-25-queue.md) immediately. Save the source, selected IDs, action and destination outside the dialog. Show “Waiting for browser” and allow cancellation. Closing the dialog must leave submitted work intact.

After browser release, recheck access, file evidence and existing tasks before starting each transfer. Avoid duplicates even when automatic downloads overlap. Show queued, skipped and failed counts with a reason for each skipped or failed item. Keep results available when the dialog reopens.

For one profile show the active source, pages read this run, total known items and time since the last response. Show waiting before the first response. Keep finished account counts for batches. Explain pauses, partial results and errors with the applicable resume, cancel or retry action. Preserve the existing eight-minute idle and two-hour overall mapping loop limits while testing no-response behavior.

## Rabbit holes

A changed destination or unavailable drive can mimic deletion. A previously saved map can have many items before the first response. Test both. Reproduce failures before attributing the screenshot to a particular cause.

## No-gos

No global storage crawl, deletion of history, automatic restoration, access changes or live profile experiments. Defer other platforms to avoid changing unrelated workflows. Regression-test shared Fansly paths.

## Map

Goal [onlyfans-mapper-recovery](../../goals/onlyfans-mapper-recovery/SPEC.md). First slice follows one saved item removed from a temporary directory while a single profile check runs.

- File evidence in apps/desktop/src/main/lib/legacy/DownloadReconciliation.driver.ts and task-queue-host.ts. NET-NEW scoped verification before the global pass ends.
- Profile state and recovery in packages/browser-capture/src/BrowserProfiles.layer.ts. NET-NEW explicit file status in packages/downloader-core/src/onlyfans-profile.ts.
- Progress in apps/desktop/src/main/lib/parties/PartyMapQueue.ts and renderer ProfileMapBatchStatus.tsx. NET-NEW per-run activity.
- Selection in packages/ui/src/components/ui/onlyfans-profile-dialog.tsx. NET-NEW counted restore flow and waiting state.
- NET-NEW desktop ownership of pending selections between apps/desktop/src/renderer/src/components/download/DownloadDialog.tsx and the browser queue in packages/browser-capture/src/BrowserProfiles.layer.ts.
- Extend apps/desktop/test/parties/DownloadReconciliation.spec.mjs and ProfileMapQueue.spec.ts. NET-NEW dialog integration test for delayed responses, closing and reopening, duplicate selections, cancellation, restoration and a file reappearing before release.
