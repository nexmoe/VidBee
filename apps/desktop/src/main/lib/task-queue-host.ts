import type { OnlyFansDownload } from '@vidbee/downloader-core/onlyfans-profile'
import { browserDownloadKey, instagramDownloadKey } from './legacy/DownloadReconciliation.driver'
import {
  recoverSavedDownload,
  restoreOnlyFansFile,
  savedDownloadIsMissing,
  verifyOnlyFansFiles
} from './legacy/DownloadReconciliation.entry'
import { downloadsActivation } from './legacy/DownloadsActivationRegistry'
import { announceBrowserMaps, announceInstagramMaps } from './legacy/MappingEnds.driver'
import { makeOnlyFansRecovery } from './legacy/OnlyFansRecovery.driver'
import { stopRemoteCaptionLifetime } from './legacy/RemoteCaptionLifetime.entry'
/**
 * Desktop host for @vidbee/task-queue-legacy (NEX-131, A1 artifact).
 *
 * Owns the single TaskQueueAPI instance the renderer (via the
 * `download-facade.ts` event emitter and IPC services) and the loopback
 * automation surface (`local-api.ts` /automation/v1/*) forward into.
 * SQLite-backed by default so crash recovery works per design §11.
 *
 * After the legacy stack removal (NEX-131 wrap-up), this is the only path
 * that owns yt-dlp execution / queue state / history persistence on the
 * desktop. The `historyManager` and `downloadEngine` exports are thin
 * facades over this API.
 */

import { EventEmitter, once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserCaptureExecutor, DrmFallbackExecutor } from '@vidbee/browser-capture-legacy'
import { FanslyProfiles } from '@vidbee/browser-capture-legacy/fansly-profile'
import {
  OnlyFansBrowserExecutor,
  OnlyFansProfiles
} from '@vidbee/browser-capture-legacy/onlyfans-profile'
import { TASK_QUEUE_DDL_V1 } from '@vidbee/db/legacy/task-queue'
import { TRANSCRIPT_DDL_V1 } from '@vidbee/db/legacy/transcripts'
import type { YtDlpTaskOptions } from '@vidbee/downloader-core'
import {
  GalleryDlExecutor,
  HostRoutingExecutor,
  InstagramProfileInspector,
  restoreBrowserCaptureGroupCap,
  restoreInstagramProfileGroupCaps,
  YtDlpExecutor
} from '@vidbee/downloader-core-legacy'
import { restoreSocialMediaGroupCaps } from '@vidbee/downloader-core-legacy/social-media-service'
import {
  type Executor,
  ExecutorRouter,
  MemoryPersistAdapter,
  SqlitePersistAdapter,
  type Task,
  TaskQueueAPI
} from '@vidbee/task-queue-legacy'
import { SourceAdmission } from '@vidbee/task-queue-legacy/source-admission'
import { HostFailure } from '@vidbee/transcription/Transcription.errors'
import type { ExecutorHooks } from '@vidbee/transcription/TranscriptionExecutor.service'
import {
  applyTranscriptionConcurrency,
  mergeLegacyTaskQueueDb,
  nodeBinaryName,
  resolveBundledNodePath,
  TranscriptionExecutor,
  type TranscriptionExecutorOptions
} from '@vidbee/transcription-legacy'
import { acquireBorrowedTranscriptionExecutor } from '@vidbee/transcription-legacy/attachments'
import * as Effect from 'effect/Effect'
import { app, powerSaveBlocker } from 'electron'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { AsrModelExecutor } from './asr-model-executor'
import { resolveBrowserCaptureSidecarScript } from './browser-capture-sidecar-path'
import { resolveBundledResourcesPath } from './bundled-resources-path'
import { runDesktopCloudTranscription } from './cloud-transcription'
import type { MainFailure as TranscriptFailure } from './DesktopTranscript.errors'
import { getDatabaseConnection } from './database'
import { startDownloadPowerSaveGuard } from './download-power-save'
import { applyExtensionCookieSettings } from './extension-cookies'
import { ffmpegManager } from './ffmpeg-manager'
import { galleryDlManager } from './gallery-dl-manager'
import { DesktopAsrModelExecutor } from './legacy/AsrModelExecutor.entry'
import { acquiredDesktopCloud } from './legacy/DesktopCloudTranscription.entry'
import { noteDispatch } from './legacy/DispatchFolders.driver'
import { prepareVideoPublication } from './legacy/PartyCollection.driver'
import { routePartyTask } from './legacy/PartyDestinations.driver'
import { partyRouteHost } from './legacy/PartyRoutes.driver'
import { MediaTransformExecutor } from './media-transform-executor'
import { announceAccountPicture } from './parties/AccountPictures'
import {
  detachGalleryReports,
  observeGalleryDispatches,
  offerGalleryMembers
} from './parties/GalleryReports'
import { validateGalleryPaths } from './parties/PartyFilesNode'
import { setDesktopTaskQueueRef } from './queue-ref'
import { resumeOptions } from './retry-options'
import { SubtitleDownloadExecutor } from './subtitle-download-executor'
import {
  broadcastTranscriptForDownload,
  broadcastTranscriptPartials,
  getModelManager,
  getTranscriptStore,
  resolveTranscriptionBackend,
  resolveTranscriptionGpuKinds,
  resolveTranscriptionWorkerScript,
  stopAutoTranscription
} from './transcript-host'
import { ytdlpManager } from './ytdlp-manager'

const LEGACY_TASK_QUEUE_DB_NAME = 'task-queue.db'

const routeToFolder = (context: Parameters<Executor['run']>[0]) =>
  routePartyTask(app.getPath('userData'), context, partyRouteHost(resolveDesktopDownloadDir))

/** The input that a dispatch of this task uses. Its folder can differ from the saved one. */
export const dispatchInput = (task: Pick<Task, 'id' | 'input'>): Task['input'] =>
  routeToFolder({ taskId: task.id, attemptId: '', attemptNumber: 0, input: task.input }).input

const observeDesktopGallery = (executor: Executor): Executor => {
  const observed = observeGallery(executor)
  return {
    run: (context, events) => observed.run(noteDispatch(context, routeToFolder(context)), events)
  }
}

const observeGallery = observeGalleryDispatches({
  queue: () => getDesktopTaskQueue(),
  expire: (expire) => {
    const timer = setTimeout(expire, 30_000)
    timer.unref()
    return () => clearTimeout(timer)
  },
  validate: (paths, done) => {
    setImmediate(() => void validateGalleryPaths(paths).then(done, () => done([])))
  }
})

export const resolveDesktopDownloadDir = (): string => {
  if (downloadsActivation) {
    return downloadsActivation.queue.resolveDesktopDownloadDir()
  }
  const fromSettings = settingsManager.get('downloadPath') as string | undefined
  if (fromSettings && typeof fromSettings === 'string' && fromSettings.trim().length > 0) {
    return fromSettings
  }
  return path.join(app.getPath('downloads'), 'VidBee')
}

const resolveLegacyTaskQueueDbPath = (): string => {
  const userData = app.getPath('userData')
  return path.join(userData, '.vidbee', LEGACY_TASK_QUEUE_DB_NAME)
}

const resolveYtDlpPath = (): string => ytdlpManager.getPath()

export const sourceAdmission = new SourceAdmission()

const resolveFfmpegLocation = (): string | undefined => {
  try {
    const binaryPath = ffmpegManager.getPath()
    if (!binaryPath) {
      return undefined
    }
    return fs.statSync(binaryPath).isDirectory() ? binaryPath : path.dirname(binaryPath)
  } catch {
    return undefined
  }
}

let taskQueueInstance: TaskQueueAPI | null = null
let started = false
let starting: Promise<void> | undefined
let selectedStart: Promise<void> | undefined
let enteringSelectedStart = false
let stopping: Promise<void> | undefined
let queueQuitting = false
const queueLifecycle = new EventEmitter()
let dbPath: string | null = null
let persistent = false
let stopPowerSaveGuard: (() => void) | null = null

const buildDownloadExecutor = (): OnlyFansBrowserExecutor => {
  const ytDlp = new YtDlpExecutor({
    resolveYtDlpPath,
    resolveFfmpegLocation,
    offerMembers: offerGalleryMembers,
    preparePublication: (member, url, started, signal) =>
      prepareVideoPublication(member, url, started, signal, {
        program:
          process.env.VIDBEE_COLLECTION_PYTHON?.trim() ||
          (process.platform === 'win32' ? 'python' : 'python3'),
        controller: path.join(
          resolveBundledResourcesPath(['party-collection']),
          'party-collection',
          'collect.py'
        )
      }),
    defaultDownloadDir: resolveDesktopDownloadDir(),
    extraArgs: () => ytdlpManager.getJsRuntimeArgs?.() ?? [],
    prepareSettings: (input) =>
      applyExtensionCookieSettings(
        input.url,
        (input.options as YtDlpTaskOptions | undefined)?.settings
      )
  })
  const galleryDl = new GalleryDlExecutor({
    resolveBinaryPath: () => galleryDlManager.getPath(),
    resolveExtraArgs: (settings, url) => galleryDlManager.getRuntimeArgs(settings, url),
    resolveFfmpegLocation,
    defaultDownloadDir: resolveDesktopDownloadDir(),
    offerMembers: offerGalleryMembers
  })
  const capture = new BrowserCaptureExecutor({
    resolveSidecarScript: () =>
      resolveBrowserCaptureSidecarScript(path.dirname(fileURLToPath(import.meta.url))),
    resolveFfmpegPath: () => ffmpegManager.getPath(),
    defaultDownloadDir: resolveDesktopDownloadDir()
  })
  return new OnlyFansBrowserExecutor(
    getDesktopOnlyFansProfiles(),
    new OnlyFansBrowserExecutor(
      getDesktopFanslyProfiles(),
      new HostRoutingExecutor(new DrmFallbackExecutor(ytDlp, capture), galleryDl),
      resolveDesktopDownloadDir
    ),
    resolveDesktopDownloadDir
  )
}

let fanslyProfiles: FanslyProfiles | null = null
const browserRecovery = {
  missing: (url: string, mediaId: string) =>
    savedDownloadIsMissing(browserDownloadKey(url, mediaId)),
  restore: recoverSavedDownload
}

export const getDesktopFanslyProfiles = (): FanslyProfiles => {
  fanslyProfiles ??= announceBrowserMaps(
    new FanslyProfiles(
      path.join(app.getPath('userData'), 'fansly-profiles'),
      resolveDesktopDownloadDir,
      browserRecovery
    )
  )
  return fanslyProfiles
}

let onlyFansProfiles: OnlyFansProfiles | null = null
let recovery: ReturnType<typeof makeOnlyFansRecovery> | undefined

/** The single-source checker and Map all share the admissions of explicit selections. */
export const getDesktopOnlyFansRecovery = () => {
  recovery ??= makeOnlyFansRecovery({
    closing: () => queueQuitting,
    items: (url) => getDesktopOnlyFansProfiles().historicalProfile(url).items,
    mapping: () => getDesktopOnlyFansProfiles().isMapping(),
    directory: resolveDesktopDownloadDir,
    verify: verifyOnlyFansFiles,
    restore: restoreOnlyFansFile,
    enqueue: (input) => getDesktopOnlyFansProfiles().enqueueVerified(getDesktopTaskQueue(), input)
  })
  return recovery
}

export const getDesktopOnlyFansProfiles = (): OnlyFansProfiles => {
  onlyFansProfiles ??= announceBrowserMaps(
    new OnlyFansProfiles(
      path.join(app.getPath('userData'), 'onlyfans-profiles'),
      resolveDesktopDownloadDir,
      undefined,
      {
        ...browserRecovery,
        enqueueNew: (input: OnlyFansDownload) => getDesktopOnlyFansRecovery().automatic(input)
      }
    )
  )
  return onlyFansProfiles
}

let instagramProfileInspector: InstagramProfileInspector | null = null

export const stopDesktopInstagramProfileMappings = async (): Promise<void> => {
  await instagramProfileInspector?.stop()
  await onlyFansProfiles?.stop()
  await fanslyProfiles?.stop()
}

export const getDesktopInstagramProfileInspector = (): InstagramProfileInspector => {
  if (!instagramProfileInspector) {
    instagramProfileInspector = new InstagramProfileInspector({
      missingDownload: (url, category, count) =>
        savedDownloadIsMissing(instagramDownloadKey(url, category, count)),
      completedDownloads: () => {
        const completed: { url: string; category: string; assetCount: number }[] = []
        let cursor: string | null = null
        do {
          const page = getDesktopTaskQueue().list({ limit: 200, cursor })
          for (const task of page.tasks) {
            const options = task.input.options
            if (
              task.status === 'completed' &&
              typeof options?.batchCategory === 'string' &&
              typeof options?.expectedAssetCount === 'number'
            ) {
              completed.push({
                url: task.input.url,
                category: options.batchCategory,
                assetCount: options.expectedAssetCount
              })
            }
          }
          cursor = page.nextCursor
        } while (cursor)
        return completed
      },
      profilePicture: announceAccountPicture,
      admission: sourceAdmission,
      storageDir: path.join(app.getPath('userData'), 'instagram-profiles'),
      resolveBinaryPath: () => galleryDlManager.getPath(),
      resolveExtraArgs: (settings) => galleryDlManager.getRuntimeArgs(settings)
    })
    announceInstagramMaps(instagramProfileInspector)
  }
  return instagramProfileInspector
}

const buildPersistAdapter = (
  preferPersistent: boolean
): {
  adapter: MemoryPersistAdapter | SqlitePersistAdapter
  persistent: boolean
  dbPath: string | null
} => {
  if (!preferPersistent) {
    return { adapter: new MemoryPersistAdapter(), persistent: false, dbPath: null }
  }
  try {
    const { sqlite, path: unifiedPath } = getDatabaseConnection()
    sqlite.exec(TASK_QUEUE_DDL_V1)
    sqlite.exec(TRANSCRIPT_DDL_V1)
    const Database = require('better-sqlite3') as typeof import('better-sqlite3')
    const merged = mergeLegacyTaskQueueDb({
      target: sqlite,
      legacyPath: resolveLegacyTaskQueueDbPath(),
      openLegacy: (legacyPath) => new Database(legacyPath, { timeout: 5000, fileMustExist: true })
    })
    if (merged.merged) {
      scopedLoggers.engine.info(
        `task-queue-host: merged ${merged.tasksCopied} tasks from task-queue.db into vidbee.db`
      )
    }
    return {
      adapter: new SqlitePersistAdapter({
        db: sqlite as unknown as ConstructorParameters<typeof SqlitePersistAdapter>[0]['db'],
        ownsConnection: false
      }),
      persistent: true,
      dbPath: unifiedPath
    }
  } catch (err) {
    scopedLoggers.engine.warn(
      'task-queue-host: SQLite adapter unavailable, falling back to memory:',
      err
    )
    return { adapter: new MemoryPersistAdapter(), persistent: false, dbPath: null }
  }
}

const transcriptionExecutorOptions = () => {
  const nodeName = nodeBinaryName()
  const resourcesDir = resolveBundledResourcesPath([`node/${nodeName}`])
  return {
    store: getTranscriptStore(),
    workerScript: resolveTranscriptionWorkerScript(),
    modelsDir: getModelManager().modelsDir,
    resolveFfmpegPath: () => ffmpegManager.getPath(),
    backend: resolveTranscriptionBackend(),
    execPath: process.execPath,
    bundledNodePath: resolveBundledNodePath([resourcesDir]),
    workDir: path.join(app.getPath('userData'), 'transcript-work'),
    resolveGpuKinds: resolveTranscriptionGpuKinds,
    runCloud: runDesktopCloudTranscription,
    onPartial: ({ downloadTaskId, segments }) => {
      broadcastTranscriptPartials(downloadTaskId, segments)
    },
    onStage: ({ downloadTaskId }) => {
      // Stage changes only need the stored heads; sidecar scans belong to detail reads.
      broadcastTranscriptForDownload(downloadTaskId)
    }
  } satisfies TranscriptionExecutorOptions
}

const buildTranscriptionExecutor = (): TranscriptionExecutor =>
  new TranscriptionExecutor(transcriptionExecutorOptions())

const cloudFailure = ({ original, operation, legacyMessage }: TranscriptFailure) =>
  HostFailure.make({ cause: original, operation, legacyMessage })
const runCloudObserved: NonNullable<ExecutorHooks['Service']['cloudObserved']> = (input, sink) =>
  acquiredDesktopCloud.pipe(
    Effect.flatMap((service) => service.runDesktopCloudTranscription(input, sink)),
    Effect.mapError(cloudFailure),
    Effect.map(({ result, durationMs, cleanup }) => ({
      result,
      durationMs,
      cleanup: cleanup?.pipe(Effect.mapError(cloudFailure))
    }))
  )

let transcriptionExecutorOwner: ReturnType<typeof acquireBorrowedTranscriptionExecutor> | undefined

const getDesktopTranscriptionExecutorOwner = () => {
  transcriptionExecutorOwner ??= acquireBorrowedTranscriptionExecutor(
    transcriptionExecutorOptions(),
    runCloudObserved
  )
  return transcriptionExecutorOwner
}

const attachedTranscriptionExecutor: Executor = {
  run: (context, events) => {
    if (queueQuitting && transcriptionExecutorOwner === undefined) {
      throw new Error('Desktop task queue is shutting down')
    }
    return getDesktopTranscriptionExecutorOwner().executor.run(context, events)
  }
}

const acquireDesktopTranscriptionExecutor = () => {
  getDesktopTranscriptionExecutorOwner()
  return attachedTranscriptionExecutor
}

const disposeDesktopTranscriptionExecutor = (): void | Promise<void> => {
  const owner = transcriptionExecutorOwner
  if (owner === undefined) {
    return
  }
  const clear = () => {
    transcriptionExecutorOwner = undefined
  }
  try {
    const close = owner.dispose()
    if (close !== undefined) {
      return close.finally(clear)
    }
    clear()
  } catch (error) {
    clear()
    throw error
  }
}

export const getDesktopTaskQueue = (): TaskQueueAPI => {
  if (downloadsActivation) {
    return downloadsActivation.queue.getDesktopTaskQueue()
  }
  if (taskQueueInstance) {
    return taskQueueInstance
  }
  const { adapter, persistent: isPersistent, dbPath: unifiedPath } = buildPersistAdapter(true)
  dbPath = unifiedPath
  persistent = isPersistent
  const executor = observeDesktopGallery(
    new ExecutorRouter({
      defaultExecutor: buildDownloadExecutor(),
      byKind: {
        transcription: buildTranscriptionExecutor(),
        conversion: new MediaTransformExecutor(),
        subtitles: new SubtitleDownloadExecutor(),
        'model-download': new AsrModelExecutor()
      }
    })
  )
  const maxConcurrent = settingsManager.get('maxConcurrentDownloads')
  taskQueueInstance = new TaskQueueAPI({
    admission: sourceAdmission,
    persist: adapter,
    executor,
    maxConcurrency: typeof maxConcurrent === 'number' && maxConcurrent > 0 ? maxConcurrent : 4,
    resumeOptions
  })
  applyDesktopQueueConcurrency()
  setDesktopTaskQueueRef(taskQueueInstance)
  return taskQueueInstance
}

/**
 * Push the current download and transcription concurrency settings into the scheduler.
 */
export const applyDesktopQueueConcurrency = (): void => {
  if (downloadsActivation) {
    downloadsActivation.queue.applyDesktopQueueConcurrency()
    return
  }
  void getDesktopTaskQueue().setMaxPerGroup('conversion', 1)
  void getDesktopTaskQueue().setMaxPerGroup('model-download', 1)
  applyTranscriptionConcurrency({
    queue: getDesktopTaskQueue(),
    maxConcurrentDownloads: settingsManager.get('maxConcurrentDownloads'),
    maxConcurrentTranscriptions: settingsManager.get('maxConcurrentTranscriptions')
  })
}

/** Await the normal application startup without dispatching work before kernel preparation. */
export async function waitForDesktopTaskQueueReady(signal: AbortSignal): Promise<void> {
  if (downloadsActivation) {
    signal.throwIfAborted() // Preserve pre-abort before selected readiness.
    if (!downloadsActivation.queue.retained.started()) {
      await downloadsActivation.queue.retained.ready(signal)
    }
    return
  }
  signal.throwIfAborted()
  if (!started) {
    await once(queueLifecycle, 'ready', { signal })
  }
}

/** Share initialization so concurrent callers cannot observe a partially recovered task index. */
export const startDesktopTaskQueue = (): Promise<void> => {
  if (queueQuitting) {
    return Promise.reject(new Error('Desktop task queue is shutting down'))
  }
  if (stopping !== undefined) {
    return stopping.then(startDesktopTaskQueue)
  }
  if (downloadsActivation) {
    const wasEntering = enteringSelectedStart
    enteringSelectedStart = true
    try {
      const pending = downloadsActivation.queue.startDesktopTaskQueue()
      if (pending !== selectedStart) {
        selectedStart = pending
        const clear = () => {
          if (selectedStart === pending) {
            selectedStart = undefined
          }
        }
        void pending.then(clear, clear)
      }
      return pending
    } finally {
      enteringSelectedStart = wasEntering
    }
  }
  if (started) {
    return Promise.resolve()
  }
  starting ??= initializeDesktopTaskQueue().finally(() => {
    starting = undefined
  })
  return starting
}

/** Recover persisted tasks after the application's existing kernel preparation has finished. */
async function initializeDesktopTaskQueue(): Promise<void> {
  const queue = getDesktopTaskQueue()
  await queue.start()
  await restoreInstagramProfileGroupCaps(queue)
  await restoreSocialMediaGroupCaps(queue)
  await restoreBrowserCaptureGroupCap(queue)
  await queue.setMaxPerGroup('onlyfans-browser', 1)
  await queue.setMaxPerGroup('fansly-browser', 1)
  try {
    const { sqlite, path: persistPath } = getDatabaseConnection()
    const taskCount = Number(
      (
        sqlite.prepare('SELECT COUNT(*) AS n FROM tasks').get() as
          | { n: number | bigint }
          | undefined
      )?.n ?? 0
    )
    scopedLoggers.engine.info(
      `task-queue-host: started with ${taskCount} persisted tasks at ${persistPath}`
    )
  } catch {
    scopedLoggers.engine.info('task-queue-host: started and recovered in-flight tasks')
  }
  stopPowerSaveGuard = startDownloadPowerSaveGuard(queue, powerSaveBlocker)
  started = true
  queueLifecycle.emit('ready')
}

export const stopDesktopTaskQueue = async (): Promise<void> => {
  detachGalleryReports()
  if (downloadsActivation) {
    if (stopping !== undefined) {
      return stopping
    }
    const queue = downloadsActivation.queue
    const settled = Promise.withResolvers<void>()
    stopping = settled.promise
    // Keep the lead call in this async frame to retain its historical settlement turn.
    // The separate receipt is only consumed by followers.
    void settled.promise.catch(() => undefined)
    try {
      // Acquisition can publish the executor before queue recovery has finished.
      // A failed start still owns any resources it managed to acquire.
      if (enteringSelectedStart) {
        await Promise.resolve()
      }
      if (selectedStart !== undefined) {
        await selectedStart.catch(() => undefined)
      }
      let stopped = false
      try {
        if (queueQuitting) {
          try {
            await queue.retained.stopAfterStart()
          } finally {
            stopped = true
          }
        } else if (queue.retained.prepareStop()) {
          await queue.retained.stopPrepared()
          stopped = true
        }
      } finally {
        if (stopped || queueQuitting || !queue.retained.started()) {
          try {
            const close = disposeDesktopTranscriptionExecutor()
            if (close !== undefined) {
              await close
            }
          } finally {
            if (stopped) {
              queue.retained.finishStop()
            }
          }
        }
      }
      settled.resolve()
    } catch (error) {
      settled.reject(error)
      throw error
    } finally {
      detachGalleryReports()
      stopping = undefined
    }
    return
  }
  if (!started) {
    return
  }
  stopPowerSaveGuard?.()
  stopPowerSaveGuard = null
  stopAutoTranscription()
  await taskQueueInstance?.stop()
  detachGalleryReports()
  started = false
}

/** Finish the acquired worker scope before the normal and updater quit paths release foundation. */
export const stopAcquiredDesktopTranscription = (): Promise<void> | undefined => {
  queueQuitting = true
  const nativeStarted = downloadsActivation?.queue.retained.sealStart() ?? false
  const captions = stopRemoteCaptionLifetime()
  const hasRetainedWork =
    enteringSelectedStart ||
    stopping !== undefined ||
    transcriptionExecutorOwner !== undefined ||
    selectedStart !== undefined
  const queue = nativeStarted || hasRetainedWork ? stopDesktopTaskQueue() : undefined
  if (captions === undefined) {
    return queue
  }
  if (queue === undefined) {
    return captions
  }
  return Promise.allSettled([queue, captions]).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason
      }
    }
  })
}

export const isDesktopTaskQueuePersistent = (): boolean =>
  downloadsActivation ? downloadsActivation.queue.isDesktopTaskQueuePersistent() : persistent
export const getDesktopTaskQueueDbPath = (): string | null =>
  downloadsActivation ? downloadsActivation.queue.getDesktopTaskQueueDbPath() : dbPath

/** Lend existing raw suppliers without constructing a second legacy queue/router. */
export const desktopQueueActivationSuppliers = () => ({
  oldQueueAcquired: () => taskQueueInstance !== null,
  objects: {
    settings: settingsManager,
    paths: app,
    database: getDatabaseConnection,
    merge: (sqlite: import('better-sqlite3').Database) => {
      const LegacyDatabase: typeof import('better-sqlite3') = require('better-sqlite3')
      return mergeLegacyTaskQueueDb({
        target: sqlite, // Borrow the original shipping supplier.
        legacyPath: resolveLegacyTaskQueueDbPath(), // Borrow the original shipping supplier.
        openLegacy: (file) => new LegacyDatabase(file, { timeout: 5000, fileMustExist: true })
      })
    },
    logger: scopedLoggers.engine,
    stopAutoTranscription,
    blocker: powerSaveBlocker,
    resumeOptions
  },
  admission: sourceAdmission /* lend the original admission */,
  onlyFans: getDesktopOnlyFansProfiles,
  fansly: getDesktopFanslyProfiles,
  instagram: getDesktopInstagramProfileInspector,
  instagramService: (raw: InstagramProfileInspector) => raw.nativeService(),
  executor: () =>
    observeDesktopGallery(
      new ExecutorRouter({
        defaultExecutor: buildDownloadExecutor() /* same executor suppliers */,
        byKind: {
          transcription: acquireDesktopTranscriptionExecutor(),
          conversion: new MediaTransformExecutor(), // Borrow the original shipping supplier.
          subtitles: new SubtitleDownloadExecutor(), // Borrow the original shipping supplier.
          'model-download': new DesktopAsrModelExecutor()
        }
      })
    ),
  publish: setDesktopTaskQueueRef
})
