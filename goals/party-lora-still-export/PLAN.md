---
type: Plan
title: Party LoRA still export plan
description: Sequence the manual review workflow and two trainer handoffs from the confirmed exploration.
---

# Party LoRA still export plan

**Completed locally on 2026-12-16.** Benjamin [authorized this work](../../explorations/party-lora-curation/CAPTURE.md#implementation-request) after [graduation](../../explorations/party-lora-curation/CAPTURE.md#graduation-request). The [goal](SPEC.md) covers the still-image slice of the [confirmed brief](../../explorations/party-lora-curation/BRIEF.md).

## Steps

Each step belongs to the same [first vertical slice](../../explorations/party-lora-curation/BRIEF.md#map). Use the [acceptance checks](SPEC.md#acceptance) to record proof.

| # | Step | Status | Expected evidence |
| --- | --- | --- | --- |
| 1 | Model source snapshots, assessments, drafts, renditions, splits, confirmations, paired exports, receipts and errors with Effect Schema. | done [evidence](history/2026-12-16-implementation.md) | Controlled A–G fixtures cover valid records, stale versions and invalid combinations. |
| 2 | Define `PartyCurationSource`, `CurationDraft`, `CurationReview` and `TrainingExport` contracts. | done [evidence](history/2026-12-16-implementation.md) | Test Layers exercise the complete workflow without graph mutations, models or a live profile. |
| 3 | Read eligible stills through the party host and persist one independent local draft per party. | done [evidence](history/2026-12-16-implementation.md) | Paged reads, provenance, resume, conflicting edits, recovery and forgetting behave as specified. |
| 4 | Add manual subject and crop review, optional references, duplicate grouping, technical flags and coverage reporting. | done [evidence](history/2026-12-16-implementation.md) | The reviewer can isolate C, skip a group and approve A with or without references. |
| 5 | Freeze related source groups and review both captions against the rendered pixels. | done [evidence](history/2026-12-16-implementation.md) | F stays isolated, G stays pending, final crops are checked again and the single-group warning is visible. |
| 6 | Build both trainer profiles from one selection and bind the permitted-use confirmation to the material and intended use. | done [evidence](history/2026-12-16-implementation.md) | Separate loader roots, configurations, captions and caches preserve the shared sample IDs. A changed crop invalidates confirmation. |
| 7 | Stage and validate the pair, recheck sources and publish to a fresh destination. | done [evidence](history/2026-12-16-implementation.md) | Collision, interruption, stale answer and missing-caption cases fail safely. Only a valid pair has a completion receipt. |
| 8 | Exercise both pinned readers on the controlled fixture and document the later checkpoint comparison. | done [evidence](history/2026-12-16-readers.md) | Reader commands and observed IDs, digests and captions agree with the manifest. Record unchanged graph and source evidence and the Turbo evaluation plan. |
| 9 | Verify the [repository gates and completion conditions](../README.md) and record results and lessons. | done [evidence](history/2026-12-16-verification.md) | All acceptance checks have evidence, every step is resolved and all associated PRs have merged into main before closure. |

## Closeout

No blockers remain. All ten [acceptance checks](SPEC.md#acceptance) passed locally on `main`. This goal has no associated pull requests. Benjamin requested separate local commits for the Parties foundation, still export and verification fixes. Packaged desktop operation, training and checkpoint evaluation were outside the local checks.

The [reader runs](history/2026-12-16-readers.md#bundled-decoder-repeat) showed that two FFmpeg builds can produce different PNG bytes from the same decoded pixels. Keep approval tied to the exact rendition and request a fresh preview when its digest changes. The [repository rerun](history/2026-12-16-verification.md) also showed why the source tests need their own writable workspace and why rollback fixtures must allow either directory order.

## Decisions and evidence

The [existing rulings](SPEC.md#decisions) and [review corrections](../../explorations/party-lora-curation/research/09-review.md) define the scope. The [implementation evidence](history/2026-12-16-implementation.md#controlled-evidence) covers the manual review and export. Both pinned readers ran. The [checkpoint comparison protocol](history/2026-12-16-comparison.md) records how to evaluate later training runs.
