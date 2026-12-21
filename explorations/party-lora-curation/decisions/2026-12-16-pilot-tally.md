---
type: Decision
title: Derive worksheet totals from the operator’s saved decisions
date: 2026-12-16
state: answered
options: ["Handle the worksheet and verification for me. Derive the counts from my saved decisions and leave unmeasured effort unknown.", "Curate a small batch yourself from my 150 confirmed appearances. Report it separately as an assistant review, with no human-effort claims or export.", "Just check whether the counts changed. Leave everything else alone."]
recommended: "Handle the worksheet and verification for me. Derive the counts from my saved decisions and leave unmeasured effort unknown."
chose: benjamin
asked: dialog
answer: "Handle the worksheet and verification for me. Derive the counts from my saved decisions and leave unmeasured effort unknown."
decides: goals/party-lora-curation-pilot#5
supersedes: ["explorations/party-lora-curation/decisions/2026-12-16-pilot-effort#manual-tally"]
---

## Question

How much of the pilot do you want me to take over?

## Answer

Benjamin keeps the photo decisions. The assistant derives the worksheet totals from saved decisions and verifies them. Preserve any measured observations. Leave missing effort unknown.

## Rationale

The [saved review](../../../apps/desktop/src/shared/PartyCuration.model.ts#L340) provides the current decision for each reviewed image. Counting those choices removes duplicate entry. The latest state cannot reconstruct time, earlier caption edits or the reasons for skipping photos. Assistant curation would measure a different reviewer. Checking the old form alone would leave the duplicate entry problem in place.

## Reverse

Benjamin can resume the [manual tally](2026-12-16-pilot-effort.md) for future batches. Keep the saved-decision totals separate so the same photo never counts twice.
