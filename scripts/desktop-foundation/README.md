# Desktop foundation pre-port characterization

The first pass recorded unchanged application source at `1437d1f`; the audit
pass starts at `a8760e7`. No desktop application implementation is changed.
Expected documents are observations of old code, not values copied from design
prose. The report at `docs/effect-port/reports/9.0.md` maps each audit finding to
its cases and separates source, headless package and native display proof.

Run with the repository's Node 22.23.4 first on PATH. Use a private
temporary directory outside the checkout so the read-only checkout mount
cannot expose the outer runner’s files to a nested fixture.

```sh
bun run test:foundation
```

Root `test` includes this suite: `node:test` through tsx, followed by Bun-backed
`@effect/vitest`. Source tests execute actual source, installed electron-store/Conf
and Jotai, with separate VM/module state and explicitly injected hosts. Only
transpiled text is cached, invalidated by source content. Field and operation
matrices reset their isolated store between cases; constructor cases are fresh.
Owned temporary profiles are removed in finally blocks.

Files and observations:

| File | Purpose |
| --- | --- |
| `source-harness.mjs` | Actual-source loader and installed-store failure seams |
| `observe.mjs`, `settings.expected.json` | Every settings field, raw/read/write state, normalization, repair/failure/portable matrices and conversions |
| `foundation.test.mjs` | Effect/Vitest comparison, path policy and formatter identity |
| `semantics.node.ts`, `detached-fixture.mjs` | Existing process, Promise, settings-host and preload semantics |
| `audit-observe.mjs`, `audit.expected.json`, `audit.node.ts` | Expanded host-level audit oracle and exact ordered comparison |
| `boot-observe.mjs` | Deferred actual entrypoint startup, window lifecycle, nonfatal failures and quit order |
| `renderer-lifecycle.mjs` | Actual component effects, preload wrappers, Show Home, title-bar cleanup, app-info cache and share-dialog platform guards |
| `remaining-observe.mjs` | Actual window-state/kernel modules, eager skill glob/YAML and shared time/order helpers |
| `log-observe.mjs` | Installed configured console/file/IPC transports with fixed clock and output sinks |
| `isolation.mjs`, `safety.node.ts` | Worker admission and negative host-namespace cases |
| `build-inputs.mjs`, `build.expected.json` | Complete read-only pre-port unpacked-build manifest |
| `packaged.mjs`, timezone fixtures | Nine isolated packaged profiles, actual invoke/events/control/reload/capture/quit observations |
| `binding-observe.mjs`, `binding-trace.mjs`, `packaged-bindings.mjs` | Packaged observer for the selected visible and hidden-capture RPC bindings (`--bindings`) |

Renderer component effects use a controlled hook scheduler and actual component
functions. Other capability dependencies are inert injected slots; this is not a
DOM reconciler test. The package supplies independent DOM/control integration.
Clipboard/native image, native dialogs, logger filesystem and lifecycle hosts are
injected for source proof; no synthetic path is created on the host filesystem.

The packaged command launches only through the existing offline namespace
launcher. It uses a fresh lane-owned HOME, XDG roots, scratch user-data argument,
automation descriptor and MCP config. Portable mode's effective `Data/UserData`
also stays under that run. Cleanup signals the exact launcher owned by this
invocation. It never searches for an application by name.

```sh
TZ=UTC bun run test:foundation:packaged \
  --build apps/desktop/dist/linux-unpacked --scratch "$LANE" \
  --manifest "$LANE/candidate.json" --sha256 "$CANDIDATE_ASAR_SHA256"
```

Scratch must be under a lane containing `BRIEF.md`. The parent records a random
run identity and its host/owned namespace identities. Before any CDP connection
or secondary launch, the worker verifies that identity, canonical run/profile,
current/launcher/app user/net/mount namespace equality and difference from host,
loopback-only network interfaces, app executable, profile argv, descriptors and
archive/executable hashes. It checks the expected packaged renderer URL before
invoking anything. Direct workers without identity, or with identity in the host
namespace, refuse. The safety tests use a fake endpoint and require zero
connections. A child-only preload also forbids fetch/WebSocket access, so a
regression cannot fall through to any host-network CDP port during the negative test. There is no supported host-network worker mode.

Every comparison explicitly selects its candidate manifest using `--manifest`.
Generate it with the read-only `buildInputs(build)` export and keep it in scratch.
The immutable `build.expected.json` is required only for `--record`; comparisons
never re-record behavior to admit a new archive. Every comparison checks that
selected complete build manifest, plus archive and executable
before each primary launch. The secondary process and worker also verify the
archive; the worker verifies the executable. Recordings use this worktree's old
build, not the owner's checkout or installation. Its archive is
`f9d34a07af53e9fbd2574be46a935138f56ffa7faeb70288da1636f154467f7e` and executable is
`ee2102cb45937a2ea67082e0212be8807c1c8615e601f7f5505fc997a488a6cf`.

The parent asserts Node 22.23.4. Launch LANG/LC_ALL and cwd are explicit and
VIDBEE_LANGUAGE is unset. Use `TZ=UTC` or `TZ=Asia/Tokyo`: the fixtures remain
separate because the old fresh-install language differs. Source locale inputs
are independently injected, including environment and timezone.

The nine profiles cover fresh, controlled quit, second-instance rejection,
background, returning/stale marker, restart persistence, current marker, portable
relocation/malformed fields and ordinary malformed fields. Raw constructor,
unrelated single and unrelated batch storage are frozen before subsequent probes
can overwrite evidence. Reset has an observer mounted throughout. Settings/About
record text and a named settings switch is clicked, then checked after document
reload. The quit scenario schedules the real old `app.quit` and observes its owned
process exit; native message-box appearance remains a separate display exercise.

Only exact per-run HOME/portable roots and the exact prior HOME on restart are
normalized. Raw observations remain in each run directory before normalization.
The source fixture substitutes only its exact mkdtemp root in Conf errors. Known
BigInt/cyclic out-of-type engine failures require failure rather than the same
engine message/class, per PORT-GUIDE; all successful values and all other error,
state, argument and ordering contracts are compared exactly.

Recording is explicit and allowed only against unchanged old source/build:

```sh
node --import tsx scripts/desktop-foundation/observe.mjs --record
node --import tsx scripts/desktop-foundation/audit-observe.mjs --record
```

These source recorders write JSON to stdout. `packaged.mjs --record` writes the
selected timezone fixture only after all profiles finish successfully. Preserve
previous receipts and inspect each change. Re-recording cannot authorize a port
parity failure. No existing public golden or normalizer is changed by this suite.
New RPC validation, typed presentation, Effect Atom ownership, Cause forwarding
and transport capacity/overflow remain implementation work for part 2.


Third-pass additions include actual registry/service import ordering, real auth
module import/initialization effects, exact Promise-turn clocks through settings
and native-dialog application channels, complete parser operation matrices,
failed-constructor byte preservation and dotted reads. Window tests vary seeded
state, bounds and lifecycle flags and hold the real quit preparation dependencies.
Shared schema fixtures retain parse/safeParse values, issues and errors, including
missing versus explicitly undefined properties. Calendar hosts fix UTC and en-US.

The package now has fifteen profiles (thirteen successful boots and two invalid
JSON failures). The fresh profile additionally exercises real Show Home IPC across
absence/reload, a controlled snapshot/event race, and Settings control families
across General, Metadata and Advanced. Pickers stub the owned main process's
`dialog.showOpenDialog` for selection/cancellation/failure; both the selected
Files RPC route and the legacy handler reach that one native call. Each changed control records outgoing writes,
visible values and reload persistence. Source coverage separately invokes 28
Settings handlers per picker outcome and freezes nondefault metadata projections.

The test launcher adds a loopback main inspector inside its owned namespace.
`inspector.mjs` repeats `verifyWorker` before opening any socket and checks the
inspected PID against the verified application. Its callers only change that
scratch instance's handlers and windows. There is no host-namespace inspector
mode. Native message boxes, clipboard readback, and physical window-manager
integration still need an owned headed display; no separate pre-change manual
receipts are supplied by this suite.

Packaged OS labels must exactly equal `Linux ` plus the current `os.release()` before their release
suffix becomes `<host-release>` in the behavioral fixture. The exact host value
is retained in each run's `host-environment.json`. Source OS transformation
vectors remain exact; UTC and Tokyo behavioral fixtures stay separate.

Fourth-pass containment applies before every foundation packaged launch:
`containment.mjs` runs the launcher beneath Bubblewrap with a recursively
read-only root, only the fresh suite work directory writable, and private
`/dev`, `/proc` and `/tmp` runtime mounts. The launch setup remounts the resolver
files read-only. Worker admission inspects mount flags before any connection.
The negative test requires `EROFS` for direct outside writes and a symlink escape,
and a successful owned write. A fixture path outside its profile/portable root
uses the owned `<home>/external-media` directory, whose preservation is asserted.
Bubblewrap is a required host executable; there is no uncontained fallback.

The real shared import graph now runs capability bodies, including ai-store's
constructor, prompt setup, native watcher registration and listener setup, in the
same loader through rejected-lock exit. Its ordered trace includes loaded files
and exact ESM provider SDK subpaths the synchronous source VM cannot require.
The native watcher is injected and SQLite uses the owned disposable profile.
The pi-durable/env/node SDK module executes. Nine remaining SDK subpaths
reject the pinned Node + tsx synchronous import route with
ERR_PACKAGE_PATH_NOT_EXPORTED, directly or through an import-only dependency.
Every exact failed dependency is frozen in the trace and separately verified by
a contained offline probe. Plain Node loads more subpaths; that is not the
source suite's tsx execution route.
Settings write clocks cover both actual registrations through the actual settings
host, successful writes and synchronous failure with caller continuation, ordered
side effects, broadcasts, console arguments and error identity. The calendar case
uses independent literal timestamps and directly freezes the midnight result.

Packaged Show Home uses the React commit host to hold the actual AppLayout effect
setup, unmounts/remounts the real React subtree for same-document absence, and holds the
actual router's navigation completion. The consumer callback is never replaced.
The independent delivery counter cannot navigate. Before-mount, slow navigation,
absence/resubscription and pending old-navigation/reload are separate observations.
The React root renderer is obtained from the actual consumer module through an
owned debugger pause; its public render method performs a genuine subtree
unmount/remount. DOM absence and return are checked. The lifecycle control does
not establish physical window-manager behavior. The new-document case reloads
the complete document. Proxy observations require the actual
input value to equal the nondefault selection after save and reload.

Final repeat receipts must bind all files in this directory before and after
every run. The third-pass twenty-run source receipt predates `scratch.mjs`; its
later five stress passes are separate evidence. Temporary mutation copies prove
that the repaired assertions reject the audit's regressions; no tracked source
or immutable recording build is mutated.

Fifth-pass boundary: `test:foundation` enters the same empty-root Bubblewrap
allow-list as the packaged launcher when namespaces are available. Only `/usr`,
the selected Node/Bun directories, checkout, selected build and required `/etc`
files are readable. The source runner points HOME, TMPDIR, BUN_TMPDIR and the
XDG directories into writable scratch. The rest of the source runner’s
`/tmp` is read-only. Packaged launchers request a private writable tmpfs for
runtime sockets and generated fixtures. Host home and profile trees, `/run`,
host `/tmp`, devices, sockets and host processes are absent. Private PID/proc, IPC,
UTS and network namespaces apply. At an unsuccessful outer probe, source observations fail before candidate code
executes. Only `GITHUB_ACTIONS=true` (ephemeral hosted CI) or explicit
`VIDBEE_FOUNDATION_UNCONTAINED=1` allows an uncontained diagnostic run, which
prints that it is not containment acceptance. `VIDBEE_REQUIRE_CONTAINMENT=1`
overrides both exceptions. Negative tests may skip only in that diagnostic mode.
Packaged runs have no fallback.

`owned-process.mjs` starts a namespace supervisor. Closing its stdin requests
teardown, followed by a bounded wait and direct-child termination if necessary.
The namespace init exits to terminate all remaining members. No PID read from a
file is signalled. Namespace PID translation is read-only admission metadata.

`behavior.mjs` projects both historical and actual traces, excluding only import,
host and SDK loader diagnostics. The full import trace is exported only when `VIDBEE_FOUNDATION_TRACE` names
a destination file; its candidate-controlled source is read through the contained
control-pipe helper. Initialization counts and every ordered application
effect remain checked. Screen cases use setting/action identity with values,
effects and final settings; tree indexes and component names are not compared.
Show Home implementation locators live in one adapter locator, whose failures
explicitly say the adapter needs updating and are setup failures.


Sixth-pass parent boundary: `scratch-io.mjs` sends each operation to the fixed
`scratch-io.py` helper in a fresh empty-root containment boundary. Only request
and result bytes cross its control pipes. Descriptor-relative no-follow ancestor
traversal rejects symlink directories; regular input files require a single link
and nonblocking open rejects FIFOs without hanging. Exclusive output creation
rejects replaced files, symlinks, hardlinks and FIFOs without truncation.
All host packaged accesses after candidate execution use this helper: subsequent
seed directory/config creation, launch setup creation, malformed-startup log and
config reads/readiness check, readiness descriptor/PID reads, identity receipt,
worker output read, boot log read, stored-config copy, final build/actual receipts.
Wrapper creation precedes candidate execution. Source trace export uses the same
helper; source cleanup executes inside containment. Other observer filesystem
accesses and worker receipt writes already execute inside the outer boundary.
Build manifests, checkout fixtures, host namespace metadata and the explicitly
selected trace destination are trusted host inputs/outputs outside candidate scratch.

Lifecycle update equality uses `window.isMaximized`, `app.metadata` and
`share.platform` state identities with the complete ordered values. Historical
numeric hook ordinals project to those identities; actual adapter tuples retain
ordinals as a diagnostic third element, omitted only by the shared projection.

Future RPC registration projection rule: explicitly enumerate new RPC channel
names in a separate contract oracle. Partition registration rows by that exact
set before comparison; the frozen legacy channel sequence retains every old
channel, duplicate, registration/replacement operation and relative order.
Compare new RPC channels separately with their own payload/order/count contract.
Do not filter by a broad prefix or remove unknown channels: an unclassified
registration must fail admission. Until such an explicit set and oracle exist,
all registration rows remain in the frozen comparison.

The logging FIX1 comparison adds a separate `loggingEnabled` profile, without
changing the fifteen legacy expected profiles. Its namespace-local collector binds
IPv4 loopback, decodes protobuf and checks resource and span fields. The profile
captures the actual compiled graph encoder at the renderer entrypoint, traverses
the real context bridge and logging ingress, and counts native delivery. It also
counts two real quit cleanup listeners and confirms process exit after releasing
its inspector client. `--only-profile loggingEnabled` selects this additional
probe. Source runtime tests independently cover failed sends, real development
and production thresholds, acquisition failure and rejected/timed-out disposal.
The boot mock follows the native singleton through `ElectronLog.driver`; its
original assertions and expected observations are unchanged.

## Selected binding observer

`packaged.mjs --bindings --only-profile fresh` drives the fresh profile through a
visible and hidden-capture journey and proves, from the shipped bundle, which
route each call took. `binding-observe.mjs` records inside the owned main
process: every legacy invoke, every RPC frame the renderer sends (summarized by
`summarizeFrame`), every frame main delivers back, and document navigation,
creation and teardown. The recorder forwards every call unchanged and is removed
once the trace has been read out. `binding-trace.mjs` is pure: it groups the trace
into documents and checks the plan in `packaged-bindings.mjs`:

- each visible document holds one `Downloads.Watch`, and its initial reads follow
  the Watch registration, including legacy active-download and history reads from navigation onward;
- selected capabilities go over RPC, never their legacy channel; the residual
  legacy routes kept by the I4b ruling stay legacy;
- each hidden capture document registers both capture streams before every
  `ShareCapture.Ready`, every Ready carries exactly those two tokens, every render
  request is answered (except the aborted one), and the document is destroyed with
  no Ready after teardown. The abort case waits for a Mermaid render command on
  the registered stream and checks rejection and window closure.

The journey serves its media from a loopback server inside the namespace, using
clips generated by the package's bundled ffmpeg. It writes screenshots, DOM
snapshots and `trace.json` under `<profile>/bindings/`, and the result to
`bindings-proof.json`. `binding-trace.test.mjs` covers the pure checks against
synthetic traces, including a reverted selection and a Ready sent before both
capture streams registered.

## Parties desktop checks

Use Node 22.23.4, a private lane with `BRIEF.md`, the unpacked Linux build and
its complete manifest as described above. The Parties harness uses the same
build admission and per-run network, display and data isolation. It requires
FFmpeg, Python 3.11 or later, ExifTool, Xvfb and the offline launch tools. The
social fixture supplies its own synthetic gallery reader inside the namespace.
Keep personal data and sign-ins out of these tests.

```bash
export TZ=UTC
candidate=(--build "$BUILD" --scratch "$LANE" --manifest "$LANE/candidate.json" --sha256 "$CANDIDATE_ASAR_SHA256")
runner=scripts/desktop-foundation/packaged-parties.mjs
node "$runner" --fixture-only --scratch "$LANE"
node "$runner" "${candidate[@]}"
bun run test:foundation:packaged "${candidate[@]}" --parties
bun run test:foundation:packaged "${candidate[@]}" --bindings --only-profile fresh
```

The fixture-only command generates synthetic media with the host FFmpeg,
checks the fixture and exits before launching Electron. The complete command
runs six journeys. The localized journey checks keyboard controls and visible
focus in a narrow Turkish window. The social journey checks category opt-in,
cancellation, search, both directions of a tag, verified source fields and a
save-dialog export. The remaining journeys exercise indexing, two windows,
review, recovery, history clearing, playback after restart, incomplete
evidence and a damaged library. Use `--localized` or `--social` to run one of
the first two in isolation.

### LoRA still curation

Run the two-launch journey separately with the same admitted Linux package.
The native dialog automation uses xdotool on the private Xvfb display. Keep the
[reader environment](../../goals/party-lora-still-export/history/2026-12-16-readers.md#reproduce)
outside the application. The fixture-only command seeds the current schema
without opening Electron.

```bash
node "$runner" --curation --fixture-only --scratch "$LANE"
node "$runner" --curation "${candidate[@]}"
```

Use the printed evidence directory as `WORK`. Require a successful exit and
`passed.json` listing both `curation` and `curation-restart`. The first process
reviews A and C, reserves F, checks the similar image G and skips the last
small image in the 204-item picker. The second process reopens the same
database and draft after shutdown. The launcher moves the owned profile
inside its private mount so the database retains its filesystem identity.
Copying the file exercises managed restore and invalidates the draft.

Each run records screenshots and `curation.json` with renderer heap samples,
frame intervals, preview timings, graph digest and the count of source files
checked. The restart also checks the private receipt against the approved
edits, recipe hashes and actual exported files. Run the following separate
CPU check only on this controlled pair. Both pinned readers must report
`READER PASS`. The desktop pass alone does not establish reader compatibility.

```bash
test -f "$WORK/passed.json" &&
  OMP_NUM_THREADS=1 "$reader_env/bin/python" -I -B scripts/party-library/check_still_readers.py \
    "$WORK/curation-restart/home/still-pair"
```

### Folder pilot

Use the same pinned Node version, candidate and private lane as the still
curation check above. The pilot journey always generates its own eight PNGs.
There is no option to point the automated runner at an operator's library.

```bash
node "$runner" --pilot --fixture-only --scratch "$LANE"
node "$runner" --pilot "${candidate[@]}"
```

The fixture-only command exercises intake and seeds explicit synthetic
verdicts. The full run moves the same disposable profile through two offline
desktop processes. It checks the picker, saves the decisions, verifies them
after restart and quits with permission unchecked. The last step moves the
closed profile back to the original pilot workspace, checks source hashes and
the graph, then compares the report with the expected decisions. It checks
both an empty worksheet and a synthetic tally. Require exit code zero,
`passed.json` listing `pilot` and `pilot-restart`, and `pilot-report.json`.
No trainer export is part of this rehearsal.

The [operator protocol](../../goals/party-lora-curation-pilot/history/2026-12-16-intake.md)
keeps a real sample and its manual worksheet separate. Never substitute real
photographs in the scripted journey. It records screenshots and sets fixture
verdicts automatically.

### Foundation comparisons and scale

The foundation comparison with `--parties` requires exactly 27 insertions of
the new rail label across the existing screens and kernel races. It checks
the rest of the frozen observations unchanged. Keep the separate binding
observer for visible and hidden-capture routing.

```bash
node "$runner" "${candidate[@]}" --measure
node "$runner" "${candidate[@]}" --measure --soak
node "$runner" "${candidate[@]}" --measure --soak --heaps
node --import tsx scripts/desktop-foundation/party-library-benchmark.mjs
node --import tsx scripts/desktop-foundation/party-library-benchmark.mjs --pager
```

The render fixture seeds the current schema with 100,000 items. The first
command measures 240 warm visits. The soak extends this to 1,000 visits and
holds browser history fixed after 60. Each batch of ten records an immediate
post-GC sample, then a second one after a frame and a renderer task. The
first fixed-history batch at visit 70 and the final batch each get 500 ms
of idle time. For these two batches, the additional idle check and the
check after probe removal, `diagnostics.beforeStatus` retains the original
readings. The corresponding comparison samples wait for the next observed
`Parties.Status` request, two frames and one renderer task. This measures
all four endpoints at the same point in the refresh cycle without stopping
the poll. A missing poll or another poll during the comparison fails the
run. Compare `diagnostics.statusTicks` with the timing of each GC and DOM
reading to investigate transient listeners. Heap diagnostics take renderer snapshots
at visits 200, 600 and 1,000 and record the first change in the listener
count. Keep these files private. Inspector attachment starts timer coverage,
so the readings exclude earlier boot. The main process reports memory
usage every second and after a GC event of at least 50 ms. Use the run without heap snapshots
for latency comparisons. A late main heartbeat of at least 50 ms includes
main-thread CPU time when available, along with process-wide page faults
and filesystem operations. Those deltas span the
entire timer interval, including its intended 10 ms wait. Compare them to
the phase timestamps and GC events before assigning a cause to a delay.
The separate store benchmark measures deep paging, large source lists and
two real queue transfers from a local producer. One overlaps video hashing
and one overlaps a large ownership change. It also checks the order of
worker reads when a review or cancellation arrives during a background read.
On Linux, `--pager` adds a comparison of the previous and current SQLite
page-cache targets on the disposable database. It repeats directory, header,
profile and gallery requests, checking identical responses after normalizing
the opaque continuation token. The process read counts include filesystem
cache hits and the small cost of reading `/proc/self/io`.

The harness prints its evidence directory. Check the exit status and
`passed.json` for the selected journeys. A screenshot or a partial
`measure/measurements.json` alone cannot prove a completed run. See the
[implementation record](../../docs/plans/party-library/10-implementation.md)
for the measured results and scope.
