---
type: Decision
title: "Resume one saved draft per party in a separate local store"
date: 2026-12-16
state: answered
options:
  - "Resume one saved draft per party in a separate local store. Keep crops, captions, skips and export receipts. Recheck changed sources before reuse. This protects review work without adding project management."
  - "Keep multiple named drafts per party. This supports experiments with different selections, but adds draft switching, copying and history management."
  - "Keep only finished exports and receipts. Closing an unfinished session discards its review work, which makes the first release smaller."
recommended: "Resume one saved draft per party in a separate local store. Keep crops, captions, skips and export receipts. Recheck changed sources before reuse. This protects review work without adding project management."
chose: benjamin
asked: dialog
answer: "Resume one saved draft per party in a separate local store. Keep crops, captions, skips and export receipts. Recheck changed sources before reuse. This protects review work without adding project management."
---

## Question

What should VidBee remember when you return to a party’s curation work?

## Answer

Resume one saved draft per party in a separate local store. Keep crops, captions, skips and export receipts. Recheck changed sources before reuse. This protects review work without adding project management.

## Rationale

The existing gallery is rebuilt from graph facts (`apps/desktop/src/main/lib/parties/PartyStore.ts:123-137`). One separate draft can preserve work across sessions without making review part of the graph. Multiple named drafts add branching and lifecycle controls. A transient session loses edits on close. Forget and recovery must invalidate stale local state (`PartyRecovery.ts:84-116`).

## Reverse

Supersede this ruling before changing the number of drafts or retention policy. Specify migration and recovery for existing reviews and receipts.
