---
type: Decision
title: Resume also retries the posts that failed for the same reason
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Retry them too"
  - "Only the waiting posts"
  - "Two buttons"
recommended: "Retry them too"
answer: "Retry them too"
---

## Question

What should Resume do with posts that already failed for the reason that paused the group?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). One button continues the waiting posts and retries those that failed for this reason. Posts that failed for another reason stay failed. The group pauses again after five more failures.

## Rationale

Once the cause is fixed, the failed posts need the same treatment as the waiting ones. Resuming only the waiting posts would leave a second step to remember. Two buttons would make the notice busier for a choice that rarely differs.

## Reverse

Make Resume continue only paused posts. The group header keeps its own retry button.
