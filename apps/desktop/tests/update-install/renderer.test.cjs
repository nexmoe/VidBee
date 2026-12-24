'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { spawn } = require('node:child_process')
const { createRequire } = require('node:module')
const { once } = require('node:events')
const { test } = require('node:test')
const { fixture, root, desktop, evidenceDir, esbuild } = require('./fixture.cjs')
const dir = evidenceDir
const renderer = path.join(desktop, 'src/renderer/src')
const nativeRequire = createRequire(path.join(desktop, 'package.json'))
const english = JSON.parse(
  fs.readFileSync(path.join(root, 'packages/i18n/src/locales/en.json'), 'utf8')
)
const missingMessage =
  'The original AppImage is missing or unavailable. Download and manually install the latest AppImage from the download page.'
assert.equal(english.about.notifications.appImageUnavailable, missingMessage)
const layout = fs.readFileSync(path.join(renderer, 'app-layout.tsx'), 'utf8')
const effectStart = layout.lastIndexOf(
  '  useEffect(() => {',
  layout.indexOf('    const resetDownloadState = () => {')
)
const effectEndMarker = '  }, [i18n, setUpdateAvailable, setUpdateReady])'
const effect = layout.slice(
  effectStart,
  layout.indexOf(effectEndMarker, effectStart) + effectEndMarker.length
)
assert.ok(effect.includes('const handleUpdateError'))
assert.ok(effect.includes('void restartToInstallUpdate()'))
const about = fs.readFileSync(path.join(renderer, 'pages/About.tsx'), 'utf8')
const aboutHandler = about.slice(
  about.indexOf('  const handleRestartToUpdate = () => {'),
  about.indexOf('  const handleCheckForUpdates = async')
)
assert.ok(aboutHandler.includes('void restartToInstallUpdate()'))
const bridge = `
window.probe = { listeners: new Map(), ipc: [], toasts: [], mounted: false, lastRequest: null };
window.probe.emit = (channel, value) => { for(const listener of window.probe.listeners.get(channel) || []) listener(value); };
window.probe.toast = (kind, message, options) => {
  window.probe.toasts.push({kind, message});
  const item = document.createElement('p'); item.textContent = message; item.dataset.toast = kind;
  document.getElementById('toasts').append(item);
  if(options?.action) { const button = document.createElement('button'); button.dataset.restart = 'toast'; button.textContent = options.action.label; button.onclick = options.action.onClick; item.append(button); }
};
window.electron = { ipcRenderer: { invoke(channel, ...args) {
  window.probe.ipc.push({channel, args});
  const request = fetch('/ipc', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({channel,args}) }).then(r => r.json()).then(payload => {
    for(const event of payload.events) window.probe.emit(event.channel,event.value);
    window.probe.snapshot = payload.snapshot;
    window.probe.settled = true;
    if(payload.error) throw new Error(payload.error);
    return payload.value;
  });
  window.probe.lastRequest = request;
  return request;
} } };
window.api = { on(channel, callback) { const entries = window.probe.listeners.get(channel) || []; entries.push(callback); window.probe.listeners.set(channel, entries); return callback; }, removeListener(channel, callback) { window.probe.listeners.set(channel, (window.probe.listeners.get(channel)||[]).filter(x=>x!==callback)); } };
window.addEventListener('unhandledrejection', event => { window.probe.unhandled = String(event.reason); });
`
const toastSource = `export const toast = { info: (message,options) => window.probe.toast('info',message,options), error: (message,options) => window.probe.toast('error',message,options) };`
fs.writeFileSync(path.join(dir, 'ui-toast.ts'), toastSource)
async function build() {
  const entry = `
import React, { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useSetAtom } from 'jotai'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { ipcEvents, ipcServices } from '@renderer/lib/ipc'
import { updateReadyAtom, updateAvailableAtom } from '@renderer/store/update'
import { UpdateRestartNotice } from '@renderer/components/update/UpdateRestartNotice'
import { toast } from './ui-toast'
import { restartToInstallUpdate } from '@renderer/lib/restart-to-install-update'
const logger = {info(){},error(){}}
await i18n.use(initReactI18next).init({lng:'en', resources:{en:{translation:${JSON.stringify(english)}}}, interpolation:{escapeValue:false}})
function UpdateListener() {
  const setUpdateReady = useSetAtom(updateReadyAtom)
  const setUpdateAvailable = useSetAtom(updateAvailableAtom)
  const updateDownloadInProgressRef = useRef(false)
  ${effect}
  ${aboutHandler}
  useEffect(() => { window.probe.mounted = true }, [])
  return <button data-restart="about" onClick={handleRestartToUpdate}>About restart</button>
}
createRoot(document.getElementById('root')!).render(<><UpdateListener/><UpdateRestartNotice/></>)
`
  fs.writeFileSync(path.join(dir, 'ui-entry.tsx'), entry)
  await esbuild.build({
    entryPoints: [path.join(dir, 'ui-entry.tsx')],
    outfile: path.join(dir, 'ui.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome130',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: {
      '@renderer': renderer,
      react: path.dirname(nativeRequire.resolve('react/package.json')),
      'react-dom': path.dirname(nativeRequire.resolve('react-dom/package.json')),
      jotai: path.dirname(nativeRequire.resolve('jotai/package.json')),
      i18next: path.dirname(nativeRequire.resolve('i18next/package.json')),
      'react-i18next': path.dirname(nativeRequire.resolve('react-i18next/package.json'))
    },
    plugins: [
      {
        name: 'isolated-toast-sink',
        setup(build) {
          build.onResolve({ filter: /^sonner$/ }, () => ({ path: path.join(dir, 'ui-toast.ts') }))
        }
      }
    ],
    logLevel: 'warning'
  })
}

test('restart controls consume the production install result and catch IPC rejection', async (t) => {
  assert.equal(process.version, 'v22.22.3')
  await build()
  let active
  let scenario
  const receipts = []
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/') {
        scenario = url.searchParams.get('scenario')
        assert.ok(['missing', 'valid', 'rejected'].includes(scenario))
        if (active) {
          active.dispose()
        }
        active = fixture({ file: scenario === 'valid' ? 'valid' : 'missing' })
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(
          `<!doctype html><html><body><h1>Isolated update fixture: ${scenario}</h1><div id="root"></div><div id="toasts"></div><script>${bridge}</script><script type="module" src="/ui.js"></script></body></html>`
        )
        return
      }
      if (req.method === 'GET' && url.pathname === '/ui.js') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.end(fs.readFileSync(path.join(dir, url.pathname.slice(1))))
        return
      }
      if (req.method === 'POST' && url.pathname === '/ipc') {
        let input = ''
        for await (const part of req) {
          input += part
        }
        const { channel, args } = JSON.parse(input)
        assert.equal(channel, 'update.quitAndInstall')
        assert.deepEqual(args, [])
        if (scenario === 'rejected') {
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: 'Fixture IPC rejected',
              events: [],
              snapshot: active.snapshot()
            })
          )
          return
        }
        const start = active.trace.renderer.length
        const value = await active.ipcClient.update.quitAndInstall(...args)
        await active.settle()
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify({
            value,
            events: active.trace.renderer.slice(start),
            snapshot: active.snapshot()
          })
        )
        return
      }
      res.writeHead(404).end()
    } catch (error) {
      res
        .writeHead(500, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ error: error.message, events: [] }))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  const profile = fs.mkdtempSync(path.join(dir, 'chrome-profile-'))
  const chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--disk-cache-dir=${path.join(profile, 'cache')}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-extensions',
      '--disable-component-update',
      '--use-mock-keychain',
      '--password-store=basic',
      '--disable-sync',
      '--disable-breakpad',
      '--no-startup-window',
      'about:blank'
    ],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { HOME: profile, TMPDIR: profile, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }
    }
  )
  let socket
  const childExit = once(chrome, 'exit')
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let stderr = ''
      const timeout = setTimeout(
        () => reject(new Error('Headless Chrome startup deadline')),
        15_000
      )
      chrome.stderr.on('data', (chunk) => {
        stderr += chunk
        const found = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (found) {
          clearTimeout(timeout)
          resolve(found[1])
        }
      })
      chrome.once('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      chrome.once('exit', (code, signal) => {
        clearTimeout(timeout)
        reject(new Error(`Headless Chrome exited early: ${code}/${signal}; ${stderr}`))
      })
    })
    socket = new WebSocket(endpoint)
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
    })
    let sequence = 0
    const pending = new Map()
    const events = new Map()
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      if (message.id) {
        const callback = pending.get(message.id)
        if (!callback) {
          return
        }
        pending.delete(message.id)
        if (message.error) {
          callback.reject(new Error(JSON.stringify(message.error)))
        } else {
          callback.resolve(message.result)
        }
      } else {
        for (const callback of events.get(message.method) || []) {
          callback(message.params)
        }
      }
    })
    const cdp = (method, params = {}, sessionId = null) =>
      new Promise((resolve, reject) => {
        const id = ++sequence
        pending.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      })
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
    const page = (method, params) => cdp(method, params, sessionId)
    await page('Page.enable')
    await page('Runtime.enable')
    const evaluate = async (expression) => {
      const result = await page('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        timeout: 10_000
      })
      if (result.exceptionDetails) {
        throw new Error(JSON.stringify(result.exceptionDetails))
      }
      return result.result.value
    }
    for (const scenario of ['missing', 'valid', 'rejected']) {
      for (const caller of ['notice', 'about', 'toast']) {
        await t.test(`${scenario}: ${caller}`, async () => {
          const loaded = new Promise((resolve) => events.set('Page.loadEventFired', [resolve]))
          await page('Page.navigate', { url: `http://127.0.0.1:${port}/?scenario=${scenario}` })
          await loaded
          await evaluate(
            'new Promise(resolve => { const check = () => window.probe?.mounted ? resolve(true) : requestAnimationFrame(check); check() })'
          )
          await evaluate(
            `window.probe.emit('update:downloaded',{version:'2.7.1'}); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`
          )
          const selector =
            caller === 'about'
              ? '[data-restart="about"]'
              : caller === 'toast'
                ? '[data-restart="toast"]'
                : '#root button:not([data-restart])'
          await evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`)
          await evaluate(
            'new Promise(resolve => { const check = () => window.probe.settled ? setTimeout(resolve, 50) : setTimeout(check, 10); check() })'
          )
          const state = await evaluate(
            '({ipc:window.probe.ipc,toasts:window.probe.toasts,snapshot:window.probe.snapshot,unhandled:window.probe.unhandled || null,text:document.body.innerText})'
          )
          assert.equal(state.ipc.length, 1)
          assert.equal(state.ipc[0].channel, 'update.quitAndInstall')
          assert.deepEqual(state.ipc[0].args, [])
          assert.equal(state.unhandled, null)
          assert.equal(
            state.toasts.some((item) => item.message.startsWith('Failed to check for updates:')),
            false
          )
          if (scenario === 'missing') {
            assert.equal(state.toasts.filter((item) => item.kind === 'error').length, 1)
            assert.ok(state.toasts.some((item) => item.message === missingMessage))
            assert.ok(state.text.includes('manually install the latest AppImage'))
            assert.equal(state.snapshot.quitting, false)
            assert.equal(state.snapshot.prepared, false)
            assert.equal(state.snapshot.promptStops, 0)
            assert.equal(state.snapshot.agentStops, 0)
          } else if (scenario === 'rejected') {
            assert.equal(state.toasts.filter((item) => item.kind === 'error').length, 1)
            assert.ok(
              state.toasts.some(
                (item) =>
                  item.message === 'Failed to restart to install the update: Fixture IPC rejected'
              )
            )
            assert.equal(state.snapshot.quitting, false)
          } else {
            assert.equal(state.toasts.filter((item) => item.kind === 'error').length, 0)
            assert.equal(state.snapshot.quitting, true)
            assert.equal(state.snapshot.prepared, true)
            assert.equal(state.snapshot.completedQuits, 1)
          }
          receipts.push({ scenario, caller, ...state })
          if (caller === 'notice') {
            const shot = await page('Page.captureScreenshot', { format: 'png' })
            fs.writeFileSync(path.join(dir, `ui-${scenario}.png`), Buffer.from(shot.data, 'base64'))
          }
        })
      }
    }
    fs.writeFileSync(
      path.join(dir, 'ui-diagnostics.json'),
      JSON.stringify({ browser: 'isolated headless Chrome', port, receipts }, null, 2)
    )
    await cdp('Browser.close')
    await childExit
  } finally {
    if (socket) {
      socket.close()
    }
    if (chrome.exitCode === null && chrome.signalCode === null) {
      chrome.kill('SIGTERM')
      await childExit
    }
    await new Promise((resolve) => server.close(resolve))
    if (active) {
      active.dispose()
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
