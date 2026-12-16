---
name: grill-with-docs
description: Resolve VidBee exploration and goal decisions with Benjamin against the packet, code and tests.
---

# Grill with docs

Read [AGENTS.md](../../../AGENTS.md) and the [exploration rules](../../../explorations/README.md).
For [goal work](../../../goals/README.md), read SPEC and PLAN, follow `from`
to the exploration and check decisions that name the goal or step in `decides`.
Read the packet README, capture, relevant research, brief and decision files.
Check the affected code, tests and package boundaries before asking. Follow the
port guide when relevant. Flag disagreement between the record and code.

Ask only about choices the evidence leaves open that would change the plan.
Use the structured ask tool, one decision at a time, prerequisites first.
Offer two to four options with consequences. Put the recommended one first
and end its label with ` (Recommended)`. Wait for an explicit answer. Without
an ask tool, return the question and options under **Needs Benjamin** to the
orchestrator. Continue independent work.

Record each answer immediately in the owning exploration’s `decisions/` using
[ADR-FORMAT.md](ADR-FORMAT.md). Preserve who chose, how, the offered labels,
recommendation and answer. Update the Trail, open questions and `next`, and
any affected SPEC, PLAN or owning guidance. Keep standalone plans in
`docs/plans/`. Do not open a packet merely to record a tooling instruction.

Run `bun run packets:check`. Before graduation verify each condition in the
exploration rules, especially Benjamin’s explicit confirmation of the brief.
Respect the requested stopping point. Graduation does not authorize execution.
