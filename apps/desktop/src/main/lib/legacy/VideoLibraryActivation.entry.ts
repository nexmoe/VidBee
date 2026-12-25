import { createHash, randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as S from 'effect/Schema'
import { app } from 'electron'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { getDatabaseConnection } from '../database'
import { carry, tryHost } from '../MediaFiles.driver'
import { markdownWithEmbeddedImages } from '../markdown-export'
import { peekDesktopTaskQueueRef } from '../queue-ref'
import { sourceFilesLayer } from '../SourceFiles.layer'
import { resolveLegacySocialMediaFile } from '../social-media-file'
import { videoLibraryLayer } from '../VideoLibrary.layer'
import { VideoLegacyResultRow } from '../VideoLibraryResults.model'
import { parseNativeVideoManifest } from './JsonSyntaxHost.entry'
import { partyFolders } from './PartyDestinations.driver'
import { makeLegacyVideoLibraryHost } from './VideoLibraryHost.entry'

const observe = <A>(read: () => A) =>
  Effect.try({ try: read, catch: (original) => carry('library.host', original) })

/** Bind primitive capabilities lazily; queue, DB and chat store remain caller owned. */
export const makeVideoLibraryActivation = () => {
  const paths = Effect.runSync(Path.Path.pipe(Effect.provide(Path.layer)))
  const refused = (message: string) => carry('library.refused', new Error(message))
  return makeLegacyVideoLibraryHost({
    layer: (relocated) =>
      Layer.mergeAll(
        sourceFilesLayer({
          exists: fs.existsSync,
          size: (file) => fs.statSync(file).size,
          extension: path.extname,
          join: path.join,
          social: (task) => observe(() => resolveLegacySocialMediaFile(task))
        }),
        videoLibraryLayer({
          grouping: {
            paths,
            exists: fs.existsSync,
            isFile: (file) => fs.lstatSync(file).isFile(),
            isDirectory: (file) => fs.lstatSync(file).isDirectory(),
            link: fs.linkSync,
            mkdir: (directory) => {
              fs.mkdirSync(directory, { recursive: true })
            },
            names: fs.readdirSync,
            rmdir: fs.rmdirSync,
            unlink: fs.unlinkSync,
            refused,
            relocated
          },
          publication: {
            paths,
            digest: (text) => createHash('sha256').update(text).digest('hex'),
            exists: fs.existsSync,
            isFile: (file) => fs.lstatSync(file).isFile(),
            isoDate: (timestamp) => new Date(timestamp).toISOString(),
            parse: (text) => observe(() => parseNativeVideoManifest(text)),
            read: (file) => fs.readFileSync(file, 'utf8'),
            rename: fs.renameSync,
            unlink: fs.unlinkSync,
            uuid: randomUUID,
            write: (file, text) => fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' }),
            refused
          }
        })
      ),
    synchronization: {
      paths,
      queue: () => {
        const queue = peekDesktopTaskQueueRef()
        return queue === null
          ? undefined
          : {
              get: (id) => queue.get(id),
              relocate: (from, to) =>
                tryHost('library.relocate', () =>
                  Promise.resolve(queue.relocateFileReferences(from, to))
                )
            }
      },
      root: () => settingsManager.get('downloadPath'),
      folders: () => partyFolders(app.getPath('userData')),
      realpath: fs.realpathSync,
      database: () => {
        const { sqlite } = getDatabaseConnection()
        return {
          running: (id) =>
            sqlite
              .prepare(`SELECT 1 FROM agent_runs r JOIN agent_threads t ON t.id = r.thread_id
    WHERE t.download_id = ? AND json_extract(r.data, '$.status') = 'running' LIMIT 1`)
              .get(id),
          relocateTranscript: (from, to) => {
            sqlite
              .prepare('UPDATE transcripts SET source_file_path = ? WHERE source_file_path = ?')
              .run(to, from)
          }
        }
      },
      saved: (downloadId, skill, file) =>
        scopedLoggers.ai.info('Saved video skill Markdown', { downloadId, skill, file })
    },
    results: {
      task: (id) => observe(() => peekDesktopTaskQueueRef()?.get(id)),
      markdown: (text, threadId) =>
        tryHost('library.markdown', () =>
          Promise.resolve(markdownWithEmbeddedImages(text, threadId))
        )
    },
    backfill: {
      queue: () => peekDesktopTaskQueueRef() ?? undefined,
      store: () => import('../agent-chat-store'),
      database: () => {
        const { sqlite } = getDatabaseConnection()
        return {
          rows: (id) =>
            S.decodeUnknownSync(S.Array(VideoLegacyResultRow))(
              sqlite
                .prepare(`SELECT download_id, prompt_id, text, updated_at FROM transcript_prompt_runs
      WHERE download_id = ? AND status = 'completed' AND text != ''`)
                .all(id)
            )
        }
      },
      warn: (error) => scopedLoggers.ai.warn('Video library backfill failed', { error })
    },
    warn: (downloadId, error) =>
      scopedLoggers.ai.warn('Video folder/Markdown save failed; retrying on next startup', {
        downloadId,
        error
      })
  })
}
