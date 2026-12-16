---
type: Research
title: Restoration, generated angles and the contamination gap
description: How six reference projects restore, upscale and synthesize missing angles from one subject's references, where they fail to separate generated from observed material, and what VidBee would need to keep a party's character LoRA dataset and its evaluation clean.
---

# Restoration, generated angles and the contamination gap

> **[Review outcome](09-review.md)** — G07-5 overstates automatic ingestion. The tagged source and queue paths matter. Keep the evaluation split disjoint across related posts, sessions, videos and derivatives.

Scope: restoration and upscaling, plus generating missing angles from a party's own
references, for realistic character LoRA datasets (MiniMax H3, Krea 2). When should
generated or upscaled images be left out, and how do they contaminate evaluation?

Read first: `~/YeeBois/references/dataset-curation-inspiration/SOURCES.md`. Every path
below that is not a VidBee path is relative to that folder. Nothing was installed or run.
I treated README statements as the author's claims and checked code wherever it existed.
**Code** means the cited lines do this. **Proposal** means VidBee does not have it yet.

## Top claims for adversarial review

- **G07-1 (code).** dataset-deviser leaks its held-out "fair likeness test" into training.
  `build_start` sorts the preprocessed photos by original area, largest first, and generates
  every shot from all of them (`dataset-deviser/studio/pipeline.py:263-265`, `:276-277`).
  The hold-out is taken later, at export (`studio/pipeline.py:339`), and it also takes
  real photos largest-first (`studio/package.py:111-119`). With `holdout=1`, the held-out
  photo is therefore `refs[0]`, which the docstring says leads generation
  (`studio/pipeline.py:250-251`). Generated training shots are conditioned on the photo
  the guide calls one "the LoRA never saw" (`studio/trainer_configs.py:663`).
- **G07-2 (code).** None of the three angle generators measures identity. krea2edit adds an
  attention bias toward the reference (`comfyui-krea2edit/__init__.py:170-199`), but no
  similarity score is computed. muse-character-sheet accepts a pose only when a person
  clicks Confirm (`muse-character-sheet/character_sheet_director.py:845-855,924-925`). qwenmultiangle builds only a prompt
  string (`comfyui-qwenmultiangle/nodes.py:128-167`). The likeness language in `comfyui-krea2edit/CHANGELOG.md:11,71,103` describes claimed improvements without a measured identity check. Any "identity-preserving"
  claim is therefore unmeasured until VidBee measures it.
- **G07-3 (code).** The only provenance in these projects is an unauthenticated PNG text
  chunk, and its `restored` flag records the request, not what ran. dataset-deviser writes
  `dd_source` (`studio/preprocess.py:221-226`) and treats a missing chunk as "generated"
  (`studio/dataset_stats.py:32-38`). `restored` is set to the `restore` request even when
  only basic Lanczos runs (`studio/preprocess.py:207-219`, `:225`). A re-encode strips the
  chunk, and the hold-out check never consults `restored` (`studio/package.py:117`).
- **G07-4 (code).** SUPIR and SeedVR2 synthesize detail. They do not recover it. SUPIR's
  sampler adds fresh Gaussian noise to the input latent (`comfyui-supir/nodes_v2.py:494-502`);
  "lower [control_scale] values allow more freedom from the input image" (`:421-423`).
  SeedVR2 is seeded (`comfyui-seedvr2-video-upscaler/src/interfaces/video_upscaler.py:77-84`)
  and histogram-matches colour to the input after generation (`src/utils/color_fix.py:249-352`).
  An upscaled face therefore contains model-invented skin and eye texture, and a LoRA learns
  it as the subject's.
- **G07-5 (code + VidBee).** VidBee's party store has no derived-artifact concept, so a
  generated image reported by a task could be mistaken for observed evidence. The scan follows tracked locations and queue members (`apps/desktop/src/main/lib/parties/PartyScan.ts:98-152`). `content` includes a digest and kind
  (`image|video|audio`) (`apps/desktop/src/main/lib/parties/PartySchema.ts:59-62`).
  `PartyEvidence` inserts every new file as content plus an occurrence
  (`PartyEvidence.ts:267-272`). The PROV vocabulary is already in the graph
  (`PartyGraph.ts:59-60`), but it is used only for post members and runs
  (`PartyGraph.ts:303-310`).

## What each project does

### Restoration and upscaling

| Project | What the code does | Evidence |
| --- | --- | --- |
| comfyui-supir | SDXL img2img with SUPIR's ControlNet. An optional "first stage" denoise-encoder pass can be skipped. | `README.md:22`; `nodes_v2.py:253-284` |
| | When given an input latent, adds `randn_like` to it before sampling. | `nodes_v2.py:494-502` |
| | Dials: `control_scale` (input adherence), `restore_cfg`, EDM churn. Default 45 steps. | `nodes_v2.py:371-380`, `:421-426` |
| | Per-image or per-tile captions steer the prior. | `nodes_v2.py:556-643` |
| | Non-commercial licence. The repo is frozen because SUPIR moved into ComfyUI core. | `LICENSE`; `README.md:5-9` |
| comfyui-seedvr2-video-upscaler | Diffusion upscaler for images and video. "One-step" is a README claim. | `README.md:319` |
| | Seeded, with optional input and latent noise injection. | `video_upscaler.py:77-84`, `:172-197` |
| | Video batches must be 4n+1 frames; temporal overlap blends across batches. | `video_upscaler.py:110-144` |
| | Colour correction after generation: LAB (wavelet base, then a/b histogram match), wavelet, HSV, AdaIN. | `src/utils/color_fix.py:8-13`, `:249-352` |
| | Trap: the colour-correction default disagrees. The node schema defaults to `lab`; the function signature defaults to `wavelet`. | `video_upscaler.py:159` vs `:230` |
| | No output metadata. A grep of `src/` and `inference_cli.py` for `PngInfo` or `exif` found nothing. | — |
| dataset-deviser (stage ①) | Restores only when needed, judged at dataset size: long side below target, lossy format below 2× target, or Laplacian variance below 120. | `studio/preprocess.py:25`, `:72-87` |
| | Runs the 4× model only when the source is below target. Otherwise it only removes JPEG artefacts. | `studio/preprocess.py:99-115`, `:213-214` |
| | Images enlarged more than 1.33× start unticked in Quick build: "upscaling invents detail, and the LoRA learns that as the subject's texture". | `studio/pipeline.py:198-206`; `app.py:1798-1828` |
| | Export stats warn when images were upscaled. | `studio/dataset_stats.py:103-128`, `:170-180` |
| | Training copies keep their background. A white cut-out "teaches the LoRA white backgrounds and cut-out edges". | `studio/preprocess.py:256-262` |

### Generating missing angles

| Project | What the code does | Evidence |
| --- | --- | --- |
| comfyui-krea2edit | Krea 2 edit LoRA. The source is injected as clean in-context tokens and also into the Qwen3-VL text encoder. | `README.md:3-6`, `:35-71` |
| | `ref_boost` is an additive log-bias on attention from the target to the reference, optionally masked to the face. | `__init__.py:170-199`, `:304-309` |
| | Geometry must match training byte for byte, or a seam doubles. | `__init__.py:107-167` |
| | `grounding_px` trades identity against edit adherence. Stay at or below 2 MP. Placing two people is "still imperfect". | `README.md:68-71`, `:108-113` |
| | The author disclaims non-consensual use on real people. | `README.md:174-182` |
| muse-character-sheet | Five fixed poses (portrait, front, left, right, back), each a krea2edit plus NAG pass. | `character_sheet_director.py:32-33`, `:390-435` |
| | The prompts say "Retain ALL clothing". | `character_sheet_director.py:149-180` |
| | `ref_boost` copied front-garment details onto the back view, so the back pose gets a 0.5× multiplier. | `character_sheet_director.py:123-134` |
| | Every pose is RMBG-cut onto a white background. | `character_sheet_director.py:183-186`, `:443-448` |
| | Acceptance is a human Confirm. Seeds and state persist in `state_json`. | `README.md:5-7`; `character_sheet_director.py:9-17` |
| | Requires a "filter bypass" LoRA. The repo has no licence. | `README.md:52-53`; SOURCES.md runners-up |
| comfyui-qwenmultiangle | Quantizes azimuth into 8 bins, elevation into 4 and distance into 3, then emits `<sks> {view} {elevation} {distance}`. | `nodes.py:128-167` |
| | `camera_info` describes only the preview camera. | `nodes.py:27-45` |
| | The pixels come from Qwen-Image-Edit-2511 with fal's Multiple-Angles LoRA and a 4-step Lightning LoRA, wired in the workflow. | `comfyui-qwenmultiangle/workflow/image_qwen_image_edit_2511_multiangle_camera.json:333-403`; `README.md:19`, `:38` |
| dataset-deviser (stage ②) | A 24-shot plan: 9 angles, poses, 7 close-up emotions. | `studio/shotplan.py:1-10`, `:56-72` |
| | The "Identity only" policy gives each shot a different outfit, so the LoRA does not learn the outfit as the identity. | `README.md:237-240`; `studio/pipeline.py:274-275` |
| | Anchor shot for references cut off at the waist. | `dataset-deviser/studio/pipeline.py:131-146,165-174` |
| | Local generation uses Qwen-Image 2.1 under the Qwen Research License; cloud generation uses Gemini. | `README.md:56-58` |
| | Advisory near-duplicate dHash. | `studio/dedupe.py:1-30` |

### Evaluation

The only hold-out mechanism is dataset-deviser's. It holds out real photos only ("a
generated shot is no test of likeness"), keeps at least one image for training, copies
the held-out photos outside the trainer's folder and records them in `metadata.json`
(`studio/package.py:111-155`). Likeness is a person's 1–5 score per epoch, checked with a
0.6–1.4 strength sweep (`studio/trainer_configs.py:656-694`). G07-1 shows the leak in it.
Two smaller traps:

- **The held-out file is the processed copy.** It is the stage-① output, resized and
  possibly restored, not the original (`studio/package.py:152` copies `img`, the prepped
  path).
- **Largest-first removes the best training photos.** Choosing the largest real photos takes
  the highest-quality ones out of training.

## Shortlist

TypeScript/Effect v4 cost: **S** is under a day, **M** is a few days, **L** is a week or more.
Each cost assumes the model runs out of process (ComfyUI or a hosted API) and VidBee owns
only the schema, the ledger and the gates.

| # | Idea | Source | Verdict | Reason | Cost |
| --- | --- | --- | --- | --- | --- |
| 1 | Derivation lineage for every non-observed image: parents' sha256, tool, model and weights hash, seed, parameters, scale factor | dataset-deviser `dd_source`, generalized | **Adapt** | Needed for every gate below. Keep it in a VidBee table keyed by output sha, not a PNG chunk (G07-3). PROV `wasDerivedFrom` and `wasGeneratedBy` are already in `PartyGraph.ts:59-60`. | M: a `Derivation` schema, a `LiteralKit` kind (`restored`, `upscaled`, `generated-angle`, `edited`), a ledger service and a migration |
| 2 | Keep derived artifacts out of `content` and `observation` | VidBee gap (G07-5) | **Adopt** (proposal) | A generated face must never count as evidence that a party appears, and must not join the graph as observed. | S–M: a separate `derived_artifact` table and a check constraint |
| 3 | Hold-out sealed by lineage: choose the hold-out *before* any restoration or generation, and exclude every descendant of a held-out sha from training | Fixes G07-1 | **Adopt** (proposal) | dataset-deviser's order is exactly the leak. Sealing by sha closure is cheap once #1 exists. | S on top of #1 |
| 4 | Hold out original bytes, not the prepped copy, and choose a stratified (not largest-first) sample | Fixes the evaluation traps above | **Adopt** (proposal) | Evaluating against a resized or restored image measures the pipeline, not likeness. Largest-first removes the best training data. | S |
| 5 | Untick any image enlarged more than about 1.33×; warn on upscaled sources in export stats | `pipeline.py:198-206`; `dataset_stats.py:103-128` | **Adopt** | Simple and measured at dataset size. Compute the factor from the lineage ledger, not file metadata. | S |
| 6 | Restore only when needed (target size, lossy format, Laplacian variance) | `preprocess.py:72-87` | **Adapt** | The heuristics are sound, but the threshold of 120 is uncalibrated. Treat it as a review flag, not an automatic trigger. | S, plus a decode dependency (sharp or a worker) |
| 7 | Generative restoration (SUPIR, SeedVR2) on training images | G07-4 | **Skip for training faces; Adapt as reference-only** | Invented texture becomes identity. Use restored copies only as conditioning references for generation, never as training targets. SUPIR's licence is non-commercial. | none (policy) |
| 8 | SeedVR2 for H3 video clips | `video_upscaler.py:110-144` | **Skip for now** | Same contamination risk, applied to every frame. The 4n+1 batch rule and the colour-default trap (`:159` vs `:230`) add operational surprises. Revisit after an identity gate exists. | High · temporal restoration and validation |
| 9 | Fill missing angles with Krea 2 identity edit | krea2edit | **Adapt** | It is the Krea 2-native path, and `ref_boost_mask` can pin the face. It must pass an identity gate (#11). Generation stays at or below 2 MP, one person per image (`README.md:108-113`). Krea 2 Community License on the weights. | M (a ComfyUI client plus job ledger) |
| 10 | Five-pose sheet from muse-character-sheet | muse | **Skip** | No licence, a filter-bypass LoRA, white-background cut-outs (the background trap from `preprocess.py:256-257`) and "Retain ALL clothing" (see `muse-character-sheet/character_sheet_director.py:141-170` for the prompt variants). | High · generation, review and provenance |
| 11 | Identity gate on generated angles: embedding similarity to the party's reviewed training-side references, with a calibrated threshold plus review | Gap (G07-2) | **Adopt** (proposal) | No source measures identity. Calibrate on the party's own observed images; a fixed threshold is a guess. | M–L (embedding service out of process; schema for scores) |
| 12 | Angle vocabulary (8 azimuths × 4 elevations × 3 distances) as a coverage taxonomy | `comfyui-qwenmultiangle/nodes.py:132-165` | **Adapt** | A ready `LiteralKit` for gap analysis ("no back-left views"), so generation covers only the missing cells. The Qwen-Image-Edit model behind it is a separate decision. | S |
| 13 | Outfit-varying identity policy and a 24-shot plan | dataset-deviser | **Adapt** | The outfit-varying rule transfers. For a real party, prefer observed variety over invented wardrobe; generate only the missing coverage cells. | S |
| 14 | Cap generated images per dataset, and record the ratio | Gap | **Adopt** (proposal) | No source caps synthetic share. Record the generated share in the export manifest so a later evaluation can compare LoRAs by it. | S |

## Gaps no source closes

- **Consent and scope.** Parties are real social accounts. krea2edit disclaims
  non-consensual real-person use (`README.md:174-182`). VidBee has no recorded basis for
  training a realistic likeness of a given party. The proposal would check the permitted use separately from party membership.
- **An automatic likeness metric for evaluation.** The only metric is a person's 1–5 score
  (`trainer_configs.py:673-694`). An embedding score against sealed originals would make
  epoch selection reproducible, but it needs the same calibration as #11.
- **Video.** No source handles generated or restored frames for H3 I2V, R2V or ref2va. The
  rule "exclude descendants of held-out media" must apply to clips and frames.
- **Tamper-evident lineage.** A sha-keyed ledger survives re-encodes only if the output is
  hashed at creation. Files that enter from outside, such as user-dropped edits, arrive
  with no lineage and should default to `excluded` until a person classifies them.

## Traps checklist

- Taking the hold-out after generation (G07-1).
- Treating a missing provenance chunk as "generated" in one place and as clean real
  evidence in another (G07-3).
- A `restored` flag that does not say which backend ran (G07-3).
- Generative upscaling of faces in training images (G07-4).
- White-background cut-outs and identical outfits across the generated set (muse; dataset-deviser's two warnings).
- Generating above 2 MP, or with two people, in krea2edit (`README.md:108-113`).
- SeedVR2's colour-correction default depends on the entry point (`video_upscaler.py:159` vs `:230`).
- Licences: SUPIR is non-commercial, muse-character-sheet has none, local generation in
  dataset-deviser runs under the Qwen Research License, and the krea2edit weights fall
  under the Krea 2 Community License.

## Comparing the three approaches

Benjamin's answer on 2026-12-16 set the scope: first admission is limited to verified
`appears` files, matching the recommended option in
[the candidate-pool decision](../decisions/2026-12-16-candidate-pool.md). This report compares
the approaches and treats **observed only** as the suggested baseline. The choice belongs to the
parent exploration, and no generation or implementation took place in this session.

| | A. Observed only (suggested baseline) | B. Gated gap-fill | C. Human-confirmed generation |
| --- | --- | --- | --- |
| Training inputs | Verified `appears` files, resized down only | A, plus generated angles for empty coverage cells | A, plus any generated output a person accepts |
| Prerequisites | Coverage report (#12) and the untick rule for upscaled images (#5) | #1–#3, #11, #12 and #14, plus a consent flag for each party | A per-image review UI only |
| Identity risk | Only from mislabelled `appears` verdicts | Bounded by a calibrated gate plus review | Unmeasured (G07-2) |
| Evaluation integrity | Clean when the hold-out is chosen first (#3, #4) | Clean only if the closure rule (#3) holds | Leaks unless lineage exists (G07-1) |
| Build cost | S | M–L | S–M |
| Known source precedent | Hold-out idea from dataset-deviser, with its ordering fixed | None. This combination is new. | muse-character-sheet (`README.md:5`) |

C is not a cheaper version of B. Confirmation by a person checks how an image looks, not where
it came from, so C has the leakage of G07-1 and lacks B's measurement.

## When to keep a derivative out

These rules are proposals and are not in VidBee code. Apply them in order. The first one that
matches decides.

1. **Descends from a held-out file.** Exclude it from training under every approach. Closure
   is over parent shas in the lineage ledger (#1, #3).
2. **No lineage record.** Mark it `excluded` until a person classifies it. This covers files
   whose provenance metadata was stripped (G07-3).
3. **Generative restoration or upscaling (SUPIR, SeedVR2, 4× model) of a face crop.** Exclude it
   from training; it can stay as a conditioning reference (#7, G07-4).
4. **Enlarged more than about 1.33× from the original's long side.** Untick by default (#5).
5. **Generated angle (B only).** Admit it only if the identity gate passes against the sealed
   references (#11), it fills an empty coverage cell (#12) and the generated share stays under
   the cap (#14). Under A it is always excluded.
6. **White-background cut-out, or an outfit copied from the reference.** Use it as a reference,
   not as training data (muse trap, `dataset-deviser/studio/preprocess.py:256-257`, `README.md:237-240`).
7. **Downscale-only resize or JPEG-artefact removal without enlargement.** Admit it, recording
   the step in lineage.

## How to evaluate optional gap-filling

Use a paired comparison: the same party, the same trainer settings and the same sealed hold-out.

1. **Seal first.** Before any restoration or generation, pick a stratified hold-out from the
   original bytes of verified `appears` files (#4). Record its shas. Nothing derived from them
   can enter either arm.
2. **Two arms.** Arm A trains on observed files only. Arm B trains on A's files plus gated
   generated angles. B's extra images fill only the cells where A is empty, and their share is
   recorded (#14).
3. **Probe prompts.** Use a fixed seed and dataset-deviser's prompt set and strength sweep
   (`studio/trainer_configs.py:656-694`). Add prompts for the views that A lacks, because that
   is where B claims to help.
4. **Metrics.**
   - Likeness: embedding similarity between samples and the sealed hold-out. Calibrate the
     threshold on the party's own observed images first (#11), and run the same model as a
     blind 1–5 human score.
   - Coverage-view fidelity: likeness only on the gap-view prompts.
   - Leakage check: similarity of samples to individual generated training images. If it is
     higher than to the hold-out, the LoRA learned the generator.
   - Artefact check: samples must not show white cut-out edges, repeated outfits or the
     generator's texture.
5. **Adoption bar.** Adopt B for a party only if it beats A on gap-view likeness without
   losing overall hold-out likeness. Otherwise keep A. Too few verified `appears` files to
   seal a hold-out is itself a finding: report it instead of generating to compensate.

Before any later experiment, establish permitted use for the subject and an evaluated embedding model for #11. Extend the same hold-out separation to every frame and clip.
