import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as LegacyRuntime from '@vidbee/task-queue-legacy/runtime'
import * as A from 'effect/Array'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { pipe } from 'effect/Function'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as O from 'effect/Option'
import * as Paths from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as Scheduler from 'effect/Scheduler'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import { transformSync } from 'esbuild'
import * as JsonHost from '../src/main/lib/legacy/JsonSyntaxHost.entry'
import * as Chains from '../src/main/lib/legacy/VideoLibraryChains.entry'
import * as MediaFiles from '../src/main/lib/MediaFiles.driver'
import * as SourceFiles from '../src/main/lib/SourceFiles.layer'
import * as VideoLayer from '../src/main/lib/VideoLibrary.layer'
import * as Backfill from '../src/main/lib/VideoLibraryBackfill.program'
import * as ResultsModel from '../src/main/lib/VideoLibraryResults.model'
import * as Results from '../src/main/lib/VideoLibraryResults.program'
import * as Synchronization from '../src/main/lib/VideoLibrarySynchronization.program'

const root = 'apps/desktop/src/main/lib/'
const text = (file) => readFileSync(`${root}${file}.ts`, 'utf8')
const unavailable = () => {
  throw new Error('Unrelated activation family invoked')
}
const load = (source, require2) => {
  const module = { exports: {} }
  vm.compileFunction(
    transformSync(source, { loader: 'ts', format: 'cjs', supported: { 'dynamic-import': false } })
      .code,
    ['module', 'exports', 'require', 'queueMicrotask', 'A', 'HashMap', 'HashSet', 'O', 'pipe']
  )(module, module.exports, require2, queueMicrotask, A, HashMap, HashSet, O, pipe)
  return module.exports
}
const scenarios = [
  'success',
  'no-queue',
  'missing-task',
  'no-source',
  'chat',
  'blank',
  'markdown-error',
  'database-error',
  'relocate-error',
  'warning-error',
  'repeat',
  'reentry',
  'held-markdown',
  'held-relocate',
  'reject-markdown',
  'reject-relocate',
  'thenable-markdown',
  'thenable-relocate',
  'getter-error-markdown',
  'getter-error-relocate',
  'store-error',
  'subscribe-error',
  'list-error',
  'saved-results'
]
it.layer(NodeServices.layer)((it2) => {
  for (const route of ['agent', 'prompt', 'start']) {
    for (const [fault, scenario] of ['error', 'opaque-object', 'scalar', 'symbol'].flatMap(
      (fault) =>
        scenarios
          .filter(
            (scenario) =>
              fault === 'error' || scenario.includes('error') || scenario.startsWith('reject-')
          )
          .map((scenario) => [fault, scenario])
    )) {
      it2.effect(
        `library retained ${route} guard matches git base through settlement: ${scenario}/${fault}`,
        Effect.fnUntraced(function* () {
          const spawner = yield* ChildProcessSpawner
          const sources = {}
          for (const file of ['video-library-host', 'video-library-files', 'source-file']) {
            sources[file] = yield* spawner.string(
              ChildProcess.make('git', ['show', `f28d553c:${root}${file}.ts`])
            )
          }
          const chat = yield* spawner.string(
            ChildProcess.make('git', ['show', 'f28d553c:apps/desktop/src/shared/agent-chat.ts'])
          )
          const start = chat.indexOf('export function selectedAgentMessages(')
          const end = chat.indexOf('\n/**', start)
          expect(start).toBeGreaterThan(-1)
          expect(end).toBeGreaterThan(start)
          const selectedMessages = load(chat.slice(start, end), unavailable)
          const original =
            fault === 'error'
              ? new Error(`library: ${scenario}`)
              : fault === 'opaque-object'
                ? Object.freeze({ reason: scenario })
                : fault === 'scalar'
                  ? `library: ${scenario}`
                  : Symbol(scenario)
          const secondary = new Error('warning failed')
          const observe = async (selected) => {
            const trace = []
            const spans = []
            const tracer = Tracer.make({
              span(options) {
                spans.push(options.name)
                return new Tracer.NativeSpan(options)
              }
            })
            const tracedRuntime = {
              ...ManagedRuntime,
              make: (layer) =>
                ManagedRuntime.make(Layer.merge(layer, Layer.succeed(Tracer.Tracer, tracer)))
            }
            Effect.runSync(
              Effect.void.pipe(
                Effect.withSpan('I3a.library.control'),
                Effect.provideService(Tracer.Tracer, tracer)
              )
            )
            expect(spans).toEqual(['I3a.library.control'])
            spans.length = 0
            let selectedCalls = 0
            let selectedPromise
            let sequence = 0
            let reentered = false
            let api
            let nested
            let nestedSettled = false
            let held
            let enteredHold = false
            const provider = (stage, value) => {
              if (scenario === `held-${stage}`) {
                held = Promise.withResolvers()
                enteredHold = true
                return held.promise.then(() => value)
              }
              if (scenario === `reject-${stage}`) {
                return Promise.reject(original)
              }
              if (scenario === `getter-error-${stage}`) {
                return Object.defineProperty({}, 'then', {
                  get() {
                    trace.push(['then-getter', stage])
                    throw original
                  }
                })
              }
              if (scenario === `thenable-${stage}`) {
                return Object.defineProperty({}, 'then', {
                  value(resolve) {
                    trace.push(['thenable', stage])
                    resolve(value)
                  }
                })
              }
              return Promise.resolve(value)
            }
            const record = (name, ...args) => trace.push([name, ...args])
            const files = { '/library/video.mp4': 'media' }
            const directories = { '/library': true }
            const fs = {
              existsSync(file) {
                record('exists', file)
                return file in files || file in directories
              },
              statSync(file) {
                record('stat', file)
                return { size: files[file]?.length ?? 0 }
              },
              lstatSync(file) {
                record('lstat', file)
                return {
                  isFile: () => file in files,
                  isDirectory: () => file in directories
                }
              },
              realpathSync(file) {
                record('realpath', file)
                return file
              },
              readdirSync(dir) {
                record('names', dir)
                return Object.keys(files)
                  .filter((file) => path.dirname(file) === dir)
                  .map((file) => path.basename(file))
              },
              mkdirSync(file, options) {
                record('mkdir', file, options)
                directories[file] = true
              },
              rmdirSync(file) {
                record('rmdir', file)
                delete directories[file]
              },
              linkSync(from, to) {
                record('link', from, to)
                files[to] = files[from]
              },
              unlinkSync(file) {
                record('unlink', file)
                delete files[file]
              },
              renameSync(from, to) {
                record('rename', from, to)
                files[to] = files[from]
                delete files[from]
              },
              readFileSync(file, encoding) {
                record('read', file, encoding)
                return files[file]
              },
              writeFileSync(file, value, options) {
                record('write', file, value, options)
                files[file] = value
              }
            }
            const task = {
              id: 'video',
              kind: 'video',
              status: 'completed',
              input: { url: 'https://fixture.invalid/video', title: 'Video' },
              output: { filePath: scenario === 'no-source' ? '/missing.mp4' : '/library/video.mp4' }
            }
            const listeners = []
            const queue = {
              get(id) {
                expect(this).toBe(queue)
                record('get', id)
                return scenario === 'missing-task' ? undefined : task
              },
              list(query) {
                expect(this).toBe(queue)
                record('list', query)
                if (scenario === 'list-error') {
                  throw original
                }
                return { tasks: [task], nextCursor: null }
              },
              subscribe(listener) {
                expect(this).toBe(queue)
                record('subscribe')
                if (scenario === 'subscribe-error') {
                  throw original
                }
                listeners.push(listener)
              },
              relocateFileReferences(from, to) {
                expect(this).toBe(queue)
                record('relocate', from, to)
                if (scenario === 'relocate-error' || scenario === 'warning-error') {
                  throw original
                }
                if (task.output.filePath === from) {
                  task.output.filePath = to
                }
                return provider('relocate', void 0)
              }
            }
            const peek = () => {
              record('peek')
              return scenario === 'no-queue' ? null : queue
            }
            const store = {
              listVideoThreads(id) {
                record('threads', id)
                return scenario === 'saved-results' ? [{ id: 'thread' }] : []
              },
              get(id, options) {
                record('thread', id, options)
                return thread
              }
            }
            const database = () => {
              record('database')
              if (scenario === 'database-error') {
                throw original
              }
              return {
                sqlite: {
                  prepare(sql) {
                    record('prepare', sql)
                    return {
                      get(...args) {
                        record('sql.get', ...args)
                        return undefined
                      },
                      run(...args) {
                        record('sql.run', ...args)
                        return { changes: 1 }
                      },
                      all(...args) {
                        record('sql.all', ...args)
                        return scenario === 'saved-results'
                          ? [
                              {
                                download_id: 'video',
                                prompt_id: 'notes',
                                text: 'Saved',
                                updated_at: 123_456
                              }
                            ]
                          : []
                      }
                    }
                  }
                }
              }
            }
            const markdown = (value, id) => {
              record('markdown', value, id)
              if (scenario === 'markdown-error') {
                throw original
              }
              if (scenario === 'reentry' && !reentered) {
                reentered = true
                nested = api.saveVideoPromptResult(snapshot)
                nested.then(
                  () => {
                    nestedSettled = true
                    record('nested-fulfilled')
                  },
                  (error) => {
                    nestedSettled = true
                    record('nested-rejected', error)
                  }
                )
              }
              return provider('markdown', value)
            }
            const logger = {
              info(...args) {
                record('info', ...args)
              },
              warn(...args) {
                record('warn', ...args)
                if (args[1]?.error) {
                  expect(args[1].error).toBe(original)
                }
                if (scenario === 'warning-error') {
                  throw secondary
                }
              }
            }
            const registry = load(text('legacy/DownloadsActivationRegistry'), unavailable)
            let filesModule
            let sourceModule
            let hostModule
            const require2 = (id) => {
              if (id === 'node:fs') {
                return fs
              }
              if (id === 'node:path') {
                return path
              }
              if (id === 'node:crypto') {
                return { createHash, randomUUID: () => `fixture-${++sequence}` }
              }
              if (id === '../../shared/agent-chat') {
                return selectedMessages
              }
              if (id === '../settings.compatibility' || id === '../../settings.compatibility') {
                return {
                  settingsManager: {
                    get(key) {
                      record('settings', key)
                      return '/library'
                    }
                  }
                }
              }
              if (id === '../utils/logger' || id === '../../utils/logger') {
                return { scopedLoggers: { ai: logger } }
              }
              if (id === './database' || id === '../database') {
                return { getDatabaseConnection: database }
              }
              if (id === './queue-ref' || id === '../queue-ref') {
                return { peekDesktopTaskQueueRef: peek }
              }
              if (id === './markdown-export' || id === '../markdown-export') {
                return { markdownWithEmbeddedImages: markdown }
              }
              if (id === './agent-chat-store' || id === '../agent-chat-store') {
                return {
                  getAgentChatStore() {
                    record('store')
                    if (scenario === 'store-error') {
                      throw original
                    }
                    return store
                  }
                }
              }
              if (id === 'electron') {
                return { app: { getPath: () => '/profile' } }
              }
              if (
                id === './PartyDestinations.driver' ||
                id === './legacy/PartyDestinations.driver'
              ) {
                return { partyFolders: () => [] }
              }
              if (id === './source-file') {
                return sourceModule
              }
              if (id === './video-library-files') {
                return filesModule
              }
              if (id === './social-media-file' || id === '../social-media-file') {
                return { resolveLegacySocialMediaFile: unavailable }
              }
              if (id === './legacy/DownloadsActivationRegistry') {
                return registry
              }
              if (id === './VideoLibraryHost.entry') {
                return hostModule
              }
              if (id === './VideoLibraryChains.entry') {
                return Chains
              }
              if (id === './JsonSyntaxHost.entry') {
                return JsonHost
              }
              if (id === '@vidbee/task-queue-legacy/runtime') {
                return LegacyRuntime
              }
              if (id === 'effect/Cause') {
                return Cause
              }
              if (id === 'effect/Effect') {
                return Effect
              }
              if (id === 'effect/Layer') {
                return Layer
              }
              if (id === 'effect/ManagedRuntime') {
                return tracedRuntime
              }
              if (id === 'effect/Scheduler') {
                return Scheduler
              }
              if (id === 'effect/Path') {
                return Paths
              }
              if (id === 'effect/Schema') {
                return S
              }
              if (id === '../MediaFiles.driver') {
                return MediaFiles
              }
              if (id === '../SourceFiles.layer') {
                return SourceFiles
              }
              if (id === '../VideoLibrary.layer') {
                return VideoLayer
              }
              if (id === '../VideoLibraryBackfill.program') {
                return Backfill
              }
              if (id === '../VideoLibraryResults.program') {
                return Results
              }
              if (id === '../VideoLibraryResults.model') {
                return ResultsModel
              }
              if (id === '../VideoLibrarySynchronization.program') {
                return Synchronization
              }
              throw new Error(`Unexpected library dependency: ${id}`)
            }
            filesModule = load(sources['video-library-files'], require2)
            sourceModule = load(sources['source-file'], require2)
            if (selected) {
              hostModule = load(text('legacy/VideoLibraryHost.entry'), require2)
              const supplier = load(text('legacy/VideoLibraryActivation.entry'), require2)
              const owner = supplier.makeVideoLibraryActivation()
              registry.installDownloadsBindings(
                () => ({
                  queue: {
                    resolveDesktopDownloadDir: unavailable,
                    getDesktopTaskQueue: unavailable,
                    applyDesktopQueueConcurrency: unavailable,
                    startDesktopTaskQueue: unavailable,
                    isDesktopTaskQueuePersistent: unavailable,
                    getDesktopTaskQueueDbPath: unavailable,
                    retained: {
                      started: unavailable,
                      ready: unavailable,
                      prepareStop: unavailable,
                      stopPrepared: unavailable,
                      finishStop: unavailable
                    }
                  },
                  history: {
                    getHistory: unavailable,
                    getHistoryCount: unavailable,
                    hasHistoryForUrl: unavailable,
                    addHistoryItem: unavailable,
                    detail: unavailable,
                    finishDetail: unavailable,
                    deleteLegacy: unavailable,
                    unique: unavailable,
                    terminalTasks: unavailable,
                    terminal: unavailable
                  },
                  localImport: unavailable,
                  migrate: unavailable,
                  library: new Proxy(owner, {
                    get(target, key, receiver) {
                      selectedCalls += 1
                      const value = Reflect.get(target, key, receiver)
                      if (key !== 'agent' && key !== 'prompt') {
                        return value
                      }
                      return new Proxy(value, {
                        apply(fn, context, args) {
                          expect(args).toHaveLength(1)
                          expect(args[0]).toBe(key === 'agent' ? thread : snapshot)
                          selectedPromise = Reflect.apply(fn, context, args)
                          return selectedPromise
                        }
                      })
                    }
                  })
                }),
                () => false,
                unavailable
              )
            }
            const base = load(sources['video-library-host'], require2)
            api = selected ? load(text('video-library-host'), require2) : base
            expect(Object.keys(api)).toEqual(Object.keys(base))
            for (const key of Object.keys(base)) {
              expect(api[key].name).toBe(base[key].name)
              expect(api[key].length).toBe(base[key].length)
            }
            const snapshot = {
              downloadId: 'video',
              promptId: 'notes',
              status: 'completed',
              text: scenario === 'blank' ? '' : 'Answer',
              updatedAt: 123_456
            }
            const thread = {
              id: 'thread',
              downloadId: 'video',
              promptId: scenario === 'chat' ? 'chat' : 'summary',
              leafId: 'assistant',
              messages: [
                { id: 'user', role: 'user', parentId: null, text: 'Question' },
                {
                  id: 'assistant',
                  role: 'assistant',
                  parentId: 'user',
                  runId: 'run',
                  text: scenario === 'blank' ? '' : 'Answer'
                }
              ],
              runs: [{ id: 'run', status: 'completed', model: 'fixture', createdAt: 123_456 }]
            }
            // Reset after validation: installer property reads are not execution.
            trace.length = 0
            spans.length = 0
            selectedCalls = 0
            const foreign = Object.freeze({ unrelatedReceiver: true })
            const call = () =>
              route === 'agent'
                ? Reflect.apply(api.saveVideoAgentResults, foreign, [thread])
                : route === 'prompt'
                  ? Reflect.apply(api.saveVideoPromptResult, foreign, [snapshot])
                  : Reflect.apply(api.startVideoLibraryFiles, foreign, [])
            let result
            let error
            let settled = false
            const pending = call()
            if (selected && route !== 'start') {
              expect(pending).toBe(selectedPromise)
            }
            record('returned')
            pending.then(
              (value) => {
                result = value
                settled = true
                record('fulfilled')
              },
              (failure) => {
                error = failure
                settled = true
                record('rejected', failure)
              }
            )
            for (let tick = 0; !settled || (nested && !nestedSettled); tick += 1) {
              record('tick', tick)
              if (tick >= 4 && enteredHold) {
                enteredHold = false
                record('release')
                held.resolve()
              }
              await Promise.resolve()
            }
            if (nested) {
              await nested
            }
            if (scenario === 'repeat') {
              await call()
              record('repeated')
            }
            if (selected) {
              expect(selectedCalls, 'selected library owner must execute').toBeGreaterThan(0)
            }
            if (error) {
              expect(error).toBe(scenario === 'warning-error' ? secondary : original)
            }
            return { result, error, trace, spans, files, directories, listeners: listeners.length }
          }
          const expected = yield* Effect.promise(() => observe(false))
          const actual = yield* Effect.promise(() => observe(true))
          expect(actual.error).toBe(expected.error)
          expect(actual).toStrictEqual(expected)
        })
      )
    }
  }
})
