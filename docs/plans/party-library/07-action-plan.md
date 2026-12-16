# Implement the Parties library

**Accepted by Benjamin on 2026-12-16.** W0–W9 and their
[acceptance tests](09-acceptance.md#acceptance-matrix) are the implementation
baseline for [D1–D20](00-status.md#design-interview) and [P1–P3](#planning-decisions).
The [implementation record](10-implementation.md) tracks these packages and
the subsequent [social collection decisions](11-social-collection.md).
Release remains a separate task.

**The first milestone is a gallery that survives history clearing.**
Create Northline, link its saved Instagram and X profiles, open the second
image in a carousel, clear the fixture's download history, restart and open that
same image again. This exercises the real storage, transport and viewer
boundaries before investing in all eleven profile families. Then prove
that marking Rei in one shared photo puts only that photo in Rei's library.

The change belongs to the VidBee desktop. Preserve the existing queue,
downloaders, folders, profile controls, subscriptions and viewers. Adapt
[Social Mapper's distinctions](02-social-mapper.md) inside VidBee. Exclude
lab imports, automatic account matching, face recognition, visual similarity,
folder reorganization and a unified mapper rewrite from this delivery.

| For this work | Use |
| --- | --- |
| Pick the next change and know when it is done | [Delivery order](#delivery-order) and [work packages](#work-packages) |
| Implement the storage, evidence, viewer and RPC boundaries | [Contract and integration notes](08-contracts.md) |
| Build fixtures, test failures and decide whether to expose the feature | [Acceptance and recovery](09-acceptance.md) |
| Check the agreed user experience | [Party page](01-party-page.md) and [interactive example](mockups/party-library.html) |

The delivery order and acceptance criteria are settled. The proposed
engineering defaults can be refined against the tests. A change to
ownership, retention, visibility or download behavior needs an explicit
decision in this record.

## Planning decisions

### P1 · Report individual gallery files after success

Benjamin approved this addition on 2026-12-16. For new multi-file gallery-dl
downloads, let the desktop index the individual saved paths after a successful
task. Reporting is optional. A missing listener, a rejected report or a
library failure must leave the download result and queue behavior unchanged.
Keep D7's optional account, listing and post context separate from this
report. There is no party ID in either. This closes a gap for future
carousels. Older tasks still need independent evidence for each member.

### P2 · Protect later forgets during recovery

Benjamin chose this on 2026-12-16. Retire VidBee-managed recovery copies
that still contain a forgotten record. Apply current ignore fingerprints
before making restored data visible. Warn when an external backup predates
the available protection. VidBee cannot change a backup someone copied
elsewhere or reconstruct a lost ignore set from an older snapshot.

### P3 · Tie unlinked reports to task history

Benjamin chose this on 2026-12-16. Keep a new carousel's extra paths while
its task exists so the account can be linked later. Drop unlinked reports
with history. Once linked and indexed, retain the evidence independently
under D14, including after a later unlink. Background hashing is limited to
linked files. Receiving a report alone never starts a hash or creates a party.

## Delivery order

**Completed on 2026-12-16.** The [acceptance record](10-implementation.md#acceptance-evidence)
links each row to its tests and records the results, separate dependency
checks and timing limits. The combined checkout passed the repository
suite and the isolated Linux package passed the desktop journeys and
frozen comparisons. Installation and release remain separate.

| Work | Depends on | Observable result | Proof |
| --- | --- | --- | --- |
| [x] W0 | Start here | Reproducible evidence, schemas and failure cases | T1, T2 |
| [x] W1 | W0 | Create, find and reopen a party through the desktop | T3, T4 |
| [x] W2 | W1 | Link two saved accounts and reopen image two after history clear | T1, T2, T5 |
| [x] W3 | W0 for characterization, W2 for end-to-end proof | New downloads supply reliable context and member paths | T6 |
| [x] W4 | W2 | Verify exact bytes in the background and keep all sources | T5, T7, T12 |
| [x] W5 | W4 | Confirm appearances for any party and choose reference stills | T1, T8 |
| [x] W6 | W5 | Correct sources, transfer accounts and undo a rename or split | T2, T9 |
| [x] W7 | W2 and W3 | Browse saved maps, expand profile coverage and reach account controls | T2, T6, T10 |
| [x] W8 | W6 and W7 | Exclude, forget, restart and recover without reviving records | T3, T11 |
| [x] W9 | W8 | Publish the destination and shortcuts after the full desktop proof | T1–T13 |

**Parallel work.** Once W0 fixes the fixture IDs and contracts, characterize
enqueue paths while W1 establishes the store. After W2, verification and
the remaining site readers can proceed independently. W7 integrates the
new reports before its final proof. Use one integrator for the shared RPC
group, desktop boot, strict file lists, schema versions, router and locale
keys. Every change carries its own tests and any needed translations. Merge against the
current host revision and repeat the combined tests at W8 and W9.

## Work packages

### W0 · Pin the inputs and failure cases

1. Start at the [recorded revisions](00-status.md#evidence-baseline). Check
   for drift in the queue, desktop group, viewer and SQLite driver before
   touching them. Read the [port guide](../../effect-port/PORT-GUIDE.md).
2. Build the [Northline fixture](09-acceptance.md#fixture) in disposable
   app data. Use real, distinct image bytes, a video, controlled task rows,
   saved maps and a post-scoped manifest. Include an unrelated file next
   to the carousel. Run the existing SQL cases as the independent expectation.
3. Define the [model and wire types](08-contracts.md) first. Pin examples
   for versionless tasks, unsupported options, conflict, stale preview,
   hidden capture denial, partial enumeration and unavailable stores.
   Record current queue arguments, timings relative to events, window startup
   and navigation before changing them.

**Exit.** The fixture has independent expected results before and after
removing a task. Mutate a sample result to assign the directory, omit a
listing or conflate the two images. The assertions catch all three errors.
Run each later test against the real component as it lands.

### W1 · Create and reopen a party

1. Add the scoped store owner and first migration. Establish snapshot,
   restore and incompatible-version handling **before** accepting durable
   edits. Prove that failed acquisition leaves the rest of VidBee usable.
2. Mount only the implemented Parties methods. Start with status, create,
   search and detail. Wire the desktop client and real directory and detail
   routes behind the fixture entry. Create using name and kind. Allow
   duplicate names with distinct IDs and show initials without a cover.
3. Add a retry state for the page. A failed shortcut lookup must leave the
   Home or Subscriptions list usable. Check repeated open, window reload,
   shutdown, reduced mounts and hidden capture access.

**Exit.** A person, an organization and a collective survive restart and a
fixture restore. Two simultaneous opens acquire one owner. Startup succeeds
with an unreadable party database and the legacy IPC inventory is unchanged.

### W2 · Open a carousel member after history clearing

1. Begin with supported Instagram post and media IDs, X saved listings and
   per-post manifests, completed task outputs and explicit profile subscription
   joins. Read local snapshots without invoking a site. Import idempotently in
   bounded batches. Use the [two-member X fixture](09-acceptance.md#fixture)
   for the first proof. Record unknown coverage where only counts survive.
2. Select saved profiles and paste profile URLs together. Preview owners,
   rejected addresses, duplicate inputs and counts of new files, extra
   sources and uncertainties. Commit the approved selection atomically.
   A stale or conflicting claim preserves the draft and names its holder.
3. Page an initial Library of distinct occurrences with source details.
   Show that verification is pending. Reuse the viewer with a selected
   occurrence and a party return location. Explain at history clearing that
   indexed records survive, unlinked reports expire and unindexed evidence
   can be lost. Point to the separate forget action when available.

**Exit.** Link Instagram and X, open the second file, clear history after
the index commit, restart, open it again and return to the same place.
The adjacent file never appears. Without evidence for image two, show
partial coverage. No scan, map or download is required to reopen indexed
media. At this stage unverified copies may still be separate.

### W3 · Capture evidence while a download still knows it

1. Implement D7 at the [actual admission points](03-vidbee-sources.md#capture-the-context-before-the-queue-loses-it).
   Compare old and new inputs through persistence, retry and executor decoding.
   Preserve secondary X discoveries even when no second task is admitted.
2. Implement [P1](#p1--report-individual-gallery-files-after-success) using
   the [completion protocol](08-contracts.md#completion-protocol). Observe
   the existing successful gallery output without extending the public
   task result. Hand off paths to the desktop outside the queue's critical
   work. Exercise both the standard and social protocol branches.
3. Implement [P3](#p3--tie-unlinked-reports-to-task-history). Test linking
   before and after history removal, including a crash during promotion.
   Run the failure matrix before enabling the production listener. Show
   incomplete coverage when a report is lost. Never repair a gap by
   downloading again, parsing console logs or scanning a directory.

**Exit.** A new two-image job supplies both paths even when the persisted
output has one. Cancel, pause, retry, old callbacks, disk failure and an
absent consumer leave the same queue behavior as the W0 control.

### W4 · Verify copies without delaying browsing

1. Stream current file bytes, one bounded job at a time initially. Persist
   progress by completed occurrence. Prioritize a selected file. Use the
   [verification rules](08-contracts.md#file-verification) on every write
   that depends on content identity. Implement ignore checks here, before
   any UI can set an ignore entry.
2. Collapse identical bytes, preserve every source and path, invalidate
   changed pages and carry focus to the surviving item. Show partial,
   pending and unavailable counts separately. Handle a move, replacement,
   metadata edit and loss of a volume without discarding prior answers.
3. Run the large fixture now. Inspect query plans and bound admission,
   hashing, page size and invalidations before adding more filters.

**Exit.** Northline's four saved occurrences become three distinct items.
Two equal-looking files with different bytes stay separate. An already
indexed page opens while a video is hashing. A stale worker cannot publish
an ignored or replaced file.

### W5 · Review appearances separately

1. Add Appearances with a named target, reasons, status counts, Appears,
   Absent and Clear. Allow switching to a party with no linked account.
   Hold the last answered item in place for correction. Keep triage keys
   independent. Wait for verification and surface a concurrent answer.
2. Add Confirmed appearances, Hide absent, account and media filters to
   Library. Apply the same membership query to cards, counts, viewer order
   and next or previous. Browse audio through its sources only.
3. Allow an indexed still to be a cover or an extra reference. Offer
   replacing and clearing the cover. Use initials if unavailable. Choosing a
   reference never changes a verdict.

**Exit.** Confirm Rei and Sol in the same photo. Both see it without
inheriting the album. Clear Rei's answer and verify Sol keeps it. Mark the
stage absent for Northline and verify the default still has three items. A late appearance
in a video is one judgment for the whole video.

### W6 · Repair the evidence and change ownership

1. Build Review sources under account management. Page candidates with
   reasons and conflicts. Scope attach, dismiss, reopen and correction to
   the selected associations. Report each skipped or stale row. Remember
   dismissals for unchanged evidence.
2. Implement preview and apply for unlink and explicit transfer. Include
   unique gains, losses and files that will remain through another source
   or appearance. Apply a single-owner constraint in the database.
3. Implement reversible rename joins and reused-handle splits over chosen
   observations. Retain the old source, resolve future ambiguous arrivals
   through review and preview an undo against intervening edits.

**Exit.** Two windows cannot claim one account. Moving Northline's account
does not transfer any verdict. A split and a later edit can coexist. An
outdated undo identifies the conflict without overwriting the newer choice.

### W7 · Complete source coverage and desktop navigation

1. Complete the [source matrix](08-contracts.md#source-matrix). For each
   site, test profile selection, valid and invalid paste, recorded evidence,
   and partial or missing coverage. Use the same account resolver for
   linking, saved maps and shortcuts.
2. Add Mapped by account and listing. Keep saved posts, actual files and
   distinct items as separate counts. Expose partial, missing, unavailable
   and unknown states. Open the existing profile controls only on an
   explicit action. Show when the current setting can queue downloads.
3. Mount the single account launcher where Parties can reach it. Integrate
   the sidebar and identifiable Home and Subscriptions shortcuts in the
   fixture. Preserve the existing lists, viewer and subscription actions.
   Finish keyboard, layout and translated-state checks across the routes.

**Exit.** All eleven families have offline fixtures. Opening a party or a
map starts no network requests, mapping jobs or downloads. Launching
profile controls explicitly behaves as it does from Home, including both settings
for automatic downloads. Back restores position and focus.

### W8 · Separate exclusion, forgetting and recovery

1. Implement reversible exclusion per party. Show where to restore it.
   Explain that Absence, exclusion, clearing history and deleting media
   have different effects.
2. Add a library-wide impact preview, stale-preview rejection and a
   durable forget operation. Cover every copy, source connection, party,
   reference and review. Remove affected undo entries. Keep only the
   ignored digest for this content. Clear it separately.
3. Exercise [recovery and rollback](09-acceptance.md#recovery-and-rollback)
   with the verifier active. Test interruption at every persistence boundary
   and the survival of unrelated data. Withhold the action until cleanup,
   restart, restore and multi-window invalidation all pass.

**Exit.** A second window, late worker, older backup and rescan cannot
restore forgotten information under the active ignore policy. The media
on disk and original maps and tasks remain untouched. Clearing an ignore
allows a future discovery with no resurrected answers.

### W9 · Prove the integrated desktop and expose the page

1. Run the [full acceptance matrix](09-acceptance.md#acceptance-matrix),
   repository gates and offline candidate journeys. Repeat with the store
   unavailable and verification in progress. Compare the existing desktop
   surfaces against the same starting revision.
2. Document measured coverage by fixture, resource limits, error states,
   compatibility and recovery. Add operator guidance covering retention,
   ignored fingerprints, backups and the limits of historical recovery.
3. Enable Parties in normal desktop navigation with the same handlers
   and routes exercised in the fixture. Repeat the packaged checks on the
   actual candidate. Keep the previous application and compatible recovery
   path available. A failing gate holds exposure.

**Exit.** All proofs have evidence on the candidate, including the gallery
after history clearing, the full Northline example and recovery after
forgetting. Record any skips separately. Installation, handling a personal
profile and release are outside this planning task.
