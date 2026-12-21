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
| 5 | Reconcile a manual review and measure effort and shortfalls. | doing | [Private intake](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-handoff.md) prepared. Compare the resumed screen and aggregate report if Benjamin reopens real review. |
| 6 | Rank follow-up work using the operator's results, or document why the evidence is insufficient. | todo | [Acceptance](SPEC.md#acceptance) requires real review data. |

## Current boundary

Benjamin chose synthetic fixtures only. Real review and the [local batch worksheet](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-effort.md) remain on hold. The rehearsal cannot establish identity accuracy or operator effort.

## Manual comparison rehearsal · 2026-12-19

The [comparison decision](../../explorations/party-lora-curation/decisions/2026-12-19-reference-comparison.md) was implemented in `da36e544`. Three optional references fit beside the current crop in a two-by-two grid. Switching files clears the selection. All judgments stay manual.

The isolated Linux package showed only A, G and X000 for crop C, excluding C and evaluation reservation F. The crop and three references fit at widths of 1280 and 680 pixels. Selection left the draft unchanged. Both launches recorded the same graph fingerprint and 209 originals. The synthetic A/C export matched the prior manifest byte for byte and passed parse-only JSON, TOML, sidecar and hash checks. No trainer ran.

## Repository checks · 2026-12-16

`bun run check`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` passed. The aggregate `bun run test` exited 1 on a Downloads worker assertion. All 13 constituent commands passed across the [aggregate run and separate invocations](history/2026-12-16-checks.md#current-checkout), including all 907 desktop tests on retry.
