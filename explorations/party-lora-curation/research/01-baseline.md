---
type: Research
title: Baseline of party evidence and a safe curation attachment
description: What the parties store records about publishers, tags, verdicts, verification, kinds, versions and graph reach, and how a single-character LoRA curation pass can read it without changing it.
tags: [parties, evidence, social-graph, lora, curation, baseline]
---

# Baseline of party evidence and a safe curation attachment

> **[Review outcome](09-review.md)** — BL-5 overstates migration coupling. The trigger list and graph view are explicit. A separate store is a design recommendation. Snapshot and recheck the verdict version.

This report covers the working tree on 2026-12-16 (branch `main`, uncommitted party files
included). Paths are relative to the VidBee repository unless they start with
`refs/`, which means `~/YeeBois/references/dataset-curation-inspiration/`. `P/` means
`apps/desktop/src/main/lib/parties/` and `M` means `apps/desktop/src/shared/Parties.model.ts`.
In the tables, **Code** marks existing behaviour and **Proposal** marks a recommendation from this report.

## Claims for adversarial review

| ID | Claim | Evidence |
| --- | --- | --- |
| **BL-1** | `verified` means the bytes have a SHA-256. It does not mean the identity was checked. | `P/PartySchema.ts:516` and `:550` (`i.sha IS NOT NULL`); `P/PartyEvidence.ts:476-501` (`publish` sets `sha`); `M:549` |
| **BL-2** | `appearance.verdict='appears'` is the only identity judgment in the store, and only the operator sets it. Ownership, tags and the publisher can each put a file in a party's gallery with no verdict. | `P/PartySchema.ts:82-85`, `:538-546`; `P/PartyMedia.ts:134-170`; `apps/desktop/test/parties/PartySocial.spec.mjs:195`, `:211-213`; `P/PartyGraph.ts:347-350` |
| **BL-3** | A non-superseded post or listing tag can support every member for a resolved, unambiguous account. The publisher projection applies only to members with a Tagged source and a resolved, unambiguous publisher. None of them says that the person is visible in a given file. | `P/PartySocial.ts:51-59` (line 55: `t.member_id IS NULL` matches every member); `P/PartySchema.ts:469-478`; test `PartySocial.spec.mjs:183-195` |
| **BL-4** | Nothing expands the graph automatically. Collection runs only on an account the party already owns. Follower, following and comment actors are never bound to accounts. The view's only recursion follows `canonical` aliases. | `P/PartyCollections.ts:81-92`; `P/PartySocial.ts:381`, `:401` (`bind=false`); `P/PartyGraph.ts:232-236` |
| **BL-5** | Any new table in `parties.db` needs migration 7. After it, older builds refuse the store as `newer`, and the table also touches the dirty triggers and the graph export. A separate store avoids all three. | `P/PartySchema.ts:4`, `:16`; `P/PartyStore.ts:157-158`; `apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts:100-101`; `P/PartySchema.ts:145-158`; `apps/desktop/src/main/lib/legacy/PartyExport.driver.ts:39` |

## What each file records (Code)

### `PartySchema.ts`: the store

- **Party kind** is `person`, `organization` or `collective`, as chosen by the operator (`:39`, `M:58`).
  Only `person` makes sense as a LoRA subject. Nothing enforces that.
- **Accounts** alias through `canonical` (`:44-45`). A claim joins one account to one party (`:49-51`).
- **Content** has an `id` primary key and a nullable unique `sha` and has a `kind` of image, video or audio (`:59-62`). The kind
  comes from the file extension, and any unknown extension counts as `video` (`P/PartyEvidence.ts:132-137`).
- **Observation** links a file to an account in one of four states: `supported`, `uncertain`,
  `dismissed` or `attached` (`:71-77`). The reasons include `structured-tag-file`,
  `structured-tag-post` (`P/PartySocial.ts:53`) and `collection-publisher` (`:472`).
- **Per-party review** uses three tables:
  - `appearance(verdict: appears|absent)` (`:82-85`). `unjudged` means no row (`:550`, `M:33`).
  - `exclusion` (`:92-95`).
  - `reference` with at most one cover (`:97-101`).
  All three cascade when the content is deleted (`:83`, `:93`, `:98`).
- **Tag scope** is one of `file`, `post`, `listing` or `coauthor`, and only `file` carries a member (`:399-400`).
- **The publisher** is stored as `social_post.author_id` (`:379`). `projectPublisher` gives every
  member acquired through **Tagged** to the publisher's account and skips ambiguous handles (`:469-478`).
- **Gallery membership** comes from owned evidence, an `appears` verdict or an exclusion (`:538-546`).
  `account_item` and `gallery` cache verdict, kind, verified and excluded (`:125-142`).

### `PartyEvidence.ts`: ingest and verification

- An account without an owner is routed to `discovery`. A claim is never inferred (`:293-316`).
- An ambiguous or uncertain source is written as `uncertain` (`:375`).
- The `replace` function handles an edit. It carries acquisition evidence over to the new
  occurrence but **never a judgment or a cover** (`:405`, `:430-436`).
- Hashing (`publish`) bumps `content.version`. If the hash matches existing bytes, the two items merge (`:490-497`).

### `PartySocial.ts`: tags, publisher and follows

- **Precedence.** When the same actor has a file tag, post and listing tags are marked superseded (`:42-47`).
  The graph export recomputes this (`P/PartyGraph.ts:318-322`).
- **Projection.** Coauthor tags are never projected (`:57`).
- **Ownership.** A tag can create an unclaimed account, but it never assigns an owner. It also
  never merges a second native ID into a reused handle (`:123-147`).
- **Follows and comments** create actors only, with no binding (`:381`, `:401`).

### `PartyGraph.ts`: the JSON-LD export

- The export is built from a SQL view, `party_graph`.
- **Live filter.** Ignored, quarantined and unavailable content is excluded from the view (`:147-153`).
- **Attribution.** Every review node (appearance, reference, exclusion, correction, assertion) is
  attributed to a single agent, `_:operator` (`:5`, `:347-384`). No node type exists for a machine agent.
- **Tool versions.** Runs export their tool and `toolVersion` (`:291`). That is the only versioning
  of a tool in the graph.

### `PartyLibrary.ts` and `PartyMedia.ts`: review surface

- **Search.** Gallery search matches captions, hashtags, comments and non-superseded tags (`PartyLibrary.ts:147-157`).
  It is text discovery, not evidence of who appears.
- **Judging.** `judge` needs hashed bytes and rejects audio (`PartyMedia.ts:129-139`).
  - It uses optimistic `answer_version` checks (`:149-150`, `:161-166`).
  - It writes the verdict for `targetId`, which can be a different party from the gallery being
    browsed (`M:1194`, `PartyMedia.ts:143-147`). The test `apps/desktop/test/parties/PartyStore.spec.mjs:1098-1106`
    shows one item judged for two parties.
- **References** must be images (`PartyMedia.ts:176`).
- A tile shows at most three sources (`PartyLibrary.ts:28-31`, `M:543-556`).

## Gaps that matter for single-character LoRA work

1. **No regions or time ranges.** A verdict covers a whole image or a whole video. There is no
   bounding box, face index, "sole subject" flag or clip interval (`P/PartySchema.ts:82-85`).
2. **No machine evidence model.** Scores have no table, and the graph has no agent other than the
   operator (`P/PartyGraph.ts:5`).
3. **Verdicts do not follow edits.** An edited file gets a new content item with no verdict
   (`P/PartyEvidence.ts:405`). The scan refreshes tracked locations and checks queue task members
   (`P/PartyScan.ts:98-115,122-152`). This does not establish recursive folder ingestion.
   Isolate outputs so they cannot replace tracked bytes or be mistaken for acquisition receipts.
4. **Party kind is not enforced.** A `collective` party could be selected as a LoRA subject (`P/PartySchema.ts:39`).

## Shortlist (Proposal)

[Benjamin’s admission rule](../decisions/2026-12-16-candidate-pool.md) limits the first pass to verified tier A. Other tiers are graph review hints only.

| # | Idea | Rating | Why | TS and Effect v4 cost |
| --- | --- | --- | --- | --- |
| 1 | **Separate curation store** keyed by `(party_id, sha256)`. It reads `parties.db` read-only and never adds a migration. | **Adopt** | Avoids changing the store version. The fixed trigger list and graph view do not automatically include a new table (review BL-5). A digest links the same bytes across item merges (`P/PartyEvidence.ts:490-497`). | Medium. Schema first: `CurationEntry` as an `S.Struct` with `LiteralKit` tiers (PORT-GUIDE `:18-19`). Then a `CurationStore` `Context.Service` and its Layer. Collections use `HashMap`. |
| 2 | **Admission ladder** derived from existing rows. Tier A: `appears` and not excluded. Tier B: a non-superseded `structured-tag-file` on the party's account. Tier C (review only): the publisher, a post or listing tag, or ownership. `uncertain`, `dismissed`, `absent` and excluded never enter. | **Adopt** | BL-2 and BL-3: only tier A is an identity judgment. Tier B is per-file but still asserted by the platform. | Low. One read query and a pure classifier tested with `it.effect`. |
| 3 | **Machine scores as advisory annotations**, keyed by `(sha, metric_id, config_hash)` | **Adapt** | lookbook does this: it stores `config_hash` and `backend` with each annotation (`refs/lookbook/lookbook/store.py:56-66`). Its identity score is advisory only (`refs/lookbook/lookbook/scorers/identity.py:37-39`). Scores must **never** write `appearance` (`P/PartyGraph.ts:347-350`). | Medium. Scorers run in Python through a `*.driver.ts` (PORT-GUIDE `:163-167`). Results are decoded with `S.decodeUnknownEffect`. |
| 4 | **Single-subject gate.** Count faces, then compare each face with the party's `reference` images as the identity pool. | **Adapt** | lora-dataset-coach rejects zero or several faces (`refs/lora-dataset-coach/analyze_dataset.py:1160-1165`). lookbook's "max" pool aggregation matches several references (`identity.py:32-35`). Here a multi-face result should become "crop or mask needed", not a rejection. | Medium. Needs region output, which the store does not have (gap 1), so it lives in the curation store. |
| 5 | **Pose and yaw quotas** | **Adapt later** | lookbook picks per bin and fills any shortfall from other bins (`refs/lookbook/lookbook/selectors/quota.py:7-20`). Useful once there are enough files in tier A or B. | Low once scores exist. |
| 6 | **Trainer export contracts** | **Adapt** (images first) | Krea 2 trains on Raw and runs on Turbo (`refs/musubi-tuner/docs/krea2.md:7`). H3 Ref2VA allows at most 12 references, of which at most 9 images and 3 videos (`refs/musubi-tuner/docs/minimax_h3.md:91`). H3 clip lengths follow a 17n+5 frame grid (`refs/cull/pipeline_code/clip_rules.py:60-64`). Video needs clip intervals first (gap 1). | Medium. One export schema per trainer. |
| 7 | **Write curation results back into the graph or `appearance`** | **Skip** | It would show machine judgments as `_:operator` (BL-2) and change the `ExportGraph` output. | High · schema, attribution and migration |
| 8 | **Use caption, hashtag or comment text as identity evidence** | **Skip** | It is only text search (`P/PartyLibrary.ts:147-157`). Use it to find candidates, never to admit them. | Low · text rule, unreliable evidence |

## Failure modes for the proposals

- **Stale keys.** A file that is forgotten or added to `ignored` must drop out of the curation
  store. Before each run, check every key against the same live filter the graph uses
  (`P/PartyGraph.ts:147-153`), because no foreign key spans the two stores.
- **Unhashed items.** An item with `sha IS NULL` cannot be keyed. Either hash it with the existing
  `Verify` action first (`P/PartyMedia.ts:122-128`) or leave it out.
- **Carousel leakage.** If tier C is admitted without review, friends tagged on a carousel end up in
  the dataset (BL-3).
- **Derived files.** Writing crops into a folder VidBee downloads into may create new content (gap 3).
  Keep the outputs outside every download root.
