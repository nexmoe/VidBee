import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { measureJourney } from './packaged-parties-measure.mjs'
import { socialJourney } from './packaged-parties-social.mjs'
import { mainInspector } from './inspector.mjs'
import { rpcChannels, summarizeFrame, summarizeSubscriptionRows } from './binding-trace.mjs'
import { accounts, addPreviewCopy, ids, mediaPath, names, posts, verifyOriginals } from './packaged-parties-fixture.mjs'

const renderer = 'vidbee://renderer/index.html'
const l = JSON.parse(await fs.readFile(new URL('../../packages/i18n/src/locales/en.json', import.meta.url), 'utf8'))
const p = l.parties
const a = l.partyAccounts
const h = l.history
const dialog = '[role="dialog"]'
const page = '.party-page'
const stage = '.party-stage'
const inspector = '.party-inspector'
const gallery = '.party-gallery .party-tile'
const tabs = '.party-tabs'
const control = 'button, a, [role="menuitem"]'
const normalize = (value) => value.replace(/\s+/g, ' ').trim()
const fill = (copy, fields) => copy.replace(/{{(\w+)}}/g, (_, key) => String(fields[key]))

async function until(label, operation, timeout = 15_000) {
  const end = Date.now() + timeout
  do {
    const value = await operation()
    if (value) return value
    await delay(70)
  } while (Date.now() < end)
  throw new Error(`Timed out waiting for ${label}`)
}

async function targets() {
  const response = await fetch('http://127.0.0.1:9230/json/list', { signal: AbortSignal.timeout(4000) })
  assert(response.ok)
  return (await response.json()).filter((target) => target.type === 'page' &&
    target.url.split('#')[0] === renderer)
}

async function connect(target, width = 1280, height = 820) {
  const address = new URL(target.webSocketDebuggerUrl)
  assert.equal(address.origin, 'ws://127.0.0.1:9230')
  assert.equal(address.pathname, `/devtools/page/${target.id}`)
  const socket = new WebSocket(address)
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
      setTimeout(() => reject(new Error('Renderer CDP open deadline')), 5000).unref()
    })
  } catch (error) {
    socket.close()
    throw error
  }
  let sequence = 0
  let recording
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    if (recording && message.method === 'HeapProfiler.addHeapSnapshotChunk') {
      recording.push(message.params.chunk)
      return
    }
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) request.reject(new Error(JSON.stringify(message.error)))
    else request.resolve(message.result)
  })
  socket.addEventListener('close', () => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer)
      reject(new Error('Renderer CDP closed'))
    }
    pending.clear()
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    const deadline = new Error(`Renderer CDP deadline: ${method}`)
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(deadline)
    }, 8000)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const view = async (expression) => checked(await send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true
  }))
  const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false
  })
  await resize(width, height)
  const snapshot = async (output) => {
    assert(!recording)
    recording = []
    try {
      await send('HeapProfiler.takeHeapSnapshot', {reportProgress:false})
      assert(recording.length > 0)
      await fs.writeFile(output, recording.join(''), {flag:'wx',mode:0o600})
    } finally {
      recording = undefined
    }
  }
  return { send, view, resize, snapshot, close: () => socket.close() }
}

function checked(response) {
  assert(!response.exceptionDetails, response.exceptionDetails?.exception?.description ??
    JSON.stringify(response.exceptionDetails))
  return response.result.value
}

// Resolve and measure at event time. Wait through async resources and React paints.
function locate(scope, selector, name, prefix) {
  const root = scope ? document.querySelector(scope) : document
  return [...(root?.querySelectorAll(selector) ?? [])].filter((node) => {
    if (!node.getClientRects().length || getComputedStyle(node).visibility !== 'visible') return false
    const label = (node.getAttribute('aria-label') || node.textContent || '').replace(/\s+/g, ' ').trim()
    return name === null || (prefix ? label.startsWith(name) : label === name)
  })
}

function ui(cdp, run) {
  const evaluate = (fn, ...args) => cdp.view(`(${fn})(${args.map((value) => JSON.stringify(value)).join(',')})`)
  const query = (scope, selector, name = null, prefix = false) =>
    `(${locate})(${JSON.stringify(scope)},${JSON.stringify(selector)},${JSON.stringify(name)},${prefix})`
  const node = (scope, selector, name, prefix) => `${query(scope, selector, name, prefix)}[0]`
  const count = (scope, selector, name, prefix) => cdp.view(`${query(scope, selector, name, prefix)}.length`)
  const text = (selector) => cdp.view(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`)
  const expectText = (selector, value) => until(JSON.stringify(value), async () =>
    normalize(await text(selector)).includes(normalize(value)))
  const first = async (selector, scope = null) => until(selector, () => count(scope, selector))
  const click = async (name, { scope = null, selector = control, prefix = false, index = 0 } = {}) => {
    const position = () => cdp.view(`(() => {
      const el = ${query(scope, selector, name, prefix)}[${index}]
      if (!el || el.matches(':disabled,[aria-disabled="true"]')) return null
      const panel = el.closest('[role=dialog], [role=menu], [role=listbox]')
      if (panel && (panel.matches('[data-starting-style],[data-ending-style]') ||
        panel.getAnimations().some(animation => animation.playState === 'running'))) return null
      el.scrollIntoView({block:'center',inline:'nearest'})
      const rect = el.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      const hit = document.elementFromPoint(x, y)
      return hit && el.contains(hit) ? {x,y} : null
    })()`)
    const points = await until(name ?? selector, async () => {
      const before = await position()
      if (!before) return null
      await delay(55)
      const after = await position()
      return before.x === after?.x && before.y === after?.y ? after : null
    })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...points })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...points })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...points })
  }
  const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
    const params = { key, windowsVirtualKeyCode, modifiers }
    // Chromium uses character events for Enter and Space activation.
    const down = key === 'Enter' ? { type: 'keyDown', text: '\r', code: 'Enter' }
      : key === ' ' ? { type: 'keyDown', text: ' ', code: 'Space' } : { type: 'rawKeyDown' }
    await cdp.send('Input.dispatchKeyEvent', { ...down, ...params })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params })
  }
  const field = async (selector, value) => {
    await first(selector)
    assert(await evaluate((selector) => {
      const input = document.querySelector(selector)
      if (input.disabled) return false
      input.focus()
      input.select()
      return true
    }, selector))
    await cdp.send('Input.insertText', { text: value })
  }
  const select = async (selector, value) => {
    await first(selector)
    assert(await evaluate((selector, value) => {
      const input = document.querySelector(selector)
      if (![...input.options].some((option) => option.value === value)) return false
      input.value = value
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    }, selector, value))
  }
  const screenshot = async (name) => {
    assert.match(name, /^[a-z0-9-]+$/)
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    await fs.writeFile(path.join(run, `${name}.png`), Buffer.from(data, 'base64'), { flag: 'wx', mode: 0o600 })
  }
  const expand = async (selector) => {
    if (!await count(null, selector + '[aria-expanded="false"]')) return
    await click(null, { selector })
    await first(selector + '[aria-expanded="true"]')
  }
  return { cdp, evaluate, view: cdp.view, node, count, text, expectText, first, click, key, field, select, screenshot, expand }
}

const nameHeading = (u, name) => u.expectText('.party-page h1', name)
const tab = (u, name) => u.click(name, { scope: tabs, prefix: true })
const dismiss = async (u) => {
  await u.key('Escape', 27)
  await until('closed dialog', async () => !await u.count(null, dialog))
}
const rail = (u, name) => u.click(name, { scope: '[data-slot="sidebar-nav-group"]' })
const party = async (u, name) => {
  await rail(u, a.nav)
  await nameHeading(u, p.title)
  await u.click(name, { scope: page, selector: '.party-entry strong', prefix: true })
  await nameHeading(u, name)
}

async function createParty(u, name, kind) {
  await rail(u, a.nav)
  await nameHeading(u, p.title)
  await u.click(p.create, { scope: page })
  await u.field(`${dialog} input`, name)
  await u.select(`${dialog} select`, kind)
  await u.click(p.create, { scope: dialog })
  await nameHeading(u, name)
  await u.expectText('.party-heading', fill(p.accountCount_other, { count: 0 }))
  return u.view('location.hash')
}

async function link(u, { saved, paste }, { parties: p, partyAccounts: a } = l) {
  await u.click(p.accounts, { scope: '.party-heading', prefix: true })
  await u.click(a.link, { scope: dialog, selector: 'nav button' })
  await u.first('textarea', dialog)
  if (saved) await u.click(saved, { scope: dialog, selector: 'input[type="checkbox"]' })
  if (paste) await u.field(`${dialog} textarea`, paste)
  await u.click(a.previewLink, { scope: dialog })
  await u.expectText(dialog, a.preview)
  // A preceding link can finish verification while this preview is open.
  // Re-read the displayed impact when the application rejects that stale revision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const scope = dialog + ' section[aria-label]'
    await until('applicable link or stale preview', async () =>
      await u.count(scope, 'button:enabled', a.applyLink) || await u.count(dialog, control, a.previewAgain))
    if (!await u.count(dialog, control, a.previewAgain)) await u.click(a.applyLink, { scope })
    const state = await until('link result', async () => {
      if ((await u.text(dialog)).includes(a.accountChanged)) return 'saved'
      if (await u.count(dialog, control, a.previewAgain)) return 'stale'
    })
    if (state === 'saved') break
    await u.expectText(dialog, a.refreshPreview)
    await u.click(a.previewAgain, { scope: dialog })
    await u.expectText(dialog, a.preview)
  }
  await u.expectText(dialog, a.accountChanged)
  await dismiss(u)
}

async function galleryNames(u, expected) {
  await until(`gallery ${expected.join(', ')}`, async () => {
    const names = await u.view(`[...document.querySelectorAll('${gallery} strong')].map(n => n.textContent).sort()`)
    return JSON.stringify(names) === JSON.stringify([...expected].sort())
  }, 25_000)
}

const open = (u, name) => u.click(name, { selector: gallery, prefix: true })
const viewerFile = (u, name) => u.expectText(`${inspector} h2`, name)
const image = async (u, name) => {
  await viewerFile(u, name)
  await until(`decoded ${name}`, () => u.view(`[...document.querySelectorAll('${stage} img')].some(img =>
    img.alt === ${JSON.stringify(name)} && img.complete && img.naturalWidth === 96 &&
    decodeURIComponent(new URL(img.currentSrc).pathname).endsWith('/' + ${JSON.stringify(name)}))`))
}

async function review(u, target, question) {
  if (await u.count(inspector, control, p.reviewAppearances)) {
    await u.click(p.reviewAppearances, { scope: inspector })
  }
  if (!normalize(await u.text(inspector)).includes(question)) {
    await u.click(p.changeTarget, { scope: inspector })
    await u.click(target, { scope: '.party-target-results', prefix: true })
  }
  await u.expectText(inspector, question)
}

async function judge(u, verdict, name) {
  const label = verdict === 'unjudged' ? p.clearAnswer : p[`verdict_${verdict}`]
  await u.click(label, { scope: inspector })
  await u.expectText(inspector, fill(p[`saved_${verdict}`], { name }))
}

async function back(u) {
  await u.click(p.closeViewer, { scope: '.party-selected-heading' })
  await until('viewer collapsed', async () => !await u.count(null, '.party-viewer'))
}

async function mappedRows(u, expected) {
  await until('mapped posts and coverage', async () => {
    const rows = await u.view(`[...document.querySelectorAll('.party-post')].map(row => [
      row.querySelector('strong').textContent, ...[...row.querySelectorAll(':scope > span')].map(n => n.textContent)
    ]).sort((left,right) => left[0].localeCompare(right[0]))`)
    return JSON.stringify(rows) === JSON.stringify([...expected].sort((left, right) => left[0].localeCompare(right[0])))
  })
}

function readDb(owned, name, action) {
  const db = new DatabaseSync(path.join(owned.run, 'userdata', name), { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1500; PRAGMA query_only=ON')
    return action(db)
  } finally {
    db.close()
  }
}

const queue = (owned) => readDb(owned, 'vidbee.db', (db) => ({
  tasks: db.prepare('SELECT id,status FROM tasks ORDER BY id').all(),
  transcripts: db.prepare('SELECT id,download_task_id FROM transcripts ORDER BY id').all()
}))

function verification(owned, fixture, name) {
  return readDb(owned, 'parties.db', (db) => {
    const file = mediaPath(fixture.media, name)
    const row = db.prepare(`SELECT i.id, i.sha, i.kind FROM content i JOIN occurrence o ON o.item_id=i.id
      WHERE o.path=? AND o.current=1`).get(file)
    assert(row, `Missing indexed occurrence for ${name}`)
    assert.equal(row.sha, fixture.originals[file].sha256, `Wrong verified bytes for ${name}`)
    return row.id
  })
}

const headingCounts = (u, count) =>
  u.expectText('.party-heading', fill(p[count === 1 ? 'itemCount_one' : 'itemCount_other'], { count }))

async function refresh(u) {
  await u.cdp.send('Page.bringToFront')
  await u.click(p.refresh, { scope: page })
  await until('refresh and verification idle', async () => {
    const result = await u.text('.party-index')
    return result.includes(p.updated.split('{{')[0]) && !/awaiting verification/i.test(result) &&
      await u.count('.party-index', 'button:enabled', p.refresh) === 1
  }, 25_000).catch(async (error) => {
    throw new Error(`${error.message}: ${await u.view('document.visibilityState')}, ${await u.text('.party-index')}`)
  })
}

async function removeHistory(u, owned) {
  await rail(u, l.menu.home)
  await u.first(`[data-download-id="${ids.stage}"]`)
  // Use the real history toolbar. Selection is available by row and through its keyboard shortcut.
  await u.click(null, { selector: `[data-download-id="${ids.stage}"] [aria-label="${h.selectItem}"]` })
  await u.click(h.selectAll, { scope: '[data-download-selection-toolbar]' })
  await u.click(h.deleteSelected, { scope: '[data-download-selection-toolbar]' })
  await u.expectText(dialog, a.historyNotice)
  assert(await u.count(dialog, '[role="checkbox"][aria-checked="false"]'), 'Media deletion must be off')
  await u.click(h.removeAction, { scope: dialog })
  await until('removed fixture task records', () => queue(owned).tasks.length === 0)
}

async function playC(u, expectedPath) {
  await open(u, names.video)
  await viewerFile(u, names.video)
  await until('video metadata', () => u.view(`document.querySelector('${stage} video')?.readyState >= 1`))
  const url = await u.view(`document.querySelector('${stage} video').currentSrc`)
  assert.equal(decodeURIComponent(new URL(url).pathname), expectedPath)
  await u.click(l.transcript.player.play, { scope: stage })
  await until('video playing past the appearance', () => u.view(`document.querySelector('${stage} video')?.currentTime >= 1.7`))
}

function keyboard(u) {
  const focused = async (selector) => u.evaluate((selector) => {
    const node = document.activeElement
    if (!node?.matches(selector) || !node.matches(':focus-visible')) return false
    const rect = node.getBoundingClientRect()
    const style = getComputedStyle(node)
    return rect.width > 0 && rect.height > 0 && rect.right <= innerWidth &&
      rect.left >= 0 && rect.top < innerHeight && rect.bottom > 0 &&
      (parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none')
  }, selector)
  const tabTo = async (selector) => {
    for (let i = 0; i < 32; i++) {
      await u.key('Tab', 9)
      if (await focused(selector)) return
    }
    throw Error('Keyboard focus did not reach ' + selector)
  }
  return { focused, tabTo }
}

async function checkAudioPreview(u) {
  // Tabbing into a clipped player can scroll its controls back into view.
  // Check the playback strip and clock immediately after resizing instead.
  const windowSize = await u.view('({ width: innerWidth, height: innerHeight })')
  try {
    await u.cdp.resize(540, 480)
    await until('audio controls and a single-line clock fit the preview', () => u.evaluate((selector) => {
      const pane = document.querySelector(selector)
      const controls = pane?.querySelector('.transcript-audio-skin')
      const clock = controls?.querySelector('.media-time-value')
      if (innerWidth !== 540 || innerHeight !== 480 || !clock?.textContent) return false
      const box = pane.getBoundingClientRect()
      const strip = controls.getBoundingClientRect()
      const time = document.createRange()
      time.selectNodeContents(clock)
      return strip.height > 0 && strip.top >= box.top && strip.bottom <= box.bottom &&
        time.getClientRects().length === 1 && time.getBoundingClientRect().width > 0
    }, stage))
    // Hovering near the end used to cut off the time at the preview edge.
    const end = await until('audio timeline ready', () => u.evaluate((selector) => {
      const slider = document.querySelector(selector + ' .audio-time-slider:not([data-disabled])')
      if (!slider) return false
      slider.scrollIntoView({ block: 'center' })
      const box = slider.getBoundingClientRect()
      const x = box.right - 1
      const y = box.top + box.height / 2
      return slider.contains(document.elementFromPoint(x, y)) && { x, y }
    }, stage))
    await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end })
    await until('the time at the end of the timeline fits the preview', () => u.evaluate((selector) => {
      const pane = document.querySelector(selector)
      const label = pane?.querySelector('.media-slider-preview[data-pointing] .audio-time-slider-preview-content')
      if (!label?.textContent || getComputedStyle(label).opacity !== '1') return false
      const box = pane.getBoundingClientRect()
      const time = label.getBoundingClientRect()
      return time.width > 0 && time.left >= box.left && time.right <= box.right &&
        time.top >= box.top && time.bottom <= box.bottom
    }, stage))
    await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
    // Tab back from a previous hover. The pointer time can be stale at this point.
    await keyboard(u).tabTo(stage + ' .audio-time-slider [role="slider"]')
    await until('keyboard seek uses the current clock', () => u.evaluate((selector) => {
      const pane = document.querySelector(selector)
      const clock = pane.querySelector('.media-time-value')
      const label = pane.querySelector('.audio-time-slider-preview-content')
      const seek = document.activeElement
      return seek.getAttribute('aria-valuenow') === '0' && !!seek.getAttribute('aria-valuetext') &&
        clock?.getBoundingClientRect().width > 0 && clock.textContent.includes('0:00') &&
        !label?.getClientRects().length
    }, stage))
  } finally {
    await u.cdp.resize(windowSize.width, windowSize.height)
  }
}

async function visitShortcuts(u, owner, linked) {
  const name = fill(linked ? a.openParty : a.linkToParty, { name: owner, site: 'X', account: 'northline' })
  await rail(u, l.menu.rss)
  await u.click('Fixture X profile')
  await until('profile subscription shortcut', () => u.count(null, control, name))
  await u.click('Fixture RSS feed')
  assert.equal(await u.count(null, 'button[aria-label*="northline"]'), 0, 'RSS tab inherited a profile shortcut')
  await u.click('Fixture X profile')
  if (linked) {
    await u.click(name)
    await nameHeading(u, owner)
  }

  await rail(u, l.menu.home)
  const row = `[data-download-id="${ids.video}"]`
  await u.first(row)
  await u.click(h.moreActions, { scope: row })
  await until('Home profile shortcut', () => u.count(null, '[role="menuitem"]', name))
  if (linked) {
    await u.click(name, { selector: '[role="menuitem"]' })
    await nameHeading(u, owner)
  } else {
    await u.key('Escape', 27)
  }
}

async function launcherModes(u, observer) {
  await u.expectText(page, p.mapAutoOn)
  const toggle = `[role="checkbox"]`
  const clickX = async () => {
    const groupIndex = await u.view(`[...document.querySelectorAll('.party-map-group')].findIndex(group =>
      [...group.querySelectorAll('.party-post strong')].some(post => post.textContent === ${JSON.stringify(posts.stage)}))`)
    assert(groupIndex >= 0, 'Missing X map group')
    await u.click(p.openProfileControls, { scope: '.party-view-content', index: groupIndex })
    await u.expectText(dialog, l.mapAutoDownload.label)
    assert.equal(await u.count(null, dialog), 1, 'More than one profile launcher opened')
  }
  const first = await observer.read()
  await clickX()
  assert.equal(await u.view(`localStorage.getItem('vidbee.mapAutoDownload') !== 'off'`), true)
  await u.click(l.mapAutoDownload.label, { scope: dialog, selector: 'label' })
  await until('auto-download off', () => u.view(`localStorage.getItem('vidbee.mapAutoDownload') === 'off'`))
  await dismiss(u)
  await u.expectText(page, p.mapAutoOff)
  await clickX()
  await until('disabled auto-download visible in launcher', () =>
    u.count(dialog, `${toggle}[aria-checked="false"]`))
  await u.screenshot('mapped-controls-auto-off')
  await dismiss(u)
  const after = await observer.read()
  const accesses = after.methods.slice(first.methods.length).filter((tag) => /GetSocialProfile/i.test(tag))
  assert(accesses.length >= 2, 'Each explicit launcher opening must request its profile')
  observer.check(after, { allowProfileRead: true })
}

function assertJudgments(owned, name, verdicts) {
  const entries = readDb(owned, 'parties.db', (db) => db.prepare(
    `SELECT p.name, j.verdict FROM appearance j JOIN party p ON p.id=j.party_id
     JOIN occurrence o ON o.item_id=j.item_id WHERE o.path LIKE ? ORDER BY p.name`
  ).all('%/' + name))
  assert.deepEqual(entries.map(({ name, verdict }) => [name, verdict]), verdicts)
}

async function backup(u) {
  await u.click(p.maintenance, { scope: page })
  await u.click(p.backup, { scope: dialog })
  await u.expectText(dialog, p.recoveryDone_backup)
  await dismiss(u)
}

async function restore(u, message) {
  await u.click(p.maintenance, { scope: page })
  await u.click(p.restoreBackup, { scope: dialog })
  await u.click(p.confirmRestore, { scope: dialog })
  await u.expectText(dialog, message)
  await dismiss(u)
}

async function forgetting(u, other, owned, fixture) {
  await u.cdp.send('Page.bringToFront')
  await open(u, names.a)
  await u.click(p.exclude, { scope: inspector })
  await u.expectText(page, fill(p.excludedNotice, { name: 'Northline' }))
  await galleryNames(u, [names.b, names.video])
  await galleryNames(other, [names.a])
  await u.click(p.exclusions, { scope: page, prefix: true })
  await u.click(p.restoreItem, { scope: dialog })
  await u.expectText(dialog, p.noExclusions)
  await dismiss(u)
  await galleryNames(u, [names.a, names.b, names.video])

  await backup(u)
  await other.cdp.send('Page.bringToFront')
  await open(other, names.a)
  await image(other, names.a)
  await other.click(p.section_copies, { scope: inspector })
  await other.expectText(inspector, path.join(fixture.media, names.a))
  await u.cdp.send('Page.bringToFront')
  const snapshot = path.join(owned.run, 'userdata/party-recovery/library.db')
  const older = await fs.readFile(snapshot)
  const hashes = queue(owned)
  await open(u, names.a)
  await u.click(p.forget, { scope: inspector })
  const copies = (count) => until(`${count} affected copies`, () => u.view(
    `[...document.querySelectorAll('${dialog} dl div')].some(row =>
      row.querySelector('dt')?.textContent === ${JSON.stringify(p.impact_copies)} &&
      row.querySelector('dd')?.textContent === '${count}')`))
  await copies(2)
  await u.click(p.section_parties, { scope: dialog })
  await u.expectText(dialog, 'Sol')
  await u.expectText(dialog, p.reference)
  await u.screenshot('forget-impact')

  const arriving = await addPreviewCopy(fixture)
  const original = path.join(fixture.media, names.a)
  const extra = path.join(fixture.media, fixture.originals[original].sha256 + '.png')
  // The second window refreshes the owner while the first window holds its old token.
  await refresh(other)
  await u.cdp.send('Page.bringToFront')
  await until('new manifest occurrence indexed', () => readDb(owned, 'parties.db', (db) =>
    db.prepare('SELECT 1 FROM occurrence WHERE path=? AND current=1').get(extra)))
  assert.deepEqual(await fs.readFile(extra), await fs.readFile(original))
  await assert.rejects(fs.stat(arriving), { code: 'ENOENT' })
  await u.expectText(dialog, p.error_stalePreview)
  assert(await u.count(dialog, 'button:disabled', p.confirmForget), 'Stale preview can still commit')
  assert.equal(await u.count(dialog, '.party-detail-list'), 0, 'Stale details still visible')
  await u.click(p.retry, { scope: dialog })
  await copies(3)
  await u.click(p.confirmForget, { scope: dialog })
  await u.expectText(page, p.forgot)
  await galleryNames(u, [names.b, names.video])
  await galleryNames(other, [])
  await until('other window cleared the open image, path and source panel', () => other.view(
    `!document.querySelector('.party-inspector, .party-stage img, .party-detail-list') &&
      !document.querySelector('.party-page').textContent.includes(${JSON.stringify(names.a)})`))
  await verifyOriginals(fixture)
  assert.deepEqual(queue(owned), hashes, 'Forget changed original download or transcript records')

  // An older managed copy must be rejected by the generation guard.
  const fresh = await fs.readFile(snapshot)
  await fs.writeFile(snapshot, older)
  try {
    await restore(u, p.error_recovery)
  } finally {
    await fs.writeFile(snapshot, fresh)
  }
  await restore(u, p.recoveryDone_restore)
  await refresh(u)
  await galleryNames(u, [names.b, names.video])
  await galleryNames(other, [])
  await u.click(p.maintenance, { scope: page })
  await u.click(p.clearIgnore, { scope: dialog })
  await u.click(p.confirmClearIgnore, { scope: dialog })
  await u.expectText(dialog, p.ignoreCleared)
  await dismiss(u)
  await refresh(u)
  // The arriving copy has identical bytes and can represent the same tile after rediscovery.
  const tiles = await until('rediscovered A with two unrelated retained items', async () => {
    const names = await u.view(`[...document.querySelectorAll('${gallery} strong')].map(n => n.textContent)`)
    return names.length === 3 && names
  })
  assert(tiles.includes(names.b) && tiles.includes(names.video))
  const rediscovered = tiles.find((name) => name !== names.b && name !== names.video)
  assert([names.a, names.recap, path.basename(extra)].includes(rediscovered))
  assertJudgments(owned, names.a, [])
  await galleryNames(other, [])
  assert.equal(readDb(owned, 'parties.db', (db) => db.prepare(`
    SELECT count(*) n FROM reference r JOIN occurrence o ON o.item_id=r.item_id WHERE o.path=?
  `).get(path.join(fixture.media, names.a)).n), 0)
}

async function observe(run, owned) {
  await run(`(() => {
    const e = process.mainModule.require('electron')
    const methods = []
    const remote = []
    // The existing transcript composer looks up Cloud model availability
    // when a prompt tab opens. Fail closed offline and allow that one endpoint
    // only during the explicit detour away from Parties.
    const observe = { methods, remote, transcript: false, capabilities: 0 }
    const fetch = globalThis.fetch
    globalThis.fetch = (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
      if (!['https:', 'http:'].includes(url.protocol) || ['localhost', '127.0.0.1'].includes(url.hostname)) {
        return fetch(input, init)
      }
      if (observe.transcript && url.origin === 'https://api.vidbee.org' &&
          url.pathname === '/api/ai/agent/capabilities' && (!init?.method || init.method === 'GET')) {
        observe.capabilities++
      } else remote.push(url.origin + url.pathname)
      return Promise.resolve(new Response('{}', {status: 401}))
    }
    const summarize = ${summarizeFrame.toString()}
    const rows = ${summarizeSubscriptionRows.toString()}
    e.ipcMain.prependListener(${JSON.stringify(rpcChannels.message)}, (_event, raw) => {
      const data = summarize(raw, rows)
      if (data.tag === 'Request') {
        methods.push(data.procedure)
        if (data.procedure === 'Parties.Status') observe.statusProbe?.record()
      }
    })
    for (const [method, fn] of e.ipcMain._invokeHandlers) {
      if (!/^(download|history|subscription)\\./.test(method)) continue
      e.ipcMain._invokeHandlers.set(method, function (...args) {
        methods.push(method)
        return Reflect.apply(fn, this, args)
      })
    }
    e.session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (details, done) => {
      remote.push(details.url)
      done({cancel:true})
    })
    globalThis.__partyObserver = observe
    return true
  })()`)
  const dnsFile = path.join(owned.run, 'dns.log')
  const dns = () => fs.readFile(dnsFile, 'utf8')
  const initialDns = await dns()
  const read = async () => ({ ...await run('__partyObserver'), dns: (await dns()).slice(initialDns.length) })
  const check = ({ methods, remote, dns }, { allowProfileRead = false } = {}) => {
    assert(methods.includes('Parties.Library'), 'Observer did not see the Parties library requests')
    const forbidden = methods.filter((method) => {
      if (allowProfileRead && /\.GetSocialProfile$/i.test(method)) return false
      return /\.(getSocialProfile|mapSocialProfile|inspectInstagramProfile|onlyFansProfile|openSocialProfileLogin|downloadSocialProfileItems|startInstagramProfileDownload|enqueue|startDownload|startTranscription|deleteFile|setTriage)$/i.test(method)
    })
    assert.deepEqual(forbidden, [], 'Unexpected inspector, mapping, queue, triage or deletion calls')
    assert.deepEqual(remote, [], 'Unexpected renderer HTTP requests')
    assert.equal(dns.trim(), '', 'Unexpected DNS activity after candidate readiness')
  }
  return { read, check }
}

async function secondWindow(run, primary) {
  const hash = await primary.view('location.hash')
  const old = await targets()
  assert.equal(old.length, 1)
  await run(`(() => {
    const req = process.mainModule.require.bind(process.mainModule)
    const e = req('electron')
    const dir = process.resourcesPath + '/app.asar/out/main/'
    const carrier = req('node:fs').readdirSync(dir).find(file =>
      file.startsWith('share-capture-window-') && file.endsWith('.js'))
    if (!carrier) throw Error('Missing packaged window registration carrier')
    const win = new e.BrowserWindow({x:0, y:0, width: 820, height: 760, show: true, webPreferences:{
      preload: process.resourcesPath + '/app.asar/out/preload/index.js',
      nodeIntegration: false, sandbox: false, contextIsolation: true, webSecurity: false }})
    req(dir + carrier).registerFoundationWindow(win.webContents, 'visible')
    globalThis.__partySecond = win
    void win.loadURL(${JSON.stringify(renderer + hash)})
    return win.isVisible()
  })()`).then((visible) => assert(visible, 'Second owned window is hidden'))
  const target = await until('second renderer', async () => (await targets()).find((t) => t.id !== old[0].id))
  return connect(target, 820, 760)
}

const members = [names.a, names.b, names.video]
const saved = (count, expected = count) => fill(p.postFiles, { saved: count, expected })

async function indexJourney(u, run, observer, owned, fixture) {
  const prior = queue(owned)
  assert.equal(prior.tasks.length, 4)
  assert.equal(prior.transcripts.length, 1)
  await createParty(u, 'Rei', 'person')
  await createParty(u, 'Sol', 'person')
  await createParty(u, 'Northline', 'collective')
  await refresh(u)
  await link(u, { saved: fill(a.selectProfile, { site: 'X', account: 'northline' }) })
  await link(u, { paste: accounts.instagram })
  await headingCounts(u, 3)
  await galleryNames(u, members)
  await refresh(u)
  assert.equal(verification(owned, fixture, names.a), verification(owned, fixture, names.recap))
  for (const name of [names.b, names.video]) verification(owned, fixture, name)
  assert.equal(readDb(owned, 'parties.db', (db) => db.prepare("SELECT count(*) n FROM occurrence").get().n), 4)
  await u.screenshot('library')
  await open(u, names.b)
  await image(u, names.b)
  await u.expectText(inspector, a.evidence.postManifest)
  await u.expectText(inspector, a.evidence.listing)
  const direction = (await u.count(null, 'button:enabled', p.next)) ? p.next : p.previous
  await u.click(direction)
  await until('another file selected', async () => (await u.text(inspector + ' h2')) !== names.b)
  await u.click(direction === p.next ? p.previous : p.next)
  await image(u, names.b)
  await back(u)
  await until('focus returns to the initiating tile', () => u.view("document.activeElement?.classList.contains('party-tile')"))
  await tab(u, p.mapped)
  await mappedRows(u, [
    [posts.stage, p.coverage_saved, saved(2)],
    [posts.video, p.coverage_saved, saved(1)],
    [posts.recap, p.coverage_saved, saved(1)],
    [posts.missing, p.coverage_missing, saved(0, 1)]
  ])
  await u.screenshot('mapped')
  observer.check(await observer.read())
  await launcherModes(u, observer)
  await tab(u, p.library)
  await open(u, names.a)
  await image(u, names.a)
  await u.click(p.setCover, { scope: inspector })
  await until('cover assigned', () => u.count(inspector, control, p.clearCover))
  await u.click(p.clearCover, { scope: inspector })
  await until('cover cleared with reference retained', () => u.count(inspector, control, p.removeReference))
  for (const name of ['Rei', 'Sol']) {
    await review(u, name, fill(p.reviewImage, { name }))
    await judge(u, 'appears', name)
    if (name === 'Rei') {
      await judge(u, 'unjudged', name)
      assertJudgments(owned, names.a, [])
      await judge(u, 'appears', name)
    }
  }
  assertJudgments(owned, names.a, [['Rei', 'appears'], ['Sol', 'appears']])
  await u.screenshot('review')
  await open(u, names.b)
  await image(u, names.b)
  await review(u, 'Northline', fill(p.reviewImage, { name: 'Northline' }))
  await judge(u, 'absent', 'Northline')
  await tab(u, p.library)
  await galleryNames(u, members)
  await u.expand('.party-filter-toggle')
  await u.click(p.hideAbsent, { selector: '.party-check' })
  await galleryNames(u, [names.a, names.video])
  await u.click(p.hideAbsent, { selector: '.party-check' })
  await playC(u, mediaPath(fixture.media, names.video))
  await review(u, 'Northline', fill(p.reviewVideo, { name: 'Northline' }))
  await judge(u, 'appears', 'Northline')
  await tab(u, p.library)
  await u.expand('.party-filter-toggle')
  await u.click(p.confirmed, { selector: '.party-check' })
  await galleryNames(u, [names.video])
  await open(u, names.video)
  observer.check(await observer.read(), { allowProfileRead: true })
  await run('__partyObserver.transcript = true')
  await u.click(l.transcript.title, { scope: inspector })
  await u.expectText('body', 'This is a synthetic soundcheck.')
  await u.click(null, { selector: '[data-tab-id="overview"] button' })
  await until('transcript tab selection', () => u.view("location.hash.includes('tab=overview')"))
  await u.click(a.nav, { selector: 'button:has(svg.lucide-chevron-left)' })
  await run('__partyObserver.transcript = false')
  await galleryNames(u, [names.video])
  await viewerFile(u, names.video)
  await until('restored viewer focus', () => u.view("!!document.activeElement?.closest('.party-selected-heading')"))
  await back(u)
  await u.expand('.party-filter-toggle')
  await u.click(p.confirmed, { selector: '.party-check' })
  await galleryNames(u, members)
  await party(u, 'Rei')
  await galleryNames(u, [names.a])
  await party(u, 'Sol')
  await galleryNames(u, [names.a])
  await createParty(u, 'Studio Audio', 'organization')
  await link(u, { paste: 'https://x.com/audio_fixture' })
  await galleryNames(u, [names.audio])
  await open(u, names.audio)
  await viewerFile(u, names.audio)
  assert.equal(await u.count(inspector, control, p.reviewAppearances), 0)
  await checkAudioPreview(u)
  await tab(u, p.appearances)
  await galleryNames(u, [])
  await visitShortcuts(u, 'Northline', true)
  await party(u, 'Northline')
  await galleryNames(u, members)
  observer.check(await observer.read(), { allowProfileRead: true })
  assert.deepEqual(queue(owned), prior, 'Passive views or reviews changed the task database')
  const second = await secondWindow(run, u)
  try {
    const other = ui(second, owned.run)
    await other.cdp.send('Page.bringToFront')
    await party(other, 'Rei')
    await galleryNames(other, [names.a])
    assert.equal(await other.view('document.visibilityState'), 'visible')
    await other.screenshot('narrow-rei')
    await forgetting(u, other, owned, fixture)
  } finally {
    second.close()
    await run("globalThis.__partySecond?.destroy(); true")
  }
  await removeHistory(u, owned)
  await party(u, 'Northline')
  await open(u, names.b)
  await image(u, names.b)
  await back(u)
  await verifyOriginals(fixture)
}

async function restartJourney(u, observer, owned, fixture) {
  const prior = queue(owned)
  assert.equal(prior.tasks.length, 0)
  await party(u, 'Northline')
  await headingCounts(u, 3)
  await refresh(u)
  await open(u, names.b)
  await image(u, names.b)
  await u.screenshot('reopened-second-member')
  await back(u)
  const member = mediaPath(fixture.media, names.b)
  const absent = member + '.disconnected'
  await fs.rename(member, absent)
  try {
    await refresh(u)
    await headingCounts(u, 2)
    await u.click(p.unavailableFiles, { scope: page, prefix: true })
    await u.expectText(dialog, names.b)
    await u.expectText(dialog, p.verdict_absent)
    assert.equal(await u.count(dialog, 'img'), 0)
    await u.screenshot('unavailable')
    await dismiss(u)
  } finally {
    await fs.rename(absent, member)
  }
  await refresh(u)
  await headingCounts(u, 3)
  await open(u, names.b)
  await image(u, names.b)
  await back(u)
  await playC(u, mediaPath(fixture.media, names.video))
  await u.screenshot('taskless-playback')
  assert.equal(await u.count(inspector, control, l.transcript.title), 0)
  await back(u)
  assertJudgments(owned, names.b, [['Northline', 'absent']])
  assertJudgments(owned, names.video, [['Northline', 'appears']])
  assert.deepEqual(queue(owned), prior, 'Playback recreated a task or transcript')
  observer.check(await observer.read())
}

async function negativeJourney(u, observer, owned) {
  const prior = queue(owned)
  await createParty(u, 'Northline Foundation', 'organization')
  await refresh(u)
  await link(u, { paste: accounts.instagram })
  await headingCounts(u, 1)
  await refresh(u)
  await galleryNames(u, [names.a])
  await u.expectText(page, p.partial)
  assert.equal((await u.text(page)).split(p.partial).length - 1, 1, 'Repeated partial library notice')
  await tab(u, p.mapped)
  await mappedRows(u, [['Stage42', p.coverage_partial, l.download.downloadBtn + saved(1, 2)]])
  await u.screenshot('incomplete-map')
  assert.deepEqual(queue(owned), prior)
  observer.check(await observer.read())
}

async function unavailableJourney(u, observer, owned) {
  const prior = queue(owned)
  await u.first(`[data-download-id="${ids.stage}"]`)
  await rail(u, a.nav)
  await nameHeading(u, p.title)
  await u.expectText(page, p.error_unavailable)
  await u.click(p.retry, { scope: page })
  await until('retry available again', () => u.count(page, 'button:enabled', p.retry))
  await u.expectText(page, p.error_unavailable)
  assert.equal(await u.count(page, '[role="alert"]'), 1, 'Repeated library error')
  await u.screenshot('store-error')
  await rail(u, l.menu.rss)
  await u.click('Fixture X profile')
  await u.click('Fixture RSS feed')
  await rail(u, l.menu.home)
  await u.first(`[data-download-id="${ids.video}"]`)
  assert.deepEqual(queue(owned), prior)
  const audit = await observer.read()
  assert(audit.methods.includes('Parties.Status'))
  assert.deepEqual(audit.remote, [])
  assert.equal(audit.dns.trim(), '')
  assert.equal(await fs.readFile(path.join(owned.run, 'userdata/parties.db'), 'utf8'), 'invalid-party-store')
}

async function localizedSocial(u, observer, copy, tabTo, focused, checkLayout) {
  const trigger = '.party-social-trigger'
  const panel = '.party-social-dialog'
  const navigation = `${panel} > .party-segments`
  const picker = `${panel} form select`
  const options = `${panel} .party-social-options`
  const start = `${panel} form button[type=submit]`
  const sections = `${panel} .party-social-panel .party-segments`
  const search = `${panel} input[type=search]`
  const categoryNames = ['posts', 'highlights', 'tagged', 'comments', 'followers', 'following']
    .map((key) => copy.listing[key])
  const activate = async (selector) => {
    await tabTo(selector)
    await u.key('Enter', 13)
  }
  const assertPassive = async () => {
    const audit = await observer.read()
    const mutations = audit.methods.filter((method) => /^Parties\.(Collect|CancelCollection|ExportGraph)$/.test(method))
    assert.deepEqual(mutations, [], 'Opening, selecting and browsing social evidence must stay passive')
    observer.check(audit)
    return audit.methods
  }

  const tools = '.party-tools-toggle'
  if (await u.count(null, tools + '[aria-expanded="false"]')) {
    await activate(tools)
    await u.first(tools + '[aria-expanded="true"]')
  }
  await activate(trigger)
  await u.expectText(panel, copy.authorization)
  assert.equal(await u.evaluate(selector => getComputedStyle(document.querySelector(selector)).opacity, panel),
    '1', 'The page shows through the collection dialog as it opens')
  await until('one supported account in the collection picker', () => u.evaluate((picker) => {
    const select = document.querySelector(picker)
    return select?.options.length === 2 && select.options[1].textContent.trim() === 'Instagram · northline'
  }, picker))
  assert.equal(await u.view(`document.querySelector('${picker}').value`), '')
  assert.equal(await u.count(panel, 'input[type=checkbox]'), 0)
  assert.equal(await u.count(panel, 'button[type=submit][aria-disabled=true]', copy.start), 1)
  await tabTo(picker)
  await u.key('ArrowDown', 40)
  await u.expectText(options, copy.listings)
  await u.expectText(panel, copy.commentScope)
  assert.deepEqual(await u.evaluate((options) =>
    [...document.querySelectorAll(`${options} label`)].map((label) => ({
      name: label.textContent.trim(), checked: label.querySelector('input').checked
    })), options), categoryNames.map((name) => ({ name, checked: false })))
  assert.equal(await u.count(panel, 'button[type=submit][aria-disabled=true]', copy.start), 1)
  await checkLayout([['combobox', copy.linkedAccount], ['button', copy.start], ['button', copy.close],
    ...categoryNames.map((name) => ['checkbox', name])])
  await tabTo(`${options} label:first-child input`)
  await u.key(' ', 32)
  await until('keyboard selection enables collection', () =>
    u.count(panel, 'button[type=submit][aria-disabled=false]', copy.start))
  assert.equal(await u.count(options, 'label:first-child input:checked'), 1)
  assert.equal(await u.count(options, 'input:checked'), 1)
  await tabTo(start)
  await assertPassive()
  await u.screenshot('turkish-social-collect')

  await activate(`${navigation} button:nth-child(2)`)
  await u.expectText(panel, copy.emptyHistory)
  await checkLayout([['button', copy.history], ['button', copy.refreshHistory]])
  await activate(`${navigation} button:nth-child(3)`)
  await u.expectText(panel, copy.emptyEvidence)
  await activate(`${sections} button:last-child`)
  await u.expectText(panel, copy.followsHelp)
  assert.equal(await u.count(sections, 'button[aria-pressed=true]', copy.section.following), 1)
  await tabTo(search)
  await checkLayout([
    ['searchbox', copy.evidenceSearch], ['combobox', copy.linkedAccount], ['button', copy.evidence],
    ...Object.values(copy.section).map((name) => ['button', name])
  ])
  await u.screenshot('turkish-social-evidence')
  await dismiss(u)
  const methods = await assertPassive()
  assert(methods.includes('Parties.Collections'), 'Collection history should use the local collection query')
  assert(methods.includes('Parties.SocialEvidence'), 'Evidence should use the local evidence query')
  await until('visible keyboard focus returns to the Social evidence trigger', () => focused(trigger), 2_000)
    .catch(async (error) => {
      const state = await u.evaluate((trigger) => {
        const button = document.querySelector(trigger)
        return {
          active: document.activeElement?.tagName,
          focusReturned: document.activeElement === button,
          focusVisible: button?.matches(':focus-visible'),
          triggerBounds: button?.getBoundingClientRect().toJSON()
        }
      }, trigger)
      throw new Error(`${error.message}. ${JSON.stringify(state)}`, { cause: error })
    })
}

async function localizedJourney(u, observer, owned) {
  const locale = JSON.parse(await fs.readFile(new URL('../../packages/i18n/src/locales/tr.json', import.meta.url), 'utf8'))
  const copy = locale.parties
  const prior = queue(owned)
  const name = 'Kuzey Sahnesi · ' + 'Fotoğrafçılar'.repeat(6)
  const { focused, tabTo } = keyboard(u)
  const checkLayout = async (expectedControls = []) => {
    const overflow = await u.evaluate(() => [...document.querySelectorAll(
      '.party-page,.party-heading,.party-heading h1,.party-filters,.party-gallery,.party-viewer,.party-dialog,' +
      '.party-page button,.party-social-dialog button,.party-social-dialog fieldset,.party-social-panel,' +
      '.party-social-controls label,.party-social-options label'
    )].filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map(el => [el.tagName, el.className, el.scrollWidth, el.clientWidth]))
    assert.deepEqual(overflow, [], 'Party content overflows at 680px')
    const { nodes } = await u.cdp.send('Accessibility.getFullAXTree')
    const controls = nodes.filter(node => !node.ignored &&
      ['button', 'switch', 'checkbox', 'combobox', 'link', 'textbox', 'searchbox'].includes(node.role.value))
    assert(controls.length > 0)
    // Scope to the new controls. The packaged desktop's native title bar has
    // its own window controls outside the route and modal portals.
    const badge = await u.view("document.querySelector('.party-accounts-trigger .party-count')?.textContent.trim() ?? ''")
    const accountLabel = badge ? `${copy.accounts} ${badge}` : copy.accounts
    for (const [role, name] of expectedControls.length ? expectedControls : [
      ['button', accountLabel], [null, locale.partyAccounts.nav]
    ]) {
      assert(controls.some(node => (!role || node.role.value === role) && node.name?.value === name),
        `Missing accessible control ${name}${role ? ` (${role})` : ''}`)
    }
    const unnamed = []
    for (const node of controls.filter(node => !node.name?.value?.trim())) {
      const { object } = await u.cdp.send('DOM.resolveNode', { backendNodeId: node.backendDOMNodeId })
      try {
        const { result } = await u.cdp.send('Runtime.callFunctionOn', {
          objectId: object.objectId, returnByValue: true,
          functionDeclaration: "function () { return this.closest('.party-page,.party-dialog') ? this.outerHTML.slice(0,160) : null }"
        })
        if (result.value) unnamed.push(result.value)
      } finally {
        await u.cdp.send('Runtime.releaseObject', { objectId: object.objectId })
      }
    }
    assert.deepEqual(unnamed, [], 'Unnamed Parties controls')
  }
  await u.cdp.resize(680, 750)
  await until('Turkish locale and dark theme', () =>
    u.view("document.documentElement.lang === 'tr' && document.documentElement.classList.contains('dark')"))
  await rail(u, locale.partyAccounts.nav)
  await nameHeading(u, copy.title)
  const create = '.party-directory-heading button:has(svg.lucide-plus)'
  const openCreate = async () => {
    await u.key('Enter', 13)
    await u.first('input', dialog)
    await until('initial name field focus', () => u.view("document.activeElement.matches('.party-dialog input')"))
  }
  await tabTo(create)
  await openCreate()
  await dismiss(u)
  await until('focus returns to Create party', () => focused(create))
  await u.cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  })
  await openCreate()
  assert(await u.evaluate(() => {
    const panel = document.querySelector('.party-dialog')
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]')
    return matchMedia('(prefers-reduced-motion: reduce)').matches &&
      [panel, backdrop].every(node => {
        if (!node) return false
        const style = getComputedStyle(node)
        return style.opacity === '1' && style.animationName === 'none' &&
          (style.transitionProperty === 'none' || style.transitionDuration === '0s')
      })
  }), 'Reduced motion keeps the dialog and its backdrop visible without transitions')
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [] })
  await u.cdp.send('Input.insertText', { text: name })
  await tabTo('.party-dialog button[type="submit"]')
  await u.key('Enter', 13)
  await nameHeading(u, name)
  await u.expectText('.party-heading', fill(copy.accountCount_other, { count: 0 }))
  await checkLayout()
  await link(u, { paste: accounts.x }, locale)
  await u.expectText('.party-heading', fill(copy.accountCount_one, { count: 1 }))
  await u.expectText('.party-heading', fill(copy.itemCount_other, { count: 3 }))
  await galleryNames(u, members)
  await tabTo('.party-tabs button:nth-child(2)')
  await u.key('Enter', 13)
  await u.expectText('.party-tabs button[aria-current]', copy.mapped)
  await u.first('.party-post')
  await checkLayout()
  await u.screenshot('turkish-mapped')
  await u.key('Tab', 9, 8)
  assert(await focused('.party-tabs button:first-child'))
  await u.key('Enter', 13)
  await galleryNames(u, members)
  // Selection and preview are independent. Geometry is relative to the pane
  // so scrolling a focused control into view cannot mask a layout change.
  const firstTile = () => u.evaluate(() => {
    const frame = document.querySelector('.party-page').getBoundingClientRect()
    const tile = document.querySelector('.party-tile-media').getBoundingClientRect()
    return [tile.x - frame.x, tile.y - frame.y, tile.width, tile.height]
  })
  await tabTo('.party-file-select')
  const before = await firstTile()
  await u.key(' ', 32)
  await u.first('.party-move-bar')
  assert.deepEqual(await firstTile(), before, 'Selecting a file displaced the gallery')
  assert.equal(await u.count(null, '.party-file-select:checked'), 1)
  assert.equal(await u.count(null, '.party-viewer'), 0)
  await checkLayout([['button', copy.clearSelection]])
  await tabTo('.party-move-bar button:first-of-type')
  await u.key('Enter', 13)
  await until('focus returns to the cleared checkbox', () => focused('.party-file-select'))
  assert.equal(await u.count(null, '.party-file-select:checked'), 0)
  assert.deepEqual(await firstTile(), before, 'Clearing selection displaced the gallery')
  await tabTo('.party-tile')
  await u.screenshot('turkish-library')
  await u.key('Enter', 13)
  await u.first(inspector)
  await checkLayout()
  await u.screenshot('turkish-viewer')
  await u.click(copy.closeViewer, { scope: '.party-selected-heading' })
  await until('viewer closed before linking the collection account', async () => !await u.count(null, '.party-viewer'))
  await link(u, { paste: accounts.instagram }, locale)
  await u.expectText('.party-heading', fill(copy.accountCount_other, { count: 2 }))
  await localizedSocial(u, observer, locale.partySocial, tabTo, focused, checkLayout)
  // Widening replaces each disclosure with its controls. Narrowing must preserve
  // the focused control, including when it is the return target for a dialog.
  const resize = (width, height = 960) => u.cdp.resize(width, height)
  const filter = '.party-filters select'
  await tabTo('.party-filter-toggle')
  await resize(1600)
  await until('wide library has no filter disclosure', () =>
    u.view("document.querySelector('.party-filter-toggle').offsetWidth === 0"))
  await until('widening moves focus from Filters to the account filter', () => focused(filter))
  await resize(680)
  await u.first('.party-filter-toggle')
  await until('filter stays focused when the library narrows', () => focused(filter))
  await resize(1600)
  await rail(u, locale.partyAccounts.nav)
  await nameHeading(u, copy.title)
  const health = '.party-tools [data-testid="health-open"]'
  await tabTo(health)
  await u.key('Enter', 13)
  await u.first('.party-health-panel', dialog)
  const lastFilter = '.party-health-filters button:last-child'
  await u.first(lastFilter, dialog)
  await tabTo(lastFilter)
  // Rewrapping the filters can leave the active button below the visible
  // part of the dialog. Check it before another keystroke can scroll it back.
  await resize(680, 360)
  await until('the focused file filter stays visible in a shorter dialog', () => u.evaluate((selector) => {
    const node = document.activeElement
    const panel = node?.closest('.party-dialog')
    if (innerHeight !== 360 || !panel || !node.matches(selector) || !node.matches(':focus-visible')) return false
    const bounds = panel.getBoundingClientRect()
    const rect = node.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return rect.top >= bounds.top + 4 && rect.bottom <= bounds.bottom - 4 && node.contains(hit)
  }, lastFilter))
  await resize(680)
  await dismiss(u)
  await u.first('.party-tools-toggle')
  await until('narrow directory returns focus to Check files', () => focused(health))
  await u.key('Tab', 9, 8)
  await u.key('Tab', 9, 8)
  await until('Tools has keyboard focus', () => focused('.party-tools-toggle'))
  await resize(1600)
  await until('widening moves focus from Tools to Download posts', () =>
    focused('.party-tools [data-testid="downloads-open"]'))
  assert.deepEqual(queue(owned), prior)
  observer.check(await observer.read())
}

// The parent has already checked this worker's run identity and namespace.
// Recheck before connecting to the app's main inspector and renderer.
export async function runJourney(owned, variant, fixture, { soak = false, heaps = false } = {}) {
  const main = await mainInspector(owned)
  const run = async (expression) => checked(await main.evaluate(expression))
  let u
  try {
    const target = await until('authenticated desktop renderer', async () => {
      const pages = await targets()
      assert(pages.length <= 1)
      return pages[0]
    })
    u = ui(await connect(target), owned.run)
    await u.first('[data-slot="sidebar-nav-group"]')
    const observer = await observe(run, owned)
    if (variant === 'orchestration' || variant === 'orchestration-restart') {
      const { orchestrationJourney } = await import('./packaged-parties-orchestration.mjs')
      await orchestrationJourney(u, observer, owned, {
        readDb, until, queue, createParty, link, refresh, fill, party, locale: l, variant
      })
    } else if (variant === 'health' || variant === 'health-restart') {
      const { healthJourney } = await import('./packaged-parties-health.mjs')
      await healthJourney(u, observer, owned, {
        readDb, until, queue, createParty, link, refresh, galleryNames, fill, party, rail, locale: l, variant
      })
    } else if (['curation', 'curation-restart', 'pilot', 'pilot-restart'].includes(variant)) {
      const { curationJourney } = await import('./packaged-parties-curation.mjs')
      await curationJourney(u, observer, owned, { readDb, party, queue, until, locale: l, variant })
    } else if (variant === 'index') await indexJourney(u, run, observer, owned, fixture)
    else if (variant === 'restart') await restartJourney(u, observer, owned, fixture)
    else if (variant === 'unavailable') await unavailableJourney(u, observer, owned)
    else if (variant === 'localized') await localizedJourney(u, observer, owned)
    else if (variant === 'social') await socialJourney(u, observer, owned, {
      readDb, until, queue, createParty, link, party, refresh, galleryNames, dismiss, fill, back, locale: l
    })
    else if (variant === 'measure') await measureJourney(u, run, observer, owned, {
      readDb, rail, headingCounts, nav: a.nav, title: p.title, gallery, soak, heaps
    })
    else await negativeJourney(u, observer, owned)
    await verifyOriginals(fixture)
    await u.view("setTimeout(() => { void window.electron.ipcRenderer.invoke('app.quit') }, 150); true")
    console.log('Passed', variant)
  } catch (error) {
    if (u) {
      await u.screenshot('failure').catch(() => {})
      const state = await u.view("document.body.innerText.slice(0,4000)").catch(() => '')
      await fs.writeFile(path.join(owned.run, 'failure.txt'), state, { mode: 0o600 })
    }
    throw error
  } finally {
    u?.cdp.close()
    main.close()
  }
}
