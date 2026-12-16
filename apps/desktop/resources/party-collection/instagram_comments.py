"""Optional, web-only reader for explicitly selected Instagram posts and reels.

Install instaloader==4.16.1 and gallery-dl==1.32.22 in the Python environment
used by the collection controller. Importing this module uses neither package.
"""

import importlib.util
import json
import os
import re
import socket
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path


_SHORTCODE = re.compile(r"[A-Za-z0-9_-]{1,11}")
_HANDLE = re.compile(r"[A-Za-z0-9_.]{1,30}")
_NATIVE_ID = re.compile(r"[1-9][0-9]{0,29}")
_BROWSER = re.compile(r"(brave|chrome|chromium|edge|opera|thorium|vivaldi)\+(basictext)")
_FIREFOX = frozenset(("firefox", "librewolf", "zen", "floorp"))
_SESSION_COOKIES = frozenset(("sessionid", "csrftoken", "ds_user_id", "mid", "ig_did", "rur"))
_REQUIRED_COOKIES = frozenset(("sessionid", "csrftoken", "ds_user_id"))
_MAX_RECORDS_PER_POST = 500
_MAX_REQUESTS = 100
_MAX_SESSION_BYTES = 32768
_FATAL_HTTP = (400, 401, 403, 429)
_CONTINUE_AFTER = frozenset(("post_unavailable", "post_changed", "web_comments_unavailable"))


class _StopBatch(Exception):
    pass


def _browser_args(browser):
    if not isinstance(browser, str):
        raise ValueError("invalid_browser_spec")
    name, _, profile = browser.partition(":")
    chromium = _BROWSER.fullmatch(name)
    if (
        (chromium is None and name not in _FIREFOX)
        or not profile.startswith("/")
        or not profile.strip("/")
        or ":" in profile
        or "\\" in profile
        or any(ord(character) < 32 or ord(character) == 127 for character in profile)
        or any(part in (".", "..") for part in profile.split("/"))
    ):
        raise ValueError("invalid_browser_spec")
    if chromium:
        if not sys.platform.startswith("linux"):
            raise ValueError("invalid_browser_spec")
        name, keyring = chromium.groups()
    else:
        keyring = None
    # The gallery-dl cookies option uses browser, profile, keyring, container, domain.
    return [name, profile, keyring, None, ".instagram.com"]


def _native_id(value):
    if type(value) is int and 0 < value < 10**30:
        return str(value)
    if isinstance(value, str) and _NATIVE_ID.fullmatch(value):
        return value
    return None


def _selected_profile(browser_args):
    name, profile, keyring, container, domain = browser_args
    directory = Path(profile)
    if name in _FIREFOX:
        candidates = [directory / "cookies.sqlite"]
    else:
        candidates = [directory / "Cookies", directory / "Network" / "Cookies"]
    selected = [
        candidate for candidate in candidates
        if candidate.is_file() and not candidate.is_symlink()
        and (candidate.parent == directory or not candidate.parent.is_symlink())
    ]
    if len(selected) != 1:
        raise _StopBatch("session_unavailable")
    # Pass the exact containing directory so gallery-dl takes its direct-file
    # path instead of searching for the newest database among profiles.
    return [name, str(selected[0].parent), keyring, container, domain]


def _session_data(cookies):
    selected = {}
    for cookie in cookies:
        if (
            cookie.name not in _SESSION_COOKIES
            or cookie.domain.lstrip(".") not in ("instagram.com", "www.instagram.com")
            or cookie.path != "/"
            or not cookie.value
            or cookie.is_expired()
        ):
            continue
        if selected.setdefault(cookie.name, cookie.value) != cookie.value:
            raise _StopBatch("session_unavailable")
    if not _REQUIRED_COOKIES.issubset(selected) or _native_id(selected["ds_user_id"]) is None:
        raise _StopBatch("session_unavailable")
    return selected


def _reject_cookie_file_writes(event, args):
    if event == "sqlite3.connect" and (
        not isinstance(args[0], str) or not args[0].startswith("file:")
        or not args[0].endswith("?mode=ro&immutable=1")
    ):
        raise PermissionError("browser_session_is_read_only")
    if event == "open" and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC):
        raise PermissionError("browser_session_is_read_only")
    if event in ("tempfile.mkdtemp", "tempfile.mkstemp", "os.mkdir", "shutil.copyfile"):
        raise PermissionError("browser_session_is_read_only")


def _cookie_worker(socket_fd, browser_args):
    # gallery-dl normally opens the selected database read-only, but attempts
    # a temporary copy on failure. Install the write guard in this worker only.
    sys.addaudithook(_reject_cookie_file_writes)
    from gallery_dl import cookies

    data = json.dumps(_session_data(cookies.load_cookies(browser_args))).encode("ascii")
    if len(data) > _MAX_SESSION_BYTES:
        raise _StopBatch("session_unavailable")
    with socket.socket(fileno=socket_fd) as channel:
        channel.sendall(data)


def _load_browser_session(browser_args):
    worker = (
        "import json, runpy, sys; "
        "runpy.run_path(sys.argv[1])['_cookie_worker'](int(sys.argv[2]), json.load(sys.stdin))"
    )
    channel, worker_channel = socket.socketpair()
    with channel, worker_channel:
        fd = worker_channel.fileno()
        subprocess.run(
            [sys.executable, "-B", "-c", worker, str(Path(__file__).resolve()), str(fd)],
            input=json.dumps(browser_args).encode("utf-8"),
            pass_fds=(fd,),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=15,
        )
        worker_channel.close()
        with channel.makefile("rb") as reader:
            return json.loads(reader.read(_MAX_SESSION_BYTES + 1))


def _unix_milliseconds(value):
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    elapsed = value - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return (elapsed.days * 86400 + elapsed.seconds) * 1000 + elapsed.microseconds // 1000


def _comment_record(shortcode, comment, parent, loader_api):
    comment_id = _native_id(getattr(comment, "id", None))
    body = getattr(comment, "text", None)
    if comment_id is None or not isinstance(body, str):
        return None
    try:
        owner = comment.owner
    except (AssertionError, KeyError):
        owner = None
    # Profile.username and .userid may fetch a profile when a field is missing.
    # The documented in-memory serializer uses only the already received node.
    author_node = loader_api.get_json_structure(owner)["node"] if owner is not None else {}
    handle = author_node.get("username")
    return {
        "type": "comment",
        "post": shortcode,
        "id": comment_id,
        "text": body,
        "author": {
            "handle": handle if isinstance(handle, str) and _HANDLE.fullmatch(handle) else None,
            "native": _native_id(author_node.get("id")) or _native_id(author_node.get("pk")),
        },
        "parent": parent,
        "publishedAt": _unix_milliseconds(getattr(comment, "created_at_utc", None)),
    }


def _with_parents(post):
    for comment in post.get_comments():
        yield comment, None
        parent = _native_id(getattr(comment, "id", None))
        if parent is not None:
            for reply in comment.answers:
                yield reply, parent


def _failure(error, api):
    if isinstance(error, _StopBatch):
        return error.args[0]
    if isinstance(error, api.IPhoneSupportDisabledException):
        return "web_comments_unavailable"
    if isinstance(error, api.PostChangedException):
        return "post_changed"
    if isinstance(error, api.QueryReturnedNotFoundException):
        return "post_unavailable"
    if isinstance(error, (api.LoginRequiredException, api.LoginException)):
        return "session_unavailable"
    if isinstance(error, api.TooManyRequestsException):
        return "rate_limited"
    # Instaloader sometimes wraps HTTP failures in a generic, payload-bearing
    # exception. Only fixed reason codes may leave this adapter.
    if isinstance(error, (api.AbortDownloadException, api.ConnectionException, api.BadResponseException)):
        message = str(error).lower()
        if any(marker in message for marker in ("challenge_required", "checkpoint_required", "feedback_required")):
            return "restricted"
        if re.search(r"\b429\b", message):
            return "rate_limited"
        if re.search(r"\b401\b", message) or "login_required" in message:
            return "session_unavailable"
        if isinstance(error, api.AbortDownloadException) or re.search(r"\b403\b", message):
            return "restricted"
    return "request_failed"


def _summary(shortcode, emit, status, reason, count):
    emit({"type": "comments", "post": shortcode, "status": status, "reason": reason, "count": count})


def _read_records(shortcode, loader, api):
    post = api.Post.from_shortcode(loader.context, shortcode)
    expected_count = post.comments
    for comment, parent in _with_parents(post):
        yield _comment_record(shortcode, comment, parent, api), parent
    return expected_count


def _read_post(shortcode, loader, api, emit):
    ids = set()
    malformed = False
    scanned = 0
    reason = None
    expected_count = None
    iterator = _read_records(shortcode, loader, api)
    try:
        while True:
            try:
                record, parent = next(iterator)
            except StopIteration as exhausted:
                expected_count = exhausted.value
                break
            except Exception as error:
                reason = _failure(error, api)
                break
            scanned += 1
            if record is None or (parent is not None and parent not in ids):
                malformed = True
            elif record["id"] not in ids:
                ids.add(record["id"])
                # Keep controller callback errors outside dependency error handling.
                emit(record)
            if scanned >= _MAX_RECORDS_PER_POST:
                reason = "record_limit"
                break
    finally:
        iterator.close()
    if reason is not None:
        _summary(shortcode, emit, "partial" if ids else "unavailable", reason, len(ids))
        return None if reason in _CONTINUE_AFTER else reason
    if malformed or (type(expected_count) is int and expected_count != len(ids)):
        _summary(shortcode, emit, "partial", "comment_data_incomplete", len(ids))
    else:
        _summary(shortcode, emit, "observed", None, len(ids))
    return None


def _quiet_error(_message, repeat_at_end=True):
    # Instaloader error() writes to stderr even in quiet mode.
    pass


def _stop_redirect(*messages, **_options):
    if messages and isinstance(messages[0], str) and messages[0].startswith("\nHTTP redirect from "):
        raise _StopBatch("restricted")


def _rate_controller(api):
    class RequestBudget(api.RateController):
        def __init__(self, context):
            super().__init__(context)
            self.remaining = _MAX_REQUESTS

        def wait_before_query(self, query_type):
            if self.remaining == 0:
                raise _StopBatch("request_limit")
            self.remaining -= 1
            return super().wait_before_query(query_type)

    return RequestBudget


def read_comments(shortcodes, browser, emit):
    """Emit selected Instagram comments and one observation per distinct post.

    Pass a list of shortcode strings, an explicit gallery-dl browser spec with
    an absolute path to a dedicated profile directory, and a callable. For example
    chromium+basictext:/path/to/dedicated-profile. Chromium-family specs require
    Linux and +basictext. Firefox-family specs use the profile's default container.
    Inputs are validated before any I/O.
    Raises ValueError with a fixed reason for invalid inputs. Returns a fixed
    batch stop reason string, or None if no batch-wide stop was needed. Observed
    means the reader saw its iterator end and never asserts complete coverage.
    The API emits only the reply level exposed by Instaloader.
    """
    if not isinstance(shortcodes, list) or any(
        not isinstance(code, str) or not _SHORTCODE.fullmatch(code) for code in shortcodes
    ):
        raise ValueError("invalid_shortcodes")
    if not callable(emit):
        raise ValueError("invalid_callback")
    browser_args = _browser_args(browser)
    posts = list(dict.fromkeys(shortcodes))
    if not posts:
        return None

    try:
        import instaloader as api
        if importlib.util.find_spec("gallery_dl") is None:
            raise ImportError
    except ImportError:
        for post in posts:
            _summary(post, emit, "unavailable", "missing_dependency", 0)
        return "missing_dependency"

    loader = None
    blocked = None
    try:
        try:
            session = _load_browser_session(_selected_profile(browser_args))
            loader = api.Instaloader(
                quiet=True,
                max_connection_attempts=1,
                request_timeout=20,
                fatal_status_codes=list(_FATAL_HTTP),
                iphone_support=False,
                rate_controller=_rate_controller(api),
            )
            loader.context.error = _quiet_error
            loader.context.log = _stop_redirect
            # A nonempty local label activates Instaloader's authenticated path.
            # Using the existing account ID avoids test_login's profile query.
            loader.load_session(session["ds_user_id"], session)
        except Exception:
            blocked = "session_unavailable"
        for post in posts:
            if blocked is not None:
                _summary(post, emit, "unavailable", blocked, 0)
            else:
                blocked = _read_post(post, loader, api, emit)
        return blocked
    finally:
        if loader is not None:
            loader.close()
