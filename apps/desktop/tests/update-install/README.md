# Update installation preflight regression

Use Node **22.22.3**, pnpm **11.1.2**, and independent workspace dependencies:

```sh
pnpm install --frozen-lockfile --store-dir .pnpm-store --network-concurrency 4 --child-concurrency 2
node --test apps/desktop/tests/update-install/service.test.cjs
node --test apps/desktop/tests/update-install/renderer.test.cjs
pnpm run check
```

The renderer test currently requires Google Chrome at its standard macOS path. It
launches Chrome headlessly with a new temporary HOME, profile, cache and dynamic
loopback ports. It disables extensions and uses a mock keychain. The child receives
an allowlist of environment variables without credentials. Its process exit and
server closure are awaited, and its temporary profile is removed. No Electron
application or existing browser instance is launched or controlled.

The service fixture loads the production decorated UpdateService, real IPC
client/server, app quit preparation, quit confirmation and distribution policy. It
also executes the current main process's updater initialization, before-quit and
close-to-tray handlers, plus the complete installed electron-updater classes.
Electron and AI stops are mocked. Temporary files use native stat/unlink; package
commands and replacement launch are mocked, and replacement move is implemented
as a temporary-file rename. No real update, package manager or downloaded program
is executed. Generated receipts, bundles, logs and screenshots belong under
ignored `.cache/issue-432`, outside `external/`.

The regression fails on the reviewed main revision with `quitting=true` rather
than `false`, after native ENOENT and both AI stops. It passes with the repair:

```sh
VIDBEE_UPDATE_SOURCE_REF=11d7515ecf28e5eabdf9959a8ddfe17a4df93191 node --test --test-name-pattern='missing original' apps/desktop/tests/update-install/service.test.cjs
```

That optional source override changes only the service under test. The main
handlers and other modules are read directly from this checkout. It is intended
for comparing this repair against the stated revision, where those modules match.

Controls cover missing, unset, empty, invalid, moved-before-click and directory
paths; restoration and retry; three concurrent requests; real AppImage/Deb updater
selection (including a deb marker without APPIMAGE); delegated package success and
failure; mandatory stable update policy; portable/Store exclusions; and normal quit
confirmation/close-to-tray after preflight rejection. The browser uses the actual
notice, shared restart helper, IPC proxy, Jotai and i18next, with source-extracted
About restart and layout update handlers. A toast sink and synthetic Electron
bridge allow all three controls to exercise unavailable, successful and rejected
IPC paths. This is behavioral verification without application CSS or the full
About/layout UI.

This repair proves only the subset where the original AppImage is unavailable
before the restart request. Cached-installer failures, removal between preflight
and installation, deb failures, native replacement/relaunch and single-instance
handoff remain outside its proven coverage. Tests explicitly retain the existing
post-preparation failure behavior. Native Linux Mint verification still needs the
reporter's package type, full redacted unlink path/log and an isolated Linux
package fixture; the existing issue comment already requests that information.
