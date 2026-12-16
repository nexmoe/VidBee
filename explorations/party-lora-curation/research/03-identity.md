---
type: Research
title: Face identity checks for party datasets
description: How the reference tools score face identity, compared across two jobs. One checks files against a party's reference images for a realistic LoRA. The other matches faces to known parties in the graph.
tags: [identity, insightface, arcface, calibration, abstention, 1-to-n]
---

# Face identity checks for party datasets

> **[Review outcome](09-review.md)** — ID-4 is refuted across the wider inventory. See the Pixlstash cross-check below. ID-5 is conditional on sufficient independent, face-level labels. No live counts were collected.

Research date: 2026-12-16. Clones are listed in
`~/YeeBois/references/dataset-curation-inspiration/SOURCES.md` (paths below are relative to that
folder). Nothing was installed or run. Every claim cites code. README and changelog numbers are
treated as **claims only**. Sections marked **Proposal** are this report's suggestions, not code that
exists anywhere.

## The two jobs

| | A. Character gate | B. Party matching (1:N) |
| --- | --- | --- |
| Question | Is this file's face the party whose references the owner chose? | Which known party, if any, is this face? |
| Shape | 1:1 against a reference pool | Open-set 1:N over every party's gallery, then clustering of unknowns |
| Wrong answers cost | A false accept puts the wrong person into the LoRA, which is the worst outcome | A false accept writes a false appearance edge into the graph |
| Implemented in the reference set | Yes, four variants (below) | Only InsightFace's C++ InspireFace SDK; none of the curation tools |

VidBee already stores the labels both jobs need, but no face data. `reference(party_id,item_id,cover)`
is the owner's chosen reference set (`apps/desktop/src/main/lib/parties/PartySchema.ts:97-102`).
`appearance(party_id,item_id,verdict IN ('appears','absent'))` holds owner judgments
(`PartySchema.ts:82-87`). Both are written only through owner RPCs (`PartyMedia.ts:151-159`,
`PartyMedia.ts:171-185`). The word `embedding` in the party code means metadata embedded in a file
(`exif|quicktime|xmp|sidecar|failed`, `PartyCollection.model.ts:31`), not a face vector. No face
detection or recognition exists in VidBee today.

## Job A: how each tool gates on reference images

All four tools run InsightFace `FaceAnalysis`, keep **the largest face** and compare cosine
similarity against a reference. Their thresholds differ, and so do the models behind them.

| Tool | Model | Reference representation | Thresholds (raw cosine unless noted) | Evidence |
| --- | --- | --- | --- | --- |
| lookbook `IdentitySimilarity` | `buffalo_l` | Pool. Each reference is scored, then folded by `max` (default), `mean` or `min`. Per-reference scores are kept | `0.85` on `(cos+1)/2`, which is **cos 0.70**. Advisory only: "Nothing here raises" | `lookbook/lookbook/scorers/identity.py:57-74,131-132,275-297,37-39`; `embedders/arcface.py:74,94-95` |
| dataset-curator | `buffalo_l` | Trimmed centroid: the mean, minus the worst 10%, then a fresh mean. Trimming is off below 8 vectors. The reference is the owner's Priority/Core images when there are at least 3, otherwise the candidates themselves | hard `<0.50` → Review bucket; soft `<0.65` → kept and flagged; ok `≥0.65`; ranking bonus that peaks at `0.85` | `dataset-curator/app/dataset_curator_v2.py:594-608,4051-4098,4183-4237,8647-8657` |
| comfyui-dataset-workstation gate | `buffalo_l`, CPU | Plain mean centroid of every `*.png` in an anchor folder | `0.65`; `0.55` on T1/T2 profile slots 5–6; `0.58` on T3–T5 | `comfyui-dataset-workstation/zit_biometric_culling_gate_node.py:55-56,76-100,126,221-242` |
| lora-dataset-coach | **`antelopev2`** | Plain mean centroid of a reference file or folder | OK `≥0.50`; doubtful `≥0.35`; wrong person `<0.35` | `lora-dataset-coach/analyze_dataset.py:468,480-526,834-844,1167-1176` |

### Calibration

No tool calibrates its threshold from labelled pairs.

- Every threshold above is a hand-set constant. The workstation's "Calibration Lab" tunes the
  **generator's LoRA weights**: it ranks candidate recipes by mean `biometric_sim`
  (`tools/curation/dataset_450_webui.py:2095-2110,2315-2345`), with the gate threshold fixed.
- InsightFace itself contains the right recipe. Its verification eval picks the threshold that
  maximises accuracy on 9 folds and tests it on the 10th. It also interpolates the threshold that
  meets a target false-accept rate (VAL@FAR). Distances there are squared L2 on normalised vectors,
  which equals `2 − 2·cos` (`insightface/recognition/arcface_torch/eval/verification.py:54-101,124-152,181-191`).
- InspireFace loads a **per-model** `similarity_converter` threshold from the model archive
  (`insightface/cpp-package/inspireface/cpp/inspireface/middleware/model_archive/inspire_archive.h:314-325`).
  The default is 0.48 (`.../include/inspireface/similarity_converter.h:20-33`). So the SDK itself
  treats thresholds as specific to one model.
- The coach uses `antelopev2`; the others use `buffalo_l`. Thresholds therefore cannot be carried
  from one tool to another, and none can be carried to a VidBee model choice.

### Errors and abstention

| Case | lookbook | dataset-curator | workstation gate | coach |
| --- | --- | --- | --- | --- |
| No face in candidate | Zero vector → cosine 0 → **score 0.5** under the default rescale. Reads as a number, not an abstention (`embedders/arcface.py:102-106`, `scorers/identity.py:110-111`) | `None` → `-1.0` sentinel (`:4010-4011,4167-4174`) | Similarity `0.0` → **fails** (`:241-242`) | Similarity removed; `lora_viable=no` because `face_count=0` (`:1033-1035,1160-1162`) |
| No usable reference or model | Raises if no reference (`identity.py:397-401`) | Skips: every row `skipped`, `-1.0`, if fewer than 5 faces and fewer than 3 references (`:4191-4206`) | **Fails open**: `passed_biometric=True` when the anchor folder, centroid or InsightFace is missing (`:230-243`) | Records the error in `ref_info` and falls back to internal coherence (`:495-521,1177-1182`) |
| Several faces | Embedding uses the largest face; the separate `single_face_only` filter drops images with `n_faces>1` (`filters/person.py:45-53`, `profiles/person.yaml:27-28`) | Largest face used silently (`:4013-4018`) | Largest face used silently (`:61-68`) | Largest face scored; the file is marked `no` with "plusieurs visages" (`:788-790,1163-1165`) |
| Exceptions | Propagate | **Swallowed**: any exception returns `None`, so it looks the same as "no face" (`:4035-4038`) | Propagate | Per-file `error` field (`:1007-1014`) |

Two code-versus-documentation mismatches matter if this code is ported. lookbook's ArcFace docstring
says it picks the face that overlaps the manifest `face_box`, but the code takes the largest face
(`embedders/arcface.py:68-69` vs `108-113`). dataset-curator stores a **similarity** in a field named
`arcface_distance_to_centroid` (`:4226`).

The current InsightFace `FaceAnalysis.get` skips recognition for a face that fails the optional
liveness add-on, which leaves `embedding` as `None` (`insightface/python-package/insightface/app/face_analysis.py:254-266`).
The tools that read `.embedding` directly would then fail or produce garbage (lookbook
`arcface.py:114`). The detector's own confidence floor is `det_thresh=0.5` (`face_analysis.py:216-224`).
lookbook's person profile filters again at `0.6` (`profiles/person.yaml:30`).

## Job B: 1:N matching and clustering

- **None of the four curation tools performs 1:N identity search.** The closest pieces:
  - The coach computes an N×N cosine matrix inside one dataset and flags low-coherence outliers
    (average below 0.3) (`analyze_dataset.py:1053-1079`).
  - lookbook runs KMeans on embeddings to report **coverage** after selection
    (`lookbook/lookbook/diagnose.py:23-87`), not identity.
  - dataset-curator's "identity clusters" group **appearance** traits from a VLM: hair, frame and
    tint (`:8234-8261`). It adds one `face_outliers` Review bucket for hard-flagged faces and
    remembers moves the owner made by hand (`:8660-8720`).
- **InspireFace (C++ SDK with Python bindings) is the only real 1:N implementation in the set.**
  `FeatureHub` stores identities in an optional persistent database. It searches with a match
  threshold in eager mode (stop at the first hit above threshold) or exhaustive mode (best hit)
  (`cpp/inspireface/c_api/inspireface.h:1198-1223`). Calls: `feature_hub_face_search` returns
  `matched` and `confidence`; `feature_hub_face_search_top_k` returns the top k
  (`python/inspireface/modules/inspireface.py:1412-1443,1633-1699`).
- Proposal for 1:N calibration — extend the pair test with known and unknown probes searched against a gallery at the intended scale. Measure false identifications per query and missed matches across gallery sizes. Pair accuracy alone cannot validate this use.

The two jobs differ at a point that matters for VidBee. Collected social media is full of group
shots, and an `appearance` verdict labels a **file**, not a face (`PartySchema.ts:82-85`). Taking
the largest face, which all four tools do, is the wrong reduction for job B. It is also wrong for job
A whenever the party is not the biggest face in the frame.

## Model constraints and alternatives

This session does not select, acquire or license a model. The binding choice is deferred.

**Constraint.** InsightFace's code is MIT, but its training data and the models trained on it are
"available for non-commercial research purposes only". That covers both manual downloads and the
auto-download in the Python library (`insightface/README.md:38-44`). dataset-curator repeats the
warning for `buffalo_l`, `buffalo_s` and `antelopev2` (`dataset-curator/app/dataset_curator_v2.py:187-189`).
The four gate examples rely on these packs. Check model-specific terms independently before selecting a driver. `SOURCES.md` records that the clone has no
LICENSE file.

**Alternatives found in the clones.** None of them is a drop-in identity model.

| Option | What the code shows | Fit for identity |
| --- | --- | --- |
| InsightFace packs (`buffalo_l`, `antelopev2`) | Used by all four tools (table above) | Fits technically; licence restricted as above |
| MediaPipe Tasks `FaceDetector` / `PoseLandmarker` | dataset-curator uses it for detection and pose (`app/local_vision.py:12,172-239`; `dataset_curator_v2.py:166-170`) | Detection and landmarks only, with no identity embedding. Could replace the detector stage, not recognition |
| CLIP or DINOv2 through lookbook's embedder seam | `identity.py:12-15,20-25` takes any embedder | lookbook's own note: "neither CLIP nor DINOv2 reliably says 'same person'" (`identity.py:12-13`; `embedders/arcface.py:3-5`). Not suitable for faces |
| InspireFace SDK | 1:N `FeatureHub` and per-model thresholds (above) | Its pack licences were not checked in this pass. Treat them as unknown |
| A model outside these clones (any commercially licensed face embedder) | Not in the reference set | Unverified here. It would need its own calibration through idea 5 |

**Recommendation.** Design every contract so the model can be swapped: the worker reports
`model_id`, every stored vector and `ThresholdSet` is keyed by it, and no threshold is shared between
models. lookbook's injected-embedder seam (`identity.py:174-201`) is the pattern to copy. With that
in place, the model choice changes one worker and one calibration run, not the schema. Prototype
and calibrate on whichever model the owner later approves.

## First-pass scope

Benjamin has confirmed that only files with a verified `appears` verdict enter the first pass. For
these two jobs, that means:

- **Job A runs as an audit, not an admission gate.** Every candidate is already owner-verified, so
  the identity score flags likely mislabels and ambiguous group shots for review. It does not add or
  remove files on its own. A file whose party face cannot be identified (no face, or several faces
  with no clear match) abstains to `review`.
- **Job B stays out of the admission path.** 1:N suggestions and clusters of unknown faces can only
  propose `appears` verdicts for the owner to confirm. They never admit a file.
- **Calibration candidates** include positive and negative files with reviewed face labels. Keep related examples in the same fold. Use independent negatives, report counts and abstain when labels are insufficient. Negative files never become training candidates.

## Shortlist

Costs assume TypeScript on Effect v4, with schema first, then the `Context.Service`, then the Layer.
S is under a day, M is a few days, L is a week or more. Inference has to run in some runtime, so
idea 1 is a prerequisite for the others.

| # | Idea | Source | Rating | Reason | TS/Effect cost |
| --- | --- | --- | --- | --- | --- |
| 1 | Inference runtime. Whatever model is chosen runs as a Python worker, the same way VidBee already ships Python (`apps/desktop/resources/party-collection/collect.py`). It emits per-face JSON with a `model_id` | All four tools | **Adapt** | The cheapest route to working detection and alignment. Porting SCRFD decoding and `norm_crop` alignment to onnxruntime-node is the alternative (L). The model itself is deferred; see [Model constraints](#model-constraints-and-alternatives) | M: a worker contract schema, a supervised process Layer and tagged errors |
| 2 | **Proposal.** Store one row per detected face, not per file: `item_id`, frame time for video, bbox, landmarks, `det_score`, `embedding_norm`, the vector and `model_id` | The coach's `face_count`; lookbook's `n_faces` | **Adapt** | Group shots and file-level verdicts call for face-level rows. Keying on `model_id` keeps vectors from different packs apart | M: `S.Class` row, STRICT table and migration |
| 3 | Reference pool from `reference` rows. Report max-of-pool **and** a trimmed centroid, plus the per-reference breakdown | lookbook `identity.py:275-297`; curator `:4051-4098` | **Adapt** | Max-of-pool tolerates varied angles; the trimmed centroid resists one bad reference. Keep both and calibrate which one gates | S: pure math over `Float32Array` |
| 4 | Three-way verdict (`pass`, `review`, `reject`) plus `abstain` with a reason: `no_face`, `ambiguous_faces`, `too_few_references`, `model_unavailable`, `error`. Never fail open | curator hard/soft/Review; workstation fail-open (rejected) | **Adopt** | The workstation's fail-open and the curator's swallowed exceptions are the two worst behaviours in the set | S: `LiteralKit` verdict, `Schema.TaggedError` reasons |
| 5 | **Proposal.** Calibrate thresholds from the owner's own `appearance` labels with k-fold accuracy and VAL@FAR, per `model_id`. Start with single-face files only, where the file label equals the face label | InsightFace `verification.py:54-152`; InspireFace per-model converter | **Adapt** | Replaces the four incompatible constants. A target FAR expresses "never admit the wrong person" directly | M: a pure TS calibrator plus a stored `ThresholdSet` schema |
| 6 | Stratify thresholds by pose and face size | workstation `:221-227` | **Adapt** | The idea is sound. The hand constants (0.55/0.58) are not; derive them per stratum in idea 5 | S after 5 |
| 7 | **Proposal.** Open-set 1:N: brute-force cosine of each face against every party gallery, then accept when top-1 ≥ threshold **and** the gap from top-1 to top-2 is at least a margin; otherwise mark it unknown | InspireFace FeatureHub design | **Adapt** the design, **Skip** the SDK | Party galleries are small, so a 512-d dot-product scan in TS or SQLite is enough. A C++ binding is not worth it | M |
| 8 | **Proposal.** Cluster unknown faces with a threshold graph (connected components or agglomerative clustering at the calibrated threshold) to suggest new parties or missed appearances. The owner confirms every one | NET-NEW; lookbook's KMeans is for coverage only | **Adapt** the idea, **Skip** KMeans | KMeans needs k chosen in advance and forces every point into a cluster | M–L |
| 9 | lookbook's `(cos+1)/2` rescale | `identity.py:69-74` | **Skip** | It turns "no face" into 0.5 and hides the raw cosine. Store the raw cosine | Low · score transform |
| 10 | Any threshold constant from these repos | All four | **Skip** | Different models and different centroid methods; none is calibrated | Low to copy, high to validate |
| 11 | `embedding_norm` as a face-quality signal | InsightFace `app/common.py:33-42` exposes it | **Adapt as a hypothesis** | No tool here uses it. Record it and test it against labels before letting it gate anything | S |

## Claims for adversarial review

- **ID-1.** None of the four curation tools calibrates its identity threshold from labelled pairs.
  All use hand constants (lookbook 0.85 rescaled, which is cos 0.70; curator 0.50/0.65; workstation
  0.65/0.58/0.55; coach 0.35/0.50), and the coach runs a different model pack (`antelopev2`).
- **ID-2.** The comfyui-dataset-workstation gate fails open. With no anchor folder, no usable anchors
  or no InsightFace, `passed_biometric` stays `True` (`zit_biometric_culling_gate_node.py:230-243`).
- **ID-3.** All four tools reduce a file to its largest face before identity scoring. That is the
  wrong reduction for group shots and for VidBee's file-level `appearance` labels.
- **ID-4.** No curation tool in the set performs 1:N identity search. InspireFace's `FeatureHub` is
  the only implementation, and VidBee's 1:N matching would be NET-NEW.
- **ID-5.** VidBee's existing `reference` and `appearance` tables are enough to calibrate a
  per-model threshold, if calibration starts with single-face files. Under the confirmed first-pass
  scope, job A acts as an audit of verified `appears` files and job B only proposes verdicts.

## Cross-check beyond the four curation tools

The blanket claim in ID-4 needs a scope limit. The source inventory also contains **pixlstash** at `61a5a5000e36`. It addresses two adjacent jobs that matter for the social graph. Paths below are relative to that clone.

| Idea | Evidence and recommendation | TypeScript and Effect v4 cost |
| --- | --- | --- |
| **Adapt** an operator-selected reference cluster | `pixlstash/services/face_clusters.py:52-58,133-172,175-214` clusters unit vectors with average linkage at a default 0.45, leaves singletons unclustered and samples beyond 5,000. `pixlstash/routes/character_face_clusters.py:147-150,186-190` calls it. `pixlstash/training/dataset_picker.py:217-238` prefers central faces in the chosen cluster but takes the lowest usable face ID per picture. Keep explicit face-region IDs in VidBee, show outliers and never label an entire cluster automatically. Sampling may miss rare views. | Medium to high. A typed driver can return cluster members, model digest and cohesion. Review state and reproducible grouping need their own tests. |
| **Adopt** a ranked review queue | `pixlstash/services/face_clusters.py:352-389` scans unassigned faces against one center, skips incompatible widths and retains the best qualifying face per picture. Keep the region and alternatives in group shots. This is one party finding candidate faces. Searching one face against all known parties reverses the query and requires an unknown outcome and calibration at gallery scale. | Medium once embeddings exist. Group by item, preserve margins and abstain when ambiguous. |
| **Skip** forced assignment | `pixlstash/scoring/character_likeness.py:275-329` scores all eligible face/person pairs for a supplied cast, takes the strongest unused pairs and then assigns remaining people by descending face area. `pixlstash/vault.py:2498-2509` persists those assignments. The social map cannot assume the listed cast is present. Keep unresolved faces unresolved. | Low algorithmic cost, high correction cost if persisted. |

This extends the graph investigation. The first curation pass still begins with the operator's verified positive files. None of these results demonstrates recognition accuracy on VidBee media.
