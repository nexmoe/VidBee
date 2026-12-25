import { layerFromShared } from '@vidbee/task-queue/SourceAdmission.layer'
import type { AdmissionState } from '@vidbee/task-queue/SourceAdmission.service'
import { TaskExecutor } from '@vidbee/task-queue/TaskExecutor.service'
import { layerMemory } from '@vidbee/task-queue/TaskPersistence.layer'
import { HostFailure } from '@vidbee/task-queue/TaskQueue.errors'
import type BetterSqlite3 from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { layerUntraced as powerLayer } from '../lib/DesktopPowerSave.layer.js'
import { liveCaps } from '../lib/DesktopQueueHost.layer.js'
import type { LegacyMergeResult } from '../lib/DesktopQueueHost.model.js'
import {
  DesktopQueueBlocker,
  DesktopQueueDatabase,
  DesktopQueueLifecycle,
  DesktopQueueLog,
  DesktopQueueMemory,
  DesktopQueueObservation,
  DesktopQueuePaths,
  DesktopQueuePolicy,
  DesktopQueueProfiles,
  DesktopQueueRouter,
  DesktopQueueSettings
} from '../lib/DesktopQueueHost.model.js'
import { MainFailure } from '../lib/MainFailure.errors.js'
import { legacyPersistence, persistenceForHandle, queueProcessPorts } from './queue-host.js'

const sync = <A>(operation: string, action: () => A) =>
  Effect.try({
    try: action,
    catch: (original) =>
      MainFailure.make({
        operation,
        original,
        legacyMessage: 'queue host operation failed'
      })
  })

/** Existing object references captured by the inert composition entry. No desktop module is imported here. */
export interface QueueHostObjects {
  readonly settings: { get(key: string): unknown }
  readonly paths: { getPath(key: 'downloads' | 'userData'): string }
  readonly database: () => { readonly sqlite: BetterSqlite3.Database; readonly path: string }
  readonly merge: (sqlite: BetterSqlite3.Database) => LegacyMergeResult
  readonly logger: { info(message: string): void; warn(message: string, original?: unknown): void }
  readonly stopAutoTranscription: () => void
  readonly profiles: typeof DesktopQueueProfiles.Service
  readonly blocker: {
    isStarted(id: number): boolean
    start(type: 'prevent-app-suspension'): number
    stop(id: number): boolean
  }
  readonly admission: AdmissionState
  readonly filePresent?: (path: string) => boolean
  readonly resumeOptions?: (typeof DesktopQueuePolicy.Service)['resumeOptions']
}

/** Wiring only. Calls retain their original objects as receiver and read current settings at use time. */
export const queueHostPorts = (objects: QueueHostObjects) =>
  Layer.mergeAll(
    Layer.succeed(DesktopQueueSettings, {
      get: (key) => sync('settings.get', () => objects.settings.get(key))
    }),
    Layer.succeed(DesktopQueuePaths, {
      downloads: sync('paths.downloads', () => objects.paths.getPath('downloads')),
      userData: sync('paths.userData', () => objects.paths.getPath('userData'))
    }),
    Layer.succeed(DesktopQueueDatabase, {
      open: sync('database.open', () => {
        const connection = objects.database()
        return {
          path: connection.path,
          exec: (sql: string) =>
            sync('database.exec', () => {
              connection.sqlite.exec(sql)
            }),
          merge: sync('database.merge', () => objects.merge(connection.sqlite)),
          borrow: sync('database.borrow', () => {
            try {
              connection.sqlite.pragma('journal_mode = WAL')
              connection.sqlite.pragma('synchronous = NORMAL')
              connection.sqlite.pragma('foreign_keys = ON')
            } catch {}
            return legacyPersistence(persistenceForHandle(connection.sqlite))
          })
        }
      }),
      countTasks: sync('database.countTasks', () => {
        const connection = objects.database()
        const row: unknown = connection.sqlite.prepare('SELECT COUNT(*) AS n FROM tasks').get()
        const n = typeof row === 'object' && row !== null && 'n' in row ? row.n : 0
        return { count: Number(n ?? 0), path: connection.path }
      })
    }),
    Layer.succeed(DesktopQueueLog, {
      info: (message) => sync('logger.info', () => objects.logger.info(message)),
      warn: (message, original) => sync('logger.warn', () => objects.logger.warn(message, original))
    }),
    Layer.succeed(DesktopQueueLifecycle, {
      stopAutoTranscription: sync('transcription.stop', () => objects.stopAutoTranscription())
    }),
    Layer.succeed(DesktopQueueProfiles, objects.profiles),
    Layer.succeed(DesktopQueueBlocker, {
      isStarted: (id) => sync('blocker.isStarted', () => objects.blocker.isStarted(id)),
      start: (type) => sync('blocker.start', () => objects.blocker.start(type)),
      stop: (id) => sync('blocker.stop', () => objects.blocker.stop(id))
    }),
    Layer.succeed(DesktopQueuePolicy, {
      idleQueueKickMs: 15_000,
      resumeOptions: objects.resumeOptions
    }),
    Layer.succeed(DesktopQueueMemory, { persistence: legacyPersistence(layerMemory) }),
    Layer.succeed(DesktopQueueObservation, { event: () => Effect.void }),
    layerFromShared(objects.admission),
    queueProcessPorts(objects.filePresent),
    liveCaps,
    powerLayer
  )

/** The existing router is built once at the graph's acquisition point; executor events enter its warmed owner. */
export const queueExecutorRouter = (
  acquire: () => import('@vidbee/task-queue-legacy').Executor,
  execute: <A, E>(effect: Effect.Effect<A, E>) => A
) => {
  const adapt = (executor: import('@vidbee/task-queue-legacy').Executor) =>
    TaskExecutor.of({
      run: (context, sink) =>
        Effect.try({
          try: () => {
            const run = executor.run(context, {
              onSpawn: (event) => execute(sink.emit({ ...event, type: 'spawn' })),
              onProgress: (event) => execute(sink.emit({ ...event, type: 'progress' })),
              onProcessing: (event) => execute(sink.emit({ ...event, type: 'processing' })),
              onStd: (event) => execute(sink.emit({ ...event, type: 'std' })),
              onFinish: (event) => execute(sink.emit({ ...event, type: 'finish' }))
            })
            return {
              cancel: (timeout) =>
                Effect.tryPromise({
                  try: () => run.cancel(timeout),
                  catch: (original) =>
                    HostFailure.make({ original, legacyMessage: 'queue host operation failed' })
                }),
              pause: Effect.tryPromise({
                try: () => run.pause(),
                catch: (original) =>
                  HostFailure.make({ original, legacyMessage: 'queue host operation failed' })
              })
            }
          },
          catch: (original) =>
            HostFailure.make({ original, legacyMessage: 'queue host operation failed' })
        })
    })
  return Layer.mergeAll(
    Layer.succeed(DesktopQueueRouter, {
      acquire: sync('executor.acquire', () => adapt(acquire()))
    }),
    Layer.succeed(
      TaskExecutor,
      adapt({
        run: () => {
          throw new Error('Executor router was not acquired')
        }
      })
    )
  )
}
