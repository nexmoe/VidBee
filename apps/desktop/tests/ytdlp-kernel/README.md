# Persistent macOS engine regression (#542)

Use Node **22.22.3**, pnpm **11.1.2**, macOS arm64 and independent frozen
dependencies. No development server or user application instance is needed.

```sh
pnpm install --frozen-lockfile --store-dir .pnpm-store --network-concurrency 4 --child-concurrency 2
pnpm --filter vidbee run test:kernel:fixtures
pnpm --filter vidbee run test:kernel
pnpm --filter vidbee exec electron-builder install-app-deps
pnpm --filter vidbee run test:kernel:desktop
pnpm run check
```

Electron's package installation must have downloaded its locked runtime. The
desktop check needs ffmpeg/ffprobe, read from `/opt/homebrew/bin` by default;
`VIDBEE_KERNEL_FFMPEG_DIR` can select another directory. It only changes private
copies. `VIDBEE_KERNEL_FIXTURES` selects the fixture/evidence directory; the
default is ignored `.cache/issue-542`, outside `external/`.

The fixture command downloads pinned official 2026.11.23 and 2026.12.12 release
bytes without credentials and checks their recorded SHA-256 values before use.
The service check creates a fresh signed package, uses real files and processes,
and serves official archive/checksum bytes through an owned loopback HTTP server.
It checks the new scenarios' `user ` names, ordered Given/When/Then descriptions
and prohibited test constructs through the repository's existing AST validator.
Node V8 branch coverage must reach 70% across the complete kernel service,
directory helper, archive extractor and framework normalizer modules, including
uncalled functions. This is Node's V8 metric, not whole-application or Istanbul
coverage. Packaging and desktop checks supply separate native evidence.

Acceptance scenarios written before the implementation cover:

- Given an official directory package, when preparation runs offline or a valid
  schema-2 single-file installation has the same version, then the whole tree is
  installed, its directory layout and integrity are persisted, and a cold restart
  reuses the same executable. Unusable storage retains runnable bundled fallback.
- Given a working engine, when Stable updates from 2026.11.23 to 2026.12.12,
  then checksum and actual version verification precede atomic publication. Equal
  versions are a no-op. Old trees remain runnable during the session; cold
  startup recovers the previous tree after missing or same-size damaged runtime
  files, and cleans stale trees only at that safe boundary.
- Given checksum, truncation, missing-runtime, unsafe-archive, offline, version,
  activation or cancellation failure, when an update cannot activate, then the
  prior engine remains usable. Real process timeout/cancellation and locked
  QuickJS fallback are also exercised. Archive-policy tests are integration
  checks because malicious published releases cannot safely be created through
  the real external service.
- Given the official zip's flattened Python framework, when the production
  signing helper reconstructs internal links and signs nested code with existing
  entitlements, then strict codesign checks, arm64/x86_64 presence and native
  execution pass. Cold and repeated version timings are reported separately;
  repeated launches must stay below 2 seconds and create no `_MEI` directories.
- Given private desktop settings and local WAV media, when the real renderer
  settings atom/IPC, kernel host, metadata admission and persisted SQLite
  queue/executor run, then saved config is observed by metadata and download,
  exact media bytes are produced, first information stays below 2 seconds and
  complete warm tasks below 4 seconds. Native Node and QuickJS-only discovery
  use the packaged probe implementation. Metadata and download remain separate
  launches. Existing finite probe, update and queue watchdog controls remain.

The desktop launcher copies Electron to its own background-only app, sets
`LSBackgroundOnly`/`LSUIElement` before launch, prohibits activation, and uses a
hidden, unfocusable offscreen renderer with show/focus failure guards. It passes
an allowlisted environment, creates independent temporary settings, database,
downloads and dynamic loopback networking, waits for its owned app to exit and
removes its profile. It never uses OS input, clipboard, cookies or accounts.

The local WAV verifies real native engine and desktop behavior. GitHub release
lookup/status/abort behavior uses an HTTP protocol fixture; it does not establish
live mirror/API availability. The non-macOS self-update case is a CLI protocol
fixture, not native Windows/Linux execution. Remote extractors, the reporter's
profile, the full Home component and OS deep-link activation are untested.
Ad-hoc signing verifies resource layout; Developer ID signing/notarization remain
the unchanged normal release checks. No quarantine or security-policy workaround
is used. Cold startup still takes several seconds.

Expected pre-fix failures, the unchanged main source snapshot, same-machine
comparison, test logs and generated receipts remain under `.cache/issue-542` in
the repair worktree. Failure-path coverage is focused on this repair; general
filesystem/state-write errors and some legacy platform/mirror branches remain
unexercised. Passing coverage does not establish those paths.
