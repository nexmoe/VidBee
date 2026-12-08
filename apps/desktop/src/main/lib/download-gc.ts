import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDownloadTaskKind, isLibraryTaskKind, type Task } from '@vidbee/task-queue'
import {
  loadChunkManifest,
  manifestWorkKey,
  readTranscriptionOptions,
  sourceFingerprint,
  transcriptionPartials
} from '@vidbee/transcription'
import { app } from 'electron'
import { cleanupDownloadPartials } from './cancelled-download-parts'
import { deleteTranscriptsForDownload, stopTranscriptWorkForDownload } from './transcript-host'

/** Identify older Cloud checkpoints whose directory hash is their only owner information. */
function legacyCloudCheckpoint(task: Task): string | undefined {
  const options = readTranscriptionOptions(task.input)
  if (options?.provider !== 'cloud') {
    return undefined
  }
  try {
    return manifestWorkKey(
      task.id,
      sourceFingerprint(options.sourceFilePath),
      `cloud-v1:${options.cloudModelId}`
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
  return undefined
}

/** Read a checkpoint owner, with compatibility for existing local manifests. */
async function checkpointOwner(directory: string): Promise<string | undefined> {
  try {
    return await readFile(join(directory, 'task-id'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
  return loadChunkManifest(join(directory, 'chunks.json'))?.key.taskId
}

/** Reclaim local and Cloud checkpoints after their transcription workers have exited. */
async function collectTranscriptionCheckpoints(
  ids: ReadonlySet<string>,
  legacyNames: ReadonlySet<string>
): Promise<void> {
  if (ids.size === 0) {
    return
  }
  const root = join(app.getPath('userData'), 'transcript-work', 'vidbee-transcript')
  const entries = await readdir(root, { withFileTypes: true }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
    return []
  })
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue
    }
    const directory = join(root, entry.name)
    if (legacyNames.has(entry.name) || ids.has((await checkpointOwner(directory)) ?? '')) {
      await rm(directory, { recursive: true, force: true })
    }
  }
  for (const id of ids) {
    transcriptionPartials.clear(id)
  }
}

/** Reclaim per-download state while the queue still reserves the task IDs and retains logs. */
export async function collectRemovedDownloads(
  tasks: readonly Task[],
  readLog: (id: string) => Promise<string | null>,
  removeFile?: () => Promise<void>
): Promise<void> {
  const downloadIds = new Set(
    tasks.filter((task) => isLibraryTaskKind(task.kind)).map(({ id }) => id)
  )
  const { deleteAgentVideo, stopAgentRunsForVideos } = await import('./agent-chat-runner')
  await Promise.all([
    stopAgentRunsForVideos(downloadIds),
    ...[...downloadIds].map(stopTranscriptWorkForDownload)
  ])
  const transcription = tasks.filter((task) => task.kind === 'transcription')
  const legacyNames = new Set(
    transcription.map(legacyCloudCheckpoint).filter((name) => name !== undefined)
  )
  await removeFile?.()
  for (const id of downloadIds) {
    await deleteAgentVideo(id)
    deleteTranscriptsForDownload(id)
  }
  for (const task of tasks) {
    if (isDownloadTaskKind(task.kind) && task.kind !== 'subtitles') {
      await cleanupDownloadPartials(task, await readLog(task.id))
    }
  }
  await collectTranscriptionCheckpoints(new Set(transcription.map((task) => task.id)), legacyNames)
}
