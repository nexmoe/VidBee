"""LinkedIn public-profile mapping and per-post downloads for VidBee.

LinkedIn answers ordinary browser requests to logged-out profile and post
pages with HTTP 999, but serves the server-rendered public page to link
preview crawlers. Captured 2026-12-16, that page carries the profile photo,
the background banner and the owner's most recent posts (about ten); the
logged-out web never pages further, so the public page is the whole surface.

The module never sends cookies: a signed-in session behind a crawler user
agent would put the operator's account at risk, and the signed-in page is a
client-rendered app this parser cannot read anyway.

``/in/<user>`` yields the profile photo and banner (``/overlay/photo`` or
``/overlay/background-image`` narrows it to one). ``/in/<user>/recent-activity``
queues each post the owner wrote; reposts of other members are skipped. A post
(``/feed/update/urn:li:activity:<id>`` or a ``/posts/`` permalink) yields its
own images and its best MP4, never the related posts the page also embeds.
Link previews and document (PDF carousel) covers are not the member's media
and are skipped.
"""
import json
import re
from datetime import datetime, timezone
from html import unescape

from gallery_dl import exception
from gallery_dl.extractor.common import Extractor, Message

BASE_PATTERN = r"(?:https?://)?(?:[\w-]+\.)?linkedin\.com"
USER_PATTERN = BASE_PATTERN + r"/in/([A-Za-z0-9][A-Za-z0-9-]{1,98}[A-Za-z0-9])"
ROOT = "https://www.linkedin.com"
PREVIEW_USER_AGENT = "facebookexternalhit/1.1"

IMAGE_URL = re.compile(r'https://media\.licdn\.com/dms/image/[^"\s\')]+')
ASSET = re.compile(r"/dms/image/(?:sync/)?v2/([^/]+)/([^/]+)/")
UPLOAD_MS = re.compile(r"/(\d{12,14})(?:/[^/?]*)?\?")
LD_JSON = re.compile(r'<script type="application/ld\+json">(.*?)</script>', re.S)
ACTIVITY_URN = re.compile(r"urn:li:activity:(\d{15,22})")
ACTIVITY_SLUG = re.compile(r"-activity-(\d{15,22})-")
USER_LINK = re.compile(r'href="https://(?:[\w-]+\.)?linkedin\.com/in/([A-Za-z0-9-]+)')
SOURCES = re.compile(r'data-sources="([^"]+)"')
COMMENTARY = re.compile(r'data-see-more-text="[^"]*"[^>]*>(.*?)</div>', re.S)
TAG = re.compile(r"<[^>]+>")
POSTING_TYPES = ("SocialMediaPosting", "DiscussionForumPosting", "VideoObject", "Article")


def activity_url(activity_id):
    return f"{ROOT}/feed/update/urn:li:activity:{activity_id}/"


def activity_ms(activity_id):
    """Activity ids are snowflakes: the top bits are the epoch milliseconds."""
    try:
        return int(activity_id) >> 22
    except (TypeError, ValueError):
        return 0


def gallery_date(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).replace(tzinfo=None) if ms > 0 else None


def plain_text(fragment, limit=200):
    value = " ".join(unescape(TAG.sub(" ", fragment or "")).split())
    return value[:limit]


def _variant_rank(variant):
    """Largest rendition first. Signed URLs cannot be rewritten to another size."""
    if "high-res" in variant:
        return 100000
    sizes = [int(size) for size in re.findall(r"\d+", variant)]
    return max(sizes) if sizes else 0


def best_images(fragment, kinds):
    """Distinct image assets in a fragment whose rendition name starts with one of ``kinds``."""
    best = {}
    order = []
    for raw in IMAGE_URL.findall(fragment):
        url = unescape(raw)
        match = ASSET.search(url)
        if not match:
            continue
        asset, variant = match.groups()
        # Document posts list low-resolution page covers, not their pages.
        if not variant.startswith(kinds) or variant.startswith("feedshare-document"):
            continue
        if asset not in best:
            order.append(asset)
        elif _variant_rank(variant) <= _variant_rank(best[asset][1]):
            continue
        best[asset] = (url, variant)
    return [(asset, best[asset][0]) for asset in order]


def best_video(fragment):
    """The highest-bitrate progressive MP4 of the first video in a fragment."""
    match = SOURCES.search(fragment)
    if not match:
        return None
    try:
        sources = json.loads(unescape(match.group(1)))
    except ValueError:
        return None
    sources = [source for source in sources
               if isinstance(source, dict) and source.get("src") and
               (source.get("type") or "video/mp4") == "video/mp4"]
    if not sources:
        return None
    return max(sources, key=lambda source: int(source.get("data-bitrate") or 0))["src"]


def ld_json(page):
    for block in LD_JSON.findall(page):
        try:
            yield json.loads(block)
        except ValueError:
            continue


def ld_nodes(data):
    """A profile page names its Person as ``mainEntity`` or inside ``@graph``."""
    if not isinstance(data, dict):
        return
    yield data
    if isinstance(data.get("mainEntity"), dict):
        yield data["mainEntity"]
    for node in data.get("@graph") or ():
        if isinstance(node, dict):
            yield node


def owner_card(page):
    """The profile owner's name and photo URL. Other members' photos appear on the page too."""
    person = next((node for data in ld_json(page) for node in ld_nodes(data)
                   if node.get("@type") == "Person"), None)
    if person is None:
        return "", ""
    image = person.get("image") or {}
    match = ASSET.search(image.get("contentUrl") or image.get("url") or "")
    photos = dict(best_images(page, ("profile-displayphoto",)))
    return person.get("name") or "", photos.get(match.group(1), "") if match else ""


class VidBeeLinkedInExtractor(Extractor):
    category = "linkedin"
    root = ROOT
    directory_fmt = ("{category}", "{user}")
    filename_fmt = "{id}.{extension}"
    archive_fmt = "{id}"
    # No cookies: see the module docstring.
    cookies_domain = None

    def _fail(self, message):
        # `-j --output.jsonl` drops an extractor's exception silently and exits 0,
        # so the reason is also logged for the mapper to read from stderr.
        self.log.error(message)
        raise exception.AbortExtraction(message)

    def _page(self, url):
        # The CLI's --user-agent replaces the session header, so set it per request.
        response = self.request(url, headers={"User-Agent": PREVIEW_USER_AGENT},
                                fatal=False, expected=(404, 999))
        if response.status_code == 999:
            self._fail("LinkedIn refused the request (HTTP 999). It limits repeated "
                       "requests from one network; retry later.")
        if response.status_code == 404:
            self._fail("LinkedIn has no public page at this address.")
        if response.status_code >= 400:
            self._fail(f"LinkedIn answered HTTP {response.status_code}.")
        return response.text


class VidBeeLinkedInProfileExtractor(VidBeeLinkedInExtractor):
    """Profile photo and background banner of a public profile."""
    subcategory = "vidbee-profile"
    pattern = USER_PATTERN + (r"(?:/overlay/(photo|background-image))?/?"
                              r"(?:\?[^#]*)?(?:#.*)?$")
    example = "https://www.linkedin.com/in/username/"

    def items(self):
        user = self.groups[0].lower()
        only = self.groups[1]
        page = self._page(f"{self.root}/in/{user}/")
        name, photo = owner_card(page)
        profile = {"user": user, "user_title": name or user, "vidbee_category": "photos", "avatar": photo}
        yield Message.Directory, "", profile

        wanted = []
        if only in (None, "photo") and photo:
            wanted.append(("photo", photo))
        if only in (None, "background-image"):
            # The top card renders the owner's banner first; later covers belong to others.
            banners = best_images(page, ("profile-displaybackgroundimage",))
            if banners:
                wanted.append(("background", banners[0][1]))

        for num, (kind, url) in enumerate(wanted, 1):
            match = UPLOAD_MS.search(url)
            uploaded = int(match.group(1)) if match else 0
            item_path = "photo" if kind == "photo" else "background-image"
            yield Message.Url, url, {
                **profile,
                "id": f"{kind}_{uploaded or num}",
                "num": num,
                "vidbee_kind": kind,
                "vidbee_item_url": f"{self.root}/in/{user}/overlay/{item_path}/",
                "upload_ms": uploaded,
                "date": gallery_date(uploaded),
                "extension": "jpg",
            }


class VidBeeLinkedInActivityExtractor(VidBeeLinkedInExtractor):
    """The owner's own recent posts, queued for the post extractor."""
    subcategory = "vidbee-activity"
    pattern = USER_PATTERN + r"/recent-activity(?:/[\w-]+)?/?(?:\?[^#]*)?(?:#.*)?$"
    example = "https://www.linkedin.com/in/username/recent-activity/all/"

    def items(self):
        user = self.groups[0].lower()
        page = self._page(f"{self.root}/in/{user}/")
        photo = owner_card(page)[1]
        seen = set()
        for card in page.split("profile-activity-card ")[1:]:
            # Every card of the Posts tab carries its tracking prefix; Reactions
            # and Comments cards are other members' posts.
            if "public_profile__posts" not in card:
                continue
            match = ACTIVITY_URN.search(card) or ACTIVITY_SLUG.search(card)
            if not match or match.group(1) in seen:
                continue
            author = USER_LINK.search(card)
            if not author or author.group(1).lower() != user:
                continue
            activity_id = match.group(1)
            seen.add(activity_id)
            images = best_images(card, ("feedshare-", "article-cover_image"))
            video = "videocover" in card or "data-sources=" in card
            if not images and not video:
                continue
            ms = activity_ms(activity_id)
            commentary = COMMENTARY.search(card)
            yield Message.Queue, activity_url(activity_id), {
                "_extractor": VidBeeLinkedInPostExtractor,
                "user": user,
                "avatar": photo,
                "vidbee_category": "posts",
                "post_id": activity_id,
                "images": len(images),
                "videos": 1 if video else 0,
                "upload_ms": ms,
                "title": plain_text(commentary.group(1)) if commentary else "",
            }


class VidBeeLinkedInPostExtractor(VidBeeLinkedInExtractor):
    """Images and the best MP4 of one public post."""
    subcategory = "vidbee-post"
    pattern = BASE_PATTERN + (r"/(?:feed/update/urn:li:activity:(\d{15,22})"
                              r"|posts/[^/?#]*?-activity-(\d{15,22})-[\w-]+)"
                              r"/?(?:\?[^#]*)?(?:#.*)?$")
    example = "https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/"

    def items(self):
        activity_id = self.groups[0] or self.groups[1]
        page = self._page(activity_url(activity_id))
        urn = f'data-activity-urn="urn:li:activity:{activity_id}"'
        article = None
        for chunk in page.split("<article ")[1:]:
            if urn in chunk[:2000]:
                article = chunk.split("</article>", 1)[0]
                break
        if article is None:
            self._fail(f"LinkedIn post {activity_id} is not public or no longer exists.")

        user = ""
        title = ""
        ms = activity_ms(activity_id)
        posting = next((node for data in ld_json(page) for node in ld_nodes(data)
                        if node.get("@type") in POSTING_TYPES and
                        activity_id in str(node.get("@id") or node.get("url") or "")), None)
        if posting is not None:
            author = posting.get("author") or posting.get("creator") or {}
            match = re.search(r"/in/([A-Za-z0-9-]+)", author.get("url") or "")
            user = match.group(1).lower() if match else ""
            title = plain_text(posting.get("headline") or "")
        if not user:
            match = USER_LINK.search(article)
            user = match.group(1).lower() if match else "unknown"

        post = {
            "user": user,
            "post_id": activity_id,
            "post_url": activity_url(activity_id),
            "title": title,
            "upload_ms": ms,
            "date": gallery_date(ms),
            "vidbee_category": "posts",
        }
        yield Message.Directory, "", post

        num = 0
        video = best_video(article)
        if video:
            num += 1
            yield Message.Url, video, {**post, "id": f"{activity_id}_{num:02}", "num": num,
                                       "type": "video", "extension": "mp4"}
        for asset, url in best_images(article, ("feedshare-", "article-cover_image")):
            num += 1
            yield Message.Url, url, {**post, "id": f"{activity_id}_{num:02}", "num": num,
                                     "type": "image", "asset_id": asset, "extension": "jpg"}
        if num == 0:
            self.log.warning("%s: post %s has no downloadable image or video", self.url, activity_id)
