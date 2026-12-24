"""Public VK photos and profile listings. Only permalinks cross into saved maps."""
import json
import re
from urllib.parse import urlsplit

from gallery_dl import exception
from gallery_dl.extractor.common import Extractor, Message

ORIGIN = "https://vk.ru"
PRIVATE = "AuthRequired: VK access denied or private profile. Authentication required."
METHODS = {"photos": "photos.getAll", "videos": "video.get",
           "clips": "shortVideo.getOwnerVideos"}
MAX_PAGES = 250
SIZE_ORDER = "smopqrxyzw"  # VK size types, smallest first.
NAME = r"[a-zA-Z0-9_][a-zA-Z0-9_.]{0,63}"


class VidBeeVkExtractor(Extractor):
    category = "vk"
    subcategory = "vidbee-profile"
    pattern = (r"(?:https?://)?(?:(?:www|m)\.)?vk\.(?:com|ru)/"
               r"(?:photo(-?[1-9]\d*)_([1-9]\d*)|"
               r"(?!(?:(?:video|clip|album|photo|wall|tag)s?\d+(?:_\d+)*|feed)/?(?:#|$))"
               r"(photos/|clips/|video/@)?(" + NAME + r"))/?(?:#.*)?$")
    example = "https://vk.com/photos/fixture_vk"
    directory_fmt = ("VK", "{user}")
    filename_fmt = "{id}.{extension}"
    archive_fmt = "{id}"
    request_interval = 1.0
    cookies_domain = None  # Listing is anonymous; never load the user's VK cookies.
    _token = None

    def _fail(self, message):
        # gallery-dl's JSON mode can swallow exceptions and exit successfully.
        self.log.error(message)
        raise exception.AbortExtraction(message)

    def _request(self, url, **kwargs):
        response = self.request(url, fatal=False, **kwargs)
        # Out of retries, gallery-dl hides the last status in a placeholder's reason.
        if response.status_code == 900 and response.reason.startswith("'429 "):
            self._fail("RateLimited: VK returned Too Many Requests.")
        if response.status_code >= 400:
            self._fail(f"VK returned HTTP {response.status_code}.")
        return response

    def _api(self, method, tolerate=(), **params):
        for attempt in range(2):
            if not self._token:
                page = self._request(ORIGIN + "/video_ext.php?oid=1&id=1")
                match = re.search(r"webToken:\s*(\{.*?\})", page.text)
                if match:
                    self._token = json.loads(match[1]).get("access_token")
                if not self._token:
                    self._fail("VK did not issue an anonymous web token.")
            result = self._request(
                f"https://api.vk.ru/method/{method}?v=5.275&client_id=6287487",
                method="POST", headers={"Origin": ORIGIN, "Referer": ORIGIN + "/"},
                data={**params, "access_token": self._token},
                allow_redirects=False).json()
            if "response" in result:
                # None is reserved for tolerated refusals; a null answer is not one.
                if result["response"] is None:
                    self._fail(f"VK {method} returned an empty response.")
                return result["response"]
            error = result["error"]
            code = int(error["error_code"])
            if code == 1116 and not attempt:
                self._token = None
                continue
            if code in tolerate:
                return None
            if code in (6, 9, 29):
                self._fail("RateLimited: VK returned Too Many Requests.")
            if code == 14:
                self._fail("VK requires a captcha. Retry later.")
            if "deactivated" in error.get("error_msg", "").lower():
                self._fail("VK profile is deactivated.")
            if code in (5, 15, 30, 200, 201, 203, 204):
                self._fail(PRIVATE)
            if code in (18, 113):
                self._fail("VK profile not found or deactivated.")
            # Never forward the response or its echoed request parameters.
            self._fail(f"VK {method} failed (error {code}).")

    def _owner(self, name):
        match = re.fullmatch(r"(id|club|public|event)([1-9]\d*)", name)
        if match:
            oid = int(match[2]) * (1 if match[1] == "id" else -1)
        else:
            target = self._api("utils.resolveScreenName", screen_name=name)
            if not target or target["type"] not in ("user", "group", "page", "event"):
                self._fail("VK profile not found.")
            oid = int(target["object_id"]) * (1 if target["type"] == "user" else -1)
        if oid > 0:
            profiles = self._api("users.get", user_ids=oid,
                                 fields="screen_name,photo_max_orig,deactivated,is_closed,can_access_closed")
        else:
            profiles = self._api("groups.getById", group_ids=-oid,
                                 fields="screen_name,photo_200")["groups"]
        if not profiles or profiles[0]["id"] != abs(oid):
            self._fail("VK profile not found.")
        profile = profiles[0]
        if profile.get("deactivated"):
            self._fail("VK profile is deactivated.")
        if profile.get("is_closed") and not profile.get("can_access_closed"):
            self._fail(PRIVATE)
        user = profile.get("screen_name") or ""
        if not re.fullmatch(NAME, user):
            user = f"id{oid}" if oid > 0 else f"club{-oid}"
        return oid, user.lower(), profile.get("photo_max_orig") or profile.get("photo_200")

    @staticmethod
    def _visible(item, oid):
        return (item.get("owner_id") == oid and item.get("id", 0) > 0
                and not item.get("content_restricted") and not item.get("deleted")
                and not item.get("is_private") and item.get("type") != ""
                and item.get("restriction", {}).get("can_play", 1))

    def _pages(self, oid, category, method, size, tolerate=(), **extra):
        clips = category == "clips"
        cursor = None
        seen = set()
        for page in range(MAX_PAGES):
            params = {**extra, "owner_id": oid, "count": size}
            if not clips:
                params["offset"] = page * size
            elif cursor:
                params["start_from"] = cursor
            # Only a refused first page means no wall; later it is a cut-off listing.
            result = self._api(method, () if page else tolerate, **params)
            if result is None:
                self.log.warning("VK did not allow listing wall photos.")
                return
            for item in result["items"]:
                if self._visible(item, oid):
                    yield item
            if clips:
                cursor = result.get("next_from")
                if not cursor:
                    return
                if cursor in seen:
                    self._fail("VK repeated a clips cursor. Listing incomplete.")
                seen.add(cursor)
            # Hidden entries consume slots even when an entire page is empty.
            elif (page + 1) * size >= result["count"]:
                return
        self._fail(f"VK listing incomplete after {MAX_PAGES} pages.")

    def _listing(self, oid, category):
        size = 100 if category == "clips" else 200
        if category != "photos" or oid > 0:
            yield from self._pages(oid, category, METHODS[category], size)
            return
        # photos.getAll leaves out most of a community's wall photos.
        seen = set()
        for item in self._pages(oid, category, METHODS[category], size):
            seen.add(item["id"])
            yield item
        for item in self._pages(oid, category, "photos.get", 1000, (15, 100, 200),
                                album_id="wall", rev=1):
            if item["id"] not in seen:
                seen.add(item["id"])
                yield item

    def _photo_by_id(self, oid, photo_id):
        # photos.get needs the album; these two cover most links without a walk.
        for album in ("wall", "profile"):
            result = self._api("photos.get", (15, 100, 200), owner_id=oid,
                               album_id=album, photo_ids=photo_id)
            for item in (result or {}).get("items", ()):
                if str(item.get("id")) == photo_id and self._visible(item, oid):
                    return item
        return None

    def _photo_url(self, item):
        url = (item.get("orig_photo") or {}).get("url")
        if not url:
            # Older uploads list only resized copies, sometimes without dimensions.
            sizes = [size for size in item.get("sizes") or () if size.get("url")]
            if not sizes:
                return None
            url = max(sizes, key=lambda size: (
                size.get("width", 0) * size.get("height", 0),
                SIZE_ORDER.find(size.get("type") or "?")))["url"]
        if not url.startswith("https://"):
            self._fail("VK returned an invalid original photo URL.")
        return url

    def items(self):
        try:
            yield from self._items()
        except exception.AbortExtraction:
            raise
        except Exception:
            # JSON mode must fail closed on transport errors and schema drift.
            self._fail("VK request failed or the response was invalid.")

    def _items(self):
        owner, single, tab, name = self.groups
        if owner:
            name = "club" + owner[1:] if owner.startswith("-") else "id" + owner
        category = {"video/@": "videos", "clips/": "clips"}.get(tab, "photos")
        oid, user, avatar = self._owner(name.lower())
        base = {"vidbee_category": category, "user": user, "avatar": avatar}
        yield Message.Directory, "", base
        found = self._photo_by_id(oid, single) if single else None
        for item in (found,) if found else self._listing(oid, category):
            if single and str(item["id"]) != single:
                continue
            key = f'{oid}_{item["id"]}'
            url = f"https://vk.com/{category[:-1]}{key}"
            data = {**base, "upload_ms": item.get("date", 0) * 1000, "post_url": url}
            if category == "photos":
                photo = self._photo_url(item)
                if photo is None:
                    if single:
                        self._fail("VK listed no downloadable file for this photo.")
                    self.log.warning("Skipped a VK photo with no downloadable file.")
                    continue
                ext = urlsplit(photo).path.rsplit(".", 1)[-1].lower()
                yield Message.Url, photo, {
                    **data, "id": key, "vidbee_item_url": url, "num": 1,
                    "extension": ext if ext in ("jpg", "jpeg", "png", "webp") else "jpg"}
                if single:
                    return
            else:
                yield Message.Queue, url, {
                    **data, "post_id": key, "images": 0, "videos": 1,
                    "title": (item.get("title") or "")[:300]}
        if single:
            self._fail("VK photo not found in the public listing.")
