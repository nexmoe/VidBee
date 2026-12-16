---
type: Index
title: Goals
description: How VidBee plans work, links its decisions and records completion.
---

# Goals

Use `goals/<slug>/` for work with a definition of done. Follow the
[graduation rule](../explorations/README.md#graduation) first. The brief needs
all five parts, a mapped first slice, no blockers, reasons for deferrals and
Benjamin’s recorded confirmation. A named request from Benjamin or a logged
decision can open a goal directly. Cite the opening brief, request or decision.

Start each file with YAML frontmatter between `---` lines. Include `type`,
`title` and `description`. Use the same lowercase hyphenated slugs as explorations.

- `SPEC.md` (Goal) adds `status` (active, done or dropped) and
  `from: explorations/<slug>`. If continuing another goal add
  `carriedFrom: goals/<slug>`. Cover Objective, Non-goals, Constraints,
  Acceptance and Decisions. Use acceptance checkboxes naming the command or
  screen that proves each claim. Link to the exploration’s research and
  decisions and any later rulings. Keep one copy of each decision.
- `PLAN.md` (Plan) lists steps, the current blocker and choices made along
  the way. Use a table with `#` or `Step` first and a `Status` column.
  Number steps uniquely so `goals/<slug>#7` identifies step 7. In every table,
  each Status cell holds one word, `todo`, `doing`, `done` or `dropped`,
  optionally followed by one Markdown link. Use dropped for work abandoned
  or moved. Add a closing note about changes and lessons when done.
- Add `history/YYYY-MM-DD-<lane>.md` (History) for measurements, handoffs or
  blockers beyond a status word. Link it from the cell if useful. Each lane
  adds its own file. Plans and histories inherit their goal from the directory.

Run `bun run packets:check` for local structure. Mark a goal done only after
every acceptance check passes, each step is done or dropped and all its PRs
have merged into main. Verify evidence and merges separately. Standalone
`docs/plans/` files remain outside the packet check.
