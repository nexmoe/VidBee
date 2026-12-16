---
type: Research
title: Video clips for a realistic character LoRA on MiniMax H3
description: Scene splitting, frame-count rules, clip triage and reference frames for H3 video (I2V, R2V, Ref2VA), taken from the trainers' own loaders and set apart from generation.
---

# Video clips for a realistic character LoRA on MiniMax H3

> **[Review outcome](09-review.md)** — V3 needs a distinction between a self-reference teacher and a subject-reference teacher. The first uses the target clip itself. The second uses separate stills.

All paths are relative to `~/YeeBois/references/dataset-curation-inspiration/` (snapshot 2026-12-16, see
`SOURCES.md`) unless they start with `apps/`, which means this repository. Nothing was installed or run.
Claims come from code, and documentation is used only where code is silent. Statements of measured quality
in READMEs or docs are labelled as claims. **Code** marks what a repository does. **Proposal** marks what
VidBee might do.

## Vocabulary: what "I2V" and "R2V" mean in H3 code

The H3 loaders know three tasks, `t2va`, `fl2va` and `ref2va`
(`musubi-tuner/src/musubi_tuner/minimax_h3/media.py:21-22`). In that code "I2V" is FL2VA with only a first
frame: "first only = I2VA, last only = L2VA" (`minimax_h3/generation_inputs.py:343-344`). "R2V" and "ref2va"
are both the Ref2VA task. The packet should use these three task names, because those are the names a
trainer checks.

## Frame-count rules: the loaders disagree, so the dataset needs to know which trainer it is for

| Source | Rule in code | Where |
| --- | --- | --- |
| musubi H3 (training) | 24 fps, resampled from timestamps (`source_fps` ignored). Frame count `17n+5`. Target duration 5–15 s (124–345 frames). Width and height multiples of 32. `batch_size` 1 | `minimax_h3/media.py:26,31,96-98`; `minimax_h3_cache_latents.py:215-222`; `dataset/image_video_dataset.py:692,753-768`; `musubi-tuner/docs/minimax_h3.md:84-86,198` |
| musubi `target_frames` | Rounded down onto `17n+5` with a warning | `dataset/architectures.py:38-42`; `dataset/image_video_dataset.py:771-783` |
| musubi `frame_extraction` | `head`, `chunk`, `slide`, `uniform` and `full`. With `head`, a clip shorter than the target **produces no item and no warning** | `dataset/image_video_dataset.py:866-895` (head at 866-869) |
| ai-toolkit H3 | Snaps down to `17n+5` and prints one warning. The UI's default dataset `num_frames` is 39 (1.6 s). The grep found no 5–15 s gate | `extensions_built_in/diffusion_models/minimax_h3/src/packing.py:76-81`; `minimax_h3.py:707-715`; `extensions_built_in/diffusion_models/ui.tsx:1066-1067,1207-1208` |
| cull `minimax_h3` rule | `17n+5` at 24 fps with a minimum of 5. The note says that musubi wants 124–345 while ai-toolkit uses 39, so you pass `min_frames`/`max_frames` per trainer. It snaps down, never pads, and rejects a clip that is too short | `cull/pipeline_code/clip_rules.py:46-56,59-64,129-150` |
| lora-dataset-caption-suite | Default `target_frame_count` is 0 in code (`video.py:89`). The README and workflow recommend 107 frames at 896×512 or 512×896. If the source is short it **pads by holding the last frame** (`tpad=stop_mode=clone`) | `lora_dataset/video.py:89,200-206`; `README.md:20-21,146-152` |
| klippbok / flimmer | Wan grid: `4n+1` at 16 fps, 81 frames at most, trimmed from the end, never padded | `klippbok/klippbok/video/validate.py:28-61`; `klippbok/klippbok/config/data_schema.py:138-185` |

How the conflicts resolve, going by the loaders:

- **V1. The 107-frame "H3 default" fails musubi.** 107/24 is about 4.46 s, below the hard gate at
  `minimax_h3_cache_latents.py:217-222`. That length fits AI Toolkit’s alignment rule, which alone cannot prove successful training. It needs `--allow_experimental_duration`
  in musubi. The frozen padding frames are a separate problem: they teach the model to stop moving at the end of a clip.
- **klippbok's numbers are wrong for H3.** It uses the `4n+1` rule at 16 fps with an 81-frame cap
  (`validate.py:56-57`, `data_schema.py:138-185`). Its pipeline shape transfers (split, conform, trim down,
  verify by probing again). Its constants do not.
- The rule is **per trainer**, not per model: `{grid: 17n+5, fps: 24, minFrames, maxFrames, sizeMultiple: 32}`, with
  musubi at `124..345` and ai-toolkit at `≥5`. cull already models it this way (`clip_rules.py:60-64`).

## Scene splitting

- **Code:** klippbok wraps PySceneDetect's `ContentDetector` with threshold 27 and a minimum scene of 0.5 s
  (`klippbok/klippbok/video/scene.py:30-83`). A source longer than 30 s is split into scenes, and a shorter
  one is treated as a clip that is already cut (`klippbok/klippbok/triage/triage.py:53-57`). A long scene is
  divided into chunks no longer than `max_frames/fps` (`video/split.py:327-363,392-399`). A segment under 5 frames is dropped,
  every chunk is re-encoded at CRF 18 with no audio (`split.py:39-92,411-416`), and the output is probed again
  (`split.py:212-243`).
- **Trap, klippbok:** the docstring says `ContentDetector` finds "cuts, dissolves, fades"
  (`scene.py:37-38`), but PySceneDetect assigns fades to `ThresholdDetector`
  (`pyscenedetect/scenedetect/detectors/threshold_detector.py:31-34`). `verify_no_cuts` claims a "slightly
  higher threshold" but uses the same 27.0 (`scene.py:103-127`).
- **Code, PySceneDetect:** `AdaptiveDetector` uses a rolling average "to mitigate false detections in situations
  such as camera movement" (`adaptive_detector.py:29-42`). Handheld party footage is that case. There is also
  `TransnetV2Detector`, an ONNX network whose default `model_path` points into `tests/resources`
  (`transnet_v2.py:131-135`).
- **Trap, H3 audio:** klippbok strips audio (`split.py:87`). H3 uses embedded audio as a training target unless told
  otherwise (`musubi-tuner/docs/minimax_h3.md:87-89,226`). A cut must keep audio aligned and contiguous, or musubi fails with
  `Audio stream is discontinuous` or "materially short" (`musubi-tuner/docs/minimax_h3.md:89`). Stream-copy joins also break the
  video timeline (`musubi-tuner/docs/minimax_h3.md:90`).

## Clip triage

- **Code, klippbok:** CLIP `clip-vit-base-patch32` cosine against concept reference images, threshold
  0.70 (`klippbok/klippbok/triage/embeddings.py:72`, `triage.py:71,248`), plus a CLIP text-prompt filter for text
  overlays at 0.27 (`triage/filters.py:45-53`). CLIP measures semantic similarity, not identity, so it
  cannot tell one person from another person of similar appearance. Identity has to come from a face embedder.
  This is the subject of the face and identity report, not of this one.
- **Code, cull:** a clip too short for the rule is listed in `rejected` with a reason
  (`clip_rules.py:143-148`, `cull/AGENTS.md:212-213`). The export warns when conforming cut more than 1 s of what
  the caption describes (`cull_dataset_video_export.py:50-51`), so captions written before the trim can go stale.
- **VidBee today (code):** `appearance` holds one verdict per `(party_id, item_id)`
  (`apps/desktop/src/main/lib/parties/PartySchema.ts:82-86`). `content` records `id, sha, kind, version`
  (`PartySchema.ts:59-62`). Nothing records duration, fps, size, segment times or which time range shows the
  person.
- **V2 (gap):** an `appears` verdict on a whole video does not tell training which seconds show the
  character. A single clip may cut away from the party or introduce someone else. A file-level verdict cannot distinguish those segments. Video curation needs a verdict per segment.

## Reference frames: generation and training are different jobs

- **FL2VA training (code):** the first and last conditions are taken from **each training crop itself**
  (`minimax_h3_cache_latents.py:246`; `musubi-tuner/docs/minimax_h3.md:226`). No external reference image is used. Picking a
  reference frame (klippbok `first_frame`/`best_frame` by Laplacian sharpness,
  `klippbok/klippbok/video/extract_models.py:20-31`, `extract.py:221-335`; flimmer
  `flimmer/encoding/__main__.py:52-87`) serves **Wan** I2V training and **H3 generation** (`--first_frame`),
  not H3 training. Under H3 FL2VA the **crop start** matters: the first frame should be sharp with the face
  visible. With `head`, the crop always starts at frame 0 (`image_video_dataset.py:866-869`).
- **Ref2VA training (code):** a record holds at most 12 references, of which at most 9 are images, 3 are videos and 3
  carry audio, with at least one visual reference. A reference video must be 2–15 s long and at least 5 frames
  (`minimax_h3/media.py:175-190,235-237,421`; `musubi-tuner/docs/minimax_h3.md:91`). Reference canvas: short edge 768,
  at most 768×1344 pixels, on a 32-pixel grid (`media.py:35-39`). Reference videos reach the text encoder as
  2 fps samples (`media.py:40-43`).
- **V3 (training, docs + code):** for the character-identity teacher, references should be "1-9 pictures of
  the same subject, ideally *not* the target itself". A reference that **is** the target turns into a copy
  source, and that shows in `teacher/*_norm_ratio` (`musubi-tuner/docs/minimax_h3_advanced.md:130,146`). The FL2VA analogue,
  a control at the target's own index, "trains against verbatim copying" (`musubi-tuner/docs/minimax_h3.md:298`).
  The effect sizes in `minimax_h3_advanced.md:109-112,141` are the author's measurements and count as claims.
  **Proposal:** for `subject_ref`, use other approved training-side images. The separate `ref` teacher uses the training clip itself by design (`musubi-tuner/src/musubi_tuner/minimax_h3_train_network.py:388-417`).
- **Gap, cull:** cull validates 1–12 references in total (`reference_sets.py:43,144-146,223-225`). It does not check the
  9/3/3 limits by type or the 2–15 s length of a reference video. Those fail later, in musubi.
- **Recipe choice (docs, Table B):** for character identity on video, the docs recommend teacher matching (`ref`
  or `first,last`) with appearance kept out of captions, or else an adapter or GL with a trigger word
  (`musubi-tuner/docs/minimax_h3.md:143`).

## Shortlist

The cost is for a TypeScript/Effect v4 port (effect 4.1.4 installed). VidBee already ships ffmpeg/ffprobe
(`apps/desktop/src/main/lib/Ffmpeg.service.ts:24-53`).

| Idea | Rating | Reason | Cost and traps |
| --- | --- | --- | --- |
| Trainer clip rule as data (`grid, fps, min, max, sizeMultiple`), snap down, reject with a reason | **Adopt** | cull's model matches both loaders (`clip_rules.py:46-64,129-150`) | Small: one `Schema.Class` plus a pure function. Trap: the trainer, not the model, sets min and max |
| Verdict per segment `(item, start, end, verdict, source)` | **Adopt** | V2. Nothing exists today (`PartySchema.ts:82-86`) | Medium: new table and migration, review UI. Must sit beside the item-level verdict and not replace it |
| Scene split before triage (Adaptive first, Content as fallback) | **Adapt** | klippbok's flow (`triage.py:53-57`) is right. Its detector choice is wrong for handheld footage (`adaptive_detector.py:29-42`) | Medium: no JS PySceneDetect exists. Run ffmpeg `select='gt(scene,…)'` or a ported content score through the `Ffmpeg` service. Calibrate on real party clips |
| Conform: timestamp-based 24 fps, multiples of 32, CRF re-encode, **keep audio**, probe again | **Adapt** | klippbok's conform-and-probe (`split.py:124-243`) with H3's audio and timeline rules (`musubi-tuner/docs/minimax_h3.md:84-90`) | Medium. Trap: `-an` kills the H3 audio target, and stream-copy joins break timestamps |
| Last-frame padding to reach a fixed count | **Skip** | Teaches the motion to freeze (`lora_dataset/video.py:200-206`). klippbok and cull refuse it | Low · encoder flag |
| Fixed 107 frames as the "H3 default" | **Skip** | V1: below musubi's 5 s gate | Low · constant |
| CLIP concept triage | **Skip** for identity, **Adapt** for overlay and text detection | CLIP is not a face identity model (`embeddings.py:72`) | Identity comes from the face pipeline (other report) |
| Reference-frame extraction (first or sharpest) | **Adapt**, only for generation and Ref2VA reference picks | V3, and FL2VA training ignores external frames (`minimax_h3_cache_latents.py:246`) | Small: Laplacian variance over ffmpeg-sampled frames. Keep external subject references distinct from self-reference modes |
| Validate Ref2VA records against musubi's limits before export | **Adopt** | cull leaves the 9/3/3 limits and the 2–15 s length unchecked | Small: `Schema` filters that mirror `media.py:175-237` |
| Warn about caption drift after trim | **Adopt** | `cull_dataset_video_export.py:50-51` | Small. Caption after conform |

## Claims for adversarial review

- **V1** The 107-frame H3 clip recommended by lora-dataset-caption-suite is rejected by musubi's
  H3 latent cache without `--allow_experimental_duration`, but passes the frame-alignment check in AI Toolkit. See `ai-toolkit/toolkit/dataloader_mixins.py:701-734` for possible resampling.
- **V2** VidBee's party appearance model cannot express *which part* of a video shows the person, so
  whole-video admission is unsafe for video identity training.
- **V3** For H3 FL2VA training, external reference-frame selection has no effect: the conditions come from
  each crop. For Ref2VA and subject-reference teaching, references taken from the target itself act as a copy
  source and should come from other segments.
- **V4** Under musubi `frame_extraction = "head"`, a clip shorter than every `target_frames` entry
  is silently dropped (`image_video_dataset.py:866-869`). The curator must reject it before export instead of
  relying on the trainer.
- **V5** klippbok's frame constants (`4n+1`, 16 fps, 81 frames) are Wan-only. Its pipeline structure transfers to H3 and
  its numbers do not.

## Open gaps

- The request covers both trainers for research. The two frame policies above are comparison profiles, not a product decision. A clip that fits one frame grid still needs a loader test, approved references and a valid duration for that task.
- The scene threshold and the segment face-presence gate need calibration on real party footage. Nothing here was run.
- How mixed image and video training interact in one H3 run is "expected to work but is untested" (`musubi-tuner/docs/minimax_h3.md:151`).
