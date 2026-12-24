import { SourceAdmission } from '@vidbee/task-queue-legacy/source-admission'
import { mapVkProfile } from '../src/vk-profile-map'
import type { ExecutorFinishEvent } from '@vidbee/task-queue-legacy'
import { NODE } from './fixtures/node-runtime'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  GalleryDlExecutor,
  resolveDefaultGalleryDlFilenameTemplate,
  resolveDownloadTaskKind,
  shouldUseGalleryDl
} from '../src/gallery-dl-executor'
import { normalizeVkUrl } from '../src/vk'
import { buildDownloadArgs } from '../src/yt-dlp-args'
import { isMappedProfilePostUrl, resolveMappedProfileSource } from '../src/mapped-profile-source'
import { SocialProfileManager } from '../src/social-profile-manager'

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

test('VK profile aliases, tabs and system paths', () => {
  for (const [alias, category] of [
    ['m.vk.ru/Fixture_VK/', 'photos'], ['www.vk.com/photos/fixture_vk', 'photos'],
    ['vk.ru/video/@fixture_vk', 'videos'], ['vkvideo.ru/@fixture_vk', 'videos'],
    ['vk.com/clips/fixture_vk', 'clips']
  ]) {
    const source = resolveMappedProfileSource('https://' + alias)
    assert.equal(source?.profileUrl, 'https://vk.com/fixture_vk')
    assert.equal(source?.category, category)
    assert.deepEqual(source?.categories.map(({key, requiresAuth}) => [key, requiresAuth]),
      [['photos', false], ['videos', false], ['clips', false]])
  }
  for (const alias of ['public', 'event', 'club', 'photos-', 'videos-', 'clips-']) {
    assert.equal(normalizeVkUrl('https://vk.com/' + alias + '98765432101')?.owner, 'club98765432101')
  }
  for (const path of ['feed', 'im', 'wall-123_4', 'album-123_4', 'away.php', 'video', 'clips', 'login', 'feed?z=wall1_2', 'a/b']) {
    assert.equal(normalizeVkUrl('https://vk.com/' + path), null, path)
  }
  for (const host of ['vk.me', 'vk.ru.invalid', 'user@vk.com', 'vk.ru:8080']) {
    assert.equal(normalizeVkUrl('https://' + host + '/fixture_vk'), null)
  }
})

test('VK overlays, filtered sections and service pages are not profiles', () => {
  for (const url of [
    'vk.com/fixture_vk?w=wall-98765432101_42', 'vk.com/video/@fixture_vk?section=playlists',
    'vk.com/podcasts-98765432101', 'vk.com/services-98765432101', 'vk.com/narrative-98765432101_42',
    'vk.com/stories1', 'vk.com/gifts1', 'vk.com/games', 'vk.com/terms', 'vk.com/robots.txt',
    'vk.com/fixture_vk/all', 'vk.com/photos/fixture_vk/all', 'vk.com/wall1', 'vk.com/story1_2',
    'vk.com/topic1_2', 'vk.com/audio_playlist1_2'
  ]) {
    assert.equal(normalizeVkUrl('https://' + url), null, url)
  }
  for (const name of ['games4you', 'story24', 'app4you', 'article24', 'wall4you']) {
    assert.equal(normalizeVkUrl('https://vk.com/' + name)?.owner, name)
  }
  for (const [url, kind] of [
    ['vkvideo.ru/@fixture_vk/all', 'videos'], ['vkvideo.ru/@fixture_vk/videos', 'videos'],
    ['vkvideo.ru/@fixture_vk/clips', 'clips'], ['vk.com/video/@fixture_vk/all', 'videos'],
    ['vk.com/clips/@fixture_vk', 'clips'], ['vk.com/video/@fixture_vk?section=uploaded', 'videos']
  ] as const) {
    const target = normalizeVkUrl('https://' + url)
    assert.deepEqual([target?.kind, target?.owner], [kind, 'fixture_vk'], url)
  }
})

test('only VK photos use gallery-dl among mapped items', () => {
  for (const kind of ['photo', 'video', 'clip']) {
    const url = 'https://vk.com/' + kind + '-98765432101_42'
    const overlay = 'https://vk.ru/feed?z=' + kind + '-98765432101_42%2Fother'
    assert.equal(normalizeVkUrl(overlay)?.url, url)
    assert.equal(isMappedProfilePostUrl('vk', url), true)
    assert.equal(isMappedProfilePostUrl('vk', overlay), false)
    assert.equal(resolveMappedProfileSource(url), null)
    assert.equal(shouldUseGalleryDl(url), kind === 'photo')
    assert.equal(resolveDownloadTaskKind(url, 'video'), kind === 'photo' ? 'vk-media' : 'video')
  }
  assert.equal(resolveDefaultGalleryDlFilenameTemplate('https://vk.com/photo-98765432101_42'), '{id}.{extension}')
})

test('VK manager admits only canonical, matching category items and saves counts and timestamps', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-vk-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const manager = await fakeGalleryDl(root, `
const tab = new URL(process.argv.at(-1)).pathname.split('/')[1]
const category = tab === 'video' ? 'videos' : tab
const photo = category === 'photos'
const id = '-98765432101_42'
const url = 'https://vk.com/' + category.slice(0,-1) + id
for (const page of [url, url + '?x=1', 'https://invalid.example/']) {
  const data = {vidbee_category: category, upload_ms: 123000, title: ' Fixture '}
  console.log(JSON.stringify(photo ? [3, 'https://cdn.invalid/photo', {...data, id, vidbee_item_url: page}]
    : [6, page, {...data, post_id: id}]))
}
`)
  const url = 'https://vk.ru/Fixture_VK'
  for (const category of ['photos', 'videos', 'clips']) {
    manager.map(url, category)
    const result = (await settle(manager, url, category)).categories[category]
    assert.equal(result?.state, 'complete')
    assert.deepEqual(result?.items, [{
      id: '-98765432101_42', author: 'fixture_vk', title: 'Fixture', publishedAt: 123000,
      url: 'https://vk.com/' + category.slice(0,-1) + '-98765432101_42',
      images: category === 'photos' ? 1 : 0, videos: category === 'photos' ? 0 : 1
    }])
  }
})

test('VK JSON mode reports private and throttled responses even on exit zero', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-vk-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const manager = await fakeGalleryDl(root, `
console.error('[vk][error] ' + (process.argv.at(-1).endsWith('fixture_private')
  ? 'AuthRequired: Authentication required.' : 'RateLimited: Too Many Requests.'))
`)
  for (const name of ['private', 'limited']) {
    const url = 'https://vk.com/fixture_' + name
    manager.map(url, 'clips')
    const result = (await settle(manager, url, 'clips')).categories.clips
    assert.equal(result?.state, name === 'private' ? 'auth-required' : 'partial')
    assert.match(result?.error ?? '', name === 'private' ? /^AuthRequired:/ : /^RateLimited:/)
  }
})

test('a VK map cancelled while waiting for admission never starts gallery-dl', async () => {
  const admission = new SourceAdmission()
  const release = admission.tryAcquire('https://vk.com/fixture_vk')
  assert.ok(release)
  const controller = new AbortController()
  let spawned = false
  const pending = mapVkProfile('fixture_vk', 'photos', {
    resolveGalleryDlPath: () => { spawned = true; return 'unused' },
    resolveYtDlpPath: () => 'unused',
    admission
  }, undefined, controller.signal, () => {})
  controller.abort()
  const result = await pending
  release()
  assert.equal(result.complete, false)
  assert.equal(spawned, false)
})

for (const [label, account, segment] of [
  ['the numeric owner', undefined, 'club98765432101'],
  ['the mapped screen name', 'https://vk.com/fixture_vk', 'fixture_vk']
] as const) test(`VK photo completion records the folder for ${label}`, async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-vk-download-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bin = path.join(root, 'fake-gallery')
  await writeFile(bin, `#!${NODE}
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv
const dest = args[args.indexOf('--destination') + 1]
const parts = JSON.parse(args.find(a => a.startsWith('extractor.directory=')).split('=')[1])
const dir = path.join(dest, ...parts)
fs.mkdirSync(dir, {recursive:true})
const file = path.join(dir, 'fixture.jpg')
fs.writeFileSync(file, 'fixture')
for (const phase of ['prepare', 'after']) console.log('__VIDBEE_GDL__\\t' + phase + '\\t' + file)
`, { mode: 0o755 })
  const executor = new GalleryDlExecutor({resolveBinaryPath: () => bin, defaultDownloadDir: root})
  const event = await new Promise<ExecutorFinishEvent>((resolve) => {
    executor.run({
      taskId: 'fixture', attemptId: 'one', attemptNumber: 1,
      input: {kind: 'vk-media', url: 'https://vk.ru/photo-98765432101_42', options: account
        ? { sourceContext: { version: 1, site: 'vk', account } }
        : {}}
    }, {onSpawn() {}, onProgress() {}, onStd() {}, onFinish: resolve})
  })
  assert.equal(event.result.type, 'success')
  const folder = path.join(root, 'VK', segment)
  assert.equal(event.result.output.outputDirectory, folder)
  assert.equal(event.result.output.filePath, path.join(folder, 'fixture.jpg'))
})

test('VK videos that share a title get distinct file names', () => {
  const template = (url: string, filenameStyle: 'pretty' | 'nerdy' | 'classic') => {
    const args = buildDownloadArgs(
      { url, type: 'video' },
      '/downloads',
      { filenameStyle, filenameViaVidBee: false },
      []
    )
    return path.basename(args[args.indexOf('-o') + 1] ?? '')
  }
  for (const url of ['https://vk.com/clip1_2', 'https://vk.ru/video-3_4', 'https://vkvideo.ru/video1_2']) {
    // The id leads, so the whole-path length limit cannot cut it off.
    assert.ok(template(url, 'pretty').startsWith('%(id)s %(title)s'))
    assert.equal(template(url, 'nerdy').split('%(id)s').length, 2)
    assert.ok(template(url, 'classic').startsWith('%(extractor)s_%(id)s'))
  }
  assert.ok(template('https://example.com/vk.com', 'pretty').startsWith('%(title)s'))
})
