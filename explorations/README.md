---
type: Index
title: Explorations
description: How VidBee records a question and decides when to start a goal.
---

# Explorations

Use `explorations/<slug>/` to shape a question before building. Use lowercase
words separated by hyphens for slugs. Standalone plans can stay in `docs/plans/`.
Run `bun run packets:check` from the repository root, including before staging.

Start with `README.md`. Every packet file begins with a YAML mapping between
`---` lines. Include `type`, `title` and `description` except for decisions,
which use the [decision format](../.agents/skills/grill-with-docs/ADR-FORMAT.md).

- `README.md` uses `type: Exploration`, `status` (active, parked, graduated or
  dropped), `stage` (capture, research, shape or graduated) and `next`.
  State the next open question and keep a Trail of dated one-line updates.
- Append Benjamin’s exact words to optional `CAPTURE.md` (Capture).
- Put numbered reports in `research/NN-<topic>.md` (Research), starting at 01.
- Record one choice per `decisions/YYYY-MM-DD-<slug>.md` (Decision). Use
  [grill-with-docs](../.agents/skills/grill-with-docs/SKILL.md) to resolve open
  questions. Keep recording choices here when a goal needs a ruling.
- Write `BRIEF.md` (Brief) as the proposal takes shape. Use the section
  headings below. Keep the research and decisions here after graduation.

## Graduation

Graduate only when all four conditions hold.

1. The brief covers Problem, Appetite, Sketch, Rabbit holes and No-gos.
2. No open question blocks the first goal. Record each deferral and its reason.
3. The Map names the goal slug and first vertical slice. Cite existing code
   for each part or mark it `NET-NEW`.
4. Benjamin says the brief matches. Log that sentence as an answered decision.

Set both status and stage to `graduated`, update `next` and seed the first
[goal](../goals/README.md) from the brief. Link back to the source material.
A goal Benjamin requests by name or a logged decision opens can skip the brief.
Its SPEC must cite that request or decision and identify the owning exploration.

The checker validates file structure. A reviewer verifies the map, unresolved
questions and Benjamin’s actual confirmation.
