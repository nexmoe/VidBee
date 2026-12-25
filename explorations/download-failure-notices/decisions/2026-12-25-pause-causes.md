---
type: Decision
title: Any repeated reason pauses a group unless it concerns one post
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Any repeated reason"
  - "Only known site blocks"
  - "Browser check and sign-in"
recommended: "Any repeated reason"
answer: "Any repeated reason"
---

## Question

Which reasons count toward the [pause after five failures in a row](2026-12-25-pause-after-five.md)?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). The same error five times in a row pauses the group, even one VidBeep has never seen. Errors about a single post, such as deleted or private, do not count.

## Rationale

The Cloudflare browser check that started this work matches none of the error rules, so a fixed list would have missed it. A list limited to the browser check and sign-in would also let a full disk or a lost connection fail every remaining post.

## Reverse

Count only the categories that the classifier names as site-wide.
