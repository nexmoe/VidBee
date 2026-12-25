---
type: Decision
title: Five site-wide failures in a row pause the rest of the group
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Pause after 5 in a row"
  - "Pause, then test by itself"
  - "Keep going"
recommended: "Pause after 5 in a row"
answer: "Pause after 5 in a row"
---

## Question

When a site refuses one download after another for the same reason, should VidBeep pause the rest of that group?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). After five failures in a row with the same site-wide cause, the rest of that group waits as paused. He fixes the cause and presses Resume. Other sites keep downloading.

## Rationale

The VSCO run kept asking a site that had already refused it, about every 0.8 seconds, and turned every waiting post into a failed one. Testing by itself would need a timer and more requests to a site that asks for a person. Keeping going repeats the same failure.

## Reverse

Remove the pause rule. Paused downloads resume through the existing Resume action.
