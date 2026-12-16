---
type: Research
title: Selection and diversity for single-character LoRA sets from the party map
description: How four reference curators pick and diversify a character set, where their choices break on party data with several people, and a selection order for VidBee that keeps graph co-appearance apart from dataset crop or drop decisions.
tags: [parties, lora, curation, selection, diversity, identity]
---

# Selection and diversity for single-character LoRA sets from the party map

> **[Review outcome](09-review.md)** — SEL-2 overstates the preference for outliers. Coverage selection starts with central examples and may admit an impostor later. The pool below now follows the verified-appears decision.

This report covers the working tree on 2026-12-16. The party files are staged but not committed.
`P/` means `apps/desktop/src/main/lib/parties/`. `refs/` means
`~/YeeBois/references/dataset-curation-inspiration/`. The clones read are lookbook `840cc69`,
pixel-curator `611450b`, dataset-curator `ce87405` and cull `2aaed06`. **Code** marks behaviour
that exists today. **Proposal** marks a recommendation from this report. Nothing was installed or
run. Thresholds and README figures from the references are their authors' claims and were not
measured here.

This report builds on [01-baseline](01-baseline.md). It relies on BL-2 (only the operator's
`appears` verdict is an identity judgment) and BL-3 (carousel-wide `supported` rows do not mean
the person is visible). It does not repeat their evidence.

## Claims for adversarial review

| ID | Claim | Evidence |
| --- | --- | --- |
| **SEL-1** | Three of the references score identity on the **largest** face in the frame, not on the face that best matches the subject. In a group photo, a larger friend is measured and the subject is ignored. | lookbook `refs/lookbook/lookbook/scorers/person.py:141-146` and `embedders/arcface.py:108-113`, where the docstring at `:68-69` promises bbox matching but the code does not do it; pixel-curator `refs/pixel-curator/pixel_curator/curate/smart.py:404-409`; dataset-curator `refs/dataset-curator/app/dataset_curator_v2.py:4018` |
| **SEL-2** | lookbook's `person` profile selects by facility location **in ArcFace space** and has no identity gate. `IdentitySimilarity` is exported but no profile uses it. The coverage objective starts with central images but may spend later picks on another identity. | `refs/lookbook/lookbook/profiles/person.yaml:28`, `:32-41`; `selectors/submodular.py:105-118`, `http.py:158-165`, `mcp.py:138` |
| **SEL-3** | The identity thresholds do not agree, even on the same cosine scale. lookbook's 0.85 default, rescaled by `(cos+1)/2`, means cosine ≥ 0.70. pixel-curator uses cosine ≥ 0.35. dataset-curator uses a hard limit of 0.50 and a soft limit of 0.65. None of these numbers can be reused without calibration. | `refs/lookbook/lookbook/scorers/identity.py:60`, `:74`; `refs/pixel-curator/pixel_curator/rescore.py:35`; `refs/dataset-curator/app/dataset_curator_v2.py:594-595` |
| **SEL-4** | When metadata says the subject is present, pixel-curator lowers the identity threshold. Its source is a Google people tag, which comes from face recognition. cull does the opposite: its prompt forbids inferring that the subject is present from the topic. VidBee's tags are social tags at file, post, listing or coauthor scope, and none of them is face-derived. Proposal: never let a tag relax the identity gate. | `refs/pixel-curator/pixel_curator/rescore.py:26-29`, `curate/smart.py:425-427`; `refs/cull/pipeline_code/vision_prompt.py:19-21`; `P/PartySchema.ts:395-401`; `P/PartySocial.ts:64` |
| **SEL-5** | The references disagree about what to do when the caps cannot be met. pixel-curator returns fewer images and warns. lookbook's quota backfills unless `strict`. dataset-curator drops its own caps when they would block a pick. Proposal: enforce strict caps and report the shortfall, because padding brings back the dominant session. | `refs/pixel-curator/pixel_curator/diverse.py:17-18`, `:228-235`; `refs/lookbook/lookbook/selectors/quota.py:18-20`, `:114-123`; `refs/dataset-curator/app/dataset_curator_v2.py:11546-11553` |

## Two decisions that must stay apart

**Co-appearance in the graph** follows from two parties each judged `appears` on the same item (P/PartySchema.ts:82-85). Tags and publisher facts provide leads (`:395-401,469-478`). Relationship assertions such as `friendOf` and `motherOf` have their own records (`:420-424`). Do not infer a relationship from a photograph. A group photo in which
Alice and Bob both appear is strong graph evidence, and it stays evidence whatever happens to it in
any dataset.

**Crop or drop for training** asks whether this file, or a region of it, can teach a model what
Alice looks like. It is a property of one dataset build for one party. Proposal: record it only in
the separate curation store that 01-baseline proposes (shortlist row 1). It must never write
`appearance`, `exclusion` or `reference`. Dropping a group photo from Alice's set must not lower
the photo's weight as Alice–Bob evidence. Cropping Alice out of it must not create a new content
item in a scanned folder (01-baseline, gap 3).

Today the code has no region, face index or "sole subject" field (01-baseline, gap 1). Every
crop or drop decision is therefore NET-NEW.

## How the references select (Code)

| Repo | Pool and gate | Diversity mechanism | Keeper among near-duplicates |
| --- | --- | --- | --- |
| lookbook | Filters keep an image when the evidence is missing (`filters/person.py:1-6`). `single_face_only` drops any image with more than one face (`:53`). | A yaw-bin quota (`selectors/quota.py:85-125`) wrapping greedy facility location (`submodular.py:117-118`). Bins: front ≤10°, three-quarter ≤30°, profile ≤60°, back (`scorers/person.py:232-240`). Cluster-coverage diagnosis afterwards (`diagnose.py:23-41`). | The first image visited, not the best one (`filters/technical.py:122-145`) |
| pixel-curator | Anchor = mean of at least 3 reference embeddings, which prints its own self-similarity (`curate/smart.py:153-171`). Identity gate (`diverse.py:160-162`); a missing identity scores a neutral 0.5 (`:122`). | Caps per source (15%) and per CLIP cluster (20%), a soft framing quota, then round-robin over the clusters (`diverse.py:173-176`, `:213-223`) | n/a (selection only) |
| dataset-curator | Trimmed centroid. It uses priority or core references when there are at least 3, otherwise **all candidates** (`dataset_curator_v2.py:4191`, `:4209-4211`). A hard flag sends the image to review (`:8635-8645`). | Shot-type quotas of 50% headshot, 35% medium and 15% full body (`:255-257`, `:11208-11219`). Greedy picks with penalties for repeated clothing, background, lighting, pose and style (`:11238-11300`). Outfit cap of 4 and session cap of 5 (`:555-556`). | Highest `quality_total` first (`mark_duplicates`, `:10858-10870`) |
| cull | A VLM relevance score and a human-presence check (`vision_prompt.py:1-21`) | `balance_dataset` caps each CLIP cluster (`embeddings.py:281-310`) | The first N by input order (`:307`). Union-find chains transitively (`:252`; `phash_dedup.py:197`) |

## Selection order for VidBee (Proposal)

Each step reads the store and writes only to the curation store.

1. **Pool.** Start from the party's `gallery` rows where `kind='image'`, `excluded=0` and `verdict='appears'` with a non-null hash on the joined content row per [the admission decision](../decisions/2026-12-16-candidate-pool.md) (`P/PartySchema.ts:538-555`). Gallery membership makes a file a **candidate**, not an
   admitted image (BL-2, BL-3). Leave video for a later pass. It needs clip intervals, which no
   code has (01-baseline row 6).
2. **Hard drops from the operator.** Drop items with `appearance.verdict='absent'` or an
   `exclusion` row. These are the only negative judgments, and both come from the operator.
3. **Anchor.** Build the identity anchor from the party’s verified, non-excluded `reference` images with `appears` outside the sealed evaluation split. They are images
   only and chosen by the operator (`P/PartyMedia.ts:171-194`). Require at least 3 references with
   a detectable face, as pixel-curator `smart.py:153-155` and dataset-curator `:605` do. Use a
   trimmed mean (dataset-curator `:4051-4095`). **Never** fall back to a centroid of all
   candidates (dataset-curator `:4209-4211`). A party pool always contains friends, and after
   trimming the centroid can settle on whoever is photographed most. Self-similarity is a consistency check only. Calibrate against separate positive and negative pairs ([identity report](03-identity.md#calibration)).
4. **Technical funnel.** Check that the file decodes, its long side, blur and exposure. Exact
   duplicates are already merged by `content.sha UNIQUE` (`P/PartySchema.ts:60`). For near
   duplicates, rank by quality first and then keep one per pHash group, like dataset-curator, not
   lookbook's first-visited rule.
5. **Find the subject's face.** Detect **every** face. Compare each one with the anchor. The
   subject's face is the best match. Record its similarity, the margin to the runner-up, the
   number of faces and the subject's share of the face area (SEL-1).
6. **Identity gate.** The subject's face must clear the calibrated threshold. A file-scope tag
   (`structured-tag-file`) or an `appears` verdict raises the file's priority in the review queue
   and breaks ties. It never lowers the threshold (SEL-4). Files below the threshold that carry an
   `appears` verdict go to review rather than being dropped, because the operator's word outranks
   the model.
7. **Crop or drop for multi-person files.** This is a dataset decision only.
   - *Solo*: one face, or other faces that are tiny and well behind the subject. Keep the file.
   - *Separable*: the subject clearly leads on similarity and size, and a crop around the
     subject's box contains no other face. This is a **crop candidate**. It needs review, and the
     crop is written outside every download root.
   - *Inseparable*: faces overlap, or the margin is small. **Drop it from the dataset.** The graph
     keeps every bit of the co-appearance evidence.
8. **Hard caps.** Count caps per `social_post` (one carousel = one session), per account and per
   publish day, using `HashMap` counters. This follows pixel-curator's source cap. In VidBee the
   source is the post, which the graph already records, so no VLM session key is needed
   (dataset-curator needs one at `:10850-10855`).
9. **Diversity pick.** Use a yaw-bin quota with `strict` on. Inside each bin, run facility location
   weighted by quality over a **scene embedding** (CLIP or DINOv2 for background, outfit and light),
   **not ArcFace** (SEL-2). ArcFace is used only for the gate. Report a shortfall per bin and do
   not backfill (SEL-5).
10. **Report and review queue.** Show the coverage of the kept set against the clusters
    (lookbook `diagnose.py:23-41`), the shortfall per bin and per cap, every crop candidate, and
    every item that passes on identity but whose margin is small. The operator's decisions go back
    through the existing `Judge`/`SetReference` flows, never through the curator.

## Traps

- **"Embedding" is not a vector here.** `social_member.embedding` records how the metadata was
  embedded: `exif`, `quicktime`, `xmp`, `sidecar` or `failed` (`P/PartyCollection.model.ts:31`,
  `P/PartySchema.ts:386`). A face-vector column needs a different name.
- **The source file must never be changed.** pixel-curator rotates the source image in place
  (`curate/smart.py:378`). VidBee curation must not touch library files (CLAUDE.md, "do not touch
  the owner's live profile").
- **A missing score must not count as neutral.** pixel-curator gives a missing identity 0.5
  (`diverse.py:122`), and lookbook filters keep images that have no evidence (`filters/person.py:1-6`).
  In a party pool, a missing face score must mean "not admitted".
- **Larger files must not score higher.** dataset-curator adds up to 5 points for file size
  (`:11471`), which favours re-encodes and screenshots.
- **Union-find over-merges.** Transitive clustering can join A and C through B (cull
  `embeddings.py:252`), and its keeper is chosen by input order (`:307`).
- **One quality weight serves two jobs.** In lookbook, `weight_quality` scales an unnormalised
  coverage gain (`submodular.py:118`). The balance therefore shifts with the pool size N. Normalise
  the gain by N before tuning.

## Gaps

- **No vision runtime.** VidBee's ONNX dependency is `sherpa-onnx`, which is speech only
  (`apps/desktop/package.json:110`). Face detection, ArcFace, head pose and scene embeddings are
  all NET-NEW. There is a precedent for running them: a bundled Python job that reads stdin and
  writes JSON lines (`apps/desktop/resources/party-collection/collect.py:1-5`, launched from
  `apps/desktop/src/main/lib/legacy/PartyDesktop.driver.ts:49-51`).
- **No operator-correction loop.** cull nudges its thresholds from operator corrections
  (`active_learning.py:232-300`). VidBee already versions verdicts in `answer_version`
  (`P/PartyMedia.ts:161-166`), so a later pass could learn thresholds from them.
- **No target-set sizes for the trainers.** The quota totals (lookbook 20, dataset-curator 30)
  are the authors' defaults. For H3 and Krea 2 the sizes are open questions for the trainer-contract
  report.

## Shortlist (Proposal)

| # | Idea (source) | Rating | Reason | TS and Effect v4 cost |
| --- | --- | --- | --- | --- |
| 1 | Caps per source and session, using the post as the source (pixel-curator `diverse.py:173-174`) | **Adopt** | The graph already has post, account and published time. No VLM is needed. | Low. A pure function over `HashMap` counters, tested with `it.effect`. |
| 2 | Shortfall instead of padding (pixel-curator `:228-235`) | **Adopt** | SEL-5 | Low. A `Shortfall` field in the result schema. |
| 3 | Yaw-bin quota (lookbook `quota.py`) | **Adapt**: strict by default, bins from a pose scorer | The selector is easy. The pose model is NET-NEW. | Low for the selector. Medium to high for the pose worker in the Python sidecar. |
| 4 | Greedy facility location (lookbook `submodular.py`) | **Adapt**: scene space, normalised gain | SEL-2 | Low to medium. O(N²) over a `Float32Array`, fine below about 2,000 images. The embedder is NET-NEW. |
| 5 | Trimmed-centroid anchor (dataset-curator `:4051-4095`) | **Adapt**: seed from `reference` only, no fallback to all candidates | Step 3 | Low for the math. The face runtime is the large cost. |
| 6 | Match every face to the anchor, then score the subject's face with its margin | **Adopt** (see the partial Pixlstash precedent in [03](03-identity.md#cross-check-beyond-the-four-curation-tools)) | SEL-1 | Medium. Needs per-face output from the worker: `FaceObservation` as an `S.Struct`, decoded with `S.decodeUnknownEffect`. |
| 7 | Lower the threshold when a tag is present (pixel-curator `rescore.py:26-29`) | **Skip** | SEL-4. Use tags only for priority. | Low · comparison rule |
| 8 | Session and outfit keys from VLM descriptions (dataset-curator `:10844-10855`) | **Adapt later** | Post caps cover sessions. Outfit variety within one account is the remaining case. | Medium. Needs VLM captions and quota. |
| 9 | Penalty for file size (dataset-curator `:11471`) | **Skip** | Trap | Low · ranking weight |
| 10 | Union-find with a keeper chosen by input order (cull `embeddings.py:281-310`) | **Skip** | Trap. Use a quality-ranked keeper. | Low · grouping and tie-break |
| 11 | Cluster-coverage report (lookbook `diagnose.py`) | **Adopt** as a review aid | It shows the operator what is missing | Low to medium. k-means in TS or in the sidecar. |
| 12 | Learning thresholds from corrections (cull `active_learning.py:232`) | **Adapt later** | Needs a calibrated gate first | Low to medium |

Schema first, per the port rules: `CurationDecision` (`LiteralKit` of `admit`, `crop-candidate`,
`drop-multi`, `drop-identity`, `review`, `shortfall`), then a `PartySelection` `Context.Service`
whose `Effect.fn` methods are `pool`, `gate` and `select`, then the Layer over the curation store
and the vision driver.
