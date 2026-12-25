---
type: Decision
title: Show read-only quality warnings before manual review
date: 2026-12-18
state: answered
options:
  - "Add a read-only quality preflight (Recommended). Show existing size, light, detail and duplicate warnings before review, using synthetic fixtures to verify that no decisions or graph records change."
  - "Keep this pass limited to save recovery. Finish branch verification and leave automatic assessment deferred."
  - "Investigate the failing gallery tests separately. Diagnose why the callbacks miss their deadlines before adding curation features."
recommended: "Add a read-only quality preflight (Recommended). Show existing size, light, detail and duplicate warnings before review, using synthetic fixtures to verify that no decisions or graph records change."
chose: benjamin
asked: dialog
answer: "Add a read-only quality preflight (Recommended). Show existing size, light, detail and duplicate warnings before review, using synthetic fixtures to verify that no decisions or graph records change."
---

## Question

Which scope should follow the isolated save-recovery fix?

## Answer

Benjamin chose the read-only preflight. Keep selection manual and test only on synthetic fixtures.

## Rationale

Whole-image checks can direct attention to a source before a decision. A reviewer may still choose a different crop. Keep the [manual approval rule](2026-12-16-review-automation.md) and existing export checks.

## Reverse

Remove the optional check and retain the ordinary editor and saved-review checks. Changing who can approve an image requires a separate decision.
