---
type: Goal
title: Measure manual party LoRA curation
description: Measure how much of one eligible still pool survives manual review, what coverage it provides and where the operator spends effort.
status: active
from: explorations/party-lora-curation
carriedFrom: goals/party-lora-packaged-acceptance
---

# Party LoRA curation pilot

Benjamin opened this goal on 2026-12-16 with “Create the `party-lora-curation-pilot` goal and start implementation.”

## Objective

The [packaged run](../party-lora-packaged-acceptance/history/2026-12-16-package.md) proved the controls and paired readers on generated fixtures. Measure the work of choosing useful stills for one person. Find the largest observed source of review effort or lost coverage before choosing another automation task. A small or unsuitable pool is a useful result.

## Non-goals

No production export, new automatic judgments, face matching, training, generation, model downloads, video, background telemetry or claims about likeness. No changes to eligibility, confirmation or split rules.

## Constraints

- Work in a disposable, local environment. Leave the owner's application, profile and library alone. Use synthetic fixtures until Benjamin supplies [one person’s stills](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-input.md) in the [private intake folder](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-handoff.md). He judges appearances before curation. Preserve missing social provenance as unknown. Keep media, paths, names, identifiers, hashes, free text, captions and permission records out of reports and version control.
- Start from the complete [curation snapshot](../../apps/desktop/src/main/lib/parties/PartyCuration.ts) for one person. Count available occurrences separately from distinct verified, non-excluded stills judged `appears`. Keep graph evidence intact.
- Preserve [manual review](../../explorations/party-lora-curation/decisions/2026-12-16-review-automation.md) and [the evaluation rule](../../explorations/party-lora-curation/decisions/2026-12-16-evaluation-shortfall.md). [Derive worksheet totals from saved decisions](../../explorations/party-lora-curation/decisions/2026-12-16-pilot-tally.md). Preserve any measured effort and corrections separately. Report unknowns, small denominators and incomplete review.

## Acceptance

- [x] **Synthetic accounting.** Run `bunx --bun vitest run apps/desktop/test/parties/PartyCurationPilot.spec.mjs` against the desktop selection logic. Reconcile eligible stills, copies, pending, review, skip, evaluation and training decisions. Exercise missing data, blocked selections, related groups, duplicate warnings and privacy.
- [x] **Packaged synthetic rehearsal.** Run the [offline pilot journey](../../scripts/desktop-foundation/README.md#folder-pilot) through a real quit and restart. Compare the resumed controls, saved draft and offline report. Check original hashes and graph integrity without publishing.
- [ ] **Parties → LoRA curation.** Document the input and review protocol. For an authorized isolated sample, reconcile a resumed review with aggregate counts. Record known co-appearances, crops, measured technical warnings, duplicate flags, selection coverage and evaluation availability. Verify the original files and social evidence remain unchanged by review.
- [ ] **Review effort.** Record focused time, primary skip reasons and separate H3 Image and Krea 2 Raw caption corrections with their denominators or explicit gaps. Distinguish writing a caption from correcting it.
- [ ] **Pilot findings.** Record aggregate observations, limitations and a ranked follow-up or explain why evidence is insufficient. Keep rehearsal results separate.
- [x] **Repository checks.** Run `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check`. Record the results in the [plan](PLAN.md#repository-checks). The aggregate command passed in one invocation on `20cf6d68`.

## Decisions

Carry forward [the confirmed decisions](../../explorations/party-lora-curation/README.md#decisions) and the [independent review's evidence gaps](../../explorations/party-lora-curation/research/09-review.md#unresolved-evidence-gaps). The [selection](../../explorations/party-lora-curation/research/02-selection.md), [quality](../../explorations/party-lora-curation/research/04-quality.md) and [caption audit](../../explorations/party-lora-curation/research/06-captioning.md) reports motivate the measurements.

## Read-only preflight

On 2026-12-18 Benjamin [requested a preflight](../../explorations/party-lora-curation/decisions/2026-12-18-quality-preflight.md). Show the existing size, light, detail and similarity warnings for eligible whole images before manual review. Verify on synthetic fixtures that decisions and graph records remain unchanged. This does not measure operator effort. Both real collections remain excluded.

## Coverage guidance

[Benjamin’s choice](../../explorations/party-lora-curation/decisions/2026-12-19-coverage.md) adds advisory missing views and session concentration to the saved training counts. Link relevant unreserved Review rows. Keep decisions manual and verify on synthetic fixtures only.

## Reference comparison

[Manual comparison](../../explorations/party-lora-curation/decisions/2026-12-19-reference-comparison.md) shows the current crop alongside eligible references for the same party. Exclude the current item and reserved evaluation groups. Picking references must leave the draft, evidence and approvals unchanged. Verify only with generated fixtures.
