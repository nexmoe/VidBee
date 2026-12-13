// @surface desktop-settings-download-ipc; no normal application entry point is launched.

import { Session } from 'node:inspector'
import { test } from 'node:test'
import electron from 'electron'

const { app, BrowserWindow, session } = electron
app.setActivationPolicy('prohibited')
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})

import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const root = process.env.PROBE_ROOT
const profile = process.env.PROBE_PROFILE
for (const [name, relative] of [
  ['appData', 'Data/Roaming'],
  ['userData', 'Data/UserData'],
  ['sessionData', 'Data/SessionData'],
  ['logs', 'Data/Logs'],
  ['downloads', 'Downloads'],
  ['temp', 'Temp']
]) {
  const directory = path.join(profile, relative)
  fs.mkdirSync(directory, { recursive: true })
  app.setPath(name, directory)
}
const coverage = new Session()
coverage.connect()
const inspect = (method, params = {}) =>
  new Promise((resolve, reject) =>
    coverage.post(method, params, (error, result) => (error ? reject(error) : resolve(result)))
  )
const rows = []
let source, server, win
const services = []
let failed = false
const wav = Buffer.alloc(16_044)
wav.write('RIFF', 0)
wav.writeUInt32LE(16_036, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(8000, 24)
wav.writeUInt32LE(16_000, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(16_000, 40)
const record = (name, evidence) => {
  rows.push({ name, result: 'passed', evidence })
  console.info('PASS', name, JSON.stringify(evidence))
}
const execute = (code) => win.webContents.executeJavaScript(code)
const deadline = (promise, message, timeout = 45_000) => {
  let timer
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeout)
    })
  ]).finally(() => clearTimeout(timer))
}
app
  .whenReady()
  .then(async () => {
    await test('user desktop downloads use the complete managed engine and saved settings', async () => {
      try {
        // Given an isolated hidden desktop, private settings/database and owned local WAV.
        await inspect('Profiler.enable')
        await inspect('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
        session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
          const allowed =
            details.url.startsWith('file:') ||
            details.url.startsWith('http://127.0.0.1:') ||
            details.url === 'about:blank'
          callback({ cancel: !allowed })
        })
        source = (await import(pathToFileURL(path.join(root, 'desktop-e2e/main.mjs')).href)).fixture
        await source.ffmpegManager.initialize()
        source.createServices([source.SettingsService, source.DownloadService])
        // Unused worker existence is required by the production executor router; it must never execute.
        await fsp.writeFile(
          path.join(root, 'desktop-e2e/transcription-worker.js'),
          "throw new Error('Unexpected transcription execution in engine probe')"
        )
        const requests = []
        server = http.createServer((req, res) => {
          requests.push({
            at: performance.now(),
            path: req.url,
            marker: req.headers['x-vidbee-kernel-test']
          })
          res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length })
          res.end(wav)
        })
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        const url = `http://127.0.0.1:${server.address().port}/fixture.wav`
        win = new BrowserWindow({
          show: false,
          focusable: false,
          skipTaskbar: true,
          paintWhenInitiallyHidden: false,
          webPreferences: {
            offscreen: true,
            backgroundThrottling: false,
            contextIsolation: true,
            sandbox: true,
            preload: path.join(root, 'desktop-e2e/preload.cjs')
          }
        })
        for (const event of ['show', 'focus']) {
          win.on(event, () => {
            console.error('ISOLATION VIOLATION', event)
            app.exit(99)
          })
        }
        await win.loadFile(path.join(root, 'desktop-e2e/index.html'))
        const configPath = path.join(profile, 'yt-dlp.conf')
        await fsp.writeFile(configPath, '--add-header X-VidBee-Kernel-Test:542\n--no-plugin-dirs\n')
        const saved = await execute(
          `window.probe.preferences(${JSON.stringify(path.join(profile, 'Downloads'))}, ${JSON.stringify(configPath)})`
        )
        assert.equal(saved.configPath, configPath)
        assert.equal(saved.browserForCookies, 'none')
        assert.equal(saved.cookiesPath, '')
        assert.equal(saved.proxy, '')
        assert.equal(saved.downloadSubtitles, false)
        record(
          'user settings persist through production renderer store and IPC in the independent profile',
          {
            browserForCookies: saved.browserForCookies,
            proxy: saved.proxy,
            downloadSubtitles: saved.downloadSubtitles,
            downloadPath: saved.downloadPath
          }
        )
        // When settings, metadata IPC and the actual admission/queue/executor process the local media.
        const comparison = []
        for (const layout of ['onedir']) {
          const preparationStart = performance.now()
          const engine = source.initializeYtDlpKernelService()
          services.push(engine)
          assert.equal(await engine.prepare(), true)
          assert.equal(engine.getStatus().source, 'managed')
          const preparationMs = performance.now() - preparationStart
          const node = source.resolveElectronNodePath()
          const quickJs = path.join(process.resourcesPath, 'resources/quickjs/qjs')
          const options = {
            cwd: profile,
            env: process.env,
            encoding: 'utf8',
            timeout: 8000,
            windowsHide: true
          }
          const versions = source.probeRuntimes(node, quickJs, options)
          source.probeRuntimeDiscovery(source.ytdlpManager.getPath(), node, quickJs, versions, {
            ...options,
            timeout: 30_000
          })
          record(
            'user primary Node and locked QuickJS fallback are discovered by the native engine',
            versions
          )
          await source.startDesktopTaskQueue()
          const queue = source.getDesktopTaskQueue()
          assert.equal(source.isDesktopTaskQueuePersistent(), true)
          const ipcStart = performance.now()
          const info = await deadline(
            execute(`window.probe.info(${JSON.stringify(url)})`),
            'metadata IPC deadline'
          )
          const infoMs = performance.now() - ipcStart
          assert.equal(info.title, 'fixture')
          assert.equal(info.url, url)
          const trials = []
          for (let index = 0; index < 2; index += 1) {
            const id = `fixture-${layout}-${index}`
            const trialUrl = `${url}?fixture=${layout}-${index}`
            let firstInformationMs
            let terminalResolve
            const completed = new Promise((resolve) => {
              terminalResolve = resolve
            })
            const start = performance.now()
            const offset = requests.length
            const off = queue.subscribe((event) => {
              if (event.taskId !== id || event.type !== 'transition') {
                return
              }
              const task = queue.get(id)
              if (task?.input.title === 'fixture' && firstInformationMs == null) {
                firstInformationMs = performance.now() - start
              }
              if (['completed', 'failed', 'retry-scheduled'].includes(event.to)) {
                terminalResolve({ event, task })
              }
            })
            try {
              assert.equal(
                await execute(
                  `window.probe.start(${JSON.stringify(id)}, ${JSON.stringify(trialUrl)})`
                ),
                true
              )
              const { event, task } = await deadline(completed, 'queue completion deadline')
              assert.equal(event.to, 'completed', JSON.stringify(task.lastError))
              assert.deepEqual(await fsp.readFile(task.output.filePath), wav)
              assert.equal(task.input.options.settings.configPath, configPath)
              assert.equal(
                requests.slice(offset).every((request) => request.marker === '542'),
                true
              )
              assert.equal(task.input.options.settings.browserForCookies, 'none')
              assert.equal(task.input.options.settings.downloadSubtitles, false)
              assert.equal(task.input.title, 'fixture')
              assert.equal(typeof firstInformationMs, 'number')
              const attempts = source
                .getDatabaseConnection()
                .sqlite.prepare('SELECT COUNT(*) AS n FROM attempts WHERE task_id = ?')
                .get(id).n
              assert.equal(attempts, 1)
              trials.push({
                firstInformationMs,
                completedMs: performance.now() - start,
                requests: requests
                  .slice(offset)
                  .map((item) => ({ path: item.path, afterMs: item.at - start })),
                bytes: wav.length,
                attempts
              })
              record(`user ${layout} admission and local task ${index + 1} complete`, trials.at(-1))
            } finally {
              off()
            }
          }
          comparison.push({
            layout,
            enginePath: source.ytdlpManager.getPath(),
            preparationMs,
            directMetadataIpcMs: infoMs,
            trials
          })
          record(
            `user metadata admission and queue download complete using the managed ${layout} engine`,
            comparison.at(-1)
          )
        }
        // Then warm first information, complete output, saved settings and background isolation meet their contracts.
        const directory = comparison.find((row) => row.layout === 'onedir')
        assert(
          directory.trials.every((trial) => trial.firstInformationMs < 2000),
          'Warm directory first-information budget'
        )
        assert(
          directory.trials.every((trial) => trial.completedMs < 4000),
          'Warm directory full local task budget'
        )
        record('user repeated full local task avoids the repeated engine startup delay', {
          comparison,
          scope:
            'loopback WAV, real production renderer settings/IPC/admission/SQLite queue/executor/wrapper; no remote extractor or reporter profile'
        })
        // An owned process with no output still honors metadata cancellation.
        await assert.rejects(
          source.runYtDlpMetadataCommand(
            process.env.PROBE_NODE,
            ['-e', 'setInterval(() => {}, 1000)'],
            AbortSignal.timeout(60)
          ),
          /aborted/
        )
        record('user metadata cancellation remains functional', { abortedAfterMs: 60 })
        assert.equal(win.isVisible(), false)
        assert.equal(win.isFocused(), false)
        record('user desktop diagnostic remains hidden and unfocused', {
          visible: false,
          focused: false,
          offscreen: true,
          activationPolicy: 'prohibited'
        })
      } catch (error) {
        failed = true
        rows.push({ result: 'failed', error: error.stack })
        console.error(error.stack)
        throw error
      }
    })
  })
  .catch((error) => {
    failed = true
    console.error(error.stack)
    rows.push({ result: 'failed', error: error.stack })
  })
  .finally(async () => {
    for (const engine of services) {
      engine.stop()
    }
    try {
      await source?.stopDesktopTaskQueue()
    } catch (error) {
      failed = true
      console.error(error)
    }
    if (server) {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
    if (win) {
      win.destroy()
    }
    const prefix = 'desktop-e2e'
    await fsp.writeFile(
      path.join(root, `receipts/${prefix}-path.json`),
      JSON.stringify(rows, null, 2)
    )
    await fsp.writeFile(
      path.join(root, `receipts/${prefix}-coverage.json`),
      JSON.stringify(await inspect('Profiler.takePreciseCoverage'))
    )
    app.exit(failed ? 1 : 0)
  })
