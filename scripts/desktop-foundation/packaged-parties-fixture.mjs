import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../', import.meta.url))
// The manifest receives a new file during the index journey. Its synthetic
// completion must fall after the desktop session starts to exercise image naming.
const now = Date.now() + 60 * 60 * 1000
export const accounts = {
  x: 'https://x.com/northline',
  instagram: 'https://www.instagram.com/northline/'
}
export const ids = { stage: 'party-stage', recap: 'party-recap', video: 'party-video', audio: 'party-audio' }
export const names = {
  a: 'A-stage.png',
  b: 'B-second-member.png',
  z: 'Z-unrelated.png',
  recap: 'A-recap-copy.png',
  video: 'C-soundcheck.webm',
  audio: 'D-audio.wav',
  extra: 'A-arriving-copy.png'
}
export const posts = { stage: '42001', video: '42002', audio: '42003', missing: '42004', recap: 'ReCap42' }
const stageMembers = [
  [`twitter:${posts.stage}:1:image`, names.a],
  [`twitter:${posts.stage}:2:image`, names.b],
  [`twitter:${posts.stage}9:1:image`, names.z]
]

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (value) => JSON.stringify(value, null, 2) + '\n'
const xPost = (id) => `${accounts.x}/status/${id}`
// The video library groups completed videos before Parties sees them.
export const mediaPath = (media, name) => name === names.video
  ? path.join(media, path.parse(name).name, name) : path.join(media, name)
const igPost = (id) => `https://www.instagram.com/p/${id}/`

async function ddl(file, name) {
  const source = await fs.readFile(path.join(repo, 'packages/db/src', file + '.ts'), 'utf8')
  const sql = source.split(`export const ${name} = \``)[1]?.split('`')[0]
  assert(sql && !sql.includes('${'), `Missing literal DDL ${name}`)
  return sql
}

function insert(db, table, values) {
  const columns = Object.keys(values)
  db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
    .run(...Object.values(values))
}

async function putJson(seed, file, value) {
  const target = path.join(seed, file)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, json(value), { flag: 'wx', mode: 0o600 })
}

export async function verifyOriginals(fixture, read = fs.readFile) {
  for (const [file, { bytes, sha256 }] of Object.entries(fixture.originals)) {
    const current = await read(file)
    assert.equal(current.length, bytes, `Original size changed: ${file}`)
    assert.equal(digest(current), sha256, `Original bytes changed: ${file}`)
  }
}

function manifest(file, media, rows) {
  const db = new DatabaseSync(file)
  try {
    db.exec('CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT NOT NULL)')
    const add = db.prepare('INSERT INTO assets VALUES (?, ?)')
    for (const [id, name] of rows) add.run(id, path.join(media, name))
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  } finally {
    db.close()
  }
}

export async function addPreviewCopy(fixture) {
  const extra = path.join(fixture.media, names.extra)
  await fs.copyFile(path.join(fixture.media, names.a), extra, fs.constants.COPYFILE_EXCL)
  const next = fixture.manifest + '.next'
  manifest(next, fixture.media, [...stageMembers, [`twitter:${posts.stage}:3:image`, names.extra]])
  await fs.chmod(next, 0o400)
  await fs.rename(next, fixture.manifest)
  return extra
}

export async function createFixture(work, variant, encode) {
  assert(['main', 'negative'].includes(variant))
  const root = path.join(work, variant)
  const seed = path.join(root, 'seed')
  const media = path.join(root, 'media')
  const manifestFile = path.join(root, 'stage.sqlite')
  const negative = variant === 'negative'
  await fs.mkdir(root, { mode: 0o700 })
  await fs.mkdir(seed, { mode: 0o700 })
  await fs.mkdir(media, { mode: 0o700 })
  await fs.mkdir(path.dirname(mediaPath(media, names.video)), { mode: 0o700 })
  const generate = async (name, input, args) =>
    encode(['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', input,
      '-map_metadata', '-1', ...args, mediaPath(media, name)])
  for (const [name, color] of [[names.a, 'red'], [names.b, 'blue'], [names.z, 'green']]) {
    await generate(name, `color=${color}:s=96x64:r=1`, ['-frames:v', '1', '-threads', '1', '-update', '1'])
  }
  await fs.copyFile(path.join(media, names.a), path.join(media, names.recap))
  // Home and Subscriptions resolve favicons before the test can leave their
  // lists. Give the real thumbnail cache a local hit for every fixture site.
  await fs.mkdir(path.join(seed, 'thumbnails'), { mode: 0o700 })
  for (const site of ['x.com', 'instagram.com', 'youtube.com', 'feed.invalid', 'fansly.com']) {
    const key = createHash('sha1').update('https://' + site + '/favicon.ico').digest('hex')
    await fs.copyFile(path.join(media, names.z), path.join(seed, 'thumbnails', key + '.png'))
  }
  // The synthetic figure enters after the first second. Review applies to the whole video.
  await generate(names.video, 'testsrc2=size=160x96:rate=12:duration=3', [
    '-vf', "drawbox=x=72:y=18:w=16:h=16:c=white:t=fill:enable='gte(t,1.6)',drawbox=x=61:y=36:w=38:h=49:c=white:t=fill:enable='gte(t,1.6)'",
    '-c:v', 'libvpx-vp9', '-threads', '1', '-pix_fmt', 'yuv420p'
  ])
  await generate(names.audio, 'sine=frequency=330:sample_rate=16000:duration=2', ['-c:a', 'pcm_s16le'])
  manifest(manifestFile, media, stageMembers)
  await fs.chmod(manifestFile, 0o400)

  await putJson(seed, 'config.json', {
    language: 'en', theme: 'light', launchAtLogin: false, lastSeenWhatsNew: 'ai-transcripts',
    // With automatic transcription off, this also disables the local ASR model
    // downloader's idle retries. Any network work after startup fails this journey.
    autoTranscribeAfterDownload: false, transcriptionProvider: 'cloud', downloadPath: media, maxConcurrentDownloads: 1
  })
  // The ordinary transcript composer reads the selected model's capabilities.
  // Resolve them locally without a Cloud lookup or an inference server.
  await putJson(seed, 'ai.json', {
    activeProviderId: 'offline',
    providers: [{
      id: 'offline', presetId: 'ollama', name: 'Offline', modelId: 'fixture',
      baseUrl: 'http://127.0.0.1:1/v1', apiKeySealed: '', createdAt: now, updatedAt: now
    }]
  })
  const igItems = negative
    ? [{ id: 'stage', url: igPost('Stage42'), assetCount: 2 }]
    : [{ id: 'recap', url: igPost(posts.recap), assetCount: 1 }]
  const igCount = igItems.reduce((sum, item) => sum + item.assetCount, 0)
  await putJson(seed, 'instagram-profiles/northline.json', {
    inspectionId: 'northline-fixture', expiresAt: 4_102_444_800_000, complete: true,
    profile: { username: 'northline', profileUrl: accounts.instagram },
    categories: [{ category: 'posts', state: 'ready', sourceCount: igItems.length, assetCount: igCount, items: igItems }],
    totalSourceCount: igItems.length, totalAssetCount: igCount
  })
  const social = (id, images, videos) => ({
    id, url: xPost(id), author: 'northline', images, videos, publishedAt: now
  })
  await putJson(seed, 'social-profiles/x-northline.json', {
    platform: 'x', profileUrl: accounts.x, owner: 'northline', updatedAt: now,
    categories: { media: { state: 'complete', items: [
      social(posts.stage, 2, 0), social(posts.video, 0, 1), social(posts.missing, 1, 0)
    ] } }
  })
  await putJson(seed, 'fansly-profiles/fixture_studio.json', {
    profileUrl: 'https://fansly.com/fixture_studio', username: 'fixture_studio',
    state: 'complete', updatedAt: now, pages: 1,
    items: [{ id: '42', postId: '123', category: 'photos', state: 'available' }]
  })

  const db = new DatabaseSync(path.join(seed, 'vidbee.db'))
  try {
    const migrations = path.join(repo, 'apps/desktop/resources/drizzle')
    for (const entry of (await fs.readdir(migrations)).sort()) {
      db.exec(await fs.readFile(path.join(migrations, entry, 'migration.sql'), 'utf8'))
    }
    db.exec(await ddl('task-queue', 'TASK_QUEUE_DDL_V1'))
    db.exec(await ddl('subscriptions', 'SUBSCRIPTIONS_DDL_V2'))
    const v3 = await fs.readFile(path.join(repo, 'packages/db/src/subscriptions.ts'), 'utf8')
    const columns = v3.split('export const SUBSCRIPTIONS_V3_COLUMNS = [')[1].split('] as const')[0]
    for (const [, column, type] of columns.matchAll(/\["(\w+)", "([^"]+)"\]/g)) {
      db.exec(`ALTER TABLE subscriptions ADD COLUMN ${column} ${type}`)
    }
    db.exec('ALTER TABLE subscription_items ADD COLUMN task_id TEXT')
    for (let version = 1; version <= 4; version++) {
      db.exec(await ddl('transcripts', `TRANSCRIPT_DDL_V${version}`))
      db.exec(await ddl('prompt-runs', `PROMPT_RUN_DDL_V${version}`))
    }
    const task = async (id, kind, url, title, name, timestamp, more = {}, input = {}) => {
      const filePath = mediaPath(media, name)
      const { size } = await fs.stat(filePath)
      insert(db, 'tasks', {
        id, kind, status: 'completed', prev_status: 'running', entered_status_at: timestamp,
        priority: 0, group_key: 'party-fixture', attempt: 1, max_attempts: 1,
        created_at: timestamp - 1000, updated_at: timestamp,
        input_json: json({ kind, url, title, ...input }),
        output_json: json({ filePath, size, durationMs: kind === 'video' ? 3000 : null, sha256: null, ...more })
      })
    }
    await task(ids.stage, 'social-media', negative ? igPost('Stage42') : xPost(posts.stage),
      'Stage set', names.a, now + 4000, negative ? { fileCount: 2 } : {
        fileCount: 2,
        collectionSummary: {
          posts: 1, images: 2, videos: 0, downloaded: 2, existing: 0, failed: 0,
          totalSize: 1, reason: 'exhausted', manifestPath: manifestFile, startedAt: now
        }
      })
    if (!negative) {
      await task(ids.recap, 'social-media', igPost(posts.recap), 'Show recap', names.recap, now + 1000)
      await task(ids.video, 'video', xPost(posts.video), 'Soundcheck', names.video, now + 3000, {},
        { options: { type: 'video', title: 'Soundcheck', duration: 3 } })
      // The task URL names the original poster. Use the account and listing
      // captured at admission, since a subscription can be edited later.
      await task(ids.audio, 'audio', xPost(posts.audio), 'Fixture audio', names.audio, now + 2000, {}, {
        subscriptionId: 'fixture-audio-profile',
        options: { sourceContext: {
          version: 1, site: 'x', account: 'https://x.com/audio_fixture', listing: 'media', post: posts.audio
        } }
      })
      insert(db, 'transcripts', {
        id: 'party-transcript', download_task_id: ids.video, transcription_task_id: 'party-transcription-task',
        result_kind: 'transcript', model_version: 'fixture', asr_tier: 'minimal', language: 'en',
        source_file_path: mediaPath(media, names.video), source_kind: 'asr', created_at: now, updated_at: now
      })
      insert(db, 'transcript_segments', {
        id: 'party-segment', transcript_id: 'party-transcript', start_ms: 0, end_ms: 1800,
        text: 'This is a synthetic soundcheck.', sort_index: 0
      })
      insert(db, 'transcript_prompt_runs', {
        download_id: ids.video, prompt_id: 'overview', status: 'completed',
        text: 'The musicians checked their instruments.', created_at: now, updated_at: now
      })
    }
    for (const [id, title, url, kind, platform] of [
      ['fixture-x', 'Fixture X profile', accounts.x, 'profile', 'x'],
      ['fixture-rss', 'Fixture RSS feed', 'https://feed.invalid/parties.xml', 'feed', 'youtube'],
      ['fixture-audio-profile', 'Fixture audio profile', 'https://x.com/audio_fixture', 'profile', 'x']
    ]) {
      insert(db, 'subscriptions', {
        id, title, source_url: url, feed_url: url, platform, source_kind: kind,
        keywords: '[]', tags: '[]', only_latest: 0, enabled: 0, status: 'idle', auto_download: 0,
        created_at: now, updated_at: now
      })
    }
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }

  const originals = {}
  for (const name of [names.a, names.b, names.recap, names.video, names.audio, names.z]) {
    const file = mediaPath(media, name)
    const buffer = await fs.readFile(file)
    originals[file] = { bytes: buffer.length, sha256: digest(buffer) }
  }
  assert.deepEqual(originals[path.join(media, names.a)], originals[path.join(media, names.recap)])
  assert.notEqual(originals[path.join(media, names.a)].sha256, originals[path.join(media, names.b)].sha256)
  const fixture = { root, seed, media, manifest: manifestFile, originals, variant }
  await fs.writeFile(path.join(root, 'fixture.json'), json(fixture), { flag: 'wx', mode: 0o600 })
  return fixture
}
