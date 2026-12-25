import type { BigIntStats } from 'node:fs'
import { link, lstat, mkdtemp, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as S from 'effect/Schema'
import { nativeImage } from 'electron'
import { aiStore } from '../lib/ai-store'
import { sanitizePath } from '../lib/FilesPolicy.model'
import { historyManager } from '../lib/history-manager'
import { localMediaKind } from '../lib/LocalMediaDialog.model'
import { mcpFiles } from '../lib/legacy/McpFiles.entry'
import { libraryExportPath } from '../lib/library-export'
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
    throw new Error('Expected a regular file, not a link or directory')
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

// Only a completed library record can select a target. Never take a deletion path from the caller.
async function mediaFile(downloadId: string) {
  const item = await historyManager.getHistoryById(downloadId)
  const file = item?.filePath
  if (
    !item ||
    item.id !== downloadId ||
    item.status !== 'completed' ||
    !file ||
    !S.is(absolute)(file) ||
    path.normalize(file) !== file ||
    !(localMediaKind(file) || isImage(file) || /\.(?:srt|vtt|ass|m4v|mka|ts|flv)$/i.test(file))
  ) {
    throw new Error('Choose a completed library item with a media file')
  }
  const stats = await regularFile(file)
  return {
    downloadId,
    filePath: file,
    bytes: Number(stats.size),
    revision: `${identity(stats)}-${stats.ctimeNs}`
  }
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
      'Inspect the exact local media file before irreversible deletion. Review filePath and bytes, including for local imports. Deletion also removes history, transcripts and prompt runs. In Parties the linked accounts, file links and appearance answers stay, but the file becomes unavailable there unless another copy exists.',
      S.Struct({ downloadId: id }),
      ({ downloadId }) => mediaFile(downloadId),
      read
    ),
    defineMcpSchemaTool(
      'delete_download_file',
      'Permanently delete the previewed media file and its history, transcripts and prompt runs. Supply expectedPath and revision from preview_delete_download_file and confirm=true. Links and appearance answers in Parties stay, but the file becomes unavailable there unless another copy exists; list_party_unavailable shows it. To keep the file use remove_download_history_item.',
      S.Struct({ downloadId: id, expectedPath: absolute, revision: id, confirm: S.Literal(true) }),
      async ({ downloadId, expectedPath, revision }, signal) => {
        const current = await mediaFile(downloadId)
        if (current.filePath !== expectedPath || current.revision !== revision) {
          throw new Error('File changed. Preview deletion again.')
        }
        signal.throwIfAborted()
        await removePreviewed(current.filePath, revision)
        const historyRemoved = await historyManager.removeHistoryItem(downloadId).catch(() => false)
        return { fileDeleted: true, historyRemoved }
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
