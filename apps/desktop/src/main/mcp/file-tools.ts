import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { link, lstat, mkdtemp, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Arr from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { nativeImage } from 'electron'
import { planDownloadHistoryFileDeletion } from '../../shared/DownloadFileDeletion.model'
import type { DownloadHistoryItem } from '../../shared/types'
import { aiStore } from '../lib/ai-store'
import { downloadEngine } from '../lib/download-facade'
import { sanitizePath } from '../lib/FilesPolicy.model'
import { historyManager } from '../lib/history-manager'
import { localMediaKind } from '../lib/LocalMediaDialog.model'
import { mcpFiles } from '../lib/legacy/McpFiles.entry'
import { libraryExportPath } from '../lib/library-export'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { defineMcpSchemaTool } from './tool'

const id = S.String.check(S.isBetweenLength(1, 200), S.isTrimmed())
const absolute = S.String.check(
  S.isBetweenLength(1, 4096),
  S.makeFilter(
    (value) => path.isAbsolute(value) && !value.includes('\0') && sanitizePath(value) === value
  )
)
const read = { readOnlyHint: true, idempotentHint: true }
const isImage = (file: string) => /\.(?:png|jpe?g|webp|avif|gif|bmp)$/i.test(file)

async function regularFile(file: string) {
  const stats = await lstat(file, { bigint: true })
  if (!stats.isFile()) {
    throw new Error(`Expected a regular file, not a link or directory: ${file}`)
  }
  return stats
}

// A rename updates ctime. Compare the other revision fields after claiming the directory entry.
function identity(stats: BigIntStats) {
  return [stats.dev, stats.ino, stats.birthtimeNs, stats.size, stats.mtimeNs].join('-')
}

async function removePreviewed(file: string, revision: string) {
  const folder = await mkdtemp(path.join(path.dirname(file), '.vidbee-delete-'))
  const claimed = path.join(folder, 'media')
  try {
    await rename(file, claimed)
    try {
      const stats = await regularFile(claimed)
      if (!revision.startsWith(`${identity(stats)}-`)) {
        throw new Error('File changed. Preview deletion again.')
      }
      if (!(await mcpFiles.remove(claimed))) {
        throw new Error('Could not delete the file. History retained.')
      }
    } catch (error) {
      // Restore without overwriting a new arrival. Keep the claimed file if restoration fails.
      try {
        await link(claimed, file)
        await unlink(claimed)
      } catch {
        throw new Error(
          `History retained. Could not restore the file automatically. Inspect ${claimed}`
        )
      }
      throw error
    }
  } finally {
    // Never recursively remove a directory that may hold a recovery file.
    await rmdir(folder).catch(() => undefined)
  }
}

const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
const isOwnPath = (file: string) => S.is(absolute)(file) && path.normalize(file) === file

// Only a completed library record can select a target. Never take a deletion path from the caller.
async function completedItem(downloadId: string) {
  const item = await historyManager.getHistoryById(downloadId)
  if (item?.id !== downloadId || item.status !== 'completed') {
    throw new Error('Choose a completed library item with a media file')
  }
  return item
}

function mediaPath({ filePath: file }: DownloadHistoryItem) {
  if (
    !(
      file &&
      isOwnPath(file) &&
      (localMediaKind(file) || isImage(file) || /\.(?:srt|vtt|ass|m4v|mka|ts|flv)$/i.test(file))
    )
  ) {
    throw new Error('Choose a completed library item with a media file')
  }
  return file
}

async function inspectFile(file: string) {
  const stats = await regularFile(file)
  return {
    filePath: file,
    bytes: Number(stats.size),
    revision: `${identity(stats)}-${stats.ctimeNs}`
  }
}

const mediaFile = async (downloadId: string) =>
  inspectFile(mediaPath(await completedItem(downloadId)))

/** Read what deletion would do now, with the rules of the Desktop window for files that items share. */
async function deletionPlan(downloadId: string) {
  const item = await completedItem(downloadId)
  const queue = getDesktopTaskQueue()
  const listOf = (other: string) => queue.get(other)?.output?.memberPaths
  const members = item.memberPaths ?? []
  // Single posts with several files have a list without a count.
  const counted = <T extends { id: string; fileCount?: number }>(
    record: T,
    list = listOf(record.id)
  ) => ({
    ...record,
    fileCount: Math.max(record.fileCount ?? 0, list?.length ?? 0)
  })
  const selected = counted(item, members)
  // The path of an item with several files names only one of them.
  const listed = selected.fileCount > 1 ? Arr.dedupe(members) : [mediaPath(item)]
  if (listed.length === 0) {
    throw new Error(
      `This item saved ${selected.fileCount} files, but no list of them was recorded, so this tool cannot delete them. ${item.outputDirectory ? `They are in ${item.outputDirectory}. ` : ''}To remove only the record, call remove_download_history_item.`
    )
  }
  const invalid = listed.find((file) => !isOwnPath(file))
  if (invalid !== undefined) {
    throw new Error(`Cannot delete a file without a plain absolute path: ${invalid}`)
  }
  const plan = await Effect.runPromise(
    planDownloadHistoryFileDeletion({
      selected: [selected],
      remaining: [
        ...historyManager
          .getHistory()
          .filter((other) => other.id !== downloadId)
          .map((other) => ({ ...counted(other), entryType: 'history' })),
        ...downloadEngine.getActiveDownloads().map((other) => counted(other))
      ],
      read: (other) => Effect.sync(() => (other === downloadId ? members : listOf(other)))
    })
  )
  const files: Awaited<ReturnType<typeof inspectFile>>[] = []
  const keptFiles: string[] = []
  const missingFiles: string[] = []
  for (const file of listed) {
    if (plan.keeps(selected, file)) {
      keptFiles.push(file)
      continue
    }
    try {
      files.push(await inspectFile(file))
    } catch (error) {
      if (!isMissing(error)) {
        throw error
      }
      missingFiles.push(file)
    }
  }
  const main = files.find((file) => file.filePath === item.filePath) ?? files[0]
  if (!main) {
    throw new Error(
      `${keptFiles.length > 0 ? 'Another library item or a running download uses these files, or may use them because its list of files is incomplete' : 'The files are no longer on disk'}, so there is nothing to delete. To remove only the record, call remove_download_history_item.`
    )
  }
  const state = [downloadId, files, keptFiles, missingFiles, plan.unlisted]
  return {
    files,
    preview: {
      downloadId,
      filePath: main.filePath,
      bytes: main.bytes,
      revision: createHash('sha256').update(JSON.stringify(state)).digest('hex'),
      files: files.map(({ filePath, bytes }) => ({ filePath, bytes })),
      totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
      keptFiles,
      missingFiles,
      unlistedCount: plan.unlisted,
      ...(plan.unlisted > 0 ? { outputDirectory: item.outputDirectory } : {})
    }
  }
}

/** Delete the previewed files. One that is left keeps the record, so that a second call can finish. */
async function removeAll(files: Awaited<ReturnType<typeof deletionPlan>>['files']) {
  const missing: string[] = []
  const failed: string[] = []
  for (const { filePath, revision } of files) {
    try {
      await removePreviewed(filePath, revision)
    } catch (error) {
      if (isMissing(error)) {
        missing.push(filePath)
      } else if (files.length === 1) {
        throw error
      } else {
        failed.push(`${filePath}: ${error instanceof Error ? error.message : 'Unknown error.'}`)
      }
    }
  }
  const deletedCount = files.length - missing.length - failed.length
  if (failed.length > 0) {
    throw new Error(
      `Deleted ${deletedCount} of ${files.length} files. History retained. Preview deletion again to delete the rest. Not deleted: ${failed.slice(0, 10).join('; ')}${failed.length > 10 ? `; and ${failed.length - 10} more` : ''}`
    )
  }
  return { deletedCount, missing }
}

export function createMcpFileTools() {
  return [
    defineMcpSchemaTool(
      'get_default_download_path',
      'Resolve the Desktop default download folder, including portable mode and platform fallbacks. Read get_settings for the configured folder.',
      S.Record(S.String, S.Never),
      (_, signal) => mcpFiles.defaultPath(signal),
      read
    ),
    defineMcpSchemaTool(
      'file_exists',
      'Check an absolute local path using the Desktop file service. Returns a boolean without reading file contents.',
      S.Struct({ filePath: absolute }),
      ({ filePath }, signal) => mcpFiles.exists(filePath, signal),
      read
    ),
    defineMcpSchemaTool(
      'validate_cookies_file',
      'Check a local Netscape cookie file by absolute path. Returns only valid and an optional reason. Never send cookie contents.',
      S.Struct({ filePath: absolute }),
      async ({ filePath }, signal) => {
        try {
          await regularFile(filePath)
        } catch {
          return { valid: false, reason: 'not-found' }
        }
        return mcpFiles.validate(filePath, signal)
      },
      read
    ),
    defineMcpSchemaTool(
      'open_download_file',
      'Open a completed media item in its default desktop application. Only use when the user requests a local launch.',
      S.Struct({ downloadId: id }),
      async ({ downloadId }, signal) =>
        mcpFiles.open((await mediaFile(downloadId)).filePath, signal),
      { openWorldHint: true }
    ),
    defineMcpSchemaTool(
      'preview_delete_download_file',
      'List exactly what delete_download_file would delete, without changing anything. A download can hold several files, for example an album, a post with several pictures or a collection: files names each one with its size, and totalBytes is their sum. keptFiles stay because another library item or a running download uses them, or may use them because its list of files is incomplete. missingFiles are already gone, or on a drive that is not connected. unlistedCount files were saved but not recorded; they stay in outputDirectory. An imported item names the original file of the user, not a copy. Show the user what will be deleted. Deletion also removes history, transcripts and prompt runs. In Parties the linked accounts, file links and appearance answers stay, but the files become unavailable there unless another copy exists. Next, pass filePath as expectedPath, and revision, to delete_download_file.',
      S.Struct({ downloadId: id }),
      async ({ downloadId }) => (await deletionPlan(downloadId)).preview,
      read
    ),
    defineMcpSchemaTool(
      'delete_download_file',
      'Permanently delete every file that preview_delete_download_file listed in files, then the history, transcripts and prompt runs of the download. Supply filePath from the preview as expectedPath, its revision and confirm=true. Nothing is deleted if a file changed, or if another item started to use one, since the preview. Files in keptFiles, and files that were never recorded (unlistedCount), stay on disk. If a file cannot be deleted, the history stays, and a new preview lists what is left. If historyRemoved is false, call remove_download_history_item to remove the record. Links and appearance answers in Parties stay, but the files become unavailable there unless another copy exists; list_party_unavailable shows them. To keep the files use remove_download_history_item instead.',
      S.Struct({ downloadId: id, expectedPath: absolute, revision: id, confirm: S.Literal(true) }),
      async ({ downloadId, expectedPath, revision }, signal) => {
        const { files, preview } = await deletionPlan(downloadId)
        if (preview.filePath !== expectedPath || preview.revision !== revision) {
          throw new Error(
            'File changed, or another item uses it now. Nothing was deleted. Preview deletion again.'
          )
        }
        signal.throwIfAborted()
        const { deletedCount, missing } = await removeAll(files)
        const historyRemoved = await historyManager.removeHistoryItem(downloadId).catch(() => false)
        return {
          fileDeleted: deletedCount > 0,
          deletedCount,
          keptFiles: preview.keptFiles,
          missingFiles: [...preview.missingFiles, ...missing],
          unlistedCount: preview.unlistedCount,
          historyRemoved
        }
      },
      { destructiveHint: true }
    ),
    defineMcpSchemaTool(
      'save_edited_image_copy',
      'Save an edited local PNG or JPEG beside a completed library image, using the editor’s non-overwriting numbered names. Supply the absolute path to the edited image and the desired format.',
      S.Struct({ downloadId: id, editedPath: absolute, format: S.Literals(['png', 'jpg']) }),
      async ({ downloadId, editedPath, format }, signal) => {
        const source = await mediaFile(downloadId)
        if (!(isImage(source.filePath) && /\.(?:png|jpe?g)$/i.test(editedPath))) {
          throw new Error('Choose a library image and an edited PNG or JPEG')
        }
        await regularFile(editedPath)
        signal.throwIfAborted()
        const image = nativeImage.createFromPath(editedPath)
        if (image.isEmpty()) {
          throw new Error('Cannot decode edited image')
        }
        const data = format === 'png' ? image.toPNG() : image.toJPEG(95)
        return mcpFiles.saveCopy(source.filePath, format, data, signal)
      }
    ),
    defineMcpSchemaTool(
      'export_skill_document',
      'Save a configured skill by name as a new Markdown file. Supply an optional absolute directory or use the library Exports folder.',
      S.Struct({ name: id, directory: S.optionalKey(absolute) }),
      async ({ name, directory }, signal) => {
        signal.throwIfAborted()
        const content = aiStore.exportSkillDocument(name)
        const output = await libraryExportPath(name, 'SKILL.md', directory)
        signal.throwIfAborted()
        await writeFile(output, content, { flag: 'wx' })
        return { path: output }
      }
    )
  ]
}
