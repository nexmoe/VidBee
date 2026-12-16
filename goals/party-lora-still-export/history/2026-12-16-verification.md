---
type: History
title: Verification fixes for the still export goal
description: Corrections to the source fixture, transport test scheduling and repository acceptance evidence.
date: "2026-12-16"
---

# Verification fixes

The [earlier run](2026-12-16-implementation.md#repository-checks) stopped at two timeouts and a separate containment failure. The real trainer evidence is recorded in the [reader results](2026-12-16-readers.md). This pass addresses the repository checks.

## Changes

- The [transport command](../../../package.json) runs the 181 bootstrap tests in a separate Vitest invocation before the renderer builds. Both rebuild large application graphs. The [Vitest configuration](../../../vitest.config.cjs) applies the four-worker ceiling on developer machines as well as CI. The test inventory, isolation and original timeout values stay in effect.
- The [source environment](../../../scripts/desktop-foundation/source-runner.mjs) keeps its home, temporary files and XDG directories in the owned workspace. This also gives Vitest a writable location when the caller has set XDG directories that disappear inside the test namespace.
- The [source launcher](../../../scripts/desktop-foundation/containment.mjs) leaves the surrounding temporary directory read-only. A private writable mount had let the test create a second file at the same pathname as the outside fixture. Packaged launchers still request disposable temporary storage for runtime files. The [regression tests](../../../scripts/desktop-foundation/containment.node.ts) check the source and packaged storage behaviors separately, using child processes without starting a desktop app.
- After the first 38 Node tests passed, two Overview checks reached a previously untested import. The [source harness](../../../scripts/desktop-foundation/source-harness.mjs) now resolves the frozen fixture’s actual legacy queue barrel through its TypeScript loader. The barrel and its SQL dependency import sibling TypeScript modules by their emitted JavaScript names. The expected results and the frozen fixture are unchanged.
- A later [video grouping fixture](../../../apps/desktop/test/video-library-files-d2.spec.ts) assumed directory enumeration would return the media before its captions. On a temporary filesystem the captions came first, so rejecting that specific filename left no earlier move to undo. The fixture now rejects the second move, checks that both files participated, and requires an exact inverse of the first reference update. The production grouping code is unchanged.

## Local results

| Check | Evidence |
| --- | --- |
| `bun run check` | Passed. The compiler checked 1,777 documentation examples. Strict shared standards found zero issues in 115 files. Locale checks and desktop type checks passed. All 21 Turbo check tasks used cached results. Existing lint warnings remain. |
| `bun run test` | Passed end to end with exit code 0. The final subscriptions report recorded 46 passing behavior probes, one inventory and zero interrupted probes. |
| `bun run deps:check` | Passed. Syncpack found no issues. |
| `bun run port:check` | Passed with 30 ported configurations and zero violations. |
| `bun run packets:check` | Passed for 29 documents. |
| `git diff --check` | Passed. |

The full test run used an isolated home with Bubblewrap required. The party suite passed 182 tests across 16 files. Transport passed all 181 bootstrap tests and 4,323 other tests. Services passed 52 tests. Foundation passed all 39 Node and 91 Vitest tests including the two Overview cases. The audit passed 656 Node tests across two runs and 7,264 Vitest tests.

Browser capture passed 26 audit and 299 unit tests. All 31 Turbo tasks succeeded, including 15 cache hits. The port scripts passed 26 tests. All 907 desktop tests passed together, including the rollback case fixed before that stage began. The remaining Node suites passed 5,920 and 11 tests before the final subscriptions run.

### Commit verification

The full run above included concurrent work on the SQLite page cache. That work and its additional recovery test stayed outside the commits. On an isolated copy of the staged source, `bun run test:parties` passed all 181 Vitest tests across 16 files. The Python suite again passed 42 tests with the same three skips. All six tests in `video-library-files-d2.spec.ts` passed separately. The full repository suite was not repeated on the isolated copy.

### Coverage limits

- Of the 45 Python party-library tests, 42 passed. A verbose repeat identified the three skips as [optional Instagram integration tests](../../../scripts/party-library/tests/test_instagram_comments.py#L242). The isolated system interpreter lacked `instaloader` and `gallery_dl`. Both [pinned trainer readers](2026-12-16-readers.md#application-export-verification) separately consumed A and C, matching the exported media hashes and each profile’s captions.
- Two browser audit cases and three browser unit cases require the [characterized Chromium version](../../../packages/browser-capture-legacy/test/fixtures/real-browser.ts). The host had Chromium 159 and the fixtures require 157. These cases skipped under the existing version check.
- The database and subscriptions packages skip driver-specific tests in the default pass, then run them in the borrowed and Node client passes. The per-driver runs cover 20 database and 15 subscription tests each.
- The [mounted screen and host fixtures](2026-12-16-implementation.md#controlled-evidence) exercise separate boundaries. No owner application, live profile, library media or packaged desktop session was used. The [checkpoint comparison](2026-12-16-comparison.md) is a protocol for future work. No training or likeness measurement occurred.

## Reproduction

Use the repository’s pinned Node and Bun versions. This shell setup runs in a subshell to keep the caller’s environment intact. The standards tests also locate the pinned Node executable relative to HOME, so the temporary home has a link to that one executable. The renderer fixture overlays paths reported by the Git diff. The new source files were already visible through intent-to-add.

```sh
(
  export VIDBEE_I4_NODE="$HOME/.local/share/mise/installs/node/22.23.4/bin/node"
  export PATH="$(dirname "$VIDBEE_I4_NODE"):$PATH"
  export GOMAXPROCS=4 RAYON_NUM_THREADS=4 VIDBEE_REQUIRE_CONTAINMENT=1
  export HOME="$(mktemp -d /tmp/vbc-finish-XXXXXXXX)"
  mkdir -p "$HOME/tmp" "$HOME/.local/share/mise/installs/node/22.23.4/bin"
  ln -s "$VIDBEE_I4_NODE" "$HOME/.local/share/mise/installs/node/22.23.4/bin/node"
  export TMPDIR="$HOME/tmp" XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache"
  export XDG_DATA_HOME="$HOME/data" XDG_STATE_HOME="$HOME/state"
  bun run test
)
```
