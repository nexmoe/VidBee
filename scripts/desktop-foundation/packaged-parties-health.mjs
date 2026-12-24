import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { copyWithComment, digest } from './packaged-parties-curation-fixture.mjs'
import { accounts, ids, names, posts } from './packaged-parties-fixture.mjs'

const filename = 'health-recap.png'
const disposable = work => path.join(work, 'main', 'media', filename)

// A byte-identical recap would still be covered by the stage post's first image.
export async function createHealthSeed(work, main) {
  const seed = path.join(work, 'health-seed')
  await fs.cp(main.seed, seed, { recursive: true, force: false, errorOnExist: true })
  const copy = copyWithComment(await fs.readFile(path.join(main.media, names.recap)), 'health')
  await fs.writeFile(disposable(work), copy, { flag: 'wx', mode: 0o600 })
  const db = new DatabaseSync(path.join(seed, 'vidbee.db'))
  try {
    const update = db.prepare(`UPDATE tasks SET output_json=json_set(output_json,'$.filePath',?,'$.size',?)
      WHERE id=? AND status='completed' AND kind='social-media'`)
    assert.equal(update.run(disposable(work), copy.length, ids.recap).changes, 1)
  } finally {
    db.close()
  }
  return seed
}

export async function healthJourney(u, observer, owned, {
  readDb, until, queue, createParty, link, refresh, galleryNames, fill, party, rail, locale, variant
}) {
  const restart = variant === 'health-restart'
  const h = locale.partyHealth
  const before = queue(owned)
  assert.equal(before.tasks.length, 4)
  const file = disposable(path.dirname(owned.run))
  const selector = key => `[data-testid="health-${key}"]`
  const click = key => u.click(null, { selector: selector(key) })
  const count = (state, expected) => until(`${expected} ${state} posts`, async () =>
    await u.text(selector('filter-' + state) + ' strong') === String(expected))

  if (!restart) {
    await createParty(u, 'Northline', 'collective')
    await refresh(u)
    await link(u, { paste: accounts.instagram })
    await refresh(u)
    await galleryNames(u, [filename])
    await u.expand('.party-tools-toggle')
    await click('open')
    await count('present', 1)
    await count('missing', 0)
    assert.equal(await fs.realpath(file), file)
    const indexed = readDb(owned, 'parties.db', db => db.prepare(
      'SELECT sha FROM occurrence JOIN content ON content.id=item_id WHERE path=? AND current=1 AND available=1'
    ).get(file))
    assert.equal(indexed.sha, digest(await fs.readFile(file)))
    await fs.unlink(file)
    await click('start')
  } else {
    await assert.rejects(fs.stat(file), { code: 'ENOENT' })
    await party(u, 'Northline')
    await until('reopened Party library', async () => (await observer.read()).methods.includes('Parties.Library'))
    await rail(u, locale.partyAccounts.nav)
    await u.first('.party-directory-heading')
    await u.expand('.party-tools-toggle')
    await click('open')
    await u.expectText('.party-health-panel h3', h.global)
  }
  await u.expectText('.party-health-progress', h.complete)
  await u.expectText('.party-health-progress', fill(h.progress, { checked: 1, total: 1 }))
  await count('missing', 1)
  await count('present', 0)
  await u.screenshot('health-scan')
  if (restart) {
    for (const level of ['party', 'account', 'source']) {
      await u.first(selector('sources'))
      if (!await u.count(null, 'details[open] > ' + selector('sources'))) await click('sources')
      const label = await u.view(`document.querySelector('${selector(level)}').getAttribute('aria-label')`)
      await click(level)
      await u.expectText('.party-health-panel h3', label.split(' · ').slice(1).join(' · '))
      await count('missing', 1)
    }
  }
  await click('filter-missing')
  await u.expectText('.party-health-row p strong', posts.recap)
  await click('post')
  await u.expectText('.party-health-panel h3', posts.recap)
  await u.click(null, { selector: '.party-health-row details > summary' })
  await click('member')
  await u.expectText('.party-health-panel h3', filename)
  await click('preview')
  await u.expectText(selector('apply'), h.apply + ' · 1')
  await u.screenshot('health-preview')
  assert.deepEqual(queue(owned), before, 'Scan and preview must not enqueue recovery')
  const observed = await observer.read()
  observer.check(observed)
  assert(observed.methods.includes('Parties.PreviewRecovery'))
  assert.equal(observed.methods.includes('Parties.ScanHealth'), !restart)
  assert(!observed.methods.includes('Parties.ApplyRecovery'))
  if (!restart) {
    await u.click(locale.parties.cancel, { scope: '[role=dialog]:has([data-testid="health-apply"])' })
    await until('dismissed recovery confirmation', async () => !await u.count(null, selector('apply')))
    assert.deepEqual(queue(owned), before)
    return
  }

  // The launcher routes gallery-dl to /usr/bin/false. Prove admission only.
  await click('apply')
  await u.expectText(selector('result'), fill(h.result, { admitted: 1, skipped: 0, failed: 0 }))
  await u.screenshot('health-result')
  const retries = readDb(owned, 'vidbee.db', db => db.prepare(
    "SELECT id FROM tasks WHERE kind='social-media' AND json_extract(input_json,'$.url')=? AND json_extract(input_json,'$.options.recoveryOf')=?"
  ).all(`https://www.instagram.com/p/${posts.recap}/`, ids.recap))
  assert.equal(retries.length, 1)
  const after = queue(owned)
  assert.deepEqual({ ...after, tasks: after.tasks.filter(task => task.id !== retries[0].id) }, before)
  const applied = await observer.read()
  observer.check(applied)
  assert.equal(applied.methods.filter(method => method === 'Parties.ApplyRecovery').length, 1)
}
