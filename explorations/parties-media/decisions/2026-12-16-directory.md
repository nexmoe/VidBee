---
type: Decision
title: Move selected files explicitly and hash new and moved images
date: 2026-12-16
state: answered
options: ["Move selected files on explicit change, hash names for new images and moved images, leave other files alone", "Keep existing files in place and only redirect future downloads, using hash names for new images", "Also rename previously downloaded images in place during background sync, even outside an explicit move"]
recommended: "Move selected files on explicit change, hash names for new images and moved images, leave other files alone"
chose: benjamin
asked: dialog
answer: "Move selected files on explicit change, hash names for new images and moved images, leave other files alone"
decides: goals/parties-media
---

## Question

How should changing a directory affect files already on disk?

## Answer

Benjamin selected the recommended explicit move in the structured dialog.

## Rationale

Moving the selected files keeps the requested group together. Redirecting only future downloads splits it. Renaming old files during scans risks breaking external references.

## Reverse

Change the policy for future writes by a new decision. Moving files back requires an explicit selection.
