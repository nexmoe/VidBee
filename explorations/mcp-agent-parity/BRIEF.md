---
type: Brief
title: Agent parity brief
description: Why the MCP server lags the window, how far to take parity and what stays out.
---

# Agent parity brief

## Problem

The Desktop MCP server exposes 65 tools, but whole domains of the window have none. Parties, the newest, had no tools at all, so an agent could not create a party, link its accounts or read its library. Each existing tool group was written by hand beside its window feature. Nothing notices when a new window action ships without a tool.

## Appetite

Parties first, complete, in one change. The remaining domains follow one at a time, each with its own ledger. Close with a guard test so drift fails the build.

## Sketch

Tools call the same operation code the renderer RPC handlers call and validate with the same Effect Schemas. Two-step previews, revision guards and idempotency keys carry over unchanged. A native dialog becomes an explicit path argument. Agents poll current state and [replay recent events](decisions/2026-12-19-event-replay.md) by cursor. A gap must be visible to the caller.

## Rabbit holes

- Window preferences kept in renderer storage, such as map auto-download, have no host state to expose yet.
- Legacy IPC services overlap the RPC groups, so a naive count double-counts actions.
- Pushed window events have no MCP equivalent today.

## No-gos

No credential input, no permission an operator lacks, no presentation-only tools and no change to frozen IPC signatures or renderer RPC payloads.

## Map

Goal `mcp-agent-parity`. First slice: Parties, reusing [`Parties.rpc.ts`](../../apps/desktop/src/shared/Parties.rpc.ts) and the [MCP tool helpers](../../apps/desktop/src/main/mcp/tool.ts). The shared operation table is NET-NEW.
