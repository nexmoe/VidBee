import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { MAX_GALLERY_REPORT_PATHS } from '@vidbee/downloader-core/GalleryDlExecutorHost.service'
import type { Task } from '@vidbee/task-queue/Task.model'
import type { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Option from 'effect/Option'
import { deviceFromStamp, probePhysicalFile } from '../parties/PartyFilesNode'

export const instagramDownloadKey = (url: string, category: string, count: number): string =>
  JSON.stringify(['instagram', url, category, count])

export const browserDownloadKey = (url: string, itemId: string): string =>
  JSON.stringify(['browser', url, itemId])

const restorationKey = (task: Readonly<Task>): string | undefined => {
  const options = task.input.options
  if (typeof options?.onlyFansProfile === 'string' && typeof options.onlyFansMediaId === 'string') {
    return browserDownloadKey(options.onlyFansProfile, options.onlyFansMediaId)
  }
  if (
    task.kind === 'instagram-profile-category' &&
    typeof options?.batchCategory === 'string' &&
    typeof options.expectedAssetCount === 'number'
  ) {
    return instagramDownloadKey(task.input.url, options.batchCategory, options.expectedAssetCount)
  }
  return undefined
}

const sameCompletion = (a: Readonly<Task> | undefined, b: Readonly<Task>): boolean =>
  a?.status === 'completed' &&
  a.createdAt === b.createdAt &&
  a.enteredStatusAt === b.enteredStatusAt &&
  a.updatedAt === b.updatedAt &&
  a.output?.filePath === b.output?.filePath

type State = 'present' | 'missing' | 'unavailable'
export interface IndexedPath {
  readonly path: string
  readonly stamp: string | null
}
const maxMemberPaths = MAX_GALLERY_REPORT_PATHS

/** A session cache of path observations. The worker only reads the queue and filesystem. */
export const makeDownloadReconciliation = (probe = probePhysicalFile) => {
  const devices = MutableHashMap.empty<string, bigint>()
  const known = MutableHashMap.empty<string, { task: Readonly<Task>; state: State }>()
  const bySource = MutableHashMap.empty<string, MutableHashSet.MutableHashSet<string>>()
  let cursor: string | null = null
  let initialPass = false

  const inspect = async (
    task: Readonly<Task>,
    home: string,
    signal?: AbortSignal,
    indexedPaths: readonly IndexedPath[] = []
  ): Promise<State> => {
    const output = task.output
    if (task.status !== 'completed' || !output?.filePath || output.size <= 0) {
      return 'unavailable'
    }
    // A social manifest is a receipt. It cannot prove that even one original still exists.
    const primary =
      output.filePath === output.collectionSummary?.manifestPath ? [] : [output.filePath]
    const stamped = MutableHashMap.empty<string, bigint>()
    for (const { path, stamp } of indexedPaths.slice(0, maxMemberPaths)) {
      const device = deviceFromStamp(stamp)
      if (device !== undefined) {
        MutableHashMap.set(stamped, path, device)
      }
    }
    const legacyGallery =
      task.kind === 'instagram-profile-category' ||
      primary.length === 0 ||
      (output.fileCount ?? 0) > 1
    const members =
      output.memberPaths ?? (legacyGallery ? indexedPaths.map(({ path }) => path) : [])
    const candidates = [
      ...MutableHashSet.fromIterable([...primary, ...members.slice(0, maxMemberPaths)])
    ]
    let uncertain = candidates.length === 0 || (output.fileCount ?? 0) > candidates.length
    for (const path of candidates) {
      if (signal !== undefined) {
        await delay(20, undefined, { signal })
      }
      const expected =
        Option.getOrUndefined(MutableHashMap.get(devices, path)) ??
        Option.getOrUndefined(MutableHashMap.get(stamped, path))
      const result = await probe(path, expected, home)
      if (result.state === 'missing') {
        return 'missing'
      }
      if (result.state !== 'present') {
        uncertain = true
      } else if (expected === undefined || expected === result.device) {
        // Another number may be the same drive after a restart, or a stray file in the
        // empty mount folder of an unplugged one. Never let it confirm a later deletion.
        MutableHashMap.set(devices, path, result.device)
      }
    }
    return uncertain ? 'unavailable' : 'present'
  }

  const step = async (
    queue: TaskQueueAPI,
    home: string,
    signal: AbortSignal,
    indexedPaths: (task: Readonly<Task>) => Promise<readonly IndexedPath[]>
  ): Promise<void> => {
    const page = queue.list({ status: 'completed', limit: 8, cursor })
    for (const task of page.tasks) {
      signal.throwIfAborted()
      const key = restorationKey(task)
      if (key === undefined) {
        continue
      }
      const paths = await indexedPaths(task)
      const state = await inspect(task, home, signal, paths)
      if (!sameCompletion(queue.get(task.id), task)) {
        continue
      }
      MutableHashMap.set(known, task.id, { task, state })
      let ids = Option.getOrUndefined(MutableHashMap.get(bySource, key))
      if (ids === undefined) {
        ids = MutableHashSet.empty<string>()
        MutableHashMap.set(bySource, key, ids)
      }
      MutableHashSet.add(ids, task.id)
    }
    cursor = page.nextCursor
    if (cursor === null) {
      initialPass = true
    }
  }

  const isMissing = (queue: Pick<TaskQueueAPI, 'get'>, key: string): boolean => {
    const ids = Option.getOrUndefined(MutableHashMap.get(bySource, key))
    if (!initialPass || ids === undefined) {
      return false
    }
    let missing = false
    for (const id of ids) {
      const observed = Option.getOrUndefined(MutableHashMap.get(known, id))
      if (observed === undefined || !sameCompletion(queue.get(id), observed.task)) {
        MutableHashSet.remove(ids, id)
        MutableHashMap.remove(known, id)
      } else if (observed.state === 'missing') {
        missing = true
      } else {
        return false
      }
    }
    return missing
  }
  return { inspect, step, isMissing }
}

export const downloadReconciliation = makeDownloadReconciliation()

const pendingRestorations = MutableHashSet.empty<string>()

const replacementId = (task: Readonly<Task>): string =>
  `restore_${createHash('sha256')
    .update(JSON.stringify([task.id, task.createdAt, task.enteredStatusAt]))
    .digest('hex')}`

/** Inspect the same deterministic slot as restoreMissingDownload without reserving it. */
export const recoverySlot = (queue: Pick<TaskQueueAPI, 'get'>, task: Readonly<Task>) => {
  const id = replacementId(task)
  if (MutableHashSet.has(pendingRestorations, id)) {
    return 'queued'
  }
  const existing = queue.get(id)
  if (!existing || existing.status === 'cancelled') {
    return 'eligible'
  }
  if (existing.status === 'completed') {
    return 'replaced'
  }
  return existing.status === 'failed' ? 'failed' : 'queued'
}

/** Follow completed replacements so a later deletion can recover again without erasing an earlier completion. */
export const restoreMissingDownload = async (
  queue: Pick<TaskQueueAPI, 'get' | 'add' | 'retryManual'>,
  original: Readonly<Task>,
  inspect: (task: Readonly<Task>) => Promise<State>,
  options?: Task['input']['options']
): Promise<string | undefined> => {
  let task = original
  for (let depth = 0; depth < 128; depth += 1) {
    if (task.status !== 'completed' || (await inspect(task)) !== 'missing') {
      return undefined
    }
    if (!sameCompletion(queue.get(task.id), task)) {
      return undefined
    }
    const id = replacementId(task)
    const existing = queue.get(id)
    if (existing?.status === 'completed') {
      task = existing
      continue
    }
    if (MutableHashSet.has(pendingRestorations, id)) {
      return undefined
    }
    if (existing !== undefined && existing.status !== 'failed' && existing.status !== 'cancelled') {
      return undefined
    }
    MutableHashSet.add(pendingRestorations, id)
    try {
      if (existing !== undefined) {
        await queue.retryManual(id, { ...existing.input.options, ...options })
        return id
      }
      const enqueued = await queue.add({
        id,
        input: {
          ...task.input,
          options: { ...task.input.options, ...options, recoveryOf: task.id }
        },
        groupKey: task.groupKey,
        priority: task.priority,
        maxAttempts: task.maxAttempts
      })
      return enqueued.id
    } finally {
      MutableHashSet.remove(pendingRestorations, id)
    }
  }
  return undefined
}
