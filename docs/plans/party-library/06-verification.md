# Evidence and planning handoff

This is a research baseline for [the recorded revisions](00-status.md#evidence-baseline).
The app does not yet have a Parties page or party database. No owner profile,
download directory or live social site was needed. All example data are
fictional. Existing test suites establish behavior of existing code only.

## What was checked

| Check | Observation | Design consequence |
| --- | --- | --- |
| Two saved X profiles list the same URL | The current grouping helper picked River when Atlas came first and Atlas when River came first. | Retain the complete set of supported listing observations. A display group is a lossy join. |
| Profile validation | An Instagram post opened a fictitious `/instagram/` target through the navigation helper. The profile parser returned null for that post and Atlas for `/atlas/tagged/`. Canonicalizing and reparsing an X status returned `i` in the owner slot. | Check the input route. Carry known source details before normalization. See [the inputs and functions](03-vidbee-sources.md#a-navigation-shortcut-can-create-a-false-owner). |
| Manifest lookup | `socialManifestPostKeyPrefix` returned `twitter:123:`, a TikTok video prefix and a Reddit comments prefix. An Instagram post, VSCO media link, Threads post and X profile returned null. | Limit claims about per-file recovery to supported post identities. These checks test prefix resolution, not real account coverage. |
| Metadata drift | The same 192 × 128 PNG was copied twice and tagged by VidBee's [source metadata writer](../../../apps/desktop/resources/gallery-dl-extractors/source_metadata.py) with two different `example.invalid` URLs. Original and two copies had three distinct SHA-256 values and one identical decoded RGB digest. | Equal pixels and equal downloaded origins cannot substitute for equal stored bytes under D8. |
| Lab similarity | With the lab's real Sharp decoder, black, white and pink 40 × 30 PNGs produced three different SHA-256 values and the same all-zero 144-bit difference hash. Synthetic hashes differing by 12, 12 and 24 bits showed why connected groups can contain dissimilar endpoints. | No visual deduplication or automatic appearance propagation to lookalikes. This counterexample says nothing about the frequency of such errors. |
| [Interactive example](mockups/party-library.html) | Headless Chromium loaded the file directly. Checked ten widths from 320 to 1440 pixels, no HTTP requests or page errors. The local app-screen lint and final layout inspection at 1440, 768 and 390 passed without warnings. | Verified the example's controls and counts. No Electron, IPC, keyboard-conflict or packaged UI proof follows from this. |
| [Read-only SQLite examples](examples/membership.sql) | All 20 scenarios returned the expected default, confirmed and hide-absent results in SQLite 3.55.0 and Bun's SQLite 3.53.4. | The relationships can express the decisions. This is a tiny fixture without a disk schema, migration or speed claim. |

### Reproduce the membership examples

From the VidBee root with a recent SQLite CLI, run the following read-only
query against an empty in-memory database.

```sh
sqlite3 -init /dev/null -header -column :memory: < docs/plans/party-library/examples/membership.sql
```

Each row should end in `PASS`. A, B and C represent the shared photo, empty
stage and video. D is different content that replaces a file at the same
path. These are symbolic digests. The SQL supplies all rows as values.
It never accesses a VidBee database or assumes a production schema.

Seven deliberate changes to scratch copies each caused at least one case to
fail. They removed deduplication, appearance-only membership, exclusions,
ignore checks or availability checks, dropped negatives from the default
gallery, or joined judgments without matching the party. These checks
exercise the query. They do not simulate real concurrent writes or erasure.

### Reproduce the walkthrough

Open the HTML file from its location in this checkout. It uses the local
VidBeep mark and Inter font, embedded drawings and ephemeral data. The
design exercise used the repository's True-black flat direction, seed
`1433613378`, with the host palette and type and no redraws. The selected
photo and its source list answer why a file appears in the party. The
example is a detail view, so it leaves the host sidebar outside the frame.

- Open Mapped. Three posts have saved files, one has none. Controls on
  the missing row only explain the future handoff to VidBee.
- Mark Rei and Sol on the same photo. Both individual libraries gain one
  item. Their mapped views remain empty. Clear Rei's answer and Sol keeps
  the photo.
- Mark Northline absent from the empty stage. The default count stays at
  three and **Hide absent** leaves two. Confirming an appearance in the
  video applies to the entire video.
- Reset or reload. Confirm that the original three, zero and zero counts
  return. The interaction check also exercised keyboard activation, empty
  filters, retaining a just-cleared review item and page overflow.

## Repository checks

- VidBee `bun run check`, `bun run deps:check` and `bun run port:check`
  passed. The check reported existing warnings and used Turbo cache entries.
  The port check found 30 ported configurations and zero violations.
- Social Mapper passed **273 tests in 20 files**. The selected suites were
  Forms, Review, View, locator, account, asset, depiction, duplicate, link,
  party and post, including their store tests, party protocol and asset
  route tests. This is a focused run.
- **VidBee did not complete `bun run test` in one green run.** The final
  attempt stopped on three five-second bootstrap lifecycle timeouts. Other
  attempts encountered timeouts in services, foundation or renderer tests,
  and one audit saw the same four mapper jobs in a different order. All
  affected cases passed on other runs. The order comparison is in
  [social-profile-queue.node.ts](../../../packages/downloader-core-legacy/test/social-profile-queue.node.ts)
  line 50. The [queue display](../../../packages/downloader-core/src/social-profile-manager.ts)
  sorts by millisecond time, which permits ties. The cause of the observed
  order difference was not established. No tests or timeouts were changed.

Every segment of the test recipe passed across separate runs. Transport
passed 4,502 tests in one invocation, services passed 51, and the foundation
run passed 38 Node tests and 91 Vitest cases. The audit rerun passed its
651 Node tests and the subscription checks. Repeating the desktop segment
with two Vitest workers passed all 907 tests across 59 files. The browser-capture checks
retained their existing skips, and Turbo used its cache for 31 tasks.
The subscription characterization covered 47 probes. These are separate
observations. They should not be summed as distinct end-to-end tests.

## Evidence still needed for an implementation plan

| Question to prove | A useful acceptance case | Decisions |
| --- | --- | --- |
| Can a saved file be attributed without guessing? | Use disposable profile, task, subscription, browser JSON and manifest fixtures. Include a shared post, unsupported prefix, changed handle, missing task, failed task and carousel with incomplete enumeration. Verify every evidenced source and a separate uncertain list. | D1–D7, D11 |
| Can new context survive every path without changing downloads? | Compare absent, unknown and valid optional context on profile and subscription tasks. Include retry, existing active X task and category-wide jobs. Compare IDs, counts, priority, scheduling, destination, arguments and events. | D7 |
| Can review resolve a particular file safely? | Select image two, move the file, replace one copy, edit metadata, lose a volume and reattach it. Test a video with a late appearance and audio without a visual verdict. Reverify before saving and protect against a concurrent change. | D8–D10, D12–D13, D17 |
| Can account changes be reversed? | Two windows attempt to claim the same account. A later manual merge conflicts with a prior owner. Split a recycled handle, undo it, and ensure a newer correction is never lost. Reapply the same source snapshot twice. | D3, D5–D6, D11–D12 |
| Does history removal preserve value without accidental rediscovery? | Clear history after indexing, reopen the second image without a task ID and restore a backup. Then exclude one party, forget everywhere, interrupt a scan, restart, rescan, clear the ignore entry and verify that old judgments never reappear. | D14–D15, D19–D20 |
| Can already indexed results open while large files are checked? | Measure first-page latency, memory, wire size, I/O, progress and cancellation using a large synthetic collection with many occurrences per file. Include an existing ignore list and an active download. Show incomplete coverage truthfully. | D2, D8, D16–D17, D20 |
| Does failure stay local? | With a disposable profile, inject locked, corrupt, incompatible and missing stores. Test failed migration and backup restoration. Verify startup, existing windows, hidden capture denial, bounded reads, stale cursor recovery and a working Home page. | D15–D16 |
| Does the desktop flow fit? | Start from the rail, Home and a profile subscription. Exercise invalid paste, bulk preview, conflict, correction, review, filter, viewer, Back and mappings with auto-download on and off. Assert zero network or queue work on passive reads. Check locales, keyboard and focus. | D1–D6, D9–D10, D13, D18 |

## What the next plan can decide

Use the results above to choose the initial supported evidence adapters,
the exact schema and RPC contracts, the file-verification and paging
budgets, the backup location and the order of delivery. Establish coverage
and latency on controlled fixtures before predicting either for a personal
library. The decisions describe desired behavior across the feature. They
do not establish that every historical source is equally recoverable or
that everything must ship in one release.

No new application code, live-profile sampling, packaged run, golden
recording, account access, file migration or installation was performed.
