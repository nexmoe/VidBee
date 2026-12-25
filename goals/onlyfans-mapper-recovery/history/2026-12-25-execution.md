---
type: History
title: Desktop repair execution
description: Launch request, fixture reproduction and verification evidence.
---

## Launch

Benjamin requested “Execute the onlyfans-mapper-recovery goal & see it through to completion.” This follows the completed planning checkpoint. Implementation began on fork main 5403c588.

## Reproduction

In an isolated variant of DownloadReconciliation.spec.mjs a saved temporary file was deleted before the next background step. The profile still returned downloaded true. The same test confirmed that running the step changed the projection and preserved the saved receipt. The browser fixture also retained its partial map when stopped without a feed response. Three focused cases passed. This reproduces the symptoms without identifying the state of the owner's files.

## Scope

Use the desktop process for pending selections and their results so closing a dialog cannot discard them. A full application restart ends this session. File checks examine receipts for the requested source across destinations. The owner's running application and profile are outside test scope.

## Host and queue verification

- With a temporary file removed during a simulated map, the selection stayed pending without a renderer. Releasing the browser queued exactly one recovery and kept the original receipt. Putting the file back before release instead produced a skip.
- The 19 DownloadReconciliation.spec.mjs cases cover copies, replacement chains, absent receipts, a simulated disconnected drive, a failed probe, and a stalled probe. A 30-second verification deadline reports unresolved storage as unavailable. A late probe cannot authorize restoration.
- The five OnlyFansRecovery.spec.mjs cases exercise automatic overlap across destinations, multiple submissions, access changes, cancellation, partial failure and a second map acquiring the browser.
- A first queue integration acquired a provider too early. Lazy acquisition restored the 64 passing queue-activation-i3a.spec.mjs tests. The single-source and Map all automatic paths now use the same new-only admission check.
- A differential test caught lastResponseAt in saved state. The corrected mapper projects it only for the active run. The OnlyFans profile tests and unchanged stateful comparison passed together (31 tests), including controlled idle and overall deadlines. ProfileMapResumeScreen.spec.mjs covers single and batch labels.
- The desktop integration test mounted the original dialog with the new queue behind it. It reached a mapped item and failed to find the restore action, confirming the missing control before the UI change.

## Integrated dialog

The combined desktop renderer passed typecheck:web and check:i18n for all 14 locales. The eight tests in OnlyFansDialogQueue.spec.mjs and OnlyFansProfileScreen.spec.mjs passed together with Bun-hosted Vitest. A mounted dialog submitted a selection while mapping, unmounted, then reopened after browser release. It reported one queued item, two skipped items (file returned and access changed) and a failed admission, with each reason. The screen fixtures also cover manual refresh, restoring a subset, polling, stale replies, disabled states, cancellation, repeated clicks and the shared Fansly controls. These are synthetic DOM and temporary-file checks. They do not establish a live account diagnosis or a packaged result.
