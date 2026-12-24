import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { candidates, digest, graphDigest, subject } from './packaged-parties-curation-fixture.mjs'
import { saveDialog } from './packaged-parties-social.mjs'

const dialog = '.party-curation'
const picker = dialog + ' > fieldset > .party-row > select'
const right = '.party-review-grid section:first-child .party-review-fields label:nth-child(3) input'
const lastCandidate = candidates.at(-1)
const details = '.party-review-grid > section:nth-child(2)'
const input = (group, index) =>
  details + ' > .party-review-fields:nth-child(' + group + ') > label:nth-child(' + index + ') input'
const trigger = 'vbx7'
const use = 'Synthetic reader validation'
const captions = id => [trigger + ' observes the café tile ' + id + '.', trigger + ', daylight, tile ' + id]
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'))
const record = (file, data) => fs.writeFile(file, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 })

async function checkGraph(owned, readDb) {
  const work = path.dirname(owned.run)
  const expected = await fs.readFile(path.join(work, 'graph.sha256'), 'utf8')
  const copies = readDb(owned, 'parties.db', db => {
    assert.equal(graphDigest(db), expected, 'Curation changed the seeded social map')
    return db.prepare('SELECT path,sha FROM occurrence JOIN content ON item_id=content.id').all()
  })
  for (const copy of copies) {
    assert.equal(path.dirname(copy.path), path.join(work, 'stills'))
    assert.equal(digest(await fs.readFile(copy.path)), copy.sha, copy.path)
  }
  return { graph: expected, originals: copies.length }
}

export function checkCurationReceipt(target, draft, manifest) {
  assert.equal(draft.receipts.length, 1)
  const [receipt] = draft.receipts
  assert.deepEqual(receipt.manifest, manifest)
  assert.equal(receipt.location, target)
  assert.equal(receipt.partyId, 'P')
  assert.deepEqual(receipt.confirmation, draft.confirmation)
  assert.equal(receipt.confirmation.use, use)
  assert.equal(receipt.confirmation.operator, 'local')
  assert.deepEqual(receipt.reserved, ['F'])
  assert.deepEqual(receipt.sources.map(s => s.itemId), ['A', 'C', 'F'])
  assert.equal(receipt.sources[0].reference, true)
  assert.equal(receipt.sources[0].origins.length, 2)
  assert.equal(receipt.sources[1].groupShot, true)
  assert.equal(manifest.warning, null)
  assert.equal(manifest.trigger, trigger)
  assert.deepEqual(manifest.samples.map(s => s.id), ['A', 'C'])
  assert.deepEqual(receipt.selected.map(s => s.edit.itemId), ['A', 'C'])
  assert.deepEqual(receipt.selected, draft.reviews.filter(row => row.edit.decision === 'train'))
  for (const [index, id] of ['A', 'C'].entries()) {
    const { edit, rendered } = receipt.selected[index]
    const sample = manifest.samples[index]
    assert.deepEqual(edit.crop, { left: 0, top: 0, right: id === 'C' ? 50 : 100, bottom: 100 })
    assert.equal(rendered.sha256, sample.sha256)
    assert.deepEqual([edit.h3, edit.krea], captions(id))
    assert.deepEqual([sample.h3, sample.krea], captions(id))
  }
  assert.deepEqual(receipt.recipes.map(r => r.path).sort(), [
    'h3-image/process-fragment.yaml', 'krea-raw/dataset.toml', 'krea-raw/profile.json', 'krea-raw/prompts.txt'
  ])
  return receipt
}

async function checkExport(target, draft) {
  const manifest = await read(path.join(target, 'manifest.json'))
  const receipt = checkCurationReceipt(target, draft, manifest)
  for (const recipe of receipt.recipes) {
    assert.equal(digest(await fs.readFile(path.join(target, recipe.path))), recipe.sha256)
  }
  for (const sample of manifest.samples) {
    for (const [profile, key] of [['h3-image', 'h3'], ['krea-raw', 'krea']]) {
      const stem = path.join(target, profile, 'train', sample.id)
      const png = await fs.readFile(stem + '.png')
      assert.equal(digest(png), sample.sha256)
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1024, 1024])
      assert.equal(await fs.readFile(stem + '.txt', 'utf8'), sample[key])
    }
  }
}

export async function curationJourney(u, observer, owned, { readDb, party, queue, until, locale, variant }) {
  const c = locale.curation
  const pilot = variant === 'pilot' || variant === 'pilot-restart'
  const restart = variant.endsWith('-restart')
  // The folder pilot names copied files in order and allocates one item per distinct hash.
  const pilotItems = { A: 'item-1', C: 'item-2', F: 'item-5', G: 'item-6', X: 'item-7' }
  const item = id => pilot ? pilotItems[id] : id
  const filename = id => pilot ? 'still-000' + ('ABCDEFGX'.indexOf(id) + 1) + '.png' : id + '.png'
  const expected = pilot ? Object.values(pilotItems) : candidates
  const skipped = pilot ? 'X' : lastCandidate
  const checkEvidence = async () => {
    if (!pilot) return checkGraph(owned, readDb)
    // The closed-profile report checks the graph seal and all file hashes after restart.
    const graph = readDb(owned, 'parties.db', db => graphDigest(db))
    assert.equal(graph, initialGraph)
    return { graph }
  }
  const initialGraph = pilot ? readDb(owned, 'parties.db', db => graphDigest(db)) : undefined
  const root = path.join(owned.run, 'userdata')
  const draft = () => read(path.join(root, 'party-curation', digest(pilot ? 'pilot' : 'P') + '.json'))
  const originalQueue = queue(owned)
  const stats = { variant, candidates: expected.length, previews: [] }
  const heap = async () => (await u.cdp.send('Runtime.getHeapUsage')).usedSize
  await party(u, pilot ? 'Pilot subject' : subject)
  await u.first('.party-gallery .party-tile')
  await checkEvidence()
  stats.heapBefore = await heap()
  await u.evaluate(() => {
    const state = { frames: 0, maxGap: 0 }
    let last = performance.now()
    const frame = () => {
      const now = performance.now()
      state.frames++
      state.maxGap = Math.max(state.maxGap, now - last)
      last = now
      state.handle = requestAnimationFrame(frame)
    }
    window.finishCurationTiming = () => {
      cancelAnimationFrame(state.handle)
      delete window.finishCurationTiming
      return { frames: state.frames, maxGapMs: state.maxGap }
    }
    frame()
  })
  const click = label => u.click(label, { scope: dialog })
  const ready = async id => until('decoded preview for ' + id, () => u.evaluate(name => {
    const img = document.querySelector('.party-review-image img')
    return img?.alt === name && img.complete && img.naturalWidth > 0
  }, filename(id)))
  await u.expand('.party-tools-toggle')
  const openAt = performance.now()
  await u.click(c.title, { scope: '.party-page' })
  await u.first(picker)
  await ready('A')
  stats.openToFirstPreviewMs = performance.now() - openAt
  assert.deepEqual(await u.evaluate(sel => Array.from(document.querySelector(sel).options, o => o.value), picker), expected)
  await u.expectText(dialog, '/' + filename('A'))
  await u.expectText(dialog, '/' + filename('B'))
  const select = async id => {
    const start = performance.now()
    await u.select(picker, item(id))
    await ready(id)
    stats.previews.push({ id, ms: performance.now() - start })
  }
  const save = async (id, action) => {
    await click(c[action])
    await until(id + ' saved as ' + action, () => u.evaluate((selector, id, label) => {
      const e = document.querySelector(selector)
      return e && !e.matches(':disabled') && e.value === id && e.selectedOptions[0].textContent.includes(label)
    }, picker, item(id), c.decision[action]))
    await ready(id)
  }
  const fillTraining = async id => {
    if (id === 'A') {
      await u.field(input(1, 1), trigger)
      await u.field(input(1, 2), use)
    }
    await u.field(input(2, 1), 'studio-' + id)
    await u.field(input(2, 2), 'portrait')
    await u.field(input(2, 3), 'blue')
    await u.select(details + ' select', id === 'A' ? 'front' : 'quarter')
    const [h3, krea] = captions(id)
    await u.field(details + ' > label:nth-child(3) textarea', h3)
    await u.field(details + ' > label:nth-child(4) textarea', krea)
    await save(id, 'train')
  }
  const capture = async (name, width, height) => {
    await u.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await u.evaluate(async selector => {
      document.querySelector(selector).scrollTop = 0
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }, dialog)
    const box = await u.evaluate(selector => {
      const el = document.querySelector(selector)
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, overflow: el.scrollWidth - el.clientWidth }
    }, dialog)
    await u.screenshot(name)
    assert(box.left >= 0 && box.right <= width && box.overflow <= 1, JSON.stringify(box))
  }
  if (!restart) {
    await select(skipped)
    await u.expectText(dialog, c.quality)
    await save(skipped, 'skip')
    await select('A')
    await fillTraining('A')
    await u.expectText(dialog, c.warning)
    await select('G')
    await save('G', 'review')
    await u.expectText(dialog, c.duplicate)
    await select('F')
    await save('F', 'evaluate')
    await select('C')
    if (pilot) {
      assert(!(await u.text(dialog)).includes(c.group))
    } else {
      await u.expectText(dialog, c.group)
      const references = '.party-review-grid section:first-child select'
      const before = await draft()
      assert.deepEqual(await u.evaluate(sel => Array.from(document.querySelector(sel).options, o => o.value), references),
        ['', 'A', 'G', 'X000'])
      for (const id of ['A', 'G', 'X000']) {
        await u.select(references, id)
        await u.first('img.party-review-reference[alt="' + filename(id) + '"]')
      }
      assert.deepEqual(await draft(), before)
      await checkEvidence()
    }
    await u.expectText(dialog, '2048 × 1024')
    await u.field(right, '50')
    await u.expectText(dialog, '1024 × 1024')
    await ready('C')
    if (!pilot) {
      await capture('comparison-narrow', 680, 750)
      assert(await u.evaluate(() => {
        const images = [...document.querySelectorAll('.party-comparison img')]
        return images.length === 4 && images.every(img => img.complete && img.naturalWidth > 0) &&
          images[0].getBoundingClientRect().top === images[1].getBoundingClientRect().top
      }))
    }
    await capture('crop', 1280, 820)
    await fillTraining('C')
    await u.expectText(dialog, c.confirm)
    assert(!(await u.text(dialog)).includes(c.warning))
    await capture('narrow', 680, 750)
    const saved = await draft()
    assert.equal(saved.confirmation, null)
    assert.deepEqual(saved.receipts, [])
    await record(path.join(owned.run, 'saved.json'), saved)
  } else {
    const saved = await read(path.join(owned.run, '..', pilot ? 'pilot' : 'curation', 'saved.json'))
    assert.deepEqual(await draft(), saved, 'Restart lost the saved reviews')
    for (const [id, action] of [['A', 'train'], ['C', 'train'], ['F', 'evaluate'], ['G', 'review'], [skipped, 'skip']]) {
      assert(await u.evaluate((selector, id, label) => Array.from(document.querySelector(selector).options)
        .some(o => o.value === id && o.textContent.includes(label)), picker, item(id), c.decision[action]))
    }
    await select('C')
    assert.equal(await u.evaluate(sel => document.querySelector(sel).value, right), '50')
    assert.deepEqual(await u.evaluate(() => Array.from(document.querySelectorAll('.party-curation textarea'), t => t.value)), captions('C'))
    await u.expectText(dialog, '1024 × 1024')
    await u.expectText(dialog, c.confirm)
    assert.equal(await u.count(dialog, 'button:disabled', c.export), 1)
    if (pilot) {
      await u.expectText(dialog, c.selection + ' · 2 / 5')
      assert(!(await u.text(dialog)).includes(c.warning))
      assert.equal(await u.evaluate(selector => document.querySelector(selector).checked,
        dialog + ' input[type=checkbox]'), false)
      await u.screenshot('resumed')
    } else {
      const target = path.join(owned.run, 'home', 'still-pair')
      await u.click(null, { selector: dialog + ' input[type=checkbox]' })
      await u.screenshot('confirmation')
      await click(c.export)
      await saveDialog(owned, until, target)
      await u.expectText(dialog, target)
      await checkExport(target, await draft())
      await u.evaluate(selector => document.querySelector(selector).lastElementChild.scrollIntoView({ block: 'end' }), dialog + ' > fieldset')
      await u.screenshot('receipt')
    }
  }
  stats.heapAfter = await heap()
  stats.frames = await u.view('window.finishCurationTiming()')
  assert.deepEqual(queue(owned), originalQueue)
  const audit = await observer.read()
  observer.check(audit)
  for (const method of ['Parties.Curate', 'Parties.PreviewCrop']) assert(audit.methods.includes(method), method)
  await record(path.join(owned.run, 'curation.json'), { ...stats, ...await checkEvidence() })
}
