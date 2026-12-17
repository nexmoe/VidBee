---
type: Goal
title: Manage Party pictures, maps and local media
description: Connect profile selection and bulk mapping to recoverable on-disk media.
status: active
from: explorations/parties-media
---

## Objective

Benjamin’s direct request on 2026-12-16 opens this goal for all four Parties features in one mergeable PR, followed by merge, primary clone fast-forward, build and local installation. The supplied screenshots show the profile header and list, linked accounts, saved Instagram selections and OnlyFans mapper.

## Non-goals

No remote publication of photos, authentication changes, automatic redownloads of deleted files or background rename of the existing library.

## Constraints

Keep saved maps, guard against collisions and inaccessible storage, preserve unrelated work and leave the live profile and application untouched.

## Acceptance

- [x] Parties list and header reflect a library photo or disk upload after reopening.
- [x] Manage accounts queues a large batch. Map all covers each mapper’s supported locations.
- [x] Filesystem tests prove a missing download can be selected again from saved maps.
- [x] Move tests prove selected media and account destinations follow the directory decision.
- [ ] Run bun run packets:check, check, test, deps:check and port:check.
- [ ] Verify the merged revision, fast-forward, Linux build and installation receipt.

## Decisions

See the [directory ruling](../../explorations/parties-media/decisions/2026-12-16-directory.md).
