---
type: Decision
title: Start with verified files judged appears for the target party
date: 2026-12-16
state: answered
chose: benjamin
asked: dialog
answer: "Start with verified `appears` files. This gives a clean baseline and leaves unjudged files in graph review."
options:
  - "Start with verified `appears` files. This gives a clean baseline and leaves unjudged files in graph review."
  - "Also screen verified `unjudged` files against party references. Queue likely matches for confirmation before export to recover more candidates."
  - "Allow calibrated reference matches on verified `unjudged` files to qualify for training without changing graph verdicts. This reduces review but risks identity errors."
recommended: "Start with verified `appears` files. This gives a clean baseline and leaves unjudged files in graph review."
---

## Question

VidBee’s `verified` means the file has a content hash. A separate `appears` verdict says the party is in it. Which files should the first curation pass consider?

## Answer

Benjamin chose the first option. Only verified files with an explicit `appears` for this party enter curation. Unjudged files remain in graph review.

## Rationale

The gallery projects a hash check independently of the party’s verdict (VidBee `apps/desktop/src/main/lib/parties/PartySchema.ts:540–555`). Starting with positive verdicts makes selection errors easier to isolate. Screening unjudged material improves recall at the cost of review. Automatic admission would need identity calibration and monitoring.

## Reverse

Supersede this decision before admitting unjudged files. Compare the false inclusions and review load of any proposed broader pool against this baseline.
