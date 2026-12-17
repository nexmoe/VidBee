---
type: Plan
title: Packaged still workflow verification
description: Exercise the packaged renderer, restart and paired handoff with the existing offline harness.
---

# Packaged still workflow verification

| # | Step | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Admit the goal and locate the isolated package and readers. | done | [Opening request and scope](SPEC.md) |
| 2 | Seed a multi-page synthetic party and assert candidate and graph invariants. | done [evidence](history/2026-12-16-package.md) | Compare the source inventory and database before and after both processes. |
| 3 | Drive manual review, restart, confirmation and native save. | done [evidence](history/2026-12-16-package.md) | Require a complete two-process run and inspect the receipt. |
| 4 | Exercise both pinned readers on the resulting pair. | done [evidence](history/2026-12-16-package.md) | Check exact A and C captions and digests. |
| 5 | Inspect layout and record performance, repository checks and limits. | done [checks](history/2026-12-16-checks.md) | [Layout, timings and package identity](history/2026-12-16-package.md) are separate from source verification. |

## Closeout

All six acceptance checks passed locally on 2026-12-16. No blockers or associated pull requests remain. The changes extend test infrastructure and documentation only. The [existing packaged tests](../../docs/plans/party-library/10-implementation.md#combined-linux-build) provide the Linux candidate and harness. The [draft store](../../apps/desktop/src/main/lib/legacy/PartyCuration.driver.ts) identifies a managed replacement by database file identity, so a copied database would test restore behavior instead of ordinary restart.

The general seed also populates saved profiles, which changed the account inventory on startup. Giving the journey a dedicated synthetic graph made it possible to compare all seeded evidence before and after export. Keeping the manifest and pinned reader checks separate exposed exactly which part of the handoff each run proved. The tests establish synthetic input compatibility on the admitted Linux package. Real image selection and likeness evaluation remain outside this goal.
