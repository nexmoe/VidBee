/**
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
 * `glitchTipEventId` remains a best-effort no-op in this iteration.
 */
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { lstat, realpath } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { resolveSubtitleLanguages } from '@vidbee/downloader-core/subtitle-languages'
import {
  downloadIdentity,
  isLibraryTaskKind,
  PRIORITY_USER,
  type Task,
  type TaskInput,
  type TaskQueueAPI
} from '@vidbee/task-queue'
import { appendCappedLog } from '../../shared/live-log'
import { getMediaTransformOperation, homeMediaTransformSchema } from '../../shared/media-transform'
import { isAudioTransformFormat } from '../../shared/media-transform-formats'
import {
  isTranscriptWorkflowSkill,
  readTranscriptWorkflowSkills,
  type TranscriptWorkflowSkill
} from '../../shared/transcript-workflow'
import type {
  AppSettings,
  DownloadItem,
  DownloadOptions,
  DownloadProgress,
  PlaylistDownloadOptions,
  PlaylistDownloadResult,
  PlaylistInfo,
  VideoInfo,
  VideoInfoCommandResult
} from '../../shared/types'
import { buildPendingDownloadItem } from '../../shared/utils/pending-download'
import { settingsManager } from '../settings'
import { scopedLoggers } from '../utils/logger'
import { cleanupDownloadPartials } from './cancelled-download-parts'
import { toSharedSettings } from './command-utils'
import { hydrateDownloadMetadata } from './download-metadata'
import { shouldSurfaceQueuedDownload } from './download-queue-events'
import { localMediaKind } from './import-local-media'
import { applyAutoVideoDownloadPath } from './path-resolver'
import { projectProgressForRenderer, projectTaskForRenderer } from './projection'
import {
  applyDesktopQueueConcurrency,
  getDesktopTaskQueue,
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

/** Capture the caption preferences used by both single and playlist tasks. */
const buildSubtitleTaskOptions = (settings: AppSettings, format = 'srt') => ({
  format,
  languages: resolveSubtitleLanguages(settings.subtitleLanguages, settings.language)
})

/** Build a queue input with canonical display metadata and the appropriate executor options. */
const buildTaskInput = (id: string, options: DownloadOptions, settings: AppSettings): TaskInput => {
  const subtitleOnly = options.type === 'subtitles'
  const transcribeFromUrl = options.type === 'audio' && options.transcribeFromUrl === true
  const downloadPath =
    options.customDownloadPath?.trim() ||
    (subtitleOnly ? path.join(settings.downloadPath, 'Exports') : settings.downloadPath || '')
  return {
    url: options.url,
    kind: options.type,
    subscriptionId: options.subscriptionId,
    // Stash renderer-fetched metadata at the canonical TaskInput slots so
    // projectTaskToLegacy round-trips them. Without these, the renderer's
    // optimistic row gets its title/thumbnail/etc. wiped the first time
    // snapshot-changed fires `download:updated` with the bare projection.
    title: options.title,
    thumbnail: options.thumbnail,
    options: {
      type: options.type,
      customDownloadPath: options.customDownloadPath || downloadPath,
      ...(subtitleOnly
        ? buildSubtitleTaskOptions(settings, options.format)
        : {
            format: options.format,
            audioFormat: options.audioFormat,
            audioFormatIds: options.audioFormatIds,
            startTime: options.startTime,
            endTime: options.endTime,
            customFilenameTemplate: options.customFilenameTemplate,
            containerFormat: options.containerFormat,
            settings: toSharedSettings(settings)
          }),
      ...(transcribeFromUrl && {
        transcribeFromUrl: true,
        format: 'bestaudio/best',
        languages: buildSubtitleTaskOptions(settings).languages,
        transcriptSkills: readTranscriptWorkflowSkills(options.transcriptSkills),
        subtitleDownloadPath: path.join(settings.downloadPath, 'Exports'),
        settings: { ...toSharedSettings(settings), downloadSubtitles: false }
      }),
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
      selectedFormat: options.selectedFormat
    }
  }
}

/** Share metadata, directory and settings preparation with callers that await queue admission. */
export const prepareDownloadTaskInput = async (
  id: string,
  options: DownloadOptions,
  subtitleSettings?: AppSettings
): Promise<TaskInput> => {
  const hydrated = await hydrateDownloadMetadata(options)
  const settings = subtitleSettings ?? settingsManager.getAll()
  const resolved =
    options.type === 'subtitles' ? hydrated : applyAutoVideoDownloadPath(hydrated, settings)
  ensureDirectoryExists(resolved.customDownloadPath)
  return buildTaskInput(id, resolved, settings)
}

class DownloadFacade extends EventEmitter {
  private subscribed = false
  /** Capped live yt-dlp output per active task. Callers that need the full tail read `queue.getTaskLog`. */
  private readonly logBuffers = new Map<string, string>()
  /** Starts that have been shown in the list but are still hydrating metadata. */
  private readonly pendingStarts = new Map<
    string,
    { cancelled: boolean; identity: string | null; transcriptSkills: Set<TranscriptWorkflowSkill> }
  >()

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
          if (!queue.isRemoving(task.id)) {
            void this.removeCancelledPartialFiles(task)
          }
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

  getVideoInfo(url: string): Promise<VideoInfo> {
    return fetchVideoInfo(url)
  }

  getVideoInfoWithCommand(url: string): Promise<VideoInfoCommandResult> {
    return fetchVideoInfoWithCommand(url)
  }

  getPlaylistInfo(url: string): Promise<PlaylistInfo> {
    return fetchPlaylistInfo(url)
  }

  // ───────────── Queue control ─────────────

  /** Admit a homepage conversion with its source and options fixed for the life of the task. */
  async startMediaTransform(request: unknown): Promise<string> {
    const { source, options } = homeMediaTransformSchema.parse(request)
    const settings = settingsManager.getAll()
    const outputDirectory = path.join(settings.downloadPath, 'Conversions')
    const type =
      options.format === 'auto'
        ? 'auto'
        : isAudioTransformFormat(options.format)
          ? 'audio'
          : 'video'
    let sourceFilePath: string | undefined
    let title: string | undefined
    let url: string
    if (source.kind === 'file') {
      if (!path.isAbsolute(source.path)) {
        throw new Error('Choose a local audio or video file')
      }
      sourceFilePath = await realpath(source.path)
      const stat = await lstat(sourceFilePath)
      if (!(localMediaKind(sourceFilePath) && stat.isFile() && stat.size > 0)) {
        throw new Error('Choose a non-empty local audio or video file')
      }
      title = path.basename(source.path)
      if (options.format !== 'auto') {
        title += ` (${options.format.toUpperCase()})`
      }
      url = pathToFileURL(sourceFilePath).href
    } else {
      url = source.url
    }

    this.subscribeOnce()
    await startDesktopTaskQueue()
    const { id } = await this.queue.add({
      id: randomUUID(),
      groupKey: 'conversion',
      input: {
        kind: 'conversion',
        url,
        title,
        options: {
          origin: 'manual',
          type,
          homeReceipt: true,
          downloadSource: source.kind === 'url',
          sourceFilePath,
          operation: getMediaTransformOperation(options),
          transform: options,
          outputDirectory,
          downloadPath: outputDirectory,
          settings:
            source.kind === 'url'
              ? {
                  ...toSharedSettings(settings),
                  downloadSubtitles: false,
                  embedThumbnail: false,
                  embedMetadata: false,
                  embedChapters: false
                }
              : undefined
        }
      }
    })
    return id
  }

  /** Reuse the link transcript and persist the additional skill before checking its readiness. */
  async startTranscriptSkill(
    id: string,
    url: string,
    skill: TranscriptWorkflowSkill
  ): Promise<string | null> {
    if (!isTranscriptWorkflowSkill(skill)) {
      throw new Error('Unsupported transcript skill')
    }
    const options: DownloadOptions = {
      url,
      type: 'audio',
      transcribeFromUrl: true,
      transcriptSkills: [skill]
    }
    const input = buildTaskInput(id, options, settingsManager.getAll())
    const duplicate = this.queue.findDuplicateDownload(input)
    if (duplicate) {
      await this.attachTranscriptSkills(duplicate.id, [skill])
      return duplicate.id
    }
    const identity = downloadIdentity(input)
    if (identity) {
      for (const [pendingId, pending] of this.pendingStarts) {
        if (!pending.cancelled && pending.identity === identity) {
          pending.transcriptSkills.add(skill)
          return pendingId
        }
      }
    }
    return this.startDownload(id, options) ? id : null
  }

  /** Add an explicit request to an existing link task and run it immediately if ready. */
  private async attachTranscriptSkills(
    id: string,
    skills: Iterable<TranscriptWorkflowSkill>
  ): Promise<void> {
    await this.queue.updateTaskOptions(id, (options) => ({
      ...options,
      transcriptSkills: [
        ...new Set([...readTranscriptWorkflowSkills(options.transcriptSkills), ...skills])
      ]
    }))
    if (this.queue.get(id)?.status === 'completed') {
      const { runRequestedTranscriptSkills } = await import('./transcript-host')
      runRequestedTranscriptSkills(id)
    }
  }

  /** Reject duplicate requests before displaying or hydrating another pending download. */
  startDownload(id: string, options: DownloadOptions): boolean {
    this.subscribeOnce()
    const settings = settingsManager.getAll()
    const input = buildTaskInput(id, options, settings)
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
    const pending = {
      cancelled: false,
      identity,
      transcriptSkills: new Set(readTranscriptWorkflowSkills(options.transcriptSkills))
    }
    this.pendingStarts.set(id, pending)
    void (async () => {
      try {
        await startDesktopTaskQueue()
        if (pending.cancelled) {
          return
        }
        const input = await prepareDownloadTaskInput(
          id,
          options,
          options.type === 'subtitles' || options.transcribeFromUrl === true ? settings : undefined
        )
        if (pending.cancelled) {
          return
        }
        if (pending.transcriptSkills.size > 0) {
          input.options = { ...input.options, transcriptSkills: [...pending.transcriptSkills] }
        }
        // Pass the renderer-generated id through so optimistic-UI rows merge
        // with the real task instead of showing as two separate entries.
        const result = await this.queue.add({
          id,
          input,
          priority: PRIORITY_USER
        })
        if (result.id !== id) {
          this.emit('download-removed', id)
          if (!pending.cancelled && pending.transcriptSkills.size > 0) {
            await this.attachTranscriptSkills(result.id, pending.transcriptSkills)
          }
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
      await cleanupDownloadPartials(task, await this.queue.getTaskLog(task.id))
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
    if (!task || (task.status !== 'failed' && task.status !== 'cancelled')) {
      return false
    }
    await this.queue.retryManual(id)
    return true
  }

  /** Queue each selected playlist entry using the requested download type. */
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

    const settings = settingsManager.getAll()
    const resolvedDownloadPath =
      options.customDownloadPath?.trim() ||
      path.join(settings.downloadPath, 'Playlists', sanitizePathSegment(playlist.title))
    ensureDirectoryExists(resolvedDownloadPath)
    const executorOptions =
      options.type === 'subtitles'
        ? buildSubtitleTaskOptions(settings, options.format)
        : {
            format: options.format,
            audioFormat: options.type === 'audio' ? options.format : undefined,
            containerFormat: options.containerFormat,
            settings: toSharedSettings(settings)
          }

    const entries: PlaylistDownloadResult['entries'] = []
    for (const entry of selected) {
      try {
        const result = await this.queue.add({
          input: {
            url: entry.url,
            kind: options.type,
            title: entry.title,
            playlistId: groupId,
            playlistIndex: entry.index,
            options: {
              ...executorOptions,
              type: options.type,
              customDownloadPath: resolvedDownloadPath,
              title: entry.title,
              playlistTitle: playlist.title,
              playlistSize: selected.length,
              origin: 'manual'
            }
          },
          priority: PRIORITY_USER,
          groupKey: `playlist:${groupId}`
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
   * Best-effort: legacy `updateDownloadInfo` was used to stamp
   * `glitchTipEventId` on a task. The kernel doesn't expose a way to patch
   * `task.input.options` after add, so we drop the call with a debug log.
   * Sentry breadcrumbs still record the event; only the per-task
   * decoration is missing.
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
