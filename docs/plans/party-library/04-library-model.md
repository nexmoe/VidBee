# Identity, membership and change

The [interview](00-status.md) settles the behavior. This chapter proposes a
model that satisfies it. Names here describe facts a planner must represent.
They do not prescribe tables, API signatures or a migration.

## The rule for one tile

For a party and a piece of content, first require an available local file
that has not been explicitly excluded for that party.
Then include it if **one of its supported sources belongs to the party or
the party has a confirmed appearance**. Combine the reasons before counting
and paging. A single piece of content can qualify for several parties. Only
the account claim is exclusive.

| Local file | Linked source | This party's judgment | Default library | Confirmed | Hide absent |
| --- | --- | --- | --- | --- | --- |
| Yes | Yes | Unjudged | Yes | No | Yes |
| Yes | Yes | Absent | Yes | No | No |
| Yes | Yes | Appears | Yes | Yes | Yes |
| Yes | No | Appears | Yes | Yes | Yes |
| Yes | No | Absent or unjudged | No | No | No |
| Yes, excluded here | Either | Any | No | No | No |
| No | Either | Any | No | No | No |

The last column describes visibility with **Hide absent** turned on. Audio
qualifies only through a source. A mapped post can have no local file, one,
or several. Its map coverage is measured by supported post members and
file availability. Gallery counts measure distinct local content. Never
subtract one count from the other to find missing downloads.

## Facts to retain

| Fact | Identity and constraints | What changes over time |
| --- | --- | --- |
| Party | Stable, non-recycled local ID. Name and kind are required. | Names, chosen cover and optional reference stills can change independently of links. |
| Account | Stable local ID scoped to a site. Record an external account ID when trustworthy. | Retain observed locators, former handles and identifying evidence. A locator can describe different holders over time. |
| Claim | At most one active party per account, enforced in storage. | A previewed change can release or reassign the account. Serialize conflicting writes. Return the current holder on conflict. |
| Source observation | Site, observed locator, listing, post, optional native media ID or ordinal, available evidence and optional task reference. | A post may be discovered through multiple accounts. Keep original observations through reconciliation and remapping. The listing owner and post author can differ. |
| Source resolution | A relationship between an observation, the resolved account and a specific local occurrence. Record evidence and any manual decision. | Attachment, dismissal and correction apply only to that association. Retain the dismissed candidate across an unchanged rescan. New conflicting evidence should be inspectable. |
| Local occurrence | A file location and observed file version, independent of task lifetime. Many observations can resolve to it. | Current, unverified, replaced, unavailable or moved. Distinct local copies can share verified content. Several observations can also point to the very same path. |
| Content | SHA-256 of the **current stored file bytes** when verified. A provisional file needs its own identity until verification finishes. | Tagged files, edits and re-encodes may be different content. Preserve the original hash for provenance only. Never group two null hashes. |
| Appearance | One current human judgment for each party and verified content. Appears or absent. No judgment means unreviewed. | Clearing returns to unreviewed. A copy of the same bytes shares this party's judgment. Unlinking, remapping or changing another party's verdict cannot change it. |
| Reconciliation | A change to how historical observations resolve, with the affected IDs and prior assignments. | Preview joins and splits. Retain enough state to undo without deleting the original profiles or overwriting intervening edits. |

The **durable** part includes operator decisions and the indexed evidence
that may no longer exist elsewhere. Counts, thumbnails, progress and derived
membership can be recalculated from retained facts. A command to rebuild
those views must not recreate the whole database from today's task queue.

## Reading and reviewing without a full scan

1. **Open quickly.** Read a bounded local page and show the extent of
   coverage. A supported unverified occurrence can be browsed while it has
   its own tile. Use a stable position and indicate that duplicates may
   collapse. Avoid producing two tiles for one known physical occurrence.
2. **Verify in the background.** Limit work to linked sources. Prefer files
   under review, stream bytes in bounded chunks, cap simultaneous readers
   and resume interrupted work. A manifest digest is useful evidence. It
   may describe a file since edited or replaced. A matching path, size and
   timestamp can help schedule checks but do not establish byte equality.
3. **Protect a pending verdict.** For an unverified item, prioritize the
   read and bind the answer to verified content only. Check file identity
   before and after reading and again on save. Discard a result computed
   across a change. If an existing verdict appears on collapse, surface it
   before overwriting it. Keep focus on the surviving tile.
4. **Join by content.** Attach each verified occurrence to its content.
   Keep all locations and sources inspectable. A file reached through an
   unlinked account can remain through D12 without starting a broad scan of
   that account. Refresh an explicitly opened file as needed.
5. **Refresh incrementally.** Prefer bounded source snapshots, a durable
   checkpoint and idempotent writes. A running map, interrupted read,
   unreachable volume or missing permission cannot prove deletion. Always
   distinguish provisional counts and missing coverage from zero.

The exact concurrency limit, fingerprint cache policy, progress events and
behavior during simultaneous external edits need proof with local fixtures.
Treat a metadata-only rewrite as different stored bytes under D8. Where
two unchanged copies survive and a third changes, the unchanged copies
keep the verdict and the changed file needs its own review.

## Lifecycle cases that can silently corrupt a library

| Event | Required outcome or design guard |
| --- | --- |
| A handle is reused after a rename | Allow explicit separation by historical evidence. A date range can help selection. Do not assume every discovery after a date belongs to a new holder. |
| A reconciliation would put one account under two parties | Show both owners and the affected sets. Reject the conflict until resolved. An undo against newer changes must itself preview conflicts. |
| A second download has identical bytes under someone else's account | Preserve both sources and one verdict per party. An identical file never connects the two accounts. |
| One path disappears | Open another verified copy when possible. If all copies are missing, preserve source and review facts and mark unavailable outside the playable gallery. Revalidate a returning path. |
| A move or external edit reuses a path | Retain appearances for the original bytes. A matching verified move can recover them. A replacement cannot inherit them from the previous path. |
| A history row is removed | Keep already indexed evidence and reviews. No mandatory relation to a live task. A file still needs an open path when the download-ID route has lost its record. |
| Exclude from this party | Hide the content here, even if several sources qualify it. Other parties keep their own libraries and reviews. Make the exclusion reversible and distinct from an absent judgment. |
| Forget from library | Preview every party, occurrence, source, review and affected reference. Remove the file's organized records across parties without altering the original files, claims, maps or tasks. Retain only a local ignore fingerprint for the exact bytes. |

### Reconciling quick browsing with forgetting

D17 allows provisional items while hashing. D20 creates an important
exception. When ignore fingerprints exist, a new unverified candidate
might be a forgotten file. To avoid briefly revealing it, keep that
candidate out of visible results until it passes the ignore check. Still
open the existing index immediately and report how many candidates await
verification. Checking an ignore list after rendering would be too late.

Proposed handling for **Forget from library** is to verify current bytes
before confirmation, transact the removal and fingerprint together, and
invalidate in-flight scans and cached thumbnails. Recheck the ignore set
when committing each scan. Scrub paths and file associations from undo
records as well as current rows. Keep no labels, paths, party IDs or review
history in an ignore entry. Explain that the fingerprint remains local and
allow clearing it. Clearing permits a new discovery. It cannot restore
forgotten judgments. A map may still describe its post, and Home may still
list the task. Neither belongs to the party database.

## What the storage decision changes

[D14–D15](00-status.md#d14--clearing-download-history-preserves-the-party-library)
require a self-contained local index for retained sources. A query that
joins each request back to live download tasks would lose old records.
Copy only the evidence needed to explain inclusion, locate the file and
support corrections. Never duplicate media, full task inputs, cookies,
signed resource URLs, login state or a whole private profile as a shortcut.
Keep identifiers, paths and handles out of routine logs.

Use a local transaction for a previewed mutation, with versions or equivalent
staleness checks. File reads, hashing and calls to existing VidBee services
belong outside it. Revalidate observations before a short commit. No
operation needs to change the task and party databases in a single write.
Record the precise point at which a file becomes indexed. If history is
cleared before the first observation is captured, VidBee may be unable to
reconstruct its discovery path.
