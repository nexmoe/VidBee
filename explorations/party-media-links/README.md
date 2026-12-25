---
type: Exploration
title: Linking media to parties without a profile
description: How should a separate video or post join a party that has no matching linked account?
status: active
stage: shape
next: Nothing open. Benjamin tried the installed build on 24 December 2026.
---

# Linking media to parties without a profile

The [request](CAPTURE.md) covers media that no linked account publishes, such as
an interview on another channel. A party's Library used to show only files traced
to its linked accounts, so this media had no way in.

## Settled

- [A linked file belongs to the party; appearance stays a separate answer](decisions/2026-12-24-link-meaning.md).
- [Pasting a link on a party page downloads it right away](decisions/2026-12-24-paste.md).
- [The picker takes one or several parties](decisions/2026-12-24-picker.md).
- Every media file of a multi-file download joins. Subtitle and metadata files do not.
- Undo after a paste removes the links and cancels downloads which that paste
  started and which are still running. Links the party had before stay.
- A YouTube link that also names a playlist or mix keeps only the video. A
  playlist, channel or feed is refused with a message, because one paste should
  not start a large download.

## Defaults

These follow existing behavior and Benjamin has not ruled on them.

- A download can be linked before it finishes. Its files join when it completes.
- Links survive clearing the download history. The viewer can unlink a file.
- A link that was downloaded before is linked instead of downloaded again.
- A profile link opens the existing Link account dialog. If a paste holds several,
  only the first opens it.
- Media linked by hand stays when the account it came from is unlinked.

## Known limits

- If content was forgotten and one file of a download cannot be read, a file of
  that download which was unlinked can return on the next scan.
- A download of more than 256 files links at most 256.
- If one file of a download cannot be read when the download is linked, it does
  not join later by itself. Link the download again once the file is back.
- If two identical files are linked to different parties and one of them is then
  edited, both files keep both parties. **Unlink from party** removes the extra one.
- A pasted post that is already saved is linked as it was saved. If only its
  images were saved, the paste does not fetch its videos.
- A YouTube video that was saved in another format is downloaded again.

## Shape

[PartyLinks.ts](../../apps/desktop/src/main/lib/parties/PartyLinks.ts) stores the
chosen download in `party_link` and its files in `party_item`. The same actions are
available to agents as `link_party_media` and `unlink_party_item`.

## Trail

- 2026-12-24 — The [third review](../../docs/plans/party-library/14-interface-verification.md#the-third-review)
  led to fixes for Undo, pasting and forgetting, and added four known limits.
- 2026-12-24 — Benjamin confirmed multi-file links, Undo and the playlist refusal as built.
- 2026-12-24 — Benjamin settled the meaning of a link, pasting and the picker.
- 2026-12-24 — Built the links with [store](../../apps/desktop/test/parties/PartyIntegration.spec.mjs)
  and [screen](../../apps/desktop/test/parties/PartyMediaLinksScreen.spec.mjs) tests.
