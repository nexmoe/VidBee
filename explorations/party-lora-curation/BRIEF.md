---
type: Brief
title: One reviewed character set with separate trainer exports
description: Confirmed scope for turning a party’s verified appearances into reproducible, reviewable training examples.
---

# One reviewed character set with separate trainer exports

[Benjamin confirmed the scope on 2026-12-16](decisions/2026-12-16-brief-confirmation.md). At his [subsequent request](CAPTURE.md#graduation-request), this exploration graduated into [party-lora-still-export](../../goals/party-lora-still-export/SPEC.md). Benjamin later [authorized implementation](CAPTURE.md#implementation-request).

The [candidate pool](decisions/2026-12-16-candidate-pool.md), [first deliverable](decisions/2026-12-16-first-slice.md) and [trainer handoff](decisions/2026-12-16-still-trainers.md) are settled. See the [independent review](research/09-review.md) for corrections to the original claims. The linked decisions define the scope. The design below describes how the first goal could meet it. Paths beginning with `P/` refer to `apps/desktop/src/main/lib/parties/` in VidBee. Research links contain the reference paths and line numbers.

## Problem

A party owns an account. A friend publishes a carousel and tags the party. In the first photo they appear together. In the second only the friend appears. A listing or post tag can bring both files into view. The right training example might be a crop of the first photo, even though both original files and the relationship between their sources remain useful to the graph.

VidBee can express the publisher, member, tag scope and operator review independently (`P/PartyGraph.ts:295-323,347-350`). A hash identifies bytes. A party verdict covers the whole file. Neither specifies the subject region, the quality of a crop or the training caption ([baseline](research/01-baseline.md), `P/PartySchema.ts:59-69,82-101,538-555`). We need to explain **why this rendition of this file belongs in this set** and reproduce the answer when the source or trainer changes.

## Appetite

[Assisted manual review](decisions/2026-12-16-review-automation.md) defines the first release. VidBee groups duplicates, checks the files and reports coverage gaps. The operator selects the subject, approves the actual pixels and edits both captions. No model, embeddings, face detector or VLM is required.

Work on one person at a time. Keep [one resumable local draft](decisions/2026-12-16-draft-lifetime.md) per party and export the same reviewed selection of observed stills to both trainers. Prove the complete handoff with controlled fixtures, including a group photo, a repost, a deliberately wrong caption and a changed verdict. Stop at loader acceptance and a written checkpoint comparison plan. No training service, model downloads, background crawling or production data export in this slice.

| First export | What the reader must consume | What to evaluate later |
| --- | --- | --- |
| AI Toolkit · MiniMax H3 Image | `minimax_h3_image`, the matching image adapter, `folder_path` with one approved caption per stem. The one-frame video recipe is a different checkpoint. | H3 Image samples at fixed seeds and strengths. |
| musubi · Krea 2 Raw | Raw training weights, `image_directory`, `caption_extension = ".txt"` and a dedicated cache. | Krea 2 Turbo using the same prompt panel for each checkpoint. Verify that the Turbo sampler was actually used. |

The [two folder layouts and sample configs](research/08-export.md#9-loader-checks-for-a-fixture-author) are the proposed fixtures. Both trainers can read a still and a same-stem text file. The separation allows their wording and token budgets to differ.

Prefer a small set with a visible coverage deficit over a target count filled with weaker images. If a second profile cannot accept a selected sample, show the conflict and require a revised joint selection or export recipe. Never silently narrow one set.

## Sketch

### 1. Schema

Define these **NET-NEW** records with Effect Schema before defining operations. Use `LiteralKit` for closed choices and tagged errors for boundary failures (`docs/effect-port/PORT-GUIDE.md:16-23`, `apps/desktop/src/shared/Parties.model.ts:33-36,171-178`). The curation verdict appears beside the party’s social-map file. Store it separately from the operator’s appearance judgment and from the rebuilt gallery projection (`P/PartyStore.ts:123-137`).

| Proposed record | Minimal fields and invariants |
| --- | --- |
| Source snapshot | Library generation and revision, party ID and kind, item ID, SHA-256, kind, content version, verdict and answer version, availability, exclusion, reference status and source observation IDs with versions. Resolve post/member IDs and publisher where known. Preserve missing evidence. The tile’s three sample sources are insufficient for provenance (`apps/desktop/src/shared/Parties.model.ts:543-557`, `P/PartyLibrary.ts:20-34,298-305`). |
| Draft | One active draft per party, with a revision for concurrent edits, source snapshots, saved crop recipes, caption edits, skips, approvals and linked past export receipts. A new export freezes a version. Further edits update the draft only. |
| File assessment | Key by party, item, digest and policy revision. Store `review`, `keep`, `crop` or `skip`, reason codes, decision author, timestamp and revision. Record face regions, technical measurements, duplicate group, visibility and optional model, reference-set and configuration digests separately. Missing results carry a reason. `crop` requires review of the result. Neither a scorer nor a dataset skip invokes Judge or SetExcluded. |
| Rendition | Parent digest(s), orientation, normalized crop with coordinate convention, output pixel dimensions and digest, transformation versions, mask alignment if used, and origin class. Later video adds a half-open time interval, exact decoded frames, time base, audio policy and ordered references. Derived pixels never replace a source path. |
| Selection | Dataset version, policy and seed, source groups, disjoint training and evaluation groups, optional review-reference IDs on the training side, one selected rendition per retained sample, counts by framing, view, session and outfit, rejected alternatives and reasons for shortfalls. A source and all near copies, crops, frames and generated descendants stay on the same side of the evaluation split. |
| Permitted use | [One confirmation](decisions/2026-12-16-permitted-use.md) covers this person, the selected images and crops, and the intended training use for the two profiles together. Bind it to a digest of those inputs, the approval time and the operator. Keep it on the local receipt, outside trainer inputs. It records the operator’s judgment. |
| Training export | Stable sample ID, selection digest, rendition ID, trainer commit, model family, mode, checkpoint and adapter identifiers, bucket, trigger, approved UTF-8 caption and revision, caption provenance, relative media/sidecar paths, hashes and config digest. Keep sensitive source links in the local manifest outside loader roots. A post caption remains a source fact. One rendition may have different captions in different profiles. |
| Evaluation | Explicit evaluation availability and warning in the receipt. Later comparisons add run and export digests, checkpoint step, sampler, seed, strength, inference base, prompt, reference inputs, blinded ratings, measured failures and selected checkpoint with reasons. Do not put evaluation examples back into training. |

For the carousel example, both people can have `appears` on the first item. One person's assessment can be `crop` and the other's `skip`. Only a separately approved crop enters that person’s export. An `absent` or unjudged second item has no route into that party’s curation pool. A subsequent answer change invalidates prior approval even when the bytes match (`P/PartyMedia.ts:134-167`).

### 2. Context.Service contracts

Proposed method shapes use `Effect.Effect<Success, Failure>`. Dependencies enter through Layers. Keep deterministic selection and validation as pure functions. Follow the existing service key pattern in `apps/desktop/src/main/lib/DesktopExport.service.ts:7,22-44` and the installed Effect declarations `node_modules/effect/dist/{Context.d.ts:196,Effect.d.ts:85,Schema.d.ts:3034,12082}`.

| NET-NEW service | Operations | Failure the caller must handle |
| --- | --- | --- |
| PartyCurationSource | `page(party, cursor) → CandidatePage`, `recheck(snapshot) → CurrentSource`. Read the same store as the party host. Expose no graph mutations. | Stale cursor, changed answer, missing bytes, pending recovery |
| CurationDraft | `resume(party) → Draft`, `save(changes, expectedRevision) → Draft`, `receipts(party) → ExportHistory` | Reject stale edits, surface changed inputs and withhold unreconciled items on resume. |
| CurationReview | `assess(snapshot, policy) → Findings`, `decide(key, expectedRevision, decision) → Assessment`, `freeze(selection) → SelectionManifest` | Ambiguity or unavailable scoring returns a review reason. Conflicting edits or split leakage block freezing. |
| TrainingExport | `plan(selection, profiles) → PairedPlan`, `validate(plan) → ValidatedPair`, `publish(validatedPair, useConfirmation) → Receipt` | Return all blocking findings before publishing either profile. Reject missing captions, inconsistent samples, changed inputs, collisions or interrupted writes. |

Save accepted edits to a separate local curation store keyed by party and content identity. Recheck sources on resume and before export. Preserve prior receipts independently of the editable draft. A restored library, removed party, changed hash or forgotten file makes linked entries unusable until reconciled. When a source is forgotten, purge its managed previews, assessment data, paths and associations. Retain a non-identifying stale-export notice without the forgotten source details. VidBee cannot recall external copies (`P/PartyRecovery.ts:84-116`).

A driver can supply measurements later. Keep model-specific inference, media decoding and filesystem I/O behind typed boundaries. A driver failure must remain distinguishable from a detector reporting zero faces ([identity](research/03-identity.md#errors-and-abstention)). Keep promise bridges in drivers and runtime execution in entrypoints (`docs/effect-port/PORT-GUIDE.md:161-173`).

### 3. Implementation notes

1. **Read the graph once per revision.** Page the confirmed, available, non-excluded stills of a person. Require both a digest and that person's explicit positive verdict. Check source integrity when reading. Confirm permitted use for the selected material at export. Followers, commenters, publishers and tags can suggest graph review. They confer no training eligibility. A future face search can suggest a known party or an unresolved cluster for operator review without modifying the export pool (`P/PartyGraph.ts:325-350`, [identity](research/03-identity.md)).
2. **Reserve independent examples before choosing references.** Keep a post, burst or session, source video and its frames, reposts and near-duplicate groups together. If any two groups overlap, reserve the entire connected group for the same split. Use this conservative grouping for evaluation isolation only. Rank duplicate keepers against a representative to avoid discarding dissimilar endpoints of a chain. Freeze whole groups for evaluation before using any reference, caption example or synthetic input. Resolve ambiguous grouping by review. If every approved example belongs to one related group, [allow both exports](decisions/2026-12-16-evaluation-shortfall.md) and display “no independent evaluation set” in the UI and receipt. Keep the evaluation split empty. Report no independent likeness result. This exception never permits overlap. Check the final crops for duplicates again and invalidate any leaking split ([quality](research/04-quality.md), [gap filling](research/07-gaps.md)).
3. **Identify the subject inside each candidate.** Show [optional reference images](decisions/2026-12-16-review-references.md) beside the candidate. Require a verified, available, non-excluded image with both `reference` and `appears` for this party, outside the evaluation groups. A reference can itself train after the ordinary approval process. Do not auto-select it or block review or export if none qualify. A second positive party verdict on the same item is an immediate group-shot review flag, even before detection (`P/PartySchema.ts:82-87`). An operator can compare them directly. Any later automated check must examine all faces, show ambiguity and allow abstention. A missing face, close runner-up or conflicting result goes to review. Isolate a co-star only by a reviewed crop that preserves the subject. Skip the example if separation fails. Review the crop for another visible body even if only one face was detected. Recognition against one party and search across many parties need separate calibration ([selection](research/02-selection.md), [identity](research/03-identity.md)).
4. **Choose quality within coverage.** Correct orientation in memory. VidBee checks decoding, native crop resolution, duplicate similarity and sharpness or exposure on the selected region. The operator checks the face, other people, screenshot borders, overlays and watermarks, and supplies framing, angle and outfit labels for the coverage report. Prefer the best eligible representative within each duplicate group. Then cap repeated sessions and outfits, cover front, three-quarter and profile views and vary framing, light and background. Break ties by stable ID. Report missing bins. Avoid importing scores and thresholds without testing them against reviewed examples ([selection](research/02-selection.md), [quality](research/04-quality.md)).
5. **Caption the pixels that will ship.** List visible, variable facts first. Render one approved caption per model from those facts. Check for absent or repeated triggers and text truncation mechanically. The operator checks accessories, subject count, orientation, names and obscured faces against the approved pixels. Keep edits and reasons. Compare the two approved strings with the loaded text. A VLM may draft facts later, subject to an audit on held-out caption examples ([captioning](research/06-captioning.md)).
6. **Publish both profiles from the same selection.** Show the operator the exact selected likeness, sources, final crops, intended training use and both targets. Require one confirmation covering the pair. Block publication if it is missing or stale. Reconfirm if the selected material or intended use changes. A retry on identical material and use needs no second confirmation. Use separate input directories and caches, with stable stems and no writable links to originals. Render into private staging, verify digests and the complete selection, then recheck library generation, revision, answers and file stamps before publishing into a fresh destination. Cancel on drift or collision. Reserve a new directory exclusively, fail if it already exists even when empty, and expose a completion receipt only after both profiles validate. Never publish a receipt for a partial attempt. Never use a plain directory rename as the no-overwrite check. The existing graph export demonstrates checks around a staged file, while publishing a pair of directories is new work (`apps/desktop/src/main/lib/legacy/PartyExport.driver.ts:18-68`, [layout and fixtures](research/08-export.md#9-loader-checks-for-a-fixture-author)).
7. **Compare checkpoints under fixed conditions.** Record the unmodified base, several steps and strengths. Run matched prompts and seeds for familiar and missing views, a novel outfit and scene, and a no-trigger control. Evaluate Krea on Turbo. Blind the order and rate likeness against sealed originals, prompt adherence, artifacts, memorized clothing/backgrounds and near-copies. Count detection failures explicitly. Pick the earliest checkpoint meeting the agreed quality bar or report no winner. For video add subject consistency through motion, cut artifacts and reference adherence ([evaluation precedents](research/08-export.md#5-checkpoint-comparison)). These are proposed tests, with no measured winner yet.

## Rabbit holes

- **Graph expansion, face models and VLM captions.** First prove the human-reviewed path. No tag coordinates are needed because the reviewer chooses the subject region. Defer caption models until a reviewed set exists for measuring errors. Defer automatic matching until the model's allowed use, local calibration examples and an unknown-person test are established. A pair threshold cannot stand in for a gallery search.
- **Video.** Add segment-level assessment after stills. The missing H3 one-frame prompt guide and untested mixed video/image recipes do not affect the dedicated H3 Image reader. Detect scene changes, inspect subject continuity, trim and re-probe the exact frame count, then caption. For ordinary musubi H3 targets at 24 fps, intersect `17n+5` with 5–15 seconds, giving 124 through 345 in steps of 17. A 107-frame clip fits the grid but fails the standard duration check. FL2VA training draws conditions from the crop. Ref2VA requires ordered references. In musubi the `ref` teacher uses its own target clip, while `subject_ref` takes image references from the training side. Keep evaluation material out of both (`musubi-tuner/src/musubi_tuner/minimax_h3_train_network.py:388-417`). Treat R2V as a user-facing reference-video intent until a distinct loader is shown. Keep audio explicit per profile ([video](research/05-video.md), [contracts](research/08-export.md)).
- **Restoration, generated angles and masks.** Keep the baseline observed. A new pose is an experiment with its own lineage and comparison against that baseline. Defer generative repair and enlargement because extra detail can change the face. A mask requires proof the loader uses it and that it stays aligned. Never use a generated example to prove its own fidelity ([gaps](research/07-gaps.md), [quality](research/04-quality.md)).
- **Multiple named drafts.** Defer switching and branching until a single resumable draft and immutable receipts work across source changes.
- **More trainers and an integrated training UI.** Compare the additional readers in [08](research/08-export.md). Defer more writers until the first two consume identical reviewed IDs. Trainer execution and checkpoint browsing are separate work.

## No-gos

- No tag, follower, ownership, model score, cover or post-wide inference may override an operator verdict. Never infer a relationship from a group photo or overwrite the graph to improve an export ([01](research/01-baseline.md), [03](research/03-identity.md)).
- No largest-face shortcut, silent acceptance when a required check fails, borrowed universal threshold, duplicate quota padding or group image with an unresolved subject ([02](research/02-selection.md), [04](research/04-quality.md)).
- No in-place source edits, writable hard links, invented detail in the observed baseline, related train/evaluation examples, or reused caches after a caption or recipe change ([04](research/04-quality.md), [07](research/07-gaps.md)).
- No scraped post as a training caption, silent sidecar fallback, duplicated teacher instructions, frozen-frame padding or swapped H3 Image/video adapters ([05](research/05-video.md), [06](research/06-captioning.md), [08](research/08-export.md)).

## Map

The [plan for `party-lora-still-export`](../../goals/party-lora-still-export/PLAN.md) maps the first vertical slice from one party’s reviewed appearances to two loader-checked datasets.

| Step | Existing point of contact | NET-NEW proof |
| --- | --- | --- |
| Read candidates | `P/PartyLibrary.ts:87-101,129-175,298-305`, `P/PartySession.ts:90-106`, `P/PartyServices.ts:26-40` | Use a bounded snapshot of this party. Join digest and answer versions. The displayed gallery can be filtered and paginated (`apps/desktop/src/renderer/src/pages/Parties.tsx:391-414`), so the currently rendered tiles alone cannot define selection. Reject absent, unjudged, excluded, offline, unhashed and wrong-party fixtures. |
| Review the rendition | `apps/desktop/src/main/ipc/PartyRpc.layer.ts:42-47` shows the existing graph commands. `P/PartyMedia.ts:171-194` supplies reference semantics. | Separate review controls and assessment history. Keep the existing graph verdict and reference controls independent (`apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx:488-493,524-536`). Accept a clean crop, skip an inseparable group, preserve both parties' graph facts and invalidate stale approvals. |
| Resume a draft | `P/PartyRecovery.ts:84-116` and `apps/desktop/test/parties/PartyRecovery.spec.mjs:107-157` describe forget and recovery behavior. | Save, close and reopen one draft. Restore crops, captions, skips and receipts. Keep other parties isolated, invalidate stale approvals and reconcile forgotten items before display. |
| Freeze selection | `P/PartyFilesWorker.entry.ts:40-81` provides the SHA-256 and file stamp precedent. | Group derivatives and reposts, reserve a disjoint evaluation group, report shortfalls and reproduce the same IDs and ordering on a rerun. |
| Write and verify | `apps/desktop/src/main/lib/legacy/PartyExport.driver.ts:26-68` and [trainer inputs](research/08-export.md#9-loader-checks-for-a-fixture-author) | Stage AI Toolkit H3 Image and musubi Krea 2 Raw, refuse a missing or stale caption and an existing destination, then compare actual loader IDs and text to the manifest. Hash the fixture originals and compare graph facts before and after. |

### Worked acceptance fixture

All identifiers below are invented. Give every content item one current, available occurrence unless the row says otherwise. Use A as the sample ID for the shared bytes of A and B. VidBee stores a unique digest on content and separate paths on occurrences (`P/PartySchema.ts:59-69`).

| Input for party P | Expected outcome |
| --- | --- |
| A and B are occurrences of the same bytes with different source accounts. The shared content item has one positive verdict for P. | One candidate with both sources preserved. Every related copy stays in the same split. |
| C shows P and Q. Each has a positive judgment. A reviewed crop excludes Q. | One approved rendition for P. Keep both appearance rows on C, with no new graph content item. |
| D is tagged at post level and unjudged. E has a hash and a negative verdict. | Neither enters the first pass. Retain the original evidence. |
| F and its screenshot are in a reserved session. | Neither can supply training pixels, reference crops or a generated input. A post-crop collision blocks publication. |
| A is a qualifying reference. D is marked as a reference but remains unjudged. | Show A beside C and allow A to train after approval. Never show D as a review reference. Repeat with no references and expect the same approved IDs. |
| Only one group remains after merging related sources. | Export both profiles with “no independent evaluation set” in the UI and receipt. No sample doubles as evaluation material. |
| G has a positive verdict but a caption describes the wrong outfit. | Hold for correction. Editing the training caption leaves the social post intact. |
| Both profiles are ready. Confirm once, retry unchanged, then change the crop or intended use. | Record one confirmation for both. The unchanged retry reuses it. Any material or use change blocks both exports until reconfirmed. |
| After approval, P’s answer on C changes and is then restored. | The answer version alone invalidates the old plan. Do not publish either profile until rechecked. |

On the clean run use A and C as the two training IDs, reserve F for evaluation and leave G pending. Both readers must return exactly A and C before repetition or augmentation. Two samples exercise the handoff only. They say nothing about the number of images needed for likeness.

### Proof boundary

Use pinned reader versions in a controlled test. Compare IDs, media digests and loaded captions before augmentation and repetition. These acceptance tests can establish input compatibility without running a training job. Reserve actual generation and likeness comparisons for later, because they require trained checkpoints and independent examples. Mark unavailable reader tests as unproven.

The slice is complete only when both readers consume the intended set without silent substitutions, the negative fixtures fail with reasons, the sources and graph remain unchanged, and the receipt identifies the exact recipes. This packet contains static research. It supplies no loader, training or likeness proof.
