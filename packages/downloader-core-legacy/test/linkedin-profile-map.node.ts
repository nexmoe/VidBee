import { NODE } from './fixtures/node-runtime'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  resolveDefaultGalleryDlFilenameTemplate,
  resolveDownloadTaskKind,
  shouldUseGalleryDl
} from '../src/gallery-dl-executor'
import { linkedInActivityTime, normalizeLinkedInUrl } from '../src/linkedin'
import { isMappedProfilePostUrl, resolveMappedProfileSource } from '../src/mapped-profile-source'
import { SocialProfileManager } from '../src/social-profile-manager'

const POST = '7533587363357245440'
const POST_URL = `https://www.linkedin.com/feed/update/urn:li:activity:${POST}/`

test('LinkedIn member aliases resolve to one account with posts and photos', () => {
  for (const alias of [
    'https://www.linkedin.com/in/Fixture-Member-887041209/',
    'https://linkedin.com/in/fixture-member-887041209',
    'https://de.linkedin.com/in/fixture-member-887041209?trk=public_profile',
    'https://www.linkedin.com/in/fixture-member-887041209/recent-activity/all/'
  ]) {
    const source = resolveMappedProfileSource(alias)
    assert.equal(source?.platform, 'linkedin', alias)
    assert.equal(source?.owner, 'fixture-member-887041209', alias)
    assert.equal(source?.profileUrl, 'https://www.linkedin.com/in/fixture-member-887041209/')
    assert.deepEqual(
      source?.categories.map((entry) => [entry.key, entry.url, entry.requiresAuth]),
      [
        ['posts', 'https://www.linkedin.com/in/fixture-member-887041209/recent-activity/all/', false],
        ['photos', 'https://www.linkedin.com/in/fixture-member-887041209/', false]
      ]
    )
  }
  assert.equal(
    resolveMappedProfileSource('https://www.linkedin.com/in/fixture-member-887041209/recent-activity/all/')?.category,
    'posts'
  )
  for (const rejected of [
    'https://www.linkedin.com/company/fixture',
    'https://www.linkedin.com/in/fixture-member/details/experience/',
    'https://evil.example/in/fixture-member',
    'https://linkedin.com.evil.example/in/fixture-member',
    'https://user:pass@www.linkedin.com/in/fixture-member',
    'https://www.linkedin.com/in/-bad-',
    'https://www.linkedin.com/posts/fixture-member_no-activity'
  ]) {
    assert.equal(normalizeLinkedInUrl(rejected), null, rejected)
  }
})

test('post permalinks canonicalize to their activity and decode their date', () => {
  for (const alias of [
    POST_URL,
    `https://www.linkedin.com/feed/update/urn:li:activity:${POST}`,
    `https://www.linkedin.com/posts/fixture-member_some-words-activity-${POST}-U7-1?utm_source=share`
  ]) {
    const post = normalizeLinkedInUrl(alias)
    assert.equal(post?.kind, 'post', alias)
    assert.equal(post?.id, POST)
    assert.equal(post?.url, POST_URL)
  }
  assert.equal(linkedInActivityTime(POST), Date.UTC(2026, 11, 1, 17, 46, 34, 709))
  assert.equal(linkedInActivityTime('12'), undefined)
})

test('mapped LinkedIn items download through gallery-dl into the member folder', () => {
  const photo = 'https://www.linkedin.com/in/fixture-member/overlay/photo/'
  const banner = 'https://www.linkedin.com/in/fixture-member/overlay/background-image/'
  for (const url of [POST_URL, photo, banner]) {
    assert.equal(isMappedProfilePostUrl('linkedin', url), true, url)
    assert.equal(resolveDownloadTaskKind(url, 'video'), 'linkedin-media')
    assert.equal(shouldUseGalleryDl(url), true)
    assert.equal(resolveDefaultGalleryDlFilenameTemplate(url), '{id}.{extension}')
  }
  assert.equal(isMappedProfilePostUrl('linkedin', 'https://www.linkedin.com/in/fixture-member/'), false)
  assert.equal(isMappedProfilePostUrl('linkedin', `${POST_URL}?x=1`), false)
  assert.deepEqual(normalizeLinkedInUrl(photo)?.directorySegments, ['LinkedIn', 'fixture-member'])
  assert.deepEqual(normalizeLinkedInUrl(POST_URL)?.directorySegments, ['LinkedIn'])
})

const fakeGalleryDl = async (root: string, script: string) => {
  const bin = path.join(root, 'fake-gallery-dl')
  await writeFile(bin, `#!${NODE}\n${script}`, { mode: 0o755 })
  return new SocialProfileManager({
    storageDir: path.join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: { resolveBinaryPath: () => bin }
  })
}

const settle = async (manager: SocialProfileManager, url: string, category: string) => {
  let profile = manager.get(url)
  for (let attempt = 0; attempt < 80 && profile.categories[category]?.state === 'mapping'; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 25))
    profile = manager.get(url)
  }
  return profile
}

test('a LinkedIn profile maps posts from queued post URLs and photos per asset', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-linkedin-map-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const manager = await fakeGalleryDl(
    root,
    `const target = process.argv.at(-1);
const out = (line) => console.log(JSON.stringify(line));
if (target.endsWith('/recent-activity/all/')) {
  out([6, '${POST_URL}', { vidbee_category: 'posts', post_id: '${POST}', images: 2, videos: 0, title: ' Fixture caption ' }]);
  out([6, 'https://www.linkedin.com/feed/update/urn:li:activity:7509250210427031552/', { vidbee_category: 'posts', images: 0, videos: 1, title: '' }]);
  out([6, 'https://evil.example/feed/update/urn:li:activity:7509250210427031553/', { vidbee_category: 'posts', images: 1, videos: 0 }]);
} else {
  out([3, 'https://media.licdn.com/dms/image/v2/A/profile-displayphoto-scale_400_400/t/0/1779727210397?sig', { vidbee_category: 'photos', id: 'photo_1779727210397', vidbee_item_url: 'https://www.linkedin.com/in/fixture-member/overlay/photo/', upload_ms: 1779727210397 }]);
  out([3, 'https://media.licdn.com/dms/image/v2/B/profile-displaybackgroundimage-shrink_200_800/t/0/1778296007211?sig', { vidbee_category: 'photos', id: 'background_1778296007211', vidbee_item_url: 'https://www.linkedin.com/in/fixture-member/overlay/background-image/', upload_ms: 1778296007211 }]);
}
`
  )
  const url = 'https://www.linkedin.com/in/fixture-member/'
  manager.map(url, 'posts')
  let profile = await settle(manager, url, 'posts')
  assert.equal(profile.categories.posts?.state, 'complete')
  assert.deepEqual(profile.categories.posts?.items, [
    {
      id: POST,
      url: POST_URL,
      author: 'fixture-member',
      title: 'Fixture caption',
      images: 2,
      videos: 0,
      publishedAt: linkedInActivityTime(POST)
    },
    {
      id: '7509250210427031552',
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:7509250210427031552/',
      author: 'fixture-member',
      images: 0,
      videos: 1,
      publishedAt: linkedInActivityTime('7509250210427031552')
    }
  ])
  manager.map(url, 'photos')
  profile = await settle(manager, url, 'photos')
  assert.equal(profile.categories.photos?.state, 'complete')
  assert.deepEqual(
    profile.categories.photos?.items.map((item) => [item.id, item.url, item.images, item.publishedAt]),
    [
      ['photo_1779727210397', 'https://www.linkedin.com/in/fixture-member/overlay/photo/', 1, 1779727210397],
      [
        'background_1778296007211',
        'https://www.linkedin.com/in/fixture-member/overlay/background-image/',
        1,
        1778296007211
      ]
    ]
  )
})

test('a LinkedIn block or missing page surfaces the module reason, not an empty map', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-linkedin-map-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const manager = await fakeGalleryDl(
    root,
    `const target = process.argv.at(-1);
console.error(target.includes('/blocked/')
  ? '[linkedin][error] LinkedIn refused the request (HTTP 999). It limits repeated requests from one network; retry later.'
  : '[linkedin][error] LinkedIn has no public page at this address.');
`
  )
  const blocked = 'https://www.linkedin.com/in/blocked/'
  manager.map(blocked, 'photos')
  let profile = await settle(manager, blocked, 'photos')
  assert.equal(profile.categories.photos?.state, 'partial')
  assert.match(profile.categories.photos?.error ?? '', /^RateLimited: LinkedIn is limiting requests/)
  const missing = 'https://www.linkedin.com/in/missing-member/'
  manager.map(missing, 'posts')
  profile = await settle(manager, missing, 'posts')
  assert.equal(profile.categories.posts?.state, 'partial')
  assert.equal(profile.categories.posts?.error, 'LinkedIn has no public page at this address.')
})
