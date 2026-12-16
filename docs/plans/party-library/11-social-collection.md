# Social collection and cross-party tags

Benjamin added this work on 2026-12-16 during implementation of the
[Parties plan](07-action-plan.md). The interview closed with C1–C13 below.
See the [implementation record](10-implementation.md) for measured behavior.
The original [D1–D20 decisions](00-status.md#design-interview) and
[P1–P3](07-action-plan.md#planning-decisions) still apply.

## Requested coverage

The private test set contains three named parties and six supplied profiles.
The first party has two Instagram profiles, a VSCO gallery and a Facebook
page. The other two parties each have one Instagram profile. Use only those
account assignments. Keep the personal URLs, downloaded files, people,
comments and relationship records out of the repository and test fixtures.

| Source | Requested work |
| --- | --- |
| Instagram | Highlights, Posts and Tagged for each of the four profiles, including the people tagged on posts |
| VSCO | The supplied gallery, including stills and video |
| Facebook | The supplied page's available media |
| TikTok | Support metadata for TikTok. No TikTok profile was supplied for this run. |
| Across sources | Preserve captions, hashtags, comments and source attribution. Collect available follower and following lists. Distinguish actual lists from aggregate counts. |

When an account belonging to one party tags an account belonging to another,
the tagged party should be able to find the post too. This applies in both
directions. Keep the publishing account's original party assignment. A tag
is evidence of an association under D1 and D6. Only a manual appearance
judgment can put an item in Confirmed appearances. No rule above implies
that relatives, followers, commenters or friends own one another's accounts.

## Existing boundaries

- [Profile collections](../../features/profile-collections.md) supports the
  three selected Instagram tabs, Facebook photos, albums and reels, and
  VSCO gallery media. The saved profile inventory has source references and
  counts. It cannot establish a complete list of per-file tags or comments.
- [Facebook collection](../../facebook-downloads.md) uses separate readers
  for reels and photos. A metadata step on just the gallery path misses
  video tasks handled by the other reader.
- [The gallery metadata writer](../../../apps/desktop/resources/gallery-dl-extractors/source_metadata.py)
  already attempts XMP source, EXIF UserComment for compatible stills and
  QuickTime Comment for compatible video. Current writes are best effort.
  A completed download alone does not prove successful embedding.
- [Content identity](04-library-model.md) uses the bytes on disk. Verify
  metadata before computing the final digest. Different embedded source
  values can produce different digests for otherwise identical pictures.
- [The saved Instagram reader](../../../apps/desktop/resources/gallery-dl-extractors/instagram_web.py)
  emits a small mapping reference. A tagged-tab entry, a structured tag
  on an individual carousel member, a caption mention and a hashtag carry
  different information.

## Decisions

### C1 · Use the operator's account

Benjamin chose the operator's authorized signed-in access on 2026-12-16,
following the Social Mapper workflow. Use a separate private collection
workspace. Collect only what the operator can legitimately view, report
unavailable categories, and keep account credentials and signed media
addresses out of the archive. The existing offline desktop acceptance
suite remains synthetic and isolated from all live data.

### C2 · Reuse a sign-in for the private proof only

Benjamin authorized this run to use Social Mapper's existing dedicated
browser sign-in through its supported downloader integration. Leave its
library untouched. This is a one-run exception to D4 for session access
only. VidBee must work without Social Mapper and must never search the
lab's profile directories at runtime.

### C3 · Prefer the most specific structured tag

Benjamin chose per-file association on 2026-12-16. A tag on the second
photo applies to that photo. If a site only supplies a tag for the entire
post, include all its files with a post-level label. File-specific evidence
takes precedence over the less precise listing for the same tagged account.
Keep the original publisher and all discovery sources. Neither form of
tag sets an appearance judgment.

### C4 · Keep text mentions searchable

Benjamin chose structured tags as the only tag-based path to another
party's library on 2026-12-16. Preserve the original caption and comment
text. Make mentions and hashtags searchable. A text match by itself does
not add media to a party or change an appearance judgment.

### C5 · Project FOAF and PROV-O from the authoritative SQLite library

On 2026-12-16 Benjamin chose the [FOAF](https://xmlns.com/foaf/spec/)
party and account model with [PROV-O](https://www.w3.org/TR/prov-o/)
provenance and a local JSON-LD graph. Use stable identities for parties,
accounts, source posts, saved media and evidence. Keep `parties.db`
authoritative. Generate a projection for local queries and reuse.
The graph can be rebuilt from the library, including after a correction.

### C6 · Keep directional follows and account identities

Benjamin chose dated observations of one account following another on
2026-12-16. Keep available native IDs, handles, source and observation
time for accounts encountered in the requested lists, tags and comments.
Only the three explicitly named parties are created. Never recurse through
other profiles or treat a follow as `foaf:knows`, mutual friendship,
ownership, or proof that someone appears in an image.

### C7 · Verify the embedded source before hashing

On 2026-12-16 Benjamin chose a stable source page for every saved file.
Write and read back EXIF UserComment for supporting stills, XMP or QuickTime
for other supporting media, and a source sidecar for unsupported formats.
Exclude signed or expiring media addresses. Hash the final file after the
write. Report a failed verification separately from a successful download.

### C8 · Use an optional Instagram comment reader

On 2026-12-16 Benjamin chose an optional Instaloader reader where access
is permitted through the approved session. Keep credentials out of saved
files, stop at a challenge and record incomplete results. A comment count
is separate from text retrieved. Keep the visible reply relationship and
report any limits on depth or coverage. No mobile emulation is needed for
the requested people tags. Benjamin selected the four Instagram profiles
for both directional lists for this run. Do not request additional lists
or process an account export without a separate selection.

### C9 · Make collection an explicit Parties action

On 2026-12-16 Benjamin chose to keep the post metadata already returned
by supported downloads. Fetch additional comments and relationship lists
only when the operator selects profiles and categories and starts a
collection. Opening a party or browsing the graph must remain local. The
six-profile proof stays in its own private workspace, separate from the
installed application and from the synthetic acceptance suite.

### C10 · Invalidate managed graphs with the source library

On 2026-12-16 Benjamin chose a managed, rebuildable JSON-LD projection.
Invalidate it immediately on changes, including ownership corrections and
forget. Keep evidence shared by surviving files, remove obsolete associations
and prevent stale graph builds from becoming current. Warn that separate
exports are outside VidBee's control.

### C11 · Limit the proof to expressly permitted access

On 2026-12-16 Benjamin confirmed permission for the requested automated
collection. Use only the approved sign-in where available. Respect limits,
stop on restrictions, report gaps and never expand a list of discovered
accounts into further profile requests.

### C12 · Attribute the two relationships to the operator

On 2026-12-16 Benjamin chose to retain his supplied mother and friend
statements as attributed assertions in the private graph. Keep those claims
distinct from platform observations. Do not infer further relations, reverse
claims, personal familiarity or appearances from them.

### C13 · Use a dedicated folder under Downloads

On 2026-12-16 Benjamin chose a dedicated collection folder inside the
configured download directory. Show progress and cancellation in Parties.
Keep the normal queue, its destinations and its history unchanged. Apply
the same source verification to the private proof at its own destination.
