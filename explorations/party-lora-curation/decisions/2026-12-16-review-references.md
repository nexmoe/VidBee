---
type: Decision
title: "Show optional review references and allow separate approval for training"
date: 2026-12-16
state: answered
options:
  - "Make references optional. Show them alongside candidates and let me approve them for training too. This preserves strong portraits and keeps evaluation separate."
  - "Require at least one reference before export, but let me approve it for training too. This guarantees a visual comparison for every set."
  - "Require at least one reference and reserve it exclusively for review. This keeps the comparison image separate but reduces the training pool."
recommended: "Make references optional. Show them alongside candidates and let me approve them for training too. This preserves strong portraits and keeps evaluation separate."
chose: benjamin
asked: dialog
answer: "Make references optional. Show them alongside candidates and let me approve them for training too. This preserves strong portraits and keeps evaluation separate."
---

## Question

How should party reference images work during manual curation? Only verified, non-excluded `appears` images outside the evaluation set can serve as review references.

## Answer

Make references optional. Show them alongside candidates and let me approve them for training too. This preserves strong portraits and keeps evaluation separate.

## Rationale

VidBee accepts image references independently of the party verdict (`apps/desktop/src/main/lib/parties/PartyMedia.ts:129-139,171-194`, `apps/desktop/test/parties/PartyStore.spec.mjs:1098-1117`). Manual review can use a qualifying portrait without reserving it. A mandatory reference adds a prerequisite. Reserving it also costs a training sample. None of these options permits evaluation leakage.

## Reverse

Supersede this policy and change reference eligibility, the missing-reference fixture and the selection roles together.
