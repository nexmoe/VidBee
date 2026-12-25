import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { resolveSubtitleLanguages } from '@vidbee/downloader-core/subtitle-languages'
import { ListInputSchema, sanitizeOutput, type Task } from '@vidbee/task-queue-legacy'
import { z } from 'zod'
import { agentSettingsSchema } from '../../compatibility/shared/agent-settings'
import { agentTaskParameters } from '../../compatibility/shared/agent-task'
import type { DownloadOptions } from '../../shared/types'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../../shared/utils/format-preferences'
import { inspectAgentEngine } from '../lib/agent-capability-host'
import { createAgentTask, getAgentTask, manageAgentTask } from '../lib/agent-management-host'
import { downloadEngine, downloadGroupKey, prepareDownloadTaskInput } from '../lib/download-facade'
import { hydrateDownloadMetadata } from '../lib/download-metadata'
import { historyManager } from '../lib/history-manager'
import { subtitleDownloadSchema } from '../lib/subtitle-download'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { settingsManager } from '../settings.compatibility'
import { call } from './party-tool-runtime'
import { defineMcpTool, mcpId, mcpLimit, mcpOffset, mcpPage, mcpWebUrl } from './tool'

/** Tasks of the gallery downloader have no download identity, so the queue cannot match a repeat. */
const GALLERY_REPEATS =
  'Posts that go through the gallery downloader are the exception: those of X, Reddit, TikTok, Threads, Pinterest, VSCO, LinkedIn and VK, Facebook photos, and Instagram posts other than reels. They get a new task each time, which keeps files already in its folder instead of fetching them again; search list_download_history for the post first to avoid a second task.'

const downloadSchema = z.object({
  url: mcpWebUrl,
  type: z
    .enum(['video', 'audio', 'subtitles'])
    .default('video')
    .describe('Defaults to video, also for posts with photos.'),
  language: subtitleDownloadSchema.shape.language.describe(
    'Select one caption language when type is subtitles.'
  ),
  title: z.string().min(1).max(200).optional(),
  format: z.string().min(1).max(500).optional(),
  audioFormat: z.enum(['mp3', 'm4a', 'wav', 'flac', 'opus', 'vorbis', 'aac', 'best']).optional(),
  audioFormatIds: z.array(mcpId).max(20).optional(),
  containerFormat: z
    .enum(['auto', 'mp4', 'mkv', 'webm', 'original'])
    .optional()
    .describe('Only used for type video. Omitted, the container from the settings applies.'),
  startTime: z
    .string()
    .regex(/^(?:\d+:){0,2}\d+(?:\.\d+)?$/)
    .optional(),
  endTime: z
    .string()
    .regex(/^(?:\d+:){0,2}\d+(?:\.\d+)?$/)
    .optional(),
  customDownloadPath: z.string().min(1).max(4096).optional(),
  customFilenameTemplate: z.string().min(1).max(300).optional(),
  tags: z.array(z.string().max(100)).max(30).optional(),
  partyIds: z
    .array(mcpId)
    .min(1)
    .max(20)
    .optional()
    .describe(
      'Party ids from find_parties. The download joins the library of each of them when it has finished. This does not choose the folder: the file goes to customDownloadPath or the general download folder, and a folder set with set_party_folder counts only for posts of linked accounts. To save any other link into the folder of a party use add_party_links instead. Not for type subtitles.'
    ),
  subtitles: agentSettingsSchema
    .pick({
      downloadSubtitles: true,
      subtitleLanguages: true,
      embedSubs: true,
      writeAutoSubs: true
    })
    .optional()
})

/** Project queue data without runtime cookie/proxy settings or arbitrary execution arguments. */
export function mcpTask(task: Readonly<Task>) {
  return {
    id: task.id,
    kind: task.kind,
    parentId: task.parentId,
    groupKey: task.groupKey,
    url: task.input.url,
    title: task.input.title,
    status: task.status,
    progress: task.progress,
    attempt: task.attempt,
    maxAttempts: task.maxAttempts,
    nextRetryAt: task.nextRetryAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    output: task.output,
    error: task.lastError
      ? { ...task.lastError, rawMessage: sanitizeOutput(task.lastError.rawMessage) }
      : null
  }
}

/** Link a download that was already admitted. A failure is reported next to the task, never instead of it. */
async function linkToParties(taskId: string, partyIds: string[], signal: AbortSignal) {
  try {
    return await call('LinkMedia', { partyIds, taskIds: [taskId], linked: true }, signal)
  } catch (error) {
    const reason = error instanceof Error ? sanitizeOutput(error.message) : 'Linking failed.'
    return {
      error: `${reason} The download itself is not affected. To add the link, call link_party_media with this task id and party ids from find_parties.`
    }
  }
}

/** Admit a media download with validated options and the same defaults as the Desktop UI. */
async function downloadMedia(input: z.output<typeof downloadSchema>, signal: AbortSignal) {
  const { partyIds, ...request } = input
  if (partyIds && input.type === 'subtitles') {
    throw new Error('partyIds needs type video or audio: a caption file is not party media')
  }
  const result = await admitMedia(request, signal)
  return partyIds && result.task
    ? { ...result, parties: await linkToParties(result.task.id, partyIds, signal) }
    : result
}

async function admitMedia(
  input: Omit<z.output<typeof downloadSchema>, 'partyIds'>,
  signal: AbortSignal
) {
  if (input.customDownloadPath && !path.isAbsolute(input.customDownloadPath)) {
    throw new Error('customDownloadPath must be an absolute path')
  }
  const settings = settingsManager.getAll()
  const queue = getDesktopTaskQueue()
  if (input.type === 'subtitles') {
    const {
      url: requested,
      type,
      title,
      language,
      format,
      customDownloadPath,
      ...mediaOptions
    } = input
    if (Object.values(mediaOptions).some((value) => value !== undefined)) {
      throw new Error(
        'Subtitle-only downloads accept url, type, title, language, format and customDownloadPath'
      )
    }
    const options = subtitleDownloadSchema.parse({ language, format })
    const url = await downloadEngine.resolveUrl(requested)
    const prepared = {
      url,
      kind: type,
      title,
      options: {
        ...options,
        origin: 'agent',
        customDownloadPath,
        languages: options.language
          ? [options.language]
          : resolveSubtitleLanguages(settings.subtitleLanguages, settings.language)
      }
    }
    signal.throwIfAborted()
    const duplicate = queue.findDuplicateDownload(prepared)
    if (duplicate) {
      return { created: false, task: mcpTask(duplicate) }
    }
    const metadata = await hydrateDownloadMetadata({ url, title }, signal)
    const id = randomUUID()
    const admitted = await queue.add({
      id,
      input: { ...prepared, title: metadata.title, thumbnail: metadata.thumbnail }
    })
    const task = queue.get(admitted.id)
    return { created: admitted.id === id, task: task ? mcpTask(task) : null }
  }
  if (input.language !== undefined) {
    throw new Error('language requires type: subtitles')
  }
  const { subtitles, language: _language, ...values } = input
  // Share-sheet links hide which post they name, so a duplicate shows only after expansion.
  const url = await downloadEngine.resolveUrl(input.url)
  const options: DownloadOptions = {
    ...values,
    url,
    type: input.type,
    origin: 'agent',
    format:
      input.format ??
      (input.type === 'audio'
        ? buildAudioFormatPreference(settings)
        : buildVideoFormatPreference(settings)),
    containerFormat:
      input.type === 'video' ? (input.containerFormat ?? settings.oneClickContainer) : undefined
  }
  signal.throwIfAborted()
  const duplicate = queue.findDuplicateDownload({
    url,
    kind: input.type,
    options: { ...options }
  })
  if (duplicate) {
    return { created: false, task: mcpTask(duplicate) }
  }
  const id = randomUUID()
  const prepared = await prepareDownloadTaskInput(id, options)
  if (subtitles) {
    prepared.options = {
      ...prepared.options,
      settings: { ...(prepared.options?.settings as object), ...subtitles }
    }
  }
  signal.throwIfAborted()
  const admitted = await queue.add({ id, input: prepared, groupKey: downloadGroupKey(options) })
  const task = queue.get(admitted.id)
  return { created: admitted.id === id, task: task ? mcpTask(task) : null }
}

/** Expose queue operations, download options, conversion, metadata and paginated history. */
export function createMcpTaskTools() {
  return [
    defineMcpTool(
      'list_tasks',
      'List downloads, conversions, transcription and model tasks. Follow nextCursor with the same filters.',
      ListInputSchema.extend({ limit: mcpLimit }),
      (input) => {
        const page = getDesktopTaskQueue().list(input)
        return { tasks: page.tasks.map(mcpTask), nextCursor: page.nextCursor }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_task',
      'Read one task, local output paths, progress, retry state, child tasks and sanitized failure logs. A download that is still reading its page has only status=starting, and one that failed there status=failed with its error.',
      z.object({ id: mcpId }),
      async ({ id }) => {
        const detail = await getAgentTask(id)
        const task = getDesktopTaskQueue().get(id)
        return { ...detail, ...(task ? mcpTask(task) : {}) }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_queue_stats',
      'Read task counts, execution capacity and running tasks per group.',
      z.object({}),
      () => getDesktopTaskQueue().stats(),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'create_task',
      'Queue video/audio from url, convert/trim/resize a completed parentId, transcribe parentId, or download an asrTier. Returns admission; poll get_task for completion. Formats and containers use saved preferences when omitted.',
      agentTaskParameters,
      (input, signal) => createAgentTask(input, signal)
    ),
    defineMcpTool(
      'download_media',
      `Queue one media URL: type video (the default), audio, or subtitles only. Video/audio support format selection, audio tracks, clipping, filenames, folders, tags and subtitle settings; anything omitted uses the saved settings, credentials, folder and file naming of the Desktop window. Pass partyIds to link the download to parties at once; parties then reports the link, and waiting counts it until the file is finished. A task.id can also be linked later with link_party_media, without waiting for completion. Use type: subtitles with optional language and format: srt (default) or vtt to fetch existing website captions without media or ASR; it also accepts title and customDownloadPath. Captions appear in the library and transcript detail; use the returned task ID as get_transcript.downloadId. Returns admission: created=false means that task already had this media. ${GALLERY_REPEATS} Poll get_task for completion and output.filePath.`,
      downloadSchema,
      downloadMedia,
      { openWorldHint: true }
    ),
    defineMcpTool(
      'download_batch',
      `Queue up to 50 media URLs serially with common options, which are those of download_media: type defaults to video, and partyIds links every download to these parties. Use type: subtitles to fetch the existing captions of many videos, for example YouTube transcripts, without media. Each result reports admission or error independently; media that a task already has is reported with created=false and not queued again. ${GALLERY_REPEATS} For the entries of a playlist use start_playlist_download, for saved posts of a mapped profile download_social_profile_items.`,
      z.object({
        urls: z.array(mcpWebUrl).min(1).max(50),
        options: downloadSchema.omit({ url: true }).optional()
      }),
      async ({ urls, options }, signal) => {
        const results: unknown[] = []
        for (const url of urls) {
          signal.throwIfAborted()
          try {
            results.push({
              url,
              ...(await downloadMedia(downloadSchema.parse({ ...options, url }), signal))
            })
          } catch (error) {
            signal.throwIfAborted()
            results.push({
              url,
              error:
                error instanceof Error ? sanitizeOutput(error.message) : 'Download admission failed'
            })
          }
        }
        return { results }
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'manage_task',
      'Pause, resume, cancel, retry, remove history, rename title, or rename a completed media file. Inspect get_task before retrying. remove retains physical files; name is required for renames.',
      z.object({
        id: mcpId,
        action: z.enum(['pause', 'resume', 'cancel', 'retry', 'remove', 'rename', 'rename_file']),
        name: z.string().min(1).max(200).optional()
      }),
      (input) => manageAgentTask(input),
      { destructiveHint: true }
    ),
    defineMcpTool(
      'configure_queue_group',
      'Set a per-group concurrency limit (1–64); null restores the shared default. Global limits are available through update_settings.',
      z.object({ groupKey: mcpId, limit: z.number().int().min(1).max(64).nullable() }),
      async ({ groupKey, limit }) => {
        await getDesktopTaskQueue().setMaxPerGroup(groupKey, limit)
        return getDesktopTaskQueue().stats()
      },
      { idempotentHint: true }
    ),
    defineMcpTool(
      'inspect_media_engine',
      'Inspect yt-dlp/FFmpeg, paginate URL formats or playlist entries, probe a completed local task, or update/repair yt-dlp. No shell commands or arbitrary flags are accepted.',
      z.object({
        action: z.enum(['status', 'formats', 'playlist', 'probe', 'update_ytdlp', 'repair_ytdlp']),
        url: mcpWebUrl.optional(),
        taskId: mcpId.optional(),
        offset: mcpOffset
      }),
      (input, signal) => inspectAgentEngine(input, signal),
      { openWorldHint: true }
    ),
    defineMcpTool(
      'list_download_history',
      'Search persisted media history by ID/title/URL, with optional status. Each download carries playlistId and batchId when it was started as part of a group; pass one of them to read only that group (start_playlist_download returns it as groupId). Logs and execution commands are omitted; local paths are included. An id is also the task id for link_party_media.',
      z.object({
        query: z.string().max(200).optional(),
        status: z
          .enum(['pending', 'downloading', 'processing', 'completed', 'error', 'cancelled'])
          .optional(),
        playlistId: mcpId.optional(),
        batchId: mcpId.optional(),
        offset: mcpOffset,
        limit: mcpLimit
      }),
      ({ query, status, playlistId, batchId, offset, limit }) => {
        const needle = query?.toLocaleLowerCase() ?? ''
        const items = historyManager
          .getHistory()
          .filter(
            (item) =>
              (!status || item.status === status) &&
              (!playlistId || item.playlistId === playlistId) &&
              (!batchId || item.batchId === batchId) &&
              `${item.id}\n${item.title}\n${item.url}`.toLocaleLowerCase().includes(needle)
          )
        return mcpPage(
          items.map(({ ytDlpCommand: _command, ytDlpLog: _log, ...item }) => item),
          offset,
          limit
        )
      },
      { readOnlyHint: true, idempotentHint: true }
    )
  ]
}
