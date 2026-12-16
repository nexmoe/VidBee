# One library for a party

Open Northline, a fictional band. A show photo from Instagram also turned
up on X. VidBee can show it once, let you inspect both sources and let you
confirm that Rei appears in it. Now open Rei. That photo is there, even
though Rei owns neither account. Northline's other downloads stay with
the band.

This is the test of the new page. [The interview](00-status.md) records the
product decisions, including the Parties destination and account shortcuts.
The exact routes, layout and further controls below are design proposals.
The example uses invented records throughout.

## What each action means

| Action | What it changes | What stays independent |
| --- | --- | --- |
| Link an Instagram profile to Northline | Which party receives the whole collection from that account | Post authorship, people in the files, download location and subscriptions |
| Attach a historical photo to that profile | Evidence for the selected file and source | Control of the account and the other files in its directory |
| Confirm Rei appears in the photo | Rei's verdict on this exact content and its inclusion under Rei | The source relationship, another person's judgment and the rest of the carousel |
| Select a cover for Rei | How the party is represented | Source attribution and the review queue |
| Inspect a saved map | Which known posts, sources and coverage are visible | Queue state, cookies, map freshness and downloaded bytes |
| Exclude a file from Rei | Its visibility in Rei's library | Other parties, source records, actual media and the meaning of an absent verdict |
| Forget a file across the library | Remove source connections, paths and review records for those bytes. Retain a local ignore fingerprint until cleared. | Original media, existing VidBee tasks and profile maps |

## Entry and account management

Use a **Parties** destination beside the existing desktop pages. Open a
searchable directory at `/parties`. Search by name or known account and
distinguish same-name parties using kind, cover and accounts. Open
`/parties/$partyId` by stable ID. A party with no accounts can still be
found from appearance review.

On Home and Subscriptions, a known account should lead directly to
**Open party** or a prefilled **Link to party** preview. Avoid showing
those commands on an RSS feed or an ambiguous download. For a file with
several verified sources, name the account first. Never guess a holder from
the first group returned by Home.

1. Create with a name and kind. Use initials until there is a cover.
   Offer optional reference stills from saved images. Keep their selection
   separate from making a judgment. A missing cover can fall back to initials.
2. In **Link accounts**, select saved profiles and paste profile addresses.
   Show the site, normalized account and any existing owner for each row.
   Combine repeat inputs. Keep an unsupported address editable. A valid
   profile can have zero mapped posts or saved files.
3. Preview the change before applying it. Show new unique local files,
   additional sources on files already present, and uncertain associations
   separately. Label incomplete counts. For example, three saved occurrences
   of two distinct images add at most two images. Opening the preview is a
   local read.
4. A conflict should name and link to the existing owner. Allow the user
   to exclude contested rows, then preview the remaining selection. Check
   claims and evidence again on commit. If the preview is stale, show the
   change and preserve the draft. Never transfer a claim implicitly.

### Correct an account without rewriting history

For a rename, show both profiles, existing claims, historical names and
the change in unique files before joining. Keep the original observations
intact so the user can undo the join. If two parties claim the two profiles,
require an explicit ownership resolution. A proposed rename must never
silently evict either holder.

When the same handle passes to another person, let the user separate
observations by source and file, using dates as a selection aid. A date
alone cannot prove who controlled the handle. Leave ambiguous rows available
for source review. The preview should explain what happens to future finds,
old posts and the presently linked party. No automatic merge on name alone.

Unlinking and reassigning change source membership. Show how many items
will leave, remain via another source or stay through a confirmed appearance.
Keep each party's answers, even when an absent judgment has no remaining
source. Never edit the original task or move files to change a link.

Use separate, explicit controls for **Exclude from this party** and
**Forget from library**. The latter needs a preview of every affected
party, source, copy and judgment. Explain that it leaves the files on disk
and retains only a local fingerprint to prevent automatic rediscovery.
Clearing that fingerprint can allow an item back without restoring old
judgments. The background verifier must honor this across restarts.

## Inside a party

**Library** opens first. Show downloaded images, videos and audio with
source labels, a media-kind filter, an account filter and **Confirmed
appearances**. **Hide absent** is optional and starts off. One item can have
several sources and several local paths.
Let the user inspect them all, including how the item arrived in this party.
An appearance from another party's account should say so. Count unique
local items separately from posts, copies and unresolved records.

**Mapped** groups saved post references by account and listing. Use available
author, post, counts, state and last map information. A remote thumbnail is
optional and should never be required to browse. Distinguish a complete
match, partial coverage, a known unsaved item, unavailable local media and
an unknown result. A missing map has its own empty state. It does not mean
the profile has zero posts. Expose **Open profile controls** on a specific
account. Make clear that mapping can queue downloads under the existing
preference. Preserve that preference and the subscription path.

**Appearances** asks one question about one party and one saved image or
video at a time. Show the target party beside the controls. Offer
**Appears**, **Absent** and **Clear**. A listing, tag or author can explain
why the file is in the queue. Only a human answer creates a judgment.
Show counts by status, keep the just-reviewed item in place until navigation
or refiltering and make the latest choice easy to correct. Support choosing
another party on the current item, even one with no accounts. Do not require
linking the source account to review a guest performer.

**Review sources** is a separate action under account management. For each
candidate show the actual file, proposed account, evidence, and conflicting
matches. Allow bulk attachment or dismissal for a visibly bounded selection.
Show the changed count and skipped or stale rows. Keep dismissals scoped to
the proposed connection. A dismissal leaves other supported connections and
every appearance untouched. Offer a way to revisit decisions.

## A small example for design and testing

[Open the offline example](mockups/party-library.html) from this checkout.
Select **Review appearances**, choose Rei, mark **Appears**, and open Rei's
library. Use **Reset** to return to the starting state. The example models
membership, filters and views with illustrations and in-memory choices.
Account editing, playback, real hashing, persistence and deletion are
outside the example.

Northline owns Instagram and X accounts. Rei and Sol are separate people
without linked accounts. The two copies of the first photo have verified
identical stored bytes. The other files have distinct contents.

| Post | Where it was seen | Local contents |
| --- | --- | --- |
| Stage set | Northline on Instagram, Posts | A photo of Rei and Sol, then a picture of the empty stage |
| Show recap | Northline on X, Media | A second copy of the first photo |
| Soundcheck | Northline on Instagram, Reels | A single video |
| After hours | Northline on X, Media | No saved file yet |

Northline has **four mapped posts**, **four saved file occurrences** and
**three distinct local items**. The first two counts happen to match. A
profile with a four-image carousel and no other posts would have one post
and four occurrences. A source filter can narrow the gallery without
erasing the other source from the selected photo.

Confirm Rei on the first photo. One unique item now appears in Rei's
library and confirmed view. Sol still has none. Confirm Sol on that same
photo and both people have one. Clear Rei's verdict and only Sol retains
the appearance. Northline still has three local items and two origins for
the shared photo. The second carousel image and the video remain independent.
Adding an audio track would add one browsable file and zero visual reviews.

## How it fits the existing desktop

Paths below are relative to [the renderer](../../../apps/desktop/src/renderer/src).

| Area | Current behavior | Integration consequence |
| --- | --- | --- |
| Navigation | `router.tsx:87–162`, `app-layout.tsx:74,174–216,495–523` and `components/ui/sidebar.tsx:8–80` enumerate routes, page IDs, shell padding and selection. | Register lazy directory and detail routes, recognize nested paths and keep the selected destination active. Reuse the title bar, sidebar, scroll area and theme. |
| Shortcuts | `components/download/UnifiedDownloadHistory.tsx:169–189` builds display groups. The [shared context menu](../../../packages/ui/src/components/ui/download-record-context-menu.tsx) derives a mapper target. `pages/Subscriptions.tsx:118–138,220–234` has a profile check and actions. | Resolve claims from validated account context in batches. A mapper target alone is insufficient. Keep database and RPC access out of the shared UI widget. |
| Account actions | `components/download/DownloadDialog.tsx:446–465,570–605,1671–1769` routes the profile event. `components/download/UnifiedDownloadHistory.tsx:662` mounts its listener on Home. | A window event from a standalone page can have no listener. Share a single dialog host or an explicit account launcher. Avoid a second mapping implementation and duplicate listeners. Use `components/subscription/useProfileSubscribe.tsx` for supported subscriptions. |
| Effects of mapping | `lib/map-auto-download.ts:21–60,78–108` defaults to on and follows maps launched from dialogs. An Instagram profile inspection can start on opening controls. | Keep discovery, preview and stored-map reads independent from those controls. Test that only an explicit action reaches them. |
| Viewing a specific file | `lib/MediaKind.model.ts:374–387` excludes multi-file downloads from single-image detail. `pages/ImageDetail.tsx:130–154,188–203` navigates among download IDs by creator or batch. | Reuse the existing viewer with a resolved file and party sequence. A task ID alone cannot select image two. Do not silently open image one. |
| Return path | Image detail and `composition/TranscriptRoute.tsx:59–85` go back to Home. Transcript tab changes rebuild search state. | Preserve party ID, view, filters, selected file, scroll and focus through next, previous, tab changes and Back. Home-origin navigation must still work. Avoid raw filesystem paths in route state. |
| Cleared history | Existing detail routes require a download ID. [History removal](../../../apps/desktop/src/main/lib/History.layer.ts) can remove the task and transcript. | Provide file-based viewing through the same viewer components when no task remains. Do not recreate a task, promise a deleted transcript or require another download. Explain retention in [history confirmation copy](../../../packages/i18n/src/locales/en.json) and link to the separate forget action. |

The [image triage design](../image-detail-triage/01-product.md) assigns
`K` and `X` to keep and reject. Social Mapper uses overlapping keys for
appearance judgments. Keep the actions explicit and scope any shortcuts to
the active view, away from text input, dialogs and the editor. A negative
appearance must never reject or delete a file. The [triage key and write
policy](../image-detail-triage/00-status.md) solve a different problem.

Include keyboard traversal, visible focus, named controls, non-color status
labels and translated singular and plural counts. Keep source details
available without hover. Do not block an otherwise usable gallery on a
missing volume, a failed source reader or a sign-in prompt.
