---
type: Decision
title: A toast only answers something the user just did
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "All background toasts"
  - "Only failed downloads"
  - "Nearly all toasts"
recommended: "All background toasts"
answer: "All background toasts"
---

## Question

Which toasts should this change cover?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). Failed downloads and automatic downloads after mapping stop using toasts and show in the list. Toasts that answer a click, such as “URL copied”, stay.

## Rationale

A background event can happen at any time and any number of times, so a toast for it interrupts and piles up. Changing only failed downloads would leave the automatic download toasts. Removing nearly all toasts would take away the only reply to actions such as copying a link.

## Reverse

Restore the toast at the background event concerned. Action toasts are unaffected.
