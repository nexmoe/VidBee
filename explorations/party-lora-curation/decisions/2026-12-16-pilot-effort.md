---
type: Decision
title: Record pilot effort on a local worksheet per batch
date: 2026-12-16
state: answered
options: ["Use a short local worksheet. I’ll record focused minutes, skip reasons and caption corrections for each batch. This avoids changing the desktop or recording activity.", "Add opt-in pilot controls to the review screen. A timer and per-image reasons reduce manual tallying but require a new desktop build.", "Use saved decisions only. Measure selection and coverage now, leaving time, reasons and corrections unmeasured."]
recommended: "Use a short local worksheet. I’ll record focused minutes, skip reasons and caption corrections for each batch. This avoids changing the desktop or recording activity."
chose: benjamin
asked: dialog
answer: "Use a short local worksheet. I’ll record focused minutes, skip reasons and caption corrections for each batch. This avoids changing the desktop or recording activity."
decides: goals/party-lora-curation-pilot#3
superseded_by: ["explorations/party-lora-curation/decisions/2026-12-16-pilot-tally"]
---

## Question

How should the pilot measure your review effort?

## Answer

Benjamin will tally focused minutes, skip reasons and caption corrections on a short local worksheet for each batch.

## Rationale

[Saving a review](../../../apps/desktop/src/main/lib/parties/PartyCuration.ts#L185) replaces the previous assessment. The time of the latest save cannot reveal focused minutes, and the final caption cannot reveal how many drafts needed correction. A local tally would preserve both observations with little setup. Opt-in controls would require a desktop change. Using only saved decisions would leave these measures unknown.

## Reverse

Record a new ruling before adding a timer or per-image instrumentation. Leave missing observations unknown if a batch was already reviewed without a tally.
