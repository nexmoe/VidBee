---
type: Plan
title: Agent parity plan
description: Census the Desktop surface, map Parties first, then the remaining domains, then guard parity in a test.
---

# Agent parity plan

| # | Step | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Census every renderer RPC group and legacy IPC service with current MCP coverage. | done | [Census](history/2026-12-16-census.md) |
| 2 | Turn the census into one ledger row per user action, removing the RPC and legacy facade overlap. | todo | |
| 3 | Share one Parties operation table between the renderer RPC layer and the MCP server. | done | [`PartyOperations.ts`](../../apps/desktop/src/main/lib/parties/PartyOperations.ts) |
| 4 | Add Effect-Schema MCP tools so tool input reuses the RPC contract. | done | `defineMcpSchemaTool` in [`tool.ts`](../../apps/desktop/src/main/mcp/tool.ts) |
| 5 | Expose all 34 Parties procedures, account mapping, and destinations for the two save dialogs. | done | [Parties map](history/2026-12-16-parties.md) |
| 6 | Prove Parties parity and safeguards in a unit spec. | done | `apps/desktop/test/mcp-parties.spec.ts`, 7 tests |
| 7 | Run the Parties journey against an isolated live instance over MCP. | done | [Live rehearsal](history/2026-12-16-live.md) |
| 8 | Regenerate the `mcp--tools-list` golden and add Party goldens. | todo | `bun run test:golden` needs an isolated instance. |
| 9 | Move the map auto-download preference from window storage to the host and expose it. | todo | [Window-only](history/2026-12-16-parties.md#window-only) |
| 10 | Map and implement Downloads, History and Files. | todo | |
| 11 | Map and implement Transcript, Settings and BrowserCookies. | todo | |
| 12 | Map and implement AI, account, ShareCapture and Thumbnail; record window-only exclusions. | todo | |
| 13 | Decide event parity: MCP resource subscriptions or documented polling. | todo | |
| 14 | Add an all-domain parity guard test over RPC procedures and IPC handlers. | todo | |

## Current boundary

Parties are mapped, implemented and rehearsed live in an isolated offline instance. Step 8 needs the golden runner against an isolated instance. A networked map and live window refresh remain unproven.

## Choices

- Parties reuse their RPC schemas instead of duplicating them in Zod. Zod-based tools elsewhere stay until their domain is mapped.
- MCP calls run as Party client `-1`. Renderer transport clients are non-negative, so agent cursors and preview tokens never collide with a window's.
- `map_party_account` routes like the window's “open account controls” button. Saved social maps need a category when a profile has several. OnlyFans and Fansly use the dedicated browser. Everything else is an Instagram inspection, which returns admission instead of waiting for the map.

## Repository checks

On 2026-12-16 `bun run check`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` passed.

The first aggregate `bun run test` stopped in `test:parties`. A `PartyIntegration.spec.mjs` scan-settling wait timed out under load; that spec then passed 14/14 twice alone. The second aggregate run passed every component up to `test:subscriptions`. That component failed because the `mcp-boundary` observer did not stub the new `party-tools` module, which then loaded Electron. After adding the stub, `bun run test:subscriptions` passed all 47 probes.
