---
type: Decision
title: MCP reads and preserves the built-in agent permission
date: 2026-12-19
state: answered
options: ["Read only and preserve on reset", "Allow explicit changes with confirmation", "Keep permissions and reset window-only"]
recommended: "Read only and preserve on reset"
chose: benjamin
asked: dialog
answer: "Read only and preserve on reset"
decides: "goals/mcp-agent-parity#11"
---

## Question

How should MCP handle the built-in Desktop agent’s management permission?

## Answer

Agents can inspect the current mode. Only the user can change it in Desktop. MCP must preserve the mode during a settings reset.

## Rationale

The Desktop default is `auto`. Restoring that value over `ask` could loosen the user's approval requirements.

## Reverse

Revisit this boundary only with an explicit user decision about delegating permission changes.
