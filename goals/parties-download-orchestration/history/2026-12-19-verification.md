---
type: History
title: Download orchestration verification
description: Scope, durability, workload and installation evidence.
---

The implementation starts from fork main at `ebc1fdf0`. Tests use disposable data. Confirming a plan grants permission for the selected queue entries. A restart requires an explicit resume before further admission.

## Implementation and local evidence

Schema 10 adds media classification to saved mappings and separate tables for batches and their reviewed items. The planner uses Library Health coverage. Missing receipts use their historical file sizes where reliable. Mixed or unknown posts are excluded from type-specific selections. A provider may replay a whole gallery for a single missing file. Independent browser media IDs each consume one slot.

Previews are scoped to a client and session, expire after five minutes and never enqueue work. The store retains at most eight previews. Confirmation reserves unique identities. The worker rotates among batches and accounts, admitting at most four outstanding queue tasks across batches. Storage and ownership are rechecked before admission. Cancelling stops further additions and leaves admitted work with the queue. Restart pauses outstanding batches. Retry targets failed items.

The desktop Parties suite passed 294 tests. All 45 Python reader tests passed in the environment with optional providers installed. The real SQLite workload contained 50,000 mapped posts, including 5,000 present and 5,000 missing. Preview returned 45,000 eligible rows without queue changes. After confirmation, interruption and cancellation, four active tasks remained under queue ownership and 44,996 pending items were skipped. A second 50,000-item workload verified a small account gets a first-round turn. Two overlapping lists of 100 browser media IDs produced 100 reservations, four active tasks and 96 pending.

The code, port ownership, dependency, staged-file and translation checks passed with Bun 1.4.4 and Node 22.23.4. All 14 locales include 50 new strings. MCP fixture tests cover listing, preview, confirmation, replay rejection and batch control.

## Packaged candidate

The unpacked Linux candidate with application archive SHA-256 `fd9974d6ef5d7e3a991466361ce66ab900f333e2e33d29b20ef78b3dc8b86085` passed 12 isolated journeys. These cover the six original Parties scenarios, Library Health and restart, curation and restart, and download planning and restart. The two new journeys select 128 synthetic X images, exclude a video, verify no admission during review, check each admitted URL against the saved plan and require Resume before a further task appears.

The downloader was deliberately disabled. Existing tasks can occupy all four slots while the queue retries them. The test waits through that backoff and waits for idle transfers before requesting a normal quit. The curation and measurement fixture builders now include migration 10. Both fixture suites passed 12 tests in total. No live provider, personal session, running owner application or real media library was used.

The complete repository test command passed, including the subscriptions characterization. The final Parties and packaged fixture suites also passed separately after the browser admission and fixture adjustments.

## Delivery

[PR 52](https://github.com/kriegcloud/VidBee/pull/52) merged as `26aa49924f3c42508a22c0b17ac428eb01e6eb7f`. The hosted CodeRabbit check was neutral due to its review limit. The primary clone fast-forwarded with unrelated edits preserved.

The Linux x64 rebuild produced an AppImage, AppDir and Debian package. The packaged speech runtime check passed. All 12 isolated journeys passed again against the merged build. The AppImage and installed AppDir share archive SHA-256 `e6eb5644de3db3c8419b0ce3d5d45d7ac98c98f6c276813e1a80cd1282cd62ca`. The collection environment passed 40 reader tests and skipped five optional tests. The full reader environment passed all 45.

The installation receipt is `~/.local/opt/VidBee/workstation-install-download-batches-26aa4992.json`. Launcher, archive, manifest, executable and desktop entry hashes, rollback links and desktop entry validation passed. The previous launchers remain under `~/.local/opt/VidBee/backups/pre-download-batches-26aa4992`. The installed build takes effect on a fresh launch.
