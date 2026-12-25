import * as S from 'effect/Schema'
import { historyManager } from '../lib/history-manager'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const id = S.String.check(S.isMinLength(1), S.isMaxLength(200), S.isTrimmed())
const confirm = S.Literal(true)
const read = { readOnlyHint: true, idempotentHint: true }
const destructive = { destructiveHint: true }
const warning =
  'Requires confirm=true. Also removes associated transcripts and prompt runs. Keeps media files. Linked accounts, linked files and appearance answers in Parties stay.'

function safeTitle(title: string | undefined, source: string) {
  return title === source || (title && /https?:\/\//i.test(title)) ? undefined : title
}

// History can include signed URLs, cookie sources, nested formats and raw engine diagnostics.
// Only return selected metadata, including when the host adds new fields.
async function detail(id: string) {
  const item = await historyManager.getHistoryById(id)
  if (!item || item.id !== id) {
    return null
  }
  return {
    id: item.id,
    title: safeTitle(item.title, item.url),
    type: item.type,
    status: item.status,
    taskKind: item.taskKind,
    mediaKind: item.mediaKind,
    sourceMediaKind: item.sourceMediaKind,
    filePath: item.filePath,
    savedFileName: item.savedFileName,
    downloadPath: item.downloadPath,
    fileSize: item.fileSize,
    duration: item.duration,
    downloadedAt: item.downloadedAt,
    createdAt: item.createdAt,
    startedAt: item.startedAt,
    completedAt: item.completedAt,
    subtitleStatus: item.subtitleStatus,
    subtitleLanguages: item.subtitleLanguages,
    resolvedFormatId: item.resolvedFormatId,
    playlistId: item.playlistId,
    playlistTitle: safeTitle(item.playlistTitle, item.url),
    playlistIndex: item.playlistIndex,
    playlistSize: item.playlistSize,
    batchId: item.batchId,
    fileCount: item.fileCount,
    downloadedCount: item.downloadedCount,
    skippedCount: item.skippedCount,
    failedCount: item.failedCount,
    totalSize: item.totalSize
  }
}

/** Keep host diagnostics out of replies and recheck cancellation after async schema decoding. */
async function run<T>(signal: AbortSignal, action: () => T | Promise<T>) {
  signal.throwIfAborted()
  try {
    return await action()
  } catch {
    throw new Error('History operation failed. Check current history before retrying.')
  }
}

export function createMcpHistoryTools(): DesktopMcpTool[] {
  return [
    defineMcpSchemaTool(
      'get_download_history_item',
      'Read terminal history metadata and local paths by exact ID, or null if absent. Omits URLs, logs, commands and raw errors.',
      S.Struct({ id }),
      ({ id }, signal) => run(signal, () => detail(id)),
      read
    ),
    defineMcpSchemaTool(
      'get_download_history_count',
      'Count terminal library tasks before history projection by status. Active is currently zero. Use total as expectedTotal for clear_download_history.',
      S.Record(S.String, S.Never),
      (_, signal) => run(signal, () => historyManager.getHistoryCount()),
      read
    ),
    defineMcpSchemaTool(
      'remove_download_history_item',
      `Remove one terminal record by ID. Returns whether it was removed. ${warning}`,
      S.Struct({ id, confirm }),
      ({ id }, signal) => run(signal, () => historyManager.removeHistoryItem(id)),
      destructive
    ),
    defineMcpSchemaTool(
      'remove_download_history_items',
      `Remove up to 100 terminal records by ID. Returns the number removed, counting duplicates once. ${warning}`,
      S.Struct({ ids: S.Array(id).check(S.isMinLength(1), S.isMaxLength(100)), confirm }),
      ({ ids }, signal) => run(signal, () => historyManager.removeHistoryItems([...ids])),
      destructive
    ),
    defineMcpSchemaTool(
      'remove_download_history_by_playlist',
      `Remove terminal history for one exact playlist ID. Returns the number removed. ${warning}`,
      S.Struct({ playlistId: id, confirm }),
      ({ playlistId }, signal) =>
        run(signal, () => historyManager.removeHistoryByPlaylistId(playlistId)),
      destructive
    ),
    defineMcpSchemaTool(
      'clear_download_history',
      `Clear all terminal library history. Pass the current total from get_download_history_count. The guard checks count only, not identity. ${warning}`,
      S.Struct({ expectedTotal: S.Int.check(S.isGreaterThanOrEqualTo(0)), confirm }),
      async ({ expectedTotal }, signal) => {
        const cleared = await run(signal, async () => {
          if (historyManager.getHistoryCount().total !== expectedTotal) {
            return false
          }
          await historyManager.clearHistory()
          return true
        })
        if (!cleared) {
          throw new Error(
            'History count changed. Review get_download_history_count before clearing.'
          )
        }
        return { cleared }
      },
      destructive
    )
  ]
}
