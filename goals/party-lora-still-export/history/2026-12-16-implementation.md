---
type: History
title: Local still export implementation and verification
description: Evidence for the curation workflow, paired export, failure handling and local verification limits.
date: "2026-12-16"
---

# Local still export verification

Benjamin [started implementation](../../../explorations/party-lora-curation/CAPTURE.md#implementation-request) after confirming the brief. This entry records the first implementation pass for the [goal](../SPEC.md).

## What runs locally

The [shared schemas](../../../apps/desktop/src/shared/PartyCuration.model.ts) and [service contracts](../../../apps/desktop/src/main/lib/parties/PartyCuration.service.ts) define a draft and one paired export. The [host workflow](../../../apps/desktop/src/main/lib/parties/PartyCuration.ts) reads the party graph without writing to it. It checks library revision and generation on each page and before completion. Preview checks the same predicate for just the requested item.

The [review dialog](../../../apps/desktop/src/renderer/src/pages/parties/PartyCuration.tsx) opens on a person’s page. Choose the candidate and compare it with an optional reference. Save a review, skip it, reserve its group or approve the displayed crop and both captions. The approval controls bind the edit to the rendered PNG digest. The export section shows coverage, source names, crop geometry, use and both targets. One permission confirmation covers this exact material and use. The operator chooses a new destination.

The [draft driver](../../../apps/desktop/src/main/lib/legacy/PartyCuration.driver.ts) stores versioned JSON under the separate local party-curation directory. It identifies a managed database replacement by its filesystem identity because a restore can preserve generation. Resume checks the source versions, verdict version, origins and locations. The [rendition driver](../../../apps/desktop/src/main/lib/legacy/PartyRendition.driver.ts) checks the opened file, path stamp and SHA-256, then pipes bytes to FFmpeg. The [paired writer](../../../apps/desktop/src/main/lib/legacy/PartyTrainingExport.driver.ts) verifies the staging tree, reserves a fresh destination, verifies copies and rechecks sources. The final manifest marks a complete pair. The private receipt keeps source paths, provenance, split, confirmation, approved edits, recipe hashes and the manifest outside the trainer directories.

## Controlled evidence

| Check | Observation |
| --- | --- |
| [Party and export fixtures](../../../apps/desktop/test/parties/PartyCuration.spec.mjs) | Real isolated SQLite, synthetic media and FFmpeg. The party host paged 54 eligible items and inspected only C for a C preview. A and B collapsed to one content ID with both origins. Negative, unjudged, offline, excluded, wrong-party, unhashed and video fixtures stayed out. |
| Review and separation | Both judgments on C survived the crop. Reference removal kept the same approved material. A deliberately wrong caption stayed pending on G. The original post caption, library revision and source hashes stayed unchanged. Trigger duplication, over-budget captions, unresolved group photos, a shared session and a screenshot matching F only after cropping all blocked export. |
| Recovery | Reopen preserved saved work. Another party saw no reviews. Stale draft versions failed. Advancing the answer version while retaining the positive verdict required review. A same-generation managed restore invalidated approvals. Removing C and advancing generation removed the affected receipt while preserving an A-only receipt. |
| Publication | An existing empty directory stayed empty. A retry reused confirmation, while changed crops or use required renewal. The single-group receipt carried “no independent evaluation set”. Tests rejected a changed source during the destination callback, extra files, duplicate stems, stale cache data and missing or changed captions. A simulated cancellation after both copies and before the manifest removed the partial pair. |
| [Mounted review test](../../../apps/desktop/test/parties/PartyCurationScreen.spec.mjs) | In happy-dom with a controlled RPC client, the dialog showed the group and quality warnings, made A available as a reference, withheld reserved F, submitted C with its preview digest, required confirmation and displayed the returned export location. |
| [Both pinned readers](2026-12-16-readers.md#application-export-verification) | Both readers returned A and C in the controlled export with matching bytes and profile-specific captions. The private receipt identified both profiles and all four configuration files. See the [future comparison protocol](2026-12-16-comparison.md). |

## Limits

The operator judges subject identity, separation and factual caption accuracy. The app compares difference hashes on reviewed originals and crops. Unmeasured files still rely on recorded post and session links. A similarity flag can be wrong. The full candidate list is assembled after 48-item database reads and similarity work grows quadratically with the measured set. No live-library scale claim follows from these fixtures.

Exposure and detail are whole-crop indicators. The 4,000 and 480 UTF-8 byte ceilings are conservative review limits. No model tokenizer was run. The H3 process fragment and Krea dataset settings are loader inputs. They do not supply weights or a complete training job. The warning for a missing independent set carries no likeness result. External exports cannot be recalled by forgetting a source. A hard process crash can leave a directory without a manifest. Such a directory is incomplete and retries must use a fresh destination.

Verification used isolated fixtures only. No owner application, profile, live media, production export, packaged desktop session, training or generation was involved.

## Repository checks

These are the initial results from 2026-12-16. See the [follow-up verification](2026-12-16-verification.md) for the fixes and subsequent runs.

The isolated test runs used temporary home and XDG directories and the repository’s Node 22.23.4 for the renderer fixtures. The renderer harness overlays files from the Git diff. New application and test files were marked with Git intent-to-add so the fixture included the same code as the checkout. No contents were staged. Three existing party recovery test literals gained numeric separators to satisfy the existing lint rule. Their values and assertions are unchanged.

| Command | Local result |
| --- | --- |
| `bun run check` | Passed. The compiler checked 1,777 documentation examples. Strict shared standards found zero issues in 115 files. Existing warnings remain. |
| `bun run deps:check` | Passed. |
| `bun run port:check` | Passed with 30 ported configurations and zero violations. |
| `bun run packets:check` | Passed for 28 documents. |
| `bun run test:parties` through `bun run test` | Passed 182 tests in 16 files. Python discovered 45 party-library tests, with 42 passing and three skipped. |
| `bun run test:services` | Passed all 52 tests separately. |
| `bun run test:foundation` | The standalone run passed 37 of 38 Node tests. The existing [containment assertion](../../../scripts/desktop-foundation/containment.node.ts) expected an exception for a write outside its scratch workspace and did not get one. The runner stopped before the remaining foundation stage. The containment rules and tests are unchanged. |
| `git diff --check` | Passed. |
| `bun run test` | The initial run passed Parties, then stopped in transport with 4,502 of 4,504 passing. The two five-second timeouts in [bootstrap activation](../../../apps/desktop/test/bootstrap-activation-i3a.spec.mjs) both passed in a focused rerun at their original timeout. All renderer parity and documentation tests passed in the aggregate run. Later suites did not run through that command. |

To reproduce the focused rerun with the installed Node version and isolated test home, run from the repository root.

```sh
export VIDBEE_I4_NODE="$HOME/.local/share/mise/installs/node/22.23.4/bin/node"
export PATH="$(dirname "$VIDBEE_I4_NODE"):$PATH"
export HOME="$(mktemp -d)"
export XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache" XDG_DATA_HOME="$HOME/data" XDG_STATE_HOME="$HOME/state"
export TMPDIR=/tmp GOMAXPROCS=4 RAYON_NUM_THREADS=4 VITEST_MAX_WORKERS=1
bunx --bun vitest run apps/desktop/test/bootstrap-activation-i3a.spec.mjs -t 'activated cold media|compiled ipc reevaluation'
```

The repository test gate was open at this point. The [verification history](2026-12-16-verification.md) continues from these failures.
