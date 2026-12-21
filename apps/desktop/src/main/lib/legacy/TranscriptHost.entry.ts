import { basename } from 'node:path'
import { LegacyTiming } from '@vidbee/task-queue/LegacyTiming.service'
import { TaskQueue } from '@vidbee/task-queue/TaskQueue.service'
import { legacyError } from '@vidbee/task-queue-legacy/runtime'
import { layer as captionImportLayer } from '@vidbee/transcription/CaptionImport.layer'
import { CaptionImport } from '@vidbee/transcription/CaptionImport.service'
import { layer as coordinatorLayer } from '@vidbee/transcription/Coordinator.layer'
import { Coordinator, CoordinatorHooks } from '@vidbee/transcription/Coordinator.service'
import { DetachedFailures } from '@vidbee/transcription/DetachedFailures.service'
import { layer as enqueueLayer } from '@vidbee/transcription/Enqueue.layer'
import { Enqueue } from '@vidbee/transcription/Enqueue.service'
import { layer as fillLayer } from '@vidbee/transcription/MinimalModelFill.layer'
import {
  MinimalFillHooks,
  MinimalFillSchedule,
  MinimalModelFill
} from '@vidbee/transcription/MinimalModelFill.service'
import { Models } from '@vidbee/transcription/Models.service'
import { HostFailure } from '@vidbee/transcription/Transcription.errors'
import { layer as taskQueueLayer } from '@vidbee/transcription/TranscriptionQueue.layer'
import { TranscriptionQueue } from '@vidbee/transcription/TranscriptionQueue.service'
import { TranscriptionRecords } from '@vidbee/transcription/TranscriptionRecords.service'
import { findSidecarCaptionTracks } from '@vidbee/transcription-legacy'
import {
  desktopCaptionFilesLayer,
  getNativeTranscriptionPartials,
  modelCause,
  nativeModelManager,
  originalTranscriptStoreFailure,
  transcriptFilesSyncLayer,
  transcriptionCause
} from '@vidbee/transcription-legacy/attachments'
import * as Cause from 'effect/Cause'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as Scheduler from 'effect/Scheduler'
import * as Scope from 'effect/Scope'
import type { DownloadHistoryItem } from '../../../shared/Downloads.model'
import type { Cues, Detail, ImportResult, Status } from '../../../shared/Transcript.model'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { runAutoSkillsForTranscript } from '../ai-skill-auto-run'
import { DesktopQueueHost } from '../DesktopQueueHost.service'
import { TranscriptHost } from '../DesktopTranscript.service'
import { importLocalMediaFiles } from '../import-local-media'
import { unwrapOriginal } from '../OriginalFailure.errors'
import { getDesktopTaskQueueRef } from '../queue-ref'
import { resolveTaskSourceFile } from '../source-file'
import {
  makeHostDriver,
  observeTranscriptHostPromise,
  transcriptHostFailure
} from '../TranscriptHost.driver'
import {
  makeFinishedCaptionImport,
  makeTranscriptCommands,
  makeTranscriptImporter,
  makeTranscriptLifecycle,
  makeTranscriptPartialReader,
  makeTranscriptPublisher,
  makeTranscriptQueueSubscription,
  makeTranscriptStatusMap,
  makeTranscriptViewReader,
  projectTranscriptDetail,
  withTranscriptContent
} from '../TranscriptHost.layer'
import type { TranscriptSnapshot } from '../transcript-host'
import * as host from '../transcript-host'
import { readTranscriptQueueIndex } from '../transcript-queue-index'
import { downloadsActivation } from './DownloadsActivationRegistry'
import { getNativeTranscriptStore } from './TranscriptStore.entry'

// These legacy observations already have the modeled representation.
// Keep references and property order. RPC validates the observations at the wire.
function observeDetail(value: Parameters<typeof Detail.make>[0]): Detail
function observeDetail(value: Parameters<typeof Detail.make>[0]) {
  return value
}

type StatusMap = Record<string, Parameters<typeof Status.make>[0]>
function observeStatuses(value: StatusMap): Record<string, Status>
function observeStatuses(value: StatusMap) {
  return value
}

function legacyStatusMap(
  value: Record<string, Status>
): ReturnType<typeof host.getTranscriptStatusMap>
function legacyStatusMap(
  value: Record<string, Status>
): Record<string, Status> | ReturnType<typeof host.getTranscriptStatusMap> {
  return value
}

function observeCues(value: Parameters<typeof Cues.make>[0]): Cues
function observeCues(value: Parameters<typeof Cues.make>[0]) {
  return value
}

type RawImport = Omit<ImportResult, 'imported'> & {
  imported: Array<
    Omit<ImportResult['imported'][number], 'historyItem'> & {
      historyItem: Parameters<typeof DownloadHistoryItem.make>[0]
    }
  >
}
function observeImport(value: RawImport): ImportResult
function observeImport(value: RawImport) {
  return value
}

type LegacyImport = Awaited<ReturnType<typeof host.importLocalMediaForTranscription>>
function legacyImport(value: ImportResult): LegacyImport
function legacyImport(value: ImportResult): ImportResult | LegacyImport {
  return value
}

// The legacy declarations narrow stored kinds and stages. The legacy
// projector and publisher already forward those observations unchanged.
function legacySnapshot(snapshot: Detail): TranscriptSnapshot
function legacySnapshot(snapshot: Detail): Detail | TranscriptSnapshot {
  return snapshot
}

const observeAsync =
  <Args extends unknown[], Input, Output>(
    name: string,
    run: (...args: Args) => Promise<Input>,
    observe: (input: Input) => Output
  ) =>
  (...args: Args) =>
    observeTranscriptHostPromise({ operation: name, body: run })(...args).pipe(Effect.map(observe))

const live = makeHostDriver({
  ...host,
  readTranscriptDetail: (id) => observeDetail(host.readTranscriptDetail(id)),
  getTranscriptSnapshot: (id) => observeDetail(host.getTranscriptSnapshot(id)),
  readTranscriptPlaybackCues: (id) => {
    const result = host.readTranscriptPlaybackCues(id)
    return result === null ? null : observeCues(result)
  },
  getTranscriptStatusMap: () => observeStatuses(host.getTranscriptStatusMap()),
  emptyTranscriptSnapshot: (id) => observeDetail(host.emptyTranscriptSnapshot(id)),
  updateTranscriptSegment: (id, segmentId, patch) =>
    observeDetail(host.updateTranscriptSegment(id, segmentId, patch)),
  deleteTranscriptSegments: (id, segmentIds) =>
    observeDetail(host.deleteTranscriptSegments(id, segmentIds)),
  insertTranscriptSegment: (id, input) => {
    const { segmentId, snapshot } = host.insertTranscriptSegment(id, input)
    return { segmentId, snapshot: observeDetail(snapshot) }
  },
  broadcastTranscript: (snapshot) => host.broadcastTranscript(legacySnapshot(snapshot))
})

const content = Effect.try({
  try: getNativeTranscriptStore,
  catch: (error) =>
    transcriptHostFailure({ operation: 'TranscriptContent.acquire', original: error })
})
const capture = <A>(operation: string, run: () => A) =>
  Effect.try({ try: run, catch: (original) => transcriptHostFailure({ operation, original }) })

const storeOperation = <A, E>(
  operation: string,
  run: (store: Effect.Success<typeof content>) => Effect.Effect<A, E>
) =>
  Effect.flatMap(content, (store) =>
    run(store).pipe(
      Effect.catchCause((cause) =>
        Effect.fail(
          transcriptHostFailure({ operation, original: originalTranscriptStoreFailure(cause) })
        )
      )
    )
  )

const record = <A, E>(run: (owner: Effect.Success<typeof content>) => Effect.Effect<A, E>) =>
  storeOperation('TranscriptHost.recordStore', run).pipe(
    Effect.mapError(({ original, operation, legacyMessage }) =>
      HostFailure.make({ cause: original, operation, legacyMessage })
    )
  )
const recordStore = Layer.succeed(TranscriptionRecords, {
  latest: (id) => record((owner) => owner.getLatestForDownload(id)),
  list: (id) => record((owner) => owner.listForDownload(id)),
  commit: (input) => record((owner) => owner.commit(input)),
  activate: (id, row) => record((owner) => owner.activate(id, row))
})

const captions = captionImportLayer.pipe(
  Layer.provide(recordStore),
  Layer.provide(desktopCaptionFilesLayer)
)
const captionOperation = <A, E>(
  operation: string,
  run: (service: CaptionImport['Service']) => Effect.Effect<A, E>
) =>
  CaptionImport.use(run).pipe(
    Effect.provide(captions),
    Effect.catchCause((cause) =>
      Effect.fail(transcriptHostFailure({ operation, original: transcriptionCause(cause) }))
    )
  )
const preferredCaptionLanguages = capture('TranscriptHost.preferredCaptionLanguages', () =>
  host.preferredCaptionLanguages()
)
const importFinished = (downloadTaskId: string, sourceFilePath: string) =>
  Effect.gen(function* () {
    const preferredLanguages = yield* preferredCaptionLanguages
    yield* content
    const record = yield* captionOperation('importCaptionsForFinishedDownload', (service) =>
      service.download({ downloadTaskId, sourceFilePath, preferredLanguages }, () =>
        Effect.tryPromise({
          try: () => host.extractCaptionsForDownload(downloadTaskId, sourceFilePath),
          catch: (cause) =>
            HostFailure.make({
              operation: 'caption-embedded-hook',
              cause,
              legacyMessage: 'Caption extraction failed'
            })
        })
      )
    )
    return record?.sourceKind === 'captions'
  })

const borrowedQueue = capture('TranscriptHost.queue', () => {
  if (downloadsActivation === undefined) {
    throw new Error('desktop task queue is not initialized')
  }
  return downloadsActivation.queue.runSync(DesktopQueueHost.use((owner) => owner.queue))
})

const operations = Effect.map(borrowedQueue, (queue) => {
  const forQueue = (operation: string) => (error: unknown) =>
    HostFailure.make({
      operation,
      cause: legacyError(Cause.fail(error)),
      legacyMessage: 'Transcript queue failed'
    })
  const scopedQueue = Layer.effect(TranscriptionQueue)(
    Effect.map(TranscriptionQueue, (owner) => ({
      ...owner,
      list: (query) => owner.list(query).pipe(Effect.mapError(forQueue('list'))),
      add: (request) => owner.add(request).pipe(Effect.mapError(forQueue('add'))),
      cancel: (id, reason) => owner.cancel(id, reason).pipe(Effect.mapError(forQueue('cancel'))),
      retryManual: (id) => owner.retryManual(id).pipe(Effect.mapError(forQueue('retryManual')))
    }))
  ).pipe(Layer.provide(taskQueueLayer.pipe(Layer.provide(Layer.succeed(TaskQueue, queue)))))
  const services = enqueueLayer.pipe(
    Layer.provide(scopedQueue),
    Layer.provide(recordStore),
    Layer.provide(transcriptFilesSyncLayer)
  )
  const execute = <A, E>(
    operation: string,
    run: (service: Enqueue['Service']) => Effect.Effect<A, E>
  ) =>
    Enqueue.use(run).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.fail(transcriptHostFailure({ operation, original: transcriptionCause(cause) }))
      )
    )
  const mapQueueFailure = (operation: string) => (error: unknown) =>
    transcriptHostFailure({ operation, original: legacyError(Cause.fail(error)) })
  return {
    get: (id: string) =>
      queue.get(id).pipe(Effect.mapError(mapQueueFailure('TranscriptHost.queue.get'))),
    children: (id: string) =>
      execute('TranscriptHost.queue.children', (owner) => owner.children(id)),
    active: (id: string) => execute('TranscriptHost.queue.active', (owner) => owner.active(id)),
    enqueue: (input: Parameters<Enqueue['Service']['enqueue']>[0]) =>
      execute('TranscriptHost.queue.enqueue', (owner) => owner.enqueue(input)).pipe(Effect.asVoid),
    retry: (id: string) =>
      queue
        .retryManual(id)
        .pipe(Effect.mapError(mapQueueFailure('TranscriptHost.queue.retry')), Effect.asVoid),
    cancel: (id: string) =>
      queue
        .cancel(id, 'user')
        .pipe(Effect.mapError(mapQueueFailure('TranscriptHost.queue.cancel')), Effect.asVoid)
  }
})

export const enqueueImportedTranscript = (input: Parameters<Enqueue['Service']['enqueue']>[0]) =>
  Effect.flatMap(operations, (owner) => owner.enqueue(input))

const commandPrimitives = {
  queue: operations,
  sourceFile: (task) => capture('TranscriptHost.sourceFile', () => resolveTaskSourceFile(task)),
  prepareStore: Effect.asVoid(content),
  latestRecord: (id) =>
    storeOperation('TranscriptHost.latestRecord', (store) => store.getLatestForDownload(id)),
  listHeads: (id) =>
    storeOperation('TranscriptHost.listHeads', (store) => store.listHeadsForDownload(id)),
  activate: (id, row) =>
    storeOperation('TranscriptHost.activate', (store) => store.activate(id, row)).pipe(
      Effect.asVoid
    ),
  remember: (id, key) =>
    capture('TranscriptHost.remember', () => host.rememberTranscriptView(id, key)),
  clearLiveAsrView: (id) =>
    capture('TranscriptHost.clearLiveAsrView', () => host.clearLiveAsrView(id)),
  updateDefaultTier: (downloadTaskId, tier) =>
    capture('TranscriptHost.updateDefaultTier', () => {
      settingsManager.set('asrTier', tier)
      settingsManager.set('transcriptionProvider', 'local')
      scopedLoggers.engine.info('transcription: upgrade queued', { downloadTaskId, tier })
    }),
  announceOverlay: (downloadTaskId) =>
    capture('TranscriptHost.announceOverlay', () =>
      scopedLoggers.engine.info('transcription: caption speaker overlay queued', { downloadTaskId })
    ),
  announceRediarize: (downloadTaskId, speakerCount) =>
    capture('TranscriptHost.announceRediarize', () =>
      scopedLoggers.engine.info('transcription: rediarize queued', { downloadTaskId, speakerCount })
    ),
  provider: capture('TranscriptHost.provider', () => settingsManager.get('transcriptionProvider')),
  cloudModel: capture('TranscriptHost.cloudModel', () =>
    settingsManager.get('cloudTranscriptionModelId')
  ),
  switchCaption: ({ downloadId, language, sourceFilePath }) =>
    Effect.gen(function* () {
      const preferredLanguages = yield* preferredCaptionLanguages
      yield* content
      yield* captionOperation('TranscriptHost.switchCaption', (service) =>
        service.switchLanguage({
          downloadTaskId: downloadId,
          language,
          sourceFilePath,
          preferredLanguages
        })
      )
    })
} satisfies Omit<Parameters<typeof makeTranscriptCommands>[0]['ops'], 'awaitCommand' | 'adopt'>

const scanSidecars = (path: string) =>
  capture('TranscriptHost.scanSidecars', () => findSidecarCaptionTracks(path))

const readView = makeTranscriptViewReader({
  queue: operations,
  prepareStore: commandPrimitives.prepareStore,
  listHeads: commandPrimitives.listHeads,
  sourceFile: commandPrimitives.sourceFile,
  importSidecar: (downloadTaskId, sourceFilePath) =>
    Effect.flatMap(preferredCaptionLanguages, (preferredLanguages) =>
      captionOperation('TranscriptHost.importSidecar', (service) =>
        service.sidecar({ downloadTaskId, preferredLanguages, sourceFilePath })
      )
    ).pipe(Effect.asVoid),
  scanSidecars,
  remembered: (id) =>
    capture('TranscriptHost.rememberedView', () => host.rememberedTranscriptView(id)),
  fileName: basename
})

const broadcastTranscript = makeTranscriptPublisher({
  flushPartials: (id) =>
    capture('TranscriptHost.flushPartials', () => host.flushTranscriptPartials(id)),
  runSkills: (snapshot) =>
    capture('TranscriptHost.runSkills', () => runAutoSkillsForTranscript(legacySnapshot(snapshot))),
  sendUpdate: (snapshot) =>
    capture('TranscriptHost.sendUpdate', () => host.sendTranscriptUpdate(legacySnapshot(snapshot)))
})

const partialState = Effect.sync(getNativeTranscriptionPartials)
const byTask = (id: string) => Effect.flatMap(partialState, (state) => state.getByTask(id))
const getTranscriptPartials = makeTranscriptPartialReader({
  byDownload: (id) => Effect.flatMap(partialState, (state) => state.getByDownload(id)),
  byTask,
  queue: operations
})
const getTranscriptStatusMap = makeTranscriptStatusMap({
  index: capture('TranscriptHost.queueIndex', () =>
    readTranscriptQueueIndex(getDesktopTaskQueueRef())
  ),
  listHeads: storeOperation('TranscriptHost.allHeads', (store) => store.listHeads),
  readView,
  partialByTask: byTask
}).pipe(Effect.map(observeStatuses))

const importPaths = observeAsync(
  'importLocalMediaForTranscription',
  (paths: string[]) =>
    importLocalMediaFiles({
      queue: getDesktopTaskQueueRef(),
      store: host.getTranscriptStore(),
      paths,
      language: host.readUiLanguage(),
      asrTier: host.readActiveAsrTier(),
      provider: settingsManager.get('transcriptionProvider'),
      cloudModelId: settingsManager.get('cloudTranscriptionModelId')
    }),
  observeImport
)

const withContent = withTranscriptContent({
  host: {
    ...live,
    broadcastTranscript,
    getTranscriptPartials,
    getTranscriptStatusMap,
    importCaptionsForFinishedDownload: (id, source) =>
      Effect.suspend(() => importFinished(id, source)),
    importLocalMediaForTranscription: importPaths
  },
  content,
  readView,
  project: (view, record) =>
    (view.task == null ? Effect.succeed(null) : byTask(view.task.id)).pipe(
      Effect.map((partial) => observeDetail(projectTranscriptDetail({ view, record, partial })))
    ),
  projectCues: observeCues,
  scanSidecars,
  originalStoreFailure: originalTranscriptStoreFailure
})

const importLocalMediaForTranscription = makeTranscriptImporter({ importPaths, host: withContent })

const commands = makeTranscriptCommands({
  host: withContent,
  ops: { ...commandPrimitives, awaitCommand: (effect) => effect, adopt: (effect) => effect }
})

const legacyCommandBoundary = <A, E>(action: Effect.Effect<A, E>, adopt: boolean) =>
  Effect.flatMap(Effect.forkChild(action, { startImmediately: true }), (fiber) =>
    Effect.callback<A, E>((resume) => {
      const observe = () => fiber.addObserver((exit) => queueMicrotask(() => resume(exit)))
      if (adopt) {
        queueMicrotask(observe)
      } else {
        observe()
      }
    })
  )

const retained = makeTranscriptCommands({
  host: withContent,
  ops: {
    ...commandPrimitives,
    awaitCommand: (action) => legacyCommandBoundary(action, false),
    adopt: (action) => legacyCommandBoundary(action, true)
  }
})

const runLegacyObserved = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
  new Promise((resolve, reject) => {
    Effect.runFork(
      effect.pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
    ).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        resolve(exit.value)
      } else {
        reject(unwrapOriginal(Cause.squash(exit.cause)))
      }
    })
  })

const runLegacyCommand = (effect: Effect.Effect<Detail, unknown>): Promise<TranscriptSnapshot> =>
  runLegacyObserved(Effect.map(effect, legacySnapshot))

export const retainedTranscriptCommands = {
  selectTranscriptSource: (...args: Parameters<typeof retained.selectTranscriptSource>) =>
    runLegacyCommand(retained.selectTranscriptSource(...args)),
  startTranscriptionForDownload: (
    ...args: Parameters<typeof retained.startTranscriptionForDownload>
  ) => runLegacyCommand(retained.startTranscriptionForDownload(...args)),
  retryTranscription: (...args: Parameters<typeof retained.retryTranscription>) =>
    runLegacyCommand(retained.retryTranscription(...args)),
  cancelTranscription: (...args: Parameters<typeof retained.cancelTranscription>) =>
    runLegacyCommand(retained.cancelTranscription(...args))
}

const runLegacySync = <A>(effect: Effect.Effect<A, unknown>): A => {
  const exit = Effect.runSyncExit(
    effect.pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))
  )
  if (Exit.isFailure(exit)) {
    throw unwrapOriginal(Cause.squash(exit.cause))
  }
  return exit.value
}

const autoEnabled = capture(
  'TranscriptHost.autoTranscriptionEnabled',
  () => settingsManager.get('autoTranscribeAfterDownload') === true
)
const onFinished = makeFinishedCaptionImport({
  importCaptions: (id, source) => legacyCommandBoundary(importFinished(id, source), false),
  overlay: (id) => legacyCommandBoundary(retained.overlayCaptionSpeakersIfNeeded(id), false),
  host: withContent,
  automatic: autoEnabled
})
const originalHostFailure = (operation: string, cause: unknown) =>
  HostFailure.make({ operation, cause, legacyMessage: 'Transcript host operation failed' })
const asHostFailure = ({
  operation,
  original,
  legacyMessage
}: ReturnType<typeof transcriptHostFailure>) =>
  HostFailure.make({ operation, cause: original, legacyMessage })
const toMainFailure =
  (operation: string) =>
  <E>(cause: Cause.Cause<E>) =>
    Effect.fail(transcriptHostFailure({ operation, original: transcriptionCause(cause) }))
const legacyTiming = Layer.succeed(LegacyTiming, {
  turn: () => Effect.callback<void>((resume) => queueMicrotask(() => resume(Effect.void)))
})

const coordinatorHooks = Layer.succeed(CoordinatorHooks, {
  source: (download) => commandPrimitives.sourceFile(download).pipe(Effect.mapError(asHostFailure)),
  enabled: autoEnabled.pipe(Effect.mapError(asHostFailure)),
  modelsReady: capture(
    'TranscriptHost.modelsReady',
    () => host.readTranscriptionModelPrep().ready
  ).pipe(Effect.mapError(asHostFailure)),
  importCaptions: ({ downloadTaskId, sourceFilePath }) =>
    legacyCommandBoundary(onFinished(downloadTaskId, sourceFilePath), false).pipe(
      Effect.mapError(asHostFailure)
    ),
  enqueueInput: (task, source) =>
    capture('TranscriptHost.automaticInput', () => ({
      downloadTaskId: task.id,
      sourceFilePath: source,
      title: task.input.title,
      trigger: 'auto' as const,
      provider: settingsManager.get('transcriptionProvider'),
      cloudModelId: settingsManager.get('cloudTranscriptionModelId'),
      asrTier: host.readActiveAsrTier(),
      language: host.readUiLanguage()
    })).pipe(Effect.mapError(asHostFailure)),
  warn: (message, error) =>
    capture('TranscriptHost.coordinatorWarning', () =>
      scopedLoggers.engine.warn(message, transcriptionCause(Cause.fail(error)))
    ).pipe(Effect.mapError(asHostFailure))
})
const detachedFailures = Layer.succeed(DetachedFailures, {
  listener: (cause) => Effect.die(transcriptionCause(cause)),
  rejection: (cause) =>
    Effect.sync(() => {
      void Promise.reject(transcriptionCause(cause))
    })
})

const coordinatorQueue = (queue: Effect.Success<typeof borrowedQueue>) => {
  const failure = (operation: string) => (error: unknown) =>
    originalHostFailure(operation, legacyError(Cause.fail(error)))
  return Layer.succeed(TranscriptionQueue, {
    get: queue.get,
    list: queue.list,
    add: (request) => queue.add(request).pipe(Effect.mapError(failure('add'))),
    cancel: (id, reason) => queue.cancel(id, reason).pipe(Effect.mapError(failure('cancel'))),
    retryManual: (id) => queue.retryManual(id).pipe(Effect.mapError(failure('retryManual'))),
    subscribe: (sink) =>
      queue
        .subscribe((event) =>
          runLegacySync(
            sink
              .emit(event)
              .pipe(Effect.catchCause(toMainFailure('TranscriptHost.coordinatorEvent')))
          )
        )
        .pipe(Effect.map((remove) => ({ unsubscribe: Effect.sync(remove) })))
  })
}

const createCoordinator = (scope: Scope.Scope) =>
  Effect.gen(function* () {
    const queue = yield* borrowedQueue
    yield* content
    const hostLayers = Layer.mergeAll(
      coordinatorQueue(queue),
      recordStore,
      transcriptFilesSyncLayer
    )
    const coordinatorLive = coordinatorLayer.pipe(
      Layer.provide(enqueueLayer.pipe(Layer.provideMerge(hostLayers))),
      Layer.provide(Layer.mergeAll(coordinatorHooks, detachedFailures, legacyTiming))
    )
    const context = yield* Layer.buildWithScope(coordinatorLive, scope)
    const coordinator = Context.get(context, Coordinator)
    const flush = coordinator.flushPending.pipe(
      Effect.catchCause(toMainFailure('TranscriptHost.flushCoordinator'))
    )
    return {
      start: coordinator.start.pipe(
        Effect.catchCause(toMainFailure('TranscriptHost.startCoordinator'))
      ),
      stop: coordinator.stop,
      flush: Effect.sync(() => {
        void runLegacyObserved(flush)
      })
    }
  })

const borrowedModels = capture('TranscriptHost.models', () => {
  const owner = nativeModelManager(host.getModelManager())
  if (owner === undefined) {
    throw new Error('Desktop model manager has no acquired service')
  }
  return owner
})
const fillSchedule = Layer.succeed(MinimalFillSchedule, {
  schedule: (action, delay) =>
    capture('TranscriptHost.scheduleFill', () => {
      const timer = setTimeout(
        () =>
          runLegacySync(action.pipe(Effect.catchCause(toMainFailure('TranscriptHost.fillTimer')))),
        delay
      )
      return { cancel: Effect.sync(() => clearTimeout(timer)), truthy: Boolean(timer) }
    }).pipe(Effect.mapError(asHostFailure))
})
const startFill =
  (scope: Scope.Scope) => (ready: Effect.Effect<void, ReturnType<typeof transcriptHostFailure>>) =>
    Effect.gen(function* () {
      const models = yield* borrowedModels
      const hooks = Layer.succeed(MinimalFillHooks, {
        ready: capture('TranscriptHost.modelsReadyLog', () =>
          scopedLoggers.engine.info('transcription: minimal model set ready')
        ).pipe(Effect.andThen(ready), Effect.mapError(asHostFailure)),
        failed: (error) =>
          capture('TranscriptHost.fillRetryLog', () =>
            scopedLoggers.engine.warn('transcription: minimal model fill failed, will retry', error)
          ).pipe(Effect.mapError(asHostFailure))
      })
      const nativeModels = Layer.succeed(Models, {
        ...models,
        ensureReady: (options) =>
          models
            .ensureReady(options)
            .pipe(
              Effect.mapError((error) =>
                originalHostFailure('TranscriptHost.ensureModels', modelCause(Cause.fail(error)))
              )
            )
      })
      const context = yield* Layer.buildWithScope(
        fillLayer.pipe(
          Layer.provide(Layer.mergeAll(nativeModels, fillSchedule, hooks, legacyTiming))
        ),
        scope
      )
      const handle = yield* Context.get(context, MinimalModelFill)
        .start()
        .pipe(Effect.catchCause(toMainFailure('TranscriptHost.startFill')))
      yield* Scope.addFinalizer(scope, handle.stop)
    })

const subscribeBroadcasts = (scope: Scope.Scope) =>
  makeTranscriptQueueSubscription({
    subscribe: (listen) =>
      Effect.gen(function* () {
        const queue = yield* borrowedQueue
        const remove = yield* queue.subscribe((event) => runLegacySync(listen(event)))
        yield* Scope.addFinalizer(scope, Effect.sync(remove))
      }),
    get: (id) => Effect.flatMap(borrowedQueue, (queue) => queue.get(id)),
    broadcast: withContent.broadcastTranscriptForDownload
  })

const makeLifecycle = (scope: Scope.Scope) =>
  makeTranscriptLifecycle({
    startHostGpuProbe: live.startHostGpuProbe,
    createCoordinator: createCoordinator(scope),
    subscribeModels: (publish) =>
      Effect.gen(function* () {
        const models = yield* borrowedModels
        const remove = yield* models
          .subscribe({ emit: () => publish.pipe(Effect.mapError(asHostFailure)) })
          .pipe(Effect.catchCause(toMainFailure('TranscriptHost.subscribeModels')))
        yield* Scope.addFinalizer(scope, remove)
        return () => runLegacySync(remove)
      }),
    publishModels: capture('TranscriptHost.publishModels', () => host.broadcastModelPrep()),
    providerIsCloud: Effect.map(commandPrimitives.provider, (provider) => provider === 'cloud'),
    startFill: startFill(scope)
  })

const makeFacade = (
  lifecycle: ReturnType<typeof makeLifecycle>,
  subscribe: ReturnType<typeof subscribeBroadcasts>
): host.RetainedTranscriptHostFacade => ({
  subscribeTranscriptBroadcasts: () => runLegacySync(subscribe),
  importLocalMediaForTranscription: (paths) =>
    runLegacyObserved(importLocalMediaForTranscription(paths).pipe(Effect.map(legacyImport))),
  startAutoTranscription: () => runLegacySync(lifecycle.startAutoTranscription),
  stopAutoTranscription: () => runLegacySync(lifecycle.stopAutoTranscription),
  flushDeferredAutoTranscriptions: () => runLegacySync(lifecycle.flushDeferredAutoTranscriptions),
  startIdleMinimalModelFill: () => runLegacySync(lifecycle.startIdleMinimalModelFill),
  broadcastTranscript: (snapshot) => runLegacySync(broadcastTranscript(observeDetail(snapshot))),
  getTranscriptStatusMap: () => legacyStatusMap(runLegacySync(getTranscriptStatusMap)),
  getTranscriptPartials: (id) => runLegacySync(getTranscriptPartials(id)),
  broadcastTranscriptForDownload: (id) =>
    runLegacySync(withContent.broadcastTranscriptForDownload(id)),
  ...retainedTranscriptCommands,
  overlayCaptionSpeakersIfNeeded: (...args) =>
    runLegacyObserved(retained.overlayCaptionSpeakersIfNeeded(...args)),
  importCaptionsForFinishedDownload: (...args) =>
    runLegacyObserved(legacyCommandBoundary(importFinished(...args), false)),
  upgradeAndRetranscribe: (...args) => runLegacyCommand(retained.upgradeAndRetranscribe(...args)),
  rediarizeTranscription: (...args) => runLegacyCommand(retained.rediarizeTranscription(...args)),
  readTranscriptDetail: (...args) =>
    legacySnapshot(runLegacySync(withContent.readTranscriptDetail(...args))),
  getTranscriptSnapshot: (...args) =>
    legacySnapshot(runLegacySync(withContent.getTranscriptSnapshot(...args))),
  readTranscriptPlaybackCues: (...args) =>
    runLegacySync(withContent.readTranscriptPlaybackCues(...args)),
  readTranscriptSourceCues: (...args) =>
    runLegacySync(withContent.readTranscriptSourceCues(...args)),
  updateTranscriptSegment: (...args) =>
    legacySnapshot(runLegacySync(withContent.updateTranscriptSegment(...args))),
  deleteTranscriptSegments: (...args) =>
    legacySnapshot(runLegacySync(withContent.deleteTranscriptSegments(...args))),
  insertTranscriptSegment: (...args) => {
    const { segmentId, snapshot } = runLegacySync(withContent.insertTranscriptSegment(...args))
    return { segmentId, snapshot: legacySnapshot(snapshot) }
  }
})

export const transcriptHostLayer = Layer.effect(TranscriptHost)(
  Effect.gen(function* () {
    const scope = yield* Effect.scope
    const lifecycle = makeLifecycle(scope)
    const subscribeTranscriptBroadcasts = subscribeBroadcasts(scope)
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        host.installRetainedTranscriptHost(makeFacade(lifecycle, subscribeTranscriptBroadcasts))
      ),
      (uninstall) => Effect.sync(uninstall)
    )
    return {
      ...withContent,
      ...commands,
      ...lifecycle,
      importLocalMediaForTranscription,
      subscribeTranscriptBroadcasts
    }
  })
)
