---
type: Goal
title: Verify party LoRA curation in the packaged desktop
description: Prove a manual still review survives a real restart and that both pinned readers consume the export from an isolated Linux package.
status: done
from: explorations/party-lora-curation
carriedFrom: goals/party-lora-still-export
---

# Packaged party LoRA acceptance

Benjamin opened this goal on 2026-12-16 with “Create the `party-lora-packaged-acceptance` goal and start implementation.”

## Objective

Exercise [the completed still workflow](../party-lora-still-export/SPEC.md) across the actual renderer, RPC, disk, bundled FFmpeg and native save dialog. Establish whether an operator can resume the same reviewed selection after quitting Electron and hand its output to both pinned readers.

## Non-goals

No installation, personal media, real training permissions, generation, training, likeness scoring, face recognition or video curation. A synthetic gallery tests navigation and latency. It cannot measure real-world selection quality.

## Constraints

Use the [packaged harness](../../scripts/desktop-foundation/README.md#parties-desktop-checks) and its isolation and manifest checks. Operate only on a private disposable fixture and its owned processes. Use a real restart preserving the identity of the database. Keep screenshots, profiles and generated datasets in private scratch. Preserve the [confirmed brief](../../explorations/party-lora-curation/BRIEF.md) and [reader pins](../party-lora-still-export/history/2026-12-16-readers.md).

## Acceptance

See [packaged observations and limits](history/2026-12-16-package.md).

- [x] **Packaged Parties → LoRA curation.** Open a person with hundreds of eligible synthetic stills. Check every candidate ID, the two paths for A, withheld negatives, quality and duplicate warnings, a reference and both appearances on C.
- [x] **Review and restart.** Approve A, isolate one subject on C with a half-width crop, edit both captions, skip a file and reserve F. Quit the owned application and verify recovery from its original database in a new process.
- [x] **Export both profiles.** Verify the warning before an independent group exists and its removal after reservation. Require one explicit synthetic confirmation. Use the native save dialog. Check the public manifest against the private receipt, exact selected edits, reserved IDs, media and recipe digests. Compare the graph, original bytes and queue before and after.
- [x] **Pinned readers.** Run `check_still_readers.py` on this packaged export. AI Toolkit H3 Image and musubi Krea 2 Raw each load exactly A and C with matching bytes and approved captions.
- [x] **Visual and performance review.** Inspect actual screenshots at normal and narrow widths. Record preview latency, responsiveness and memory measurements with fixture size, build identity and limitations.
- [x] **Repository checks.** The [local verification record](history/2026-12-16-checks.md) covers `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check`, `bun run packets:check` and the isolated rerun settings.

## Decisions

Keep [the previous rulings](../party-lora-still-export/SPEC.md#decisions). Follow the [plan](PLAN.md) for this acceptance pass.
