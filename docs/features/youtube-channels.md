# YouTube channels

Paste a YouTube channel URL into the add-URL box to open the profile mapper.
A channel linked to a party opens the same mapper from the party's **Open
profile controls** action; linking it does not start a map. The mapper has
three categories, one per channel tab:

- **Videos**: the channel's uploads.
- **Shorts**: its Shorts.
- **Live**: past and current live streams. Upcoming streams and premieres are
  left out until they air.

A map lists watch pages only (`https://www.youtube.com/watch?v=<id>`), with the
title and the approximate upload date YouTube shows ("3 weeks ago"). Nothing is
downloaded until videos are selected, or the dialog's "download what a map
finds" option queues them when the map ends. That option is on by default, so
turn it off before mapping a large channel unless every video is wanted.
Selected videos download as ordinary video tasks with the usual format settings.

Supported URLs:

- `https://www.youtube.com/@<handle>`, on `www`, `m` or the bare domain. Handles
  in any script work (Han and Hangul handles from one character, kana from
  two, others from three); the map keeps the handle as written.
- `https://www.youtube.com/channel/UC<22 characters>`.
- Either one followed by `/featured` (opens on Videos), `/videos`, `/shorts` or
  `/streams`.

Legacy `/c/<name>` and `/user/<name>` URLs, playlist links and other channel
tabs (playlists, posts) still open the playlist downloader. A video URL
(`watch?v=`, `/shorts/<id>`, `/live/<id>`, `youtu.be/<id>`) names no channel, so
it cannot open the mapper by itself.

## Listing and refresh

The mapper runs the bundled yt-dlp with `--flat-playlist --lazy-playlist`, so
items appear as each page of the tab arrives, and with
`youtubetab:approximate_date` for upload dates. It uses the proxy and cookie
settings that downloads use, but not a yt-dlp configuration file. A map started
from the dialog, a party or MCP lists the whole tab again. Only a caller that
asks for an incremental refresh of a complete map (profile subscriptions do;
YouTube channels subscribe through their RSS feed instead) stops after twelve
already-mapped videos in a row.

A tab the channel does not have (no Shorts, say) maps as complete. Videos an
earlier map found stay listed, as they do for every mapped site when a post
disappears. If
YouTube asks to confirm the request is not a bot, the tab ends as "sign-in
required" with YouTube's message; set browser cookies in Settings and map again.
Any other yt-dlp error ends the map as partial with that error, keeping what was
listed.

## Parties

A channel URL is a party account on the `youtube` site, keyed by the handle or
channel id in lower case; the account keeps the channel URL as written. The
graph export carries channel pages (percent-encoded for handles in other
scripts) and watch pages. Party store migration 11 rebuilds the graph view so
stores created earlier export them too. Mapped videos appear in the party's mapped posts. The same channel
added once by handle and once by channel id is two accounts, because nothing
offline links the two.

## Runtime

The URL model is `packages/downloader-core/src/youtube.ts` and the mapper
`packages/downloader-core/src/youtube-profile-map.ts` (tests:
`packages/downloader-core-legacy/test/youtube-profile-map.node.ts` and
`packages/downloader-core/test/services.effect.test.ts`).
