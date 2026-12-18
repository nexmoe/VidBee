---
type: Goal
title: Verify Parties media against a working library
description: Exercise portraits, mapping batches, recovery and directory changes on an isolated desktop.
status: done
from: explorations/parties-media
carriedFrom: goals/parties-media
---

## Objective

Benjamin requested “Create a goal packet for parties-media-acceptance & see it through to completion” on 2026-12-18. Exercise the ten scenarios proposed after [the media implementation](../parties-media/SPEC.md). Identify defects and verify fixes where feasible. Record restart behavior to inform persistent mapping.

## Non-goals

Persistent queues, scheduled syncing and library health screens are separate projects. Keep the owner's application session running independently.

## Constraints

Benjamin authorized an isolated copy of real library metadata and authenticated sessions, read-only mapping and filesystem changes confined to disposable copies. Use private scratch storage, exclude credentials and identifying media from evidence, disable automatic downloads during mapping and bound network work. Use disposable fixtures for recovery, deletion, moves and restart tests.

## Acceptance

- [x] Measure the copied library and establish package identity. Record account and media scale without identifiers.
- [x] Use the Party header to choose a library image and a disk image, verify both display surfaces and check persistence after deletion and restart.
- [x] Check Instagram and OnlyFans Map all source coverage and record authenticated read-only mapping outcomes, including unavailable sources.
- [x] Exercise a paginated batch, cancellation and restart. Record completed and pending state separately.
- [x] Remove one file and a whole folder from disposable storage. Check missing coverage and explicit recovery from saved maps.
- [x] Move selected media and a linked account. Verify hashes, paths, isolation of other assets and routing of later downloads.
- [x] Run the repository checks and record observations, limitations and any unresolved defects.

## Decisions

Apply the [directory ruling](../../explorations/parties-media/decisions/2026-12-16-directory.md). The authorized copy limits live access to reading the minimum metadata and session material needed for these checks. Keep service-side effects outside acceptance.

On 2026-12-18 Benjamin chose “Record both as unavailable and finish the pass with offline route tests” after the bounded probes. See the [acceptance log](history/2026-12-18-acceptance.md) for the installed build, test fixtures and limits on what those results establish.
