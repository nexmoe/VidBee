---
type: Decision
title: People and agents share one mapping queue
date: 2026-12-24
state: answered
options: ["One shared queue", "Separate agent queue", "Leave as is"]
recommended: "One shared queue"
chose: benjamin
asked: dialog
answer: "One shared queue"
decides: "goals/mcp-agent-parity#18"
---

## Question

Mapping several accounts at once runs inside the window. How should agents get it?

## Answer

Move the queue into the main process. The window and agents see and control the same runs. This replaces the 2026-12-18 choice to keep automatic downloads window-only.

## Rationale

An agent can only pause or continue a person’s run if both use the same queue. A run also survives closing or reloading the window. An interrupted run still comes back [paused](../../parties-media/decisions/2026-12-18-mapping-restart.md).

## Reverse

Give agents their own queue over the existing mapping jobs and return this one to the window.
