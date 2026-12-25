---
type: Decision
title: The cookie setup window opens only from its button
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Only from the button"
  - "Keep opening it once"
recommended: "Only from the button"
answer: "Only from the button"
---

## Question

Should the cookie setup window still open by itself at the first download that needs a sign-in?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). The window opens when he presses “Set up cookies” in the notice or on the failed download.

## Rationale

A window that opens by itself interrupts more than the [toasts he removed](2026-12-25-background-toasts.md). Opening it once helps a new user find the fix sooner, but the button now stays visible until the cause is solved.

## Reverse

Open the window again at the first sign-in failure of each app run when no cookies are set up.
