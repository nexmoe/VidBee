import path from 'node:path'
import { OneClickContainerOption } from '@vidbee/downloader-core/format-preferences'
import * as HashSet from 'effect/HashSet'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as S from 'effect/Schema'
import { PlaylistDownloadOptions, VideoFormat } from '../../shared/types/Desktop.model'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../../shared/utils/format-preferences'
import { downloadEngine } from '../lib/download-facade'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { settingsManager } from '../settings.compatibility'
import { type DesktopMcpTool, defineMcpSchemaTool, mcpPage } from './tool'

const id = S.String.check(S.isTrimmed(), S.isMinLength(1), S.isMaxLength(200))
const url = S.String.check(S.isMaxLength(4096), S.isPattern(/^https?:\/\//i))
const page = {
  offset: S.optionalKey(S.Int.check(S.isGreaterThanOrEqualTo(0))),
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 })))
}
const read = { readOnlyHint: true, idempotentHint: true }
const lookup = { ...read, openWorldHint: true }
const index = S.Int.check(S.isGreaterThanOrEqualTo(1))
// The most a YouTube playlist can hold. The window itself has no limit.
const MAX_PLAYLIST_ENTRIES = 5000
const LISTED_PLAYLIST_ENTRIES = 100
const playlist = S.Struct({
  url,
  type: PlaylistDownloadOptions.fields.type,
  entryIds: S.optionalKey(S.Array(id).check(S.isMinLength(1), S.isMaxLength(MAX_PLAYLIST_ENTRIES))),
  startIndex: S.optionalKey(index),
  endIndex: S.optionalKey(index),
  format: S.optionalKey(S.String.check(S.isMinLength(1), S.isMaxLength(500))),
  containerFormat: S.optionalKey(OneClickContainerOption),
  customDownloadPath: S.optionalKey(S.String.check(S.isMaxLength(4096)))
})

function webUrl(value: string) {
  const parsed = new URL(value)
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Invalid media URL')
  }
  return value
}

// Keep public video and playlist identifiers without forwarding signatures or session parameters.
function publicUrl(value: string) {
  const parsed = new URL(webUrl(value))
  const query = parsed.searchParams
  const identifiers = ['v', 'list', 'index', 't'].map((key) => [key, query.get(key)] as const)
  parsed.search = ''
  parsed.hash = ''
  for (const [key, identifier] of identifiers) {
    if (identifier && /^[\w-]{1,200}$/.test(identifier)) {
      parsed.searchParams.set(key, identifier)
    }
  }
  return parsed.href
}

/** A message written here, so it carries no input or host text and may reach the agent. */
class PlaylistRequestError extends Error {}

// Schema errors can quote rejected inputs and host failures may contain full yt-dlp invocations.
function safeErrors(tool: DesktopMcpTool): DesktopMcpTool {
  return {
    definition: tool.definition,
    async execute(input, signal) {
      try {
        return await tool.execute(input, signal)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof PlaylistRequestError) {
          throw error
        }
        throw new Error(
          `${tool.definition.name} failed. Check the tool arguments and Desktop state.`
        )
      }
    }
  }
}

// yt-dlp may use null for absent fields. Select scalar metadata before decoding.
const decodeFormat = S.decodeUnknownSync(VideoFormat)
function projectFormat(format: VideoFormat) {
  return decodeFormat(
    Object.fromEntries(
      Object.entries(format).filter(
        ([key, value]) => Object.hasOwn(VideoFormat.fields, key) && value != null
      )
    )
  )
}

// The host may use the original URL as its fallback playlist ID or task title.
function publicText(value: string | undefined) {
  return typeof value === 'string' && !/https?:\/\//i.test(value) ? value : undefined
}

export function createMcpDownloadTools() {
  return [
    defineMcpSchemaTool(
      'list_active_downloads',
      'Page through the window’s active downloads, newest first. Pending metadata IDs are separate. Follow both nextOffset values. The queue is live, so restart at offset 0 if a task is missing.',
      S.Struct(page),
      ({ offset = 0, limit = 25 }) => {
        const result = mcpPage(downloadEngine.getActiveDownloads(), offset, limit)
        return {
          ...result,
          items: result.items.map(
            ({ id, title, type, status, createdAt, playlistId, playlistIndex, progress }) => ({
              id,
              title: publicText(title),
              type,
              status,
              createdAt,
              playlistId: publicText(playlistId),
              playlistIndex,
              progress: progress && {
                percent: progress.percent,
                indeterminate: progress.indeterminate
              }
            })
          ),
          pending: mcpPage(downloadEngine.pendingStartIds(), offset, limit)
        }
      },
      read
    ),
    defineMcpSchemaTool(
      'get_download_queue_status',
      'Read the window’s active and pending queue counts.',
      S.Record(S.String, S.Never),
      () => downloadEngine.getQueueStatus(),
      read
    ),
    defineMcpSchemaTool(
      'cancel_download',
      'Cancel one download by ID, including a pending metadata start. Returns false for missing IDs or failed cancellation. Partial files may be removed.',
      S.Struct({ id }),
      ({ id }, signal) => {
        signal.throwIfAborted()
        return downloadEngine.cancelDownload(id)
      },
      { destructiveHint: true }
    ),
    defineMcpSchemaTool(
      'cancel_all_downloads',
      'Cancel the current snapshot of active downloads and pending starts. Partial files may be removed. Requires explicit confirm: true.',
      S.Struct({ confirm: S.Literal(true) }),
      (_, signal) => {
        signal.throwIfAborted()
        return downloadEngine.cancelAllDownloads()
      },
      { destructiveHint: true }
    ),
    defineMcpSchemaTool(
      'resolve_download_url',
      'Expand a TikTok short link to the post it names, to read or compare it. Use it only for short links: the result keeps just the v, list, index and t query parameters, so another URL can stop working. create_task, download_media, download_batch and download_social_media expand short links themselves.',
      S.Struct({ url }),
      async ({ url }) => publicUrl(await downloadEngine.resolveUrl(webUrl(url))),
      lookup
    ),
    defineMcpSchemaTool(
      'get_video_info',
      'Read video metadata and page through formats. Set diagnostics to use the window diagnostic probe and report success without commands, logs or credentials.',
      S.Struct({ url, diagnostics: S.optionalKey(S.Boolean), ...page }),
      async ({ url, diagnostics, offset = 0, limit = 25 }) => {
        const info = diagnostics
          ? (await downloadEngine.getVideoInfoWithCommand(webUrl(url))).info
          : await downloadEngine.getVideoInfo(webUrl(url))
        if (!info) {
          return { success: false }
        }
        const formats = mcpPage(info.formats, offset, limit)
        return {
          success: true,
          id: publicText(info.id),
          title: publicText(info.title),
          uploader: publicText(info.uploader),
          duration: info.duration,
          extractor: info.extractor_key,
          viewCount: info.view_count,
          formats: { ...formats, items: formats.items.map((format) => projectFormat(format)) }
        }
      },
      lookup
    ),
    defineMcpSchemaTool(
      'get_playlist_info',
      'Inspect playlist identity and page through entry IDs and indexes for start_playlist_download.',
      S.Struct({ url, ...page }),
      async ({ url, offset = 0, limit = 25 }) => {
        const info = await downloadEngine.getPlaylistInfo(webUrl(url))
        const entries = mcpPage(info.entries, offset, limit)
        return {
          id: publicText(info.id),
          title: publicText(info.title),
          entryCount: info.entryCount,
          ...entries,
          items: entries.items.map(({ id, title, index, mediaKind }) => ({
            id: publicText(id),
            title: publicText(title),
            index,
            mediaKind
          }))
        }
      },
      lookup
    ),
    defineMcpSchemaTool(
      'start_playlist_download',
      `Queue a playlist, or a part of it, as one group. Without a selection the whole playlist is queued; get_playlist_info gives its entryCount. For a part pass entryIds from get_playlist_info, or an inclusive one-based startIndex and endIndex. One call queues at most ${MAX_PLAYLIST_ENTRIES} entries, and every call makes a new group, so do not split a playlist that fits in one call. Omitted, format and containerFormat (type video only) follow the saved settings of the Desktop window. customDownloadPath must be absolute. totalCount is the number of selected entries, queuedCount the number of new downloads and existingCount the number whose media a task already had, so that nothing new was queued for them; if the two add up to less than totalCount, the rest could not be queued. entries lists the first ${LISTED_PLAYLIST_ENTRIES} downloads; created=false marks one that a task already had. To follow all new downloads call list_tasks with groupKey "playlist:" plus groupId (entries whose mediaKind is recording share another group and are missing there), or list_download_history with playlistId set to groupId for the finished ones; existing downloads stay in the group of their first request. Each downloadId is a task id for get_task and link_party_media. Queueing thousands of entries can take minutes, and Desktop may not answer meanwhile. If your client gave up on the call, call again with the same options once Desktop answers: nothing is queued twice.`,
      playlist,
      async ({ url, entryIds, startIndex, endIndex, customDownloadPath, ...options }, signal) => {
        signal.throwIfAborted()
        const ranged = startIndex !== undefined && endIndex !== undefined
        if (
          entryIds || !ranged
            ? startIndex !== undefined || endIndex !== undefined
            : endIndex < startIndex || endIndex - startIndex >= MAX_PLAYLIST_ENTRIES
        ) {
          throw new PlaylistRequestError(
            `Invalid playlist selection. Pass entryIds, or startIndex and endIndex together spanning at most ${MAX_PLAYLIST_ENTRIES} positions, or none of them.`
          )
        }
        if (
          customDownloadPath !== undefined &&
          (!path.isAbsolute(customDownloadPath) || customDownloadPath.includes('\0'))
        ) {
          throw new PlaylistRequestError(
            'Invalid destination. customDownloadPath must be absolute.'
          )
        }
        const chosen = HashSet.fromIterable(entryIds ?? [])
        const settings = settingsManager.getAll()
        const video = options.type === 'video'
        const result = await downloadEngine.startSelectedPlaylistDownload(
          {
            type: options.type,
            format:
              options.format ??
              (video ? buildVideoFormatPreference(settings) : buildAudioFormatPreference(settings)),
            containerFormat: video
              ? (options.containerFormat ?? settings.oneClickContainer)
              : undefined,
            url: webUrl(url),
            customDownloadPath,
            ...(entryIds ? { entryIds: [...entryIds] } : { startIndex, endIndex })
          },
          (entries) => {
            // Reading a long playlist takes a while. Queue nothing for a caller that has gone.
            signal.throwIfAborted()
            // Filter the same snapshot the host queues. Unresolvable entries leave gaps.
            const selected = entries.filter((entry) =>
              entryIds
                ? HashSet.has(chosen, entry.id)
                : !ranged || (entry.index >= startIndex && entry.index <= endIndex)
            )
            if (selected.length > MAX_PLAYLIST_ENTRIES) {
              throw new PlaylistRequestError(
                `This selects ${selected.length} entries; one call queues at most ${MAX_PLAYLIST_ENTRIES}. Pass startIndex and endIndex, or entryIds from get_playlist_info.`
              )
            }
            return selected
          }
        )
        // The queue answers media that it already has with the task of the first request. That task
        // keeps its own group, so nobody finds it under this one.
        const queue = getDesktopTaskQueue()
        const seen = MutableHashSet.empty<string>()
        const downloads = result.entries.map(({ downloadId, entryId, title, index }) => {
          const task = queue.get(downloadId)
          const created =
            !MutableHashSet.has(seen, downloadId) &&
            (task === undefined || task.input.playlistId === result.groupId)
          MutableHashSet.add(seen, downloadId)
          return {
            downloadId,
            entryId: publicText(entryId),
            title: publicText(title),
            index,
            created
          }
        })
        const queuedCount = downloads.filter((download) => download.created).length
        return {
          groupId: result.groupId,
          playlistId: publicText(result.playlistId),
          playlistTitle: publicText(result.playlistTitle),
          type: result.type,
          totalCount: result.totalCount,
          startIndex: result.startIndex,
          endIndex: result.endIndex,
          queuedCount,
          existingCount: downloads.length - queuedCount,
          entries: downloads.slice(0, LISTED_PLAYLIST_ENTRIES)
        }
      },
      { openWorldHint: true }
    )
  ].map(safeErrors)
}
