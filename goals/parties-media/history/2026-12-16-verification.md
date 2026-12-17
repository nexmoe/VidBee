---
type: History
title: Parties desktop verification
description: Test scope, user controls and remaining release checks.
---

The implementation at 87d9fb41 passed the code, dependency, packet and port checks in an isolated checkout. The Parties test stage passed 229 tests in 24 files with a temporary home and memory-backed temporary directory. Earlier disk-backed runs hit varying timeouts during SQLite writes. No test limit or assertion was relaxed.

- Choose the camera on the Party header for a library photo or a local image. A normalized JPEG lives in the Party store and survives removal of the original, restart and backup restore. Removing it reveals the previous cover or initial.
- Open Manage accounts to map every linked account. A 250-account fixture exercises pagination. The queue processes one source at a time in the current window. It reports errors and supports cancellation. Closing the window ends the batch. OnlyFans needs the creator’s linked chat to reach its six conversation sources.
- A background pass checks eight completed tasks and eight library locations at a time. Inaccessible volumes remain indeterminate. The Mapped tab can queue a replacement for a missing post whose completed task still exists. Saved profile controls also reflect confirmed deletions. Automatic downloads skip previously completed items. Expired links and signed-out sessions may still need attention.
- Select one or more tiles, or filter to a linked account and change its folder. The native picker supplies the destination. Files move individually after copy verification. The queue, transcripts and Party index follow the new location. An interrupted batch can leave previously completed moves in place. A stored destination applies to future downloads with the same source identity. A multi-image post can share one download task.
- Fresh Party images and explicitly moved images use SHA-256 names. The worker leaves pre-existing names alone. Tests cover collisions, failed queue relocation, repeated scans and destination scope.

The full repository suite, hosted checks, merge and local package verification are tracked separately from these scoped results. No personal profile or live service was used for the fixtures.

## Integration follow-up

PR #39 adds a linked-chat destination regression, bringing the Parties suite to 230 passing tests. The final code at ab5577ad passed all 21 package checks, dependency, port and packet checks. The browser capture suites passed 57 current tests and 299 legacy tests with three skips.

The root test command stopped in transport. The remaining stages were run separately. The transport reruns used the repository’s pinned Node 22.23.4 in the isolated home. Two test hosts now explicitly reject an unexpected recovery call. Public schema and file-probe examples compile. The mounted Instagram scenario caught an extra refresh during mapping. After removing it, the original inspection count and download flow passed. Both download contract checks passed. Earlier timeouts passed on retry with unchanged test limits.

## Review follow-up

All 232 Parties tests passed, including independent moves after a missing file and preservation of a copy still referenced after rollback failure. Incomplete moves are counted separately. The browser worker now finishes cleanup before returning a terminal state. The profile picker uses a private seekable snapshot for HEIF grids and FFmpeg for JPEGs with EXIF data. The HEIF and orientation branches have not been verified with real camera files.

The latest code passed the compiler, dependency, localization, packet and port checks. The download parity suite passed 5,921 tests after its fixture verified the new recovery callback separately from historical arguments. The desktop suite passed 906 of 907 tests in the combined run. All 42 download harness tests passed separately using the pinned runtime, including the one that failed in the combined run.

## Local closeout

[PR #39](https://github.com/kriegcloud/VidBee/pull/39) merged at f5a90b9372f71fdb320458ebd9b93f247acd2a5b. The primary clone fast-forwarded to that revision with the existing work preserved. The Linux package was built from a clean checkout. The installation receipt is in ~/.local/opt/VidBee/workstation-install-parties-media-f5a90b93.json. It records package hashes, test evidence, the local test patch and previous launcher targets.

All six packaged scenarios passed with synthetic data after adjusting two test expectations locally. The incoming image must be found at its SHA-256 path and retain identical bytes. A partially saved post now shows a Download button beside the file count. Keep those expectations in future packaged checks. The application archive was unchanged. The active desktop session was left alone. No live account or user library was tested.

## Portrait and packaged test follow-up

Benjamin authorized one follow-up PR on 2026-12-16 to deliver the tiled HEIC fix, the packaged test corrections and a rebuilt installation. FFmpeg assembles HEIF tiles with a complex filter graph. A separate crop pass on a bounded lossless frame preserves both halves of the test image. Synthetic regression images cover a two-tile HEIC and a JPEG with EXIF orientation 6. Pixel checks passed with the workstation and bundled FFmpeg binaries.

The packaged scenarios now check the content hash, file bytes and previous path of a newly arrived image. Partial coverage includes the Download action. All six scenarios passed against the installed PR #39 package with the corrected tests. The Parties suite passed 234 tests. One startup test exceeded its five-second limit in the root test run and passed on an isolated rerun.
