# The boundary with VidBee

The adopted architecture is a desktop feature with **its own SQLite file**
and **a dedicated Effect RPC group**. Ownership ends at the existing
profiles, tasks, subscriptions, manifests and files. Read those sources
through narrow adapters and preserve their existing writers. The one
agreed queue addition is [optional source context](03-vidbee-sources.md#capture-the-context-before-the-queue-loses-it).

## What goes where

| Owner | Responsibility | Limit |
| --- | --- | --- |
| Existing profile and queue packages | Site parsing, listing and post observations, queue admission and optional context on new tasks | No party IDs, claim policy, library migration or new scheduling semantics |
| Desktop main | Reconcile source records, verify files, store local decisions, query membership and return bounded projections | Never require a running lab or a call to a social site to serve a library query |
| Desktop shared contracts | Schema-backed identities, page cursors, results and typed failures for the Parties group | No file handles, cookies, task option bags or SQLite drivers |
| Renderer | Directory, gallery, account previews, source corrections, mapping links, review and viewer return state | No private store reads, ownership inference from titles or joins over unbounded profile lists |
| Existing shared UI and i18n packages | Reusable presentational controls and translated text where appropriate | Domain decisions stay behind the capability. Preserve Home and subscription behavior. |

These placements follow the desktop capability split in the
[Effect plan](../../effect-port/PLAN.md) D10–D11. Exact package boundaries
remain a planning choice. There is no known second application consumer for
the party store. Prefer a desktop-owned feature with the narrowest necessary
shared contracts. Revisit a dedicated package if a second consumer emerges.

## A second file has consequences

The host opens `userData/vidbee.db` via [database.ts](../../../apps/desktop/src/main/lib/database.ts)
and runs migrations on acquisition. [Database path](../../../apps/desktop/src/main/lib/database-path.ts)
locates the file. The audit considered three approaches.

| Option | Benefit | Cost and decision |
| --- | --- | --- |
| Separate `userData/parties.db` | Independent upgrades, failure handling and restoration. Indexed review and source queries can work without a surviving task. | **Selected in D15.** Own handle, migrations, backup and cross-store refresh. No transaction spanning tasks and library. |
| Additive tables in `vidbee.db` | Existing handle and optional joins to live tasks. [DbSchema](../../../packages/db/src/Migrations.layer.ts) shows the applier pattern. | A viable alternative from the engineering audit. It couples lifecycle and failure domains. D14 still requires retaining source evidence independently. |
| JSON sidecars | Straightforward for a few account links. | Whole-file writes and reverse lookups across large numbers of per-content judgments are a poor fit. The unified mapper's sidecar decision covers maps only. |

Keep the existing Drizzle journal untouched. The [owner review](../../effect-port/OWNER-REVIEW.md)
item 26 records a generated `DROP TABLE download_history` from snapshot drift.
Never run a generated migration against the owner profile to test this idea.

**Proposed lifetime.** Mount handlers independently of storage availability.
Open the new file through a scoped desktop owner on first use. A failed
read, incompatible version, locked file or failed upgrade should leave
downloads, Home and subscriptions usable. Offer a repair or retry state on
Parties. A failed shortcut lookup may withhold that shortcut. Never erase or
silently recreate an unreadable store.

**Driver.** The [port guide](../../effect-port/PORT-GUIDE.md#database-access)
requires `better-sqlite3` until driver cutover. Use the existing
[handle adapter](../../../packages/db/src/legacy/index.ts) at the permitted
host boundary. Request `SqlClient` in strict code. Release the handle runtime
before closing the handle. Do not import legacy implementations into a strict
graph or open the same file through two drivers. Apply the guide's explicit
transaction modes, row decoding and SQL-only transaction rules. Await file
I/O and compute hashes outside transactions.

**Recovery.** Give the file its own schema version and atomic, repeatable
upgrades. Prove reopen, failed migration, rollback to a compatible app and
restoration on disposable profiles. Extend the backup procedure to cover the
new database and any durable reference material. Use a consistent SQLite
backup or quiesced snapshot that accounts for uncheckpointed WAL data.
Restore the prior data rather than starting empty. Refresh derived facts
after restore. Test that manual links, dismissals, reconciliation history,
appearances and indexed evidence for removed tasks survive.

## The transport must be safe for other windows

An oversized saved-profiles reply previously retired a window client.
The [December transport amendment](../../effect-port/PLAN.md) at lines
569–570 raised accounting limits and explicitly left paging to future work.
[Downloads.rpc.ts](../../../apps/desktop/src/shared/Downloads.rpc.ts)
lines 56–73 and 139–180 still include whole-map replies alongside Instagram
summaries. Pulling all of them into React and slicing a grid there would
repeat the failure.

Recommended capabilities below are intentions, not a fixed RPC inventory.

| Operation family | Input and result shape to prove |
| --- | --- |
| Find and open | Search text or stable ID, bounded party summaries and header counts. Batch-resolve visible account locators for shortcuts. |
| Manage links | Validate addresses locally. Preview a selection, ownership conflicts and file deltas. Apply against the same evidence revision. Preview and undo reconciliation. |
| Browse | Page local items by party, filters and deterministic order. Include compact reasons, counts and a representative available file. Fetch the remaining sources and locations on demand. |
| Read maps | Page saved post occurrences, listing status and coverage separately from local content. Opening profile controls goes through the existing launcher. |
| Correct and review | Page source candidates and appearance items separately. Bound bulk selections. Return changed, skipped and conflicted counts. Submit one party and verified content per appearance. |
| Observe indexing | Read coverage, active verification and recoverable errors. Coalesce invalidations and refetch the affected page. Avoid one event per byte or a fresh library dump. |

Bound page size **and** nested data before encoding a reply. Fetch long
source lists separately. A stable sort key with a unique tie-breaker and
a revision-aware cursor can prevent skips as a review or verification
collapses tiles. Distinguish a stale view, a missing file, a conflicting
claim and a store failure. Expose actionable, redacted errors. Resolve
opaque file references against local evidence in main before allowing
viewing. Do not add an arbitrary filesystem read endpoint.

### Mounting evidence

All paths in this table start at [desktop source](../../../apps/desktop/src).

| Seam | Evidence and proposed check |
| --- | --- |
| Production group | `shared/Desktop.rpc.ts:27–71` builds the base group, adds subscriptions, then transcript capabilities. An additional outer merge can preserve the pinned base membership. Verify group keys, ordering and all old configurations. |
| Server | `main/FoundationServer.entry.ts:75–85,140–169` selects the mounted group, checks every handler before readiness and serves the selected group. A missing handler can stop startup. Test a complete registration and a failing store separately. |
| Boot | `main/index.ts:1110–1116` and `main/legacy/foundation-boot.ts:50–99` supply optional capabilities. Check both the normal desktop and reduced mounts. No subscription or transcript dependency should be introduced into party semantics. |
| Client | `renderer/src/runtime/RendererCapabilities.layer.ts:54–58` and `RendererCapabilities.service.ts:51` create and type one current client. Keep the client and selected group compatible. A page should handle an unavailable capability gracefully. |
| Window access | `main/ipc/RegistrationPolicy.model.ts:173–185` restricts capture windows. Prove a visible window can use Parties and a hidden capture window cannot. Do not widen capture permissions. |

The alternative of adding legacy decorator methods would need a frozen
surface amendment and updates to the ledger, fixture hashes, dispatch and
characterization. The mapping queue and image copy took that route previously.
D16 selects the dedicated group. It still needs real boot, wire, handler and
capability tests. Existing frozen methods should have no behavior changes.

## Host rules a future plan must carry forward

- Follow [the guide](../../effect-port/PORT-GUIDE.md) and the installed
  Effect v4 declarations. Define schemas, tagged errors and contracts before
  service Layers. Keep Promise adaptation in drivers and runtime execution
  at entrypoints or permitted facades.
- Register every new desktop TS/TSX root in
  [port-units.json](../../../apps/desktop/port-units.json). A strict root
  also needs the matching node, web or test file list and baseline update.
  Strict imports must stay legal. No private package dependencies or
  diagnostic exemptions.
- Preserve the localization workflow across the [14 locale files](../../../packages/i18n/src/locales).
  Exercise long labels, plural counts, keyboard focus and small windows.
- Extend the [offline proof](../../effect-port/GOLDENS.md) to visit the
  actual new routes. A passing existing route inventory cannot establish
  that Parties works. No changes to CLI, extension, MCP tools, site login
  or packaged data are implied by this packet.
