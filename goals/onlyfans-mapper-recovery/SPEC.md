---
type: Goal
title: Verify OnlyFans files and queue recovery during checks
description: Make local file status, selected transfers and current check progress visible in the desktop dialog.
status: active
from: explorations/onlyfans-mapper-recovery
---

## Objective

Deliver the [confirmed brief](../../explorations/onlyfans-mapper-recovery/BRIEF.md). A user can identify a missing file, request its restoration during a check, close the dialog and return to an explained outcome. The [source findings](../../explorations/onlyfans-mapper-recovery/research/01-status.md) identify possible causes. Reproduce the symptoms with fixtures before assigning a cause.

## Non-goals

Exclude global disk searches, history deletion, automatic restoration and changes to media access. Defer other platforms to keep this repair scoped to OnlyFans. Preserve shared Fansly behavior.

## Constraints

Use synthetic profiles, temporary files and a controlled clock. Leave the running app and live profile untouched. Separate historical completion, local file evidence and current access eligibility. Keep the browser exclusive during mapping. Preserve the eight-minute idle and two-hour overall mapping loop limits. Follow the port guide and locale rules.

## Acceptance

- [x] In the OnlyFans dialog, open and refresh a profile before the global scan finishes. A saved item starts as Checking and reaches Present only with file evidence. Show its recorded path when known. Distinguish never downloaded, Missing, Unverified and Storage unavailable. Explain disabled actions.
- [x] Run the desktop DownloadReconciliation.spec.mjs tests with temporary files. Confirm deletion, a changed destination, a valid replacement, an absent receipt and a disconnected drive. Match source and media ID across destinations. Only confirmed absence qualifies for recovery.
- [x] In the dialog, Restore missing shows a count and permits a subset. Recover only the selected eligible items. Preserve original history. Verify automatic checks still download new media and leave previously saved missing items alone.
- [x] During a check, submit downloads and restorations, close and reopen the dialog. Verify Waiting for browser retains source, IDs, action and destination. Cancel a pending request and confirm it never starts. No transfer starts while mapping owns the browser.
- [x] In the dialog integration test, release the browser after a file reappears, access changes or an automatic task overlaps. Revalidate each item, prevent duplicates and show queued, skipped and failed counts with individual skip and failure reasons after reopening.
- [x] In the single-profile dialog, start with saved items and zero fresh responses. Show the active source, waiting state, pages this run, known items and elapsed time since the last matching response. Verify delayed responses update progress. Keep finished-account counts for batches.
- [x] Run ProfileMapQueue.spec.ts and the dialog tests with a controlled clock. Exercise pause, resume, cancellation, idle and overall limits, partial results, errors and retry. Verify accurate terminal states, applicable actions and browser release.
- [ ] Run bun run check, bun run test, bun run deps:check, bun run port:check and bun run packets:check. Include shared Fansly regression coverage and distinguish local evidence from packaged or golden results.

## Decisions

- [Selective recovery](../../explorations/onlyfans-mapper-recovery/decisions/2026-12-25-restore.md)
- [Submit during checks and revalidate after release](../../explorations/onlyfans-mapper-recovery/decisions/2026-12-25-queue.md)
- [Goal creation only](../../explorations/onlyfans-mapper-recovery/decisions/2026-12-25-confirm.md)

See the [execution plan](PLAN.md).
