import { NODE } from './fixtures/node-runtime'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { isMappedProfilePostUrl, resolveMappedProfileSource } from '../src/mapped-profile-source'
import { SocialProfileManager } from '../src/social-profile-manager'
import { normalizeYouTubeUrl } from '../src/youtube'

const CHANNEL_ID = 'UCBR8-60-B28hp2BmDPdntcQ'

const entry = (id: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    _type: 'url',
    ie_key: 'Youtube',
    extractor_key: 'Youtube',
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    title: `Video ${id}`,
    ...extra
  })

/** A fake yt-dlp that records its argv, prints `lines`, writes `stderr` and exits with `code`. */
const fakeYtDlp = async (root: string, name: string, lines: string[], stderr = '', code = 0, holdMs = 0) => {
  const bin = path.join(root, name)
  const argvFile = path.join(root, `${name}.argv.json`)
  await writeFile(
    bin,
    `#!${NODE}
require('node:fs').writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)));
for (const line of ${JSON.stringify(lines)}) console.log(line);
if (${JSON.stringify(stderr)}) process.stderr.write(${JSON.stringify(stderr)});
setTimeout(() => process.exit(${code}), ${holdMs});
`,
    { mode: 0o755 }
  )
  return { bin, argv: async () => JSON.parse(await readFile(argvFile, 'utf8')) as string[] }
}

const waitFor = async (manager: SocialProfileManager, url: string, category: string) => {
  let profile = manager.get(url)
  for (let attempt = 0; attempt < 200 && profile.categories[category]?.state === 'mapping'; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 25))
    profile = manager.get(url)
  }
  return profile
}

test('YouTube channel URLs resolve to a three-tab mapped profile', () => {
  const handle = resolveMappedProfileSource('https://m.youtube.com/@YouTube/shorts?si=share')
  assert.deepEqual(handle, {
    platform: 'youtube',
    owner: 'YouTube',
    profileUrl: 'https://www.youtube.com/@YouTube',
    category: 'shorts',
    categories: [
      { key: 'videos', url: 'https://www.youtube.com/@YouTube/videos', requiresAuth: false },
      { key: 'shorts', url: 'https://www.youtube.com/@YouTube/shorts', requiresAuth: false },
      { key: 'streams', url: 'https://www.youtube.com/@YouTube/streams', requiresAuth: false }
    ]
  })
  const channel = resolveMappedProfileSource(`https://www.youtube.com/channel/${CHANNEL_ID}/`)
  assert.equal(channel?.owner, CHANNEL_ID)
  assert.equal(channel?.profileUrl, `https://www.youtube.com/channel/${CHANNEL_ID}`)
  assert.equal(channel?.category, 'videos')
  assert.equal(resolveMappedProfileSource('https://youtube.com/@YouTube/featured')?.category, 'videos')
  assert.equal(resolveMappedProfileSource('https://www.youtube.com/@YouTube/streams')?.category, 'streams')
  // Unicode handles are percent-encoded in the canonical URL and kept readable as the owner.
  const unicode = resolveMappedProfileSource('https://www.youtube.com/@%E3%83%86%E3%82%B9%E3%83%88')
  assert.equal(unicode?.owner, 'テスト')
  assert.equal(unicode?.profileUrl, 'https://www.youtube.com/@%E3%83%86%E3%82%B9%E3%83%88')
  // Han and Hangul handles may be one character long, kana handles two.
  assert.equal(resolveMappedProfileSource('https://www.youtube.com/@料')?.owner, '料')
  assert.equal(resolveMappedProfileSource('https://www.youtube.com/@한')?.owner, '한')
  assert.equal(resolveMappedProfileSource('https://www.youtube.com/@テス')?.owner, 'テス')
  assert.equal(resolveMappedProfileSource('https://www.youtube.com/@テ'), null)

  for (const rejected of [
    'https://www.youtube.com/@YouTube/playlists',
    'https://www.youtube.com/@YouTube/videos/extra',
    'https://www.youtube.com/c/YouTube',
    'https://www.youtube.com/user/YouTube',
    `https://www.youtube.com/@${CHANNEL_ID}`,
    'https://www.youtube.com/channel/not-a-channel',
    'https://www.youtube.com/@ab',
    'https://www.youtube.com/watch?v=89N5SRdfMGA',
    'https://www.youtube.com/playlist?list=PL123',
    'https://user:pass@www.youtube.com/@YouTube',
    'https://www.youtube.com:8443/@YouTube',
    'https://notyoutube.com/@YouTube'
  ]) {
    assert.equal(resolveMappedProfileSource(rejected)?.platform === 'youtube', false, rejected)
  }
})

test('YouTube video URLs normalize to the watch page a mapped item keeps', () => {
  for (const value of [
    'https://www.youtube.com/watch?v=89N5SRdfMGA&t=10',
    'https://youtu.be/89N5SRdfMGA?si=x',
    'https://www.youtube.com/shorts/89N5SRdfMGA',
    'https://m.youtube.com/live/89N5SRdfMGA'
  ]) {
    assert.equal(normalizeYouTubeUrl(value)?.url, 'https://www.youtube.com/watch?v=89N5SRdfMGA', value)
  }
  assert.equal(normalizeYouTubeUrl('https://www.youtube.com/watch?v=short'), null)
  assert.equal(isMappedProfilePostUrl('youtube', 'https://www.youtube.com/watch?v=89N5SRdfMGA'), true)
  assert.equal(isMappedProfilePostUrl('youtube', 'https://www.youtube.com/shorts/89N5SRdfMGA'), false)
  assert.equal(isMappedProfilePostUrl('youtube', 'https://www.youtube.com/watch?v=89N5SRdfMGA&t=1'), false)
})

test('a YouTube tab map saves watch pages and passes the network settings', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-youtube-map-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const fake = await fakeYtDlp(root, 'listing', [
    entry('89N5SRdfMGA', { timestamp: 1797638400 }),
    entry('YSLgx38227U', { title: '  Spaced title  ' }),
    entry('upcoming001', { live_status: 'is_upcoming' }),
    entry('../invalid'),
    JSON.stringify({ ie_key: 'YoutubeTab', id: 'PL123', url: 'https://www.youtube.com/playlist?list=PL123' }),
    'not json'
  ])
  const url = 'https://www.youtube.com/@YouTube'
  const manager = new SocialProfileManager({
    storageDir: path.join(root, 'profiles'),
    resolveYtDlpPath: () => fake.bin,
    runtime: { resolveBinaryPath: () => fake.bin }
  })
  manager.map(url, 'videos', { proxy: ' socks5://127.0.0.1:9050 ', cookiesPath: '/tmp/cookies.txt' })
  const profile = await waitFor(manager, url, 'videos')
  assert.equal(profile.categories.videos?.state, 'complete')
  assert.deepEqual(profile.categories.videos?.items, [
    {
      id: '89N5SRdfMGA',
      url: 'https://www.youtube.com/watch?v=89N5SRdfMGA',
      author: 'YouTube',
      images: 0,
      videos: 1,
      title: 'Video 89N5SRdfMGA',
      publishedAt: 1797638400000
    },
    {
      id: 'YSLgx38227U',
      url: 'https://www.youtube.com/watch?v=YSLgx38227U',
      author: 'YouTube',
      images: 0,
      videos: 1,
      title: 'Spaced title'
    }
  ])
  assert.deepEqual(profile.categories.shorts, { state: 'unscanned', items: [] })
  const argv = await fake.argv()
  assert.equal(argv.at(-1), 'https://www.youtube.com/@YouTube/videos')
  for (const flag of ['--ignore-config', '--flat-playlist', '--lazy-playlist', '--dump-json']) {
    assert.ok(argv.includes(flag), flag)
  }
  assert.equal(argv[argv.indexOf('--extractor-args') + 1], 'youtubetab:approximate_date')
  assert.equal(argv[argv.indexOf('--proxy') + 1], 'socks5://127.0.0.1:9050')
  assert.equal(argv[argv.indexOf('--cookies') + 1], '/tmp/cookies.txt')
  assert.equal(argv.includes('--cookies-from-browser'), false)
  assert.equal(manager.list()[0]?.platform, 'youtube')
})

test('a missing tab is an empty complete map; a bot check asks for sign-in', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-youtube-map-errors-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const missing = await fakeYtDlp(
    root,
    'missing',
    [],
    `WARNING: [youtube:tab] retrying\nERROR: [youtube:tab] ${CHANNEL_ID}: This channel does not have a shorts tab\n`,
    1
  )
  const url = `https://www.youtube.com/channel/${CHANNEL_ID}`
  const missingManager = new SocialProfileManager({
    storageDir: path.join(root, 'missing-profiles'),
    resolveYtDlpPath: () => missing.bin,
    runtime: { resolveBinaryPath: () => missing.bin }
  })
  missingManager.map(url, 'shorts')
  const empty = await waitFor(missingManager, url, 'shorts')
  assert.equal(empty.categories.shorts?.state, 'complete')
  assert.equal(empty.categories.shorts?.items.length, 0)

  const blocked = await fakeYtDlp(
    root,
    'blocked',
    [entry('89N5SRdfMGA')],
    "ERROR: [youtube:tab] @YouTube: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.\n",
    1
  )
  const blockedManager = new SocialProfileManager({
    storageDir: path.join(root, 'blocked-profiles'),
    resolveYtDlpPath: () => blocked.bin,
    runtime: { resolveBinaryPath: () => blocked.bin }
  })
  blockedManager.map('https://www.youtube.com/@YouTube', 'videos')
  const signIn = await waitFor(blockedManager, 'https://www.youtube.com/@YouTube', 'videos')
  assert.equal(signIn.categories.videos?.state, 'auth-required')
  assert.match(signIn.categories.videos?.error ?? '', /^@YouTube: Sign in to confirm/)
  assert.equal(signIn.categories.videos?.items.length, 1)

  const failed = await fakeYtDlp(root, 'failed', [], 'ERROR: [youtube:tab] @YouTube: HTTP Error 404: Not Found\n', 1)
  const failedManager = new SocialProfileManager({
    storageDir: path.join(root, 'failed-profiles'),
    resolveYtDlpPath: () => failed.bin,
    runtime: { resolveBinaryPath: () => failed.bin }
  })
  failedManager.map('https://www.youtube.com/@YouTube', 'videos')
  const partial = await waitFor(failedManager, 'https://www.youtube.com/@YouTube', 'videos')
  assert.equal(partial.categories.videos?.state, 'partial')
  assert.equal(partial.categories.videos?.error, '@YouTube: HTTP Error 404: Not Found')
})

test('a refresh of a complete map stops after twelve known videos in a row', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-youtube-map-refresh-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const ids = Array.from({ length: 20 }, (_, index) => `known${String(index).padStart(6, '0')}`)
  const storageDir = path.join(root, 'profiles')
  const url = 'https://www.youtube.com/@YouTube'
  const full = await fakeYtDlp(root, 'full', ids.map((id) => entry(id)))
  const first = new SocialProfileManager({
    storageDir,
    resolveYtDlpPath: () => full.bin,
    runtime: { resolveBinaryPath: () => full.bin }
  })
  first.map(url, 'videos')
  assert.equal((await waitFor(first, url, 'videos')).categories.videos?.items.length, 20)

  // The refresh would hold the listing open for a minute unless the mapper stops it.
  const refresh = await fakeYtDlp(root, 'refresh', [entry('newvideo001'), ...ids.map((id) => entry(id))], '', 0, 60_000)
  const second = new SocialProfileManager({
    storageDir,
    resolveYtDlpPath: () => refresh.bin,
    runtime: { resolveBinaryPath: () => refresh.bin }
  })
  const started = Date.now()
  const result = await second.mapAndWait(url, 'videos', undefined, { incremental: true })
  assert.ok(Date.now() - started < 30_000)
  assert.equal(result.categories.videos?.state, 'complete')
  assert.equal(result.categories.videos?.items.length, 21)
  assert.ok(result.categories.videos?.items.some((item) => item.id === 'newvideo001'))
})
