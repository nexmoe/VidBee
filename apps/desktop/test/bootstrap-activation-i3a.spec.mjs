import { AsyncLocalStorage } from 'node:async_hooks'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInThisContext } from 'node:vm'
import { expect, test } from '@effect/vitest'
import * as Db from '@vidbee/db/legacy'
import { releaseHandle } from '@vidbee/db/legacy'
import * as AdmissionLayer from '@vidbee/task-queue/SourceAdmission.layer'
import * as Queue from '@vidbee/task-queue-legacy'
import * as Transcription from '@vidbee/transcription-legacy'
import * as TranscriptAttachments from '@vidbee/transcription-legacy/attachments'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Tracer from 'effect/Tracer'
import { build, transformSync } from 'esbuild'
import { LibraryExport } from '../src/main/lib/LibraryExport.service.js'
import { subtitlePromise } from '../src/main/lib/SubtitleDownload.driver.js'

const nativeRequire = createRequire(import.meta.url)
const root = resolve('apps/desktop/src/main')
const scratch = resolve('.cache/i3a/bootstrap')
mkdirSync(scratch, { recursive: true })
let serial = 0

// Load the immutable trees once per revision. Candidate reads, provider hooks,
// bundles and module instances still belong to each graph.
const frozenTrees = new Map()

// Owner-approved additions (PLAN.md amendments 2026-12-05): the profile-mapping job
// queue registers two download channels right after cancelInstagramProfileMapping.
// The git-base receipts stay immutable; pin the additions into them at that place.
const mappingQueueAnchor = 'download.cancelInstagramProfileMapping'
const mappingQueueChannels = ['download.listMappingJobs', 'download.cancelMappingJob']
const mappingQueueTags = ['Downloads.ListMappingJobs', 'Downloads.CancelMappingJob']
const withMappingQueueChannels = (value) => {
  if (Array.isArray(value)) {
    const result = []
    let run = []
    const flush = () => {
      for (const channel of mappingQueueChannels) {
        result.push(
          ...run.map((entry) => entry.map((part) => (part === mappingQueueAnchor ? channel : part)))
        )
      }
      run = []
    }
    for (const entry of value) {
      const anchored = Array.isArray(entry) && entry[1] === mappingQueueAnchor
      if (!anchored && run.length > 0) {
        flush()
      }
      result.push(anchored ? entry : withMappingQueueChannels(entry))
      if (anchored) {
        run.push(entry)
      }
      if (entry === mappingQueueAnchor) {
        result.push(...mappingQueueChannels)
      }
    }
    if (run.length > 0) {
      flush()
    }
    return result
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, withMappingQueueChannels(entry)])
    )
  }
  return value
}

const frozenTree = (revision) => {
  const cached = frozenTrees.get(revision)
  if (cached !== undefined) {
    return cached
  }
  const listing = execFileSync(
    'git',
    ['ls-tree', '-r', '-z', revision, '--', 'apps/desktop/src', 'apps/cli-legacy/src', 'skills'],
    { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }
  )
  const files = listing
    .split('\0')
    .filter(Boolean)
    .flatMap((entry) => {
      const separator = entry.indexOf('\t')
      const [, type, oid] = entry.slice(0, separator).split(' ')
      return type === 'blob' ? [[entry.slice(separator + 1), oid]] : []
    })
  const oids = [...new Set(files.map(([, oid]) => oid))]
  const contents = execFileSync('git', ['cat-file', '--batch'], {
    input: `${oids.join('\n')}\n`,
    maxBuffer: 32 * 1024 * 1024
  })
  const blobs = new Map()
  let offset = 0
  for (const oid of oids) {
    const headerEnd = contents.indexOf(10, offset)
    const [actualOid, type, size] = contents.toString('ascii', offset, headerEnd).split(' ')
    const length = Number(size)
    const begin = headerEnd + 1
    const end = begin + length
    if (
      headerEnd < offset ||
      actualOid !== oid ||
      type !== 'blob' ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      contents[end] !== 10
    ) {
      throw new Error(`Invalid frozen Git blob for ${revision}:${oid}`)
    }
    blobs.set(oid, contents.toString('utf8', begin, end))
    offset = end + 1
  }
  if (offset !== contents.length) {
    throw new Error(`Unexpected frozen Git data for ${revision}`)
  }
  const tree = new Map(files.map(([file, oid]) => [file, blobs.get(oid)]))
  frozenTrees.set(revision, tree)
  return tree
}

const frozenBlob = (revision, file) =>
  frozenTree(revision).get(file) ??
  execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' })

const frozenSkillPaths = (revision) =>
  [...frozenTree(revision).keys()].filter((file) => /^skills\/[^/]+\/SKILL\.md$/.test(file))

// These services are outside step a. Keep the real History service/decorator and
// the complete installer/five-family graph; replace unrelated app capabilities.
const unrelated = {
  'ipc/services/account-service': ['AccountService', 'account'],
  'ipc/services/ai-service': ['AiService', 'ai'],
  'legacy/app-service': ['AppService', 'app'],
  'ipc/services/browser-cookies-service': ['BrowserCookiesService', 'browserCookies'],
  'ipc/services/file-system-service': ['FileSystemService', 'fs'],
  'ipc/services/mcp-service': ['McpService', 'mcp'],
  'ipc/services/player-service': ['PlayerService', 'player'],
  'legacy/settings-service': ['SettingsService', 'settings'],
  'ipc/services/subscription-service': ['SubscriptionService', 'subscription'],
  'ipc/services/thumbnail-service': ['ThumbnailService', 'thumbnail'],
  'ipc/services/transcript-service': ['TranscriptService', 'transcript'],
  'legacy/window-service': ['WindowService', 'window']
}

const graph = async (revision, bootstrap = true, configure = () => {}) => {
  const trace = []
  const channels = new Map()
  const sqlite = new Database(':memory:')
  let databaseReads = 0
  let routers = 0
  const routerInputs = []
  let legacyQueues = 0
  const raw = {}
  const databaseRuntimeReads = []
  const admissionStates = []
  const transcriptRows = new Map()
  const transcriptStore = {
    hasCurrent: (id) => transcriptRows.has(id),
    listForDownload: (id) => (transcriptRows.has(id) ? [transcriptRows.get(id)] : []),
    commit: (input) => {
      trace.push(['transcript-commit', input.downloadTaskId])
      const record = {
        ...input.result,
        createdAt: 1,
        updatedAt: 1,
        segments: input.result.segments.map((segment) => ({ words: [], ...segment }))
      }
      transcriptRows.set(input.downloadTaskId, record)
      return record
    }
  }
  const snapshot = (id) => ({
    downloadId: id,
    record: transcriptRows.get(id),
    sources: transcriptRows.has(id)
      ? [
          {
            key: 'captions',
            kind: 'captions',
            language: transcriptRows.get(id).language,
            selected: true,
            auto: true
          }
        ]
      : [],
    sourceFilePath: null
  })
  const agentEvents = new EventEmitter()
  const aiEvents = new EventEmitter()
  const threads = new Map()
  let settingsEffects
  const settingsValues = { maxConcurrentDownloads: 2, maxConcurrentTranscriptions: 2 }
  const settings = {
    get(key) {
      trace.push(['settings', key])
      return key === 'downloadPath' ? '/fixture/downloads' : (settingsValues[key] ?? 2)
    }
  }
  const logger = Object.fromEntries(
    ['info', 'warn', 'error', 'debug'].map((level) => [
      level,
      (...args) => trace.push([level, ...args])
    ])
  )
  const ipcMain = {
    handle(channel, listener) {
      trace.push(['handle', channel])
      channels.set(channel, listener)
    },
    removeHandler(channel) {
      trace.push(['remove', channel])
      channels.delete(channel)
    }
  }
  const profile = (name) =>
    class {
      constructor() {
        trace.push(['profile', name])
        raw[name] = this
      }
      stop() {
        return Promise.resolve()
      }
      nativeService() {
        return { stop: Effect.void }
      }
    }
  class EmptyExecutor {}
  const fs = {
    existsSync: () => false,
    statSync: () => ({ size: 1, isDirectory: () => false }),
    realpathSync: (file) => file,
    mkdirSync: () => {}
  }
  const providers = {
    extraEntries: [],
    extraModules: {},
    extraFiles: {},
    clock: Date,
    openMigrationDatabase: () => new Database(':memory:'),
    fs,
    admission: {
      ...AdmissionLayer,
      layerFromShared: (state) => {
        admissionStates.push(state)
        return AdmissionLayer.layerFromShared(state)
      }
    },
    db: {
      ...Db,
      runtimeForHandle: (handle) => {
        const runtime = Db.runtimeForHandle(handle)
        databaseRuntimeReads.push({ handle, runtime, sql: runtime.runSync(SqlClient.SqlClient) })
        return runtime
      }
    },
    electron: {
      ipcMain,
      BrowserWindow: { getAllWindows: () => [] },
      app: { getPath: (key) => `/fixture/${key}`, getVersion: () => 'fixture' },
      powerSaveBlocker: { start: () => 1, stop: () => true, isStarted: () => false }
    },
    settings: {
      settingsManager: settings,
      runSettings: (make) =>
        Effect.runSync(
          make(
            {
              setAll: (entries) =>
                Effect.sync(() => {
                  trace.push(['settings-set', entries])
                  Object.assign(settingsValues, Object.fromEntries(entries))
                }),
              getAll: Effect.sync(() => {
                trace.push(['settings-all'])
                return settingsValues
              })
            },
            { use: (body) => body() }
          )
        )
    },
    settingsEffects: {
      installSettingsEffects: (factory) => {
        settingsEffects = factory
      }
    },
    foundationEvents: {
      publishFoundationSettings: () => {},
      publishFoundationKernel: () => {}
    },
    autoLaunch: { applyAutoLaunchSetting: () => {} },
    dock: { applyDockVisibility: () => {} },
    icon: { refreshAppIconMenus: () => {} },
    logger: { ...logger, scopedLoggers: { engine: logger, ai: logger, download: logger } },
    database: {
      getDatabaseConnection: () => {
        databaseReads++
        trace.push(['database'])
        return { sqlite, path: '/fixture/unified.db' }
      }
    },
    databasePath: { getDatabaseFilePath: () => '/fixture/unified.db' },
    transcript: {
      stopAutoTranscription: () => trace.push(['auto-stop']),
      installRetainedTranscriptHost: () => () => {},
      getTranscriptStore: () => transcriptStore,
      getTranscriptSnapshot: snapshot,
      readTranscriptDetail: snapshot,
      broadcastTranscript: (value) => trace.push(['transcript-broadcast', value]),
      getModelManager: () => ({ modelsDir: '/fixture/models' }),
      resolveTranscriptionWorkerScript: () => '/fixture/worker',
      resolveTranscriptionBackend: () => 'local',
      deleteTranscriptsForDownload: (id) => trace.push(['delete-transcripts', id])
    },
    queue: {
      ...Queue,
      TaskQueueAPI: class extends Queue.TaskQueueAPI {
        constructor(options) {
          legacyQueues++
          super(options)
        }
      },
      ExecutorRouter: class {
        constructor(input) {
          routerInputs.push(input)
          routers++
        }
        run() {
          throw new Error('No task dispatch in bootstrap fixture')
        }
      }
    },
    transcription: {
      ...Transcription,
      TranscriptionExecutor: EmptyExecutor,
      mergeLegacyTaskQueueDb: () => ({ merged: false, tasksCopied: 0 }),
      resolveBundledNodePath: () => '/fixture/node',
      nodeBinaryName: () => 'node'
    },
    capture: { BrowserCaptureExecutor: EmptyExecutor, DrmFallbackExecutor: EmptyExecutor },
    onlyFans: { OnlyFansBrowserExecutor: EmptyExecutor, OnlyFansProfiles: profile('onlyFans') },
    fansly: { FanslyProfiles: profile('fansly') },
    downloader: {
      YtDlpExecutor: EmptyExecutor,
      GalleryDlExecutor: EmptyExecutor,
      HostRoutingExecutor: EmptyExecutor,
      InstagramProfileInspector: profile('instagram'),
      restoreInstagramProfileGroupCaps: async () => {},
      restoreBrowserCaptureGroupCap: async () => {}
    },
    social: { restoreSocialMediaGroupCaps: async () => {} },
    managers: {
      ytdlpManager: { getPath: () => '/fixture/ytdlp' },
      galleryDlManager: { getPath: () => '/fixture/gallery' },
      ffmpegManager: { getPath: () => '/fixture/ffmpeg' }
    },
    executors: {
      AsrModelExecutor: EmptyExecutor,
      DesktopAsrModelExecutor: EmptyExecutor,
      MediaTransformExecutor: EmptyExecutor,
      SubtitleDownloadExecutor: EmptyExecutor
    },
    cookies: {
      applyExtensionCookieSettings: (_url, settings2) => settings2,
      getExtensionCookieConnection: () => ({ connected: false })
    },
    capabilities: {
      inspectAgentEngine: () => {
        throw new Error('Unexercised engine fixture')
      },
      createAgentMediaTask: () => {
        throw new Error('Unexercised conversion fixture')
      },
      getAgentSettings: () => ({}),
      manageAgentAi: () => ({}),
      updateAgentSettings: () => ({})
    },
    subscriptions: {
      getDesktopSubscriptions: () => {
        throw new Error('Unexercised subscriptions fixture')
      },
      removeDesktopSubscription: () => {
        throw new Error('Unexercised subscriptions fixture')
      }
    },
    approval: { isOutsideDownloadPath: () => false },
    videoExport: {
      resolveFfmpegPath: async () => '/fixture/ffmpeg',
      exportVideoWithSubtitles: () => {
        throw new Error('Unexercised encode fixture')
      }
    },
    remote: {
      extractRemoteCaptions: () => {
        throw new Error('Unexercised captions fixture')
      }
    },
    metadata: {
      fetchVideoInfo: () => {
        throw new Error('Unexercised metadata fixture')
      }
    },
    kernel: { getYtDlpKernelService: () => ({ getStatus: () => ({ ready: true }) }) },
    markdown: { markdownWithEmbeddedImages: async (text) => text },
    store: {
      getAgentChatStore: () => ({ listVideoThreads: () => [], get: (id) => threads.get(id) })
    },
    agentEvents: {
      subscribeAgentEvents: (callback) => {
        agentEvents.on('event', callback)
        return () => agentEvents.off('event', callback)
      }
    },
    aiStore: {
      aiStore: {
        subscribe: (callback) => {
          aiEvents.on('event', callback)
          return () => aiEvents.off('event', callback)
        }
      }
    }
  }
  configure(providers, trace, sqlite)
  // Match the composed executor acquisition boundary. Queue fixtures exercise
  // the actual router and owner while using inert executors for unrelated work.
  providers.transcriptAttachments = {
    ...TranscriptAttachments,
    acquireBorrowedTranscriptionExecutor: (options) => ({
      executor: new providers.transcription.TranscriptionExecutor(options),
      dispose: () => {}
    })
  }
  const fixtureIds = new Map([
    ['electron', 'electron'],
    ['@vidbee/db/legacy', 'db'],
    ['@vidbee/task-queue/SourceAdmission.layer', 'admission'],
    ['node:fs', 'fs'],
    ['fs', 'fs'],
    ['@vidbee/task-queue-legacy', 'queue'],
    ['@vidbee/transcription-legacy', 'transcription'],
    ['@vidbee/transcription-legacy/attachments', 'transcriptAttachments'],
    ['@vidbee/browser-capture-legacy', 'capture'],
    ['@vidbee/browser-capture-legacy/onlyfans-profile', 'onlyFans'],
    ['@vidbee/browser-capture-legacy/fansly-profile', 'fansly'],
    ['@vidbee/downloader-core-legacy', 'downloader'],
    ['@vidbee/downloader-core-legacy/social-media-service', 'social'],
    ...Object.entries(providers.extraModules)
  ])
  const files = new Map(
    Object.entries({
      'settings.compatibility': 'settings',
      'utils/logger': 'logger',
      'lib/database': 'database',
      'lib/database-path': 'databasePath',
      'lib/transcript-host': 'transcript',
      'lib/extension-cookies': 'cookies',
      'lib/ytdlp-manager': 'managers',
      'lib/gallery-dl-manager': 'managers',
      'lib/ffmpeg-manager': 'managers',
      'lib/asr-model-executor': 'executors',
      'lib/legacy/AsrModelExecutor.entry': 'executors',
      'lib/media-transform-executor': 'executors',
      'lib/subtitle-download-executor': 'executors',
      'lib/markdown-export': 'markdown',
      'lib/agent-chat-store': 'store',
      'lib/agent-events': 'agentEvents',
      'lib/ai-store': 'aiStore',
      'lib/agent-capability-host': 'capabilities',
      'lib/subscriptions-host': 'subscriptions',
      'lib/agent-tool-approval': 'approval',
      'lib/remote-captions': 'remote',
      'lib/yt-dlp-info': 'metadata',
      'lib/ytdlp-kernel-host': 'kernel',
      'lib/export-video-subtitles': 'videoExport',
      'legacy/foundation-runtime': 'settingsEffects',
      'legacy/foundation-events': 'foundationEvents',
      'utils/auto-launch': 'autoLaunch',
      'utils/dock': 'dock',
      'lib/app-icon-menu': 'icon',
      ...providers.extraFiles
    }).map(([file, id]) => [resolve(root, file), id])
  )
  const buildOptions = {
    stdin: {
      contents: `${bootstrap ? `export * as ipc from './ipc/index';` : ''}
      ${providers.extraEntries.map(([name, file]) => `export * as ${name} from '${file}';`).join('\n')}
      export * as queue from './lib/task-queue-host';
      export * as ref from './lib/queue-ref';
      export * as uiTasks from './lib/agent-ui-tasks';
      export * as extensionCards from './lib/extension-chat-cards';
      export * as modelTasks from './lib/asr-model-task';
      export * as extensionEvents from './lib/extension-chat-events';
      export * as extensionSource from './lib/extension-chat-source';
      export * as cloudEvidence from './lib/cloud-subtitle-evidence';
      export * as settingsHost from './lib/settings-host';
      export * as management from './lib/agent-management-host';
      export * as media from './lib/agent-media';
      export * as agentSource from './lib/agent-run-context';
      export * as agentSubtitles from './lib/agent-subtitles';
      export * as localization from './lib/video-localization';
      export * as mcpTasks from './mcp/task-tools';
      export * as mcpSettings from './mcp/settings-tools';
      export * as history from './lib/history-manager';
      export * as localImport from './lib/import-local-media';
      export * as migration from './lib/task-queue-migrate';
      export * as library from './lib/video-library-host';
      ${
        revision
          ? ''
          : `export * as registry from './lib/legacy/DownloadsActivationRegistry';
      export * as installer from './legacy/DownloadsActivation.entry';
      ${
        bootstrap
          ? `export * as mediaRegistry from './lib/legacy/MediaActivationRegistry';
      export * as mediaInstaller from './legacy/MediaActivation.entry';`
          : ''
      }`
      }`,
      resolveDir: root
    },
    write: false,
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'cjs',
    supported: { 'dynamic-import': false },
    plugins: [
      {
        name: 'bootstrap-provider-boundaries',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) => {
            if (args.path === 'fixture') {
              return { path: args.path, external: true }
            }
            if (providers.externalImport?.(args)) {
              return { path: args.path, external: true }
            }
            if (fixtureIds.has(args.path)) {
              return { path: fixtureIds.get(args.path), namespace: 'provider' }
            }
            if (args.path === 'electron-ipc-decorator') {
              return { path: nativeRequire.resolve(args.path) }
            }
            if (args.path.startsWith('.')) {
              const absolute = resolve(args.resolveDir, args.path).replace(/\.(ts|js)$/, '')
              const id = files.get(absolute)
              if (id) {
                return { path: id, namespace: 'provider' }
              }
              const key = absolute.slice(root.length + 1)
              if (unrelated[key] && !providers.realServices?.includes(key)) {
                return { path: key, namespace: 'service' }
              }
            }
          })
          builder.onLoad({ filter: /.*/, namespace: 'provider' }, (args) => ({
            contents: `module.exports = require('fixture').${args.path}`
          }))
          builder.onLoad({ filter: /.*/, namespace: 'service' }, (args) => {
            const [name, group] = unrelated[args.path]
            const forwarders =
              name === 'TranscriptService'
                ? 'export const registerTranscriptForwarders = () => new TranscriptService()'
                : ''
            return {
              contents: `export class ${name} { static groupName = '${group}';
          saveMarkdownPdf(context, options) { return { context, options }; }
        }
        ${forwarders}`
            }
          })
          // Expand Vite's eager raw-file macro from the real repository skills.
          // No application parser or prompt policy is replaced by the harness.
          builder.onLoad({ filter: /\/shared\/builtin-skills\.ts$/ }, (args) => {
            const source = revision
              ? frozenBlob(revision, 'apps/desktop/src/shared/builtin-skills.ts')
              : readFileSync(args.path, 'utf8')
            const paths = revision
              ? frozenSkillPaths(revision)
              : readdirSync('skills', { withFileTypes: true })
                  .filter((entry) => entry.isDirectory())
                  .map((entry) => `skills/${entry.name}/SKILL.md`)
                  .filter(existsSync)
            const raw = Object.fromEntries(
              paths.map((file) => [
                `../../../../${file}`,
                revision ? frozenBlob(revision, file) : readFileSync(file, 'utf8')
              ])
            )
            return {
              contents: source.replace(
                /import\.meta\.glob<string>\([\s\S]*?\}\)/,
                JSON.stringify(raw)
              ),
              loader: 'ts'
            }
          })
          if (
            revision ||
            providers.resolveModuleMeta ||
            providers.observeMediaInstallation ||
            providers.observeCoalescer ||
            providers.observeFoundationServer ||
            providers.observeLifecycleSource
          ) {
            builder.onLoad({ filter: /\/apps\/desktop\/src\/.*\.ts$/ }, (args) => {
              let source = revision
                ? frozenBlob(revision, args.path.slice(process.cwd().length + 1))
                : readFileSync(args.path, 'utf8')
              if (
                !revision &&
                providers.observeMediaInstallation &&
                args.path === resolve(root, 'ipc/index.ts')
              ) {
                source = source.replace(
                  'installMediaActivation()',
                  'require("fixture").observeMediaInstallation(installMediaActivation())'
                )
              }
              if (
                !revision &&
                providers.observeTranscriptStore &&
                args.path === resolve(root, 'lib/legacy/TranscriptStore.entry.ts')
              ) {
                source = source.replace(
                  'owner = acquire(sql)',
                  'owner = acquire(sql); require("fixture").observeTranscriptStore(sqlite)'
                )
              }
              if (
                !revision &&
                providers.observeCoalescer &&
                args.path === resolve(root, 'lib/legacy/IpcCoalescer.entry.ts')
              ) {
                source = source.replace(
                  '  const owner = run(',
                  '  require("fixture").observeCoalescer(options)\n  const owner = run('
                )
              }
              if (
                !revision &&
                providers.observeFoundationServer &&
                args.path === resolve(root, 'FoundationServer.entry.ts')
              ) {
                source = source.replace(
                  '      const foundationHandlers =',
                  '      require("fixture").observeFoundationServer(server, yield* Effect.context(), options);\n      const foundationHandlers ='
                )
              }
              if (providers.observeLifecycleSource) {
                source = providers.observeLifecycleSource(args.path, source)
              }
              // A CJS fixture has no import.meta. Resolve actual source locations equally
              // for both revisions; worker existence still crosses the filesystem provider.
              if (providers.resolveModuleMeta) {
                source = source
                  .replaceAll(
                    'import.meta.url',
                    JSON.stringify(nativeRequire('node:url').pathToFileURL(args.path).href)
                  )
                  .replaceAll(
                    'import.meta.dirname',
                    JSON.stringify(nativeRequire('node:path').dirname(args.path))
                  )
              }
              return { contents: source, loader: 'ts' }
            })
          }
        }
      }
    ]
  }
  let emitted
  let result
  if (providers.emittedChunks) {
    const { resolveConfig } = await import('electron-vite')
    const { build: viteBuild } = await import('vite')
    const resolved = await resolveConfig(
      {
        root: resolve('apps/desktop'),
        configFile: resolve('apps/desktop/electron.vite.config.ts')
      },
      'build',
      'production'
    )
    const main = resolved.config.main
    const resolves = []
    const loads = []
    buildOptions.plugins[0].setup({
      onResolve: (options, callback) => resolves.push({ ...options, callback }),
      onLoad: (options, callback) => loads.push({ ...options, callback })
    })
    const prefix = '\0i3a:'
    const entry = `${prefix}entry`
    const providerPlugin = {
      name: 'i3a-emitted-provider-boundaries',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === entry) {
          return entry
        }
        if (id === 'fixture') {
          return { id, external: true }
        }
        if (!importer || (importer.startsWith(prefix) && importer !== entry)) {
          return
        }
        if (id.startsWith(root)) {
          const absolute = id.replace(/\.(ts|js)$/, '')
          const key = files.get(absolute)
          if (key) {
            return `${prefix}provider:${key}.cjs`
          }
          const relative = absolute.slice(root.length + 1)
          if (unrelated[relative] && !providers.realServices?.includes(relative)) {
            return `${prefix}service:${relative}`
          }
        }
        const args = {
          path: id,
          importer: importer === entry ? resolve(root, 'fixture.ts') : importer,
          resolveDir: importer === entry ? root : nativeRequire('node:path').dirname(importer)
        }
        for (const hook of resolves) {
          if (!hook.filter.test(id)) {
            continue
          }
          const answer = hook.callback(args)
          if (answer) {
            return answer.namespace
              ? `${prefix}${answer.namespace}:${answer.path}${answer.namespace === 'provider' ? '.cjs' : ''}`
              : { id: answer.path, external: Boolean(answer.external) }
          }
        }
        if (importer === entry && id.startsWith('.')) {
          return `${resolve(root, id)}.ts`
        }
      },
      load(id) {
        if (id === entry) {
          return buildOptions.stdin.contents
        }
        if (id.startsWith(`${prefix}provider:`)) {
          const key = id.slice(`${prefix}provider:`.length, -4)
          return `module.exports = require('fixture')[${JSON.stringify(key)}]`
        }
        let namespace = 'file'
        let path = id
        if (id.startsWith(prefix)) {
          const separator = id.indexOf(':', prefix.length)
          namespace = id.slice(prefix.length, separator)
          path = id.slice(separator + 1)
        }
        for (const hook of loads) {
          if ((hook.namespace && hook.namespace !== namespace) || !hook.filter.test(path)) {
            continue
          }
          const answer = hook.callback({ path })
          if (answer) {
            return answer.contents
          }
        }
      }
    }
    const built = await viteBuild({
      ...main,
      configFile: false,
      logLevel: 'silent',
      plugins: [providerPlugin, ...main.plugins],
      build: {
        ...main.build,
        write: false,
        rolldownOptions: {
          ...main.build.rolldownOptions,
          input: {
            ...(main.build.rolldownOptions?.input ?? main.build.rollupOptions.input),
            index: entry,
            queue: resolve(root, 'lib/task-queue-host.ts')
          },
          output: {
            ...(main.build.rolldownOptions?.output ?? main.build.rollupOptions?.output),
            exports: 'named'
          }
        },
        rollupOptions: {
          ...main.build.rollupOptions,
          input: {
            ...(main.build.rolldownOptions?.input ?? main.build.rollupOptions.input),
            index: entry,
            queue: resolve(root, 'lib/task-queue-host.ts')
          },
          output: { ...main.build.rollupOptions.output, exports: 'named' }
        }
      }
    })
    emitted = built.output.filter((item) => item.type === 'chunk')
    for (const chunk of emitted) {
      nativeRequire('node:fs').writeFileSync(resolve(scratch, chunk.fileName), chunk.code)
    }
    expect(emitted.length).toBeGreaterThan(1)
    for (const suffix of [
      '/main/lib/task-queue-host.ts',
      '/main/lib/queue-ref.ts',
      '/main/lib/legacy/DownloadsActivationRegistry.ts'
    ]) {
      if (revision && suffix.includes('Registry')) {
        continue
      }
      expect(
        emitted.filter((chunk) => Object.keys(chunk.modules).some((id) => id.endsWith(suffix)))
      ).toHaveLength(1)
    }
    providers.emittedChunks(
      emitted.map(({ fileName, imports, dynamicImports }) => ({
        fileName,
        imports,
        dynamicImports
      }))
    )
  } else {
    result = await build(buildOptions)
  }
  const module = { exports: {} }
  const execute = () => {
    const cache = new Map()
    const evaluate = (code, current, filename) =>
      runInThisContext(
        `(function(require,module,exports,Date,process,setTimeout,clearTimeout,__filename,__dirname){${code}\n})`,
        {
          filename: resolve(scratch, `graph-${serial++}.cjs`)
        }
      )(
        (id) => {
          if (emitted && id.startsWith('.')) {
            const target = nativeRequire('node:path').posix.normalize(
              nativeRequire('node:path').posix.join(
                nativeRequire('node:path').posix.dirname(filename),
                id
              )
            )
            if (cache.has(target)) {
              return cache.get(target).exports
            }
            const chunk = emitted.find((item) => item.fileName === target)
            if (!chunk) {
              throw new Error(`Missing emitted chunk: ${target}`)
            }
            const dependency = { exports: {} }
            cache.set(target, dependency)
            evaluate(chunk.code, dependency, target)
            return dependency.exports
          }
          if (emitted && fixtureIds.has(id)) {
            return providers[fixtureIds.get(id)]
          }
          if (id === 'fixture') {
            return providers
          }
          if (id === 'better-sqlite3') {
            return new Proxy(Database, {
              construct: (_target, args) => providers.openMigrationDatabase(...args)
            })
          }
          return nativeRequire(id)
        },
        current,
        current.exports,
        providers.clock,
        providers.process ?? process,
        providers.setTimeout ?? setTimeout,
        providers.clearTimeout ?? clearTimeout,
        resolve(scratch, filename ?? 'source.cjs'),
        scratch
      )
    if (emitted) {
      cache.set('index.js', module)
      evaluate(emitted.find((item) => item.fileName === 'index.js').code, module, 'index.js')
    } else {
      evaluate(result.outputFiles[0].text, module)
    }
    return module.exports
  }
  try {
    const loaded = execute()
    return {
      ...loaded,
      trace,
      channels,
      sqlite,
      raw,
      transcriptRows,
      threads,
      databaseRuntimeReads,
      routerInputs,
      admissionStates,
      settingsEffects,
      counts: () => ({ databaseReads, routers, legacyQueues }),
      close: async () => {
        await loaded.queue.stopDesktopTaskQueue()
        await loaded.registry?.downloadsActivation?.queue.dispose()
        await loaded.registry?.downloadsActivation?.library?.dispose()
        releaseHandle(sqlite)
        sqlite.close()
      }
    }
  } catch (error) {
    sqlite.close()
    throw error
  }
}

test('real ipc installer publishes all five families before History service construction without queue or SQL acquisition', async () => {
  const f = await graph()
  try {
    expect(f.registry.downloadsActivation).toBeDefined()
    expect(Object.keys(f.registry.downloadsActivation)).toEqual([
      'queue',
      'history',
      'localImport',
      'migrate',
      'library'
    ])
    expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
    expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
    expect(() => f.ref.getDesktopTaskQueueRef()).toThrow('desktop task queue is not initialized')
    expect(f.queue.isDesktopTaskQueuePersistent()).toBe(false)
    expect(f.queue.getDesktopTaskQueueDbPath()).toBeNull()
    expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
    expect(f.channels.has('history.getHistoryCount')).toBe(true)
    expect(f.channels.has('fs.saveMarkdownPdf')).toBe(true)
    const q = f.queue.getDesktopTaskQueue()
    expect(f.ref.peekDesktopTaskQueueRef()).toBe(q)
    expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
    expect(f.registry.downloadsActivation.queue.getDesktopTaskQueue()).toBe(q)
    expect(f.queue.getDesktopTaskQueue()).toBe(q)
    expect(f.queue.isDesktopTaskQueuePersistent()).toBe(true)
    expect(f.queue.getDesktopTaskQueueDbPath()).toBe('/fixture/unified.db')
    expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: 0 })
    expect(f.queue.getDesktopOnlyFansProfiles()).toBe(f.raw.onlyFans)
    expect(f.registry.downloadsActivation.queue.getDesktopOnlyFansProfiles()).toBe(f.raw.onlyFans)
    expect(f.queue.getDesktopFanslyProfiles()).toBe(f.raw.fansly)
    expect(f.registry.downloadsActivation.queue.getDesktopFanslyProfiles()).toBe(f.raw.fansly)
    const expected = { active: 0, completed: 0, error: 0, cancelled: 0, total: 0 }
    expect(f.ipc.services.history.getHistoryCount()).toEqual(expected)
    expect(await f.channels.get('history.getHistoryCount')({ sender: {} })).toEqual(expected)
  } finally {
    await f.close()
  }
})

for (const family of ['queue', 'history', 'localImport', 'migrate', 'library']) {
  test(`real ipc installation reaches the selected ${family} algorithm`, async () => {
    const f = await graph()
    try {
      const installed = f.registry.downloadsActivation
      expect(installed).toBeDefined()
      const reads = []
      installed[family] = new Proxy(installed[family], {
        get(target, key, receiver) {
          reads.push(key)
          return Reflect.get(target, key, receiver)
        },
        apply(target, receiver, args) {
          reads.push('invoke')
          return Reflect.apply(target, receiver, args)
        }
      })
      // Observation starts below installation. Registry validation is not execution.
      if (family === 'queue') {
        const q = f.queue.getDesktopTaskQueue()
        expect(q).toBe(f.ref.getDesktopTaskQueueRef())
        expect(reads).toContain('getDesktopTaskQueue')
      } else if (family === 'history') {
        await f.channels.get('history.getHistoryCount')({ sender: {} })
        expect(reads).toContain('getHistoryCount')
      } else if (family === 'localImport') {
        const q = f.queue.getDesktopTaskQueue()
        expect(
          await f.localImport.importLocalMediaFiles({ queue: q, store: {}, paths: [] })
        ).toEqual({ imported: [], rejected: [] })
        expect(reads).toContain('invoke')
      } else if (family === 'migrate') {
        expect(f.migration.runDesktopTaskQueueMigration()).toEqual({
          sessionImported: 0,
          historyImported: 0,
          rolledBack: false
        })
        expect(reads).toContain('invoke')
      } else {
        await f.library.startVideoLibraryFiles()
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        f.queue.getDesktopTaskQueue()
        await f.library.startVideoLibraryFiles()
        await f.library.saveVideoAgentResults({ promptId: 'chat' })
        await f.library.saveVideoPromptResult({ status: 'pending', text: '' })
        expect(reads).toContain('startSlices')
        expect(reads).toContain('agent')
        expect(reads).toContain('prompt')
      }
      expect(f.counts().legacyQueues).toBe(0)
    } finally {
      await f.close()
    }
  })
}

test('real History registration and empty reads preserve git-loaded behavioral base provider trace', async () => {
  const run = async (revision) => {
    const f = await graph(revision)
    try {
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const event = { sender: {} }
      const history = f.ipc.services.history
      const direct = history.getHistoryCount()
      const registered = await f.channels.get('history.getHistoryCount')(event)
      expect(f.ref.getDesktopTaskQueueRef()).toBe(f.queue.getDesktopTaskQueue())
      return { trace: f.trace, direct, registered, channels: [...f.channels.keys()] }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(withMappingQueueChannels(await run('f28d553c')))
})

test('importing all real candidate entries alone acquires no queue, SQL, profile or publication', async () => {
  const f = await graph(undefined, false)
  try {
    expect(f.registry.downloadsActivation).toBeUndefined()
    expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
    expect(f.raw).toEqual({})
    expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
    expect(f.trace).toEqual([])
    f.installer.installDownloadsActivation()
    expect(f.registry.downloadsActivation).toBeDefined()
    expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
    expect(f.trace).toEqual([])
  } finally {
    await f.close()
  }
})

test('real installer ignores conflicting proposals after live acquisition and reports once per family', async () => {
  const f = await graph()
  try {
    const first = f.registry.downloadsActivation
    expect(first).toBeDefined()
    const queue = f.queue.getDesktopTaskQueue()
    expect(f.installer.installDownloadsActivation()).toBe(first)
    expect(f.installer.installDownloadsActivation()).toBe(first)
    expect(f.registry.downloadsActivation).toBe(first)
    expect(f.queue.getDesktopTaskQueue()).toBe(queue)
    expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
    expect(f.trace.filter((event) => event[0] === 'warn')).toEqual(
      ['queue', 'history', 'localImport', 'migrate', 'library'].map((family) => [
        'warn',
        `Downloads ${family} activation already installed; retaining the first owner`
      ])
    )
    expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: 0 })
  } finally {
    await f.close()
  }
})

test('selected queue is shared by registered Download/History, agent cards, model admission and extension reads', async () => {
  const f = await graph()
  try {
    const event = { sender: {} }
    expect(f.uiTasks.readAgentUiTasks(['movie'])).toEqual([])
    expect(f.extensionCards.readExtensionChatVideos({})).toEqual({ videos: [], nextCursor: null })
    expect(() => f.modelTasks.listAsrModelTasks()).toThrow('desktop task queue is not initialized')
    expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
    const queue = f.queue.getDesktopTaskQueue()
    await queue.importCompleted({
      id: 'movie',
      input: { kind: 'video', url: 'https://example.com/movie', title: 'Movie' },
      output: { filePath: '/fixture/movie.mp4', fileSize: 1 }
    })
    const counts = await f.channels.get('history.getHistoryCount')(event)
    expect(counts.completed).toBe(1)
    expect(counts.total).toBe(1)
    const history = await f.channels.get('history.getHistory')(event)
    expect(history.map((row) => row.id)).toEqual(['movie'])
    expect(f.uiTasks.readAgentUiTasks(['movie']).map((row) => [row.id, row.status])).toEqual([
      ['movie', 'completed']
    ])
    expect(f.extensionCards.readExtensionChatVideos({}).videos).toEqual([
      { id: 'movie', title: 'Movie' }
    ])
    expect(await f.channels.get('download.getQueueStatus')(event)).toEqual({
      active: 0,
      pending: 0
    })
    const admission = await f.modelTasks.enqueueAsrModelDownload('minimal')
    expect(f.modelTasks.listAsrModelTasks().map((task) => task.id)).toEqual([admission.task.id])
    expect(queue.get(admission.task.id)).toBe(admission.task)
    expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
    expect(f.registry.downloadsActivation.queue.sourceAdmission).toBe(f.queue.sourceAdmission)
    expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: 0 })
  } finally {
    await f.close()
  }
})

test('activated bootstrap legacy calls add no executed span names to the integration application paths', async () => {
  const span = Tracer.nativeTracer.span
  const run = async (revision) => {
    const names = []
    Tracer.nativeTracer.span = function (options) {
      names.push(options.name)
      return span.call(this, options)
    }
    let f
    try {
      f = await graph(revision)
      f.queue.resolveDesktopDownloadDir()
      f.queue.getDesktopTaskQueue()
      f.ipc.services.history.getHistoryCount()
      await f.channels.get('history.getHistory')({ sender: {} })
      await f.localImport.importLocalMediaFiles({
        queue: f.ref.getDesktopTaskQueueRef(),
        store: {},
        paths: []
      })
      f.migration.runDesktopTaskQueueMigration()
      await f.library.startVideoLibraryFiles()
      await f.library.saveVideoAgentResults({ promptId: 'chat' })
      await f.library.saveVideoPromptResult({ status: 'pending', text: '' })
      await f.close()
      f = undefined
      return names
    } finally {
      if (f) {
        await f.close()
      }
      Tracer.nativeTracer.span = span
    }
  }
  const expected = await run('7d3ca56e')
  const actual = await run()
  expect(expected.length).toBeGreaterThan(0)
  expect(actual.length).toBeGreaterThan(0)
  for (const name of actual) {
    expect(expected).toContain(name)
  }
  const control = []
  Tracer.nativeTracer.span = function (options) {
    control.push(options.name)
    return span.call(this, options)
  }
  try {
    await Effect.runPromise(Effect.void.pipe(Effect.withSpan('I3a.bootstrap.control')))
    expect(control).toEqual(['I3a.bootstrap.control'])
    expect(expected).not.toContain(control[0])
  } finally {
    Tracer.nativeTracer.span = span
  }
})

test('real bootstrap queue stop/restart retains the attachment and repeated library startup retains subscribers', async () => {
  const f = await graph()
  try {
    const queue = f.queue.getDesktopTaskQueue()
    const subscribe = queue.subscribe.bind(queue)
    const callbacks = []
    let released = 0
    queue.subscribe = (callback) => {
      callbacks.push(callback)
      const off = subscribe(callback)
      return () => {
        released++
        off()
      }
    }
    await f.library.startVideoLibraryFiles()
    await f.queue.startDesktopTaskQueue()
    await f.queue.stopDesktopTaskQueue()
    expect(callbacks).toHaveLength(1)
    expect(released).toBe(0)
    // The process-lived callback still resolves its original queue after stop.
    const get = queue.get.bind(queue)
    let lateReads = 0
    queue.get = (id) => {
      lateReads++
      return get(id)
    }
    callbacks[0]({ type: 'transition', taskId: 'absent', from: 'running', to: 'completed' })
    expect(lateReads).toBe(1)
    await f.queue.startDesktopTaskQueue()
    expect(f.queue.getDesktopTaskQueue()).toBe(queue)
    expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
    await f.library.startVideoLibraryFiles()
    expect(callbacks).toHaveLength(2)
    expect(released).toBe(0)
    expect(f.counts()).toEqual({ databaseReads: 5, routers: 1, legacyQueues: 0 })
  } finally {
    await f.close()
  }
})

test('activated extension source publication and cloud provenance use the same queue and transcript store as git base', async () => {
  const run = async (revision) => {
    const f = await graph(revision)
    try {
      const input = {
        sourceUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
        title: 'Browser source',
        duration: 12,
        auto: true,
        language: 'en',
        segments: [{ start: 1, end: 2, text: 'captions' }]
      }
      await expect(f.extensionSource.resolveExtensionChatSource(input)).rejects.toThrow(
        'desktop task queue is not initialized'
      )
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts().databaseReads).toBe(0)
      const q = f.queue.getDesktopTaskQueue()
      const observations = []
      const originalImport = q.importCompleted.bind(q)
      q.importCompleted = async (...args) => {
        observations.push(['import', args])
        const task = await originalImport(...args)
        observations.push(['import-settled', task.id])
        return task
      }
      const first = f.extensionSource.resolveExtensionChatSource(input)
      const second = f.extensionSource.resolveExtensionChatSource(input)
      const id = await first
      expect(await second).toBe(id)
      expect(observations.map((event) => event[0])).toEqual(['import', 'import-settled'])
      expect(q.get(id).input.url).toBe(input.sourceUrl)
      expect(f.transcriptRows.has(id)).toBe(true)
      const events = f.trace.filter((event) => event[0].startsWith('transcript-'))
      expect(events.map((event) => event[0])).toEqual(['transcript-commit', 'transcript-broadcast'])
      expect(events[1][1].record).toBe(f.transcriptRows.get(id))
      expect(await f.extensionSource.resolveExtensionChatSource(input)).toBe(id)
      expect(observations).toHaveLength(2)
      expect(f.trace.filter((event) => event[0] === 'transcript-commit')).toHaveLength(1)
      expect(f.extensionEvents.extensionChatVideo(id)).toEqual({
        downloadId: id,
        url: input.sourceUrl,
        title: input.title,
        duration: 12
      })
      expect(f.cloudEvidence.buildCloudSubtitleEvidence(id, 'captions')).toMatchObject({
        sourceId: input.sourceUrl,
        edited: false,
        kind: 'platform',
        track: 'automatic',
        language: 'en',
        duration: 12,
        segments: [{ start: 1, end: 2, text: 'captions' }]
      })
      const rows = await f.channels.get('history.getHistory')({ sender: {} })
      expect(rows.map((row) => row.id)).toEqual([id])
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      return {
        observations,
        trace: f.trace,
        events,
        video: f.extensionEvents.extensionChatVideo(id),
        evidence: f.cloudEvidence.buildCloudSubtitleEvidence(id, 'captions')
      }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(withMappingQueueChannels(await run('f28d553c')))
})

const eventResponse = () => {
  const res = new EventEmitter()
  const frames = []
  res.writeHead = (status, headers) => frames.push(['head', status, headers])
  res.write = (frame) => {
    frames.push(frame)
    return true
  }
  res.end = () => frames.push('end')
  res.destroy = () => {
    res.destroyed = true
  }
  res.writableLength = 0
  return { res, frames }
}

test('activated extension streams retain base peek, publication and connection cleanup boundaries', async () => {
  const run = async (revision) => {
    const f = await graph(revision)
    const closes = []
    try {
      const early = eventResponse()
      closes.push(
        f.extensionEvents.streamExtensionChatEvents(
          {},
          early.res,
          () => ({}),
          () => 'thread',
          () => {}
        )
      )
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts().databaseReads).toBe(0)
      const q = f.queue.getDesktopTaskQueue()
      const subscribe = q.subscribe.bind(q)
      const callbacks = []
      let released = 0
      q.subscribe = (callback) => {
        callbacks.push(callback)
        const off = subscribe(callback)
        return () => {
          released++
          off()
        }
      }
      f.threads.set('thread', { runs: [{ taskIds: ['movie'], tools: [] }] })
      const live = eventResponse()
      const close = f.extensionEvents.streamExtensionChatEvents(
        {},
        live.res,
        () => ({}),
        () => 'thread',
        () => {}
      )
      closes.push(close)
      expect(callbacks).toHaveLength(1)
      await q.importCompleted({
        id: 'movie',
        input: { kind: 'video', url: 'https://example.com/movie' },
        output: { filePath: '/fixture/movie.mp4' }
      })
      callbacks[0]({ type: 'progress', taskId: 'movie' })
      callbacks[0]({ type: 'progress', taskId: 'foreign' })
      expect(live.frames).toContain('data: {"type":"task","id":"movie"}\n\n')
      expect(early.frames).not.toContain('data: {"type":"task","id":"movie"}\n\n')
      const before = [...live.frames]
      close()
      close()
      expect(released).toBe(1)
      callbacks[0]({ type: 'progress', taskId: 'movie' })
      expect(live.frames).toEqual([...before, 'end'])
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      return { early: early.frames, live: live.frames, released }
    } finally {
      for (const close of closes) {
        close()
      }
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

for (const outcome of ['success', 'rejected', 'throw']) {
  test(`activated nonempty local import preserves transcription-before-projection and original ${outcome} settlement`, async () => {
    const original = { failure: outcome }
    const run = async (revision) => {
      let release
      const held = new Promise((resolve, reject) => {
        release = () => (outcome === 'rejected' ? reject(original) : resolve())
      })
      const calls = []
      let q
      const store = {}
      const f = await graph(revision, true, (providers) => {
        providers.fs.existsSync = () => true
        providers.transcription.enqueueTranscription = (input) => {
          expect(input.queue).toBe(q)
          expect(input.store).toBe(store)
          expect(input).toMatchObject({
            trigger: 'manual',
            language: 'en',
            asrTier: 'tiny',
            provider: 'local',
            cloudModelId: 'fixture-model'
          })
          calls.push(['transcribe', input.downloadTaskId, input.sourceFilePath])
          if (outcome === 'throw') {
            throw original
          }
          return held
        }
      })
      try {
        q = f.queue.getDesktopTaskQueue()
        for (const id of ['first', 'second']) {
          await q.importCompleted({
            id,
            input: { kind: 'video', url: `file:///fixture/${id}.mp4`, title: `${id}.mp4` },
            output: { filePath: `/fixture/${id}.mp4`, size: 1 }
          })
        }
        const importCompleted = q.importCompleted.bind(q)
        q.importCompleted = (request) => {
          expect(request).toStrictEqual({
            input: {
              url: 'file:///fixture/new.mp4',
              kind: 'video',
              title: 'new.mp4',
              options: {
                type: 'video',
                origin: 'manual',
                downloadPath: '/fixture',
                savedFileName: 'new.mp4',
                source: 'local-import'
              }
            },
            output: { filePath: '/fixture/new.mp4', size: 1, durationMs: null, sha256: null }
          })
          return importCompleted({ ...request, id: 'new' })
        }
        const get = q.get.bind(q)
        q.get = (id) => {
          calls.push(['get', id])
          return get(id)
        }
        const pending = f.localImport.importLocalMediaFiles({
          queue: q,
          store,
          paths: ['/fixture/first.mp4', '/fixture/new.mp4'],
          language: 'en',
          asrTier: 'tiny',
          provider: 'local',
          cloudModelId: 'fixture-model'
        })
        const result = pending.then(
          (value) => ({ value }),
          (error) => ({ error })
        )
        expect(calls).toEqual([['transcribe', 'first', '/fixture/first.mp4']])
        release()
        const settled = await result
        if (outcome === 'success') {
          expect(
            settled.value.imported.map((item) => [item.path, item.created, item.reused])
          ).toEqual([
            ['/fixture/first.mp4', false, true],
            ['/fixture/new.mp4', true, false]
          ])
          expect(calls).toEqual([
            ['transcribe', 'first', '/fixture/first.mp4'],
            ['get', 'first'],
            ['transcribe', settled.value.imported[1].downloadId, '/fixture/new.mp4'],
            ['get', settled.value.imported[1].downloadId]
          ])
        } else {
          expect(settled.error).toBe(original)
          expect(calls).toEqual([['transcribe', 'first', '/fixture/first.mp4']])
        }
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        return calls
      } finally {
        await f.close()
      }
    }
    expect(await run()).toStrictEqual(await run('f28d553c'))
  })
}

for (const phase of ['recovery', 'caps']) {
  test(`activated bootstrap ${phase} failure keeps one attachment and retries startup like git base`, async () => {
    const original = new Error(`startup ${phase} fixture`)
    const run = async (revision) => {
      let fail = true
      const calls = []
      const f = await graph(revision, true, (providers) => {
        providers.downloader.restoreInstagramProfileGroupCaps = () => {
          calls.push('restore-instagram')
          if (phase === 'caps' && fail) {
            throw original
          }
          return Promise.resolve()
        }
      })
      try {
        const q = f.queue.getDesktopTaskQueue()
        const prepare = f.sqlite.prepare.bind(f.sqlite)
        f.sqlite.prepare = (sql) => {
          if (phase === 'recovery' && sql.includes('AS first_started_at')) {
            calls.push('load-tasks')
            if (fail) {
              throw original
            }
          }
          return prepare(sql)
        }
        const first = f.queue.startDesktopTaskQueue()
        expect(f.queue.startDesktopTaskQueue()).toBe(first)
        const failure = await first.then(
          () => undefined,
          (error) => error
        )
        if (phase === 'caps') {
          expect(failure).toBe(original)
        } else {
          expect(failure.message).toContain(original.message)
        }
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.queue.getDesktopTaskQueue()).toBe(q)
        await f.queue.stopDesktopTaskQueue()
        expect(f.trace.filter((event) => event[0] === 'auto-stop')).toEqual([])
        fail = false
        await expect(f.queue.startDesktopTaskQueue()).resolves.toBeUndefined()
        await f.queue.waitForDesktopTaskQueueReady(new AbortController().signal)
        await f.queue.stopDesktopTaskQueue()
        expect(f.trace.filter((event) => event[0] === 'auto-stop')).toEqual([['auto-stop']])
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts().routers).toBe(1)
        return {
          calls,
          status: [f.queue.isDesktopTaskQueuePersistent(), f.queue.getDesktopTaskQueueDbPath()]
        }
      } finally {
        await f.close()
      }
    }
    expect(await run()).toStrictEqual(await run('f28d553c'))
  })
}

test('activated History deletion borrows the queue SQL runtime, client, cache and permit on the exact handle', async () => {
  const f = await graph()
  try {
    f.sqlite.exec('CREATE TABLE download_history (id TEXT PRIMARY KEY)')
    const q = f.queue.getDesktopTaskQueue()
    const queueRead = f.databaseRuntimeReads[0]
    expect(queueRead).toBeDefined()
    expect(queueRead.handle).toBe(f.sqlite)
    await q.importCompleted({
      id: 'movie',
      input: { kind: 'video', url: 'https://example.com/movie' },
      output: { filePath: '/fixture/movie.mp4' }
    })
    f.sqlite.prepare('INSERT INTO download_history VALUES (?)').run('movie')
    expect(await f.channels.get('history.removeHistoryItem')({ sender: {} }, 'movie')).toBe(true)
    expect(q.get('movie')).toBeUndefined()
    expect(f.sqlite.prepare('SELECT * FROM download_history').all()).toEqual([])
    expect(f.trace).toContainEqual(['delete-transcripts', 'movie'])
    expect(f.databaseRuntimeReads).toHaveLength(2)
    for (const read of f.databaseRuntimeReads) {
      expect(read.handle).toBe(f.sqlite)
      expect(read.runtime).toBe(queueRead.runtime)
      expect(read.sql).toBe(queueRead.sql)
    }
    expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
    expect(f.counts()).toEqual({ databaseReads: 2, routers: 1, legacyQueues: 0 })
  } finally {
    await f.close()
  }
})

test('activated MCP task and status tools and real agent management read and control one registered-IPC task', async () => {
  const f = await graph()
  try {
    const signal = new AbortController().signal
    const tools = new Map(
      [...f.mcpTasks.createMcpTaskTools(), ...f.mcpSettings.createMcpSettingsTools()].map(
        (tool) => [tool.definition.name, tool]
      )
    )
    expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
    const status = await tools.get('get_app_status').execute({}, signal)
    expect(status.version).toBe('fixture')
    const q = f.queue.getDesktopTaskQueue()
    expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
    await q.importCompleted({
      id: 'movie',
      input: { kind: 'video', url: 'https://example.com/movie', title: 'Original' },
      output: { filePath: '/fixture/movie.mp4', size: 1 }
    })
    const detail = await tools.get('get_task').execute({ id: 'movie' }, signal)
    expect(detail).toMatchObject({ id: 'movie', title: 'Original', status: 'completed' })
    expect((await f.management.listAgentTasks({})).tasks.map((task) => task.id)).toEqual(['movie'])
    expect(
      (await tools.get('list_tasks').execute({}, signal)).tasks.map((task) => task.id)
    ).toEqual(['movie'])
    expect(
      (await tools.get('list_download_history').execute({}, signal)).items.map((task) => task.id)
    ).toEqual(['movie'])
    await tools
      .get('manage_task')
      .execute({ id: 'movie', action: 'rename', name: 'Renamed' }, signal)
    expect(q.get('movie').input.title).toBe('Renamed')
    expect((await f.channels.get('history.getHistory')({ sender: {} }))[0].title).toBe('Renamed')
    expect(f.uiTasks.readAgentUiTasks(['movie'])[0].title).toBe('Renamed')
    expect(f.extensionCards.readExtensionChatVideos({}).videos).toEqual([
      { id: 'movie', title: 'Renamed' }
    ])
    const stats = await tools
      .get('configure_queue_group')
      .execute({ groupKey: 'fixture', limit: 3 }, signal)
    expect(stats).toEqual(q.stats())
    expect(await tools.get('get_queue_stats').execute({}, signal)).toEqual(q.stats())
    expect(
      await tools.get('manage_task').execute({ id: 'movie', action: 'remove' }, signal)
    ).toEqual({ removed: true, filesDeleted: false })
    expect(f.uiTasks.readAgentUiTasks(['movie'])).toEqual([])
    expect((await f.channels.get('history.getHistoryCount')({ sender: {} })).total).toBe(0)
    expect(f.queue.getDesktopTaskQueue()).toBe(q)
    expect(f.counts().routers).toBe(1)
    expect(f.counts().legacyQueues).toBe(0)
  } finally {
    await f.close()
  }
})

test('activated agent media, run context, subtitle addition and localization resolve one queue attachment', async () => {
  const run = async (revision) => {
    const f = await graph(revision)
    try {
      expect(() => f.media.getAgentVideoAvailability('movie')).toThrow(
        'desktop task queue is not initialized'
      )
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      const q = f.queue.getDesktopTaskQueue()
      await q.importCompleted({
        id: 'movie',
        input: {
          kind: 'video',
          url: 'https://example.com/movie',
          title: 'Movie',
          options: { startTime: '00:05' }
        },
        output: { filePath: '/fixture/movie.mp4', durationMs: 12_000 }
      })
      const availability = f.media.getAgentVideoAvailability('movie')
      expect(availability).toEqual({
        localMediaAvailable: false,
        canDownload: true,
        mediaKind: 'video',
        hasVideoFrames: true
      })
      const added = f.agentSubtitles.addAgentSubtitles('movie', {
        language: 'en',
        cues: [{ start: 6, end: 7, text: 'Agent captions' }]
      })
      expect(added.added).toBe(1)
      expect(added.record).toBe(f.transcriptRows.get('movie'))
      const context = f.agentSource.buildAgentRunSource({ downloadId: 'movie' }, 'fixture')
      expect(context.metadata).toEqual({
        title: 'Movie',
        mediaKind: 'video',
        hasVideoFrames: true,
        durationSeconds: 17
      })
      expect(context.lines).toMatchObject([{ start: 6, end: 7, text: 'Agent captions' }])
      const localized = f.localization.localizationSource('movie', 'captions')
      expect(localized.cues).toMatchObject([
        { cueIndex: 1, startMs: 1000, endMs: 2000, text: 'Agent captions' }
      ])
      expect(localized.snapshot.record).toBe(added.record)
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: revision ? 1 : 0 })
      return {
        availability,
        metadata: context.metadata,
        lines: context.lines,
        cues: localized.cues
      }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

test('activated library agent and prompt saves serialize on one retained chain like git base', async () => {
  const run = async (revision) => {
    let release
    let entered
    const held = new Promise((resolve) => {
      release = resolve
    })
    const enteredMarkdown = new Promise((resolve) => {
      entered = resolve
    })
    const calls = []
    const f = await graph(revision, true, (providers) => {
      providers.markdown.markdownWithEmbeddedImages = (text, threadId) => {
        calls.push(['markdown', text, threadId])
        entered()
        return held
      }
    })
    try {
      const q = f.queue.getDesktopTaskQueue()
      const get = q.get.bind(q)
      q.get = (id) => {
        calls.push(['get', id])
        return get(id)
      }
      const agent = f.library.saveVideoAgentResults({
        id: 'thread',
        downloadId: 'absent',
        promptId: 'summary',
        leafId: 'answer',
        messages: [
          { id: 'question', parentId: null, role: 'user', text: 'Summarize' },
          {
            id: 'answer',
            parentId: 'question',
            role: 'assistant',
            text: 'Agent result',
            runId: 'run'
          }
        ],
        runs: [{ id: 'run', status: 'completed', model: 'fixture', createdAt: 1 }]
      })
      await enteredMarkdown
      const beforePrompt = [...calls]
      const prompt = f.library.saveVideoPromptResult({
        downloadId: 'absent',
        promptId: 'summary',
        status: 'completed',
        text: 'Prompt result',
        updatedAt: 2
      })
      // Observe the next turn while the same-id predecessor remains held.
      await Promise.resolve()
      expect(calls).toEqual(beforePrompt)
      release('Agent result')
      await agent
      await prompt
      expect(calls).toEqual([
        ['get', 'absent'],
        ['markdown', 'Agent result', 'thread'],
        ['get', 'absent'],
        ['get', 'absent'],
        ['get', 'absent']
      ])
      expect(f.queue.getDesktopTaskQueue()).toBe(q)
      return calls
    } finally {
      release('Agent result')
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

test('activated native queue admission contends with the original raw-profile admission state', async () => {
  const f = await graph()
  try {
    const q = f.queue.getDesktopTaskQueue()
    const raw = f.queue.sourceAdmission
    expect(f.admissionStates).toHaveLength(2)
    for (const state of f.admissionStates) {
      expect(state).toBe(raw.state)
    }
    const native = f.admissionStates[1]
    const releaseProfile = raw.tryAcquire('https://www.youtube.com/watch?v=first')
    expect(releaseProfile).toBeTypeOf('function')
    expect(Option.isNone(q.sync(native.tryAcquire('https://youtu.be/second')))).toBe(true)
    let granted = false
    const waiting = q
      .promise(native.acquire('https://youtube.com/watch?v=third'))
      .then((release) => {
        granted = true
        return release
      })
    await Promise.resolve()
    expect(granted).toBe(false)
    releaseProfile()
    const releaseQueue = await waiting
    expect(granted).toBe(true)
    expect(raw.tryAcquire('https://youtube.com/watch?v=fourth')).toBeNull()
    q.sync(releaseQueue)
    const last = raw.tryAcquire('https://youtu.be/fifth')
    expect(last).toBeTypeOf('function')
    last()
    expect(f.queue.getDesktopOnlyFansProfiles()).toBe(f.raw.onlyFans)
    expect(f.queue.getDesktopFanslyProfiles()).toBe(f.raw.fansly)
    expect(f.queue.getDesktopInstagramProfileInspector()).toBe(f.raw.instagram)
    expect(f.registry.downloadsActivation.queue.getDesktopInstagramProfileInspector()).toBe(
      f.raw.instagram
    )
    expect(f.registry.downloadsActivation.queue.sourceAdmission).toBe(raw)
    expect(f.trace.filter((event) => event[0] === 'profile')).toEqual([
      ['profile', 'onlyFans'],
      ['profile', 'fansly'],
      ['profile', 'instagram']
    ])
    expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: 0 })
  } finally {
    await f.close()
  }
})

test('activated settings shell persists before applying concurrency to the same queue at base effect positions', async () => {
  const run = async (revision) => {
    const f = await graph(revision)
    try {
      expect(f.counts().databaseReads).toBe(0)
      const q = f.queue.getDesktopTaskQueue()
      const caps = []
      const setMaxPerGroup = q.setMaxPerGroup.bind(q)
      q.setMaxPerGroup = (group, limit) => {
        caps.push([group, limit])
        return setMaxPerGroup(group, limit)
      }
      const before = f.trace.length
      f.settingsHost.updateDesktopSettings({
        maxConcurrentDownloads: 3,
        maxConcurrentTranscriptions: 1
      })
      expect(f.trace.slice(before, before + 2)).toEqual([
        [
          'settings-set',
          [
            ['maxConcurrentDownloads', 3],
            ['maxConcurrentTranscriptions', 1]
          ]
        ],
        ['settings-all']
      ])
      expect(caps.slice(0, 2)).toEqual([
        ['conversion', 1],
        ['model-download', 1]
      ])
      const direct = [...caps]
      caps.length = 0
      f.settingsEffects([['maxConcurrentDownloads', 3]]).queue()
      expect(caps.slice(0, 2)).toEqual([
        ['conversion', 1],
        ['model-download', 1]
      ])
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.queue.getDesktopTaskQueue()).toBe(q)
      expect(f.counts().routers).toBe(1)
      return { direct, callback: caps, trace: f.trace.slice(before) }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

test('activated database fallback retains original warning arguments and non-acquiring status during reentry', async () => {
  const failure = { sqlite: 'unavailable' }
  const run = async (revision) => {
    let f
    const reentry = []
    f = await graph(revision, true, (providers) => {
      providers.database.getDatabaseConnection = () => {
        throw failure
      }
      const warn = providers.logger.scopedLoggers.engine.warn
      providers.logger.scopedLoggers.engine.warn = (...args) => {
        warn(...args)
        reentry.push([
          f.queue.isDesktopTaskQueuePersistent(),
          f.queue.getDesktopTaskQueueDbPath(),
          f.ref.peekDesktopTaskQueueRef()
        ])
      }
    })
    try {
      expect(f.queue.isDesktopTaskQueuePersistent()).toBe(false)
      expect(f.queue.getDesktopTaskQueueDbPath()).toBeNull()
      const q = f.queue.getDesktopTaskQueue()
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(reentry).toEqual([[false, null, null]])
      const warnings = f.trace.filter((event) => event[0] === 'warn')
      expect(warnings).toHaveLength(1)
      expect(warnings[0][2]).toBe(failure)
      expect(f.queue.isDesktopTaskQueuePersistent()).toBe(false)
      expect(f.queue.getDesktopTaskQueueDbPath()).toBeNull()
      expect(f.queue.getDesktopTaskQueue()).toBe(q)
      return { warnings, reentry }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

for (const phase of [
  'no-server',
  'success',
  'ai-reject',
  'foundation-reject',
  'telemetry-reject'
]) {
  test(`activated quit retains process-lived queue and library through ${phase} like git base`, async () => {
    const original = { failure: phase }
    const run = async (revision) => {
      const calls = []
      let release
      const held = new Promise((resolve) => {
        release = resolve
      })
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [
          ['quit', './lib/app-quit'],
          ['foundationDisposal', './lib/foundation-disposal'],
          ['telemetryDisposal', './lib/telemetry-disposal']
        ]
        providers.extraFiles = {
          'lib/ai-prompt-runner': 'quitPrompts',
          'lib/agent-chat-runner': 'quitAgents',
          'lib/quit-confirmation-host': 'quitConfirmation'
        }
        providers.quitPrompts = {
          stopAllPromptRuns: () => {
            calls.push('stop-prompts')
            return phase === 'ai-reject' ? Promise.reject(original) : Promise.resolve()
          }
        }
        providers.quitAgents = {
          stopAllAgentRuns: () => {
            calls.push('stop-agents')
            return Promise.resolve()
          }
        }
        providers.quitConfirmation = { allowAppQuit: () => calls.push('allow-quit') }
      })
      try {
        const q = f.queue.getDesktopTaskQueue()
        const inspector = f.queue.getDesktopInstagramProfileInspector()
        inspector.stop = () => {
          calls.push('stop-instagram')
          return Promise.resolve()
        }
        const subscriptions = []
        q.subscribe = (callback) => {
          subscriptions.push(callback)
        }
        await f.library.startVideoLibraryFiles()
        expect(subscriptions).toHaveLength(1)
        if (phase !== 'no-server') {
          f.foundationDisposal.registerFoundationDisposal(() => {
            calls.push('foundation')
            return held.then(() => {
              calls.push('foundation-settled')
              if (phase === 'foundation-reject') {
                throw original
              }
            })
          })
          f.telemetryDisposal.registerTelemetryDisposal(() => {
            calls.push('telemetry')
            return phase === 'telemetry-reject' ? Promise.reject(original) : Promise.resolve()
          })
        }
        const initial = [f.quit.isAppQuitting(), f.quit.isAppQuitPrepared()]
        const pending = f.quit.prepareAppQuit()
        expect(f.quit.prepareAppQuit()).toBe(pending)
        expect(f.quit.isAppQuitting()).toBe(true)
        expect(f.quit.isAppQuitPrepared()).toBe(false)
        expect(calls).toEqual(['allow-quit', 'stop-prompts', 'stop-agents', 'stop-instagram'])
        const outcome = pending.then(
          () => 'resolved',
          (error) => {
            expect(error).toBe(original)
            return 'rejected'
          }
        )
        release()
        const settled = await outcome
        expect(settled).toBe(phase === 'foundation-reject' ? 'rejected' : 'resolved')
        expect(f.quit.prepareAppQuit()).toBe(pending)
        expect(f.quit.isAppQuitPrepared()).toBe(phase !== 'foundation-reject')
        expect(f.queue.getDesktopTaskQueue()).toBe(q)
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.queue.getDesktopInstagramProfileInspector()).toBe(inspector)
        expect(subscriptions).toHaveLength(1)
        expect(f.trace.filter((event) => event[0] === 'auto-stop')).toEqual([])
        const gets = []
        const get = q.get.bind(q)
        q.get = (id) => {
          gets.push(id)
          return get(id)
        }
        subscriptions[0]({
          type: 'transition',
          taskId: 'after-quit',
          from: 'running',
          to: 'completed'
        })
        // Backfill starts synchronously even after quit preparation has finished/failed.
        expect(gets).toEqual(['after-quit'])
        if (phase === 'foundation-reject') {
          expect(f.telemetryDisposal.takeTelemetryDisposal()).toBeTypeOf('function')
        } else {
          expect(f.telemetryDisposal.takeTelemetryDisposal()).toBeUndefined()
        }
        expect(f.foundationDisposal.takeFoundationDisposal()).toBeUndefined()
        return {
          initial,
          settled,
          calls,
          prepared: f.quit.isAppQuitPrepared(),
          warnings: f.trace.filter((event) => event[0] === 'warn')
        }
      } finally {
        await f.close()
      }
    }
    expect(await run()).toStrictEqual(await run('f28d553c'))
  })
}

for (const phase of [
  'success',
  'transaction-failure',
  'history-transaction-failure',
  'marked-history'
]) {
  test(`activated startup migration preserves SQL markers and transaction boundaries for ${phase}`, async () => {
    const original = { migration: phase }
    const run = async (revision) => {
      const database = new Database(':memory:')
      const calls = []
      const historyRow = {
        id: 'legacy-first',
        url: 'https://example.com/legacy',
        title: 'Legacy',
        type: 'video',
        status: 'completed',
        thumbnail: null,
        download_path: '/fixture/downloads',
        saved_file_name: 'legacy.mp4',
        error: null,
        yt_dlp_command: null,
        yt_dlp_log: null,
        description: null,
        channel: null,
        uploader: null,
        tags: null,
        origin: 'manual',
        subscription_id: null,
        selected_format: null,
        playlist_id: null,
        playlist_title: null,
        file_size: 23,
        duration: 5,
        completed_at: 12,
        view_count: null,
        playlist_index: null,
        playlist_size: null,
        downloaded_at: 11,
        sort_key: 0
      }
      const columns = Object.keys(historyRow)
      database.exec(`CREATE TABLE download_history (${columns.join(',')})`)
      const insertHistory = database.prepare(
        `INSERT INTO download_history VALUES (${columns.map(() => '?').join(',')})`
      )
      insertHistory.run(...Object.values(historyRow))
      insertHistory.run(...Object.values({ ...historyRow, id: 'legacy-second', sort_key: 1 }))
      let transactionIndex = 0
      let inserts = 0
      const f = await graph(revision, true, (providers) => {
        providers.clock = class extends Date {
          static now() {
            return 1_700_000_000_000
          }
        }
        providers.fs.existsSync = (file) => file.endsWith('download-session.json')
        providers.fs.readFileSync = () =>
          JSON.stringify({
            version: 1,
            items: ['first', 'second'].map((id) => ({
              id,
              options: { url: `https://example.com/${id}`, type: 'video' },
              item: {
                id,
                url: 'ignored',
                type: 'video',
                status: 'completed',
                createdAt: 11,
                savedFileName: `${id}.mp4`
              }
            }))
          })
        providers.fs.renameSync = (...args) => calls.push(['rename', ...args])
        providers.openMigrationDatabase = (file, options) => {
          calls.push(['open', file, options])
          return new Proxy(database, {
            get(target, key) {
              if (key === 'close') {
                return () => calls.push(['close'])
              }
              if (key === 'transaction') {
                return (body) => {
                  const index = transactionIndex++
                  const transaction = target.transaction(body)
                  return (...args) => {
                    calls.push(['begin', index])
                    try {
                      const result = transaction(...args)
                      calls.push(['commit', index, result])
                      return result
                    } catch (error) {
                      calls.push(['rollback', index, error])
                      throw error
                    }
                  }
                }
              }
              if (key === 'prepare') {
                return (sql) => {
                  const statement = target.prepare(sql)
                  if (!sql.includes('INSERT INTO tasks')) {
                    return statement
                  }
                  return new Proxy(statement, {
                    get(stmt, property) {
                      if (property === 'run') {
                        return (...values) => {
                          calls.push(['insert', values[0], target.inTransaction])
                          inserts++
                          if (
                            (phase === 'transaction-failure' && inserts === 2) ||
                            (phase === 'history-transaction-failure' && inserts === 4)
                          ) {
                            throw original
                          }
                          return stmt.run(...values)
                        }
                      }
                      const value = Reflect.get(stmt, property)
                      return typeof value === 'function' ? value.bind(stmt) : value
                    }
                  })
                }
              }
              const value = Reflect.get(target, key)
              return typeof value === 'function' ? value.bind(target) : value
            }
          })
        }
      })
      try {
        // Seed a genuine existing migration marker, then keep tasks empty. A second
        // startup must not resurrect legacy history even though session import runs.
        if (phase === 'marked-history') {
          database.exec(
            "CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO schema_meta VALUES ('desktop_history_migrated','1')"
          )
        }
        const result = f.migration.runDesktopTaskQueueMigration()
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        expect(calls[0]).toEqual(['open', '/fixture/unified.db', { timeout: 5000 }])
        expect(calls.filter((call) => call[0] === 'insert')).toEqual([
          ['insert', 'first', true],
          ['insert', 'second', true],
          ...(['success', 'history-transaction-failure'].includes(phase)
            ? [
                ['insert', 'legacy-first', true],
                ['insert', 'legacy-second', true]
              ]
            : [])
        ])
        expect(result).toEqual({
          sessionImported: phase === 'transaction-failure' ? 0 : 2,
          historyImported: phase === 'success' ? 2 : 0,
          rolledBack: phase.includes('failure')
        })
        const markers = database.prepare('SELECT * FROM schema_meta ORDER BY rowid').all()
        expect(markers).toEqual(
          phase === 'marked-history'
            ? [
                { key: 'desktop_history_migrated', value: '1' },
                { key: 'task_queue_version', value: '1' }
              ]
            : [
                { key: 'task_queue_version', value: '1' },
                ...(phase.includes('failure')
                  ? []
                  : [{ key: 'desktop_history_migrated', value: '1' }])
              ]
        )
        const rows = database.prepare('SELECT * FROM tasks ORDER BY rowid').all()
        expect(rows.map((row) => row.id)).toEqual(
          phase === 'transaction-failure'
            ? []
            : ['first', 'second', ...(phase === 'success' ? ['legacy-first', 'legacy-second'] : [])]
        )
        expect(calls.filter((call) => ['begin', 'commit', 'rollback'].includes(call[0]))).toEqual(
          phase === 'transaction-failure'
            ? [
                ['begin', 0],
                ['rollback', 0, original]
              ]
            : [
                ['begin', 0],
                ['commit', 0, 2],
                ...(phase === 'success'
                  ? [
                      ['begin', 1],
                      ['commit', 1, 2]
                    ]
                  : phase === 'history-transaction-failure'
                    ? [
                        ['begin', 1],
                        ['rollback', 1, original]
                      ]
                    : [])
              ]
        )
        expect(calls.filter((call) => call[0] === 'rename')).toEqual(
          phase.includes('failure')
            ? []
            : [
                [
                  'rename',
                  '/fixture/userData/download-session.json',
                  '/fixture/userData/download-session.json.migrated'
                ]
              ]
        )
        expect(calls.at(-1)).toEqual(['close'])
        const errors = f.trace.filter((event) => event[0] === 'error')
        if (phase.includes('failure')) {
          expect(errors[0][2]).toBe(original)
        }
        return { result, calls, markers, rows, errors }
      } finally {
        await f.close()
        database.close()
      }
    }
    expect(await run()).toStrictEqual(await run('f28d553c'))
  })
}

test('activated automatic skills peek without acquisition and MCP result discovery reads the same registered task', async () => {
  const run = async (revision) => {
    const calls = []
    let hasMessages = false
    const prompts = [
      { name: 'fixture-skill', content: 'Summarize', autoRun: true },
      { name: 'manual-skill', content: 'Manual', autoRun: false },
      { name: 'bad-skill', content: 'Broken', autoRun: true, skillError: 'invalid' }
    ]
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [
        ['autoSkills', './lib/ai-skill-auto-run'],
        ['mcpExports', './mcp/export-tools']
      ]
      providers.extraFiles = {
        'lib/agent-chat-runner': 'skillRunner',
        'lib/ai-prompt-runner': 'skillSnapshots',
        'lib/share-capture-window': 'captureImages',
        'lib/share-image-split': 'splitImages'
      }
      providers.skillRunner = {
        openAgentThread: (id, skill) => {
          calls.push(['open', id, skill])
          return { id: 'thread', messages: hasMessages ? [{ role: 'assistant' }] : [] }
        },
        sendAgentMessage: (input) => calls.push(['send', input])
      }
      providers.skillSnapshots = {
        getPromptRunSnapshot: (id, skill) => {
          calls.push(['snapshot', id, skill])
          return { status: 'completed', text: 'Saved result', updatedAt: 17 }
        }
      }
      providers.captureImages = {}
      providers.splitImages = {}
      providers.aiStore.aiStore.getSnapshot = () => ({ prompts })
    })
    try {
      const snapshot = {
        downloadTaskId: 'movie',
        title: 'Movie',
        record: { resultKind: 'transcript', segments: [{ text: 'Captions' }] }
      }
      f.autoSkills.runAutoSkillsForTranscript(snapshot)
      expect(calls).toEqual([])
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const q = f.queue.getDesktopTaskQueue()
      await q.importCompleted({
        id: 'movie',
        input: { kind: 'video', url: 'https://example.com/movie', title: 'Movie' },
        output: { filePath: '/fixture/movie.mp4' }
      })
      const get = q.get.bind(q)
      const reads = []
      q.get = (id) => {
        reads.push(id)
        return get(id)
      }
      f.autoSkills.runAutoSkillsForTranscript(snapshot)
      expect(reads).toEqual(['movie'])
      expect(calls).toEqual([
        ['open', 'movie', 'fixture-skill'],
        [
          'send',
          {
            downloadId: 'movie',
            promptId: 'fixture-skill',
            threadId: 'thread',
            uiLanguage: '2',
            sourceTitle: 'Movie'
          }
        ]
      ])
      hasMessages = true
      f.autoSkills.runAutoSkillsForTranscript(snapshot)
      expect(calls.at(-1)).toEqual(['open', 'movie', 'fixture-skill'])
      expect(calls.filter((call) => call[0] === 'send')).toHaveLength(1)
      const tool = f.mcpExports
        .createMcpExportTools()
        .find((entry) => entry.definition.name === 'list_skill_results')
      const result = await tool.execute({ downloadId: 'movie' }, new AbortController().signal)
      expect(result.total).toBe(3)
      expect(result.items.map((item) => item.selector.downloadId)).toEqual([
        'movie',
        'movie',
        'movie'
      ])
      expect(reads).toContain('movie')
      const registered = await f.channels.get('history.getHistory')({ sender: {} })
      expect(registered.map((row) => row.id)).toEqual(['movie'])
      await expect(
        tool.execute({ downloadId: 'absent' }, new AbortController().signal)
      ).rejects.toThrow('Media task not found: absent')
      expect(reads.at(-1)).toBe('absent')
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.counts().routers).toBe(1)
      expect(f.counts().legacyQueues).toBe(revision ? 1 : 0)
      return { calls, result, reads }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

for (const family of ['history', 'local-import', 'library', 'queue']) {
  for (const outcome of ['immediate', 'held', 'rejected', 'throw', 'thenable', 'then-getter']) {
    test(`activated ${family} observes every settlement turn through ${outcome} provider completion`, async () => {
      const original = { family, outcome }
      const run = async (revision) => {
        const observations = []
        let finished = false
        let marker = 0
        const tick = () => {
          if (finished) {
            return
          }
          observations.push(['turn', marker++])
          queueMicrotask(tick)
        }
        const provider = () => {
          if (family === 'queue') {
            tick()
          }
          observations.push(['provider', marker])
          if (outcome === 'throw') {
            throw original
          }
          if (outcome === 'then-getter') {
            return Object.defineProperty({}, 'then', {
              get() {
                observations.push(['then-getter', marker])
                throw original
              }
            })
          }
          if (outcome === 'thenable') {
            return Object.defineProperty({}, 'then', {
              value: (resolve) => {
                observations.push(['thenable', marker])
                resolve('fixture')
              }
            })
          }
          if (outcome === 'held' || outcome === 'rejected') {
            return new Promise((resolve, reject) => {
              queueMicrotask(() =>
                queueMicrotask(() => {
                  observations.push(['release', marker])
                  if (outcome === 'rejected') {
                    reject(original)
                  } else {
                    resolve('fixture')
                  }
                })
              )
            })
          }
          return Promise.resolve('fixture')
        }
        const f = await graph(revision, true, (providers) => {
          providers.fs.existsSync = () => true
          providers.transcription.enqueueTranscription = provider
          providers.markdown.markdownWithEmbeddedImages = provider
          providers.downloader.restoreBrowserCaptureGroupCap = provider
        })
        try {
          const q = f.queue.getDesktopTaskQueue()
          if (family !== 'queue') {
            await q.importCompleted({
              id: 'movie',
              input: { kind: 'video', url: 'file:///fixture/movie.mp4', title: 'Movie' },
              output: { filePath: '/fixture/movie.mp4' }
            })
          }
          q.getTaskLog = provider
          if (family !== 'queue') {
            tick()
          }
          const pending =
            family === 'history'
              ? f.channels.get('history.getHistoryById')({ sender: {} }, 'movie')
              : family === 'local-import'
                ? f.localImport.importLocalMediaFiles({
                    queue: q,
                    store: {},
                    paths: ['/fixture/movie.mp4']
                  })
                : family === 'queue'
                  ? f.queue.startDesktopTaskQueue()
                  : f.library.saveVideoAgentResults({
                      id: 'thread',
                      downloadId: 'absent',
                      promptId: 'summary',
                      leafId: 'answer',
                      messages: [
                        { id: 'question', parentId: null, role: 'user', text: 'Summarize' },
                        {
                          id: 'answer',
                          parentId: 'question',
                          role: 'assistant',
                          text: 'Result',
                          runId: 'run'
                        }
                      ],
                      runs: [{ id: 'run', status: 'completed', model: 'fixture', createdAt: 1 }]
                    })
          observations.push(['returned', marker])
          await pending.then(
            (value) => {
              if (family === 'history') {
                expect(value.id).toBe('movie')
              }
              if (family === 'local-import') {
                expect(value.imported[0].downloadId).toBe('movie')
              }
              finished = true
              observations.push(['resolved', marker])
            },
            (error) => {
              expect(error).toBe(original)
              finished = true
              observations.push(['rejected', marker])
            }
          )
          expect(observations.some((entry) => entry[0] === 'provider')).toBe(true)
          expect(observations.at(-1)[0]).toBe(
            family !== 'library' && ['throw', 'rejected', 'then-getter'].includes(outcome)
              ? 'rejected'
              : 'resolved'
          )
          expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
          return observations
        } finally {
          finished = true
          await f.close()
        }
      }
      expect(await run()).toStrictEqual(await run('f28d553c'))
    })
  }
}

test('activated executor progress persists Unix epoch milliseconds on the selected queue SQL handle', async () => {
  const run = async (revision) => {
    let dispatch
    const dispatched = new Promise((resolve) => {
      dispatch = resolve
    })
    const f = await graph(revision, true, (providers) => {
      providers.queue.ExecutorRouter.prototype.run = (context, events) => {
        dispatch({ context, events })
        return { pause: () => Promise.resolve(), cancel: () => Promise.resolve() }
      }
      providers.fs.existsSync = () => true
    })
    try {
      const sqlClock = []
      f.sqlite.function('strftime', (format, instant) => {
        const args = [format, instant]
        sqlClock.push(args)
        if (args[0] === '%s') {
          return '1700000000'
        }
        if (args[0] === '%Y') {
          return '2023'
        }
        throw new Error(`Unexpected SQL clock format: ${args[0]}`)
      })
      let persisted
      const written = new Promise((resolve) => {
        persisted = resolve
      })
      const prepare = f.sqlite.prepare.bind(f.sqlite)
      f.sqlite.prepare = (sql) => {
        const statement = prepare(sql)
        if (!sql.includes('UPDATE tasks SET progress_json')) {
          return statement
        }
        return new Proxy(statement, {
          get(target, key) {
            if (key === 'run') {
              return (...args) => {
                const result = target.run(...args)
                persisted()
                return result
              }
            }
            const value = Reflect.get(target, key)
            return typeof value === 'function' ? value.bind(target) : value
          }
        })
      }
      const q = f.queue.getDesktopTaskQueue()
      await f.queue.startDesktopTaskQueue()
      await q.add({
        id: 'progress-task',
        input: { kind: 'video', url: 'https://example.com/progress' }
      })
      const { context, events } = await dispatched
      expect(context.taskId).toBe('progress-task')
      const progress = {
        percent: 0.5,
        bytesDownloaded: 5,
        bytesTotal: 10,
        speedBps: 2,
        etaMs: 2500,
        ticks: 1
      }
      events.onProgress({
        taskId: context.taskId,
        attemptId: context.attemptId,
        progress,
        enteredProcessing: false
      })
      await written
      const row = f.sqlite
        .prepare('SELECT updated_at, progress_json FROM tasks WHERE id = ?')
        .get('progress-task')
      expect(row.updated_at).toBe(1_700_000_000_000)
      expect(JSON.parse(row.progress_json)).toEqual(progress)
      expect(q.get('progress-task').progress).toEqual(progress)
      expect(sqlClock.length).toBeGreaterThan(0)
      for (const args of sqlClock) {
        expect(args).toEqual(['%s', 'now'])
      }
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.databaseRuntimeReads.every((read) => read.handle === f.sqlite)).toBe(true)
      return { progress: JSON.parse(row.progress_json), updatedAt: row.updated_at, sqlClock }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toStrictEqual(await run('f28d553c'))
})

for (const outcome of ['success', 'held', 'failure', 'cancelled']) {
  test(`activated real subtitle executor borrows the installed router queue and transcript store on ${outcome}`, async () => {
    const run = async (revision) => {
      const calls = []
      let release
      let entered
      const phase = new Promise((resolve) => {
        entered = resolve
      })
      const held = new Promise((resolve) => {
        release = resolve
      })
      const original = Object.assign(new Error('No website captions'), { code: 'noCaptions' })
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [['subtitleExecutor', './lib/subtitle-download-executor']]
        providers.extraFiles = {
          'lib/subtitle-download-executor': null,
          'lib/library-export': 'exportPath'
        }
        providers.extraModules = { 'node:fs/promises': 'filePromises' }
        if (!revision) {
          providers.extraFiles['lib/legacy/TranscriptStore.entry'] = 'transcript'
        }
        const allocate = (title, format) => {
          calls.push(['path', title, format])
          return '/fixture/captions.srt'
        }
        providers.exportPath = {
          libraryExportPath: async (title, format) => allocate(title, format),
          libraryExportLive: Layer.succeed(LibraryExport, {
            allocate: (title, format) => Effect.sync(() => allocate(title, format))
          })
        }
        providers.filePromises = {
          open: async (file, mode) => {
            calls.push(['open', file, mode])
            return {
              writeFile: async (content, options) =>
                calls.push(['write', content, options.encoding]),
              close: async () => calls.push(['close'])
            }
          },
          rm: async (file, options) => calls.push(['rm', file, options])
        }
        providers.remote.extractRemoteCaptions = async (url, options) => {
          calls.push(['captions', url, options.language, options.languages])
          entered()
          if (outcome === 'held' || outcome === 'cancelled') {
            await held
          }
          options.signal.throwIfAborted()
          if (outcome === 'failure') {
            throw original
          }
          return {
            status: 'completed',
            title: 'Website title',
            selectedTrackId: 'en',
            tracks: [{ id: 'en', language: 'en' }],
            duration: 2,
            cookieSources: ['browser'],
            segments: [{ start: 0, end: 2, text: 'Saved captions' }]
          }
        }
        providers.remote.remoteCaptionsEffect = (url, options) =>
          subtitlePromise(() => providers.remote.extractRemoteCaptions(url, options))
      })
      try {
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(f.routerInputs).toEqual([])
        const q = f.queue.getDesktopTaskQueue()
        await q.importCompleted({
          id: 'captions',
          input: { kind: 'subtitles', url: 'https://example.com/movie' },
          output: {}
        })
        const executor = f.routerInputs[0].byKind.subtitles
        expect(executor).toBeInstanceOf(f.subtitleExecutor.SubtitleDownloadExecutor)
        expect(f.routerInputs).toHaveLength(1)
        const rename = q.rename.bind(q)
        q.rename = (...args) => {
          calls.push(['rename', ...args])
          return rename(...args)
        }
        let finish
        const finished = new Promise((resolve) => {
          finish = resolve
        })
        const execution = executor.run(
          {
            taskId: 'captions',
            attemptId: 'attempt',
            input: {
              kind: 'subtitles',
              url: 'https://example.com/movie',
              options: { language: 'en', format: 'srt' }
            }
          },
          {
            onSpawn: (event) => calls.push(['spawn', event]),
            onFinish: (event) => {
              calls.push(['finish', event.result, event.stdoutTail, event.stderrTail])
              finish(event)
            }
          }
        )
        await phase
        if (outcome === 'held' || outcome === 'cancelled') {
          expect(calls).toEqual([['captions', 'https://example.com/movie', 'en', ['en']]])
        }
        let cancellation
        if (outcome === 'cancelled') {
          cancellation = execution.cancel()
        }
        release()
        const terminal = await finished
        await cancellation
        expect(terminal.result.type).toBe(
          outcome === 'failure' ? 'error' : outcome === 'cancelled' ? 'cancelled' : 'success'
        )
        if (outcome === 'success' || outcome === 'held') {
          expect(q.get('captions').input.title).toBe('Website title')
          expect(f.transcriptRows.get('captions')).toMatchObject({
            sourceKind: 'captions',
            language: 'en',
            segments: [{ text: 'Saved captions' }]
          })
          expect(f.trace.filter((entry) => entry[0] === 'transcript-commit')).toEqual([
            ['transcript-commit', 'captions']
          ])
          expect(calls.filter((entry) => entry[0] === 'rename')).toEqual([
            ['rename', 'captions', 'Website title']
          ])
        } else {
          expect(f.transcriptRows.size).toBe(0)
          expect(calls.some((entry) => entry[0] === 'open')).toBe(false)
          if (outcome === 'failure') {
            expect(terminal.result.error.retryable).toBe(false)
          }
        }
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts().legacyQueues).toBe(revision ? 1 : 0)
        return calls
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

test('activated MCP AI source lookup and directory peeks reuse the IPC queue without acquiring before publication', async () => {
  const run = async (revision) => {
    const calls = []
    const thread = {
      id: 'thread',
      downloadId: 'movie',
      promptId: '',
      title: '',
      messages: [],
      runs: [],
      artifacts: [],
      images: [],
      createdAt: 1,
      updatedAt: 1,
      seq: 0
    }
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [
        ['mcpAi', './mcp/ai-tools'],
        ['agentEventsView', './lib/agent-run-event']
      ]
      providers.extraFiles = {
        'lib/agent-chat-runner': 'aiRunner',
        'lib/ai-prompt-runner': 'promptRunner'
      }
      providers.aiRunner = {
        createAgentThread: (id) => {
          calls.push(['create', id])
          return thread
        }
      }
      providers.promptRunner = {
        startPromptRun: (input) => {
          calls.push(['prompt', input])
          return { status: 'running' }
        }
      }
      providers.store.getAgentChatStore = () => ({
        get: () => thread,
        listVideoThreads: () => [thread],
        listHistory: () => [thread]
      })
    })
    try {
      const before = f.agentEventsView.agentDirectorySummary(thread)
      expect(before.downloadId).toBe('movie')
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const tools = new Map(f.mcpAi.createMcpAiTools().map((tool) => [tool.definition.name, tool]))
      const signal = new AbortController().signal
      await expect(
        tools.get('create_agent_thread').execute({ downloadId: 'missing' }, signal)
      ).rejects.toThrow('Media task not found')
      const q = f.queue.getDesktopTaskQueue()
      await q.importCompleted({
        id: 'movie',
        input: { kind: 'video', url: 'https://example.com/movie', title: 'Selected media' },
        output: {}
      })
      const reads = []
      const get = q.get.bind(q)
      q.get = (id) => {
        reads.push(id)
        return get(id)
      }
      const result = await tools.get('create_agent_thread').execute({ downloadId: 'movie' }, signal)
      expect(result.downloadId).toBe('movie')
      expect(reads).toEqual(['movie', 'movie'])
      f.transcriptRows.set('movie', {
        language: 'en',
        sourceKind: 'captions',
        segments: [{ text: 'First' }, { text: 'Second' }]
      })
      const prompt = await tools
        .get('start_ai_prompt')
        .execute({ downloadId: 'movie', promptId: 'skill' }, signal)
      expect(prompt.status).toBe('running')
      expect(calls).toEqual([
        ['create', 'movie'],
        [
          'prompt',
          {
            downloadId: 'movie',
            promptId: 'skill',
            forceRegenerate: false,
            transcriptText: 'First\nSecond',
            uiLanguage: 2,
            sourceUrl: 'https://example.com/movie',
            transcriptLanguage: 'en',
            transcriptOrigin: 'human'
          }
        ]
      ])
      expect(reads).toEqual(['movie', 'movie', 'movie'])
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      return { before, result, prompt, calls, reads }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('f28d553c'))
})

for (const published of [false, true]) {
  test(`activated extension overview ${published ? 'reuses the selected queue history' : 'peeks without queue acquisition'} and preserves session cleanup`, async () => {
    const run = async (revision) => {
      const calls = []
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [
          ['overview', './lib/extension-overview'],
          ['origin', './lib/extension-origin']
        ]
        providers.extraFiles = { 'lib/ai-prompt-runner': 'overviewPrompts' }
        const snapshot = {
          status: 'completed',
          text: 'Saved overview',
          thinking: '',
          thinkingMs: 0,
          updatedAt: 1,
          error: null,
          errorCode: null
        }
        providers.overviewPrompts = {
          getPromptRunSnapshot: (id, prompt) => {
            calls.push(['snapshot', id, prompt])
            return snapshot
          },
          startPromptRun: (input) => {
            calls.push(['start', input])
            return snapshot
          },
          stopPromptRun: (id, prompt) => {
            calls.push(['stop', id, prompt])
            return { ...snapshot, status: 'aborted' }
          },
          stopPromptRunsForDownload: (id) => calls.push(['clear', id])
        }
        providers.store.getAgentChatStore = () => ({ loadPromptThreadView: () => null })
      })
      try {
        const origin = `chrome-extension://${'a'.repeat(32)}`
        f.origin.configureDevelopmentExtensionOrigins(false, origin)
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        let q
        const reads = []
        if (published) {
          q = f.queue.getDesktopTaskQueue()
          await q.importCompleted({
            id: 'movie',
            input: {
              kind: 'video',
              url: 'https://www.youtube.com/watch?v=abcdefghijk',
              title: 'Movie'
            },
            output: {}
          })
          const list = q.list.bind(q)
          q.list = (options) => {
            reads.push(options)
            return list(options)
          }
        }
        const send = async (method, pathname, token, input, requestOrigin = origin) => {
          let status
          let body
          const req = {
            method,
            headers: { origin: requestOrigin, authorization: `Bearer ${token}` },
            async *[Symbol.asyncIterator]() {
              if (input) {
                yield Buffer.from(JSON.stringify(input))
              }
            }
          }
          await f.overview.handleExtensionOverview(
            req,
            {
              setHeader() {},
              writeHead(code) {
                status = code
              },
              end(value) {
                body = value ? JSON.parse(value) : null
              }
            },
            pathname,
            (value, caller) => value === 'start-token' && caller === origin
          )
          return { status, body }
        }
        const input = {
          requestId: '11111111-1111-1111-1111-111111111111',
          transcriptText: 'Website captions',
          sourceUrl: 'https://www.youtube.com/watch?v=abcdefghijk'
        }
        expect((await send('POST', '/extension/v1/overview', 'bad', input)).status).toBe(401)
        expect(calls).toEqual([])
        const started = await send('POST', '/extension/v1/overview', 'start-token', input)
        expect(started.status).toBe(200)
        expect(started.body.token).toMatch(/^[a-f0-9]{64}$/)
        const { id, token } = started.body
        expect((await send('GET', `/extension/v1/overview/${id}`, 'wrong')).status).toBe(401)
        const polled = await send('GET', `/extension/v1/overview/${id}`, token)
        expect(polled.body.text).toBe('Saved overview')
        const cancelled = await send('POST', `/extension/v1/overview/${id}/cancel`, token)
        expect(cancelled.body.status).toBe(published ? 'completed' : 'aborted')
        f.overview.clearExtensionOverviews()
        expect((await send('GET', `/extension/v1/overview/${id}`, token)).status).toBe(401)
        if (published) {
          expect(reads).toEqual([{ limit: 200, cursor: null }])
          expect(calls.every((entry) => entry[0] === 'snapshot' && entry[1] === 'movie')).toBe(true)
          expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        } else {
          expect(calls.map((entry) => entry[0])).toEqual(['start', 'snapshot', 'stop', 'clear'])
          expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
          expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        }
        return { snapshot: started.body.snapshot, polled, cancelled, calls, reads }
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

for (const initialWindow of ['visible', 'hidden-only', 'crashed']) {
  test(`activated notification navigation preserves ${initialWindow} dynamic imports, pending target and window ownership`, async () => {
    const run = async (revision) => {
      const calls = []
      const notices = []
      const windows = []
      const makeWindow = (kind, crashed = false) => ({
        kind,
        webContents: {
          isDestroyed: () => false,
          isCrashed: () => crashed,
          send: (channel) => calls.push(['send', kind, channel])
        }
      })
      windows.push(
        makeWindow(
          initialWindow === 'hidden-only' ? 'capture' : 'main',
          initialWindow === 'crashed'
        )
      )
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [['notifications', './lib/agent-notifications']]
        const readSetting = providers.settings.settingsManager.get
        providers.settings.settingsManager.get = (key) =>
          key === 'language' ? 'en' : readSetting(key)
        providers.extraFiles = { 'lib/share-capture-window': 'windowClass', index: 'mainEntry' }
        providers.windowClass = { isAppWindow: (window) => window.kind === 'main' }
        providers.mainEntry = {
          createWindow: () => {
            calls.push(['create-window'])
            windows.push(makeWindow('main'))
          }
        }
        providers.icon.showAndFocusWindow = (window) => calls.push(['focus', window.kind])
        providers.electron.BrowserWindow.getAllWindows = () => windows
        providers.electron.Notification = class extends EventEmitter {
          static isSupported() {
            return true
          }
          constructor(options) {
            super()
            notices.push(this)
            calls.push(['notification', options])
          }
          show() {
            calls.push(['show'])
          }
          close() {
            calls.push(['close'])
          }
        }
      })
      try {
        const thread = { id: 'thread', downloadId: 'movie', promptId: 'skill' }
        const pending = {
          id: 'run',
          status: 'running',
          tools: [{ id: 'tool', status: 'pending-approval' }]
        }
        f.notifications.syncAgentNotifications(thread, pending)
        f.notifications.syncAgentNotifications(thread, pending)
        expect(notices).toHaveLength(1)
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        notices[0].emit('click')
        // Dynamic imports settle on the same next turn for base and candidate.
        await new Promise((resolve) => setImmediate(resolve))
        expect(f.notifications.takeAgentNotificationTarget()).toEqual({
          threadId: 'thread',
          downloadId: 'movie',
          promptId: 'skill'
        })
        expect(f.notifications.takeAgentNotificationTarget()).toBeNull()
        expect(calls.filter((entry) => entry[0] === 'create-window')).toHaveLength(
          initialWindow === 'hidden-only' ? 1 : 0
        )
        expect(calls.filter((entry) => entry[0] === 'focus')).toHaveLength(
          initialWindow === 'crashed' ? 0 : 1
        )
        expect(calls.filter((entry) => entry[0] === 'send')).toHaveLength(
          initialWindow === 'crashed' ? 0 : 1
        )
        f.notifications.syncAgentNotifications(thread, {
          ...pending,
          status: 'completed',
          tools: []
        })
        expect(calls.filter((entry) => entry[0] === 'close')).toHaveLength(1)
        f.notifications.clearAgentNotifications('thread')
        expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        return calls
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

test('activated persisted prompt saves enter the same library chain after SQL commit and retain skipped-id policy', async () => {
  const run = async (revision) => {
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [['promptStore', './lib/ai-prompt-store']]
    })
    try {
      const q = f.queue.getDesktopTaskQueue()
      const reads = []
      const get = q.get.bind(q)
      let entered
      const observed = new Promise((resolve) => {
        entered = resolve
      })
      q.get = (id) => {
        reads.push(id)
        entered()
        return get(id)
      }
      const snapshot = {
        downloadId: 'absent',
        promptId: 'summary',
        status: 'completed',
        text: 'Persistent result',
        thinking: '',
        thinkingMs: 0,
        error: null,
        errorCode: null,
        updatedAt: 17
      }
      f.promptStore.savePersistedPromptRun({ ...snapshot, status: 'running' })
      f.promptStore.savePersistedPromptRun({
        ...snapshot,
        downloadId: '__extension-overview:ephemeral'
      })
      expect(reads).toEqual([])
      const dbReads = f.counts().databaseReads
      f.promptStore.savePersistedPromptRun(snapshot)
      const loaded = f.promptStore.loadPersistedPromptRun('absent', 'summary')
      expect(loaded).toMatchObject(snapshot)
      await observed
      // Queue behind the detached save on the same library key to observe its completion.
      await f.library.saveVideoPromptResult({ ...snapshot, text: 'Following save' })
      expect(reads).toEqual(['absent', 'absent', 'absent', 'absent'])
      expect(f.counts().databaseReads).toBe(dbReads + 1)
      expect(f.promptStore.getAiPromptRunStore()).toBe(f.promptStore.getAiPromptRunStore())
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      f.promptStore.deletePersistedPromptRunsForDownload('absent')
      expect(f.promptStore.loadPersistedPromptRun('absent', 'summary')).toBeNull()
      return { reads, loaded }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('f28d553c'))
})

test('activated real subscriptions host enqueues, deduplicates and removes on the same queue and SQL handle', async () => {
  const run = async (revision) => {
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [['subscriptionsHost', './lib/subscriptions-host']]
      const Router = providers.queue.ExecutorRouter
      providers.queue.ExecutorRouter = class extends Router {
        run(context, events) {
          const cancel = async () =>
            events.onFinish({
              taskId: context.taskId,
              attemptId: context.attemptId,
              result: { type: 'cancelled' },
              closedAt: Date.now(),
              stdoutTail: '',
              stderrTail: ''
            })
          return { cancel, pause: cancel }
        }
      }
      providers.extraFiles = { 'lib/subscriptions-host': null }
      const connection = providers.database.getDatabaseConnection
      providers.database.getDatabaseConnection = () => {
        const value = connection()
        return { ...value, db: drizzle({ client: value.sqlite }) }
      }
      providers.settings.settingsManager.getAll = () => ({
        downloadPath: '/fixture/downloads',
        language: 'en',
        subtitleLanguages: ['en'],
        maxConcurrentDownloads: 2,
        maxConcurrentTranscriptions: 2
      })
    })
    try {
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const subscriptions = f.subscriptionsHost.getDesktopSubscriptions()
      expect(f.subscriptionsHost.getDesktopSubscriptions()).toBe(subscriptions)
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      const subscription = await subscriptions.add({
        sourceUrl: 'https://example.com/channel',
        feedUrl: 'https://example.com/feed',
        platform: 'custom',
        title: 'Feed',
        autoDownload: false,
        enabled: false
      })
      await subscriptions.store.replaceItems(subscription.id, [
        {
          id: 'item',
          url: 'https://example.com/movie',
          title: 'Movie',
          thumbnail: 'https://example.com/poster.jpg',
          publishedAt: 1
        }
      ])
      const q = f.queue.getDesktopTaskQueue()
      const queued = await subscriptions.itemsQueue({
        subscriptionId: subscription.id,
        itemId: 'item'
      })
      expect(queued.queued).toBe(true)
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      const task = q.get(queued.taskId)
      expect(task).toMatchObject({
        status: 'running',
        groupKey: subscription.id,
        priority: 10,
        input: {
          kind: 'subscription-item',
          url: 'https://example.com/movie',
          title: 'Movie',
          options: {
            subscriptionId: subscription.id,
            itemId: 'item',
            customDownloadPath: '/fixture/downloads'
          }
        }
      })
      expect(await subscriptions.taskExists(queued.taskId)).toBe(true)
      expect(await subscriptions.taskExists('missing')).toBe(false)
      expect(f.sqlite.prepare('SELECT id FROM tasks WHERE id = ?').get(queued.taskId)).toEqual({
        id: queued.taskId
      })
      const duplicate = await subscriptions.itemsQueue({
        subscriptionId: subscription.id,
        itemId: 'item'
      })
      expect(duplicate.queued).toBe(false)
      await q.importCompleted({
        id: 'history',
        input: { kind: 'video', url: 'https://example.com/history' },
        output: {}
      })
      expect(await subscriptions.isHistoryDup('https://example.com/history')).toBe(true)
      expect(await subscriptions.isHistoryDup('https://example.com/absent')).toBe(false)
      const removals = []
      const noteRemoved = subscriptions.noteTaskRemoved.bind(subscriptions)
      subscriptions.noteTaskRemoved = (id) => {
        removals.push(id)
        return noteRemoved(id)
      }
      await f.subscriptionsHost.startDesktopSubscriptions()
      await f.subscriptionsHost.startDesktopSubscriptions()
      await q.removeFromHistory('history')
      expect(removals).toEqual(['history'])
      await f.subscriptionsHost.stopDesktopSubscriptions()
      await f.subscriptionsHost.stopDesktopSubscriptions()
      await q.importCompleted({
        id: 'after-stop',
        input: { kind: 'video', url: 'https://example.com/after-stop' },
        output: {}
      })
      await q.removeFromHistory('after-stop')
      expect(removals).toEqual(['history'])
      await f.subscriptionsHost.removeDesktopSubscription(subscription.id)
      expect(q.get(queued.taskId).status).toBe('cancelled')
      expect((await subscriptions.list()).total).toBe(0)
      expect(f.counts().routers).toBe(1)
      expect(f.counts().legacyQueues).toBe(revision ? 1 : 0)
      return {
        queued: queued.queued,
        duplicate: duplicate.queued,
        status: q.get(queued.taskId).status,
        input: {
          kind: task.input.kind,
          url: task.input.url,
          title: task.input.title,
          directory: task.input.options.customDownloadPath
        }
      }
    } finally {
      await f.subscriptionsHost.stopDesktopSubscriptions()
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('f28d553c'))
})

test('activated real agent capability host resolves media and conversion children on the published queue', async () => {
  const run = async (revision) => {
    const calls = []
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [['capabilityHost', './lib/agent-capability-host']]
      providers.extraFiles = {
        'lib/agent-capability-host': null,
        'lib/media-probe': 'mediaProbe',
        'lib/ytdlp-kernel-command': 'kernelCommand',
        'lib/local-speech-runtime': 'speechRuntime',
        'lib/local-speech-catalog': 'speechCatalog',
        'lib/cloud-models': 'cloudModels',
        'lib/ai-provider-test': 'providerTest'
      }
      providers.extraModules = { 'node:fs/promises': 'filePromises' }
      providers.filePromises = {
        lstat: async (file) => {
          calls.push(['lstat', file])
          return { isFile: () => true }
        }
      }
      providers.mediaProbe = {
        probeLocalMedia: async (file, signal) => {
          signal.throwIfAborted()
          calls.push(['probe', file])
          return { duration: 12 }
        }
      }
      providers.kernelCommand = {}
      providers.speechRuntime = {}
      providers.speechCatalog = {}
      providers.cloudModels = {}
      providers.providerTest = {}
      const Router = providers.queue.ExecutorRouter
      providers.queue.ExecutorRouter = class extends Router {
        run(context, events) {
          const cancel = async () =>
            events.onFinish({
              taskId: context.taskId,
              attemptId: context.attemptId,
              result: { type: 'cancelled' },
              closedAt: Date.now(),
              stdoutTail: '',
              stderrTail: ''
            })
          return { cancel, pause: cancel }
        }
      }
    })
    try {
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      const q = f.queue.getDesktopTaskQueue()
      await q.importCompleted({
        id: 'movie',
        input: { kind: 'video', url: 'https://example.com/movie', title: 'Movie' },
        output: { filePath: '/fixture/movie.mp4', durationMs: 12_000 }
      })
      const reads = []
      const get = q.get.bind(q)
      q.get = (id) => {
        reads.push(id)
        return get(id)
      }
      const source = await f.capabilityHost.requireAgentMediaTask('movie')
      expect(source.task).toBe(q.get('movie'))
      expect(source.file).toBe('/fixture/movie.mp4')
      const signal = new AbortController().signal
      expect(
        await f.capabilityHost.inspectAgentEngine({ action: 'probe', taskId: 'movie' }, signal)
      ).toEqual({ taskId: 'movie', media: { duration: 12 } })
      const inputs = []
      const add = q.add.bind(q)
      q.add = (request) => {
        inputs.push(structuredClone(request.input))
        return add(request)
      }
      const child = await f.capabilityHost.createAgentMediaTask({
        parentId: 'movie',
        format: 'mp3'
      })
      const task = q.get(child.id)
      expect(task).toMatchObject({
        parentId: 'movie',
        groupKey: 'conversion',
        input: {
          kind: 'conversion',
          url: 'https://example.com/movie',
          title: 'Movie (mp3)',
          options: {
            type: 'audio',
            sourceFilePath: '/fixture/movie.mp4',
            outputDirectory: '/fixture/downloads/Conversions',
            durationSeconds: 12
          }
        }
      })
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.routerInputs).toHaveLength(1)
      await expect(f.capabilityHost.requireAgentMediaTask('missing')).rejects.toThrow(
        'Choose a completed task with an existing local media file'
      )
      await expect(
        f.capabilityHost.createAgentMediaTask({ parentId: 'movie', format: 'mp3', height: 720 })
      ).rejects.toThrow('Audio output does not support height')
      const original = new Error('Cancelled probe')
      await expect(
        f.capabilityHost.inspectAgentEngine(
          { action: 'probe', taskId: 'movie' },
          AbortSignal.abort(original)
        )
      ).rejects.toBe(original)
      await q.cancel(child.id)
      expect(reads.map((id) => (id === child.id ? 'child' : id))).toEqual([
        'movie',
        'movie',
        'movie',
        'movie',
        'child',
        'child',
        'missing'
      ])
      return { calls, reads: reads.map((id) => (id === child.id ? 'child' : id)), inputs }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('f28d553c'))
})

for (const mode of ['normal', 'deferred', 'unresponsive', 'unavailable']) {
  test(`activated main quit event callbacks preserve ${mode} confirmation and detached teardown order`, async () => {
    const run = async (revision) => {
      const calls = []
      let release
      const held = new Promise((resolve) => {
        release = resolve
      })
      const original = new Error('Subscription stop failed')
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [['quit', './lib/app-quit']]
        providers.extraFiles = {
          'lib/ai-prompt-runner': 'quitPrompts',
          'lib/agent-chat-runner': 'quitAgents',
          'lib/quit-confirmation-host': 'quitConfirmation'
        }
        providers.quitPrompts = {
          stopAllPromptRuns: () => {
            calls.push('prompts')
            return held
          }
        }
        providers.quitAgents = {
          stopAllAgentRuns: async () => {
            calls.push('agents')
          }
        }
        providers.quitConfirmation = { allowAppQuit: () => calls.push('allow') }
      })
      try {
        const q = f.queue.getDesktopTaskQueue()
        const source = revision
          ? frozenBlob(revision, 'apps/desktop/src/main/index.ts')
          : readFileSync(resolve(root, 'index.ts'), 'utf8')
        const start = source.indexOf("app.on('before-quit'")
        const end = source.indexOf('// In this file you can include', start)
        expect(start).toBeGreaterThan(-1)
        expect(end).toBeGreaterThan(start)
        const app = new EventEmitter()
        const emitBefore = () => {
          let prevented = false
          app.emit('before-quit', {
            preventDefault() {
              prevented = true
              calls.push('prevent')
            }
          })
          return prevented
        }
        app.quit = () => {
          calls.push('quit')
          if (!emitBefore()) {
            app.emit('will-quit')
          }
        }
        const bindings = {
          app,
          isRendererUnresponsive: mode === 'unresponsive',
          mainWindow: {},
          isRendererUnavailable: () => mode === 'unavailable',
          deferAppQuitIfNeeded: () => {
            calls.push('confirmation')
            return mode === 'deferred'
          },
          ...f.quit,
          stopYtDlpKernelService: () => calls.push('kernel-stop'),
          downloadEngine: { flushDownloadSession: () => calls.push('session-flush') },
          stopPlayerHost: () => {
            calls.push('player-stop')
            return held
          },
          destroyShareCaptureWindow: () => calls.push('capture-destroy'),
          destroyTray: () => calls.push('tray-destroy'),
          stopExtensionApiServer: () => {
            calls.push('api-stop')
            return held
          },
          stopDesktopSubscriptions: () => {
            calls.push('subscriptions-stop')
            return Promise.reject(original)
          },
          log: { warn: (...args) => calls.push(['warn', ...args]) },
          settingsManager: { get: () => false },
          process: { platform: 'linux' },
          BrowserWindow: { getAllWindows: () => [] },
          isAppWindow: () => true
        }
        runInThisContext(
          `(function({${Object.keys(bindings).join(',')}}){${source.slice(start, end)}\n})`
        )(bindings)
        expect(emitBefore()).toBe(true)
        if (mode === 'deferred') {
          expect(calls).toEqual(['confirmation', 'prevent'])
          expect(f.quit.isAppQuitting()).toBe(false)
          release()
        } else {
          expect(f.quit.isAppQuitting()).toBe(true)
          expect(f.quit.isAppQuitPrepared()).toBe(false)
          expect(calls).not.toContain('kernel-stop')
          expect(emitBefore()).toBe(true)
          expect(calls.filter((entry) => entry === 'allow')).toHaveLength(1)
          release()
          await f.quit.prepareAppQuit()
          await new Promise((resolve) => setImmediate(resolve))
          expect(calls.slice(-8)).toEqual([
            'kernel-stop',
            'session-flush',
            'player-stop',
            'capture-destroy',
            'tray-destroy',
            'api-stop',
            'subscriptions-stop',
            ['warn', 'Failed to stop desktop subscriptions on quit:', original]
          ])
          expect(f.quit.isAppQuitPrepared()).toBe(true)
        }
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        return calls
      } finally {
        release()
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

for (const platform of ['linux', 'darwin']) {
  for (const closeToTray of [false, true]) {
    test(`activated main window-all-closed preserves ${platform} closeToTray=${closeToTray} without acquiring a queue`, async () => {
      const run = async (revision) => {
        const calls = []
        const f = await graph(revision)
        try {
          const source = revision
            ? frozenBlob(revision, 'apps/desktop/src/main/index.ts')
            : readFileSync(resolve(root, 'index.ts'), 'utf8')
          const start = source.indexOf("app.on('window-all-closed'")
          const end = source.indexOf('// Cleanup tray on quit', start)
          expect(start).toBeGreaterThan(-1)
          expect(end).toBeGreaterThan(start)
          const app = new EventEmitter()
          app.quit = () => calls.push('quit')
          const capture = { kind: 'capture', hide: () => calls.push('capture-hide') }
          const main = { kind: 'main', hide: () => calls.push('main-hide') }
          let quitting = false
          runInThisContext(
            `(function(app, settingsManager, process, BrowserWindow, isAppWindow, isAppQuitting){${source.slice(start, end)}\n})`
          )(
            app,
            {
              get: (key) => {
                calls.push(['settings', key])
                return closeToTray
              }
            },
            { platform },
            { getAllWindows: () => [capture, main] },
            (window) => window.kind === 'main',
            () => quitting
          )
          app.emit('window-all-closed')
          expect(calls).toEqual([
            ['settings', 'closeToTray'],
            ...(platform === 'darwin' ? [] : [closeToTray ? 'main-hide' : 'quit'])
          ])
          if (!revision) {
            quitting = true
            const beforeQuit = calls.slice()
            app.emit('window-all-closed')
            expect(calls).toEqual(beforeQuit)
          }
          expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
          expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
          return calls
        } finally {
          await f.close()
        }
      }
      expect(await run()).toEqual(await run('f28d553c'))
    })
  }
}

for (const teardown of ['direct', 'main-quit']) {
  test(`activated real local API authenticates HTTP envelopes and reads the same IPC task through ${teardown} and restart`, async () => {
    const run = async (revision) => {
      const calls = []
      let dispatch
      const compareRpc = teardown === 'direct' && !revision
      const mcpStop = Promise.withResolvers()
      const apiStopped = Promise.withResolvers()
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [
          ['localApi', './local-api'],
          ['quit', './lib/app-quit'],
          ['foundationDisposal', './lib/foundation-disposal']
        ]
        if (compareRpc) {
          providers.extraEntries.push(
            ['historySupplier', './ipc/legacy/HistorySupplier.entry'],
            ['historyRpc', './ipc/HistoryRpc.layer'],
            ['operationsOwner', './runtime/ApplicationOperations.layer']
          )
        }
        providers.queue.ExecutorRouter.prototype.run = (context, events) => ({
          cancel: async () =>
            events.onFinish({
              taskId: context.taskId,
              attemptId: context.attemptId,
              result: { type: 'cancelled' },
              closedAt: Date.now(),
              stdoutTail: '',
              stderrTail: ''
            })
        })
        providers.extraModules = { 'node:http': 'httpServer' }
        providers.extraFiles = {
          'lib/agent-chat-runner': 'quitAgents',
          'lib/ai-prompt-runner': 'quitPrompts',
          'lib/quit-confirmation-host': 'quitConfirmation',
          'lib/automation-descriptor': 'descriptor',
          'lib/extension-chat': 'chatHttp',
          'lib/extension-overview': 'overviewHttp',
          'lib/extension-transcript': 'transcriptHttp',
          'mcp/http': 'mcpHttp',
          'logging/ElectronLog.driver': 'httpLog'
        }
        providers.quitAgents = {
          stopAllAgentRuns: async () => {
            calls.push('agents-stop')
          }
        }
        providers.quitPrompts = {
          stopAllPromptRuns: async () => {
            calls.push('prompts-stop')
          }
        }
        providers.quitConfirmation = { allowAppQuit: () => calls.push('allow-quit') }
        providers.httpServer = {
          createServer: (listener) => {
            dispatch = listener
            calls.push('http-create')
            const server = new EventEmitter()
            server.listen = (port, host, ready) => {
              calls.push(['listen', port, host])
              ready()
            }
            server.address = () => ({ port: 27_100 })
            server.close = (done) => {
              calls.push('http-close')
              done?.()
            }
            return server
          }
        }
        providers.descriptor = {
          initAutomationDescriptor: () => calls.push('descriptor-init'),
          getAutomationDescriptorPath: () => '/fixture/automation.json',
          updateAutomationDescriptorToken: () => calls.push('descriptor-token'),
          removeAutomationDescriptor: () => calls.push('descriptor-remove')
        }
        providers.chatHttp = {
          isExtensionChatPath: () => false,
          clearExtensionChats: () => calls.push('chats-clear')
        }
        providers.overviewHttp = {
          isExtensionOverviewPath: () => false,
          clearExtensionOverviews: () => calls.push('overviews-clear')
        }
        providers.transcriptHttp = {
          isExtensionTranscriptPath: () => false,
          clearExtensionTranscripts: () => calls.push('transcripts-clear')
        }
        providers.cookies.isExtensionCookiesPath = () => false
        providers.cookies.clearExtensionCookies = () => calls.push('cookies-clear')
        providers.mcpHttp = {
          startDesktopMcp: (host, port) => calls.push(['mcp-start', host, port]),
          stopDesktopMcp: async () => {
            calls.push('mcp-stop')
            if (teardown === 'main-quit') {
              await mcpStop.promise
            }
          }
        }
        providers.httpLog = { electronLog: { info() {}, warn() {}, error() {} } }
      })
      try {
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(await f.localApi.startExtensionApiServer()).toBe(27_100)
        expect(await f.localApi.startExtensionApiServer()).toBe(27_100)
        expect(calls.filter((call) => call === 'http-create')).toHaveLength(1)
        const q = f.queue.getDesktopTaskQueue()
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        const request = (
          method,
          path,
          body,
          authorization = '',
          remoteAddress = '127.0.0.1',
          host = '127.0.0.1:27100'
        ) =>
          new Promise((resolve) => {
            const req = new EventEmitter()
            Object.assign(req, {
              method,
              url: path,
              headers: { host, authorization },
              socket: { remoteAddress }
            })
            let status
            dispatch(req, {
              writeHead: (code) => {
                status = code
              },
              setHeader() {},
              end: (data) => resolve({ status, body: data ? JSON.parse(data) : null })
            })
            queueMicrotask(() => {
              if (body !== undefined) {
                req.emit(
                  'data',
                  Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
                )
              }
              req.emit('end')
            })
          })
        expect(await request('GET', '/automation/v1/health')).toEqual({
          status: 200,
          body: { ok: true, schemaVersion: '1.0.0', persistent: true }
        })
        expect((await request('GET', '/automation/v1/stats')).status).toBe(401)
        expect(
          (await request('GET', '/automation/v1/health', undefined, '', '192.0.2.1')).status
        ).toBe(403)
        expect(
          (await request('GET', '/automation/v1/health', undefined, '', '127.0.0.1', 'example.com'))
            .status
        ).toBe(403)
        const handshake = await request('POST', '/automation/v1/handshake', {})
        expect(handshake.status).toBe(200)
        expect(handshake.body.token).toMatch(/^[a-f0-9]{64}$/)
        const bearer = `Bearer ${handshake.body.token}`
        let subscriptions = 0
        let unsubscriptions = 0
        const subscribe = q.subscribe.bind(q)
        q.subscribe = (listener) => {
          subscriptions++
          const off = subscribe(listener)
          return () => {
            unsubscriptions++
            off()
          }
        }
        const frames = []
        const streamRequest = {
          method: 'GET',
          url: '/automation/v1/events',
          headers: { host: '127.0.0.1:27100', authorization: bearer },
          socket: { remoteAddress: '127.0.0.1' }
        }
        const stream = Object.assign(new EventEmitter(), streamRequest)
        let streamEnded = false
        dispatch(stream, {
          writeHead: (code) => expect(code).toBe(200),
          write: (frame) => frames.push(frame),
          end: () => {
            streamEnded = true
          }
        })
        expect(subscriptions).toBe(1)
        expect(frames).toEqual(['event: connected\ndata: {"ok":true}\n\n'])
        const disconnected = Object.assign(new EventEmitter(), streamRequest)
        const disconnectedFrames = []
        dispatch(disconnected, {
          writeHead: (code) => expect(code).toBe(200),
          write: (frame) => disconnectedFrames.push(frame),
          end() {}
        })
        expect(disconnectedFrames).toEqual(['event: connected\ndata: {"ok":true}\n\n'])
        disconnected.emit('close')
        await q.importCompleted({
          id: 'movie',
          input: { kind: 'video', url: 'https://example.com/movie', title: 'IPC media' },
          output: { filePath: '/fixture/movie.mp4' }
        })
        // The live peer receives the new snapshot. The disconnected response has
        // been removed from the actual local API's subscriber set.
        expect(disconnectedFrames).toEqual(['event: connected\ndata: {"ok":true}\n\n'])
        const detail = await request('POST', '/automation/v1/get', { id: 'movie' }, bearer)
        expect(detail.status).toBe(200)
        expect(detail.body.task).toEqual(JSON.parse(JSON.stringify(q.get('movie'))))
        expect(detail.body.projection.id).toBe('movie')
        const snapshots = frames
          .filter((frame) => frame.startsWith('event: snapshot-changed\n'))
          .map((frame) => JSON.parse(frame.split('\ndata: ')[1]))
        expect(
          snapshots.some((event) => event.task.id === 'movie' && event.projection.id === 'movie')
        ).toBe(true)
        expect((await f.channels.get('history.getHistory')({ sender: {} }))[0].id).toBe(
          detail.body.task.id
        )
        const listed = await request('POST', '/automation/v1/list', {}, bearer)
        expect(listed.body.tasks.map((entry) => entry.task.id)).toEqual(['movie'])
        const malformed = await request('POST', '/automation/v1/get', '{', bearer)
        expect(malformed.status).toBe(400)
        expect(await request('POST', '/automation/v1/unknown', {}, bearer)).toEqual({
          status: 404,
          body: { error: 'Unknown automation op: unknown' }
        })
        const removed = await request(
          'POST',
          '/automation/v1/removeFromHistory',
          { id: 'movie' },
          bearer
        )
        expect(removed).toEqual({ status: 200, body: { ok: true } })
        expect((await f.channels.get('history.getHistoryCount')({ sender: {} })).total).toBe(0)
        const inputUrl = 'https://fixture.invalid/movie'
        const knownKinds = [
          'video',
          'audio',
          'subtitles',
          'playlist',
          'instagram-profile-category',
          'pinterest-gallery',
          'vsco-gallery',
          'facebook-gallery',
          'social-media',
          'tiktok-photo',
          'threads-post',
          'threads-profile',
          'snapchat-media',
          'linkedin-media',
          'vk-media',
          'subscription-item',
          'yt-dlp-forward',
          'transcription',
          'conversion',
          'model-download'
        ]
        const cases = [
          ['absent URL', { kind: 'unknown' }],
          ['explicit undefined URL', { kind: 'unknown', url: undefined }],
          ...[null, '', 17, -17, false, true, [inputUrl], { href: inputUrl }].map((url) => [
            `URL ${JSON.stringify(url)}`,
            { kind: 'unknown', url }
          ]),
          ['NaN URL serialized by HTTP', { kind: 'unknown', url: Number.NaN }],
          ['infinite URL', '{"input":{"kind":"unknown","url":1e400}}'],
          [
            'retained URL object',
            '{"input":{"kind":"unknown","url":{"last":1e400,"__proto__":{"own":true},"first":-0}}}'
          ],
          ['numeric URL with known kind', { kind: 'video', url: 17 }],
          [
            'retained metadata',
            {
              kind: 'video',
              url: inputUrl,
              title: false,
              options: { tags: 'ab', startedAt: 0, description: { p: 1 }, sourceMediaKind: 'odd' }
            }
          ],
          ...[
            '',
            17,
            ['video'],
            [17],
            ['video', { retained: true }],
            null,
            false,
            { typed: false },
            undefined
          ].map((kind) => [`kind ${JSON.stringify(kind)}`, { kind, url: inputUrl }]),
          ['infinite kind', '{"input":{"kind":1e400,"url":"https://fixture.invalid/movie"}}'],
          ...knownKinds.map((kind) => [`known kind ${kind}`, { kind, url: inputUrl }]),
          [
            'numeric parent',
            '{"input":{"kind":"video","url":"https://fixture.invalid/movie"},"parentId":17}'
          ],
          ['null input', null],
          ['boolean input', true],
          ['array input', []]
        ]
        const ordered = (value) => {
          if (Array.isArray(value)) {
            return ['array', value.map(ordered)]
          }
          if (value !== null && typeof value === 'object') {
            return ['object', Reflect.ownKeys(value).map((key) => [key, ordered(value[key])])]
          }
          return ['value', value]
        }
        const observeRow = (row, task) => {
          const { createdAt, enteredStatusAt, input } = task
          const startedAt = input.options?.startedAt
          return Reflect.ownKeys(row).map((key) => {
            const value = row[key]
            if (key === 'id' && value === task.id) {
              return [key, '$id']
            }
            if (key === 'createdAt' && value === createdAt) {
              return [key, '$created']
            }
            if (key === 'startedAt' && value === startedAt && value > 0) {
              return [key, '$started']
            }
            if (key === 'completedAt' && value === enteredStatusAt) {
              return [key, '$terminal']
            }
            if (key === 'downloadedAt' && value === (startedAt ?? createdAt)) {
              return [key, '$downloaded']
            }
            return [key, ordered(value)]
          })
        }
        const history = []
        const historyRpcs = compareRpc
          ? nativeRequire('../src/shared/History.rpc.ts').HistoryRpcs
          : undefined
        // Keep the History matrix with the direct fixture. The main-quit
        // variant continues to exercise the original teardown and restart path.
        for (const [label, input] of teardown === 'direct' ? cases : []) {
          const admission =
            label === 'explicit undefined URL'
              ? { status: 200, body: await q.add({ input }) }
              : await request(
                  'POST',
                  '/automation/v1/add',
                  typeof input === 'string' ? input : { input },
                  bearer
                )
          if (admission.status !== 200) {
            history.push({ label, admission })
            continue
          }
          const { id } = admission.body
          expect(typeof id).toBe('string')
          expect(await request('POST', '/automation/v1/cancel', { id }, bearer)).toEqual({
            status: 200,
            body: { ok: true }
          })
          const task = q.get(id)
          expect(task.status).toBe('cancelled')
          const detailRead = f.channels.get('history.getHistoryById')({ sender: {} }, id)
          expect(typeof detailRead.then).toBe('function')
          const detail = await detailRead.then(
            (row) => observeRow(row, task),
            (error) => ({ error: error.message })
          )
          const list = await Promise.resolve()
            .then(() => f.channels.get('history.getHistory')({ sender: {} }))
            .then(
              (rows) => rows.map((row) => observeRow(row, task)),
              (error) => ({ error: error.message })
            )
          let rpc = { detail, list }
          if (historyRpcs) {
            rpc = await Effect.runPromise(
              Effect.scoped(
                Effect.gen(function* () {
                  const operations = yield* f.operationsOwner.makeOperations({
                    reserve: () => true,
                    release() {}
                  })
                  const handlers = yield* f.historyRpc
                    .makeHistoryRpcHandlers({
                      operations,
                      originAccount: 'automation-history',
                      subscriptions: {
                        bindOptional: () => Effect.succeed(undefined),
                        requireFamily: () => Effect.void
                      }
                    })
                    .pipe(Effect.provide(f.historySupplier.historySupplierLayer))
                  const roundTrip = (tag, payload) =>
                    Effect.gen(function* () {
                      const codec = RpcSerialization.json.codecFor(
                        historyRpcs.requests.get(tag).successSchema
                      )
                      const completion = yield* handlers[tag](payload)
                      const encoded = yield* S.encodeUnknownEffect(codec)(completion)
                      return (yield* S.decodeUnknownEffect(codec)(
                        JSON.parse(JSON.stringify(encoded))
                      )).exit
                    })
                  const detailReply = yield* roundTrip('History.GetHistoryById', { id })
                  const listReply = yield* roundTrip('History.GetHistory', { token: {} })
                  yield* operations.drain
                  return {
                    detail:
                      detailReply._tag === 'Success'
                        ? observeRow(detailReply.value, task)
                        : detailReply,
                    list:
                      listReply._tag === 'Success'
                        ? listReply.value.map((row) => observeRow(row, task))
                        : listReply
                  }
                })
              )
            )
          }
          history.push({ label, inputOwnUrl: Object.hasOwn(task.input, 'url'), detail, list, rpc })
          expect(await request('POST', '/automation/v1/removeFromHistory', { id }, bearer)).toEqual(
            {
              status: 200,
              body: { ok: true }
            }
          )
        }
        if (teardown === 'direct') {
          await f.localApi.stopExtensionApiServer()
        } else {
          const foundation = Promise.withResolvers()
          f.foundationDisposal.registerFoundationDisposal(() => {
            calls.push('foundation-close')
            return foundation.promise
          })
          const source = revision
            ? frozenBlob(revision, 'apps/desktop/src/main/index.ts')
            : readFileSync(resolve(root, 'index.ts'), 'utf8')
          const start = source.indexOf("app.on('before-quit'")
          const end = source.indexOf('// In this file you can include', start)
          expect(start).toBeGreaterThan(-1)
          expect(end).toBeGreaterThan(start)
          const app = new EventEmitter()
          const emitBefore = () => {
            let prevented = false
            app.emit('before-quit', {
              preventDefault: () => {
                prevented = true
              }
            })
            return prevented
          }
          app.quit = () => {
            calls.push('app-quit')
            if (!emitBefore()) {
              app.emit('will-quit')
              calls.push('will-quit-returned')
            }
          }
          const bindings = {
            app,
            ...f.quit,
            isRendererUnresponsive: false,
            mainWindow: {},
            isRendererUnavailable: () => false,
            deferAppQuitIfNeeded: () => false,
            stopYtDlpKernelService: () => calls.push('kernel-stop'),
            downloadEngine: { flushDownloadSession: () => calls.push('session-flush') },
            stopPlayerHost: async () => {
              calls.push('player-stop')
            },
            destroyShareCaptureWindow: () => calls.push('capture-destroy'),
            destroyTray: () => calls.push('tray-destroy'),
            stopExtensionApiServer: () => {
              const stopped = f.localApi.stopExtensionApiServer()
              stopped.then(apiStopped.resolve, apiStopped.reject)
              return stopped
            },
            stopDesktopSubscriptions: async () => {
              calls.push('subscriptions-stop')
            },
            log: { warn: (...args) => calls.push(['warn', ...args]) },
            settingsManager: { get: () => false },
            process: { platform: 'linux' },
            BrowserWindow: { getAllWindows: () => [] },
            isAppWindow: () => true
          }
          runInThisContext(
            `(function({${Object.keys(bindings).join(',')}}){${source.slice(start, end)}\n})`
          )(bindings)
          expect(emitBefore()).toBe(true)
          const preparation = f.quit.prepareAppQuit()
          expect(f.quit.prepareAppQuit()).toBe(preparation)
          // The foundation gate is part of the real preparation owner; HTTP remains live meanwhile.
          expect((await request('GET', '/automation/v1/stats', undefined, bearer)).status).toBe(200)
          expect(calls).not.toContain('http-close')
          foundation.resolve()
          await preparation
          expect(f.quit.isAppQuitPrepared()).toBe(true)
          expect(calls).toContain('will-quit-returned')
          expect(calls).toContain('mcp-stop')
          expect(calls).not.toContain('http-close')
          expect(streamEnded).toBe(false)
          expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
          mcpStop.resolve()
          await apiStopped.promise
          expect(calls.indexOf('foundation-close')).toBeLessThan(calls.indexOf('app-quit'))
          expect(calls.indexOf('will-quit-returned')).toBeLessThan(calls.indexOf('http-close'))
        }
        expect(unsubscriptions).toBe(1)
        expect(streamEnded).toBe(true)
        const stoppedCalls = [...calls]
        await f.localApi.stopExtensionApiServer()
        expect(calls).toEqual(stoppedCalls)
        const cleanup = [
          'mcp-stop',
          'http-close',
          'overviews-clear',
          'chats-clear',
          'transcripts-clear',
          'cookies-clear',
          'descriptor-remove'
        ]
        expect(calls.filter((call) => cleanup.includes(call))).toEqual([
          'mcp-stop',
          'http-close',
          'overviews-clear',
          'chats-clear',
          'transcripts-clear',
          'cookies-clear',
          'descriptor-remove'
        ])
        expect(f.queue.getDesktopTaskQueue()).toBe(q)
        expect(await f.localApi.startExtensionApiServer()).toBe(27_100)
        expect((await request('GET', '/automation/v1/stats', undefined, bearer)).status).toBe(401)
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts().routers).toBe(1)
        return {
          calls,
          detail: {
            id: detail.body.task.id,
            title: detail.body.task.input.title,
            status: detail.body.task.status
          },
          removed,
          history
        }
      } finally {
        mcpStop.resolve()
        await f.localApi.stopExtensionApiServer()
        await f.close()
      }
    }
    const { history: baseHistory, ...base } = await run('f28d553c')
    const { history, ...candidate } = await run()
    expect(candidate).toEqual(base)
    expect(history.map(({ label }) => label)).toEqual(baseHistory.map(({ label }) => label))
    for (const [index, row] of history.entries()) {
      expect.soft(row, row.label).toStrictEqual(baseHistory[index])
    }
  })
}

for (const outcome of ['success', 'missing', 'failure', 'cancelled']) {
  test(`activated router ASR executor keeps model progress and cleanup on ${outcome}`, async () => {
    const run = async (revision) => {
      const calls = []
      let notify
      let release
      let entered
      const phase = new Promise((resolve) => {
        entered = resolve
      })
      const held = new Promise((resolve) => {
        release = resolve
      })
      const modelFailure = 'fixture model failure'
      const models = {
        subscribe(callback) {
          calls.push(['subscribe'])
          notify = callback
          return () => calls.push(['unsubscribe'])
        },
        async ensureReady(options) {
          calls.push(['ensure', options])
          entered()
          await held
          if (outcome === 'failure') {
            throw modelFailure
          }
        },
        status(...args) {
          calls.push(['status', ...args])
          return {
            ready: outcome !== 'missing',
            bytes: 42,
            files: [{ present: true, bytes: 42, path: '/fixture/asr.onnx' }]
          }
        },
        cancelDownload(tier) {
          calls.push(['cancel', tier])
          release()
        }
      }
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [['asrExecutor', './lib/asr-model-executor']]
        providers.extraFiles = { 'lib/asr-model-executor': null }
        if (!revision) {
          providers.extraEntries.push(['nativeAsrExecutor', './lib/legacy/AsrModelExecutor.entry'])
          providers.extraFiles['lib/legacy/AsrModelExecutor.entry'] = null
        }
        providers.transcript.getModelManager = () => {
          calls.push(['models'])
          return models
        }
      })
      try {
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(calls).toEqual([])
        const q = f.queue.getDesktopTaskQueue()
        const executor = f.routerInputs[0].byKind['model-download']
        expect(executor).toBeInstanceOf(
          revision ? f.asrExecutor.AsrModelExecutor : f.nativeAsrExecutor.DesktopAsrModelExecutor
        )
        expect(f.routerInputs).toHaveLength(1)
        let finish
        const finished = new Promise((resolve) => {
          finish = resolve
        })
        const execution = executor.run(
          {
            taskId: 'model',
            attemptId: 'attempt',
            input: { kind: 'model-download', options: { asrTier: 'minimal' } }
          },
          {
            onStd: (event) => calls.push(['std', event.line]),
            onProgress: (event) =>
              calls.push(['progress', event.progress.bytesDownloaded, event.progress.bytesTotal]),
            onFinish: (event) => {
              calls.push(['finish', event.result, event.stdoutTail, event.stderrTail])
              finish(event)
            }
          }
        )
        await phase
        notify({
          downloads: [
            { tier: 'minimal', received: 3, total: 20 },
            { tier: 'minimal', received: 4, total: null },
            { tier: 'quality', received: 99, total: 99 }
          ]
        })
        expect(calls.at(-1)).toEqual(['progress', 7, null])
        let cancellation
        if (outcome === 'cancelled') {
          cancellation = execution.cancel()
        } else {
          release()
        }
        const terminal = await finished
        await cancellation
        expect(terminal.result.type).toBe(
          outcome === 'success' ? 'success' : outcome === 'cancelled' ? 'cancelled' : 'error'
        )
        if (outcome === 'missing') {
          expect(terminal.result.error.category).toBe('output-missing')
        }
        expect(calls.filter((entry) => entry[0] === 'unsubscribe')).toHaveLength(1)
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts().legacyQueues).toBe(revision ? 1 : 0)
        return calls
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

for (const outcome of ['success', 'empty', 'failure', 'cancelled', 'error-close']) {
  test(`activated router transform executor preserves process progress and atomic publication on ${outcome}`, async () => {
    const run = async (revision) => {
      const calls = []
      const selected = []
      const timers = new Map()
      let timerId = 0
      let child
      let spawned
      let cleaned
      let cleanup = new Promise((resolve) => {
        cleaned = resolve
      })
      let phase = new Promise((resolve) => {
        spawned = resolve
      })
      const f = await graph(revision, true, (providers) => {
        providers.observeCoalescer = (options) => selected.push(options)
        providers.setTimeout = (callback, interval) => {
          const id = ++timerId
          calls.push(['timer', id, interval])
          timers.set(id, { callback, interval })
          return id
        }
        providers.clearTimeout = (id) => {
          calls.push(['clear-timer', id])
          timers.delete(id)
        }
        providers.extraEntries = [['transformExecutor', './lib/media-transform-executor']]
        providers.extraFiles = { 'lib/media-transform-executor': null, 'lib/media-probe': 'probe' }
        providers.extraModules = {
          'node:fs/promises': 'filePromises',
          'node:child_process': 'childProcess'
        }
        providers.managers.ffmpegManager.ensureInitialized = async () => {
          calls.push(['ffmpeg'])
          return '/fixture/ffmpeg'
        }
        providers.filePromises = {
          lstat: async (file) => {
            calls.push(['lstat', file])
            return {
              isFile: () => true,
              size: outcome === 'empty' && file.endsWith('output.mp3') ? 0 : 42
            }
          },
          mkdir: async (...args) => calls.push(['mkdir', ...args]),
          mkdtemp: async (prefix) => {
            calls.push(['mkdtemp', prefix])
            return `${prefix}fixture`
          },
          link: async (...args) => calls.push(['link', ...args]),
          rm: async (...args) => {
            calls.push(['rm', ...args])
            cleaned()
          }
        }
        providers.probe = {
          probeLocalMedia: async (file, signal) => {
            signal.throwIfAborted()
            calls.push(['probe', file])
            return { format: { duration: '12' }, streams: [{ codec_type: 'audio' }] }
          }
        }
        providers.childProcess = {
          execFile: () => {
            throw new Error('Unexpected media process in transform fixture')
          },
          spawn: (binary, args, options) => {
            calls.push(['spawn', binary, args, options])
            child = new EventEmitter()
            child.stdout = new EventEmitter()
            child.stderr = new EventEmitter()
            child.kill = (signal) => {
              calls.push(['kill', signal])
              child.emit('close', null, signal)
              return true
            }
            // No OS process is created; the real executor owns all listeners and cleanup.
            spawned()
            return child
          }
        }
      })
      try {
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(calls).toEqual([])
        expect(selected).toHaveLength(0)
        const q = f.queue.getDesktopTaskQueue()
        const executor = f.routerInputs[0].byKind.conversion
        expect(executor).toBeInstanceOf(f.transformExecutor.MediaTransformExecutor)
        expect(f.routerInputs).toHaveLength(1)
        for (let attempt = 1; attempt <= 2; attempt++) {
          if (attempt === 2) {
            cleanup = new Promise((resolve) => {
              cleaned = resolve
            })
            phase = new Promise((resolve) => {
              spawned = resolve
            })
          }
          expect(selected).toHaveLength(revision ? 0 : attempt - 1)
          let finish
          const finished = new Promise((resolve) => {
            finish = resolve
          })
          const execution = executor.run(
            {
              taskId: 'conversion',
              attemptId: 'attempt',
              input: {
                kind: 'conversion',
                options: {
                  sourceFilePath: '/fixture/movie.mp4',
                  outputDirectory: '/fixture/output',
                  transform: { parentId: 'movie', format: 'mp3', durationSeconds: 12 }
                }
              }
            },
            {
              onSpawn: (event) => calls.push(['spawn-event', event.kind]),
              onStd: (event) => calls.push(['std', event.stream, event.line]),
              onProgress: (event) =>
                calls.push(['progress', event.enteredProcessing, event.progress.percent]),
              onFinish: (event) => {
                calls.push(['finish', event.result, event.stdoutTail, event.stderrTail])
                finish(event)
              }
            }
          )
          await phase
          child.emit('spawn')
          expect(selected).toHaveLength(revision ? 0 : attempt)
          expect(timers.size).toBe(1)
          child.stdout.emit('data', Buffer.from('out_time_us=1000000\n'))
          child.stdout.emit('data', Buffer.from('out_time_us=3000000\n'))
          expect(timers.size).toBe(2)
          const pending = [...timers].find(([, timer]) => timer.interval === 250)
          expect(pending).toBeDefined()
          timers.delete(pending[0])
          pending[1].callback()
          expect(timers.size).toBe(1)
          child.stdout.emit('data', Buffer.from('out_time_us=6000000\n'))
          expect(timers.size).toBe(2)
          child.stderr.emit('data', Buffer.from('fixture progress'))
          let cancellation
          if (outcome === 'cancelled') {
            cancellation = execution.cancel()
          } else {
            if (outcome === 'error-close') {
              child.emit('error', new Error('fixture process error'))
              expect(timers.size).toBe(0)
            }
            child.emit('close', outcome === 'failure' ? 1 : 0, null)
          }
          const terminal = await finished
          await cancellation
          await cleanup
          expect(terminal.result.type).toBe(
            outcome === 'success' ? 'success' : outcome === 'cancelled' ? 'cancelled' : 'error'
          )
          expect(calls.filter((entry) => entry[0] === 'rm')).toHaveLength(attempt)
          expect(calls.filter((entry) => entry[0] === 'link')).toHaveLength(
            outcome === 'success' ? attempt : 0
          )
          expect(calls.filter((entry) => entry[0] === 'progress')).toEqual(
            Array.from({ length: attempt }, () =>
              outcome === 'error-close'
                ? [['progress', true, 0.25]]
                : [
                    ['progress', true, 0.25],
                    ['progress', true, 0.5]
                  ]
            ).flat()
          )
          expect(timers.size).toBe(0)
          expect(selected).toHaveLength(revision ? 0 : attempt)
          if (outcome === 'success') {
            expect(terminal.result.output).toEqual({
              filePath: '/fixture/output/conversion.mp3',
              size: 42,
              durationMs: 12_000,
              sha256: null
            })
          }
          expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        }
        return calls
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

for (const platform of ['threads', 'x', 'instagram']) {
  test(`activated profile subscription ${platform} borrows the raw mapper and published queue`, async () => {
    const run = async (revision) => {
      const calls = []
      let socialOptions
      let socialInstance
      let rawInspector
      let q
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [
          ['profiles', './lib/profile-subscriptions'],
          ['socialProfiles', './lib/social-profile-manager']
        ]
        providers.extraModules = {
          '@vidbee/downloader-core-legacy/social-profile-manager': 'socialManager',
          '@vidbee/downloader-core-legacy/instagram-profile': 'instagramDownload'
        }
        providers.socialManager = {
          SocialProfileManager: class {
            constructor(options) {
              socialOptions = options
              socialInstance = this
              calls.push(['social-create'])
            }
            async mapAndWait(...args) {
              calls.push([
                'map',
                args[0],
                args[1],
                args[2],
                args[3].incremental,
                args[3].signal.aborted
              ])
              return {
                categories: {
                  tweets: {
                    state: 'complete',
                    items: [
                      { id: 'post', url: 'https://x.com/fixture/status/123', title: ' Post ' }
                    ]
                  }
                }
              }
            }
          }
        }
        providers.social.downloadSocialMedia = async (queue, input, batch) => {
          expect(queue).toBe(q)
          calls.push(['social-download', input, batch])
          return { ids: ['social-task'] }
        }
        providers.instagramDownload = {
          enqueueInstagramProfileDownload: async (input) => {
            expect(input.queue).toBe(q)
            expect(input.inspector).toBe(rawInspector)
            calls.push([
              'instagram-download',
              input.input,
              input.defaultDownloadDir,
              input.batch,
              input.priority
            ])
            return { tasks: [{ downloadId: 'instagram-task' }] }
          }
        }
      })
      try {
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(calls).toEqual([])
        const social = f.socialProfiles.getSocialProfileManager()
        expect(f.socialProfiles.getSocialProfileManager()).toBe(social)
        expect(social).toBe(socialInstance)
        expect(socialOptions.runtime.admission).toBe(f.queue.sourceAdmission)
        expect(socialOptions.resolveYtDlpPath()).toBe('/fixture/ytdlp')
        expect(socialOptions.runtime.resolveBinaryPath()).toBe('/fixture/gallery')
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        q = f.queue.getDesktopTaskQueue()
        rawInspector = f.queue.getDesktopInstagramProfileInspector()
        const url =
          platform === 'instagram'
            ? 'https://www.instagram.com/p/fixture/'
            : platform === 'x'
              ? 'https://x.com/fixture/status/123'
              : 'https://www.threads.com/@fixture/post/ABCDE'
        rawInspector.get = () => ({
          inspection: { categories: [{ category: 'posts', items: [{ id: 'post-ref', url }] }] }
        })
        rawInspector.inspect = async (source, settings, categories) => {
          calls.push(['inspect', source, settings, categories])
          return {
            profile: { username: 'fixture', displayName: 'Fixture' },
            categories: [{ category: 'posts', items: [{ id: 'post-ref', url, title: ' Post ' }] }]
          }
        }
        const settings = { maxConcurrentDownloads: 2 }
        const deps = {
          queue: () => f.queue.getDesktopTaskQueue(),
          socialProfiles: () => f.socialProfiles.getSocialProfileManager(),
          instagram: () => f.queue.getDesktopInstagramProfileInspector(),
          settings: () => settings,
          defaultDownloadDir: () => '/fixture/downloads'
        }
        const subscription = {
          id: 'subscription',
          platform,
          sourceUrl:
            platform === 'instagram'
              ? 'https://www.instagram.com/fixture/'
              : 'https://x.com/fixture',
          title: 'Fixture',
          profileOwner: 'fixture',
          tags: [platform, 'saved'],
          categories: platform === 'instagram' ? ['posts'] : ['posts-with-media']
        }
        if (platform !== 'threads') {
          const feed = await f.profiles
            .createDesktopProfileFetcher(deps)
            .fetch(subscription, new AbortController().signal)
          expect(feed.items[0]).toMatchObject({ url, title: 'Post' })
        }
        const added = []
        const add = q.add.bind(q)
        q.add = (request) => {
          added.push(request)
          return add(request)
        }
        const id = await f.profiles.enqueueProfileSubscriptionItem(deps, {
          subscription,
          item: { id: platform === 'instagram' ? `posts:${url}` : 'post', url, title: 'Post' },
          trigger: 'auto',
          batch: { id: 'batch', title: 'Batch' }
        })
        if (platform === 'threads') {
          expect(q.get(id)).toMatchObject({
            id,
            groupKey: 'subscription',
            priority: 10,
            input: {
              url,
              subscriptionId: 'subscription',
              options: {
                settings,
                tags: ['threads', 'saved'],
                origin: 'subscription',
                batchId: 'batch',
                downloadPath: '/fixture/downloads'
              }
            }
          })
          expect(added).toHaveLength(1)
          expect(added[0].input.options.settings).toBe(settings)
        } else {
          expect(id).toBe(`${platform === 'x' ? 'social' : 'instagram'}-task`)
        }
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts().routers).toBe(1)
        expect(calls.filter((entry) => entry[0] === 'social-create')).toHaveLength(1)
        return calls
      } finally {
        await f.close()
      }
    }
    const observed = await run()
    const baseline = await run('f28d553c')
    if (platform === 'x') {
      const [, request] = baseline.find(([name]) => name === 'social-download')
      request.sourceContext = { version: 1, site: 'x', account: 'https://x.com/fixture' }
    }
    expect(observed).toEqual(baseline)
  })
}

// Use a separate client RpcClient module, as in server-integration-i2, so a
// same-process fixture cannot inherit the server request's fiber-local context.
const protocolClient = () => {
  const clientFile = nativeRequire.resolve('effect/rpc/RpcClient')
  const isolated = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    transformSync(readFileSync(clientFile, 'utf8'), { loader: 'js', format: 'cjs' }).code
  )(isolated, isolated.exports, createRequire(clientFile))
  const protocolFile = resolve('apps/desktop/src/renderer/src/transport/ElectronRpcClient.layer.ts')
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    transformSync(readFileSync(protocolFile, 'utf8'), { loader: 'ts', format: 'cjs' }).code
  )(module, module.exports, (id) =>
    id === 'effect/rpc/RpcClient' ? isolated.exports : createRequire(protocolFile)(id)
  )
  return module.exports.makeClientProtocol()
}

// Boots the real foundation and drives five streams; on its own it takes 3-5 s, so shared-host load pushes it past the 5 s default.
const FIVE_STREAMS_TEST_TIMEOUT_MS = 60_000

test('activated default foundation and Downloads protocol shares the installed queue through serialized calls and five streams', {
  timeout: FIVE_STREAMS_TEST_TIMEOUT_MS
}, async () => {
  const Deferred = await import('effect/Deferred')
  const Exit = await import('effect/Exit')
  const Fiber = await import('effect/Fiber')
  const Layer = await import('effect/Layer')
  const Stream = await import('effect/Stream')
  const { runFoundationServer } = await import('../src/main/FoundationServer.entry.ts')
  const { makeAdmission } = await import('../src/main/ipc/ElectronRpcAdmission.service.ts')
  const { makeOperations } = await import('../src/main/runtime/ApplicationOperations.layer.ts')
  const { ApplicationOperations } = await import(
    '../src/main/runtime/ApplicationOperations.service.ts'
  )
  const { DesktopApp } = await import('../src/main/App.service.ts')
  const { DesktopSettings } = await import('../src/main/Settings.service.ts')
  const { DesktopWindow } = await import('../src/main/Window.service.ts')
  const { DesktopMetadata } = await import('../src/main/lib/DesktopMetadata.service.ts')
  const { makeFoundationEvents } = await import('../src/main/FoundationEvents.service.ts')
  const { FoundationRpcs } = await import('../src/shared/Foundation.rpc.ts')
  const { DownloadsRpcs } = await import('../src/shared/Downloads.rpc.ts')
  const { carry } = await import('../src/main/lib/MediaFiles.driver.ts')
  const { LegacyOwnerRejection } = await import('../src/main/lib/LegacyOwnerRejection.model.ts')
  const { makeRetentionLedger } = await import('../src/renderer/src/transport/ElectronRpc.model.ts')
  const { DesktopRpcConnection } = await import(
    '../src/renderer/src/transport/ElectronRpcClient.layer.ts'
  )
  const originalNow = Date.now
  Date.now = () => 1000
  const run = async (revision) => {
    const boundaryCalls = []
    let metadataSuccess = false
    const videoInfo = { id: 'fixture-video', title: 'Fixture video', formats: [] }
    const playlistInfo = {
      id: 'fixture-playlist',
      title: 'Fixture playlist',
      entryCount: 2,
      entries: [
        { id: 'first', title: 'First', url: 'https://example.com/first', index: 1 },
        { id: 'second', title: 'Second', url: 'https://example.com/second', index: 2 }
      ]
    }
    let profileOutcome = 'throw'
    let failureKind = 'error'
    const failureValue = (message) =>
      ({
        error: new Error(message),
        string: message,
        object: Object.freeze({ reason: message }),
        symbol: Symbol(message)
      })[failureKind]
    const browserCalls = []
    const loginChildren = []
    let browserAvailable = true
    let spawnFailure = false
    let entropy = 0
    const privateProfile = {
      username: 'fixture',
      profileUrl: 'https://onlyfans.com/fixture',
      state: 'complete',
      updatedAt: 1000,
      pages: 1,
      items: [
        { id: '123', postId: '456', category: 'videos', state: 'available', downloaded: false }
      ]
    }
    const mappedProfile = {
      profileUrl: 'https://x.com/fixture',
      platform: 'x',
      owner: 'fixture',
      updatedAt: 1000,
      categories: { tweets: { state: 'complete', items: [] } }
    }
    const inspection = {
      inspectionId: 'fixture',
      expiresAt: 2000,
      complete: true,
      profile: { username: 'fixture', profileUrl: 'https://www.instagram.com/fixture/' },
      categories: [
        {
          category: 'posts',
          state: 'ready',
          sourceCount: 1,
          assetCount: 2,
          items: [{ id: '123', url: 'https://www.instagram.com/p/fixture/', assetCount: 2 }]
        }
      ],
      totalSourceCount: 1,
      totalAssetCount: 2
    }
    const providerResults = {
      'fansly.command': { ...privateProfile, profileUrl: 'https://fansly.com/fixture' },
      'fansly.list': [{ ...privateProfile, profileUrl: 'https://fansly.com/fixture' }],
      'fansly.enqueue': { count: 2 },
      'onlyFans.command': privateProfile,
      'onlyFans.list': [privateProfile],
      'onlyFans.enqueue': { count: 3 },
      'social.get': mappedProfile,
      'social.list': [mappedProfile],
      'social.map': mappedProfile,
      'social.stop': mappedProfile,
      'social.preview': {
        source: {
          platform: 'x',
          url: 'https://x.com/fixture',
          kind: 'profile',
          category: 'tweets',
          owner: 'fixture',
          supportsThread: true,
          requiresAuth: true,
          categories: []
        },
        preview: { posts: 1, images: 0, videos: 2, limited: false }
      },
      'social.download': { groupId: 'fixture-group', ids: ['social-1', 'social-2'] },
      'instagram.cancel': true,
      'instagram.list': [
        {
          inspectionId: inspection.inspectionId,
          profile: inspection.profile,
          totalSourceCount: 1,
          totalAssetCount: 2
        }
      ],
      'instagram.inspect': inspection,
      'instagram.download': {
        groupId: 'fixture-instagram',
        username: 'fixture',
        totalSourceCount: 1,
        totalAssetCount: 2,
        tasks: [{ downloadId: 'instagram-1', category: 'posts', sourceCount: 1, assetCount: 2 }]
      }
    }
    let selectedQueue
    const denied = (name, receiver, args) => {
      boundaryCalls.push([
        name,
        name.endsWith('.enqueue')
          ? args.slice(1)
          : name === 'social.preview'
            ? [args[0], args[2]]
            : args
      ])
      if (name.endsWith('.enqueue')) {
        expect(args[0]).toBe(selectedQueue)
      }
      const family = name.split('.')[0]
      if (['onlyFans', 'fansly', 'instagram'].includes(family) && name !== 'instagram.download') {
        expect(receiver).toBe(f.raw[family])
      }
      if (profileOutcome === 'success') {
        return [
          'social.get',
          'social.list',
          'social.map',
          'instagram.cancel',
          'fansly.list',
          'onlyFans.list',
          'instagram.list'
        ].includes(name)
          ? providerResults[name]
          : Promise.resolve(providerResults[name])
      }
      if (profileOutcome === 'reject') {
        return Promise.reject(failureValue(`protocol rejection ${name}`))
      }
      throw failureValue(`protocol boundary ${name}`)
    }
    const f = await graph(revision, true, (providers) => {
      providers.settings.settingsManager.getAll = () => ({ downloadPath: '/fixture/downloads' })
      for (const [key, family, exportName] of [
        ['onlyFans', 'onlyFans', 'OnlyFansProfiles'],
        ['fansly', 'fansly', 'FanslyProfiles'],
        ['downloader', 'instagram', 'InstagramProfileInspector']
      ]) {
        const Original = providers[key][exportName]
        providers[key][exportName] = class extends Original {
          command(...args) {
            return denied(`${family}.command`, this, args)
          }
          list(...args) {
            return denied(`${family}.list`, this, args)
          }
          enqueue(...args) {
            return denied(`${family}.enqueue`, this, args)
          }
          cancel(...args) {
            return denied(`${family}.cancel`, this, args)
          }
          inspect(...args) {
            return denied(`${family}.inspect`, this, args)
          }
          // The candidate's mapping-job listing reads the Instagram inspector's jobs; the git
          // base never calls it.
          jobs() {
            return []
          }
        }
      }
      providers.extraModules = {
        '@vidbee/downloader-core-legacy/social-profile-manager': 'protocolSocial',
        'node:child_process': 'loginProcess',
        'node:crypto': 'protocolEntropy'
      }
      // Pin public admission ids only; internal queue/attempt entropy keeps its own provider.
      providers.externalImport = ({ path, importer }) =>
        path === 'node:crypto' &&
        !/\/(?:download-facade|DownloadsFacade\.entry)\.ts$/.test(importer)
      providers.protocolEntropy = {
        ...nativeRequire('node:crypto'),
        randomUUID: () => `protocol-uuid-${++entropy}`
      }
      providers.capture.resolveBrowserExecutable = (browser) => {
        browserCalls.push(['resolve', browser])
        return browserAvailable ? '/fixture/chrome' : null
      }
      providers.loginProcess = {
        ...nativeRequire('node:child_process'),
        spawnSync: (command, args, options) => {
          expect(command).toBe('which')
          expect(args).toEqual(['kwallet-query'])
          expect(options).toEqual({ stdio: 'ignore' })
          browserCalls.push(['keyring'])
          return { status: 0 }
        },
        spawn: (executable, args, options) => {
          browserCalls.push(['spawn', executable, args, options])
          const child = new EventEmitter()
          child.exitCode = null
          child.signalCode = null
          loginChildren.push(child)
          queueMicrotask(() =>
            child.emit(spawnFailure ? 'error' : 'spawn', new Error('fixture login spawn'))
          )
          return child
        }
      }
      providers.protocolSocial = {
        SocialProfileManager: class {
          constructor(options) {
            expect(options.runtime.admission).toBe(f.queue.sourceAdmission)
          }
          get(...args) {
            return denied('social.get', this, args)
          }
          list(...args) {
            return denied('social.list', this, args)
          }
          map(...args) {
            return denied('social.map', this, args)
          }
          stop(...args) {
            return denied('social.stop', this, args)
          }
          // The candidate's mapping-job listing reads this; the git base never calls it.
          jobs() {
            return []
          }
        }
      }
      providers.social.previewSocialMedia = (...args) => denied('social.preview', undefined, args)
      providers.social.downloadSocialMedia = (queue, ...args) => {
        expect(queue).toBe(selectedQueue)
        return denied('social.download', undefined, args)
      }
      providers.downloader.expandTikTokShortLink = async (url) => url
      providers.downloader.enqueueInstagramProfileDownload = (input) => {
        expect(input.queue).toBe(selectedQueue)
        expect(input.inspector).toBe(f.raw.instagram)
        return denied('instagram.download', undefined, [input.input])
      }
      const Router = providers.queue.ExecutorRouter
      providers.queue.ExecutorRouter = class extends Router {
        run(context, events) {
          const cancel = async () =>
            events.onFinish({
              taskId: context.taskId,
              attemptId: context.attemptId,
              result: { type: 'cancelled' },
              closedAt: Date.now(),
              stdoutTail: '',
              stderrTail: ''
            })
          return { cancel, pause: cancel }
        }
      }
      providers.extraEntries = [
        ['facadeHosts', './lib/legacy/DownloadsFacade.entry'],
        ['streamEngine', './lib/legacy/download-facade'],
        ['downloadsLayer', './lib/Downloads.layer'],
        ['deeplinks', './lib/legacy/DownloadsDeeplink.entry']
      ]
    })
    try {
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      const q = f.queue.getDesktopTaskQueue()
      selectedQueue = q
      await f.queue.startDesktopTaskQueue()
      await q.add({
        id: 'protocol-task',
        input: { kind: 'video', url: 'https://example.com/movie', title: 'Movie' }
      })
      const frames = []
      const replies = []
      const payloadCases = new Map()
      const registered = []
      await Effect.runPromise(
        Effect.scoped(
          Effect.fnUntraced(function* () {
            const admission = makeAdmission()
            admission.connectNow('document', 'window')
            const operations = yield* makeOperations(admission.operationAccount)
            const failed = Effect.die(new Error('Unexercised foundation fixture'))
            const fake = new Proxy(
              {},
              {
                get: (_target, name) =>
                  name === 'getPlatform'
                    ? Effect.succeed('fixture')
                    : name === 'getVersion'
                      ? Effect.succeed('1.0.0')
                      : () => failed
              }
            )
            const downloads = f.downloadsLayer.layer.pipe(
              Layer.provide(f.facadeHosts.facadeHostLayer),
              Layer.provide(
                Layer.succeed(DesktopMetadata, {
                  fetchVideoInfo: () =>
                    metadataSuccess
                      ? Effect.succeed(videoInfo)
                      : Effect.fail(
                          carry(
                            'DesktopMetadata.fetchVideoInfo',
                            new Error('fixture metadata denied')
                          )
                        ),
                  fetchVideoInfoWithCommand: () =>
                    metadataSuccess
                      ? Effect.succeed({ info: videoInfo, ytDlpCommand: 'fixture --dump-json' })
                      : Effect.fail(
                          carry(
                            'DesktopMetadata.fetchVideoInfoWithCommand',
                            new Error('fixture command denied')
                          )
                        ),
                  fetchPlaylistInfo: () =>
                    metadataSuccess
                      ? Effect.succeed(playlistInfo)
                      : Effect.fail(
                          carry(
                            'DesktopMetadata.fetchPlaylistInfo',
                            new Error('fixture playlist denied')
                          )
                        ),
                  fetchVideoInfoRaw: () =>
                    metadataSuccess
                      ? Effect.succeed(videoInfo)
                      : Effect.fail(
                          LegacyOwnerRejection.make({
                            operation: 'DesktopMetadata.fetchVideoInfo',
                            original: new Error('fixture metadata denied')
                          })
                        ),
                  fetchVideoInfoWithCommandRaw: () =>
                    metadataSuccess
                      ? Effect.succeed({ info: videoInfo, ytDlpCommand: 'fixture --dump-json' })
                      : Effect.fail(
                          LegacyOwnerRejection.make({
                            operation: 'DesktopMetadata.fetchVideoInfoWithCommand',
                            original: new Error('fixture command denied')
                          })
                        ),
                  fetchPlaylistInfoRaw: () =>
                    metadataSuccess
                      ? Effect.succeed(playlistInfo)
                      : Effect.fail(
                          LegacyOwnerRejection.make({
                            operation: 'DesktopMetadata.fetchPlaylistInfo',
                            original: new Error('fixture playlist denied')
                          })
                        ),
                  hydrateDownloadMetadata: () => failed
                })
              )
            )
            const services = Layer.mergeAll(
              downloads,
              f.deeplinks.deeplinkHostLayer,
              Layer.succeed(DesktopApp, { forCall: () => fake }),
              Layer.succeed(DesktopSettings, { forCall: () => fake }),
              Layer.succeed(DesktopWindow, { forCall: () => fake }),
              Layer.succeed(ApplicationOperations, operations)
            )
            let allocation
            let invalidPayload
            let receiveMain
            let receiveRenderer
            let listens = 0
            const ready = yield* Deferred.make()
            const server = yield* Effect.forkScoped(
              runFoundationServer({
                mountDownloads: true,
                admission,
                handlers: {
                  epoch: 'epoch',
                  events: makeFoundationEvents(),
                  settingsNative: () => {
                    throw new Error('Unexercised settings write')
                  }
                },
                coalesce: (options) => {
                  const name = options.intervalMs === 250 ? 'progress' : 'log'
                  if (allocation) {
                    allocation.attempts.push(name)
                    if (allocation.fail === name) {
                      throw allocation.error
                    }
                    allocation.acquired.push(name)
                  }
                  return {
                    push: (key, value) => options.emit(key, value),
                    flush() {},
                    clear() {},
                    dispose() {
                      allocation?.released.push(name)
                    }
                  }
                },
                ready: () => Deferred.doneUnsafe(ready, Exit.void),
                wire: {
                  authorize: () => Effect.succeed(true),
                  account: () => Effect.succeed('window'),
                  listen: (receive) =>
                    Effect.sync(() => {
                      listens++
                      receiveMain = receive
                    }),
                  send: (_session, frame) =>
                    Effect.sync(() => {
                      expect(typeof frame).toBe('string')
                      JSON.parse(frame)
                      frames.push(['server', frame])
                      receiveRenderer(frame)
                    })
                }
              }).pipe(Effect.provide(services))
            )
            yield* Deferred.await(ready)
            const ledger = makeRetentionLedger()
            ledger.connect('document', 'window')
            const renderer = yield* protocolClient().pipe(
              Effect.provideService(DesktopRpcConnection, {
                session: 'document',
                retention: ledger.document('document'),
                listen: (receive) =>
                  Effect.sync(() => {
                    receiveRenderer = receive
                  }),
                send: (frame) =>
                  Effect.sync(() => {
                    expect(typeof frame).toBe('string')
                    JSON.parse(frame)
                    frames.push(['client', frame])
                    const packet = JSON.parse(frame)
                    if (invalidPayload !== undefined && packet.message._tag === 'Request') {
                      expect(packet.message.tag).toBe(invalidPayload.tag)
                      packet.message.payload = invalidPayload.payload
                      invalidPayload = undefined
                      receiveMain(JSON.stringify(packet), 'document', 'window')
                    } else {
                      receiveMain(frame, 'document', 'window')
                    }
                  })
              })
            )
            const client = yield* renderer.makeClient(FoundationRpcs.merge(DownloadsRpcs))
            // Fail each actual Watch acquisition edge before publication. Intercept only
            // provider allocation; keep the real subscription owner, transport and facade.
            const eventNames = [
              'download-removed',
              'download-queued',
              'download-updated',
              'download-started',
              'download-progress',
              'download-log',
              'download-completed',
              'download-error',
              'download-cancelled'
            ]
            const engine = f.streamEngine.downloadEngine
            let releaseCompleted
            const on = engine.on
            const off = engine.off
            engine.on = function (event, listener) {
              if (allocation) {
                allocation.attempts.push(event)
                if (allocation.fail === event) {
                  throw allocation.error
                }
                allocation.acquired.push(event)
              }
              return Reflect.apply(on, this, [event, listener])
            }
            engine.off = function (event, listener) {
              allocation?.released.push(event)
              const result = Reflect.apply(off, this, [event, listener])
              if (event === eventNames.at(-1) && releaseCompleted) {
                Deferred.doneUnsafe(releaseCompleted, Exit.void)
              }
              return result
            }
            const baselineListeners = eventNames.map((event) => engine.listenerCount(event))
            try {
              for (const fail of ['progress', 'log', ...eventNames]) {
                allocation = {
                  fail,
                  error: new Error(`allocation ${fail}`),
                  attempts: [],
                  acquired: [],
                  released: []
                }
                const failedEvents = []
                const refusedClient = yield* renderer.makeClient(
                  FoundationRpcs.merge(DownloadsRpcs)
                )
                const refused = yield* Effect.exit(
                  refusedClient['Downloads.Watch']().pipe(
                    Stream.runForEach((event) => Effect.sync(() => failedEvents.push(event)))
                  )
                )
                expect(refused._tag, fail).toBe('Failure')
                expect(refused.cause.reasons, fail).toContainEqual(
                  expect.objectContaining({
                    error: expect.objectContaining({
                      _tag: 'DeliveryError',
                      reason: 'AcquisitionFailed'
                    })
                  })
                )
                expect(failedEvents, fail).toEqual([])
                const edges = ['progress', 'log', ...eventNames]
                expect(allocation.attempts, fail).toEqual(edges.slice(0, edges.indexOf(fail) + 1))
                expect(allocation.acquired, fail).toEqual(edges.slice(0, edges.indexOf(fail)))
                // The stream owner deliberately drains native releases in base FIFO order.
                expect(allocation.released, fail).toEqual(allocation.acquired)
                expect(
                  eventNames.map((event) => engine.listenerCount(event)),
                  fail
                ).toEqual(baselineListeners)
                replies.push([
                  'allocation-refusal',
                  fail,
                  refused._tag,
                  allocation.attempts,
                  allocation.released
                ])
                allocation = undefined
                expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
                expect(f.counts().routers).toBe(1)
                // Reuse that same logical client after the failed registration. A new Watch
                // must acquire all resources, publish a token and release every listener.
                releaseCompleted = yield* Deferred.make()
                const recoveredRegistration = yield* Deferred.make()
                const recoveredWatch = yield* Effect.forkScoped(
                  refusedClient['Downloads.Watch']().pipe(
                    Stream.runForEach((event) =>
                      Effect.sync(() => {
                        if (event._tag === 'Registered') {
                          Deferred.doneUnsafe(recoveredRegistration, Exit.succeed(event.token))
                        }
                      })
                    )
                  )
                )
                const token = yield* Deferred.await(recoveredRegistration)
                expect(eventNames.map((event) => engine.listenerCount(event))).toEqual(
                  baselineListeners.map((n) => n + 1)
                )
                const active = yield* refusedClient['Downloads.GetActiveDownloads']({ token })
                expect(active.exit._tag, JSON.stringify(active)).toBe('Success')
                yield* Fiber.interrupt(recoveredWatch)
                yield* Deferred.await(releaseCompleted)
                releaseCompleted = undefined
                expect(eventNames.map((event) => engine.listenerCount(event))).toEqual(
                  baselineListeners
                )
                replies.push(['allocation-recovery', fail, active.exit._tag])
              }
            } finally {
              allocation = undefined
              engine.on = on
              engine.off = off
            }
            const watchers = []
            const tokens = {}
            for (const tag of [
              'Settings.WatchChanged',
              'App.WatchYtDlpKernelStatus',
              'App.WatchShowHome',
              'Downloads.WatchDeeplink',
              'Downloads.Watch'
            ]) {
              const latch = yield* Deferred.make()
              watchers.push(
                yield* Effect.forkScoped(
                  client[tag]().pipe(
                    Stream.runForEach((event) =>
                      Effect.sync(() => {
                        registered.push([tag, event._tag])
                        if (event._tag === 'Registered') {
                          Deferred.doneUnsafe(latch, Exit.succeed(event.token))
                        }
                      })
                    )
                  )
                )
              )
              tokens[tag] = yield* Deferred.await(latch)
            }
            for (const [tag, payload] of [
              ['App.GetPlatform'],
              ['App.GetVersion'],
              ['Downloads.GetQueueStatus'],
              ['Downloads.ResolveUrl', { url: 'https://example.com/movie' }],
              [
                'Downloads.StartDownload',
                {
                  id: 'protocol-task',
                  options: { url: 'https://example.com/movie', type: 'video' }
                }
              ],
              ['Downloads.GetActiveDownloads', { token: tokens['Downloads.Watch'] }],
              ['Downloads.CancelDownload', { id: 'protocol-task' }],
              ['Downloads.CancelDownload', { id: 'missing' }],
              ['Downloads.PauseDownload', { id: 'missing' }],
              ['Downloads.ResumeDownload', { id: 'missing' }],
              ['Downloads.RetryDownload', { id: 'missing' }],
              ['Downloads.CancelAllDownloads'],
              ['Downloads.UpdateDownloadInfo', { id: 'missing', updates: { title: 'Ignored' } }],
              ['Downloads.GetQueueStatus']
            ]) {
              if (payload !== undefined) {
                payloadCases.set(tag, payload)
              }
              const reply = yield* client[tag](payload)
              expect(reply.exit._tag, `${tag}: ${JSON.stringify(reply.exit)}`).toBe('Success')
              replies.push([tag, reply])
            }
            for (const [tag, expectedMessage] of [
              ['Downloads.GetVideoInfo', 'fixture metadata denied'],
              ['Downloads.GetVideoInfoWithCommand', 'fixture command denied'],
              ['Downloads.GetPlaylistInfo', 'fixture playlist denied']
            ]) {
              const reply = yield* client[tag]({ url: 'https://example.com/movie' })
              expect(reply.exit._tag, tag).toBe('Failure')
              expect(reply.exit.error).toMatchObject({
                _tag: 'DownloadsFailure',
                message: expectedMessage
              })
              replies.push([tag, reply])
            }
            const url = 'https://x.com/fixture'
            const profileInput = { url: 'https://onlyfans.com/fixture', itemIds: ['123'] }
            for (const [tag, payload, expectedMessage] of [
              [
                'Downloads.FanslyProfileCommand',
                { input: { url: 'https://fansly.com/fixture', action: 'get' } },
                'protocol boundary fansly.command'
              ],
              ['Downloads.ListFanslyProfiles', undefined, 'protocol boundary fansly.list'],
              [
                'Downloads.DownloadFanslyProfile',
                { input: profileInput },
                'protocol boundary fansly.enqueue'
              ],
              [
                'Downloads.OnlyFansProfileCommand',
                { input: { url: profileInput.url, action: 'get' } },
                'protocol boundary onlyFans.command'
              ],
              ['Downloads.ListOnlyFansProfiles', undefined, 'protocol boundary onlyFans.list'],
              [
                'Downloads.DownloadOnlyFansProfile',
                { input: profileInput },
                'protocol boundary onlyFans.enqueue'
              ],
              ['Downloads.InspectSocialMedia', { url }, 'protocol boundary social.preview'],
              [
                'Downloads.OpenSocialProfileLogin',
                { url: 'https://example.com/unsupported' },
                'A dedicated browser session is available for X and TikTok profiles.'
              ],
              ['Downloads.GetSocialProfile', { url }, 'protocol boundary social.get'],
              ['Downloads.StopSocialProfile', { url }, 'protocol boundary social.stop'],
              [
                'Downloads.CancelInstagramProfileMapping',
                { url },
                'protocol boundary instagram.cancel'
              ],
              ['Downloads.ListSocialProfiles', undefined, 'protocol boundary social.list'],
              [
                'Downloads.MapSocialProfile',
                { url, category: 'tweets' },
                'protocol boundary social.map'
              ],
              [
                'Downloads.DownloadSocialProfileItems',
                { url, category: 'tweets', ids: ['123'] },
                'protocol boundary social.get'
              ],
              [
                'Downloads.DownloadSocialMedia',
                { request: { url } },
                'protocol boundary social.download'
              ],
              ['Downloads.ListInstagramProfiles', undefined, 'protocol boundary instagram.list'],
              [
                'Downloads.InspectInstagramProfile',
                { url, categories: ['posts'] },
                'protocol boundary instagram.inspect'
              ],
              [
                'Downloads.StartPlaylistDownload',
                { options: { url, type: 'video' } },
                'fixture playlist denied'
              ],
              [
                'Downloads.StartInstagramProfileDownload',
                { input: { inspectionId: 'fixture', categories: ['posts'] } },
                'protocol boundary instagram.download'
              ]
            ]) {
              if (payload !== undefined) {
                payloadCases.set(tag, payload)
              }
              const reply = yield* client[tag](payload)
              expect(reply.exit._tag, `${tag}: ${JSON.stringify(reply.exit)}`).toBe('Failure')
              expect(reply.exit.error).toMatchObject({
                _tag: 'DownloadsFailure',
                message: expectedMessage
              })
              replies.push([tag, reply])
            }
            // Switch only the external metadata outcome. Keep the actual serialized client,
            // server, facade, selected queue and SQL adapter for successful playlist admission.
            metadataSuccess = true
            for (const [tag, expected] of [
              ['Downloads.GetVideoInfo', videoInfo],
              [
                'Downloads.GetVideoInfoWithCommand',
                { info: videoInfo, ytDlpCommand: 'fixture --dump-json' }
              ],
              ['Downloads.GetPlaylistInfo', playlistInfo]
            ]) {
              const reply = yield* client[tag]({ url: 'https://example.com/playlist' })
              expect(reply.exit._tag, JSON.stringify(reply)).toBe('Success')
              expect(reply.exit.value).toEqual(expected)
              replies.push(['metadata-success', tag, reply])
            }
            const add = q.add.bind(q)
            const admitted = []
            q.add = (request) => {
              const id = `playlist-task-${admitted.length}`
              admitted.push(request)
              return add({ ...request, id })
            }
            const random = Math.random
            Math.random = () => 0.5
            try {
              const reply = yield* client['Downloads.StartPlaylistDownload']({
                options: {
                  url: 'https://example.com/playlist',
                  type: 'video',
                  entryIds: ['second']
                }
              })
              expect(reply.exit._tag, JSON.stringify(reply)).toBe('Success')
              expect(reply.exit.value).toMatchObject({
                playlistId: 'fixture-playlist',
                playlistTitle: 'Fixture playlist',
                type: 'video',
                totalCount: 1,
                startIndex: 2,
                endIndex: 2,
                entries: [{ downloadId: 'playlist-task-0', entryId: 'second', index: 2 }]
              })
              expect(admitted).toHaveLength(1)
              expect(admitted[0].input).toMatchObject({
                url: 'https://example.com/second',
                title: 'Second',
                playlistIndex: 2,
                options: { customDownloadPath: '/fixture/downloads/Playlists/Fixture playlist' }
              })
              expect(q.get('playlist-task-0').input.url).toBe('https://example.com/second')
              expect(
                f.sqlite
                  .prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?')
                  .get('playlist-task-0').n
              ).toBe(1)
              replies.push(['playlist-success', reply])
              playlistInfo.entries = []
              playlistInfo.entryCount = 0
              const empty = yield* client['Downloads.StartPlaylistDownload']({
                options: { url: 'https://example.com/empty', type: 'audio' }
              })
              expect(empty.exit._tag, JSON.stringify(empty)).toBe('Success')
              expect(empty.exit.value).toMatchObject({
                type: 'audio',
                totalCount: 0,
                startIndex: 0,
                endIndex: 0,
                entries: []
              })
              expect(admitted).toHaveLength(1)
              replies.push(['playlist-empty', empty])
            } finally {
              q.add = add
              Math.random = random
            }
            // The git base has no handler for the two amended procedures. Exercise them on the
            // candidate only, outside the receipt that is compared with the base.
            if (revision === undefined) {
              const listed = yield* client['Downloads.ListMappingJobs']()
              expect(listed.exit, JSON.stringify(listed)).toEqual({ _tag: 'Success', value: [] })
              const cancelled = yield* client['Downloads.CancelMappingJob']({ id: 'missing' })
              expect(cancelled.exit, JSON.stringify(cancelled)).toEqual({
                _tag: 'Success',
                value: false
              })
            }
            // Enumerate the real group so newly added unary methods cannot silently escape this matrix.
            const called = new Set(replies.map(([tag]) => tag))
            expect(
              [...DownloadsRpcs.requests.keys()].filter(
                (tag) =>
                  !(
                    ['Downloads.Watch', 'Downloads.WatchDeeplink'].includes(tag) ||
                    called.has(tag) ||
                    mappingQueueTags.includes(tag)
                  )
              )
            ).toEqual([])
            expect(boundaryCalls.map(([name]) => name)).toEqual([
              'fansly.command',
              'fansly.list',
              'fansly.enqueue',
              'onlyFans.command',
              'onlyFans.list',
              'onlyFans.enqueue',
              'social.preview',
              'social.get',
              'social.stop',
              'instagram.cancel',
              'social.list',
              'social.map',
              'social.get',
              'social.download',
              'instagram.list',
              'instagram.inspect',
              'instagram.download'
            ])
            // Exercise successful nonempty provider results over the same wire, facade and
            // retained raw profile owners; the providers remain external to step a.
            profileOutcome = 'success'
            const profileCases = [
              ['Downloads.FanslyProfileCommand', 'fansly.command'],
              ['Downloads.ListFanslyProfiles', 'fansly.list'],
              ['Downloads.DownloadFanslyProfile', 'fansly.enqueue'],
              ['Downloads.OnlyFansProfileCommand', 'onlyFans.command'],
              ['Downloads.ListOnlyFansProfiles', 'onlyFans.list'],
              ['Downloads.DownloadOnlyFansProfile', 'onlyFans.enqueue'],
              ['Downloads.InspectSocialMedia', 'social.preview'],
              ['Downloads.GetSocialProfile', 'social.get'],
              ['Downloads.StopSocialProfile', 'social.stop'],
              ['Downloads.CancelInstagramProfileMapping', 'instagram.cancel'],
              ['Downloads.ListSocialProfiles', 'social.list'],
              ['Downloads.MapSocialProfile', 'social.map'],
              ['Downloads.DownloadSocialMedia', 'social.download'],
              ['Downloads.ListInstagramProfiles', 'instagram.list'],
              ['Downloads.InspectInstagramProfile', 'instagram.inspect'],
              ['Downloads.StartInstagramProfileDownload', 'instagram.download']
            ]
            for (const [tag, name] of profileCases) {
              const reply = yield* client[tag](payloadCases.get(tag))
              expect(reply.exit._tag, `${tag}: ${JSON.stringify(reply)}`).toBe('Success')
              expect(reply.exit.value, tag).toEqual(providerResults[name])
              replies.push(['profile-success', tag, reply])
              expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
            }
            const emptySelection = yield* client['Downloads.DownloadSocialProfileItems']({
              url,
              category: 'tweets',
              ids: []
            })
            expect(emptySelection.exit).toEqual({ _tag: 'Success', value: { count: 0 } })
            replies.push(['profile-empty-selection', emptySelection])
            const staleSelection = yield* client['Downloads.DownloadSocialProfileItems']({
              url,
              category: 'tweets',
              ids: ['missing']
            })
            expect(staleSelection.exit._tag).toBe('Failure')
            expect(staleSelection.exit.error.message).toBe(
              'Some selected posts are no longer in the saved profile map.'
            )
            replies.push(['profile-stale-selection', staleSelection])
            // Keep the real dedicated-session manager, replacing only browser/filesystem I/O.
            // Every spawn is synthetic and the selected queue must survive all outcomes.
            for (const [platform, loginUrl, target] of [
              ['x', 'https://x.com/fixture', 'https://x.com/home'],
              ['tiktok', 'https://www.tiktok.com/@fixture', 'https://www.tiktok.com/']
            ]) {
              const open = () => client['Downloads.OpenSocialProfileLogin']({ url: loginUrl })
              const first = yield* open()
              expect(first.exit, JSON.stringify(first)).toEqual({ _tag: 'Success' })
              const child = loginChildren.at(-1)
              const spawn = browserCalls.findLast(([name]) => name === 'spawn')
              expect(spawn[1]).toBe('/fixture/chrome')
              expect(spawn[2][0]).toBe(
                `--user-data-dir=/fixture/userData/social-sessions/${platform}/browser-session`
              )
              expect(spawn[2]).toContain('--no-first-run')
              expect(spawn[2].at(-1)).toBe(target)
              expect(spawn[3]).toEqual({ stdio: 'ignore' })
              const beforeDuplicate = loginChildren.length
              const duplicate = yield* open()
              expect(duplicate.exit._tag).toBe('Failure')
              expect(duplicate.exit.error.message).toBe(
                'The dedicated login window is already open.'
              )
              expect(loginChildren).toHaveLength(beforeDuplicate)
              child.exitCode = 0
              child.emit('exit', 0)
              const reopened = yield* open()
              expect(reopened.exit).toEqual({ _tag: 'Success' })
              loginChildren.at(-1).signalCode = 'SIGTERM'
              spawnFailure = true
              const failed = yield* open()
              expect(failed.exit._tag).toBe('Failure')
              expect(failed.exit.error.message).toBe('fixture login spawn')
              spawnFailure = false
              const retry = yield* open()
              expect(retry.exit).toEqual({ _tag: 'Success' })
              loginChildren.at(-1).exitCode = 0
              browserAvailable = false
              const absent = yield* open()
              expect(absent.exit._tag).toBe('Failure')
              expect(absent.exit.error.message).toBe(
                'Install Chrome or Chromium to sign in to this profile.'
              )
              browserAvailable = true
              replies.push([
                'dedicated-login',
                platform,
                first,
                duplicate,
                reopened,
                failed,
                retry,
                absent
              ])
              expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
            }
            // Nonempty saved selections exercise both social-provider and direct queue admission.
            // Reversed/duplicate requested ids still follow saved-map order, as in the base.
            for (const [platform, postUrls] of [
              ['x', ['https://x.com/fixture/status/123', 'https://x.com/fixture/status/456']],
              [
                'tiktok',
                [
                  'https://www.tiktok.com/@fixture/video/123',
                  'https://www.tiktok.com/@fixture/video/456'
                ]
              ],
              [
                'threads',
                [
                  'https://www.threads.com/@fixture/post/abcde',
                  'https://www.threads.com/@fixture/post/defgh'
                ]
              ]
            ]) {
              mappedProfile.platform = platform
              mappedProfile.categories.tweets.items = postUrls.map((postUrl, index) => ({
                id: String(index),
                url: postUrl,
                title: `Saved ${index}`,
                videos: 1,
                images: 0
              }))
              const inputs = []
              const add = q.add
              q.add = function (request) {
                expect(this).toBe(q)
                inputs.push(request)
                return Reflect.apply(add, this, [request])
              }
              const before = boundaryCalls.length
              try {
                const result = yield* client['Downloads.DownloadSocialProfileItems']({
                  url,
                  category: 'tweets',
                  ids: ['1', '0', '1'],
                  destination: '/fixture/saved'
                })
                expect(result.exit, JSON.stringify(result)).toEqual({
                  _tag: 'Success',
                  value: { count: platform === 'threads' ? 2 : 4 }
                })
                if (platform === 'threads') {
                  expect(inputs).toHaveLength(2)
                  for (const [index, request] of inputs.entries()) {
                    expect(request.input.url).toBe(postUrls[index])
                    expect(request.input.title).toBe(`Saved ${index}`)
                    expect(request.input.options).toMatchObject({
                      customDownloadPath: '/fixture/saved',
                      batchTitle: '@fixture',
                      batchOrder: index
                    })
                    expect(q.get(request.id).input).toMatchObject(request.input)
                    expect(
                      f.sqlite
                        .prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?')
                        .get(request.id).n
                    ).toBe(1)
                  }
                  expect(inputs[0].input.options.batchId).toBe(inputs[1].input.options.batchId)
                } else {
                  expect(inputs).toEqual([])
                  const calls = boundaryCalls
                    .slice(before)
                    .filter(([name]) => name === 'social.download')
                  expect(calls).toHaveLength(2)
                  for (const [index, [, args]] of calls.entries()) {
                    expect(args[0]).toMatchObject({
                      url: postUrls[index],
                      customDownloadPath: '/fixture/saved'
                    })
                    expect(args[1]).toMatchObject({ title: '@fixture', order: index })
                  }
                  expect(calls[0][1][1].id).toBe(calls[1][1][1].id)
                }
                replies.push(['saved-admission', platform, result, inputs])
                expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
                const invalid = mappedProfile.categories.tweets.items[0]
                invalid.url = 'https://example.com/invalid'
                const refused = yield* client['Downloads.DownloadSocialProfileItems']({
                  url,
                  category: 'tweets',
                  ids: ['0']
                })
                expect(refused.exit._tag).toBe('Failure')
                expect(refused.exit.error.message).toBe(
                  'Saved profile contains an invalid post URL.'
                )
                replies.push(['saved-invalid-url', platform, refused])
              } finally {
                q.add = add
              }
            }
            mappedProfile.platform = 'x'
            mappedProfile.categories.tweets.items = []
            for (const kind of ['error', 'string', 'object', 'symbol']) {
              failureKind = kind
              for (const outcome of ['throw', 'reject']) {
                profileOutcome = outcome
                const cases =
                  outcome === 'throw'
                    ? profileCases
                    : profileCases.filter(([, name]) =>
                        [
                          'fansly.command',
                          'fansly.enqueue',
                          'onlyFans.command',
                          'onlyFans.enqueue',
                          'social.preview',
                          'social.stop',
                          'social.download',
                          'instagram.inspect',
                          'instagram.download'
                        ].includes(name)
                      )
                for (const [tag, name] of cases) {
                  const message = `protocol ${outcome === 'throw' ? 'boundary' : 'rejection'} ${name}`
                  const expectedMessage =
                    kind === 'object'
                      ? '[object Object]'
                      : kind === 'symbol'
                        ? `Symbol(${message})`
                        : message
                  const reply = yield* client[tag](payloadCases.get(tag))
                  expect(reply.exit._tag, `${kind}/${outcome}/${tag}`).toBe('Failure')
                  expect(reply.exit.error).toMatchObject({
                    _tag: 'DownloadsFailure',
                    message: expectedMessage
                  })
                  replies.push(['profile-failure', kind, outcome, tag, reply])
                  expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
                }
              }
            }
            failureKind = 'error'
            profileOutcome = 'throw'

            // Corrupt only the serialized payload after the real client has encoded valid input.
            // This exercises server schema refusal, rather than client-side input validation.
            const cancel = q.cancel.bind(q)
            let cancelCalls = 0
            q.cancel = (...args) => {
              cancelCalls++
              return cancel(...args)
            }
            const nativeBegin = admission.operationAccount.begin
            let nativeCalls = 0
            admission.operationAccount.begin = (...args) => {
              nativeCalls++
              return nativeBegin(...args)
            }
            try {
              const malformed = [
                ...[{ id: 42 }, { id: null }, {}, { id: false }].map((payload) => [
                  'Downloads.CancelDownload',
                  { id: 'protocol-task' },
                  payload
                ]),
                ...[...payloadCases].map(([tag, valid]) => [tag, valid, null])
              ]
              expect(payloadCases.size).toBeGreaterThan(20)
              for (const [tag, valid, payload] of malformed) {
                const refusedClient = yield* renderer.makeClient(
                  FoundationRpcs.merge(DownloadsRpcs)
                )
                invalidPayload = { tag, payload }
                const rejected = yield* Effect.exit(refusedClient[tag](valid))
                expect(invalidPayload).toBeUndefined()
                expect(Exit.isFailure(rejected)).toBe(true)
                expect(cancelCalls).toBe(0)
                expect(nativeCalls).toBe(0)
                expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
                replies.push(['schema-refusal', tag, payload, rejected._tag])
              }
            } finally {
              q.cancel = cancel
              admission.operationAccount.begin = nativeBegin
            }
            const stats = q.stats
            const queueFailure = Object.freeze({ reason: 'queue unavailable' })
            q.stats = () => {
              throw queueFailure
            }
            try {
              const reply = yield* client['Downloads.GetQueueStatus']()
              expect(reply.exit._tag).toBe('Failure')
              expect(reply.exit.error).toMatchObject({
                _tag: 'DownloadsFailure',
                message: '[object Object]'
              })
              replies.push(['failed-stats', reply])
            } finally {
              q.stats = stats
            }
            // A failed selected operation must leave the same live attachment usable.
            const recovered = yield* client['Downloads.GetQueueStatus']()
            expect(recovered.exit._tag).toBe('Success')
            replies.push(['recovered-stats', recovered])
            expect(q.get('protocol-task').status).toBe('cancelled')
            expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
            expect(f.counts().routers).toBe(1)
            expect(f.counts().legacyQueues).toBe(revision ? 1 : 0)
            expect(listens).toBe(1)
            expect(frames.length).toBeGreaterThan(20)
            for (const watcher of watchers) {
              yield* Fiber.interrupt(watcher)
            }
            yield* Fiber.interrupt(server)
            yield* operations.closeAdmission
            yield* operations.drain
          })()
        )
      )
      return { replies, registered, boundaryCalls, browserCalls }
    } finally {
      await f.close()
    }
  }
  try {
    const observed = await run()
    const baseline = await run('7d3ca56e')
    // D7 adds precisely one value to each saved-profile admission. Preserve
    // the full pre-change queue, provider, and RPC comparison around it.
    const provenance = (site, index) => ({
      version: 1,
      site,
      account: 'https://x.com/fixture',
      listing: 'tweets',
      post: String(index)
    })
    const selected = baseline.boundaryCalls.filter(
      ([name, args]) =>
        name === 'social.download' && args[0].customDownloadPath === '/fixture/saved'
    )
    expect(selected).toHaveLength(4)
    for (const [index, [, [request]]] of selected.entries()) {
      request.sourceContext = provenance(index < 2 ? 'x' : 'tiktok', index % 2)
    }
    const [, , , tasks] = baseline.replies.find(
      ([tag, platform]) => tag === 'saved-admission' && platform === 'threads'
    )
    expect(tasks).toHaveLength(2)
    for (const [index, request] of tasks.entries()) {
      request.input.options.sourceContext = provenance('threads', index)
    }
    expect(observed).toEqual(baseline)
  } finally {
    Date.now = originalNow
  }
})

// Cold graph comparisons build and boot both revisions. The two-core replay exceeded 10 s.
const COLD_BOOT_COMPARISON_TIMEOUT_MS = 30_000

// Preserve the actual import-only SDK namespaces at the CJS fixture boundary.
const loadBootSdkModules = () =>
  Promise.all(
    [
      '@earendil-works/chord',
      '@earendil-works/pi-agent-core',
      '@earendil-works/chord/context',
      '@earendil-works/pi-ai',
      '@earendil-works/pi-ai/compat',
      '@earendil-works/pi-ai/models',
      '@earendil-works/pi-durable',
      '@earendil-works/pi-durable/env/node',
      '@earendil-works/pi-durable/storage/jsonl/node',
      '@earendil-works/pi-durable/tool-search',
      '@earendil-works/pi-durable/tools',
      '@earendil-works/pi-coding-agent',
      '@earendil-works/pi-tui'
    ].map(async (name) => [name, await import(name)])
  )

for (const [migrated, settingsMode, emittedChunks] of [
  [false, null],
  [true, null],
  [false, 'fresh'],
  [true, 'fresh'],
  [false, 'existing'],
  [true, 'existing'],
  [false, 'portable-moved'],
  [true, 'portable-moved'],
  [false, 'fresh', true],
  [true, 'portable-moved', true]
]) {
  test(
    `activated cold AI and skill import preserves ${migrated ? 'conditional database migration' : 'empty library'} and watcher lifetime with ${settingsMode ?? 'provided'} settings${emittedChunks ? ' in emitted Vite chunks' : ''}`,
    async () => {
      const sdkModules = await loadBootSdkModules()
      const run = async (revision) => {
        const calls = []
        const portable = settingsMode === 'portable-moved'
        const documents = new Map(
          portable ? [['/fixture/portable/Data/.portable-root', '/fixture/old']] : []
        )
        const app = new EventEmitter()
        const partialTimers = new Map()
        let storeOptions
        let modelOptions
        let fileChanged
        let storeChanged
        let notified
        const notification = new Promise((resolve) => {
          notified = resolve
        })
        const f = await graph(revision, true, (providers, trace, sqlite) => {
          for (const name of ['system', 'window', 'cloud', 'player']) {
            providers.logger.scopedLoggers[name] = providers.logger.scopedLoggers.ai
          }
          sqlite.exec('CREATE TABLE agent_threads (prompt_id TEXT, data TEXT)')
          if (migrated) {
            sqlite
              .prepare('INSERT INTO agent_threads VALUES (?, ?)')
              .run(
                '12345678-1234-1234-1234-123456789abc',
                JSON.stringify({ promptId: '12345678-1234-1234-1234-123456789abc' })
              )
          }
          if (emittedChunks) {
            const logIpc = new EventEmitter()
            providers.electron.ipcMain.on = logIpc.on.bind(logIpc)
            providers.electron.ipcMain.removeListener = logIpc.removeListener.bind(logIpc)
            providers.emittedChunks = (chunks) => {
              expect(chunks.some((chunk) => chunk.fileName === 'queue.js')).toBe(true)
            }
          }
          providers.resolveModuleMeta = true
          providers.observeTranscriptStore = (handle) => {
            calls.push(['transcript-store'])
            storeOptions = { db: handle }
          }
          providers.transcription.TranscriptStore = class extends Transcription.TranscriptStore {
            constructor(options) {
              calls.push(['transcript-store'])
              storeOptions = options
              super(options)
            }
          }
          providers.transcription.ModelManager = class {
            constructor(options) {
              calls.push(['model-manager', options.modelsDir])
              modelOptions = options
              this.modelsDir = options.modelsDir
            }
          }
          providers.setTimeout = (callback, interval, ...args) => {
            if (interval !== 250) {
              return setTimeout(callback, interval, ...args)
            }
            const token = {}
            partialTimers.set(token, callback)
            calls.push(['partial-timer', interval])
            return token
          }
          providers.clearTimeout = (token) => {
            if (!partialTimers.delete(token)) {
              clearTimeout(token)
            }
          }
          providers.realServices = [
            'ipc/services/transcript-service',
            'ipc/services/ai-service',
            'ipc/services/account-service',
            'ipc/services/browser-cookies-service',
            'ipc/services/file-system-service',
            'ipc/services/player-service',
            'ipc/services/thumbnail-service'
          ]
          providers.extraEntries = [
            ['realTranscript', './lib/transcript-host'],
            ['realAi', './lib/ai-store'],
            ['chatRunner', './lib/agent-chat-runner']
          ]
          providers.extraFiles = {
            'lib/ai-store': null,
            'lib/transcript-host': null,
            index: 'mainEntry'
          }
          if (settingsMode) {
            providers.extraFiles['settings.compatibility'] = null
            providers.extraFiles['legacy/foundation-runtime'] = null
            providers.extraEntries.push(
              ['realSettings', './settings.compatibility'],
              ['foundation', './legacy/foundation-runtime']
            )
            providers.process = {
              ...process,
              resourcesPath: '/fixture/resources',
              env: {
                PORTABLE_EXECUTABLE_DIR: '',
                VIDBEE_PORTABLE_DIR: portable ? '/fixture/portable' : ''
              }
            }
            providers.os = { ...nativeRequire('node:os'), homedir: () => '/fixture/home' }
            providers.logger.logger = providers.logger
            providers.electron.app.isPackaged = true
            providers.electron.app.setPath = (key, value) => calls.push(['app-path', key, value])
            providers.electron.app.getPreferredSystemLanguages = () => ['en-US']
            providers.electron.app.getLocale = () => 'en-US'
            providers.electron.app.getLocaleCountryCode = () => 'US'
          }
          providers.mainEntry = {
            createWindow: () => {
              throw new Error('No cold window creation')
            }
          }
          providers.store.getAgentChatStore = () => ({
            create: (downloadId, promptId) => {
              calls.push(['chat-create', downloadId, promptId])
              throw new Error('Fixture conversation creation reached')
            }
          })
          providers.extraModules = {
            '@better-auth/electron/client': 'authPlugin',
            '@better-auth/electron/storage': 'authStorage',
            'better-auth/client': 'authFactory',
            'electron-store': 'electronStore',
            'node:crypto': 'entropy',
            ...(settingsMode ? { 'node:os': 'os' } : {}),
            ...Object.fromEntries(sdkModules.map(([name], index) => [name, `sdk${index}`]))
          }
          providers.authPlugin = {
            electronClient: () => {
              calls.push(['auth-plugin'])
              return {}
            }
          }
          providers.authStorage = {
            storage: () => {
              calls.push(['auth-storage'])
              return {}
            }
          }
          providers.authFactory = {
            createAuthClient: () => {
              calls.push(['auth-client'])
              return {}
            }
          }
          // Preserve the real ESM SDK declarations in the CJS source fixture.
          for (const [index, [, module]] of sdkModules.entries()) {
            providers[`sdk${index}`] = module
          }
          providers.entropy = { ...nativeRequire('node:crypto'), randomUUID: () => 'fixture-uuid' }
          providers.clock = class extends Date {
            static now() {
              return 1000
            }
          }
          Object.assign(app, providers.electron.app)
          providers.electron.app = app
          providers.electron.BrowserWindow.getAllWindows = () => [
            {
              isDestroyed: () => false,
              webContents: {
                send: (channel, value) => {
                  calls.push(
                    channel === 'transcript:partial' ? ['send', channel, value] : ['send', channel]
                  )
                  if (channel === 'ai:settings-changed') {
                    notified()
                  }
                }
              }
            }
          ]
          providers.electronStore = class {
            constructor(options) {
              calls.push(['store-open', options.name])
              trace.push(['cold-store-open', options.name ?? 'config'])
              this.store = {
                ...options.defaults,
                ...(!options.name && settingsMode !== 'fresh'
                  ? {
                      downloadPath: portable ? '/fixture/old/media' : '/fixture/home/Downloads',
                      launchAtLogin: true
                    }
                  : {}),
                prompts: migrated
                  ? [
                      {
                        id: '12345678-1234-1234-1234-123456789abc',
                        title: 'Private notes',
                        content: 'Fixture notes',
                        isPreset: false,
                        autoRun: false,
                        sortOrder: 0,
                        createdAt: 1,
                        updatedAt: 1
                      }
                    ]
                  : []
              }
            }
            get(key) {
              calls.push(['store-get', key])
              return this.store[key]
            }
            set(key, value) {
              calls.push([
                'store-set',
                key,
                key === 'prompts' ? value.map((row) => row.name) : value
              ])
              if (typeof key === 'string') {
                this.store[key] = value
              } else {
                this.store = key
              }
            }
            clear() {
              calls.push(['store-clear'])
              this.store = {}
            }
            onDidAnyChange(callback) {
              calls.push(['store-watch'])
              storeChanged = callback
            }
          }
          const dirs = new Set()
          providers.fs.existsSync = (file) =>
            file.endsWith('/transcription-worker.js') ||
            documents.has(file) ||
            dirs.has(file) ||
            (Boolean(settingsMode) && settingsMode !== 'fresh' && file.endsWith('config.json'))
          providers.fs.mkdirSync = (file) => {
            calls.push(['mkdir', file])
            dirs.add(file)
          }
          providers.fs.lstatSync = (file) => ({
            isSymbolicLink: () => false,
            isFile: () => documents.has(file),
            isDirectory: () => dirs.has(file),
            size: Buffer.byteLength(documents.get(file) ?? '')
          })
          providers.fs.statSync = providers.fs.lstatSync
          providers.fs.writeFileSync = (file, value) => {
            calls.push(['write', file])
            documents.set(file, value)
          }
          providers.fs.renameSync = (from, to) => {
            calls.push(['rename', from, to])
            documents.set(to, documents.get(from))
            documents.delete(from)
          }
          providers.fs.readdirSync = () => []
          providers.fs.readFileSync = (file) => {
            if (documents.has(file)) {
              return documents.get(file)
            }
            const relative = `skills/${file.split('/').slice(-2).join('/')}`
            return revision ? frozenBlob(revision, relative) : readFileSync(relative, 'utf8')
          }
          providers.fs.watch = (file, options, callback) => {
            calls.push(['watch', file, options])
            fileChanged = callback
            const watcher = new EventEmitter()
            watcher.close = () => calls.push(['watch-close'])
            // A change arrives during import evaluation, before the installer.
            callback()
            return watcher
          }
        })
        try {
          if (settingsMode) {
            const opens = f.trace.filter(([kind]) => kind === 'cold-store-open')
            expect(opens).toEqual([
              ['cold-store-open', 'config'],
              ['cold-store-open', 'ai']
            ])
            expect(f.trace.indexOf(opens[0])).toBeLessThan(f.trace.indexOf(opens[1]))
            expect(f.trace.indexOf(opens[1])).toBeLessThan(
              f.trace.findIndex(
                ([kind, channel]) => kind === 'handle' && channel !== '__ELECTRON_LOG__'
              )
            )
            expect(f.realSettings.settingsManager.get('downloadPath')).toBe(
              portable ? '/fixture/portable/media' : '/fixture/home/Downloads/VidBee'
            )
          }
          expect(
            calls.filter(([kind]) => kind === 'transcript-store' || kind === 'model-manager')
          ).toEqual([])
          expect(() => f.realTranscript.subscribeTranscriptBroadcasts()).toThrow(
            'desktop task queue is not initialized'
          )
          const partialBurst = () => {
            f.realTranscript.broadcastTranscriptPartials('chat-video', [{ text: 'first' }])
            f.realTranscript.broadcastTranscriptPartials('chat-video', [{ text: 'latest' }])
            expect(partialTimers.size).toBe(1)
            const [token, fire] = [...partialTimers][0]
            partialTimers.delete(token)
            fire()
            expect(calls.at(-1)).toEqual([
              'send',
              'transcript:partial',
              {
                downloadTaskId: 'chat-video',
                taskId: '',
                segments: [{ text: 'latest' }]
              }
            ])
          }
          partialBurst()
          expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
          expect(
            await f.channels.get('ai.getAgentUiTasks')({ sender: {} }, ['chat-video'])
          ).toEqual([])
          expect(() => f.chatRunner.createAgentThread('chat-video')).toThrow(
            'Video no longer exists'
          )
          await f.chatRunner.stopAllAgentRuns()
          expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
          expect(f.counts().routers).toBe(0)
          expect(f.counts().databaseReads).toBe(migrated ? 1 : 0)
          expect(calls.filter((entry) => entry[0] === 'watch')).toEqual([
            ['watch', '/fixture/userData/skills', { recursive: true, persistent: false }]
          ])
          expect(f.sqlite.prepare('SELECT prompt_id, data FROM agent_threads').all()).toEqual(
            migrated
              ? [
                  {
                    prompt_id: 'private-notes',
                    data: JSON.stringify({ promptId: 'private-notes' })
                  }
                ]
              : []
          )
          const before = calls.slice()
          await notification
          expect(calls.at(-1)).toEqual(['send', 'ai:settings-changed'])
          expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
          let observed = 0
          const unsubscribe = f.realAi.aiStore.subscribe(() => {
            observed++
          })
          storeChanged()
          expect(observed).toBe(1)
          const changed = new Promise((resolve) => {
            notified = resolve
          })
          fileChanged()
          await changed
          expect(observed).toBe(2)
          unsubscribe()
          const queue = f.queue.getDesktopTaskQueue()
          expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
          if (settingsMode) {
            expect(f.queue.resolveDesktopDownloadDir()).toBe(
              f.realSettings.settingsManager.get('downloadPath')
            )
            expect(f.trace.filter(([kind]) => kind === 'cold-store-open')).toHaveLength(2)
            const caps = []
            const setMaxPerGroup = queue.setMaxPerGroup.bind(queue)
            queue.setMaxPerGroup = (group, limit) => {
              caps.push([group, limit])
              expect(f.realSettings.settingsManager.get('maxConcurrentDownloads')).toBe(3)
              return setMaxPerGroup(group, limit)
            }
            f.settingsHost.updateDesktopSettings({
              maxConcurrentDownloads: 3,
              maxConcurrentTranscriptions: 1
            })
            expect(caps.slice(0, 2)).toEqual([
              ['conversion', 1],
              ['model-download', 1]
            ])
            expect(f.realSettings.settingsManager.get('maxConcurrentTranscriptions')).toBe(1)
            caps.length = 0
            f.foundation.nativeSettingsEffects([['maxConcurrentDownloads', 3]]).queue()
            expect(caps.slice(0, 2)).toEqual([
              ['conversion', 1],
              ['model-download', 1]
            ])
            expect(f.queue.getDesktopTaskQueue()).toBe(queue)
            expect(f.counts().routers).toBe(1)
          }
          expect(f.counts().databaseReads).toBe(migrated ? 3 : 2)
          const transcriptStore = f.realTranscript.getTranscriptStore()
          expect(f.realTranscript.getTranscriptStore()).toBe(transcriptStore)
          expect(storeOptions.db).toBe(f.sqlite)
          expect(f.realTranscript.getModelManager()).toBe(f.realTranscript.getModelManager())
          expect(modelOptions.modelsDir).toBe('/fixture/userData/models/transcription')
          expect(calls.filter(([kind]) => kind === 'transcript-store')).toHaveLength(1)
          expect(calls.filter(([kind]) => kind === 'model-manager')).toHaveLength(1)
          partialBurst()
          const queueSubscribe = queue.subscribe.bind(queue)
          let transcriptListener
          queue.subscribe = (listener) => {
            transcriptListener = listener
            calls.push(['transcript-subscribe'])
            return queueSubscribe(listener)
          }
          f.realTranscript.subscribeTranscriptBroadcasts()
          expect(typeof transcriptListener).toBe('function')
          transcriptListener({ type: 'unrelated-event' })
          transcriptListener({ type: 'transition', taskId: 'missing' })
          await queue.importCompleted({
            id: 'chat-video',
            input: { kind: 'video', url: 'file:///fixture/chat.mp4' },
            output: { filePath: '/fixture/chat.mp4' }
          })
          expect(() => f.chatRunner.createAgentThread('chat-video')).toThrow(
            'Fixture conversation creation reached'
          )
          expect(calls.at(-1)).toEqual(['chat-create', 'chat-video', 'chat'])
          expect(
            (await f.channels.get('ai.getAgentUiTasks')({ sender: {} }, ['chat-video'])).map(
              ({ id, status }) => [id, status]
            )
          ).toEqual([['chat-video', 'completed']])
          expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
          if (!revision) {
            expect(f.registry.downloadsActivation.queue.getDesktopTaskQueue()).toBe(queue)
            expect(f.counts().legacyQueues).toBe(0)
          }
          app.emit('will-quit')
          expect(calls.at(-1)).toEqual(['watch-close'])
          await f.queue.stopDesktopTaskQueue()
          transcriptListener({ type: 'transition', taskId: 'missing' })
          expect(f.realTranscript.getTranscriptStore()).toBe(transcriptStore)
          expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
          expect(partialTimers.size).toBe(0)
          return { before, calls, documents: [...documents] }
        } finally {
          app.emit('will-quit')
          await f.close()
          await f.foundation?.foundationRuntime.dispose()
        }
      }
      expect(await run()).toEqual(await run('7d3ca56e'))
    },
    COLD_BOOT_COMPARISON_TIMEOUT_MS
  )
}

for (const mode of ['fresh', 'existing', 'portable-moved']) {
  test(`activated cold settings preserves ${mode} initialization before installation with one warmed foundation`, {
    timeout: COLD_BOOT_COMPARISON_TIMEOUT_MS
  }, async () => {
    const run = async (revision) => {
      const calls = []
      const portable = mode === 'portable-moved'
      const documents = new Map(
        portable ? [['/fixture/portable/Data/.portable-root', '/fixture/old']] : []
      )
      const env = {
        PORTABLE_EXECUTABLE_DIR: '',
        VIDBEE_PORTABLE_DIR: portable ? '/fixture/portable' : ''
      }
      let opened
      const f = await graph(revision, true, (providers, trace) => {
        providers.extraFiles = {
          'settings.compatibility': null,
          'legacy/foundation-runtime': null
        }
        providers.extraEntries = [
          ['realSettings', './settings.compatibility'],
          ['foundation', './legacy/foundation-runtime'],
          ['portable', './portable']
        ]
        providers.extraModules = { 'electron-store': 'electronStore', 'node:os': 'os' }
        providers.process = { ...process, env }
        providers.os = { ...nativeRequire('node:os'), homedir: () => '/fixture/home' }
        providers.logger.logger = providers.logger
        providers.logger.scopedLoggers.system = providers.logger
        providers.electron.app.isPackaged = true
        providers.electron.app.setPath = (key, value) => calls.push(['app-path', key, value])
        providers.electron.app.getPreferredSystemLanguages = () => ['en-US']
        providers.electron.app.getLocale = () => 'en-US'
        providers.electron.app.getLocaleCountryCode = () => 'US'
        providers.fs.existsSync = (file) => file.endsWith('config.json') && mode !== 'fresh'
        providers.fs.readFileSync = (file) => {
          calls.push(['read', file])
          if (!documents.has(file)) {
            throw new Error('Missing fixture file')
          }
          return documents.get(file)
        }
        providers.fs.mkdirSync = (file, options) => calls.push(['mkdir', file, options])
        providers.fs.writeFileSync = (file, value, encoding) => {
          calls.push(['write', file, value, encoding])
          documents.set(file, value)
        }
        providers.electronStore = class {
          constructor(options) {
            calls.push(['store-open', options.cwd])
            trace.push(['cold-store-open'])
            this.store = {
              ...options.defaults,
              ...(mode === 'fresh'
                ? {}
                : {
                    downloadPath: portable ? '/fixture/old/media' : '/fixture/home/Downloads',
                    launchAtLogin: true
                  })
            }
            opened = this
          }
          get(key) {
            calls.push(['get', key])
            return this.store[key]
          }
          set(key, value) {
            calls.push(['set', key, value])
            if (typeof key === 'string') {
              this.store[key] = value
            } else {
              this.store = key
            }
          }
          clear() {
            calls.push(['clear'])
            this.store = {}
          }
        }
      })
      try {
        expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(calls.filter(([kind]) => kind === 'store-open')).toEqual([
          ['store-open', '/fixture/userData']
        ])
        // Settings initialization must precede original IPC registration, which follows install.
        const importTrace = f.trace.map((entry) => entry[0])
        expect(importTrace.indexOf('cold-store-open')).toBeGreaterThanOrEqual(0)
        expect(importTrace.indexOf('cold-store-open')).toBeLessThan(importTrace.indexOf('handle'))
        const before = calls.slice()
        const manager = f.realSettings.settingsManager
        expect(manager.get('downloadPath')).toBe(
          portable ? '/fixture/portable/media' : '/fixture/home/Downloads/VidBee'
        )
        if (portable) {
          expect(manager.get('launchAtLogin')).toBe(false)
          expect(env.HOME).toBe('/fixture/portable/Data/Home')
          expect(documents.get('/fixture/portable/Data/.portable-root')).toBe('/fixture/portable')
        }
        const queue = f.queue.getDesktopTaskQueue()
        expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
        expect(f.queue.resolveDesktopDownloadDir()).toBe(opened.store.downloadPath)
        expect(f.counts().databaseReads).toBe(1)
        expect(calls.filter(([kind]) => kind === 'store-open')).toHaveLength(1)
        return { before, calls, documents: [...documents], env }
      } finally {
        await f.close()
        await f.foundation.foundationRuntime.dispose()
      }
    }
    expect(await run()).toEqual(await run('7d3ca56e'))
  })
}

test('activated cold transcript cycle keeps store and model lazy and one partial coalescer before and after publication', async () => {
  const run = async (revision) => {
    const calls = []
    const selected = []
    const timers = new Map()
    let timerId = 0
    let storeOptions
    let modelOptions
    const f = await graph(revision, true, (providers) => {
      providers.resolveModuleMeta = true
      providers.observeCoalescer = (options) => selected.push(options)
      providers.fs.existsSync = (file) => file.endsWith('/transcription-worker.js')
      providers.extraEntries = [['realTranscript', './lib/transcript-host']]
      providers.extraFiles = {
        'lib/transcript-host': null,
        'lib/ai-prompt-runner': 'promptRunner',
        'lib/ai-prompt-store': 'promptStore',
        'lib/ai-skill-auto-run': 'autoSkills',
        'lib/agent-chat-runner': 'chatRunner'
      }
      providers.chatRunner = { deleteAgentThreadsForDownload: () => {} }
      providers.promptRunner = { stopPromptRunsForDownload: () => {} }
      providers.promptStore = { deletePersistedPromptRunsForDownload: () => {} }
      providers.autoSkills = { runAutoSkillsForTranscript: () => {} }
      providers.observeTranscriptStore = (handle) => {
        calls.push(['transcript-store'])
        storeOptions = { db: handle }
      }
      providers.transcription = {
        ...Transcription,
        TranscriptStore: class extends Transcription.TranscriptStore {
          constructor(options) {
            calls.push(['transcript-store'])
            storeOptions = options
            super(options)
          }
        },
        ModelManager: class {
          constructor(options) {
            calls.push(['model-manager', options.modelsDir])
            modelOptions = options
          }
        }
      }
      providers.setTimeout = (callback, interval) => {
        calls.push(['timer', interval])
        const id = ++timerId
        timers.set(id, callback)
        return id
      }
      providers.clearTimeout = (id) => {
        calls.push(['clear-timer', id])
        timers.delete(id)
      }
      providers.electron.BrowserWindow.getAllWindows = () => [
        {
          isDestroyed: () => false,
          webContents: { send: (channel, value) => calls.push(['send', channel, value]) }
        }
      ]
    })
    try {
      expect(calls).toEqual([])
      expect(selected).toHaveLength(revision ? 0 : 1)
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(() => f.realTranscript.subscribeTranscriptBroadcasts()).toThrow(
        'desktop task queue is not initialized'
      )
      expect(f.counts().routers).toBe(0)
      const sendBurst = () => {
        f.realTranscript.broadcastTranscriptPartials('movie', [{ text: 'first' }])
        f.realTranscript.broadcastTranscriptPartials('movie', [{ text: 'second' }])
        expect(timers.size).toBe(1)
        const [id, fire] = [...timers][0]
        timers.delete(id)
        fire()
        expect(calls.at(-1)).toEqual([
          'send',
          'transcript:partial',
          {
            downloadTaskId: 'movie',
            taskId: '',
            segments: [{ text: 'second' }]
          }
        ])
      }
      sendBurst()
      expect(f.counts().databaseReads).toBe(0)
      const queue = f.queue.getDesktopTaskQueue()
      expect(f.ref.getDesktopTaskQueueRef()).toBe(queue)
      const store = f.realTranscript.getTranscriptStore()
      expect(f.realTranscript.getTranscriptStore()).toBe(store)
      expect(storeOptions.db).toBe(f.sqlite)
      expect(f.counts().databaseReads).toBe(2)
      const model = f.realTranscript.getModelManager()
      expect(f.realTranscript.getModelManager()).toBe(model)
      expect(modelOptions.modelsDir).toBe('/fixture/userData/models/transcription')
      const subscribed = queue.subscribe.bind(queue)
      let listener
      queue.subscribe = (callback) => {
        calls.push(['queue-subscribe'])
        listener = callback
        return subscribed(callback)
      }
      f.realTranscript.subscribeTranscriptBroadcasts()
      expect(typeof listener).toBe('function')
      listener({ type: 'not-a-transcript-event' })
      listener({ type: 'transition', taskId: 'missing' })
      sendBurst()
      expect(calls.filter(([kind]) => kind === 'transcript-store')).toHaveLength(1)
      expect(calls.filter(([kind]) => kind === 'model-manager')).toHaveLength(1)
      expect(calls.filter(([kind]) => kind === 'timer')).toEqual([
        ['timer', 250],
        ['timer', 250]
      ])
      expect(f.counts().routers).toBe(1)
      expect(selected).toHaveLength(revision ? 0 : 1)
      return calls
    } finally {
      await f.close()
      expect(timers.size).toBe(0)
    }
  }
  expect(await run()).toEqual(await run('7d3ca56e'))
})

for (const format of ['md', 'pdf', 'png', 'pages']) {
  test(`activated extension chat ${format} export reads the published IPC task and selected History`, async () => {
    const run = async (revision) => {
      const calls = []
      const threadId = '12345678-1234-4234-8234-123456789abc'
      const messageId = '22345678-1234-4234-8234-123456789abc'
      const source = 'https://example.com/movie'
      const f = await graph(revision, true, (providers) => {
        providers.extraEntries = [['actions', './lib/extension-chat-actions']]
        providers.extraFiles = {
          'lib/agent-chat-runner': 'chatRunner',
          'lib/agent-composer': 'composer',
          'lib/agent-image-attachments': 'images',
          'lib/cloud-device': 'cloud',
          'lib/share-capture-window': 'shareCapture'
        }
        providers.chatRunner = {
          attachAgentImages: () => {
            throw new Error('Unexpected image attachment')
          }
        }
        providers.composer = {
          getAgentComposerOptions: () => ({}),
          selectAgentComposerModel: () => {}
        }
        providers.images = { importAgentImageData: () => [] }
        providers.cloud = { dislikeCloudResult: () => {} }
        providers.aiStore.aiStore.getSnapshot = () => ({ prompts: [] })
        providers.markdown.markdownWithEmbeddedImages = async (...args) => {
          calls.push(['markdown', ...args])
          return args[0]
        }
        providers.markdown.renderMarkdownPdf = async (options, signal) => {
          calls.push(['pdf', options, signal?.aborted])
          return Buffer.from('PDF')
        }
        providers.shareCapture = {
          captureShareCardPng: async (payload) => {
            calls.push(['png', payload])
            return Buffer.from('PNG')
          },
          captureShareCardPages: async (payload, count) => {
            calls.push(['pages', payload, count])
            return [Buffer.from('first'), Buffer.from('second')]
          }
        }
      })
      try {
        expect(await f.actions.executeExtensionChatAction('videos', {})).toEqual({
          videos: [],
          nextCursor: null
        })
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(f.counts().routers).toBe(0)
        const q = f.queue.getDesktopTaskQueue()
        await q.importCompleted({
          id: 'movie',
          input: { kind: 'video', url: source, title: 'Movie', thumbnail: 'cover' },
          output: { filePath: '/fixture/movie.mp4', fileSize: 1 }
        })
        f.threads.set(threadId, {
          id: threadId,
          downloadId: 'movie',
          promptId: 'chat',
          leafId: messageId,
          messages: [
            { id: 'user', role: 'user', parentId: null, text: 'Question' },
            { id: messageId, role: 'assistant', parentId: 'user', runId: 'run', text: 'Answer' }
          ],
          runs: [{ id: 'run', status: 'completed' }],
          artifacts: []
        })
        const input = {
          threadId,
          messageId,
          format: format === 'pages' ? 'png' : format,
          split: format === 'pages',
          imageCount: 2
        }
        const controller = new AbortController()
        const result = await f.actions.executeExtensionChatAction(
          'export',
          input,
          controller.signal
        )
        expect(result).toHaveLength(format === 'pages' ? 2 : 1)
        expect(result[0].name).toContain('Movie')
        const history = await f.channels.get('history.getHistory')({ sender: {} })
        expect(history.map((row) => row.id)).toEqual(['movie'])
        const taskReads = []
        const get = q.get.bind(q)
        q.get = (id) => {
          taskReads.push(id)
          return get(id)
        }
        await f.actions.exportExtensionChatReply(input, controller.signal)
        expect(taskReads).toContain('movie')
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts().routers).toBe(1)
        if (format === 'png' || format === 'pages') {
          expect(calls[0][1]).toMatchObject({
            markdown: 'Answer',
            sourceTitle: 'Movie',
            coverSrc: 'cover'
          })
        }
        return { calls, result }
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('f28d553c'))
  })
}

test('activated real preload exposes document transport without acquiring a desktop owner', async () => {
  const run = async (revision) => {
    const calls = []
    const exposed = new Map()
    const ipc = new EventEmitter()
    ipc.send = (channel, ...args) => calls.push(['send', channel, ...args])
    ipc.invoke = async (channel) => {
      calls.push(['invoke', channel])
      return { session: 'document' }
    }
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [['preload', '../preload/index']]
      providers.extraModules = {
        '@better-auth/electron/preload': 'authPreload',
        '@electron-toolkit/preload': 'toolkitPreload'
      }
      providers.process = { ...process, contextIsolated: true }
      providers.authPreload = { setupRenderer: (options) => calls.push(['auth', options]) }
      providers.toolkitPreload = { electronAPI: { fixture: 'electron' } }
      providers.electron.ipcRenderer = ipc
      providers.electron.webUtils = { getPathForFile: () => '/fixture/drop.mp4' }
      providers.electron.contextBridge = {
        exposeInMainWorld: (name, value) => {
          calls.push(['expose', name])
          exposed.set(name, value)
        }
      }
    })
    try {
      expect([...exposed.keys()]).toEqual(['electron', 'api', 'vidbeeRpc'])
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const values = []
      const bridge = exposed.get('vidbeeRpc')
      const release = bridge.subscribe((value) => values.push(value))
      const [channel] = ipc.eventNames()
      const [listener] = ipc.listeners(channel)
      ipc.emit(channel, { nativeEvent: true }, 'frame')
      expect(values).toEqual(['frame'])
      release()
      release()
      listener({ nativeEvent: true }, 'late')
      expect(ipc.listenerCount(channel)).toBe(0)
      expect(values).toEqual(['frame'])
      expect(await bridge.connect()).toEqual({ session: 'document' })
      bridge.send('request')
      bridge.disconnect('document')
      const api = exposed.get('api')
      const subscription = api.on('test-event', (...args) => values.push(args))
      ipc.emit('test-event', { nativeEvent: true }, 1, 2)
      api.removeListener('test-event', subscription)
      expect(values).toEqual(['frame', [1, 2]])
      expect(api.getPathForFile({})).toBe('/fixture/drop.mp4')
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      return calls
    } finally {
      await f.preload.preloadLogging.dispose()
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('7d3ca56e'))
})

test('activated desktop retains an independent real standalone CLI queue and shutdown lifetime', async () => {
  const run = async (revision) => {
    const f = await graph(revision)
    let local
    try {
      const file = resolve('apps/cli-legacy/src/local-client.ts')
      const source = revision
        ? frozenBlob(revision, 'apps/cli-legacy/src/local-client.ts')
        : readFileSync(file, 'utf8')
      const module = { exports: {} }
      const compiled = transformSync(
        source.replaceAll(
          'import.meta.url',
          JSON.stringify(nativeRequire('node:url').pathToFileURL(file).href)
        ),
        {
          loader: 'ts',
          format: 'cjs',
          supported: { 'dynamic-import': false }
        }
      ).code
      runInThisContext(`(function(require,module,exports){${compiled}\n})`)(
        nativeRequire,
        module,
        module.exports
      )
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      local = await module.exports.createLocalClient({
        executor: {
          run: () => {
            throw new Error('Unexpected CLI dispatch')
          }
        },
        defaultDownloadDir: '/fixture/cli',
        filePresent: () => true
      })
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const desktop = f.queue.getDesktopTaskQueue()
      expect(local.api).not.toBe(desktop)
      for (const [api, id] of [
        [local.api, 'cli-only'],
        [desktop, 'desktop-only']
      ]) {
        await api.importCompleted({
          id,
          input: { kind: 'video', url: `https://example.com/${id}`, title: id },
          output: { filePath: `/fixture/${id}.mp4`, fileSize: 1 }
        })
      }
      expect(local.api.get('desktop-only')).toBeUndefined()
      expect(desktop.get('cli-only')).toBeUndefined()
      const result = (await local.list({})).items.map((task) => [task.id, task.status])
      expect(result).toEqual([['cli-only', 'completed']])
      await local.shutdown()
      await local.shutdown()
      expect(f.ref.getDesktopTaskQueueRef()).toBe(desktop)
      expect(desktop.get('desktop-only').status).toBe('completed')
      expect(f.counts().routers).toBe(1)
      return result
    } finally {
      await local?.shutdown()
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('f28d553c'))
})

for (const packaged of [false, true]) {
  test(`activated real account cold import preserves eager auth construction in ${packaged ? 'packaged' : 'development'} mode`, async () => {
    const run = async (revision) => {
      const calls = []
      const client = {}
      const f = await graph(revision, true, (providers, trace) => {
        providers.realServices = ['ipc/services/account-service']
        providers.extraEntries = [['auth', './lib/auth-client']]
        providers.extraModules = {
          '@better-auth/electron/client': 'authPlugin',
          '@better-auth/electron/storage': 'authStorage',
          'better-auth/client': 'authFactory'
        }
        providers.process = { ...process, resourcesPath: '/fixture/resources', env: {} }
        providers.electron.app.isPackaged = packaged
        providers.authStorage = {
          storage: (options) => {
            calls.push(['storage', options])
            return { fixture: 'storage' }
          }
        }
        providers.authPlugin = {
          electronClient: ({ sanitizeUser, ...options }) => {
            calls.push([
              'plugin',
              options,
              sanitizeUser({
                id: 'fixture',
                email: 'fixture@example.invalid',
                name: 'Fixture',
                secretField: 'excluded'
              })
            ])
            return { fixture: 'plugin' }
          }
        }
        providers.authFactory = {
          createAuthClient: (options) => {
            trace.push(['auth-construction'])
            calls.push(['client', options])
            return client
          }
        }
      })
      try {
        expect(f.auth.authClient).toBe(client)
        expect(calls.map(([kind]) => kind)).toEqual(['storage', 'plugin', 'client'])
        expect(calls[1][1]).toMatchObject({
          callbackPath: '/auth/callback',
          channelPrefix: 'vidbee-auth',
          clientID: 'electron',
          protocol: { scheme: 'com.vidbee' },
          storage: { fixture: 'storage' }
        })
        expect(calls[1][2]).toEqual({
          id: 'fixture',
          email: 'fixture@example.invalid',
          name: 'Fixture',
          image: null
        })
        expect(calls[2][1].baseURL).toBe(
          packaged ? 'https://api.vidbee.org' : 'http://localhost:3000'
        )
        const kinds = f.trace.map(([kind]) => kind)
        expect(kinds.indexOf('auth-construction')).toBeLessThan(kinds.indexOf('handle'))
        expect(f.channels.has('account.getOverview')).toBe(true)
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        return calls
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('7d3ca56e'))
  })
}

test('activated cold media and cookie graph retains lazy player, capture, cache and extension session owners', async () => {
  const run = async (revision) => {
    const calls = []
    const f = await graph(revision, true, (providers) => {
      providers.realServices = [
        'ipc/services/browser-cookies-service',
        'ipc/services/file-system-service',
        'ipc/services/player-service',
        'ipc/services/thumbnail-service'
      ]
      providers.extraEntries = [
        ['captureHost', './lib/share-capture-window'],
        ['cookieHost', './lib/extension-cookies'],
        ['playerHost', './lib/player-host'],
        ['thumbnailHost', './lib/thumbnail-cache'],
        ['posterHost', './lib/local-poster']
      ]
      providers.extraFiles = { 'lib/extension-cookies': null }
      const getSetting = providers.settings.settingsManager.get.bind(
        providers.settings.settingsManager
      )
      providers.settings.settingsManager.get = (key) =>
        key === 'extensionCookieSources' ? [] : getSetting(key)
      providers.settings.settingsManager.getAll = () => ({})
      providers.settings.settingsManager.set = (key, value) =>
        calls.push(['settings-set', key, value])
      for (const name of ['system', 'window', 'player', 'thumbnail']) {
        providers.logger.scopedLoggers[name] = providers.logger.scopedLoggers.engine
      }
      providers.electron.app.getPath = (key) => {
        calls.push(['path', key])
        return `/fixture/${key}`
      }
      providers.electron.BrowserWindow = class {
        static getAllWindows() {
          return []
        }
        constructor() {
          throw new Error('Cold capture import must not create a window')
        }
      }
      providers.electron.ipcMain.on = (channel) => calls.push(['on', channel])
      providers.fs.existsSync = (file) => {
        calls.push(['exists', file])
        return false
      }
      providers.setTimeout = () => {
        throw new Error('Cold media import must not allocate timers')
      }
    })
    try {
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      const eager = calls.slice()
      expect(eager).toEqual([['path', 'appData']])
      expect(await f.channels.get('thumbnail.getThumbnailPath')({ sender: {} }, null)).toBeNull()
      expect(await f.channels.get('thumbnail.getLocalPoster')({ sender: {} }, null)).toBeNull()
      const connection = await f.channels.get('browserCookies.getExtensionConnection')({
        sender: {}
      })
      expect(connection).toEqual(f.cookieHost.getExtensionCookieConnection())
      expect(connection.connected).toBe(false)
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.playerHost.getPlayerHost()).toBe(f.playerHost.getPlayerHost())
      expect(f.thumbnailHost.thumbnailCache).toBe(f.thumbnailHost.thumbnailCache)
      expect(f.posterHost.localPosterCache).toBe(f.posterHost.localPosterCache)
      const q = f.queue.getDesktopTaskQueue()
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.counts().routers).toBe(1)
      expect(f.counts().databaseReads).toBe(1)
      expect(await f.channels.get('browserCookies.getExtensionConnection')({ sender: {} })).toEqual(
        connection
      )
      await f.playerHost.stopPlayerHost()
      f.captureHost.destroyShareCaptureWindow()
      f.cookieHost.clearExtensionCookies()
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.counts().routers).toBe(1)
      return { eager, calls, connection }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('7d3ca56e'))
})

// Re-evaluate compiled IPC with the same bundled dependency namespaces. This is the
// retained-dependency contract; electron-vite's process restart is tested separately.
test('compiled ipc reevaluation retains every installed owner and replaces registered handlers without acquisition', async () => {
  const run = async (revision) => {
    const file = 'apps/desktop/src/main/ipc/index.ts'
    const source = revision ? frozenBlob(revision, file) : readFileSync(file, 'utf8')
    const imports = [
      ...new Set([...source.matchAll(/(?:from\s+|import\s*)'([^']+)'/g)].map((match) => match[1]))
    ]
    let electron
    const f = await graph(revision, true, (providers) => {
      electron = providers.electron
      providers.extraEntries = imports
        .filter((id) => id !== 'electron')
        .map((id, index) => [`reloadDependency${index}`, id.startsWith('.') ? `./ipc/${id}` : id])
    })
    const dependencies = new Map([['electron', electron]])
    imports
      .filter((id) => id !== 'electron')
      .forEach((id, index) => {
        dependencies.set(id, f[`reloadDependency${index}`])
      })
    const compiled = transformSync(source, { loader: 'ts', format: 'cjs' }).code
    const reload = () => {
      const module = { exports: {} }
      runInThisContext(`(function(require,module,exports){${compiled}\n})`)(
        (id) => {
          if (!dependencies.has(id)) {
            throw new Error(`Unprovided reload dependency: ${id}`)
          }
          return dependencies.get(id)
        },
        module,
        module.exports
      )
      return module.exports
    }
    try {
      const owners = f.registry?.downloadsActivation
      const registryIdentity = f.registry?.downloadsRegistryIdentity
      const mediaOwners = f.mediaRegistry?.mediaActivation
      const mediaIdentity = f.mediaRegistry?.mediaRegistryIdentity
      const families = owners && Object.values(owners)
      const names = [...f.channels.keys()]
      const previous = new Map(f.channels)
      const cold = reload()
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
      expect([...f.channels.keys()]).toEqual(names)
      expect(cold.services.history).not.toBe(f.ipc.services.history)
      // Decorated methods register when their retained service module evaluates.
      // IPC itself replaces only its explicit PDF override on each evaluation.
      expect(f.channels.get('history.getHistoryCount')).toBe(
        previous.get('history.getHistoryCount')
      )
      expect(f.channels.get('fs.saveMarkdownPdf')).not.toBe(previous.get('fs.saveMarkdownPdf'))
      const q = f.queue.getDesktopTaskQueue()
      const native = f.databaseRuntimeReads[0]
      await q.importCompleted({
        id: 'reload-task',
        input: { kind: 'video', url: 'https://example.com/reload', title: 'Reload' },
        output: { filePath: '/fixture/reload.mp4', fileSize: 1 }
      })
      const first = f.channels.get('fs.saveMarkdownPdf')
      const hot = reload()
      const final = reload()
      expect(f.channels.get('fs.saveMarkdownPdf')).not.toBe(first)
      expect(hot.services.history).not.toBe(final.services.history)
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      if (!revision) {
        expect(native).toBeDefined()
        expect(f.databaseRuntimeReads).toEqual([native])
        expect(f.databaseRuntimeReads[0].handle).toBe(f.sqlite)
      }
      expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: revision ? 1 : 0 })
      if (!revision) {
        expect(f.mediaRegistry.mediaRegistryIdentity).toBe(mediaIdentity)
        expect(f.mediaRegistry.mediaActivation).toBe(mediaOwners)
        expect(
          f.trace.filter(
            ([kind, message]) => kind === 'warn' && String(message).startsWith('Media ')
          )
        ).toEqual(
          ['files', 'thumbnail', 'player', 'cookies'].map((family) => [
            'warn',
            `Media ${family} activation already installed; retaining the first owner`
          ])
        )
        expect(f.registry.downloadsRegistryIdentity).toBe(registryIdentity)
        expect(f.registry.downloadsActivation).toBe(owners)
        expect(Object.values(owners)).toEqual(families)
        for (const [index, owner] of Object.values(owners).entries()) {
          expect(owner).toBe(families[index])
        }
        const warnings = f.trace.filter(
          ([kind, message]) =>
            kind === 'warn' &&
            String(message).startsWith('Downloads ') &&
            String(message).includes('activation already installed')
        )
        expect(warnings).toHaveLength(5)
      }
      const counts = await f.channels.get('history.getHistoryCount')({ sender: {} })
      expect(counts).toMatchObject({ completed: 1, total: 1 })
      const event = { sender: {} }
      const options = { markdown: '# Reload' }
      const direct = final.services.fs.saveMarkdownPdf({ event, sender: event.sender }, options)
      expect(f.channels.get('fs.saveMarkdownPdf')(event, options)).toEqual(direct)
      return { names, counts, direct }
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(withMappingQueueChannels(await run('7d3ca56e')))
})

// Execute the installed development watcher, replacing only build/process I/O.
// No Electron process or development server is started by this test.
test('installed electron-vite main rebuild restarts its owned process instead of reloading ipc in a surviving registry', async () => {
  const directory = resolve(nativeRequire.resolve('electron-vite'), '..')
  const index = readFileSync(resolve(directory, 'index.js'), 'utf8')
  const relative = index.match(/export \{ createServer \} from '([^']+)'/)[1]
  const entry = resolve(directory, relative)
  const calls = []
  let closeBundle
  let generation = 0
  const environment = process.env.NODE_ENV_ELECTRON_VITE
  const fixture = {
    async resolveConfig() {
      return { config: { main: { build: { watch: {} } } } }
    },
    startElectron(root) {
      const current = ++generation
      calls.push(['start', current, root])
      return {
        removeAllListeners: () => calls.push(['remove-listeners', current]),
        kill: () => calls.push(['kill', current])
      }
    },
    logger: {
      info() {},
      error(error) {
        throw new Error(error)
      }
    },
    async build(config) {
      closeBundle = config.plugins.find(
        (plugin) => plugin.name === 'vite:electron-watcher'
      ).closeBundle
      closeBundle()
    }
  }
  const compiled = await build({
    entryPoints: [entry],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    external: ['watcher-fixture'],
    plugins: [
      {
        name: 'development-process-boundaries',
        setup(builder) {
          builder.onResolve({ filter: /^vite$|^\.\/lib-/ }, (args) => ({
            path: args.path === 'vite' ? 'vite' : 'runtime',
            namespace: 'watcher-provider'
          }))
          builder.onLoad({ filter: /.*/, namespace: 'watcher-provider' }, ({ path }) => ({
            contents:
              path === 'vite'
                ? `const f = require('watcher-fixture'); export const createLogger = () => f.logger;
               export const mergeConfig = (config, extra) => ({ ...config, ...extra });
               export const build = f.build; export const createServer = () => { throw new Error('No renderer'); };`
                : `const f = require('watcher-fixture'); export const r = f.resolveConfig;
               export const s = f.startElectron; export const c = () => 'localhost';`
          }))
        }
      }
    ]
  })
  try {
    const module = { exports: {} }
    runInThisContext(`(function(require,module,exports){${compiled.outputFiles[0].text}\n})`)(
      (id) => (id === 'watcher-fixture' ? fixture : nativeRequire(id)),
      module,
      module.exports
    )
    await module.exports.createServer({ root: '/fixture/development' }, {})
    expect(calls).toEqual([['start', 1, '/fixture/development']])
    closeBundle()
    closeBundle()
    expect(calls).toEqual([
      ['start', 1, '/fixture/development'],
      ['remove-listeners', 1],
      ['kill', 1],
      ['start', 2, '/fixture/development'],
      ['remove-listeners', 2],
      ['kill', 2],
      ['start', 3, '/fixture/development']
    ])
  } finally {
    if (environment === undefined) {
      delete process.env.NODE_ENV_ELECTRON_VITE
    } else {
      process.env.NODE_ENV_ELECTRON_VITE = environment
    }
  }
})

for (const published of [false, true]) {
  test(`activated directory and quit-confirmation peeks preserve publication=${published} without another owner`, async () => {
    const run = async (revision) => {
      const calls = []
      let respond
      let quit
      const quitObserved = new Promise((resolve) => {
        quit = resolve
      })
      const f = await graph(revision, true, (providers) => {
        const getSetting = providers.settings.settingsManager.get.bind(
          providers.settings.settingsManager
        )
        providers.settings.settingsManager.get = (key) =>
          key === 'language' ? 'en' : getSetting(key)
        providers.extraEntries = [
          ['directory', './lib/agent-run-event'],
          ['quitConfirmation', './lib/quit-confirmation-host']
        ]
        providers.electron.dialog = {
          showMessageBox: (options) => {
            calls.push(['dialog', options])
            return new Promise((resolve) => {
              respond = resolve
            })
          }
        }
        providers.electron.app.quit = () => {
          calls.push(['quit'])
          quit()
        }
      })
      try {
        const thread = {
          id: 'thread',
          downloadId: 'peek-video',
          promptId: 'summary',
          messages: [],
          runs: []
        }
        const before = f.directory.agentDirectorySummary(thread)
        expect(before.title).toBe('')
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        if (!published) {
          expect(f.quitConfirmation.deferAppQuitIfNeeded()).toBe(false)
          expect(calls).toEqual([])
          expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
          expect(f.counts().databaseReads).toBe(0)
          return { before, calls }
        }
        const q = f.queue.getDesktopTaskQueue()
        await q.importCompleted({
          id: 'peek-video',
          input: { kind: 'video', url: 'https://example.com/peek', title: ' Selected video ' },
          output: { filePath: '/fixture/peek.mp4', fileSize: 1 }
        })
        const reads = []
        const get = q.get.bind(q)
        q.get = (id) => {
          reads.push(['get', id])
          return get(id)
        }
        const stats = q.stats.bind(q)
        q.stats = () => {
          reads.push(['stats'])
          return { ...stats(), byStatus: { running: 1 } }
        }
        const after = f.directory.agentDirectorySummary(thread)
        expect(after.title).toBe('Selected video')
        expect(reads).toEqual([['get', 'peek-video']])
        expect(f.quitConfirmation.deferAppQuitIfNeeded()).toBe(true)
        expect(f.quitConfirmation.deferAppQuitIfNeeded()).toBe(true)
        expect(reads).toEqual([['get', 'peek-video'], ['stats'], ['stats']])
        expect(calls).toHaveLength(1)
        expect(calls[0][0]).toBe('dialog')
        respond({ response: 1 })
        await quitObserved
        expect(f.quitConfirmation.deferAppQuitIfNeeded()).toBe(false)
        expect(calls.at(-1)).toEqual(['quit'])
        expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
        expect(f.counts()).toEqual({ databaseReads: 1, routers: 1, legacyQueues: revision ? 1 : 0 })
        return { before, after, calls, reads }
      } finally {
        await f.close()
      }
    }
    expect(await run()).toEqual(await run('7d3ca56e'))
  })
}

test('activated HistorySupplier RPC reads nonzero legacy-channel state through the same native History owner', async () => {
  const run = async (revision) => {
    const f = await graph(revision, true, (providers) => {
      providers.extraEntries = [
        ['nativeHistory', './lib/legacy/HistoryManager.entry'],
        ['historySupplier', './ipc/legacy/HistorySupplier.entry'],
        ['historyRpc', './ipc/HistoryRpc.layer'],
        ['subscriptionsOwner', './ipc/DocumentSubscriptions.service'],
        ['admissionOwner', './ipc/ElectronRpcAdmission.service'],
        ['operationsOwner', './runtime/ApplicationOperations.layer']
      ]
    })
    try {
      expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
      expect(f.counts().databaseReads).toBe(0)
      if (!revision) {
        expect(f.registry.downloadsActivation.history.owner).toBe(
          f.nativeHistory.historySupplierOwner
        )
      }
      const q = f.queue.getDesktopTaskQueue()
      await q.importCompleted({
        id: 'supplier-task',
        input: { kind: 'video', url: 'https://example.com/supplier', title: 'Supplier task' },
        output: { filePath: '/fixture/supplier.mp4', fileSize: 1 }
      })
      const identity = {
        document: 'supplier-document',
        client: 'supplier-client',
        generation: 1,
        epoch: 'supplier-epoch'
      }
      const admission = f.admissionOwner.makeAdmission(f.admissionOwner.limits)
      const subscriptions = f.subscriptionsOwner.makeSubscriptions({
        identity,
        onTerminal: () => {}
      })
      const program = Effect.fnUntraced(function* () {
        yield* admission.connect(identity.document, 'supplier-window')
        const operations = yield* f.operationsOwner.makeOperations(admission.operationAccount)
        const handlers = yield* f.historyRpc
          .makeHistoryRpcHandlers({
            subscriptions,
            operations,
            originAccount: 'supplier-window'
          })
          .pipe(Effect.provide(f.historySupplier.historySupplierLayer))
        const before = yield* handlers['History.GetHistoryCount']()
        expect(before.exit).toEqual({
          _tag: 'Success',
          value: { active: 0, completed: 1, error: 0, cancelled: 0, total: 1 }
        })
        const detail = yield* handlers['History.GetHistoryById']({ id: 'supplier-task' })
        expect(detail.exit._tag).toBe('Success')
        expect(detail.exit.value.id).toBe('supplier-task')
        const removed = yield* Effect.promise(() =>
          f.channels.get('history.removeHistoryItem')({ sender: {} }, 'supplier-task')
        )
        expect(removed).toBe(true)
        const after = yield* handlers['History.GetHistoryCount']()
        expect(after.exit.value.total).toBe(0)
        yield* operations.closeAdmission
        yield* operations.drain
        yield* subscriptions.disconnect
        return {
          before,
          detail: { id: detail.exit.value.id, title: detail.exit.value.title },
          after
        }
      })
      const result = await Effect.runPromise(Effect.scoped(program()))
      expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
      expect(f.counts()).toEqual({ databaseReads: 2, routers: 1, legacyQueues: revision ? 1 : 0 })
      if (!revision) {
        expect(f.databaseRuntimeReads.length).toBeGreaterThan(0)
        for (const native of f.databaseRuntimeReads) {
          expect(native.handle).toBe(f.sqlite)
          expect(native.runtime).toBe(f.databaseRuntimeReads[0].runtime)
          expect(native.sql).toBe(f.databaseRuntimeReads[0].sql)
        }
      }
      return result
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('7d3ca56e'))
})

// Exercise the complete b installer below the actual IPC bootstrap. Only raw
// providers are replaced; the decorated services, binders and PDF override run.
for (const mode of ['success', 'cancel', 'throw', 'reject', 'thenable', 'deferred']) {
  test(`activated combined media bootstrap preserves raw calls and PDF override on ${mode}`, async () => {
    const failure = { operation: 'media-host-failure' }
    const pdfOptions = { markdown: '# Media', defaultFileName: 'media.pdf', title: 'Media' }
    const source = { filePath: '/fixture/movie.mp4' }
    const event = { sender: {} }
    const input = { event, sender: event.sender }
    const run = async (revision) => {
      const calls = []
      const witnesses = { files: 0, thumbnail: 0, player: 0, cookies: 0 }
      const providerResult = { url: 'fixture://movie', path: '/fixture/movie.mp4' }
      const outcome = (stage, value) => {
        calls.push(['provider', stage])
        if (mode === 'throw') {
          throw failure
        }
        if (mode === 'reject') {
          return Promise.reject(failure)
        }
        if (mode === 'thenable') {
          return Object.defineProperty(
            {
              catch() {
                calls.push(['catch', stage])
                return this
              }
            },
            'then',
            {
              value: (resolve) => {
                calls.push(['then', stage])
                resolve(value)
              }
            }
          )
        }
        if (mode === 'deferred') {
          return new Promise((resolve) =>
            queueMicrotask(() => {
              calls.push(['release', stage])
              resolve(value)
            })
          )
        }
        return Promise.resolve(value)
      }
      const f = await graph(revision, true, (providers) => {
        providers.observeMediaInstallation = (record) => {
          for (const family of Object.keys(witnesses)) {
            const selected = record[family]
            record[family] = new Proxy(selected, {
              get(target, key, receiver) {
                const value = Reflect.get(target, key, receiver)
                if (typeof value !== 'function') {
                  return value
                }
                return function (...args) {
                  witnesses[family]++
                  return Reflect.apply(value, this, args)
                }
              }
            })
          }
        }
        providers.logger.scopedLoggers.system = providers.logger.scopedLoggers.engine
        providers.realServices = [
          'ipc/services/file-system-service',
          'ipc/services/browser-cookies-service',
          'ipc/services/player-service',
          'ipc/services/thumbnail-service'
        ]
        providers.extraFiles = {
          'lib/thumbnail-cache': 'thumbnailCache',
          'lib/local-poster': 'posterCache',
          'lib/player-host': 'playerHost',
          'lib/share-capture-window': 'shareCapture',
          'lib/share-image-split': 'splitImages',
          portable: 'portable'
        }
        providers.extraModules = { 'node:fs/promises': 'asyncFiles', 'node:os': 'os' }
        providers.os = { ...nativeRequire('node:os'), homedir: () => '/fixture/home' }
        providers.portable = { isPortableMode: false, getPortableDownloadsPath: () => '' }
        providers.asyncFiles = {
          stat(...args) {
            calls.push(['stat', this === providers.asyncFiles, ...args])
            return outcome('stat', { isFile: () => true })
          },
          writeFile(...args) {
            calls.push(['write', this === providers.asyncFiles, ...args])
            return outcome('write', undefined)
          },
          access(...args) {
            calls.push(['access', this === providers.asyncFiles, ...args])
            return outcome('access', undefined)
          }
        }
        providers.thumbnailCache = {
          thumbnailCache: {
            getThumbnailUrl(...args) {
              calls.push(['thumbnail', this === providers.thumbnailCache.thumbnailCache, ...args])
              return outcome('thumbnail', 'fixture://thumbnail')
            }
          }
        }
        providers.posterCache = {
          localPosterCache: {
            getPosterUrl(...args) {
              calls.push(['poster', this === providers.posterCache.localPosterCache, ...args])
              return outcome('poster', 'fixture://poster')
            }
          }
        }
        const player = {
          attach(...args) {
            calls.push(['attach', this === player, ...args])
            return outcome('attach', providerResult)
          },
          detach(...args) {
            calls.push(['detach', this === player, ...args])
            return outcome('detach', undefined)
          }
        }
        providers.playerHost = {
          getPlayerHost: () => {
            calls.push(['player'])
            return player
          }
        }
        providers.icon.setAppIconMenuState = (...args) => calls.push(['menu', ...args])
        providers.shareCapture = {
          captureShareCardPages: () => {
            throw failure
          }
        }
        providers.splitImages = {
          saveSplitShareImageFiles: () => {
            throw failure
          }
        }
        providers.electron.BrowserWindow.getFocusedWindow = () => {
          calls.push(['focused'])
          return null
        }
        providers.electron.dialog = {
          showSaveDialog(...args) {
            calls.push(['dialog', this === providers.electron.dialog, ...args])
            return outcome(
              'dialog',
              mode === 'cancel'
                ? { canceled: true }
                : { canceled: false, filePath: '/fixture/media.pdf' }
            )
          }
        }
        providers.markdown.writeMarkdownPdf = function (...args) {
          calls.push(['pdf-receiver-undefined', this === undefined])
          calls.push(['pdf', ...args])
          expect(args[1]).toBe(pdfOptions)
          return outcome('pdf', undefined)
        }
        providers.cookies.getExtensionCookieConnection = () => {
          calls.push(['connection'])
          return providerResult
        }
        providers.cookies.setExtensionCookieSourceOrder = (...args) => {
          calls.push(['order', ...args])
          return providerResult
        }
        providers.cookies.removeExtensionCookieSource = (...args) => {
          calls.push(['remove-source', ...args])
          return providerResult
        }
        providers.cookies.extensionCookieHealth = () => {
          calls.push(['health'])
          return null
        }
      })
      const observe = async (name, invoke) => {
        calls.push(['invoke', name])
        let settled = false
        const tick = () => {
          if (!settled) {
            calls.push(['turn'])
            queueMicrotask(tick)
          }
        }
        queueMicrotask(tick)
        try {
          const returned = invoke()
          calls.push(['returned', returned instanceof Promise])
          const value = await returned
          calls.push(['fulfilled', value])
          return value
        } catch (error) {
          expect(error).toBe(failure)
          calls.push(['rejected', error])
        } finally {
          settled = true
        }
      }
      try {
        if (!revision) {
          const record = f.mediaRegistry.mediaActivation
          expect(record).toBeDefined()
          expect(f.mediaInstaller.installMediaActivation()).toBe(record)
        }
        expect(f.ref.peekDesktopTaskQueueRef()).toBeNull()
        calls.length = 0
        const metadata = []
        for (const [family, method] of [
          ['fs', 'saveMarkdownPdf'],
          ['browserCookies', 'getExtensionConnection'],
          ['player', 'attach'],
          ['thumbnail', 'getThumbnailPath']
        ]) {
          const descriptor = Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(f.ipc.services[family]),
            method
          )
          metadata.push([
            family,
            method,
            descriptor.value.name,
            descriptor.value.length,
            descriptor.enumerable,
            descriptor.configurable,
            descriptor.writable
          ])
        }
        await observe('direct-pdf', () => f.ipc.services.fs.saveMarkdownPdf(input, pdfOptions))
        await observe('registered-pdf', () =>
          f.channels.get('fs.saveMarkdownPdf')(event, pdfOptions)
        )
        await observe('registered-file', () =>
          f.channels.get('fs.fileExists')(event, '/fixture/movie.mp4')
        )
        await observe('thumbnail', () =>
          f.channels.get('thumbnail.getThumbnailPath')(event, 'cover')
        )
        await observe('poster', () => f.channels.get('thumbnail.getLocalPoster')(event, source))
        const attached = await observe('attach', () =>
          f.channels.get('player.attach')(event, source)
        )
        if (attached !== undefined) {
          expect(attached).toBe(providerResult)
        }
        await observe('detach', () => f.channels.get('player.detach')(event))
        await observe('menu', () => f.channels.get('player.syncIconMenu')(event, source))
        const directConnection = await observe('direct-connection', () =>
          f.ipc.services.browserCookies.getExtensionConnection(input)
        )
        expect(directConnection).toBe(providerResult)
        const connection = await observe('connection', () =>
          f.channels.get('browserCookies.getExtensionConnection')(event)
        )
        expect(connection).toBe(providerResult)
        await observe('order', () =>
          f.channels.get('browserCookies.setExtensionSourceOrder')(event, ['one'])
        )
        await observe('remove', () =>
          f.channels.get('browserCookies.removeExtensionSource')(event, 'one')
        )
        if (!revision) {
          for (const family of Object.keys(witnesses)) {
            expect(witnesses[family], family).toBeGreaterThan(0)
          }
        }
        expect(f.counts()).toEqual({ databaseReads: 0, routers: 0, legacyQueues: 0 })
        return { calls, metadata }
      } finally {
        await f.close()
      }
    }
    const traced = async (revision, action = () => run(revision)) => {
      const names = []
      const execution = new AsyncLocalStorage()
      const originalSpan = Tracer.nativeTracer.span
      Tracer.nativeTracer.span = function (options) {
        if (execution.getStore() === names) {
          names.push(options.name)
        }
        return originalSpan.call(this, options)
      }
      try {
        return await execution.run(names, async () => ({ result: await action(), names }))
      } finally {
        Tracer.nativeTracer.span = originalSpan
      }
    }
    const actual = await traced()
    expect(actual.result).toEqual((await traced('f28d553c')).result)
    const integration = await traced('69cee14b')
    for (const name of actual.names) {
      expect(integration.names).toContain(name)
    }
    if (mode === 'success') {
      const control = await traced(undefined, () =>
        Effect.runPromise(Effect.void.pipe(Effect.withSpan('I3b.media.control')))
      )
      expect(control.names).toEqual(['I3b.media.control'])
      expect(integration.names).not.toContain(control.names[0])
    }
  })
}

test('activated full main entry owns two process coalescers across window replacement and recipient failure', async () => {
  const sdkModules = await loadBootSdkModules()
  const sendError = new Error('fixture send failure')
  const run = async (revision) => {
    const calls = []
    const selected = []
    const windows = []
    const engine = new EventEmitter()
    const timers = new Map()
    let timerId = 0
    let healthy = true
    let sendFailure = false
    let ready
    const f = await graph(revision, true, (providers) => {
      providers.resolveModuleMeta = true
      providers.observeCoalescer = (options) => selected.push(options)
      providers.extraEntries = [['mainApplication', './index']]
      providers.extraModules = {
        '@shared/constants': 'constants',
        '@electron-toolkit/utils': 'toolkit',
        '../../build/icon.png?asset': 'asset',
        ...Object.fromEntries(sdkModules.map(([name], index) => [name, `sdk${index}`]))
      }
      for (const [index, [, module]] of sdkModules.entries()) {
        providers[`sdk${index}`] = module
      }
      providers.constants = { APP_PROTOCOL: 'vidbee', APP_PROTOCOL_SCHEME: 'vidbee://' }
      providers.toolkit = {}
      providers.asset = 'fixture-icon'
      providers.extraFiles = {
        'config/logger-config': 'loggerConfig',
        'legacy/foundation-boot': 'mainFoundation',
        'legacy/foundation-windows': 'mainWindows',
        'lib/agent-artifacts': 'artifacts',
        'lib/app-quit': 'quit',
        'lib/auth-client': 'auth',
        'lib/DesktopDeepLinkFanout': 'deepLink',
        'lib/download-facade': 'engine',
        'lib/player-host': 'mainPlayer',
        'lib/privileged-schemes': 'schemes',
        'lib/quit-confirmation-host': 'confirmation',
        'lib/renderer-console-log': 'consoleGate',
        'lib/share-capture-window': 'captureWindow',
        'lib/startup-dependencies': 'startup',
        'lib/window-state': 'windowState',
        'local-api': 'localApi',
        'logging/ElectronLog.driver': 'mainLog',
        settings: 'emptySettings',
        tray: 'mainTray'
      }
      providers.loggerConfig = { configureLogger: () => calls.push(['configure-logger']) }
      providers.mainFoundation = {}
      providers.mainWindows = {
        registerFoundationWindow: (_contents, role) => calls.push(['window-role', role])
      }
      providers.artifacts = {}
      providers.quit = { isAppQuitting: () => false }
      providers.auth = { setupDesktopAuth: () => calls.push(['auth']) }
      providers.deepLink = {}
      providers.engine = { downloadEngine: engine }
      providers.mainPlayer = {}
      providers.schemes = {
        TRUSTWORTHY_CUSTOM_ORIGINS: [],
        installPrivilegedSchemeCollector: () => () => calls.push(['flush-schemes'])
      }
      providers.confirmation = {}
      providers.consoleGate = { createRendererConsoleLogGate: () => ({ flush() {}, handle() {} }) }
      providers.captureWindow = { destroyShareCaptureWindow: () => calls.push(['destroy-capture']) }
      providers.startup = {}
      providers.windowState = {
        getMainWindowState: () => ({ width: 800, height: 600 }),
        rememberMainWindowState() {}
      }
      providers.localApi = {}
      providers.emptySettings = {}
      providers.mainTray = {}
      providers.mainLog = {
        electronLog: {
          initialize: () => calls.push(['log-initialize']),
          warn: (...args) => calls.push(['warn', ...args])
        }
      }
      providers.subscriptions.getDesktopSubscriptions = () => new EventEmitter()
      providers.process = {
        argv: [],
        platform: 'linux',
        env: {},
        on: (event) => calls.push(['process-listener', event])
      }
      providers.electron.app = {
        ...providers.electron.app,
        setPath: (...args) => calls.push(['set-path', ...args]),
        setName: (...args) => calls.push(['set-name', ...args]),
        isPackaged: true,
        commandLine: { appendSwitch: (...args) => calls.push(['switch', ...args]) },
        requestSingleInstanceLock: () => true,
        on: (event) => calls.push(['app-listener', event]),
        whenReady: () => {
          ready = true
          return new Promise(() => {})
        }
      }
      providers.electron.ipcMain.on = (event) => calls.push(['ipc-listener', event])
      providers.electron.protocol = {
        registerSchemesAsPrivileged: (schemes) => calls.push(['schemes', schemes])
      }
      providers.electron.BrowserWindow = class extends EventEmitter {
        constructor(options) {
          super()
          calls.push(['window', options])
          windows.push(this)
          this.webContents = new EventEmitter()
          this.webContents.isDestroyed = () => !healthy
          this.webContents.isCrashed = () => false
          this.webContents.setWindowOpenHandler = () => {}
          this.webContents.send = (...args) => {
            calls.push(['send', windows.indexOf(this), ...args])
            if (sendFailure) {
              throw sendError
            }
          }
        }
        isDestroyed() {
          return false
        }
        loadURL(url) {
          calls.push(['load', url])
          return Promise.resolve()
        }
      }
      providers.setTimeout = (callback, interval) => {
        const id = ++timerId
        calls.push(['timer', id, interval])
        timers.set(id, { callback, interval })
        return id
      }
      providers.clearTimeout = (id) => {
        calls.push(['clear-timer', id])
        timers.delete(id)
      }
    })
    try {
      expect(ready).toBe(true)
      expect(selected).toHaveLength(revision ? 0 : 2)
      expect(timers.size).toBe(0)
      f.mainApplication.createWindow()
      const burst = () => {
        engine.emit('download-progress', 'movie', { percent: 0.1 })
        engine.emit('download-log', 'movie', 'first')
        engine.emit('download-progress', 'movie', { percent: 0.2 })
        engine.emit('download-log', 'movie', 'second')
      }
      burst()
      expect(timers.size).toBe(2)
      engine.emit('download-completed', 'movie')
      expect(timers.size).toBe(0)
      burst()
      engine.emit('download-queued', { id: 'movie' })
      expect(timers.size).toBe(0)
      healthy = false
      burst()
      for (const [id, timer] of timers) {
        timers.delete(id)
        timer.callback()
      }
      expect(timers.size).toBe(0)
      healthy = true
      sendFailure = true
      burst()
      engine.emit('download-cancelled', 'movie')
      expect(timers.size).toBe(0)
      sendFailure = false
      // Preserve base's repeated listener behavior while retaining the two module owners.
      f.mainApplication.createWindow()
      expect(windows).toHaveLength(2)
      expect(selected).toHaveLength(revision ? 0 : 2)
      expect(engine.listenerCount('download-progress')).toBe(2)
      burst()
      expect(timers.size).toBe(2)
      for (const [id, timer] of timers) {
        timers.delete(id)
        timer.callback()
      }
      engine.emit('download-error', 'movie', new Error('fixture failure'))
      expect(timers.size).toBe(0)
      return calls
    } finally {
      await f.close()
    }
  }
  expect(await run()).toEqual(await run('f28d553c'))
})

// Observe the same executable lifecycle boundaries in the git-loaded and current
// graphs. The observers retain every original body and invoke no replacement owner.
const configureInstalledLifecycle = (input, state) => {
  if (state.revision === 'f28d553c') {
    input.extraEntries = input.extraEntries.filter(
      ([name]) => !['deeplink', 'streamEngine'].includes(name)
    )
  }
  input.extraEntries.push(['telemetry', './lib/telemetry-disposal'])
  // This unchanged error module is shared so nominal tagged Error prototypes
  // remain comparable across independently bundled application graphs.
  input.extraFiles['../renderer/src/transport/DocumentDelivery.errors'] = 'deliveryErrors'
  input.deliveryErrors = nativeRequire('../src/renderer/src/transport/DocumentDelivery.errors.ts')
  input.observeLifecycleSource = (file, source) => {
    if (file === resolve(root, 'legacy/foundation-runtime.ts')) {
      return source.replace(
        '  legacyNativeOpen = false',
        '  require("fixture").lifecycleStage("close-native");\n  legacyNativeOpen = false'
      )
    }
    return source
  }
  input.lifecycleStage = state.stage
  const stop = (name) => () => {
    state.stage(name)
    if (state.scenario === `${name}-throw`) {
      throw state.original
    }
    return state.scenario === `${name}-reject` ? Promise.reject(state.original) : Promise.resolve()
  }
  input.agentStop.stopAllAgentRuns = stop('agents')
  input.promptStop.stopAllPromptRuns = stop('prompts')
  input.quitAllow.allowAppQuit = () => state.stage('allow')
  input.logger.warn = (...args) => state.trace.push(['warn', ...args])
  const ipc = input.electron.ipcMain
  const register = ipc.handle
  const remove = ipc.removeHandler
  let connected = false
  ipc.handle = (channel, callback) => {
    register(channel, callback)
    if (channel === 'vidbee:rpc:connect:v1') {
      connected = true
    }
  }
  ipc.removeHandler = (channel) => {
    remove(channel)
    if (channel === 'vidbee:rpc:connect:v1' && connected) {
      connected = false
      state.stage('interrupt')
      if (state.scenario === 'interrupt-cleanup-throw') {
        throw state.original
      }
    }
  }
  input.setTimeout = (callback, ms, ...args) => {
    if (ms !== 2000) {
      return setTimeout(callback, ms, ...args)
    }
    state.trace.push(['timer', ms])
    state.deadline = callback
    return 'joined-telemetry-timer'
  }
  input.clearTimeout = (id) => {
    if (id === 'joined-telemetry-timer') {
      state.trace.push(['clear-timer', id])
    } else {
      clearTimeout(id)
    }
  }
}

const observeInstalledLifecycle = async (f, state, api) => {
  const {
    Deferred,
    Exit,
    Fiber,
    channels,
    DesktopRpcs,
    DesktopRpcConnection,
    makeRetentionLedger,
    receivers,
    events,
    windows,
    appHost,
    operations
  } = api
  const { scenario, original, trace, stage } = state
  const runtime = f.foundation.foundationRuntime
  state.quit = f.quit
  const settle = (promise) =>
    promise.then(
      (value) => ({ value }),
      (error) => ({ error })
    )
  const snapshot = (name) =>
    trace.push([
      name,
      f.quit.isAppQuitting(),
      f.quit.isAppQuitPrepared(),
      f.foundation.foundationAdmission.stats()
    ])
  const dispose = runtime.dispose.bind(runtime)
  runtime.dispose = () => {
    stage('dispose')
    if (scenario === 'dispose-throw') {
      throw original
    }
    if (scenario === 'dispose-reject') {
      return Promise.reject(original)
    }
    return dispose()
  }
  const closeAdmission = operations.closeAdmission
  operations.closeAdmission = Effect.sync(() => {
    stage('close-admission')
    if (scenario === 'close-admission-throw') {
      throw original
    }
  }).pipe(Effect.andThen(closeAdmission))
  const drain = operations.drain
  operations.drain = Effect.sync(() => {
    stage('drain')
    if (scenario === 'drain-throw') {
      throw original
    }
  }).pipe(Effect.andThen(drain))
  f.queue.getDesktopInstagramProfileInspector().stop = () => {
    stage('profiles')
    if (scenario === 'profiles-throw') {
      throw original
    }
    return scenario === 'profiles-reject' ? Promise.reject(original) : Promise.resolve()
  }
  const work = Deferred.makeUnsafe()
  const native = Deferred.makeUnsafe()
  const boxStarted = Deferred.makeUnsafe()
  const box = Promise.withResolvers()
  let handle
  let nativeCall
  let inner
  let preparation
  let nativeResult
  let wireFiber
  let started = false
  const begin = () => {
    f.boot.startFoundationTransport()
    f.boot.startFoundationTransport()
    started = true
  }
  if (scenario === 'failed-start' || scenario === 'failed-start-no-retry') {
    const ipc = api.joinedProviders.electron.ipcMain
    const register = ipc.handle
    let fail = true
    ipc.handle = (channel, callback) => {
      if (channel === channels.connect && fail) {
        fail = false
        stage('startup-failure')
        throw original
      }
      return register(channel, callback)
    }
    expect(() => f.boot.startFoundationTransport()).toThrow(
      'Foundation transport failed to initialize'
    )
    expect(f.channels.has(channels.connect)).toBe(false)
    if (scenario === 'failed-start') {
      stage('startup-retry')
      begin()
    }
  } else if (scenario !== 'no-server') {
    begin()
  }
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.fnUntraced(function* () {
          if (started) {
            const sender = windows[0].webContents
            const event = { sender, senderFrame: sender.mainFrame }
            const { session } = f.channels.get(channels.connect)(event)
            const ledger = makeRetentionLedger()
            ledger.connect(session, String(sender.id))
            const protocol = yield* protocolClient().pipe(
              Effect.provideService(DesktopRpcConnection, {
                session,
                retention: ledger.document(session),
                listen: (receive) => Effect.sync(() => receivers.set(sender.id, receive)),
                send: (packet) => Effect.sync(() => events.emit(channels.message, event, packet))
              })
            )
            const client = yield* protocol.makeClient(DesktopRpcs)
            const version = yield* client['App.GetVersion']()
            expect(version.exit).toEqual({ _tag: 'Success', value: '1.0.0' })
            trace.push(['serialized-version', version.exit])
            appHost.messageBox = () => {
              stage('serialized-native-start')
              Deferred.doneUnsafe(boxStarted, Exit.void)
              return box.promise
            }
            wireFiber = yield* Effect.forkChild(
              client['App.ShowMessageBox']({ options: { message: 'pending quit' } })
            )
            yield* Deferred.await(boxStarted)
          } else {
            f.foundation.foundationAdmission.connectNow('81', '81')
          }
          handle = yield* Effect.promise(() =>
            runtime.runPromise(
              operations.accept({
                originAccount: '81',
                reserveBytes: 32,
                run: (accepted) =>
                  Effect.fnUntraced(function* () {
                    yield* accepted.registerCleanup(
                      Effect.sync(() => {
                        stage('operation-cleanup')
                        if (scenario === 'operation-cleanup-throw') {
                          throw original
                        }
                      })
                    )
                    stage('operation-start')
                    yield* Deferred.await(work)
                    yield* accepted.complete(Exit.succeed('completed'))
                    stage('operation-complete')
                  })()
              })
            )
          )
          nativeResult = settle(
            f.foundation.runFoundationPromise((call) => {
              nativeCall = call
              call.cleanup(() => {
                stage('native-cleanup')
                if (scenario === 'native-cleanup-throw') {
                  throw original
                }
              })
              return Effect.sync(() => stage('native-start')).pipe(
                Effect.andThen(Deferred.await(native)),
                Effect.as('native-result')
              )
            })
          )
          f.telemetry.registerTelemetryDisposal(() => {
            stage('telemetry')
            if (scenario === 'telemetry-throw') {
              throw original
            }
            if (scenario === 'telemetry-reject') {
              return Promise.reject(original)
            }
            if (scenario === 'telemetry-deadline') {
              queueMicrotask(() => state.deadline())
              return new Promise(() => {})
            }
            return Promise.resolve()
          })
          snapshot('before')
          let syncError
          try {
            preparation = f.quit.prepareAppQuit()
            expect(f.quit.prepareAppQuit()).toBe(preparation)
            inner = settle(preparation)
          } catch (error) {
            expect(error).toBe(original)
            syncError = error
          }
          snapshot('prefix')
          f.foundation.foundationAdmission.disconnectNow('81')
          snapshot('departed')
          yield* Effect.promise(() => new Promise((done) => setImmediate(done)))
          snapshot('pending')
          if (scenario === 'success' && !state.reenter) {
            expect(f.quit.isAppQuitPrepared()).toBe(false)
          }
          Deferred.doneUnsafe(work, Exit.void)
          const released = yield* Effect.promise(() => settle(runtime.runPromise(handle.released)))
          trace.push(['operation-released', released])
          if (!state.holdTransport) {
            box.resolve({ response: 0, checkboxChecked: false })
          }
          // Native completion remains owned even after transport interruption/departure.
          if (wireFiber) {
            yield* Fiber.interrupt(wireFiber)
          }
          yield* Effect.promise(() => new Promise((done) => setImmediate(done)))
          Deferred.doneUnsafe(native, Exit.void)
          const completed = yield* Effect.promise(() => nativeResult)
          if (scenario === 'native-cleanup-throw') {
            expect(completed.error).toBe(original)
          } else {
            expect(completed).toEqual({ value: 'native-result' })
          }
          trace.push(['native-result', completed])
          yield* Effect.promise(() => new Promise((done) => setImmediate(done)))
          snapshot('legacy-released-transport-held')
          box.resolve({ response: 0, checkboxChecked: false })
          expect(() =>
            nativeCall.use(() => {
              throw new Error('revoked callback ran')
            })
          ).toThrow()
          const outcome = inner ? yield* Effect.promise(() => inner) : { error: syncError }
          if (state.inner) {
            yield* Effect.promise(() => settle(state.inner))
          }
          snapshot('settled')
          if (preparation) {
            expect(f.quit.prepareAppQuit()).toBe(preparation)
          }
          if (!syncError) {
            const stopping = f.boot.stopFoundationTransport()
            const stopped = yield* Effect.promise(() => settle(stopping))
            expect(f.boot.stopFoundationTransport()).toBe(stopping)
            trace.push(['later-stop', stopped])
            try {
              f.boot.startFoundationTransport()
              trace.push(['later-start', f.channels.has(channels.connect)])
            } catch (error) {
              trace.push(['later-start-threw', error])
            }
          }
          trace.push([
            'later-native',
            yield* Effect.promise(() =>
              settle(f.foundation.runFoundationPromise(() => Effect.succeed('later')))
            )
          ])
          trace.push(['outcome', outcome, state.inner === preparation])
          if (scenario === 'success' && !state.reenter) {
            expect(outcome).toEqual({ value: undefined })
            expect(f.quit.isAppQuitPrepared()).toBe(true)
            expect(f.channels.has(channels.connect)).toBe(false)
          }
        })()
      )
    )
    if (state.reenter) {
      expect(state.trace).toContainEqual(expect.arrayContaining(['reentry', state.reenter]))
    }
    return trace
  } finally {
    Deferred.doneUnsafe(work, Exit.void)
    Deferred.doneUnsafe(native, Exit.void)
    box.resolve({ response: 0, checkboxChecked: false })
    runtime.dispose = dispose
    await dispose()
  }
}

const lifecycleState = (revision, scenario, reenter, original) => {
  const state = { revision, scenario, reenter, original, trace: [] }
  let entered = false
  state.stage = (name) => {
    state.trace.push(name)
    if (name === 'allow' && state.scenario === 'allow-throw') {
      throw state.original
    }
    if (name === reenter && !entered) {
      entered = true
      state.trace.push([
        'reentry',
        name,
        state.quit.isAppQuitting(),
        state.quit.isAppQuitPrepared()
      ])
      state.inner = state.quit.prepareAppQuit()
      state.inner.catch(() => {})
    }
  }
  return state
}
for (const scenario of [
  'success',
  'no-server',
  'failed-start',
  'failed-start-no-retry',
  'allow-throw',
  'interrupt-cleanup-throw',
  'operation-cleanup-throw',
  'native-cleanup-throw',
  'close-admission-throw',
  'drain-throw',
  'dispose-throw',
  'dispose-reject',
  'prompts-throw',
  'prompts-reject',
  'agents-throw',
  'agents-reject',
  'profiles-throw',
  'profiles-reject',
  'telemetry-throw',
  'telemetry-reject',
  'telemetry-deadline'
]) {
  test(`installed serialized lifecycle failure matrix (${scenario})`, async () => {
    const original = Object.assign(Object.create(null), { scenario })
    nativeRequire('node:assert/strict').deepEqual(
      await joinedInstalled(lifecycleState(undefined, scenario, undefined, original)),
      await joinedInstalled(
        lifecycleState(
          scenario === 'no-server' ? 'f28d553c' : '69cee14b',
          scenario,
          undefined,
          original
        )
      )
    )
  })
}
for (const stage of [
  'allow',
  'prompts',
  'agents',
  'profiles',
  'close-native',
  'close-admission',
  'drain',
  'interrupt',
  'operation-cleanup',
  'native-cleanup',
  'dispose',
  'telemetry'
]) {
  test(`installed serialized lifecycle reentry matrix (${stage})`, async () => {
    const original = Object.create(null)
    expect(await joinedInstalled(lifecycleState(undefined, 'success', stage, original))).toEqual(
      await joinedInstalled(lifecycleState('69cee14b', 'success', stage, original))
    )
  })
}

// This fixture crosses the shipping IPC installer and boot in one module graph.
// Only filesystem, Electron and cache/process providers are replaced; all native
// suppliers, handler layers, admission, operations and serialization remain real.
const joinedInstalled = async (lifecycle) => {
  const Context = await import('effect/Context')
  const Deferred = await import('effect/Deferred')
  const Exit = await import('effect/Exit')
  const Fiber = await import('effect/Fiber')
  const Stream = await import('effect/Stream')
  const { ApplicationOperations } = await import(
    '../src/main/runtime/ApplicationOperations.service.ts'
  )
  const { DesktopRpcs } = await import('../src/shared/Desktop.rpc.ts')
  const { channels, makeRetentionLedger } = await import(
    '../src/renderer/src/transport/ElectronRpc.model.ts'
  )
  const { DesktopRpcConnection } = await import(
    '../src/renderer/src/transport/ElectronRpcClient.layer.ts'
  )
  const receivers = new Map()
  const events = new EventEmitter()
  const nativeCalls = []
  let profileMode = 'failure'
  let playlistEntries = []
  let metadataMode = 'success'
  let nativeMode = 'success'
  let nativeTarget
  let reenter = () => {}
  const nativeFailure = new Error('joined native provider failed')
  const observeNative = (name, args, result) => {
    nativeCalls.push([name, ...args])
    if (name !== nativeTarget) {
      return result
    }
    if (nativeMode === 'throw') {
      throw nativeFailure
    }
    if (nativeMode === 'reject') {
      return Promise.reject(nativeFailure)
    }
    if (nativeMode === 'thenable') {
      return Object.defineProperty({}, 'then', {
        value: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
      })
    }
    if (nativeMode === 'reentry') {
      reenter()
    }
    return result
  }
  const captureReleased = Deferred.makeUnsafe()
  const releaseCapture = (kind, callback) => {
    events.off(kind, callback)
    if (events.listenerCount('card') === 0 && events.listenerCount('mermaid') === 0) {
      Deferred.doneUnsafe(captureReleased, Exit.void)
    }
  }
  const windows = [81, 82, 83].map((id) => {
    const contents = new EventEmitter()
    Object.assign(contents, {
      id,
      isDestroyed: () => false,
      send: (...args) => nativeCalls.push(['window-send', id, ...args]),
      mainFrame: {
        url: 'vidbee://renderer/index.html',
        send: (channel, packet) => {
          expect(channel).toBe(channels.message)
          receivers.get(id)(packet)
        }
      }
    })
    return { webContents: contents }
  })
  const servers = []
  const rpcServers = []
  const joinedProviders = []
  let configureJoined = (input) => {
    joinedProviders.push(input)
    input.clock = class extends Date {
      constructor(value = 1000) {
        super(value)
      }
      static now() {
        return 1000
      }
    }
    input.realServices = [
      'ipc/services/file-system-service',
      'ipc/services/browser-cookies-service',
      'ipc/services/player-service',
      'ipc/services/thumbnail-service',
      'legacy/app-service',
      'legacy/window-service',
      'legacy/settings-service'
    ]
    input.extraEntries = [
      ['foundation', './legacy/foundation-runtime'],
      ['boot', './legacy/foundation-boot'],
      ['roles', './legacy/foundation-windows'],
      ['quit', './lib/app-quit'],
      ['deeplink', './lib/legacy/DownloadsDeeplink.entry'],
      ['streamEngine', './lib/legacy/download-facade']
    ]
    input.extraFiles = {
      'legacy/foundation-runtime': null,
      'settings.compatibility': null,
      'lib/yt-dlp-info': null,
      'lib/thumbnail-cache': 'thumbnailCache',
      'lib/local-poster': 'posterCache',
      'lib/share-capture-window': 'shareCapture',
      'lib/share-image-split': 'splitImages',
      'lib/playable-media': 'playable',
      portable: 'portable',
      'lib/agent-chat-runner': 'agentStop',
      'lib/ai-prompt-runner': 'promptStop',
      'lib/quit-confirmation-host': 'quitAllow'
    }
    input.extraModules = {
      'node:fs/promises': 'asyncFiles',
      'node:os': 'os',
      'node:crypto': 'entropy',
      'effect/rpc/RpcServer': 'rpcServer',
      'node:child_process': 'childProcess',
      'electron-store': 'settingsStore',
      '@vidbee/downloader-core-legacy/social-profile-manager': 'joinedSocial'
    }
    input.observeFoundationServer = (server, context, options) =>
      servers.push({ server, context, options })
    let entropy = 0
    input.resetEntropy = () => {
      entropy = 0
    }
    input.entropy = {
      ...nativeRequire('node:crypto'),
      randomUUID: () => `joined-uuid-${++entropy}`
    }
    const RpcServer = nativeRequire('effect/rpc/RpcServer')
    input.rpcServer = {
      ...RpcServer,
      make: (group, options) =>
        Effect.fnUntraced(function* () {
          const context = yield* Effect.context()
          rpcServers.push({ group, context, protocol: Context.get(context, RpcServer.Protocol) })
          return yield* RpcServer.make(group, options)
        })()
    }
    input.settingsStore = class {
      constructor(options) {
        this.defaults = structuredClone(options.defaults)
        this.store = structuredClone(this.defaults)
      }
      get(key) {
        return observeNative('settings-get', [key], this.store[key])
      }
      set(key, value) {
        observeNative('settings-set', [key, value], undefined)
        if (typeof key === 'string') {
          this.store[key] = value
        } else {
          Object.assign(this.store, key)
        }
      }
      clear() {
        nativeCalls.push(['settings-clear'])
        this.store = structuredClone(this.defaults)
      }
    }
    input.electron.app.getLocale = () => 'en-US'
    input.electron.app.getPreferredSystemLanguages = () => ['en-US']
    input.electron.app.getSystemLocale = () => 'en-US'
    const privateProfile = (family) => ({
      username: 'fixture',
      profileUrl: `https://${family}.com/fixture`,
      state: 'complete',
      updatedAt: 1000,
      pages: 1,
      items: []
    })
    const mappedProfile = {
      profileUrl: 'https://x.com/fixture',
      platform: 'x',
      owner: 'fixture',
      categories: {
        tweets: {
          state: 'complete',
          items: [
            {
              id: '123',
              url: 'https://x.com/fixture/status/123',
              author: 'fixture',
              images: 1,
              videos: 0
            }
          ]
        }
      },
      updatedAt: 1000
    }
    const inspection = {
      inspectionId: 'fixture',
      expiresAt: 2000,
      complete: true,
      profile: { username: 'fixture', profileUrl: 'https://instagram.com/fixture' },
      categories: [{ category: 'posts', state: 'empty', sourceCount: 0, assetCount: 0 }],
      totalSourceCount: 0,
      totalAssetCount: 0
    }
    const profileCall = (name, args, result) => {
      nativeCalls.push([name, ...args])
      if (profileMode === 'failure') {
        throw nativeFailure
      }
      return result
    }
    for (const [key, exportName, family] of [
      ['onlyFans', 'OnlyFansProfiles', 'onlyfans'],
      ['fansly', 'FanslyProfiles', 'fansly'],
      ['downloader', 'InstagramProfileInspector', 'instagram']
    ]) {
      const Original = input[key][exportName]
      input[key][exportName] = class extends Original {
        command(...args) {
          return profileCall(`${family}.command`, args, privateProfile(family))
        }
        list(...args) {
          return profileCall(
            `${family}.list`,
            args,
            family === 'instagram' ? [] : [privateProfile(family)]
          )
        }
        enqueue(queue, request) {
          expect(queue).toBe(input.joinedQueue())
          return profileCall(`${family}.enqueue`, [request], { count: request.itemIds.length })
        }
        cancel(...args) {
          return profileCall(`${family}.cancel`, args, true)
        }
        inspect(...args) {
          return profileCall(`${family}.inspect`, args, inspection)
        }
      }
    }
    input.joinedSocial = {
      SocialProfileManager: class {
        constructor(options) {
          expect(options.runtime.admission).toBe(input.joinedAdmission())
          expect(options.resolveYtDlpPath()).toBe('/fixture/ytdlp')
          expect(options.runtime.resolveBinaryPath()).toBe('/fixture/gallery')
        }
        get(...args) {
          return profileCall('social.get', args, mappedProfile)
        }
        list(...args) {
          return profileCall('social.list', args, [mappedProfile])
        }
        map(...args) {
          return profileCall('social.map', args, mappedProfile)
        }
        stop(...args) {
          return profileCall('social.stop', args, mappedProfile)
        }
      }
    }
    input.managers.galleryDlManager.getRuntimeArgs = (settings, url) => {
      nativeCalls.push(['gallery-args', settings, url])
      return ['--fixture-gallery']
    }
    input.social.previewSocialMedia = (url, runtime, settings) => {
      expect(Reflect.ownKeys(runtime)).toStrictEqual([
        'admission',
        'resolveBinaryPath',
        'resolveExtraArgs'
      ])
      expect(runtime.admission).toBe(input.joinedAdmission())
      nativeCalls.push([
        'preview-callbacks',
        runtime.resolveBinaryPath(),
        runtime.resolveExtraArgs(settings, url)
      ])
      return profileCall('social.preview', [url, settings], {
        source: nativeRequire('@vidbee/downloader-core-legacy/social-media').resolveSocialSource(
          url
        ),
        preview: { posts: 1, images: 2, videos: 0, limited: false }
      })
    }
    input.social.downloadSocialMedia = (queue, request, batch) => {
      expect(queue).toBe(input.joinedQueue())
      return profileCall('social.download', [request, batch], {
        groupId: 'fixture-social',
        ids: ['fixture-social-task']
      })
    }
    input.downloader.enqueueInstagramProfileDownload = ({
      queue,
      inspector,
      input: request,
      defaultDownloadDir
    }) => {
      expect(queue).toBe(input.joinedQueue())
      expect(inspector).toBe(input.joinedInspector())
      return profileCall('instagram.download', [request, defaultDownloadDir], {
        groupId: 'fixture',
        username: 'fixture',
        totalSourceCount: 0,
        totalAssetCount: 0,
        tasks: []
      })
    }
    input.managers.ytdlpManager.getJsRuntimeArgs = () => []
    input.downloader.retryTransientYtDlpNetworkError = nativeRequire(
      '@vidbee/downloader-core-legacy'
    ).retryTransientYtDlpNetworkError
    input.downloader.expandTikTokShortLink = async (url) => url
    input.os = { ...nativeRequire('node:os'), homedir: () => '/fixture/home' }
    input.portable = {
      isPortableMode: false,
      portableRoot: '',
      previousPortableRoot: '',
      rememberPortableRoot() {},
      getPortableDownloadsPath: () => ''
    }
    input.logger.logger = input.logger
    for (const name of ['system', 'window', 'player', 'thumbnail']) {
      input.logger.scopedLoggers[name] = input.logger.scopedLoggers.engine
    }
    input.electron.ipcMain.on = (name, callback) => events.on(name, callback)
    input.electron.ipcMain.removeListener = (name, callback) => events.off(name, callback)
    input.electron.BrowserWindow.getAllWindows = () => windows
    const focusedWindow = {
      minimize: () => nativeCalls.push(['minimize']),
      maximize: () => nativeCalls.push(['maximize']),
      unmaximize: () => nativeCalls.push(['unmaximize']),
      close: () => nativeCalls.push(['close-window']),
      isMaximized: () => false
    }
    input.electron.BrowserWindow.getFocusedWindow = () => focusedWindow
    input.electron.dialog = {
      showOpenDialog: async () => ({ canceled: false, filePaths: ['/fixture/movie.mp4'] }),
      showSaveDialog: async () => ({ canceled: true })
    }
    input.electron.shell = {
      openPath: async () => '',
      openExternal: (url) => observeNative('external', [url], Promise.resolve()),
      showItemInFolder() {}
    }
    input.childProcess = {
      spawn: (executable, args, options) => {
        nativeCalls.push(['metadata-spawn', executable, args, options])
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.exitCode = null
        child.signalCode = null
        queueMicrotask(() => {
          if (metadataMode === 'failure') {
            child.stderr.emit('data', Buffer.from('fixture metadata denied'))
            child.exitCode = 1
          } else {
            child.stdout.emit(
              'data',
              Buffer.from(
                JSON.stringify({
                  id: 'fixture-video',
                  title: 'Fixture video',
                  formats: [],
                  entries: playlistEntries
                })
              )
            )
            child.exitCode = 0
          }
          child.emit('close', child.exitCode)
        })
        return child
      },
      execSync: () => '/fixture/downloads\n',
      execFile: (_command, _args, callback) => callback(null, '', '')
    }
    input.electron.clipboard = { read: () => '', availableFormats: () => [] }
    input.electron.Notification = { isSupported: () => false }
    input.asyncFiles = {
      unlink: async () => {},
      stat: async (file) => {
        nativeCalls.push(['stat', file])
        return { isFile: () => true, isDirectory: () => false }
      }
    }
    input.fs.existsSync = (file) => file === '/fixture/movie.mp4'
    input.thumbnailCache = {
      thumbnailCache: {
        getThumbnailUrl: async (url) => {
          return observeNative('thumbnail', [url], 'fixture://thumbnail')
        }
      }
    }
    input.posterCache = {
      localPosterCache: {
        getPosterUrl: async (request) => {
          nativeCalls.push(['poster', request.filePath])
          return 'fixture://poster'
        }
      }
    }
    input.playable = {
      preparePlayableMedia: (_ffmpeg, file) =>
        observeNative('prepare', [file], Promise.resolve({ playablePath: file, mode: 'original' }))
    }
    input.managers.ffmpegManager.ensureInitialized = async () => {}
    input.icon.listenPlayerRpcCommands = (callback) => {
      events.on('player-command', callback)
      return () => events.off('player-command', callback)
    }
    input.icon.setAppIconMenuState = (...args) => nativeCalls.push(['menu', ...args])
    input.shareCapture = {
      captureShareCardPng: async (payload) => {
        nativeCalls.push(['capture-png', payload])
        return Uint8Array.from([137, 80, 78, 71])
      },
      writeShareImagePng: (data) => nativeCalls.push(['write-image', data]),
      captureShareCardPages: async () => [],
      shareCaptureRpcDelivery: {
        card: (callback) => {
          events.on('card', callback)
          return () => releaseCapture('card', callback)
        },
        mermaid: (callback) => {
          events.on('mermaid', callback)
          return () => releaseCapture('mermaid', callback)
        },
        ready: (sender, message) => nativeCalls.push(['ready', sender, message])
      }
    }
    input.splitImages = {
      saveSplitShareImageFiles: async () => ({ path: '/fixture/images', count: 0 })
    }
    input.cookies.getExtensionCookieConnection = () =>
      observeNative('connection', [], { connected: false, sites: [], sources: [] })
    input.cookies.setExtensionCookieSourceOrder = input.cookies.getExtensionCookieConnection
    input.cookies.removeExtensionCookieSource = input.cookies.getExtensionCookieConnection
    input.cookies.extensionCookieHealth = () => null
    input.agentStop = { stopAllAgentRuns: async () => nativeCalls.push(['stop-agents']) }
    input.promptStop = { stopAllPromptRuns: async () => nativeCalls.push(['stop-prompts']) }
    input.quitAllow = { allowAppQuit: () => nativeCalls.push(['allow-quit']) }
  }
  if (lifecycle) {
    const configureMedia = configureJoined
    configureJoined = (input) => {
      configureMedia(input)
      configureInstalledLifecycle(input, lifecycle)
    }
  }
  const f = await graph(lifecycle?.revision, true, configureJoined)
  const legacy = lifecycle
    ? undefined
    : await graph('f28d553c', true, (input) => {
        configureJoined(input)
        input.extraEntries = [['foundation', './legacy/foundation-runtime']]
        input.observeLifecycleSource = undefined
      })
  joinedProviders[0].joinedQueue = () => f.queue.getDesktopTaskQueue()
  if (legacy) {
    joinedProviders[1].joinedQueue = () => legacy.queue.getDesktopTaskQueue()
  }
  joinedProviders[0].joinedAdmission = () => f.queue.sourceAdmission
  if (legacy) {
    joinedProviders[1].joinedAdmission = () => legacy.queue.sourceAdmission
  }
  joinedProviders[0].joinedInspector = () => f.queue.getDesktopInstagramProfileInspector()
  if (legacy) {
    joinedProviders[1].joinedInspector = () => legacy.queue.getDesktopInstagramProfileInspector()
  }
  let stopped = false
  const originalNow = Date.now
  try {
    Date.now = () => 1000
    const runtime = f.foundation.foundationRuntime
    const warmed = runtime.runSync(runtime.contextEffect)
    const operations = Context.get(warmed, ApplicationOperations)
    const kernelStatus = {
      ready: false,
      state: 'unavailable',
      source: null,
      ytDlpVersion: null,
      nodeVersion: null,
      progress: null,
      preparationStep: null,
      error: null
    }
    const appHost = {
      platform: () => 'linux',
      version: () => observeNative('version', [], '1.0.0'),
      systemVersion: () => 'fixture-system',
      ffmpegReady: () => Promise.resolve(true),
      ytdlpReady: () => false,
      kernelStatus: () => kernelStatus,
      kernel: () => ({ prepare: async () => {}, getStatus: () => kernelStatus }),
      quit: () => nativeCalls.push(['quit']),
      messageBox: (options) =>
        observeNative(
          'messageBox',
          [options],
          Promise.resolve({ response: 0, checkboxChecked: false })
        ),
      fetch: async (url) => {
        nativeCalls.push(['fetch-icon', url])
        return { ok: false }
      },
      base64: () => {
        throw new Error('No bytes for failed icon responses')
      }
    }
    for (const owner of [f, legacy].filter(Boolean)) {
      owner.foundation.foundationHosts.app.install(appHost)
    }
    windows.forEach((window, index) => {
      f.roles.registerFoundationWindow(window.webContents, index === 0 ? 'visible' : 'capture')
    })
    const q = f.queue.getDesktopTaskQueue()
    await q.importCompleted({
      id: 'joined',
      input: { kind: 'video', url: 'https://example.com/movie', title: 'Joined' },
      output: { filePath: '/fixture/movie.mp4', size: 1 }
    })
    await legacy?.queue.getDesktopTaskQueue().importCompleted({
      id: 'joined',
      input: { kind: 'video', url: 'https://example.com/movie', title: 'Joined' },
      output: { filePath: '/fixture/movie.mp4', size: 1 }
    })
    const sql = f.databaseRuntimeReads[0]
    if (lifecycle) {
      return await observeInstalledLifecycle(f, lifecycle, {
        Context,
        Deferred,
        Exit,
        Fiber,
        ApplicationOperations,
        DesktopRpcs,
        channels,
        makeRetentionLedger,
        DesktopRpcConnection,
        receivers,
        events,
        windows,
        appHost,
        operations,
        joinedProviders: joinedProviders[0]
      })
    }
    f.boot.startFoundationTransport()
    f.boot.startFoundationTransport()
    expect(runtime.runSync(runtime.contextEffect)).toBe(warmed)
    expect(runtime.runSync(ApplicationOperations)).toBe(operations)
    expect(f.channels.has(channels.connect)).toBe(true)
    expect(servers).toHaveLength(1)
    expect(rpcServers).toHaveLength(1)
    expect(rpcServers[0].protocol).toBe(servers[0].server.protocol)
    expect([...rpcServers[0].group.requests.keys()]).toEqual([...DesktopRpcs.requests.keys()])
    expect(Context.get(servers[0].context, ApplicationOperations)).toBe(operations)
    expect(servers[0].options.admission).toBe(f.foundation.foundationAdmission)
    expect(servers[0].options.handlers.events).toBe(f.foundation.foundationEvents)
    await Effect.runPromise(
      Effect.scoped(
        Effect.fnUntraced(function* () {
          const connect = Effect.fnUntraced(function* (window) {
            const sender = window.webContents
            const event = { sender, senderFrame: sender.mainFrame }
            const { session } = f.channels.get(channels.connect)(event)
            const ledger = makeRetentionLedger()
            ledger.connect(session, String(sender.id))
            const protocol = yield* protocolClient().pipe(
              Effect.provideService(DesktopRpcConnection, {
                session,
                retention: ledger.document(session),
                listen: (receive) => Effect.sync(() => receivers.set(sender.id, receive)),
                send: (packet) => Effect.sync(() => events.emit(channels.message, event, packet))
              })
            )
            return { client: yield* protocol.makeClient(DesktopRpcs), event, session }
          })
          const visible = yield* connect(windows[0])
          const first = yield* connect(windows[1])
          const second = yield* connect(windows[2])
          const value = Effect.fnUntraced(function* (owner, tag, payload) {
            const completion = yield* owner.client[tag](payload)
            expect(completion.exit._tag, tag).toBe('Success')
            return completion.exit.value
          })
          expect(yield* value(first, 'App.GetVersion')).toBe('1.0.0')
          expect(yield* value(visible, 'App.GetPlatform')).toBe('linux')
          expect(yield* value(visible, 'History.GetHistoryCount')).toMatchObject({
            completed: 1,
            total: 1
          })
          expect(yield* value(visible, 'Downloads.GetQueueStatus')).toEqual(
            yield* Effect.promise(() => f.channels.get('download.getQueueStatus')(visible.event))
          )
          expect(
            yield* value(visible, 'Files.FileExists', { filePath: '/fixture/movie.mp4' })
          ).toBe(true)
          expect(
            yield* Effect.promise(() =>
              f.channels.get('fs.fileExists')(visible.event, '/fixture/movie.mp4')
            )
          ).toBe(true)
          expect(yield* value(visible, 'Thumbnail.GetThumbnailPath', { url: 'cover' })).toBe(
            'fixture://thumbnail'
          )
          expect(
            yield* value(visible, 'Player.Attach', { input: { filePath: '/fixture/movie.mp4' } })
          ).toEqual({ playablePath: '/fixture/movie.mp4' })
          yield* value(visible, 'Player.Detach')
          expect(yield* value(visible, 'BrowserCookies.GetExtensionConnection')).toEqual({
            connected: false,
            sites: [],
            sources: []
          })
          const connection = { connected: false, sites: [], sources: [] }
          const cases = [
            ['Files.ReadClipboardFilePaths', undefined, 'fs.readClipboardFilePaths', []],
            ['Files.SelectDirectory', undefined, 'fs.selectDirectory', []],
            ['Files.SelectFile', undefined, 'fs.selectFile', []],
            ['Files.SelectMediaFiles', undefined, 'fs.selectMediaFiles', []],
            ['Files.GetDefaultDownloadPath', undefined, 'fs.getDefaultDownloadPath', []],
            [
              'Files.OpenMacFilesAndFoldersSettings',
              undefined,
              'fs.openMacFilesAndFoldersSettings',
              []
            ],
            [
              'Files.OpenFileLocation',
              { filePath: '/fixture/movie.mp4' },
              'fs.openFileLocation',
              ['/fixture/movie.mp4']
            ],
            [
              'Files.OpenFile',
              { filePath: '/fixture/movie.mp4' },
              'fs.openFile',
              ['/fixture/movie.mp4']
            ],
            ['Files.CopyFileToClipboard', { filePath: '' }, 'fs.copyFileToClipboard', ['']],
            [
              'Files.FileExists',
              { filePath: '/fixture/movie.mp4' },
              'fs.fileExists',
              ['/fixture/movie.mp4']
            ],
            [
              'Files.DeleteFile',
              { filePath: '/fixture/movie.mp4' },
              'fs.deleteFile',
              ['/fixture/movie.mp4', undefined]
            ],
            [
              'Files.OpenExternal',
              { url: 'https://example.com/movie' },
              'fs.openExternal',
              ['https://example.com/movie']
            ],
            ['Files.ValidateCookiesFile', { filePath: '' }, 'fs.validateCookiesFile', ['']],
            [
              'Thumbnail.GetThumbnailPath',
              { url: 'cover' },
              'thumbnail.getThumbnailPath',
              ['cover']
            ],
            [
              'Thumbnail.GetLocalPoster',
              { request: { filePath: '/fixture/movie.mp4' } },
              'thumbnail.getLocalPoster',
              [{ filePath: '/fixture/movie.mp4' }]
            ],
            [
              'Player.Attach',
              { input: { filePath: '/fixture/movie.mp4' } },
              'player.attach',
              [{ filePath: '/fixture/movie.mp4' }]
            ],
            ['Player.Detach', undefined, 'player.detach', []],
            [
              'BrowserCookies.ListInstalledBrowsers',
              undefined,
              'browserCookies.listInstalledBrowsers',
              []
            ],
            [
              'BrowserCookies.GetExtensionConnection',
              undefined,
              'browserCookies.getExtensionConnection',
              []
            ],
            [
              'BrowserCookies.SetExtensionSourceOrder',
              { sourceIds: ['one'] },
              'browserCookies.setExtensionSourceOrder',
              [['one']]
            ],
            [
              'BrowserCookies.RemoveExtensionSource',
              { sourceId: 'one' },
              'browserCookies.removeExtensionSource',
              ['one']
            ],
            [
              'BrowserCookies.GetBrowserProfilePath',
              { browser: 'none' },
              'browserCookies.getBrowserProfilePath',
              ['none']
            ],
            [
              'BrowserCookies.ValidateBrowserProfilePath',
              { browser: 'none', profilePath: '' },
              'browserCookies.validateBrowserProfilePath',
              ['none', '']
            ],
            [
              'BrowserCookies.InspectCookieHealth',
              { input: { browser: 'none', profile: '', cookiesPath: '' } },
              'browserCookies.inspectCookieHealth',
              [{ browser: 'none', profile: '', cookiesPath: '' }]
            ]
          ]
          for (const [tag, options] of [
            ['Files.SaveTextFile', { content: 'text', defaultFileName: 'text.txt' }],
            ['Files.SaveMarkdownPdf', { markdown: '# Title', defaultFileName: 'title.pdf' }],
            [
              'Files.SaveBinaryFile',
              { data: new Uint8Array([1, 2]), defaultFileName: 'image.png' }
            ],
            [
              'Files.SaveSplitShareImage',
              {
                payload: { kind: 'prompt', markdown: 'text', promptTitle: 'title', tagline: 'tag' },
                defaultFileName: 'image.png'
              }
            ],
            ['Files.ShareFile', { data: new Uint8Array([1, 2]), fileName: 'image.png' }]
          ]) {
            const method = tag.slice('Files.'.length)
            const raw = { ...options, ...(options.data ? { data: options.data.buffer } : {}) }
            cases.push([tag, { options }, `fs.${method[0].toLowerCase()}${method.slice(1)}`, [raw]])
          }
          const menuState = { canNext: true, canPrevious: false, canToggle: true, playing: false }
          cases.push([
            'Player.SyncIconMenu',
            { state: menuState },
            'player.syncIconMenu',
            [menuState]
          ])
          const notification = {
            title: 'title',
            body: 'body',
            filePaths: ['/fixture/movie.mp4'],
            downloadPath: '/fixture/downloads'
          }
          cases.push([
            'Files.ShowDownloadCompletedNotification',
            notification,
            'fs.showDownloadCompletedNotification',
            [
              notification.title,
              notification.body,
              notification.filePaths,
              notification.downloadPath
            ]
          ])
          const mediaExecuted = []
          for (const [tag, payload, channel, args] of cases) {
            nativeCalls.length = 0
            const expected = yield* Effect.promise(() =>
              legacy.channels.get(channel)(visible.event, ...args)
            )
            const expectedCalls = nativeCalls.slice()
            nativeCalls.length = 0
            expect(yield* value(visible, tag, payload), tag).toStrictEqual(expected)
            expect(nativeCalls, `${tag} provider observations`).toStrictEqual(expectedCalls)
            mediaExecuted.push(tag)
          }
          // Owner-approved addition (PLAN.md amendments 2026-12-06): the frozen legacy
          // registration has no saveImageCopy channel. Without a source path the candidate
          // answers null and writes nothing.
          expect(
            yield* value(visible, 'Files.SaveImageCopy', {
              options: { data: new Uint8Array([1, 2]), sourcePath: '', extension: 'png' }
            })
          ).toBeNull()
          mediaExecuted.push('Files.SaveImageCopy')
          // Keep the installed native supplier graph and wire alive while each host changes
          // outcome. The old registered handler supplies the result, raw rejection and trace.
          // Reentry reads the same selected queue through its real registered channel.
          for (const [tag, payload, channel, args, target] of [
            [
              'Thumbnail.GetThumbnailPath',
              { url: 'cover' },
              'thumbnail.getThumbnailPath',
              ['cover'],
              'thumbnail'
            ],
            [
              'Player.Attach',
              { input: { filePath: '/fixture/movie.mp4' } },
              'player.attach',
              [{ filePath: '/fixture/movie.mp4' }],
              'prepare'
            ],
            [
              'Files.OpenExternal',
              { url: 'https://example.com/movie' },
              'fs.openExternal',
              ['https://example.com/movie'],
              'external'
            ],
            [
              'BrowserCookies.GetExtensionConnection',
              undefined,
              'browserCookies.getExtensionConnection',
              [],
              'connection'
            ]
          ]) {
            nativeTarget = target
            // Connection getters are synchronous in the old owner; Promise outcomes are
            // outside that contract and are covered by the existing weak-value matrix.
            const modes =
              target === 'connection'
                ? ['throw', 'reentry']
                : ['throw', 'reject', 'thenable', 'reentry']
            for (const mode of modes) {
              nativeMode = mode
              reenter = () =>
                nativeCalls.push([
                  'reentry',
                  legacy.channels.get('download.getQueueStatus')(visible.event)
                ])
              nativeCalls.length = 0
              const expected = yield* Effect.promise(async () => {
                try {
                  return {
                    ok: true,
                    value: await legacy.channels.get(channel)(visible.event, ...args)
                  }
                } catch (error) {
                  expect(error).toBe(nativeFailure)
                  return { ok: false, error }
                }
              })
              const expectedCalls = nativeCalls.slice()
              reenter = () =>
                nativeCalls.push([
                  'reentry',
                  f.channels.get('download.getQueueStatus')(visible.event)
                ])
              nativeCalls.length = 0
              const actual = yield* visible.client[tag](payload)
              expect(actual.exit._tag, `${tag} ${mode}`).toBe(expected.ok ? 'Success' : 'Failure')
              if (expected.ok) {
                expect(actual.exit.value, `${tag} ${mode}`).toStrictEqual(expected.value)
              } else {
                expect(actual.exit.error).toMatchObject({
                  _tag: 'DownloadsFailure',
                  message: expected.error.message
                })
              }
              expect(nativeCalls, `${tag} ${mode} provider observations`).toStrictEqual(
                expectedCalls
              )
            }
            nativeMode = 'success'
            nativeTarget = undefined
            expect(yield* value(visible, tag, payload), `${tag} recovery`).toStrictEqual(
              yield* Effect.promise(() => legacy.channels.get(channel)(visible.event, ...args))
            )
          }
          expect(yield* value(visible, 'BrowserCookies.GetExtensionConnection')).toEqual(connection)
          const watch = Effect.fnUntraced(function* (owner, tag) {
            const ready = yield* Deferred.make()
            const observed = []
            const observation = yield* Deferred.make()
            const fiber = yield* Effect.forkScoped(
              owner.client[tag]().pipe(
                Stream.runForEach((event) =>
                  Effect.sync(() => {
                    observed.push(event)
                    if (event._tag === 'Registered') {
                      Deferred.doneUnsafe(ready, Exit.succeed(event.token))
                    } else {
                      Deferred.doneUnsafe(observation, Exit.succeed(event))
                    }
                  })
                ),
                Effect.onError((cause) =>
                  Effect.sync(() => Deferred.doneUnsafe(ready, Exit.failCause(cause)))
                )
              )
            )
            return { fiber, observed, observation, token: yield* Deferred.await(ready) }
          })
          const card = yield* watch(first, 'ShareCapture.Watch')
          const mermaid = yield* watch(first, 'ShareCapture.WatchMermaid')
          const foreign = yield* watch(second, 'ShareCapture.WatchMermaid')
          const message = { requestId: 1, width: 12, height: 20 }
          expect(
            Exit.isFailure(
              yield* Effect.exit(
                first.client['ShareCapture.Ready']({ message, tokens: [card.token, foreign.token] })
              )
            )
          ).toBe(true)
          yield* value(first, 'ShareCapture.Ready', {
            message,
            tokens: [card.token, mermaid.token]
          })
          expect(nativeCalls.at(-1)).toEqual(['ready', windows[1].webContents, message])
          const menu = yield* watch(visible, 'Player.WatchIconMenu')
          mediaExecuted.push('Player.WatchIconMenu')
          for (const tag of DesktopRpcs.requests.keys()) {
            if (
              ['Files.', 'Thumbnail.', 'Player.', 'BrowserCookies.'].some((prefix) =>
                tag.startsWith(prefix)
              )
            ) {
              expect(mediaExecuted, tag).toContain(tag)
            }
          }
          const foundationWatches = []
          for (const tag of [
            'Settings.WatchChanged',
            'App.WatchYtDlpKernelStatus',
            'App.WatchShowHome',
            'Downloads.WatchDeeplink'
          ]) {
            foundationWatches.push([tag, yield* watch(visible, tag)])
          }
          const settingsToken = foundationWatches.find(
            ([tag]) => tag === 'Settings.WatchChanged'
          )[1].token
          const settingsExecuted = []
          for (const [tag, payload, channel, args] of [
            ['Settings.Get', { key: 'theme', settings: settingsToken }, 'settings.get', ['theme']],
            ['Settings.GetAll', { settings: settingsToken }, 'settings.getAll', []],
            ['Settings.Set', { key: 'theme', value: 'dark' }, 'settings.set', ['theme', 'dark']],
            [
              'Settings.SetAll',
              { settings: [{ key: 'theme', value: 'light' }] },
              'settings.setAll',
              [{ theme: 'light' }]
            ],
            ['Settings.ShouldPromptWhatsNew', undefined, 'settings.shouldPromptWhatsNew', []],
            ['Settings.MarkWhatsNewSeen', undefined, 'settings.markWhatsNewSeen', []],
            ['Settings.Reset', undefined, 'settings.reset', []],
            ['Settings.GetAll', { settings: settingsToken }, 'settings.getAll', []]
          ]) {
            nativeCalls.length = 0
            const expected = yield* Effect.promise(() =>
              legacy.channels.get(channel)(visible.event, ...args)
            )
            const expectedCalls = nativeCalls.slice()
            nativeCalls.length = 0
            expect(yield* value(visible, tag, payload), tag).toStrictEqual(expected)
            expect(nativeCalls, `${tag} provider observations`).toStrictEqual(expectedCalls)
            settingsExecuted.push(tag)
          }
          for (const rpc of DesktopRpcs.requests.values()) {
            if (
              rpc._tag.startsWith('Settings.') &&
              !nativeRequire('effect/rpc/RpcSchema').isStreamSchema(rpc.successSchema)
            ) {
              expect(settingsExecuted, rpc._tag).toContain(rpc._tag)
            }
          }
          for (const [tag, payload, channel, args, target] of [
            [
              'Settings.Get',
              { key: 'theme', settings: settingsToken },
              'settings.get',
              ['theme'],
              'settings-get'
            ],
            [
              'Settings.Set',
              { key: 'theme', value: 'dark' },
              'settings.set',
              ['theme', 'dark'],
              'settings-set'
            ]
          ]) {
            nativeTarget = target
            for (const mode of ['throw', 'reentry', 'success']) {
              nativeMode = mode
              reenter = () =>
                nativeCalls.push([
                  'settings-reentry',
                  legacy.channels.get('settings.get')(visible.event, 'theme')
                ])
              // Reenter a different primitive so the synchronous read cannot recurse.
              if (target === 'settings-get') {
                reenter = () =>
                  nativeCalls.push([
                    'settings-reentry',
                    legacy.channels.get('download.getQueueStatus')(visible.event)
                  ])
              }
              nativeCalls.length = 0
              const expected = yield* Effect.promise(async () => {
                try {
                  return {
                    ok: true,
                    value: await legacy.channels.get(channel)(visible.event, ...args)
                  }
                } catch (error) {
                  expect(error).toBe(nativeFailure)
                  return { ok: false, error }
                }
              })
              const expectedCalls = nativeCalls.slice()
              reenter =
                target === 'settings-get'
                  ? () =>
                      nativeCalls.push([
                        'settings-reentry',
                        f.channels.get('download.getQueueStatus')(visible.event)
                      ])
                  : () =>
                      nativeCalls.push([
                        'settings-reentry',
                        f.channels.get('settings.get')(visible.event, 'theme')
                      ])
              nativeCalls.length = 0
              const actual = yield* visible.client[tag](payload)
              expect(actual.exit._tag, `${tag} ${mode}`).toBe(expected.ok ? 'Success' : 'Failure')
              if (expected.ok) {
                expect(actual.exit.value).toStrictEqual(expected.value)
              } else {
                expect(actual.exit.error).toMatchObject({ message: nativeFailure.message })
              }
              expect(nativeCalls, `${tag} ${mode} providers`).toStrictEqual(expectedCalls)
            }
            nativeMode = 'success'
            nativeTarget = undefined
          }
          const foundationExecuted = []
          // The application facade is git-loaded too; both RPC and old channels borrow
          // the same primitive host contract through independent warmed runtimes.
          const kernelToken = foundationWatches.find(
            ([tag]) => tag === 'App.WatchYtDlpKernelStatus'
          )[1].token
          for (const [tag, payload, channel, args] of [
            ['App.GetVersion', undefined, 'app.getVersion', []],
            ['App.GetPlatform', undefined, 'app.getPlatform', []],
            ['App.GetOsVersion', undefined, 'app.getOsVersion', []],
            ['App.GetDownloaderStatus', undefined, 'app.getDownloaderStatus', []],
            ['App.GetYtDlpKernelStatus', { kernel: kernelToken }, 'app.getYtDlpKernelStatus', []],
            [
              'App.RetryYtDlpKernelPreparation',
              { kernel: kernelToken },
              'app.retryYtDlpKernelPreparation',
              []
            ],
            ['App.Quit', undefined, 'app.quit', []],
            [
              'App.ShowMessageBox',
              { options: { message: 'fixture message' } },
              'app.showMessageBox',
              [{ message: 'fixture message' }]
            ],
            ['App.GetSiteIcon', { domain: 'example.com' }, 'app.getSiteIcon', ['example.com']],
            ['Window.Minimize', undefined, 'window.minimize', []],
            ['Window.Maximize', undefined, 'window.maximize', []],
            ['Window.Close', undefined, 'window.close', []],
            ['Window.IsMaximized', undefined, 'window.isMaximized', []]
          ]) {
            nativeCalls.length = 0
            const expected = yield* Effect.promise(() =>
              legacy.channels.get(channel)(visible.event, ...args)
            )
            const expectedCalls = nativeCalls.slice()
            nativeCalls.length = 0
            expect(yield* value(visible, tag, payload), tag).toStrictEqual(expected)
            expect(nativeCalls, `${tag} provider observations`).toStrictEqual(expectedCalls)
            foundationExecuted.push(tag)
          }
          const cardPayload = {
            kind: 'prompt',
            markdown: 'text',
            promptTitle: 'title',
            tagline: 'tag'
          }
          nativeCalls.length = 0
          const expectedPng = yield* Effect.promise(() =>
            legacy.channels.get('window.captureShareCard')(visible.event, cardPayload)
          )
          const captureCalls = nativeCalls.slice()
          nativeCalls.length = 0
          expect(
            yield* value(visible, 'Window.CaptureShareCard', { payload: cardPayload })
          ).toStrictEqual(new Uint8Array(expectedPng))
          expect(nativeCalls).toStrictEqual(captureCalls)
          nativeCalls.length = 0
          yield* Effect.promise(() =>
            legacy.channels.get('window.writeShareImage')(visible.event, expectedPng)
          )
          const clipboardCalls = nativeCalls.slice()
          nativeCalls.length = 0
          expect(
            yield* value(visible, 'Window.WriteShareImage', { data: new Uint8Array(expectedPng) })
          ).toBeUndefined()
          expect(nativeCalls).toStrictEqual(clipboardCalls)
          foundationExecuted.push('Window.CaptureShareCard', 'Window.WriteShareImage')
          for (const rpc of DesktopRpcs.requests.values()) {
            if (
              (rpc._tag.startsWith('App.') || rpc._tag.startsWith('Window.')) &&
              !nativeRequire('effect/rpc/RpcSchema').isStreamSchema(rpc.successSchema)
            ) {
              expect(foundationExecuted, rpc._tag).toContain(rpc._tag)
            }
          }
          for (const [tag, payload, channel, args, target, modes] of [
            ['App.GetVersion', undefined, 'app.getVersion', [], 'version', ['throw', 'reentry']],
            [
              'App.ShowMessageBox',
              { options: { message: 'fixture message' } },
              'app.showMessageBox',
              [{ message: 'fixture message' }],
              'messageBox',
              ['throw', 'reject', 'thenable', 'reentry']
            ]
          ]) {
            nativeTarget = target
            for (const mode of modes) {
              nativeMode = mode
              reenter = () =>
                nativeCalls.push([
                  'reentry',
                  legacy.channels.get('download.getQueueStatus')(visible.event)
                ])
              nativeCalls.length = 0
              const expected = yield* Effect.promise(async () => {
                try {
                  return {
                    ok: true,
                    value: await legacy.channels.get(channel)(visible.event, ...args)
                  }
                } catch (error) {
                  expect(error).toBe(nativeFailure)
                  return { ok: false, error }
                }
              })
              const expectedCalls = nativeCalls.slice()
              nativeCalls.length = 0
              reenter = () =>
                nativeCalls.push([
                  'reentry',
                  f.channels.get('download.getQueueStatus')(visible.event)
                ])
              const actual = yield* visible.client[tag](payload)
              expect(actual.exit._tag, `${tag} ${mode}`).toBe(expected.ok ? 'Success' : 'Failure')
              if (expected.ok) {
                expect(actual.exit.value).toStrictEqual(expected.value)
              } else {
                expect(actual.exit.error).toMatchObject({
                  _tag: 'DesktopOperationError',
                  message: expected.error.message
                })
              }
              expect(nativeCalls, `${tag} ${mode} provider observations`).toStrictEqual(
                expectedCalls
              )
            }
            nativeMode = 'success'
            nativeTarget = undefined
            expect(yield* value(visible, tag, payload), `${tag} recovery`).toStrictEqual(
              yield* Effect.promise(() => legacy.channels.get(channel)(visible.event, ...args))
            )
          }
          const downloads = yield* watch(visible, 'Downloads.Watch')
          expect(
            yield* value(visible, 'History.GetHistory', { token: downloads.token })
          ).toStrictEqual(
            yield* Effect.promise(() => legacy.channels.get('history.getHistory')(visible.event))
          )

          for (const [tag, payload, channel, args] of [
            [
              'Downloads.StartDownload',
              { id: 'joined', options: { url: 'https://example.com/movie', type: 'video' } },
              'download.startDownload',
              ['joined', { url: 'https://example.com/movie', type: 'video' }]
            ],
            ['Downloads.GetQueueStatus', undefined, 'download.getQueueStatus', []],
            [
              'Downloads.GetActiveDownloads',
              { token: downloads.token },
              'download.getActiveDownloads',
              []
            ],
            ['Downloads.CancelDownload', { id: 'missing' }, 'download.cancelDownload', ['missing']],
            ['Downloads.PauseDownload', { id: 'missing' }, 'download.pauseDownload', ['missing']],
            ['Downloads.ResumeDownload', { id: 'missing' }, 'download.resumeDownload', ['missing']],
            ['Downloads.RetryDownload', { id: 'missing' }, 'download.retryDownload', ['missing']],
            ['Downloads.CancelAllDownloads', undefined, 'download.cancelAllDownloads', []],
            [
              'Downloads.UpdateDownloadInfo',
              { id: 'missing', updates: { title: 'Ignored' } },
              'download.updateDownloadInfo',
              ['missing', { title: 'Ignored' }]
            ],
            [
              'Downloads.ResolveUrl',
              { url: 'https://example.com/movie' },
              'download.resolveUrl',
              ['https://example.com/movie']
            ]
          ]) {
            expect(yield* value(visible, tag, payload), tag).toStrictEqual(
              yield* Effect.promise(() => legacy.channels.get(channel)(visible.event, ...args))
            )
          }

          for (const mode of ['success', 'failure', 'success']) {
            metadataMode = mode
            for (const [tag, channel] of [
              ['Downloads.GetVideoInfo', 'download.getVideoInfo'],
              ['Downloads.GetVideoInfoWithCommand', 'download.getVideoInfoWithCommand'],
              ['Downloads.GetPlaylistInfo', 'download.getPlaylistInfo']
            ]) {
              nativeCalls.length = 0
              const expected = yield* Effect.promise(async () => {
                try {
                  return {
                    ok: true,
                    value: await legacy.channels.get(channel)(
                      visible.event,
                      'https://example.com/movie'
                    )
                  }
                } catch (error) {
                  return { ok: false, error }
                }
              })
              const expectedCalls = nativeCalls.slice()
              nativeCalls.length = 0
              expect(expected.ok, `${tag} ${mode}: ${expected.error?.message}`).toBe(
                mode === 'success' || tag === 'Downloads.GetVideoInfoWithCommand'
              )
              const actual = yield* visible.client[tag]({ url: 'https://example.com/movie' })
              expect(actual.exit._tag, `${tag} ${mode}`).toBe(expected.ok ? 'Success' : 'Failure')
              if (expected.ok) {
                expect(actual.exit.value, `${tag} ${mode}`).toStrictEqual(expected.value)
              } else {
                expect(actual.exit.error).toMatchObject({
                  _tag: 'DownloadsFailure',
                  message: expected.error.message
                })
              }
              expect(nativeCalls, `${tag} ${mode} providers`).toStrictEqual(expectedCalls)
            }
          }

          const random = Math.random
          Math.random = () => 0.5
          try {
            for (const mode of ['success', 'failure', 'success']) {
              metadataMode = mode
              const options = { url: 'https://example.com/playlist', type: 'video' }
              nativeCalls.length = 0
              const expected = yield* Effect.promise(async () => {
                try {
                  return {
                    ok: true,
                    value: await legacy.channels.get('download.startPlaylistDownload')(
                      visible.event,
                      options
                    )
                  }
                } catch (error) {
                  return { ok: false, error }
                }
              })
              expect(expected.ok, `playlist ${mode} control`).toBe(mode === 'success')
              const expectedCalls = nativeCalls.slice()
              nativeCalls.length = 0
              const actual = yield* visible.client['Downloads.StartPlaylistDownload']({ options })
              expect(actual.exit._tag, `playlist ${mode}`).toBe(expected.ok ? 'Success' : 'Failure')
              if (expected.ok) {
                expect(expected.value.totalCount).toBe(0)
                expect(actual.exit.value).toStrictEqual(expected.value)
              } else {
                expect(actual.exit.error).toMatchObject({
                  _tag: 'DownloadsFailure',
                  message: expected.error.message
                })
              }
              expect(nativeCalls, `playlist ${mode} providers`).toStrictEqual(expectedCalls)
            }
            playlistEntries = [
              { id: 'first', title: 'First', url: 'https://example.com/first', duration: 12 }
            ]
            const adds = []
            for (const owner of [legacy, f]) {
              const queue = owner.queue.getDesktopTaskQueue()
              const originalAdd = queue.add
              adds.push([queue, originalAdd])
              queue.add = function (request) {
                expect(this).toBe(queue)
                nativeCalls.push(['playlist-add', request])
                return originalAdd.call(this, { ...request, id: 'joined-playlist-first' })
              }
            }
            try {
              const options = {
                url: 'https://example.com/playlist',
                type: 'video',
                entryIds: ['first']
              }
              nativeCalls.length = 0
              const expected = yield* Effect.promise(() =>
                legacy.channels.get('download.startPlaylistDownload')(visible.event, options)
              )
              expect(expected.totalCount).toBe(1)
              expect(expected.entries).toHaveLength(1)
              const expectedCalls = nativeCalls.slice()
              nativeCalls.length = 0
              const actual = yield* value(visible, 'Downloads.StartPlaylistDownload', { options })
              expect(actual).toStrictEqual(expected)
              expect(nativeCalls, 'playlist nonempty providers and admission').toStrictEqual(
                expectedCalls
              )
              for (const owner of [legacy, f]) {
                expect(
                  owner.queue.getDesktopTaskQueue().get('joined-playlist-first').input.url
                ).toBe('https://example.com/first')
                expect(
                  owner.sqlite
                    .prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?')
                    .get('joined-playlist-first').n
                ).toBe(1)
              }
            } finally {
              for (const [queue, add] of adds) {
                queue.add = add
              }
              playlistEntries = []
            }
          } finally {
            Math.random = random
          }

          const singleOptions = {
            url: 'https://example.com/single',
            type: 'video',
            singleVideo: true,
            title: 'Single',
            thumbnail: 'fixture://single'
          }
          const singleCalls = []
          for (const owner of [legacy, f]) {
            const queue = owner.queue.getDesktopTaskQueue()
            const originalAdd = queue.add
            let admitted
            const admission = new Promise((resolve) => {
              admitted = resolve
            })
            queue.add = async function (request) {
              expect(this).toBe(queue)
              nativeCalls.push(['single-add', request])
              try {
                return await originalAdd.call(this, request)
              } finally {
                admitted()
              }
            }
            nativeCalls.length = 0
            try {
              const accepted =
                owner === legacy
                  ? yield* Effect.promise(() =>
                      Promise.resolve(
                        legacy.channels.get('download.startDownload')(
                          visible.event,
                          'joined-single',
                          singleOptions
                        )
                      )
                    )
                  : yield* value(visible, 'Downloads.StartDownload', {
                      id: 'joined-single',
                      options: singleOptions
                    })
              expect(accepted).toBe(true)
              yield* Effect.promise(() => admission)
              yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)))
              singleCalls.push(nativeCalls.slice())
              expect(queue.get('joined-single').input.url).toBe(singleOptions.url)
              expect(
                owner.sqlite
                  .prepare('SELECT COUNT(*) AS n FROM tasks WHERE id = ?')
                  .get('joined-single').n
              ).toBe(1)
            } finally {
              queue.add = originalAdd
            }
          }
          expect(singleCalls[1], 'single admission providers').toStrictEqual(singleCalls[0])
          expect(f.queue.getDesktopTaskQueue().get('joined-single').input).toStrictEqual(
            legacy.queue.getDesktopTaskQueue().get('joined-single').input
          )

          const profileUrl = 'https://x.com/fixture'
          const privateInput = { url: 'https://onlyfans.com/fixture', itemIds: ['123'] }
          const profileCases = [
            [
              'Downloads.InspectSocialMedia',
              { url: profileUrl },
              'download.inspectSocialMedia',
              [profileUrl]
            ],
            [
              'Downloads.DownloadSocialMedia',
              { request: { url: profileUrl } },
              'download.downloadSocialMedia',
              [{ url: profileUrl }]
            ],
            [
              'Downloads.FanslyProfileCommand',
              { input: { url: 'https://fansly.com/fixture', action: 'get' } },
              'download.fanslyProfileCommand',
              [{ url: 'https://fansly.com/fixture', action: 'get' }]
            ],
            ['Downloads.ListFanslyProfiles', undefined, 'download.listFanslyProfiles', []],
            [
              'Downloads.DownloadFanslyProfile',
              { input: privateInput },
              'download.downloadFanslyProfile',
              [privateInput]
            ],
            [
              'Downloads.OnlyFansProfileCommand',
              { input: { url: privateInput.url, action: 'get' } },
              'download.onlyFansProfileCommand',
              [{ url: privateInput.url, action: 'get' }]
            ],
            ['Downloads.ListOnlyFansProfiles', undefined, 'download.listOnlyFansProfiles', []],
            [
              'Downloads.DownloadOnlyFansProfile',
              { input: privateInput },
              'download.downloadOnlyFansProfile',
              [privateInput]
            ],
            [
              'Downloads.OpenSocialProfileLogin',
              { url: 'https://example.com/unsupported' },
              'download.openSocialProfileLogin',
              ['https://example.com/unsupported']
            ],
            [
              'Downloads.GetSocialProfile',
              { url: profileUrl },
              'download.getSocialProfile',
              [profileUrl]
            ],
            [
              'Downloads.StopSocialProfile',
              { url: profileUrl },
              'download.stopSocialProfile',
              [profileUrl]
            ],
            ['Downloads.ListSocialProfiles', undefined, 'download.listSocialProfiles', []],
            [
              'Downloads.MapSocialProfile',
              { url: profileUrl, category: 'tweets' },
              'download.mapSocialProfile',
              [profileUrl, 'tweets']
            ],
            [
              'Downloads.DownloadSocialProfileItems',
              { url: profileUrl, category: 'tweets', ids: ['123'] },
              'download.downloadSocialProfileItems',
              [profileUrl, 'tweets', ['123'], undefined]
            ],
            ['Downloads.ListInstagramProfiles', undefined, 'download.listInstagramProfiles', []],
            [
              'Downloads.CancelInstagramProfileMapping',
              { url: profileUrl },
              'download.cancelInstagramProfileMapping',
              [profileUrl]
            ],
            [
              'Downloads.InspectInstagramProfile',
              { url: profileUrl, categories: ['posts'] },
              'download.inspectInstagramProfile',
              [profileUrl, ['posts']]
            ],
            [
              'Downloads.StartInstagramProfileDownload',
              { input: { inspectionId: 'fixture', categories: ['posts'] } },
              'download.startInstagramProfileDownload',
              [{ inspectionId: 'fixture', categories: ['posts'] }]
            ]
          ]
          for (const mode of ['failure', 'success', 'failure', 'success']) {
            profileMode = mode
            for (const [tag, payload, channel, args] of profileCases) {
              joinedProviders[1].resetEntropy()
              nativeCalls.length = 0
              const expected = yield* Effect.promise(async () => {
                try {
                  return {
                    ok: true,
                    value: await legacy.channels.get(channel)(visible.event, ...args)
                  }
                } catch (error) {
                  return { ok: false, error }
                }
              })
              const success = mode === 'success' && tag !== 'Downloads.OpenSocialProfileLogin'
              expect(expected.ok, `${tag} ${mode} legacy control: ${expected.error?.message}`).toBe(
                success
              )
              if (mode === 'failure' && tag !== 'Downloads.OpenSocialProfileLogin') {
                expect(expected.error, `${tag} raw provider failure`).toBe(nativeFailure)
              }
              const expectedCalls = nativeCalls.slice()
              if (success && tag === 'Downloads.DownloadSocialProfileItems') {
                const [, request] = expectedCalls.find(
                  ([operation]) => operation === 'social.download'
                )
                request.sourceContext = {
                  version: 1,
                  site: 'x',
                  account: profileUrl,
                  listing: 'tweets',
                  post: '123'
                }
              }
              nativeCalls.length = 0
              joinedProviders[0].resetEntropy()
              const actual = yield* visible.client[tag](payload)
              expect(actual.exit._tag, `${tag} ${mode}`).toBe(success ? 'Success' : 'Failure')
              if (success) {
                expect(actual.exit.value, tag).toStrictEqual(expected.value)
              } else {
                expect(actual.exit.error).toMatchObject({
                  _tag: 'DownloadsFailure',
                  message: expected.error.message
                })
              }
              expect(nativeCalls, `${tag} ${mode} provider observations`).toStrictEqual(
                expectedCalls
              )
            }
          }

          const declaredStreams = [...DesktopRpcs.requests.values()]
            .filter((rpc) =>
              nativeRequire('effect/rpc/RpcSchema').isStreamSchema(rpc.successSchema)
            )
            .map((rpc) => rpc._tag)
          expect(declaredStreams).toHaveLength(8)
          expect([
            ...foundationWatches.map(([tag]) => tag),
            'Downloads.Watch',
            'Player.WatchIconMenu',
            'ShareCapture.Watch',
            'ShareCapture.WatchMermaid'
          ]).toEqual(expect.arrayContaining(declaredStreams))
          expect(events.listenerCount('card')).toBe(1)
          expect(events.listenerCount('mermaid')).toBe(2)
          for (const [, watcher] of foundationWatches) {
            yield* Fiber.interrupt(watcher.fiber)
          }
          yield* Fiber.interrupt(downloads.fiber)
          yield* Fiber.interrupt(menu.fiber)
          yield* Fiber.interrupt(card.fiber)
          yield* Fiber.interrupt(mermaid.fiber)
          yield* Fiber.interrupt(foreign.fiber)
          yield* Deferred.await(captureReleased)
          expect(events.listenerCount('card')).toBe(0)
          expect(events.listenerCount('mermaid')).toBe(0)
          expect(
            Exit.isFailure(
              yield* Effect.exit(
                first.client['Files.FileExists']({ filePath: '/fixture/movie.mp4' })
              )
            )
          ).toBe(true)
        })()
      )
    )
    expect(
      await f.channels.get('history.getHistoryCount')({ sender: windows[0].webContents })
    ).toMatchObject({ completed: 1, total: 3 })
    expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
    for (const read of f.databaseRuntimeReads) {
      expect(read.handle).toBe(f.sqlite)
      expect(read.runtime).toBe(sql.runtime)
      expect(read.sql).toBe(sql.sql)
    }
    const preparation = f.quit.prepareAppQuit()
    expect(f.quit.prepareAppQuit()).toBe(preparation)
    await preparation
    expect(f.quit.isAppQuitPrepared()).toBe(true)
    const stopping = f.boot.stopFoundationTransport()
    expect(f.boot.stopFoundationTransport()).toBe(stopping)
    await stopping
    stopped = true
    expect(f.channels.has(channels.connect)).toBe(false)
    expect(events.listenerCount(channels.message)).toBe(0)
    expect(f.ref.getDesktopTaskQueueRef()).toBe(q)
    expect(f.counts().routers).toBe(1)
    expect(f.counts().legacyQueues).toBe(0)
  } finally {
    if (!(stopped || lifecycle)) {
      await f.boot.stopFoundationTransport()
    }
    await f.close()
    await legacy?.close()
    Date.now = originalNow
  }
}

test(
  'joined installed IPC and foundation boot share queue, History, media, authority and shutdown owners',
  { timeout: COLD_BOOT_COMPARISON_TIMEOUT_MS },
  () => joinedInstalled()
)

// Run the actual capture owner and its old Ready listener beside the authenticated
// RPC delivery adapter. The fake Electron window renders no page or compositor.
test('joined real capture owner accepts legacy and RPC Ready on the same booted transport', async () => {
  const Cause = await import('effect/Cause')
  const Deferred = await import('effect/Deferred')
  const Exit = await import('effect/Exit')
  const Fiber = await import('effect/Fiber')
  const Stream = await import('effect/Stream')
  const { DesktopRpcs } = await import('../src/shared/Desktop.rpc.ts')
  const { SHARE_CAPTURE_READY_CHANNEL } = await import('../src/shared/types/share-card.ts')
  const { MERMAID_EXPORT_CHANNEL } = await import('../src/shared/types/mermaid-export.ts')
  const { channels, makeRetentionLedger } = await import(
    '../src/renderer/src/transport/ElectronRpc.model.ts'
  )
  const { DesktopRpcConnection } = await import(
    '../src/renderer/src/transport/ElectronRpcClient.layer.ts'
  )
  const events = new EventEmitter()
  const windows = []
  const receivers = new Map()
  let created
  let command
  let id = 90
  let replyChecked = 0
  class CaptureWindow extends EventEmitter {
    constructor() {
      super()
      const contents = new EventEmitter()
      this.dead = false
      this.webContents = Object.assign(contents, {
        id: ++id,
        isDestroyed: () => this.dead,
        setBackgroundThrottling() {},
        send: (channel, message) => {
          expect(channel).toBe(MERMAID_EXPORT_CHANNEL)
          command.resolve(message)
        },
        mainFrame: {
          url: 'vidbee://renderer/index.html',
          send: (channel, packet) => {
            expect(channel).toBe(channels.message)
            receivers.get(contents.id)(packet)
          }
        }
      })
      windows.push(this)
    }
    static getAllWindows() {
      return windows
    }
    static getFocusedWindow() {
      return null
    }
    isDestroyed() {
      return this.dead
    }
    setContentSize() {}
    loadURL(url) {
      this.webContents.mainFrame.url = url
      created.resolve(this)
      return Promise.resolve()
    }
    destroy() {
      this.dead = true
      this.webContents.emit('destroyed')
      this.emit('closed')
    }
  }
  const f = await graph(undefined, true, (input) => {
    input.resolveModuleMeta = true
    input.extraEntries = [
      ['foundation', './legacy/foundation-runtime'],
      ['boot', './legacy/foundation-boot'],
      ['capture', './lib/share-capture-window'],
      ['roles', './legacy/foundation-windows']
    ]
    input.extraFiles = { 'legacy/foundation-runtime': null }
    input.logger.logger = input.logger
    for (const name of ['system', 'window', 'player', 'thumbnail']) {
      input.logger.scopedLoggers[name] = input.logger.scopedLoggers.engine
    }
    input.electron.BrowserWindow = CaptureWindow
    input.electron.ipcMain.on = (channel, listener) => events.on(channel, listener)
    input.electron.ipcMain.removeListener = (channel, listener) => events.off(channel, listener)
    input.electron.clipboard = { writeImage() {} }
    input.electron.nativeImage = {
      createFromBuffer() {
        throw new Error('No compositor or clipboard image in Ready proof')
      }
    }
    input.icon.listenPlayerRpcCommands = () => () => {}
  })
  try {
    f.foundation.foundationHosts.app.install({ platform: () => 'linux', version: () => '1.0.0' })
    f.boot.startFoundationTransport()
    for (const readyRoute of ['legacy-then-rpc', 'rpc-then-legacy']) {
      created = Promise.withResolvers()
      command = Promise.withResolvers()
      const payload = { source: 'graph TD; A-->B', format: 'svg', theme: 'light' }
      const pending = f.capture.exportMermaidDiagram(payload, new AbortController().signal)
      const window = await created.promise
      expect(f.roles.foundationWindowRole(window.webContents)).toBe('capture')
      await Effect.runPromise(
        Effect.scoped(
          Effect.fnUntraced(function* () {
            const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
            const { session } = f.channels.get(channels.connect)(event)
            const ledger = makeRetentionLedger()
            ledger.connect(session, String(window.webContents.id))
            const protocol = yield* protocolClient().pipe(
              Effect.provideService(DesktopRpcConnection, {
                session,
                retention: ledger.document(session),
                listen: (receive) =>
                  Effect.sync(() => receivers.set(window.webContents.id, receive)),
                send: (packet) => Effect.sync(() => events.emit(channels.message, event, packet))
              })
            )
            const client = yield* protocol.makeClient(DesktopRpcs)
            expect((yield* client['App.GetVersion']()).exit.value).toBe('1.0.0')
            const watching = []
            const tokens = []
            const observedCommand = yield* Deferred.make()
            for (const tag of ['ShareCapture.Watch', 'ShareCapture.WatchMermaid']) {
              const registered = yield* Deferred.make()
              watching.push(
                yield* Effect.forkScoped(
                  client[tag]().pipe(
                    Stream.runForEach((value) =>
                      Effect.sync(() => {
                        if (value._tag === 'Registered') {
                          Deferred.doneUnsafe(registered, Exit.succeed(value.token))
                        } else {
                          Deferred.doneUnsafe(observedCommand, Exit.succeed(value.value))
                        }
                      })
                    ),
                    Effect.onError((cause) =>
                      Effect.sync(() => Deferred.doneUnsafe(registered, Exit.failCause(cause)))
                    )
                  )
                )
              )
              tokens.push(yield* Deferred.await(registered))
            }
            const sendRpc = Effect.fnUntraced(function* (message) {
              const reply = yield* client['ShareCapture.Ready']({ message, tokens })
              expect(reply.exit._tag).toBe('Success')
            })
            const initialized = { requestId: 0, width: 12, height: 20 }
            expect(events.listenerCount(SHARE_CAPTURE_READY_CHANNEL)).toBe(1)
            if (readyRoute === 'legacy-then-rpc') {
              events.emit(SHARE_CAPTURE_READY_CHANNEL, event, initialized)
            } else {
              yield* sendRpc(initialized)
            }
            const sent = yield* Effect.promise(() => command.promise)
            expect(sent.payload).toStrictEqual(payload)
            expect(yield* Deferred.await(observedCommand)).toStrictEqual(sent)
            const result = { data: new Uint8Array([0, 2, 255, 4]), width: 12, height: 20 }
            const message = { requestId: sent.requestId, width: 12, height: 20, diagram: result }
            if (readyRoute === 'legacy-then-rpc') {
              // The operation's accepted native completion may outlive this document.
              // Observe it independently of whether closing the renderer cuts its reply.
              const reply = yield* Effect.forkScoped(Effect.exit(sendRpc(message)))
              expect(yield* Effect.promise(() => pending)).toStrictEqual(result)
              yield* Fiber.interrupt(reply)
              const replyExit = yield* Fiber.await(reply)
              if (Exit.isFailure(replyExit)) {
                expect(Cause.hasInterruptsOnly(replyExit.cause)).toBe(true)
              } else if (Exit.isFailure(replyExit.value)) {
                expect(Cause.hasDies(replyExit.value.cause)).toBe(false)
              }
              replyChecked++
            } else {
              events.emit(SHARE_CAPTURE_READY_CHANNEL, event, message)
              expect(yield* Effect.promise(() => pending)).toBe(result)
            }
            expect(window.isDestroyed()).toBe(true)
            expect(f.roles.foundationWindowRole(window.webContents)).toBeUndefined()
            for (const fiber of watching) {
              yield* Fiber.interrupt(fiber)
            }
          })()
        )
      )
    }
    expect(replyChecked).toBe(1)
    expect(windows).toHaveLength(2)
    expect(events.listenerCount(SHARE_CAPTURE_READY_CHANNEL)).toBe(1)
  } finally {
    f.capture.destroyShareCaptureWindow()
    await f.boot.stopFoundationTransport()
    await f.close()
  }
})

for (const holdTransport of [false, true]) {
  for (const [scenario, reenter] of [
    ['success', undefined],
    ['close-admission-throw', undefined],
    ['drain-throw', undefined],
    ['dispose-throw', undefined],
    ['dispose-reject', undefined],
    ['success', 'drain'],
    ['success', 'dispose']
  ]) {
    test(`cohort quit differential held=${holdTransport} ${scenario} ${reenter}`, async () => {
      const original = Object.create(null)
      const state = (revision) =>
        Object.assign(lifecycleState(revision, scenario, reenter, original), { holdTransport })
      nativeRequire('node:assert/strict').deepEqual(
        await joinedInstalled(state(undefined)),
        await joinedInstalled(state('69cee14b'))
      )
    })
  }
}
