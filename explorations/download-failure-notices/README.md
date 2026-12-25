---
type: Exploration
title: Download failure notices without toasts
description: What should tell the user that background downloads failed, and what happens when a whole site refuses?
status: active
stage: shape
next: Nothing open. Build and review the pull request.
---

# Download failure notices without toasts

The [request](CAPTURE.md) concerns the red “Download failed” toast. Every failed
download shows one from the [event hook](../../apps/desktop/src/renderer/src/hooks/use-download-events.ts),
so a profile group whose site refuses every post covers the Home list with them.

## Settled

- [One notice in the Home list replaces the toast](decisions/2026-12-25-notice-in-list.md).
- [Five site-wide failures in a row pause the rest of the group](decisions/2026-12-25-pause-after-five.md).
- [A toast only answers something the user just did](decisions/2026-12-25-background-toasts.md).
- [Any repeated reason pauses a group unless it concerns one post](decisions/2026-12-25-pause-causes.md).
- [Resume also retries the posts that failed for the same reason](decisions/2026-12-25-resume-retries-failed.md).
- [Home gets a red dot and a pause sends one desktop notification](decisions/2026-12-25-away-from-home.md).
- [The cookie setup window opens only from its button](decisions/2026-12-25-cookie-window.md).

## Defaults

Benjamin confirmed these with the whole design.

- A single download that fails shows its reason and buttons on its own row, without a notice. The red dot stays until Home is opened.
- Dismiss hides a notice until its reason causes another failure. A paused group stays paused, and its header keeps a Resume button.
- Each group counts its own five failures, also when two groups use one site.
- A paused group and its notice survive a restart.
- An automatic download after mapping shows as its new group. If it cannot start, Home shows a notice, one per profile and reason.
- Downloads recognize the VSCO browser check, as profile mapping already does.

## Rules that follow

- Posts resumed after a repeated failure get the current sign-in and proxy, from every Resume button. Posts the user paused keep their own.
- A party batch still stops at the first sign-in, rate limit, connection or disk error. For any other repeated reason it stops after five failures in a row of one site. Its page shows what stopped it and continues the batch.
- A party batch sends no desktop notification. Posts from OnlyFans and Fansly also form a creator group in Home, and that group sends its one notification.
- When a saved profile joins several batches under one header, one notice per reason covers them all. Each batch still counts its own five failures and remembers its own dismissal.
- A group header offers its retry button only for failures that no open notice covers, and counts only those.
- New videos of a feed subscription count as single downloads. They do not pause each other and have no notice.
- Home learns of a mapping run that an agent started once Home or a party page is open.

## Findings

- VSCO answered with a Cloudflare browser check. Profile mapping [recognizes it](../../packages/downloader-core/src/vsco-profile-map.ts); downloads do not, and the [error rules](../../packages/task-queue/src/classifier/index.ts) have no entry for it.
- Group headers already count failed items and offer to retry them. They do not name the cause.
- The [sidebar](../../packages/ui/src/components/ui/app-sidebar.tsx) can already show a red dot on an item.
- The queue can pause and resume one task with a reason. It has no action for a whole group.

## Trail

- 2026-12-25 — Benjamin settled the notice, the pause rule and the scope of toasts.
- 2026-12-25 — Benjamin settled the pause causes, Resume, the red dot and the cookie window, then confirmed the whole design.
- 2026-12-25 — Built. The rules are tested in [failure-pause.test.ts](../../packages/downloader-core/test/failure-pause.test.ts), [failure-pause-driver.test.ts](../../apps/desktop/test/failure-pause-driver.test.ts), [download-notices.spec.ts](../../apps/desktop/test/download-notices.spec.ts), [start-failure-notices.spec.mjs](../../apps/desktop/test/start-failure-notices.spec.mjs) and, with the real list, [renderer-download-notices.spec.ts](../../apps/desktop/test/renderer-download-notices.spec.ts).
