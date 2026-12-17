---
type: Research
title: Will a reviewer reconsider a publisher after seeing a recording number?
description: A fictional test of revising an initial choice, distinguishing avoided duplicates, lost discoveries and the effort of checking recordings.
tags: [discovery, evaluation, review]
---

# Will a reviewer reconsider a publisher after seeing a recording number?

## Protocol fixed before the first choice

[Benjamin requested this experiment](../CAPTURE.md#2026-12-16--second-look-experiment) after [the previous study](16-publisher-choice.md#what-to-test-next). All three release listings in that human review left the editor recording original sessions plausible. This exercise tests what the reviewer does when a reliable number rules out the initial pick.

**Task.** Twelve fresh fictional bands have three publishers each. All three placements are permitted for review and credited to the band. One recording per band is new to the collection and the two others are different recordings the reader already has. Numbers identify recordings within a band. No real profiles or publications enter this test. The investigator fixed the inventory, presentation order, clue selection rule, follow-up search orders, headline locations and model prompts before asking. The key stays private until the human review ends.

**First pass.** The reader sees the same two familiar numbers and three accounts in both passes. Each account has an operator and an editorial purpose. First record all twelve choices in two sets of six, allowing an explicit abstention. On the second pass show the original pick and exactly one update per band. The respondent can keep the pick, switch or abstain. Never infer a selection from silence. Hold scoring feedback until both passes and the recording checks finish.

**Assignment.** The recording at each account is fixed. Only the update depends on the first answer. Sort cases by a frozen random priority within each initial outcome. For a duplicate, cycle through two disclosures of the selected duplicate, one of the other duplicate, both familiar numbers together, no new information and a headline alone. For a correct pick, cycle through a different duplicate, both numbers, no information, a headline, a different duplicate and both numbers. For an abstention cycle through both numbers, no information, a headline and one familiar number. For a missing response record the gap. Use preassigned account priority to break ties. A headline says “New on this channel” at an independently chosen publisher. It need not describe a new work. No assignment can label a new recording as familiar. The resulting groups can be small and unequal.

**Measurement.** Among initial duplicate picks, count departures from a proven duplicate and separate switches to a new work, switches to a different duplicate and abstentions. Compare with the other disclosures among initial misses. Separately count lost correct picks, abstentions resolved or introduced, total new works on first inspection and success among attempted picks. A switch by itself does not establish a useful result. No significance test or claim about a population is planned.

**Inspection.** After all second choices, show one recording number per band in chat, starting at the final pick. After an abstention, use a preassigned order over accounts without a proven duplicate and flag this as a draw. After an “already owned” response, continue in that order, skipping already opened accounts and known duplicates. Stop on “new”, uncertainty or exhaustion. Count actual fictional openings, false stops, overlooked targets and unresolved bands. Distinguish these from the expected inspections under the previous random fallback and from a replay that uses the available clues throughout. Neither replay measures human time.

**Timing.** Ask separately for approximate active seconds spent choosing, revising and checking each batch. Exclude interruptions and typing. Preserve missing times. A chat timestamp is never an estimate of active reading. The recording check measures comparison of displayed numbers, without any actual publisher access. Report any unsupported claim of time savings as unresolved.

**Matched controls.** After human closure, ten fresh GPT-6.2 Sol contexts at requested medium effort will reconsider a standardized provisional pick of the session producer. Every band receives a separate replay for no update, a headline, one different familiar number and both familiar numbers. Include the selected duplicate disclosure only when true. Each context gets each band at most once. Repeat the five mixed batches with reversed rows and rotated letters. The 108 responses cover 54 distinct band and update pairs. These are controls for revision given a pick. They are neither independent human readers nor the model’s own first decisions. Use the band as the unit, show both orders and log any malformed or missing answers. No result-dependent reruns.

**Local record.** The inventory SHA-256 is `a47042ad7e75fd898c9af50780f57b93b35360d8fdda8f52dd31c2d25b3fe287`. The presentation and assignment script has digest `3607910b70582b35fd85a70e3f47223b1156739bc9d9a878502da481ca0125cb`. The ten model prompts together have digest `2927a0e95ae10acaf5089e2555eaf0fd2e2914e57d2dd3c56c3d6ad515cf0242`. These are local commitments. No external registration or collection is involved.

## What changed on the second look

Benjamin chose the session producer for all 12 bands. Six first choices and eight revised choices located the missing recording. All six initially correct choices survived. Three picks changed, with two finding the missing work and one moving to a different duplicate. The inventory deliberately gave the session producer six wins. [Individual choices and recordings](19-second-look-evidence.md#human-responses-and-recording-checks)

| Update on the six initial misses | Cases | New recording after revision | Same duplicate | Different duplicate | Unsure |
| --- | ---: | ---: | ---: | ---: | ---: |
| First pick shown to be a duplicate | 2 | 1 | 0 | 1 | 0 |
| A different publisher shown to be a duplicate | 1 | 0 | 1 | 0 | 0 |
| Both familiar numbers shown | 1 | 1 | 0 | 0 | 0 |
| Headline alone | 1 | 0 | 1 | 0 | 0 |
| No update | 1 | 0 | 1 | 0 | 0 |

Ember Park’s update ruled out B, and Benjamin found the new recording at C. For Ginger Post, he avoided the known duplicate at A and opened another duplicate at B. Both numbers settled Jade Current by elimination. One number can eliminate an option while leaving two possible sources of the new work. Keeping the initial pick whenever possible, then preferring sessions, news and archives in order, reproduced all 12 revised choices. The choices alone cannot establish Benjamin’s reasoning.

## The recording checks

Benjamin checked 17 displayed recordings and recognized 11 of the 12 new works. Eight bands took one opening, three took two and one took three. All five actual duplicates were marked owned. At Beaded Sky the third opening showed #63, which was outside the held set of #24 and #86, and Benjamin marked it owned. That exhausted the search with the target overlooked. There were no false “new” calls or unsure classifications. Active time was unmeasured. One time field contained “O” and was preserved as submitted. [Verbatim checks](../CAPTURE.md#2026-12-16--recording-check-first-openings-set-1)

## Matched model controls

Ten fresh T3 research contexts executed GPT-6.2 Sol with medium reasoning requested after the human review closed. All 108 answers were valid, covering 54 band and update pairs shown in two orders. Each cell gives the count of new recordings, duplicates and unsure answers, in that order, across six bands shown twice. [Prompts, answers and run times](19-second-look-evidence.md#matched-control-responses)

| Update | Started on a duplicate | Started on the new recording |
| --- | --- | --- |
| None | 0 / 8 / 4 | 9 / 0 / 3 |
| Headline alone | 0 / 9 / 3 | 8 / 0 / 4 |
| Other publisher ruled out | 0 / 7 / 5 | 9 / 0 / 3 |
| First pick ruled out | 0 / 0 / 12 | Ineligible by design |
| Both familiar numbers | 11 / 0 / 1 | 11 / 0 / 1 |

All 11 recoveries of initial misses followed the two-number update. Across conditions, 11 initially correct picks became abstentions. That left the pooled first-choice hit count at 48, with 24 duplicate choices and 36 abstentions. None of the attempted picks selected an explicitly ruled-out publisher. The pooled count gives unequal weight to the conditions because only an initial miss could receive the direct contradiction.

After restoring letters, the two presentations agreed on 44 of 54 pairs. All ten differences came from the fourth batch. Its original run abstained on every row, including two decisive cases. The paired run returned six hits, four duplicates and one abstention. The primary results retain both runs. Omitting the pair leaves 20 of 20 correct with both numbers and ten of ten abstentions when the provisional pick is ruled out. Case order, letter rotation and fresh-run variation cannot be separated here. Run intervals totaled 135.343 seconds, with a median of 12.483 and a range of 9.341–20.274 seconds, including service overhead.

## Review effort

| Search across 12 bands | Openings | Basis |
| --- | ---: | --- |
| Original picks | 21 expected | Uniform fallback, no clues |
| Revised picks | 18 expected | Uniform fallback without reusing the clues |
| Revised picks with duplicate filtering | 17 expected | Uniform fallback skipping proven duplicates |
| Keep feasible first picks and otherwise draw | 17 expected | Filter by the verified numbers before opening |
| Original picks and the preset follow-up order | 20 | Replay assuming correct recognition |
| Revised search in chat | 17 observed | Eleven recordings recognized, one overlooked |

The estimates assume equally costly openings and correct recognition. The difference of four expected openings translates to 40, 120 or 240 seconds at 10, 30 or 60 seconds per opening. At 30 seconds the combined clue acquisition and extra review would have a break-even allowance of 10 seconds per band. Across all shared fallback orders the difference ranged from two to six openings. Actual time savings remain unmeasured.

## What to test next

Compare a fresh fictional review with and without an early identifier under the same time budget. Include missing identifiers, uncertain edition or excerpt matches, and sources with zero or several new works. Measure discoveries, proven duplicates avoided and new works incorrectly skipped. Compare against keeping feasible picks and skipping only proven duplicates. Capture active time for obtaining the clue, deciding and checking the recordings. A real-source comparison would require permission for that review and evidence that the identifier refers to the underlying work. [Source boundaries](11-source-review-boundaries.md) · [Composite works](03-media-equivalence.md#one-publication-can-contain-several-originals)

## Verification and limits

The protocol was committed locally in `64998133` before the first response. An independent reconstruction matched the eight human answer messages, 17 openings, ten model prompts and 108 restored answers. The investigator knew the key. The findings describe one human reader and repeated model presentations of deliberately constructed cases.

Two local helpers needed corrections. One compared tuples with the lists produced by JSON when checking saved prompts. The other found an ambiguous insertion point for a quotation. The saved prompts, answers and frozen design were verified after the corrections. The original final question stayed open through an interruption and was answered on resumption.
