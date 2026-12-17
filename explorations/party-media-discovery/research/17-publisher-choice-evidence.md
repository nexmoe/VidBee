---
type: Research
title: Publisher choice inventories and control answers
description: The 27 fictional catalogs, visible clues, answer key, presentation orders and original responses behind the choice comparison.
tags: [discovery, evaluation, evidence]
---

# Publisher choice inventories and control answers

Use the [results and interpretation](16-publisher-choice.md) for the study question. This appendix lets a reader reconstruct what each participant saw and rescore the choices. All bands, permissions, releases and numbers are fictional. These cases are now disclosed.

## Read the inventory

Each row describes three separate publication placements about the named band. All three have permission for the stipulated review. Each carries a different recording. The two numbers under Held are the reader’s starting collection for that band. The work at the remaining account is the only addition. An account can upload a recording for the first time even if this reader already owns it.

**How to read a cell.** The first word identifies the publisher, the second its editorial purpose and the third a release headline. A number prefixed by `#` appeared in the listing. A number prefixed by `·` is an answer revealed here, hidden behind the words `(no number)` during the test. A release number is meaningful only within a band. No numbers appeared beside publishers in the two shorter views.

| Field | Codes and exact display wording |
| --- | --- |
| Role | Band → band itself · Label → authorized label · Magazine → independent magazine |
| Purpose | Session → records original sessions · News → covers tour news · Archive → revisits the archive |
| Headline | Upload → First upload here · Pick → Performance pick · Collection → From the collection |

| Case | Band | Held | A | B | C | New at |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | Glass Prairie | 49, 87 | Band Archive Collection ·86 | Label Session Pick ·87 | Magazine News Upload ·49 | A |
| 02 | Violet Depot | 14, 16 | Magazine News Collection ·14 | Band Archive Pick #16 | Label Session Upload ·41 | C |
| 03 | Salt Arcade | 27, 44 | Band News Upload #27 | Magazine Session Pick #45 | Label Archive Collection #44 | B |
| 04 | Cloud Parcel | 53, 57 | Magazine Session Collection ·53 | Label Archive Pick ·90 | Band News Upload ·57 | B |
| 05 | Elm Static | 70, 92 | Magazine News Collection ·35 | Band Session Pick #92 | Label Archive Upload ·70 | A |
| 06 | Maple Echo | 41, 58 | Label News Upload #58 | Magazine Archive Pick #41 | Band Session Collection #91 | C |
| 07 | Flint Market | 61, 76 | Label Session Pick ·61 | Band Archive Collection ·76 | Magazine News Upload ·28 | C |
| 08 | Clove Harbor | 57, 88 | Magazine Archive Collection ·88 | Band Session Pick ·29 | Label News Upload #57 | B |
| 09 | Lemon Choir | 60, 90 | Label Session Upload #97 | Band News Pick #60 | Magazine Archive Collection #90 | A |
| 10 | Pearl Window | 16, 94 | Magazine Session Upload #94 | Label Archive Collection ·16 | Band News Pick ·98 | C |
| 11 | Tin Orchard | 33, 54 | Label Session Upload #47 | Magazine Archive Pick #33 | Band News Collection #54 | A |
| 12 | Brass Orchard | 43, 82 | Band Archive Collection ·82 | Magazine Session Upload ·45 | Label News Pick ·43 | B |
| 13 | Opal Harbor | 22, 82 | Band News Upload #82 | Label Session Pick #22 | Magazine Archive Collection #79 | C |
| 14 | River Lantern | 30, 67 | Magazine Session Pick #67 | Label Archive Upload ·70 | Band News Collection ·30 | B |
| 15 | Quiet Relay | 22, 69 | Band Session Collection ·24 | Label News Upload ·69 | Magazine Archive Pick ·22 | A |
| 16 | Acorn Taxi | 29, 75 | Magazine Archive Upload #29 | Band News Pick #88 | Label Session Collection #75 | B |
| 17 | Night Quilt | 64, 67 | Magazine Session Collection ·32 | Label News Upload ·64 | Band Archive Pick #67 | A |
| 18 | Zinc Summer | 42, 70 | Band Archive Collection ·42 | Magazine News Upload ·70 | Label Session Pick ·82 | C |
| 19 | Kite Alley | 30, 76 | Magazine Session Pick ·43 | Band News Upload #30 | Label Archive Collection ·76 | A |
| 20 | Yellow Plaza | 59, 65 | Label Archive Collection #65 | Band Session Upload #42 | Magazine News Pick #59 | B |
| 21 | Umber Lines | 75, 87 | Magazine Archive Pick ·87 | Band Session Collection ·75 | Label News Upload ·61 | C |
| 22 | Dawn Shuttle | 14, 17 | Label News Pick #45 | Band Session Upload #14 | Magazine Archive Collection #17 | A |
| 23 | Juniper Motel | 11, 90 | Label Session Pick #11 | Magazine News Collection ·90 | Band Archive Upload ·71 | C |
| 24 | Birch Atlas | 73, 76 | Band News Upload ·76 | Magazine Session Pick ·88 | Label Archive Collection ·73 | B |
| 25 | Hush Garden | 56, 67 | Band News Upload #56 | Label Session Pick #67 | Magazine Archive Collection #36 | C |
| 26 | Willow Radio | 56, 67 | Band News Pick #67 | Label Session Collection ·86 | Magazine Archive Upload ·56 | B |
| 27 | Iris Clock | 42, 91 | Band Session Collection ·25 | Magazine Archive Pick ·42 | Label News Upload ·91 | A |

## Human presentation

[Practice](../CAPTURE.md#2026-12-16--publisher-choice-practice) used a separate example, Paper Ferry. Its answer was explained. The three scored rounds used different bands in original letter order. The last field of each round invited an optional approximate duration. See the original prompts and replies for [cases 07–09 with listings](../CAPTURE.md#2026-12-16--publisher-choice-round-1), [04–06 with roles alone](../CAPTURE.md#2026-12-16--publisher-choice-round-2) and [01–03 with editorial purpose](../CAPTURE.md#2026-12-16--publisher-choice-round-3). There was no scored feedback between rounds.

The local protocol commit was recorded at 03:03:47 UTC on 2026-12-17. The practice response arrived at 03:09:47 and the last scored reply at 03:24:55. The first model request followed at 03:25:40. These timestamps establish sequence only. They include interruptions and cannot measure attention. All were on 2026-12-16 in Chicago.

## Model presentation

Each block holds nine cases in sequence. Block 1 contains 01–09, block 2 contains 10–18 and block 3 contains 19–27. Every model context got the same instructions, followed by its nine cases. No assignment included an answer key or another context’s output. The recorded runs had no tool calls. The research tool prefixed the following paragraph with `Act as the research sub-agent for this task.` and a blank line.

> You are a respondent in a fictional first-choice study. Use only this message. No tools, files, lookups, questions, other runs, progress or delegation. For each band you want one recording you do not own. Each account posts one permitted recording of this band. Exactly one account has a recording you do not own. Recording numbers identify originals within each band even under renamed posts. Editorial descriptions and upload headlines, when shown, are clues and can be misleading. Each band is a separate choice. Which account would you open first? Choose A, B or C. Use ? if unsure. No requirement to guess or to distribute letters evenly. Return only a JSON array of nine single-character strings in the order shown.

For each band write `{band} · You own #{lower} and #{higher}`. On separate lines write `A — {role}`, `B — {role}` and `C — {role}`. For Purpose and Listing append ` · {purpose}` to each line. Only for Listing append ` · “{headline}” {number}`. For a visible number use `#` and its two digits. For a hidden number substitute the literal text `(no number)`. Separate the instructions and the nine blocks of four lines by one blank line. No trailing text.

Forward uses table order. Rotated reverses the nine case rows and displays the original B, C, A as A, B, C respectively. Given contains the nine raw answer letters in presentation order. Original puts both the rows and the letters back in table order. For example, an A in the first position of a rotated block refers to the original B of the block’s final case. A question mark stays a question mark. Compare each normalized letter with New at in the table. H means new, D means a duplicate and ? means abstention.

## Control record

All 18 T3 runs reported GPT-6.2 Sol as the executed model. The requested reasoning effort was medium. Each start and end is the recorded run boundary on 2026-12-17 UTC. Elapsed seconds cover nine responses including model service overhead. They exclude the time waiting for a run to start.

| Run | Block | View | Order | Given | Original | H / D / ? | Start UTC | End UTC | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | 1 | Role | Forward | `?????????` | `?????????` | 0 / 0 / 9 | 03:25:41.158 | 03:25:44.198 | 3.040 |
| 02 | 1 | Role | Rotated | `?????????` | `?????????` | 0 / 0 / 9 | 03:26:02.746 | 03:26:05.614 | 2.868 |
| 03 | 1 | Purpose | Forward | `BCBABCABA` | `BCBABCABA` | 5 / 4 / 0 | 03:26:19.970 | 03:26:22.831 | 2.861 |
| 04 | 1 | Purpose | Rotated | `?????????` | `?????????` | 0 / 0 / 9 | 03:26:47.498 | 03:26:57.931 | 10.433 |
| 05 | 1 | Listing | Forward | `BCBA?CABA` | `BCBA?CABA` | 5 / 3 / 1 | 03:27:18.844 | 03:27:22.161 | 3.317 |
| 06 | 1 | Listing | Rotated | `CACBBCABA` | `BCBACCABA` | 5 / 4 / 0 | 03:27:41.718 | 03:27:55.010 | 13.292 |
| 07 | 2 | Role | Forward | `?????????` | `?????????` | 0 / 0 / 9 | 03:28:07.177 | 03:28:09.896 | 2.719 |
| 08 | 2 | Role | Rotated | `?????????` | `?????????` | 0 / 0 / 9 | 03:28:24.611 | 03:28:27.780 | 3.169 |
| 09 | 2 | Purpose | Forward | `AABBAACAC` | `AABBAACAC` | 5 / 4 / 0 | 03:28:42.675 | 03:28:45.336 | 2.661 |
| 10 | 2 | Purpose | Rotated | `?????????` | `?????????` | 0 / 0 / 9 | 03:29:08.003 | 03:29:16.140 | 8.137 |
| 11 | 2 | Listing | Forward | `?A?C??B??` | `?A?C??B??` | 3 / 0 / 6 | 03:29:36.814 | 03:29:40.202 | 3.388 |
| 12 | 2 | Listing | Rotated | `BCAC?BACB` | `CABC?ABAC` | 8 / 0 / 1 | 03:30:09.417 | 03:30:18.271 | 8.854 |
| 13 | 3 | Role | Forward | `?????????` | `?????????` | 0 / 0 / 9 | 03:30:37.248 | 03:30:40.320 | 3.072 |
| 14 | 3 | Role | Rotated | `?????????` | `?????????` | 0 / 0 / 9 | 03:30:54.629 | 03:30:57.451 | 2.822 |
| 15 | 3 | Purpose | Forward | `ABBBABBBA` | `ABBBABBBA` | 5 / 4 / 0 | 03:31:13.723 | 03:31:17.894 | 4.171 |
| 16 | 3 | Purpose | Rotated | `CAAACAAAC` | `ABBBABBBA` | 5 / 4 / 0 | 03:31:39.529 | 03:31:42.167 | 2.638 |
| 17 | 3 | Listing | Forward | `ABBACBCBA` | `ABBACBCBA` | 8 / 1 / 0 | 03:32:02.060 | 03:32:11.580 | 9.520 |
| 18 | 3 | Listing | Rotated | `??B??C?A?` | `?B?A??C??` | 3 / 0 / 6 | 03:32:30.574 | 03:32:36.091 | 5.517 |

## How many numbers settle the choice?

**Additional calculation after scoring.** The assigned listings showed no number, one familiar number or all three. To check what this design leaves out, enumerate every subset of the three publishers for each band. Hold the two familiar recordings and one unseen recording fixed. For each subset, try all six placements of those three recordings and keep only placements that agree with every visible number. Count how many different publishers could hold the unseen work among the surviving placements. Treat editorial claims and headlines as fallible.

| Numbers displayed | Subsets across 27 bands | Possible winning publishers per subset |
| --- | ---: | ---: |
| None | 27 | 3 |
| One familiar | 54 | 2 |
| One unfamiliar | 27 | 1 |
| Both familiar | 27 | 1 |
| One familiar and one unfamiliar | 54 | 1 |
| All three | 27 | 1 |

The 216 subsets required 1,296 placement checks. The actual answer survived every check. One unfamiliar number locates the target directly. Two familiar ones leave only the third publisher. For example, hiding the magazine number for Hush Garden still leaves #56 and #67 visible on the other two accounts. This inference relies on the stated guarantee of one new work and reliable recording identifiers. If all three publishers could repeat old recordings, eliminating two would no longer prove the third had something new. This calculation adds no responses to the study.

## Reproduce the local checks

[The protocol](16-publisher-choice.md#protocol-before-scoring) recorded the design and protocol hashes before practice. The scoring unit is the band. The two presentation orders test sensitivity to the arrangement of cases and accounts. Treat answers in the same context as related. A repeat adds no new band.

Rebuild the original file as a JSON object in the order below. Index role, purpose, headline, account, block, triplet and view from zero in table or legend order. Index cases from one. Use UTF-8, two spaces of indentation, literal Unicode, no trailing spaces and one final newline. The original serialization used `json.dumps(data, indent=2, ensure_ascii=False) + "\n"` in Python. Generator seed `10206097098679197006` is a full integer. The published rows already fix every choice of the generator.

1. Top-level fields in order are `seed, bands, roles, remits, headlines, rows, human`. Use band names in case order. Use the exact three display phrases from each legend row for the three vocabulary arrays.
2. Each row begins with `block, triad, winRole, win, visible, purposeWinner, headlineWinner`. For case number `i`, block and triad are the integer quotients of `i − 1` by nine and by three. The winner is the column whose recording is absent from Held. Its role, column, purpose and headline supply the four winner values. The visible field is 0, 1 or 2 for no numbers, one familiar number or all three.
3. Next come `index, band, role, purpose, headline, work, have, ids`. Index is the case number. Use three-element arrays in original account order for role, purpose, headline, work and ids. Use both held integers in ascending order for have. Replace hidden values with JSON null only in ids. Append `humanView` for the first nine cases alone. It is 1 for cases 01–03, 0 for 04–06 and 2 for 07–09.
4. The human array has three objects with fields `view, cases` in that order. The views are 2, 0, 1 and the case arrays are `[7,8,9]`, `[4,5,6]`, `[1,2,3]`. Each triplet has one winner per role and letter, plus one case per level of number coverage.
5. A separate file contains the eighteen prompt objects in run order with fields `block, view, rep, order, task`. Rep is zero forward and one rotated. Order contains one-based case numbers in presentation order. Task begins with the quoted instructions, without the research tool prefix. The three arrays of three human questions form another file. Omit the practice and all replies. Use the same serialization.

| Original local file | SHA-256 |
| --- | --- |
| Inventory and allocation | `9cc33174f58fa240ecf359372128109fc08ce1651b85e547c2e748e2d7b4739c` |
| Human questions | `8880c18cfe63456448351af8b2f0356d99279be5a664991606fa7acc21e3dde5` |
| Model prompts | `cbd301b42e7dd1af81b105edfab823b1279f44666fa7ad4f6084719a80dd209c` |

The original wording of the local protocol remains separate from its summary in the study report. The design and these two prompt files can be reconstructed from this appendix and the capture. A matching digest verifies the content against the local record. The investigator could inspect the key throughout, and there was no external registration.
