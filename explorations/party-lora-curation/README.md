---
type: Exploration
title: From a party’s social map to a character LoRA dataset
description: Which evidence, selection rules and trainer contracts yield a reviewable character dataset while preserving the social map?
status: graduated
stage: graduated
next: "Manual comparison passed synthetic verification. Keep real review on hold until Benjamin reopens it."
---

# From a party’s social map to a character LoRA dataset

[Benjamin’s question](CAPTURE.md) covers MiniMax H3 Image, Krea 2 Raw for Turbo generation and H3 video including I2V, R2V and ref2va.

## Working answer

**Preserve the social map. Review a rendition. Export the same selected examples twice.** A carousel tag can explain discovery. Only a verified file judged `appears` for the selected party enters this pass. A group shot can keep both appearances in the map while contributing one approved crop, or nothing, to the dataset.

The [confirmed brief](BRIEF.md) graduated into [party-lora-still-export](../../goals/party-lora-still-export/SPEC.md). The first slice stops at the two still-image readers. Video, generated views and automatic graph matching remain research for later work.

| Take | Why it matters | Evidence |
| --- | --- | --- |
| **Adopt** a separate assessment per party and source | A source can have two positive appearance judgments and two different training outcomes. Selection must survive gallery rebuilds. | [01 · Baseline](research/01-baseline.md) |
| **Adapt** quality checks and coverage limits | Choose the correct subject before ranking variety. Recheck the final crop for duplicates and surface missing views. | [02 · Selection](research/02-selection.md) · [03 · Identity](research/03-identity.md) · [04 · Quality](research/04-quality.md) |
| **Adopt** per-profile validation | A valid frame count alone says little about the duration gate. A post caption can describe a different member of the same carousel. | [05 · Video](research/05-video.md) · [06 · Captioning](research/06-captioning.md) |
| **Skip** generated filler in the baseline | A held-out photograph can leak into training through a generated descendant. Split by source family first. | [07 · Gap filling](research/07-gaps.md) |
| **Adapt** the loader, keep selection shared | Pin the exact trainer and checkpoint family. Compare the consumed samples with the manifest, then evaluate Krea on Turbo. | [08 · Exports and evaluation](research/08-export.md) |

## Decisions

- [Compare a crop with multiple references manually](decisions/2026-12-19-reference-comparison.md).
- [Link coverage gaps to reviewed candidates](decisions/2026-12-19-coverage.md).
- [Show read-only quality warnings before manual review](decisions/2026-12-18-quality-preflight.md).
- [Start with verified files judged appears for this party](decisions/2026-12-16-candidate-pool.md).
- [Export one reviewed still set for H3 Image and Krea 2 Raw](decisions/2026-12-16-first-slice.md).
- [Use AI Toolkit for H3 Image and musubi for Krea 2 Raw](decisions/2026-12-16-still-trainers.md).
- [Assist manual review without requiring a model](decisions/2026-12-16-review-automation.md).
- [Allow both exports with an explicit warning when no independent evaluation set exists](decisions/2026-12-16-evaluation-shortfall.md).
- [Show optional review references and allow separate approval for training](decisions/2026-12-16-review-references.md).
- [Resume one saved draft per party in a separate local store](decisions/2026-12-16-draft-lifetime.md).
- [Confirm permitted use once for the exact selection and both profiles](decisions/2026-12-16-permitted-use.md).
- [Benjamin confirmed the scope of the first goal](decisions/2026-12-16-brief-confirmation.md).
- [Use a separate folder and judge appearances before the pilot](decisions/2026-12-16-pilot-input.md).
- [Record effort and caption corrections on a local worksheet per batch](decisions/2026-12-16-pilot-effort.md).
- [Provide a private empty folder for the pilot](decisions/2026-12-16-pilot-handoff.md).
- [Derive worksheet totals from saved decisions and leave unmeasured effort unknown](decisions/2026-12-16-pilot-tally.md).

## Review and stopping point

[09 · Independent review](research/09-review.md) checked 40 numbered claims. It confirmed 32, weakened seven and refuted one. The ledger preserves the initial claims under review. Read its corrections alongside the updated reports. In particular, Pixlstash already groups face embeddings and ranks candidate faces. A list of people associated with a photo still cannot establish which face belongs to whom.

The first handoff pairs AI Toolkit’s dedicated H3 Image reader with musubi’s Krea 2 Raw reader. Krea checkpoints will be compared on Turbo. Both exports use the same approved sample IDs.

Benjamin [authorized implementation](CAPTURE.md#implementation-request). The [completed plan](../../goals/party-lora-still-export/PLAN.md#closeout) links the local evidence and its limits.

The first release keeps one resumable draft per party. VidBee groups duplicates and flags quality and coverage issues. The operator approves the subject, crops and captions. Review references are optional and may train with separate approval. Confirm permitted use once for the exact selection and both profiles. With only one related group, show “no independent evaluation set” in the UI and receipt. See the [Map and acceptance cases](BRIEF.md#map).

## Evidence boundary

All nine lanes use static source review. The references live under `~/YeeBois/references/dataset-curation-inspiration/`. The inventory in `SOURCES.md` guides discovery. A listed model, a UI preset and a working loader are different levels of evidence. The team ran no clone, model or trainer, and inspected no personal media or live profile. The design and cost estimates are proposals. Existing VidBee behavior refers to the 2026-12-16 working tree on `e7226a77ef56`, including uncommitted party sources.

<details>
<summary>Source versions for reproducing the inspection</summary>

Git object prefixes below identify the reference checkouts used in the investigations. The VidBee rows identify the working files by blob hash because the base commit alone cannot reproduce them.

```text
e83ab128b499  a-thousand-words
a201bf300a6d  academiasd-trainer-studio
012d09f68c13  ai-toolkit
a67c3bc39a5b  comfyui-dataset-workstation
13ef60f20828  comfyui-krea2edit
bf8d032a36f1  comfyui-qwenmultiangle
1b67b4439188  comfyui-qwenvl
f3141e302dbc  comfyui-rmbg
f7362118d67d  comfyui-seedvr2-video-upscaler
99d49e912c90  comfyui-supir
2aaed0670377  cull
ce8740553dee  dataset-curator
d2541cf50f57  dataset-deviser
fa36dccb1c5c  diffusion-pipe
56dfb585b360  fizgig
678644ca8f25  flimmer-trainer
dfdfe4690e4b  insightface
8445b2e55db7  joycaption
8550354ecedb  klippbok
b1a934276b43  krea2-lora-training
840cc698ac61  lookbook
42e9e8dd06a0  lora-dataset-caption-suite
4c8b86946e24  lora-dataset-coach
1787305a6245  lora-dataset-studio
77f60404f8fd  lora-forge
ed9c2d4c4069  lora-pilot
cf24301348e2  muse-character-sheet
f8a1b03794a4  musubi-tuner
611450bbb43b  pixel-curator
61a5a5000e36  pixlstash
30337dd07c3a  pyscenedetect
b37b04a963e5  qapyq
5fad66e8f5d3  simpletuner
41486ca583a3  taggui-flow
b2bc5fbe00fe  zen-trainer
698a4839e322  VidBee/apps/desktop/src/main/lib/parties/PartySchema.ts
756a28d55c62  VidBee/apps/desktop/src/main/lib/parties/PartyEvidence.ts
df281f90bb93  VidBee/apps/desktop/src/main/lib/parties/PartySocial.ts
4df8ddc127b7  VidBee/apps/desktop/src/main/lib/parties/PartyGraph.ts
182fc923026c  VidBee/apps/desktop/src/main/lib/parties/PartyLibrary.ts
d9c94b9523c3  VidBee/apps/desktop/src/main/lib/parties/PartyMedia.ts
720dbe70b056  VidBee/apps/desktop/src/main/lib/parties/PartyStore.ts
ec473391f285  VidBee/apps/desktop/src/shared/Parties.model.ts
```

</details>

## Trail

- 2026-12-16 — Opened the question and scoped eight code investigations followed by an independent challenge of their claims.
- 2026-12-16 — Benjamin limited the first pass to verified `appears` files. Unjudged files remain in graph review.
- 2026-12-16 — Benjamin chose one set of reviewed stills and two model-specific exports before video.
- 2026-12-16 — Completed eight source reports and drafted the schema, services and first slice. Sent the numbered claims for independent review.
- 2026-12-16 — Benjamin chose AI Toolkit for H3 Image and musubi for Krea 2 Raw, with Turbo for checkpoint comparison.
- 2026-12-16 — Reconciled the independent review with all eight reports. Kept the exploration active in research.
- 2026-12-16 — Began the pre-graduation walkthrough. Reopened the question of which review tasks the first slice must automate.
- 2026-12-16 — Benjamin chose deterministic checks and manual subject, crop and caption review for the first release.
- 2026-12-16 — Benjamin allowed both exports from one related group with a visible warning in the UI and receipt.
- 2026-12-16 — Benjamin made review references optional and eligible for training after ordinary approval.
- 2026-12-16 — Benjamin chose one resumable draft per party with source rechecks and retained export receipts.
- 2026-12-16 — Benjamin chose one recorded confirmation for both profiles, renewed when the selected material or intended use changes.
- 2026-12-16 — Benjamin confirmed the revised brief and explicitly kept the exploration open. No goal was created or launched.
- 2026-12-16 — At [Benjamin’s request](CAPTURE.md#graduation-request), graduated the exploration and created [party-lora-still-export](../../goals/party-lora-still-export/SPEC.md). Implementation remains on hold.
- 2026-12-16 — Benjamin [started the first goal](CAPTURE.md#implementation-request). The exploration remains graduated.
- 2026-12-16 — The still-export goal [passed local verification](../../goals/party-lora-still-export/history/2026-12-16-verification.md). Both [pinned readers](../../goals/party-lora-still-export/history/2026-12-16-readers.md#application-export-verification) consumed the same approved synthetic examples.
- 2026-12-16 — Benjamin opened [the curation pilot](../../goals/party-lora-curation-pilot/SPEC.md) after [packaged acceptance](../../goals/party-lora-packaged-acceptance/SPEC.md) and chose a [separate folder for one person](decisions/2026-12-16-pilot-input.md).
- 2026-12-16 — Benjamin chose a [local batch worksheet](decisions/2026-12-16-pilot-effort.md) for review effort, skips and corrections.
- 2026-12-16 — The packaged folder rehearsal passed both launches. Benjamin chose an [empty private intake folder](decisions/2026-12-16-pilot-handoff.md) for the later real sample.
- 2026-12-16 — After confirming 150 appearances, Benjamin [delegated the worksheet and verification](decisions/2026-12-16-pilot-tally.md) while keeping the curation decisions.
- 2026-12-18 — Benjamin chose [read-only quality preflight](decisions/2026-12-18-quality-preflight.md) with synthetic fixtures and manual approval.
- 2026-12-19 — Benjamin chose [actionable coverage gaps](decisions/2026-12-19-coverage.md) after the packaged rehearsal.
- 2026-12-19 — Benjamin chose [manual reference comparison](decisions/2026-12-19-reference-comparison.md) after integration.
