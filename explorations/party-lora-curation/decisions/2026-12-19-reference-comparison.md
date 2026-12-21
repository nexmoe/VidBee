---
type: Decision
title: Compare a crop with multiple references manually
date: 2026-12-19
state: answered
options:
  - "Add a manual multi-reference comparison (Recommended). Compare the crop with several eligible references side by side, excluding reserved images and the current file. No model or graph writes."
  - "Prototype an advisory identity scorer with synthetic fixtures. Test ambiguous, missing and multiple faces without choosing a production threshold or downloading a model."
  - "Keep this pass to integration. Finish PR #49 and leave identity work for a separate session."
recommended: "Add a manual multi-reference comparison (Recommended). Compare the crop with several eligible references side by side, excluding reserved images and the current file. No model or graph writes."
chose: benjamin
asked: dialog
answer: "Add a manual multi-reference comparison (Recommended). Compare the crop with several eligible references side by side, excluding reserved images and the current file. No model or graph writes."
---

## Question

Which reference-based identity step should follow integration?

## Answer

Benjamin confirmed the same choice when asked whether to proceed or stop after the merge. Compare the training crop with several eligible party references and verify with synthetic fixtures only.

## Rationale

The reviewer can compare several angles without changing the graph or introducing identity scores. Exclude the current item and reserved evaluation groups. Reference choices belong to the open editor only.

## Reverse

Return to the single-reference viewer. This decision adds no persisted state.
