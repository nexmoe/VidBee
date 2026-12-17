---
type: Research
title: Which identifiers does VidBee hold before a publication is opened?
description: A code reading at 654932a5 that maps the fictional verified, partial and missing clues onto the identifiers the listing pass and the Party library already keep.
tags: [discovery, evaluation, local-baseline]
---

# Which identifiers does VidBee hold before a publication is opened?

The [early-clue replay](20-early-recording-clues.md#paired-replay) left one question open: what a real clue costs to obtain, and how often one exists. This note answers the part the code can answer, with no reader input and no live source. It reads the checkout at `654932a5`. Nothing was executed against a profile, an account or the running application.

## What the listing pass returns

A profile map is one `gallery-dl -j` run with a one-second pause per request ([map arguments](../../../packages/downloader-core/src/gallery-dl-json-run.ts#L167)). It downloads no media. Per publication it keeps the platform’s own post identifier, the post address, the author, an image count and a video count, and for some sites a title and a publication time ([mapped item](../../../packages/downloader-core/src/ProfilePersistence.model.ts#L24)). A carousel arrives as several lines that share one identifier, and the counts accumulate per post ([Threads](../../../packages/downloader-core/src/threads-profile-map.ts#L31), [Pinterest](../../../packages/downloader-core/src/pinterest-profile-map.ts#L43)).

Instagram keeps more. Each item also carries the identifiers of its individual assets and, for highlights, a source version ([inventory item](../../../packages/downloader-core/src/ProfilePersistence.model.ts#L55), [scan](../../../packages/downloader-core/src/InstagramScan.service.ts#L140)).

So the identifier is a by-product of learning that the publication exists. Its marginal cost over the listing itself is nil. An incremental map passes the known identifiers back to the extractor so a complete listing can stop early ([known identifiers](../../../packages/downloader-core/src/social-profile-manager.ts#L226)).

## How the three fictional clues map onto the code

| Fictional clue | What VidBee holds | Where | What it already does |
| --- | --- | --- | --- |
| Verified number covering the whole release | The same account, listing and post, with at least as many saved files as the listing expected | `mapped_post` is unique on account, listing and post. `mapped_page.coverage` is `saved` when `saved >= expected` ([schema](../../../apps/desktop/src/main/lib/parties/PartySchema.ts#L53), [projection](../../../apps/desktop/src/main/lib/parties/PartySchema.ts#L257)) | Treats the page as complete |
| Edition or excerpt number | The post is known, but fewer files are saved than expected, or the expected count is absent | `coverage` is `partial` or `unknown` | Keeps the page in the incomplete index ([`mapped_incomplete`](../../../apps/desktop/src/main/lib/parties/PartySchema.ts#L301)) |
| Known post, nothing held | The post is mapped and no file is saved | `coverage` is `missing`, or `unavailable` when the only occurrences are offline. Both are decided before the expected count is consulted | Keeps the page in the incomplete index |
| Missing clue | A publication by another account, or the same work on another site | Post identifiers are scoped to one site (`social_post` is unique on site and post) and mapped posts to one observed account | Nothing before the files arrive. The exact digest (`content.sha`) exists only after the bytes are fetched |

Two consequences follow.

**The missing-post view already draws the line the replay supported.** A partial or unknown match stays listed as incomplete. Only a complete match on the same post leaves that view ([filter](../../../apps/desktop/src/main/lib/parties/PartyLibrary.ts#L199)). The Pear Cart failure, where skipping on a partial match lost recording #53, corresponds to treating `partial` as `saved`, which the projection does not do. This describes what the view shows. It is not a download decision: collection queues the requested listings without consulting `mapped_page.coverage` ([enqueue](../../../apps/desktop/src/main/lib/parties/PartyCollections.ts#L94)).

**The publisher-choice studies assumed a clue the code cannot produce.** Studies [16](16-publisher-choice.md), [18](18-second-look.md) and [20](20-early-recording-clues.md) showed a work number on a different publisher’s unopened release. In VidBee the only identifier available before opening is the publisher’s own post identifier. It says nothing about whether another account’s post contains the same work. Across publishers every clue is “missing” until a file is fetched and compared, by [exact digest or by a visual relation with its own error modes](03-media-equivalence.md). The modeled saving from choosing the right publisher first therefore has no present source of evidence. Purpose labels, titles, counts and dates remain, which the studies treated as the weakest view.

## One gap inside a single account

Completeness is decided two ways.

- The Instagram inventory compares sorted asset identifiers. A post whose assets changed loses its downloaded mark even when the count is unchanged ([merge](../../../packages/downloader-core/src/instagram-profile.ts#L136)).
- The Party projection compares counts. The other mapped sites supply only `images + videos` as the expected number ([driver](../../../apps/desktop/src/main/lib/parties/PartySources.driver.ts#L222)), and `coverage` becomes `saved` once the saved count reaches it.

Read from the SQL, a post that replaces one asset and keeps its count would stay `saved` in the Party view while one current member was never fetched. This is the “verified” clue failing in the same direction as the Pear Cart excerpt, at a smaller scale. How often publishers swap an asset in place is unknown.

### Reproduced with synthetic rows

On 2026-12-17 a temporary case in `apps/desktop/test/parties/PartyStore.spec.mjs` exercised the store at `12706dfc` through its own fixture: a fictional post `stage` with two expected members, A and B, both saved. Each step re-imported the listing or ingested one synthetic file, then read the mapped page and the missing-post view. The case was removed after the run and no test or application code changed.

| Step | Saved | Expected | Coverage | In the missing-post view |
| --- | ---: | ---: | --- | --- |
| A and B saved | 2 | 2 | `saved` | no |
| Listing re-imported after B was swapped for D, count unchanged | 2 | 2 | `saved` | no |
| D ingested as well | 3 | 2 | `saved` | no |
| Listing now expects 3 | 3 | 3 | `saved` | no |
| Listing now expects 4 | 3 | 4 | `partial` | yes |

The gap is real at the store. After the swap, the page stays `saved` with D never fetched. The store cannot tell, because [`SourcePost`](../../../apps/desktop/src/shared/PartySources.model.ts#L72) carries a count and no member identifiers. Two further effects follow from the same cause. A withdrawn member keeps counting, so the saved total can exceed the expected one. That surplus then hides a later addition: at the fourth step the listing has three members, the store holds three files, and one of the three is the withdrawn B.

The steps are synthetic rows through the store interface. They show what the Party view reports for these inputs. They do not show that any site’s mapper emits such a listing, and the Instagram download inventory, which compares asset identifiers, was not part of the run.

## What this settles and what it leaves

- Within one account, an early identifier costs nothing extra and the existing missing-post view is the conservative one. Collection does not use it to skip anything. No further fictional review is needed to justify it.
- Across accounts and sites, no early work identifier exists. Whether one could be obtained cheaply (a thumbnail digest from the listing, a shared upstream identifier, a caption fingerprint) is a question about real listings. It needs a named source, its terms and Benjamin’s permission, which this exploration’s [no-gos](../BRIEF.md#no-gos) exclude.
- The same-count substitution gap is [reproduced at the store](#reproduced-with-synthetic-rows). Benjamin then asked for member identifiers to be carried into the mapped post. Where a listing names its members, a withdrawn member’s file no longer counts ([implementation note](../../../docs/plans/party-library/10-implementation.md)). Count-only sites keep the gap.

## Limits

A reading of one revision. No listing was run, so the fields named here are those the mappers keep, which may be fewer than an extractor emits. X, TikTok, Redgifs, Facebook, VSCO and Snapchat mappers were not read line by line. They share the mapped-item shape and its count-only completeness. No frequency, timing or yield is measured.
