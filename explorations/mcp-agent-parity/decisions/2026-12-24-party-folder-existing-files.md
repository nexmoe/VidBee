---
type: Decision
title: Moving existing files is a choice when a party folder is set
date: 2026-12-24
state: answered
options: ["Choose each time", "Always move them", "New downloads only"]
recommended: "Choose each time"
chose: benjamin
asked: dialog
answer: "Choose each time"
decides: "goals/mcp-agent-parity#17"
---

## Question

What happens to the files a party already has when its download folder is set?

## Answer

Setting the folder redirects new downloads. A separate option in the same step also moves the existing files, with the verified copy that Move files uses.

## Rationale

A large library can take a long time to move, and a person may only want to redirect what comes next. The [2026-12-16 directory decision](../../parties-media/decisions/2026-12-16-directory.md) still governs Move files.

## Reverse

Make the move unconditional, or drop the option and keep Move files as the only way to move.
