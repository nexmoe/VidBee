import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isDownloadTaskKind, type Task } from '@vidbee/task-queue'
import { isExtensionSourceUrl } from '../../shared/extension-source-url'
import {
  classifyCaptionExtractError,
  type ExtensionTranscriptInput,
  type ExtensionTranscriptMode,
  type ExtensionTranscriptSnapshot,
  extensionSnapshotFromStoredTranscript
} from '../../shared/extension-transcript'
import { videoIdentityFromUrl } from '../../shared/video-identity'
import { downloadEngine } from './download-facade'
import {
  prepareExtensionRequest,
  readExtensionJsonBody,
  replyExtensionJson
} from './extension-origin'
import { peekDesktopTaskQueueRef } from './queue-ref'
import { emptyCaptionSnapshot, extractRemoteCaptions } from './remote-captions'
import { resolveTaskSourceFile } from './source-file'
import {
  cancelTranscription,
  getTranscriptStore,
  readTranscriptDetail,
  startTranscriptionForDownload
} from './transcript-host'

const PREFIX = '/extension/v1/transcript'
const TTL_MS = 30 * 60 * 1000
const MAX_JOBS = 16
const MAX_RUNNING = 2
const REQUEST_ID = /^[a-f0-9-]{36}$/i
const ACTIVE_DOWNLOAD_STATUSES = new Set([
  'pending',
  'queued',
  'downloading',
  'running',
  'processing',
  'retry-scheduled'
])

interface Job {
  cancelled: boolean
  cleanup: (() => void) | null
  downloadId: string | null
  expiresAt: number
  language: string
  mode: ExtensionTranscriptMode
  origin: string
  process: { kill: () => void } | null
  refresh: boolean
  snapshot: ExtensionTranscriptSnapshot
  sourceUrl: string
  startedDownload: boolean
  title: string
  token: string
  transcriptionTriggered: boolean
}

const jobs = new Map<string, Job>()

/** Recognize this API namespace before the GET-only dispatcher. */
export function isExtensionTranscriptPath(pathname: string): boolean {
  return pathname === PREFIX || pathname.startsWith(`${PREFIX}/`)
}

/** Bound caption or AI transcript input before starting Desktop work. */
async function readInput(req: IncomingMessage): Promise<ExtensionTranscriptInput | null> {
  let input: ExtensionTranscriptInput
  try {
    input = (await readExtensionJsonBody(req, 16_384)) as ExtensionTranscriptInput
  } catch {
    return null
  }
  if (
    !input ||
    typeof input.requestId !== 'string' ||
    !REQUEST_ID.test(input.requestId) ||
    typeof input.sourceUrl !== 'string' ||
    !isExtensionSourceUrl(input.sourceUrl)
  ) {
    return null
  }
  if (
    input.language !== undefined &&
    (typeof input.language !== 'string' || input.language.length > 64)
  ) {
    return null
  }
  if (input.refresh !== undefined && typeof input.refresh !== 'boolean') {
    return null
  }
  if (input.mode !== undefined && input.mode !== 'captions' && input.mode !== 'ai') {
    return null
  }
  if (input.title !== undefined && (typeof input.title !== 'string' || input.title.length > 2000)) {
    return null
  }
  return input
}

/** Find all persisted download tasks matching the canonical video URL identity. */
function findMatchingDownloads(sourceUrl: string): Task[] {
  const queue = peekDesktopTaskQueueRef()
  if (!queue) {
    return []
  }
  const identity = videoIdentityFromUrl(sourceUrl) ?? sourceUrl
  const matches: Task[] = []
  let cursor: string | null = null
  do {
    const page = queue.list({ limit: 200, cursor })
    matches.push(
      ...page.tasks.filter(
        (task) =>
          isDownloadTaskKind(task.kind) &&
          (videoIdentityFromUrl(task.input.url) ?? task.input.url) === identity
      )
    )
    cursor = page.nextCursor
  } while (cursor)
  matches.sort((left, right) => left.createdAt - right.createdAt)
  return matches
}

/** Look up an already persisted Desktop transcript for the same video URL. */
function findStoredTranscriptForUrl(sourceUrl: string): ExtensionTranscriptSnapshot | null {
  const matches = findMatchingDownloads(sourceUrl)
  if (matches.length === 0) {
    return null
  }
  const store = getTranscriptStore()
  for (const task of matches) {
    const record = store.getLatestForDownload(task.id)
    if (!record) {
      continue
    }
    const snapshot = extensionSnapshotFromStoredTranscript(record, {
      durationMs: task.output?.durationMs,
      title: task.input.title
    })
    if (snapshot) {
      return snapshot
    }
  }
  return null
}

/** Release listeners without cancelling durable Desktop work. */
function cleanupJobListeners(job: Job): void {
  try {
    job.cleanup?.()
  } catch {
    /* Listener teardown is best-effort. */
  }
  job.cleanup = null
}

/** Stop an in-flight extract or AI subtitle job without throwing. */
function stopJob(job: Job, cancelTasks = true): void {
  job.cancelled = true
  cleanupJobListeners(job)
  try {
    job.process?.kill()
  } catch {
    /* The child may have already exited. */
  }
  job.process = null
  if (cancelTasks && job.mode === 'ai' && job.downloadId) {
    const downloadId = job.downloadId
    void cancelTranscription(downloadId).catch(() => undefined)
    if (job.startedDownload) {
      const task = peekDesktopTaskQueueRef()?.get(downloadId)
      if (task?.status !== 'completed') {
        void downloadEngine.cancelDownload(downloadId).catch(() => undefined)
      }
    }
  }
}

/** Drop expired jobs and abort leftover children or listeners. */
function pruneJobs(): void {
  for (const [id, job] of jobs) {
    if (job.expiresAt > Date.now()) {
      continue
    }
    stopJob(job, job.mode !== 'ai')
    jobs.delete(id)
  }
}

/** Start yt-dlp caption extraction and reuse an existing Desktop transcript only when captions are absent. */
function startExtract(job: Job): void {
  void extractRemoteCaptions(job.sourceUrl, {
    language: job.language,
    onProcess: (child) => {
      job.process = child
    }
  })
    .then((snapshot) => {
      job.process = null
      if (job.cancelled) {
        return
      }
      if (snapshot.status === 'error' && snapshot.errorCode === 'noCaptions') {
        const stored = findStoredTranscriptForUrl(job.sourceUrl)
        if (stored) {
          job.snapshot = stored
          return
        }
      }
      job.snapshot = snapshot
    })
    .catch((error) => {
      job.process = null
      if (job.cancelled) {
        return
      }
      job.snapshot = {
        ...emptyCaptionSnapshot('error'),
        error: error instanceof Error ? error.message : 'Caption extract failed',
        errorCode: 'network'
      }
    })
}

/** Synchronize an extension AI transcription job with Desktop's task queue and transcript store. */
function syncAiJob(job: Job): void {
  if (job.cancelled || job.snapshot.status !== 'running' || !job.downloadId) {
    return
  }
  const queue = peekDesktopTaskQueueRef()
  if (!queue) {
    return
  }
  const task = queue.get(job.downloadId)
  if (!task) {
    return
  }
  const title = task.input.title?.trim() || job.title
  if (task.status === 'failed') {
    const message = task.lastError?.rawMessage || 'Audio download failed'
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title,
      error: message,
      errorCode: classifyCaptionExtractError(message)
    }
    cleanupJobListeners(job)
    return
  }
  if (task.status === 'cancelled') {
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title,
      error: 'Cancelled',
      errorCode: 'network'
    }
    cleanupJobListeners(job)
    return
  }
  if (task.status !== 'completed') {
    const percent =
      typeof task.progress?.percent === 'number' && Number.isFinite(task.progress.percent)
        ? Math.min(100, Math.max(0, Math.round(task.progress.percent)))
        : null
    job.snapshot = {
      ...job.snapshot,
      title,
      stage: 'downloading',
      progressPercent: percent,
      updatedAt: Date.now()
    }
    return
  }

  const detail = readTranscriptDetail(task.id)
  if (detail.record) {
    const completed = extensionSnapshotFromStoredTranscript(detail.record, {
      durationMs: task.output?.durationMs,
      title
    })
    if (completed) {
      job.snapshot = completed
      cleanupJobListeners(job)
      return
    }
  }
  if (detail.listState === 'no-speech') {
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title,
      error: 'No speech detected in this video',
      errorCode: 'noSpeech'
    }
    cleanupJobListeners(job)
    return
  }
  if (detail.listState === 'failed') {
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title,
      error: detail.error || 'AI transcription failed',
      errorCode: 'network'
    }
    cleanupJobListeners(job)
    return
  }
  if (detail.listState === 'cancelled') {
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title,
      error: 'Cancelled',
      errorCode: 'network'
    }
    cleanupJobListeners(job)
    return
  }
  if (
    detail.listState === 'queued' ||
    detail.listState === 'running' ||
    detail.listState === 'retry-scheduled'
  ) {
    job.snapshot = {
      ...job.snapshot,
      title,
      stage: detail.stage ?? detail.listState,
      progressPercent: detail.progressPercent,
      updatedAt: Date.now()
    }
    return
  }
  if (!job.transcriptionTriggered) {
    job.transcriptionTriggered = true
    job.snapshot = {
      ...job.snapshot,
      title,
      stage: 'preparing-audio',
      progressPercent: null,
      updatedAt: Date.now()
    }
    void startTranscriptionForDownload(task.id, job.refresh).catch((error) => {
      if (job.cancelled) {
        return
      }
      job.snapshot = {
        ...emptyCaptionSnapshot('error'),
        title,
        error: error instanceof Error ? error.message : 'AI transcription failed',
        errorCode: 'network'
      }
      cleanupJobListeners(job)
    })
  }
}

/** Download audio when needed and run Desktop's configured AI transcription for the extension. */
function startAiTranscript(job: Job): void {
  if (!job.refresh) {
    const stored = findStoredTranscriptForUrl(job.sourceUrl)
    if (stored) {
      job.snapshot = stored
      return
    }
  }
  const queue = peekDesktopTaskQueueRef()
  if (!queue) {
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title: job.title,
      error: 'VidBee Desktop task queue is not ready',
      errorCode: 'network'
    }
    return
  }

  const matches = findMatchingDownloads(job.sourceUrl)
  const completedWithMedia = matches.find(
    (task) => task.status === 'completed' && Boolean(resolveTaskSourceFile(task))
  )
  const activeMedia = matches.find(
    (task) => task.kind !== 'subtitles' && ACTIVE_DOWNLOAD_STATUSES.has(task.status)
  )

  const onDownloadError = (id: string, error: Error): void => {
    if (id !== job.downloadId || job.cancelled || job.snapshot.status !== 'running') {
      return
    }
    const message = error?.message || 'Audio download failed'
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title: job.title,
      error: message,
      errorCode: classifyCaptionExtractError(message)
    }
    cleanupJobListeners(job)
  }
  const onDownloadCancelled = (id: string): void => {
    if (id !== job.downloadId || job.cancelled || job.snapshot.status !== 'running') {
      return
    }
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title: job.title,
      error: 'Cancelled',
      errorCode: 'network'
    }
    cleanupJobListeners(job)
  }
  const onDownloadRemoved = (id: string): void => {
    if (id !== job.downloadId || job.cancelled || job.snapshot.status !== 'running') {
      return
    }
    const existing = findMatchingDownloads(job.sourceUrl).find(
      (task) =>
        (task.status === 'completed' && Boolean(resolveTaskSourceFile(task))) ||
        (task.kind !== 'subtitles' && ACTIVE_DOWNLOAD_STATUSES.has(task.status))
    )
    if (existing) {
      job.downloadId = existing.id
      job.startedDownload = false
      syncAiJob(job)
    }
  }
  const unsubscribeQueue = queue.subscribe((event) => {
    if (job.cancelled || job.snapshot.status !== 'running' || !job.downloadId) {
      return
    }
    const taskId = event.type === 'snapshot-changed' ? event.task.id : event.taskId
    const task = queue.get(taskId)
    if (taskId === job.downloadId || task?.parentId === job.downloadId) {
      syncAiJob(job)
    }
  })
  downloadEngine.on('download-error', onDownloadError)
  downloadEngine.on('download-cancelled', onDownloadCancelled)
  downloadEngine.on('download-removed', onDownloadRemoved)
  job.cleanup = () => {
    unsubscribeQueue()
    downloadEngine.off('download-error', onDownloadError)
    downloadEngine.off('download-cancelled', onDownloadCancelled)
    downloadEngine.off('download-removed', onDownloadRemoved)
  }

  if (completedWithMedia) {
    job.downloadId = completedWithMedia.id
    job.startedDownload = false
    job.snapshot = {
      ...job.snapshot,
      title: completedWithMedia.input.title?.trim() || job.title,
      stage: 'preparing-audio',
      progressPercent: null,
      updatedAt: Date.now()
    }
    syncAiJob(job)
    return
  }

  if (activeMedia) {
    job.downloadId = activeMedia.id
    job.startedDownload = false
    syncAiJob(job)
    return
  }

  const downloadId = `ext_ai_${Date.now()}_${randomBytes(4).toString('hex')}`
  job.downloadId = downloadId
  job.startedDownload = true
  job.snapshot = {
    ...job.snapshot,
    title: job.title,
    stage: 'downloading',
    progressPercent: null,
    updatedAt: Date.now()
  }
  const started = downloadEngine.startDownload(downloadId, {
    url: job.sourceUrl,
    type: 'audio',
    title: job.title || undefined
  })
  if (!started) {
    const fallback = findMatchingDownloads(job.sourceUrl).find(
      (task) =>
        (task.status === 'completed' && Boolean(resolveTaskSourceFile(task))) ||
        (task.kind !== 'subtitles' && ACTIVE_DOWNLOAD_STATUSES.has(task.status))
    )
    if (fallback) {
      job.downloadId = fallback.id
      job.startedDownload = false
      syncAiJob(job)
      return
    }
    job.snapshot = {
      ...emptyCaptionSnapshot('error'),
      title: job.title,
      error: 'Could not start audio download for AI subtitles',
      errorCode: 'network'
    }
    cleanupJobListeners(job)
  }
}

/** Authenticate and dispatch caption extract or AI subtitle start, polling, and cancellation. */
export async function handleExtensionTranscript(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  consumeToken: (token: string, origin: string) => boolean
): Promise<void> {
  const origin = prepareExtensionRequest(req, res)
  if (!origin) {
    return
  }
  pruneJobs()
  const token = req.headers.authorization?.replace(/^Bearer /i, '') ?? ''
  if (pathname === PREFIX && req.method === 'POST') {
    if (!consumeToken(token, origin)) {
      replyExtensionJson(res, 401, { error: 'Invalid start token' })
      return
    }
    const input = await readInput(req)
    if (!input) {
      replyExtensionJson(res, 400, { error: 'Invalid transcript input' })
      return
    }
    const mode: ExtensionTranscriptMode = input.mode === 'ai' ? 'ai' : 'captions'
    const language = mode === 'ai' ? '' : input.language?.trim() || ''
    const hashKey =
      mode === 'ai' ? `${origin}:ai:${input.sourceUrl}` : `${origin}:${input.sourceUrl}:${language}`
    const id = createHash('sha256').update(hashKey).digest('hex')
    const existing = jobs.get(id)
    const running = [...jobs.values()].filter((job) => job.snapshot.status === 'running')
    const reuseExisting =
      existing && input.refresh !== true && (mode !== 'ai' || existing.snapshot.status !== 'error')
    if (reuseExisting) {
      if (existing.mode === 'ai') {
        existing.expiresAt = Date.now() + TTL_MS
        syncAiJob(existing)
      }
      replyExtensionJson(res, 200, { id, snapshot: existing.snapshot, token: existing.token })
      return
    }
    if (!existing && (jobs.size >= MAX_JOBS || running.length >= MAX_RUNNING)) {
      replyExtensionJson(res, 429, {
        error: 'Too many caption requests. Wait for a running extract to finish.'
      })
      return
    }
    if (existing) {
      stopJob(existing)
      jobs.delete(id)
    }
    const job: Job = {
      cancelled: false,
      cleanup: null,
      downloadId: null,
      expiresAt: Date.now() + TTL_MS,
      language,
      mode,
      origin,
      process: null,
      refresh: input.refresh === true,
      snapshot: {
        ...emptyCaptionSnapshot(),
        title: input.title?.trim() || '',
        stage: mode === 'ai' ? 'downloading' : null,
        progressPercent: null
      },
      sourceUrl: input.sourceUrl,
      startedDownload: false,
      title: input.title?.trim() || '',
      token: randomBytes(32).toString('hex'),
      transcriptionTriggered: false
    }
    jobs.set(id, job)
    if (mode === 'ai') {
      startAiTranscript(job)
    } else {
      startExtract(job)
    }
    replyExtensionJson(res, 200, { id, snapshot: job.snapshot, token: job.token })
    return
  }
  const parts = pathname.slice(PREFIX.length + 1).split('/')
  const job = jobs.get(parts[0] ?? '')
  if (!job || job.origin !== origin || job.token !== token) {
    replyExtensionJson(res, 401, { error: 'Transcript session expired' })
    return
  }
  if (parts.length === 1 && req.method === 'GET') {
    job.expiresAt = Date.now() + TTL_MS
    if (job.mode === 'ai') {
      syncAiJob(job)
    }
    replyExtensionJson(res, 200, job.snapshot)
    return
  }
  if (parts.length === 2 && parts[1] === 'cancel' && req.method === 'POST') {
    stopJob(job, true)
    job.snapshot = {
      ...job.snapshot,
      status: 'error',
      error: 'Cancelled',
      errorCode: 'network',
      stage: null,
      updatedAt: Date.now()
    }
    replyExtensionJson(res, 200, job.snapshot)
    return
  }
  replyExtensionJson(res, 405, { error: 'Method not allowed' })
}

/** Stop leftover extracts when the local server shuts down. */
export function clearExtensionTranscripts(): void {
  for (const job of jobs.values()) {
    stopJob(job, false)
  }
  jobs.clear()
}
