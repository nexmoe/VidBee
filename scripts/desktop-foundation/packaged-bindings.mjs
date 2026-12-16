import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { assessBindingTrace, capture as captureContract } from './binding-trace.mjs'
import { installBindingTrace, readBindingTrace, removeBindingTrace } from './binding-observe.mjs'
import { mainInspector } from './inspector.mjs'

// Drives the shipped visible and hidden documents of an admitted package with
// the binding recorder on. Called only by the packaged.mjs worker after
// verifyWorker admitted the namespace, archive, PID and renderer URL. Every
// application action is a real click, keystroke or a production entry point;
// the harness never calls a Downloads, History, Files, Player, Cookies or
// Thumbnail channel itself, so every such event in the trace is the
// application's own.

const labels = JSON.parse(await fs.readFile(new URL('../../packages/i18n/src/locales/en.json', import.meta.url), 'utf8'))

/** Generated synthetic media served only inside the owned network namespace. */
async function startMedia(owned, dir) {
  await fs.mkdir(dir, { recursive: true })
  const ffmpeg = path.join(owned.build, 'resources/resources/ffmpeg/ffmpeg')
  const video = path.join(dir, 'binding-video.mp4')
  const made = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', '-y', video], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  // The metadata dialog reads formats from yt-dlp, so its fixture is a real HLS
  // master playlist (as in the golden renderer metadata case).
  const hls = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', video, '-c', 'copy', '-f', 'hls', '-hls_time', '1', '-hls_list_size', '0', '-hls_segment_filename', path.join(dir, 'variant%d.ts'), '-y', path.join(dir, 'variant.m3u8')], { encoding: 'utf8' })
  assert.equal(hls.status, 0, hls.stderr)
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=320x180,CODECS="avc1.640015,mp4a.40.2"\nvariant.m3u8\n'
  const data = await fs.readFile(video)
  const requests = []
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    requests.push({ method: request.method, path: url.pathname, range: request.headers.range ?? null })
    if (url.pathname.endsWith('-master.m3u8')) return void response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }).end(master)
    if (/^\/variant(?:\.m3u8|[0-9]+\.ts)$/.test(url.pathname)) {
      fs.readFile(path.join(dir, path.basename(url.pathname))).then(
        (bytes) => response.writeHead(200, { 'Content-Type': url.pathname.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl' }).end(bytes),
        () => response.writeHead(404, { 'Content-Length': 0 }).end()
      )
      return
    }
    if (!url.pathname.endsWith('.mp4')) return void response.writeHead(404, { 'Content-Length': 0 }).end()
    let start = 0
    let end = data.length - 1
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '')
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]))
      end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end
    }
    response.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {})
    })
    if (request.method === 'HEAD') return void response.end()
    if (!url.pathname.startsWith('/slow')) return void response.end(data.subarray(start, end + 1))
    // Slow delivery keeps a real task running long enough for pause, resume and cancel.
    let offset = start
    const timer = setInterval(() => {
      const next = Math.min(offset + 256, end + 1)
      response.write(data.subarray(offset, next))
      offset = next
      if (offset > end) { clearInterval(timer); response.end() }
    }, 200)
    response.once('close', () => clearInterval(timer))
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { url: `http://127.0.0.1:${server.address().port}`, requests, video, bytes: data.length, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }) }
}

/**
 * Runs the visible journey (PREP section 3 step 4) and the hidden ShareCapture
 * journey (step 5) with the recorder on, then assesses the trace.
 */
// What this journey must show. Selected procedures the journey drives must go
// over RPC; the residual legacy routes the I4b ruling keeps must stay legacy.
// The new document's mount-time Player detach precedes publication (OWNER-REVIEW
// 125, owner-accepted 2026-12-03), so it is the one allowed pre-publication call.
export const bindingPlan = {
  visible: [
    {
      required: [
        'Downloads.StartDownload', 'Downloads.PauseDownload', 'Downloads.ResumeDownload', 'Downloads.CancelDownload', 'Downloads.RetryDownload',
        'Player.Attach', 'Player.Detach', 'Thumbnail.GetThumbnailPath', 'BrowserCookies.GetExtensionConnection',
        'Files.CopyFileToClipboard', 'History.RemoveHistoryItems', 'Files.DeleteFile', 'Settings.Set'
      ],
      legacyRequired: ['download.getVideoInfoWithCommand', 'download.getActiveDownloads', 'history.getHistory', 'browserCookies.inspectCookieHealth'],
      allowPrePublication: ['player.detach']
    },
    {
      required: ['Player.Detach', 'Thumbnail.GetThumbnailPath'],
      legacyRequired: ['download.getActiveDownloads', 'history.getHistory'],
      allowPrePublication: ['player.detach']
    }
  ],
  replacements: [[0, 1]],
  // caption, prompt and agent cards, the Mermaid export, then the aborted export.
  capture: [
    { family: captureContract.cardFamily },
    { family: captureContract.cardFamily },
    { family: captureContract.cardFamily },
    { family: captureContract.mermaidFamily },
    { family: captureContract.mermaidFamily, aborted: true }
  ]
}

export async function packagedBindings(owned, cdp, command) {
  const evidence = path.join(owned.run, 'bindings')
  await fs.mkdir(evidence, { recursive: true })
  const main = await mainInspector(owned)
  const steps = []
  const view = async (expression) => {
    const result = await cdp.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const run = async (expression) => {
    const result = await main.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const until = async (expression, label, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const value = await view(expression)
      if (value) return value
      if (Date.now() > deadline) throw new Error(`Binding journey deadline: ${label}`)
      await delay(150)
    }
  }
  const capture = async (name) => {
    const shot = await command('Page.captureScreenshot', { format: 'png' })
    await fs.writeFile(path.join(evidence, `${name}.png`), Buffer.from(shot.data, 'base64'))
    const dom = await view(`({url:location.href,text:document.body.innerText,rows:[...document.querySelectorAll('[data-download-id]')].map(n=>({id:n.dataset.downloadId,text:n.innerText})),dialogs:[...document.querySelectorAll('[role=dialog]')].map(n=>n.innerText),html:document.body.outerHTML.length})`)
    await fs.writeFile(path.join(evidence, `${name}.dom.json`), JSON.stringify(dom, null, 2))
    return dom
  }
  const step = async (name, action) => {
    const started = Date.now()
    try {
      const value = await action()
      steps.push({ name, ok: true, ms: Date.now() - started, value })
      return value
    } catch (error) {
      steps.push({ name, ok: false, ms: Date.now() - started, error: String(error?.stack ?? error) })
      try { await capture(`failure-${name}`) } catch {}
      throw error
    }
  }
  const media = await startMedia(owned, path.join(owned.run, 'binding-media'))
  let failure
  try {
    // Same fixed viewport as the golden renderer cases; the headless window is
    // otherwise 1x1 and the virtual download list renders no rows.
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await installBindingTrace(main)
    // The recorder starts before this document: reload so the whole visible
    // binding lifecycle (connect, Watch, registration, reads) is recorded.
    await step('reload-under-observer', async () => {
      await view('location.reload(); true')
      await delay(1500)
      await until(`document.readyState==='complete' && document.body.innerText.length>0`, 'reloaded document')
      return capture('home')
    })
    const click = (label) =>
      until(
        `(()=>{const button=[...document.querySelectorAll('button,[role=tab],[role=menuitem]')].find(n=>!n.disabled&&n.getClientRects().length&&(n.getAttribute('aria-label')===${JSON.stringify(label)}||n.innerText.trim()===${JSON.stringify(label)}));if(!button)return false;button.click();return true})()`,
        `control ${label}`
      )
    const typeUrl = async (value) => {
      const field = `[...document.querySelectorAll('textarea')].find(n=>n.placeholder===${JSON.stringify(labels.download.urlPlaceholder)}&&!n.disabled&&n.getClientRects().length)`
      await until(`(()=>{const n=${field};if(!n)return false;n.focus();n.select();return document.activeElement===n})()`, 'visible URL field')
      await command('Input.insertText', { text: value })
      await until(`(${field})?.value===${JSON.stringify(value)}`, 'URL entry')
    }
    const rowsMatching = (needle) => `[...document.querySelectorAll('[data-download-id]')].filter(n=>n.innerText.includes(${JSON.stringify(needle)}))`
    const rowControls = (needle) =>
      view(`${rowsMatching(needle)}.map(n=>({id:n.dataset.downloadId,text:n.innerText,controls:[...n.querySelectorAll('button,[role=button],[role=checkbox],a')].map(b=>({tag:b.tagName,label:b.getAttribute('aria-label'),title:b.title,text:b.innerText.trim(),testid:b.dataset.testid}))}))`)
    const closeDialogs = () => view(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>['Close','Cancel'].includes(b.getAttribute('aria-label')??b.innerText.trim())).forEach(b=>b.click());document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true`)
    await step('one-click-admission', async () => {
      await click(labels.download.pasteUrlButton)
      await typeUrl(`${media.url}/binding-one-click.mp4`)
      await click(labels.download.fetch)
      await until(`${rowsMatching('binding-one-click')}.length>0`, 'one-click row', 60_000)
      await delay(4000)
      await capture('one-click')
      return rowControls('binding-one-click')
    })
    await step('metadata-dialog', async () => {
      await closeDialogs()
      await click(labels.download.pasteUrlButton)
      const toggled = await view(`(()=>{const t=document.querySelector('[data-testid="add-url-one-click"]');if(!t)return false;const before=t.getAttribute('aria-checked')??t.getAttribute('data-state');t.click();return before})()`)
      await typeUrl(`${media.url}/binding-dialog-master.m3u8`)
      await click(labels.download.fetch)
      await until(`[...document.querySelectorAll('[role=dialog]')].some(n=>n.innerText.includes(${JSON.stringify(labels.download.downloadVideo)}))`, 'metadata dialog', 60_000)
      const dialog = await capture('metadata-dialog')
      await click(labels.download.downloadVideo)
      await until(`${rowsMatching('binding-dialog')}.length>0`, 'dialog row', 60_000)
      return { toggled, dialog: dialog.dialogs }
    })
    const setOneClick = async (wanted) => {
      await closeDialogs()
      await click(labels.download.pasteUrlButton)
      await until(`Boolean(document.querySelector('[data-testid="add-url-one-click"]'))`, 'one-click toggle')
      // The Base UI switch keeps its state on the inner role=switch element.
      const node = `(()=>{const t=document.querySelector('[data-testid="add-url-one-click"]');return t.matches('[role=switch]')?t:(t.querySelector('[role=switch]')??t)})()`
      const state = () => view(`(()=>{const n=${node};return n.getAttribute('aria-checked')??(n.hasAttribute('data-checked')?'true':n.hasAttribute('data-unchecked')?'false':null)})()`)
      const before = await state()
      assert(before === 'true' || before === 'false', `Unreadable one-click switch state: ${before}`)
      if ((before === 'true') !== wanted) {
        await view(`${node}.click()`)
        await until(`(()=>{const n=${node};return n.getAttribute('aria-checked')===${JSON.stringify(String(wanted))}||n.hasAttribute(${JSON.stringify(wanted ? 'data-checked' : 'data-unchecked')})})()`, 'one-click switch')
      }
      return { before, after: await state() }
    }
    await step('invalid-admission', async () => {
      await setOneClick(false)
      await typeUrl('not a valid url')
      const fetchState = await view(`[...document.querySelectorAll('button')].filter(n=>n.innerText.trim()===${JSON.stringify(labels.download.fetch)}).map(n=>n.disabled)`)
      await view(`(()=>{const b=[...document.querySelectorAll('button')].find(n=>n.innerText.trim()===${JSON.stringify(labels.download.fetch)});if(b&&!b.disabled)b.click();return true})()`)
      await delay(2500)
      return { fetchState, dom: (await capture('invalid-admission')).dialogs }
    })
    await step('slow-task', async () => {
      await setOneClick(true)
      await typeUrl(`${media.url}/slow-binding.mp4`)
      await click(labels.download.fetch)
      await until(`${rowsMatching('slow-binding')}.length>0`, 'slow row', 60_000)
      await delay(2000)
      const controls = await rowControls('slow-binding')
      await view(`${rowsMatching('slow-binding')}[0].querySelector('[aria-label="More actions"]').click()`)
      await delay(500)
      const menu = await view(`[...document.querySelectorAll('[role=menuitem],[role=menu] button')].map(n=>({text:n.innerText.trim(),label:n.getAttribute('aria-label'),disabled:n.getAttribute('aria-disabled')}))`)
      await capture('slow-menu')
      await view(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));true`)
      return { controls, menu }
    })
    const rowButton = (needle, label) =>
      until(`(()=>{const row=${rowsMatching(needle)}[0];const b=row&&[...row.querySelectorAll('button')].find(n=>n.getAttribute('aria-label')===${JSON.stringify(label)}&&!n.disabled);if(!b)return false;b.click();return true})()`, `${label} on ${needle}`, 60_000)
    const hasRowButton = (needle, label) =>
      until(`(()=>{const row=${rowsMatching(needle)}[0];return Boolean(row&&[...row.querySelectorAll('button')].some(n=>n.getAttribute('aria-label')===${JSON.stringify(label)}))})()`, `${label} shown on ${needle}`, 60_000)
    const rowState = (needle) => view(`(()=>{const row=${rowsMatching(needle)}[0];return row?[...row.querySelectorAll('button')].map(n=>n.getAttribute('aria-label')):null})()`)
    await step('pause-resume', async () => {
      const out = {}
      await rowButton('slow-binding', 'Pause')
      await hasRowButton('slow-binding', 'Resume')
      out.paused = await rowControls('slow-binding')
      await capture('slow-paused')
      await rowButton('slow-binding', 'Resume')
      await until(`(()=>{const row=${rowsMatching('slow-binding')}[0];return Boolean(row&&[...row.querySelectorAll('button')].some(n=>['Pause','Play'].includes(n.getAttribute('aria-label'))))})()`, 'resumed slow row', 60_000)
      out.resumed = await rowControls('slow-binding')
      await until(`(()=>{const row=${rowsMatching('slow-binding')}[0];return Boolean(row&&[...row.querySelectorAll('button')].some(n=>n.getAttribute('aria-label')==='Play'))})()`, 'resumed slow row completes', 120_000)
      out.completed = await rowControls('slow-binding')
      return out
    })
    await step('cancel-retry', async () => {
      const out = {}
      await setOneClick(true)
      await typeUrl(`${media.url}/slow-cancel.mp4`)
      await click(labels.download.fetch)
      await hasRowButton('slow-cancel', 'Cancel')
      await delay(1500)
      out.running = await rowState('slow-cancel')
      await rowButton('slow-cancel', 'Cancel')
      await until(`(()=>{const row=${rowsMatching('slow-cancel')}[0];return Boolean(row&&![...row.querySelectorAll('button')].some(n=>n.getAttribute('aria-label')==='Pause'))})()`, 'cancelled row', 60_000)
      await delay(1000)
      out.cancelled = await rowControls('slow-cancel')
      await capture('slow-cancelled')
      const retry = out.cancelled[0]?.controls.find((control) => /retry/i.test(control.label ?? ''))
      assert(retry, `No retry control on the cancelled row: ${JSON.stringify(out.cancelled)}`)
      await rowButton('slow-cancel', retry.label)
      await until(`(()=>{const row=${rowsMatching('slow-cancel')}[0];return Boolean(row&&[...row.querySelectorAll('button')].some(n=>n.getAttribute('aria-label')==='Play'))})()`, 'retried row completes', 180_000)
      out.retried = await rowControls('slow-cancel')
      await capture('slow-retried')
      return out
    })
    await step('duplicate-admission', async () => {
      const before = await view(`${rowsMatching('binding-one-click')}.length`)
      await setOneClick(true)
      await typeUrl(`${media.url}/binding-one-click.mp4`)
      await click(labels.download.fetch)
      await delay(4000)
      const dom = await capture('duplicate-admission')
      return { before, after: await view(`${rowsMatching('binding-one-click')}.length`), dialogs: dom.dialogs, toasts: await view(`[...document.querySelectorAll('[data-sonner-toast]')].map(n=>n.innerText)`) }
    })
    await step('file-action', async () => {
      await closeDialogs()
      await view(`${rowsMatching('binding-dialog-master')}[0].querySelector('[aria-label="More actions"]').click()`)
      await until(`[...document.querySelectorAll('[role=menuitem]')].some(n=>n.innerText.trim()==='Copy to clipboard'&&n.getAttribute('aria-disabled')!=='true')`, 'copy file action')
      await view(`[...document.querySelectorAll('[role=menuitem]')].find(n=>n.innerText.trim()==='Copy to clipboard').click()`)
      await delay(1500)
      return { toasts: await view(`[...document.querySelectorAll('[data-sonner-toast]')].map(n=>n.innerText)`) }
    })
    await step('player', async () => {
      await rowButton('binding-dialog-master', 'Play')
      await until(`(()=>{const v=document.querySelector('video');return Boolean(v&&v.readyState>=1&&v.duration>0)})()`, 'player media', 60_000)
      const opened = await view(`(()=>{const v=document.querySelector('video');return {duration:v.duration,width:v.videoWidth,height:v.videoHeight,src:v.currentSrc.replace(/^[^:]+:/,'<scheme>:').length>0}})()`)
      const played = await view(`(async()=>{const v=document.querySelector('video');v.muted=true;await v.play();await new Promise(r=>setTimeout(r,700));const playing=!v.paused&&v.currentTime>0;v.pause();const paused=v.paused;v.currentTime=1.5;await new Promise(r=>v.addEventListener('seeked',r,{once:true}));return {playing,paused,seekTime:v.currentTime}})()`)
      await capture('player')
      await rowButton('binding-one-click', 'Play')
      await delay(2500)
      const replaced = await view(`(()=>{const v=document.querySelector('video');return v?{duration:v.duration,width:v.videoWidth,height:v.videoHeight}:null})()`)
      await capture('player-replaced')
      // The bar has no close control; replacing the media runs the hook cleanup, which detaches.
      return { opened, played, replaced }
    })
    await step('multi-select-delete', async () => {
      await closeDialogs()
      // The master checkbox selects all from mixed and clears from all, so two presses at most leave nothing selected.
      for (let press = 0; press < 2; press++) {
        const pressed = await view("(()=>{const n=document.querySelector('[data-testid=download-selection-master]');if(!n)return false;n.click();return true})()")
        if (!pressed) break
        await delay(400)
      }
      assert.equal(await view("Boolean(document.querySelector('[data-testid=download-selection-toolbar]'))"), false, 'Selection did not clear')
      const files = await fs.readdir(path.join(owned.run, 'home/Downloads/VidBee')).catch(() => [])
      await rowButton('binding-one-click', 'Select item')
      await rowButton('slow-cancel', 'Select item')
      const selected = await until("document.querySelector('[data-testid=download-selection-toolbar]')?.getAttribute('aria-label')", 'selection toolbar')
      await view("document.querySelector('[data-testid=download-selection-delete]').click()")
      const dialog = await until("document.querySelector('[role=dialog]')?.innerText", 'bulk confirmation')
      await view("document.querySelector('[role=dialog] [role=checkbox]').click()")
      await view("[...document.querySelectorAll('[role=dialog] button')].find(button => button.textContent.trim() === 'Remove').click()")
      await until(`${rowsMatching('slow-cancel')}.length===0 && ${rowsMatching('binding-one-click')}.length===0`, 'removed rows')
      await delay(1000)
      const after = await fs.readdir(path.join(owned.run, 'home/Downloads/VidBee')).catch(() => [])
      await capture('multi-select-deleted')
      return { selected, dialog, filesBefore: files.sort(), filesAfter: after.sort() }
    })
    await step('cookies', async () => {
      await click('Set up cookies')
      await delay(2000)
      const dom = await capture('cookies')
      await closeDialogs()
      await delay(500)
      return { dialogs: dom.dialogs, url: dom.url }
    })
    await step('reload-remount', async () => {
      await view("location.hash='#/'; true")
      await delay(500)
      await view('location.reload(); true')
      await delay(1500)
      await until(`${rowsMatching('binding-dialog-master')}.length===1`, 'history row after reload', 60_000)
      const dom = await capture('after-reload')
      return { rows: dom.rows.map((row) => row.text.split('\n')[0]) }
    })
    await step('share-capture', async () => {
      const facts = (bytes) => ({ size: bytes.length, signature: [...bytes.subarray(0, 8)], width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) })
      const out = {}
      const payloads = {
        caption: { kind: 'caption', sourceTitle: 'Synthetic field notes', sourceByline: 'Fixture narrator', tagline: 'Synthetic binding fixture', quote: { quote: 'The river is clear.', before: 'Morning.', after: 'Sunset.', startMs: 0, endMs: 950 } },
        prompt: { kind: 'prompt', sourceTitle: 'Synthetic field notes', sourceByline: 'Fixture narrator', tagline: 'Synthetic binding fixture', markdown: 'The river is clear.', promptTitle: 'Overview', userText: null },
        agent: { kind: 'prompt', sourceTitle: 'Synthetic field notes', sourceByline: 'Fixture narrator', tagline: 'Synthetic binding fixture', markdown: 'The notes mention a clear river.', promptTitle: 'Chat', userText: 'Summarize the recording.', thinkingLabel: 'Thought for 1 second' }
      }
      for (const [name, payload] of Object.entries(payloads)) {
        // The production visible entry the transcript share buttons use.
        const bytes = Buffer.from(await view(`(async()=>Array.from(new Uint8Array(await window.electron.ipcRenderer.invoke('window.captureShareCard', ${JSON.stringify(payload)}))))()`))
        await fs.writeFile(path.join(evidence, `capture-${name}.png`), bytes)
        out[name] = facts(bytes)
      }
      const mermaid = `(async()=>{const fs=process.mainModule.require('node:fs');const dir=process.resourcesPath+'/app.asar/out/main/';const file=fs.readdirSync(dir).find(f=>f.startsWith('share-capture-window-')&&f.endsWith('.js'));const host=process.mainModule.require(dir+file);globalThis.__bindingMermaid=new AbortController();const image=await host.exportMermaidDiagram({source:'flowchart LR\\n  A[Synthetic] --> B[Binding]',format:'png',theme:'light'},__bindingMermaid.signal);return {format:image.format,width:image.width,height:image.height,bytes:Buffer.from(image.data).toString('base64')}})()`
      const diagram = await run(mermaid)
      const diagramBytes = Buffer.from(diagram.bytes, 'base64')
      await fs.writeFile(path.join(evidence, 'capture-mermaid.png'), diagramBytes)
      out.mermaid = { format: diagram.format, width: diagram.width, height: diagram.height, ...facts(diagramBytes) }
      const targets = async () => (await (await fetch('http://127.0.0.1:9230/json', { signal: AbortSignal.timeout(5000) })).json()).filter((target) => target.url.endsWith('#/share-capture'))
      out.hiddenAfterMermaid = (await targets()).length
      assert.equal(out.hiddenAfterMermaid, 0)
      const commands = "globalThis.__bindingTrace.events.filter(e=>e.kind==='deliver'&&e.frame?.values?.some(v=>v.tag==='Observation'&&v.token?.family==='capture-mermaid'&&v.requestId>0)).length"
      const commandsBefore = await run(commands)
      // Abort: the export's own signal (an MCP client disconnect in production) destroys the hidden renderer mid-export.
      await run(`(()=>{const fs=process.mainModule.require('node:fs');const dir=process.resourcesPath+'/app.asar/out/main/';const file=fs.readdirSync(dir).find(f=>f.startsWith('share-capture-window-')&&f.endsWith('.js'));const host=process.mainModule.require(dir+file);globalThis.__bindingMermaid=new AbortController();globalThis.__bindingAbort=host.exportMermaidDiagram({source:'flowchart LR\\n  A[Aborted] --> B[Export]',format:'png',theme:'light'},__bindingMermaid.signal).then(()=>({settled:'fulfilled'}),error=>({settled:'rejected',name:error?.name,message:String(error?.message??error)}));return true})()`)
      // Wait until this export has delivered a render command to its hidden document.
      const deadline = Date.now() + 30_000
      while ((await run(commands)) <= commandsBefore) {
        assert(Date.now() < deadline, 'Hidden Mermaid renderer never received its render command')
        await delay(5)
      }
      await run('(__bindingMermaid.abort(), true)')
      out.abort = await run('__bindingAbort')
      assert.equal(out.abort.settled, 'rejected')
      assert.equal(out.abort.message, 'Share capture window was closed')
      await delay(1000)
      out.hiddenAfterAbort = (await targets()).length
      assert.equal(out.hiddenAfterAbort, 0)
      return out
    })
  } catch (error) {
    failure = error
  } finally {
    await media.close()
  }
  const trace = await readBindingTrace(main)
  const removed = await removeBindingTrace(main)
  main.close()
  await fs.writeFile(path.join(evidence, 'trace.json'), JSON.stringify(trace))
  const assessment = assessBindingTrace(trace, bindingPlan)
  return { steps, failure: failure ? String(failure?.stack ?? failure) : undefined, observerRemoved: removed, assessment, media: { url: media.url, requests: media.requests.length } }
}
