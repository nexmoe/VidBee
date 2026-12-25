---
type: Plan
title: OnlyFans mapper and checker repair plan
description: Trace a missing file through verification, selection, browser release and recovery.
---

## Current blocker

No open design question. Benjamin [launched execution](history/2026-12-25-execution.md) after the planning checkpoint.

## First slice

Use the [brief’s code map](../../explorations/onlyfans-mapper-recovery/BRIEF.md#map). Delete one synthetic saved file while a check holds the browser. Verify it before the background sweep finishes, request recovery, close the dialog and observe exactly one restoration after release. Repeat with the file returned before release and expect a visible skip.

| Step | Work | Status |
| --- | --- | --- |
| 1 | Reproduce the first slice with a temporary directory and controlled clock. Capture current behavior for a delayed first response and stale completion. | done [evidence](history/2026-12-25-execution.md) |
| 2 | Define file evidence, activity and pending request schemas. Add scoped verification to reconciliation and profile reads without rewriting history. | done |
| 3 | Connect counted selection to desktop-owned requests. Preserve cancellation and results through dialog closure. Revalidate and deduplicate at release. | done |
| 4 | Show source activity and waiting time in the single-profile dialog. Cover partial and failed checks, batch controls and translations. | done [evidence](history/2026-12-25-execution.md) |
| 5 | Exercise the remaining [acceptance cases](SPEC.md#acceptance), run repository checks and record evidence and limitations. | doing |

## Decisions

Follow the [recorded choices](SPEC.md#decisions). Keep automatic checks limited to new media and track explicit selections separately so a user can leave the dialog.
