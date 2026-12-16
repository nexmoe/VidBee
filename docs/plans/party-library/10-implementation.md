# Parties implementation and verification

The implementation started at VidBee `69ffc45c` and uses library schema 6.
It implements the [library decisions](00-status.md#design-interview),
[download and recovery rules](07-action-plan.md#planning-decisions) and
[social collection decisions](11-social-collection.md). All desktop acceptance
fixtures use disposable profiles and synthetic media. The separate private
collection has its own coverage report, database and media directory.
Installation and release are separate operations.

## Using the library

1. Open **Parties**, create a person, organization or collective, and open
   **Manage accounts**. Select saved profiles or paste profile links. Review
   the proposed ownership and media changes before applying them. A party
   may own several accounts on one site. Each account has at most one owner.
2. Open **Library** for local files. Open **Mapped posts** for saved listings
   and coverage. Partial coverage means that evidence is missing or could
   not be verified. Refresh reads local sources. The profile launcher is
   the explicit route to the existing online mapper and download controls.
3. Open a tile to inspect the selected file, its sources and available
   transcript. Use the review controls to record who appears in the whole
   file. A negative answer leaves source membership intact. A positive
   answer can include that item for a party without a linked source.
   A cover and additional reference stills are optional.
4. Resolve uncertain observations individually. Use transfer or unlink
   for ownership changes, join for a renamed account, and split to correct
   individual observations after a handle has been reused. Preview again
   if another window has changed the affected records. The original
   observation and the current attribution remain distinct.
5. **Exclude** hides one item for one party and is reversible. **Forget
   from library** affects all parties and retains a local ignore fingerprint.
   Neither action deletes media. Clearing the fingerprint allows future
   discovery. It cannot restore the removed reviews and source records.

## Collection and source evidence

**Collect / Social evidence** opens on one linked account. Select the
categories and start the run explicitly. The dialog shows listing history,
status, progress, cancellation and search. Opening the library, a saved map,
history, the evidence viewer or the graph does not start a collection.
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

**Observed** means the reader ended without a detected gap. A source can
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

Open **Collect / Social evidence** and export to a new private file. These
SPARQL 1.1 examples read the statements in that snapshot with no inference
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

### Source checks

The independent [SQLite fixture](examples/membership.sql) passed all 20
membership cases. The Parties suite passed 171 tests across 14 files. The
system Python run passed 42 tests and skipped three that require the
optional reader modules. A separate run with those dependencies installed
passed all 88 tests across the source metadata, comments, Instagram and
social media suites, including the three optional cases. These tests use
synthetic records and media.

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

`bun run check` compiled 1,755 shared and foundation examples and verified
the shared ledger with 306 schemas. All 21 workspace checks passed, with
18 cache hits. Existing warnings remained. The separate desktop strict
checks passed for the main process, renderer and tests. `bun run deps:check`
passed and `bun run port:check` found zero violations across 30 ported
configurations. The desktop inventory included 549 strict files and 678
legacy files.

`bun run check:i18n` passed. An independent comparison found all 345
Parties strings in each of the 14 locales. The three groups contained
169 library strings, 97 account strings and 79 social evidence strings.
All 61 interpolation occurrences matched the English keys. The packaged
keyboard and layout checks sample specific locales and window sizes.

### Desktop acceptance

The Linux candidate has 385 entries in the build manifest. Its `app.asar`
SHA-256 is `2d27e8335497245df6a61026b4025912034779c2d21b7dfbf9e1a1e1d3c0f850`.
Rebuilding after the final import rename produced an identical manifest.

All six Parties journeys passed on this build. The narrow Turkish window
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
also passed its Electron logging and enabled OTLP checks.

The separate binding check passed 14 steps across two visible documents
and five capture documents. It exercised admission, pause, resume, retry,
file actions, playback, reload and share capture. The observer recorded
no binding failures and was removed at the end.

### Library queries and concurrent downloads

The [store benchmark](../../../scripts/desktop-foundation/party-library-benchmark.mjs)
used 100,000 distinct items, 250,000 source associations, 100,000 mapped
posts and 30,000 positive reviews. One item had 10,000 sources. All items
shared a sort timestamp. Reopening the store and requesting its first page
took 19.25 ms. The measurements below are the 95th percentile of 30 requests
each, including JSON encoding. The desktop render measurement is separate.

| Query | p95 in ms |
| --- | ---: |
| First 48 files | 8.51 |
| Last 48 files by cursor | 5.95 |
| Last 48 files with an active ignore | 6.87 |
| First 100 sources for the shared item | 3.06 |
| Confirmed appearances | 6.34 |
| Unjudged items | 8.15 |
| Party header | 6.41 |
| Linked profiles | 5.30 |
| Account filter | 7.96 |
| Mapped posts | 2.80 |
| Missing or partial posts | 1.10 |
| First page during hashing and a queue transfer | 8.55 |

The largest measured page was 23,291 bytes. The deep query used
`gallery_page` and the sparse missing-post query used `mapped_incomplete`.
An old cursor was rejected after the ignore set changed. The process reached
325,984 KiB peak RSS. During browsing the event-loop delay was 7.97 ms at
p95 and 30.47 ms at maximum.

The real queue wrote two separate 64 MiB files from a local producer, each
in 256 chunks. The first ran alongside a worker hashing a sparse 256 MiB
video and the first-page requests. The longest event-loop delay was
8.86 ms. The second ran during a 100,000-item account transfer. Preview
took 165.82 ms and apply took 2,838.47 ms. A main-thread timer fired 0.70 ms
after apply began. The largest event-loop delay during that run was
3.45 ms. Both transfers completed at the expected size. This measures
queue responsiveness with local file I/O and excludes network latency.

In a separate run the verifier received a review request during its fourth
1 MiB background read. The current read finished after 0.62 ms. The worker
started the selected 64 KiB still at 0.63 ms and completed it at 1.63 ms.
Switching files closes the previous handle, so hashing the video restarted
and read 260 MiB in total. The final digest matched the uninterrupted hash.
Cancellation waited 1.03 ms for the in-flight read. Shutdown finished in
2.69 ms and the worker received no further read command.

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
