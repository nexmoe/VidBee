# VidBee decision format

Use `explorations/<slug>/decisions/YYYY-MM-DD-<slug>.md`, one decision per
file. Match the filename date. Start with the open form below.

```md
---
type: Decision
title: Where should a packet example live?
date: 2026-12-16
state: open
options: ["In the guide", "In a separate file"]
recommended: "In the guide"
---

Question: Where should a packet example live?

Rationale: The guide keeps the example beside the rules. A separate file is easier to copy.
```

When answered, change the title to the one-line ruling, set `state: answered`
and add the following fields alongside the options. This is illustrative.

```yaml
chose: benjamin
asked: dialog
answer: "In the guide"
```

- `chose` is `benjamin` with `asked: dialog` (structured ask) or `asked: chat`.
  Only explicit delegation permits `chose: orchestrator` with `asked: delegated`.
- `options` lists distinct offered labels verbatim. Drop the UI suffix
  ` (Recommended)` everywhere. For multiple selections offer named sets.
  `recommended` is one label. `answer` is a label or Benjamin’s own words.
  An orchestrator must choose a label. Compare the two values for agreement.
- Open files carry options and recommendation without the three answer fields.
  An answered or superseded file keeps all five. Write Question, Answer,
  Rationale (including recommendation and rejected alternatives) and Reverse
  (how to change course) as headings or labeled paragraphs.
- For a ruling beyond the packet add a scalar `decides` naming an existing
  `explorations/<slug>`, `goals/<slug>` or `goals/<slug>#7`.
- Preserve settled answers. To change one, write a new answered file listing
  the old paths in `supersedes`, relative to the repo without `.md`. Append
  `#part` for partial replacement. Add the new path under `superseded_by` on
  each old file and use `state: superseded` only for full replacement.
  Open choices supersede nothing.
- Record confirmation in Benjamin’s words in a new answered decision. Use
  `confirms` to list each whole delegated decision once as a quoted path
  without `.md` or fragment. Leave the earlier choices intact.

Run `bun run packets:check` and review the decision history for accuracy.
