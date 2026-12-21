"""Run with Python and gallery-dl 1.32.11 installed."""
import json
import sys
import unittest
from html import escape
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'resources/gallery-dl-extractors'))
from gallery_dl import exception
from gallery_dl.extractor.common import Message
from linkedin_web import (
    VidBeeLinkedInActivityExtractor,
    VidBeeLinkedInPostExtractor,
    VidBeeLinkedInProfileExtractor,
    activity_ms,
)

IMG = 'https://media.licdn.com/dms/image/v2/{asset}/{variant}/B56Z-token/0/{ms}?e=2147483647&amp;v=beta&amp;t=sig'
OWN_POST = '7533587363357245440'
OTHER_POST = '7533560122846101505'


def img(asset, variant, ms='1779727210397'):
    return IMG.format(asset=asset, variant=variant, ms=ms)


def ld(data):
    return f'<script type="application/ld+json">{json.dumps(data)}</script>'


def card(tab, author, activity_id, media, text='Fixture caption'):
    return (f'<div class="profile-activity-card flex">'
            f'<a href="https://www.linkedin.com/in/{author}?trk=x" data-tracking-control-name="public_profile__{tab}">'
            f'</a><a data-semaphore-content-urn="urn:li:activity:{activity_id}"></a>'
            f'<div data-see-more-text="more" data-see-more-link="x">{text}</div>{media}</div>')


PROFILE = (
    ld({'@context': 'http://schema.org', '@graph': [
        {'@type': 'WebPage'},
        {'@type': 'Person', 'name': 'Fixture Person',
         'image': {'contentUrl': img('PHOTOASSET', 'profile-displayphoto-scale_200_200').replace('&amp;', '&')}},
    ]}) +
    f'<img class="cover-img__image" src="{img("BANNERASSET", "profile-displaybackgroundimage-shrink_200_800", "1778296007211")}">'
    f'<div data-delayed-url="{img("PHOTOASSET", "profile-displayphoto-scale_400_400")}"></div>'
    f'<div data-delayed-url="{img("STRANGER", "profile-displayphoto-scale_400_400")}"></div>' +
    card('posts', 'fixture-person', OWN_POST,
         f'<img data-delayed-url="{img("POSTA", "feedshare-shrink_800")}">'
         f'<img data-delayed-url="{img("POSTA", "feedshare-shrink_2048_1536")}">'
         f'<img data-delayed-url="{img("POSTB", "feedshare-shrink_800")}">') +
    card('posts', 'someone-else', '7525930933452095489', f'<img data-delayed-url="{img("REPOST", "feedshare-shrink_800")}">') +
    card('posts', 'fixture-person', '7528112359018745856', f'<img data-delayed-url="{img("LINK", "articleshare-shrink_800")}">') +
    card('posts', 'fixture-person', '7539090098617950208',
         f'<iframe data-native-document-config="{img("DOC", "feedshare-document-cover-images_480")}"></iframe>') +
    card('posts', 'fixture-person', '7509250210427031552', f'<video data-poster-url="{img("VID", "videocover-high")}"></video>') +
    card('reactions', 'fixture-person', OTHER_POST, f'<img data-delayed-url="{img("LIKED", "feedshare-shrink_800")}">')
)

SOURCES = escape(json.dumps([
    {'src': 'https://dms.licdn.com/playlist/vid/v2/VID/mp4-360p/0/1?t=a', 'type': 'video/mp4', 'data-bitrate': 193339},
    {'src': 'https://dms.licdn.com/playlist/vid/v2/VID/mp4-720p/0/1?t=b', 'type': 'video/mp4', 'data-bitrate': 605232},
]), quote=True)


def article(activity_id, body):
    return (f'<article class="relative" data-activity-urn="urn:li:activity:{activity_id}">'
            f'<a href="https://www.linkedin.com/in/fixture-person"></a>{body}</article>')


POST = (
    ld({'@context': 'http://schema.org', '@type': 'VideoObject',
        '@id': f'https://www.linkedin.com/posts/fixture-person_x-activity-{OWN_POST}-AbCd',
        'headline': 'Fixture headline', 'creator': {'url': 'https://www.linkedin.com/in/Fixture-Person'}}) +
    article(OWN_POST,
            f'<img data-delayed-url="{img("AUTHOR", "profile-displayphoto-shrink_400_400")}">'
            f'<video data-sources="{SOURCES}" data-poster-url="{img("VID", "videocover-high")}"></video>'
            f'<img data-delayed-url="{img("IMAGE1", "feedshare-image-high-res")}">') +
    article(OTHER_POST, f'<img data-delayed-url="{img("RELATED", "feedshare-shrink_800")}">')
)


def messages(extractor, page):
    with patch.object(type(extractor), '_page', return_value=page):
        return list(extractor.items())


def urls(extractor, page, kind=Message.Url):
    return [(message[1], message[2]) for message in messages(extractor, page) if message[0] == kind]


class TestLinkedInWeb(unittest.TestCase):
    def test_patterns(self):
        self.assertIsNotNone(VidBeeLinkedInProfileExtractor.from_url('https://www.linkedin.com/in/fixture-person/'))
        self.assertIsNotNone(VidBeeLinkedInProfileExtractor.from_url('https://de.linkedin.com/in/fixture-person'))
        self.assertIsNotNone(VidBeeLinkedInProfileExtractor.from_url(
            'https://www.linkedin.com/in/fixture-person/overlay/background-image/'))
        self.assertIsNone(VidBeeLinkedInProfileExtractor.from_url(
            'https://www.linkedin.com/in/fixture-person/recent-activity/all/'))
        self.assertIsNotNone(VidBeeLinkedInActivityExtractor.from_url(
            'https://www.linkedin.com/in/fixture-person/recent-activity/all/'))
        self.assertIsNotNone(VidBeeLinkedInPostExtractor.from_url(
            f'https://www.linkedin.com/feed/update/urn:li:activity:{OWN_POST}/'))
        self.assertIsNotNone(VidBeeLinkedInPostExtractor.from_url(
            f'https://www.linkedin.com/posts/fixture-person_some-words-activity-{OWN_POST}-U7-1?utm_source=share'))
        self.assertIsNone(VidBeeLinkedInPostExtractor.from_url('https://www.linkedin.com/posts/fixture-person_x'))

    def test_profile_yields_owner_photo_and_banner_at_largest_size(self):
        found = urls(VidBeeLinkedInProfileExtractor.from_url('https://www.linkedin.com/in/Fixture-Person'), PROFILE)
        self.assertEqual([meta['id'] for _, meta in found], ['photo_1779727210397', 'background_1778296007211'])
        self.assertIn('/PHOTOASSET/profile-displayphoto-scale_400_400/', found[0][0])
        self.assertEqual(found[0][1]['user'], 'fixture-person')
        self.assertEqual(found[0][1]['user_title'], 'Fixture Person')
        self.assertEqual(found[0][1]['avatar'], found[0][0])
        self.assertEqual(found[0][1]['vidbee_item_url'],
                         'https://www.linkedin.com/in/fixture-person/overlay/photo/')
        self.assertEqual(found[1][1]['vidbee_item_url'],
                         'https://www.linkedin.com/in/fixture-person/overlay/background-image/')

    def test_overlay_url_narrows_to_one_asset(self):
        found = urls(VidBeeLinkedInProfileExtractor.from_url(
            'https://www.linkedin.com/in/fixture-person/overlay/background-image/'), PROFILE)
        self.assertEqual([meta['vidbee_kind'] for _, meta in found], ['background'])

    def test_activity_queues_only_own_posts_with_media(self):
        found = urls(VidBeeLinkedInActivityExtractor.from_url(
            'https://www.linkedin.com/in/fixture-person/recent-activity/all/'), PROFILE, Message.Queue)
        self.assertEqual([url for url, _ in found], [
            f'https://www.linkedin.com/feed/update/urn:li:activity:{OWN_POST}/',
            'https://www.linkedin.com/feed/update/urn:li:activity:7509250210427031552/',
        ])
        first = found[0][1]
        self.assertEqual((first['images'], first['videos'], first['title']), (2, 0, 'Fixture caption'))
        self.assertEqual(first['upload_ms'], activity_ms(OWN_POST))
        self.assertIn('/PHOTOASSET/profile-displayphoto-scale_400_400/', first['avatar'])
        self.assertEqual((found[1][1]['images'], found[1][1]['videos']), (0, 1))
        self.assertIs(first['_extractor'], VidBeeLinkedInPostExtractor)

    def test_post_yields_its_own_media_only(self):
        found = urls(VidBeeLinkedInPostExtractor.from_url(
            f'https://www.linkedin.com/feed/update/urn:li:activity:{OWN_POST}/'), POST)
        self.assertEqual([meta['id'] for _, meta in found], [f'{OWN_POST}_01', f'{OWN_POST}_02'])
        self.assertTrue(found[0][0].endswith('mp4-720p/0/1?t=b'))
        self.assertEqual((found[0][1]['type'], found[0][1]['extension']), ('video', 'mp4'))
        self.assertIn('/IMAGE1/feedshare-image-high-res/', found[1][0])
        self.assertEqual(found[1][1]['user'], 'fixture-person')
        self.assertEqual(found[1][1]['title'], 'Fixture headline')
        self.assertEqual(found[1][1]['date'].year, 2026)

    def test_missing_post_aborts_with_a_reason(self):
        extractor = VidBeeLinkedInPostExtractor.from_url(
            'https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000000/')
        with self.assertLogs(extractor.log, 'ERROR'), self.assertRaises(exception.AbortExtraction):
            messages(extractor, POST)

    def test_activity_id_carries_its_timestamp(self):
        self.assertEqual(activity_ms(OWN_POST), 1796147194709)


if __name__ == '__main__':
    unittest.main()
