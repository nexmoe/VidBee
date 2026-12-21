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
| 5 | Reconcile a manual review and measure effort and shortfalls. | doing | [Private intake](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-handoff.md) prepared. If Benjamin reopens real review, [derive worksheet totals](history/2026-12-16-intake.md#saved-decision-tally) and use the [manual review checks](history/2026-12-16-intake.md#manual-review-checks) to compare the originals, resumed screen, closed-profile reports and aggregate report. |
| 6 | Rank follow-up work using the operator's results, or document why the evidence is insufficient. | todo | [Acceptance](SPEC.md#acceptance) requires real review data. |

## Current boundary

Benjamin selected the authorized sample in the local folder picker and confirmed his saved appearance judgments. The [isolated library](history/2026-12-16-intake.md#operator-intake) contains 150 eligible stills at 156 paths. The other 4,862 distinct images remain unjudged. The [first restart](history/2026-12-16-intake.md#first-restart-check) retained all 150 candidates, but the pilot had no saved curation decisions or completed worksheet batches. Verify a saved batch before measuring yield or effort.

Benjamin initially [delegated the worksheet and verification](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-tally.md), then asked the assistant to take over review and selected a consenting subject. Keep any assistant results separate from operator measurements. Benjamin subsequently chose “Use synthetic fixtures only for now” on 2026-12-16. Exclude both the earlier library and the later 55-file intake. The [synthetic service replay](history/2026-12-16-checks.md#synthetic-service-replay) does not satisfy the manual acceptance criteria. Real review is on hold.

The earlier [technical preflight](history/2026-12-16-intake.md#uncropped-technical-preflight) and [display recovery](history/2026-12-16-intake.md#display-recovery-and-save-check) established preview and control availability. The last isolated session ended after a display connection error. Neither worksheet records a final choice and no draft was found. The [helper restart check](history/2026-12-16-checks.md#worksheet-helper-restart) explains a separate tally failure. It cannot explain an absent draft. In the [packaged display-loss checks](history/2026-12-16-checks.md#packaged-display-loss-and-worksheet-recovery), both a single confirmed save and five saved choices survived restart. Two [rejected-save rehearsals](history/2026-12-16-checks.md#a-rejected-save-can-leave-the-error-offscreen) reproduced a hidden error above the decision controls. [Retry discarded unsaved edits](history/2026-12-16-checks.md#unsaved-edits-after-a-write-failure) in four tested viewports. Saving again after recovery preserved both captions, the crop and session. A [failed exclusion](history/2026-12-16-checks.md#a-failed-exclusion-can-leave-an-approval-in-place) left a prior training approval in place after another photo was saved. Verify the specific saved decision after a change. The earlier missing draft remains unexplained. Leave yield, effort and correction rates unknown.

The synthetic rehearsal cannot establish identity accuracy or operator effort.

## Manual comparison rehearsal · 2026-12-19

The [comparison decision](../../explorations/party-lora-curation/decisions/2026-12-19-reference-comparison.md) was implemented in `da36e544`. Three optional references fit beside the current crop in a two-by-two grid. Switching files clears the selection. All judgments stay manual.

The isolated Linux package showed only A, G and X000 for crop C, excluding C and evaluation reservation F. The crop and three references fit at widths of 1280 and 680 pixels. Selection left the draft unchanged. Both launches recorded the same graph fingerprint and 209 originals. The synthetic A/C export matched the prior manifest byte for byte and passed parse-only JSON, TOML, sidecar and hash checks. No trainer ran.

## Repository checks · 2026-12-16

The [complete test run](history/2026-12-16-checks.md#complete-test-run) passed on `20cf6d68` in one invocation. Dependency, port and packet checks passed. The earlier [code check](history/2026-12-16-checks.md#current-checkout) remains separate. This follow-up changed documentation only in the checkout.
