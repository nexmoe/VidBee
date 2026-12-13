// @surface desktop-cancellation-history-ipc

import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import { Session } from 'node:inspector'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, session } from 'electron'

const root = process.env.PROBE_ROOT
const profile = process.env.PROBE_PROFILE
const mode = process.env.PROBE_MODE
const workspace = path.resolve(root, '../../..')
const req = createRequire(path.join(workspace, 'apps/desktop/package.json'))
app.setActivationPolicy('prohibited')
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
for (const [name, dir] of [
  ['appData', 'Data/Roaming'],
  ['userData', 'Data/UserData'],
  ['sessionData', 'Data/SessionData'],
  ['logs', 'Data/Logs'],
  ['downloads', 'Downloads'],
  ['temp', 'Temp']
]) {
  fs.mkdirSync(path.join(profile, dir), { recursive: true })
  app.setPath(name, path.join(profile, dir))
}
const receipts = []
const failures = []
let source, win, server, db, queue
const events = []
const record = (name, evidence) => {
  receipts.push({ name, evidence })
  console.info('PASS', name, JSON.stringify(evidence))
}
const eventually = async (fn, name, timeout = 4000) => {
  const end = Date.now() + timeout
  for (;;) {
    const result = await fn()
    if (result) {
      return result
    }
    if (Date.now() >= end) {
      throw new Error(`Timed out: ${name}`)
    }
    await new Promise(setImmediate)
  }
}
const run = (code) => win.webContents.executeJavaScript(code)
const invoke = (method, ...args) => run(`window.probe.${method}(...${JSON.stringify(args)})`)
const state = () => invoke('state')

const attempt = (id) =>
  db.prepare('SELECT * FROM attempts WHERE task_id = ? ORDER BY attempt_number').all(id)
const journal = (id) =>
  db.prepare('SELECT op,pid,signal FROM process_journal WHERE task_id = ? ORDER BY ts').all(id)
const options = (slug) => ({
  type: 'video',
  url: `https://www.youtube.com/${slug}`,
  title: slug,
  thumbnail:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1T8AAAAASUVORK5CYII=',
  format: 'best',
  customDownloadPath: path.join(profile, 'Downloads')
})
const invocations = async () => {
  try {
    return (await fsp.readFile(path.join(profile, 'argv.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse)
  } catch (error) {
    if (error.code === 'ENOENT') {
      return []
    }
    throw error
  }
}
const closed = async (id) => eventually(() => attempt(id).at(-1)?.ended_at, `closed attempt ${id}`)
let bridgeToken
const origin = 'chrome-extension://gidnfopabhandhndkgihfbnegphbeadp'
let endpoint
const bridge = async (route, method = 'GET', body = undefined) => {
  const response = await fetch(`${endpoint}/extension/v1/${route}`, {
    method,
    headers: {
      Origin: origin,
      Authorization: `Bearer ${bridgeToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  })
  const data = await response.json()
  assert.equal(response.status, 200, JSON.stringify(data))
  return data
}
const connect = async () => {
  const token = crypto.randomBytes(24).toString('hex')
  let consumed = false
  server = http.createServer((request, response) => {
    source
      .handleExtensionCookies(
        request,
        response,
        new URL(request.url, 'http://localhost').pathname,
        (candidate, candidateOrigin) => {
          if (candidate !== token || consumed || candidateOrigin !== origin) {
            return false
          }
          consumed = true
          return true
        }
      )
      .catch((error) => {
        console.error(error)
        response.writeHead(500).end()
      })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  endpoint = `http://127.0.0.1:${server.address().port}`
  bridgeToken = token
  bridgeToken = (
    await bridge('connect', 'POST', { browser: 'chrome', clientId: crypto.randomUUID(), sites: [] })
  ).session
  assert.equal(source.getExtensionCookieConnection().connected, true)
}
const pendingDownload = async (id, slug) => {
  assert.equal(await invoke('start', id, options(slug)), true)
  await eventually(
    () => queue.get(id)?.status === 'running' && attempt(id).length === 1,
    'preparing task'
  )
  const job = await bridge('wait')
  assert.equal(job.type, 'cookies')
  assert.equal(job.url, options(slug).url)
  await new Promise(setImmediate)
  return job
}
const release = (job) => bridge('cookies', 'POST', { id: job.id, cookies: [] })
const selectDelete = async (id) => {
  await invoke('refresh')
  await eventually(async () => (await state()).rows.includes(id), 'mounted cancelled history row')
  await invoke('key', `[data-download-id="${id}"]`, ' ')
  await eventually(
    () => run('!!document.querySelector("[data-testid=download-selection-delete]")'),
    'selection toolbar'
  )
  await invoke('click', '[data-testid=download-selection-delete]')
  await eventually(async () => !!(await state()).dialog, 'delete confirmation')
  const buttons = (await state()).dialogButtons
  const confirm = buttons.find((b) => /Delete|Remove/.test(b.text))
  assert.ok(confirm, JSON.stringify(buttons))
  await invoke('clickText', confirm.text.trim(), '[role=dialog]')
}
const assertSingleCancellation = (id, spawns = 0) => {
  const rows = attempt(id)
  assert.equal(rows.length, 1)
  assert.equal(typeof rows[0].ended_at, 'number')
  assert.equal(rows[0].error_category, 'cancelled-by-user')
  assert.equal(journal(id).filter((r) => r.op === 'close').length, 1)
  assert.equal(journal(id).filter((r) => r.op === 'spawn').length, spawns)
  if (spawns === 0) {
    assert.equal(journal(id).find((r) => r.op === 'close').pid, -1)
  }
  assert.equal(
    events.filter((e) => e.type === 'transition' && e.taskId === id && e.to === 'cancelled').length,
    1
  )
}
const inspector = new Session()
inspector.connect()
const coverage = (method, params = {}) =>
  new Promise((resolve, reject) =>
    inspector.post(method, params, (error, value) => (error ? reject(error) : resolve(value)))
  )

app
  .whenReady()
  .then(async () => {
    const blockExternal = (value) =>
      value.webRequest.onBeforeRequest(
        { urls: ['http://*/*', 'https://*/*'] },
        (details, callback) => callback({ cancel: new URL(details.url).hostname !== '127.0.0.1' })
      )
    blockExternal(session.defaultSession)
    app.on('session-created', blockExternal)
    await coverage('Profiler.enable')
    await coverage('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
    await fsp.mkdir(path.join(root, 'resources/ffmpeg'), { recursive: true })
    await fsp.cp(
      path.join(workspace, 'apps/desktop/resources/drizzle'),
      path.join(root, 'resources/drizzle'),
      { recursive: true }
    )
    for (const binary of ['ffmpeg', 'ffprobe']) {
      await fsp.writeFile(path.join(root, 'resources/ffmpeg', binary), '#!/bin/sh\nexit 98\n', {
        mode: 0o755
      })
    }
    const extractor = path.join(profile, 'extractor.mjs')
    await fsp.writeFile(
      extractor,
      `#!${process.env.PROBE_NODE}\n${await fsp.readFile(path.join(root, 'extractor.mjs'), 'utf8')}`,
      { mode: 0o755 }
    )
    source = (await import(pathToFileURL(path.join(root, 'main.mjs')).href)).production
    source.configureDevelopmentExtensionOrigins(false)
    source.settingsManager.set('downloadPath', path.join(profile, 'Downloads'))
    source.settingsManager.set('maxConcurrentDownloads', 1)
    source.settingsManager.set('language', 'en')
    source.ytdlpManager.activate({ ytDlpPath: extractor, primaryNodePath: process.env.PROBE_NODE })
    await source.ffmpegManager.initialize()
    source.createServices([
      source.DownloadService,
      source.HistoryService,
      source.SettingsService,
      source.BrowserCookiesService,
      source.FileSystemService,
      source.ThumbnailService,
      source.AppService
    ])
    await source.startDesktopTaskQueue()
    queue = source.getDesktopTaskQueue()
    db = source.getDatabaseConnection().sqlite
    assert.equal(source.isDesktopTaskQueuePersistent(), true)
    queue.subscribe((event) => events.push(event))
    win = new BrowserWindow({
      width: 1100,
      height: 850,
      show: false,
      focusable: false,
      skipTaskbar: true,
      paintWhenInitiallyHidden: false,
      webPreferences: {
        offscreen: true,
        backgroundThrottling: false,
        contextIsolation: true,
        sandbox: true,
        preload: path.join(root, 'preload.cjs')
      }
    })
    for (const event of ['show', 'focus']) {
      win.on(event, () => {
        console.error('ISOLATION VIOLATION', event)
        app.exit(99)
      })
    }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('console-message', (_event, details) => {
      if (details.level === 'error' || details.level === 'warning') {
        console.info('RENDERER', details.message)
      }
    })
    await win.loadFile(path.join(root, 'index.html'))
    await eventually(
      () => run('!!window.probe && !!document.querySelector("#responsive")'),
      'renderer mounted'
    )
    await invoke('init')
    await test('user runtime remains hidden, offscreen and unfocused', async () => {
      // Given a background-only app.
      // When the renderer is mounted.
      // Then no window is visible or focused.
      assert.equal(win.isVisible(), false)
      assert.equal(win.isFocused(), false)
      assert.equal(win.webContents.isOffscreen(), true)
      assert.equal(BrowserWindow.getFocusedWindow(), null)
      record('user runtime remains hidden, offscreen and unfocused', {
        visible: false,
        focused: false,
        offscreen: true,
        profile,
        db: source.getDatabaseConnection().path,
        electron: process.versions.electron,
        mode
      })
    })

    await connect()
    await test('user cancels preparation and removes history promptly', async () => {
      // Given a real bridge request held before any child starts.
      const id = 'cancel-before-spawn'
      const job = await pendingDownload(id, 'cancel-before-spawn')
      assert.equal(
        (await invocations()).some((r) => r.url === options('cancel-before-spawn').url),
        false
      )
      const input = JSON.parse(
        db.prepare('SELECT input_json FROM tasks WHERE id=?').get(id).input_json
      )
      assert.equal(input.options.settings.downloadPath, path.join(profile, 'Downloads'))
      // When cancellation crosses renderer IPC, facade, host, queue and executor.
      assert.equal(await invoke('cancel', id), true)
      await eventually(() => queue.get(id)?.status === 'cancelled', 'durable cancelled state')
      const afterCancel = {
        status: queue.get(id).status,
        attempts: attempt(id),
        journal: journal(id),
        stats: queue.stats()
      }
      await fsp.writeFile(
        path.join(root, '../receipts', `${mode}-after-cancel.json`),
        JSON.stringify(afterCancel, null, 2)
      )
      {
        await closed(id)
        assertSingleCancellation(id)
        await eventually(
          () => queue.stats().running === 0,
          'cancelled preparation releases capacity'
        )
        const closedLifecycle = {
          attempts: attempt(id),
          journal: journal(id),
          stats: queue.stats()
        }
        // Then an unrelated task obtains the slot before the original preparation response is released.
        assert.equal(await invoke('start', 'unrelated', options('unrelated')), true)
        await eventually(
          () => queue.get('unrelated')?.status === 'running' && attempt('unrelated').length === 1,
          'unrelated admitted while original preparation is pending'
        )
        const began = Date.now()
        await selectDelete(id)
        await eventually(() => !queue.get(id), 'history removed')
        await eventually(async () => !(await state()).dialog, 'confirmation cleared')
        const elapsedMs = Date.now() - began
        assert.ok(elapsedMs < 4000)
        assert.equal(attempt(id).length, 0)
        assert.equal(db.prepare('SELECT id FROM tasks WHERE id=?').get(id), undefined)
        // Releasing the late preparation after deletion cannot spawn or resurrect the cancelled task.
        await release(job)
        const nextJob = await bridge('wait')
        assert.equal(nextJob.url, options('unrelated').url)
        await release(nextJob)
        await eventually(() => queue.get('unrelated')?.status === 'completed', 'unrelated download')
        await closed('unrelated')
        assert.equal(
          (await invocations()).some((r) => r.url === options('cancel-before-spawn').url),
          false
        )
        assert.equal(queue.get(id), undefined)
        assert.equal(db.prepare('SELECT id FROM tasks WHERE id=?').get(id), undefined)
        assert.equal(attempt(id).length, 0)
        record('user cancels preparation and removes history promptly', {
          elapsedMs,
          noLateSpawn: true,
          unrelatedAdmittedBeforeRelease: true,
          unrelatedStatus: queue.get('unrelated').status,
          closedBeforeRemoval: true,
          attemptsAfterRemoval: attempt(id).length,
          closedLifecycle
        })
      }
    })
    source.clearExtensionCookies()
    await test('user cancels an already running child through IPC', async () => {
      // Given a real child under the wrapper.
      // When the user cancels through IPC.
      // Then the OS child exits and its history is removable.
      const id = 'active-child'
      assert.equal(await invoke('start', id, options('hold-child')), true)
      await eventually(
        () =>
          events.some(
            (e) => e.type === 'log' && e.taskId === id && e.line.includes('FIXTURE_READY')
          ),
        'active child ready'
      )
      const pid = (await invocations()).find((r) => r.url === options('hold-child').url).pid
      assert.equal(await invoke('cancel', id), true)
      await closed(id)
      assertSingleCancellation(id, 1)
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
      assert.equal(await invoke('remove', id), true)
      assert.equal(queue.get(id), undefined)
      record('user cancels an already running child through IPC', {
        pid,
        exited: true,
        removed: true
      })
    })
    await test('user pauses pending preparation and resumes without a late child', async () => {
      // Given another held production extension request.
      // When pause crosses IPC.
      // Then it closes once and remains paused after a late response.
      await new Promise((resolve) => server.close(resolve))
      await connect()
      const id = 'pause-before-spawn'
      const job = await pendingDownload(id, 'pause-before-spawn')
      assert.equal(await invoke('pause', id), true)
      await eventually(() => queue.get(id)?.status === 'paused', 'paused task')
      await closed(id)
      await release(job)
      source.clearExtensionCookies()
      await new Promise(setImmediate)
      assert.equal(queue.get(id).status, 'paused')
      assert.equal(journal(id).filter((r) => r.op === 'close').length, 1)
      assert.equal(
        (await invocations()).some((r) => r.url === options('pause-before-spawn').url),
        false
      )
      // Resuming starts a second attempt without reusing the cancelled preparation.
      assert.equal(await invoke('resume', id), true)
      await eventually(() => queue.get(id)?.status === 'completed', 'resumed task completed')
      await closed(id)
      assert.equal(attempt(id).length, 2)
      record('user pauses pending preparation and resumes without a late child', {
        attempts: attempt(id).map((row) => ({
          number: row.attempt_number,
          category: row.error_category,
          closed: typeof row.ended_at === 'number'
        })),
        status: queue.get(id).status
      })
    })
    await test('user receives a genuine deletion failure and retains history', async () => {
      // Given an owned output path replaced by a nonempty directory.
      // When the actual row's Delete File action runs.
      // Then the real filesystem failure remains visible.
      const id = 'unrelated'
      const directory = queue.get(id).output.filePath
      await fsp.unlink(directory)
      await fsp.mkdir(directory)
      await fsp.writeFile(path.join(directory, 'keep.txt'), 'owned')
      await invoke('refresh')
      await eventually(async () => (await state()).rows.includes(id), 'retained history row')
      await invoke('click', `[data-download-id="${id}"] button[aria-label="More actions"]`)
      await eventually(
        () =>
          run(
            '[...document.querySelectorAll("[role=menuitem]")].some(el=>el.textContent.includes("Delete File"))'
          ),
        'Delete File action'
      )
      await run(
        '[...document.querySelectorAll("[role=menuitem]")].find(el=>el.textContent.includes("Delete File")).click()'
      )
      await eventually(
        async () => (await state()).toasts.some((text) => text.includes('Failed to remove item')),
        'visible genuine deletion failure'
      )
      assert.equal(queue.get(id).status, 'completed')
      assert.equal(await fsp.readFile(path.join(directory, 'keep.txt'), 'utf8'), 'owned')
      await invoke('refresh')
      await eventually(async () => (await state()).rows.includes(id), 'retained history row')
      const before = (await state()).clicks
      await invoke('click', '#responsive')
      assert.equal((await state()).clicks, before + 1)
      record('user receives a genuine deletion failure and retains history', {
        status: queue.get(id).status,
        retainedData: true,
        rendererInteractive: true,
        toasts: (await state()).toasts
      })
    })
    await test('user sees a preparation error without losing capacity', async () => {
      // Given a rejected external preparation boundary; real process and SQLite queue remain in use.
      const Database = req('better-sqlite3')
      const isolated = new Database(path.join(profile, 'error-control.sqlite'))
      isolated.exec(source.TASK_QUEUE_DDL_V1)
      const executor = new source.YtDlpExecutor({
        resolveYtDlpPath: () => extractor,
        resolveFfmpegLocation: () => profile,
        defaultDownloadDir: profile,
        prepareSettings: async () => {
          throw new Error('owned external preparation failure')
        }
      })
      const control = new source.TaskQueueAPI({
        persist: new source.SqlitePersistAdapter({ db: isolated, ownsConnection: false }),
        executor,
        maxConcurrency: 1,
        idleQueueKickMs: 0
      })
      await control.start()
      const { id } = await control.add({
        input: { kind: 'video', url: 'https://example.invalid/error' }
      })
      // When preparation rejects before any cancellation.
      // Then the real queue records a closed failure and releases its slot.
      await eventually(
        () => control.get(id)?.status === 'retry-scheduled',
        'preparation failure is scheduled for retry'
      )
      await eventually(() => control.stats().running === 0, 'preparation capacity released')
      const row = isolated.prepare('SELECT * FROM attempts WHERE task_id=?').get(id)
      assert.equal(typeof row.ended_at, 'number')
      assert.match(row.stderr_tail, /owned external preparation failure/)
      assert.equal(
        isolated.prepare("SELECT count(*) AS n FROM process_journal WHERE op='spawn'").get().n,
        0
      )
      record('user sees a preparation error without losing capacity', {
        category: row.error_category,
        status: control.get(id).status,
        closed: true,
        spawned: false
      })
      await control.cancel(id)
      await control.stop()
      isolated.close()
    })
  })
  .catch((error) => {
    failures.push({ name: 'fixture setup or unexpected runtime failure', error: error.stack })
    console.error(error.stack)
  })
  .finally(async () => {
    try {
      if (source) {
        source.clearExtensionCookies()
      }
      if (server) {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
      if (source) {
        await source.stopDesktopTaskQueue()
      }
      if (win) {
        assert.equal(win.isVisible(), false)
        assert.equal(win.isFocused(), false)
        win.destroy()
      }
      const data = await coverage('Profiler.takePreciseCoverage')
      await fsp.writeFile(
        path.join(root, '../receipts', `${mode}-coverage.json`),
        JSON.stringify(data)
      )
      if (receipts.length !== 6) {
        failures.push({
          name: 'acceptance scenarios',
          error: `Expected six passing scenarios, received ${receipts.length}`
        })
      }
      await fsp.writeFile(
        path.join(root, '../receipts', `${mode}-results.json`),
        JSON.stringify(
          {
            mode,
            revision: process.env.PROBE_REVISION,
            receipts,
            failures,
            events,
            ownedPids: app.getAppMetrics().map(({ pid }) => pid),
            invocations: await invocations()
          },
          null,
          2
        )
      )
    } catch (error) {
      console.error('CLEANUP FAILURE', error.stack)
      failures.push({ name: 'cleanup', error: error.stack })
    }
    app.exit(failures.length ? 1 : 0)
  })
