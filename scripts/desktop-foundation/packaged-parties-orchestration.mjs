import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { accounts, ids, posts } from './packaged-parties-fixture.mjs'

// Leave a backlog even when the offline downloader fails immediately.
const total = 128
const images = Array.from({ length: total }, (_, i) => {
  const id = String(73000 + i)
  return { id, url: accounts.x + '/status/' + id }
})

export async function createOrchestrationSeed(work, main) {
  const seed = path.join(work, 'orchestration-seed')
  await fs.cp(main.seed, seed, { recursive: true, force: false, errorOnExist: true })
  const file = path.join(seed, 'social-profiles/x-northline.json')
  const profile = JSON.parse(await fs.readFile(file, 'utf8'))
  const media = profile.categories.media
  const sample = media.items.find(item => item.id === posts.missing)
  assert.equal(sample.images, 1)
  media.items = [
    ...media.items.filter(item => item !== sample),
    ...images.map(image => ({ ...sample, ...image })),
    { ...sample, id: '74000', url: accounts.x + '/status/74000', images: 0, videos: 1 }
  ]
  await fs.writeFile(file, JSON.stringify(profile))
  return seed
}

export async function orchestrationJourney(u, observer, owned, {
  readDb, until, queue, createParty, link, refresh, fill, party, locale, variant
}) {
  const restart = variant === 'orchestration-restart'
  const env = await fs.readFile('/proc/' + owned.appPid + '/environ', 'utf8')
  assert(env.split('\0').includes('GALLERY_DL_PATH=/usr/bin/false'))
  const selector = key => `[data-testid="downloads-${key}"]`
  const click = key => u.click(null, { selector: selector(key) })
  const batch = selector('batch')
  const batchId = () => u.view(`document.querySelector('${batch}').dataset.id`)
  const receipt = path.join(path.dirname(owned.run), 'orchestration', 'batch.json')
  const admissions = () => readDb(owned, 'vidbee.db', db => db.prepare(
    "SELECT id,kind,json_extract(input_json,'$.url') url FROM tasks ORDER BY id"
  ).all().filter(row => !Object.values(ids).includes(row.id)))
  const before = queue(owned)
  const initial = admissions()
  if (restart) {
    const closed = JSON.parse(await fs.readFile(path.join(owned.run, 'closed-queue.json'), 'utf8'))
    assert.deepEqual(before.tasks.map(row => row.id), closed, 'Startup must not admit more work')
    assert(initial.length > 0 && initial.length < total)
    await party(u, 'Northline')
  } else {
    assert.equal(before.tasks.length, 4)
    assert.equal(initial.length, 0)
    await createParty(u, 'Northline', 'collective')
    await refresh(u)
    await link(u, { paste: accounts.x })
    await refresh(u)
  }
  await until('Party library', async () => (await observer.read()).methods.includes('Parties.Library'))
  await u.expand('.party-tools-toggle')
  await click('open')
  if (!restart) {
    await u.select(selector('media'), 'image')
    await click('preview')
    await u.first(selector('review'))
    await u.expectText(selector('start'), fill(locale.partyDownloads.start, { total }))
    await u.screenshot('orchestration-preview')
    const preview = await observer.read()
    observer.check(preview)
    assert(preview.methods.includes('Parties.PreviewDownloads'))
    assert(!preview.methods.includes('Parties.StartDownloads'))
    assert.equal(await u.count(null, batch), 0)
    assert.deepEqual(queue(owned), before, 'Preview must leave the queue unchanged')
    await click('start')
  } else {
    const saved = JSON.parse(await fs.readFile(receipt, 'utf8'))
    await u.first(batch + '[data-phase="paused"]')
    await u.expectText(batch, locale.partyDownloads.reason_interrupted)
    assert.equal(await batchId(), saved.id)
    for (const row of saved.admitted) assert(initial.some(item => item.id === row.id))
    await u.screenshot('orchestration-restored')
    assert.deepEqual(admissions(), initial, 'Restored batch must wait for explicit resume')
    await click('resume')
  }

  await u.first(batch + '[data-phase="running"]')
  assert.equal(await u.count(null, batch), 1)
  const id = await batchId()
  assert(id)
  const admitted = await until('new social task admitted', () => {
    const rows = admissions()
    return rows.length > initial.length && rows
  }, restart ? 90_000 : 15_000) // Four in-flight tasks may still be backing off after restart.
  // Mapping canonicalizes X URLs to /i/web/status/<id>. The queue keeps the provider URL.
  const tasks = readDb(owned, 'parties.db', db => db.prepare(
    "SELECT task,state,json_extract(candidate,'$.post') post FROM download_item WHERE batch=? ORDER BY post"
  ).all(id))
  assert.deepEqual(tasks.map(item => item.post), images.map(image => image.id))
  assert(tasks.some(item => item.state === 'pending'), 'Expected a backlog at shutdown')
  for (const row of admitted) {
    assert.equal(row.kind, 'social-media')
    const item = tasks.find(item => item.task === row.id)
    assert(item, 'Unexpected task outside the reviewed batch')
    assert.equal(row.url, accounts.x + '/status/' + item.post)
  }
  const audit = await observer.read()
  observer.check(audit)
  assert(audit.methods.includes('Parties.DownloadBatches'))
  assert.equal(audit.methods.filter(method => method === 'Parties.StartDownloads').length, restart ? 0 : 1)
  assert.equal(audit.methods.filter(method => method === 'Parties.ControlDownloads').length, restart ? 1 : 0)
  await fs.writeFile(path.join(owned.run, 'batch.json'), JSON.stringify({ id, admitted }), { flag: 'wx', mode: 0o600 })
  await u.screenshot(restart ? 'orchestration-resumed' : 'orchestration-running')
  // Wait for a quiet retry interval so the native active-transfer quit prompt
  // does not race the owned quit request. Keep the first batch running for restart.
  if (restart) {
    await click('pause')
    await u.first(batch + '[data-phase="paused"]')
  }
  await until('offline downloader idle before quit', () => readDb(owned, 'vidbee.db', db =>
    db.prepare("SELECT count(*) n FROM tasks WHERE status IN ('queued','running','processing') OR (status='retry-scheduled' AND next_retry_at < ?)").get(Date.now() + 700).n === 0
  ), 30_000)
}
