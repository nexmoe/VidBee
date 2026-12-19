---
type: Goal
title: Parties Library Health
description: Check local coverage and preview recovery from existing mapped download receipts.
status: active
from: explorations/parties-media
carriedFrom: goals/parties-persistent-mapping
---

## Objective

On 2026-12-19 Benjamin requested “Create a goal packet for parties-library-health & see it through to completion.” Give a library owner a way to find and recover externally deleted downloads without mapping the account again. Budget one desktop change and one delivery PR. Start with a mapped gallery in a disposable library and remove one member.

## Non-goals

Remote inventory discovery needs authenticated mapping and stays with Map all. Provider-specific file slicing is deferred because a saved queue input can represent an entire gallery. Automatic recovery could start unwanted downloads and is excluded.

## Constraints

Use existing evidence, judgments and queue identities. Keep filesystem probes paced and conservative on unconfirmed volumes. Isolate tests from the workstation profile and running desktop.

## Acceptance

- [x] Library Health shows global mapped coverage.
- [x] The Party view narrows counts to the selected owner.
- [x] Account and source summaries distinguish listings.
- [x] A scan detects one externally deleted file.
- [x] A scan detects a deleted directory.
- [x] Partial galleries list missing members.
- [x] Coverage distinguishes never downloaded, uncertain, unavailable and confirmed missing.
- [x] Recovery uses saved receipts without remapping.
- [x] Recovery preserves Party associations and judgments.
- [x] Preview scopes include member, post, source, account, Party and library.
- [x] Preview requires explicit confirmation before queue admission.
- [x] Active replacements are excluded and failed replacements can retry.
- [x] Background and requested checks use the same evidence rules.
- [x] Scans expose bounded work, progress, pause and resume.
- [x] Restart restores interrupted scans safely and invalidates previews.
- [x] All desktop locales pass bun run check:i18n.
- [x] Packet, test, dependency, port and code checks pass.
- [x] Packaged Linux journey passes with disposable media.
- [ ] Merge one fork PR, fast-forward main and verify the installed Linux rebuild.

## Decisions

Retain [explicit moves](../../explorations/parties-media/decisions/2026-12-16-directory.md) and [user-controlled resume](../../explorations/parties-media/decisions/2026-12-18-mapping-restart.md). Count mapped posts in coverage and unique saved tasks at confirmation.
