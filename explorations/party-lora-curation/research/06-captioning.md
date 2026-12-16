---
type: Research
title: Captioning for H3 and Krea 2 character LoRAs
description: Caption rules per trainer and model, VLM choice, caption error audit and the split between social map captions and training captions, from six reference repos plus the trainers they target.
---

# Captioning for H3 and Krea 2 character LoRAs

> **[Review outcome](09-review.md)** — AI Toolkit’s standalone H3 Image uses the caption directly. The musubi teacher and sound-field advice below applies to the video family. The checked QwenVL clone lacks the advertised H3 rules file.

Investigation 06 of eight. Read-only: no cloned software was run and no media were opened.
Every claim cites `repo/path:lines` at the commit pinned below. README figures count as the
author's claims, not as measurements.

## Sources and pins

Paths are relative to `~/YeeBois/references/dataset-curation-inspiration/`, except VidBee
paths, which are relative to this repository (`e7226a77`, working tree of 2026-12-16).

| Repo | Commit | Role here |
| --- | --- | --- |
| `qapyq` | `b37b04a` | Caption storage, templates, rules |
| `joycaption` | `8445b2e` | Captioning model and prompt options |
| `comfyui-qwenvl` | `1b67b44` | Qwen-VL prompts, H3 prompt plumbing |
| `a-thousand-words` | `e83ab12` | Batch captioner, video, post-processing |
| `dataset-curator` | `ce87405` | Person-LoRA caption pipeline and audit |
| `taggui-flow` | `41486ca` | Tag store, export filter, constrained decoding |
| `musubi-tuner` | `f8a1b03` | Trainer: H3 and Krea 2 caption handling |
| `ai-toolkit` | `012d09f` | Trainer: H3 video and H3 Image caption handling |
| `krea2-lora-training` | `b1a9342` | Community Krea 2 recipe |
| `lora-dataset-caption-suite` | `42e9e8d` | H3 video caption policy, Krea 2 profile |
| `cull` | `2aaed06` | Caption profiles with token limits |

The last five repos are outside the six named in the brief. They were read because the
caption rules per model live in the trainers, not in the captioning tools.

Labels used below:

- **TR**: trainer requirement. Trainer code enforces it, or trainer docs say "must".
- **TA**: trainer advice. Trainer docs recommend it and the code does not enforce it.
- **CA**: community or tool advice. A caption tool or recipe says it, and no trainer enforces it.

## Summary

1. VidBee has no training-caption concept today. Its only caption is the social post
   caption, stored once per post, not per file (see [section 1](#1-social-map-captions-versus-training-captions)).
   Training captions are `NET-NEW` and need their own store.
2. Caption length budgets come from the trainer and architecture, not from the model name.
   The same H3 caption is cut at 512 tokens in one trainer and never cut in another
   (claim **R06-C1**).
3. The H3 character recipes in musubi want a *plain* student caption (trigger, appearance
   left out). Musubi adds the official declaration blocks itself, with no check for an
   existing wrap (claim **R06-C2**).
4. Calling comfyui-qwenvl a source of "bundled H3 prompt rules" overstates the clone: the
   rules file is missing and nothing calls the loader (claim **R06-C3**).
5. The best error-audit pattern found is dataset-curator's. It extracts facts first, phrases
   them second, checks them with a local rule set, allows one repair and keeps a local
   fallback. It also cross-checks free captions against an audit.

## 1. Social map captions versus training captions

### What VidBee stores now (code)

- `social_post.caption` is `TEXT NOT NULL`, one row per `(site, post)`
  (`apps/desktop/src/main/lib/parties/PartySchema.ts:377-381`). Files link to the post
  through `social_member`, one row per occurrence and member (`PartySchema.ts:383-387`). A
  carousel of N files therefore shares one author caption.
- The upsert keeps the newest non-empty caption and keeps no history
  (`apps/desktop/src/main/lib/parties/PartySocial.ts:312-316`).
- The caption is author-written text plus hashtags parsed from it
  (`apps/desktop/resources/gallery-dl-extractors/party_metadata.py:94,162,171`). The graph
  export publishes it as `schema:caption` (`apps/desktop/src/main/lib/parties/PartyGraph.ts:71,297`).
  Library search matches on caption, hashtags, comments and `@handle` tags
  (`apps/desktop/src/main/lib/parties/PartyLibrary.ts:148-156`).
- No `lora`, `trigger_word` or training-caption symbol exists under `apps/desktop/src` or
  `packages` (rg, 2026-12-16; the only hits are unrelated i18n locale strings).

So the social caption is post-scoped, author-written and mutable. A training caption must be
scoped to a file, a crop and a frame window, and must describe what is visible.

### Separation patterns in the references (code)

- **Named slots in a sidecar file, `.txt` export only.** qapyq keeps `captions`, `prompts`,
  `tags`, `metrics` and `cascade` as separate dictionaries in one per-media JSON file
  (`qapyq/lib/captionfile.py:12-39`). The trainer `.txt` is a separate write mode
  (`qapyq/batch/batch_apply.py:41-44`), and the old value can be backed up to JSON
  first (`batch_apply.py:207`).
- **Derived captions as a template DAG.** qapyq's cascade lets one caption key be a template
  over others and detects cycles with three-state DFS (`qapyq/lib/cascade.py:11-31`).
- **Private tags dropped at export.** taggui-flow tags that start with `#` are curation-only.
  By default (`taggui-flow/taggui/utils/settings.py:34`) the export filters them out
  (`taggui-flow/taggui/dialogs/export_dialog.py:264-271,572,626`), and so does the `{tags}`
  prompt variable (`taggui-flow/taggui/auto_captioning/auto_captioning_model.py:22-27`).
- **Raw description kept beside the final caption.** dataset-curator writes the training
  `.txt` and a `.caption.json` holding the unchanged first description and the final caption
  (`dataset-curator/docs/CAPTION_PIPELINE.md:34`). The final writer may use the first
  description only for scene details and must ignore identity traits in it
  (`dataset-curator/app/caption_writer.py:77-79`).

### Proposal (not code)

Keep the social caption as evidence. Never copy it into a training caption. Add a separate
training-caption record keyed by (item, crop or frame window, target profile). Store the VLM
output, the fact list and the rendered caption as three separate slots, with the model, prompt
version and input hashes. Export writes only the rendered slot. Social text may *select*
files (for example "this post names the person"). Only the visible-fact slot may *describe*
them.

## 2. Caption rules per target

### Krea 2 (train Raw, generate with Turbo)

| Rule | Label | Evidence |
| --- | --- | --- |
| Train on the RAW DiT; Turbo is for inference and optional sampling | TR (doc) | `musubi-tuner/docs/krea2.md:7,34-35,117,134` |
| Caption tokens are cut at `max_length` 512 (`truncation=True`, no warning); the encoder prepends a fixed "Describe the image by detailing…" system prompt | TR (code) | `musubi-tuner/src/musubi_tuner/krea2/krea2_encoder.py:93,187-210` |
| Sample on Turbo during training (`--turbo_dit`); RAW samples without CFG look blurry, which is expected | TA | `musubi-tuner/docs/krea2.md:280-282` |
| Accept on Turbo, 8 steps, CFG 0; three-prompt check, including "same prompt without trigger stays near base" | CA | `krea2-lora-training/README.md:51,114-130` |
| Short fictional trigger, never a real name; keep fixed identity (face shape, hair, skin) out of captions; describe only what changes | CA | `krea2-lora-training/README.md:85-91,143` |
| Caption template `[trigger], single person, [framing], [angle], [expression], [hair], [clothing], [light], [background], [focus/texture]` | CA | `krea2-lora-training/README.md:88` |
| Character profile: varying factors only, 110 words max, positive statements only, trigger optional | CA | `lora-dataset-caption-suite/lora_dataset/profiles.json:4-47` |
| Opening `"{trigger}, a {photo type}"` for the Krea profile | CA | `dataset-curator/app/caption_grammar.py:272-286` |

Conflict: dataset-curator offers both `krea2` (Raw) and `krea2_turbo` as *training* targets
(`dataset-curator/app/training_targets.py:28-29`). The musubi docs say to train on Raw.

### MiniMax H3 Image

**Separate checkpoint paths.** For AI Toolkit’s dedicated H3 Image use the reviewed caption verbatim, with no audio field or teacher declarations (`ai-toolkit/extensions_built_in/diffusion_models/minimax_h3/minimax_h3_image.py:13-20,76-81,185-190,218-223`). The musubi rows below describe stills on the H3 **video** base, including its subject-reference teacher. Those instructions do not carry over to the standalone image checkpoint. See [trainer contracts](08-export.md).

| Rule | Label | Evidence |
| --- | --- | --- |
| Character identity with text-only inference: image JSONL with `references`, subject-reference teacher | TR (doc) | `musubi-tuner/docs/minimax_h3.md:147` |
| Student `caption` is plain: trigger word, appearance left out; references must be *other* pictures of the subject | TR (doc) | `musubi-tuner/docs/minimax_h3.md:315` |
| Teacher caption is wrapped automatically in `subject_definitions` / `summary` / `retention_analysis` / `detailed_description`, *unconditionally* unless `teacher_caption` is given | TR (code) | `musubi-tuner/src/musubi_tuner/minimax_h3/text_encoder.py:642-665`; `minimax_h3_cache_text_encoder_outputs.py:183-186` |
| State the absence of sound in still-image captions (a `sound:`-style field), because image items carry silent audio rows | TA | `musubi-tuner/docs/minimax_h3.md:277`; `musubi-tuner/docs/minimax_h3_1f.md:115` |
| One-frame FL2VA training: captions **must** follow the official alignment-line format | TR (doc) | `musubi-tuner/docs/minimax_h3_1f.md:191` |
| Reference-conditioned one-frame: follow the official full-reference format | TA | `musubi-tuner/docs/minimax_h3_1f.md:248` |
| ai-toolkit H3 Image: prompt used verbatim, references labelled `Picture i: `, caption cap 4096 tokens | TR (code) | `ai-toolkit/extensions_built_in/diffusion_models/minimax_h3/minimax_h3_image.py:15-17,77,91` |
| ai-toolkit P-H3 Image edit: prepends `"Edit <Picture 1>. "` unless the caption already names a picture or starts with `subject_definitions:` | TR (code) | `ai-toolkit/.../minimax_h3/p_h3_image.py:89-91,128-131` |

### MiniMax H3 video (T2VA, I2V as FL2VA first frame, ref2va)

| Rule | Label | Evidence |
| --- | --- | --- |
| Character video: "appearance kept out of captions", trained through endpoint or reference teacher matching; trigger word is the alternative | TR (doc) | `musubi-tuner/docs/minimax_h3.md:143` |
| Caption is the same-stem `.txt` beside the clip | TR (doc) | `musubi-tuner/docs/minimax_h3.md:221-226` |
| Ref teacher: the caption gets a fixed `fully_preserved` / `fully_copy` header | TR (code) | `musubi-tuner/src/musubi_tuner/minimax_h3/text_encoder.py:669-690`; `minimax_h3_advanced.md:133,164` |
| I2V/L2V: use the matching official instruction line; plain captions weaken time reading | TA | `musubi-tuner/docs/minimax_h3.md:602`; `minimax_h3_1f.md:72` |
| Musubi: no caption cap, only a hard error above 32768 text rows (vision rows included) | TR (code) | `musubi-tuner/src/musubi_tuner/minimax_h3/text_encoder.py:42,239-257` |
| ai-toolkit H3 video: caption tail cut to 512 tokens by default; no warning; comment says the released stack has no limit | TR (code) | `ai-toolkit/.../minimax_h3/minimax_h3.py:222-226,936-944`; `src/text_encoder.py:92-113` |
| Video policy: one paragraph, chronological motion, camera vs subject motion, no hedging, dialogue only from transcript, trigger first | CA | `lora-dataset-caption-suite/lora_dataset/captioning.py:33-61,73-77` |
| That profile has `"research_basis": []` | — | `lora-dataset-caption-suite/lora_dataset/profiles.json:161` |
| cull `minimax_h3`: video and video_ref, 512-token limit, default `truncate`, `confirmed_in` unset | CA | `cull/pipeline_code/caption_profiles.py:75-87,142` |

Conflict: the caption suite's single-paragraph policy (`captioning.py:39`) and cull's
512-token truncation (`caption_profiles.py:142`) contradict musubi on FL2VA and ref formats
and on length. Prefer the trainer code.

## 3. VLM choice

- JoyCaption Beta One is built for diffusion captions. It has a "refer to them as `{name}`"
  option and a "do not include unchangeable traits (ethnicity, gender)" option
  (`joycaption/README.md:196-197`). The README also says it is "not a general instruction
  follower", that it confuses left and right and struggles with several subjects
  (`joycaption/README.md:227,258`), and that it needs about 17 GB VRAM in bf16 (`README.md:40`). Its
  last commit is 2026-02-24 (SOURCES.md).
- JoyCaption batch defaults to sampling at temperature 0.6 (`joycaption/scripts/batch-caption.py:38-39`)
  and picks a prompt at random by weight for each image (`batch-caption.py:190-191`). Greedy decoding switches off token sampling (`:114`). Pin a single prompt as well, because the random template choice at `:191` is independent.
- comfyui-qwenvl's "Detailed Description" preset asks for age group and gender expression
  (`comfyui-qwenvl/system_prompts.json:16`). Character LoRA recipes say to leave identity out
  of the caption (`krea2-lora-training/README.md:91`).
- a-thousand-words wraps 19 models. Its Qwen3-VL video path samples at 4 fps by default
  (`a-thousand-words/src/wrappers/qwen3_vl.py:82`). One token-budget line carries the comment
  "User included *2 for temporal?" (`qwen3_vl.py:101`).
- dataset-curator compared five captioners on **12 images** (`dataset-curator/docs/LOCAL_CAPTION_COMPARISON.md:5-17`).
  Qwen3-VL 4B hit its 512-token cap on four answers, JoyCaption invented a chain, and GPT-6
  Luna was the "most sensible economical" choice. These are the author's claims on a tiny
  sample. The repo also contradicts itself: Florence and JoyCaption are "removed"
  (`CAPTION_PIPELINE.md:3`; `LOCAL_CAPTION_COMPARISON.md:3`) yet "remain candidates"
  (`LOCAL_CAPTION_COMPARISON.md:41`).
- dataset-curator's own research note says prompt guides are not evidence for LoRA caption
  rules, and that training recommendations take priority (`dataset-curator/docs/CAPTION_RESEARCH_PERSON_LORA.md:9`).

Proposal (not code): treat the VLM as a replaceable fact extractor behind one service
contract. Pick it with a frozen, hand-labelled sample of party media (pose, clothing,
accessories, occlusion, hallucination, truncation). Do not pick it from README tables.
A hosted VLM would require a separate decision about sending media off the machine. This study used no media.

## 4. Caption error audit

Patterns found, strongest first:

1. **Facts first, phrasing second** (dataset-curator). Rules and the confirmed profile build a
   fixed fact list. The writer only phrases those facts and never decides content
   (`dataset-curator/app/caption_writer.py:1-7`; `dataset-curator/docs/CAPTION_PIPELINE.md:21`).
2. **Local rule check** (`caption_writer.py:90-120`). It checks the exact opening, required
   phrases, omitted classes (piercings, makeup, skin tone, build), meta wording ("this
   image"), markdown or line breaks, label prefixes, and a length of 12 to 200 words.
3. **One repair, then a deterministic fallback.** On a rule violation it makes one rewrite
   request that lists the violations, then falls back to a locally composed caption
   (`dataset-curator/app/dataset_curator_v2.py:12399-12425`). The cache key covers prompt
   version, image, facts, reference hash and models (`caption_writer.py:123-131`).
4. **Claim cross-check.** It extracts narrow, un-negated positive claims (hair, eyes,
   glasses, piercings, tattoos) from the free caption and sorts each into agreement,
   conflict or unverified against the image audit. It skips images with more than one
   face (`dataset-curator/app/caption_profile_evidence.py:1-5,74-126`). A claim never becomes
   a fact.
5. **Repetition loops.** a-thousand-words removes trailing repeated tokens, and does so by
   default (`a-thousand-words/src/features/core/strip_loop.py:22-31,39-80`). It repairs
   silently. It does not flag.
6. **Constrained decoding.** taggui-flow has `bad_words` and `forced_words`, plus a
   `caption_start` prefix (`taggui-flow/taggui/auto_captioning/auto_captioning_model.py:63-75,205-209,236-260`).
7. **Rule-driven flags without rewriting.** qapyq's "sidechain" conditionals evaluate the
   original text but write a separate output (`qapyq/caption/caption_conditionals.py:93,117`;
   `caption/caption_filter.py:362-366`).

Video-specific errors that no reference audits: dialogue invented from lip movement (the
caption suite only *prompts* against it, `captioning.py:47`), confusion of camera motion
with subject motion, and a caption that covers frames outside the trimmed window.

## 5. Shortlist

Cost is for VidBee's TypeScript and Effect v4 stack: design the schema first, then the
`Context.Service` contract, then the Layer. **S** means under a day, **M** means a few days,
**L** means a week or more.

| Idea | Verdict | Reason | Cost |
| --- | --- | --- | --- |
| Separate training-caption store; social caption is evidence only | **Adopt** | Social captions are per post and mutable (§1) | M: new tables and Schema classes, a `TrainingCaptions` service, migration |
| Facts → render → rule check → one repair → local fallback | **Adopt** | Only pattern that makes content a data decision (§4.1–3) | M: fact Schema, pure render functions, a rule checker that returns typed errors, VLM behind a service |
| Target profile registry with trainer, arch, token budget, wrapper, opening, `confirmed_in` | **Adopt** | Budgets and wrappers differ by trainer (R06-C1, R06-C2); cull already records `confirmed_in` (`caption_profiles.py:86`) | S: `LiteralKit` target ids and a Schema-decoded registry |
| Token-count check that *refuses* instead of truncating | **Adopt** | Krea 2 and ai-toolkit H3 truncate silently | M: needs the Qwen tokenizer from TS, or a Python sidecar call |
| Claim cross-check, free caption vs audit (agree, conflict, unverified) | **Adapt** | Good shape; VidBee's audit facts will differ from dataset-curator's | M |
| qapyq named slots + cascade DAG | **Adapt** | Named slots fit; a generic template DAG is more than one render function needs | S for slots, skip the DAG |
| taggui `#private` export filter | **Adapt** | Same intent, but VidBee should use typed fields, not a string-prefix convention | S |
| Loop stripping | **Adapt** | Detect and flag; never repair silently | S |
| H3 `sound:` silent field for image rows | **Adapt** | Trainer advice, not enforced; make it a profile flag | S |
| Writing H3 `subject_definitions` blocks into musubi student captions | **Skip** | Musubi wraps them itself (R06-C2) | Low · template |
| comfyui-qwenvl H3 rules as a caption source | **Skip** | File missing; wrong layer (R06-C3) | Unknown until the missing rules are available |
| JoyCaption sampling plus random prompt per image | **Skip** for audit runs | Not reproducible; use greedy decoding if JoyCaption is chosen | Medium · decoding controls and audit |
| Krea 2 Turbo as a training target | **Skip** | Contradicts trainer docs (`krea2.md:7`) | Medium · separate training recipe |

## 6. Traps

- **Identity leaking into prompts.** taggui-flow's `{tags}`, `{name}` and `{directory}`
  variables inject the existing tags, file stem and folder name into the VLM prompt
  (`auto_captioning_model.py:22-33`). In VidBee, folder names and social tags carry handles.
  Only `#` tags are filtered out.
- **Identity in preset prompts.** Generic "detailed" presets ask for age and gender
  (`comfyui-qwenvl/system_prompts.json:16`). Character recipes want identity carried by the
  trigger.
- **Silent truncation.** Krea 2 (`krea2_encoder.py:203-210`) and ai-toolkit H3
  (`src/text_encoder.py:110-113`) cut captions without logging.
- **Double wrapping.** Musubi wraps teacher captions unconditionally
  (`minimax_h3_cache_text_encoder_outputs.py:186`).
- **Profile inventory is not per-image truth.** Name an accessory only when it is visible in
  that image, and never turn "not visible" into "absent"
  (`dataset-curator/docs/CAPTION_RESEARCH_PERSON_LORA.md:33-34`).
- **Captions cannot decouple what the data never varies.** If every image shows the same
  piercing, no caption fixes that (`CAPTION_RESEARCH_PERSON_LORA.md:35`). This is a selection
  problem, not a caption problem.
- **Social captions describe intent, not pixels.** One caption is shared across a carousel
  (`PartySchema.ts:377-387`).

## 7. Gaps

- The official MiniMax H3 prompt-writing guide is not in any clone. Musubi refers to it
  (`minimax_h3_1f.md:72,191,248`) and ships only the wrappers it needs. The alignment-line
  text for I2VA, L2VA and FL2VA is unverified here.
- The H3 field names in comfyui-qwenvl (`integrated_multimodal_description`,
  `overall_soundscape`, `non_diegetic_music`, `comfyui-qwenvl/py/AILab_Utils.py:352-399`)
  differ from musubi's (`summary`, `retention_analysis`, `detailed_description`). Which one
  is the official *inference* format is unresolved.
- "R2V" as distinct from Ref2VA has no source in these repos. Every trainer names only
  T2VA, FL2VA (with I2VA and L2VA as variants) and Ref2VA (`musubi-tuner/docs/minimax_h3.md:139-150`).
- No caption-versus-LoRA-outcome measurement exists in any reference. dataset-curator says
  so explicitly (`CAPTION_RESEARCH_PERSON_LORA.md:56`).
- No reference audits video captions against a transcript or against the frame window.

## Claims for adversarial review

- **R06-C1.** The H3 caption length budget belongs to the trainer and architecture. ai-toolkit
  H3 video cuts captions at 512 tokens by default, without warning (`ai-toolkit/.../minimax_h3/minimax_h3.py:222-226`;
  `src/text_encoder.py:92-113`). ai-toolkit H3 Image cuts at 4096 (`minimax_h3_image.py:77,91`).
  Musubi has no caption cap, only a hard error above 32768 rows (`musubi-tuner/src/musubi_tuner/minimax_h3/text_encoder.py:42,239-257`).
- **R06-C2.** For musubi H3 character teacher matching, the dataset caption should be plain:
  trigger, appearance left out (`musubi-tuner/docs/minimax_h3.md:143,315`). The cache script
  wraps it in declaration blocks without checking for an existing wrap
  (`minimax_h3_cache_text_encoder_outputs.py:183-186`; `text_encoder.py:642-665`).
- **R06-C3.** At `1b67b44`, comfyui-qwenvl ships no H3 prompt rules. `AILab_MiniMax_H3_Prompts.json`
  is not tracked, `load_h3_prompts` returns `{}` when the file is missing, and nothing in the
  repo calls it or `extract_h3_prompt_fields` (`comfyui-qwenvl/py/AILab_Utils.py:47,263-274,352-399`;
  `git ls-files`). The SOURCES.md entry "bundled H3 prompt rules" overstates this.
- **R06-C4.** VidBee's social caption is stored once per post, shared by every file of the
  post, and overwritten by the newest non-empty value (`PartySchema.ts:377-387`;
  `PartySocial.ts:312-316`). It cannot serve as a per-file training caption. A separate store
  is `NET-NEW`.
- **R06-C5.** Krea 2 training in musubi cuts captions at 512 tokens with no warning, behind a
  fixed system prompt (`krea2_encoder.py:93,187-210`). The "trigger plus no fixed identity"
  rule is community advice only (`krea2-lora-training/README.md:85-91`); no trainer enforces it.
