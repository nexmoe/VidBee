# Party library research packet

**Research and [implementation plan](07-action-plan.md) accepted by
Benjamin on 2026-12-16.** The ten work packages and their
[acceptance tests](09-acceptance.md#acceptance-matrix) are the baseline.
Benjamin subsequently requested implementation and the
[social collection extension](11-social-collection.md). See the
[implementation and verification record](10-implementation.md) for current
behavior, proof and limitations. Installation and release remain separate.

The December 21 interface redesign has its own [page and component inventory](12-interface-inventory.md),
[design panel and action plan](13-interface-plan.md) and
[interface verification record](14-interface-verification.md).

The plan preserves the 20 interview decisions below and adds
[P1 on reporting saved carousel files](07-action-plan.md#p1--report-individual-gallery-files-after-success),
[P2 on recovery after forgetting](07-action-plan.md#p2--protect-later-forgets-during-recovery)
and [P3 on unlinked reports](07-action-plan.md#p3--tie-unlinked-reports-to-task-history).

The original research records the owner's decisions separately from the
engineering options. The later request covers local development and isolated
tests. It leaves the installed application's profile in place.

## Owner direction

On 2026-12-16 Benjamin asked for a new VidBee page that connects media across
sources through a party with many social accounts. Keep the current download
core. Use Social Mapper as the reference and investigate which of its
capabilities fit VidBee.

## Read this first

**Build the library around three independent relationships.** A party owns
accounts. An account can lead to many posts and files. A person can appear
in a file from any account. Link ownership once, keep all supported sources
and review appearances separately. A collective's entire library stays with
the collective even when two members share one photo.

The new **Parties** destination opens local media first. VidBee keeps its
existing downloaders, saved profiles, files and viewers. A dedicated desktop
capability reads those records and retains the organized library in
`userData/parties.db`. Newly queued profile tasks can carry optional source
evidence. The later planning interview also approved a separate, optional
report of saved gallery paths on successful completion. No lab runtime,
data import or unified mapper rollout is necessary.

**The critical uncertainty is historical coverage.** A task can describe
an entire carousel while recording a single file. A post can belong to
several listings. A title or folder cannot fill in missing evidence. Never
promise that every file can be recovered or assign a whole folder to an
account. Keep useful partial results visible.

| Read | What it covers |
| --- | --- |
| [Implementation and verification](10-implementation.md) | Operator guidance, schema, test evidence and limits |
| [Social collection](11-social-collection.md) | Explicit collection, tags, metadata, graph and the C1–C13 decisions |
| [Implementation action plan](07-action-plan.md) | Work packages, dependencies, exit criteria and planning decisions P1–P3 |
| [Implementation contracts](08-contracts.md) | Store, account evidence, file reporting, verification, desktop wiring and RPC design |
| [Acceptance and recovery](09-acceptance.md) | Test matrix, resource targets, backup, recovery and rollback |
| [Party page and worked example](01-party-page.md) | Navigation, linking, source correction, mapping, review and the existing viewer boundaries |
| [Interactive example](mockups/party-library.html) | A local, resettable way to try one file under multiple parties, using fictional records |
| [Social Mapper findings](02-social-mapper.md) | What to adapt, which assumptions to drop and which features lack a running producer |
| [VidBee source audit](03-vidbee-sources.md) | Evidence by platform, current gaps and the points where enqueue still knows the source |
| [Identity and membership](04-library-model.md) | The inclusion rule, identity changes, exact copies, background verification, retention and forgetting |
| [Desktop integration](05-desktop-integration.md) | Database ownership, backup, RPC mounting, failure isolation and host rules |
| [Verification and planning handoff](06-verification.md) | Reproducible examples, test results, proof obligations and remaining engineering choices |
| [SQLite examples](examples/membership.sql) | Twenty fictional cases for checking membership, filters and rediscovery without an application database |

Five Claude Fable 5.2 High investigations covered lab identity, lab media
review, VidBee attribution, desktop interaction, and storage and transport.
This packet reconciles their findings against the two source trees. The
interview below takes precedence over research recommendations.

## Design interview

The questions concern VidBee. A choice made for the lab does not automatically
become a VidBee decision.

### D1 · Open on the combined library

Show media across all linked accounts immediately, with its sources visible.
Provide a separate review view and a filter for confirmed appearances. A tag,
a repost or a download through an account does not establish who appears in it.

### D2 · Separate downloaded media from mapped posts

Open the local gallery without waiting on site access. Show the saved map and
what remains to download in a separate view. Use explicit actions to reach
VidBee's existing account controls. Opening a party or looking at stored maps
must not start a map or queue downloads.

### D3 · One confirmed owner per account

A party can own multiple accounts, including several on the same platform. An
account can be unclaimed or have one confirmed owner. A shared account can
belong to a collective. Review can connect an individual file to any people
who appear in it without bringing the collective's entire library into theirs.

### D4 · VidBee owns its library

Start with existing VidBee profiles and media. Create the parties and links in
VidBee. Carry over useful behavior from Social Mapper. Do not import its
records, read its data directories, require it to run or share browser sessions.

### D5 · Link accounts explicitly, in batches

Select saved profiles, paste profile URLs or combine both in one pass. Show
a preview of the accounts and media affected before confirming. Do not
automatically join matching handles. Local match suggestions and online
bio-link discovery are outside the selected workflow.

### D6 · Recover historical media with evidence

Automatically include supported matches and retain every verified source for
a file. Offer uncertain matches in a separate source-review list with reasons
and bulk attach or dismiss. Resolving a source does not say who appears in
the file. An appearance judgment does not claim an account.

### D7 · Preserve source details on new profile tasks

Where known, carry the account, listing and post at enqueue time. Leave the
party ID out of download tasks so relinking continues to work. Keep old tasks,
download behavior and queue scheduling unchanged. The page need not wait on
the unified mapper proposal.

### D8 · Collapse verified byte-identical copies

Show one gallery entry per proven identical file content, preserving every
source and location. For the same party the verdict applies to that content
across copies. Keep lookalikes separate. Defer visual similarity groups and
bulk verdict propagation across different content.

### D9 · Review individual images and whole videos

Judge each image independently, including each file of a carousel. For a
video, appearing anywhere qualifies for one file-level judgment. No time
ranges. Audio remains browsable through its sources and has no visual verdict.

### D10 · Create with a name and kind

Choose person, organization or collective and enter a name. A party can start
without a picture. Allow a cover and additional reference stills to be chosen
later. The lab's mandatory first reference does not carry over.

### D11 · Reconcile renamed and reused handles explicitly

Preview and undo account reconciliation. Allow an operator to join profiles
after a rename or separate the history of a reused handle. Preserve the
original sources. Never merge two accounts on a matching name alone.

### D12 · Preserve judgments across unlink and reassignment

Changing account ownership changes only membership derived from that
source. Keep the original parties' judgments and confirmed appearances.
The new account owner receives no inherited judgments. A confirmed
appearance is enough to keep an available file in a party's library even
when the last linked source is removed.

### D13 · Absence leaves the source library intact

An absent verdict leaves an item visible by default wherever its source
qualifies it. Keep the source label, exclude the item from that party's
confirmed appearances and offer a filter to hide absent items.

### D14 · Clearing download history preserves the party library

Keep indexed source associations, pointers to saved files and review work
independently of task retention. Explain this when clearing history. Provide
a separate way to forget the organized records. Clearing history leaves the
actual media on disk. This cannot recover evidence that disappeared before
it was indexed.

### D15 · Use a separate SQLite database

Store the organized library in `userData/parties.db`. Keep media in place,
isolate library failures and schema changes from downloads, include the
database in backup and recovery, and refresh it from existing VidBee
records. The durable decisions and historical sources are valuable data.
Rebuilding a cache cannot replace them.

### D16 · Add a dedicated Parties Effect RPC group

Serve paged reads and durable edits from the desktop main process. Keep
the frozen legacy IPC surface stable. Isolate storage failures to the party
page and verify that existing windows still start. The exact procedures,
schemas and mounting arrangement need implementation proof.

### D17 · Verify linked files in the background

Let browsing start immediately. Limit background verification to linked
accounts, show progress and prioritize the file under review. Combine
copies only when the bytes have been verified. There is no requirement to
scan the entire disk or hash every VidBee download before opening a party.

### D18 · Add a Parties sidebar destination and account shortcuts

Make Parties a first-class desktop destination. On identifiable profiles
in Home and Subscriptions, offer **Open party** for a claimed account or
**Link to party** for an unclaimed account. Preserve the existing lists
and viewers.

### D19 · Separate party exclusion from library-wide forgetting

Allow exclusion of a file from one party without affecting other parties.
A distinct **Forget from library** action previews all affected sources,
copies and reviews before removing the indexed information across parties.
Neither action deletes media from disk.

### D20 · Suppress rediscovery with a local fingerprint

After library-wide forgetting keep only a local ignore fingerprint for
the exact bytes. Remove the associated sources, locations and reviews.
Skip matches in later scans until the user clears the ignore entry. A
visually similar file with different bytes is independent under D8.

## Evidence baseline

| Checkout | Revision inspected | Role |
| --- | --- | --- |
| VidBee | `69ffc45ce783697954b9ab969fda39cb54e91720` | Host app, storage and desktop behavior |
| beep-effect-private | `e761985bce11e96ebcf7064a68483de7218d41f6` | Reference implementation in `apps/labs/social-mapper` |

Paths in the packet are relative to the named checkout. The lab remains an
active private application. Its source is useful evidence and its types are
app-local. See its `AGENTS.md` and the private repository's
`standards/architecture/15-lab-apps.md` on promotion and imports.

Use the VidBee source at the recorded revision to assess feasibility.
[Unified mapper](../../design/unified-mapper.md) is a proposal against an
older revision. The [Effect port plan](../../effect-port/PLAN.md) and
[port guide](../../effect-port/PORT-GUIDE.md) govern the host.
