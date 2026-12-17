---
type: Research
title: What counts as a duplicate?
description: File identity, pixel equivalence, perceptual neighbors, burst grouping, replays and source lineage with synthetic counterexamples.
tags: [duplicates, provenance, evaluation]
---

# What counts as a duplicate?

**Question.** If two things are joined, which fact can safely be shared? A copy on a second disk can share a verdict on the bytes. Two nearby photographs of a performance can share the event and still require different appearance judgments.

## Local evidence · 2026-12-16

Use the [repository and revision key](01-local-baseline.md). Thresholds below describe existing implementations only.

| Comparison | What runs | What the result cannot establish |
| --- | --- | --- |
| Stored file | V/P `PartyFilesWorker.entry.ts:50–81` streams SHA-256. `PartySchema.ts:59–81` keeps multiple occurrences, with unique current path and nullable unique digest. `PartyEvidence.ts:458ff` reconciles provisional content. | Equal missing digests give no match. Metadata rewrites change stored bytes. With a correct read, matching digests strongly support byte identity. Origin and license require separate evidence. |
| Lab asset | S/C `asset.layer.ts:120–144,233–257,298–319` stores by SHA and computes near groups separately for images. `asset.ts:34–88` uses a 13 × 12 gray grid, 144 adjacent comparisons, Hamming distance at most 12. | Similarity chains can bridge dissimilar endpoints. Video has only the byte check here. S `test/duplicate.test.ts:73–84` withholds propagation on disagreement. The group action is still an operator choice. |
| Omoide catalog | O `app/media_files.py:230–271`, `app/phash.py:118–126` and `app/models.py:270–306` use an indexed perceptual hash with EXIF orientation handling. `app/processors/duplicates.py:303–425` groups exact **pHash values** and searches Hamming neighbors among valid 16-hex still hashes. | “Identical” in this processor describes a fingerprint. There is no SHA equality test in that path. O `app/utils.py:531,754–762` also has legacy hashing without that transpose. Check the producer and backfill before combining generations. |
| Search for neighbors | O `app/processors/duplicates.py:22–56` splits 64 bits into radius + 1 disjoint bands up to 64, unions candidates sharing a band, verifies XOR popcount in batches of 8,192 and handles radius 64 or more separately. | The pigeonhole argument guarantees recall **in that Hamming space**. Whether Hamming distance captures the intended relation remains open. Common bands can approach all pairs. Exact keys collapse before image indexing. No vector database is needed for this particular operation. |
| Catalog video | O `app/phash.py:17–115` targets eight samples, falls back to sequential frames when none succeed, takes per-bit mean ≥ 0.5, or the first hash if stacking fails. `app/processors/duplicates.py:432–523` compares valid video hashes pairwise for positive radii. | Order and timing disappear. Reversing the same sample multiset leaves the majority hash unchanged. A short excerpt may miss every sample. No temporal localization or proof of common authorship. |
| Decisions and conflicts | O `app/models.py:883–905` and `app/processors/duplicates.py:59–89,261–290,555–600` keep group membership and forbidden pairs. Existing groups are checked for forbidden bridges. `app/api/duplicates.py:289–310` records all visible pairs on “mark not duplicate”. | A rejected group may contain one genuine pair. The recorded exclusion is stronger than “this set is impure”. The processor can also perform configured destructive actions. O `app/config/schema.py:757–759` defaults to KEEP. No action was run. |
| Curation only | O `app/services/curation.py:397–461` uses near distance ≤ 6, or burst distance ≤ 12 with two timestamps within three seconds. Pose-aware keeper selection is separate. O `tests/test_burst_dedupe.py:85–212` distinguishes modes and dry-run decisions. | Similar composition and time are reasonable diversity signals. Two frames can differ in focus, rights or visible people. These numbers are unrelated to the lab’s 144-bit radius. |
| Source, rendered bytes and pixels | O `app/curation_models.py:50–80`, `app/services/curation_media.py:193–209` record source SHA, encoded artifact SHA and digest of canonical width, height, RGB mode and pixel bytes. `app/services/frozen_exports.py:33–44` checks validation/test group, source SHA and normalized pixels against members. | Decoder, orientation and color policy matter. This is a holdout check, not library-wide file equality. Crops and lossy variants can cross a split unless grouped by lineage. |

Even within Omoide the default differs by entry. O `app/api/tasks.py:128–142` supplies 2 through `app/tasks/duplicates.py:38`. The processor constructor at `app/processors/duplicates.py:92–99` defaults to 4 if the caller omits a value. Neither is an empirically justified operating point here. See also O `tests/test_duplicate_resolution_receipts.py:56–143` for partial and unknown outcomes after mutations, and `tests/test_round6_safety_background.py:240–259` for forbidden bridges.

## Small independent probes

**Observed**, no images of people, no application processes, no production changes. Ran the Omoide virtual environment’s Python in isolated mode with ImageHash 4.3.2, Pillow 12.2.0 and NumPy 2.4.6. Parsed `app/processors/duplicates.py` with Python `ast` and executed only the definitions of `image_hash_pairs` and `UnionFind` with NumPy available. This isolates pure behavior from the database, settings and mutation paths.

1. Replayed `tests/test_pipeline_bugs.py:54–63` with seed 9, 500 unsigned 64-bit values and 40 planted four-bit changes. A brute-force check of all 124,750 unordered pairs returned 0, 0, 40, 40 matches at radii 0, 1, 4, 8 respectively. The banded search had zero symmetric differences at each radius. This verifies one controlled input. The balanced negatives and sparse planted positives are artificial.
2. Used three labels A, B, C. Offer AB then BC, and repeat in reverse order. Both orders joined ABC without exclusions. With AC forbidden the first order kept AB and C, the reverse kept A and BC. The implementation protects a negative pair but does **not** uniquely determine the best partition. A deterministic sort would give repeatability without demonstrating correctness.
3. Three solid 192 × 128 RGB images (`#004466`, `#aa9988`, white) all hashed to `8000000000000000` with `imagehash.phash`. The lab’s separate flat-field dHash counterexample in D `06-verification.md` is reported prior evidence. These are two different algorithms.

**Reproduction for the transformation check.** Create a 192 × 128 RGB canvas `#ebe7dd` with Pillow. Draw a filled rectangle (16,11,71,92) in `#263150`, a filled ellipse (90,34,164,108) in `#9f2715` and then a black line (8,116)–(170,5) of width 4. Save the reference as PNG with a text field `Source=A`. Save each variant from the original drawing independently, PNG unless stated otherwise. Reopen and compare file SHA-256, SHA-256 of decoded RGB bytes, and ImageHash’s default pHash distance to the reference. The synthetic RGB check here omits the shape header used by Omoide’s frozen export.

| Variant | Same bytes | Same decoded RGB digest | pHash distance |
| --- | --- | --- | ---: |
| Change text to `Source=B` | No | Yes | 0 |
| JPEG quality 80 | No | No | 0 |
| Resize to 96 × 64, Lanczos | No | No | 0 |
| Pillow crop (20,8,172,120) | No | No | 14 |
| White patch (0,104,191,127) | No | No | 4 |
| Horizontal flip | No | No | 30 |

A small edit can pass one existing radius and fail another. A geometric transform of a known common source can look less similar than two unrelated flat fields. These are counterexamples, **not** performance estimates or a threshold search.

## Which question needs which label?

| Pair or set | Positive reference | Common damaging mistake | Evidence to retain when joining or splitting |
| --- | --- | --- | --- |
| Repeated URL or post snapshot | Same provider-scoped ID, revision and capture context if available | Treating a reused address or an edit as an independent witness | Raw source key within permitted retention, observation time, edit and availability state. A canonical locator is an index hint. |
| Post seen on multiple lists | Native post with multiple witnessed memberships | Reassigning authorship to the last listing | Listing and author roles, run and observed account, even when content collapses. |
| Two publishers sharing a file | Verified bytes with independent publication records | Collapsing credits, access grants or identity | Member, occurrence, acquisition, grant and caption per source. |
| Crop, watermark, transcode, excerpt | Known derivative parent, transform or time interval | Copying a positive appearance to a crop that removed the subject | Parent–child direction, alignment evidence and transformation uncertainty. Distinguish a common source from pixel identity. |
| Same moment, different exposure | Independent exposures in a documented session | Treating visual proximity as the same work or deleting a useful alternate | Session context and distinct works. Grouping for evaluation leakage can be broader than display deduplication. |

**What remains unknown.** No measured error rates on VidBee-like media, no authorization inference and no validated clip alignment. Compare exact checks, cheap candidate search and local geometric or temporal verification on the same fictional transform families. Include visually repetitive walls, bursts, title cards and unrelated same-layout controls. Track candidate recall, pair precision, cluster impurity, worst erroneous join, review volume and stability under replay order. A missed alternate costs review time. A false merge can transfer a judgment or erase a source. Insufficient evidence warrants a reversible candidate relation or abstention.

## Curation and carried judgments

Pass 3 corrected an omission in the initial comparison. V has a **third** local perceptual comparison distinct from the lab’s dHash and Omoide’s pHash. On 2026-12-16 the lead verified V `apps/desktop/src/main/lib/legacy/PartyRendition.driver.ts:160–190` and `PartyCuration.driver.ts:205–221,258–308`. A rendered 9 × 8 grid yields 64 horizontal brightness comparisons. Equal rendered SHA suffices. Otherwise the implementation accepts light difference at most 28 and Hamming distance at most 6. The curation group also connects related renderings, normalized session strings and post keys to keep evaluation examples apart from training selections. These values describe a particular implementation. There is no cross-library common radius.

V/P `PartyCuration.ts:96–126` combines observation and member origins without including site in that projected key or filtering by observation state. The account field can refer to a resolved account or an author actor. Grouping by the printable post string can join unrelated posts on different services. Compare V/T `PartyCuration.spec.mjs:281–310,412–426` for the intended leakage protection. Such overgrouping can be conservative for a holdout and incorrect for counting works.

S `src/client/Review.atoms.ts:294–316,390–406` applies a group verdict sequentially to unjudged items. The client tracks carried decisions. S/C `rpcs/DepictionJudge/DepictionJudge.handler.ts:33–34` records a human producer, while `depiction.layer.ts:158–176` upserts or removes the individual judgment. The checked path gives no durable copied-from label. A partially applied group is possible. Do not count these rows as independent assessors or use them to validate the grouping that produced them.

## Counting experiment with invented placements

For this test, all rows are relevant, permitted for this review and in one window. A member means a particular publisher’s post and slot in the supplied manifest. A work means an independently documented original exposure in that manifest. These labels apply only to the example. They settle neither copyright nor the general identity of a work.

| Fictional source | Supplied (post, slot, exposure) | Distinct publication members | Distinct underlying works |
| --- | --- | ---: | ---: |
| Desk | (D1,1,A), (D2,1,A), (D3,1,A) | 3 | 1 |
| Archive | (R1,1,B), (R1,2,C) | 2 | 2 |

Take the cardinality of the set of publisher/post/slot tuples, then of supplied exposure IDs. Repeating a receipt for D1 changes neither number. The desk leads by one member, the archive by one work. [Benjamin chose both counts](../decisions/2026-12-16-review-counts.md). If the lineage of D3 becomes unknown, the desk still has three members, **one established work plus one unresolved relation**. Under the stipulated closed example it could cover one or two works. Do not count D3 as definitely new or force it into A. If review permission for D2 lapses, recompute eligibility per placement first. D1 can still support A. No automatic transfer of permitted use across copies follows.

If a single post changes slots and lacks reliable media IDs, even member continuity is uncertain. S/C `post.layer.ts:102–125,358–430` matches known media then can fall back to ordinal when one ID is missing, keeping an old tail on shorter rereads. See S `test/post.layer.test.ts:147–210`. A deliberately reordered partial carousel can expose a stale attachment. Keep the two snapshots and test against their fictional manifests. See [11](11-source-review-boundaries.md) for measured differences between receipts, members, observations and displayed results.

## One publication can contain several originals

The exposure column above is a special case. [Benjamin's composite ruling](../decisions/2026-12-16-composite-works.md) extends it without changing either unit. A publication member is counted once if it qualifies. For its work count, take the union of distinct originals for which that **permitted placement** supports both a contribution and explicit Party relevance. Repeated segments from one recording count once. An unattributed contribution can stay unresolved even when the publication qualifies. This is an evaluation convention. It confers no permission to isolate, reuse or download a component.

| Fictional test, all review rights current | Members | Established relevant originals | What stays open |
| --- | ---: | --- | --- |
| One reel contains A at 0–4 s, B at 4–8 s and A again at 8–12 s. The supplied cue sheet names the Press at 2 s only. | 1 | 1, A | B’s relevance. The second A segment inherits no visual label. |
| Same reel, an independently supported caption also locates the Press in B. | 1 | 2, A and B | Depiction and actual authority to extract either recording. |
| Another qualifying placement of the A excerpt appears in the same source window. | 2 | 2, A and B | Who commissioned the montage. |
| The reel’s review grant ends. Only that separate A placement remains permitted. | 1 | 1, A | No surviving eligible support for B in this source. Its historical contribution need not have been false. |

A post saying only “festival roundup” has no such member evidence. A caption explicitly about the Press on a single collage can qualify the collage while leaving **zero established originals** if it specifies no relevant region and there is no other basis. Record unknown contributions separately. The number of members is neither a general upper nor a lower bound on the number of relevant works. A work shared by two sources may count for each source separately. An overall diversity count would need the union across both.

## What the copy benchmarks actually test

Pass 4’s copy and scene researchers proposed the following challenges. The lead checked the cited originals on 2026-12-16. All published performance below belongs to the cited experiments. No media, feature bank or checkpoint from those benchmarks was obtained.

| Target | Primary evidence | Consequence for a controlled evaluation |
| --- | --- | --- |
| Same source image versus a second camera exposure | [DISC21 §§3–4](https://arxiv.org/abs/2106.09672v4) separates the 2D source from the depicted instance. A secondary overlay image can be deliberately outside the references. [ISC results §3.1 and Figs. 2–3](https://arxiv.org/abs/2202.04007v1) report false matches across different viewpoints. Their per-query mAP discards 40,000 distractors out of 50,000 queries. | Score no-match errors as well as rank. A correct positive on the one indexed original cannot establish that all collage donors were found. Include different exposures with the same set, prop and camera position. |
| Direction and multiple parents | [NDEC Fig. 2](https://arxiv.org/abs/2205.12358v3) illustrates the asymmetric crop question. A symmetric distance has the same value in both directions. [Zhang et al., Fig. 1, Fig. 8 and Table VII](https://arxiv.org/abs/2408.14170v1) consider donor graphs and ablate direction prediction. Their augmented variant reports direction accuracy of 0.612, 0.646 and 0.552 on NC2017, MFC18 and Reddit respectively. | Even finding the right neighbors can leave direction unknown. Ask for independently supplied edit records or spatial and temporal containment evidence. Evaluate missing parents separately from wrong direction. |
| Partial reuse versus same occasion | [VCSL §3.1](https://arxiv.org/abs/2203.02654v2) explicitly checks errors from propagating matches through seed videos. [FIVR §§III–IV and Table II](https://arxiv.org/abs/1809.04094v2) separates duplicate material, complementary viewpoints and same incident without required time overlap. Its query selection and bounded annotation search limit negative evidence. | B and C can copy disjoint intervals of A and share nothing with each other. They could also share material absent from A. Score overlap in **both** recordings. A second camera can support an event while supplying a different work. |
| Compilation and unmatched queries | [VSC22 challenge paper, Table 2, §§3.2–3.3, 6.2](https://arxiv.org/abs/2306.09489v1) describes multiple segments from the same or different references, 500 challenging negative pairs per split, and 6,175 unmatched queries out of 8,015 test queries. Removing distractors changed the order of finalists in the detection track. | Report false returns per unmatched query. Compare global pair ranking with a per-query view, specifying treatment of empty reference sets. A detection is weaker than localization. Match edit rates among positives and controls so edit detection alone does not separate classes. |
| Short excerpts | [Yanagi et al. §4.3, Tables 4–6](https://arxiv.org/abs/2403.18158v1) reconstruct short queries. In Table 5, TN macro segment F1 falls from 86.18 to 59.69 for 10-second queries. With a ground-truth-modified matrix, its 10-second recall is 1.42 and precision 98.76 on the same percentage scale. | The paper modifies particular matrix entries. It does **not** give the algorithm perfect segment boundaries. Include introductions, blank frames, short repeated transitions and asymmetric lengths. Finding a related video may still leave the relevant segment unknown. |

**Two proposed remedies face counterevidence.** [SSCD §6](https://arxiv.org/abs/2202.10261v2) discusses insensitivity to text, collages and scene lookalikes. In the [VSC descriptor baseline, §5.4, Figs. 8–9](https://arxiv.org/abs/2306.09489v1), empty frames caused spurious matches. SSCD with unit length normalization scored 0.010 micro-average precision, without it 0.464, and with score normalization against a training reference distribution 0.605. [Psomas et al., preprint, Appendix B, Table Q](https://arxiv.org/abs/2610.09863v1) found no improvement in global AP with distractors for the tested ILIAS backbones and losses. Different tasks and reference sets can explain both results. Fit any background statistics outside the evaluation families. Test blank and commonplace frames explicitly.

[Kazempourradi et al., preprint, §5.2 and Table 15](https://arxiv.org/abs/2610.04151v1) add SIFT and RANSAC to the best retrieved candidate on product images. At a matched calibration limit on false associations the DINOv2-S variant detected 0.609 of transformed queries versus 0.612 without the second stage. With a fixed 12-inlier check it did remove 76 of 180 held-out false bindings at a cost in detection. The broad claim that geometry never helps is unwarranted. A repeated planar design is a reason to test it against a different exposure and [the same wall at another event](09-scene-text-and-events.md).

**Access limits.** The [ISC repository](https://github.com/facebookresearch/isc2021) names CC BY-NC 4.0 and an exception. Its [dataset page](https://sites.google.com/view/isc2021/dataset) separately points to [terms that returned 404](https://www.drivendata.org/competitions/79/competition-image-similarity-1-dev/page/381/). The [SSCD code README](https://github.com/facebookresearch/sscd-copy-detection) says MIT for the code and names unavailable training assets. No separate checkpoint grant was established here. Calling the weights categorically unlicensed would exceed this evidence. [VSC code](https://github.com/facebookresearch/vsc2022) and its [dataset manifest description](https://github.com/facebookresearch/vsc2022/blob/main/docs/dataset.md) answer different questions. [VCSL’s authors](https://github.com/alipay/VCSL) report roughly 8% of the original URLs already unavailable by January 2022. [FIVR](https://github.com/MKLab-ITI/FIVR-200K) likewise distinguishes annotations and obtaining videos. None of these project licenses by itself proves permission for this review. Synthetic panels and generated clips with known edit histories could test these logical distinctions without importing benchmark media.

**Next discriminating test.** Compare a file hash, a pixel hash, and perceptual search with and without alignment on known edits, disjoint crops and unmatched controls. Hold the number shown to a reviewer fixed. A method that retrieves more true edits only by calling adjacent independent exposures copies could *reduce* the measured work count. Check missed parents, wrong parents, unsupported positive transfers and review time together.
