---
type: Research
title: Trainer export contracts for H3 Image, Krea 2 and H3 video
description: The dataset layout, caption format and minimal config each trainer expects for MiniMax H3 Image, Krea 2 Raw (generated with Turbo) and H3 video (I2V, Ref2VA), with how each one compares checkpoints, ending in an Adopt/Adapt/Skip shortlist for VidBee.
---

# Trainer export contracts

> **[Review outcome](09-review.md)** — E-3 understated ZenTrainer’s ordered reference support. The [trainer decision](../decisions/2026-12-16-still-trainers.md) settles the initial pair. Use AI Toolkit for H3 Image and musubi for Krea 2 Raw with Turbo evaluation.

**Question.** What exactly must VidBee write to disk so that a curated party dataset trains, unchanged,
in each trainer that supports MiniMax H3 Image, Krea 2 Raw (generated with Turbo) and H3 video (I2V, R2V/ref2va)?
And how does each trainer compare checkpoints?

**Method.** I only read the clones under `~/YeeBois/references/dataset-curation-inspiration/` (snapshot
2026-12-16, see `SOURCES.md`). I installed and ran nothing. Every `repo/path:lines` below is relative to
that folder. Numbers that appear only in a README (likeness scores, timings, "verified result") are
**claims**. Nothing here measured them. Sections marked **PROPOSAL** are my design. They are not code
in any repo or in VidBee.

## 1. Terms: what the targets actually are

| Name in the question | What the trainers call it | Checkpoint | Source |
| --- | --- | --- | --- |
| H3 Image | `minimax_h3_image` / `h3_image`: a separate 6-step, no-CFG, audio-free distill of the H3 DiT | `Comfy-Org/MiniMax-H3-Image` (`minimax_h3_image_pruned_*`) | ai-toolkit/extensions_built_in/diffusion_models/minimax_h3/minimax_h3_image.py:1-27,46-58; simpletuner/documentation/quickstart/MINIMAX_H3.md:126; fizgig/docs/MINIMAX_IMAGE.md:5 |
| H3 video T2V / I2V | T2VA and FL2VA (first and/or last frame). I2V means FL2VA with only the first frame | `minimax_h3_fl2va[_pruned]_*` | musubi-tuner/docs/minimax_h3.md:22,602; ai-toolkit/.../minimax_h3.py:3-5 |
| R2V / ref2va | Ref2VA: ordered image, video and audio references | `minimax_h3_ref2va[_pruned]_*` (a different DiT file) | musubi-tuner/docs/minimax_h3.md:53-56,91; ai-toolkit/.../minimax_h3.py:1170-1193 |
| Krea 2 Raw → Turbo | Train on `raw.safetensors`, generate on `turbo.safetensors` (8 steps, CFG off, `mu=1.15`) | `krea/Krea-2-Raw`, `krea/Krea-2-Turbo` | musubi-tuner/docs/krea2.md:34-35,117,360 |

None of the clones ships a separate "R2V" artifact apart from Ref2VA. Two adjacent distills also
exist: FastH3 8-step (T2V only, no first-frame or reference input) and FastH3 Omni (8-step Ref2VA)
(ai-toolkit/.../minimax_h3.py:1636-1658,1701-1719).

## 2. Contract matrix

✅ marks a path traced in code or the repo's own docs. ◐ marks a partial or documented-only path. ❌ marks no path found.

| Trainer | Layout and caption | H3 Image | Krea 2 Raw + Turbo preview | H3 I2V (FL2VA) | H3 Ref2VA | Checkpoint comparison |
| --- | --- | --- | --- | --- | --- | --- |
| **musubi-tuner** | TOML; `image_directory`/`video_directory` + `<stem>.txt`; or `image_jsonl_file`/`video_jsonl_file` (docs/dataset_config.md:39-51,103-105,160-175) | ❌ no H3-Image checkpoint. Images train as one frame of the **video** FL2VA base (docs/minimax_h3.md:146) | ✅ `--turbo_dit` or `--turbo_lora` samples (docs/krea2.md:282-300) | ✅ `--task fl2va` (docs/minimax_h3.md:144) | ✅ JSONL `references` (docs/minimax_h3.md:235-245) | Sample prompts per epoch; no scoring found |
| **ai-toolkit** | YAML `datasets[x].folder_path`; `<stem>` + `caption_ext` (toolkit/dataloader_mixins.py:143-155); `default.txt` per folder (:157-158); controls by same stem in `control_path` (:1240-1277) | ✅ arch `minimax_h3_image` | ◐ trains Raw, previews on Raw. The `krea2` arch has no Turbo-preview path: `turbo` appears only in the filename derivation at krea2/krea2.py:125-129. A separate `krea2:turbo` mode trains Turbo through an adapter (ui.tsx:2833-2850) | ✅ `datasets[x].do_i2v` (minimax_h3.py:818-835) | ✅ arch `minimax_h3_ref2va`; image **and** video controls (dataloader_mixins.py:1262-1272) | Samples per N steps |
| **diffusion-pipe** | TOML `[[directory]] path`; `<stem>.txt` or `captions.json` (utils/dataset.py:35,654-655) | ✅ type `minimax_h3` + H3-Image DiT + undistill adapter, **T2I only** (docs/supported_models.md:682-695) | ◐ trains Raw; no Turbo preview found (docs/supported_models.md:617-630) | ❌ "Only T2I and T2V training is supported, and this might not ever change" (docs/minimax_h3_notes.md:31) | ❌ same line | Eval loss per epoch (examples/minimax_h3_example.toml:17-21) |
| **SimpleTuner** | JSON dataloader list; `caption_strategy` (`instanceprompt`, captions, filenames) (documentation/quickstart/KREA2.md:156-189) | ✅ flavour `h3_image`, assistant LoRA loaded automatically (quickstart/MINIMAX_H3.md:126-130; helpers/models/minimaxh3/model.py:122-123) | ◐ flavours `raw` and `turbo` (helpers/models/krea2/model.py:47-51). The quickstart validates on Raw at 28 steps and CFG 4.5 (KREA2.md:201-205) | ✅ FL2VA examples (MINIMAX_H3.md:7-13) | ◐ a `ref2va` flavour and pipeline exist (model.py:153,502-507), but no dataset recipe is documented | Validation prompts |
| **Fizgig** | One folder; stills, `.mp4` and voice mixed; `<stem>.txt`, **one caption per line, chosen at random only with multi_caption enabled** (src/fizgig/dataset/config.py:70-71, image_dataset.py:41-52,949,1309,1501-1502); `10_name` repeat folders; `-masklabel.png` masks; `_mute` stems (src/fizgig/minimax/clip.py:1-11) | ✅ with its own training adapter (docs/MINIMAX_IMAGE.md:22,34) | ✅ previews on Raw with the official Turbo LoRA applied (docs/KREA2.md:5,124) | ✅ training base FL2VA; previews pin first and last frames (docs/MINIMAX_H3.md:132) | ◐ "Reference distillation": the student trains T2V against a Ref2VA teacher that sees *other* photos (docs/MINIMAX_H3.md:102) | **LoRA Royale** epoch scrub with face likeness (src/fizgig/lora_royale/__init__.py:1-2; likeness.py:1-8) |
| **ZenTrainer** | Folder; `<stem>.txt` plus named caption sets `<stem>.<set>.txt`; edit/reference pairs `<stem>_control[N].*` or `_controls/<set>/<stem>[.N].*`; masks `_masks/` or `-masklabel` (engine/zentrainer/harness/data/__init__.py:7-14,43-45,266-293,312-361) | ✅ profile with the circlestone undistill adapter, 6 steps at 2048² (engine/profiles/minimax-h3-image.json:38,41-49) | ✅ recipe samples on `krea2_turbo_int8_convrot`, 8 steps, CFG 1 (catalog/recipes/krea2-character.json:33-40) | ◐ references and keyframes ride in H3 conditioning (harness/data/edit.py:39-42,203-223) | ◐ same path (images, videos with sound, audio) | Face-ID likeness (engine/zentrainer/analysis/faces.py:1-13) |
| **AcademiaSD studio** | Folder of images or clips + `<stem>.txt`; edit pairs `name_before`/`name_after` + `name.txt` (README.md:116; docs/README_MiniMaxH3.md:237-244) | ✅ separate trainer script (scripts/2_train_lora_minimaxh3image.py) | ✅ Turbo LoRA previews at strength 1.0 (scripts/2_train_lora_krea2.py:90-91,189-191) | ◐ trains T2VA, previews FL2VA (README_MiniMaxH3.md:40) | ❌ uses RefMods instead of training (README_MiniMaxH3.md:53,480) | Previews only |
| **lora-pilot** | Wrapper over Kohya, AI Toolkit, Diffusion Pipe and ComfyUI; no loader of its own | Catalog only (docs/reference/supported-models.md:31-32) | Catalog row "Raw / Turbo" (:60) | Catalog (:78) | Catalog (:79-81) | n/a |
| **lora-dataset-studio** | Exporter, not a trainer: writes ai-toolkit configs from a target catalog (backend/app/services/video_targets.py:229-327) | ◐ | ◐ Krea Turbo workflows (backend/app/utils/comfyui.py:2110,2471) | ✅ `do_i2v` gate (video_training.py:354-356) | ✅ refuses Ref2VA without references (video_training.py:342-352) | **Test Studio**: checkpoint × strength grids, fixed seeds, votes (lora_test_studio.py:1-14) |

**Wrappers versus loaders.** lora-pilot and lora-dataset-studio have no H3 or Krea 2 loader. They
generate configs for ai-toolkit (video_targets.py:25,231; video_training.py:445-446) or catalog the
trainers. AcademiaSD, Fizgig and ZenTrainer ship their own model code. Fizgig credits ai-toolkit for the Krea 2
backbone and Ostris for the H3 adapter (fizgig/README.md:285). ZenTrainer runs inside ComfyUI's model
objects (harness/data/edit.py:27-42).

## 3. Contract details that change what VidBee must write

### 3.1 H3 video geometry: the trainers disagree

| Trainer | Frame rule | Range | fps | Source |
| --- | --- | --- | --- | --- |
| musubi | `17n+5`, **5 to 15 s only** (124 to 345 frames) unless `--allow_experimental_duration` | 124 to 345 | 24, re-timed from timestamps | docs/minimax_h3.md:84-86 |
| ai-toolkit | snaps **down** to `17n+5`, minimum 5 | ≥5 | dataset `fps` (24) | src/packing.py:76-81; ui.tsx:1067 (`num_frames: 39`) |
| Fizgig | refuses off-grid clips; `max_frames=124` | 5 to 124 | exactly 24 | src/fizgig/families/minimax.py:351-355; docs/MINIMAX_H3.md:140-147 |
| diffusion-pipe | rounds down to a **multiple of 17** (`frame_buckets = [1, 34, 68, …]`) | 1, 17k | 24 | models/minimax_h3.py:269-273; examples/minimax_h3_dataset.toml:8-9 |
| AcademiaSD | **stretches time** to reach `17n+5` rather than trimming | n/a | 24 | docs/README_MiniMaxH3.md:97 |
| lora-dataset-studio | `f % 17 == 5`, choices 22 to 209 | 22 to 209 | 24 | video_targets.py:58-64,239 |

All of them require width and height to be multiples of 32 (musubi docs/minimax_h3.md:85; diffusion-pipe models/minimax_h3.py:267).
Audio is 32 kHz stereo (musubi :87; Fizgig clip.py:9; lora-dataset-studio video_targets.py:279).

**Consequence.** No single clip length is valid in all of them. A 124-frame clip is the only length on
the `17n+5` grid that both musubi (minimum) and Fizgig (maximum) accept. 119 is the grid ceiling below it. The configured buckets may reduce it further (see review E-1).

### 3.2 Captions per target

- **H3 video and stills on the video model.** musubi asks for stills to say they are silent ("a `sound:`-style field
  describing a silent still", docs/minimax_h3.md:277), because every image item carries silent audio
  rows. lora-dataset-studio tags H3 captions `paragraph_with_audio` (video_targets.py:281). Fizgig appends
  speech as `saying "…"` (docs/MINIMAX_H3.md:134).
- **H3 character identity without appearance text.** musubi's teacher-matching rows train a student
  whose caption is "a trigger word, appearance left out", against references that are *other* pictures of the
  same subject (docs/minimax_h3.md:143,147,315). This is the one recipe where a curated set of
  **pairs (target, other shots of the same person)** is the export format, and the social map supplies it.
- **Ref2VA and H3 Image references.** The prompt names `<Picture i>` in reference order
  (ai-toolkit/.../minimax_h3_image.py:15-17; fizgig/docs/MINIMAX_H3.md:132). Order is part of the contract:
  musubi `references` (docs/minimax_h3.md:91), ZenTrainer `_control`, `_control2`, … (harness/data/__init__.py:351-361).
- **Krea 2.** Plain T2I; musubi caches no control images (docs/krea2.md:76). SimpleTuner suggests
  `instanceprompt` for subjects (quickstart/KREA2.md:189).
- **Several captions per item.** Fizgig and ZenTrainer accept them (one per line; `<stem>.<set>.txt`).
  musubi and ai-toolkit read one sidecar per item.

### 3.3 Distillation controls are training-time; Turbo controls are generation-only

The H3 video checkpoints are CFG-distilled. Plain flow training "de-distills the model" (musubi
docs/minimax_h3.md:111,676; diffusion-pipe docs/minimax_h3_notes.md:4). Each trainer counters it with
its own mechanism: an adapter (`--base_weights`, `assistant_lora_path`, `merge_adapters`), a guidance loss or
`cfg = 4`, teacher matching, or SimpleTuner's `h3_drift` (MINIMAX_H3.md:37-58). These are **trainer
settings, not dataset properties**. The export should not encode them, except where the recipe needs a
dataset shape (references for teacher matching).

Generation-only controls, kept out of the dataset and out of the LoRA:

- Krea 2 Turbo: `--steps 8 --guidance_scale 1 --mu 1.15` (musubi docs/krea2.md:360). Official "guidance 4.5" equals
  musubi `--guidance_scale 5.5` (:371).
- H3 Image: 6 steps, CFG 1, its own sigma grid (ai-toolkit minimax_h3_image.py:60-68; ui.tsx:1600-1603).
  Fizgig defaults to an LCM sampler as a community recipe (docs/MINIMAX_IMAGE.md:59-60). Reference
  Strength is a Studio control (:63).
- H3 video: no CFG or negative prompt (musubi docs/minimax_h3.md:673); a Turbo LoRA for 6- to 8-step previews
  (fizgig docs/MINIMAX_H3.md:86,108); `--lora_runtime_attach` because a BF16 merge can round away
  small deltas (musubi :561).

### 3.4 Adapter names collide

- `circlestone-labs/MiniMax-H3-Image-Training-Adapter` targets the **video FL2VA** base, despite its
  name (musubi docs/minimax_h3.md:177). ZenTrainer's H3 *video* character recipe uses it
  (catalog/recipes/h3-character.json:16,37).
- `circlestone-labs/MiniMax-H3-Image-Undistill-Lora` targets the **H3 Image** checkpoint (diffusion-pipe
  docs/supported_models.md:693-695; zen-trainer profiles/minimax-h3-image.json:38).
- Ostris adapter versions drift: ai-toolkit pins fl2va `v3`, ref2va `v2` and image `v1` (ui.tsx:1045-1046,1235-1236,1589-1590),
  while musubi tested v2 and ref2va v1 (docs/minimax_h3.md:178-179).
- Fizgig: "LoRAs trained on MiniMax H3 don't carry over [to H3 Image], and neither do H3's training adapters"
  (docs/MINIMAX_IMAGE.md:27).

**Consequence.** An export manifest should record the **target checkpoint family**. A bare "H3" is not enough.

## 4. Minimal configs (copied or assembled from source)

musubi, H3 plain image LoRA on the video base (Table B row, docs/minimax_h3.md:146,262-275):

```toml
[general]
resolution = [1024, 1024]
batch_size = 1          # required for every H3 dataset (:198)
enable_bucket = true
[[datasets]]
image_directory = "/data/h3/images"     # a.png + a.txt
cache_directory = "/data/h3/cache-images"
caption_extension = ".txt"
# cache/train: --task t2va --one_frame [--video_only], + adapter or guidance loss
```

musubi, H3 video FL2VA (I2V) (docs/minimax_h3.md:144,209-224): the same `[general]`, plus
`video_directory`, `target_frames = [124]`, `frame_extraction = "head"` and `--task fl2va`.

musubi, Ref2VA JSONL line (docs/minimax_h3.md:243):

```json
{"video_path":"targets/clip.mp4","caption":"…","references":[{"type":"image","path":"refs/front.png"},{"type":"video","path":"refs/motion.mp4","audio_path":null}]}
```

Limits: up to 12 references, of which at most 9 images, 3 videos and 3 with audio; reference videos 2 to 15 s (:91).

musubi, Krea 2 (docs/krea2.md:117-140,282-293): train `--dit raw.safetensors --network_module networks.lora_krea2`,
then sample with `--turbo_dit turbo.safetensors` and prompt line `--l 1 --s 8`. This flag cannot be combined with `--blocks_to_swap`.

ai-toolkit, H3 Image (assembled from ui.tsx:1572-1603 defaults; **not a shipped example**):

```yaml
model: { arch: minimax_h3_image, name_or_path: Comfy-Org/MiniMax-H3-Image,
         assistant_lora_path: ostris/minimax_h3_training_adapter/minimax_h3_image_training_adapter_v1.safetensors }
datasets: [{ folder_path: /data/h3img, caption_ext: txt }]   # control_path: /data/h3img_refs for edit/ref pairs
sample: { width: 2048, height: 2048, sample_steps: 6, guidance_scale: 1 }
```

diffusion-pipe, H3 Image (docs/supported_models.md:684-693): `type = 'minimax_h3'`,
`diffusion_model = '…minimax_h3_image_pruned_int8_convrot.safetensors'`,
`merge_adapters = ['…minimax_h3_image_undistill_lora.safetensors']`, train at ≥1024 (:695).

## 5. Checkpoint comparison

- **Fizgig LoRA Royale**: renders a run's epochs side by side with a crossfade and scores face likeness on the CPU against
  a training image. Scores are "only comparable within one embedder" (lora_royale/likeness.py:1-8).
- **lora-dataset-studio Test Studio**: a checkpoint × strength grid with fixed seeds and prompts, votes, and the winning
  settings saved; checkpoints are matched to a dataset by exact trigger boundary (lora_test_studio.py:1-14,747-756).
- **ZenTrainer**: InsightFace or AuraFace likeness (analysis/faces.py:1-13). Its recipes keep a mid-run checkpoint
  ("Keep the 1750 checkpoint if the last one drifts", h3-character.json:11). That is a **claim**.
- musubi, ai-toolkit, diffusion-pipe and SimpleTuner: per-epoch samples or eval loss only. Nothing scores them.

## 6. Shortlist for VidBee (PROPOSAL)

VidBee today has one export: a streamed JSON-LD graph snapshot. It checks the revision and generation
before and after, writes to a staging file, and publishes with `linkSync` from the new staging file so it never overwrites
(apps/desktop/src/main/lib/legacy/PartyExport.driver.ts:14-64). `social_post.caption` is the scraped
social caption (parties/PartySchema.ts:379), **not** a training caption. Nothing below exists yet.

| Idea (source) | Verdict | Reason | TS/Effect v4 cost |
| --- | --- | --- | --- |
| Target catalog as data: fps, frame rule, size multiple, max pixels, audio spec, caption style, `requires_references` (lora-dataset-studio video_targets.py) | **Adopt** | §3.1 shows that the rules differ per trainer **and** per model; one table keeps every rule in one place | S: `TrainerTarget` `LiteralKit` + `S.Class` `TargetContract`; pure; table-tested |
| Refuse rather than fix an off-spec clip (Fizgig clip.py; lora-dataset-studio video_clip_export.py:1-30) | **Adopt** | ai-toolkit clamps short clips silently; diffusion-pipe drops uncaptioned clips (video_clip_export.py:7-14) | S: a validation `Effect` returning a typed `ClipRejected` error |
| Frame-exact re-encode (`-frames:v N`), never `-c copy` (video_clip_export.py:16-28) | **Adopt** | Keyframe-bound cuts break the frame contract | M: reuse VidBee's ffmpeg binary host; a `Context.Service` `ClipCutter` |
| Writers per trainer: musubi TOML + JSONL, ai-toolkit folder + `control_path`, diffusion-pipe TOML | **Adapt** | Deliver **AI Toolkit** for H3 Image and **musubi** for Krea 2 Raw together. Research H3 video separately. Defer the others | M per writer: `ExportWriter` service, one Layer per trainer |
| Ref2VA/teacher pairs from the social map: target + *other* shots of the same person (musubi :315) | **Adapt** | The case where party evidence pays off directly; cap at 9 images per record (:91) | M: a pairing query over other verified positive training-side items; depends on the identity work in other reports |
| Manifest naming the checkpoint family + adapter id (§3.4) | **Adopt** | Prevents training an H3 Image set against the video adapter | S: a field on `ExportManifest` |
| Snapshot-consistent staging + no-overwrite publish (PartyExport.driver.ts) | **Adapt** | Code already in VidBee; generalise from one file to a directory (reserve a fresh directory exclusively and publish a completion receipt last) | S |
| Several captions per item (Fizgig, ZenTrainer) | **Adapt** | Store them as alternatives; musubi and ai-toolkit writers emit only the chosen one | S |
| Checkpoint grid + votes (lora-dataset-studio Test Studio) | **Skip for now** | Needs generation, out of curation scope; revisit after export | L |
| In-training loss watch / auto-recaption (Fizgig README.md:159) | **Skip** | Trainer-side, and Fizgig itself excludes H3 from it | High · integration with a live training loop |
| Time-stretch clips to the grid (AcademiaSD :97) | **Skip** | Changes motion speed and audio pitch or timing; trim to the grid instead | Medium · audio and video retiming |

Design order per house rules: schemas (`TrainerTarget`, `TargetContract`, `ExportItem`,
`ExportManifest`, `ClipRejected`), then `Context.Service` contracts (`TargetCatalog`, `ClipCutter`,
`ExportWriter`), then Layers. Use `HashMap`/`HashSet` for per-target indexes.

## 7. Claims for adversarial review

- **E-1.** No one H3 clip length works in every trainer. musubi requires 124 to 345 frames, Fizgig caps at
  124, and diffusion-pipe rounds to multiples of 17, so a 124-frame clip trains as 119 there (§3.1 sources).
- **E-2.** musubi has no H3 Image checkpoint path. Its "image" rows train one frame on the FL2VA
  video base (docs/minimax_h3.md:146-149; no `minimax_h3_image` string in docs/ or src/). ai-toolkit,
  SimpleTuner, diffusion-pipe, Fizgig, ZenTrainer and AcademiaSD do have one.
- **E-3.** Neither diffusion-pipe nor AcademiaSD trains Ref2VA or FL2VA. diffusion-pipe says so in its notes
  (docs/minimax_h3_notes.md:31). AcademiaSD offers RefMods instead (README_MiniMaxH3.md:53). Only musubi and
  ai-toolkit (and lora-dataset-studio through ai-toolkit) export Ref2VA references as data.
- **E-4.** H3 Image and H3 video latents conflict. ai-toolkit (minimax_h3_image.py:18-20) and diffusion-pipe
  (supported_models.md:695) say the encoder and latent space are shared. lora-pilot says "Its latent format is not the H3 video
  VAE's" (apps/Portal/mcp_server/skills/lora-pilot/references/image-models.md:170). Both camps agree that the
  **LoRAs and adapters do not transfer** (fizgig docs/MINIMAX_IMAGE.md:27), so the exports must stay separate either way.
- **E-5.** In the Raw → Turbo workflow, only musubi, Fizgig, ZenTrainer and AcademiaSD preview on Turbo.
  ai-toolkit's `krea2` arch and the diffusion-pipe and SimpleTuner quickstarts preview on Raw (§2 row sources). A
  checkpoint picked from Raw previews may therefore not be the best on Turbo.

## 8. Alternatives compared (recommendations, not decisions)

These are research recommendations. Nothing here records a choice.

| Axis | Options | Recommendation | Cost |
| --- | --- | --- | --- |
| First writer | musubi; ai-toolkit; both | **Both still writers together** per the [trainer decision](../decisions/2026-12-16-still-trainers.md). Use musubi for Krea 2 Raw with Turbo sampling and AI Toolkit for H3 Image. | M per writer; the second writer reuses the catalog and validation, so it costs less |
| H3 video identity recipe | musubi teacher matching (target + other shots, trigger-only caption, docs/minimax_h3.md:143,315); trigger word + adapter or guidance loss (:142) | **Keep the modes separate.** The `ref` teacher uses its own clip. Only `subject_ref` needs the other images in this comparison. See [V3](09-review.md) before writing any pairing rules. | Pairs: M (identity-cluster query); plain sidecars: S |
| Clip audio | silent or `_mute`; 32 kHz stereo aligned to the first frame (musubi :87-89; Fizgig clip.py:9) | **Silent by default, with audio as an opt-in per target.** Audio adds the timestamp, discontinuity and missing-audio rejections (musubi :88-89), and stills then need "silent" captions (:277) | Silent: S; audio: M (resample, alignment probe, reject reasons) |

## 9. Loader checks for a fixture author

The following are dataset fragments, separate from optimizer, device and checkpoint settings. Resolve example paths into a fresh run directory. Do not point a trainer at the parent of both profiles. The example uses invented sample IDs and text.

### Same selection, separate inputs

```text
run/
  manifest.json
  h3-image/process-fragment.yaml
  h3-image/train/s001.png
  h3-image/train/s001.txt
  krea-raw/dataset.toml
  krea-raw/train/s001.png
  krea-raw/train/s001.txt
  krea-raw/prompts.txt
```

AI Toolkit reads the §4 YAML fields inside `config.process[0]`. Set the actual `datasets[0].folder_path` to the absolute `h3-image/train` directory. `caption_ext: txt` normalizes to `.txt`. Require the matching UTF-8 sidecar even though a folder default could hide a missing caption. Pin the dedicated architecture and matching image adapter separately from the video variants. See `ai-toolkit/extensions_built_in/diffusion_models/ui.tsx:1572-1605`, `ai-toolkit/toolkit/config_modules.py:933,953-956` and `ai-toolkit/toolkit/dataloader_mixins.py:140-169`.

For musubi Krea use this dataset file with the Raw training flags in §4. The resolution is an example to test, not a claim of optimality.

```toml
[general]
resolution = [1024, 1024]
batch_size = 1
caption_extension = ".txt"
enable_bucket = true
bucket_no_upscale = true

[[datasets]]
image_directory = "/data/run/krea-raw/train"
cache_directory = "/data/run/krea-raw/cache"
```

The Krea cache script reads the dataset blueprint. The directory source constructs the sidecar by replacing the suffix and reads the whole file as UTF-8. Use one approved caption per file. Supply `--sample_prompts /data/run/krea-raw/prompts.txt` and exactly one Turbo source for Turbo previews. `--turbo_dit` conflicts with block swapping, and selecting no sample prompts cannot demonstrate Turbo preview. See `musubi-tuner/src/musubi_tuner/krea2_cache_latents.py:58-68`, `dataset/config_utils.py:113-145`, `dataset/datasources.py:113-132,296-300` and `krea2_train_network.py:95-112` under the same source root.

For example, an H3 Image caption might read “vbx7 turns toward the window, wearing a blue jacket in soft daylight.” Krea might use “vbx7, waist-up photograph, three-quarter view, blue jacket, soft window light.” These are proposed editorial choices. Neither text is a special parser grammar. Keep the trigger and visible facts consistent and test the loaded strings. No actual party names, post text or account handles are needed.

### Video and alternative inputs

| Reader | Fields to verify against its own parser |
| --- | --- |
| musubi H3 | In a fresh TOML dataset replace the still directory with `video_directory` for paired clips or `video_jsonl_file` for the §4 Ref2VA records. Set `target_frames = [124]`, `frame_extraction = "head"` and a separate cache. Ref2VA needs a visual reference. The separate subject teacher accepts only image references. See `musubi-tuner/src/musubi_tuner/dataset/config_utils.py:135-145`, `minimax_h3/media.py:84-92,175-190,523-536,573-592` and `minimax_h3_cache_latents.py:212-222,243-257`. |
| AI Toolkit video | Set process `model.arch` to `minimax_h3` for I2V with dataset `do_i2v: true`, or `minimax_h3_ref2va` with matching controls. Set `folder_path`, `caption_ext: txt`, `fps: 24` and the exact `num_frames` per conforming group. Inspect decoded indices because a short input can repeat frames. See `ai-toolkit/toolkit/config_modules.py:973-986,1110`, `toolkit/dataloader_mixins.py:701-734,1240-1277`, `extensions_built_in/diffusion_models/minimax_h3/minimax_h3.py:707-715,818-839,1170-1193`. |
| Fizgig | TOML `[general]` with `caption_extension = ".txt"`, then `[[datasets]]` with `image_directory` and `cache_directory`. Leave `multi_caption` off for one reviewed caption. Missing stems can be skipped. See `fizgig/src/fizgig/dataset/config.py:7-24,63-78,140-157` and `image_dataset.py:182-196,1309,1501-1502`. |
| SimpleTuner | Example local backend entry `{"id":"stills","type":"local","instance_data_dir":"/data/stills","caption_strategy":"textfile"}`. A missing same-stem .txt raises. Multiple lines can be split. Check the selected flavour separately. See `simpletuner/simpletuner/helpers/data_backend/local.py:132-163`, `helpers/prompts.py:364-393,536-538` and `helpers/models/minimaxh3/model.py:455-464,490-507`. |
| diffusion-pipe | Set dataset TOML `resolutions`, `enable_ar_bucket` and `frame_buckets`, then `[[directory]]` and `path`. For stills use `[1]` and a caption per stem. Its H3 bucketing special-cases one frame. See `diffusion-pipe/examples/minimax_h3_dataset.toml:1-20`, `utils/dataset.py:35,654-655` and `models/minimax_h3.py:267-273`. |
| ZenTrainer | Set `dataset.folder`, `caption_ext: ".txt"` and `caption_set: "default"` in the dataset section. Keyframe choices are empty, `first` or `first_last`. See `zen-trainer/engine/zentrainer/spec.py:57-70,97-105,526` and §2 for controls. |
| AcademiaSD | Set `dataset_path` for pre-cache, supply same-stem .txt files and retain `require_captions` for H3. Separate edit pairs from character stills. See `academiasd-trainer-studio/scripts/1_pre_cache_MiniMaxH3.py:505,531,614,668-671,919` and `scripts/1_pre_cache_krea2.py:42,66,220,267`. |
| lora-pilot and lora-dataset-studio | Follow the downstream engine. A model catalog row does not define a dataset format. The studio writer emits `folder_path`, `caption_ext` and `num_frames`. See `lora-pilot/apps/Portal/services/model_names.py:70-74` and `lora-dataset-studio/backend/app/services/video_training.py:412-435,521-535`. |

**Static check.** The two TOML examples, JSON record and YAML fragment parsed as their stated formats. This checks syntax only. No trainer imported them.

**Proposed acceptance test.** For each enabled profile compare selected IDs, bytes, post-tokenization text and counts against what the loader actually reads. Include one missing sidecar, one stale cache, one duplicate stem and a too-short clip as negative fixtures. A valid config file alone cannot establish training readiness.
