---
type: Decision
title: Group selection covers finished items only
date: 2026-12-24
state: answered
chose: benjamin
asked: dialog
options:
  - "Finished items only"
  - "Offer to stop active ones"
  - "Disable while active"
recommended: "Finished items only"
answer: "Finished items only"
---

## Question

What should selecting a group do while some of its items are still downloading or queued?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). Finished, failed and cancelled items are selected. Active downloads keep running and the group stays listed.

## Rationale

The recommendation matches single-item selection and cannot stop a running job by accident. Stopping active jobs from the dialog needs new handling for jobs that finish during cancellation. Disabling the checkbox would block clearing finished items from a large running group.

## Reverse

Add a separate choice to stop active downloads in the Remove dialog. Keep it off by default.
