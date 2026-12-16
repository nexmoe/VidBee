---
type: Decision
title: "Allow both exports with an explicit warning when no independent evaluation set exists"
date: 2026-12-16
state: answered
options:
  - "Allow both exports with a visible “no independent evaluation set” warning in the UI and receipt. Keep the set useful without claiming a likeness result."
  - "Block both exports until I reserve an independent group. Every exported set will support evaluation, but small collections may be unusable."
  - "Let me choose per export after reviewing the missing group. Record my choice in the receipt and require a fresh decision if the selection changes."
recommended: "Allow both exports with a visible “no independent evaluation set” warning in the UI and receipt. Keep the set useful without claiming a likeness result."
chose: benjamin
asked: dialog
answer: "Allow both exports with a visible “no independent evaluation set” warning in the UI and receipt. Keep the set useful without claiming a likeness result."
---

## Question

If every approved photo comes from one related group, should VidBee still export the training set?

## Answer

Allow both exports with a visible “no independent evaluation set” warning in the UI and receipt. Keep the set useful without claiming a likeness result.

## Rationale

A trainer can consume valid files even when a single related group cannot support an independent test. The warning retains utility. Blocking guarantees evaluation material and an override adds a review step. No option moves duplicates across splits. See [the review on leakage](../research/09-review.md#reconciliations).

## Reverse

Supersede this rule and change publication checks, receipts and the one-group fixture together.
