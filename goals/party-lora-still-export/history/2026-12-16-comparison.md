---
type: History
title: Checkpoint comparison protocol
description: Proposed paired controls, sealed evaluation groups and decision rules for later image generation.
date: "2026-12-16"
---

# Checkpoint comparison protocol

This is a plan for a later authorized experiment. The [reader check](2026-12-16-readers.md) measured input compatibility only. Nobody has trained or scored a checkpoint here. The synthetic A and C files are unsuitable for likeness testing.

## Freeze the inputs

1. Save the export manifest digest, trainer revision, training recipe digests, base and adapter identifiers, and checkpoint hashes. Keep training samples and all review references separate from the reserved groups. Recheck sessions, posts, reposts and cropped copies by eye before sealing. Use unmodified reserved originals for judging only. Do not include them in prompts, conditioning images, training or caption examples.
2. If the receipt says “no independent evaluation set”, report that condition. A prompt or artifact smoke test is still possible. Do not select a likeness winner.
3. Before generating anything, fix the checkpoint steps closest to 25%, 50%, 75% and 100% of the planned run. Deduplicate repeated steps. For each family record the exact inference configuration, software version, resolution, sampler, schedule, guidance, steps and precision. Freeze these within a family. Compare checkpoints within each family separately.

## Matched panel

Use seeds `1709`, `2718` and `4099` at adapter strengths `0.6`, `0.8` and `1.0`. Include the unmodified inference base with no LoRA at strength zero. Substitute the exact approved trigger for `{subject}`. Repeat every prompt with “a person” in its place on both the base and each loaded checkpoint. Keep the same initial noise for each matched comparison.

| Case | Prompt |
| --- | --- |
| Familiar view | A front-facing head and shoulders photograph of {subject} in diffuse daylight against a plain wall. |
| Three-quarter view | A three-quarter portrait of {subject} looking past the camera in warm window light. |
| Side view | A left profile photograph of {subject} outdoors in soft overcast light. |
| Change of scene and wardrobe | A full-length photograph of {subject} wearing a yellow raincoat on a railway platform at dusk. |

Use the coverage report to label familiar and missing views. If all views are covered or the outfit or setting already occurs in training, replace the respective challenge before the run and store the final prompt list. Keep all attempts, including failures.

For H3 Image, verify the loaded dedicated image base and image LoRA. For Krea, train against Raw and generate on **Krea 2 Turbo**. Record the actual inference checkpoint path, digest and sampler reported at runtime. Verify against the pinned Turbo weights and inference settings before rating. A profile label or a Raw preview alone cannot establish Turbo generation. Invalidate a mismatched panel and repeat under the correct setup.

## Blinded decision

Give each output an anonymous random ID and retain the mapping separately. Shuffle checkpoint, strength and base conditions together within each prompt and seed. Show the same independent originals to each reviewer. Score likeness and prompt adherence from 1 to 5. Count missing or extra people, visible artifacts, training-outfit or background carryover, apparent copies of training photos, and unwanted identity in no-trigger controls. Include any failed detection in the denominator and record it separately. A failed generation gets the lowest score. Break down results by view and report raw counts alongside medians.

Proposed decision rule for the later run, fixed before unblinding, requires median likeness and adherence of at least 4 on each triggered view, improved likeness over the matching base, no apparent copies and no increased artifact or unwanted-identity rate versus controls. Select the earliest qualifying checkpoint and then the lowest qualifying strength. Report no winner if none qualifies. Retain the anonymous scores, exceptions, prompt panel and decision with the export and run digests.
