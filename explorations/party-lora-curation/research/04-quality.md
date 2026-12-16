---
type: Research
title: Technical quality gates for a realistic character LoRA dataset
description: How six reference curators handle dedup, blur, exposure, screenshot frames, overlays, cropping, buckets and masks, and what VidBee should adopt while keeping graph originals apart from training crops.
---

# Technical quality gates for a realistic character LoRA dataset

> **[Review outcome](09-review.md)** — Q5 describes a real write hazard. The file stamp can expose the edit during reconciliation and the replacement bytes can lose the previous verdict.

Scope: pixel-curator, dataset-curator, cull, qapyq, comfyui-rmbg and lora-forge, read in
`~/YeeBois/references/dataset-curation-inspiration/` (index: `SOURCES.md`). Citations below are
`repo/path:lines` relative to that folder. Nothing was installed or run. README figures are
claims only. Each section separates **Code** (what the clone does) from **Proposal** (what VidBee
could do). VidBee citations are relative to the repository root.

## Claims for adversarial review

- **Q1. pixel-curator's banded dHash index misses some pairs it claims to group.** It splits the
  64-bit hash into 4 bands of 16 bits (`pixel-curator/pixel_curator/curate/duplicates.py:29`) and
  only compares pairs that share a band exactly (`:116-139`), but its threshold is 6 bits (`:26`).
  By pigeonhole, 4 bands only guarantee a shared band for distance ≤ 3. Pairs at distance 4–6 whose
  differing bits fall in all four bands are never compared. lora-forge does this correctly: 8 bands
  of 8 bits for distance ≤ 7, with a linear fallback above that
  (`lora-forge/LoraForge.Core/PerceptualHasher.cs:264-265,273-279,287-320`).
- **Q2. Laplacian-variance thresholds do not carry between tools.** At the same 512 px working
  size, cull rejects below 1500 with an 8-neighbour kernel applied through Pillow
  (`cull/pipeline_code/prefilter_aesthetic.py:76-80,100-104,185-202`). dataset-curator rejects the
  whole image below 25 and the face below 25–45 with OpenCV's default 4-neighbour Laplacian
  (`dataset-curator/app/dataset_curator_v2.py:285-307,2338-2363`). pixel-curator uses 5.0 on a
  96×96 thumbnail (`pixel-curator/pixel_curator/config.py:89`, `curate/basic.py:62-74`) and
  100/50 at full resolution (`curate/motion_blur_detector.py:40-41,90`). A threshold is only
  meaningful together with its kernel, working size and region, so VidBee must calibrate on its own
  library.
- **Q3. Sharpness should be measured on the face, not the whole frame.** dataset-curator measures
  Laplacian variance inside a padded face box (`dataset_curator_v2.py:2371-2400`, padding 0.15 at
  `:308`) with lower thresholds for headshots, because large smooth cheek areas lower the variance
  of a sharp close-up (`:297-307`). A global measure penalises shallow depth of field, which is
  normal in good portraits. pixel-curator has a region helper too
  (`curate/region_quality.py:77-116,174-210`).
- **Q4. Dedup must run again after crops.** A story screenshot and the clean photo inside it hash
  differently before frame cleanup and the same afterwards. dataset-curator re-runs pHash on the
  effective cropped paths for that reason (`dataset_curator_v2.py:2837-2870`).
- **Q5. Hardlinked export can mutate the original.** lora-forge exports into `train/` with hard
  links when it can (`lora-forge/LoraForge.Core/DatasetPrepEngine.cs:78-88,162-192`). A trainer
  or tool that writes the exported file in place (rather than replacing it) changes the library
  original through the shared inode. The changed stamp can trigger a rehash. Replacement content does not inherit the earlier verdict (VidBee `apps/desktop/src/main/lib/parties/PartyFilesNode.ts:10-13`, `PartyScan.ts:173-194`, `PartyEvidence.ts:405-436`).

## 1. Deduplication

**Code.**

- Exact duplicates: lora-forge flags repeated SHA-256 first, then runs dHash on the remaining images
  ordered by pixel area, then file size, so the largest copy is the primary
  (`lora-forge/LoraForge.Core/DatasetScanner.cs:95-141`).
- dHash: a 9×8 grey grid compared left to right, 64 bits. pixel-curator
  (`curate/basic.py:48-59`), cull (`cull/pipeline_code/phash_dedup.py:17-22,47-50`, default
  threshold 10) and lora-forge (`PerceptualHasher.cs:20-45`) all use it. pixel-curator calls the
  method `phash` while computing dHash (`curate/duplicates.py:35,231-235`).
- DCT pHash: dataset-curator takes a 32×32 DCT and keeps the 8×8 low band against its median
  (`dataset_curator_v2.py:1873-1892`). It runs two passes: distance ≤ 1 keeps one per group, then
  distance ≤ 4 keeps two (`:364-383,3086-3100`).
- How groups form differs:
  - pixel-curator (`curate/duplicates.py:121-155`) and cull (`phash_dedup.py:24-29,173-196`) use
    union-find, which is transitive: A~B and B~C put A and C together even when A and C differ by
    more than the threshold.
  - dataset-curator uses greedy anchors in basename order (`dataset_curator_v2.py:2952-2987`).
    Groups depend on the order of the files.
  - lora-forge compares only against primaries (`PerceptualHasher.cs:283-321`). That is also
    order-dependent, but its quality ordering makes the outcome deliberate.
- Embedding dedup: pixel-curator can group by CLIP cosine ≥ 0.97 (`curate/duplicates.py:27,173-200`).
- Gaps:
  - lora-forge's cross-platform hasher reads only BMP and 8-bit PNG and returns null for anything
    else (`PerceptualHasher.cs:104-129`). JPEG and WebP get hashed only through the Windows WIC
    path (`LoraForge.App/WicPerceptualHasher.cs:11-17`, `MainWindow.xaml.cs:573`). On Linux,
    near-duplicate detection would silently skip most social media.
  - Choosing the primary by resolution (`DatasetScanner.cs:114-124`) prefers an upscaled repost
    over a sharper original.

**Proposal.**

- Keep exact SHA dedup. VidBee already has it as `content.sha UNIQUE`
  (`apps/desktop/src/main/lib/parties/PartySchema.ts:59-62`).
- Add a 64-bit dHash plus an 8×8 band index that is exact for distance ≤ 7.
- Group by "distance to the group's representative", not by union-find, so groups cannot chain.
- Pick the representative by face sharpness, not resolution.
- Run the pass a second time on derived crops (Q4).
- Treat CLIP or face-embedding similarity as a different question: near-duplicate pose and scene,
  for diversity rather than identity. Leave it to the selection research.

## 2. Blur

**Code.**

- Global Laplacian variance appears in every tool that checks blur (see Q2).
- Direction-aware motion blur: pixel-curator compares Sobel-x and Sobel-y variance and flags a
  ratio below 0.60 as motion (`curate/motion_blur_detector.py:96-120`). It is wired into its
  advanced quality pass (`curate/advanced_quality.py:318-325`).
- dataset-curator documents typical face-box values after 512 px normalisation: sharp 120–400,
  phone selfie 60–150, beauty-filter 20–60, shaken below 20 (`dataset_curator_v2.py:287-296`).
  Those numbers are its author's calibration, not a measurement made here.

**Proposal.** Compute face-region sharpness at a fixed working size, with thresholds that depend on
shot type. Keep the global measure only as an extreme floor, like pixel-curator's prefilter
(`pixel-curator/pixel_curator/prefilter.py:204-216`). Store the raw numbers and decide in policy,
so a threshold change never re-decodes images.

**Trap.** A horizontal-versus-vertical texture ratio also fires on striped clothing and on
architecture. Treat it as a hint for review, never as a reject.

## 3. Exposure

**Code.**

- pixel-curator measures the share of pixels ≥ 250 (white clip) and ≤ 5 (black clip), with 5 %
  limits (`curate/exposure_outlier.py:41-46,101-104`). Its confidence is highest when mean
  brightness and clipping agree (`:165-177`).
- cull hard-gates mean luminance outside 12–248 (`prefilter_aesthetic.py:82-83,305-340`).
- dataset-curator uses the grey median, and that filter is off by default
  (`dataset_curator_v2.py:2464-2480,310-312`).

**Proposal.** Measure clipping inside the face box only. A dark club photo with a lit face is
usable, and a blown-out face is not. Mean brightness alone is weak.

## 4. Screenshot frames, overlays and watermarks

**Code.**

- dataset-curator's frame cleanup (`dataset-curator/app/frame_cleanup.py:1-12`) handles social
  frames with side-seam scoring plus content-rectangle detection, and covers app viewports in tall
  screenshots (`:734-760`, aspect ≥ 1.65).
- Complex layouts are never auto-cropped. Nested screenshots, uncertain boundaries, collages and
  circular crops always go to review (`:2379-2398`).
- Crops are materialised by source SHA-1 into a cache with EXIF-transposed decode, and the source
  file is never modified (`:184-190,2352-2376`).
- Overlay removal from detected boxes: `overlay_free_crop` tries moving one image edge past each
  overlay box (at most 4 boxes, so 4^4 combinations). The result must keep the person box, at least
  55 % of the area, a short side of 512 px and an aspect ratio between 0.45 and 2.2
  (`dataset-curator/app/overlay_crop.py:23-77`). The person box adds headroom around the face
  (`:80-93`). The boxes come from a VLM locator on a 0–1000 grid (`:96-107`).
- pixel-curator rejects Snapchat-style caption bars with a cheap three-condition band detector on a
  96×96 grey image (`prefilter.py:52-57,159-201`).
- pixel-curator's zero-decode checks are file size, minimum side, bytes per pixel (to catch heavy
  recompression) and a missing JPEG EOI marker (`prefilter.py:64-131`, defaults
  `config.py:82-90`).
- All of pixel-curator's rejections are reversible status changes with a reason
  (`prefilter.py:224-243`).
- None of the six clones has a dedicated watermark detector. Watermarks count as "overlay" only
  when a VLM locator reports them.

**Proposal.**

- Port the zero-decode battery and the caption-band detector. They are cheap and deterministic.
- Port `overlay_free_crop` as a pure function.
- Port the "complex layout means review" rule.
- Treat watermark and sticker location as a VLM or detector gap, not something to hand-roll.

## 5. Cropping and bucketing

**Code.**

- pixel-curator picks the SDXL bucket nearest in log aspect ratio
  (`pixel-curator/pixel_curator/crop.py:24-46`). It scales to cover and centres on a point biased
  from the face box (`:49-80`).
  - It always resizes to cover, so small sources get upscaled (`:56-57,92-95`).
  - It does not apply EXIF orientation before cropping (`:88-91`). dataset-curator does
    (`frame_cleanup.py:2368`).
- qapyq crops each mask region to the closest bucket by aspect ratio, then area
  (`qapyq/batch/batch_crop.py:624-645`). It refuses to upscale unless the user allows it (`:640`).
  Swapped (height × width) buckets are optional (`:113-123`).
- qapyq's batch crop can overwrite source images, and the confirm dialog warns about it in red
  (`batch_crop.py:308-323`).
- qapyq applies a Gaussian low-pass before non-area downscaling to avoid aliasing
  (`batch/batch_scale.py:253-262`, `ui/export_settings.py:994-1014`).
- lora-forge buckets with constant area: it targets resolution², keeps the aspect ratio and
  quantises to a step of at least 8 (`DatasetScanner.cs:260-279`).

**Proposal.** Store crop rectangles and the chosen bucket as data, and render pixels only at export
time. Buckets belong to each trainer: musubi-tuner, ai-toolkit and Krea 2 each bucket on their own,
so the bucket list should come from the trainer contract research, not be fixed here. Refuse to
upscale by default, and apply EXIF orientation first.

## 6. Masks

**Code.**

- comfyui-rmbg's face parser has 19 classes, including Skin, Hair, Neck and Eyeglasses
  (`comfyui-rmbg/py/AILab_FaceSegment.py:28,40-42,147-157`). It resizes the input to a square
  `process_res`, so non-square images are distorted before inference, then upsamples the logits to
  the original size (`:165-195`). Blur and dilate/erode are applied after that (`:209-216`).
  Licence: GPL-3.0 (`SOURCES.md`).
- qapyq stores masks as sibling files named `{{path}}-masklabel.png` (`qapyq/config.py:45,79`).
  Batch crop writes a matching cropped mask, or puts the mask in the alpha channel
  (`batch_crop.py:160,203,318-325`).

**Proposal.** Store a mask as a derivative tied to the same crop rectangle. Never crop the image and
the mask separately. Keep the segmenter out of process: this avoids porting its Python inference runtime. Review code and weight licences separately before distribution.

## 7. Keeping the graph original apart from training crops

**Code.**

- These two specific paths preserve the source: dataset-curator (SHA-keyed crop cache,
  `frame_cleanup.py:184-190,2352-2376`) and pixel-curator (status flags only,
  `curate/duplicates.py:11-15`, `prefilter.py:18-22`).
- Two tools can change it: qapyq when overwrite is chosen (`batch_crop.py:308-310`), and lora-forge
  through hard links (Q5).
- VidBee keeps content by SHA with occurrences pointing at file paths
  (`PartySchema.ts:59-70`), and the graph exports `sha256` per content entity
  (`apps/desktop/src/main/lib/parties/PartyGraph.ts:264-268`).

**Proposal (not code).**

- Add a `derivative` record keyed by `(content_id, recipe_digest)`. The recipe covers the crop
  rectangle, bucket, orientation, mask reference and tool versions, and the record holds the
  derived file's own SHA.
- Never insert derived pixels into `content`. They would become graph entities and enter the
  `occurrence`/`observation` evidence chain.
- Export by copy or reflink, never by hard link.
- Make quality scores facts about content, so they can be recomputed and keyed by algorithm
  version. Make reject or keep decisions policy over those facts, as pixel-curator's reversible
  statuses already do.

## Shortlist

TS = TypeScript in VidBee main. Py = a sidecar beside the existing gallery-dl and party-collection
Python (`apps/desktop/resources/party-collection/collect.py`). VidBee has no direct image-decoding
dependency today: `sharp` appears only in root `trustedDependencies` (`package.json:264-276`) and
nothing imports it.

| Idea | Rating | Why | Cost (TS/Effect v4) |
| --- | --- | --- | --- |
| SHA exact plus dHash with an exact 8×8 band index | Adopt | lora-forge's index is provably exact for distance ≤ 7 (Q1) | Low. A pure function over a `bigint` or `Uint8Array`; band maps through `effect/HashMap`. Needs a decoder for the 9×8 grid (ffmpeg, already used, or a new image dependency) |
| Group against the representative, not union-find | Adapt | Avoids chaining; pick the representative by face sharpness, not resolution | Low |
| Second dedup pass after crops (Q4) | Adopt | Story frames hide duplicates | Low once derivatives exist |
| Zero-decode prefilter (size, minimum side, bytes per pixel, EOI) | Adopt | Cheap, deterministic, reversible | Low. Header parse in TS; Schema literals for the reasons |
| Caption-band detector | Adapt | Snapchat and story captions are common in social media; recalibrate on VidBee's library | Low–medium |
| Face-region Laplacian at a fixed size, by shot type (Q2, Q3) | Adopt | The only blur signal that fits portraits | Medium. Needs face boxes (identity research) plus a decoder; compute in Py or WASM |
| Sobel motion-blur ratio | Skip as a gate, keep as a hint | False positives on texture | Low |
| Face-box clipping exposure | Adapt | Global mean is weak | Low with a decoder |
| Frame and app-viewport cleanup (dataset-curator) | Adapt | Best code in the set for social screenshots; 2.5k lines of heuristics | High. Run as a Py sidecar first; port later only if it earns its keep |
| `overlay_free_crop` | Adopt | 50-line pure function | Low; the locator is the gap |
| Constant-area buckets as a function of the trainer contract | Adapt | Buckets come from the trainer, not from SDXL | Low |
| No upscale, EXIF first, low-pass before downscale | Adopt | Avoids pixel-curator's upscale and orientation traps | Low at export |
| Face-parse masks (comfyui-rmbg) | Adapt via sidecar | GPL plus torch; masks are needed only for masked-loss trainers | Medium |
| Hard-link export | Skip | Q5 | Low · file operation |
| CLIP 0.97 dedup | Skip here | Belongs to diversity selection | High · embedding worker and index |

## Gaps

- No clone detects watermarks or logos on its own.
- None of the six has a calibration set. Every threshold is its author's guess (Q2).
- VidBee has no image-decoding dependency, so picking one (a new library vs ffmpeg vs a Python
  sidecar) is an open choice.
- Video: pixel-curator's keyframe selector scores frames that are already extracted
  (`pixel-curator/pixel_curator/video_keyframes.py:1-17,101-114`). cull picks one frame per scene
  through PySceneDetect (`cull/pipeline_code/video_frames.py:242-266`). Neither checks motion blur
  per frame against face position. Leave that to the video lane research.
