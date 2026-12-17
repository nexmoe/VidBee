import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  enqueueInstagramProfileDownload,
  expandTikTokShortLink
} from '@vidbee/downloader-core-legacy'
import { FanslyCommandSchema } from '@vidbee/downloader-core-legacy/fansly-profile'
import { cancelMappingJob, listMappingJobs } from '@vidbee/downloader-core-legacy/mapping-jobs'
import { SocialMediaOptionsSchema } from '@vidbee/downloader-core-legacy/social-media'
import {
  downloadSocialMedia,
  previewSocialMedia
} from '@vidbee/downloader-core-legacy/social-media-service'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { hasDisplayMetadata } from '../../../compatibility/shared/utils/pending-download'
import { DownloadItem } from '../../../shared/Downloads.model.js'
import { buildVideoInfoDownloadMetadata } from '../../../shared/utils/video-info-metadata'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { toSharedSettings } from '../command-utils'
import { hydrateMetadata } from '../DesktopMetadata.layer.js'
import { buildDownloadTaskInput } from '../DownloadsControl.driver.js'
import { DownloadsFacadeHost } from '../DownloadsFacadeHost.service.js'
import { galleryDlManager } from '../gallery-dl-manager'
import { tryHost } from '../MediaFiles.driver.js'
import { projectTaskForRenderer } from '../projection'
import { getSocialProfileManager } from '../social-profile-manager'
import { socialSessionManager } from '../social-session-manager'
import {
  applyDesktopQueueConcurrency,
  getDesktopFanslyProfiles,
  getDesktopInstagramProfileInspector,
  getDesktopOnlyFansProfiles,
  getDesktopTaskQueue,
  resolveDesktopDownloadDir,
  sourceAdmission,
  startDesktopTaskQueue
} from '../task-queue-host'
import { fetchVideoInfo } from '../yt-dlp-info'
import { recoverSavedDownload } from './DownloadReconciliation.entry'
import { continueStart, runHydration } from './DownloadsCleanup.entry'
import { downloadEngine } from './download-facade.js'

type FacadeHost = Parameters<typeof DownloadsFacadeHost.of>[0]

const nativeContinuationHost = (
  id: string,
  pending: { cancelled: boolean; identity: string | null }
) => ({
  ...downloadEngine.nativeContinuationHost(id, pending),
  hydrate: (options: Parameters<typeof buildDownloadTaskInput>[1]) =>
    runHydration(
      hydrateMetadata(options, {
        signal: undefined,
        complete: () => hasDisplayMetadata(options),
        fetch: () =>
          tryHost('DesktopMetadata.hydrateDownloadMetadata', () =>
            fetchVideoInfo(options.url, undefined)
          ),
        metadata: buildVideoInfoDownloadMetadata,
        warn: (original) =>
          scopedLoggers.download.warn('Failed to hydrate download metadata', original),
        afterFetch: Effect.void
      })
    )
})

const interactiveStartHost = () => ({
  ...downloadEngine.interactiveStartHost((id, options, pending) => {
    void continueStart(id, options, nativeContinuationHost(id, pending))
  }),
  build: (id: string, options: Parameters<typeof buildDownloadTaskInput>[1]) =>
    buildDownloadTaskInput(
      id,
      options,
      nativeContinuationHost(id, { cancelled: false, identity: null })
    )
})

/**
 * Supplies the live download facade as the strict host port.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { facadeHostLayer } from "./DownloadsFacade.entry.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(facadeHostLayer) === true;
 * ```
 *
 * @category entrypoints
 * @since 0.0.0
 */
export const facadeHostLayer = Layer.succeed(
  DownloadsFacadeHost,
  DownloadsFacadeHost.of({
    restoreActiveDownloads: () => {
      downloadEngine.restoreActiveDownloads()
    },
    applyConcurrency: applyDesktopQueueConcurrency,
    queueStats: () => getDesktopTaskQueue().stats(),
    queueList: (options) => getDesktopTaskQueue().list(options),
    projectActive: (task) => {
      const item = projectTaskForRenderer(task)
      if (S.is(DownloadItem)(item)) {
        return item
      }
      return S.decodeUnknownSync(DownloadItem)(item)
    },
    debug: (message, details) => scopedLoggers.download.debug(message, details),
    on: (event, listener) => {
      downloadEngine.on(event, listener)
    },
    off: (event, listener) => {
      downloadEngine.off(event, listener)
    },
    openSocialProfileLogin: (url) => socialSessionManager.open(url),
    getSocialProfile: (url) => getSocialProfileManager().get(url),
    listSocialProfiles: () => getSocialProfileManager().list(),
    acquireSocialMapper: () => {
      const manager = getSocialProfileManager()
      return manager.map.bind(manager)
    },
    stopSocialProfile: (url) => getSocialProfileManager().stop(url),
    inspectSocialMedia: (url) =>
      previewSocialMedia(
        url,
        {
          admission: sourceAdmission,
          resolveBinaryPath: () => galleryDlManager.getPath(),
          resolveExtraArgs: (settings, sourceUrl) =>
            galleryDlManager.getRuntimeArgs(settings, sourceUrl)
        },
        toSharedSettings(settingsManager.getAll())
      ),
    acquireSocialEnqueue: () => {
      const queue = getDesktopTaskQueue()
      return (request, batch) =>
        downloadSocialMedia(
          queue,
          {
            ...request
          },
          batch
        )
    },
    resolveUrl: expandTikTokShortLink,
    acquireFanslyCommand: () => {
      const provider = getDesktopFanslyProfiles()
      return provider.command.bind(provider)
    },
    parseFanslyCommand: (input) => FanslyCommandSchema.parse(input),
    listFanslyProfiles: () => getDesktopFanslyProfiles().list(),
    enqueueFanslyProfile: (input) =>
      getDesktopFanslyProfiles().enqueue(getDesktopTaskQueue(), input),
    acquireOnlyFansCommand: () => {
      const provider = getDesktopOnlyFansProfiles()
      return provider.command.bind(provider)
    },
    listOnlyFansProfiles: () => getDesktopOnlyFansProfiles().list(),
    enqueueOnlyFansProfile: (input) =>
      getDesktopOnlyFansProfiles().enqueue(getDesktopTaskQueue(), input),
    listInstagramProfiles: () => getDesktopInstagramProfileInspector().list(),
    cancelInstagramProfileMapping: (url) => getDesktopInstagramProfileInspector().cancel(url),
    listMappingJobs: () =>
      listMappingJobs({
        instagram: getDesktopInstagramProfileInspector(),
        social: getSocialProfileManager()
      }),
    cancelMappingJob: (id) =>
      cancelMappingJob(
        { instagram: getDesktopInstagramProfileInspector(), social: getSocialProfileManager() },
        id
      ),
    acquireInstagramInspect: () => {
      const inspector = getDesktopInstagramProfileInspector()
      return inspector.inspect.bind(inspector)
    },
    // The wire contract observes title, thumbnail, description, channel, uploader, viewCount,
    // duration and selectedFormat as unknown values; the unported engine declares them as
    // narrower construction fields and forwards them unchecked, exactly as before the port. This member is the
    // single place where the two declarations meet (see OWNER-REVIEW, phase 9.1, D1).
    interactiveStartHost: () =>
      interactiveStartHost() as unknown as ReturnType<FacadeHost['interactiveStartHost']>,
    getPendingStart: (id) => downloadEngine.getPendingStart(id),
    deletePendingStart: (id) => {
      downloadEngine.deletePendingStart(id)
    },
    pendingStartIds: () => downloadEngine.pendingStartIds(),
    emitCancelled: (id) => {
      downloadEngine.emit('download-cancelled', id)
    },
    cancelTask: (id, reason) => getDesktopTaskQueue().cancel(id, reason),
    pauseTask: (id, reason) => getDesktopTaskQueue().pause(id, reason),
    resumeTask: (id) => getDesktopTaskQueue().resume(id),
    error: (message, original) => scopedLoggers.download.error(message, original),
    startQueue: startDesktopTaskQueue,
    getTask: (id) => getDesktopTaskQueue().get(id),
    addTask: (request) => getDesktopTaskQueue().add(request),
    retryTask: (id, options) => getDesktopTaskQueue().retryManual(id, options),
    parseSocialOptions: (value) => SocialMediaOptionsSchema.parse(value),
    readRuntimeSettings: () => toSharedSettings(settingsManager.getAll()),
    readSettings: () => settingsManager.getAll(),
    uuid: randomUUID,
    now: () => Date.now(),
    random: () => Math.random(),
    joinPath: (...parts) => path.join(...parts),
    mkdir: (directory) => {
      fs.mkdirSync(directory, { recursive: true })
    },
    warn: (message, original) => scopedLoggers.download.warn(message, original),
    enqueueInstagramProfile: (input) =>
      enqueueInstagramProfileDownload({
        queue: getDesktopTaskQueue(),
        inspector: getDesktopInstagramProfileInspector(),
        input,
        defaultDownloadDir: resolveDesktopDownloadDir(),
        restoreMissing: recoverSavedDownload
      })
  } satisfies FacadeHost)
)
