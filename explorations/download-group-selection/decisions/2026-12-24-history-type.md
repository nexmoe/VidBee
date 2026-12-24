---
type: Decision
title: The frozen history type admits the exact file list
date: 2026-12-24
state: answered
chose: benjamin
asked: dialog
options:
  - "Amend the freeze"
  - "Use a separate call"
  - "Drop multi-file deletion"
recommended: "Amend the freeze"
answer: "Amend the freeze"
---

## Question

Deleting every file of an item needs its exact file list in the window. May the history type, which the port freeze pins, gain that field?

## Answer

Yes. The pinned type gains the optional field `memberPaths`, recorded in the [plan amendments](../../../docs/effect-port/PLAN.md).

## Rationale

The field is read-only and adds no call. Reading the list through the Parties connection would have left the type alone but made Home deletion depend on the Parties service. Dropping the feature would contradict the [file ruling](2026-12-24-delete-all-files.md).

## Reverse

Remove the field from the pinned type and the shared models. Deletion then covers only the first file of a multi-file item.
