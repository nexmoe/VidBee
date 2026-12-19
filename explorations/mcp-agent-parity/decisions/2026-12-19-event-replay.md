---
type: Decision
title: Agents poll current state and replay recent Desktop events
date: 2026-12-19
state: answered
options: ["Poll state and replay recent events", "Push updates through MCP subscriptions", "Poll current state only"]
recommended: "Poll state and replay recent events"
chose: benjamin
asked: dialog
answer: "Poll state and replay recent events"
decides: "goals/mcp-agent-parity#13"
---

## Question

How should agents receive Desktop events when each MCP request ends with a JSON response?

## Answer

Keep the existing stateless HTTP transport. Agents poll current state and use a cursor to retrieve recent events from a bounded history. Tell agents explicitly when they have missed entries.

## Rationale

A deep link can arrive and disappear between two reads. Polling state alone loses that event. Bounded replay lets an agent catch up while entries are retained. Persistent MCP subscriptions would require session management and reconnect handling on both sides.

## Reverse

Revisit subscriptions if latency or polling costs become unacceptable. Preserve the cursor and gap reporting contract for clients that still poll.
