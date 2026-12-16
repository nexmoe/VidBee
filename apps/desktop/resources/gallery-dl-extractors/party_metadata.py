"""Reduce a downloader record to source evidence before any IPC or logging.

Only stable site page URLs are reconstructed here. Never serialize _url, an
extractor, cookies, headers, location data or arbitrary nested dictionaries.
"""
import datetime
import json
import os
import re
from urllib.parse import urlsplit

PREFIX = "__VIDBEE_PARTY__\t"
HANDLE = re.compile(r"[A-Za-z0-9_.-]{1,160}")
IDENTIFIER = re.compile(r"[a-zA-Z0-9_-]{1,192}")


def identifier(value):
    if isinstance(value, (str, int)) and not isinstance(value, bool) and IDENTIFIER.fullmatch(str(value)):
        return str(value)
    return None


def person(handle=None, native=None):
    if not isinstance(handle, str) or not HANDLE.fullmatch(handle):
        handle = None
    return {"handle": handle, "native": identifier(native)}


def people(items):
    result = []
    for item in items if isinstance(items, (list, tuple)) else ():
        if isinstance(item, dict):
            account = person(item.get("username") or item.get("uniqueId"),
                             item.get("id") or item.get("pk") or item.get("userId"))
            if any(account.values()) and account not in result:
                result.append(account)
    return result


def timestamp(value):
    if isinstance(value, datetime.datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=datetime.timezone.utc)
        return int(value.timestamp() * 1000)
    if isinstance(value, int) and 0 < value < 100000000000:
        return value * 1000
    return None


def count(value):
    return value if isinstance(value, int) and 0 <= value < 2**53 and not isinstance(value, bool) else None


def text(value):
    return value if isinstance(value, str) else ""


def site_of(data):
    return text(data.get("vb_platform") or data.get("category") or
                getattr(data.get("_extr"), "category", "")).lower()


def stable_page(record):
    """Reject untrusted frame addresses before any filesystem operation."""
    site, page, post = record.get("site"), record.get("page"), record.get("post")
    if not isinstance(page, str) or not isinstance(post, str):
        return False
    if site == "instagram":
        publication = re.fullmatch(r"https://www\.instagram\.com/(?:p|tv|reel)/([a-zA-Z0-9_-]+)/", page)
        if publication:
            return post == publication[1]
        story = re.fullmatch(r"https://www\.instagram\.com/stories/(?:highlights/[0-9]+|[\w.]+)/([0-9]+)/", page)
        return bool(story and post == "story:" + story[1] and record.get("member") == story[1])
    if site == "facebook":
        routes = {"photo": "photo/?fbid=", "video": "watch/?v=", "reel": "reel/"}
        kind, _, native = post.partition(":")
        return bool(kind in routes and re.fullmatch(r"[0-9]+", native) and
                    page == "https://www.facebook.com/" + routes[kind] + native)
    if site == "vsco":
        asset = re.fullmatch(r"https://vsco\.co/([a-zA-Z0-9_.-]+)/(media|video)/([a-zA-Z0-9_-]+)", page)
        return bool(asset and asset[1] not in (".", "..") and post == f"{asset[2]}:{asset[1].lower()}:{asset[3]}")
    if site == "tiktok":
        asset = re.fullmatch(r"https://www\.tiktok\.com/@[a-zA-Z0-9_.-]+/(?:photo|video)/([0-9]+)", page)
        return bool(asset and post == asset[1])
    return False


def collect(data):
    """Project one member, distinguishing poster, coauthors and tagged users."""
    site = site_of(data)
    native = identifier(data.get("post_id") or data.get("id"))
    member = identifier(data.get("media_id") or data.get("vb_asset")) or native
    author = person(data.get("username"), data.get("owner_id") or data.get("user_id"))
    caption = text(data.get("description") or data.get("caption") or data.get("desc"))
    expected = count(data.get("count"))
    comments = count(data.get("comment_count"))
    file_tags = people(data.get("tagged_users"))
    post_tags = people(data.get("tagged_users_post"))
    if site == "instagram":
        visual = count(data.get("vidbee_visual_count"))
        if visual and expected is not None and visual < expected:
            expected = visual
        address = urlsplit(text(data.get("post_url") or data.get("vb_page_url")))
        if address.netloc.lower() not in ("instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am"):
            return None
        path = address.path
        m = re.fullmatch(r"/(?:[\w.]+/)?(p|reel|tv)/([A-Za-z0-9_-]+)/?", path)
        highlight = re.fullmatch(r"/stories/highlights/(\d+)/(?:\d+/?)?", path)
        story = re.fullmatch(r"/stories/([A-Za-z0-9._]+)/(?:\d+/?)?", path)
        if m:
            post = m[2]
            page = f"https://www.instagram.com/{m[1]}/{post}/"
        elif highlight and member and member.isdecimal():
            post = "story:" + member
            page = f"https://www.instagram.com/stories/highlights/{highlight[1]}/{member}/"
            expected = 1
        elif story and member and member.isdecimal():
            post = "story:" + member
            page = f"https://www.instagram.com/stories/{story[1]}/{member}/"
            expected = 1
        else:
            return None
    elif site == "facebook" and native and native.isdecimal():
        # The photo extractor's username can be a display name.
        author = person(None, data.get("user_id"))
        kind = data.get("type")
        if kind == "reel":
            page, post = f"https://www.facebook.com/reel/{native}", "reel:" + native
        elif kind == "video":
            page, post = f"https://www.facebook.com/watch/?v={native}", "video:" + native
        else:
            page, post = f"https://www.facebook.com/photo/?fbid={native}", "photo:" + native
        expected = 1
    elif site == "vsco" and native:
        author = person(data.get("user"), data.get("user_id"))
        handle = author["handle"]
        if not handle:
            return None
        kind = "video" if data.get("video") else "media"
        post = f"{kind}:{handle.lower()}:{native}"
        page = f"https://vsco.co/{handle}/{kind}/{native}"
        expected = 1
    elif site == "tiktok" and native and native.isdecimal():
        raw = data.get("author")
        user = raw if isinstance(raw, dict) else {}
        author = person(user.get("uniqueId") or data.get("vb_owner") or raw, user.get("id"))
        handle = author["handle"]
        if not handle:
            return None
        kind = "photo" if data.get("vb_kind") == "image" or data.get("imagePost") else "video"
        page = f"https://www.tiktok.com/@{handle}/{kind}/{native}"
        post = native
        # TextExtra can include @mentions. They are not structured people tags.
        stats = data.get("stats")
        if isinstance(stats, dict):
            comments = count(stats.get("commentCount"))
        member = identifier(data.get("num") or data.get("vb_asset")) or native
    else:
        return None
    if not member:
        return None
    hashtags = re.findall(r"(?<!\w)#[\w]+", caption)
    tags = data.get("tags")
    for item in tags if isinstance(tags, (list, tuple)) else ():
        name = item.get("title") if isinstance(item, dict) else item
        if isinstance(name, str) and re.fullmatch(r"#?[\w]+", name):
            hashtags.append("#" + name.lstrip("#"))
    return {"site": site, "page": page, "post": post, "member": member,
            "nativePost": native, "ordinal": count(data.get("num")),
            "expected": expected, "author": author,
            "caption": caption, "hashtags": list(dict.fromkeys(hashtags)),
            "coauthors": people(data.get("coauthors")),
            "fileTags": file_tags, "postTags": post_tags, "commentCount": comments,
            "publishedAt": timestamp(data.get("post_date") or data.get("date") or data.get("createTime"))}


def report(data, path, metadata):
    """Emit a private bounded frame. Never send an entire extractor dict."""
    record = json.dumps({"path": os.path.abspath(path), "metadata": metadata},
                        ensure_ascii=True, separators=(",", ":"))
    if len(record) <= 65536:
        print(PREFIX + record, flush=True)


def capture(data):
    """Private collection hook. The controller verifies each saved member."""
    try:
        metadata = collect(data)
        if metadata and data.get("_path") is not None:
            report(data, str(data["_path"]), metadata)
            return
    except (KeyError, TypeError, ValueError, OSError):
        pass
    print(PREFIX + '{"error":"unresolved"}', flush=True)
