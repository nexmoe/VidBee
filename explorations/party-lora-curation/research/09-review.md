---
type: Research
title: Adversarial review of research reports 01–08
description: Each numbered claim in the eight curation reports was checked against the cited code and its callers and marked Confirmed, Weakened or Refuted. The review then reconciles the conflicts between reports and ends with an Adopt/Adapt/Skip list and the open evidence gaps.
tags: [review, parties, lora, curation, identity, h3, krea2]
---

# Adversarial review of research reports 01–08

Review date: 2026-12-16. The VidBee tree was read at `e7226a77` plus the uncommitted party files.
`refs/` means `~/YeeBois/references/dataset-curation-inspiration/` (read after `SOURCES.md`).
`P/` means `apps/desktop/src/main/lib/parties/`. Nothing was installed or run, and no live
profile or library media were read. README and docs numbers count as **claims**.

Admission scope: Benjamin limited the first pass to verified files with an `appears` verdict
([decision](../decisions/2026-12-16-candidate-pool.md)). Where a report assumes a wider pool,
this review corrects it to that scope. This review records no decisions.

**Verdicts.** Confirmed means the cited code does what the claim says. Weakened means the
mechanism is real but the scope, consequence or evidence is wrong. Refuted means the code shows
the opposite.

## Summary

This ledger evaluates the original numbered claims. The reports now carry review notes and follow-up corrections. In particular, 02 narrows the pool, 03 adds a Pixlstash cross-check, and 08 reflects the [trainer handoff](../decisions/2026-12-16-still-trainers.md). The counts retain the original verdicts.

- 40 claims: 32 Confirmed, 7 Weakened, 1 Refuted (ID-4). Two side claims are also refuted:
  02 shortlist row 6 and the H3 Image path implied by 08 §8 (see the ledger notes).
- **The largest correction.** pixlstash (GPL-3.0, outside the original five identity references)
  already does what 02 and 03 call NET-NEW. It stores one row per face keyed by model pack,
  scores a picture by its best-matching face and assigns faces to the people known to be in a
  picture.
- **The largest conflict.** 08 initially recommended writing musubi first. musubi cannot train the actual
  H3 Image checkpoint, and a LoRA trained on the H3 video base does not carry over to H3 Image.
  An H3 Image slice therefore needs ai-toolkit (or diffusion-pipe or SimpleTuner) as its writer.
- **A new risk.** VidBee's verdict is overwritten in place, with only a counter. A curation
  store that does not snapshot `answer_version` will keep an item after the operator flips it
  to `absent`.

## Claim ledger

### 01 Baseline (BL)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **BL-1** | Confirmed | `verified` is `i.sha IS NOT NULL` in both projections (`P/PartySchema.ts:516`, `:550`). `publish` sets `sha` only after hashing (`P/PartyEvidence.ts:476-501`). `ignored.sha` is constrained to 64 characters (`P/PartySchema.ts`, `ignored` table). | None |
| **BL-2** | Confirmed | The only `INSERT`/`DELETE` on `appearance` in `apps/desktop/src/main` is `judge` (`P/PartyMedia.ts:152-158`), reached only through the `Parties.Judge` RPC (`apps/desktop/src/main/ipc/PartyRpc.layer.ts:46`). The membership union (`P/PartySchema.ts:538-546`) admits owned evidence with no verdict. | Note that `reference` rows need **no** verdict: `SetReference` checks only gallery membership and `kind='image'` (`P/PartyMedia.ts:171-176`, `P/PartyLibrary.ts:87-100`). An identity anchor built from `reference` can therefore contain an unjudged image. Require `reference ∧ appears` for anchors. |
| **BL-3** | Confirmed | `projectTags` joins `t.member_id IS NULL` (`P/PartySocial.ts:55`), so a post-scope tag supports every member. | None |
| **BL-4** | Confirmed | `accountFor` requires `owner === partyId` (`P/PartyCollections.ts:81-92`). Follows and comments call `actor(..., false)` (`P/PartySocial.ts:381`, `:401`). The view recurses only over `canonical` (`P/PartyGraph.ts:232-236`). | None |
| **BL-5** | Weakened | Migration 7 and the newer-store refusal hold (`P/PartySchema.ts:16`; `P/PartyStore.ts:157-158`; `apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts:100-101`). However, the dirty triggers enumerate a fixed list of five tables (`P/PartySchema.ts:145-158`), and the graph is a fixed view. A new table joins neither unless code adds it there. | Keep the separate store, for versioning and blast radius. It must also store each admitted item's `answer_version` and re-check it before export (see Overwriting). |

### 02 Selection (SEL)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **SEL-1** | Confirmed | Largest-face picks: `refs/lookbook/lookbook/scorers/person.py:141-146`; `embedders/arcface.py:108-113` against its docstring at `:68-69`; `refs/pixel-curator/pixel_curator/curate/smart.py:404`; `refs/dataset-curator/app/dataset_curator_v2.py:4013-4018`. Nuance: lookbook's `person` profile runs `single_face_only` (`profiles/person.yaml:27`), so it **drops** group shots rather than mis-scoring them. | 02 shortlist row 6 says "no reference implements" best-face matching. That side claim is **refuted**: `refs/pixlstash/pixlstash/routes/pictures/_face_search.py:73-110` scores each picture by its best-matching face, combining queries per face first. Port that idea. Reimplement the idea independently. Review GPL obligations before any code reuse. |
| **SEL-2** | Weakened | Facility location is a coverage objective, not a dispersion objective. The first picks are the central images (`refs/lookbook/lookbook/selectors/submodular.py:105-118` and its own comment). An outlier gains only after the main cluster is covered, so a wrong person is picked late, not first. `IdentitySimilarity` is also exposed through `http.py:158-165` and `mcp.py:138`, not only `__init__.py`. | The conclusion stands for a corrected reason. Diversity in ArcFace space spends the quota on identity-embedding variance and lets impostors in once the cluster saturates. Use a scene embedding for diversity and keep identity as a separate gate. |
| **SEL-3** | Confirmed | `refs/lookbook/lookbook/scorers/identity.py:60`, `:74`; `refs/pixel-curator/pixel_curator/rescore.py:35`; `refs/dataset-curator/app/dataset_curator_v2.py:594-595`. Also, `diverse.py:149`, `:161` defaults `min_identity=0.0`, which turns the identity gate off. | None |
| **SEL-4** | Confirmed | `rescore.py:26-29`. `sidecar.py:7`, `:194-201` names Google face-recognition tags as the source. cull forbids inferring presence from the topic (`vision_prompt.py:19-21`). | Add an evidence gap: `social_tag` has no coordinates (`P/PartySchema.ts`, `social_tag`). Whether gallery-dl exposes Instagram tag positions was not verified (it is not vendored here). |
| **SEL-5** | Confirmed | pixel-curator reports a shortfall (`diverse.py:225-236`). lookbook backfills unless `strict` (`quota.py:114-123`). dataset-curator falls back past its caps (`dataset_curator_v2.py:11546-11553`). | None |

**Original conflict with the decision.** 02 step 1 initially pooled every gallery row with `kind='image'`, `excluded=0`
and a `sha`. That includes unjudged, owned items, which the decision excludes. Corrected pool:
`gallery` rows for the party with `verdict='appears' AND verified=1 AND excluded=0 AND kind='image'`
(`P/PartySchema.ts:528-555`). The `gallery` cache is rebuilt before commit, so it agrees with
`appearance` inside one read transaction.

### 03 Identity (ID)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **ID-1** | Confirmed | All thresholds are constants. pixlstash labels its own as "placeholders until they are calibrated" (`refs/pixlstash/pixlstash/services/face_clusters.py:49-53`). cull's active learning nudges VLM score thresholds, not identity (`refs/cull/pipeline_code/active_learning.py:232-250`). | None |
| **ID-2** | Confirmed | `passed_biometric = True` until an anchor and an embedding both exist (`refs/comfyui-dataset-workstation/zit_biometric_culling_gate_node.py:228-243`). Also, `enable_culling_gate=False` passes everything (`:247`). | None |
| **ID-3** | Confirmed for the four named tools | Coach `analyze_dataset.py:788-790`; workstation `:61-68`; the others as in SEL-1 | The wider set has a better pattern: pixlstash per-face rows with a model pack (`face_clusters.py:278-312`) and best-face scoring. Adapt it. |
| **ID-4** | **Refuted** | pixlstash runs a face-likeness search over the library (`_face_search.py:202-330`) and average-linkage identity clustering at a threshold (`face_clusters.py:1-60`, `:134`). It also assigns faces to the people known to be in a picture, greedily by best pair (`scoring/character_likeness.py:275-305`, used from `vault.py:2498-2509`). It is "liberal on purpose", with no threshold, and falls back to the largest face. | For a **known cast**, start from the parties with `appears` on the same item. Unmatched people and faces must be allowed, because the graph may be incomplete. Adapt pixlstash's greedy best-pair assignment with a calibrated threshold and margin, and **without** the largest-face fallback. Open-set 1:N stays deferred and outside admission. |
| **ID-5** | Weakened | The labels exist, but: (a) their counts are unknown, since no live store was read; (b) a threshold calibrated on the same `appears` files that job A audits is circular; (c) anchors may be unjudged (BL-2); (d) a file label equals a face label only on single-face files; (e) VAL@FAR at a low FAR needs many impostor pairs. Faces in `absent` files and other parties' references can supply them. | Treat calibration as a measurement to run. Use k-fold, so that no audited item is scored with a threshold fitted on its own fold. Record pair counts in the result, and report "insufficient labels" rather than fall back to a constant. |

### 04 Quality (Q)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **Q1** | Confirmed | 4 bands of 16 bits (`refs/pixel-curator/pixel_curator/curate/duplicates.py:28`), threshold 6 (`:26`), and only pairs that share a band are compared (`:116-139`). By pigeonhole, a shared band is guaranteed only up to distance 3. | Implement the 8×8 band index from the pigeonhole bound. lora-forge is AGPL-3.0, so do not copy its code. |
| **Q2** | Confirmed | cull 1500 with an 8-neighbour kernel (`prefilter_aesthetic.py:76-80`, `:100-104`). dataset-curator 25–45 at 512 px (`dataset_curator_v2.py:283-307`). | None |
| **Q3** | Confirmed (as a rationale) | `dataset_curator_v2.py:297-308`. The value ranges in `:287-296` are the author's claims. | It depends on face boxes, so order it after the face worker. |
| **Q4** | Confirmed | `post_frame_duplicate_refresh` (`dataset_curator_v2.py:2837-2870`), with greedy anchors at threshold 2 | None |
| **Q5** | Weakened (consequence) | The hard links are real (`refs/lora-forge/LoraForge.Core/DatasetPrepEngine.cs:78-88`, `:162-180`). However, VidBee's stamp is `dev:ino:size:mtimeNs:ctimeNs` (`P/PartyFilesNode.ts:10-13`). An in-place write changes the stamp, and the scan re-hashes the file (`P/PartyScan.ts:173-194`). `replace` then creates new content with **no verdict** (`P/PartyEvidence.ts:405-436`). The hash is not silently broken. The `appears` verdict and the curation key are orphaned instead. Creating the link alone bumps ctime and forces a re-hash. | Copy or reflink, and never link (the recommendation gets stronger). |

### 05 Video (V)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **V1** | Confirmed | 107/24 s ≈ 4.46 s fails the 5–15 s gate unless `allow_experimental_duration` is set (`refs/musubi-tuner/src/musubi_tuner/minimax_h3_cache_latents.py:217-222`). Fizgig also accepts 107 frames (`refs/fizgig/docs/MINIMAX_H3.md:144`). | None |
| **V2** | Confirmed | `appearance` is keyed by `(party_id,item_id)` only (`P/PartySchema.ts:82-85`). | Frames taken from an `appears` video do **not** inherit the verdict. They are derivatives outside the admitted set. |
| **V3** | Weakened | FL2VA conditions do come from the crop (`minimax_h3_cache_latents.py:243-246`). However, the `ref` teacher uses the training clip **itself** as its reference by design (`docs/minimax_h3_advanced.md:105-107`, `:164`). The "other pictures" rule applies only to `subject_ref`, which is experimental and accepts **image references only** (`src/musubi_tuner/minimax_h3/media.py:90-93`; `advanced.md:123-127`). | Take references from other items only for `subject_ref` and for Ref2VA as a task. The `first,last` and `ref` teachers need no external references at all. |
| **V4** | Confirmed | With `head`, a clip shorter than the target appends no crop (`refs/musubi-tuner/src/musubi_tuner/dataset/image_video_dataset.py:866-869`). | None |
| **V5** | Confirmed | The validator hard-codes `4n+1` (`refs/klippbok/klippbok/video/validate.py:50-61`; `config/data_schema.py:135`, `:212-228`). | None |

### 06 Captioning (R06)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **R06-C1** | Confirmed | ai-toolkit H3 video defaults to 512 and trims only the caption tail; 0 disables the cap (`minimax_h3.py:222-226`; `src/text_encoder.py:92-113`). H3 Image caps at 4096 (`minimax_h3_image.py:77`). musubi errors above 32768 rows (`text_encoder.py:42`, `:250-257`). | None |
| **R06-C2** | Confirmed | `subject_ref` wraps unless `teacher_caption` is set (`text_encoder.py:642-665`; `minimax_h3_cache_text_encoder_outputs.py:183-186`). The `ref` teacher header is also unconditional (`:669-690`). | None |
| **R06-C3** | Confirmed | No H3 JSON is tracked at `1b67b44`, and the loader returns `{}` (`refs/comfyui-qwenvl/py/AILab_Utils.py:263-274`). The engine exposes hooks for an external "Comfyui-Minimax-H3-Promptor" (`py/qwenvl_engine.py:5`, `:321`), and `web/js/appearance.js:19` names a Director node this repo does not define. | Treat the inventory entry as unverified. Leave the reference checkout unchanged. |
| **R06-C4** | Confirmed | `social_post.caption` is overwritten by any newer non-empty value (`P/PartySocial.ts:312-316`). | None |
| **R06-C5** | Confirmed | `max_length 512`, `truncation=True`, fixed system prefix (`refs/musubi-tuner/src/musubi_tuner/krea2/krea2_encoder.py:93`, `:187-210`). | The community recipe contradicts itself: its template lists `[hair]` (`refs/krea2-lora-training/README.md:88`) while `:91` says to keep hair out. Treat it as advice only. |

### 07 Generated material (G07)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **G07-1** | Confirmed, and worse | The generator is passed the source set. Optional anchor and chained views can take priority (`refs/dataset-deviser/studio/pipeline.py:160-170`). A single-reference engine can still see the later hold-out when it leads that list. | Seal the hold-out first (see Holdout). |
| **G07-2** | Confirmed in substance | No code computes a metric. The grep statement is wrong: "likeness" appears in `refs/comfyui-krea2edit/CHANGELOG.md:11`, `:71`, `:103` and `README.md:70`, but only as unmeasured claims. | None |
| **G07-3** | Confirmed | `restored` records the request (`studio/preprocess.py:207-226`). A missing chunk reads as `{}` (`dataset_stats.py:32-38`) and disqualifies the photo from the hold-out (`package.py:117`). | None |
| **G07-4** | Confirmed | Noise is added to the input latent (`refs/comfyui-supir/nodes_v2.py:494-502`). The defaults disagree (`refs/comfyui-seedvr2-video-upscaler/src/interfaces/video_upscaler.py:159` against `:230`). | None |
| **G07-5** | Weakened | It is true that no derived-artifact concept exists. However, VidBee never walks folders: no Party module calls `readdir`. Content enters only through collection member reports and the scan of tracked locations (`P/PartyScan.ts:122-194`; `P/PartyEvidence.ts:267-316`). A derivative becomes content only if it overwrites a tracked path or a task reports it. | Keep lineage in the curation store, not in a `derived_artifact` table in `parties.db` (BL-5), and write outputs outside every download root. |

### 08 Export (E)

| ID | Verdict | Decisive evidence | Corrected recommendation |
| --- | --- | --- | --- |
| **E-1** | Confirmed | Fizgig caps at 124 frames (`refs/fizgig/src/fizgig/families/minimax.py:351-355`). diffusion-pipe rounds to a multiple of 17 (`refs/diffusion-pipe/models/minimax_h3.py:269-273`), and its example buckets are `[1,34,68,102,136]` (`examples/minimax_h3_dataset.toml:8-9`), so 124 frames land in a still lower bucket. | None |
| **E-2** | Confirmed | musubi's only "h3_image" hits are image-dataset validators (`refs/musubi-tuner/src/musubi_tuner/minimax_h3/cache_plan.py:51`). The adapter named for H3 Image targets the FL2VA base (`docs/minimax_h3.md:177`). H3 LoRAs do not carry over to H3 Image (`refs/fizgig/docs/MINIMAX_IMAGE.md:27`). | See the H3 Image reconciliation below. |
| **E-3** | Weakened | The first half is confirmed (`refs/diffusion-pipe/docs/minimax_h3_notes.md:31`). The second half is wrong: ZenTrainer reads ordered reference files into ComfyUI's `MiniMaxH3ReferenceToVideo` (`refs/zen-trainer/engine/zentrainer/harness/data/edit.py:39-42`, `:203-223`). The SimpleTuner citation path also lacks a folder level (`simpletuner/simpletuner/helpers/models/minimaxh3/model.py`). | None |
| **E-4** | Confirmed, conflict resolved | The ai-toolkit docstring (`minimax_h3_image.py:18-20`), diffusion-pipe (`docs/supported_models.md:695`) and Fizgig (`docs/MINIMAX_IMAGE.md:25`) agree: the encoder is shared and only the decoder differs. lora-pilot's line is a lone doc. | Keep the exports separate, because the weights differ. |
| **E-5** | Confirmed | ai-toolkit's `krea2` loads only a training adapter (`extensions_built_in/diffusion_models/krea2/krea2.py:379-380`). The generic `inference_lora_path` needs that adapter to exist (`toolkit/models/base_model.py:476-480`). There is no Turbo DiT swap. | None |

## Reconciliations

**Graph projections against operator judgment.** One rule covers 01–08. Only the operator's
`appears` admits a file (BL-2, decision). Tags, publisher, ownership, identity clusters and
machine scores may only (a) order review queues, (b) flag an admitted file for review or for a
crop, or (c) drop a file from **one dataset build** with a recorded reason. None of them may add
a file or write `appearance`, `exclusion` or `reference`. This corrects three places:

- 02's pool (above).
- 08's "pairing query over identity clusters". References must be the same party's other
  `appears` images, preferring `reference ∧ appears`.
- 07's B arm. A generated angle is never admitted under this decision.

A cheap, rule-safe signal already exists. Other parties' `appears` rows on the same item mark it
as a known group photo (`appearance_item` index, `P/PartySchema.ts:86`). That flag sends the item
to the crop step, not to a drop.

**1:N against calibration.** Under appears-only admission, admission needs no 1:N matching. What
it does need is:

1. a 1:1 audit threshold per party, calibrated per model with k-fold (ID-5);
2. closed-set face assignment on files with several `appears` parties (ID-4, pixlstash pattern).

Open-set 1:N needs impostor statistics from unknown people. It belongs to later graph-review
suggestions, after the 1:1 threshold exists.

**Overwriting.** Four mechanisms can silently change what a curation key means:

- The verdict is updated in place, keeping only a counter (`P/PartyMedia.ts:155-166`). Snapshot
  `answer_version` per admitted item and fail the export if it changed.
- Hard-linked or in-place writes orphan the verdict (Q5). pixel-curator writes rotations back
  into the source (`refs/pixel-curator/pixel_curator/curate/smart.py:373-379`), and qapyq can
  overwrite on batch crop (`refs/qapyq/batch/batch_crop.py:308-323`). Never run either against
  library paths.
- musubi's `--skip_existing` cannot detect replaced media at the same path
  (`refs/musubi-tuner/docs/minimax_h3.md:88`). Every export must go to a new, immutable
  directory.
- 08 proposes to "stage the directory, rename it into place". On Linux, `rename` replaces an
  **empty** target directory, so it is not no-overwrite. Instead, create the final directory
  with a non-recursive `mkdir` that fails on `EEXIST`, then `link` each staged file into it, as
  `apps/desktop/src/main/lib/legacy/PartyExport.driver.ts:30-64` does for one file.

**Clip grid against duration.** These are separate rules. `17n+5` is the H3 VAE grid. The
duration range comes from each trainer: musubi 5–15 s, which can be bypassed; Fizgig at most 124
frames; ai-toolkit at least 5 frames; diffusion-pipe multiples of 17 and buckets. 05 and 08 agree
once the rule is data keyed by trainer and checkpoint family (cull `clip_rules.py:46-64`). 124
frames is the only length both musubi and Fizgig accept. Neither the reports nor this review
found a length that is valid in every trainer.

**Missing H3 rules.** The official prompt guide is absent from every clone. It matters for
one-frame **editing and inbetween** captions, where alignment lines are a "must"
(`refs/musubi-tuner/docs/minimax_h3_1f.md:191`), and for reference-declaration captions
(`:248`). The still identity slice does not need it:

- ai-toolkit H3 Image uses the prompt verbatim (`minimax_h3_image.py:15-17`).
- musubi `subject_ref` takes a plain trigger caption and wraps it itself (R06-C2).

For plain musubi one-frame rows, "follow the T2VA format where possible" stays unverified.

**H3 Image against video one-frame.** These are different checkpoints. musubi "image" rows train
one frame on the FL2VA video base (E-2), and those LoRAs do not load on H3 Image. 08's "musubi
first" therefore conflicts with any slice that names H3 Image. The on-disk still layout
(`image + <stem>.txt`) is the same for musubi `image_directory` and ai-toolkit `folder_path`, so
one reviewed still set can feed two configs. The caption text still differs per target (R06-C1,
R06-C5). The chosen still slice pairs ai-toolkit (`minimax_h3_image`) and musubi (Krea 2
Raw with Turbo previews, since ai-toolkit has no Turbo preview, E-5). The manifest must name the
checkpoint family and adapter.

**Wrapper support.** lora-pilot is a catalog. Its Python hits are model-catalog services only.
lora-dataset-studio writes ai-toolkit configs and refuses Ref2VA without references
(`backend/app/services/video_training.py:342-352`). Neither is a loader, and lora-dataset-studio
is PolyForm Noncommercial, so review its terms before reuse.

**Holdout leakage.** G07 #3 seals by sha closure, and that is not enough for social media:

- Reposts and recompressions differ in sha.
- Carousel siblings and burst frames are near-duplicates.
- Frames from one video share a session.
- A `reference` image can also serve as an H3 `subject_ref` reference.

Corrected rule: choose the hold-out before any derivation, at the level of a **post or session ∪
dHash group ∪ source video**. Then exclude from training every target, teacher reference and
generation parent that falls in that closure. Keep the hold-out disjoint from the identity anchor
too. Otherwise the likeness score rewards the gate's own selection.

**README benchmarks treated as claims, not evidence.**

- dataset-curator's five-captioner comparison on 12 images and its blur ranges.
- musubi's teacher effect sizes.
- ZenTrainer's "keep the 1750 checkpoint".
- krea2edit's "extremely improved likeness".
- SeedVR2's "one-step".
- lookbook's "0.85 is the common ArcFace operating point".

## Adopt, Adapt, Skip

| Idea | Rating | Why | TS and Effect v4 cost (licence) |
| --- | --- | --- | --- |
| Separate curation store keyed by `(party_id, sha)`, snapshotting `answer_version` | Adopt | BL-5, Overwriting | M. `S.Class` entries, a `CurationStore` `Context.Service` and its Layer, `HashMap` indexes |
| Appears-only pool query | Adopt | Decision; corrects 02 step 1 | S. A pure classifier tested with `it.effect` |
| Per-face rows keyed by model; best-face scoring; closed-set assignment across co-appearing parties, with threshold and margin | Adapt | ID-3, ID-4 (pixlstash) | M. The worker contract is decoded with `S.decodeUnknownEffect`. Ideas only (GPL-3.0) |
| Calibration per model with k-fold and VAL@FAR | Adapt | ID-1, ID-5 | M. A pure TS calibrator plus a `ThresholdSet` schema (refs/insightface code is MIT; the model packs are non-commercial) |
| Exact 8×8 dHash band index, groups against a representative, re-run after crops | Adopt | Q1, Q4 | S. `bigint` math with `HashMap` bands. Reimplement it (lora-forge is AGPL) |
| Face-region blur and exposure at a fixed size | Adapt | Q2, Q3 | M. Depends on face boxes and a decoder |
| Trainer and checkpoint-family contract as data; refuse off-spec items | Adopt | E-1, E-2, V1, V4 | S. `LiteralKit` targets with `S.Class` contracts |
| ai-toolkit writer for H3 Image, plus musubi for Krea 2 Raw with Turbo previews, sharing one still set | Adapt | H3 Image reconciliation | M per writer, as an `ExportWriter` Layer each |
| Immutable export directory: exclusive `mkdir`, then `link` per file; copy or reflink sources | Adopt | Q5, Overwriting | S. Generalizes `PartyExport.driver.ts` |
| Hold-out sealed by post, dHash group and source video, chosen before derivation | Adopt | Holdout | S once dHash exists |
| Training captions in their own store, with the facts → render → check pipeline | Adopt | R06-C4 | M |
| Thresholds from any reference, the `(cos+1)/2` rescale, tag-relaxed gates, largest-face fallback, hard-link export, last-frame padding, generative upscaling of training faces | Skip | SEL-3, SEL-4, ID-4, Q5, V1, G07-4 | Low for the rules, high for model-backed restoration |
| Generated angles in the admitted set | Skip under the current decision | Decision; G07-2 | High for generation and independent evaluation |

## Unresolved evidence gaps

1. **Label counts.** No `appears`, `absent` or `reference` counts per party were read, so it is
   unknown whether calibration, a hold-out and a useful training set fit inside the appears-only pool.
2. **Tag coordinates.** It is unknown whether gallery-dl exposes Instagram tag positions.
   VidBee stores none.
3. **H3 prompt formats.** The official H3 prompt-writing guide and the T2VA caption format for
   plain one-frame rows are missing from every clone.
4. **Face model.** Commercial rights were not established for a chosen pack. InsightFace marks its pretrained models for non-commercial research (`refs/insightface/README.md:38-44`). Check any alternative separately.
5. **Untested training paths.** Nothing was run. Musubi's own docs call mixed image and video
   training untested, and Krea 2 checkpoint choice from Raw previews is still unproven against
   Turbo output (E-5).
6. **Missing benchmarks.** No clone measures caption choices against LoRA outcomes, or
   ArcFace-space diversity against scene-space diversity.
