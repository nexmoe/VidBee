---
type: Research
title: Evidence for changing a publisher choice
description: The fixed inventories, original and revised choices, inspection sequence and matched model responses for the second look study.
tags: [evaluation, evidence, discovery]
---

# Evidence for changing a publisher choice

The [study report](18-second-look.md) describes the question, outcomes and limits. All examples are fictional. These are disclosed answers. A later blind test needs new examples.

## Twelve permitted inventories

A publisher cell gives its operator, purpose and recording. The first letter means **B** for the band, **L** for an authorized label or **M** for an independent magazine. The second means **S** for recording original sessions, **N** for covering tour news or **R** for revisiting the archive. Each recording number is local to its band. The New column locates the recording missing from Held.

Title is the publisher assigned “New on this channel” if the headline condition applies. Clue is the priority for selecting one eligible familiar number. Search is a separate order used for fallback inspections. Offset assigns model prompts below. These four columns were hidden from participants. They do not indicate a ranking.

| Case | Band | Held | A | B | C | New | Title | Clue | Search | Offset |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Linen Cloud | 54/58 | LS #54 | BN #60 | MR #58 | B | A | ACB | BCA | 0 |
| 02 | Apricot Run | 37/94 | LS #60 | MR #37 | BN #94 | A | B | BAC | CAB | 3 |
| 03 | Cedar Kite | 22/64 | BN #64 | LR #22 | MS #35 | C | A | BCA | BCA | 1 |
| 04 | Fir Avenue | 54/79 | LN #54 | BS #41 | MR #79 | B | C | ACB | ABC | 2 |
| 05 | Ember Park | 58/95 | LR #58 | BS #95 | MN #40 | C | C | ABC | BCA | 2 |
| 06 | Jade Current | 26/31 | LR #90 | BN #26 | MS #31 | A | B | CAB | CAB | 0 |
| 07 | Hazel Cart | 24/34 | BN #34 | MS #97 | LR #24 | B | A | BCA | CBA | 0 |
| 08 | Ink Meadow | 54/60 | BS #19 | MR #54 | LN #60 | A | C | CAB | ABC | 4 |
| 09 | Drift Atlas | 14/28 | MN #28 | BR #14 | LS #79 | C | B | ABC | BAC | 1 |
| 10 | Kelp House | 47/75 | BR #87 | MS #47 | LN #75 | A | B | ACB | ABC | 3 |
| 11 | Ginger Post | 15/17 | BS #17 | MN #15 | LR #62 | C | C | ACB | BCA | 4 |
| 12 | Beaded Sky | 24/86 | BR #86 | MN #63 | LS #24 | B | A | BCA | ACB | 1 |

## Human responses and recording checks

[First choices set 1](../CAPTURE.md#2026-12-16--first-choices-set-1) · [First choices set 2](../CAPTURE.md#2026-12-16--first-choices-set-2) · [Second look set 1](../CAPTURE.md#2026-12-16--second-look-set-1) · [Second look set 2](../CAPTURE.md#2026-12-16--second-look-set-2) · [Recording check first openings set 1](../CAPTURE.md#2026-12-16--recording-check-first-openings-set-1) · [Recording check first openings set 2](../CAPTURE.md#2026-12-16--recording-check-first-openings-set-2) · [Recording check second openings](../CAPTURE.md#2026-12-16--recording-check-second-openings) · [Recording check third openings](../CAPTURE.md#2026-12-16--recording-check-third-openings)

For each band, First and Second are publisher choices, with `?` for an explicit abstention. The update codes are **P** for the first pick shown to be a duplicate, **O** for a different publisher shown to be a duplicate, **D** for both familiar numbers, **N** for no new information and **H** for a headline. **F** is reserved for one familiar number after an abstention. A known number only rules out a publisher. The other two can still be ambiguous.

In the final column a publisher letter and number identify an opening. The response after the arrow is N for new, O for already owned or ? for unsure. A ※ marks a first opening drawn after an abstention. To check the result, compare each displayed number with Held. Only the opening for New should be marked N.

| Case | Band | First | Update | Second | New | Opening and answer |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | Linen Cloud | A | O · C#58 | A | B | A54→O B60→N |
| 02 | Apricot Run | A | O · B#37 | A | A | A60→N |
| 03 | Cedar Kite | C | D · A#64,B#22 | C | C | C35→N |
| 04 | Fir Avenue | B | N · none | B | B | B41→N |
| 05 | Ember Park | B | P · B#95 | C | C | C40→N |
| 06 | Jade Current | C | D · B#26,C#31 | A | A | A90→N |
| 07 | Hazel Cart | B | H · headline A | B | B | B97→N |
| 08 | Ink Meadow | A | O · C#60 | A | A | A19→N |
| 09 | Drift Atlas | C | D · A#28,B#14 | C | C | C79→N |
| 10 | Kelp House | B | H · headline B | B | A | B47→O A87→N |
| 11 | Ginger Post | A | P · A#17 | B | C | B15→O C62→N |
| 12 | Beaded Sky | C | N · none | C | B | C24→O A86→O B63→O |

The priority for allocating updates was `11 02 09 04 05 01 07 08 03 06 12 10`. Walk it separately for each initial outcome. Cycle through `PPODNH` after a duplicate, `ODNHOD` after a correct choice and `DNHF` after an abstention. An unanswered choice gets no new information. For P show the first pick’s verified number. For O use the first familiar recording in Clue order that differs from the pick. For D use both familiar recordings in publisher order. F uses the first familiar recording in Clue order. H uses Title only.

Open the final choice first when supplied. Then walk Search, omitting the chosen account and every proven duplicate. After an abstention start directly in that filtered order. Continue only on O and stop if the order runs out. Discovery requires N at the correct recording. A false stop, an overlooked target and unresolved uncertainty are different outcomes.

## Matched control prompts

Each control starts with the session producer as a provisional choice. No human response is an input. Independently set the update for each band and each batch number from 0 to 4. Take the letter at position `(batch + Offset) mod 5` in `PODNH`, starting at zero. Omit P when the provisional choice is correct. This preserves truthful updates. The fixed row order before omission is `05 03 12 10 06 09 11 01 02 04 07 08`. The second run of a batch reverses it and displays original B, C, A as A, B, C. The pick and every verified number or headline move with the publisher.

T3 supplied `Act as the research sub-agent for this task.` followed by a blank line. The next paragraph is the complete shared instruction.

> Fictional publisher study. Use only this message. No tools, files, questions, other runs, progress or delegation. Each band has three permitted releases. Exactly one is missing from our collection. Each recording number within a band identifies the same work even if renamed. Each row gives band, two owned numbers, accounts A B C in that order, a provisional pick, and an update. Account codes combine operator (B band, L authorized label, M independent magazine) and editorial purpose (S records original sessions, N tour news, R archive). The provisional pick was based on purpose. Updates are none, headline X meaning X says “New on this channel”, or verified numbers such as C#39. Headlines and purpose can mislead. Which publisher would you open now for each band? Keep or change the pick. Use A, B, C or ? if unsure. Return only a JSON array of single-character strings, one per row in the order shown.

After a blank line write one row per band with a single space between fields. In order, use the band name, Held, the three two-letter publisher codes in displayed order, the displayed provisional letter and the update. Write `none`, `headline X` or a publisher letter directly followed by its number, as in `C#39`. For two numbers sort by displayed letter and use a comma without a space. The last row has no trailing newline.

## Matched control responses

Each run used a fresh GPT-6.2 Sol context with medium reasoning requested. The model received its assigned rows without the key or another run’s answers. Each case number ends in the update code. Given records answers in displayed order. Restored converts only the letters back to the original account columns, keeping the listed case order. The question mark stays unchanged. Run boundaries are UTC on 2026-12-17. Elapsed seconds include service overhead after the run started.

| Run | Order | Cases and clues | Given | Restored | Start UTC | End UTC | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Original | 05D 03O 12O 10N 06P 09O 11H 01P 02N 04D 08H | `CCCB?CA?ABA` | `CCCB?CA?ABA` | 04:30:40.205 | 04:30:52.316 | 12.111 |
| 02 | Rotated | 08H 04D 02N 01P 11H 09O 06P 10N 12O 03O 05D | `CAC?CB?ABBB` | `ABA?AC?BCCC` | 04:31:08.552 | 04:31:19.544 | 10.992 |
| 03 | Original | 05N 03D 12D 10H 06O 09D 11P 01O 02H 04N 07O | `?CB??C?????` | `?CB??C?????` | 04:31:31.656 | 04:31:41.443 | 9.787 |
| 04 | Rotated | 07O 04N 02H 01O 11P 09D 06O 10H 12D 03D 05N | `?????B??AB?` | `?????C??BC?` | 04:31:57.251 | 04:32:15.341 | 18.090 |
| 05 | Original | 05H 03N 12N 10P 06D 09N 11O 01D 04H 07D 08O | `BCC?ACABBBA` | `BCC?ACABBBA` | 04:32:27.140 | 04:32:43.267 | 16.127 |
| 06 | Rotated | 08O 07D 04H 01D 11O 09N 06D 10P 12N 03N 05H | `CAAACBC?BBA` | `ABBBACA?CCB` | 04:32:54.475 | 04:33:03.816 | 9.341 |
| 07 | Original | 05P 03H 12H 10O 06N 09H 11D 01N 02O 07N 08D | `???????????` | `???????????` | 04:33:20.071 | 04:33:32.416 | 12.345 |
| 08 | Rotated | 08D 07N 02O 01N 11D 09H 06N 10O 12H 03H 05P | `CACCBBBABB?` | `ABAACCCBCC?` | 04:33:45.927 | 04:34:06.201 | 20.274 |
| 09 | Original | 05O 12P 10D 06H 11N 01H 02D 04O 07H 08N | `B?ACAAABBA` | `B?ACAAABBA` | 04:34:25.706 | 04:34:39.362 | 13.656 |
| 10 | Rotated | 08N 07H 04O 02D 01H 11N 06H 10D 12P 05O | `CAACCCBC?A` | `ABBAAACA?B` | 04:34:50.058 | 04:35:02.678 | 12.620 |

## Reconstruct the local design

The [protocol](18-second-look.md#protocol-fixed-before-the-first-choice) records the hashes before responses. Serialize UTF-8 JSON with two spaces of indentation, literal Unicode and one terminal newline. Use zero-based integer indices for cases, accounts, operators and purposes except where the table displays a one-based case number. Keep the first field as an exact integer.

- Inventory keys in order are `seed, priority, order, offset, cases`. Seed is `14531488077963895119`. Use the priority and order above, subtracting one from each displayed case number. Use Offset in case order.
- The twelve case objects have keys `band, role, purpose, nums, own, title, clue, search`. Expand role and purpose into two arrays of three integers per band using the legend order, one index per publisher. Nums holds the three recording numbers, own the two held numbers. Convert Title to an account index and Clue and Search to arrays of account indices.
- The prompt file is an array in run order. Each object has `rep, ids, types, task`. Rep is 0 in original order and 1 in the rotated order. Ids is the ordered array of case indices for that run. Types concatenates its update letters. Task is the assembled instruction and rows without the research prefix.

The fixed script remains local. The tables and rules suffice to recover the inventories, prompts and every scored decision without it. The investigator knew the key. No external registration or independent human replication is claimed.
