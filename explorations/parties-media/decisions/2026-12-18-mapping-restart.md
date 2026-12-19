---
type: Decision
title: Restore interrupted mapping batches paused
date: 2026-12-18
state: answered
options: ["Restore it paused and show Resume, so you control when signed-in mapping restarts", "Resume running batches automatically on launch, while keeping manually paused batches paused"]
recommended: "Restore it paused and show Resume, so you control when signed-in mapping restarts"
chose: benjamin
asked: dialog
answer: "Restore it paused and show Resume, so you control when signed-in mapping restarts"
decides: goals/parties-persistent-mapping
---

## Question

After VidBee restarts, how should an interrupted mapping batch continue?

## Answer

Benjamin chose explicit Resume in the structured dialog.

## Rationale

Opening the desktop should leave authenticated mapping idle until the user resumes.

## Reverse

A later decision could authorize automatic startup for previously running batches.
