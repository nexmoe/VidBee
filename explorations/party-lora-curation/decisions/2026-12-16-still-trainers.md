---
type: Decision
title: "Use AI Toolkit for H3 Image and musubi for Krea 2 Raw"
date: 2026-12-16
state: answered
options:
  - "AI Toolkit for H3 Image and musubi for Krea 2 Raw. This uses the dedicated H3 Image path and lets us compare Krea checkpoints on Turbo."
  - "AI Toolkit for both. This keeps one writer and moves Krea Turbo evaluation into a separate generation step."
  - "Fizgig for both. This keeps one studio workflow and uses its Turbo adapter for previews, with its own caption and adapter conventions."
recommended: "AI Toolkit for H3 Image and musubi for Krea 2 Raw. This uses the dedicated H3 Image path and lets us compare Krea checkpoints on Turbo."
chose: benjamin
asked: dialog
answer: "AI Toolkit for H3 Image and musubi for Krea 2 Raw. This uses the dedicated H3 Image path and lets us compare Krea checkpoints on Turbo."
---

## Question

Which trainer handoff should the first two still exports prove? The checked musubi code trains one-frame H3 video, while AI Toolkit has a dedicated H3 Image path.

## Answer

AI Toolkit for H3 Image and musubi for Krea 2 Raw. This uses the dedicated H3 Image path and lets us compare Krea checkpoints on Turbo.

## Rationale

The split recommendation exercises the dedicated image model and the requested generation model directly. A single AI Toolkit writer leaves Turbo sampling to an external step. Fizgig brings a separate studio recipe and adapter requirements. See [the contract matrix](../research/08-export.md).

## Reverse

Supersede this choice and rerun the loader and sample comparison fixtures with the replacement writers.
