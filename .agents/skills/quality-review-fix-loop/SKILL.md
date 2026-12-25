---
name: quality-review-fix-loop
description: >
  Close an initiative with a quality loop: green baseline commit, read-only
  reviewer panel, fixer-agent routing, waivers, zero required blockers. Use
  when asked to run repo quality, fix all warnings/errors, close an
  initiative, or loop reviewers/fixers until no required findings remain.
metadata:
  version: "0.1.0"
  status: active
---

# Quality Review Fix Loop

Use near the end of an initiative. The goal is not endless polishing; it is a
green, committed, review-ready repo state with zero required blockers in the
chosen scope.

## Template Header

Fill or infer before starting:

- `repo_root`: `git rev-parse --show-toplevel`
- `initiative_summary`: one paragraph on the initiative being closed
- `base_ref`: `main` of `kriegcloud/VidBee` unless the user says otherwise.
  Check `git remote -v` first. Where `origin` is the upstream
  `nexmoe/VidBee`, the base is `fork/main`. Fetch it before comparing. An
  empty diff means the base is wrong: for an initiative that is already
  merged, use the first parent of its first merge commit
- `review_scope`: changed files plus directly affected public APIs, package
  boundaries, IPC and RPC contracts, docs, tests, goldens and manifests
- `zero_gate`: zero required blocker findings from the reviewer panel
- `loop_budget`: 3 reviewer/fixer rounds before escalating
- `commit_policy`: green baseline commit before loops; local follow-up commits
  for fixes. Work on a branch, never on `main`; a merged initiative needs a
  new branch and pull request
- `waiver_policy`: a required blocker may remain only with an explicit waiver
  record (see `references/templates.md`)
- `publish_policy`: once the zero gate holds and the baseline is green, push
  the branch and open or update its pull request as described under
  [Publication](#publication-in-this-repository). A sub-agent given a lane
  commits and hands back. This skill never merges, and touches GitHub review
  threads only when asked

## VidBee Defaults

Source of truth. Read what is relevant to the changed surface before
reviewing; never review from generic taste:

- [AGENTS.md](../../../AGENTS.md) and [CONTRIBUTING.md](../../../CONTRIBUTING.md)
- [PORT-GUIDE.md](../../../docs/effect-port/PORT-GUIDE.md) for ported code:
  file conventions, gate order, database access, defect classes and the parity
  boundary
- the package's design in `docs/effect-port/design/`, and
  [PLAN.md](../../../docs/effect-port/PLAN.md) with its amendments
- `standards/`: `effect-first-development.md`,
  `schema-first-development-prompt.md`, `jsdoc-documentation.md`,
  `crispen.md` and their `references/`
- [OWNER-REVIEW.md](../../../docs/effect-port/OWNER-REVIEW.md) for choices the
  port made in the owner's place (settled only where a row cites the owner's
  ruling), held-back versions and old bugs kept on purpose
- the goal packet, exploration packet or `docs/plans/` file that defines the
  initiative, with its acceptance criteria, decisions and known limits

Where these disagree, follow the authority order in section 1 of
[standards-tooling.md](../../../docs/effect-port/design/standards-tooling.md).

Classify code/doctrine disagreements as `target-doctrine-violation` |
`transitional-compatibility` | `cleanup-on-touch` | `forbidden-in-new-work` |
`pending-automation` | `missing-doctrine`.

Unported code is the `legacy` partition of `apps/desktop/port-units.json`, the
`*-legacy` packages and the other units `bun run port:check` lists as
unported. It keeps its behavior and is not held to the ported standards. A
`legacy/` folder inside a ported package is ported code. A port keeps
observable old bugs too, so an old bug in either is not a blocker unless this
initiative made it worse or depends on it.

### Quality Commands

Run from `repo_root` under the Node version in `.node-version`. Baseline:

```bash
bun run check
bun run test
bun run port:check
bun run deps:check
```

`check` and `port:check` compare the port ratchet with the local `main`
branch. When that is missing or is not the fetched base, set
`PORT_CHECK_TARGET=<base_ref>` for both.

Add the lanes the change can affect:

| Changed surface | Also run |
| --- | --- |
| `goals/` or `explorations/` | `bun run packets:check` |
| Desktop, CLI or shared packages they bundle | `bun run build:linux`, `bun run --cwd apps/cli build`, `bun run build:extension`, then `bun run test:golden` |
| Browser extension or a package it bundles | `bun run build:extension` |
| Parties or the desktop foundation, before publishing | the packaged journeys in [the foundation README](../../../scripts/desktop-foundation/README.md) |

Run the baseline in every round. Run the added lanes on the commit you will
publish, and again only if a later fix can affect them. The fresh-clone run
under [Publication](#publication-in-this-repository) counts.

[GOLDENS.md](../../../docs/effect-port/GOLDENS.md) covers what the goldens
need and how to run a subset. They read the built extension, so build it even
when it did not change. Change a golden only for intended behavior. A failing
case stops the run before the restart and Downloads comparisons. If every
failure is pre-existing, also run `bun run test:golden --downloads-only` and
report the restart comparison as not run.

Format only files you edited. Ported files, from the root (it ignores the
rest):

```bash
bunx biome check --write --files-ignore-unknown=true --no-errors-on-unmatched <files>
```

Unported desktop files and re-recorded goldens, from `apps/desktop`:

```bash
bunx biome check --write --config-path ../../biome.legacy.jsonc --no-errors-on-unmatched <files>
```

Prefer this to `bun run fix`, which covers every unported desktop file.

`bun run standards:check` and `bun run docs:check` are not gates. No script,
hook or CI job runs them. They stop at any file `standards/scope.json` does
not list, and exit 3 even when they finish, because the checker is unfinished.
Review those laws by reading the standards.

Warnings and policy diagnostics are actionable. Do not call the baseline green
while a warning from the changed scope remains. Never clear one with a
suppression, a lower severity, an allowlist entry or an `any` cast. To call a
failure pre-existing, reproduce it on an untouched `base_ref`. A lane whose
only failures also occur there does not block the gate; list them by name in
the record and the pull request.

## Operating Rules

- Inspect the worktree first; never revert unrelated user changes.
- Use the current checkout as truth for commands and package surfaces.
- Keep scope tied to this initiative; historical repo-wide debt is not a
  blocker unless the initiative touched it or made it worse.
- Reviewer/critic agents are read-only: inspect, run non-mutating commands,
  report. They must not edit.
- Fixer agents edit only their assigned write surface and are told other
  agents share the codebase.
- No agent launches, stops or signals the owner's running application or
  touches its live profile. Use the isolated fixture launchers.
- Prefer focused fixes; add abstractions only when they remove real
  duplication or match an established local pattern.
- Evidence beats vibes: a blocker needs concrete evidence and a concrete
  unblock action. Optional improvements go to backlog unless they protect
  correctness, doctrine, release safety, or maintainability in changed scope.

## Phases

**Phase 0 — Grounding.** Confirm `repo_root`, branch, dirty worktree,
`base_ref`. Capture the changed surface (`git status --short`,
`git diff --name-status {{base_ref}}...HEAD`, `--stat`). Summarize the
initiative in 3-6 bullets (intent, surfaces touched, public changes, risks,
known unrelated dirty files). Read the relevant source-of-truth docs.

**Phase 1 — Baseline quality and commit.** Run the baseline commands, fix
every relevant failure or warning, rerun until green, then make a local
Conventional Commit. Record SHA, commands run, out-of-scope failures verified,
and remaining pre-existing debt. Do not start reviewer loops before a green
committed baseline (unless the user changes commit policy).

**Phase 2 — Read-only reviewer panel.** Launch the 10 reviewer roles in
`references/reviewer-roles.md` in parallel where possible, each given the
initiative summary, the `base_ref` commit and the head commit to review,
changed surface, source-of-truth list, baseline results, and the inventory
item format from `references/templates.md`. Reviewers stay read-only, cite
standards and file/command evidence, classify findings (`blocking` |
`non-blocking` | `question` | `note`), separate changed-scope blockers from
historical debt, and return `0 required findings` when clean.

**Phase 3 — Triage and fixer routing.** Merge reviewer output into one
inventory: dedupe; reject findings without evidence or an actionable fix;
reclassify out-of-scope historical debt as `backlog`; group blocking findings
by write surface (source package, docs/standards, tests, goldens/fixtures,
tooling); assign fixers only to non-overlapping groups using the fixer prompt
template in `references/templates.md`.

**Phase 4 — Verification round.** Review each patch, resolve conflicts while
preserving unrelated changes, run item-level acceptance commands, rerun the
baseline, commit (Conventional Commit), then relaunch the reviewer panel on
the new commit. Repeat Phases 2-4 until zero required blockers, every
remaining blocker has a waiver record, or `loop_budget` is exhausted — then
stop and report remaining blockers, why, options, and a recommended action.

Keep a record when the loop leaves waivers or a backlog. Put it in the goal's
`history/`, or in `docs/audits/YYYY-MM-DD-<topic>.md` when there is no goal.
The [2026-10-24 loop](../../../docs/audits/2026-10-24-quality-loop.md) shows
the shape of a record. It predates the Effect port, so do not copy its
commands, roles or round budget.

## References

- `references/reviewer-roles.md` — the 10 reviewer roles and reviewer contract
- `references/templates.md` — inventory item format, severity calibration,
  fixer prompt, waiver/backlog records, final response format

Do not say the repository is ready if required blockers remain without waiver
or baseline quality is red.

## Publication in this repository

Pull requests go to `main` of `kriegcloud/VidBee`, never to the upstream
`nexmoe/VidBee`. Push to the remote that points at the fork, and pass
`-R kriegcloud/VidBee` to every `gh` command, because `gh` can resolve to
upstream. Use a Conventional Commit title.

Look once for a real CI run on the head commit with
`gh run list -R kriegcloud/VidBee --commit <full head SHA>`; a review bot's
check is not one. When GitHub Actions does not run for the fork, local gate
receipts stand in for it. Without either, the pull request has not passed.

For receipts, first merge the current `main` into the branch, because CI tests
the merged result. Then run the steps of `.github/workflows/ci.yml` and the
workflows it calls in a fresh clone at that exact head, with a local `main`
branch for `port:check`. Skip the `sysctl` steps and the artifact uploads;
they are for throwaway runners. Never change a kernel setting to make a step
pass. `test:foundation`, `test:subscriptions`, the CLI isolation tests and the
goldens need user and network namespaces, so run them on a machine that
already allows them.

Post the results as a pull request comment titled
``Gate receipts for `<head>` on `main` `<base>` ``. State what ran on which
machine, keep source checks apart from packaged and golden proof, and say for
each failure whether it also occurs on that `main`. A new push needs new
receipts for whatever it can affect.
