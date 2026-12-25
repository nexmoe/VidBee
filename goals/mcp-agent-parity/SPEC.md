---
type: Goal
title: Agent parity through the Desktop MCP server
description: Let an agent do through the MCP server everything a person can do in the VidBeep Desktop window, starting with Parties.
status: active
from: explorations/mcp-agent-parity
---

# Agent parity through the Desktop MCP server

Benjamin opened this goal on 2026-12-16 by name ([capture](../../explorations/mcp-agent-parity/CAPTURE.md)): “any action a user can take in the VidBee desktop app an agent can do as well … create a new goal packet where we will map all of the events, commands, queries & configuration changes … then design & implement the equivalent tools in the mcp … start with adding capabilities around the "Party" feature, creating new parties, linking social accounts, performing mapping, etc.”

## Objective

Map every command, query, configuration change and event the Desktop window offers. Give each one an MCP tool or resource that reaches the same host code, or record why it stays window-only. Parties is the first domain. The [census](history/2026-12-16-census.md) records the surface and the [Parties map](history/2026-12-16-parties.md) records the first mapped domain.

## Non-goals

- No new product behavior, except what Benjamin decides in this goal. A tool exposes what the window already does; an agent gains no permission a person lacks. The [party folder](../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-layout.md) and the [shared mapping queue](../../explorations/mcp-agent-parity/decisions/2026-12-24-shared-mapping-queue.md) are such decisions and arrive in the window and in the tools together.
- Presentation-only actions stay in the window: window chrome, focus, zoom, theme previews, drag and drop and clipboard copies.
- No credential input. Sign-ins keep using the window or the dedicated browser, as the existing social tools do.
- No change to the frozen legacy IPC signatures or to existing renderer RPC payloads. New procedures may be added.

## Constraints

- **One implementation.** An MCP tool calls the same operation the renderer RPC handler calls. Parties do this through [`partyOperations`](../../apps/desktop/src/main/lib/parties/PartyOperations.ts), which the [RPC layer](../../apps/desktop/src/main/ipc/PartyRpc.layer.ts) also uses.
- **One schema.** Tool inputs reuse the Effect Schemas of the RPC contract, compiled to JSON Schema by [`defineMcpSchemaTool`](../../apps/desktop/src/main/mcp/tool.ts). Unknown keys are rejected before any side effect.
- **Same safeguards.** Two-step changes stay two-step: preview, then apply the returned token. Revision and version guards, idempotency keys and destructive hints carry over.
- **Dialogs become arguments.** A native dialog the agent cannot answer becomes an explicit absolute path. The window still asks. Parties use the [`PartyChosenPath`](../../apps/desktop/src/main/lib/parties/PartyChosenPath.ts) reference.
- **Untrusted data.** Collected social text, saved media and AI output remain data, as the server instructions already say.
- Follow the repository rules in `AGENTS.md`. Work in a worktree and leave the owner's profile and running app alone. Report packaged and live MCP proof separately from static and unit checks.

## Acceptance

- [x] **Census.** The [census](history/2026-12-16-census.md) lists each Desktop surface with its source file, procedure count and current MCP coverage.
- [x] **Parties parity.** `bunx --bun vitest run apps/desktop/test/mcp-parties.spec.ts` reaches every `PartyRpcs` procedure through a tool and asserts the procedure list equals the request schema list. A new procedure fails the test until it has a tool.
- [x] **Parties safeguards.** The same spec rejects invalid and unknown input before any call and returns actionable failure codes. It also proves that destinations replace dialogs and that account mapping uses the window's mapper choice.
- [x] **Parties live proof.** An isolated packaged or dev instance answers `tools/list` with the Party tools. It also completes create party, then preview and apply an account link, map that account, and read the mapped posts. The run happens in a disposable profile and is recorded in the [live rehearsal](history/2026-12-16-live.md).
- [x] **Party folder.** `bunx --bun vitest run apps/desktop/test/parties/PartyDestinations.spec.mjs` proves that a party folder keeps platform subfolders, that an account folder wins, that a folder chosen outside the general download folder stays, and that linking, unlinking and transferring an account changes later downloads. The window and the tools read, set and clear the folder.
- [x] **Shared mapping queue.** The window and the tools show and control one run. It continues without a window and returns paused after a restart. A change that names another run is refused. `apps/desktop/test/parties/ProfileMapQueue.spec.ts` proves it.
- [x] **Party actions outside the Parties RPC.** Each action in the step 16 census has a tool, or the [ledger](history/2026-12-24-party-actions.md) records why it stays in the window or stays open.
- [ ] **Remaining domains mapped.** Each remaining census row has a ledger like the [Parties map](history/2026-12-16-parties.md) and either tools or recorded window-only reasons.
- [ ] **Event replay.** Planned proof with `bunx --bun vitest run apps/desktop/test/mcp-event-replay.spec.ts` covers cursor continuity, independent readers and gap recovery. Keep the existing stateless HTTP transport. An agent can retrieve a transient event between polls and resume from its cursor without duplicates. Independent readers do not consume each other’s events. A stale cursor after eviction or restart reports a gap explicitly. Document which state queries can resynchronize a client and which lost events cannot be reconstructed.
- [ ] **Parity guard for all domains.** A test fails when any renderer RPC procedure or legacy IPC method lacks a tool or a recorded exclusion.
- [ ] **Repository checks.** `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` pass, recorded in the [plan](PLAN.md#repository-checks).

## Decisions

The [request](../../explorations/mcp-agent-parity/CAPTURE.md) sets scope and order: map every action, then implement, starting with Parties. Implementation choices are recorded in the [plan](PLAN.md#choices).

Benjamin selected polling with bounded cursor replay and explicit gap reporting in the [event delivery decision](../../explorations/mcp-agent-parity/decisions/2026-12-19-event-replay.md).
