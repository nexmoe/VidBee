# Parties implementation and verification

The implementation started at VidBee `69ffc45c` and uses library schema 6.
It implements the [library decisions](00-status.md#design-interview),
[download and recovery rules](07-action-plan.md#planning-decisions) and
[social collection decisions](11-social-collection.md). All desktop acceptance
fixtures use disposable profiles and synthetic media. The separate private
collection has its own coverage report, database and media directory.
Installation and release are separate operations.

## Using the library

The [interface verification record](14-interface-verification.md) covers
the December 21 redesign. The acceptance evidence below records the earlier
implementation builds.

1. Open **Parties**, create a person, organization or collective, and choose
   **Accounts** → **Link profiles**. Select saved profiles or paste links. Review
   the proposed ownership and media changes before applying them. A party
   may own several accounts on one site. Each account has at most one owner.
2. Open **Library** for local files. Open **Posts** for saved posts
   and coverage. Partial coverage means that evidence is missing or could
   not be verified. Refresh reads local sources. The profile launcher is
   the explicit route to the existing online mapper and download controls.
3. Open a tile to inspect the selected file, its sources and available
   transcript. Use the review controls to record who appears in the whole
   file. A negative answer leaves source membership intact. A positive
   answer can include that item for a party without a linked source.
   A cover and additional reference stills are optional.
4. Use **Review sources** to check which files belong to an account.
   Use transfer or unlink for ownership changes, **Merge profiles** for a
   renamed account, and **Separate accounts** for a reused handle. Preview again
   if another window has changed the affected records. The original
   observation and the current attribution remain distinct.
5. **Hide for this party** is reversible from **Hidden files** → **Show again**.
   **Forget from library** affects all parties and keeps the file out of future
   scans. Both actions leave media on disk. **Find again…** in **Library
   maintenance** allows future discovery. It cannot restore removed reviews
   and source records.

## Collection and source evidence

From **Library**, open **Social records**. On narrow windows, look under
**Tools**. Choose one linked account and the record types, then select
**Start collection**. **History** shows progress and lets you request
cancellation. Search under **Saved records**. Viewing any of these pages
does not start a collection.
Collection jobs use a private `VidBeep Parties` folder beneath the configured
download directory, separate from the ordinary queue and its history.

| Source | Explicit listings | Limits to interpret |
| --- | --- | --- |
| Instagram | Posts, Highlights, Tagged, Followers, Following and Comments | Lists are dated observations. The optional reader can report unavailable posts, incomplete pagination and at most one reply level. |
| Facebook | Photos, Albums and Reels | Photos may also occur in albums. Reels use yt-dlp. A comment count supplies no comment text. |
| VSCO | Gallery | Source coverage depends on what the gallery reader returns. |
| TikTok | Posts | Preserve available post metadata. Text mentions are searchable. |

The collection controller requires Python 3.11 or later, ExifTool and
FFmpeg on the helper path. The Linux package includes the controller,
gallery-dl `1.33.0-dev:2026.10.24` and yt-dlp `2026.11.23`.
`VIDBEE_COLLECTION_PYTHON` can select a Python environment. Optional
Instagram comments require the separate Python modules
`instaloader==4.16.1` and `gallery-dl==1.32.22` in that environment and
an authorized, explicitly selected browser profile. Without those
prerequisites the comment listing reports that access is unavailable.

The comment reader checks its dependencies and access only for a selected
comment listing. It uses saved posts in the linked gallery with a positive
or unknown comment count. It accepts standard shortcodes, keeps extended
source links intact and reports their coverage separately. Limits are 100
requests per batch and 500 comment records per post. It stops on a
restriction. It does not request the mobile comments endpoint.
Other readers currently record comment counts and
available publication text. They have no dedicated comment or relationship
listing. The application has no runtime dependency on Social Mapper.

**Finished** (stored as `observed`) means the reader ended without a detected gap. A source can
omit records. Empty, partial, unsupported and restricted listings do not
prove absence. A discovered account stays an account. Neither a follow nor
a caption, hashtag or comment creates a party or a reviewed appearance.
File-specific tags take precedence for that account on that post. A
whole-post tag or a Tagged listing is broader evidence and carries a distinct
label. Forgetting the precise member cannot expand an old broad tag onto the
remaining members.

Instagram can count a separate music track before the downloader applies
its audio and preview settings. With both settings off, new Parties
observations use the number of visual members where the extractor supplies
that breakdown. Existing counts and the ordinary downloader's own fields
are preserved. A mismatch on an older item remains a coverage gap until
there is more evidence.

For supported files the writer reconstructs a stable page, writes it and
checks the result before hashing. Stills that support EXIF use UserComment.
Other supported formats use XMP or QuickTime. Unsupported formats use a
source sidecar. A fragmented MP4 can require a stream-copy remux. Existing
ordinary files skipped by a downloader receive read-only checks. An evidence
failure leaves the ordinary download result intact and reports incomplete
coverage. A later receipt for the same file version and post member can fill
in a missing carousel position or a failed source check. The member keeps
its original ID and every acquisition remains traceable. Subsequent partial
receipts preserve the verified evidence.

A listing that names every current member of a post records those member
keys with the mapped post. Instagram does so for a finished category whose
assets were all identified, and the browser inventories do so for their
items. When a later listing drops a key, the file saved for it stops
counting toward Mapped coverage, so a replaced member shows as partial
instead of saved. A file with no member key, or with a key no listing has
named, counts as before. Sites that report only a count keep count-based
coverage. A member replaced before its keys were first recorded is not
detected.
The [metadata tests](../../../scripts/party-library/tests/test_party_metadata.py)
compare final bytes, read back source fields, reject temporary media
addresses and check packet hashes through a remux.

## Storage and recovery

The main process owns [parties.db](../../../apps/desktop/src/main/lib/parties/PartySchema.ts)
in the desktop user-data directory. Opening an unrelated window does not
create a library. The complete visible desktop mount exposes the
[Parties RPC group](../../../apps/desktop/src/shared/Parties.rpc.ts).
Reduced mounts and hidden captures cannot use it. Documents have scoped
clients and bounded cursor, preview and verification caches. The default
page size is 48. A response reserves space for its envelope within 256 KiB.

Newly admitted downloads can carry optional versioned source context. A
private member report requires the correct dispatch, a persisted successful
completion and a current physical file version. It retains up to 256
distinct paths, 4 KiB per path, 64 KiB per metadata record and 1 MiB of
metadata overall. Truncation records a coverage gap. Unlinked reports stay
bound to live tasks. Clearing history drops that staging. Indexed evidence
and reviews remain available after history clearing. Verification uses
one worker with 1 MiB chunks, with priority for a review. A changed file
must be verified again.

Version 4 added normalized social evidence. Version 5 records report gaps
and updates the graph projection. Version 6 fills in missing publisher
observations for Tagged members of the same post, preserving corrections
and the scope of each tag. The live [JSON-LD view](../../../apps/desktop/src/main/lib/parties/PartyGraph.ts)
uses FOAF for parties and online accounts, and PROV-O for runs, evidence
and attributed decisions. `party_graph(node)` reads current committed
records. The export streams one snapshot, checks its revision and recovery
generation again, and refuses to overwrite an existing file. Follows are
directional observations. Explicit relationship statements identify the
operator as their source.

### Query the local graph

Open **Social records** → **Export records for the entire library** and save
to a new private file. These SPARQL 1.1 examples read the statements in
that snapshot with no inference
and no remote endpoint. They return at most 100 rows each.

| Question | Query | Interpretation |
| --- | --- | --- |
| Which page and run supplied these bytes? | [Saved sources](sparql/saved-sources.sparql) | One digest can have several acquisitions. Each member links to the post through `prov:wasDerivedFrom`. |
| Which file does a tag cover? | [Tag scope](sparql/tag-scope.sparql) | File tags require an exact member. Post and listing tags can apply to several files. Superseded tags are omitted. |
| Which parties published files that tag another party? | [Cross-party file tags](sparql/cross-party-tags.sparql) | Uses the publisher and tagged account bindings at export time. Keeps only precise file tags and identifies the bytes by SHA-256. |
| Who followed whom, and when was it observed? | [Directional follows](sparql/follows.sparql) | The two endpoints stay in the same order for both kinds of list. The run identifies which account was selected. |
| Where did a reader stop? | [Collection coverage](sparql/collection-coverage.sparql) | Includes unsuccessful runs. The count is specific to the listing and may include repeat observations. |
| Who supplied a relationship claim? | [Operator statements](sparql/operator-statements.sparql) | Read the attributed RDF statement without treating it as an observed platform relationship. |

With RDFLib available, run a query locally from the repository root.
Use a copy you trust. VidBeep exports an inline context and these queries
never dereference the source pages.

```sh
python3 -I -B - /private/Parties.jsonld docs/plans/party-library/sparql/saved-sources.sparql <<'PY'
from pathlib import Path
import sys
from rdflib import Graph
from rdflib.plugins.sparql import prepareQuery

query = prepareQuery(Path(sys.argv[2]).read_text(encoding="utf-8"))
graph = Graph().parse(source=sys.argv[1], format="json-ld")
for row in graph.query(query):
    print(*row, sep="\t")
PY
```

The tag query reports original observations, including accounts without
owners. Use the live Library for current membership after corrections,
exclusions and appearance reviews. A follow observation identifies the
follower and followed account in separate fields and records the observation
time. It creates no `foaf:knows` statement.

### Back up and restore

Use **Library maintenance** to create a managed backup, restore it or retry
recovery. A backup preserves links, evidence, reviews and ignore protection.
Back up the media separately. For a complete offline profile backup, close
the app and preserve `parties.db` and the entire `party-recovery/` directory
alongside the normal profile. Keep those copies private.

* The [storage driver](../../../apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts)
  makes a consistent SQLite copy including committed WAL data. Published
  snapshots exclude pending member paths, metadata and gap markers. Restore
  carries eligible live staging forward from a readable primary only.
* A confirmed restore validates the snapshot against the external generation
  marker before swapping it in. If SQLite confirms damage to a standalone
  primary, the driver first retains its bytes as `party-recovery/damaged.db`.
  A lock, unresolved journal, newer schema, invalid marker, existing damaged
  copy or pending cleanup can prevent the operation. Retain the full file
  set in that case. Never discard a WAL to force a restore.
* Forget creates a durable restore barrier before the transaction and
  advances the generation on commit. The cleanup retires older managed
  copies, including retained damage, and verifies a replacement snapshot.
  Unresolved provisional files remain hidden until their bytes are checked.
  A crash leaves either the earlier transaction intact or the committed
  protection in effect. Retry recovery to finish pending cleanup.
* Roll back application code with the app closed, retaining the library and
  recovery directory together. Earlier builds without Parties ignore the
  separate store. A build that cannot read its schema must leave it intact.
  Never substitute a pre-forget snapshot for the current generation.

**External copies remain independent.** A saved JSON-LD file, a private
collection stream, an external profile backup and the original media can
still contain information removed from the managed library.

## Acceptance evidence

**Both source trees passed `bun run test` end to end.** Both Linux
packages passed the six Parties journeys, all 15 desktop profiles,
the binding checks and all 591 frozen comparisons. Build 20 includes
the later curation changes. The [combined source results](#checks-on-the-combined-checkout)
and [build 20 measurements](#build-20-measurements) cover that version.
These checks used synthetic profiles. Coverage of a personal collection
depends on the data each source actually supplied.

The [acceptance matrix](09-acceptance.md#acceptance-matrix) defines T1–T13.
Use the [packaged harness instructions](../../../scripts/desktop-foundation/README.md#parties-desktop-checks)
to reproduce the synthetic desktop journeys and measurements.

| Work | Evidence | Cases |
| --- | --- | --- |
| W0 | [Store scenarios](../../../apps/desktop/test/parties/PartyStore.spec.mjs) compare exact gallery IDs and counts across the 20 SQL cases, before and after rebuilding derived rows. | T1, T2 |
| W1 | [Transport](../../../apps/desktop/test/parties/PartyTransport.spec.mjs) and [integration](../../../apps/desktop/test/parties/PartyIntegration.spec.mjs) cover first use, client lifetime, complete and reduced mounts, two windows and failure isolation. | T3, T4 |
| W2 | The packaged index and restart journeys open the second carousel member, follow a transcript and play local video after history removal. The negative journey rejects unrelated files. | T1, T2, T5 |
| W3 | [Admission](../../../packages/downloader-core/test/source-context.test.ts), [member delivery](../../../apps/desktop/test/party-gallery-reports.spec.ts) and [video publication](../../../packages/downloader-core/test/yt-dlp-publication.effect.test.ts) exercise old options, retries, completion identity and the 256/257 boundary. | T6 |
| W4 | [Verifier](../../../apps/desktop/test/parties/PartyFiles.spec.mjs), [cursor and byte limits](../../../apps/desktop/test/parties/PartySession.spec.mjs) and store tests exercise copies, replacement, cancellation, bounded work and unavailable paths. | T5, T7, T12 |
| W5 | Packaged review and [store tests](../../../apps/desktop/test/parties/PartyStore.spec.mjs) check independent judgments, reference stills, cover changes and conflicting answers. | T1, T8 |
| W6 | Store and [change worker](../../../apps/desktop/test/parties/PartyChanges.spec.mjs) tests check ownership, rename, split, replay, revision checks and undo. | T2, T9 |
| W7 | [Source fixtures](../../../apps/desktop/test/parties/PartySources.test.ts) cover all eleven source families. Packaged navigation exercises Home, Subscriptions, local maps and explicit launcher modes. | T2, T6, T10 |
| W8 | [Recovery tests](../../../apps/desktop/test/parties/PartyRecovery.spec.mjs) and the two-window journey cover exclusion, preview conflicts, forget, restore, interruptions and suppression. | T3, T11 |
| W9 | [Desktop journeys](../../../scripts/desktop-foundation/packaged-parties-journey.mjs), [collection journey](../../../scripts/desktop-foundation/packaged-parties-social.mjs), [social store](../../../apps/desktop/test/parties/PartySocial.spec.mjs) and [graph](../../../apps/desktop/test/parties/PartyGraph.spec.mjs) exercise the integrated features. | T1–T13 |

### Test environment

The local checks used an AMD Ryzen Threadripper 9970X workstation running
CachyOS Linux 7.3.9, Node 22.23.4 and Bun 1.4.4. The unpacked x64 candidate
used Electron 43.8.10. The working tree also included the independent
browser-capture updates subsequently committed as `e7226a77`. Each
packaged journey checks the candidate's complete manifest and
archive hash before starting in an isolated display, network and data
directory. No installation or production profile migration is part of
these checks.

Build 19 uses a private snapshot of the original Parties implementation.
Its desktop, package, harness and Parties documentation inputs matched
`c98119e4` before the pager change and verification updates. The snapshot
preserved those inputs while separate work added still curation in
`70ba6613` and updated repository tests in `654932a5`. The final comparison
checked 6,082 files against the snapshot checkpoint, including 592 unchanged
frozen files. The nine differences cover the pager, tests, benchmark,
renderer measurements and documentation.

The snapshot's port check uses `PORT_CHECK_TARGET=c98119e4`. Comparing it
against the newer branch head had correctly flagged the later curation
schema as missing. The combined checkout uses the default ownership
baseline. The renderer measurements below identify the package tested.

### Source checks

The independent [SQLite fixture](examples/membership.sql) passed all 20
membership cases. The Parties suite passed 174 tests across 14 files,
including two tests of the renderer disposal measurements. The
system Python run passed 42 tests and skipped three that require the
optional reader modules. A separate run with those dependencies installed
passed all 88 tests across the source metadata, comments, Instagram and
social media suites, including the three optional cases. These tests use
synthetic records and media.

On a busy disk-backed temporary volume, one scan wait expired and a
later run timed out in two different tests for restore and undo. All
174 passed using a memory-backed temporary directory with the original
deadlines. A later disk-backed run timed out after five seconds restoring
an older compatible schema. All 174 passed on a fresh disk-backed run
with that same deadline. The packaged profiles use disk-backed SQLite files.

The successful build 19 source run used a private home and Btrfs
temporary directory under `/var/tmp`, writable dependency overlays and
required Bubblewrap isolation. Transport passed 4,504 tests in a single
invocation. Foundation passed 38 Node tests and 91 Vitest tests. All 31
workspace tasks succeeded, including 15 cache hits. The remaining service,
audit, browser, tooling, desktop, download and subscription counts match
the combined checkout below.

The [desktop download checks](../../../apps/desktop/test/desktop-downloads-d1-facade-reads.mjs)
passed all 5,920 cases. Eight new cases compare saved selections on X,
TikTok, RedGIFs, Facebook, Threads, Pinterest, VSCO and Snapchat. Each
compares the account, listing and post on both admission paths. A saved
profile without a usable account retains its historical request shape.
Acquiring the queue method still precedes reading the task settings. The
11 session and capture checks passed separately.

The [subscription suite](../../../apps/desktop/scripts/port/subscriptions/README.md)
completed 46 behavior comparisons and one inventory probe. The source
comparison expects one account read after validating the post URL and
the corresponding private source field. Unrecognized category prefixes
preserve the account alone. The comparison keeps the original read order,
failure points and promise timing for other operations.

The ordinary browser tests skipped five cases because the host browser
was newer than the recorded version. All five passed with real Chromium
157.0.8103.79 and FFmpeg 9.0.2 in a private mount and network namespace.
Both synthetic page programs and the recorded playback cases used
temporary profiles and Xvfb. The host program checksums were unchanged.

The [renderer tracing fixture](../../../apps/desktop/test/RendererI4TracingOracle.driver.ts)
transfers a serialized `node:v8` value from a child process. A run with
Bun as the test runner and Node as the first `node` on `PATH` failed to
deserialize all 23 reports. The two runtimes produced different bytes for
the same input. The fixture now launches its child with `process.execPath`.
All 23 comparisons passed with that same path order. The tracing assertions,
recorded expectations and application runtime are unchanged.

`bun run check` compiled 1,755 shared and foundation examples and verified
the shared ledger with 306 schemas. All 21 workspace checks passed. The
last run reused 21 cached results after a run with 18 cache hits.
Existing warnings remained. The separate desktop strict checks passed
for the main process, renderer and tests. `bun run deps:check`
passed and `bun run port:check` found zero violations across 30 ported
configurations. The desktop inventory included 549 strict files and 678
legacy files.

`bun run check:i18n` passed. An independent comparison found all 345
Parties strings in each of the 14 locales. The three groups contained
169 library strings, 97 account strings and 79 social evidence strings.
All 61 interpolation occurrences matched the English keys. The packaged
keyboard and layout checks sample specific locales and window sizes.

#### Checks on the combined checkout

At `654932a5` with the pager and verification edits applied, the Parties
suite passed 184 tests across 16 files. This includes the ten additional
tests in the two curation suites. The three optional Python skips were
unchanged. The dependency, locale and standalone strict checks passed.
The port check reported 552 strict and 682 legacy desktop files, with
zero violations across 30 ported configurations.

`bun run check` compiled 1,777 examples and checked 320 shared schemas.
All 21 workspace tasks used cached results. The desktop build checks
ran with their existing warnings. A separate packet check validated 29
documents. No target override was used on the combined checkout.

`bun run test` passed end to end in a temporary home with Bubblewrap
required. The command used the repository's pinned runtimes and the
[isolated environment](../../../goals/party-lora-still-export/history/2026-12-16-verification.md#reproduction).
It included the following results.

| Group | Combined checkout |
| --- | --- |
| Transport | 181 startup cases and 4,323 remaining cases passed |
| Services and foundation | 52 service tests, 39 Node tests and 91 Vitest tests passed |
| Audit | 656 Node and 7,264 Vitest tests passed |
| Browser | 26 audit and 299 unit tests passed. The five version-dependent cases passed in the pinned run above. |
| Workspaces and port tooling | All 31 tasks succeeded, including 14 cache hits. All 26 tooling tests passed. |
| Desktop and downloads | 907 desktop tests, 5,920 download checks and 11 session checks passed |
| Subscriptions | 46 comparisons passed and one inventory completed |

One run on the older source snapshot had failed the foundation pathname
test. Under a temporary directory in `/tmp`, the test could create a
second file with the same path in its private mount. The combined
[source harness](../../../scripts/desktop-foundation/containment.mjs)
limits writes to its own workspace and gives packaged processes a separate
temporary mount. Both assertions passed on the combined checkout.

Two other environment differences surfaced in the older snapshot.
Vitest tried to refresh a cache inside the read-only dependencies. A
temporary writable overlay let all 7,264 audit tests use the same
dependencies without altering the checkout's cache. The older video
rollback fixture also assumed the media would be enumerated before its
captions. Bun returned the captions first on tmpfs and the media first
on Btrfs. The older fixture failed on tmpfs and passed on disk. The
[current fixture](../../../apps/desktop/test/video-library-files-d2.spec.ts)
rejects the second move and verifies the inverse reference update. Its
six tests passed on both filesystems with identical production code.

### Desktop acceptance

Linux builds 16 and 17 produced identical 385-entry manifests. Both had
`app.asar` SHA-256 `2d27e8335497245df6a61026b4025912034779c2d21b7dfbf9e1a1e1d3c0f850`.
The next build completed compilation but packaging was interrupted. Build
19 packaged that compiled output in a fresh directory. Its 385 entries
matched the new manifest. Only `app.asar` changed, to SHA-256
`820da67e76bbf91a3aa26239b4d33044eccad6a0c53a0701cf0d5a9054a9af7a`.
The archive comparison found one added SQLite statement in the main
bundle. The isolated build also omitted 36 Turbo log and directory
entries. The renderer, preload, workers and bundled tools were unchanged.

All six Parties journeys passed on builds 16 and 19. The narrow Turkish window
kept visible keyboard focus when closing the collection dialog. The social
fixture checked explicit selection, cancellation, a verified local file,
search, tags in both directions and the JSON-LD save dialog. The index and
restart runs exercised the two-window workflow, review, forget, recovery,
history clearing, reopening a specific carousel member and playing a video
without a queue task. The incomplete fixture withheld the unsupported
member. A damaged library left the other desktop surfaces usable.

All 15 foundation profiles passed, including background launch, restart,
invalid settings, single-instance behavior and portable data. The comparison
expects 27 insertions of the Parties label in the frozen screens and
startup observations. It compares every other field unchanged. The suite
also passed its Electron logging and enabled OTLP checks. The two builds
produced byte-identical observation files.

Three earlier attempts on build 19 stopped in the fresh profile. The
debugger missed a renderer breakpoint, the next attempt still showed
Settings at the Home check after reload, and a capture timed out while
running a manifest-verified memory copy of the package. An isolated
memory-backed profile then matched all 26 fresh-profile observations.
The full passing run used the original package and disk-backed profiles.
The cause of the earlier failures remains uncertain. All deadlines and
the Home and reload assertions stayed in place.

The separate binding check passed 14 steps across two visible documents
and five capture documents. It exercised admission, pause, resume, retry,
file actions, playback, reload and share capture. The observer recorded
no binding failures and was removed at the end.

#### Combined Linux build

Build 20 used a fresh copy of the 6,119 tracked inputs at `654932a5`
with the same pager, tracing and measurement edits. The CLI and extension
were rebuilt there. The unpacked application has 385 manifest entries and
`app.asar` SHA-256
`1136a2ada322e9004269766dd004d55be468814afa27d120f811a12ab20ff877`.

The first comparison expected only the application archive to change.
The unpacked account-change worker also changed. Its dependency list
grew from 205 to 206 inputs when the shared request model imported the
curation schema. Bundling that worker in memory reproduced the new file
byte for byte. Substituting just the previous request model in that
comparison reproduced the build 19 worker byte for byte. The remaining
383 manifest entries matched exactly. The six packaged Parties journeys
passed on build 20, including the localized keyboard and collection checks.

The first two attempts at the wider desktop check stopped before the
comparison. The contained scratch helper reached its ten-second limit
writing the build record on one run and creating a seed directory on
another. A new run with the same package, disk-backed storage and original
timeouts passed all 15 profiles, logging and enabled OTLP. Its aggregate
observations were byte-for-byte identical to build 19. The separate binding
run passed all 14 steps across two visible documents and five hidden ones.

#### Frozen comparisons

The final build 19 run passed all 591 comparisons and the separate
browser-unavailable case in 414.4 seconds. The first suite compared 485
main cases, four after restart and 81 download cases. The second used
archived local models and passed 18 transcription cases and three more
after restart. Each of the seven DNS audits found zero unexpected names.
All 592 frozen files matched the starting revision for this build.

Build 20 repeated the full comparison in 375.8 seconds. All 591 cases,
the browser-unavailable check and seven DNS audits passed on the first
attempt. This run used the freshly built CLI and extension, the same
local models and the isolated browser configuration described below.

The [offline suite](../../effect-port/GOLDENS.md) uses synthetic profiles
and loopback media. In an isolated mount the browser-capture launcher
used Chrome for Testing 159.0.8154.6. An earlier run passed the 485 main,
four restart and 81 download comparisons, then failed the DNS audit on
two additional background lookups by that browser. For the subsequent
checks, a temporary launcher turned off background network time queries,
search preconnection and startup search eligibility requests. It added
`NetworkTimeServiceQuerying`, `PreconnectToSearch`,
`PreconnectToSearchDesktop`, `AimServerEligibilityEnabled` and
`AimServerRequestOnStartupEnabled` to Chrome's disabled features
in the isolated mount. The focused check passed 26
browser cases, two restart cases and all three DNS audits. The DNS
allowlist and the host browser remained unchanged.

Two other attempts ended before that audit. The system's low-memory
service terminated a suite process in one. In another, a paused task
went through an additional processing state and a synthetic CLI transfer
reached completion 23.9 seconds after admission. The harness waited for
a cancellation that never arrived. A subsequent run observed the expected
pause sequence and a cancellation 1.17 seconds after admission. The
timing differences remain unexplained. No timeout or recorded expectation
changed.

### Library queries and concurrent downloads

The [store benchmark](../../../scripts/desktop-foundation/party-library-benchmark.mjs)
used 100,000 distinct items, 250,000 source associations, 100,000 mapped
posts and 30,000 positive reviews. One item had 10,000 sources. All items
shared a sort timestamp. Reopening the store and requesting its first page
took 19.44 ms. The measurements below are the 95th percentile of 30 requests
each, including JSON encoding. The desktop render measurement is separate.

| Query | p95 in ms |
| --- | ---: |
| First 48 files | 8.32 |
| Last 48 files by cursor | 6.62 |
| Last 48 files with an active ignore | 9.42 |
| First 100 sources for the shared item | 3.46 |
| Confirmed appearances | 9.19 |
| Unjudged items | 11.87 |
| Party header | 10.31 |
| Linked profiles | 8.25 |
| Account filter | 11.78 |
| Mapped posts | 5.48 |
| Missing or partial posts | 1.59 |
| First page during hashing and a queue transfer | 9.76 |

The largest measured page was 23,291 bytes. The deep query used
`gallery_page` and the sparse missing-post query used `mapped_incomplete`.
An old cursor was rejected after the ignore set changed. The process reached
331,092 KiB peak RSS. During browsing the event-loop delay was 9.91 ms at
p95 and 26.90 ms at maximum.

The [active library connection](../../../apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts)
uses a 20 MiB SQLite cache target. The [connection test](../../../apps/desktop/test/parties/PartyRecovery.spec.mjs)
checks that the setting survives reopening and restoring the library.
The worker, backup and separate connections retain their own defaults.
SQLite allocates the cache as needed.

The Linux `--pager` comparison alternated between two cache targets. Each
round warmed the cache four times and measured 30 visits. A visit requested
the directory, header, linked profiles and first gallery page. All responses
matched after normalizing the opaque page cursor.

| Cache target | Mean visit time in the two rounds | Read calls per visit | Logical KiB per visit |
| --- | ---: | ---: | ---: |
| 16,000 KiB | 29.80 and 32.67 ms | 4,623.07 | 18,492 |
| 20,480 KiB | 26.96 and 26.88 ms | 0.07 | 0 rounded |

These process counters include filesystem cache hits and the reads of
`/proc/self/io` used for measurement. They measure logical reads. Physical
disk traffic can be lower. A disposable copy of the separate renderer
fixture, which has no mapped posts, already fit the smaller cache. The
comparison cannot explain the renderer outliers below.

The real queue wrote two separate 64 MiB files from a local producer, each
in 256 chunks. The first ran alongside a worker hashing a sparse 256 MiB
video and the first-page requests. The longest event-loop delay was
11.23 ms. The second ran during a 100,000-item account transfer. Preview
took 254.18 ms and apply took 3,859.03 ms. A main-thread timer fired 0.85 ms
after apply began. The largest event-loop delay during that run was
6.59 ms. Both transfers completed at the expected size. This measures
queue responsiveness with local file I/O and excludes network latency.

In a separate phase the verifier received a review request during its fourth
1 MiB background read. The current read finished after 0.59 ms. The worker
started the selected 64 KiB still at 0.63 ms and completed it at 1.54 ms.
Switching files closes the previous handle, so hashing the video restarted
and read 260 MiB in total. The final digest matched the uninterrupted hash.
Cancellation waited 2.02 ms for the in-flight read. Shutdown finished in
4.48 ms and the worker received no further read command.

### Renderer lifetime

The render fixture uses 100,000 distinct PNGs, 250,000 observations, one
file with 10,000 sources, 30,000 positive judgments and tied sort times.
It opens the first 48 tiles, waits for visible image decoding, navigates
back and forces a renderer collection every ten visits. Visits 1–60 use
ordinary links. The remaining visits use the same two history entries.

Heap snapshots from development builds at visits 200, 600 and 1,000
identified three sources of retained objects. A stable navigation callback
stopped repeated deep-link listener registration. Reusing the document's
successful client acquisition stopped accumulating Effect scope finalizers.
Subscribing the route boundary to the current location drained pending
router updates. The earlier 800 additional update objects per 400 visits
disappeared in the subsequent snapshot comparison. Some V8 code and
runtime data still grew during warm-up. Heap snapshots perturb timing,
so latency and retention are measured separately.

The page-size calculation in [PartySession](../../../apps/desktop/src/main/lib/parties/PartySession.ts)
reuses a JSON encoder. An isolated comparison encoded 1,000 batches of 48
synthetic rows, with collection forced at the same six checkpoints. Both
runs counted 14,995,000 UTF-8 bytes. Reusing the encoder reduced p95 batch
time from 0.66 to 0.24 ms and observed garbage collections from 25 to 10.
These figures measure serialization alone. The cursor tests also cover
multibyte text and continuation after the encoded page limit.

The [renderer harness](../../../scripts/desktop-foundation/packaged-parties-measure.mjs)
starts its timers after inspector attachment. Cold here means the first
gallery open from the directory in that process. Paint includes navigation
and a frame after all 48 tiles appear. Decoding covers the images in the
first viewport. All times below are milliseconds. The main-loop column
uses the one-millisecond event-loop histogram.

The first three runs used build 16, before the pager change.

| Warm visits | Cold paint / decoded | Warm paint p95 / max | Warm decoded p95 | Main loop p95 / max |
| ---: | ---: | ---: | ---: | ---: |
| 240 | 69.0 / 81.2 | 56.4 / 67.8 | 72.7 | 1.63 / 24.76 |
| 1,000 | 117.2 / 132.5 | 55.2 / 303.4 | 68.6 | 1.47 / 230.82 |
| 1,000 | 314.9 / 331.4 | 56.6 / 1,002.9 | 72.9 | 1.63 / 965.21 |

The two long runs reached 33.60 and 33.61 MB of renderer JavaScript heap
after disposal and collection at visit 1,000. Both started near 31.4 MB
at visit 70 and reached 33.57 and 33.46 MB at visit 600. From visit 800
to 1,000 they grew by 53,320 and 59,652 bytes. Both ended with 228 nodes
and 182 listeners, the same counts as at visit 70. An intermediate sample
reached 186 listeners. Peak process RSS across the runs was 469.61 MiB
in main and 327.65 MiB in the renderer. The observed heap growth slowed
substantially. These samples cannot rule out longer-term retention.

All three runs met the 250 ms warm paint p95 target. Slow individual
visits remain possible. During the 1,002.9 ms visit the main heartbeat
was late by 959 ms. Its interval included 17.25 ms of main-thread CPU
time and 5,832 process-wide filesystem blocks read. Host pressure samples
recorded 813 ms of full I/O pressure over the surrounding 1,054 ms.
That overlap does not establish which file or process caused the wait.
An earlier development build's 4.899 s main-loop delay did not recur
and its cause remains unknown.

#### Comparing disposal during status refreshes

On build 19 an initial 1,000-visit run recorded 182 listeners at visits
70 and 1,000, then 186 after another 500 ms idle, then 182 after probe
removal. The equality check failed. A diagnostic run reproduced the
failure and recorded the time of each status request. All ten readings
of 186 across 202 checkpoints overlapped a status request between the
start of forced collection and the DOM count. Five other overlapping
samples and the 187 remaining samples measured 182. This identifies
when the extra listeners were visible. It does not identify their owner.

The harness now keeps the original readings and compares all four
endpoints after a fresh status request, two frames and a renderer task.
Polling stays active. The comparison runs regardless of the earlier
count and fails if a poll is missing or another request crosses the
measurement. The listener and node counts must still match exactly.
The timed gallery visits, idle waits and 250 ms target are unchanged.

#### Build 19 measurements

Build 19 passed the 240-visit and 1,000-visit runs. The first row uses
the original timing. The next two include the status timing above.

| Warm visits | Cold paint / decoded | Warm paint p95 / max | Warm decoded p95 | Main loop p95 / max |
| ---: | ---: | ---: | ---: | ---: |
| 240 | 210.0 / 225.5 | 75.0 / 1,082.9 | 86.1 | 1.68 / 1,690.30 |
| 240 | 138.7 / 154.0 | 57.8 / 72.5 | 73.2 | 1.76 / 137.63 |
| 1,000 | 118.2 / 125.3 | 53.6 / 123.3 | 68.7 | 1.40 / 153.35 |

All four comparison points in each final run had 228 nodes, 182 listeners
and one document. The long run recorded seven readings of 186 listeners
among 206 samples, including the original idle reading at visit 70.
Every one coincided with a status request. The other 199 readings had
182 listeners. The renderer heap after collection measured 31.47 MB at
visit 70, 33.52 MB at visit 600 and 33.65 MB at visit 1,000. It grew
52,664 bytes over the final 200 visits. Peak RSS reached 495.90 MiB in
main and 336.38 MiB in the renderer.

The 1,082.9 ms visit overlapped a late heartbeat of 900.3 ms with
51.0 ms of main-thread CPU time and 71,680 filesystem blocks read.
A separate 1,679.6 ms heartbeat interval included 62.0 ms of main-thread
CPU time, 106,968 filesystem blocks read and 14 major page faults.
These outliers did not recur at that scale on the two later runs. Two
heartbeats during warm navigation in the last run were late by 50.4
and 76.3 ms. The results meet the gallery p95 target but do not establish
a maximum latency or attribute the intermittent stalls to one cause.

#### Build 20 measurements

The combined package passed both workloads on the same 100,000-item
fixture. The timed interval starts at the gallery request. Initialization
of the library and the measurement probes is outside that interval.

| Warm visits | Cold paint / decoded | Warm paint p95 / max | Warm decoded p95 | Main loop p95 / max |
| ---: | ---: | ---: | ---: | ---: |
| 240 | 211.9 / 226.8 | 54.7 / 72.2 | 70.2 | 1.71 / 617.61 |
| 1,000 | 106.0 / 117.3 | 53.5 / 99.7 | 67.9 | 1.45 / 84.08 |

Each run recorded one document, 229 nodes and 182 listeners at all four
disposal comparisons. One of 54 samples in the short run and six of 206
in the long run recorded 186 listeners. All seven overlapped a status
request. Heap after forced collection in the long run grew from 31.52 MB
at visit 70 to 33.53 MB at visit 600 and 33.68 MB at visit 1,000. The last
200 visits added 49,948 bytes. Peak RSS reached 497.94 MiB in the main
process and 313.91 MiB in the renderer.

The 240-visit run recorded main heartbeat delays of 615.6 and 66.9 ms
during initialization and 158.2 ms during the first gallery open. The
long run recorded delays of 73.6 ms during initialization and 55.0 ms
during the first ten visits. Both met the warm paint target. These
measurements still leave the cause of the intermittent delays open.
