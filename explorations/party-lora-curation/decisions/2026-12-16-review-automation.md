---
type: Decision
title: "Assist manual review without requiring a model"
date: 2026-12-16
state: answered
options:
  - "Assist manual review. VidBee groups duplicates, flags technical issues and shows coverage gaps. I choose the subject, approve crops and edit captions. This proves the workflow without a model dependency."
  - "Include local model suggestions. VidBee proposes subject regions and captions for my approval. This adds model setup, licensing and accuracy tests to the first release."
  - "Automate routine selections. VidBee approves high-confidence examples and sends me exceptions. This requires calibrated thresholds and a measured error budget before export."
recommended: "Assist manual review. VidBee groups duplicates, flags technical issues and shows coverage gaps. I choose the subject, approve crops and edit captions. This proves the workflow without a model dependency."
chose: benjamin
asked: dialog
answer: "Assist manual review. VidBee groups duplicates, flags technical issues and shows coverage gaps. I choose the subject, approve crops and edit captions. This proves the workflow without a model dependency."
---

## Question

How much should VidBee automate in the first still-image release? All options keep the verified `appears` rule and require both trainer exports.

## Answer

Assist manual review. VidBee groups duplicates, flags technical issues and shows coverage gaps. I choose the subject, approve crops and edit captions. This proves the workflow without a model dependency.

## Rationale

A party verdict applies to a whole file. The same item can have positive verdicts for two people (VidBee `apps/desktop/test/parties/PartyStore.spec.mjs:1098-1117`). Manual subject review plus deterministic checks keeps this handoff testable without a trained detector. Model suggestions add dependencies and automatic acceptance needs independent error measurements ([review](../research/09-review.md)).

## Reverse

Supersede this decision and update the review contracts, fixture and acceptance criteria before changing who can approve a sample.
