import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import { expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as RpcTest from 'effect/rpc/RpcTest'
import * as SchemaIssue from 'effect/SchemaIssue'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'
import { makeBrowserCookiesHandlers } from '../src/main/ipc/BrowserCookiesRpc.layer.ts'
import {
  CardCommand,
  MermaidCommand,
  PlayerCommand
} from '../src/main/ipc/CapabilityDelivery.model.ts'
import { PlayerDelivery } from '../src/main/ipc/CapabilityDelivery.service.ts'
import { ElectronRpcServer } from '../src/main/ipc/ElectronRpcServer.layer.ts'
import { makeFilesHandlers } from '../src/main/ipc/FilesRpc.layer.ts'
import { makePlayerHandlers } from '../src/main/ipc/PlayerRpc.layer.ts'
import { makeThumbnailHandlers } from '../src/main/ipc/ThumbnailRpc.layer.ts'
import { isFsPermissionDenied } from '../src/main/lib/BrowserCookieFiles.driver.ts'
import { browserCookiesOwnersLayer } from '../src/main/lib/BrowserCookies.layer.ts'
import { layer as filesLayer } from '../src/main/lib/Files.layer.ts'
import { LocalPoster } from '../src/main/lib/LocalPoster.service.ts'
import { carry, tryHost } from '../src/main/lib/MediaFiles.driver.ts'
import { layer as playerLayer } from '../src/main/lib/Player.layer.ts'
import { layer as thumbnailLayer } from '../src/main/lib/Thumbnail.layer.ts'
import { ThumbnailCache } from '../src/main/lib/ThumbnailCache.service.ts'
import { makeOperations } from '../src/main/runtime/ApplicationOperations.layer.ts'
import { ApplicationOperations } from '../src/main/runtime/ApplicationOperations.service.ts'
import { BrowserCookiesRpcs } from '../src/shared/BrowserCookies.rpc.ts'
import { ExtensionConnection } from '../src/shared/Downloads.model.ts'
import { FilesRpcs } from '../src/shared/Files.rpc.ts'
import { PlayerRpcs } from '../src/shared/Player.rpc.ts'
import { ThumbnailRpcs } from '../src/shared/Thumbnail.rpc.ts'
import { ShareCaptureReadyMessage } from '../src/shared/types/share-card.ts'

const require = createRequire(import.meta.url)
const installedDecorators = () => {
  const registered = new Map()
  const module = { exports: {} }
  const code = transformSync(readFileSync(require.resolve('electron-ipc-decorator'), 'utf8'), {
    loader: 'js',
    format: 'cjs'
  }).code
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    require: () => ({ ipcMain: { handle: (channel, handler) => registered.set(channel, handler) } })
  })
  return { decorators: module.exports, registered }
}
const legacyCall = (service, method, args) => {
  const { decorators, registered } = installedDecorators()
  const owner = new decorators.IpcService()
  owner.constructor.groupName = service.constructor.groupName
  owner.registerMethod(method, (...input) => service[method](...input))
  return registered.get(`${service.constructor.groupName}.${method}`)({ sender: {} }, ...args)
}
const loadBase = (entry, mocks, globals = {}) => {
  const { decorators } = installedDecorators()
  const cache = new Map()
  const load = (file) => {
    if (cache.has(file)) {
      return cache.get(file).exports
    }
    const source = execFileSync('git', ['show', `f28d553c:${file}`], { encoding: 'utf8' })
    const code = transformSync(source, {
      loader: 'ts',
      format: 'cjs',
      define: { 'import.meta.dirname': '"/fixture"' },
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
    }).code
    const module = { exports: {} }
    cache.set(file, module)
    const resolve = (id) => {
      if (id === 'electron') {
        return { ...mocks.electron, ipcMain: { ...mocks.electron?.ipcMain, handle() {} } }
      }
      if (Object.hasOwn(mocks, id)) {
        return mocks[id]
      }
      if (id === '@vidbee/ui/lib/url-kind') {
        return load('packages/ui/src/lib/url-kind.ts')
      }
      if (id === 'electron-ipc-decorator') {
        return decorators
      }
      if (id.startsWith('.')) {
        return load(
          path.posix.normalize(path.posix.join(path.posix.dirname(file), id.replace(/\.js$/, ''))) +
            '.ts'
        )
      }
      return require(id)
    }
    vm.runInNewContext(
      code,
      {
        module,
        exports: module.exports,
        require: resolve,
        Buffer,
        TextEncoder,
        TextDecoder,
        URL,
        process,
        console,
        ...globals
      },
      { filename: `base:${file}` }
    )
    return module.exports
  }
  return load(entry)
}
const loadEntry = (file, mocks, globals = {}) => {
  const localRequire = createRequire(path.resolve(file))
  const source = readFileSync(file, 'utf8')
  const code = transformSync(source, {
    loader: 'ts',
    format: 'cjs',
    define: { 'import.meta.dirname': '"/fixture"' }
  }).code
  const module = { exports: {} }
  vm.runInNewContext(
    code,
    {
      module,
      exports: module.exports,
      Buffer,
      process,
      Promise,
      ...globals,
      require: (id) => (Object.hasOwn(mocks, id) ? mocks[id] : localRequire(id))
    },
    { filename: file }
  )
  return module.exports
}
const server = {
  requestLease: () => Effect.succeed({ request: { session: '17/1', client: 1 } }),
  ownSubscription: () => Effect.void
}
const rpc = async (group, handlers, services, run, handlerTrace) => {
  const names = []
  const tracer = Tracer.make({
    span(options) {
      names.push(options.name)
      return new Tracer.NativeSpan(options)
    }
  })
  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const operations = yield* makeOperations({ reserve: () => true, release() {} })
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            handlers.pipe(
              Layer.provide(
                Layer.mergeAll(
                  services,
                  Layer.succeed(ElectronRpcServer, {
                    ...server,
                    requestLease: () => {
                      handlerTrace?.push('handler')
                      return server.requestLease()
                    }
                  }),
                  Layer.succeed(ApplicationOperations, operations)
                )
              )
            )
          )
        )
        const result = yield* run(client)
        yield* operations.drain
        return result
      }).pipe(Effect.provideService(Tracer.Tracer, tracer))
    )
  )
  for (const name of names) {
    expect(
      /^(Files\.[a-z]|Thumbnail\.[a-z]|BrowserCookies\.[a-z]|Player\.(attach|syncIconMenu))/.test(
        name
      ),
      `unexpected supplier span ${name}`
    ).toBe(false)
  }
  names.length = 0
  Effect.runSync(
    Effect.withSpan(Effect.void, 'positive control').pipe(
      Effect.provideService(Tracer.Tracer, tracer)
    )
  )
  expect(names).toEqual(['positive control'])
  return result
}
// RpcTest uses the real client's payload constructor even on its no-serialization path.
// A decode defect must precede lease acquisition and every supplier/host observation.
const refusesPayload = async (group, handlers, services, tag, payload, trace) => {
  trace.length = 0
  const handlerTrace = []
  await rpc(
    group,
    handlers,
    services,
    (client) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(Effect.suspend(() => client[tag](payload)))
        expect(exit._tag, `${tag} refuses ${String(payload)}`).toBe('Failure')
        const error = Cause.squash(exit.cause)
        expect(error).toBeInstanceOf(Error)
        expect(error.message).toBe('Schema validation failed')
        expect(SchemaIssue.isIssue(error.cause), `${tag} schema issue`).toBe(true)
        expect(SchemaIssue.makeFormatterDefault()(error.cause)).toMatch(
          /Expected (string|object)|Missing key/
        )
      }),
    handlerTrace
  )
  expect(handlerTrace, `${tag} must not acquire a handler lease`).toEqual([])
  expect(trace, `${tag} must not run a host`).toEqual([])
}

const outcome = async (run) => {
  try {
    return { _tag: 'Success', value: await run() }
  } catch (error) {
    return { _tag: 'Failure', error }
  }
}
// Errors created in separate VM realms have separate constructor identities.
// Retain and inspect the real errors, including every own descriptor. Stack call
// sites differ between git-base and candidate, so compare its header and shape.
const compareCaptureFailure = (actual, expected) => {
  expect(actual.constructor.name).toBe(expected.constructor.name)
  expect(Object.prototype.toString.call(actual)).toBe(Object.prototype.toString.call(expected))
  expect(actual.name).toBe(expected.name)
  expect(actual.message).toBe(expected.message)
  expect(Reflect.ownKeys(actual)).toEqual(Reflect.ownKeys(expected))
  for (const key of Reflect.ownKeys(expected)) {
    const left = Object.getOwnPropertyDescriptor(actual, key)
    const right = Object.getOwnPropertyDescriptor(expected, key)
    if (key === 'line' || key === 'column' || key === 'sourceURL') {
      // Bun adds VM source coordinates; candidate and git-base have different layouts.
      expect(typeof left.value).toBe(typeof right.value)
      expect({ ...left, value: undefined }).toEqual({ ...right, value: undefined })
    } else if (key === 'stack') {
      expect(typeof left.value).toBe('string')
      expect(left.value.split('\n')[0]).toBe(right.value.split('\n')[0])
      expect({ ...left, value: undefined }).toEqual({ ...right, value: undefined })
    } else {
      expect(left).toEqual(right)
    }
  }
}
it('capture failure comparison rejects a different class with the same message', () => {
  expect(() => compareCaptureFailure(new TypeError('closed'), new Error('closed'))).toThrow()
})
const compare = (reply, expected, kind, label) => {
  expect(reply.cuts).toEqual([])
  expect(reply.exit._tag).toBe(expected._tag)
  if (expected._tag === 'Success') {
    expect.soft(reply.exit.value, label).toEqual(expected.value)
  } else {
    expect(reply.exit.error.message).toBe(
      expected.error instanceof Error
        ? expected.error.message
        : typeof expected.error === 'string'
          ? expected.error
          : expected.error.message
    )
    expect(reply.exit.error.kind).toBe(kind)
    expect(Reflect.ownKeys(reply.exit.error)).not.toContain('original')
  }
}

for (const mode of ['success', 'miss', 'failure']) {
  it(`Thumbnail RPC differential against git-loaded decorator: ${mode}`, async () => {
    const trace = []
    const original = new Error('cache failure')
    const thumb = async (url) => {
      trace.push(['thumbnail', url])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'miss' ? null : '/cache/a.png'
    }
    const poster = async (request) => {
      trace.push(['poster', request])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'miss' ? null : '/cache/poster.png'
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/thumbnail-service.ts', {
      '../../lib/thumbnail-cache': { thumbnailCache: { getThumbnailUrl: thumb } },
      '../../lib/local-poster': { localPosterCache: { getPosterUrl: poster } }
    }).ThumbnailService)()
    const services = loadEntry('apps/desktop/src/main/ipc/legacy/ThumbnailSupplier.entry.ts', {
      '../../lib/Thumbnail.layer': { layer: thumbnailLayer },
      '../../lib/ThumbnailCache.service': { ThumbnailCache },
      '../../lib/LocalPoster.service': { LocalPoster },
      '../../lib/MediaFiles.driver': { tryHost },
      '../../lib/thumbnail-cache': { thumbnailCache: { getThumbnailUrl: thumb } },
      '../../lib/local-poster': { localPosterCache: { getPosterUrl: poster } }
    }).thumbnailSupplierLayer
    const cases = [
      [
        'GetThumbnailPath',
        { url: 'https://example.test/a' },
        'getThumbnailPath',
        'https://example.test/a'
      ],
      ['GetThumbnailPath', { url: null }, 'getThumbnailPath', null],
      ['GetThumbnailPath', {}, 'getThumbnailPath', undefined],
      ['GetThumbnailPath', { url: '' }, 'getThumbnailPath', ''],
      [
        'GetLocalPoster',
        { request: { filePath: '/clip.mp4' } },
        'getLocalPoster',
        { filePath: '/clip.mp4' }
      ],
      ['GetLocalPoster', {}, 'getLocalPoster', undefined]
    ]
    for (const [tag, payload, method, arg] of cases) {
      trace.length = 0
      const expected = await outcome(() => legacyCall(base, method, [arg]))
      const expectedTrace = [...trace]
      trace.length = 0
      const reply = await rpc(ThumbnailRpcs, makeThumbnailHandlers, services, (client) =>
        client[`Thumbnail.${tag}`](payload)
      )
      compare(reply, expected, 'file')
      expect(trace).toEqual(expectedTrace)
    }
    for (const url of [false, 0, Number.NaN]) {
      await refusesPayload(
        ThumbnailRpcs,
        makeThumbnailHandlers,
        services,
        'Thumbnail.GetThumbnailPath',
        { url },
        trace
      )
    }
    for (const url of [undefined, null, false, 0, Number.NaN]) {
      trace.length = 0
      const expected = await outcome(() => legacyCall(base, 'getThumbnailPath', [url]))
      const expectedTrace = [...trace]
      trace.length = 0
      const actual = await outcome(() =>
        Effect.runPromise(
          Effect.flatMap(require('../src/main/lib/Thumbnail.service.ts').Thumbnail, (service) =>
            service.getThumbnailPath(url)
          ).pipe(Effect.provide(services))
        )
      )
      expect(actual).toEqual(expected)
      expect(trace).toEqual(expectedTrace)
    }
  })
}

for (const mode of [
  'success',
  'missing',
  'failure',
  'audio',
  'initialize-failure',
  'path-failure',
  'menu-failure',
  'menu-scalar',
  'stale',
  'cache-failure',
  'info-failure',
  'exists-failure'
]) {
  it(`Player unary RPC differential through the strict layer: ${mode}`, async () => {
    const trace = []
    const original = new Error('prepare failure')
    const exists = (target) => {
      trace.push(['exists', target])
      if (mode === 'exists-failure') {
        throw original
      }
      return mode !== 'missing'
    }
    const initialize = async () => {
      trace.push(['initialize'])
      if (mode === 'initialize-failure') {
        throw original
      }
    }
    const ffmpeg = () => {
      trace.push(['ffmpeg'])
      if (mode === 'path-failure') {
        throw original
      }
      return '/ffmpeg'
    }
    let detachActive = async () => {}
    const prepare = async (binary, target, options) => {
      trace.push(['prepare', binary, target, options])
      if (mode === 'stale') {
        await detachActive()
      }
      if (mode === 'failure') {
        throw original
      }
      return { mode: 'original', playablePath: target }
    }
    const logs = {
      info: (...args) => {
        trace.push(['info', ...args])
        if (mode === 'info-failure') {
          throw original
        }
      },
      warn: (...args) => trace.push(['warn', ...args])
    }
    const nativeHost = loadBase('apps/desktop/src/main/lib/player-host.ts', {
      'node:fs': { existsSync: exists },
      electron: {
        app: {
          getPath: () => {
            trace.push(['cache'])
            if (mode === 'cache-failure') {
              throw original
            }
            return '/cache'
          }
        }
      },
      '../utils/logger': { scopedLoggers: { player: logs } },
      './ffmpeg-manager': { ffmpegManager: { ensureInitialized: initialize, getPath: ffmpeg } },
      './playable-media': { preparePlayableMedia: prepare }
    })
    const menu = (state) => {
      trace.push(['menu', state])
      if (mode === 'menu-failure') {
        throw original
      }
      if (mode === 'menu-scalar') {
        throw [original, 'menu scalar'][1]
      }
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/player-service.ts', {
      '../../lib/player-host': nativeHost,
      '../../lib/app-icon-menu': { setAppIconMenuState: menu }
    }).PlayerService)()
    let generation = 0
    const sharedGeneration = { advance: () => ++generation, current: () => generation }
    const suppliedPlayer = loadEntry('apps/desktop/src/main/ipc/legacy/PlayerSupplier.entry.ts', {
      'node:fs': { existsSync: exists },
      electron: {
        app: {
          getPath: () => {
            trace.push(['cache'])
            if (mode === 'cache-failure') {
              throw original
            }
            return '/cache'
          }
        }
      },
      '../../../shared/utils/native-playable': require('../src/shared/utils/native-playable.ts'),
      '../../lib/app-icon-menu': { setAppIconMenuState: menu },
      '../../lib/ffmpeg-manager': {
        ffmpegManager: { ensureInitialized: initialize, getPath: ffmpeg }
      },
      '../../lib/player-host': {
        getPlayerHost: () => ({ borrowRpcGeneration: () => sharedGeneration })
      },
      '../../lib/Player.layer': { layer: playerLayer },
      '../../lib/playable-media': { preparePlayableMedia: prepare },
      '../../utils/logger': { scopedLoggers: { player: logs } }
    }).playerSupplierLayer
    const services = Layer.mergeAll(
      suppliedPlayer,
      Layer.succeed(PlayerDelivery, { listen: () => () => {} })
    )
    const streams = makeDownloadsStreams({
      server,
      epoch: 'epoch',
      coalesce: () => {
        throw new Error('not a download stream')
      }
    })
    const mediaPath = mode === 'audio' ? '/clip.mp3' : '/clip.mp4'
    for (const [tag, payload, method, args] of [
      ['Attach', { input: { filePath: mediaPath } }, 'attach', [{ filePath: mediaPath }]],
      ['Detach', undefined, 'detach', []],
      [
        'SyncIconMenu',
        { state: { canNext: true, canPrevious: false, canToggle: true, playing: true } },
        'syncIconMenu',
        [{ canNext: true, canPrevious: false, canToggle: true, playing: true }]
      ]
    ]) {
      trace.length = 0
      detachActive = () => base.detach({})
      const expected = await outcome(() => legacyCall(base, method, args))
      const expectedTrace = [...trace]
      trace.length = 0
      detachActive = async () => {
        sharedGeneration.advance()
      }
      const reply = await rpc(PlayerRpcs, makePlayerHandlers(streams), services, (client) =>
        client[`Player.${tag}`](payload)
      )
      compare(reply, expected, 'file')
      expect(trace).toEqual(expectedTrace)
    }
  })
}

const fileCases = [
  ['ReadClipboardFilePaths', undefined, 'readClipboardFilePaths', []],
  ['SelectDirectory', undefined, 'selectDirectory', []],
  ['SelectFile', undefined, 'selectFile', []],
  ['SelectMediaFiles', undefined, 'selectMediaFiles', []],
  ['GetDefaultDownloadPath', undefined, 'getDefaultDownloadPath', []],
  ['OpenMacFilesAndFoldersSettings', undefined, 'openMacFilesAndFoldersSettings', []],
  ...[
    'OpenFileLocation',
    'OpenFile',
    'CopyFileToClipboard',
    'FileExists',
    'ValidateCookiesFile'
  ].map((name) => [
    name,
    { filePath: '/clip.mp4' },
    name[0].toLowerCase() + name.slice(1),
    ['/clip.mp4']
  ]),
  ['DeleteFile', { filePath: '/clip.mp4', allowMissing: true }, 'deleteFile', ['/clip.mp4', true]],
  ['OpenExternal', { url: 'https://example.test' }, 'openExternal', ['https://example.test']],
  [
    'SaveTextFile',
    { options: { content: 'hello', defaultFileName: 'note.txt' } },
    'saveTextFile',
    [{ content: 'hello', defaultFileName: 'note.txt' }]
  ],
  [
    'SaveMarkdownPdf',
    { options: { markdown: 'hello', defaultFileName: 'note.pdf' } },
    'saveMarkdownPdf',
    [{ markdown: 'hello', defaultFileName: 'note.pdf' }]
  ],
  [
    'SaveBinaryFile',
    { options: { data: new Uint8Array([1, 2]), defaultFileName: 'note.bin' } },
    'saveBinaryFile',
    [{ data: new Uint8Array([1, 2]).buffer, defaultFileName: 'note.bin' }]
  ],
  [
    'SaveSplitShareImage',
    {
      options: {
        payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' },
        defaultFileName: 'card.png'
      }
    },
    'saveSplitShareImage',
    [
      {
        payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' },
        defaultFileName: 'card.png'
      }
    ]
  ],
  [
    'ShareFile',
    { options: { data: new Uint8Array([1]), fileName: 'share.png' } },
    'shareFile',
    [{ data: new Uint8Array([1]).buffer, fileName: 'share.png' }]
  ],
  [
    'ShowDownloadCompletedNotification',
    { title: 'done', body: 'body', filePaths: ['/clip.mp4'], downloadPath: '/downloads' },
    'showDownloadCompletedNotification',
    ['done', 'body', ['/clip.mp4'], '/downloads']
  ]
]
fileCases.push([
  'SaveBinaryFile',
  { options: { data: new Uint8Array([255, 0, 17]), defaultFileName: 'typed.png' } },
  'saveBinaryFile',
  [{ data: new Uint8Array([255, 0, 17]), defaultFileName: 'typed.png' }]
])
for (const mode of [
  'success',
  'missing',
  'failure',
  'cancel',
  'focused',
  'focus-changing',
  'focus-throw',
  'notification',
  'notification-warning',
  'notification-constructor-failure'
]) {
  it(`Files every unary through RpcTest against git-loaded decorator: ${mode}`, async () => {
    const trace = []
    const original = Object.assign(new Error('file failure'), {
      code: mode === 'missing' ? 'ENOENT' : 'EIO'
    })
    const stat = async (target) => {
      trace.push(['stat', target])
      if (mode === 'missing' || mode === 'failure') {
        throw original
      }
      return { isFile: () => true, isDirectory: () => false }
    }
    const focusParent = { id: 44 }
    let focusReads = 0
    const focused = () => {
      trace.push(['focus'])
      if (mode === 'focus-throw') {
        throw original
      }
      return mode === 'focused' || (mode === 'focus-changing' && focusReads++ === 0)
        ? focusParent
        : null
    }
    const open = async (...options) => {
      trace.push(['open-dialog', ...options])
      const fields = options.at(-1)
      trace.push([
        'open-keys',
        Object.keys(fields),
        fields.filters?.map((filter) => Object.keys(filter))
      ])
      if (mode === 'failure') {
        throw original
      }
      return { canceled: mode === 'cancel', filePaths: mode === 'cancel' ? [] : ['/clip.mp4'] }
    }
    const save = async (...options) => {
      trace.push(['save-dialog', ...options])
      const fields = options.at(-1)
      trace.push([
        'save-keys',
        Object.keys(fields),
        fields.filters.map((filter) => Object.keys(filter))
      ])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'cancel' ? { canceled: true } : { canceled: false, filePath: '/saved' }
    }
    const external = async (url) => {
      trace.push(['external', url])
      if (mode === 'failure') {
        throw original
      }
    }
    const openPath = async (target) => {
      trace.push(['open-path', target])
      if (mode === 'failure') {
        throw original
      }
      return mode === 'notification-warning' ? 'shell refused' : ''
    }
    const reveal = (target) => {
      trace.push(['reveal', target])
      if (mode === 'failure') {
        throw original
      }
    }
    const unlink = async (target) => {
      trace.push(['unlink', target])
      if (mode === 'failure') {
        throw original
      }
    }
    const write = async (target, data, encoding) => {
      trace.push(['write', target, data, encoding])
      if (mode === 'failure') {
        throw original
      }
    }
    const embed = async (content, thread) => {
      trace.push(['embed', content, thread])
      return content
    }
    let lastPdfOptions
    const pdf = async (target, options) => {
      lastPdfOptions = options
      trace.push(['pdf', target, options])
      if (mode === 'failure') {
        throw original
      }
    }
    const read = async (target) => {
      trace.push(['read', target])
      if (mode === 'missing' || mode === 'failure') {
        throw original
      }
      return Buffer.from('# Netscape HTTP Cookie File')
    }
    const log = {
      warn: (...args) => trace.push(['warn', ...args]),
      error: (...args) => trace.push(['error', ...args])
    }
    let notificationClick
    const notificationSpans = []
    const notificationTracer = Tracer.make({
      span(options) {
        notificationSpans.push(options.name)
        return new Tracer.NativeSpan(options)
      }
    })
    class Notice {
      static isSupported() {
        return mode.startsWith('notification')
      }
      constructor(options) {
        trace.push(['notification', options])
        if (mode === 'notification-constructor-failure') {
          throw original
        }
      }
      on(name, callback) {
        trace.push(['notification-listen', name])
        notificationClick = callback
      }
      show() {
        trace.push(['notification-show'])
      }
    }
    const home = () => '/home/fixture'
    const xdg = () => '/downloads'
    const parts = async (directory, options) => {
      trace.push(['parts', directory, options.defaultFileName])
      return { path: '/parts', count: options.images.length }
    }
    const capture = async (payload, count) => {
      trace.push(['capture', payload, count])
      if (mode === 'failure') {
        throw original
      }
      return [Buffer.from([1])]
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/file-system-service.ts', {
      'node:fs/promises': {
        stat,
        writeFile: write,
        unlink,
        rmdir: unlink,
        readdir: async () => [],
        open: async (target) => {
          const bytes = await read(target)
          return {
            read: async (buffer) => {
              buffer.set(bytes)
              return { bytesRead: bytes.length }
            },
            close: async () => {}
          }
        }
      },
      'node:os': { homedir: home },
      'node:child_process': { execSync: xdg, execFile: (_cmd, _args, callback) => callback(null) },
      electron: {
        BrowserWindow: { getFocusedWindow: focused },
        clipboard: { read: () => '', writeBuffer: () => {} },
        dialog: { showOpenDialog: open, showSaveDialog: save },
        shell: { openExternal: external, openPath, showItemInFolder: reveal },
        Notification: Notice
      },
      '../../portable': { isPortableMode: false },
      '../../utils/logger': { scopedLoggers: { system: log } },
      '../../lib/markdown-export': { markdownWithEmbeddedImages: embed, writeMarkdownPdf: pdf },
      '../../lib/markdown-pdf': {},
      '../../lib/share-capture-window': { captureShareCardPages: capture },
      '../../lib/share-image-split': { saveSplitShareImageFiles: parts }
    }).FileSystemService)()
    const { filesSupplierLayer } = loadEntry(
      'apps/desktop/src/main/ipc/legacy/FilesSupplier.entry.ts',
      {
        'node:child_process': {
          execSync: xdg,
          execFile: (_cmd, _args, callback) => callback(null)
        },
        'node:fs/promises': {
          stat,
          writeFile: write,
          unlink,
          rmdir: unlink,
          readdir: async () => [],
          open: async (target) => {
            const bytes = await read(target)
            return {
              read: async (buffer) => {
                buffer.set(bytes)
                return { bytesRead: bytes.length }
              },
              close: async () => {}
            }
          }
        },
        'node:os': { homedir: home },
        electron: {
          BrowserWindow: { getFocusedWindow: focused },
          clipboard: { read: () => '', writeBuffer: () => {} },
          dialog: { showOpenDialog: open, showSaveDialog: save },
          shell: { openExternal: external, openPath, showItemInFolder: reveal },
          Notification: Notice
        },
        '../../../shared/types/share-card': require('../src/shared/types/share-card.ts'),
        '../../lib/Files.layer': { layer: filesLayer },
        '../../lib/MediaFiles.driver': require('../src/main/lib/MediaFiles.driver.ts'),
        'effect/Effect': {
          ...Effect,
          runPromise: (action) =>
            Effect.runPromise(action.pipe(Effect.provideService(Tracer.Tracer, notificationTracer)))
        },
        '../../portable': { isPortableMode: false },
        '../../utils/logger': { scopedLoggers: { system: log } },
        '@vidbee/ui/lib/url-kind': require('@vidbee/ui/lib/url-kind'),
        '../../lib/markdown-export': { markdownWithEmbeddedImages: embed, writeMarkdownPdf: pdf },
        '../../lib/markdown-pdf': {},
        '../../lib/share-capture-window': { captureShareCardPages: capture },
        '../../lib/share-image-split': { saveSplitShareImageFiles: parts }
      }
    )
    for (const [tag, payload, method, args] of fileCases) {
      trace.length = 0
      focusReads = 0
      const expected = await outcome(() => legacyCall(base, method, args))
      if (
        tag === 'ShowDownloadCompletedNotification' &&
        (mode === 'notification' || mode === 'notification-warning')
      ) {
        notificationClick()
        for (let turn = 0; turn < 20; turn++) {
          await Promise.resolve()
        }
      }
      const expectedTrace = [...trace]
      trace.length = 0
      focusReads = 0
      const reply = await rpc(FilesRpcs, makeFilesHandlers, filesSupplierLayer, (client) =>
        client[`Files.${tag}`](payload)
      )
      if (
        tag === 'ShowDownloadCompletedNotification' &&
        (mode === 'notification' || mode === 'notification-warning')
      ) {
        notificationClick()
        for (let turn = 0; turn < 20; turn++) {
          await Promise.resolve()
        }
        expect(notificationSpans).toEqual([])
        Effect.runSync(
          Effect.withSpan(Effect.void, 'notification positive control').pipe(
            Effect.provideService(Tracer.Tracer, notificationTracer)
          )
        )
        expect(notificationSpans).toEqual(['notification positive control'])
      }
      compare(reply, expected, 'file', tag)
      expect.soft(trace, tag).toEqual(expectedTrace)
    }
    for (const tag of [
      'OpenFile',
      'OpenFileLocation',
      'FileExists',
      'CopyFileToClipboard',
      'ValidateCookiesFile',
      'DeleteFile',
      'OpenExternal'
    ]) {
      const field = tag === 'OpenExternal' ? 'url' : 'filePath'
      for (const payload of [
        {},
        ...[null, undefined, false, 0, Number.NaN].map((value) => ({ [field]: value }))
      ]) {
        await refusesPayload(
          FilesRpcs,
          makeFilesHandlers,
          filesSupplierLayer,
          `Files.${tag}`,
          payload,
          trace
        )
      }
    }
    for (const method of [
      'openFile',
      'openFileLocation',
      'fileExists',
      'copyFileToClipboard',
      'validateCookiesFile',
      'deleteFile',
      'openExternal'
    ]) {
      for (const value of [null, undefined, false, 0, Number.NaN]) {
        trace.length = 0
        const expected = await outcome(() => legacyCall(base, method, [value]))
        const expectedTrace = [...trace]
        trace.length = 0
        const actual = await outcome(() =>
          Effect.runPromise(
            Effect.flatMap(require('../src/main/lib/Files.service.ts').Files, (service) =>
              service[method](value)
            ).pipe(Effect.provide(filesSupplierLayer))
          )
        )
        expect(actual).toEqual(expected)
        expect(trace).toEqual(expectedTrace)
      }
    }
    let getterReads = 0
    const pdfOptions = {
      markdown: 'text',
      threadId: undefined,
      get defaultFileName() {
        getterReads++
        return 'report.pdf'
      },
      get source() {
        getterReads++
        return undefined
      }
    }
    trace.length = 0
    focusReads = 0
    lastPdfOptions = undefined
    const basePdf = await outcome(() => legacyCall(base, 'saveMarkdownPdf', [pdfOptions]))
    const baseReads = getterReads
    const baseOwnUndefined =
      lastPdfOptions === undefined ? undefined : Object.hasOwn(lastPdfOptions, 'threadId')
    const baseForwarded = lastPdfOptions
    const baseTrace = [...trace]
    getterReads = 0
    trace.length = 0
    focusReads = 0
    lastPdfOptions = undefined
    const nativePdf = await outcome(() =>
      Effect.runPromise(
        Effect.flatMap(require('../src/main/lib/Files.service.ts').Files, (service) =>
          service.saveMarkdownPdf(pdfOptions)
        ).pipe(
          Effect.provide(filesSupplierLayer),
          Effect.mapError((error) => error.original)
        )
      )
    )
    expect(nativePdf).toEqual(basePdf)
    expect(getterReads).toBe(baseReads)
    expect(lastPdfOptions).toBe(baseForwarded)
    expect(
      lastPdfOptions === undefined ? undefined : Object.hasOwn(lastPdfOptions, 'threadId')
    ).toBe(baseOwnUndefined)
    expect(trace).toEqual(baseTrace)
  })
}

for (const mode of ['empty', 'extension', 'discovery-failure', 'missing-file', 'binary-head']) {
  it(`BrowserCookies every procedure differential: ${mode}`, async () => {
    const trace = []
    const original = new Error('directory discovery failed')
    const connection = { connected: false, sites: [], sources: [] }
    const health = mode === 'extension' ? { source: 'extension', status: 'ok', sites: [] } : null
    const directory = (target) => {
      trace.push(['directory', target])
      return false
    }
    const extension = {
      getExtensionCookieConnection: () => {
        trace.push(['connection'])
        return connection
      },
      setExtensionCookieSourceOrder: (ids) => {
        trace.push(['order', ids])
        return connection
      },
      removeExtensionCookieSource: (id) => {
        trace.push(['remove', id])
        return connection
      },
      extensionCookieHealth: () => {
        trace.push(['health'])
        return health
      }
    }
    const sample = (target) => {
      trace.push(['open', target])
      return undefined
    }
    const filesystem = {
      statSync: (target) => {
        if (!directory(target)) {
          throw original
        }
      },
      readdirSync: () => {
        throw original
      },
      existsSync: () => false,
      openSync: (target) => {
        sample(target)
        if (mode === 'binary-head') {
          return 7
        }
        throw original
      },
      fstatSync: () => {
        trace.push(['fstat'])
        return { size: 100 }
      },
      readSync: (_fd, buffer) => {
        trace.push(['read-head'])
        buffer.set([0, 1])
        return 2
      },
      closeSync: () => {
        trace.push(['close'])
      },
      readFileSync: (target) => {
        trace.push(['read-file', target])
        return '# Netscape HTTP Cookie File\n'
      },
      promises: {
        open: async (target) => {
          sample(target)
          if (mode === 'binary-head') {
            return {
              stat: async () => {
                trace.push(['fstat'])
                return { size: 100 }
              },
              read: async (buffer) => {
                trace.push(['read-head'])
                buffer.set([0, 1])
                return { bytesRead: 2 }
              },
              close: async () => {
                trace.push(['close'])
              }
            }
          }
          throw original
        },
        readFile: async (target) => {
          trace.push(['read-file', target])
          return '# Netscape HTTP Cookie File\n'
        }
      }
    }
    if (mode === 'discovery-failure') {
      filesystem.statSync = (target) => {
        trace.push(['directory', target])
        throw original
      }
    }
    const base = new (loadBase('apps/desktop/src/main/ipc/services/browser-cookies-service.ts', {
      'node:fs': filesystem,
      'node:os': { homedir: () => '/home/fixture', platform: () => 'linux' },
      '../../lib/extension-cookies': extension,
      '../../lib/browser-cookie-access': {
        inspectBrowserCookieAccess: () => {
          throw new Error('unexpected configured browser health')
        }
      }
    }).BrowserCookiesService)()
    const services = loadEntry('apps/desktop/src/main/ipc/legacy/BrowserCookiesSupplier.entry.ts', {
      'node:fs': filesystem,
      'node:os': { homedir: () => '/home/fixture', platform: () => 'linux' },
      '../../lib/BrowserCookies.layer': { browserCookiesOwnersLayer },
      '../../lib/BrowserCookieFiles.driver': { isFsPermissionDenied },
      '../../../shared/Downloads.model': { ExtensionConnection },
      '../../lib/MediaFiles.driver': { carry },
      '../../lib/extension-cookies': extension
    }).browserCookiesSupplierLayer
    for (const [tag, payload, method, args] of [
      ['ListInstalledBrowsers', undefined, 'listInstalledBrowsers', []],
      ['GetExtensionConnection', undefined, 'getExtensionConnection', []],
      [
        'SetExtensionSourceOrder',
        { sourceIds: ['b', 'a'] },
        'setExtensionSourceOrder',
        [['b', 'a']]
      ],
      ['RemoveExtensionSource', { sourceId: 'a' }, 'removeExtensionSource', ['a']],
      [
        'InspectCookieHealth',
        {
          input: {
            browser: '',
            profile: '',
            cookiesPath: mode === 'missing-file' || mode === 'binary-head' ? '/cookies' : ''
          }
        },
        'inspectCookieHealth',
        [
          {
            browser: '',
            profile: '',
            cookiesPath: mode === 'missing-file' || mode === 'binary-head' ? '/cookies' : ''
          }
        ]
      ],
      ['GetBrowserProfilePath', { browser: 'firefox' }, 'getBrowserProfilePath', ['firefox']],
      [
        'ValidateBrowserProfilePath',
        { browser: 'chrome', profilePath: '/profile' },
        'validateBrowserProfilePath',
        ['chrome', '/profile']
      ]
    ]) {
      trace.length = 0
      const expected = await outcome(() => legacyCall(base, method, args))
      const expectedTrace = [...trace]
      trace.length = 0
      const delivered = await outcome(() =>
        rpc(BrowserCookiesRpcs, makeBrowserCookiesHandlers, services, (client) =>
          client[`BrowserCookies.${tag}`](payload)
        )
      )
      expect(delivered._tag, `${tag} returns a Completion`).toBe('Success')
      const reply = delivered.value
      compare(reply, expected, 'cookie', tag)
      expect(trace, tag).toEqual(expectedTrace)
    }
    const weakCases = [
      ...[
        {},
        { profile: '' },
        { browser: '' },
        { cookiesPath: '' },
        { browser: null, cookiesPath: null, profile: null },
        ...['browser', 'profile', 'cookiesPath'].flatMap((field) =>
          [null, undefined].map((value) => ({
            browser: '',
            profile: '',
            cookiesPath: '',
            [field]: value
          }))
        )
      ].map((input) => ['InspectCookieHealth', { input }, 'inspectCookieHealth', [input]]),
      ...[null, undefined, false, 0, Number.NaN].flatMap((browser) => [
        ['GetBrowserProfilePath', { browser }, 'getBrowserProfilePath', [browser]],
        [
          'ValidateBrowserProfilePath',
          { browser, profilePath: '' },
          'validateBrowserProfilePath',
          [browser, '']
        ]
      ])
    ]
    for (const [tag, payload, method, args] of weakCases) {
      trace.length = 0
      const expected = await outcome(() => legacyCall(base, method, args))
      const expectedTrace = [...trace]
      trace.length = 0
      const actual = await outcome(() =>
        Effect.runPromise(
          Effect.flatMap(
            require('../src/main/lib/BrowserCookies.service.ts').BrowserCookies,
            (service) => service[method](...args)
          ).pipe(Effect.provide(services))
        )
      )
      expect(actual, `${tag} native weak input`).toEqual(expected)
      expect(trace, `${tag} native weak input`).toEqual(expectedTrace)
      await refusesPayload(
        BrowserCookiesRpcs,
        makeBrowserCookiesHandlers,
        services,
        `BrowserCookies.${tag}`,
        payload,
        trace
      )
    }
    for (const [tag, payload] of [
      ['GetBrowserProfilePath', {}],
      ['ValidateBrowserProfilePath', { profilePath: '' }],
      ['InspectCookieHealth', {}]
    ]) {
      await refusesPayload(
        BrowserCookiesRpcs,
        makeBrowserCookiesHandlers,
        services,
        `BrowserCookies.${tag}`,
        payload,
        trace
      )
    }
  })
}

import * as Deferred from 'effect/Deferred'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as Stream from 'effect/Stream'
import { CaptureDelivery } from '../src/main/ipc/CapabilityDelivery.service.ts'
import { makeShareCaptureHandlers } from '../src/main/ipc/ShareCaptureRpc.layer.ts'
import { ShareCaptureRpcs } from '../src/shared/ShareCapture.rpc.ts'

it('capture RPC owns both live streams and rejects every invalid Ready before its application prefix', async () => {
  const trace = []
  const received = []
  const listeners = {}
  const sender = { id: 17 }
  const message = { requestId: 0, width: 1, height: 1 }
  let prefixes = 0
  const streams = makeDownloadsStreams({
    server,
    epoch: 'epoch',
    coalesce: () => {
      throw new Error('unexpected coalescer')
    }
  })
  await rpc(
    ShareCaptureRpcs,
    makeShareCaptureHandlers(streams),
    loadEntry('apps/desktop/src/main/ipc/legacy/CapabilityDelivery.entry.ts', {
      electron: { BrowserWindow: { getAllWindows: () => [{ webContents: sender }] } },
      '../../../shared/types/share-card': { ShareCaptureReadyMessage },
      '../../lib/app-icon-menu': { listenPlayerRpcCommands: () => () => {} },
      '../../lib/MediaFiles.driver': { carry },
      '../../lib/share-capture-window': {
        shareCaptureRpcDelivery: {
          card: (receive) => {
            trace.push(['card', '17/1'])
            listeners.card = (command) => receive(sender, command)
            return () => {
              trace.push(['off-card'])
              Reflect.deleteProperty(listeners, 'card')
            }
          },
          mermaid: (receive) => {
            trace.push(['mermaid', '17/1'])
            listeners.mermaid = (command) => receive(sender, command)
            return () => {
              trace.push(['off-mermaid'])
              Reflect.deleteProperty(listeners, 'mermaid')
            }
          },
          ready: (actualSender, message) => {
            prefixes++
            expect(actualSender).toBe(sender)
            trace.push(['ready', '17/1', message])
          }
        }
      },
      '../CapabilityDelivery.model': { CardCommand, MermaidCommand, PlayerCommand },
      '../CapabilityDelivery.service': { CaptureDelivery, PlayerDelivery }
    }).capabilityDeliveryLayer,
    (client) =>
      Effect.gen(function* () {
        const observed = yield* Deferred.make()
        const cardReady = yield* Deferred.make()
        const mermaidObservation = yield* Deferred.make()
        const mermaidReady = yield* Deferred.make()
        const cardFiber = yield* Effect.forkScoped(
          client['ShareCapture.Watch']().pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                received.push(event)
                if (event._tag === 'Observation') {
                  Deferred.doneUnsafe(observed, Exit.void)
                }
                if (event._tag === 'Registered') {
                  Deferred.doneUnsafe(cardReady, Exit.succeed(event.token))
                }
              })
            )
          )
        )
        const mermaidFiber = yield* Effect.forkScoped(
          client['ShareCapture.WatchMermaid']().pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                received.push(event)
                if (event._tag === 'Observation') {
                  Deferred.doneUnsafe(mermaidObservation, Exit.void)
                }
                if (event._tag === 'Registered') {
                  Deferred.doneUnsafe(mermaidReady, Exit.succeed(event.token))
                }
              })
            )
          )
        )
        const card = yield* Deferred.await(cardReady)
        const mermaid = yield* Deferred.await(mermaidReady)
        const invalid = [
          [],
          [card],
          [mermaid],
          [card, card],
          [mermaid, mermaid],
          [card, mermaid, card],
          [{ ...card, family: 'downloads' }, mermaid],
          [{ ...card, client: 'foreign' }, mermaid],
          [{ ...card, generation: 0 }, mermaid],
          [{ ...card, serial: 999 }, mermaid],
          [{ ...card, document: 'foreign' }, mermaid]
        ]
        for (const tokens of invalid) {
          const exit = yield* Effect.exit(client['ShareCapture.Ready']({ tokens, message }))
          expect(Exit.isFailure(exit)).toBe(true)
          expect(trace).toEqual([
            ['card', '17/1'],
            ['mermaid', '17/1']
          ])
        }
        const success = yield* client['ShareCapture.Ready']({ tokens: [mermaid, card], message })
        expect(success).toEqual({ exit: { _tag: 'Success', value: undefined }, cuts: [] })
        expect(trace[2]).toEqual(['ready', '17/1', message])
        const command = {
          requestId: 7,
          payload: { kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' }
        }
        listeners.card(command)
        yield* Deferred.await(observed)
        expect(received[2]).toEqual({
          _tag: 'Observation',
          token: card,
          epoch: 'epoch',
          sequence: 1,
          value: command
        })
        const mermaidCommand = {
          requestId: 8,
          payload: { source: 'graph LR; a-->b', format: 'png', theme: 'dark' }
        }
        listeners.mermaid(mermaidCommand)
        yield* Deferred.await(mermaidObservation)
        expect(received[3]).toEqual({
          _tag: 'Observation',
          token: mermaid,
          epoch: 'epoch',
          sequence: 1,
          value: mermaidCommand
        })
        yield* Fiber.interrupt(cardFiber)
        const closed = yield* Effect.exit(
          client['ShareCapture.Ready']({ tokens: [card, mermaid], message })
        )
        expect(Exit.isFailure(closed)).toBe(true)
        expect(prefixes).toBe(1)
        const replacementReady = yield* Deferred.make()
        const replacementFiber = yield* Effect.forkScoped(
          client['ShareCapture.Watch']().pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                if (event._tag === 'Registered') {
                  Deferred.doneUnsafe(replacementReady, Exit.succeed(event.token))
                }
              })
            )
          )
        )
        const replacement = yield* Deferred.await(replacementReady)
        const replaced = yield* Effect.exit(
          client['ShareCapture.Ready']({ tokens: [card, mermaid], message })
        )
        expect(Exit.isFailure(replaced)).toBe(true)
        expect(prefixes).toBe(1)
        const renewed = yield* client['ShareCapture.Ready']({
          tokens: [replacement, mermaid],
          message
        })
        expect(renewed.exit._tag).toBe('Success')
        expect(prefixes).toBe(2)
        yield* Fiber.interrupt(replacementFiber)
        yield* Fiber.interrupt(mermaidFiber)
      })
  )
  expect(listeners).toEqual({})
  expect(trace).toEqual([
    ['card', '17/1'],
    ['mermaid', '17/1'],
    ['ready', '17/1', message],
    ['off-card'],
    ['card', '17/1'],
    ['ready', '17/1', message],
    ['off-card'],
    ['off-mermaid']
  ])
})

for (const mode of ['empty', 'not-ready', 'window-gone']) {
  it(`capture delivery preserves the git-loaded hidden owner's failure trace: ${mode}`, async () => {
    const run = async (native) => {
      const trace = []
      const timers = []
      let ready
      let window
      let host
      class Window {
        constructor() {
          window = this
          trace.push('create')
          this.webContents = {
            setBackgroundThrottling: (value) => trace.push(['throttle', value]),
            isDestroyed: () => false,
            send: (channel, message) => {
              trace.push(['send', channel, message])
              queueMicrotask(() => {
                if (mode === 'window-gone') {
                  host.destroyShareCaptureWindow()
                } else {
                  answer({ requestId: message.requestId, width: 0, height: 0 })
                }
              })
            }
          }
        }
        isDestroyed() {
          return false
        }
        on() {}
        destroy() {
          trace.push('destroy')
        }
        loadURL(url) {
          trace.push(['load', url])
          queueMicrotask(() =>
            mode === 'not-ready' ? timers[0]() : answer({ requestId: 0, width: 1, height: 1 })
          )
          return Promise.resolve()
        }
      }
      const answer = (message) => {
        trace.push(['ready', message])
        if (native) {
          host.rpcDelivery.ready(window.webContents, message)
        } else {
          ready({ sender: window.webContents }, message)
        }
      }
      const deps = {
        BrowserWindow: Window,
        clipboard: { writeImage() {} },
        nativeImage: {},
        ipcMain: {
          on: (_channel, callback) => {
            trace.push('listen-ready')
            ready = callback
          }
        }
      }
      const mocks = {
        '@shared/constants': { APP_PROTOCOL_SCHEME: 'vidbee://' },
        '@shared/types/mermaid-export': require('../src/shared/types/mermaid-export.ts'),
        '../../compatibility/shared/types/share-card': require('../src/shared/types/share-card.ts'),
        electron: deps,
        '../../renderer/src/transport/DocumentDelivery.errors': {},
        '../legacy/foundation-windows': { registerFoundationWindow() {} },
        '../utils/logger': {
          scopedLoggers: { window: { warn: (value) => trace.push(['warn', value]) } }
        },
        './share-image-split': {}
      }
      const globals = {
        queueMicrotask,
        setTimeout: (callback, ms) => {
          trace.push(['timer', ms])
          timers.push(callback)
          return callback
        },
        clearTimeout: () => trace.push('clear-timer')
      }
      const exported = native
        ? loadEntry('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
        : loadBase('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
      host = exported.createShareCaptureHost(deps)
      const result = await outcome(() =>
        host.captureShareCardPng({ kind: 'prompt', markdown: 'a', promptTitle: 'b', tagline: 'c' })
      )
      expect(result._tag).toBe('Failure')
      return { trace, message: result.error.message }
    }
    const expected = await run(false)
    const actual = await run(true)
    expect(actual).toEqual(expected)
  })
}

it('Player Watch delivers ordered commands without replay and releases its source', async () => {
  let publish
  let released = 0
  const streams = makeDownloadsStreams({
    server,
    epoch: 'epoch',
    coalesce: () => {
      throw new Error('unexpected downloads')
    }
  })
  const values = await rpc(
    PlayerRpcs,
    makePlayerHandlers(streams),
    Layer.mergeAll(
      Layer.succeed(PlayerDelivery, {
        listen: (document, receive) => {
          expect(document).toBe('17/1')
          publish = receive
          return () => {
            released++
          }
        }
      }),
      Layer.succeed(require('../src/main/lib/Player.service.ts').Player, {})
    ),
    (client) =>
      Effect.gen(function* () {
        const registration = yield* Deferred.make()
        const observed = []
        const fiber = yield* Effect.forkScoped(
          client['Player.WatchIconMenu']().pipe(
            Stream.take(4),
            Stream.runForEach((value) =>
              Effect.sync(() => {
                observed.push(value)
                if (value._tag === 'Registered') {
                  Deferred.doneUnsafe(registration, Exit.succeed(value.token))
                }
              })
            )
          )
        )
        const token = yield* Deferred.await(registration)
        expect(observed).toEqual([{ _tag: 'Registered', token, epoch: 'epoch' }])
        for (const command of ['next', 'previous', 'toggle']) {
          publish(command)
        }
        yield* Fiber.join(fiber)
        expect(observed).toEqual([
          { _tag: 'Registered', token, epoch: 'epoch' },
          ...['next', 'previous', 'toggle'].map((value, index) => ({
            _tag: 'Observation',
            token,
            epoch: 'epoch',
            sequence: index + 1,
            value
          }))
        ])
        return observed
      })
  )
  expect(values).toHaveLength(4)
  expect(released).toBe(1)
})

it('real HistorySupplier matches all eight git-loaded History procedures with nonzero data', async () => {
  const { History } = require('../src/main/lib/History.service.ts')
  const { makeHistory } = require('../src/main/lib/History.layer.ts')
  const { projectHistory } = require('../src/main/lib/DownloadProjection.program.ts')
  const { deleteLegacyHistoryRows } = require('../src/main/lib/HistorySql.program.ts')
  const { DownloadHistoryItem } = require('../src/shared/Downloads.model.ts')
  const { historyRpcLayer } = require('../src/main/ipc/HistoryRpc.layer.ts')
  const { HistoryRpcs } = require('../src/shared/History.rpc.ts')
  const trace = []
  const rows = ['completed', 'failed', 'cancelled'].map((status, index) => ({
    id: `item-${index}`,
    kind: 'video',
    parentId: null,
    input: { kind: 'video', url: `https://example.test/${index}`, playlistId: 'list' },
    priority: 0,
    groupKey: 'group',
    status,
    prevStatus: null,
    statusReason: null,
    enteredStatusAt: index + 1,
    attempt: 1,
    maxAttempts: 5,
    nextRetryAt: null,
    progress: require('@vidbee/task-queue/types').EMPTY_PROGRESS,
    output: null,
    lastError: null,
    pid: null,
    pidStartedAt: null,
    createdAt: index + 1,
    updatedAt: 2
  }))
  const queue = {
    list: (query) => {
      trace.push(['list', query])
      return { tasks: rows, nextCursor: null }
    },
    get: (id) => {
      trace.push(['get', id])
      return rows.find((row) => row.id === id)
    },
    getTaskLog: async (id) => {
      trace.push(['log', id])
      return 'saved log'
    },
    removeFromHistory: async (id) => {
      trace.push(['remove', id])
    }
  }
  const table = () => {
    trace.push(['table'])
    return undefined
  }
  const warn = (...args) => {
    trace.push(['warn', ...args])
  }
  const cleanup = (id) => trace.push(['cleanup', id])
  const baseOwner = loadBase('apps/desktop/src/main/lib/history-manager.ts', {
    './task-queue-host': { getDesktopTaskQueue: () => queue },
    './database': {
      getDatabaseConnection: () => ({ sqlite: { prepare: () => ({ get: table }) } })
    },
    './transcript-host': { deleteTranscriptsForDownload: cleanup },
    './social-media-file': { resolveLegacySocialMediaFile: () => null },
    '../utils/logger': { scopedLoggers: { engine: { warn } } }
  })
  const base = new (loadBase('apps/desktop/src/main/ipc/services/history-service.ts', {
    '../../lib/history-manager': baseOwner
  }).HistoryService)()
  const historySpans = []
  const tracer = Tracer.make({
    span(options) {
      historySpans.push(options.name)
      return new Tracer.NativeSpan(options)
    }
  })
  const ownerEntry = loadEntry(
    'apps/desktop/src/main/lib/legacy/HistoryManager.entry.ts',
    {
      'effect/ManagedRuntime': {
        ...require('effect/ManagedRuntime'),
        make: (layer) => {
          const runtime = require('effect/ManagedRuntime').make(
            Layer.merge(layer, Layer.succeed(Tracer.Tracer, tracer))
          )
          runtime.runSync(Effect.withSpan(Effect.void, 'history positive control'))
          expect(historySpans).toEqual(['history positive control'])
          historySpans.length = 0
          return runtime
        }
      },
      '@vidbee/db/legacy': {
        runtimeForHandle: () => ({
          runSync: () => ({
            unsafe: () =>
              Effect.sync(() => {
                table()
                return []
              })
          })
        })
      },
      '../../../shared/Downloads.model': { DownloadHistoryItem },
      '../../utils/logger': { scopedLoggers: { engine: { warn } } },
      '../DownloadProjection.program': { projectHistory },
      '../database': { getDatabaseConnection: () => ({ sqlite: {} }) },
      '../History.layer': { makeHistory },
      '../HistorySql.program': { deleteLegacyHistoryRows },
      '../MediaFiles.driver': require('../src/main/lib/MediaFiles.driver.ts'),
      '../social-media-file': { resolveLegacySocialMediaFile: () => null },
      '../task-queue-host': { getDesktopTaskQueue: () => queue },
      '../transcript-host': { deleteTranscriptsForDownload: cleanup }
    },
    { queueMicrotask }
  )
  const supplied = loadEntry('apps/desktop/src/main/ipc/legacy/HistorySupplier.entry.ts', {
    '../../../shared/Downloads.model': { DownloadHistoryItem },
    '../../lib/History.service': { History },
    '../../lib/legacy/HistoryManager.entry': ownerEntry
  }).historySupplierLayer
  const item = base.getHistory({})[0]
  for (const [tag, payload, method, args] of [
    [
      'GetHistory',
      { token: { document: 'd', client: 'c', generation: 1, family: 'downloads', serial: 1 } },
      'getHistory',
      []
    ],
    ['GetHistoryById', { id: 'item-0' }, 'getHistoryById', ['item-0']],
    ['AddHistoryItem', { item }, 'addHistoryItem', [item]],
    ['GetHistoryCount', undefined, 'getHistoryCount', []],
    ['RemoveHistoryItem', { id: 'item-0' }, 'removeHistoryItem', ['item-0']],
    [
      'RemoveHistoryItems',
      { ids: ['item-0', 'item-1'] },
      'removeHistoryItems',
      [['item-0', 'item-1']]
    ],
    ['RemoveHistoryByPlaylistId', { playlistId: 'list' }, 'removeHistoryByPlaylistId', ['list']],
    ['ClearHistory', undefined, 'clearHistory', []]
  ]) {
    trace.length = 0
    const expected = await outcome(() => legacyCall(base, method, args))
    const expectedTrace = [...trace]
    trace.length = 0
    const legacyActual = await outcome(() => ownerEntry.historyManager[method](...args))
    expect(legacyActual).toEqual(expected)
    expect(trace).toEqual(expectedTrace)
    expect(historySpans).toEqual([])
    trace.length = 0
    const reply = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const operations = yield* makeOperations({ reserve: () => true, release() {} })
          const handlers = historyRpcLayer({
            operations,
            originAccount: 'a',
            subscriptions: {
              requireFamily: () => Effect.void,
              bindOptional: () => Effect.succeed({ capture: Effect.succeed([]) })
            }
          }).pipe(Layer.provide(supplied))
          const client = yield* RpcTest.makeClient(HistoryRpcs).pipe(Effect.provide(handlers))
          const reply = yield* client[`History.${tag}`](payload)
          yield* operations.drain
          return reply
        })
      )
    )
    compare(reply, expected, 'persistence', tag)
    expect(trace, tag).toEqual(expectedTrace)
    if (tag === 'GetHistoryCount') {
      expect(reply.exit.value.total).toBe(3)
    }
  }
})

const instrumentMenu = (baseline, mocks) => {
  const file = 'apps/desktop/src/main/lib/app-icon-menu.ts'
  const source = (
    baseline
      ? execFileSync('git', ['show', `f28d553c:${file}`], { encoding: 'utf8' })
      : readFileSync(file, 'utf8')
  ).replace('const sendIconMenuCommand =', 'export const sendIconMenuCommand =')
  const module = { exports: {} }
  vm.runInNewContext(transformSync(source, { loader: 'ts', format: 'cjs' }).code, {
    module,
    exports: module.exports,
    require: (id) => (Object.hasOwn(mocks, id) ? mocks[id] : require(id))
  })
  return module.exports
}
it('review: menu observer ordering, reentry and throwing observer preserve legacy return', () => {
  const trace = []
  const diagnostics = []
  const original = new Error('observer failure')
  const win = {
    isDestroyed: () => false,
    webContents: { id: 17, send: (...a) => trace.push(['send', ...a]) }
  }
  const mocks = {
    '@shared/app-icon-menu': {
      APP_ICON_MENU_COMMAND_CHANNEL: 'command',
      EMPTY_APP_ICON_MENU_STATE: {}
    },
    '@vidbee/i18n': {},
    '@vidbee/i18n/languages': {},
    electron: { app: { isReady: () => false }, BrowserWindow: { getAllWindows: () => [win] } },
    '../legacy/foundation-events': {},
    '../settings.compatibility': {},
    '../utils/dock': {},
    '../utils/logger': {
      scopedLoggers: {
        player: {
          warn: (...args) => {
            diagnostics.push(args)
          }
        }
      }
    },
    './share-capture-window': { isAppWindow: () => true }
  }
  const base = instrumentMenu(true, mocks),
    port = instrumentMenu(false, mocks)
  base.sendIconMenuCommand('next')
  const expected = [...trace]
  trace.length = 0
  port.sendIconMenuCommand('next')
  expect(trace).toEqual(expected)
  trace.length = 0
  const release = port.listenPlayerRpcCommands((id, command) => {
    trace.push(['observer', id, command])
    if (command === 'next') {
      port.sendIconMenuCommand('previous')
    }
  })
  port.sendIconMenuCommand('next')
  expect(trace).toEqual([
    ['send', 'command', 'next'],
    ['observer', 17, 'next'],
    ['send', 'command', 'previous'],
    ['observer', 17, 'previous']
  ])
  release()
  port.listenPlayerRpcCommands(() => {
    throw original
  })
  const remaining = []
  port.listenPlayerRpcCommands((id, command) => {
    remaining.push([id, command])
  })
  expect(() => port.sendIconMenuCommand('next')).not.toThrow()
  expect(remaining).toEqual([[17, 'next']])
  expect(diagnostics).toEqual([['Player command observer failed:', original]])
})

const mermaidRun = async (baseline, observer, dual = false) => {
  const trace = []
  let ready, window, host
  const diagram = { data: new Uint8Array([1]), width: 1, height: 1 }
  const duplicate = { data: new Uint8Array([2]), width: 2, height: 2 }
  const answer = (message) => {
    if (!baseline && dual) {
      ready({ sender: window.webContents }, message)
      host.rpcDelivery.ready(window.webContents, { ...message, diagram: duplicate })
      ready({ sender: window.webContents }, { ...message, diagram: duplicate })
    } else {
      ready({ sender: window.webContents }, message)
    }
  }
  class Window {
    constructor() {
      window = this
      trace.push('create')
      this.webContents = {
        setBackgroundThrottling() {},
        isDestroyed: () => false,
        send: (channel, message) => {
          trace.push(['send', channel, message])
          queueMicrotask(() =>
            answer({ requestId: message.requestId, width: 1, height: 1, diagram })
          )
        }
      }
    }
    isDestroyed() {
      return false
    }
    on() {}
    destroy() {
      trace.push('destroy')
    }
    loadURL() {
      queueMicrotask(() => answer({ requestId: 0, width: 1, height: 1 }))
      return Promise.resolve()
    }
  }
  const deps = {
    BrowserWindow: Window,
    clipboard: { writeImage() {} },
    nativeImage: {},
    ipcMain: {
      on(_c, fn) {
        ready = fn
      }
    }
  }
  const mocks = {
    '@shared/constants': { APP_PROTOCOL_SCHEME: 'vidbee://' },
    '@shared/types/mermaid-export': require('../src/shared/types/mermaid-export.ts'),
    '../../compatibility/shared/types/share-card': require('../src/shared/types/share-card.ts'),
    electron: deps,
    '../../renderer/src/transport/DocumentDelivery.errors': {},
    '../legacy/foundation-windows': { registerFoundationWindow() {} },
    '../utils/logger': { scopedLoggers: { window: { warn() {} } } },
    './share-image-split': {}
  }
  const globals = { queueMicrotask, setTimeout: () => 0, clearTimeout() {} }
  host = (
    baseline
      ? loadBase('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
      : loadEntry('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
  ).createShareCaptureHost(deps)
  if (observer) {
    host.rpcDelivery.mermaid((_sender, _message) => {
      if (observer === 'throw') {
        throw new Error('observer failure')
      }
    })
  }
  const result = await outcome(() =>
    host.exportMermaidDiagram(
      { source: 'graph LR; a-->b', format: 'svg', theme: 'dark' },
      new AbortController().signal
    )
  )
  return { trace, result, diagram }
}

for (const observer of [false, 'throw']) {
  it(`Mermaid successful owner completion survives observer=${observer}`, async () => {
    const base = await mermaidRun(true, false)
    const port = await mermaidRun(false, observer, true)
    expect(port.trace).toEqual(base.trace)
    expect(port.result).toEqual(base.result)
    expect(port.result.value).toBe(port.diagram)
  })
}
it('real menu owner routes CapabilityDelivery to exactly the intended recipient', async () => {
  let current = 17
  const windows = [17, 42].map((id) => ({
    isDestroyed: () => false,
    webContents: { id, send() {} }
  }))
  const mocks = {
    '@shared/app-icon-menu': {
      APP_ICON_MENU_COMMAND_CHANNEL: 'command',
      EMPTY_APP_ICON_MENU_STATE: {}
    },
    '@vidbee/i18n': {},
    '@vidbee/i18n/languages': {},
    electron: { app: { isReady: () => false }, BrowserWindow: { getAllWindows: () => windows } },
    '../legacy/foundation-events': {},
    '../settings.compatibility': {},
    '../utils/dock': {},
    '../utils/logger': { scopedLoggers: { player: { warn() {} } } },
    './share-capture-window': { isAppWindow: (window) => window.webContents.id === current }
  }
  const menu = instrumentMenu(false, mocks)
  const delivery = loadEntry('apps/desktop/src/main/ipc/legacy/CapabilityDelivery.entry.ts', {
    electron: { BrowserWindow: { getAllWindows: () => windows } },
    '../../../shared/types/share-card': { ShareCaptureReadyMessage },
    '../../lib/app-icon-menu': menu,
    '../../lib/MediaFiles.driver': { carry },
    '../../lib/share-capture-window': { shareCaptureRpcDelivery: {} },
    '../CapabilityDelivery.model': { CardCommand, MermaidCommand, PlayerCommand },
    '../CapabilityDelivery.service': { CaptureDelivery, PlayerDelivery }
  }).capabilityDeliveryLayer
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const owner = yield* PlayerDelivery
        const received = []
        const offA = owner.listen('17/1', (value) => received.push([17, value]))
        const offB = owner.listen('42/1', (value) => received.push([42, value]))
        menu.sendIconMenuCommand('next')
        current = 42
        menu.sendIconMenuCommand('previous')
        offA()
        offB()
        menu.sendIconMenuCommand('toggle')
        expect(received).toEqual([
          [17, 'next'],
          [42, 'previous']
        ])
      }).pipe(Effect.provide(delivery))
    )
  )
})

for (const [tag, method, fields] of [
  ['SaveTextFile', 'saveTextFile', { content: 'hi', defaultFileName: 'hi.txt' }],
  ['SaveMarkdownPdf', 'saveMarkdownPdf', { markdown: 'hi', defaultFileName: 'hi.pdf' }],
  ['SaveSplitShareImage', 'saveSplitShareImage', { payload: {}, defaultFileName: 'hi.png' }]
]) {
  it(`${tag} forwards decoded options by identity without reading getters or dropping undefined keys`, async () => {
    let suppliedOptions
    let reads = 0
    const options = {
      ...fields,
      threadId: undefined,
      get thinkingLabel() {
        reads++
        return 'thinking'
      }
    }
    const services = Layer.succeed(require('../src/main/lib/Files.service.ts').Files, {
      [method]: (input) => {
        suppliedOptions = input
        return Effect.succeed(null)
      }
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const operations = yield* makeOperations({ reserve: () => true, release() {} })
          const handler = yield* FilesRpcs.accessHandler(`Files.${tag}`).pipe(
            Effect.provide(
              makeFilesHandlers.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    services,
                    Layer.succeed(ElectronRpcServer, server),
                    Layer.succeed(ApplicationOperations, operations)
                  )
                )
              )
            )
          )
          yield* handler({ options }, { headers: {} })
          yield* operations.drain
        })
      )
    )
    expect(suppliedOptions).toBe(options)
    expect(reads).toBe(0)
    expect(Object.hasOwn(suppliedOptions, 'threadId')).toBe(true)
  })
}

// A throwing legacy send orphans the readiness Promise in base as well; that path is unchanged and not driven here.
for (const mode of ['success', 'throw', 'release', 'reentry', 'teardown', 'opening-failure']) {
  for (const kind of ['card', 'mermaid']) {
    it(`capture ${kind} owner differential with observer ${mode}`, async () => {
      const original = Object.assign(new Error('send failed'), { code: 'CAPTURE_FIXTURE' })
      const run = async (native) => {
        const trace = []
        const diagnostics = []
        let ready, window, host, release
        let reentered = false
        let extra
        let size = { width: 2, height: 1 }
        let marker = 1
        const png = Buffer.from([137, 80, 78, 71])
        const image = {
          isEmpty: () => false,
          getSize: () => size,
          toBitmap: () => {
            const bytes = Buffer.alloc(size.width * size.height * 4)
            bytes.writeUIntLE(marker, (size.width - 1) * 4, 3)
            return bytes
          },
          crop: () => ({ isEmpty: () => false, toPNG: () => png }),
          toPNG: () => png
        }
        const answer = (message) => ready({ sender: window.webContents }, message)
        class Window {
          constructor() {
            window = this
            trace.push('create')
            this.webContents = {
              setBackgroundThrottling() {},
              isDestroyed: () => false,
              send: (channel, message) => {
                trace.push(['send', channel, message])
                if (mode === 'teardown') {
                  host.destroyShareCaptureWindow()
                  return
                }
                queueMicrotask(() =>
                  answer({
                    requestId: message.requestId,
                    width: 1,
                    height: 1,
                    diagram: { data: new Uint8Array([1]), width: 1, height: 1 }
                  })
                )
              },
              executeJavaScript: async (script) => {
                trace.push(['execute', script])
                const match = script.match(/background:#([a-f0-9]{6})/)
                if (match) {
                  marker = Number.parseInt(match[1], 16)
                }
                return script === 'window.devicePixelRatio' ? 1 : undefined
              },
              on: (_tag, listener) => queueMicrotask(() => listener({}, {}, image)),
              removeListener() {},
              invalidate() {}
            }
          }
          loadURL() {
            if (mode === 'opening-failure') {
              return Promise.reject(original)
            }
            queueMicrotask(() => answer({ requestId: 0, width: 1, height: 1 }))
            return Promise.resolve()
          }
          setContentSize(width, height) {
            size = { width, height }
            trace.push(['size', width, height])
          }
          isDestroyed() {
            return false
          }
          on() {}
          destroy() {
            trace.push('destroy')
          }
        }
        const deps = {
          BrowserWindow: Window,
          clipboard: {},
          nativeImage: {},
          ipcMain: {
            on: (_channel, receive) => {
              ready = receive
            }
          }
        }
        const mocks = {
          '@shared/constants': { APP_PROTOCOL_SCHEME: 'vidbee://' },
          '@shared/types/mermaid-export': require('../src/shared/types/mermaid-export.ts'),
          '../../compatibility/shared/types/share-card': require('../src/shared/types/share-card.ts'),
          electron: deps,
          '../../renderer/src/transport/DocumentDelivery.errors': {},
          '../legacy/foundation-windows': { registerFoundationWindow() {} },
          '../utils/logger': {
            scopedLoggers: { window: { warn: (...args) => diagnostics.push(args) } }
          },
          './share-image-split': {}
        }
        const globals = { queueMicrotask, setTimeout: () => 0, clearTimeout() {} }
        host = (
          native
            ? loadEntry('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
            : loadBase('apps/desktop/src/main/lib/share-capture-window.ts', mocks, globals)
        ).createShareCaptureHost(deps)
        const capture = () =>
          kind === 'card'
            ? host.captureShareCardPng({
                kind: 'prompt',
                markdown: 'a',
                promptTitle: 'b',
                tagline: 'c'
              })
            : host.exportMermaidDiagram(
                { source: 'graph LR; a-->b', format: 'svg', theme: 'dark' },
                new AbortController().signal
              )
        let delivered = 0
        if (native) {
          release = host.rpcDelivery[kind](() => {
            if (mode === 'throw') {
              throw original
            }
            if (mode === 'release') {
              release()
            }
            if (mode === 'reentry' && !reentered) {
              reentered = true
              extra = capture()
            }
          })
          host.rpcDelivery[kind](() => {
            delivered++
          })
        }
        const result = await outcome(capture)
        if (mode === 'reentry') {
          if (native) {
            await extra
          } else {
            await capture()
          }
        }
        if (native) {
          expect(delivered).toBe(mode === 'opening-failure' ? 0 : mode === 'reentry' ? 2 : 1)
        }
        if (native && mode === 'throw') {
          expect(diagnostics).toEqual([
            [
              kind === 'card'
                ? 'Card command observer failed:'
                : 'Mermaid command observer failed:',
              original
            ]
          ])
        }
        host.destroyShareCaptureWindow()
        if (mode === 'opening-failure') {
          expect(result._tag).toBe('Failure')
          expect(result.error).toBe(original)
        }
        return { trace, result }
      }
      const actual = await run(true)
      const expected = await run(false)
      expect(actual.trace).toEqual(expected.trace)
      expect(actual.result._tag).toBe(expected.result._tag)
      if (expected.result._tag === 'Failure') {
        compareCaptureFailure(actual.result.error, expected.result.error)
      } else {
        expect(actual.result.value).toEqual(expected.result.value)
      }
    })
  }
}

it('installed decorator wrapper preserves Error and scalar failures and its async catch turn', async () => {
  for (const original of [undefined, new Error('wrapper failure'), 'scalar failure']) {
    const { decorators, registered } = installedDecorators()
    const logs = []
    const trace = []
    const saved = console.error
    console.error = (...args) => {
      logs.push(args)
    }
    try {
      const owner = new decorators.IpcService()
      owner.constructor.groupName = 'probe'
      owner.registerMethod('run', () => {
        trace.push('handler')
        return original === undefined ? Promise.resolve('ok') : Promise.reject(original)
      })
      const promise = outcome(() => registered.get('probe.run')({ sender: {} }, 'input'))
      trace.push('returned')
      const result = await promise
      expect(trace).toEqual(['handler', 'returned'])
      if (original === undefined) {
        expect(result).toEqual({ _tag: 'Success', value: 'ok' })
        expect(logs).toEqual([])
      } else {
        expect(result.error).toBe(original)
        expect(logs).toEqual([['Error in IPC method probe.run:', original]])
      }
    } finally {
      console.error = saved
    }
  }
})

it('Player synchronous host primitives retain Error and scalar originals in MainFailure', async () => {
  const Cause = require('effect/Cause')
  const { Player } = require('../src/main/lib/Player.service.ts')
  const state = { canNext: true, canPrevious: false, canToggle: true, playing: false }
  for (const primitive of [
    'exists',
    'nativeAudio',
    'cacheDir',
    'getPath',
    'logInfo',
    'syncIconMenu',
    'advance',
    'current'
  ]) {
    for (const original of [new Error(`${primitive} failed`), `${primitive} scalar`]) {
      const host = {
        exists: () => true,
        nativeAudio: () => false,
        cacheDir: () => '/cache',
        initialize: async () => {},
        getPath: () => '/ffmpeg',
        ffmpegPath: async () => '/ffmpeg',
        prepare: async () => ({ mode: 'original', playablePath: '/clip.mp4' }),
        logInfo() {},
        logWarn() {},
        syncIconMenu() {},
        generation: { advance: () => 1, current: () => 1 }
      }
      if (primitive === 'advance' || primitive === 'current') {
        host.generation[primitive] = () => {
          throw original
        }
      } else {
        host[primitive] = () => {
          throw original
        }
      }
      const exit = await Effect.runPromise(
        Effect.exit(
          Effect.flatMap(Player, (service) =>
            primitive === 'syncIconMenu'
              ? service.syncIconMenu(state)
              : service.attach({ filePath: '/clip.mp4' })
          ).pipe(Effect.provide(playerLayer(host)))
        )
      )
      expect(exit._tag).toBe('Failure')
      expect(Cause.squash(exit.cause).original).toBe(original)
      const reply = await rpc(
        PlayerRpcs,
        makePlayerHandlers(makeDownloadsStreams({ server, epoch: 'e', coalesce() {} })),
        Layer.mergeAll(
          playerLayer(host),
          Layer.succeed(PlayerDelivery, { listen: () => () => {} })
        ),
        (client) =>
          primitive === 'syncIconMenu'
            ? client['Player.SyncIconMenu']({ state })
            : client['Player.Attach']({ input: { filePath: '/clip.mp4' } })
      )
      expect(reply.exit._tag).toBe('Failure')
      expect(reply.exit.error.message).toBe(original instanceof Error ? original.message : original)
      expect(reply.cuts).toEqual([])
    }
  }
})

for (const group of ['Files', 'Thumbnail', 'Player', 'BrowserCookies', 'History', 'ShareCapture']) {
  it(`${group} accepted work survives request departure with an observed Promise boundary`, async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const entered = yield* Deferred.make()
          const release = yield* Deferred.make()
          const finished = yield* Deferred.make()
          const trace = []
          const work = Effect.gen(function* () {
            trace.push('accepted')
            yield* Deferred.succeed(entered, undefined)
            yield* Deferred.await(release)
            yield* tryHost('turn', async () => {
              trace.push('promise')
              await Promise.resolve()
              trace.push('continued')
            })
            yield* Deferred.succeed(finished, undefined)
          })
          const operations = yield* makeOperations({ reserve: () => true, release() {} })
          let rpcs, handlers, services, tag, payload
          if (group === 'Files') {
            rpcs = FilesRpcs
            handlers = makeFilesHandlers
            tag = 'Files.FileExists'
            payload = { filePath: '/file' }
            services = Layer.succeed(require('../src/main/lib/Files.service.ts').Files, {
              fileExists: () => Effect.as(work, true)
            })
          } else if (group === 'Thumbnail') {
            rpcs = ThumbnailRpcs
            handlers = makeThumbnailHandlers
            tag = 'Thumbnail.GetThumbnailPath'
            payload = { url: 'https://example.test' }
            services = Layer.succeed(require('../src/main/lib/Thumbnail.service.ts').Thumbnail, {
              getThumbnailPath: () => Effect.as(work, null)
            })
          } else if (group === 'Player') {
            rpcs = PlayerRpcs
            handlers = makePlayerHandlers(
              makeDownloadsStreams({ server, epoch: 'e', coalesce() {} })
            )
            tag = 'Player.Detach'
            services = Layer.mergeAll(
              Layer.succeed(require('../src/main/lib/Player.service.ts').Player, { detach: work }),
              Layer.succeed(PlayerDelivery, {})
            )
          } else if (group === 'BrowserCookies') {
            rpcs = BrowserCookiesRpcs
            handlers = makeBrowserCookiesHandlers
            tag = 'BrowserCookies.GetBrowserProfilePath'
            payload = { browser: 'firefox' }
            services = Layer.succeed(
              require('../src/main/lib/BrowserCookies.service.ts').BrowserCookies,
              { getBrowserProfilePath: () => Effect.as(work, '') }
            )
          } else if (group === 'History') {
            rpcs = require('../src/shared/History.rpc.ts').HistoryRpcs
            tag = 'History.RemoveHistoryItem'
            payload = { id: 'a' }
            handlers = require('../src/main/ipc/HistoryRpc.layer.ts').historyRpcLayer({
              operations,
              originAccount: 'a',
              subscriptions: { bindOptional: () => Effect.succeed({ capture: Effect.succeed([]) }) }
            })
            services = Layer.succeed(require('../src/main/lib/History.service.ts').History, {
              removeHistoryItem: () => Effect.as(work, true)
            })
          } else {
            rpcs = ShareCaptureRpcs
            tag = 'ShareCapture.Ready'
            payload = { tokens: [], message: { requestId: 0, width: 1, height: 1 } }
            handlers = makeShareCaptureHandlers({
              owner: () => Effect.succeed({ requireExactFamilies: () => Effect.void })
            })
            services = Layer.succeed(CaptureDelivery, { ready: () => work })
          }
          const client = yield* RpcTest.makeClient(rpcs).pipe(
            Effect.provide(
              handlers.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    services,
                    Layer.succeed(ElectronRpcServer, server),
                    Layer.succeed(ApplicationOperations, operations)
                  )
                )
              )
            )
          )
          const request = yield* Effect.forkScoped(client[tag](payload))
          yield* Deferred.await(entered)
          trace.push('departing')
          yield* Fiber.interrupt(request)
          trace.push('departed')
          expect(trace).toEqual(['accepted', 'departing', 'departed'])
          yield* Deferred.succeed(release, undefined)
          yield* Deferred.await(finished)
          yield* operations.drain
          expect(trace).toEqual(['accepted', 'departing', 'departed', 'promise', 'continued'])
        })
      )
    )
  })
}

for (const bothFail of [false, true]) {
  it(`Darwin settings supplier preserves target order and complete logger arguments (bothFail=${bothFail})`, async () => {
    const trace = []
    const denied = new Error('denied')
    const external = async (url) => {
      trace.push(['open', url])
      if (bothFail || trace.filter(([kind]) => kind === 'open').length === 1) {
        throw denied
      }
    }
    const logger = {
      error: (...args) => trace.push(['error', ...args]),
      warn: (...args) => trace.push(['warn', ...args])
    }
    const common = {
      electron: { shell: { openExternal: external } },
      'node:os': {},
      'node:child_process': { execFile() {}, execSync() {} },
      '../../portable': { isPortableMode: false },
      '../../utils/logger': { scopedLoggers: { system: logger } },
      '../../lib/markdown-export': {},
      '../../lib/markdown-pdf': {},
      '../../lib/share-capture-window': {},
      '../../lib/share-image-split': {}
    }
    const globals = { process: { ...process, platform: 'darwin' } }
    const base = new (loadBase(
      'apps/desktop/src/main/ipc/services/file-system-service.ts',
      common,
      globals
    ).FileSystemService)()
    const expected = await legacyCall(base, 'openMacFilesAndFoldersSettings', [])
    const expectedTrace = [...trace]
    trace.length = 0
    const supplied = loadEntry(
      'apps/desktop/src/main/ipc/legacy/FilesSupplier.entry.ts',
      {
        ...common,
        '../../../shared/types/share-card': require('../src/shared/types/share-card.ts'),
        '../../lib/Files.layer': { layer: filesLayer },
        '../../lib/MediaFiles.driver': require('../src/main/lib/MediaFiles.driver.ts')
      },
      globals
    ).filesSupplierLayer
    const actual = await Effect.runPromise(
      Effect.flatMap(
        require('../src/main/lib/Files.service.ts').Files,
        (service) => service.openMacFilesAndFoldersSettings
      ).pipe(Effect.provide(supplied))
    )
    expect(actual).toBe(expected)
    expect(actual).toBe(!bothFail)
    expect(trace).toEqual(expectedTrace)
    expect(trace.filter(([kind]) => kind === 'open')).toHaveLength(2)
    expect(trace.filter(([kind]) => kind === 'error')).toEqual(
      bothFail ? [['error', 'Failed to open Files & Folders settings']] : []
    )
  })
}

it('legacy Downloads channels execute without native RPC instrumentation', async () => {
  const spans = []
  const tracer = Tracer.make({
    span(options) {
      spans.push(options.name)
      return new Tracer.NativeSpan(options)
    }
  })
  const channels = new Map()
  const registrar = loadEntry('apps/desktop/src/main/legacy/registrar.ts', {
    electron: { ipcMain: { handle: (name, handler) => channels.set(name, handler) } }
  })
  const binder = loadEntry('apps/desktop/src/main/ipc/legacy/Downloads.entry.ts', {
    '../../legacy/registrar.js': registrar
  })
  const calls = []
  const engine = new Proxy(
    {},
    {
      get:
        (_target, name) =>
        (...args) => {
          calls.push([name, args])
          return name === 'getActiveDownloads' ? [] : true
        }
    }
  )
  const { decorators } = installedDecorators()
  const service = new (loadEntry('apps/desktop/src/main/ipc/services/download-service.ts', {
    'electron-ipc-decorator': decorators,
    '../../lib/download-facade': { downloadEngine: engine },
    '../legacy/Downloads.entry': binder
  }).DownloadService)()
  expect(service.constructor.groupName).toBe('download')
  expect(channels.size).toBe(34)
  await Effect.runPromise(
    Effect.promise(async () => {
      for (const [channel, handler] of channels) {
        await handler({ sender: {} }, 'fixture', {})
        expect(calls.at(-1)[0]).toBe(channel.slice('download.'.length))
      }
    }).pipe(Effect.provideService(Tracer.Tracer, tracer))
  )
  for (const name of downloadsRpcSpans) {
    expect(spans).not.toContain(name)
  }
  Effect.runSync(
    Effect.withSpan(Effect.void, 'legacy tracer control').pipe(
      Effect.provideService(Tracer.Tracer, tracer)
    )
  )
  expect(spans).toEqual(['legacy tracer control'])
})

const downloadsRpcSpans = [
  'DownloadsStreams.owner',
  'DownloadsStreams.bindOptional',
  'Downloads.complete',
  'Downloads.run',
  'Downloads.GetActiveDownloads'
]
