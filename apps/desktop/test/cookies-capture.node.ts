import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { VIDBEE_EXTENSION_ORIGIN } from '@vidbee/downloader-core/cookie-setup'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as S from 'effect/Schema'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import {
  browserProfilePath,
  inspectBrowserCookieAccess,
  isFsPermissionDenied,
  listInstalledBrowsers,
  resolveBrowserProfileDirectory
} from '../src/main/lib/BrowserCookieFiles.driver.ts'
import { isFsPermissionDenied as frozenPermissionDenied } from '../src/main/lib/browser-cookie-access.ts'
import { dedicatedSessionLayer } from '../src/main/lib/DedicatedSession.layer.ts'
import { DedicatedSession } from '../src/main/lib/DedicatedSession.service.ts'
import { desktopCaptureLayer } from '../src/main/lib/DesktopCapture.layer.ts'
import { makeExtensionCookieHost } from '../src/main/lib/ExtensionCookies.layer.ts'
import { ExtensionCookies } from '../src/main/lib/ExtensionCookies.service.ts'
import { configureDevelopmentExtensionOrigins } from '../src/main/lib/extension-origin.ts'
import {
  createExtensionCookiesHttp,
  EXTENSION_COOKIE_FILE_MODE,
  EXTENSION_COOKIE_FILE_TTL_MS,
  writeExtensionCookieFile
} from '../src/main/lib/legacy/extension-cookies-http.ts'
import { MainFailure } from '../src/main/lib/MainFailure.errors.ts'
import { ShareCapture } from '../src/main/lib/ShareCapture.service.ts'
import { shareImageSlices } from '../src/main/lib/ShareImage.model.ts'
import { shareDownloadSettings } from '../src/main/lib/SubscriptionEnqueue.model.ts'
import { MermaidPayload } from '../src/shared/Downloads.model.ts'
import { defaultSettings } from '../src/shared/types/index.ts'
import { SHARE_CARD_WIDTH } from '../src/shared/types/share-card.ts'

const logConfig = path.join(os.tmpdir(), 'vidbee-91C-xdg')
fs.mkdirSync(logConfig, { recursive: true })
process.env.XDG_CONFIG_HOME = logConfig

const devOrigin = 'chrome-extension://gidnfopabhandhndkgihfbnegphbeadp'

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
interface SliceOutcome {
  error?: string
  name?: string
  slices?: readonly unknown[]
}

test('share image slices match the frozen splitter on the characterization grid', () => {
  const original = sourceLoader({ electron: { nativeImage: {} } })(
    'apps/desktop/src/main/lib/share-image-split.ts'
  )
  const rows: Array<{
    count: number | undefined
    frozen: SliceOutcome
    height: number
    ported: SliceOutcome
  }> = []
  for (const count of [undefined, 1, 2, 3, 0, -1, 1.5, Number.NaN]) {
    for (const height of [0, 100, 1500]) {
      const layout = {
        footerTop: height - 30,
        height,
        padding: 20,
        preferredBreaks: [300, 700, 1100],
        safeBreaks: [100, 300, 500, 700, 900, 1100, 1300],
        width: 300
      }
      let frozen: SliceOutcome
      let ported: SliceOutcome
      try {
        frozen = { slices: original.shareImageSlices(600, height * 2, layout, count) }
      } catch (error) {
        frozen = { error: messageOf(error), name: error instanceof Error ? error.name : '' }
      }
      try {
        ported = { slices: shareImageSlices(600, height * 2, layout, count) }
      } catch (error) {
        ported = { error: messageOf(error), name: error instanceof Error ? error.name : '' }
      }
      rows.push({ count, frozen, height, ported })
    }
  }
  for (const row of rows) {
    assert.deepEqual(
      plain(row.ported),
      plain(row.frozen),
      JSON.stringify({ count: row.count, height: row.height })
    )
  }
  const short = { height: 80, padding: 0, preferredBreaks: [], safeBreaks: [], width: 100 }
  assert.deepEqual(
    plain(shareImageSlices(100, 80, short)),
    plain(original.shareImageSlices(100, 80, short))
  )
})

test('profile probes walk the same directories and extension order keeps unlisted sources', async () => {
  const home = '/fixture/home'
  const probed: string[] = []
  const load = sourceLoader({
    '../settings.compatibility': {
      settingsManager: {
        get: () => sources,
        set: (_key, value) => {
          sources = value
        }
      }
    },
    '../utils/logger': {
      scopedLoggers: { system: { debug() {}, error() {}, info() {}, warn() {} } }
    },
    'electron-ipc-decorator': {
      IpcMethod: () => () => {},
      IpcService: class {}
    },
    'node:fs': {
      promises: { unlink: async () => undefined, writeFile: async () => undefined },
      statSync: (target) => {
        probed.push(target)
        return { isDirectory: () => false }
      }
    },
    'node:os': { homedir: () => home, platform: () => 'linux', tmpdir: () => '/fixture/tmp' }
  })
  let sources = [
    { browser: 'chrome', id: 'one' },
    { browser: 'firefox', id: 'two' },
    { browser: 'safari', id: 'three' }
  ]
  const service = new (load(
    'apps/desktop/src/main/ipc/services/browser-cookies-service.ts'
  ).BrowserCookiesService)()
  const installed = service.listInstalledBrowsers({})
  const emptyProfile = service.getBrowserProfilePath({}, '')
  const portedProbes: string[] = []
  const files = {
    exists: () => false,
    home,
    includesSeparator: (target) => target.includes('/'),
    isAbsolute: (target) => target.startsWith('/'),
    isDirectory: (target) => {
      portedProbes.push(target)
      return false
    },
    join: (...parts) => parts.join('/'),
    listDirectories: () => [],
    now: () => 1000,
    openRead: () => 'missing',
    platform: 'linux',
    readSample: () => undefined,
    readText: () => undefined
  }
  assert.deepEqual(plain(listInstalledBrowsers(files)), plain(installed))
  assert.deepEqual(plain(portedProbes), plain(probed))
  assert.equal(browserProfilePath(files, ''), emptyProfile)
  assert.equal(inspectBrowserCookieAccess(files, 'safari', '').reason, 'unsupported-browser')
  const extension = load('apps/desktop/src/main/lib/extension-cookies.ts')
  const frozenOrder = extension
    .setExtensionCookieSourceOrder(['two'])
    .sources.map((source) => source.id)
  let portedSources = [
    { browser: 'chrome', id: 'one' },
    { browser: 'firefox', id: 'two' },
    { browser: 'safari', id: 'three' }
  ]
  const host = makeExtensionCookieHost({
    connectBody: () => ({ browser: 'chrome', sites: [] }),
    consumeToken: (token) => token === 'start',
    devOrigin,
    digest: (text) => text,
    log: () => undefined,
    now: () => 1000,
    random: (size) => new Uint8Array(size).fill(4),
    readSources: () => portedSources,
    storeOrigin: VIDBEE_EXTENSION_ORIGIN,
    writeNetscape: () => '/fixture/cookies.txt',
    writeSources: (next) => {
      portedSources = [...next]
    }
  })
  const ordered = await Effect.runPromise(
    Effect.gen(function* () {
      const cookies = yield* ExtensionCookies
      return yield* cookies.setOrder(['two'])
    }).pipe(Effect.provide(host.layer))
  )
  assert.deepEqual(plain(ordered.sources.map((source) => source.id)), plain(frozenOrder))
  assert.throws(
    () => extension.setExtensionCookieSourceOrder(['two', 'two']),
    /Invalid extension cookie source order/
  )
  const duplicate = await Effect.runPromise(
    Effect.exit(
      Effect.gen(function* () {
        const cookies = yield* ExtensionCookies
        return yield* cookies.setOrder(['two', 'two'])
      }).pipe(Effect.provide(host.layer))
    )
  )
  assert.equal(Exit.isFailure(duplicate), true)
  if (Exit.isFailure(duplicate)) {
    const failure = duplicate.cause
    const original = failure.reasons?.[0]?.error?.original ?? failure
    const text = original instanceof Error ? original.message : messageOf(original)
    assert.match(JSON.stringify(failure), /Invalid extension cookie source order/)
    assert.equal(
      text.includes('Invalid extension cookie source order') ||
        JSON.stringify(failure).includes('Invalid extension cookie source order'),
      true
    )
  }
})

const httpResult = async (api, method, path, body, token, origin) => {
  const req = new EventEmitter()
  Object.assign(req, {
    destroyed: false,
    headers: { authorization: `Bearer ${token ?? 'start'}`, origin },
    method
  })
  req[Symbol.asyncIterator] = async function* () {
    if (body !== undefined) {
      yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  const result = { headers: {} }
  const res = {
    end: (bytes) => {
      result.body = bytes ? JSON.parse(bytes) : undefined
    },
    setHeader: (key, value) => {
      result.headers[key] = value
    },
    writeHead: (status, headers) => {
      result.status = status
      Object.assign(result.headers, headers ?? {})
    }
  }
  await api.handleExtensionCookies(req, res, `/extension/v1/${path}`, (value) => value === 'start')
  return result
}

test('extension HTTP status and error text match the frozen handler', async () => {
  const load = sourceLoader({
    '../settings.compatibility': { settingsManager: { get: () => [], set: () => undefined } },
    '../utils/logger': {
      scopedLoggers: { system: { debug() {}, error() {}, info() {}, warn() {} } }
    },
    'node:crypto': {
      createHash: () => ({ digest: () => 'digest', update: () => ({ digest: () => 'digest' }) }),
      randomBytes: (size) => Buffer.alloc(size, 4)
    },
    'node:fs': { promises: { unlink: async () => undefined, writeFile: async () => undefined } },
    'node:os': { tmpdir: () => '/fixture/tmp' }
  })
  const api = load('apps/desktop/src/main/lib/extension-cookies.ts')
  const host = makeExtensionCookieHost({
    connectBody: () => ({ browser: 'chrome', sites: [] }),
    consumeToken: (token) => token === 'start',
    devOrigin,
    digest: () => 'digest',
    log: () => undefined,
    now: () => 1000,
    random: (size) => new Uint8Array(size).fill(4),
    readSources: () => [],
    storeOrigin: VIDBEE_EXTENSION_ORIGIN,
    writeNetscape: () => '/fixture/cookies.txt',
    writeSources: () => undefined
  })
  const dispatch = (method, path, body, token, origin) =>
    Effect.runPromise(
      host.dispatch({
        authorization: `Bearer ${token ?? 'start'}`,
        body,
        destroyed: false,
        method,
        origin,
        pathname: `/extension/v1/${path}`
      })
    )
  const cases = [
    ['POST', 'connect', {}, 'start', 'https://untrusted.invalid', null],
    ['OPTIONS', 'connect', undefined, 'start', VIDBEE_EXTENSION_ORIGIN, VIDBEE_EXTENSION_ORIGIN],
    [
      'POST',
      'connect',
      { browser: 'chrome' },
      'bad',
      VIDBEE_EXTENSION_ORIGIN,
      VIDBEE_EXTENSION_ORIGIN
    ],
    [
      'POST',
      'connect',
      { browser: 'other' },
      'start',
      VIDBEE_EXTENSION_ORIGIN,
      VIDBEE_EXTENSION_ORIGIN
    ],
    ['PUT', 'wait', undefined, 'start', VIDBEE_EXTENSION_ORIGIN, VIDBEE_EXTENSION_ORIGIN],
    [
      'POST',
      'cookies',
      { cookies: [], id: 'a'.repeat(32) },
      'start',
      VIDBEE_EXTENSION_ORIGIN,
      VIDBEE_EXTENSION_ORIGIN
    ]
  ]
  for (const [method, path, body, token, origin, portedOrigin] of cases) {
    const frozen = await httpResult(api, method, path, body, token, origin)
    const ported = await dispatch(method, path, body, token, portedOrigin)
    assert.equal(ported.status, frozen.status, `${method} ${path}`)
    assert.equal(ported.body?.error, frozen.body?.error, `${method} ${path}`)
    if (method === 'OPTIONS') {
      assert.equal(
        ported.headers['Access-Control-Allow-Origin'],
        frozen.headers['Access-Control-Allow-Origin']
      )
      assert.equal(ported.headers['Access-Control-Allow-Methods'], 'GET, POST, OPTIONS')
    }
  }
  const frozenConnect = await httpResult(
    api,
    'POST',
    'connect',
    { browser: 'chrome', sites: [] },
    'start',
    VIDBEE_EXTENSION_ORIGIN
  )
  const portedConnect = await dispatch(
    'POST',
    'connect',
    { browser: 'chrome', sites: [] },
    'start',
    VIDBEE_EXTENSION_ORIGIN
  )
  assert.equal(frozenConnect.status, 200)
  assert.equal(portedConnect.status, 200)
  assert.equal(typeof frozenConnect.body.session, 'string')
  assert.equal(typeof portedConnect.body.session, 'string')
})

test('TikTok maps, downloads and scheduled checks honor one explicit sign-in source', () => {
  let hasProfile = false
  let probes = 0
  const load = sourceLoader({
    $process: {
      env: {},
      platform: 'linux',
      cwd: () => '/fixture',
      resourcesPath: '/fixture/resources'
    },
    electron: { app: { getPath: () => '/fixture' } },
    '@vidbee/browser-capture-legacy': { resolveBrowserExecutable: () => null },
    'node:child_process': { spawnSync: () => ({ status: 1 }) },
    'node:fs': {
      existsSync: (file: string) => {
        if (!file.includes('social-sessions')) {
          return true
        }
        probes++
        return hasProfile
      }
    },
    '../utils/logger': { scopedLoggers: { engine: {} } }
  })
  const gallery = load('apps/desktop/src/main/lib/gallery-dl-manager.ts').galleryDlManager
  const profile = 'https://www.tiktok.com/@fixture/posts'
  const post = 'https://www.tiktok.com/@fixture/video/123456789'
  const settings = {
    ...defaultSettings,
    browserForCookies: 'chrome:Work',
    proxy: 'http://proxy.invalid'
  }
  const args = (snapshot: ReturnType<typeof toSharedSettings>, url = profile) =>
    plain(gallery.getRuntimeArgs(snapshot, url).slice(4))
  const chrome = ['--cookies-from-browser', 'chrome:Work', '--proxy', settings.proxy]
  const dedicated = (site: string) => [
    '--proxy',
    settings.proxy,
    '--cookies-from-browser',
    `chrome:${path.join('/fixture', 'social-sessions', site, 'browser-session')}`
  ]
  for (const snapshot of [toSharedSettings, shareDownloadSettings]) {
    hasProfile = false
    assert.deepEqual(args(snapshot(settings)), chrome)
    assert.throws(
      () => args(snapshot({ ...settings, tiktokSignIn: 'dedicated' })),
      /AuthRequired.*dedicated/
    )
    hasProfile = true
    assert.deepEqual(args(snapshot(settings)), dedicated('tiktok'))
    assert.deepEqual(args(snapshot({ ...settings, tiktokSignIn: 'auto' })), dedicated('tiktok'))
    assert.deepEqual(
      args(snapshot({ ...settings, tiktokSignIn: 'dedicated' })),
      dedicated('tiktok')
    )
    const configured = snapshot({ ...settings, tiktokSignIn: 'settings' })
    probes = 0
    assert.deepEqual(args(configured), chrome)
    assert.deepEqual(args(configured, post), chrome)
    assert.equal(probes, 0)
    assert.deepEqual(args({ ...configured, cookiesPath: '/fixture/file' }), [
      '--cookies',
      '/fixture/file',
      '--proxy',
      settings.proxy
    ])
    assert.throws(
      () => args({ ...configured, browserForCookies: 'none' }),
      /AuthRequired.*Settings/
    )
    assert.deepEqual(args(configured, 'https://x.com/fixture/tweets'), dedicated('x'))
    assert.deepEqual(args(configured, 'https://www.threads.net/@fixture'), chrome)
  }
})

test('dedicated session open and cookie arguments match the frozen manager', async () => {
  const trace: Array<['mkdir', string] | ['spawn', string, readonly string[]]> = []
  const directories = new Set<string>()
  let child: { exitCode: number | null } | undefined
  const load = sourceLoader({
    $process: { env: { XDG_CURRENT_DESKTOP: 'KDE' }, platform: 'linux' },
    '@vidbee/browser-capture-legacy': { resolveBrowserExecutable: () => '/fixture/chrome' },
    electron: { app: { getPath: () => '/fixture/profile' } },
    'node:child_process': {
      spawn: (executable, args, options) => {
        trace.push(['spawn', executable, args, options])
        child = {
          exitCode: null,
          once: (event, fn) => {
            if (event === 'spawn') {
              fn()
            }
          },
          signalCode: null
        }
        return child
      },
      spawnSync: () => ({ status: 0 })
    },
    'node:fs': {
      existsSync: (target) => directories.has(target),
      mkdirSync: (target, options) => {
        trace.push(['mkdir', target, options])
        directories.add(target)
      }
    }
  })
  const manager = load('apps/desktop/src/main/lib/social-session-manager.ts').socialSessionManager
  await assert.rejects(
    () => manager.open('https://example.invalid'),
    /A dedicated browser session is available for X and TikTok profiles/
  )
  await manager.open('https://x.com/fixture')
  await assert.rejects(
    () => manager.open('https://x.com/fixture'),
    /The dedicated login window is already open/
  )
  assert.throws(
    () => manager.cookieArgs('https://x.com/fixture'),
    /Close the dedicated login window before mapping or downloading/
  )
  child.exitCode = 0
  const frozenArgs = manager.cookieArgs('https://x.com/fixture')
  let running = true
  const spawned: [string, readonly string[]][] = []
  const made: string[] = []
  const session = await Effect.runPromise(
    Effect.gen(function* () {
      const dedicated = yield* DedicatedSession
      const refused = yield* Effect.exit(dedicated.open('https://example.invalid'))
      yield* dedicated.open('https://x.com/fixture')
      const second = yield* Effect.exit(dedicated.open('https://x.com/fixture'))
      const blocked = yield* Effect.exit(dedicated.cookieArgs('https://x.com/fixture'))
      running = false
      const args = yield* dedicated.cookieArgs('https://x.com/fixture')
      return { args, blocked, refused, second }
    }).pipe(
      Effect.provide(
        dedicatedSessionLayer({
          directoryExists: (directory) => made.includes(directory),
          executable: () => '/fixture/chrome',
          join: (...parts) => parts.join('/'),
          keyring: () => 'kwallet',
          mkdir: (directory, options) => {
            made.push(directory)
            trace.push(['mkdir-options', directory, options])
          },
          spawn: (executable, args, options) => {
            spawned.push([executable, args, options])
            return { child: { running: () => running }, ready: Effect.void }
          },
          userData: '/fixture/profile'
        })
      )
    )
  )
  const failureMessage = (exit) => {
    if (!Exit.isFailure(exit)) {
      return ''
    }
    return JSON.stringify(exit.cause)
  }
  assert.match(
    failureMessage(session.refused),
    /A dedicated browser session is available for X and TikTok profiles/
  )
  assert.match(failureMessage(session.second), /The dedicated login window is already open/)
  assert.match(
    failureMessage(session.blocked),
    /Close the dedicated login window before mapping or downloading/
  )
  assert.deepEqual(plain(session.args), plain(frozenArgs))
  assert.deepEqual(plain(spawned[0][1]), plain(trace.find((entry) => entry[0] === 'spawn')[2]))
  assert.deepEqual(plain(spawned[0][2]), { stdio: 'ignore' })
  assert.deepEqual(plain(trace.find((entry) => entry[0] === 'spawn')[3]), { stdio: 'ignore' })
  assert.deepEqual(
    made,
    trace.filter((entry) => entry[0] === 'mkdir').map((entry) => entry[1])
  )
  assert.deepEqual(plain(trace.find((entry) => entry[0] === 'mkdir')[2]), {
    mode: 0o700,
    recursive: true
  })
  assert.deepEqual(plain(trace.find((entry) => entry[0] === 'mkdir-options')[2]), {
    mode: 0o700,
    recursive: true
  })
})

const effectMessage = (exit) => {
  if (!Exit.isFailure(exit)) {
    return ''
  }
  const error = Cause.squash(exit.cause)
  if (S.is(MainFailure)(error) && error.original instanceof Error) {
    return error.original.message
  }
  return error instanceof Error ? error.message : String(error)
}
const markerBytes = (width, color) => {
  const bytes = Buffer.alloc(Math.max(width, 1) * 4)
  if (width > 0) {
    bytes.writeUIntLE(color, (width - 1) * 4, 3)
  }
  return bytes
}
const layoutValue = { height: 80, padding: 0, preferredBreaks: [], safeBreaks: [], width: 100 }
const card = { caption: 'fixture' }
const diagramPayload = { format: 'png', source: 'graph TD;A-->B', theme: 'light' }
const settleText =
  'new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())) })'

const runFrozen = async (script) => {
  const trace: string[] = []
  const timers: Array<{ fn: () => void; ms: number }> = []
  let ready: ((event: { sender: unknown }, message: { requestId: number }) => void) | undefined
  let contents: object | undefined
  let paintListener: ((event: unknown, dirty: unknown, image: unknown) => void) | undefined
  let expectedColor = 1
  let badLeft = script.badMarkers ?? 0
  let crops = 0
  let content = { height: 0, width: 0 }
  let loads = 0
  let failLoad = script.failLoad === true
  let emptyRect = script.emptyRect === true
  let slowLoad = script.slowLoad === true
  const controller = new AbortController()
  const emitFrame = () => {
    if (
      script.holdPaint === true ||
      script.closeDuringPaint === true ||
      paintListener === undefined
    ) {
      return
    }
    const color = badLeft > 0 ? 0 : expectedColor
    if (badLeft > 0) {
      badLeft -= 1
    }
    const scale = script.scale ?? 1
    const bitmap = markerBytes(content.width * scale, color)
    const pixelWidth = content.width * scale
    const pixelHeight = content.height * scale
    paintListener(undefined, undefined, {
      crop: (rect) => {
        crops += 1
        const blank = script.emptyStrip === true && crops > 1
        const width = blank ? 0 : script.widen === true && crops > 1 ? rect.width + 1 : rect.width
        const height = blank ? 0 : rect.height
        const strip = width > 0 ? markerBytes(width, color) : Buffer.alloc(0)
        const png = script.pngEmpty === true ? Buffer.alloc(0) : Buffer.from([137, 80, 78, 71])
        return {
          getSize: () => ({ height, width }),
          isEmpty: () => false,
          toBitmap: () => strip,
          toPNG: () => png
        }
      },
      getSize: () => ({ height: pixelHeight, width: pixelWidth }),
      isEmpty: () => false,
      toBitmap: () => bitmap,
      toPNG: () => Buffer.from([1])
    })
  }
  const answer = (requestId, render) => {
    trace.push(`ready:${requestId}`)
    const message = {
      height: emptyRect && render ? 0 : (script.height ?? 2),
      requestId,
      width: emptyRect && render ? 0 : (script.width ?? 2)
    }
    if (render && script.layout === 'null') {
      message.layout = null
    }
    if (render && script.layout === 'value') {
      message.layout = layoutValue
    }
    if (render && script.operation === 'mermaid') {
      message.diagram = { data: script.emptyDiagram === true ? Buffer.alloc(0) : Buffer.from([9]) }
      if (script.abortAfterReady === true) {
        controller.abort()
      }
    }
    ready({ sender: contents }, message)
  }
  const Window = class {
    destroyed = false
    constructor(options) {
      trace.push('create')
      trace.push(`offscreen:${options.webPreferences.offscreen}`)
      trace.push(`background:${options.backgroundColor}`)
      trace.push(`throttle:${options.webPreferences.backgroundThrottling}`)
      contents = {
        executeJavaScript: async (text) => {
          trace.push(`execute:${text}`)
          const marker = text.match(/background:#([0-9a-f]{6})/)
          if (marker) {
            expectedColor = Number.parseInt(marker[1], 16)
          }
          if (
            script.resetThrows === true &&
            text.includes("top='-0px'") &&
            !text.includes('background:#')
          ) {
            throw new Error('reset failed')
          }
          return text === 'window.devicePixelRatio' ? (script.scale ?? 1) : undefined
        },
        invalidate: () => {
          trace.push('invalidate')
          queueMicrotask(emitFrame)
        },
        isDestroyed: () => false,
        on: (event, listener) => {
          if (event === 'paint') {
            paintListener = listener
            trace.push('listen-paint')
          }
        },
        removeListener: () => trace.push('unlisten-paint'),
        send: (_channel, message) => {
          trace.push(`send:${message.requestId}`)
          if (script.silent === true && !script._second) {
            return
          }
          queueMicrotask(() => answer(message.requestId, true))
        },
        setBackgroundThrottling: (value) => trace.push(`background-throttling:${value}`)
      }
      this.webContents = contents
    }
    destroy() {
      this.destroyed = true
      trace.push('destroy')
    }
    isDestroyed() {
      return this.destroyed
    }
    loadURL() {
      loads += 1
      trace.push('load')
      if (failLoad && loads === 1) {
        return Promise.reject(new Error('load failed'))
      }
      if (slowLoad && loads === 1) {
        return new Promise(() => undefined)
      }
      queueMicrotask(() => answer(0, false))
      return Promise.resolve()
    }
    on() {}
    setContentSize(width, height) {
      content = { height, width }
      trace.push(`size:${width}x${height}`)
    }
  }
  const host = sourceLoader({
    $setTimeout: (fn, ms) => {
      const timer = { fn, ms }
      timers.push(timer)
      return timer
    },
    electron: {
      BrowserWindow: Window,
      clipboard: { writeImage() {} },
      ipcMain: { on() {} },
      nativeImage: {}
    }
  })('apps/desktop/src/main/lib/share-capture-window.ts').createShareCaptureHost({
    BrowserWindow: Window,
    clipboard: { writeImage() {} },
    ipcMain: {
      on: (_channel, handler) => {
        ready = handler
        trace.push('listen-ready')
      }
    },
    nativeImage: {
      createFromBitmap: () => {
        trace.push('stitch')
        return {
          isEmpty: () => script.stitchEmpty === true,
          toPNG: () =>
            script.stitchEmpty === true ? Buffer.alloc(0) : Buffer.from([137, 80, 78, 71])
        }
      },
      createFromBuffer: () => ({ isEmpty: () => false })
    }
  })
  const invoke = async () => {
    const pending =
      script.operation === 'pages'
        ? host.captureShareCardPages(card)
        : script.operation === 'mermaid'
          ? host.exportMermaidDiagram(diagramPayload, controller.signal)
          : host.captureShareCardPng(card)
    const settled = pending.then(
      (value) => ({ bytes: value?.byteLength ?? value?.length, error: '' }),
      (error) => ({
        bytes: undefined,
        error: error instanceof Error ? error.message : String(error)
      })
    )
    await new Promise((resolve) => setImmediate(resolve))
    if (script.closeDuringPaint === true) {
      host.destroyShareCaptureWindow()
    }
    if (script.silent === true || script.slowLoad === true || script.closeDuringPaint === true) {
      timers.findLast((entry) => entry.ms === 20_000)?.fn()
    }
    return Promise.race([
      settled,
      new Promise((resolve) =>
        setTimeout(() => resolve({ bytes: undefined, error: 'capture hung' }), 800)
      )
    ])
  }
  const first = await invoke()
  if (script.thenCapture !== true) {
    return { ...first, trace }
  }
  failLoad = false
  emptyRect = false
  slowLoad = false
  script._second = true
  script.silent = false
  script.operation = 'png'
  script.closeDuringPaint = false
  script.holdPaint = false
  const second = await invoke()
  return { bytes: second.bytes, error: first.error, trace }
}

const runPorted = async (script) => {
  const trace: string[] = []
  let handler: ((sender: { id: number }, message: { requestId: number }) => void) | undefined
  let paintListener: ((frame: unknown) => void) | undefined
  let expectedColor = 1
  let badLeft = script.badMarkers ?? 0
  let crops = 0
  let content = { height: 0, width: 0 }
  let loads = 0
  let failLoad = script.failLoad === true
  let emptyRect = script.emptyRect === true
  let slowLoad = script.slowLoad === true
  const gate = Deferred.makeUnsafe()
  const controller = new AbortController()
  const emitFrame = () => {
    if (
      script.holdPaint === true ||
      script.closeDuringPaint === true ||
      paintListener === undefined
    ) {
      return
    }
    const color = badLeft > 0 ? 0 : expectedColor
    if (badLeft > 0) {
      badLeft -= 1
    }
    const scale = script.scale ?? 1
    const pixelWidth = content.width * scale
    const pixelHeight = content.height * scale
    const bitmap = new Uint8Array(markerBytes(pixelWidth, color))
    paintListener({
      bitmap,
      crop: (rect) => {
        crops += 1
        const blank = script.emptyStrip === true && crops > 1
        const width = blank ? 0 : script.widen === true && crops > 1 ? rect.width + 1 : rect.width
        const height = blank ? 0 : rect.height
        const strip = width > 0 ? new Uint8Array(markerBytes(width, color)) : new Uint8Array()
        const png = script.pngEmpty === true ? new Uint8Array() : new Uint8Array([137, 80, 78, 71])
        return {
          bitmap: strip,
          crop: () => paintListener,
          empty: false,
          height,
          marker: color,
          png: () => png,
          width
        }
      },
      empty: false,
      height: pixelHeight,
      marker: color,
      png: () => new Uint8Array([1]),
      width: pixelWidth
    })
  }
  const answer = (requestId, render) => {
    trace.push(`ready:${requestId}`)
    const message = {
      height: emptyRect && render ? 0 : (script.height ?? 2),
      requestId,
      width: emptyRect && render ? 0 : (script.width ?? 2)
    }
    if (render && script.layout === 'null') {
      message.layout = null
    }
    if (render && script.layout === 'value') {
      message.layout = layoutValue
    }
    if (render && script.operation === 'mermaid') {
      message.diagram = script.emptyDiagram === true ? new Uint8Array() : new Uint8Array([9])
      if (script.abortAfterReady === true) {
        controller.abort()
      }
    }
    handler?.({ id: 7 }, message)
  }
  const driver = {
    create: (options) => {
      trace.push('create')
      trace.push(`offscreen:${options.webPreferences.offscreen}`)
      trace.push(`background:${options.backgroundColor}`)
      trace.push(`throttle:${options.webPreferences.backgroundThrottling}`)
      return {
        destroy: () => trace.push('destroy'),
        destroyed: () => false,
        execute: (text) => {
          trace.push(`execute:${text}`)
          const marker = text.match(/background:#([0-9a-f]{6})/)
          if (marker) {
            expectedColor = Number.parseInt(marker[1], 16)
          }
          if (
            script.resetThrows === true &&
            text.includes("top='-0px'") &&
            !text.includes('background:#')
          ) {
            return Effect.fail(
              MainFailure.make({
                legacyMessage: 'reset failed',
                operation: 'execute',
                original: new Error('reset failed')
              })
            )
          }
          return Effect.succeed(
            text === 'window.devicePixelRatio' ? (script.scale ?? 1) : undefined
          )
        },
        id: 7,
        invalidate: () => {
          trace.push('invalidate')
          queueMicrotask(emitFrame)
        },
        listenPaint: (listener) => {
          paintListener = listener
          trace.push('listen-paint')
          return () => {
            paintListener = undefined
            trace.push('unlisten-paint')
          }
        },
        load: () => {
          loads += 1
          trace.push('load')
          if (failLoad && loads === 1) {
            return Effect.fail(
              MainFailure.make({
                legacyMessage: 'load failed',
                operation: 'load',
                original: new Error('load failed')
              })
            )
          }
          if (slowLoad && loads === 1) {
            return Deferred.await(gate)
          }
          return Effect.sync(() => answer(0, false))
        },
        onClosed: () => undefined,
        send: (_channel, message) => {
          trace.push(`send:${message.requestId}`)
          if (script.silent === true && !script._second) {
            return
          }
          queueMicrotask(() => answer(message.requestId, true))
        },
        sender: { id: 7 },
        setBackgroundThrottling: (value) => trace.push(`background-throttling:${value}`),
        setContentSize: (width, height) => {
          content = { height, width }
          trace.push(`size:${width}x${height}`)
        }
      }
    },
    images: { fromBitmap: () => undefined, fromPng: () => undefined },
    listenReady: (next) => {
      handler = next
      trace.push('listen-ready')
      return () => undefined
    },
    stitch: () => {
      trace.push('stitch')
      return script.stitchEmpty === true ? new Uint8Array() : new Uint8Array([137, 80, 78, 71])
    },
    writeImage: () => undefined
  }
  const timeout =
    script.slowLoad === true || script.silent === true ? Duration.millis(40) : Duration.seconds(2)
  const once = (capture) => {
    const payload = MermaidPayload.make(diagramPayload)
    const effect =
      script.operation === 'pages'
        ? capture.captureCardPages(card)
        : script.operation === 'mermaid'
          ? capture.exportMermaidDiagram(payload, controller.signal)
          : capture.captureCardPng(card)
    if (script.closeDuringPaint !== true) {
      return effect
    }
    return Effect.scoped(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(effect)
        yield* Effect.sleep('20 millis')
        yield* capture.destroy
        return yield* Fiber.join(fiber)
      })
    )
  }
  const run = (capture) => once(capture).pipe(Effect.exit)
  const provided = Effect.gen(function* () {
    const capture = yield* ShareCapture
    const first = yield* run(capture)
    if (script.thenCapture !== true) {
      return first
    }
    failLoad = false
    emptyRect = false
    slowLoad = false
    script._second = true
    script.silent = false
    script.operation = 'png'
    script.closeDuringPaint = false
    const second = yield* run(capture)
    return { first, second }
  }).pipe(Effect.provide(desktopCaptureLayer(driver, { timeout })))
  const exit = await Effect.runPromise(Effect.exit(provided))
  if (Exit.isFailure(exit)) {
    return { bytes: undefined, error: effectMessage(exit), trace }
  }
  const value = exit.value
  if (value?.first) {
    return {
      bytes: Exit.isSuccess(value.second)
        ? (value.second.value?.byteLength ?? value.second.value?.length)
        : undefined,
      error: effectMessage(value.first),
      trace
    }
  }
  return {
    bytes: Exit.isSuccess(value) ? (value.value?.byteLength ?? value.value?.length) : undefined,
    error: effectMessage(value),
    trace
  }
}

const differ = async (script) => {
  const frozen = await runFrozen({ ...script })
  const ported = await runPorted({ ...script })
  assert.equal(ported.error, frozen.error, script.name)
  assert.equal(ported.bytes ?? -1, frozen.bytes ?? -1, script.name)
  assert.deepEqual(
    ported.trace,
    frozen.trace,
    `${script.name}\nported\n${ported.trace.join('\n')}\nfrozen\n${frozen.trace.join('\n')}`
  )
  if (script.settle === true) {
    const executes = ported.trace.filter((entry) => entry.startsWith('execute:'))
    assert.equal(executes[0], 'execute:window.devicePixelRatio', script.name)
    assert.equal(executes[1], `execute:${settleText}`, script.name)
    assert.equal(executes.at(-1)?.includes("top='-0px'"), true, script.name)
    assert.equal(executes.at(-1)?.includes('background:#'), false, script.name)
  }
}

test('the capture layer matches the frozen host on one fake script', async () => {
  await differ({ emptyRect: true, name: 'empty-rect', thenCapture: true })
  await differ({ name: 'ready-timeout', silent: true })
  await differ({ height: 2, name: 'ready-send', settle: true, width: 2 })
  await differ({ name: 'slow-load', slowLoad: true })
  await differ({ layout: 'omit', name: 'missing-layout', operation: 'pages' })
  await differ({ layout: 'null', name: 'null-layout', operation: 'pages' })
  await differ({ emptyStrip: true, height: 400, name: 'empty-strip', scale: 100, width: 2 })
  await differ({ height: 400, name: 'width-mismatch', scale: 100, widen: true, width: 2 })
  await differ({ height: 400, name: 'empty-stitch', scale: 100, stitchEmpty: true, width: 2 })
  await differ({ name: 'empty-png', pngEmpty: true })
  await differ({ height: 2, name: 'marker-column', width: SHARE_CARD_WIDTH })
  await differ({ badMarkers: 1, name: 'bad-marker' })
  await differ({ name: 'throwing-reset', resetThrows: true })
  await differ({ closeDuringPaint: true, holdPaint: true, name: 'close-during-paint' })
  await differ({ failLoad: true, name: 'load-failure', thenCapture: true })
  await differ({ abortAfterReady: true, name: 'mermaid-abort', operation: 'mermaid' })
  await differ({ emptyDiagram: true, name: 'empty-diagram', operation: 'mermaid' })
})

test('empty capture rect and layout timeout match the frozen host', async () => {
  const captureOnce = async (mode: string) => {
    const timers: Array<{ fn: () => void; ms: number }> = []
    const trace: Array<string | [string, number]> = []
    let ready: (
      event: { sender: object },
      message: { height: number; requestId: number; width: number }
    ) => void
    let contents: { id: number }
    const Window = class {
      destroyed = false
      constructor() {
        contents = {
          executeJavaScript: async () => 1,
          id: 7,
          invalidate: () => trace.push('invalidate'),
          isDestroyed: () => false,
          on: (event) => {
            if (event === 'paint') {
              trace.push('paint-listen')
            }
          },
          removeListener: () => trace.push('paint-remove'),
          send: (_channel, message) => {
            trace.push(['send', message.requestId])
            if (mode === 'empty') {
              queueMicrotask(() =>
                ready({ sender: contents }, { height: 0, requestId: message.requestId, width: 0 })
              )
            }
          },
          setBackgroundThrottling: () => undefined
        }
        this.webContents = contents
        trace.push('create')
      }
      destroy() {
        this.destroyed = true
        trace.push('destroy')
      }
      isDestroyed() {
        return this.destroyed
      }
      loadURL() {
        queueMicrotask(() => ready({ sender: contents }, { height: 8, requestId: 0, width: 8 }))
        return Promise.resolve()
      }
      on() {}
      setContentSize() {}
    }
    const load = sourceLoader({
      $setTimeout: (fn, ms) => {
        const timer = { fn, ms }
        timers.push(timer)
        return timer
      },
      electron: {
        BrowserWindow: Window,
        clipboard: { writeImage() {} },
        ipcMain: {
          on: (_channel, handler) => {
            ready = handler
            trace.push('listen-ready')
          }
        },
        nativeImage: { createFromBuffer: () => ({ isEmpty: () => false }) }
      }
    })
    const host = load('apps/desktop/src/main/lib/share-capture-window.ts').createShareCaptureHost({
      BrowserWindow: Window,
      clipboard: { writeImage() {} },
      ipcMain: {
        on: (_channel, handler) => {
          ready = handler
          trace.push('listen-ready')
        }
      },
      nativeImage: { createFromBuffer: () => ({ isEmpty: () => false }) }
    })
    const pending = host.captureShareCardPng({ caption: 'fixture' })
    const settled = pending.then(
      () => ({ ok: true }),
      (error) => ({ message: messageOf(error), name: error instanceof Error ? error.name : '' })
    )
    if (mode === 'timeout') {
      await new Promise((resolve) => setImmediate(resolve))
      const timer = timers.findLast((entry) => entry.ms === 20_000)
      timer?.fn()
    }
    return { frozen: await settled, trace }
  }
  const effectOnce = async (mode: string) => {
    const trace: Array<string | [string, number]> = []
    let handler: (
      sender: { id: number },
      message: { height: number; requestId: number; width: number }
    ) => void
    const driver = {
      create: (options) => {
        trace.push(['offscreen', options.webPreferences.offscreen])
        trace.push(['background', options.backgroundColor])
        trace.push(['throttle', options.webPreferences.backgroundThrottling])
        return {
          destroy: () => trace.push('destroy'),
          destroyed: () => false,
          execute: () => Effect.succeed(1),
          id: 7,
          invalidate: () => trace.push('invalidate'),
          listenPaint: () => () => trace.push('paint-remove'),
          load: () =>
            Effect.sync(() => {
              trace.push(['ready', 0])
              handler?.({ id: 7 }, { height: 8, requestId: 0, width: 8 })
            }),
          onClosed: () => undefined,
          send: (_channel, message) => {
            trace.push(['send', message.requestId])
            if (mode === 'empty' && handler) {
              handler({ id: 7 }, { height: 0, requestId: message.requestId, width: 0 })
            }
          },
          sender: { id: 7 },
          setBackgroundThrottling: (value) => trace.push(['background-throttling', value]),
          setContentSize: () => undefined
        }
      },
      images: {
        fromBitmap: () => ({
          empty: false,
          height: 1,
          toBitmap: () => new Uint8Array([1]),
          toPng: () => new Uint8Array([1]),
          width: 1
        }),
        fromPng: () => ({
          empty: false,
          height: 1,
          toBitmap: () => new Uint8Array([1]),
          toPng: () => new Uint8Array([1]),
          width: 1
        })
      },
      listenReady: (next) => {
        handler = next
        trace.push('listen-ready')
        return () => trace.push('unlisten-ready')
      },
      stitch: () => new Uint8Array(),
      writeImage: () => undefined
    }
    const exit = await Effect.runPromise(
      Effect.exit(
        Effect.gen(function* () {
          const capture = yield* ShareCapture
          return yield* capture.captureCardPng({ caption: 'fixture' })
        })
      ).pipe(Effect.provide(desktopCaptureLayer(driver, { timeout: Duration.millis(20) })))
    )
    return { exit, trace }
  }
  const empty = await captureOnce('empty')
  assert.equal(empty.frozen.message, 'Share card capture rect is empty')
  assert.equal(empty.frozen.name, 'Error')
  assert.equal(empty.trace.includes('listen-ready'), true)
  assert.deepEqual(
    empty.trace.filter((entry) => Array.isArray(entry) && entry[0] === 'send'),
    [['send', 1]]
  )
  const portedEmpty = await effectOnce('empty')
  assert.equal(Exit.isFailure(portedEmpty.exit), true)
  if (Exit.isFailure(portedEmpty.exit)) {
    assert.match(JSON.stringify(portedEmpty.exit.cause), /Share card capture rect is empty/)
  }
  assert.deepEqual(
    portedEmpty.trace.filter((entry) => Array.isArray(entry) && entry[0] === 'send'),
    [['send', 1]]
  )
  assert.deepEqual(
    portedEmpty.trace.filter((entry) => Array.isArray(entry) && entry[0] === 'ready'),
    [['ready', 0]]
  )
  assert.deepEqual(
    portedEmpty.trace.filter((entry) => Array.isArray(entry) && entry[0] === 'offscreen'),
    [['offscreen', true]]
  )
  assert.deepEqual(
    portedEmpty.trace.filter((entry) => Array.isArray(entry) && entry[0] === 'background'),
    [['background', '#d09468']]
  )
  assert.deepEqual(
    portedEmpty.trace.filter(
      (entry) => Array.isArray(entry) && entry[0] === 'background-throttling'
    ),
    [['background-throttling', false]]
  )
  assert.equal(portedEmpty.trace.includes('destroy'), true)
  assert.equal(empty.trace.includes('destroy'), true)
  const timed = await captureOnce('timeout')
  assert.equal(timed.frozen.message, 'Share card layout timed out')
  assert.equal(timed.frozen.name, 'Error')
  const portedTimeout = await effectOnce('timeout')
  assert.equal(Exit.isFailure(portedTimeout.exit), true)
  if (Exit.isFailure(portedTimeout.exit)) {
    assert.match(JSON.stringify(portedTimeout.exit.cause), /Share card layout timed out/)
  }
})

test('permission denials and firefox profile preference match both cookie readers', () => {
  assert.equal(isFsPermissionDenied({ code: 'EPERM' }), true)
  assert.equal(frozenPermissionDenied({ code: 'EPERM' }), true)
  assert.equal(isFsPermissionDenied({ code: 'EACCES' }), frozenPermissionDenied({ code: 'EACCES' }))
  const home = '/fixture/home'
  const root = `${home}/.mozilla/firefox`
  const names = ['aaaa.default', 'zzzz.default-release']
  const directories = new Set([root, ...names.map((name) => `${root}/${name}`)])
  const frozen = sourceLoader({
    'node:fs': {
      readdirSync: () => names.map((name) => ({ isDirectory: () => true, name })),
      statSync: (target) => ({ isDirectory: () => directories.has(target) })
    },
    'node:os': { homedir: () => home, platform: () => 'linux', tmpdir: () => '/tmp' }
  })('apps/desktop/src/main/lib/browser-cookie-access.ts').resolveBrowserProfileDirectory(
    'firefox',
    ''
  )
  const files = {
    exists: (target) => directories.has(target),
    home,
    includesSeparator: (target) => target.includes('/'),
    isAbsolute: (target) => target.startsWith('/'),
    isDirectory: (target) => directories.has(target),
    join: (...parts) => parts.join('/'),
    listDirectories: (target) => names.filter((name) => directories.has(`${target}/${name}`)),
    now: () => 1,
    openRead: () => 'missing',
    platform: 'linux',
    readSample: () => undefined,
    readText: () => undefined
  }
  const ported = resolveBrowserProfileDirectory(files, 'firefox', '')
  assert.equal(ported, frozen)
  assert.match(ported, /\.default-release$/)
})

test('extension HTTP adapter keeps origin, body caps, close and the private cookie file', async () => {
  const localApi = fs.readFileSync('apps/desktop/src/main/local-api.ts', 'utf8')
  assert.equal(localApi.includes('lib/extension-cookies-http'), false)
  assert.equal(localApi.includes('createExtensionCookiesHttp'), false)
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vidbee-91c-cookies-'))
  const scheduled: number[] & { callback?: () => void } = []
  const written = writeExtensionCookieFile(
    directory,
    '# Netscape HTTP Cookie File\n',
    (callback, delay) => {
      scheduled.push(delay)
      scheduled.callback = callback
    }
  )
  assert.equal(fs.statSync(written).mode % 512, EXTENSION_COOKIE_FILE_MODE)
  assert.equal(scheduled[0], EXTENSION_COOKIE_FILE_TTL_MS)
  scheduled.callback()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(fs.existsSync(written), false)
  configureDevelopmentExtensionOrigins(true)
  const adapter = createExtensionCookiesHttp({
    connectBody: () => ({ browser: 'chrome', sites: [] }),
    consumeToken: () => true,
    cookieDirectory: directory,
    devOrigin,
    digest: (text) => text,
    log: () => undefined,
    now: () => 1000,
    random: (size) => new Uint8Array(size).fill(9),
    readSources: () => [],
    schedule: (_callback, delay) => {
      scheduled.push(delay)
    },
    storeOrigin: VIDBEE_EXTENSION_ORIGIN,
    writeNetscape: () => '/fixture/cookies.txt',
    writeSources: () => undefined
  })
  const call = async (method, pathname, body, headers = {}) => {
    const req = new EventEmitter()
    Object.assign(req, {
      destroyed: false,
      headers: { authorization: 'Bearer start', ...headers },
      method
    })
    req[Symbol.asyncIterator] = async function* () {
      if (body !== undefined) {
        yield Buffer.from(body)
      }
    }
    const result = { headers: {} }
    const res = {
      end: (bytes) => {
        result.body = bytes ? JSON.parse(bytes) : undefined
      },
      setHeader: (key, value) => {
        result.headers[key] = value
      },
      writableEnded: false,
      writeHead: (status) => {
        result.status = status
      }
    }
    await adapter.handle(req, res, pathname)
    return { req, res, result }
  }
  const headerOnly = await call('GET', '/extension/v1/wait', undefined, {
    'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN
  })
  assert.equal(headerOnly.result.status, 401)
  const mismatch = await call('POST', '/extension/v1/connect', '{"browser":"chrome","sites":[]}', {
    origin: 'https://untrusted.invalid',
    'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN
  })
  assert.equal(mismatch.result.status, 403)
  assert.equal(mismatch.result.body.error, 'Extension origin required')
  const oversized = await call(
    'POST',
    '/extension/v1/connect',
    `{"browser":"chrome","pad":"${'x'.repeat(16_384)}"}`,
    { origin: VIDBEE_EXTENSION_ORIGIN, 'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN }
  )
  assert.equal(oversized.result.status, 400)
  const connected = await call('POST', '/extension/v1/connect', '{"browser":"chrome","sites":[]}', {
    origin: VIDBEE_EXTENSION_ORIGIN,
    'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN
  })
  assert.equal(connected.result.status, 200)
  const token = connected.result.body.session
  const cookieId = 'ab'.repeat(16)
  const cookiePrefix = `{"cookies":[{"domain":"example.com","name":"n","value":"`
  const cookieSuffix = `"}],"id":"${cookieId}"}`
  const cookieFiller = 20_066 - Buffer.byteLength(cookiePrefix) - Buffer.byteLength(cookieSuffix)
  const cookieBody = cookiePrefix + 'x'.repeat(cookieFiller) + cookieSuffix
  assert.equal(Buffer.byteLength(cookieBody), 20_066)
  const posted = await call('POST', '/extension/v1/cookies', cookieBody, {
    authorization: `Bearer ${token}`,
    origin: VIDBEE_EXTENSION_ORIGIN,
    'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN
  })
  assert.equal(posted.result.status, 404)
  assert.equal(posted.result.body.error, 'Unknown cookie request')
  const waitingRequest = new EventEmitter()
  Object.assign(waitingRequest, {
    destroyed: false,
    headers: {
      authorization: `Bearer ${token}`,
      origin: VIDBEE_EXTENSION_ORIGIN,
      'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN
    },
    method: 'GET'
  })
  waitingRequest[Symbol.asyncIterator] = async function* () {}
  const waitingResult = { headers: {} }
  const waitingResponse = {
    end: (bytes) => {
      waitingResult.body = bytes ? JSON.parse(bytes) : undefined
    },
    setHeader: () => undefined,
    writableEnded: false,
    writeHead: (status) => {
      waitingResult.status = status
    }
  }
  const waiting = adapter.handle(waitingRequest, waitingResponse, '/extension/v1/wait')
  waitingRequest.emit('close')
  waitingRequest.destroyed = true
  await waiting
  const expired = await call('GET', '/extension/v1/wait', undefined, {
    authorization: `Bearer ${token}`,
    origin: VIDBEE_EXTENSION_ORIGIN,
    'x-vidbee-extension': VIDBEE_EXTENSION_ORIGIN
  })
  assert.equal(expired.result.status, 401)
  assert.equal(expired.result.body.error, 'Extension session expired')
  fs.rmSync(directory, { force: true, recursive: true })
})
