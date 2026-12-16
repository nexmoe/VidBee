---
type: Goal
title: Export one reviewed party still set for H3 Image and Krea 2 Raw
description: Curate verified appearances in a resumable draft and prove that both trainer readers consume the same approved examples.
status: done
from: explorations/party-lora-curation
---

# Party LoRA still export

**Completed locally on 2026-12-16.** Benjamin [authorized this work](../../explorations/party-lora-curation/CAPTURE.md#implementation-request) after [graduation](../../explorations/party-lora-curation/CAPTURE.md#graduation-request). Both pinned readers consumed the same approved stills with their respective captions. See the [closing note](PLAN.md#closeout), [verification results](history/2026-12-16-verification.md) and [confirmed brief](../../explorations/party-lora-curation/BRIEF.md).

## Objective

Let an operator review one person’s verified appearances, resume that work and export one approved selection of observed stills to two trainers. Preserve original files, party judgments and social evidence. A photograph with two people may contribute a reviewed crop to one person’s set while both appearances remain in the graph.

| Handoff | Required evidence |
| --- | --- |
| AI Toolkit · MiniMax H3 Image | The dedicated `minimax_h3_image` profile and matching image adapter use the selected stills and H3 captions from `folder_path`. |
| musubi · Krea 2 Raw | The Raw profile uses `image_directory`, same-stem `.txt` captions and a separate cache. The checkpoint comparison plan specifies Krea 2 Turbo for generation. |

The first slice ends with proof from both pinned dataset readers and a written checkpoint comparison plan. The [Map](../../explorations/party-lora-curation/BRIEF.md#map) identifies existing code and new work. The [research index](../../explorations/party-lora-curation/README.md#working-answer), [independent review](../../explorations/party-lora-curation/research/09-review.md) and [loader examples](../../explorations/party-lora-curation/research/08-export.md#9-loader-checks-for-a-fixture-author) provide the evidence behind the design.

## Non-goals

Defer video, graph expansion, face identification, model-generated captions, synthetic views, generative restoration, masks, named draft variants and additional trainers for the reasons in the [brief](../../explorations/party-lora-curation/BRIEF.md#rabbit-holes). Training, model downloads, generation, likeness scoring and production library exports are outside this goal.

## Constraints

- Follow the [port guide](../../docs/effect-port/PORT-GUIDE.md) and the [schema and service sketch](../../explorations/party-lora-curation/BRIEF.md#sketch). Define Effect schemas and tagged failures before service contracts, Layers and drivers.
- Keep curation in a separate local store. Read graph evidence through a bounded snapshot. Preserve source provenance even when multiple occurrences share one content hash. Never write a training decision through the graph’s judgment, exclusion or reference commands.
- Use controlled fixtures and an isolated profile. Do not operate on the owner’s running app or live library. Keep private source links and confirmations outside trainer input directories.
- Keep the selection identical across profiles. Report incompatibilities instead of silently dropping examples. Prevent in-place edits, hard links to originals, stale caches and overwrites. Only a successfully validated pair receives a completion receipt.

## Acceptance

Use the [worked fixture](../../explorations/party-lora-curation/BRIEF.md#worked-acceptance-fixture) and its negative cases. See the [local implementation checks](history/2026-12-16-implementation.md), [pinned reader results](history/2026-12-16-readers.md) and [checkpoint comparison protocol](history/2026-12-16-comparison.md). Screen evidence covers a mounted dialog with a controlled RPC client and separate host tests. Packaged desktop behavior remains unverified.

- [x] **Parties → Curation, candidate list.** Only available, verified, non-excluded stills judged `appears` for the selected person qualify. A and B collapse to one candidate with both sources. D, E, wrong-party, offline and unhashed examples stay out. Pagination and gallery filters cannot truncate the pool.
- [x] **Parties → Curation, review.** Duplicate groups, technical flags and coverage gaps are visible without a model. The operator can approve the crop of C, skip an inseparable group and review the final pixels. Optional qualifying references can train after ordinary approval. Removing all references leaves the same approved IDs.
- [x] **Parties → Curation, captions.** Review and edit one caption per profile against the final rendition. Hold G for correction. Flag trigger errors and truncation. Training edits leave social captions intact.
- [x] **Parties → Curation, resume.** Close and reopen the draft. Recover saved crops, captions, skips and prior receipts for this party only. Reject conflicting edits. Recheck changed or restored sources and remove forgotten material from managed review state before reuse.
- [x] **Selection review.** Keep related posts, sessions, reposts, near copies and derivatives together across the evaluation split. Reserve F and its screenshot. Block post-crop leakage. A rerun reproduces the same IDs and ordering. With one group, allow both exports and display “no independent evaluation set” in the UI and receipt without claiming likeness.
- [x] **Export review.** Show the selected subject, sources, crops, intended use and both targets. Require one confirmation for the pair. Reuse it on an unchanged retry and require a fresh one after a material or use change. Keep the confirmation in the local receipt.
- [x] **Export results and `bun run test:parties`.** Recheck generation, revision, content and answer versions, file stamps and digests. A verdict changed and restored, stale caption, missing sidecar, duplicate stem, destination collision or interrupted write must prevent a successful handoff. Preserve existing destinations, original hashes and graph facts.
- [x] **AI Toolkit and musubi dataset reader results.** At the [recorded revisions](../../explorations/party-lora-curation/README.md#evidence-boundary), each actual reader returns exactly A and C before repetition or augmentation. Compare media digests and each profile’s loaded text to the manifest. Verify the receipt identifies both recipes. An unavailable reader leaves this check open.
- [x] **Goal history, checkpoint comparison plan.** Document fixed seeds, prompts, strengths, base and no-trigger controls, held-out references, blinded comparison and the Turbo generation check described in [the brief](../../explorations/party-lora-curation/BRIEF.md#3-implementation-notes). Distinguish planned comparisons from measured results.
- [x] **Repository checks.** [Local results and coverage limits](history/2026-12-16-verification.md#local-results) cover `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check`. Packaged desktop behavior remains unverified.

## Decisions

The exploration owns the eight rulings and [Benjamin’s confirmation](../../explorations/party-lora-curation/decisions/2026-12-16-brief-confirmation.md). Keep later rulings there and link them to the affected step.

- [Candidate eligibility](../../explorations/party-lora-curation/decisions/2026-12-16-candidate-pool.md) · [First slice](../../explorations/party-lora-curation/decisions/2026-12-16-first-slice.md) · [Trainer handoff](../../explorations/party-lora-curation/decisions/2026-12-16-still-trainers.md)
- [Manual review](../../explorations/party-lora-curation/decisions/2026-12-16-review-automation.md) · [Optional references](../../explorations/party-lora-curation/decisions/2026-12-16-review-references.md) · [Draft lifetime](../../explorations/party-lora-curation/decisions/2026-12-16-draft-lifetime.md)
- [Evaluation shortfall](../../explorations/party-lora-curation/decisions/2026-12-16-evaluation-shortfall.md) · [Permitted use](../../explorations/party-lora-curation/decisions/2026-12-16-permitted-use.md)
