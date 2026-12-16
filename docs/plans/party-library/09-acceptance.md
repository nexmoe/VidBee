# Acceptance and recovery for Parties

These are implementation tests for the [action plan](07-action-plan.md).
They distinguish existing evidence from work that still needs a running
candidate. Use only synthetic data in temporary profiles. Do not inspect
a personal library, launch the installed app or contact a live site.

## Fixture

Build one reproducible fixture with isolated app data, controlled time,
a real temporary media tree, and a second visible window. Provide saved
profiles, task and subscription records, a read-only social SQLite manifest
and a browser JSON result. Keep a byte-for-byte inventory of original files.
Use fake network and queue observers that fail an unexpected passive call.

| Record | Inputs | Expected observation |
| --- | --- | --- |
| Northline, Rei, Sol | Collective with Instagram and X, two people without accounts | Only Northline starts with source membership. Add an organization and a second same-site account in separate cases. |
| Stage set | Two distinct stills A and B. Give the second file an independent member ID. Put unrelated Z beside it. | Open B by item identity, even when the task points to A. Z stays outside. Repeat without proof for B and expect partial coverage. |
| Show recap | X discovery of a byte-identical copy of A | One verified item A with two paths and two sources. Also try multiple listings with a single physical path. |
| Soundcheck | Video C with a person visible near the end | One whole-video answer. Add an audio-only track in a separate variation. |
| After hours | Saved map entry with no downloaded file | Four mapped posts total, three with saved files. Four saved occurrences, three distinct items. |

**W2 variant.** Swap the source sites of Stage set and Show recap for the
first viewer proof. Put A and B under a single supported X post prefix in
the manifest, plus Z under an unrelated prefix. Instagram contributes the
single-file recap. This can identify B with the current readers. In W3,
restore the original example and prove that P1 supplies Instagram's B.
Keep a negative case where the only evidence is an Instagram count and
the first path. Those two facts alone must never produce B.

Use real files and compare bytes, not filenames. Keep an independent
expected set for each case. Vary the order of source reads, repeat a
snapshot and compare sets again. The [interactive walkthrough](mockups/party-library.html)
is a reference for the basic flows. It supplies no proof of persistence,
IPC, hashing, viewer navigation or recovery.

## Acceptance matrix

| Test | Exercise and pass condition | Decisions | Work |
| --- | --- | --- | --- |
| T1 | Run all 20 [membership scenarios](examples/membership.sql) against the actual store and compare the item IDs in each filter and count. Repeat after rebuilding derived rows. No extra sources, missing appearances or duplicate tiles. | D1, D3, D8, D12, D13, D19, D20 | W0, W2, W5, W9 |
| T2 | Run a supported case and a counterexample for every [source family](08-contracts.md#source-matrix). Reject Instagram post-as-profile and X `i`. Reverse two listings, test invalid paste, same-site accounts, batch duplicates, conflicting claims and an incomplete map. Attach or dismiss selected uncertain rows and replay twice. | D3, D4, D5, D6, D11 | W0, W2, W6, W7 |
| T3 | First use, concurrent opens, shutdown, WAL snapshot, corrupt or locked file, missing store after prior use, newer schema, failed upgrade and a restored older schema. Preserve operator decisions and evidence even after tasks are gone. | D4, D14, D15, P2 | W1, W8 |
| T4 | Check group keys, missing-handler detection, old connect replies, reduced and complete mounts, reload, two windows, forged hidden capture call and failed store. Existing Home, download, subscription and transcript paths still start. No legacy surface or lab dependency change. | D4, D15, D16 | W1, W9 |
| T5 | Open B, navigate next and previous, change a transcript tab, go Back. Clear fixture history after indexing, restart, open B and play C without their tasks. No recreated task or transcript. Exercise clearing before indexing separately. | D1, D9, D14, D18 | W2, W4 |
| T6 | Compare absent, malformed, future-version and valid source context on manual profile and subscription admissions, retries, X deduplication and category jobs. Exercise both gallery branches and the [report races](#report-lifetime). | D7, D9, D14, D17, P1, P3 | W3, W7 |
| T7 | Hold hashing, order a review, change a path mid-read, hard-link and move a video, edit metadata, replace a file, remove and return a volume. Verify exact copies collapse, changed versions need a new answer and unavailable files retain their facts. | D8, D12, D17, D20 | W4 |
| T8 | Name and kind suffice. Set and clear a cover, add a reference, confirm Rei and Sol on A, clear Rei, mark Northline absent on B, judge C once and reject an audio judgment. Hold focus across collapse. Concurrent verdicts require a refreshed answer. | D1, D3, D8, D9, D10, D13 | W5 |
| T9 | Race two claims, move an account, unlink the last source, join a rename, split a recycled handle and undo after another correction. Preserve original observations, per-party answers and current owner integrity. | D3, D5, D6, D11, D12 | W6 |
| T10 | Visit rail, Home and Subscriptions. No shortcut on RSS or an ambiguous source. Open Mapped with empty, partial and complete data. Count zero remote reads, inspector launches and enqueues before explicit action. Exercise the one launcher with auto-download on and off. | D1, D2, D5, D18 | W7, W9 |
| T11 | Exclude A for one party and reverse it. Preview forget including other parties and references. Add a copy before confirming to force re-preview. Interrupt deletion, restore, resume a stale scan, then clear the ignore entry. Require the [recovery outcomes](#recovery-and-rollback). | D8, D14, D15, D19, D20, P2, P3 | W8 |
| T12 | Exercise deep paging, tied timestamps, one hot item with thousands of origins, moving cursors, interrupted indexing and ignored candidates under concurrent download load. Report the [resource checks](#resource-checks). | D1, D2, D8, D16, D17, D20 | W4, W9 |
| T13 | Run the packaged journeys, existing regression gates, keyboard and locale checks. Confirm visible focus, named controls, long labels, singular and plural counts, narrow windows and no appearance action invoking triage or deletion. | D1, D2, D9, D10, D16, D18 | W9 |

## Report lifetime

Compare queue IDs, arguments, destinations, priorities, group limits,
ordering, output shapes, retry decisions and public events to the control.
Only the optional source value differs on supported new inputs. Assert
that old rows remain untouched. Inject a disabled or throwing sink, a
full buffer, cancelled success, failed output probe, persistence failure,
a stale attempt with the same number, duplicate frames and shutdown.

| Order of events | Expected result |
| --- | --- |
| Download without a link, restart with task, then link | Recover the additional paths and promote evidenced members. No background hashing before the link. |
| Download without a link, remove history, then link | Pending paths are inaccessible and purged. Independent existing evidence can still qualify. |
| Link, commit evidence, clear history, then unlink | Keep indexed observations and judgments. Remove only source-based membership. |
| Crash before or after promotion, remove a parent task, deliver a late report | Recover all committed members exactly once. Missing task-bound evidence stays unavailable. A late callback cannot reconstruct it. |
| Store offline during removal, then reopen | Confirm task liveness before serving staging. Purge orphaned reports, retain previously promoted records. |

## Resource checks

Start with 100,000 distinct items, 250,000 source associations, a heavily
shared item with 10,000 sources, many identical sort times and one large
video. Exercise a cold open separately from reopening an indexed party.
Run with and without ignore entries and with a controlled active download.
Measure first and deep pages, thumbnail requests, queue responsiveness,
main event-loop stalls, peak memory, bytes read, SQL plans and emitted
response sizes. Record hardware and dataset parameters with the result.

These are **proposed starting budgets** for W4 and W9. They are targets to
test on the candidate. Keep the workload fixed when explaining a change.

| Measure | Starting target |
| --- | --- |
| Indexed Library page | 48 summaries. Across at least 30 warm runs, p95 under 250 ms from request through rendering the first rows. Record cold startup and thumbnail completion separately. |
| Paging | At most 100 rows and 256 KiB encoded per page, including deep and high-fanout cases. No unbounded map, source array or preview payload. |
| Responsiveness | No synchronous hashing in the main event loop. Aim for p95 below 16 ms per main SQL batch and no indexing stall over 50 ms. Split work or change the query if exceeded. |
| Verification | Begin with one reader and 1 MiB chunks. A review goes ahead of the next background chunk. No new reader after cancellation. Record wait for the in-flight read separately. |
| Progress | At most two progress refreshes per second per active view. Byte ticks do not reset pagination. No linear increase in renderer memory after repeated page visits and disposal. |
| Isolation | Zero network or download side effects from passive browsing. Verify unchanged queue limits and successful transfers with the reader enabled, starved or failing. |

A planning probe used integer-only in-memory SQLite tables on this host.
For 100,000 items, 250,000 source relationships and 30,000 positives, a
union followed by sorting needed a temporary sort tree on both sampled
pages. A precomputed ordered index yielded the same 48 IDs with a covering
index search. That motivates the [read projection](08-contracts.md#store-and-query-rules).
It says nothing about renderer speed, index maintenance, disk I/O or the
owner's library. Measure those costs before finalizing the projection.

## Recovery and rollback

**Prepare a recovery point.** Use a private directory under
`userData/party-recovery/` for VidBee-managed snapshots. Include the
database schema version and a store-wide recovery generation. Keep a
validated pre-upgrade copy until the new version can be reopened, subject
to P2. Use a consistent SQLite backup that accounts for WAL. Exclude
task-bound staging and disposable caches before making a snapshot
available. References point to indexed stills. A snapshot does not copy
the media. Include this durable store and ignore protection in the profile
backup instructions alongside the existing VidBee backup procedure.

**Prove the upgrade.** On disposable profiles, test first creation,
migration, restart and interrupted upgrade. Check SQLite integrity, foreign
keys, schema compatibility, representative counts and operator decisions.
A missing file after prior initialization is a recovery state. Do not
replace an unreadable store silently. Handle storage failure locally and
allow the rest of VidBee to work while the operator retries or restores.

**Make forgetting recoverable.**

1. Resolve the current bytes and validate the impact token. If an item
   has never been verified, require verification before a global forget.
   A verified missing item can be addressed by its known digest. Disclose
   incomplete coverage and suppress unverified arrivals until checked.
2. Serialize forget, backup, restore and clearing an ignore. Before
   committing, durably block managed restores with a store-wide marker
   outside the database. It records no item details. If the database is
   subsequently lost, an older snapshot cannot silently become eligible.
   In one transaction install the digest, advance the recovery generation, remove
   the indexed content and its associations, remove affected undo data and
   flag cleanup. Preserve unrelated source members, claims, original files,
   saved maps and download history.
3. Invalidate stale worker results, open views, preview tokens, known
   matching pending paths and derived thumbnails. Block every older
   managed snapshot from restoration immediately. Retire affected managed
   copies and temporary recovery files and make a fresh consistent copy
   of the remaining library. Remove the restore block only after verifying
   the current generation and cleanup. On interruption, reconcile the
   marker with the last committed generation or keep restoration blocked
   if it cannot be established. Show pending cleanup until it succeeds.
4. Kill the disposable test process before and after each commit or file
   swap. Before commit require the old state intact. After commit require
   suppression even on restart. Check other windows, stale jobs, rescan,
   an unlinked report promoted later and a file rewritten at the old path.
   An exact match stays ignored until explicitly cleared. Clearing permits
   discovery without restoring reviews or metadata. A byte-different
   replacement needs its own judgment.

**Restore without undoing a forget.** Stop library work, stage the restore
out of view and verify schema and integrity. Apply the current authoritative
ignore set and scrub matching records before serving or rebuilding anything.
Never automatically use a superseded recovery generation. If an external
copy is older than the available protection, or its generation or later
ignores cannot be verified, warn before proceeding with that recovery.
VidBee cannot sanitize external copies it does not control. Verify a
staged restore, close handles, swap with a recoverable previous state,
reopen and refresh derived views. Reconcile staging only with live tasks.
Never rebuild human decisions from today's queue.

**Rollback.** Disable the feature entry points and observer, stop library
workers and retain the current store. Confirm earlier VidBee still opens
its own database and ignores the new file. Use a compatible, validated
snapshot only when a party-aware version needs it. Preserve later forget
protection. If no safe compatible copy exists, keep Parties unavailable
and leave downloads usable pending recovery. Do not down-migrate the
task database, delete media or restore unrelated profile data.

## Run the gates

For each change add focused `@effect/vitest` tests and run them with
`bunx --bun vitest run` and explicit paths. Register new suites in the
owning test recipe. Keep the existing [desktop tests](../../../apps/desktop/test)
as regression coverage. Include foundation transport and adoption, queue
host, history, social media file selection, renderer bindings, playback and
subscription checks. Do not weaken a timeout or replace a frozen expectation.

Run from the VidBee root for integration and handoff.

```sh
sqlite3 -init /dev/null -header -column :memory: < docs/plans/party-library/examples/membership.sql
bun run check:i18n
bun run check
bun run deps:check
bun run port:check
bun run test
```

For the release candidate follow the [offline golden instructions](../../effect-port/GOLDENS.md)
and [foundation packaged harness](../../../scripts/desktop-foundation/README.md).
Build the CLI, extension and unpacked candidate with the repository's Bun
scripts. Run `bun run test:golden` against that build and
`bun run test:foundation:packaged` with the candidate manifest, archive hash
and isolated scratch directory. Include the visible and hidden binding
proof. Add Parties journeys for W2, W5, W7 and W8 to the isolated harness.
Run existing cases without re-recording them. A missing harness prerequisite
is an unproven gate. Keep the network isolated.

Record revision, schema version, fixtures, command results, measured budgets,
skips and recovery outcomes per work package. Keep raw traces, snapshots
and profiles in private scratch. Publish only synthetic results in the
repository. Local source checks, packaged proof and a later installation
are separate milestones.

## Planning baseline on 2026-12-16

Checked the plan at VidBee `69ffc45c`. The dependency graph reaches all
ten work packages from the final gate. The matrix covers D1–D20 and P1–P3.
The existing 20 membership examples passed in SQLite and Bun. Seven deliberate
query changes each failed at least one case.

The existing repository passed `bun run check`, `bun run check:i18n`,
`bun run deps:check` and `bun run port:check` with existing warnings and
cache use. The combined `bun run test` invocation stopped on a five-second
timeout in [the transcript playback test](../../../apps/desktop/test/renderer-transcript-playback-hooks.spec.ts)
at line 694. The file passed all ten tests in isolation. The same 59-file
desktop segment passed all 907 tests with one Vitest worker. The remaining
three stages then completed separately, including 5,912 desktop checks,
11 session and capture checks and 47 subscription probes (46 passes and
one inventory result). All stages completed across runs. The single
combined invocation remained unsuccessful. Existing skips and Turbo cache
hits remained in effect. No tests or timeouts changed.

These results describe the starting revision. The
[implementation record](10-implementation.md) covers the subsequent feature
checks and packaged journeys.
