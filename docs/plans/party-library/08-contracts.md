# Contracts for the Parties implementation

Use these engineering defaults to implement the [work packages](07-action-plan.md).
The [interview](00-status.md#design-interview) and [planning decisions](07-action-plan.md#planning-decisions)
govern observable behavior. Names here describe proposed types and operations.
No corresponding migration or RPC currently exists.

## Ownership and boot

| Owner | Implementation boundary |
| --- | --- |
| Desktop shared | Place the Parties schemas, failure union and RPC group under `apps/desktop/src/shared`. Share only wire-safe types between main and renderer. |
| Desktop main | Own the store, readers, verifier and use cases in `main/lib`. Provide the RPC handlers in `main/ipc`. Keep native resources behind drivers and bind them once at desktop composition. |
| Existing download packages | Own optional task provenance and the generic member report. The executor never imports Parties or writes the library. Compatibility code can supply the optional sink. |
| Renderer | Own the routes, typed client, view state, filters, pending drafts and return location. Supply action callbacks to shared widgets. Keep domain queries in main. |

Use [the host's Effect rules](../../effect-port/PORT-GUIDE.md). Define
schema values, tagged failures and examples before `Context.Service`,
Layers, drivers and entrypoints. Check APIs against the installed Effect
v4 declarations. Use `Effect.fn` or `fnUntraced`, Effect collections, scoped
finalizers and driver-owned Promise adapters. Register every desktop root
in [the ownership manifest](../../../apps/desktop/port-units.json) and
[baseline](../../../apps/desktop/port-units.baseline.json), with matching
node, web and test roots for strict files. Preserve the direction of strict
imports. Use desktop-local contracts until another application needs them.

1. Add an outer production group merging the existing
   [DesktopTranscriptRpcs](../../../apps/desktop/src/shared/Desktop.rpc.ts)
   with the new group. Keep the existing group exports and reduced mounts.
   Wire a supplier through [main](../../../apps/desktop/src/main/index.ts),
   [boot](../../../apps/desktop/src/main/legacy/foundation-boot.ts) and
   [server](../../../apps/desktop/src/main/FoundationServer.entry.ts).
   Select the same group for decoding, auditing handlers and serving.
   A missing handler fails contract tests. A failed database returns a
   typed page error through a present handler. Boot never awaits storage.
2. Advertise an optional visible-window `parties: true` on the existing
   [native connect reply](../../../apps/desktop/src/main/ipc/ElectronRpcServer.driver.ts)
   only when mounted. Extend [Connect](../../../apps/desktop/src/renderer/src/transport/ElectronRpc.model.ts),
   [the connection](../../../apps/desktop/src/renderer/src/transport/DesktopRpcConnection.driver.ts),
   [the transport client](../../../apps/desktop/src/renderer/src/transport/ElectronRpcClient.layer.ts),
   [the capability client](../../../apps/desktop/src/renderer/src/runtime/RendererCapabilities.layer.ts)
   and [its service type](../../../apps/desktop/src/renderer/src/runtime/RendererCapabilities.service.ts)
   together. Treat an
   absent bit as unavailable. Exercise old handshake fixtures unchanged.
   Preserve [capture denial](../../../apps/desktop/src/main/ipc/RegistrationPolicy.model.ts)
   at the server even for a forged call. No decorator, new preload channel,
   CLI, extension, MCP or frozen legacy method changes.
3. Open `userData/parties.db` lazily on a request or eligible work after
   boot. Serialize acquisition and mutations across windows. On shutdown
   stop admissions, detach observers, cancel and drain work, release the
   runtime and close the handle. Preserve the [driver rule](../../effect-port/PORT-GUIDE.md#database-access).
   Use `better-sqlite3` at this revision, the [legacy adapter](../../../packages/db/src/legacy/index.ts)
   at a permitted boundary, and `SqlClient` in strict code. Recheck cutover
   at W0. No attachment to the task database or changes to its journal.

## Store and query rules

Use versioned, transactional migrations owned by this file. Enable and test
foreign keys per connection. Use non-recycled opaque IDs, decoded rows,
bound parameters and explicit transaction modes. Use a short `BEGIN IMMEDIATE`
for writes and an explicit read transaction for a consistent multi-query
page. Keep filesystem, hashing, queue access and RPC work outside SQL
transactions. Reject newer versions and failed upgrades without truncation.

| Proposed relation | Grain and invariant |
| --- | --- |
| `party`, `account`, `locator` | Required trimmed name and person, organization or collective kind. Stable account ID per site. Preserve locator observations, supported native IDs and former names. A handle can be reused. |
| `claim` | Primary key on account, indexed by party. Zero or one current holder. A transfer replaces a checked holder in one transaction. |
| `observation`, `resolution` | Preserve site, observed profile, listing, post key, member key, author if established, evidence kind and optional task reference. Keep original observations through corrections. Version the current account assignment separately. No foreign key to live tasks. |
| `occurrence`, `source_match` | Identify a particular observed local file version. Many observations can support it. Associate each observation and occurrence with evidence and a scoped decision. Keep a normalized evidence key for idempotent retries and dismissals. |
| `content`, `location` | One content row per verified stored-byte SHA-256. Locations retain the occurrence, path, observed version and availability. A provisional occurrence has its own key. Only one current version at a path. Preserve other locations, historical content and source evidence across changes. |
| `appearance`, `exclusion`, `reference` | Unique party and verified content pairs per relation. Visual judgments are Appears or Absent. Clear removes the row. References require a still and at most one cover per party. Exclusion is separately reversible. |
| `change`, `change_member` | Group a reversible assignment change with the before and after IDs and versions of its affected rows. Keep conflicting intervening edits intact. Remove dependent undo data at forget. |
| `pending_member`, `checkpoint` | Task-bound unlinked reports have a distinct lifetime under P3. Track scanner position and freshness separately. Neither supplies ownership. |
| `ignored` | Digest is the only field per ignored item. Keep a store-wide revision for invalidation and recovery separately. No recoverable path, name, party, evidence or judgment in the entry. |

Index both directions of claim, observation, occurrence and content joins.
Index site plus native post or media key, task plus attempt, availability by
content, and party plus verdict. Scope native IDs by site, type and parent
where needed. Normalize missing keys explicitly for uniqueness, so SQL
null semantics cannot multiply rows. Never collapse unknown digests.

**Read rule.** Union content supported by claimed sources with content
confirmed for the party. Require an available copy and subtract exclusions
and ignored bytes. Apply the selected filters, then count and page distinct
items. A source may still explain a file when its own copy is unavailable
but another verified copy remains. A negative answer leaves a source item
visible unless Hide absent is on. Source filtering must retain other
origins on the detail view. Keep Mapped coverage at post and member grain.

Use the [SQL examples](examples/membership.sql) as the reference for the
verified subset. Add separate provisional tests. Start with an indexed
read projection for gallery order, keyed by party and item with a descending
saved-time and stable-ID index. Recompute only affected items after writes.
Build large refreshes in batches and swap a completed revision. Invalidate
old eligibility immediately on a removal or changed claim. Never serve a
stale membership row to fill a page. Rebuild only derived rows and compare
them against the rule after each mutation in tests.

## Source matrix

Use the [source audit and its code links](03-vidbee-sources.md#source-anchors)
for each reader. Decode existing files with owner schemas. Load one saved
profile at a time off the request path. Cap file size and work per batch,
mark oversize or damaged inputs partial and keep the last good snapshot.
Use the queue owner's bounded completed-task reads and profile subscription
task links. Its [current task listing](../../../packages/task-queue/src/TaskStore.layer.ts)
can sort the full candidate set on a cache miss and restart from the beginning
if a cursor disappears. Deduplicate retries, detect a non-advancing scan,
and keep scanning separate from gallery reads.

| Profile family | Accept as evidence | Required counterexample |
| --- | --- | --- |
| Instagram | Valid profile, category, saved post and scoped member ID or reported output | Reject a post as profile input. Tagged can carry a different author. A category count cannot identify a file. |
| X, TikTok | Each saved listing of a matched post and any supported per-post manifest rows | Normalized X `/i/web/status` loses its handle. A duplicate active task can still have two discoveries. |
| Threads, Snapchat, VSCO | Parsed profile, matched listing and supported task outputs | An author-bearing URL alone cannot identify the listing or missing carousel members. |
| Pinterest, Facebook, Redgifs | Saved listing keyed by native post or validated post URL, explicit task or subscription connection | A pin, reel, photo or watch URL can omit the owner. Do not invent one. |
| OnlyFans, Fansly | Adapter, saved profile, scoped post and media IDs, browser JSON for the file | A shared posts URL, purchase feed or chat ID alone can be ambiguous. Never join media IDs across sites. |

Use profile-only parsers for paste. Reject credentials and post-only routes.
Collapse equivalent inputs within the draft, retaining listing distinctions.
A known account with no saved files is valid. Keep original observations on
remap. A partial snapshot, stale flag or failed read cannot establish loss.
Do not call Instagram paths that write downloaded flags. Open supported
[SQLite manifests](../../../apps/desktop/src/main/lib/SocialManifest.driver.ts)
read-only by escaped post prefix. Treat a browser JSON summary separately.
A direct download or local import needs an evidenced connection or explicit
manual attachment. RSS and free text alone establish none.

Require both a source connection and a specific file. Record acquisition,
listing discovery and operator attachment as distinct reasons. For a weak
candidate show why it might match and let the operator attach or dismiss it.
Key dismissals by evidence and proposed association. New contrary evidence
may warrant review. Never reopen an unchanged dismissal on refresh. A
missing path, manifest, directory, or failed job supplies no playable file.

## Completion protocol

**D7 input.** Propose an optional `TaskInput.options.sourceContext` value
with version 1, site, observed account locator, optional listing, scoped
post and member keys. Omit unknown fields. A category job may lack a post.
Reuse existing browser profile and media fields. Set the information at
[admission](03-vidbee-sources.md#capture-the-context-before-the-queue-loses-it)
before normalization or deduplication. Validate this value independently.
Ignore unknown versions for attribution, preserve task replay and test every
narrower codec. No party, cookie, raw options, signed URL or command switch
belongs in this value. Do not write a second task to capture a discovery.

**P1 report.** Keep path arrays out of public task output and wire events.

1. At the [gallery executor](../../../packages/downloader-core/src/GalleryDlExecutor.layer.ts)
   success branches, offer a bounded, optional in-process report keyed by
   task ID, unique attempt ID and member key or path. Use inspected
   `after` and `skip` paths and separately the social asset frames. A
   successful social summary checks the manifest and totals. Validate
   individual paths in main. Ignore inspection-only work. Never infer post
   ordinals from download order.
2. Supply the observer at the [executor host](../../../packages/downloader-core/src/GalleryDlExecutorHost.service.ts),
   [compatibility constructor](../../../packages/downloader-core-legacy/src/gallery-dl-executor.ts)
   and [desktop router](../../../apps/desktop/src/main/lib/task-queue-host.ts).
   Keep a bounded in-memory handoff per dispatch. Take the attempt ID from
   the actual executor invocation. Bind it to the current dispatch and
   invalidate the prior token on every new invocation, even without a
   report. Enqueue only bounded work, never await the library in a callback.
3. Publish only after the matching task has successfully transitioned to
   completed. The [queue](../../../packages/task-queue/src/TaskQueue.layer.ts)
   can override an executor's success for cancellation or a failed output
   probe. It persists before emitting a transition. The [transition](../../../packages/task-queue/src/Events.model.ts)
   has an attempt number, and [manual retry or resume](../../../packages/task-queue/src/fsm/index.ts)
   can reuse it. Check the live dispatch token and completed snapshot,
   and reject ambiguous matches. Drop on supersession, pause, cancellation,
   failure, removal, expiry or shutdown. Coalesce duplicates. On overflow,
   missing consumer or crash use supported persisted evidence and mark gaps.
   The existing scheduler, events and success criteria remain authoritative.

**P3 lifetime.** Keep unlinked reports in a task-bound staging table,
excluded from durable snapshots. Validate the task incarnation and successful
attempt before use. Subscribe once to `task-removed`, including descendants.
Purge matching staging rows and invalidate late writers. Reconcile against
the recovered queue after a crash or store outage, before reading staging.
An unavailable queue leaves rows inaccessible until reconciled. Stage no
new report if the completed task has already gone. Do no background hashing
for unlinked accounts.

For a linked source, copy the supported observations, file versions and
resolutions into durable rows in a local transaction. Retire the promoted
staging rows together. The commit is the D14 retention boundary. Serialize
promotion and observed removals in the desktop owner. If removal wins, skip
the report and label the gap. If promotion wins, dropping task history has
no effect on committed evidence. Verify this for partial batches too.
Never hold up history deletion on a party database write.

## File verification

- Start with one streaming reader, 1 MiB chunks and a deduplicated bounded
  queue. Give explicit review priority at a chunk boundary. Checkpoint
  completed files and restart an interrupted hash. Hash linked sources in
  the background. Revalidate an explicitly chosen file on demand.
- Resolve a regular file from trusted output evidence. Check its opened
  identity, size and version before and after hashing and recheck the
  location and revision before publishing. Invalidate on a move, edit or
  replacement. Reconcile [VidBee folder moves](../../video-library-folders.md)
  from supported updates. Never carry a verdict to replacement bytes using
  the old path. A missing volume leaves facts recoverable.
- Use SHA-256 over current stored bytes. Treat manifest and origin digests
  as evidence to check. A pending occurrence is individually browsable
  while no ignores exist. When any ignore exists, withhold new or changed
  candidates from thumbnails, source review, previews and results until
  verified. Show aggregate progress. Keep already verified items usable.
- For a pending judgment, prioritize verification and keep the proposed
  answer in the UI. Resolve to the surviving content, recheck the target
  party and its answer version and surface a conflicting verdict before
  saving. A changed file requires review again. Audio is rejected by the
  write contract. Recheck the current ignore set inside each commit.

## Proposed RPC contract

Use a dedicated `Parties` group. Add each method with its schema, real
handler, client binding and round-trip test in the same change. No
renderer-supplied SQL, arbitrary paths or filesystem requests.

| Procedures | Request → reply |
| --- | --- |
| `Status`, `Refresh` | Optional party → availability, current revision, source coverage, verification counters and retry state. Refresh requests a bounded local refresh only. |
| `Find`, `Get`, `Create` | Search and cursor → summaries. ID → header and counts. Name, kind and request ID → party. |
| `Profiles`, `ResolveAccounts` | Local search or visible locators → bounded profile summaries or per-locator unclaimed, claimed, ambiguous and invalid results. |
| `PreviewAccounts`, `ApplyAccounts` | Tagged link, unlink, transfer, join, split or undo draft → normalized rows, owner conflicts, affected sets, counts and token. Token → atomic delta or typed conflict. |
| `Library`, `Mapped`, `Appearances`, `Sources` | Party, view-specific filters and cursor → typed page, count state, coverage and next cursor. Each view has a distinct row schema. |
| `Details`, `OpenMedia` | Item, party, version and detail section → paged evidence, paths or appearances. Open → checked existing viewer input for that member or a recoverable failure. |
| `ResolveSources` | Up to 100 versioned associations plus attach, dismiss or reopen → changed, skipped and conflicted IDs. Commit valid rows and report each exception. |
| `Judge`, `SetReference`, `SetExcluded`, `Exclusions` | Party, verified item and expected version plus action → resulting state and affected revisions. Page exclusions separately for reversal. |
| `LinkMedia`, `UnlinkMedia` | Up to 20 parties and 500 download IDs plus linked or not → linked, waiting and missing counts, the links each party already had and the unlinked files that come back. Party, item and version → link removed, file kept. A link never claims an account or answers who appears. |
| `PreviewForget`, `Forget` | Verified item → paged affected sets, totals and token. Token → completed removal or explicit cleanup state. |
| `ListIgnores`, `ClearIgnore` | Page → fingerprint abbreviations with unique opaque selections. Selection and revision → cleared. Never recover prior metadata from these entries. |

**Bounds.** Begin with 48 rows, hard cap 100, at most three compact
source labels per tile, 100 account or correction inputs per call and
a 256 KiB encoded page budget. Bound input strings and detail fields.
Truncate only display text. Split pages before the limit, return a resume
cursor and fail a single oversize row explicitly. Use keyset cursors bound
to the view, party, filters, sort tuple and result revision. Page details
and preview sets separately. A changing count is marked partial. Batch
progress reads while visible, initially at most twice per second. Stop on
unmount. Byte progress alone never invalidates a page.

**Writes.** Scope short-lived preview tokens to the document, operation,
selection, affected row versions and evidence revision. Recompute the
impact on commit. If it changed, return a fresh preview and keep the draft.
Use request IDs for retried creates and a single-use commit token with
read-back for uncertain outcomes. Never replay a transfer implicitly.
For large joins or splits, stage a versioned assignment set and switch
the active version in a short, guarded transaction. Preview undo against
the changed rows. Preserve later edits. Do not persist sensitive previews.

**Failure handling.** Use typed invalid input, account claimed with holder,
stale preview, stale cursor, changed or missing file, verification pending,
limited coverage, unavailable store and cleanup pending. Invalid cursors
refetch around the last stable item, falling back to the nearest anchor.
An unavailable store is distinct from an empty one. Keep opaque IDs,
handles, paths, hashes, session data and raw errors out of routine telemetry.
Record operation name, timings, counts and error codes only.

## Desktop routes and viewer

Use the [renderer seams](01-party-page.md#how-it-fits-the-existing-desktop).
Lazy-load `/parties` and `/parties/$partyId`. Preserve the active sidebar
destination across child routes. Provide Library, Mapped and Appearances.
Place source review under accounts. Keep history clearance and exclusion
copy distinct from deletion. Start with [English strings](../../../packages/i18n/src/locales/en.json)
and complete actual translations across all 14 locales.

Resolve the selected item in main and recheck availability, ignore status
and party eligibility. Select a surviving verified copy when necessary.
Use a live download route only if it identifies the exact requested file.
Otherwise compose the existing still viewer or playback components with
a checked local source. Disable task-dependent actions when their records
are gone. Do not synthesize a download or transcript. Keep the origin
party, view, filters, stable selection, scroll and focus in window state
through next, previous, transcript tab changes and Back. Avoid paths in URLs.

Resolve Home and Subscriptions shortcuts in batches. Name the source when
there are several. Mount one shared profile launcher reachable outside
Home. Explicitly opening controls can inspect a profile and a subsequent
map may enqueue downloads. Passive reads use neither that launcher nor
remote thumbnails. Keep appearances separate from
[image triage](../image-detail-triage/00-status.md), including key bindings,
data and destructive actions.
