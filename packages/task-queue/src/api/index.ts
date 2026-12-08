/**
 * TaskQueueAPI — host-neutral orchestrator. The single object every adapter
 * (Desktop, Web/API, CLI) instantiates exactly once and forwards RPC calls
 * into. Concrete behavior:
 *
 *   - Owns the FSM, Scheduler, RetryScheduler, Watchdog, ProcessRegistry,
 *     EventBus and TaskStore.
 *   - Single writer to PersistAdapter.
 *   - Implements crash recovery on `start()` per design doc §11.
 *   - Provides `subscribe(listener)` so hosts can replicate events to IPC/SSE.
 *
 * Reference: docs/vidbee-task-queue-state-machine-design.md §3, §6, §7, §8, §11.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { logCaughtError } from '@vidbee/logger'
import { defaultMaxAttempts, virtualError } from '../classifier'
import { isOutputComplete } from '../complete'
import { downloadIdentity } from '../download-identity'
import { EventBus, type TaskQueueEvent, type TaskQueueListener } from '../events'
import type { Executor, ExecutorRun } from '../executor'
import { transition as fsmTransition, IllegalTransitionError, type TransitionContext } from '../fsm'
import type { PersistAdapter } from '../persist'
import { ProcessRegistry, readPidStartTime, Watchdog, type WatchdogEntry } from '../process'
import { computeBackoffMs, RetryScheduler, Scheduler } from '../scheduler'
import { TaskStore } from '../store'
import {
  type ClassifiedError,
  EMPTY_PROGRESS,
  PRIORITY_USER,
  type Task,
  type TaskInput,
  type TaskKind,
  type TaskOutput,
  type TaskPriority,
  type TaskProgress,
  type TaskQueueStats,
  type TaskStatus,
  TERMINAL_STATUSES,
  TRANSCRIPTION_GROUP_KEY
} from '../types'

export interface TaskQueueAPIOptions {
  persist: PersistAdapter
  executor: Executor
  /** Finish deleting host-owned resources after the selected task tree has stopped. */
  beforeRemove?: (tasks: readonly Task[], removeFile?: () => Promise<void>) => Promise<void>
  /** Defaults to 4 — the production default for desktop and web. */
  maxConcurrency?: number
  /** Default per-group cap. Null = unlimited. */
  defaultMaxPerGroup?: number | null
  /** Test seam; defaults to Date.now. */
  clock?: () => number
  /** Test seam for setTimeout (Watchdog + RetryScheduler). */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /**
   * For `processing -> completed` we hard-guard `output.filePath` exists.
   * Test seam.
   */
  filePresent?: (path: string) => boolean
  /** Watchdog idle thresholds. */
  runningIdleMs?: number
  processingIdleMs?: number
  /** Random source for backoff jitter. Test seam. */
  rng?: () => number
  /** Process kill function for ProcessRegistry. Test seam. */
  killProcess?: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void
  /**
   * How often to look for queued work with no live runner. `0` disables the
   * timer (tests). Default 15s.
   */
  idleQueueKickMs?: number
  /**
   * Running/processing tasks younger than this are not treated as zombies.
   * Default 8s.
   */
  zombieRunningMs?: number
}

export interface ImportCompletedRequest {
  input: TaskInput
  output: TaskOutput
  /**
   * Optional caller-supplied identifier. Idempotent: re-importing an existing
   * id returns `{ id, created: false }` without rewriting the task.
   */
  id?: string
  groupKey?: string
}

export interface AddTaskRequest {
  input: TaskInput
  priority?: TaskPriority
  groupKey?: string
  parentId?: string | null
  maxAttempts?: number
  /**
   * Optional caller-supplied identifier. When the host has already minted an
   * id (e.g. desktop renderer optimistic UI before the IPC round-trip) it
   * should be threaded through so the resulting `task.id` matches and the
   * caller does not see two separate rows in the list — the optimistic one
   * and the kernel-generated one. If omitted, a random UUID is generated.
   * Idempotency: re-adding with an existing id returns `{id}` without
   * re-creating the task.
   */
  id?: string
}

export interface ListOptions {
  query?: string
  kind?: TaskKind
  status?: TaskStatus
  groupKey?: string
  parentId?: string
  limit?: number
  cursor?: string | null
}

interface ActiveRun {
  taskId: string
  attemptId: string
  run: ExecutorRun
}

const PROGRESS_DOWNSAMPLE_MS = 1000
const REMOVAL_STOP_TIMEOUT_MS = 30_000

/** Track an operation until its owner finishes cleanup. */
function createCompletion(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

export class TaskQueueAPI {
  private readonly bus = new EventBus()
  private readonly store = new TaskStore()
  private readonly scheduler: Scheduler
  private readonly retry: RetryScheduler
  private readonly watchdog: Watchdog
  private readonly processes: ProcessRegistry
  private readonly persist: PersistAdapter
  private readonly executor: Executor
  private readonly beforeRemove: TaskQueueAPIOptions['beforeRemove']
  private readonly clock: () => number
  private readonly filePresent: (p: string) => boolean
  private readonly rng: () => number
  private readonly active = new Map<string, ActiveRun>()
  private readonly attemptCompletion = new Map<string, Promise<void>>()
  private readonly removals = new Map<string, Promise<void>>()
  private readonly pendingAdmissions = new Map<string, Promise<void>>()
  private readonly progressLastWrite = new Map<string, number>()
  private readonly progressDirty = new Map<string, TaskProgress>()
  /** Running tasks whose current cancel was requested as pause, not user-cancel. */
  private readonly pendingPause = new Map<string, string>()
  /** Running tasks whose user-cancel should win over an in-flight pause. */
  private readonly pendingCancel = new Set<string>()
  private started = false
  private reconcileBusy = false
  private idleKickTimer: unknown = null
  private readonly setTimer: NonNullable<TaskQueueAPIOptions['setTimer']>
  private readonly clearTimer: NonNullable<TaskQueueAPIOptions['clearTimer']>
  private readonly idleQueueKickMs: number
  private readonly zombieRunningMs: number

  constructor(opts: TaskQueueAPIOptions) {
    this.persist = opts.persist
    this.executor = opts.executor
    this.beforeRemove = opts.beforeRemove
    this.clock = opts.clock ?? Date.now
    this.filePresent =
      opts.filePresent ??
      ((p) => {
        try {
          return existsSync(p) && statSync(p).size > 0
        } catch {
          return false
        }
      })
    this.rng = opts.rng ?? Math.random
    this.setTimer =
      opts.setTimer ??
      ((fn, ms) => {
        const handle = setTimeout(fn, ms)
        handle.unref?.()
        return handle
      })
    this.clearTimer = opts.clearTimer ?? ((handle) => clearTimeout(handle as never))
    this.idleQueueKickMs = opts.idleQueueKickMs ?? 15_000
    this.zombieRunningMs = opts.zombieRunningMs ?? 8000

    this.scheduler = new Scheduler({
      maxConcurrency: opts.maxConcurrency ?? 4,
      defaultMaxPerGroup: opts.defaultMaxPerGroup ?? null,
      dispatch: (id) => this.dispatchOne(id),
      demote: (id) => this.demoteOne(id),
      getTask: (id) => this.store.get(id)
    })

    this.retry = new RetryScheduler({
      clock: this.clock,
      setTimer: opts.setTimer,
      clearTimer: opts.clearTimer,
      onDue: (id) => this.handleRetryDue(id)
    })

    this.watchdog = new Watchdog((id, entry) => this.handleStalled(id, entry), {
      runningIdleMs: opts.runningIdleMs,
      processingIdleMs: opts.processingIdleMs,
      setTimer: opts.setTimer,
      clearTimer: opts.clearTimer,
      clock: this.clock
    })

    this.processes = new ProcessRegistry({
      persist: this.persist,
      clock: this.clock,
      kill: opts.killProcess
    })
  }

  // ───────────── Lifecycle ─────────────

  /**
   * Crash recovery + reconciliation. Per §11:
   *  1. load tasks from persistence
   *  2. reconcile process_journal: kill orphans, journal `killed`
   *  3. running/processing → paused('crash-recovery'); preserve progress
   *  4. crash-recovery paused (including those just demoted) → resume to queued
   *  5. queued → re-enqueue
   *  6. retry-scheduled → re-arm RetryScheduler with original nextRetryAt
   */
  async start(): Promise<void> {
    if (this.started) {
      return
    }
    this.started = true

    const tasks = await this.persist.loadAllTasks()
    for (const t of tasks) {
      this.store.insert(t)
    }

    // Kill orphans and journal them.
    const orphans = await this.processes.reconcile()
    for (const o of orphans) {
      this.bus.emit({
        type: 'orphan-killed',
        taskId: o.taskId,
        pid: o.pid,
        pidStartedAt: null,
        signal: 'SIGKILL',
        at: this.clock()
      })
    }

    // Reclassify recovered task statuses.
    for (const t of tasks) {
      if (t.status === 'running' || t.status === 'processing') {
        await this.applyTransition(t.id, 'paused', {
          trigger: 'crash-recovery',
          reason: 'crash-recovery'
        })
        await this.resume(t.id)
      } else if (t.status === 'paused' && t.statusReason === 'crash-recovery') {
        await this.resume(t.id)
      } else if (t.status === 'queued') {
        await this.scheduler.enqueue(t.id, t.priority)
      } else if (t.status === 'retry-scheduled' && t.nextRetryAt != null) {
        this.retry.enqueue(t.id, t.nextRetryAt)
      }
    }
    await this.reconcileQueue()
    this.armIdleKick()
  }

  /**
   * Recover stalled groups: resume crash-recovery, free ghost slots, and
   * dispatch queued work when nothing is actually running.
   */
  async reconcileQueue(): Promise<void> {
    if (!this.started || this.reconcileBusy) {
      return
    }
    this.reconcileBusy = true
    try {
      const now = this.clock()
      for (const task of this.store.list({ limit: 1000, status: 'paused' }).tasks) {
        if (task.statusReason === 'crash-recovery') {
          await this.resume(task.id)
        }
      }
      for (const status of ['running', 'processing'] as const) {
        for (const task of this.store.list({ limit: 1000, status }).tasks) {
          if (this.active.has(task.id)) {
            continue
          }
          if (now - task.enteredStatusAt < this.zombieRunningMs) {
            continue
          }
          await this.applyTransition(task.id, 'paused', {
            reason: 'crash-recovery',
            trigger: 'crash-recovery'
          })
          await this.resume(task.id)
        }
      }
      await this.scheduler.sweepDeadSlots((id) => this.isLiveRun(id, now))
      for (const task of this.store.list({ limit: 1000, status: 'queued' }).tasks) {
        await this.scheduler.ensureEnqueued(task.id, task.priority)
      }
    } finally {
      this.reconcileBusy = false
    }
  }

  /**
   * Return whether a task still owns a live executor run or is within grace.
   *
   * @param id Task id.
   * @param now Clock used for the zombie grace window.
   */
  private isLiveRun(id: string, now: number): boolean {
    const task = this.store.get(id)
    if (!task || (task.status !== 'running' && task.status !== 'processing')) {
      return false
    }
    if (this.active.has(id)) {
      return true
    }
    return now - task.enteredStatusAt < this.zombieRunningMs
  }

  /**
   * Periodically re-check for queued work with no live runner.
   */
  private armIdleKick(): void {
    if (this.idleQueueKickMs <= 0) {
      return
    }
    const tick = (): void => {
      this.idleKickTimer = this.setTimer(() => {
        void this.reconcileQueue().finally(() => {
          if (this.started) {
            tick()
          }
        })
      }, this.idleQueueKickMs)
    }
    tick()
  }

  async stop(): Promise<void> {
    if (!this.started) {
      return
    }
    if (this.idleKickTimer != null) {
      this.clearTimer(this.idleKickTimer)
      this.idleKickTimer = null
    }
    this.retry.stop()
    // Cancel all active runs; let the executor reap.
    for (const a of [...this.active.values()]) {
      try {
        await a.run.cancel(0)
      } catch {
        /* noop */
      }
    }
    if (this.persist.close) {
      await this.persist.close()
    }
    this.started = false
  }

  // ───────────── RPC surface ─────────────

  /** Reuse active downloads and completed media whose physical file is still present. */
  findDuplicateDownload(
    input: TaskInput,
    parentId: string | null = null
  ): Readonly<Task> | undefined {
    const identity = downloadIdentity(input)
    if (!identity) {
      return undefined
    }
    return this.store
      .list({ limit: Number.MAX_SAFE_INTEGER })
      .tasks.find(
        (task) =>
          task.parentId === parentId &&
          task.status !== 'failed' &&
          task.status !== 'cancelled' &&
          (task.status !== 'completed' ||
            Boolean(
              task.output &&
                isOutputComplete(task.kind, task.output, { filePresent: this.filePresent })
            )) &&
          downloadIdentity(task.input) === identity
      )
  }

  /** Admit matching media only once, including concurrent requests from different hosts. */
  async add(req: AddTaskRequest): Promise<{ id: string }> {
    if (req.parentId && this.isRemoving(req.parentId)) {
      throw new Error(`Parent task is being removed: ${req.parentId}`)
    }
    const now = this.clock()
    // Honor caller-supplied id (optimistic UI correlation). Idempotent: if a
    // task with that id already exists, return it instead of double-adding.
    if (req.id) {
      const existing = this.store.get(req.id)
      if (existing) {
        await this.pendingAdmissions.get(existing.id)
        return { id: existing.id }
      }
    }
    const duplicate = this.findDuplicateDownload(req.input, req.parentId ?? null)
    if (duplicate) {
      await this.pendingAdmissions.get(duplicate.id)
      return { id: duplicate.id }
    }
    const id = req.id ?? randomUUID()
    const task: Task = {
      id,
      kind: req.input.kind,
      parentId: req.parentId ?? null,
      input: req.input,
      priority: req.priority ?? PRIORITY_USER,
      groupKey: req.groupKey ?? defaultGroupKey(req.input),
      status: 'queued',
      prevStatus: null,
      statusReason: null,
      enteredStatusAt: now,
      attempt: 0,
      maxAttempts: req.maxAttempts ?? 5,
      nextRetryAt: null,
      progress: { ...EMPTY_PROGRESS },
      output: null,
      lastError: null,
      pid: null,
      pidStartedAt: null,
      createdAt: now,
      updatedAt: now
    }
    this.store.insert(task)
    try {
      const admission = this.persist.insertTask(task)
      this.pendingAdmissions.set(id, admission)
      await admission
    } catch (error) {
      this.store.remove(id)
      throw error
    } finally {
      this.pendingAdmissions.delete(id)
    }
    if (this.isRemoving(id)) {
      return { id }
    }
    this.bus.emit({
      type: 'transition',
      taskId: id,
      from: null,
      to: 'queued',
      reason: null,
      attempt: 0,
      at: now
    })
    this.bus.emit({
      type: 'snapshot-changed',
      taskId: id,
      task,
      at: now
    })
    await this.scheduler.enqueue(id, task.priority)
    return { id }
  }

  /**
   * Insert an already-complete media task (local file import) without
   * scheduling an executor run.
   */
  async importCompleted(req: ImportCompletedRequest): Promise<{ id: string; created: boolean }> {
    if (req.id) {
      const existing = this.store.get(req.id)
      if (existing) {
        return { id: existing.id, created: false }
      }
    }
    const now = this.clock()
    const id = req.id ?? randomUUID()
    const size = req.output.size
    const task: Task = {
      id,
      kind: req.input.kind,
      parentId: null,
      input: req.input,
      priority: PRIORITY_USER,
      groupKey: req.groupKey ?? defaultGroupKey(req.input),
      status: 'completed',
      prevStatus: null,
      statusReason: 'local-import',
      enteredStatusAt: now,
      attempt: 0,
      maxAttempts: 0,
      nextRetryAt: null,
      progress: {
        percent: 1,
        bytesDownloaded: size,
        bytesTotal: size,
        speedBps: null,
        etaMs: null,
        ticks: 1
      },
      output: req.output,
      lastError: null,
      pid: null,
      pidStartedAt: null,
      createdAt: now,
      updatedAt: now
    }
    this.store.insert(task)
    await this.persist.insertTask(task)
    this.bus.emit({
      type: 'snapshot-changed',
      taskId: id,
      task,
      at: now
    })
    return { id, created: true }
  }

  get(id: string): Readonly<Task> | undefined {
    return this.store.get(id)
  }

  /**
   * Whether `id` exists in the durable store. `get` only reads this process's
   * memory, which is loaded from SQLite at startup and does not observe tasks
   * another host later writes to the shared database.
   */
  async hasTask(id: string): Promise<boolean> {
    return await this.persist.hasTask(id)
  }

  /** Persist a display title for any task kind without changing execution options. */
  async rename(id: string, title: string): Promise<void> {
    const normalized = title.trim()
    if (!normalized || normalized.length > 200) {
      throw new Error('Title must contain 1–200 characters')
    }
    await this.updateTaskInput(id, (input) => ({ ...input, title: normalized }))
  }

  /** Persist host metadata that does not affect the current executor attempt. */
  async updateTaskOptions(
    id: string,
    update: (options: Record<string, unknown>) => Record<string, unknown>
  ): Promise<void> {
    await this.updateTaskInput(id, (input) => ({ ...input, options: update(input.options ?? {}) }))
  }

  /** Merge input metadata onto the latest task without replacing its lifecycle state. */
  private async updateTaskInput(
    id: string,
    update: (input: TaskInput) => TaskInput
  ): Promise<void> {
    await this.pendingAdmissions.get(id)
    const task = this.store.get(id)
    if (!task) {
      throw new Error(`Task not found: ${id}`)
    }
    const next = { ...task, input: update(task.input), updatedAt: this.clock() }
    this.store.update(next)
    try {
      await this.persist.upsertTask({ task: next, progress: next.progress })
    } catch (error) {
      if (this.store.get(id) === next) {
        this.store.update(task)
      }
      throw error
    }
    const current = this.store.get(id)
    if (current) {
      this.bus.emit({ type: 'snapshot-changed', taskId: id, task: current, at: this.clock() })
    }
  }

  /** Update all terminal task references to a relocated file in one persistence transaction. */
  async relocateFileReferences(from: string, to: string): Promise<void> {
    if (!(from && to)) {
      throw new Error('Source and destination paths are required')
    }
    const tasks = this.store.list({ limit: Number.MAX_SAFE_INTEGER }).tasks
    const affected = tasks.filter(
      (task) => task.output?.filePath === from || task.input.options?.sourceFilePath === from
    )
    if (affected.some((task) => !TERMINAL_STATUSES.has(task.status))) {
      throw new Error('Finish or cancel tasks using this file before renaming it')
    }
    const affectedIds = new Set(affected.map((task) => task.id))
    if (
      tasks.some(
        (task) =>
          task.parentId && affectedIds.has(task.parentId) && !TERMINAL_STATUSES.has(task.status)
      )
    ) {
      throw new Error('Finish or cancel dependent tasks before renaming their source file')
    }
    const updated = affected.map((task) => ({
      ...task,
      input:
        task.input.options?.sourceFilePath === from
          ? { ...task.input, options: { ...task.input.options, sourceFilePath: to } }
          : task.input,
      output: task.output?.filePath === from ? { ...task.output, filePath: to } : task.output,
      updatedAt: this.clock()
    }))
    for (const task of updated) {
      this.store.update(task)
    }
    try {
      await this.persist.upsertTasks(updated.map((task) => ({ task, progress: task.progress })))
    } catch (error) {
      for (const [index, task] of updated.entries()) {
        const original = affected[index]
        if (original && this.store.get(task.id) === task) {
          this.store.update(original)
        }
      }
      throw error
    }
    for (const task of updated) {
      const current = this.store.get(task.id)
      if (current) {
        this.bus.emit({
          type: 'snapshot-changed',
          taskId: task.id,
          task: current,
          at: this.clock()
        })
      }
    }
  }

  list(opts: ListOptions = {}): { tasks: Task[]; nextCursor: string | null } {
    return this.store.list(opts)
  }

  /** O(1) lookup for whether any completed media task matches the given URL. */
  hasCompletedMediaUrl(url: string): boolean {
    return this.store.hasCompletedMediaUrl(url)
  }

  /**
   * Read the persisted stdout/stderr tail for a task's latest attempt. Returns
   * the combined log text (stdout then stderr), or null when no attempt has
   * been recorded. Hosts use this to surface saved logs for terminal items
   * after the live stream is gone (e.g. reopening a failed download).
   */
  async getTaskLog(id: string): Promise<string | null> {
    const attempt = await this.persist.loadLatestAttempt(id)
    if (!attempt) {
      return null
    }
    const parts: string[] = []
    if (attempt.stdoutTail?.trim()) {
      parts.push(attempt.stdoutTail)
    }
    if (attempt.stderrTail?.trim()) {
      parts.push(attempt.stderrTail)
    }
    const combined = parts.join('\n').trim()
    return combined.length > 0 ? combined : null
  }

  /**
   * Persist cancellation before stopping an active executor so a restart cannot resume it.
   *
   * @param id Task id.
   * @param reason Cancellation reason stored on the FSM transition.
   */
  async cancel(id: string, reason = 'user'): Promise<void> {
    const t = this.store.get(id)
    if (!t) {
      return
    }
    this.pendingCancel.add(id)
    this.pendingPause.delete(id)
    if (TERMINAL_STATUSES.has(t.status)) {
      this.pendingCancel.delete(id)
      return
    }
    if (t.status === 'queued' || t.status === 'paused') {
      await this.scheduler.dequeue(id)
      this.retry.remove(id)
      this.pendingCancel.delete(id)
      await this.applyTransition(id, 'cancelled', {
        trigger: 'cancel',
        reason
      })
      return
    }
    if (t.status === 'retry-scheduled') {
      this.retry.remove(id)
      this.pendingCancel.delete(id)
      await this.applyTransition(id, 'cancelled', {
        trigger: 'cancel',
        reason
      })
      return
    }
    // Record user intent before signalling the child. If the app exits before
    // onFinish arrives, startup must still see a terminal task instead of
    // treating it as crash-recovery work and resuming the download.
    await this.applyTransition(id, 'cancelled', {
      trigger: 'cancel',
      reason
    })

    const active = this.active.get(id)
    if (!active) {
      this.pendingCancel.delete(id)
      await this.scheduler.releaseSlot(id)
      return
    }

    try {
      await active.run.cancel()
    } catch (err) {
      logCaughtError('task_queue_cancel_threw', err)
    } finally {
      this.pendingCancel.delete(id)
    }
  }

  /**
   * Pause a queued, retrying, or running task. Running work is stopped via
   * the executor pause path (SIGTERM); resume re-queues and respawns.
   *
   * @param id Task id.
   * @param reason Pause reason stored on the FSM transition.
   */
  async pause(id: string, reason = 'user'): Promise<void> {
    const t = this.store.get(id)
    if (!t) {
      return
    }
    if (t.status === 'queued') {
      await this.scheduler.dequeue(id)
      await this.applyTransition(id, 'paused', { trigger: 'pause', reason })
      return
    }
    if (t.status === 'retry-scheduled') {
      this.retry.remove(id)
      await this.applyTransition(id, 'paused', { trigger: 'pause', reason })
      return
    }
    if (t.status === 'running' || t.status === 'processing') {
      const active = this.active.get(id)
      if (active) {
        this.pendingPause.set(id, reason)
        try {
          await active.run.pause()
        } catch (err) {
          this.pendingPause.delete(id)
          logCaughtError('task_queue_pause_threw', err)
        }
      }
    }
  }

  async resume(id: string): Promise<void> {
    const t = this.store.get(id)
    if (t?.status !== 'paused' || this.isRemoving(id)) {
      return
    }
    await this.applyTransition(id, 'queued', { trigger: 'resume', reason: 'resume' })
    await this.scheduler.enqueue(id, t.priority)
  }

  async retryManual(id: string): Promise<void> {
    const t = this.store.get(id)
    if (!t || this.isRemoving(id) || (t.status !== 'failed' && t.status !== 'cancelled')) {
      return
    }
    await this.applyTransition(id, 'queued', {
      trigger: t.status === 'failed' ? 'retry-manual' : 'requeue',
      reason: 'manual'
    })
    await this.scheduler.enqueue(id, t.priority)
  }

  async setMaxConcurrency(n: number): Promise<void> {
    await this.scheduler.setMaxConcurrency(n)
  }

  /**
   * Defer new ASR tasks while this many downloads are already running.
   *
   * @param n Configured download concurrency cap.
   */
  async setMaxConcurrentDownloads(n: number): Promise<void> {
    await this.scheduler.setMaxConcurrentDownloads(n)
  }

  async setMaxPerGroup(groupKey: string, n: number | null): Promise<void> {
    await this.scheduler.setMaxPerGroup(groupKey, n)
  }

  /** Whether this task is reserved for deletion, including as a descendant. */
  isRemoving(id: string): boolean {
    return this.removals.has(id)
  }

  /** Stop the whole tree, reclaim its resources and remove its persisted records. */
  async removeFromHistory(id: string, removeFile?: () => Promise<void>): Promise<void> {
    const t = this.store.get(id)
    if (!t) {
      await removeFile?.()
      return
    }
    if (!TERMINAL_STATUSES.has(t.status)) {
      throw new Error(`removeFromHistory: ${id} is not in a terminal state`)
    }
    const ids = [...this.collectDescendantIds(id), id]
    const overlapping = ids.map((taskId) => this.removals.get(taskId)).filter(Boolean)
    if (overlapping.length) {
      await Promise.all(overlapping)
      await this.removeFromHistory(id, removeFile)
      return
    }
    const removal = createCompletion()
    for (const taskId of ids) {
      this.removals.set(taskId, removal.promise)
    }
    try {
      const stopped = await Promise.allSettled(ids.map((taskId) => this.stopForRemoval(taskId)))
      const failure = stopped.find((result) => result.status === 'rejected')
      if (failure) {
        throw failure.reason
      }
      if (this.beforeRemove) {
        await this.beforeRemove(
          ids.flatMap((taskId) => this.store.get(taskId) ?? []),
          removeFile
        )
      } else {
        await removeFile?.()
      }
      await this.persist.deleteTask(id)
      for (const taskId of ids) {
        this.progressLastWrite.delete(taskId)
        this.progressDirty.delete(taskId)
        this.store.remove(taskId)
        this.bus.emit({ type: 'task-removed', taskId, at: this.clock() })
      }
    } finally {
      for (const taskId of ids) {
        this.removals.delete(taskId)
      }
      removal.resolve()
    }
  }

  /** Wait for the executor and its final persistence writes before collecting files. */
  private async stopForRemoval(id: string): Promise<void> {
    await this.pendingAdmissions.get(id)
    const task = this.store.get(id)
    if (!task) {
      return
    }
    const completion = this.attemptCompletion.get(id)
    const stop = TERMINAL_STATUSES.has(task.status)
      ? this.active.get(id)?.run.cancel()
      : this.cancel(id)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.all([stop, completion]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Timed out stopping task for removal: ${id}`)),
            REMOVAL_STOP_TIMEOUT_MS
          )
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Return descendant task ids, deepest-first, so parent_id FKs can be cleared.
   */
  private collectDescendantIds(id: string): string[] {
    const out: string[] = []
    const walk = (parentId: string): void => {
      const { tasks } = this.store.list({ parentId, limit: Number.MAX_SAFE_INTEGER })
      for (const child of tasks) {
        walk(child.id)
        out.push(child.id)
      }
    }
    walk(id)
    return out
  }

  stats(): TaskQueueStats {
    const stats = this.store.stats(this.scheduler.stats().capacity)
    // Scheduler is the source of truth for `running`/`queued` counts; merge.
    const sStats = this.scheduler.stats()
    stats.running = sStats.running
    stats.queued = sStats.queued
    stats.perGroup = { ...stats.perGroup, ...sStats.perGroup }
    return stats
  }

  subscribe(listener: TaskQueueListener): () => void {
    return this.bus.subscribe(listener)
  }

  on<T extends TaskQueueEvent['type']>(
    type: T,
    listener: (e: Extract<TaskQueueEvent, { type: T }>) => void
  ): () => void {
    return this.bus.on(type, listener)
  }

  // ───────────── Internal: dispatch + executor wiring ─────────────

  /** Track an attempt from dispatch through its final persistence writes. */
  private async dispatchOne(id: string): Promise<boolean> {
    const t = this.store.get(id)
    if (t?.status !== 'queued' || this.isRemoving(id)) {
      return false
    }
    const completion = createCompletion()
    const finish = (): void => {
      if (this.attemptCompletion.get(id) === completion.promise) {
        this.attemptCompletion.delete(id)
      }
      completion.resolve()
    }
    this.attemptCompletion.set(id, completion.promise)
    let started = false
    try {
      const attemptId = randomUUID()
      let next: Task
      try {
        next = await this.applyTransition(id, 'running', {
          trigger: 'dispatch',
          reason: null
        })
      } catch (err) {
        if (err instanceof IllegalTransitionError) {
          return false
        }
        throw err
      }

      // Insert the attempt row before the executor spawns; pid is filled in by
      // the spawn callback. raw_args_hash captures the snapshot we ran with.
      await this.persist.insertAttempt({
        taskId: id,
        attemptId,
        pid: -1,
        pidStartedAt: null,
        startedAt: this.clock(),
        rawArgsHash: hashRawArgs(t.input.rawArgs)
      })

      if (this.store.get(id)?.status !== 'running' || this.isRemoving(id)) {
        return false
      }
      try {
        this.launchAttempt(t, next.attempt, attemptId, finish)
        started = true
        return true
      } catch (err) {
        // executor.run synchronously threw → fail the task and free the slot.
        const error = virtualError('unknown', String(err))
        await this.applyTransition(id, 'failed', {
          trigger: 'finalize-error',
          reason: error.category,
          error
        })
        await this.scheduler.releaseSlot(id)
        return false
      }
    } finally {
      if (!started) {
        finish()
      }
    }
  }

  /** Wire one executor launch to queue state and its completion barrier. */
  private launchAttempt(
    task: Task,
    attemptNumber: number,
    attemptId: string,
    finish: () => void
  ): void {
    const { id } = task
    let finished = false
    const run = this.executor.run(
      {
        taskId: id,
        attemptId,
        attemptNumber,
        input: task.input
      },
      {
        onSpawn: (e) => {
          void this.processes.recordSpawn({
            taskId: id,
            attemptId,
            pid: e.pid,
            pidStartedAt: e.pidStartedAt ?? readPidStartTime(e.pid),
            kind: e.kind,
            spawnedAt: e.spawnedAt
          })
          // Stamp pid synchronously into the task row.
          const current = this.store.get(id) ?? task
          void this.persist.upsertTask({
            task: { ...current, pid: e.pid, pidStartedAt: e.pidStartedAt },
            progress: current.progress
          })
          this.watchdog.arm(id, 'running')
        },
        onProgress: (e) => {
          const current = this.store.get(id)
          if (!current || TERMINAL_STATUSES.has(current.status)) {
            return
          }
          this.applyProgress(id, e.progress)
          this.watchdog.bump(id)
          if (e.enteredProcessing) {
            this.enterProcessing(id, attemptId)
          }
        },
        onProcessing: () => this.enterProcessing(id, attemptId),
        onStd: (e) => {
          this.watchdog.bump(id)
          // Transcription keepalives must not enter the log bus or renderer IPC.
          if (e.line === 'worker-alive') {
            return
          }
          this.bus.emit({
            type: 'log',
            taskId: id,
            attemptId,
            stream: e.stream,
            line: e.line,
            at: this.clock()
          })
        },
        onFinish: (e) => {
          finished = true
          void this.handleFinish(id, attemptId, e).finally(finish)
        }
      }
    )
    if (!finished) {
      this.active.set(id, { taskId: id, attemptId, run })
    }
  }

  private async demoteOne(id: string): Promise<void> {
    const a = this.active.get(id)
    if (a) {
      this.pendingPause.set(id, 'demote')
      try {
        await a.run.pause()
      } catch (err) {
        this.pendingPause.delete(id)
        logCaughtError('task_queue_demote_pause_threw', err)
      }
    }
  }

  private async handleFinish(
    id: string,
    attemptId: string,
    e: import('../executor').ExecutorFinishEvent
  ): Promise<void> {
    this.watchdog.disarm(id)
    this.active.delete(id)
    try {
      await this.finishAttempt(id, attemptId, e)
    } catch (err) {
      logCaughtError('task_queue_handle_finish_threw', err)
    } finally {
      await this.scheduler.releaseSlot(id)
    }
  }

  /**
   * Persist the attempt outcome and apply the matching terminal transition.
   *
   * @param id Task id.
   * @param attemptId Attempt row id.
   * @param e Executor finish event.
   */
  private async finishAttempt(
    id: string,
    attemptId: string,
    e: import('../executor').ExecutorFinishEvent
  ): Promise<void> {
    const pauseReason = this.pendingPause.get(id)
    this.pendingPause.delete(id)
    if (e.result.type === 'success') {
      const out = e.result.output
      const current = this.store.get(id)
      if (current?.status === 'cancelled') {
        await this.persist.closeAttempt({
          taskId: id,
          attemptId,
          endedAt: e.closedAt,
          exitCode: 0,
          errorCategory: null,
          stdoutTail: e.stdoutTail,
          stderrTail: e.stderrTail
        })
        await this.processes.recordClose(id, attemptId, 0, null)
        return
      }
      const guardOk = isOutputComplete(current?.kind ?? 'video', out, {
        filePresent: this.filePresent
      })
      if (guardOk) {
        await this.persist.closeAttempt({
          taskId: id,
          attemptId,
          endedAt: e.closedAt,
          exitCode: 0,
          errorCategory: null,
          stdoutTail: e.stdoutTail,
          stderrTail: e.stderrTail
        })
        await this.processes.recordClose(id, attemptId, 0, null)
        if (this.store.get(id)?.status === 'cancelled') {
          return
        }
        await this.applyTransition(id, 'completed', {
          trigger: 'finalize-success',
          reason: null,
          output: out
        })
      } else {
        const err = virtualError('output-missing', `output ${out.filePath} missing or empty`)
        await this.persist.closeAttempt({
          taskId: id,
          attemptId,
          endedAt: e.closedAt,
          exitCode: null,
          errorCategory: 'output-missing',
          stdoutTail: e.stdoutTail,
          stderrTail: e.stderrTail
        })
        await this.processes.recordClose(id, attemptId, null, null)
        if (this.store.get(id)?.status === 'cancelled') {
          return
        }
        await this.applyTransition(id, 'failed', {
          trigger: 'finalize-error',
          reason: 'output-missing',
          error: err
        })
      }
      return
    }

    if (e.result.type === 'cancelled') {
      // The cancel may have been user-driven, demote-driven, or pause-driven.
      // We already disarmed; figure out the post-state from the most recent
      // intent. Default → cancelled. The orchestrator's pause()/demote()
      // path overrides this by transitioning to `paused` itself.
      await this.persist.closeAttempt({
        taskId: id,
        attemptId,
        endedAt: e.closedAt,
        exitCode: null,
        errorCategory: 'cancelled-by-user',
        stdoutTail: e.stdoutTail,
        stderrTail: e.stderrTail
      })
      await this.processes.recordClose(id, attemptId, null, 'SIGTERM')
      const cancelRequested = this.pendingCancel.has(id)
      this.pendingCancel.delete(id)
      const t = this.store.get(id)
      if (t && (t.status === 'running' || t.status === 'processing')) {
        if (!cancelRequested && pauseReason !== undefined) {
          await this.applyTransition(id, 'paused', {
            trigger: 'pause',
            reason: pauseReason
          })
        } else {
          await this.applyTransition(id, 'cancelled', {
            trigger: 'cancel',
            reason: 'user'
          })
        }
      }
      return
    }

    // result.type === 'error'
    const err = e.result.error
    const exitCode = e.result.exitCode ?? null
    await this.persist.closeAttempt({
      taskId: id,
      attemptId,
      endedAt: e.closedAt,
      exitCode,
      errorCategory: err.category,
      stdoutTail: e.stdoutTail,
      stderrTail: e.stderrTail
    })
    await this.processes.recordClose(id, attemptId, exitCode, null)
    if (this.store.get(id)?.status === 'cancelled') {
      return
    }
    this.bus.emit({
      type: 'error-classified',
      taskId: id,
      attempt: this.store.get(id)?.attempt ?? 0,
      error: err,
      at: this.clock()
    })

    const t = this.store.get(id)
    const maxAttempts = Math.max(t?.maxAttempts ?? 0, defaultMaxAttempts(err.category))
    const willRetry = err.retryable && (t?.attempt ?? 0) < maxAttempts
    if (willRetry) {
      const wait = computeBackoffMs(t?.attempt ?? 0, err.suggestedRetryAfterMs, this.rng)
      const nextRetryAt = this.clock() + wait
      await this.applyTransition(id, 'retry-scheduled', {
        trigger: 'finalize-error',
        reason: err.category,
        error: err,
        nextRetryAt
      })
      this.retry.enqueue(id, nextRetryAt)
    } else {
      await this.applyTransition(id, 'failed', {
        trigger: 'finalize-error',
        reason: err.category,
        error: err
      })
    }
  }

  private async handleRetryDue(id: string): Promise<void> {
    const t = this.store.get(id)
    if (t?.status !== 'retry-scheduled' || this.isRemoving(id)) {
      return
    }
    const next = await this.applyTransition(id, 'queued', {
      trigger: 'retry-tick',
      reason: 'retry'
    })
    await this.scheduler.enqueue(id, next.priority)
  }

  private enterProcessing(id: string, attemptId: string): void {
    if (this.active.get(id)?.attemptId !== attemptId || this.store.get(id)?.status !== 'running') {
      return
    }
    void this.applyTransition(id, 'processing', { trigger: 'progressing', reason: null })
    this.watchdog.promoteToProcessing(id)
  }

  private handleStalled(id: string, entry: Readonly<WatchdogEntry>): void {
    void (async () => {
      const err = virtualError(
        'stalled',
        `Watchdog: task idle exceeded (phase=${entry.status}, idleMs=${this.clock() - entry.lastBumpAt}, lastOutputAt=${entry.lastBumpAt})`
      )
      const a = this.active.get(id)
      if (a) {
        try {
          await a.run.cancel(0)
        } catch {
          /* noop */
        }
      }
      // The executor will eventually call onFinish with cancelled; convert
      // to error path so retry/maxAttempts is honored.
      const t = this.store.get(id)
      if (!t || this.isRemoving(id) || TERMINAL_STATUSES.has(t.status)) {
        return
      }
      const max = Math.max(t.maxAttempts, defaultMaxAttempts('stalled'))
      if (t.attempt < max) {
        const wait = computeBackoffMs(t.attempt, err.suggestedRetryAfterMs, this.rng)
        const nextRetryAt = this.clock() + wait
        await this.applyTransition(id, 'retry-scheduled', {
          trigger: 'finalize-error',
          reason: 'stalled',
          error: err,
          nextRetryAt
        })
        this.retry.enqueue(id, nextRetryAt)
      } else {
        await this.applyTransition(id, 'failed', {
          trigger: 'finalize-error',
          reason: 'stalled',
          error: err
        })
      }
      await this.scheduler.releaseSlot(id)
    })()
  }

  private async applyTransition(id: string, to: TaskStatus, ctx: TransitionContext): Promise<Task> {
    const cur = this.store.get(id)
    if (!cur) {
      throw new Error(`applyTransition: missing task ${id}`)
    }
    let next: Task
    try {
      next = fsmTransition(cur, to, { ...ctx, now: this.clock() })
    } catch (err) {
      if (err instanceof IllegalTransitionError) {
        // panic path (§ task body): journal panic + force this task to failed,
        // do not poison other tasks.
        await this.persist.appendJournal({
          ts: this.clock(),
          op: 'panic',
          taskId: id,
          attemptId: null,
          pid: cur.pid ?? -1,
          pidStartedAt: cur.pidStartedAt,
          exitCode: null,
          signal: err.message
        })
        // Force a terminal failed transition only if legal.
        if (cur.status !== 'completed' && cur.status !== 'cancelled') {
          const failedErr = virtualError('unknown', err.message)
          const fallback = fsmTransition(cur, 'failed', {
            trigger: 'finalize-error',
            reason: 'panic',
            error: failedErr,
            now: this.clock()
          })
          this.store.update(fallback)
          await this.persist.upsertTask({
            task: fallback,
            progress: fallback.progress
          })
          this.bus.emit({
            type: 'transition',
            taskId: id,
            from: cur.status,
            to: 'failed',
            reason: 'panic',
            attempt: fallback.attempt,
            at: this.clock()
          })
        }
        throw err
      }
      throw err
    }
    this.store.update(next)
    await this.persist.upsertTask({ task: next, progress: next.progress })
    this.bus.emit({
      type: 'transition',
      taskId: id,
      from: cur.status,
      to: next.status,
      reason: next.statusReason,
      attempt: next.attempt,
      at: next.updatedAt
    })
    this.bus.emit({
      type: 'snapshot-changed',
      taskId: id,
      task: next,
      at: next.updatedAt
    })
    return next
  }

  private applyProgress(id: string, progress: TaskProgress): void {
    const t = this.store.get(id)
    if (!t) {
      return
    }
    const merged: Task = { ...t, progress, updatedAt: this.clock() }
    this.store.update(merged)
    this.progressDirty.set(id, progress)
    this.bus.emit({
      type: 'progress',
      taskId: id,
      progress,
      at: merged.updatedAt
    })
    // 1Hz downsample to disk.
    const last = this.progressLastWrite.get(id) ?? 0
    if (merged.updatedAt - last >= PROGRESS_DOWNSAMPLE_MS) {
      this.progressLastWrite.set(id, merged.updatedAt)
      void this.persist.upsertProgress(id, progress)
      this.progressDirty.delete(id)
    }
  }
}

function defaultGroupKey(input: TaskInput): string {
  if (input.kind === 'transcription') {
    return TRANSCRIPTION_GROUP_KEY
  }
  if (input.subscriptionId) {
    return `sub:${input.subscriptionId}`
  }
  try {
    return new URL(input.url).host || 'unknown'
  } catch {
    return 'unknown'
  }
}

function hashRawArgs(args: readonly string[] | undefined): string {
  if (!args || args.length === 0) {
    return 'sha256:none'
  }
  const h = createHash('sha256')
  h.update(args.join(' '))
  return `sha256:${h.digest('hex')}`
}

// Re-export so adapters can construct rich finish events with named imports.
export type { ClassifiedError, TaskOutput, TaskProgress }
