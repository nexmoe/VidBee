"""Offline checks of Parties metadata projection, embedding and final identity."""

import atexit
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

try:
    from PIL import Image
except ImportError:
    Image = None


RESOURCES = Path(__file__).resolve().parents[3] / "apps/desktop/resources"
SPEC = importlib.util.spec_from_file_location(
    "party_collection_worker", RESOURCES / "party-collection/collect.py"
)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)
writer = worker.writer
party = worker.metadata

EXIFTOOL = shutil.which("exiftool") or shutil.which("/usr/bin/vendor_perl/exiftool")
FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")
PAGE = "https://www.instagram.com/p/Fixture_1/"
SIGNED_MEDIA = "https://cdn.example.invalid/asset.jpg?signature=fixture-signature"
PRIVATE_FIELDS = {
    "_url": SIGNED_MEDIA,
    "_fallback": ["https://cdn.example.invalid/asset.backup?token=fixture-fallback"],
    "_http_headers": {"Authorization": "Bearer fixture-auth", "Cookie": "session=fixture-cookie"},
    "cookies": {"sessionid": "fixture-session"},
}
PRIVATE_MARKERS = ("cdn.example.invalid", "fixture-signature", "fixture-fallback",
                   "fixture-auth", "fixture-cookie", "fixture-session")


def instagram(**extra):
    return {
        **PRIVATE_FIELDS,
        "category": "instagram",
        "post_url": PAGE + "?igsh=fixture-share#fragment",
        "post_id": 800,
        "media_id": 803,
        "username": "fixture.publisher",
        "owner_id": 801,
        **extra,
    }


def call_json(executable, *args, cwd):
    return json.loads(subprocess.check_output(
        [executable, *args], cwd=cwd, stdin=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=30
    ))


def frame_from(output):
    lines = output.getvalue().splitlines()
    if len(lines) != 1 or not lines[0].startswith(party.PREFIX):
        raise AssertionError("Expected one private Parties frame")
    return json.loads(lines[0][len(party.PREFIX):])


class ProjectionTest(unittest.TestCase):
    def test_visual_count_only_narrows_an_instagram_gallery_when_valid(self):
        for count, expected in ((2, 2), (True, 3), (4, 3), (0, 3), (None, 3)):
            with self.subTest(count=count):
                raw = instagram(count=3, vidbee_visual_count=count)
                self.assertEqual(party.collect(raw)["expected"], expected)
                self.assertEqual(raw["count"], 3)

    def test_optional_tag_fields_do_not_discard_publication(self):
        post = party.collect(instagram(tagged_users=27, tagged_users_post=True, tags=13,
                                       coauthors="omitted", description="A #fixture"))
        self.assertEqual(post["hashtags"], ["#fixture"])
        for key in ("postTags", "fileTags", "coauthors"):
            self.assertEqual(post[key], [])

    def test_instagram_carousel_tags_and_attribution_in_private_frame(self):
        caption = "Original @text_mention\n  #café #café #FromCaption "
        tagged = {"username": "fixture.filetag", "id": 806, "_url": SIGNED_MEDIA}
        first = instagram(
            _path="first.jpg", num=1, count=2, comment_count=4, description=caption,
            date=datetime(2024, 1, 2),
            tags=["FromCaption", {"title": "NativeTag"}, {"title": SIGNED_MEDIA}],
            coauthors=[{"username": "fixture.collab", "pk": 805}],
            tagged_users=[tagged, tagged, {"username": "invalid handle", "id": False}],
            tagged_users_post=[{"username": "fixture.posttag", "id": 807}, tagged],
        )
        second = dict(first, _path="second.jpg", media_id=804, num=2, tagged_users=[])
        outputs = []
        for record in (first, second):
            with redirect_stdout(StringIO()) as output:
                party.capture(record)
            for marker in (*PRIVATE_MARKERS, "fixture-share", "_http_headers", "Authorization"):
                self.assertNotIn(marker, output.getvalue())
            frame = frame_from(output)
            self.assertEqual(frame["path"], os.path.abspath(record["_path"]))
            outputs.append(frame["metadata"])

        self.assertEqual(outputs[0], {
            "site": "instagram", "page": PAGE, "post": "Fixture_1", "member": "803",
            "nativePost": "800", "ordinal": 1, "expected": 2,
            "author": {"handle": "fixture.publisher", "native": "801"},
            "caption": caption, "hashtags": ["#café", "#FromCaption", "#NativeTag"],
            "coauthors": [{"handle": "fixture.collab", "native": "805"}],
            "fileTags": [{"handle": "fixture.filetag", "native": "806"}],
            "postTags": [
                {"handle": "fixture.posttag", "native": "807"},
                {"handle": "fixture.filetag", "native": "806"},
            ],
            "commentCount": 4, "publishedAt": 1704153600000,
        })
        self.assertEqual(outputs[1], dict(outputs[0], member="804", ordinal=2, fileTags=[]))

    def test_instagram_reel_highlight_and_story_canonical_pages(self):
        for path, page, post, expected in (
            ("/fixture.publisher/reel/Reel_9", "/reel/Reel_9/", "Reel_9", 3),
            ("/stories/highlights/43/99/", "/stories/highlights/43/803/", "story:803", 1),
            ("/stories/fixture.publisher/99/", "/stories/fixture.publisher/803/", "story:803", 1),
        ):
            with self.subTest(path=path):
                item = party.collect(instagram(
                    post_url=f"https://www.instagram.com{path}?token=fixture-link", count=3
                ))
                self.assertEqual((item["page"], item["post"], item["member"], item["expected"]),
                                 ("https://www.instagram.com" + page, post, "803", expected))

    def test_tiktok_native_video_and_photo_with_distinct_slide_ids(self):
        raw = {
            **PRIVATE_FIELDS, "category": "tiktok", "id": 901,
            "author": {"uniqueId": "fixture.tt", "id": "902", "avatarLarger": SIGNED_MEDIA},
            "desc": "Watch @fixture.mention #one", "createTime": 1700000000,
            "stats": {"commentCount": 12}, "tags": [{"title": "two"}],
            "textExtra": [{"userId": "903", "userUniqueId": "fixture.mention"}],
        }
        for extra, kind, member in (
            ({}, "video", "901"),
            ({"imagePost": {"images": [{"imageURL": SIGNED_MEDIA}]}, "num": 2}, "photo", "2"),
            ({"vb_platform": "TikTok", "vb_kind": "image", "vb_asset": "3"}, "photo", "3"),
        ):
            with self.subTest(kind=kind, member=member):
                item = party.collect({**raw, **extra})
                self.assertEqual(item["page"], f"https://www.tiktok.com/@fixture.tt/{kind}/901")
                self.assertEqual((item["nativePost"], item["post"], item["member"]), ("901", "901", member))
                self.assertEqual(item["author"], {"handle": "fixture.tt", "native": "902"})
                self.assertEqual(item["caption"], raw["desc"])
                self.assertEqual(item["hashtags"], ["#one", "#two"])
                self.assertEqual((item["fileTags"], item["postTags"]), ([], []))
                self.assertEqual((item["commentCount"], item["publishedAt"]), (12, 1700000000000))
                for marker in PRIVATE_MARKERS:
                    self.assertNotIn(marker, json.dumps(item))

    def test_facebook_native_photo_reel_and_video(self):
        for kind, tail in (("photo", "photo/?fbid=701"), ("reel", "reel/701"), ("video", "watch/?v=701")):
            with self.subTest(kind=kind):
                item = party.collect({
                    **PRIVATE_FIELDS, "category": "facebook", "type": kind, "id": "701",
                    "username": "Display Name", "user_id": 702, "description": "A #fixture",
                })
                self.assertEqual(item["page"], "https://www.facebook.com/" + tail)
                self.assertEqual((item["post"], item["member"], item["expected"]), (f"{kind}:701", "701", 1))
                self.assertEqual(item["author"], {"handle": None, "native": "702"})
                self.assertEqual(item["hashtags"], ["#fixture"])

    def test_vsco_native_still_and_video(self):
        for video, kind in ((False, "media"), (True, "video")):
            with self.subTest(video=video):
                item = party.collect({
                    **PRIVATE_FIELDS, "category": "vsco", "id": "fixtureAsset",
                    "user": "FixtureVsco", "user_id": "601", "video": video, "description": "A #fixture",
                })
                self.assertEqual(item["page"], f"https://vsco.co/FixtureVsco/{kind}/fixtureAsset")
                self.assertEqual(item["post"], f"{kind}:fixturevsco:fixtureAsset")
                self.assertEqual((item["member"], item["expected"]), ("fixtureAsset", 1))
                self.assertEqual(item["author"], {"handle": "FixtureVsco", "native": "601"})

    def test_invalid_capture_reports_only_unresolved(self):
        for data in (
            instagram(post_url=SIGNED_MEDIA, _path="asset.jpg"),
            instagram(post_url="https://[broken", _path="asset.jpg"),
            instagram(post_id=None, media_id=None, _path="asset.jpg"),
            instagram(),
        ):
            with self.subTest(data=data), redirect_stdout(StringIO()) as output:
                party.capture(data)
                self.assertEqual(frame_from(output), {"error": "unresolved"})


class SelectionTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.job = {"site": "instagram", "handle": "fixture", "destination": str(self.root),
                    "listing": "followers"}
        self.events = []

    def listing(self, code):
        with patch.object(worker, "gallery_args", return_value=[sys.executable, "-I", "-B", "-c", code]):
            return worker.run(self.job, self.events.append)

    def test_list_records_keep_only_the_selected_direction_and_stop_at_a_restriction(self):
        rows = [None, [], [6, "", {"username": "fixture_one", "id": "1"}],
                [6, "", {"username": "fixture_one", "id": "1"}],
                [-1, "request failed", "429 Too Many Requests"],
                [6, "", {"username": "fixture_two", "id": "2"}]]
        summary = self.listing(f"print({json.dumps(rows)!r})")
        self.assertEqual(self.events, [{"type": "follow", "account": {"handle": "fixture_one", "native": "1"}}])
        self.assertEqual(summary, {"type": "end", "status": "partial", "reason": "rate", "count": 1})

    def test_stop_an_active_reader_at_the_first_restriction(self):
        summary = self.listing(
            "import sys,time; print('challenge_required',file=sys.stderr,flush=True);"
            "time.sleep(1);open('continued','x').close()")
        self.assertFalse((self.root / "continued").exists())
        self.assertEqual(summary, {"type": "end", "status": "unavailable", "reason": "challenge", "count": 0})

    def test_comments_require_a_selected_post_and_an_approved_profile(self):
        for posts, expected in (([], "no_results"), (["Abc123"], "session_unavailable")):
            summary = worker.run(dict(self.job, listing="comments", posts=posts), self.events.append)
            self.assertEqual(summary, {"type": "end", "status": "unavailable", "reason": expected, "count": 0})
        self.assertEqual(self.events, [])

    def test_extended_source_does_not_change_or_block_standard_comment_targets(self):
        extended = "Fixture_A10" + "x" * 28
        def read(posts, _profile, observe):
            self.assertEqual(posts, ["Fixture_B"])
            observe({"type": "comments", "post": "Fixture_B", "status": "observed", "reason": None, "count": 0})
        with patch.object(worker, "module") as load:
            load.return_value.read_comments.side_effect = read
            summary = worker.run(dict(self.job, listing="comments",
                                      posts=[extended, "Fixture_B", extended, "Fixture_B"]), self.events.append)
        self.assertEqual(summary["status"], "partial")
        self.assertEqual([e["post"] for e in self.events], [extended, "Fixture_B"])
        self.assertEqual(self.events[0]["reason"], "web_comments_unavailable")

    def test_unsupported_comment_keys_never_open_a_reader(self):
        with patch.object(worker, "module") as load:
            summary = worker.run(dict(self.job, listing="comments", posts=["ExtendedCode99"]), self.events.append)
            self.assertEqual(summary["status"], "unavailable")
            with self.assertRaisesRegex(ValueError, "invalid selection"):
                worker.run(dict(self.job, listing="comments", posts=["Fixture_B", "invalid/target"]), self.events.append)
            load.assert_not_called()
        self.assertEqual(len(self.events), 1)


class ReadbackTest(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, {
            "EXIFTOOL_HOME": str(self.directory),
            "VIDBEE_EXIFTOOL": EXIFTOOL or str(self.directory / "missing-exiftool"),
        }))
        self.enterContext(patch.object(writer, "_exiftool", None))
        self.enterContext(patch.object(writer, "_exiftool_missing", False))
        self.addCleanup(self.close_writer)

    def close_writer(self):
        tool = writer._exiftool
        if tool is not None:
            atexit.unregister(tool.close)
            tool.close()
            tool.process.wait(timeout=10)
            tool.process.stdout.close()

    def image(self, name):
        if Image is None:
            self.skipTest("Pillow is unavailable")
        path = self.directory / name
        with Image.new("RGB", (16, 16), (21, 63, 127)) as image:
            image.save(path)
        return path

    def video(self, name, fragmented=False):
        if not FFMPEG or not FFPROBE:
            self.skipTest("ffmpeg and ffprobe are required")
        path = self.directory / name
        flags = "+frag_keyframe+empty_moov" if fragmented else "+faststart"
        subprocess.run([
            FFMPEG, "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=32x32:r=5",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
            "-t", "1", "-c:v", "mpeg4", "-c:a", "aac", "-movflags", flags, str(path),
        ], check=True, cwd=self.directory, stdin=subprocess.DEVNULL, timeout=30)
        return path

    def packet_hashes(self, path):
        probe = call_json(
            FFPROBE, "-v", "error", "-show_packets", "-show_streams", "-show_data_hash", "sha256",
            "-show_entries", "packet=stream_index,data_hash:stream=index,codec_type,codec_name",
            "-of", "json", str(path), cwd=self.directory,
        )
        self.assertEqual([stream["codec_type"] for stream in probe["streams"]], ["video", "audio"])
        self.assertEqual({packet["stream_index"] for packet in probe["packets"]}, {0, 1})
        for packet in probe["packets"]:
            self.assertRegex(packet["data_hash"], r"^SHA256:[a-f0-9]{64}$")
        return probe["streams"], {
            index: [packet["data_hash"] for packet in probe["packets"] if packet["stream_index"] == index]
            for index in (0, 1)
        }

    def assert_readback(self, path, page, field=None):
        read = call_json(EXIFTOOL, "-config", "", "-j", "-G1", str(path), cwd=self.directory)[0]
        self.assertEqual(read["XMP-dc:Source"], page)
        self.assertNotIn("XMP-dc:Relation", read)
        if field is not None:
            self.assertEqual(read[field], page)
        self.assert_private(json.dumps(read).encode())
        self.assert_private(path.read_bytes())
        if hasattr(os, "listxattr"):
            for name in os.listxattr(path):
                self.assert_private(os.getxattr(path, name))

    def assert_private(self, content):
        for marker in (*PRIVATE_MARKERS, "fixture-share"):
            self.assertNotIn(marker.encode(), content)

    def verify_final(self, path, post, embedding):
        verified = worker.verify(path, self.directory, post)
        info = path.stat()
        self.assertEqual(verified["type"], "member")
        self.assertEqual(verified["path"], str(path))
        self.assertEqual(verified["metadata"]["page"], post["page"])
        self.assertEqual(verified["metadata"]["embedding"], embedding)
        self.assertEqual(verified["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(verified["bytes"], info.st_size)
        self.assertEqual(verified["stamp"],
                         f"1:{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}")
        self.assert_private(json.dumps(verified).encode())
        return verified

    @unittest.skipUnless(EXIFTOOL, "ExifTool is required")
    def test_still_hook_writes_exif_xmp_and_clean_frame(self):
        for ext in ("jpg", "png"):
            with self.subTest(ext=ext):
                path = self.image("still." + ext)
                original = path.read_bytes()
                with redirect_stdout(StringIO()) as output:
                    writer.tag(instagram(_path=path))
                self.assert_private(output.getvalue().encode())
                frame = frame_from(output)
                self.assertEqual(frame["path"], str(path))
                post = frame["metadata"]
                self.assertEqual(post["page"], PAGE)
                self.assertEqual(post["embedding"], "exif")
                self.assert_readback(path, PAGE, "ExifIFD:UserComment")
                verified = self.verify_final(path, post, "exif")
                self.assertNotEqual(verified["sha256"], hashlib.sha256(original).hexdigest())

    @unittest.skipUnless(EXIFTOOL, "ExifTool is required")
    def test_xmp_only_gif(self):
        path = self.image("still.gif")
        original = hashlib.sha256(path.read_bytes()).hexdigest()
        verified = self.verify_final(path, party.collect(instagram()), "xmp")
        self.assertNotEqual(verified["sha256"], original)
        self.assert_readback(path, PAGE)

    @unittest.skipUnless(EXIFTOOL, "ExifTool is required")
    def test_quicktime_mp4(self):
        path = self.video("video.mp4")
        original = hashlib.sha256(path.read_bytes()).hexdigest()
        verified = self.verify_final(path, party.collect(instagram()), "quicktime")
        self.assertNotEqual(verified["sha256"], original)
        self.assert_readback(path, PAGE, "ItemList:Comment")
        self.assertEqual(writer.verify_source(str(path), PAGE + "wrong"), "failed")

    @unittest.skipUnless(EXIFTOOL, "ExifTool is required")
    def test_fragmented_mp4_remux_keeps_every_audio_and_video_packet(self):
        path = self.video("fragmented.mp4", fragmented=True)
        original = path.read_bytes()
        self.assertIn(b"moof", original)
        packets = self.packet_hashes(path)
        verified = self.verify_final(path, party.collect(instagram()), "quicktime")
        self.assertNotEqual(verified["sha256"], hashlib.sha256(original).hexdigest())
        self.assertNotIn(b"moof", path.read_bytes())
        self.assertEqual(self.packet_hashes(path), packets)
        self.assert_readback(path, PAGE, "ItemList:Comment")
        self.assertEqual(list(self.directory.iterdir()), [path])

    @unittest.skipUnless(EXIFTOOL, "ExifTool is required")
    def test_fragmented_mp4_remux_readback_failure_preserves_original(self):
        path = self.video("fragmented.mp4", fragmented=True)
        original, stamp = path.read_bytes(), worker.stamp(path.stat())
        with patch.object(writer, "verify_source", return_value="failed"):
            self.assertEqual(writer.remux_source(str(path), PAGE), "failed")
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(worker.stamp(path.stat()), stamp)
        self.assertEqual(list(self.directory.iterdir()), [path])

    def test_unsupported_sidecar_reuse_preserves_original_digest_and_stamp(self):
        path = self.directory / "asset.dat"
        original = b"Synthetic unsupported media"
        path.write_bytes(original)
        stamp = worker.stamp(path.stat())
        first = self.verify_final(path, party.collect(instagram()), "sidecar")
        sidecar = path.with_suffix(".dat.source.json")
        self.assertEqual(json.loads(sidecar.read_bytes()), {"source": PAGE})
        self.assert_private(sidecar.read_bytes())
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(first["stamp"], stamp)
        self.assertEqual(self.verify_final(path, party.collect(instagram()), "sidecar")["stamp"], stamp)

    @unittest.skipUnless(EXIFTOOL, "ExifTool is required")
    def test_unresolved_party_hook_does_not_embed_signed_page_candidate(self):
        path = self.image("unresolved.jpg")
        with redirect_stdout(StringIO()) as output:
            writer.tag(instagram(_path=path, post_url=SIGNED_MEDIA))
        self.assert_private(output.getvalue().encode())
        self.assertEqual(frame_from(output)["metadata"], {"embedding": "failed", "reason": "unresolved"})
        read = call_json(EXIFTOOL, "-config", "", "-j", "-G1", str(path), cwd=self.directory)[0]
        self.assert_private(json.dumps(read).encode())
        self.assert_private(path.read_bytes())
        if hasattr(os, "listxattr"):
            for name in os.listxattr(path):
                self.assert_private(os.getxattr(path, name))

    def test_verify_rejects_signed_source_from_collection_frame_before_persistence(self):
        path = self.directory / "asset.dat"
        path.write_bytes(b"fixture")
        post = dict(party.collect(instagram()), page=SIGNED_MEDIA)
        with self.assertRaises(ValueError):
            worker.verify(path, self.directory, post)
        self.assertEqual(list(self.directory.iterdir()), [path])
        self.assertEqual(path.read_bytes(), b"fixture")

    def test_conflicting_or_symlinked_sidecar_is_never_overwritten(self):
        path = self.directory / "asset.dat"
        path.write_bytes(b"fixture")
        sidecar = path.with_suffix(".dat.source.json")
        target = self.directory / "other.json"
        target.write_text('{"source":"prior"}', encoding="utf-8")
        for linked in (False, True):
            with self.subTest(linked=linked):
                if linked:
                    sidecar.unlink()
                    sidecar.symlink_to(target)
                else:
                    sidecar.write_bytes(target.read_bytes())
                with self.assertRaisesRegex(ValueError, "^unverified source$"):
                    worker.verify(path, self.directory, party.collect(instagram()))
                self.assertEqual(sidecar.is_symlink(), linked)
                self.assertEqual(target.read_text(encoding="utf-8"), '{"source":"prior"}')
                self.assertEqual(sidecar.read_bytes(), target.read_bytes())
                self.assertEqual(path.read_bytes(), b"fixture")

    @unittest.skipUnless(hasattr(os, "mkfifo"), "POSIX special files")
    def test_refuse_nonregular_sidecar_before_open(self):
        path = self.directory / "asset.dat"
        path.write_bytes(b"fixture")
        target = path.with_suffix(".dat.source.json")
        os.mkfifo(target)
        with patch.object(os, "open", side_effect=AssertionError("Open of a FIFO is not safe")):
            self.assertEqual(writer.verify_source(str(path), PAGE), "failed")

    def test_existing_nonembedded_file_gets_a_receipt_without_changing_it(self):
        path = self.directory / "existing.dat"
        path.write_bytes(b"fixture")
        before = worker.stamp(path.stat())
        with redirect_stdout(StringIO()) as output:
            writer.inspect_saved(instagram(_path=path))
        self.assertEqual(frame_from(output)["metadata"]["embedding"], "failed")
        self.assertEqual(worker.stamp(path.stat()), before)
        self.assertEqual(list(self.directory.iterdir()), [path])

    def test_readback_accepts_the_native_field_independently(self):
        for ext, field, result in [("mp4", "ItemList:Comment", "quicktime"), ("mp4", "XMP-dc:Source", "xmp"),
                                   ("jpg", "ExifIFD:UserComment", "exif"), ("jpg", "XMP-dc:Source", "failed")]:
            read = subprocess.CompletedProcess([], 0, stdout=json.dumps([{field: PAGE}]).encode())
            with patch.object(writer, "_resolve_exiftool", return_value="fixture"), patch.object(subprocess, "run", return_value=read):
                self.assertEqual(writer.verify_source("file." + ext, PAGE), result)

    def test_unavailable_exiftool_fails_supported_media_without_sidecar(self):
        path = self.image("unverified.jpg")
        original = path.read_bytes()
        with patch.dict(os.environ, VIDBEE_EXIFTOOL=str(self.directory / "absent")):
            with redirect_stdout(StringIO()) as output:
                writer.tag(instagram(_path=path))
            self.assert_private(output.getvalue().encode())
            self.assertEqual(frame_from(output)["metadata"]["embedding"], "failed")
            with self.assertRaisesRegex(ValueError, "^unverified source$"):
                worker.verify(path, self.directory, party.collect(instagram()))
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(list(self.directory.iterdir()), [path])

    def test_verify_rejects_outside_links_bad_names_and_empty_files(self):
        with TemporaryDirectory() as outside:
            other = Path(outside).resolve() / "external.dat"
            other.write_bytes(b"fixture")
            symlink = self.directory / "symlink.dat"
            symlink.symlink_to(other)
            original = self.directory / "original.dat"
            original.write_bytes(b"fixture")
            hardlink = self.directory / "hardlink.dat"
            hardlink.hardlink_to(original)
            empty = self.directory / "empty.dat"
            empty.touch()
            invalid_name = self.directory / "invalid name.dat"
            invalid_name.write_bytes(b"fixture")
            existing = set(self.directory.iterdir())
            for path, reason in (
                (other, "unexpected path"), (Path("relative.dat"), "unexpected path"),
                (symlink, "unexpected path"), (invalid_name, "unexpected path"),
                (hardlink, "not a private file"), (empty, "not a private file"),
            ):
                with self.subTest(path=path), self.assertRaisesRegex(ValueError, f"^{reason}$"):
                    worker.verify(path, self.directory, party.collect(instagram()))
            self.assertEqual(set(self.directory.iterdir()), existing)
            self.assertEqual(list(other.parent.iterdir()), [other])

    def test_verify_rejects_file_mutated_while_hashing(self):
        path = self.directory / "asset.dat"
        path.write_bytes(b"original")
        file_digest = hashlib.file_digest

        def change_file_after_read(stream, algorithm):
            digest = file_digest(stream, algorithm)
            path.write_bytes(b"replacement contents")
            return digest

        with patch.object(worker.hashlib, "file_digest", side_effect=change_file_after_read):
            with self.assertRaisesRegex(ValueError, "^changed file$"):
                worker.verify(path, self.directory, party.collect(instagram()))


if __name__ == "__main__":
    unittest.main()
