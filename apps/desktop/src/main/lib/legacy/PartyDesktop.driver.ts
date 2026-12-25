import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { app, dialog } from 'electron'
import { PartyFailure } from '../../../shared/Parties.model'
import { settingsManager } from '../../settings.compatibility'
import { resolveBundledResourcesPath } from '../bundled-resources-path'
import { toSharedSettings } from '../command-utils'
import { getDatabaseConnection } from '../database'
import { downloadEngine } from '../download-facade'
import { ffmpegManager } from '../ffmpeg-manager'
import { galleryDlManager } from '../gallery-dl-manager'
import { historyManager } from '../history-manager'
import { installGalleryReports } from '../parties/GalleryReports'
import { observeMappingEnds } from '../parties/MappingEnds'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import { makePartyFiles } from '../parties/PartyFiles.driver'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { makePartyMapQueue } from '../parties/PartyMapQueue'
import { getDesktopTaskQueueRef } from '../queue-ref'
import { resolveDesktopDownloadDir } from '../task-queue-host'
import { thumbnailCache } from '../thumbnail-cache'
import { ytdlpManager } from '../ytdlp-manager'
import {
  previewSavedDownload,
  reconcileSavedDownloads,
  recoverSavedDownload
} from './DownloadReconciliation.entry'
import { makePartyChanges } from './PartyChanges.driver'
import { readCollection } from './PartyCollection.driver'
import { makeCuration } from './PartyCuration.driver'
import {
  makeFileMover,
  makeMediaDestinations,
  partyDestination,
  profileDestination,
  QueueRollbackFailure
} from './PartyDestinations.driver'
import { makePartyDownloads } from './PartyDownloads.driver'
import { exportPartyGraph } from './PartyExport.driver'
import { makePartyFolders } from './PartyFolders.driver'
import { makePartyLinks } from './PartyLinks.driver'
import { canMapProfile, linkedMapAccounts, makeMapQueuePort } from './PartyMapQueue.driver'
import { pathFailure } from './PartyPathFailure'
import { makeAccountPictures, makePartyPortraits } from './PartyPortrait.driver'
import { lendLibrary, partyRouteHost, subscriptionProfile } from './PartyRoutes.driver'
import { makePartyStorage } from './PartyStorage.driver'
import { endedStart, watchStarts } from './StartOutcomes.driver'

const chooseFolder = async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
  return result.canceled ? undefined : result.filePaths[0]
}

const relocate = async (from: string, to: string) => {
  const queue = getDesktopTaskQueueRef()
  await queue.relocateFileReferences(from, to)
  try {
    getDatabaseConnection()
      .sqlite.prepare('UPDATE transcripts SET source_file_path=? WHERE source_file_path=?')
      .run(to, from)
  } catch (error) {
    try {
      await queue.relocateFileReferences(to, from)
    } catch (cause) {
      throw new QueueRollbackFailure('Queue still references the staged copy', { cause })
    }
    throw error
  }
}

/** Borrow the recovered queue and its existing SQLite connection. Never start a queue on a page read. */
export const makePartyDesktop = (userData: string, closing: () => boolean): PartyDesktop => {
  const files = makePartyFiles()
  const storage = makePartyStorage(userData)
  const portraits = makePartyPortraits(() => ffmpegManager.ensureInitialized())
  const task = (id: string) => getDesktopTaskQueueRef().get(id)
  watchStarts(downloadEngine, (id) => task(id) !== undefined)
  const folders = makePartyFolders({
    root: userData,
    route: partyRouteHost(resolveDesktopDownloadDir),
    choose: chooseFolder,
    mover: makeFileMover(task, relocate)
  })
  return {
    userData,
    downloads: makePartyDownloads(userData),
    portraits,
    pictures: makeAccountPictures(portraits, thumbnailCache),
    curation: makeCuration(
      userData,
      () => ffmpegManager.ensureInitialized(),
      async () => {
        const choice = await dialog.showSaveDialog({ defaultPath: 'LoRA-stills' })
        return choice.canceled ? undefined : choice.filePath
      }
    ),
    destinations: makeMediaDestinations(userData, chooseFolder, task, relocate),
    folders: {
      ...folders,
      refresh: (db) => {
        lendLibrary(db)
        return folders.refresh(db)
      }
    },
    links: makePartyLinks(userData, () => settingsManager.getAll(), {
      resolveUrl: (url) => downloadEngine.resolveUrl(url),
      downloads: () => [...downloadEngine.getActiveDownloads(), ...historyManager.getHistory()],
      startDownload: (id, options) => downloadEngine.startDownload(id, options),
      findExistingDownload: (options) => downloadEngine.findExistingDownload(options),
      startPlaylistDownload: (options) => downloadEngine.startPlaylistDownload(options),
      endedStart,
      group: (id) => task(id)?.input.playlistId
    }),
    storage,
    mapQueue: makePartyMapQueue(
      makeMapQueuePort({
        accounts: linkedMapAccounts,
        canMap: canMapProfile,
        closing,
        engine: downloadEngine,
        file: join(userData, 'map-queue.json'),
        history: () => historyManager.getHistory()
      })
    ),
    observeMaps: observeMappingEnds,
    collection: {
      read: (job) =>
        readCollection(job, () => {
          const settings = settingsManager.getAll()
          const args = galleryDlManager.getRuntimeArgs(toSharedSettings(settings), job.url)
          const option = (flag: string) =>
            args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined
          const browser = option('--cookies-from-browser')
          const cookies = option('--cookies')
          // yt-dlp writes back to a cookie jar. Never pass an operator's file to it.
          if (job.listing === 'reels' && !browser && cookies) {
            throw PartyFailure.make({ code: 'unavailable' })
          }
          return {
            program:
              process.env.VIDBEE_COLLECTION_PYTHON?.trim() ||
              (process.platform === 'win32' ? 'python' : 'python3'),
            controller: join(
              resolveBundledResourcesPath(['party-collection']),
              'party-collection',
              'collect.py'
            ),
            destination:
              profileDestination(userData, job.url) ??
              join(
                partyDestination(userData, job.url) ??
                  (settings.downloadPath?.trim() || app.getPath('downloads')),
                'VidBeep Parties'
              ),
            ...(job.listing === 'reels'
              ? { video: ytdlpManager.getPath() }
              : job.listing === 'comments'
                ? {}
                : { gallery: galleryDlManager.getPath() }),
            ...(browser ? { browser } : cookies ? { cookies } : {})
          }
        }),
      exportGraph: Effect.flatMap(PartyChosenPath, (preset) =>
        Effect.tryPromise({
          try: async (signal) => {
            // A caller-supplied path (MCP) replaces the dialog; the window still asks.
            const target = Option.isSome(preset)
              ? preset.value
              : await dialog
                  .showSaveDialog({
                    defaultPath: 'Parties.jsonld',
                    filters: [{ name: 'JSON-LD', extensions: ['jsonld'] }]
                  })
                  .then((choice) => (choice.canceled ? undefined : choice.filePath))
            if (!target) {
              return { saved: false, nodes: 0 }
            }
            signal.throwIfAborted()
            return exportPartyGraph(userData, target, signal)
          },
          catch: (error) => pathFailure(error)
        })
      )
    },
    changes: makePartyChanges(userData),
    previewDownload: (task, paths) =>
      Effect.tryPromise({
        try: (signal) => previewSavedDownload(task, paths, signal),
        catch: () => PartyFailure.make({ code: 'unavailable' })
      }),
    recoverDownload: (task, paths) =>
      Effect.tryPromise({
        try: async () => (await recoverSavedDownload(task, undefined, paths)) !== undefined,
        catch: () => PartyFailure.make({ code: 'unavailable' })
      }),
    reconcileDownloads: reconcileSavedDownloads,
    files: {
      inspect: files.inspect,
      probe: files.probe,
      verify: files.verify,
      close: Effect.promise(files.stop)
    },
    observeReports: installGalleryReports,
    queue: {
      get: (id) => getDesktopTaskQueueRef().get(id),
      starting: (id) => downloadEngine.getPendingStart(id) !== undefined,
      list: (cursor) => getDesktopTaskQueueRef().list({ status: 'completed', limit: 48, cursor }),
      subscription: subscriptionProfile,
      observe: (complete, removed) =>
        getDesktopTaskQueueRef().subscribe((event) => {
          if (event.type === 'task-removed') {
            removed(event.taskId)
          }
          if (event.type === 'snapshot-changed' && event.task.status === 'completed') {
            complete()
          }
        })
    }
  }
}
