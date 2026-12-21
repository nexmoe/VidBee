import { NODE } from './fixtures/node-runtime'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { SocialProfileManager } from '../src/social-profile-manager'

const cdn = (name: string) => `https://cdn.invalid/${name}.jpg`
const social = (picture: string) => [
  `__VIDBEE_SOCIAL__\t${JSON.stringify({ type: 'profile', picture })}`,
  `__VIDBEE_SOCIAL__\t${JSON.stringify({ type: 'item', item: { id: '1', url: 'https://x.com/i/web/status/1', author: 'fixture', kind: 'image' } })}`
]
const creator = (username: string, picture: string) => ({
  id: '338051515795810385',
  extension: 'jpg',
  native_creator: { username, image_large_url: picture }
})

/** What each site's map prints. Later and foreign pictures must be ignored. */
const cases: { url: string; category: string; output: string[]; picture: string | null }[] = [
  {
    url: 'https://x.com/fixture',
    category: 'tweets',
    output: social(cdn('x')),
    picture: cdn('x')
  },
  {
    url: 'https://www.tiktok.com/@fixture',
    category: 'posts',
    output: social(cdn('tiktok')).slice(0, 1),
    picture: cdn('tiktok')
  },
  {
    url: 'https://www.snapchat.com/@fixture',
    category: 'stories',
    output: [JSON.stringify([2, { avatar: cdn('snap') }]), JSON.stringify([2, { avatar: cdn('later') }])],
    picture: cdn('snap')
  },
  {
    url: 'https://www.linkedin.com/in/fixture/',
    category: 'posts',
    output: [JSON.stringify([6, 'https://www.linkedin.com/feed/', { avatar: cdn('linkedin') }])],
    picture: cdn('linkedin')
  },
  {
    url: 'https://www.threads.com/@fixture',
    category: 'media',
    output: [JSON.stringify([2, { avatar: '' }]), JSON.stringify([3, cdn('post'), { avatar: cdn('threads') }])],
    picture: cdn('threads')
  },
  {
    url: 'https://www.pinterest.com/Fixture/_created/',
    category: 'posts',
    output: [
      JSON.stringify([3, cdn('pin'), creator('someone-else', 'https://i.pinimg.com/140x140_RS/other.jpg')]),
      JSON.stringify([3, cdn('pin'), creator('fixture', 'https://i.pinimg.com/140x140_RS/own.jpg')])
    ],
    picture: 'https://i.pinimg.com/280x280_RS/own.jpg'
  },
  {
    url: 'https://www.youtube.com/@fixture',
    category: 'videos',
    output: [
      JSON.stringify({ id: 'dQw4w9WgXcQ', ie_key: 'Youtube', thumbnails: [{ url: cdn('video') }] }),
      JSON.stringify({
        thumbnails: [
          { id: 'banner_uncropped', url: 'https://yt3.invalid/banner=s0' },
          { id: 'avatar_uncropped', url: 'https://yt3.invalid/avatar=s0' }
        ]
      })
    ],
    picture: 'https://yt3.invalid/avatar=s400'
  },
  {
    url: 'https://www.snapchat.com/@unsafe',
    category: 'stories',
    output: ['not json', JSON.stringify([2, { avatar: 'file:///etc/passwd' }]), JSON.stringify([2, null])],
    picture: null
  }
]

for (const { url, category, output, picture } of cases) {
  test(`mapping ${url} reports ${picture === null ? 'no picture' : "the profile's own picture once"}`, async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'vidbee-profile-pictures-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const bin = path.join(root, 'fake')
    await writeFile(bin, `#!${NODE}\nconsole.log(${JSON.stringify(output.join('\n'))})\n`, { mode: 0o755 })
    const pictures: { profileUrl: string; pictureUrl: string }[] = []
    const manager = new SocialProfileManager({
      storageDir: path.join(root, 'profiles'),
      resolveYtDlpPath: () => bin,
      profilePicture: (found) => pictures.push(found),
      runtime: { resolveBinaryPath: () => bin }
    })
    const mapped = await manager.mapAndWait(url, category)
    assert.deepEqual(
      pictures,
      picture === null ? [] : [{ profileUrl: mapped.profileUrl, pictureUrl: picture }]
    )
  })
}
