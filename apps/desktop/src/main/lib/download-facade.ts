import { recoverSavedDownload } from './legacy/DownloadReconciliation.entry'
/**
 * needs oracle — observe.mjs loads `downloadEngine`; mutations target guarded regions.
 *
 * Desktop download facade (NEX-131 A段 收尾).
 *
 * Replaces the legacy `download-engine.ts` EventEmitter with a thin shim
 * over the shared TaskQueueAPI. Public surface (`startDownload`,
 * `cancelDownload`, `getActiveDownloads`, etc. + the legacy event names)
 * stays compatible so renderer/IPC handlers are unchanged. Inputs are
 * stuffed into `task.input.options` (per `YtDlpTaskOptions`) and outputs
 * are mapped back through `projectTaskForRenderer`.
 *
 * Live yt-dlp log streaming is wired through the kernel's `log` event
 * (emitted from the executor's `onStd`): we keep a capped per-task buffer and
 * emit only the appended chunk on `download-log`. Saved logs for terminal items
 * are read on demand from the persisted attempt tail (`queue.getTaskLog`).
 */

import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import {
  type InstagramProfileCategory,
  type InstagramProfileDownloadInput,
  type InstagramProfileDownloadResult,
  type InstagramProfileInspection,
  planPlaylistDownloadOrder,
  playlistEntryGroupKey,
  sourceContextOptions as profileSourceOptions,
  resolveDownloadTaskKind,
  shouldUseGalleryDl
} from '@vidbee/downloader-core'
import { pausedCauseKey } from '@vidbee/downloader-core/DownloadFailure.model'
import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { isMappedProfilePostUrl } from '@vidbee/downloader-core/mapped-profile-source'
import type { OnlyFansCommand, OnlyFansDownload } from '@vidbee/downloader-core/onlyfans-profile'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import type { SocialMediaDownloadRequest } from '@vidbee/downloader-core/social-media-service'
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
import {
  downloadIdentity,
  isLibraryTaskKind,
  PRIORITY_USER,
  type Task,
  type TaskInput,
  type TaskQueueAPI
} from '@vidbee/task-queue-legacy'
import { appendCappedLog } from '../../compatibility/shared/live-log'
import { buildPendingDownloadItem } from '../../compatibility/shared/utils/pending-download'
import { parsePartyProfile } from '../../shared/PartySourceUrls.model'
import type {
  DownloadItem,
  DownloadOptions,
  DownloadProgress,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult
} from '../../shared/types'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { cancelledPartTargets, deleteCancelledDownloadParts } from './cancelled-download-parts'
import { toSharedSettings } from './command-utils'
import { hydrateDownloadMetadata } from './download-metadata'
import { shouldSurfaceQueuedDownload } from './download-queue-events'
import { galleryDlManager } from './gallery-dl-manager'
import {
  formerFolders,
  numberForFolder,
  shareSequentialNumbers,
  startedFor
} from './legacy/DispatchFolders.driver'
import { applyAutoVideoDownloadPath } from './path-resolver'
import { projectProgressForRenderer, projectTaskForRenderer } from './projection'
import { retryOptions } from './retry-options'
import { getSocialProfileManager } from './social-profile-manager'
import { socialSessionManager } from './social-session-manager'
import {
  applyDesktopQueueConcurrency,
  dispatchInput,
  getDesktopFanslyProfiles,
  getDesktopInstagramProfileInspector,
  getDesktopOnlyFansProfiles,
  getDesktopTaskQueue,
  resolveDesktopDownloadDir,
  sourceAdmission,
  startDesktopTaskQueue
} from './task-queue-host'
import { fetchPlaylistInfo, fetchVideoInfo, fetchVideoInfoWithCommand } from './yt-dlp-info'

const logger = scopedLoggers.download

const NON_TERMINAL: ReadonlySet<Task['status']> = new Set([
  'queued',
  'running',
  'processing',
  'paused',
  'retry-scheduled'
])

/**
 * Replaces the general download folder for one start. A symbol, because options from the renderer
 * or an agent must not be able to set it.
 */
export const generalFolder = Symbol('general folder')

/** The settings of one start. They name the folder that takes the place of the general one. */
const settingsFor = (options: object) => ({
  getAll: () => {
    const saved = settingsManager.getAll()
    return generalFolder in options && typeof options[generalFolder] === 'string'
      ? { ...saved, downloadPath: options[generalFolder] }
      : saved
  }
})

const ensureDirectoryExists = (dir?: string): void => {
  if (!dir) {
    return
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs')
    fs.mkdirSync(dir, { recursive: true })
  } catch (err) {
    logger.warn('download-facade: failed to ensure download directory', err)
  }
}

const sequentialNextByDir = new Map<string, number>()
const SEQUENTIAL_PREFIX_REGEX = /^(\d+)\./

const scanMaxSequentialIndex = (dir: string): number => {
  let max = -1
  try {
    for (const name of fs.readdirSync(dir)) {
      const match = SEQUENTIAL_PREFIX_REGEX.exec(name)
      if (!match) {
        continue
      }
      const index = Number.parseInt(match[1] ?? '', 10)
      if (Number.isFinite(index) && index > max) {
        max = index
      }
    }
  } catch {
    // A missing or unreadable destination is equivalent to an empty one.
  }
  return max
}

const reserveSequentialIndex = (dir: string): number => {
  const filesystemMax = scanMaxSequentialIndex(dir)
  const reserved = sequentialNextByDir.get(dir) ?? 0
  const next = Math.max(filesystemMax + 1, reserved)
  sequentialNextByDir.set(dir, next + 1)
  return next
}
shareSequentialNumbers({ numbers: sequentialNextByDir, reserve: reserveSequentialIndex })

const applySequentialFilename = (options: DownloadOptions): DownloadOptions => {
  const settingsManager = settingsFor(options)
  const settings = settingsManager.getAll()
  if (!settings.sequentialFilenames || options.customFilenameTemplate?.trim()) {
    return options
  }
  const dir = options.customDownloadPath?.trim() || settings.downloadPath || ''
  if (!dir) {
    return options
  }
  return { ...options, customFilenameTemplate: `${reserveSequentialIndex(dir)}.%(ext)s` }
}

/** Hydrate display metadata only for kinds yt-dlp can probe; gallery and profile tasks map themselves. */
const hydrateMediaDownloadMetadata = async (options: DownloadOptions): Promise<DownloadOptions> =>
  resolveDownloadTaskKind(options.url, options.type) === options.type
    ? hydrateDownloadMetadata(options)
    : options

// Only saved-profile admission can attach this evidence. A renderer-provided
// option with the same spelling must never act as an account assertion.
const savedProfileSource = Symbol('saved profile source')

const buildTaskInput = (id: string, options: DownloadOptions): TaskInput => {
  const settingsManager = settingsFor(options)
  const settings = settingsManager.getAll()
  const downloadPath = options.customDownloadPath?.trim() || settings.downloadPath || ''
  return {
    url: options.url,
    kind: options.singleVideo ? options.type : resolveDownloadTaskKind(options.url, options.type),
    subscriptionId: options.subscriptionId,
    // Stash renderer-fetched metadata at the canonical TaskInput slots so
    // projectTaskToLegacy round-trips them. Without these, the renderer's
    // optimistic row gets its title/thumbnail/etc. wiped the first time
    // snapshot-changed fires `download:updated` with the bare projection.
    title: options.title,
    thumbnail: options.thumbnail,
    options: {
      type: options.type,
      singleVideo: options.singleVideo,
      socialMedia: resolveSocialSource(options.url)
        ? SocialMediaOptionsSchema.parse(options.socialMedia ?? {})
        : undefined,
      sourceMediaKind:
        resolveSocialSource(options.url) && !options.singleVideo
          ? options.socialMedia?.media === 'images'
            ? 'image'
            : options.socialMedia?.media === 'videos'
              ? 'video'
              : 'mixed'
          : undefined,
      format: options.format,
      audioFormat: options.audioFormat,
      audioFormatIds: options.audioFormatIds,
      startTime: options.startTime,
      endTime: options.endTime,
      customDownloadPath: options.customDownloadPath || downloadPath,
      customFilenameTemplate: options.customFilenameTemplate,
      containerFormat: options.containerFormat,
      // Snapshot the runtime download settings (cookies, proxy, embed flags) at
      // enqueue time. Without these the task-queue executor falls back to empty
      // defaults, so cookie-gated sites (e.g. Bilibili) fail with HTTP 412 and
      // embed/proxy preferences are silently ignored.
      settings: toSharedSettings(settings),
      // Renderer hint: stash original client id for diagnostics; not used
      // for correlation (the kernel id is canonical).
      clientId: id,
      origin: options.origin ?? 'manual',
      tags: options.tags,
      downloadPath,
      // Metadata mirrored back through projectTaskToLegacy → projection.ts
      // so the renderer sees the same fields it saw on optimistic insert.
      description: options.description,
      channel: options.channel,
      uploader: options.uploader,
      viewCount: options.viewCount,
      duration: options.duration,
      selectedFormat: options.selectedFormat,
      ...(savedProfileSource in options ? profileSourceOptions(options[savedProfileSource]) : {}),
      ...(startedFor in options ? { partyId: options[startedFor] } : {}),
      batchId: options.batchId,
      batchKind: options.batchId ? 'social-media' : undefined,
      batchTitle: options.batchTitle,
      batchOrder: options.batchOrder
    }
  }
}

/** Social collections of one platform share a queue group, so its rate limit applies to all callers. */
export const downloadGroupKey = (
  options: Pick<DownloadOptions, 'singleVideo' | 'url'>
): string | undefined =>
  resolveSocialSource(options.url) && !options.singleVideo
    ? `social:${resolveSocialSource(options.url)?.platform}`
    : undefined

/** Reserve the file name in the folder that the queue will use, which can be the one of a party. */
const numberInPlace = (id: string, input: TaskInput): TaskInput =>
  numberForFolder(input, dispatchInput({ id, input }))
const buildNumberedInput = (id: string, options: DownloadOptions): TaskInput =>
  numberInPlace(id, buildTaskInput(id, options))

/** Share metadata, directory and settings preparation with callers that await queue admission. */
export const prepareDownloadTaskInput = async (
  id: string,
  options: DownloadOptions
): Promise<TaskInput> => {
  const hydrated = await hydrateMediaDownloadMetadata(options)
  // Social collections keep the folder they were given; their downloader sorts files itself.
  if (downloadGroupKey(hydrated)) {
    ensureDirectoryExists(hydrated.customDownloadPath)
    return buildNumberedInput(id, applySequentialFilename(hydrated))
  }
  const resolved = applyAutoVideoDownloadPath(hydrated, settingsManager.getAll())
  ensureDirectoryExists(resolved.customDownloadPath)
  const numbered = applySequentialFilename(resolved)
  if (numbered !== resolved) {
    return buildNumberedInput(id, numbered)
  }
  return buildTaskInput(id, resolved)
}

/**
 * Who follows the tasks of a saved-post request, by its list of post ids. The signature, result and
 * Promise turns of downloadSocialProfileItems are frozen, so the listener cannot travel with them.
 */
const admissionListeners = new WeakMap<readonly string[], (taskIds: readonly string[]) => void>()

const playlistSelector = Symbol('playlistSelector')

class DownloadFacade extends EventEmitter {
  openSocialProfileLogin(url: string) {
    return socialSessionManager.open(url)
  }

  getSocialProfile(url: string) {
    return getSocialProfileManager().get(url)
  }

  listSocialProfiles() {
    return getSocialProfileManager().list()
  }

  mapSocialProfile(url: string, category: string) {
    return getSocialProfileManager().map(url, category, toSharedSettings(settingsManager.getAll()))
  }

  stopSocialProfile(url: string) {
    return getSocialProfileManager().stop(url)
  }

  /** Queue saved posts like the window and name each task as soon as it is admitted. */
  queueSocialProfileItems(
    url: string,
    category: string,
    ids: readonly string[],
    destination: string | undefined,
    admitted: (taskIds: readonly string[]) => void
  ): Promise<{ count: number }> {
    const followed = [...ids]
    admissionListeners.set(followed, admitted)
    return this.downloadSocialProfileItems(url, category, followed, destination)
  }

  /** The queue answers a repeated video with the task that already has it, under another id. */
  private admittedTask(id: string, url: string): string[] {
    const task =
      this.queue.get(id) ??
      this.queue.findDuplicateDownload({ url, kind: 'video', options: { type: 'video' } })
    return task ? [task.id] : []
  }

  async downloadSocialProfileItems(
    url: string,
    category: string,
    ids: string[],
    destination?: string
  ) {
    const profile = getSocialProfileManager().get(url)
    const items = profile.categories[category]?.items.filter((item) => ids.includes(item.id)) ?? []
    if (items.length !== new Set(ids).size) {
      throw new Error('Some selected posts are no longer in the saved profile map.')
    }
    if (items.some((item) => !isMappedProfilePostUrl(profile.platform, item.url))) {
      throw new Error('Saved profile contains an invalid post URL.')
    }
    const batchId = `social_profile_${randomUUID()}`
    const batchTitle = `@${profile.owner}`
    const sourceFor = (post: string) => ({
      version: 1,
      site: profile.platform,
      account: profile.profileUrl,
      listing: category,
      post
    })
    // Only X and TikTok posts are `social-media` tasks; every other platform's
    // post URL routes itself through the host executor.
    if (profile.platform !== 'x' && profile.platform !== 'tiktok') {
      const savedOptions = (post: string) => ({ [savedProfileSource]: sourceFor(post) })
      this.subscribeOnce()
      await startDesktopTaskQueue()
      for (const [index, item] of items.entries()) {
        const id = randomUUID()
        await this.queue.add({
          id,
          input: buildTaskInput(id, {
            url: item.url,
            type: 'video',
            singleVideo: !shouldUseGalleryDl(item.url) && item.videos > 0,
            title: item.title,
            customDownloadPath: destination,
            ...savedOptions(item.id),
            batchId,
            batchTitle,
            batchOrder: index
          }),
          priority: PRIORITY_USER
        })
        admissionListeners.get(ids)?.(this.admittedTask(id, item.url))
      }
      return { count: items.length }
    }
    let count = 0
    for (const [index, item] of items.entries()) {
      const result = await this.downloadSocialMedia(
        {
          url: item.url,
          customDownloadPath: destination,
          ...profileSourceOptions(sourceFor(item.id)),
          settings: toSharedSettings(settingsManager.getAll())
        },
        { id: batchId, title: batchTitle, order: index }
      )
      count += result.ids.length
      admissionListeners.get(ids)?.(result.ids)
    }
    return { count }
  }

  inspectSocialMedia(url: string) {
    return previewSocialMedia(
      url,
      {
        admission: sourceAdmission,
        resolveBinaryPath: () => galleryDlManager.getPath(),
        resolveExtraArgs: (settings, sourceUrl) =>
          galleryDlManager.getRuntimeArgs(settings, sourceUrl)
      },
      toSharedSettings(settingsManager.getAll())
    )
  }

  async downloadSocialMedia(
    request: SocialMediaDownloadRequest,
    batch?: { id: string; title: string; order: number }
  ) {
    this.subscribeOnce()
    await startDesktopTaskQueue()
    return downloadSocialMedia(
      this.queue,
      {
        ...request,
        settings: toSharedSettings(settingsManager.getAll())
      },
      batch
    )
  }

  private subscribed = false
  /** Capped live yt-dlp output per active task. Callers that need the full tail read `queue.getTaskLog`. */
  private readonly logBuffers = new Map<string, string>()
  /** Starts that have been shown in the list but are still hydrating metadata. */
  private readonly pendingStarts = new Map<
    string,
    { cancelled: boolean; identity: string | null }
  >()

  /** Primitive access to the existing pending owner for the strict download service. */
  getPendingStart(id: string) {
    return this.pendingStarts.get(id)
  }

  /** Remove a pending registration from the existing owner. */
  deletePendingStart(id: string): void {
    const starts = this.pendingStarts
    starts.delete(id)
  }

  /** Snapshot pending IDs in insertion order. */
  pendingStartIds(): string[] {
    return [...this.pendingStarts.keys()]
  }

  /** Borrow the existing queue, pending state and continuation for strict Start admission. */
  interactiveStartHost(
    continuation: import('./DownloadsControl.driver').InteractiveStartHost<DownloadOptions>['continue']
  ): import('./DownloadsControl.driver').InteractiveStartHost<DownloadOptions> {
    return {
      restore: () => this.subscribeOnce(),
      build: buildTaskInput,
      identity: (input) => downloadIdentity(input),
      taskExists: (taskId) => Boolean(this.queue.get(taskId)),
      duplicateExists: (taskInput) => Boolean(this.queue.findDuplicateDownload(taskInput)),
      pendingExists: (taskId) => this.pendingStarts.has(taskId),
      pendingIdentities: () => [...this.pendingStarts.values()],
      queued: (id, options) => {
        const item = buildPendingDownloadItem(id, options)
        this.emit('download-queued', item)
      },
      register: (id, pending) => {
        const starts = this.pendingStarts
        starts.set(id, pending)
      },
      continue: continuation
    }
  }

  /** Primitive continuation capabilities over the legacy state owner. */
  nativeContinuationHost(
    id: string,
    pending: { cancelled: boolean; identity: string | null }
  ): import('./DownloadsControl.driver').InteractiveDownloadHost {
    return {
      readSettings: () => settingsManager.getAll(),
      listNames: (dir: string) => fs.readdirSync(dir),
      reserved: (dir: string) => sequentialNextByDir.get(dir),
      commit: (dir: string, next: number) => {
        const successor = next + 1
        sequentialNextByDir.set(dir, successor)
      },
      get priority() {
        return PRIORITY_USER
      },
      get applyPath() {
        return applyAutoVideoDownloadPath
      },
      get hydrate() {
        return hydrateDownloadMetadata
      },
      get runtimeSettings() {
        return toSharedSettings
      },
      get resolveKind() {
        return resolveDownloadTaskKind
      },
      get resolveSource() {
        return resolveSocialSource
      },
      parseSocialOptions: (value) => SocialMediaOptionsSchema.parse(value),
      mkdir: (directory) => {
        fs.mkdirSync(directory, { recursive: true })
      },
      warn: (message, original) => logger.warn(message, original),
      acquireAdd: () => {
        const owner = this.queue
        const add = owner.add.bind(owner)
        return (request) => add({ ...request, input: numberInPlace(id, request.input) })
      },
      cancel: (taskId) => this.queue.cancel(taskId, 'user'),
      cancelled: () => pending.cancelled,
      error: (message, original) => logger.error(message, original),
      emitError: (taskId, error) => {
        this.emit('download-error', taskId, error)
      },
      emitRemoved: (taskId) => {
        this.emit('download-removed', taskId)
      },
      expand: (url) => expandTikTokShortLink(url),
      startQueue: () => startDesktopTaskQueue(),
      finalize: () => {
        const registered = this.pendingStarts.get(id)
        if (registered === pending) {
          const starts = this.pendingStarts
          starts.delete(id)
        }
      }
    }
  }

  private get queue(): TaskQueueAPI {
    return getDesktopTaskQueue()
  }

  private subscribeOnce(): void {
    if (this.subscribed) {
      return
    }
    this.subscribed = true
    const queue = this.queue
    queue.on('task-removed', (event) => {
      this.logBuffers.delete(event.taskId)
      this.emit('download-removed', event.taskId)
    })
    queue.on('snapshot-changed', (event) => {
      if (!isLibraryTaskKind(event.task.kind)) {
        return
      }
      const item = projectTaskForRenderer(event.task)
      this.emit('download-updated', item.id, item)
    })
    queue.on('transition', (event) => {
      const task = queue.get(event.taskId)
      if (!(task && isLibraryTaskKind(task.kind))) {
        return
      }
      const item = projectTaskForRenderer(task)
      switch (event.to) {
        case 'queued':
          if (shouldSurfaceQueuedDownload(event.from)) {
            this.logBuffers.delete(event.taskId)
            this.emit('download-queued', item)
          }
          break
        case 'running':
          this.emit('download-started', event.taskId)
          break
        case 'completed':
          this.logBuffers.delete(event.taskId)
          this.emit('download-completed', event.taskId)
          break
        case 'failed': {
          this.logBuffers.delete(event.taskId)
          const message = task.lastError?.rawMessage ?? 'Download failed'
          this.emit('download-error', event.taskId, new Error(message))
          break
        }
        case 'cancelled':
          this.logBuffers.delete(event.taskId)
          void this.removeCancelledPartialFiles(task)
          this.emit('download-cancelled', event.taskId)
          break
        default:
          // paused / retry-scheduled / processing surface via download-updated.
          break
      }
    })
    queue.on('progress', (event) => {
      const task = queue.get(event.taskId)
      if (!task) {
        return
      }
      const progress = projectProgressForRenderer(task)
      if (progress) {
        this.emit('download-progress', event.taskId, progress as DownloadProgress)
      }
    })
    // Stream live yt-dlp output. The buffer stays capped for in-process readers.
    // Renderer IPC receives only the appended line; the main process coalesces it.
    queue.on('log', (event) => {
      const chunk = `${event.line}\n`
      const buffer = appendCappedLog(this.logBuffers.get(event.taskId) ?? '', chunk)
      this.logBuffers.set(event.taskId, buffer)
      this.emit('download-log', event.taskId, chunk)
    })
  }

  // ───────────── Stateless metadata ─────────────

  resolveUrl(url: string): Promise<string> {
    return expandTikTokShortLink(url)
  }

  getVideoInfo(url: string): Promise<VideoInfo> {
    return fetchVideoInfo(url)
  }

  getVideoInfoWithCommand(url: string): Promise<VideoInfoCommandResult> {
    return fetchVideoInfoWithCommand(url)
  }

  getPlaylistInfo(url: string): Promise<PlaylistInfo> {
    return fetchPlaylistInfo(url)
  }

  fanslyProfileCommand(input: OnlyFansCommand) {
    return getDesktopFanslyProfiles().command(FanslyCommandSchema.parse(input))
  }
  listFanslyProfiles() {
    return getDesktopFanslyProfiles().list()
  }
  async downloadFanslyProfile(input: OnlyFansDownload) {
    this.subscribeOnce()
    await startDesktopTaskQueue()
    return getDesktopFanslyProfiles().enqueue(this.queue, input)
  }

  onlyFansProfileCommand(input: OnlyFansCommand) {
    return getDesktopOnlyFansProfiles().command(input)
  }

  listOnlyFansProfiles() {
    return getDesktopOnlyFansProfiles().list()
  }

  async downloadOnlyFansProfile(input: OnlyFansDownload) {
    this.subscribeOnce()
    await startDesktopTaskQueue()
    return getDesktopOnlyFansProfiles().enqueue(this.queue, input)
  }

  listInstagramProfiles() {
    return getDesktopInstagramProfileInspector().list()
  }

  cancelInstagramProfileMapping(url: string): boolean {
    return getDesktopInstagramProfileInspector().cancel(url)
  }

  /** Queued and running profile-mapping jobs across every mapper, oldest first. */
  listMappingJobs(): MappingJob[] {
    return listMappingJobs({
      instagram: getDesktopInstagramProfileInspector(),
      social: getSocialProfileManager()
    })
  }

  /** Stops one job, queued or running; the profile's other jobs keep their places. */
  cancelMappingJob(id: string): Promise<boolean> {
    return cancelMappingJob(
      { instagram: getDesktopInstagramProfileInspector(), social: getSocialProfileManager() },
      id
    )
  }

  inspectInstagramProfile(
    url: string,
    categories?: InstagramProfileCategory[]
  ): Promise<InstagramProfileInspection> {
    const settings = toSharedSettings(settingsManager.getAll())
    return getDesktopInstagramProfileInspector().inspect(url, settings, categories)
  }

  // ───────────── Queue control ─────────────

  /** The saved, queued or starting download that makes another start of the same media a duplicate. */
  findExistingDownload(options: DownloadOptions): string | undefined {
    const input = buildTaskInput('', options)
    const saved = this.queue.findDuplicateDownload(input)
    if (saved) {
      return saved.id
    }
    const identity = downloadIdentity(input)
    return identity
      ? [...this.pendingStarts].find(([, pending]) => pending.identity === identity)?.[0]
      : undefined
  }

  /** Reject duplicate requests before displaying or hydrating another pending download. */
  startDownload(id: string, options: DownloadOptions): boolean {
    this.subscribeOnce()
    const input = buildTaskInput(id, options)
    const identity = downloadIdentity(input)
    if (
      this.queue.get(id) ||
      this.queue.findDuplicateDownload(input) ||
      this.pendingStarts.has(id) ||
      (identity &&
        [...this.pendingStarts.values()].some((pending) => pending.identity === identity))
    ) {
      return false
    }
    // Show the row immediately. Bilibili (and similar) metadata probes can
    // take tens of seconds; the list must not wait on that hydration.
    this.emit('download-queued', buildPendingDownloadItem(id, options))
    const pending = { cancelled: false, identity }
    this.pendingStarts.set(id, pending)
    const settingsManager = settingsFor(options)
    void (async () => {
      try {
        await startDesktopTaskQueue()
        if (pending.cancelled) {
          return
        }
        // Share-sheet links hide whether the post is a video or a photo set.
        const resolvedOptions = { ...options, url: await expandTikTokShortLink(options.url) }
        if (pending.cancelled) {
          return
        }
        const hydratedOptions = await hydrateMediaDownloadMetadata(resolvedOptions)
        if (pending.cancelled) {
          return
        }
        const pathResolvedOptions =
          resolveSocialSource(hydratedOptions.url) && !hydratedOptions.singleVideo
            ? hydratedOptions
            : applyAutoVideoDownloadPath(hydratedOptions, settingsManager.getAll())
        const finalOptions = applySequentialFilename(pathResolvedOptions)
        ensureDirectoryExists(finalOptions.customDownloadPath)
        // This start also reserves its file name. The line that uses the builder is frozen.
        const buildTaskInput = buildNumberedInput
        // Pass the renderer-generated id through so optimistic-UI rows merge
        // with the real task instead of showing as two separate entries.
        const result = await this.queue.add({
          id,
          input: buildTaskInput(id, finalOptions),
          groupKey:
            resolveSocialSource(finalOptions.url) && !finalOptions.singleVideo
              ? `social:${resolveSocialSource(finalOptions.url)?.platform}`
              : undefined,
          priority: PRIORITY_USER
        })
        if (result.id !== id) {
          this.emit('download-removed', id)
          return
        }
        if (pending.cancelled) {
          await this.queue.cancel(id, 'user')
        }
      } catch (err) {
        if (pending.cancelled) {
          return
        }
        logger.error('download-facade: startDownload failed', err)
        const message = err instanceof Error ? err : new Error(String(err))
        this.emit('download-error', id, message)
      } finally {
        if (this.pendingStarts.get(id) === pending) {
          this.pendingStarts.delete(id)
        }
      }
    })()
    return true
  }

  /**
   * Remove yt-dlp partials for a cancelled task. Paused tasks never reach this path.
   *
   * @param task Cancelled download task.
   */
  private async removeCancelledPartialFiles(task: Task): Promise<void> {
    if (task.kind === 'subtitles') {
      return
    }
    try {
      const options = task.input.options ?? {}
      let configured = ''
      if (typeof options.customDownloadPath === 'string') {
        configured = options.customDownloadPath
      } else if (typeof options.downloadPath === 'string') {
        configured = options.downloadPath
      }
      const routed = dispatchInput(task).options?.customDownloadPath
      if (typeof routed === 'string') {
        configured = routed
      }
      const downloadDir = configured.trim()
      const log = await this.queue.getTaskLog(task.id)
      const targets = cancelledPartTargets({
        downloadDir,
        filePath: task.output?.filePath,
        log,
        outputTemplate:
          typeof options.customFilenameTemplate === 'string' ? options.customFilenameTemplate : null
      })
      // The folder of a party can have changed since the partial files were written.
      for (const formerDir of formerFolders(task, downloadDir)) {
        const template = options.customFilenameTemplate
        targets.push(
          ...cancelledPartTargets({
            downloadDir: formerDir,
            filePath: task.output?.filePath,
            log,
            outputTemplate: typeof template === 'string' ? template : null
          })
        )
      }
      for (const target of targets) {
        await deleteCancelledDownloadParts(target.directory, target.basenames)
      }
    } catch (err) {
      logger.warn('download-facade: failed to remove cancelled partial files', err)
    }
  }

  /**
   * Cancel a download and acknowledge it only after the terminal state is durable.
   *
   * @param id Download / task id.
   * @returns Whether the task existed and its cancellation was persisted.
   */
  async cancelDownload(id: string): Promise<boolean> {
    this.subscribeOnce()
    const pending = this.pendingStarts.get(id)
    if (pending) {
      pending.cancelled = true
      this.pendingStarts.delete(id)
      this.emit('download-cancelled', id)
      return true
    }
    if (!this.queue.get(id)) {
      return false
    }
    try {
      await this.queue.cancel(id, 'user')
      return true
    } catch (err) {
      logger.error('download-facade: cancelDownload failed', err)
      return false
    }
  }

  /** Cancel the current queue snapshot, including starts not yet persisted. */
  async cancelAllDownloads(): Promise<{ cancelled: number; failed: number }> {
    const ids = new Set([
      ...this.getActiveDownloads().map((item) => item.id),
      ...this.pendingStarts.keys()
    ])
    let cancelled = 0
    let failed = 0
    for (const id of ids) {
      if (await this.cancelDownload(id)) {
        cancelled += 1
      } else {
        const task = this.queue.get(id)
        if (task && NON_TERMINAL.has(task.status)) {
          failed += 1
        }
      }
    }
    return { cancelled, failed }
  }

  /**
   * Pause a queued or in-flight download without removing the row.
   *
   * @param id Download / task id.
   * @returns false when the id is not in the queue.
   */
  pauseDownload(id: string): boolean {
    this.subscribeOnce()
    if (!this.queue.get(id)) {
      return false
    }
    void this.queue.pause(id, 'user').catch((err) => {
      logger.error('download-facade: pauseDownload failed', err)
    })
    return true
  }

  /**
   * Resume a paused download by re-queuing it for a new executor run.
   *
   * @param id Download / task id.
   * @returns false when the id is not in the queue.
   */
  resumeDownload(id: string): boolean {
    this.subscribeOnce()
    const waiting = this.queue.get(id)
    if (waiting && pausedCauseKey(waiting.statusReason) !== null) {
      // A download that waits for its site may need the sign-in that was set up in the meantime.
      void this.queue.resume(id, retryOptions(waiting)).catch((err) => {
        logger.error('download-facade: resumeDownload failed', err)
      })
      return true
    }
    if (!this.queue.get(id)) {
      return false
    }
    void this.queue.resume(id).catch((err) => {
      logger.error('download-facade: resumeDownload failed', err)
    })
    return true
  }

  /**
   * Requeue a failed or cancelled task in place. Returns false when the id
   * is missing or not in a retryable terminal state.
   */
  async retryDownload(id: string): Promise<boolean> {
    this.subscribeOnce()
    await startDesktopTaskQueue()
    const task = this.queue.get(id)
    if (task?.kind === 'social-media' && task.status === 'completed') {
      await this.queue.add({
        input: {
          ...task.input,
          options: { ...task.input.options, settings: toSharedSettings(settingsManager.getAll()) }
        },
        groupKey: task.groupKey
      })
      return true
    }
    if (!task || (task.status !== 'failed' && task.status !== 'cancelled')) {
      return false
    }
    // Retry with current authentication; preserve the task's format and destination.
    const options = task.input.options ?? {}
    const previousSettings = (options.settings ?? {}) as Record<string, unknown>
    const current = toSharedSettings(settingsManager.getAll())
    await this.queue.retryManual(id, {
      ...options,
      settings: {
        ...previousSettings,
        ...(current.tiktokSignIn !== undefined || Object.hasOwn(previousSettings, 'tiktokSignIn')
          ? { tiktokSignIn: current.tiktokSignIn ?? 'auto' }
          : {}),
        browserForCookies: current.browserForCookies,
        cookiesPath: current.cookiesPath,
        proxy: current.proxy
      }
    })
    return true
  }

  startSelectedPlaylistDownload(
    options: PlaylistDownloadOptions,
    selectEntries: (entries: PlaylistInfo['entries']) => PlaylistInfo['entries']
  ) {
    const request = { ...options, [playlistSelector]: selectEntries }
    return this.startPlaylistDownload(request)
  }

  async startPlaylistDownload(options: PlaylistDownloadOptions): Promise<PlaylistDownloadResult> {
    this.subscribeOnce()
    await startDesktopTaskQueue()
    const playlist = await this.getPlaylistInfo(options.url)
    const groupId = `playlist_group_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    if (playlist.entryCount === 0) {
      logger.warn('Playlist has no entries:', options.url)
      return {
        groupId,
        playlistId: playlist.id,
        playlistTitle: playlist.title,
        type: options.type,
        totalCount: 0,
        startIndex: 0,
        endIndex: 0,
        entries: []
      }
    }

    let selected: PlaylistInfo['entries']
    if (options.entryIds && options.entryIds.length > 0) {
      const ids = new Set(options.entryIds)
      selected = playlist.entries.filter((e) => ids.has(e.id))
    } else {
      const requestedStart = Math.max((options.startIndex ?? 1) - 1, 0)
      const requestedEnd = options.endIndex
        ? Math.min(options.endIndex - 1, playlist.entryCount - 1)
        : playlist.entryCount - 1
      const rangeStart = Math.min(requestedStart, requestedEnd)
      const rangeEnd = Math.max(requestedStart, requestedEnd)
      selected = playlist.entries.slice(rangeStart, rangeEnd + 1)
    }
    // MCP selects by original index on this same snapshot, before any queue writes.
    if (playlistSelector in options && typeof options[playlistSelector] === 'function') {
      selected = options[playlistSelector](playlist.entries)
    }

    const settingsManager = settingsFor(options)
    const settings = settingsManager.getAll()
    const resolvedDownloadPath =
      options.customDownloadPath?.trim() ||
      path.join(settings.downloadPath, 'Playlists', sanitizePathSegment(playlist.title))
    ensureDirectoryExists(resolvedDownloadPath)

    // The entries of a channel carry no author. Its address decides whose folder they go to.
    const channel = parsePartyProfile(options.url)
    const entries: PlaylistDownloadResult['entries'] = []
    const playlistGroupKey = `playlist:${groupId}`
    for (const entry of planPlaylistDownloadOrder(selected)) {
      try {
        const result = await this.queue.add({
          input: {
            url: entry.url,
            kind: options.type === 'audio' ? 'audio' : 'video',
            title: entry.title,
            thumbnail: entry.thumbnail,
            playlistId: groupId,
            playlistIndex: entry.index,
            options: {
              type: options.type,
              format: options.format,
              audioFormat: options.type === 'audio' ? options.format : undefined,
              customDownloadPath: resolvedDownloadPath,
              containerFormat: options.containerFormat,
              // Same runtime settings (cookies, proxy, embed flags) as single
              // downloads, otherwise playlist entries ignore them too.
              settings: toSharedSettings(settings),
              title: entry.title,
              thumbnail: entry.thumbnail,
              playlistTitle: playlist.title,
              playlistSize: selected.length,
              mediaKind: entry.mediaKind,
              ...(channel ? { playlistUrl: channel.url } : {}),
              ...(startedFor in options ? { partyId: options[startedFor] } : {}),
              origin: 'manual'
            }
          },
          priority: PRIORITY_USER,
          groupKey: playlistEntryGroupKey(entry, playlistGroupKey)
        })
        entries.push({
          downloadId: result.id,
          entryId: entry.id,
          title: entry.title,
          url: entry.url,
          index: entry.index
        })
      } catch (err) {
        logger.error('download-facade: failed to enqueue playlist entry', { entry, err })
      }
    }

    return {
      groupId,
      playlistId: playlist.id,
      playlistTitle: playlist.title,
      type: options.type,
      totalCount: selected.length,
      startIndex: selected[0]?.index ?? 0,
      endIndex: selected.at(-1)?.index ?? 0,
      entries
    }
  }

  async startInstagramProfileDownload(
    input: InstagramProfileDownloadInput
  ): Promise<InstagramProfileDownloadResult> {
    this.subscribeOnce()
    await startDesktopTaskQueue()
    const settings = toSharedSettings(settingsManager.getAll())
    return enqueueInstagramProfileDownload({
      queue: this.queue,
      inspector: getDesktopInstagramProfileInspector(),
      input: {
        ...input,
        settings
      },
      restoreMissing: recoverSavedDownload,
      defaultDownloadDir: resolveDesktopDownloadDir()
    })
  }

  // ───────────── Read-only ─────────────

  getQueueStatus(): { active: number; pending: number } {
    const stats = this.queue.stats()
    return { active: stats.running, pending: stats.queued }
  }

  getActiveDownloads(): DownloadItem[] {
    const active: DownloadItem[] = []
    let cursor: string | null = null
    do {
      const page = this.queue.list({ limit: 200, cursor })
      for (const t of page.tasks) {
        if (NON_TERMINAL.has(t.status) && isLibraryTaskKind(t.kind)) {
          active.push(projectTaskForRenderer(t))
        }
      }
      cursor = page.nextCursor
    } while (cursor)
    return active.sort((a, b) => b.createdAt - a.createdAt)
  }

  // ───────────── Lifecycle (no-ops; the kernel handles persistence + recovery) ─────────────

  restoreActiveDownloads(): void {
    // TaskQueueAPI.start() already replays in-flight tasks into paused('crash-recovery');
    // explicit restore is unnecessary now.
    this.subscribeOnce()
  }

  flushDownloadSession(): void {
    // SqlitePersistAdapter writes synchronously on transition; nothing to flush.
  }

  /**
   * Refresh scheduler caps after a download-concurrency setting change.
   *
   * @param max Requested download cap; ignored when not a positive number.
   */
  updateMaxConcurrent(max: number): void {
    if (typeof max !== 'number' || max <= 0) {
      return
    }
    applyDesktopQueueConcurrency()
  }

  /**
   * Legacy `updateDownloadInfo` patched renderer-side fields on a task. The
   * kernel doesn't expose a way to patch `task.input.options` after add, so
   * the call is dropped with a debug log.
   */
  updateDownloadInfo(id: string, updates: Partial<DownloadItem>): void {
    if (Object.keys(updates).length === 0) {
      return
    }
    logger.debug('download-facade: updateDownloadInfo dropped', { id, updates })
  }
}

const sanitizePathSegment = (value: string): string =>
  value
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'Playlist'

export const downloadEngine = new DownloadFacade()
