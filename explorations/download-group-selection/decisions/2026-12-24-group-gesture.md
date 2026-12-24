---
type: Decision
title: Select a group with a checkbox on its header
date: 2026-12-24
state: answered
chose: benjamin
asked: dialog
options:
  - "Checkbox on header"
  - "Click header selects"
  - "Right-click menu only"
recommended: "Checkbox on header"
answer: "Checkbox on header"
---

## Question

How should a whole group be selected on the Home list?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). The checkbox appears on hover, stays visible while anything is selected and shows a dash for a partial selection. Ctrl+click on the header does the same. Right-click opens the existing bulk menu. A plain click still expands or collapses.

## Rationale

The recommendation matches the item rows and leaves the current click alone. Selecting on a plain click would let a stray click replace the selection. A menu alone is hard to discover and slow for several groups.

## Reverse

Remove the selection wrapper from the list. The headers and item selection work without it.
