---
type: Decision
title: Give TikTok an explicit sign-in choice and preserve the default
date: 2026-12-16
state: answered
chose: benjamin
asked: dialog
options:
  - "Let me choose Settings or the dedicated browser for TikTok, preserving the current default until I choose"
  - "Always prefer the browser or file selected in Settings for TikTok, even for existing jobs. Use the dedicated browser only when neither is set"
  - "Keep the existing priority and fix the guidance so it explains which browser is being used"
recommended: "Let me choose Settings or the dedicated browser for TikTok, preserving the current default until I choose"
answer: "Let me choose Settings or the dedicated browser for TikTok, preserving the current default until I choose"
---

## Question

Which sign-in should VidBeep use for TikTok? The mapper, downloads and scheduled TikTok checks share this choice.

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). Preserve automatic selection until the operator explicitly chooses Settings or the dedicated browser.

## Rationale

The recommendation keeps existing jobs on their previous default while giving the operator control when both sources exist. Always preferring Settings could silently change the account for scheduled checks. Guidance alone leaves an empty dedicated profile able to override the chosen browser.

## Reverse

Return the preference to automatic to restore the old precedence. A future change to the default should account for existing subscriptions and queued tasks before moving them to another sign-in.
