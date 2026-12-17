# LinkedIn profiles

Paste a LinkedIn member URL into the add-URL box, or link the account to a
party. Either opens the profile mapper with two categories:

- **Posts**: posts the member wrote that carry an image or a video. Reposts,
  link previews and document (PDF carousel) posts are left out.
- **Photos**: the profile photo and the background banner.

Supported URLs:

- `https://www.linkedin.com/in/<slug>/`, on `www`, the bare domain or a country
  subdomain such as `de.linkedin.com`.
- `https://www.linkedin.com/in/<slug>/recent-activity/...` (opens on Posts).
- One post: `https://www.linkedin.com/feed/update/urn:li:activity:<id>/` or a
  `https://www.linkedin.com/posts/<slug>_...-activity-<id>-...` permalink.
- `.../in/<slug>/overlay/photo/` and `.../overlay/background-image/` for the
  photo or banner alone.

## What LinkedIn shows without a sign-in

LinkedIn answers ordinary logged-out browser requests with HTTP 999, but serves
the public page to link-preview crawlers. The VidBee module requests pages that
way, and only those pages, so it never sends cookies: a signed-in session behind
a crawler user agent could put the operator's account at risk. That public page
lists about the ten most recent posts and the profile photo at 200 or 400 pixels.
Older posts and larger photos need a signed-in session, which VidBee does not use.

A post's date comes from its activity id (the top bits are epoch milliseconds),
so mapping needs no request per post. Repeated requests from one network can be
refused with HTTP 999; the map then ends as partial with a "RateLimited" message.

Files are stored under `LinkedIn/<slug>/`: `<activity-id>_<number>` for post
media, `photo_<upload-ms>` and `background_<upload-ms>` for the profile images.
A new photo or banner gets a new name, so earlier ones are kept.

## Runtime

The extractor is `apps/desktop/resources/gallery-dl-extractors/linkedin_web.py`
(tests: `apps/desktop/test/test_linkedin_web.py`). The URL model is
`packages/downloader-core/src/linkedin.ts`, the mapper
`packages/downloader-core/src/linkedin-profile-map.ts`, and downloads run as
`linkedin-media` tasks. LinkedIn post URLs used to go to yt-dlp, which saved
only videos; they now go to gallery-dl, which also saves a post's images.
