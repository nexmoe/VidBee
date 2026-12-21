---
type: Goal
title: Persistent download plans for Parties
description: Plan outstanding downloads from saved mappings and feed the existing desktop queue in bounded batches.
status: active
from: explorations/parties-media
carriedFrom: goals/parties-library-health
---

## Objective

On 2026-12-19 Benjamin requested “Create a goal packet for parties-download-orchestration & see it through to completion” following the 24-point download management proposal. Budget one coordinated desktop PR. Start by selecting a saved mapped post with no receipt, previewing the destination and admitting its existing provider input after confirmation.

## Non-goals

Scheduled mapping and automatic recovery of intentional deletions are separate features. Authentication remains with existing providers. A saved task can contain an entire gallery. Splitting unsupported provider tasks could download the wrong media and is deferred.

## Constraints

Preserve manual control, existing destination rules and the global queue’s ownership of transfers. Use disposable profiles and simulated provider responses for acceptance. Keep the owner’s live library and running desktop untouched. Unknown file sizes stay unknown.

## Acceptance

- [x] Plan downloads for one mapped account.
- [x] Plan downloads for an entire Party.
- [x] Select several Parties in one plan.
- [x] Limit the selection to chosen source listings.
- [x] Filter by supported media type.
- [x] Preview eligible, excluded, unavailable and duplicate counts.
- [x] Show known sizes, unknown sizes and available destination capacity.
- [x] Acquire never-downloaded media from saved maps.
- [x] Recover confirmed missing media without remapping.
- [x] Complete eligible partial galleries.
- [x] Deduplicate overlapping work.
- [x] Keep admissions bounded independently of batch length.
- [x] Give eligible accounts fair turns.
- [x] Preserve custom destination rules.
- [x] Keep progress across restart.
- [x] Restore interrupted batches paused.
- [x] Pause, resume and cancel individual batches.
- [x] Retry failed entries without repeating successful work.
- [x] Retain judgments, references and account relationships.
- [x] Handle insufficient space and unavailable storage safely.
- [x] Exercise at least 50,000 synthetic mapped posts.
- [x] Pass translation checks for all 14 locales.
- [x] Pass repository checks and isolated packaged restart acceptance.
- [ ] Merge one fork PR, fast-forward main, rebuild and verify the workstation installation.

## Decisions

Use the existing [paused restart decision](../../explorations/parties-media/decisions/2026-12-18-mapping-restart.md) and [explicit destination changes](../../explorations/parties-media/decisions/2026-12-16-directory.md). Default to new media. Pausing or cancelling a batch stops further admissions. Already admitted tasks remain under the global download manager. See [verification](history/2026-12-19-verification.md).
