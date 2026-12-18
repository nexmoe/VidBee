---
type: Goal
title: Resume an interrupted Map all batch
description: Preserve source progress, failures and download choices across desktop restarts.
status: done
from: explorations/parties-media
carriedFrom: goals/parties-media-acceptance
---

## Objective

Benjamin requested “Create a goal packet for parties-persistent-mapping & see it through to completion” on 2026-12-18 after the [acceptance run](../parties-media-acceptance/history/2026-12-18-acceptance.md) lost pending work after two of 63 accounts. Keep a single desktop batch for linked Parties and individual Map all commands.

## Non-goals

Scheduling, concurrent batches, provider authentication changes and a headless service are separate projects. Existing mappers retain ownership of within-source pagination.

## Constraints

Start with the restart regression in ProfileMapQueue.spec.ts. Keep the existing serialized worker and browser session release order. Use isolated tests without touching live profiles. Store minimal queue state locally and clear it on successful completion or cancellation.

## Acceptance

- [x] Recreate the worker mid-batch and verify paused restoration with no requests before Resume.
- [x] Exercise pause, resume, cancellation and failed-source retry without repeating completed sources.
- [x] Check browser download recovery and enforce both initial and current auto-download choices.
- [x] Expose controls and translated feedback in the shared status view.
- [x] Run packet, desktop and repository checks and record outcomes.

## Decisions

[Restore paused](../../explorations/parties-media/decisions/2026-12-18-mapping-restart.md) so authenticated sessions only reopen on request.
