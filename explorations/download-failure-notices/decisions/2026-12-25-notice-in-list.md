---
type: Decision
title: One notice in the Home list replaces the download failure toast
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "One notice in the list"
  - "One toast that counts"
  - "Only the existing counts"
recommended: "One notice in the list"
answer: "One notice in the list"
---

## Question

What should replace the red “Download failed” toast?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). A failed download shows no toast. Home shows one line per cause under the group, with buttons to fix the cause and retry. The line stays until the cause is solved or he dismisses it.

## Rationale

One site-wide cause produced more than 1,000 toasts that said only “Download failed”. A notice names the cause once and keeps its buttons in reach. One toast that counts would still cover the list and disappear with its buttons. The existing group counts alone would not say why the downloads failed or how to fix them.

## Reverse

Show the toast again from the `download:error` handler and remove the notice.
