---
type: Exploration
title: TikTok sign-in for profile mapping
description: Which sign-in should a TikTok map use when a dedicated profile and a configured browser coexist?
status: parked
stage: shape
next: If a map still fails with Settings explicitly selected, which stage rejects the request?
---

# TikTok sign-in for profile mapping

The [report](CAPTURE.md) concerns the shared profile mapper opened from Parties.
[Benjamin chose an explicit TikTok preference](decisions/2026-12-16-sign-in-source.md)
for mapping, associated downloads and scheduled checks. No change to X was requested.

At `2606a7c7`, [the desktop session manager](../../apps/desktop/src/main/lib/social-session-manager.ts)
checks whether a dedicated directory exists. [Gallery](../../apps/desktop/src/main/lib/Gallery.service.ts)
drops the configured browser and file whenever the manager supplies a dedicated source.
With a simulated empty directory and Chrome configured, the selected source changed
from Chrome to the dedicated profile. A simulated login failure left the post in the
[saved inventory](../../packages/downloader-core/src/social-profile-manager.ts) across
a retry. This explains how the two symptoms coexist. The actual sign-in state and
the site's reason for rejecting a particular request remain unknown.

## Outcome and remaining uncertainty

The [mapper](../../packages/ui/src/components/ui/social-profile-dialog.tsx) and
[Settings → Cookies](../../apps/desktop/src/renderer/src/pages/SettingsScreen.tsx)
now display the same [TikTok choice](../../docs/features/profile-collections.md#tiktok-sign-in-on-desktop).
Existing settings and queued downloads can omit it. Automatic preserves the original
priority. An explicit choice never falls back to the other source. Under Settings,
a configured file takes priority over the browser, matching the desktop source picker.

An offline replay used a temporary settings store, the desktop gallery argument
builder and a fake process that accepted only the simulated Settings selection.
Automatic retained one reference after a rejection. A retry with Settings
completed with two distinct references. A later rejection retained both and
made neither eligible for automatic download. The fixture tests selection and
recovery. It cannot establish that TikTok will accept a particular sign-in.

The [source tests](../../apps/desktop/test/cookies-capture.node.ts) cover manual
and scheduled settings, the [mapper tests](../../packages/downloader-core-legacy/test/social-profile-map.node.ts)
cover retention, and the [dialog](../../apps/desktop/test/parties/TikTokSignIn.spec.mjs)
and [store](../../apps/desktop/test/settings-codec.spec.mjs) cover save timing
and rollback. If the problem recurs, distinguish missing configuration, an
unavailable browser profile and a site rejection using redacted errors from a
controlled test. No live account or installed application was inspected.

## Trail

- 2026-12-16 — Reproduced the selection and retained count offline. Benjamin settled the precedence question.
- 2026-12-16 — Added the shared preference and verified selection, persistence, retry and retention offline. The desktop production build passed.
