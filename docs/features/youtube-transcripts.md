# YouTube transcripts through TubeAlfred

Status: implemented, 2026-12-21.

VidBee already prefers captions to speech recognition. A download writes the
site's caption files beside the media, and auto-transcription imports them
and skips ASR (`packages/transcription/src/Coordinator.layer.ts`). Local ASR
runs only when no caption file arrived. TubeAlfred
(`GET https://api.tubealfred.com/v1/youtube/video/{id}/transcript/fast`)
returns the same YouTube caption tracks from its own fetchers, so it fills
the cases where yt-dlp gets none: a rate limit or bot check, a download made
without subtitles, or a video that was never downloaded.

## Decisions (owner, 2026-12-21)

- Order for YouTube: captions from yt-dlp, then TubeAlfred, then local ASR.
  Gemini is not a source. Its YouTube input processes frames and audio
  itself (a 19 s probe billed 1,676 video tokens and misheard a phrase), so
  it is cloud ASR, not a caption lookup.
- Transcripts of videos that are not downloaded are fetched on request only,
  never in bulk from a channel map.
- TubeAlfred's MCP server is connected to Claude Code at user scope through
  OAuth; VidBee itself uses the REST API.
- The API key is a Settings field under Transcription, sealed with Electron
  safeStorage like AI provider keys. Setting it adds IPC methods to the
  frozen legacy surface (recorded as a PLAN.md amendment).
- A mapped YouTube channel offers "Transcript only" for selected videos. It
  queues the existing subtitles-only tasks, so nothing runs until clicked.

## Data model

- `TubeAlfredSegment`: `text`, `start_ms`, `end_ms`. The API sends the
  times as strings and sometimes as floating-point strings
  (`"3360.0000000000005"`); decode string or number and round to integer ms.
- `TubeAlfredTrack`: `language_code`, `language_name`, `kind`
  (`manual | auto`), `is_translatable`.
- `TubeAlfredTranscript`: `video_id`, `language_code`, `is_auto_generated`,
  `transcript`, `available_tracks`, inside `{ status: "success", data }`.
- `TubeAlfredFailure`, reason `unauthorized | outOfCredits | restricted |
  rateLimited | upstream | invalidResponse | network`, from the documented
  statuses 401, 402, 403, 429 and 5xx. A 404 is not a failure: it means no
  captions and decodes to `None`.
- `TubeAlfredKeyCheck`: `status` (`missing | valid | invalid | unreachable`)
  and the credit `balance` when valid, from the free `GET /v1/billing/usage`.

## Services

- `TubeAlfred`: `transcript(videoId, languages) -> Option<Transcript>`.
  `None` is a 404 (no captions; TubeAlfred does not charge it). Uses the
  Effect HTTP client and a `Redacted` key; the key never reaches logs.
- `TubeAlfredKey`: `current -> Option<Redacted<string>>`, read from the
  sealed store on every call so a key saved in Settings applies at once.
  `TubeAlfred.check(key)` backs the Settings status line.
- `RemoteCaptions` (existing) gains a composed layer: yt-dlp first; on
  `noCaptions`, `blocked` or `network` for a YouTube video URL with a key
  configured, TubeAlfred; `unavailable` stays final. The result keeps the
  `ExtractedCaptions` shape, so subtitles-only tasks, the browser extension
  caption extract and the post-download hook get the fallback unchanged.
- Auto-transcription: when the download brought no caption file, the
  caption-import hook asks the composed `RemoteCaptions` before ASR and
  stores the result as a caption source.

## Credits

One credit per transcript returned; none for a video without captions or a
failed call. Free accounts get 50 credits a month.

## Surfaces

- Settings → Transcription: a masked key field with Save and Remove, and a
  status line with the credit balance (`ai.checkTubeAlfredKey`,
  `ai.setTubeAlfredKey`). The key never returns to the renderer.
- YouTube channel mapper: "Transcripts only" beside "Download selected"
  (`ai.queueYouTubeTranscripts`). It queues one subtitles-only task (SRT, the
  configured subtitle languages) per selected video and skips videos already
  queued.
