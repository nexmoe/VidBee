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

## Read-only preflight · 2026-12-18

The preflight, coverage and caption code reached `main` together in `b7242da8`. The commits named in these records are the originals on the feature branch.

Use [Benjamin’s decision](../../explorations/party-lora-curation/decisions/2026-12-18-quality-preflight.md) to check whole images on demand. Verify warnings, interrupted scans and preservation of manual decisions and graph data with generated inputs only. Real review remains on hold.

In **Parties → LoRA curation**, choose **Check originals** above the file picker. The scan visits eligible whole images one at a time. A short edge below 512 px, light outside 30–225 or detail below 3 raises a warning. Both sides of a match show an example counterpart. An identical digest matches directly. Otherwise light must differ by at most 28 and at most 6 of the 64 hash bits may differ. Unavailable files are counted separately. Cancel discards results and stops scheduling further previews. A library change invalidates the scan. Reviewers still decide what to crop and approve.

The [renderer test](../../apps/desktop/test/parties/PartyCurationScreen.spec.mjs) covers manual start, warnings, navigation, cancellation, stale data and the absence of save or publish calls. The [driver test](../../apps/desktop/test/parties/PartyCuration.spec.mjs) previews four generated originals after saving a crop. SQLite reported zero additional changes, draft bytes were identical and the resumed dashboard matched. This is local synthetic evidence only.

On 2026-12-18, all 22 focused curation tests passed. The initial `bun run test` stopped in Parties on four five-second timeouts in PartyChanges and PartyRecovery. Both files passed in isolation (29 tests), then `bun run test:parties` passed with 240 Vitest tests and 42 Python tests passing, 3 skipped. Later aggregate suites remain unverified for this change. `bun run check`, `bun run deps:check`, `bun run port:check`, locale checks, pre-commit checks and `bun run packets:check` passed.

The [combined packaged rehearsal](history/2026-12-18-quality.md) passed before and after private display loss using generated images only. Real review remains on hold.

## Training coverage · 2026-12-19

The [coverage decision](../../explorations/party-lora-curation/decisions/2026-12-19-coverage.md) extends the saved training counts. Once a training selection exists, show missing front, three-quarter and profile views. The implementation treats a named session with at least two images and more than half the training selection as a concentration. Show its count and denominator. Trim and lowercase labels as in the existing counts. This is an advisory heuristic, with no training quota or export gate.

Link only saved Review rows outside evaluation reservations. Match the missing angle or a different nonempty session. One candidate can help both gaps. Navigation returns focus to the picker and stays disabled during unsaved edits. The synthetic [screen test](../../apps/desktop/test/parties/PartyCurationScreen.spec.mjs) verifies the links, exclusion rules and unchanged decisions, then manually approves a profile to clear both the missing view and the 2/3 session majority.

On 2026-12-19 all 23 focused curation tests and all 241 Parties tests passed. Repository checks, locale checks, dependencies, port inventory, packet validation and pre-commit checks passed. The aggregate test run passed 181 startup tests, then stopped during transport with 4,322 passes and one five-second timeout in SubscriptionProductionBinding. All seven tests in that file passed on an isolated retry with unchanged timeouts. Later aggregate suites were not reached. Coverage guidance was verified in the synthetic renderer test only. The earlier packaged rehearsal predates this change.

## Caption audit · 2026-12-19

The [packaged caption audit](history/2026-12-19-captions.md) checks saved training text per model, links to the editor and preserves manual approval. The controlled export passed both pinned CPU readers. Keep semantic review and measurement of real operator effort open.

## Manual comparison rehearsal · 2026-12-19

The [comparison decision](../../explorations/party-lora-curation/decisions/2026-12-19-reference-comparison.md) was implemented in `da36e544`. Three optional references fit beside the current crop in a two-by-two grid. Switching files clears the selection. All judgments stay manual.

The isolated Linux package showed only A, G and X000 for crop C, excluding C and evaluation reservation F. The crop and three references fit at widths of 1280 and 680 pixels. Selection left the draft unchanged. Both launches recorded the same graph fingerprint and 209 originals. The synthetic A/C export matched the prior manifest byte for byte and passed parse-only JSON, TOML, sidecar and hash checks. No trainer ran.

## Repository checks · 2026-12-16

The [complete test run](history/2026-12-16-checks.md#complete-test-run) passed on `20cf6d68` in one invocation. Dependency, port and packet checks passed. The earlier [code check](history/2026-12-16-checks.md#current-checkout) remains separate. This follow-up changed documentation only in the checkout.
