# Preparation cancellation regression (#545)

Use Node **22.22.3**, pnpm **11.1.2**, and independent workspace dependencies:

```sh
pnpm install --frozen-lockfile --store-dir .pnpm-store --network-concurrency 6 --child-concurrency 2
pnpm exec install-electron
pnpm --filter ./apps/desktop run prepare:native-deps
node apps/desktop/tests/preparation-cancellation/build.mjs
node apps/desktop/tests/preparation-cancellation/run.mjs
pnpm --filter vidbee run test:downloader
pnpm run check
```

The launcher currently supports macOS. It copies Electron into ignored
`.cache/issue-545`, marks that copy background-only, prohibits activation, and
creates a hidden, unfocusable, offscreen renderer. Any show/focus event fails the
run. It uses a fresh temporary profile, SQLite database, settings, download
directory and dynamic loopback port. Electron receives an allowlist of environment
variables, without session credentials. No OS input or existing application
instance is used. The temporary profile is removed after the owned process exits.

The regression mounts the production history component and exercises real
renderer IPC, registered services, download facade, settings preparation,
extension request handlers, queue host, SQLite persistence and yt-dlp wrapper.
The synthetic extension connects through the production origin/auth/session
protocol and returns empty cookies. It never reads a browser profile or account.
The held request remains pending until after history removal and admission of an
unrelated task. The owned executable supplies the wrapper's actual output-path,
progress, exit and signal contracts. It does not extract remote media or prove
playable output. Electron HTTP(S) requests are restricted to loopback.

The build adapts Vite's skill-document glob and workspace aliases without changing
production business logic. The launcher verifies source hashes to reject a stale
bundle. Bundles, precise V8 coverage, logs and JSON receipts stay beneath
`.cache/issue-545`, outside `external/`. Scenario governance reuses the existing
downloader suite's AST check for `user ` names, Given/When/Then steps and forbidden
mock/skip/fixed-wait patterns. The existing downloader command independently gates
70% Node V8 branch coverage over the entire production executor module, including
uncalled functions; its metric is not whole-application or renderer coverage.

See [scenarios.md](scenarios.md) for the user acceptance scenarios. Controls cover
already-running child cancellation/removal, pause with a late preparation response
followed by successful resume, a genuine filesystem deletion rejection with a
visible error and retained history/data, and ordinary preparation failure with
normal retry scheduling and released capacity.

Before the fix, the isolated diagnostic on main
`040d2ebe806174cda223c8afe9f513121a08e992` reproduced the reported
`history.removeHistoryItems` stop timeout after 30.072 seconds: one cancelled
transition, an attempt with `ended_at=null`, no spawn/close journal, and an occupied
sole slot. Its already-running child control passed. The retained regression also
failed on that source because preparation cancellation never closed its attempt.
Those expected pre-fix failures are retained separately in the repair workspace's
ignored receipts; they are not passing checks.

This repairs the confirmed preparation-time cancellation/history-removal subset
of #545. The reporter's complete Windows freeze, bulk missing-file warnings and
#546's continuing-child report remain unverified. This macOS test establishes no
Windows-specific GUI or process behavior.
