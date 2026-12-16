"""Offline tests for the optional Instagram comment reader."""

import importlib.util
import io
import json
import os
import sqlite3
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch


MODULE = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/instagram_comments.py"
SPEC = importlib.util.spec_from_file_location("instagram_comments", MODULE)
reader = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(reader)

BROWSER = "chromium+basictext:/synthetic/dedicated-profile"
COOKIES = {"sessionid": "fixture-session", "csrftoken": "fixture-csrf", "ds_user_id": "7"}
FAILURES = (
    "AbortDownloadException", "ConnectionException", "BadResponseException", "LoginException",
    "LoginRequiredException", "TooManyRequestsException", "IPhoneSupportDisabledException",
    "QueryReturnedNotFoundException", "PostChangedException",
)


def cookie(name, value, domain=".instagram.com", path="/", expired=False):
    return SimpleNamespace(name=name, value=value, domain=domain, path=path, is_expired=lambda: expired)


def session_cookies():
    return [cookie(name, value) for name, value in COOKIES.items()]


def comment(comment_id, *, body="test", owner=None, date=None, replies=()):
    return SimpleNamespace(id=comment_id, text=body, owner=owner, created_at_utc=date, answers=replies)


def post(*comments, total=None):
    return SimpleNamespace(
        comments=len(comments) if total is None else total,
        get_comments=lambda: iter(comments),
    )


def summary(shortcode, status, reason=None, count=0):
    return {"type": "comments", "post": shortcode, "status": status, "reason": reason, "count": count}


class ReaderTest(unittest.TestCase):
    def setUp(self):
        self.loader = Mock(context=SimpleNamespace())
        self.load_cookies = Mock(return_value=session_cookies())
        self.api = SimpleNamespace(
            **{name: type(name, (Exception,), {}) for name in FAILURES},
            Post=SimpleNamespace(from_shortcode=Mock(return_value=post())),
            get_json_structure=lambda owner: {"node": owner},
            Instaloader=Mock(return_value=self.loader),
            RateController=MockRateController,
        )
        gallery = SimpleNamespace(__spec__=object())
        packages = patch.dict(sys.modules, instaloader=self.api, gallery_dl=gallery)
        packages.start()
        self.addCleanup(packages.stop)
        profile = patch.object(Path, "is_file", lambda path: path.parent.name == "dedicated-profile")
        profile.start()
        self.addCleanup(profile.stop)
        adapter = patch.object(
            reader, "_load_browser_session", lambda args: reader._session_data(self.load_cookies(args))
        )
        adapter.start()
        self.addCleanup(adapter.stop)
        self.events = []

    def read(self, shortcodes=None, browser=BROWSER):
        return reader.read_comments(["Spec_1"] if shortcodes is None else shortcodes, browser, self.events.append)

    def test_cookie_adapter_and_single_loader(self):
        self.load_cookies.return_value += [
            cookie("sessionid", "other site", domain=".notinstagram.com"),
            cookie("sessionid", "other path", path="/accounts"),
            cookie("sessionid", "expired", expired=True),
            cookie("unneeded", "sensitive"),
        ]
        self.assertIsNone(self.read(["Post_1", "Reel-1", "Post_1"]))
        self.load_cookies.assert_called_once_with(
            ["chromium", "/synthetic/dedicated-profile", "basictext", None, ".instagram.com"]
        )
        self.api.Instaloader.assert_called_once()
        options = self.api.Instaloader.call_args.kwargs
        self.assertEqual(options["max_connection_attempts"], 1)
        self.assertEqual(options["fatal_status_codes"], [400, 401, 403, 429])
        self.assertFalse(options["iphone_support"])
        self.loader.load_session.assert_called_once_with("7", COOKIES)
        self.assertEqual(self.loader.method_calls, [
            unittest.mock.call.load_session("7", COOKIES), unittest.mock.call.close(),
        ])
        self.assertEqual(self.events, [summary("Post_1", "observed"), summary("Reel-1", "observed")])

    def test_firefox_profile_does_not_use_multiple_containers(self):
        self.assertIsNone(self.read(browser="firefox:/synthetic/dedicated-profile"))
        self.load_cookies.assert_called_once_with(
            ["firefox", "/synthetic/dedicated-profile", None, None, ".instagram.com"]
        )

    def test_reply_relationship_original_text_and_deduplication(self):
        body = "Original @handle\n  #one ✨ "
        reply = comment("22", owner={"username": "valid.handle", "pk": "9", "email": "private"})
        parent = comment(
            11, body=body, date=datetime(2021, 1, 1, 0, 0, 0, 321000),
            owner={"id": 8, "username": "unsafe\nvalue", "token": "private"}, replies=[reply, reply],
        )
        self.api.Post.from_shortcode.return_value = post(parent, parent, total=2)
        self.assertIsNone(self.read())
        self.assertEqual(self.events, [
            {"type": "comment", "post": "Spec_1", "id": "11", "text": body,
             "author": {"handle": None, "native": "8"}, "parent": None, "publishedAt": 1609459200321},
            {"type": "comment", "post": "Spec_1", "id": "22", "text": "test",
             "author": {"handle": "valid.handle", "native": "9"}, "parent": "11", "publishedAt": None},
            summary("Spec_1", "observed", count=2),
        ])
        self.assertEqual(reader._unix_milliseconds(
            datetime(2021, 1, 1, 6, tzinfo=timezone(timedelta(hours=6)))
        ), 1609459200000)

    def test_reported_count_and_invalid_comment_are_incomplete(self):
        self.api.Post.from_shortcode.return_value = post(comment(1), comment("invalid"), total=6)
        self.assertIsNone(self.read())
        self.assertEqual(self.events[-1], summary("Spec_1", "partial", "comment_data_incomplete", 1))

    def test_limit_is_on_scanned_records_even_with_duplicates(self):
        def unbounded():
            while True:
                yield comment(1)

        self.api.Post.from_shortcode.return_value = SimpleNamespace(comments=20, get_comments=unbounded)
        with patch.object(reader, "_MAX_RECORDS_PER_POST", 3):
            self.assertEqual(self.read(["First", "Second"]), "record_limit")
        self.assertEqual(self.events[1:], [
            summary("First", "partial", "record_limit", 1), summary("Second", "unavailable", "record_limit")
        ])
        self.api.Post.from_shortcode.assert_called_once_with(self.loader.context, "First")

    def test_request_budget_preserves_upstream_pacing(self):
        budget = reader._rate_controller(self.api)(self.loader.context)
        budget.remaining = 1
        budget.wait_before_query("first")
        with self.assertRaisesRegex(reader._StopBatch, "^request_limit$"):
            budget.wait_before_query("second")
        self.assertEqual(budget.queries, ["first"])

    def test_challenge_mid_reply_retains_previous_comments_and_blocks_batch(self):
        def replies():
            yield comment(2)
            raise self.api.AbortDownloadException("challenge_required raw private payload")

        self.api.Post.from_shortcode.return_value = post(comment(1, replies=replies()), total=5)
        self.assertEqual(self.read(["First", "Second"]), "restricted")
        self.assertEqual(self.events[-2:], [
            summary("First", "partial", "restricted", 2), summary("Second", "unavailable", "restricted")
        ])
        self.api.Post.from_shortcode.assert_called_once()

    def test_early_failures_block_or_continue_by_reason(self):
        for exception_name, reason, blocks in (
            ("LoginRequiredException", "session_unavailable", True),
            ("TooManyRequestsException", "rate_limited", True),
            ("ConnectionException", "request_failed", True),
            ("QueryReturnedNotFoundException", "post_unavailable", False),
            ("PostChangedException", "post_changed", False),
            ("IPhoneSupportDisabledException", "web_comments_unavailable", False),
        ):
            with self.subTest(exception_name):
                self.events.clear()
                self.api.Post.from_shortcode.side_effect = [getattr(self.api, exception_name)("raw"), post()]
                self.assertEqual(self.read(["First", "Second"]), reason if blocks else None)
                self.assertEqual(self.events, [
                    summary("First", "unavailable", reason),
                    summary("Second", "unavailable", reason) if blocks else summary("Second", "observed"),
                ])

    def test_fails_closed_on_missing_or_conflicting_session(self):
        for values in (
            [],
            [cookie("sessionid", "other", domain="www.instagram.com"), *session_cookies()],
            [cookie("sessionid", "expired", expired=True), *session_cookies()[1:]],
        ):
            with self.subTest(values=values):
                self.events.clear()
                self.load_cookies.return_value = values
                self.assertEqual(self.read(), "session_unavailable")
                self.assertEqual(self.events, [summary("Spec_1", "unavailable", "session_unavailable")])
        self.api.Instaloader.assert_not_called()

    def test_validation_happens_before_dependencies_or_events(self):
        for browser in (
            None, "chromium", "chromium+basictext:Default", "chromium+basictext:/", "firefox:/p::all",
            "chromium+basictext:/p\n", "chromium+basictext:/p/../q", "/path/to/cookies.txt",
            "chromium+basictext:~/profile", "chromium+basictext:/p:firefox:/q", "chrome:/p",
        ):
            with self.subTest(browser=browser), self.assertRaisesRegex(ValueError, "^invalid_browser_spec$"):
                self.read(browser=browser)
        for shortcodes in ("A", ("A",), ["good", "http://instagram.invalid/p/a"], ["@handle"], [None], ["A\n"], ["A"*12]):
            with self.subTest(shortcodes=shortcodes), self.assertRaisesRegex(ValueError, "^invalid_shortcodes$"):
                reader.read_comments(shortcodes, BROWSER, self.events.append)
        with self.assertRaisesRegex(ValueError, "^invalid_callback$"):
            reader.read_comments(["A"], BROWSER, None)
        self.assertIsNone(self.read([]))
        self.load_cookies.assert_not_called()
        self.assertEqual(self.events, [])

    def test_dependency_absence_has_safe_observations(self):
        with patch.dict(sys.modules, instaloader=None, gallery_dl=None):
            self.assertEqual(self.read(["First", "Second"]), "missing_dependency")
        self.assertEqual(self.events, [
            summary("First", "unavailable", "missing_dependency"), summary("Second", "unavailable", "missing_dependency")
        ])

    def test_callback_failure_propagates_and_closes_session(self):
        self.api.Post.from_shortcode.return_value = post(comment(1))
        emit = Mock(side_effect=RuntimeError("controller failure"))
        with self.assertRaisesRegex(RuntimeError, "^controller failure$"):
            reader.read_comments(["First"], BROWSER, emit)
        emit.assert_called_once()
        self.loader.close.assert_called_once()


class MockRateController:
    def __init__(self, context):
        self.queries = []

    def wait_before_query(self, query_type):
        self.queries.append(query_type)


class UpstreamContractTest(unittest.TestCase):
    bootstrap = (
        '"DTSGInitialData",[],{"token":"synthetic-dtsg"} '
        '"LSD",[],{"token":"synthetic-lsd"} "IG_USER_EIMU":"7"'
    )

    def setUp(self):
        try:
            import instaloader
            import requests
            if importlib.util.find_spec("gallery_dl") is None:
                raise ImportError
        except ImportError:
            self.skipTest("Optional packages unavailable")
        self.api = instaloader
        self.requests = requests

    def response(self, url, status, payload, *, location=None):
        result = self.requests.Response()
        result.status_code, result.url = status, url
        result.reason = "synthetic"
        if isinstance(payload, dict):
            result.headers["Content-Type"] = "application/json"
            payload = json.dumps(payload)
        if location:
            result.headers["Location"] = location
        result._content = payload.encode()
        return result

    def test_high_level_web_reader_stops_at_restrictions_without_persistence(self):
        for status, payload, location, reason in (
            (429, {"message": "synthetic raw payload"}, None, "rate_limited"),
            (400, {"message": "checkpoint_required", "extra": "synthetic"}, None, "restricted"),
            (302, "", "https://www.instagram.com/challenge/", "restricted"),
        ):
            urls = []

            def request(session, method, url, **kwargs):
                urls.append(url)
                self.assertEqual(session.cookies.get("sessionid"), COOKIES["sessionid"])
                if len(urls) == 1:
                    return self.response(url, 200, self.bootstrap)
                self.assertEqual(len(urls), 2)
                return self.response(url, status, payload, location=location)

            with (
                self.subTest(status=status),
                TemporaryDirectory() as temp,
                patch.object(reader, "_load_browser_session", return_value=COOKIES),
                patch.object(self.requests.Session, "request", request),
                patch.object(self.api.InstaloaderContext, "do_sleep"),
                patch.object(self.api.Instaloader, "load_session_from_file", side_effect=AssertionError),
                patch.object(self.api.Instaloader, "save_session_to_file", side_effect=AssertionError),
                redirect_stdout(io.StringIO()) as stdout,
                redirect_stderr(io.StringIO()) as stderr,
            ):
                events = []
                marker = Path(temp) / "Cookies"
                marker.touch()
                self.assertEqual(reader.read_comments(
                    ["First", "Second"], f"chromium+basictext:{temp}", events.append
                ), reason)
                self.assertEqual(urls, ["https://www.instagram.com/", "https://www.instagram.com/api/graphql"])
                self.assertEqual(events, [
                    summary("First", "unavailable", reason), summary("Second", "unavailable", reason)
                ])
                self.assertEqual(list(Path(temp).iterdir()), [marker])
                self.assertEqual(marker.read_bytes(), b"")
                self.assertEqual(stdout.getvalue(), "")
                self.assertEqual(stderr.getvalue(), "")

    def test_real_post_and_reply_types_use_only_wire_author_data(self):
        parent = {"id": "4", "created_at": 1, "text": "parent", "owner": {"id": "6", "username": None}}
        child = {"id": "5", "created_at": 2, "text": "reply", "owner": {"id": None, "username": "author"}}
        parent["edge_threaded_comments"] = {"count": 1, "edges": [{"node": child}]}
        responses = iter((
            self.bootstrap,
            {"data": {"xdt_api__v1__media__shortcode__web_info": {"items": [{
                "code": "Selected", "pk": "9", "media_type": 1, "taken_at": 1,
                "user": {"pk": "9"}, "comment_count": 2,
            }]}}},
            {"status": "ok", "data": {"shortcode_media": {
                "edge_media_to_parent_comment": {"edges": [{"node": parent}]}
            }}},
        ))
        urls = []

        def request(session, method, url, **kwargs):
            urls.append(url)
            return self.response(url, 200, next(responses))

        with (
            patch.object(reader, "_selected_profile", return_value=[]),
            patch.object(reader, "_load_browser_session", return_value=COOKIES),
            patch.object(self.requests.Session, "request", request),
            patch.object(self.api.InstaloaderContext, "do_sleep"),
        ):
            events = []
            self.assertIsNone(reader.read_comments(["Selected"], BROWSER, events.append))
        self.assertEqual(urls, [
            "https://www.instagram.com/", "https://www.instagram.com/api/graphql",
            "https://www.instagram.com/graphql/query",
        ])
        self.assertEqual(events, [
            {"type": "comment", "post": "Selected", "id": "4", "text": "parent",
             "author": {"handle": None, "native": "6"}, "parent": None, "publishedAt": 1000},
            {"type": "comment", "post": "Selected", "id": "5", "text": "reply",
             "author": {"handle": "author", "native": None}, "parent": "4", "publishedAt": 2000},
            summary("Selected", "observed", count=2),
        ])

    @unittest.skipUnless(sys.platform == "linux", "Chromium basictext integration is Linux-specific")
    def test_worker_reads_only_the_selected_synthetic_profile(self):
        with TemporaryDirectory() as temp:
            database = Path(temp) / "Cookies"
            with sqlite3.connect(database) as db:
                db.execute("CREATE TABLE meta (key, value)")
                db.execute("INSERT INTO meta VALUES ('version', '24')")
                db.execute(
                    "CREATE TABLE cookies (host_key, name, value, encrypted_value, path, expires_utc, is_secure)"
                )
                db.executemany(
                    "INSERT INTO cookies VALUES ('.instagram.com', ?, ?, X'', '/', 0, 1)",
                    COOKIES.items(),
                )
            db.close()
            initial = database.read_bytes()
            args = reader._selected_profile(reader._browser_args(f"chromium+basictext:{temp}"))
            self.assertEqual(reader._load_browser_session(args), COOKIES)
            self.assertEqual(list(Path(temp).iterdir()), [database])
            self.assertEqual(database.read_bytes(), initial)


class ProfileSelectionTest(unittest.TestCase):
    def test_gallery_only_receives_a_directory_containing_one_expected_database(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            profile = root / "Default"
            network = profile / "Network"
            network.mkdir(parents=True)
            (network / "Cookies").touch()
            with self.assertRaisesRegex(reader._StopBatch, "^session_unavailable$"):
                reader._selected_profile(reader._browser_args(f"chromium+basictext:{root}"))
            args = reader._browser_args(f"chromium+basictext:{profile}")
            self.assertEqual(reader._selected_profile(args)[1], str(network))
            (profile / "Cookies").touch()
            with self.assertRaisesRegex(reader._StopBatch, "^session_unavailable$"):
                reader._selected_profile(args)

    @unittest.skipUnless(sys.platform != "win32", "The browser worker uses Unix file descriptors")
    def test_worker_rejects_temporary_copy_before_it_can_write(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            gallery = root / "gallery_dl"
            gallery.mkdir()
            (gallery / "__init__.py").touch()
            (gallery / "cookies.py").write_text(
                "import tempfile\n"
                "def load_cookies(args):\n"
                "    tempfile.mkdtemp(dir=args[1])\n"
            )
            (root / "Cookies").touch()
            args = reader._selected_profile(reader._browser_args(f"chromium+basictext:{root}"))
            prior = set(root.iterdir())
            with patch.dict(os.environ, PYTHONPATH=temp):
                with self.assertRaises(subprocess.CalledProcessError):
                    reader._load_browser_session(args)
            self.assertEqual(set(root.iterdir()), prior)


if __name__ == "__main__":
    unittest.main()
