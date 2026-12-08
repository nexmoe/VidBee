/**
 * TaskStore — in-memory authoritative index of Task records, indexed by id,
 * parentId, completed media URL, groupKey, and status. Only the orchestrator
 * writes here; consumers receive read-only snapshots.
 */
import {
  isMediaTaskKind,
  type Task,
  type TaskKind,
  type TaskQueueStats,
  type TaskSnapshot,
  type TaskStatus
} from '../types'

const STATUSES: readonly TaskStatus[] = [
  'queued',
  'running',
  'processing',
  'paused',
  'retry-scheduled',
  'completed',
  'failed',
  'cancelled'
]

/** Compare two tasks in canonical store order (createdAt ascending, then id ascending). */
const compareTasks = (a: Task, b: Task): number => {
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Return the normalized media URL key for completed media tasks, or null when not indexable. */
const completedMediaUrlKey = (task: Task): string | null => {
  if (task.status !== 'completed' || !isMediaTaskKind(task.kind)) {
    return null
  }
  const url = task.input.url?.trim()
  return url ? url : null
}

export class TaskStore {
  private readonly byId = new Map<string, Task>()
  private readonly byGroup = new Map<string, Set<string>>()
  private readonly byParent = new Map<string, Set<string>>()
  private readonly byCompletedMediaUrl = new Map<string, Set<string>>()
  private readonly byStatus = new Map<TaskStatus, Set<string>>()
  private sortedAll: Task[] | null = null
  private sortedIndexById: Map<string, number> | null = null

  constructor() {
    for (const s of STATUSES) {
      this.byStatus.set(s, new Set())
    }
  }

  has(id: string): boolean {
    return this.byId.has(id)
  }

  get(id: string): Readonly<Task> | undefined {
    return this.byId.get(id)
  }

  /** O(1) check for whether any completed media task matches the normalized URL. */
  hasCompletedMediaUrl(url: string): boolean {
    const key = url.trim()
    if (!key) {
      return false
    }
    const bucket = this.byCompletedMediaUrl.get(key)
    return Boolean(bucket && bucket.size > 0)
  }

  /** Insert a new task. Throws if id already exists. */
  insert(task: Task): void {
    if (this.byId.has(task.id)) {
      throw new Error(`TaskStore: duplicate id ${task.id}`)
    }
    this.byId.set(task.id, task)
    this.bucket(this.byGroup, task.groupKey).add(task.id)
    if (task.parentId) {
      this.bucket(this.byParent, task.parentId).add(task.id)
    }
    const mediaUrl = completedMediaUrlKey(task)
    if (mediaUrl) {
      this.bucket(this.byCompletedMediaUrl, mediaUrl).add(task.id)
    }
    this.byStatus.get(task.status)!.add(task.id)
    if (this.sortedAll && this.sortedIndexById) {
      const last = this.sortedAll[this.sortedAll.length - 1]
      if (!last || compareTasks(last, task) < 0) {
        this.sortedIndexById.set(task.id, this.sortedAll.length)
        this.sortedAll.push(task)
      } else {
        this.sortedAll = null
        this.sortedIndexById = null
      }
    }
  }

  /**
   * Replace the existing record. Maintains index consistency for status,
   * groupKey, parentId, and completed media URL transitions. Throws if the id is missing.
   */
  update(next: Task): void {
    const prev = this.byId.get(next.id)
    if (!prev) {
      throw new Error(`TaskStore: missing id ${next.id}`)
    }
    if (prev.status !== next.status) {
      this.byStatus.get(prev.status)?.delete(prev.id)
      this.byStatus.get(next.status)?.add(next.id)
    }
    if (prev.groupKey !== next.groupKey) {
      this.unbucket(this.byGroup, prev.groupKey, prev.id)
      this.bucket(this.byGroup, next.groupKey).add(next.id)
    }
    if (prev.parentId !== next.parentId) {
      if (prev.parentId) {
        this.unbucket(this.byParent, prev.parentId, prev.id)
      }
      if (next.parentId) {
        this.bucket(this.byParent, next.parentId).add(next.id)
      }
    }
    const prevUrl = completedMediaUrlKey(prev)
    const nextUrl = completedMediaUrlKey(next)
    if (prevUrl !== nextUrl) {
      if (prevUrl) {
        this.unbucket(this.byCompletedMediaUrl, prevUrl, prev.id)
      }
      if (nextUrl) {
        this.bucket(this.byCompletedMediaUrl, nextUrl).add(next.id)
      }
    }
    this.byId.set(next.id, next)
    if (this.sortedAll && this.sortedIndexById) {
      if (prev.createdAt === next.createdAt) {
        const idx = this.sortedIndexById.get(next.id)
        if (idx !== undefined) {
          this.sortedAll[idx] = next
        }
      } else {
        this.sortedAll = null
        this.sortedIndexById = null
      }
    }
  }

  /** Remove a record (used by removeFromHistory). */
  remove(id: string): boolean {
    const prev = this.byId.get(id)
    if (!prev) {
      return false
    }
    this.byId.delete(id)
    this.byStatus.get(prev.status)?.delete(id)
    this.unbucket(this.byGroup, prev.groupKey, id)
    if (prev.parentId) {
      this.unbucket(this.byParent, prev.parentId, id)
    }
    const prevUrl = completedMediaUrlKey(prev)
    if (prevUrl) {
      this.unbucket(this.byCompletedMediaUrl, prevUrl, id)
    }
    this.sortedAll = null
    this.sortedIndexById = null
    return true
  }

  snapshot(id: string): TaskSnapshot | undefined {
    const t = this.byId.get(id)
    return t ? { task: t } : undefined
  }

  /** Build and cache the canonically sorted list of all tasks. */
  private ensureSortedAll(): { items: Task[]; indexById: Map<string, number> } {
    if (this.sortedAll && this.sortedIndexById) {
      return { items: this.sortedAll, indexById: this.sortedIndexById }
    }
    const items = Array.from(this.byId.values()).sort(compareTasks)
    const indexById = new Map<string, number>()
    for (let i = 0; i < items.length; i++) {
      indexById.set(items[i]!.id, i)
    }
    this.sortedAll = items
    this.sortedIndexById = indexById
    return { items, indexById }
  }

  list(opts?: {
    query?: string
    kind?: TaskKind
    status?: TaskStatus
    groupKey?: string
    parentId?: string
    limit?: number
    cursor?: string | null
  }): { tasks: Task[]; nextCursor: string | null } {
    const query = opts?.query?.trim().toLocaleLowerCase()
    const limit = opts?.limit ?? 100

    // Fast path: unfiltered list slices the cached sorted array in O(limit).
    if (!(opts?.status || opts?.groupKey || opts?.parentId || opts?.kind || query)) {
      const { items, indexById } = this.ensureSortedAll()
      let startIdx = 0
      if (opts?.cursor) {
        const found = indexById.get(opts.cursor)
        startIdx = found === undefined ? 0 : found + 1
      }
      const slice = items.slice(startIdx, startIdx + limit)
      const nextCursor =
        startIdx + slice.length < items.length && slice.length > 0
          ? slice[slice.length - 1]!.id
          : null
      return { tasks: slice, nextCursor }
    }

    // Pick the smallest indexed bucket as the candidate set.
    let candidates: Iterable<string> = this.byId.keys()
    let bestSize = this.byId.size
    if (opts?.parentId) {
      const bucket = this.byParent.get(opts.parentId)
      if (!bucket || bucket.size === 0) {
        return { tasks: [], nextCursor: null }
      }
      candidates = bucket
      bestSize = bucket.size
    }
    if (opts?.groupKey) {
      const bucket = this.byGroup.get(opts.groupKey)
      if (!bucket || bucket.size === 0) {
        return { tasks: [], nextCursor: null }
      }
      if (bucket.size < bestSize) {
        candidates = bucket
        bestSize = bucket.size
      }
    }
    if (opts?.status) {
      const bucket = this.byStatus.get(opts.status)
      if (!bucket || bucket.size === 0) {
        return { tasks: [], nextCursor: null }
      }
      if (bucket.size < bestSize) {
        candidates = bucket
        bestSize = bucket.size
      }
    }

    const all: Task[] = []
    for (const id of candidates) {
      const t = this.byId.get(id)
      if (!t) {
        continue
      }
      if (opts?.status && t.status !== opts.status) {
        continue
      }
      if (opts?.groupKey && t.groupKey !== opts.groupKey) {
        continue
      }
      if (opts?.parentId && t.parentId !== opts.parentId) {
        continue
      }
      if (opts?.kind && t.kind !== opts.kind) {
        continue
      }
      if (
        query &&
        !`${t.id}\n${t.input.title ?? ''}\n${t.input.url}`.toLocaleLowerCase().includes(query)
      ) {
        continue
      }
      all.push(t)
    }
    if (all.length > 1) {
      all.sort(compareTasks)
    }

    let startIdx = 0
    if (opts?.cursor) {
      startIdx = all.findIndex((t) => t.id === opts.cursor)
      startIdx = startIdx < 0 ? 0 : startIdx + 1
    }
    const slice = all.slice(startIdx, startIdx + limit)
    const nextCursor =
      startIdx + slice.length < all.length && slice.length > 0 ? slice[slice.length - 1]!.id : null
    return { tasks: slice, nextCursor }
  }

  stats(capacity: number): TaskQueueStats {
    const byStatus: Record<TaskStatus, number> = {
      queued: 0,
      running: 0,
      processing: 0,
      paused: 0,
      'retry-scheduled': 0,
      completed: 0,
      failed: 0,
      cancelled: 0
    }
    for (const s of STATUSES) {
      byStatus[s] = this.byStatus.get(s)?.size ?? 0
    }
    const perGroup: Record<string, number> = {}
    for (const [k, set] of this.byGroup) {
      perGroup[k] = set.size
    }
    return {
      total: this.byId.size,
      byStatus,
      running: byStatus.running,
      queued: byStatus.queued,
      capacity,
      perGroup
    }
  }

  size(): number {
    return this.byId.size
  }

  private bucket<K, V>(map: Map<K, Set<V>>, key: K): Set<V> {
    let s = map.get(key)
    if (!s) {
      s = new Set<V>()
      map.set(key, s)
    }
    return s
  }

  private unbucket<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
    const s = map.get(key)
    if (!s) {
      return
    }
    s.delete(value)
    if (s.size === 0) {
      map.delete(key)
    }
  }
}
