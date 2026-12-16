# What VidBee knows about a download

**A download is a task, a post is a source, and a file is what someone can
review.** The relationships are many-to-many. Two accounts can surface the
same post. One carousel can produce several files. Two manifest entries can
point to the same file. One file can depict several parties.

This is a source audit at the [recorded revision](00-status.md#evidence-baseline).
No personal library was sampled. A path being recoverable in one format says
nothing about the proportion of the owner's history that uses that format.

## Where the current page loses information

[Home's grouping helper](../../../packages/ui/src/lib/saved-social-profile-groups.ts)
lines 15–30 writes one group per post URL. In a synthetic example, supplying
the same URL under Atlas and River produced just River. Reversing the input
produced just Atlas. The right representation for party browsing is a **set
of source observations**. Keep both appearances of the post in the maps.
Neither proves that Atlas or River appears in the file.

[Desktop history](../../../apps/desktop/src/main/lib/History.layer.ts)
lines 76–89 and 138–166 reads terminal library tasks and removes tasks when
history is cleared. A row can describe a failure or cancellation. A completed
task can point at a missing file, a directory or a collection manifest.
[The renderer projection](../../../packages/task-queue/src/projection/index.ts)
lines 112–196 exposes selected fields, selects one primary path and suppresses
a social manifest masquerading as media. Full task options stay in main.
Work from bounded source reads in main, with separate file verification.

## Profile and file evidence by source

Short paths in the following tables use these roots within VidBee.

| Prefix | Root |
| --- | --- |
| D | [Downloader](../../../packages/downloader-core/src) |
| B | [Browser capture](../../../packages/browser-capture/src) |
| M | [Desktop main](../../../apps/desktop/src/main/lib) |
| X | [Gallery extractors](../../../apps/desktop/resources/gallery-dl-extractors) |

| Source | What can be recovered | What can go wrong |
| --- | --- | --- |
| Instagram | A saved profile has a username, profile URL and categories. Entries can carry a URL, count, media IDs and source version. The task has category, reference URL, expected count and batch details. A verified match of saved media ID to an actual output can identify a carousel member. | Category tasks can cover more than one post. Batch IDs change, titles can name a subscription and the Tagged tab carries other authors' posts. A count does not reveal every file. |
| X and TikTok | Saved maps have a platform, owner, category, item ID, URL, author and counts. A matching saved map establishes listing membership. A post-specific SQLite manifest key can identify the actual files. | X normalizes a status to `/i/web/status/<id>`. The `i` segment is not an account. On a repost, the author and the account through which it was found can differ. One post can occur in several maps. |
| Threads, Snapchat and VSCO | Saved social map plus a validated account-bearing URL on supported routes. For some tasks there is only one primary file. | A handle may change. A path containing the author can be silent about the listing. A post-specific manifest lookup is not generally available. |
| Pinterest, Facebook and Redgifs | Match a validated post URL or native post key back to every saved listing that contains it. Use an explicit task-to-subscription link if available. | Individual pins, photo/reel and watch URLs can omit the owner. Some map author fields are filled from the listing owner. Distrust free text and preserve ambiguity if the map is gone. |
| OnlyFans and Fansly | Both browser adapters persist `onlyFansProfile` and `onlyFansMediaId` on task options. Scope media IDs to the correct site and map. Use the saved profile, media ID and post ID to retain context. | A chat ID, purchased route or route-specific key may lack a confirmed creator. Fansly tasks can share the same profile posts URL. A queued title can look authoritative while naming the wrong creator. Browser image manifests are JSON. |
| Profile subscriptions | Read the subscription's platform and profile owner, following `subscription_items.task_id` when available. Some paths also set `input.subscriptionId`. | Instagram and X/TikTok use their own queue paths. A subscription batch title is not a username. A task link can disappear. RSS does not automatically denote a social account. |
| Direct links and local imports | A supported post identifier can connect to a saved map. Otherwise the task supplies a local file candidate. | A channel, uploader label, folder or title alone cannot establish account control. Files outside a proven relationship remain unresolved until a person supplies a connection. |

### Source anchors

| Topic | Evidence |
| --- | --- |
| Task and source record | [Task schema](../../../packages/task-queue/src/Task.model.ts) lines 77–93 and 132–153, [stored input and output](../../../packages/db/src/task-queue.ts) lines 12–36, M `LocalImport.layer.ts:180` |
| Instagram | D `ProfilePersistence.model.ts:56–93`, `instagram-profile.ts:249–306,407,453`, `InstagramEnqueue.service.ts:76–149` and `InstagramScan.service.ts:125–146` |
| Social | D `ProfilePersistence.model.ts:11–47`, `social-profile-manager.ts:93–123`, `mapped-profile-source.ts:125` onward, `social-media.ts:152–176`, `social-media-service.ts:159–178,343–349`, `pinterest-profile-map.ts:53`, `facebook-profile-map.ts:58` and M `DownloadsControl.driver.ts:1320–1374` |
| Browser | B `BrowserProfiles.layer.ts:75–83,764–829`, `fansly-profile.ts:181`, `onlyfans-profile.ts:269`, `ProfileExecutor.layer.ts:104–130` and D `onlyfans-profile.ts:63–85` |
| Subscription | [Subscription tables](../../../packages/db/src/subscriptions.ts) lines 49–68, M `profile-subscriptions.ts:188–274`, [subscription store](../../../packages/subscriptions-core/src/SubscriptionStore.layer.ts) around line 329 |
| URL handling | [Profile mapper target](../../../packages/ui/src/lib/profile-mapper-target.ts) can derive a profile from some **post** links for navigation. Account entry should validate a **profile** with the appropriate site parser. These are different operations. |

### A navigation shortcut can create a false owner

Three offline examples show why pasting links needs its own validation.
The inputs are fictional. No site access is required.

| Input | Result at this revision | Consequence for the link preview |
| --- | --- | --- |
| `https://www.instagram.com/p/Demo123/` | `resolveProfileMapperTarget` constructs the profile `/instagram/`. The [social parser](../../../packages/downloader-core/src/social-media.ts) lines 321–335 uses the platform name when no author is in the URL. | Reject as a profile. Never offer to claim an account named after that fallback. |
| `https://www.instagram.com/atlas/tagged/` | [`normalizeInstagramProfileUrl`](../../../packages/downloader-core/src/instagram-url.ts) recognizes Atlas and canonicalizes to `/atlas/`. It also rejects the post above. | Show the account once. Preserve Tagged as a listing when recording a discovery. |
| `https://x.com/atlas/status/123` | Normalizing the source produces `https://x.com/i/web/status/123`. Parsing the canonical URL again yields `i` in the owner slot. | Keep the post key. Capture the actual account at enqueue if known. Never infer an account named `i`. |

The [mapped profile parser](../../../packages/downloader-core/src/mapped-profile-source.ts)
handles eight platforms. Instagram and the two browser profile families use
their own parsers. A post, a feed without a named account or a chat without
a known creator needs a reason in the preview. Check the input route before
deriving any canonical address. Do not persist credentials or session-bearing
query strings as identity.

### How strong is a source match?

| Evidence | What it establishes | Treatment proposed for D6 |
| --- | --- | --- |
| A specific output belongs to a task with explicit profile context, or an unambiguous task-to-profile subscription | How this download was obtained | Include under that source. Preserve a distinct author field if independently known. |
| A scoped post or media ID ties an output to a post seen in several saved listings | The post occurs on each listing. The exact download route may be unknown. | Include each supported listing, labelled as discovery. Never select a winning account by iteration order. |
| An account is known for a task but only a count or folder is available | The task has a source. Membership of each neighboring file is unknown. | Show incomplete coverage. Resolve actual members before offering them for appearance review. |
| A shared URL has no trustworthy post or file association, or all that remains is a title, uploader string or folder | A possible lead | Offer for source review with the evidence and conflicts visible. Never fabricate a match from a name alone. |
| No credible candidate | No relationship | Leave the file in its existing VidBee context. Avoid making every unassigned file a suggestion for every party. |

Evidence has to connect **both** the account to an occurrence and that
occurrence to a file. A user attaching one file to a source can supply the
missing connection. It does not attach the rest of its directory.

## Capture the context before the queue loses it

[D7](00-status.md#d7--preserve-source-details-on-new-profile-tasks) permits
one small addition. A versioned, optional observation in `TaskInput.options`
can carry site, observed account locator, listing, post and media keys where
known. These values describe the source at the time. The observation can omit
a post on a category-wide job. Keep authentication data, signed media URLs,
whole maps, internal party IDs and ownership decisions out. Decode this
field independently so an old or unrecognized shape cannot break task replay.

| Point where the source is still known | Detail to preserve |
| --- | --- |
| D `InstagramEnqueue.service.ts:76–149` | The cached profile, category and reference are present together. Distinguish a category fallback from a post. Preserve existing task ID calculation and retry behavior. |
| M `DownloadsControl.driver.ts:1320–1374` | Capture the selected profile and category before dispatching either the generic download builder or X/TikTok admission. The generic branch also has the selected item. |
| D `social-media-service.ts:128–181` | Active X tasks may be deduplicated by normalized URL. A second profile can yield no new task. Retain that discovery through its saved listing, without overwriting the first task or forcing a second download. |
| B `BrowserProfiles.layer.ts:764–829` | Reuse existing profile and media fields. Keep the adapter's site, route context and any supported post ID. Do not confuse a purchased collection with a creator. |
| M `profile-subscriptions.ts:188–274` | Preserve the subscription's account and category before branching into Instagram, X/TikTok and generic enqueue paths. A user-edited subscription title is display text. |

This is a proposed encoding and coverage checklist. Being able to store an
extra option proves neither that it survives every admission codec nor that
it stays out of executor arguments. Test each path with and without it.

## File identity and old downloads

1. **Preserve the native evidence.** Record a listing or post observation, the
   task that produced the output if known, an optional native media ID or
   ordinal and the exact file pointer. Scope every external ID by site and
   type. A category, post, attachment, task and file each have different keys.
2. **Enumerate only supported outputs.** D `GalleryDlExecutor.layer.ts:218–265`
   keeps one primary social file or the manifest. Its other branch at lines
   295–316 retains the first file or directory and selected counts. A folder
   can be shared by thousands of tasks. Never attach all neighboring files
   to a party. If a map says six and only two files can be verified, show
   two available with coverage incomplete. Avoid a fabricated total of four
   missing when enumeration is uncertain.
3. **Read manifests in their own formats.** M `SocialManifest.driver.ts:58–107`
   opens a separate SQLite manifest read-only and returns existing paths and
   kinds for one prefix. D `social-media.ts:428–484` picks video, then audio,
   then image as the primary. The existing per-post prefix function handles
   X, TikTok and Reddit examples. A private manifest can span many posts.
   An unscoped scan cannot assign its contents to the current party.
   Browser capture's one-file JSON summary is a separate format.
4. **Distinguish original and stored bytes.** X `social_media.py:144–163,
   194–222,335–347,479–505` records the original digest before metadata
   tagging and the stored digest after it. Older rows can lack the former.
   Two IDs can alias one saved path. The task schema allows a null SHA-256,
   which the gallery, browser-profile and local-import writers actually emit.
   Never treat two missing digests as a match.
5. **Handle change explicitly.** A missing file, an edited copy, a move, a
   removed history row and an unreachable external volume are different
   situations. Check the file again before opening it or committing a review.
   A replacement at the old path must not inherit a previous person's verdict.
   See [library folder behavior](../../video-library-folders.md) and the
   [image-copy amendment](../../effect-port/PLAN.md) of 2026-12-06.

## Limits of the existing reads

Instagram's list returns summary rows. Its snapshot path can set downloaded
flags and save back to disk. A request called “get” or “list” is therefore
not automatically a read-only source for a background index. For source
discovery, prefer a side-effect-free snapshot supplied by the owner or a
read-only decoding adapter over the saved format. Do not write party fields
into inventory JSON. The Instagram codec is closed and an extractor also
reads that format.

Several other profile procedures return whole maps. The December 6 transport
amendment documents a client retirement from an oversized response. Paginate
the new queries **before** crossing IPC. Sending all profile maps and slicing
them in the renderer does not address this failure.

## Relationship to the unified mapper

[The design's decisions](../../design/unified-mapper.md#9-open-decisions-for-the-owner)
include sidecars for **map** data. Those decisions do not choose storage for
party links or appearance reviews. The common map, task reference and unified
read procedures described there are absent at this baseline. Mapping jobs,
the image viewer and some grouping improvements already exist independently.
Future map types can replace an adapter. The party feature should not require
the proposed mapper rewrite to land.
