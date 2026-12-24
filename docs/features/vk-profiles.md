# VK profiles

Paste a public user or community URL from vk.com or vk.ru, including the mobile
and www hosts. Photos opens by default. The mapper also recognizes
`/clips/<name>`, `/video/@<name>`, `vkvideo.ru/@<name>` and numeric listings.
A photo, video or clip link (including a `?z=` overlay) opens the corresponding
item. Wall posts, playlists and other sections are not treated as profiles. Its mapper action uses the numeric owner from the link.

Maps use https://vk.com and a lowercase screen name, `idN` for a user or
`clubN` for a community. `publicN` and `eventN` become `clubN`. Offline parsing
cannot equate a screen name with its numeric id, so they can create separate
maps. In Parties, posts use the media kind and signed owner/item pair, such
as `photo:-98765432101_42`. A numeric owner does not establish a screen name.

## Public coverage

- **Photos** lists the owner's visible photos, including wall, profile and
  album photos. Gallery-dl saves the original under
  `VK/<screen name or idN or clubN>/<owner>_<item>.<extension>`.
  Profile downloads use the supplied screen name or numeric alias. A photo
  downloaded from a saved map, in the profile dialog or Parties, uses that
  profile's name. A pasted photo link uses the numeric owner in the link.
  A community's wall album is listed separately, because `photos.getAll`
  leaves out most of it. If VK refuses that album outright, the map completes
  without it and logs a warning. Older uploads without an original save the largest
  copy VK still serves.
  A single photo is read by id from the wall and profile albums. Photos in
  other albums are found by walking the owner's photo pages.
- **Videos** and **Clips** include only uploads owned by the selected profile.
  Added videos, foreign clips and restricted or deleted stubs are skipped.
  The map stores VK permalinks. Yt-dlp resolves each download afresh and uses
  the ordinary video destination and filename settings. File names start with
  the VK item id, because VK repeats titles and yt-dlp skips a name that
  already exists. A filename template you set yourself is left as it is.
  Some VK videos are YouTube embeds. Those download from YouTube, which can ask
  for YouTube cookies.

The bundled `vk_web.py` extractor uses gallery-dl's session and an anonymous
web token, and never loads your VK cookies. That covers mapping and photo
downloads; video and clip downloads go through yt-dlp with the browser or cookie
file chosen in Settings. The extractor checks access before listing, retries an
invalid token once and reports private, deactivated, missing, throttled and
captcha responses. There is no dedicated VK sign-in or subscription support. A
public profile can have an empty category. Visibility and playback can change
after mapping.

Each traversal stops with an explicit error if it needs more than 250 pages
(50,000 photo or video slots, 250,000 community wall photo slots, 25,000 clip
slots) or VK repeats a clip cursor. Hidden videos can consume slots. The shared
mapper also stops at 10 minutes or 32 MiB of JSON output. Incomplete maps retain
items already received.

## Offline verification

Run `python -B apps/desktop/test/test_vk_web.py` with gallery-dl installed,
then `node --import tsx --test packages/downloader-core-legacy/test/vk-profile-map.node.ts`.
The fixtures use synthetic owners and items.
