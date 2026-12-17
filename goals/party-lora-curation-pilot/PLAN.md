---
type: Plan
title: Party LoRA curation pilot plan
description: Prove the counts on synthetic input, then measure an authorized review in isolation.
---

# Party LoRA curation pilot plan

| # | Step | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Open the named goal and check what survives a saved review. | done | [Scope and source](SPEC.md) |
| 2 | Implement aggregate reporting and test controlled decisions and failure cases. | done | [Synthetic accounting](history/2026-12-16-intake.md#synthetic-evidence-only) |
| 3 | Establish the isolated input and operator protocol. | done | [Intake protocol](history/2026-12-16-intake.md#protocol) and [local worksheet](history/2026-12-16-intake.md#batch-worksheet) |
| 4 | Verify a contained interactive review on synthetic stills before opening any supplied sample. | done | The [packaged folder rehearsal](history/2026-12-16-packaged.md) matched the resumed draft to the offline report. |
| 5 | Reconcile a manual review and measure effort and shortfalls. | doing | [Private intake](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-handoff.md) prepared. Compare the resumed screen and aggregate report once a sample is available. |
| 6 | Rank follow-up work using the operator's results, or document why the evidence is insufficient. | todo | [Acceptance](SPEC.md#acceptance) requires real review data. |

## Current boundary

The separate intake folder was created empty with owner-only access. Benjamin will add authorized stills and judge appearances. He chose a [local batch worksheet](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-effort.md). No real sample has been processed.

## Repository checks

`bun run check`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` passed. The aggregate `bun run test` exited 1 on a Downloads worker assertion. All 13 constituent commands passed across the [aggregate run and separate invocations](history/2026-12-16-checks.md#current-checkout), including all 907 desktop tests on retry.
