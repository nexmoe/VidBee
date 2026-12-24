"""Offline tests with gallery-dl installed. All API data here is synthetic."""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "resources/gallery-dl-extractors"))
import requests
from gallery_dl import config, exception
from gallery_dl.extractor.common import Message
from vk_web import VidBeeVkExtractor

OID = 98765432101


def extractor(path="fixture_vk"):
    return VidBeeVkExtractor.from_url("https://vk.com/" + path)


def reply(payload):
    response = Mock(status_code=200)
    response.json.return_value = payload
    return response


class VkTests(unittest.TestCase):
    def test_single_original_on_later_page(self):
        source = extractor(f"photo-{OID}_42")
        photo = {"id": 42, "owner_id": -OID, "date": 123,
                 "orig_photo": {"url": "https://cdn.invalid/fixture.jpg?signature=fixture"}}
        source._api = Mock(side_effect=[
            {"groups": [{"id": OID, "screen_name": "Fixture_VK"}]},
            {"count": 1, "items": []}, None,  # not in the wall or profile albums
            {"count": 600, "items": [{**photo, "id": 41}]},
            {"count": 600, "items": [photo]}])
        directory, (kind, url, data) = source.items()
        self.assertEqual(directory[1], "")
        self.assertEqual(kind, Message.Url)
        self.assertEqual(url, photo["orig_photo"]["url"])
        self.assertEqual(data["post_url"], f"https://vk.com/photo-{OID}_42")
        self.assertEqual(data["user"], "fixture_vk")
        self.assertEqual(data["upload_ms"], 123000)
        source._api.assert_called_with("photos.getAll", (), owner_id=-OID, offset=200, count=200)

    def test_single_photo_is_read_by_id_without_a_listing(self):
        source = extractor(f"photo{OID}_42")
        source._api = Mock(side_effect=[
            [{"id": OID}],
            {"count": 1, "items": [{"id": 42, "owner_id": OID,
                                    "orig_photo": {"url": "https://cdn.invalid/a.png"}}]}])
        _, (_, url, _) = source.items()
        self.assertEqual(url, "https://cdn.invalid/a.png")
        source._api.assert_called_with("photos.get", (15, 100, 200), owner_id=OID,
                                       album_id="wall", photo_ids="42")

    def test_community_wall_photos_are_added_once(self):
        source = extractor(f"photos/club{OID}")
        def photo(number):
            return {"id": number, "owner_id": -OID,
                    "orig_photo": {"url": f"https://cdn.invalid/{number}.jpg"}}
        source._api = Mock(side_effect=[
            {"groups": [{"id": OID}]},
            {"count": 1, "items": [photo(1)]},
            {"count": 2, "items": [photo(1), photo(2)]}])
        messages = list(source.items())
        self.assertEqual([url for _, url, _ in messages[1:]],
                         ["https://cdn.invalid/1.jpg", "https://cdn.invalid/2.jpg"])
        source._api.assert_called_with("photos.get", (15, 100, 200), owner_id=-OID,
                                       count=1000, offset=0, album_id="wall", rev=1)
        source._api = Mock(side_effect=[{"groups": [{"id": OID}]},
                                        {"count": 1, "items": [photo(1)]}, None])
        self.assertEqual(len(list(source.items())), 2)

    def test_only_exhausted_429s_are_rate_limits(self):
        # Runs gallery-dl's own request(), which swallows the final status.
        for status, expected in [(429, "RateLimited:"), (503, "HTTP 900")]:
            source = extractor()
            source.initialize()
            source._retries, source._interval_request = 0, None
            source.log = Mock()
            response = requests.Response()
            response.status_code, response.reason = status, "Fixture"
            response.url = "https://api.invalid/429"
            source.session.request = Mock(return_value=response)
            with self.assertRaisesRegex(exception.AbortExtraction, expected):
                list(source.items())
            self.assertIn(expected, source.log.error.call_args.args[0])

    def test_null_response_is_not_a_complete_listing(self):
        owner = {"response": [{"id": OID}]}
        community = {"response": {"groups": [{"id": OID}]}}
        null = {"response": None}
        partial = {"response": {"count": 401, "items": []}}
        empty = {"response": {"count": 0, "items": []}}
        for path, replies in [(f"video/@id{OID}", [owner, null]),
                              (f"photos/id{OID}", [owner, partial, null]),
                              (f"clips/id{OID}", [owner, null]),
                              (f"photos/club{OID}", [community, empty, null]),
                              ("fixture_vk", [null]),
                              (f"id{OID}", [null]),
                              (f"club{OID}", [null])]:
            source = extractor(path)
            source._token = "fixture"
            source.request = Mock(side_effect=list(map(reply, replies)))
            with self.assertRaisesRegex(exception.AbortExtraction, "empty response"):
                list(source.items())

    def test_wall_refused_midway_is_not_a_complete_listing(self):
        source = extractor(f"photos/club{OID}")
        source._token = "fixture"
        source.request = Mock(side_effect=[
            reply({"response": {"groups": [{"id": OID}]}}),
            reply({"response": {"count": 0, "items": []}}),
            reply({"response": {"count": 1001, "items": []}}),
            reply({"error": {"error_code": 15}})])
        with self.assertRaisesRegex(exception.AbortExtraction, "AuthRequired"):
            list(source.items())

    def test_old_photos_fall_back_to_the_largest_copy(self):
        def size(kind, width=0, height=0):
            return {"type": kind, "width": width, "height": height,
                    "url": f"https://cdn.invalid/{kind}.jpg"}
        source = extractor(f"photos/id{OID}")
        items = [{"id": 1, "owner_id": OID, "sizes": [size("x", 604, 400), size("s", 75, 50)]},
                 {"id": 2, "owner_id": OID, "sizes": [size("m"), size("y"), size("x")]},
                 {"id": 3, "owner_id": OID, "sizes": []}]
        source._api = Mock(side_effect=[[{"id": OID}], {"count": 3, "items": items}])
        messages = list(source.items())
        self.assertEqual([url for _, url, _ in messages[1:]],
                         ["https://cdn.invalid/x.jpg", "https://cdn.invalid/y.jpg"])

    def test_user_cookies_are_never_loaded(self):
        config.set((), "cookies", {"remixsid": "fixture"})
        self.addCleanup(config.clear)
        source = extractor()
        source.initialize()
        self.assertEqual(list(source.cookies), [])

    def test_pattern_takes_only_the_forms_vidbee_passes(self):
        for path in ("fixture_vk", "photos/club1", "clips/id1", "video/@fixture.vk", "photo-1_2",
                     "wall4you", "video24fixture", "photos/tag7x"):
            self.assertIsNotNone(extractor(path), path)
        for path in ("albums-1", "photos-1", "videos-1", "clips-1", "wall-1_2", "feed",
                     "topic-1_2", "fixture_vk?z=photo-1_2", "fixture_vk?w=wall-1_2", "a-b"):
            self.assertIsNone(extractor(path), path)

    def test_tolerated_errors_return_nothing(self):
        source = extractor()
        source._token = "fixture"
        source.request = Mock(return_value=reply({"error": {"error_code": 15}}))
        self.assertIsNone(source._api("photos.get", (15,)))

    def test_empty_and_short_video_pages_still_advance_by_requested_slots(self):
        source = extractor("video/@fixture_vk")
        own = {"owner_id": OID, "id": 42, "title": "Fixture"}
        source._api = Mock(side_effect=[
            {"object_id": OID, "type": "user"},
            [{"id": OID, "photo_max_orig": "https://cdn.invalid/avatar.jpg"}],
            {"count": 401, "items": []},
            {"count": 401, "items": [{**own, "owner_id": -OID}, {**own, "deleted": 1},
                                     {**own, "content_restricted": 1},
                                     {**own, "restriction": {"can_play": 0}}]},
            {"count": 401, "items": [own]}])
        directory, (kind, url, data) = source.items()
        self.assertEqual(kind, Message.Queue)
        self.assertEqual(url, f"https://vk.com/video{OID}_42")
        self.assertEqual(data["avatar"], "https://cdn.invalid/avatar.jpg")
        self.assertEqual((data["images"], data["videos"]), (0, 1))
        self.assertEqual([c.kwargs["offset"] for c in source._api.call_args_list[2:]], [0, 200, 400])

    def test_clip_cursors_and_community_ownership(self):
        for kind in ("group", "page", "event"):
            source = extractor("clips/fixture_vk")
            source._api = Mock(side_effect=[
                {"type": kind, "object_id": OID}, {"groups": [{"id": OID}]},
                {"next_from": "fixture+cursor", "items": [{"owner_id": OID, "id": 42}]},
                {"items": [{"owner_id": -OID, "id": 43}]}])
            _, (_, url, data) = source.items()
            self.assertEqual(url, f"https://vk.com/clip-{OID}_43")
            self.assertEqual(data["user"], f"club{OID}")
            source._api.assert_called_with("shortVideo.getOwnerVideos", (), owner_id=-OID,
                                           count=100, start_from="fixture+cursor")

    def test_profiles_checked_before_empty_categories(self):
        for profiles, reason in [([], "not found"), ([{"id": OID, "is_closed": True,
                                                      "can_access_closed": False}], "AuthRequired"),
                                 ([{"id": OID, "deactivated": "deleted"}], "deactivated")]:
            source = extractor(f"clips/id{OID}")
            source._api = Mock(return_value=profiles)
            with self.assertRaisesRegex(exception.AbortExtraction, reason):
                list(source.items())
            source._api.assert_called_once()
        source = extractor(f"club{OID}")
        source._api = Mock(return_value={"groups": [{"id": OID, "is_closed": 2}]})
        with self.assertRaisesRegex(exception.AbortExtraction, "AuthRequired"):
            list(source.items())

    def test_limits_are_explicit(self):
        source = extractor()
        source._api = Mock(return_value={"items": [], "next_from": "same"})
        with self.assertRaisesRegex(exception.AbortExtraction, "repeated"):
            list(source._listing(OID, "clips"))
        source._api.return_value = {"items": [], "count": 201}
        with patch("vk_web.MAX_PAGES", 1), self.assertRaisesRegex(exception.AbortExtraction, "incomplete"):
            list(source._listing(OID, "photos"))

    def test_refresh_once_and_never_echo_api_errors(self):
        source = extractor()
        page = Mock(status_code=200, text='webToken: {"access_token":"fixture"}')
        invalid = reply({"error": {"error_code": 1116, "error_msg": "fixture"}})
        source.request = Mock(side_effect=[page, invalid, page, reply({"response": []})])
        self.assertEqual(source._api("users.get"), [])
        self.assertEqual(source.request.call_count, 4)
        source.request = Mock(side_effect=[invalid, page, invalid])
        with self.assertRaisesRegex(exception.AbortExtraction, "1116") as error:
            source._api("users.get")
        self.assertNotIn("fixture", str(error.exception))
        self.assertEqual(source.request.call_count, 3)

    def test_errors_survive_json_mode(self):
        for code, reason in [(6, "RateLimited:"), (9, "RateLimited:"), (29, "RateLimited:"),
                             (14, "captcha"), (15, "AuthRequired:"), (30, "AuthRequired:")]:
            source = extractor()
            source._token = "fixture"
            source.request = Mock(return_value=reply({"error": {"error_code": code}}))
            source.log = Mock()
            with self.assertRaisesRegex(exception.AbortExtraction, reason):
                list(source.items())
            self.assertIn(reason, source.log.error.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
