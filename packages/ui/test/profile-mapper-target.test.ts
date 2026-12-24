import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveProfileMapperTarget } from '../src/lib/profile-mapper-target'
import { isPinterestUrl } from '../src/lib/url-kind'

test('any post row can name the profile its mapper should open', () => {
  assert.deepEqual(
    resolveProfileMapperTarget('https://www.tiktok.com/@syddbabee/video/7641803632509259021'),
    { profileUrl: 'https://www.tiktok.com/@syddbabee', siteLabel: 'TikTok' }
  )
  assert.deepEqual(resolveProfileMapperTarget('https://x.com/sydthebabee/status/1234567890'), {
    profileUrl: 'https://x.com/sydthebabee',
    siteLabel: 'X'
  })
  assert.deepEqual(resolveProfileMapperTarget('https://onlyfans.com/2214255537/syd.babee'), {
    profileUrl: 'https://onlyfans.com/syd.babee',
    siteLabel: 'OnlyFans'
  })
  // A profile URL maps to itself, so gallery rows keep the entry too.
  assert.deepEqual(resolveProfileMapperTarget('https://www.tiktok.com/@syddbabee'), {
    profileUrl: 'https://www.tiktok.com/@syddbabee',
    siteLabel: 'TikTok'
  })
})

test('VSCO and Threads rows reach the gallery and media tab their mapper traverses', () => {
  for (const row of [
    'https://vsco.co/allybari/media/65a1b2c3d4e5f6',
    'https://vsco.co/allybari/video/aa11bb22-cc33',
    'https://vsco.co/allybari/gallery',
    'https://vsco.co/allybari'
  ]) {
    assert.deepEqual(resolveProfileMapperTarget(row), {
      profileUrl: 'https://vsco.co/allybari/gallery',
      siteLabel: 'VSCO'
    })
  }
  for (const row of [
    'https://www.threads.com/@benoppold/post/DAbCdEf',
    'https://www.threads.com/@benoppold/media',
    'https://threads.net/@benoppold'
  ]) {
    assert.deepEqual(resolveProfileMapperTarget(row), {
      profileUrl: 'https://www.threads.com/@benoppold/media',
      siteLabel: 'Threads'
    })
  }
})

test('URLs that cannot name an owner get no mapper entry', () => {
  assert.equal(resolveProfileMapperTarget(undefined), null)
  assert.equal(resolveProfileMapperTarget('not a url'), null)
  assert.equal(resolveProfileMapperTarget('https://www.redgifs.com/watch/example'), null)
  assert.equal(resolveProfileMapperTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null)
})

test('Pinterest created feeds open the shared profile mapper', () => {
  assert.equal(isPinterestUrl('https://www.pinterest.com/pin/338051515795810385/'), true)
  assert.equal(isPinterestUrl('https://www.pinterest.com/search/'), false)
  assert.deepEqual(resolveProfileMapperTarget('https://www.pinterest.com/TheLumiShop/_created/'), {
    profileUrl: 'https://www.pinterest.com/TheLumiShop/_created/',
    siteLabel: 'Pinterest'
  })
  assert.equal(
    resolveProfileMapperTarget('https://www.pinterest.com/pin/338051515795810385/'),
    null
  )
})

test('LinkedIn members open the mapper; a post names no member', () => {
  for (const url of [
    'https://de.linkedin.com/in/Fixture-Member/',
    'https://www.linkedin.com/in/fixture-member/recent-activity/all/',
    'https://www.linkedin.com/in/fixture-member/overlay/photo/'
  ]) {
    assert.deepEqual(resolveProfileMapperTarget(url), {
      profileUrl: 'https://www.linkedin.com/in/fixture-member/',
      siteLabel: 'LinkedIn'
    })
  }
  assert.equal(
    resolveProfileMapperTarget('https://www.linkedin.com/feed/update/urn:li:activity:7533587363357245440/'),
    null
  )
})

test('YouTube channels open the mapper; a video names no channel', () => {
  for (const url of [
    'https://www.youtube.com/@FixtureChannel',
    'https://m.youtube.com/@FixtureChannel/shorts',
    'https://youtube.com/@FixtureChannel/streams'
  ]) {
    assert.deepEqual(resolveProfileMapperTarget(url), {
      profileUrl: 'https://www.youtube.com/@FixtureChannel',
      siteLabel: 'YouTube'
    })
  }
  assert.equal(resolveProfileMapperTarget('https://www.youtube.com/watch?v=89N5SRdfMGA'), null)
  assert.equal(resolveProfileMapperTarget('https://www.youtube.com/playlist?list=PL123'), null)
})

test('VK rows open the numeric user or community profile', () => {
  for (const [url, owner] of [
    ['https://m.vk.ru/photo98765432101_42', 'id98765432101'],
    ['https://vk.com/video-98765432101_42', 'club98765432101'],
    ['https://vk.ru/feed?z=clip-98765432101_42%2Fother', 'club98765432101'],
    ['https://vkvideo.ru/@Fixture_Vk', 'fixture_vk']
  ]) {
    assert.deepEqual(resolveProfileMapperTarget(url), {
      profileUrl: `https://vk.com/${owner}`, siteLabel: 'VK'
    })
  }
})
