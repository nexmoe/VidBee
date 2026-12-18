import * as MutableHashSet from 'effect/MutableHashSet'
import * as S from 'effect/Schema'
export interface MapAccount {
  readonly url: string
  readonly label: string
  readonly destination?: string
}

export interface MapSource {
  readonly key?: string
  readonly label: string
  /** Optionally returns a download action that needs the mapper to be idle. */
  readonly map: (
    signal: AbortSignal,
    autoDownload: () => boolean
  ) => Promise<void | (() => Promise<void>)>
}

export interface MapQueueSnapshot {
  readonly scope: string
  readonly phase: 'loading' | 'mapping' | 'downloading' | 'finished' | 'cancelled' | 'paused'
  readonly total: number
  readonly processed: number
  readonly current?: string
  readonly stopping: boolean
  readonly problem?: 'storageError' | 'invalid'
  readonly errors: readonly {
    readonly id: number
    readonly label: string
    readonly message: string
  }[]
}

const Account = S.Struct({ url: S.String, label: S.String, destination: S.optional(S.String) })
const Source = S.Struct({ key: S.String, label: S.String })
const Entry = S.Struct({
  account: Account,
  complete: S.mutableKey(S.Boolean),
  done: S.mutable(S.Array(S.String)),
  failed: S.mutableKey(S.mutable(S.Array(Source))),
  pending: S.mutable(S.Array(Source))
})
const Batch = S.Struct({
  version: S.Literal(1),
  scope: S.String,
  enabled: S.Boolean,
  entries: S.mutableKey(S.NullOr(S.Array(Entry)))
})
type Batch = typeof Batch.Type
const newEntry = (account: MapAccount): typeof Entry.Type => ({
  account,
  complete: false,
  done: [],
  failed: [],
  pending: []
})
type Loader = (signal: AbortSignal) => Promise<readonly MapAccount[]>
interface Store {
  read(): string | null
  write(value: string | null): void
  reload?: (scope: string, signal: AbortSignal) => ReturnType<Loader>
  download?: (
    account: MapAccount,
    key: string,
    signal: AbortSignal,
    enabled: () => boolean
  ) => Promise<void>
  previousFailure?: () => string
}

/** A checkpoint is the last settled source. An interrupted source may run again. */
export function createProfileMapQueue(
  sources: (account: MapAccount, signal: AbortSignal) => AsyncIterable<MapSource>,
  readAutoDownload: () => boolean,
  errorMessage: (error: unknown) => string,
  store?: Store
) {
  const listeners = MutableHashSet.empty<() => void>()
  let snapshot: MapQueueSnapshot | undefined
  let active: AbortController | undefined
  let batch: Batch | undefined
  let loader: Loader | undefined
  let problem: MapQueueSnapshot['problem']
  let cancelling = false
  const update = (value: MapQueueSnapshot | undefined) => {
    snapshot = value
    for (const listener of listeners) {
      listener()
    }
  }
  const savedErrors = (state: Batch) =>
    (state.entries ?? [])
      .flatMap((entry) => entry.failed)
      .map(({ label }, id) => ({ id, label, message: store?.previousFailure?.() ?? label }))
  const initial = (state: Batch): MapQueueSnapshot => ({
    scope: state.scope,
    phase: 'paused',
    total: state.entries?.length ?? 0,
    processed: state.entries?.filter((entry) => entry.complete).length ?? 0,
    stopping: false,
    errors: savedErrors(state)
  })
  try {
    const raw = store?.read()
    if (raw != null) {
      batch = S.decodeUnknownSync(Batch)(JSON.parse(raw))
      snapshot = initial(batch)
      if (
        snapshot.errors.length &&
        batch.entries?.every(
          (entry) =>
            entry.complete &&
            entry.pending.every((item) => entry.failed.some((f) => f.key === item.key))
        )
      ) {
        snapshot = { ...snapshot, phase: 'finished' }
      }
    }
  } catch {
    problem = 'invalid'
    snapshot = {
      scope: '',
      phase: 'paused',
      processed: 0,
      total: 0,
      errors: [],
      stopping: false,
      problem
    }
  }

  const save = (value: Batch | undefined) => {
    try {
      store?.write(value ? JSON.stringify(value) : null)
      problem = undefined
      return true
    } catch {
      problem = 'storageError'
      return false
    }
  }
  const discard = () => {
    if (save(undefined)) {
      batch = undefined
      loader = undefined
      update(undefined)
    } else if (snapshot) {
      update({ ...snapshot, problem: batch ? problem : 'invalid' })
    }
  }

  const run = async (state: Batch, controller: AbortController) => {
    const { signal } = controller
    const autoDownload = () => state.enabled && !signal.aborted && readAutoDownload()
    const checkpoint = () => {
      signal.throwIfAborted()
      if (!save(state)) {
        controller.abort()
        signal.throwIfAborted()
      }
    }
    let view = initial(state)
    const publish = (change: Partial<MapQueueSnapshot>) => {
      view = { ...view, ...change, stopping: active !== undefined && signal.aborted }
      update(view)
    }
    const fail = (label: string, error: unknown) => {
      if (!signal.aborted) {
        publish({
          errors: [...view.errors, { id: view.errors.length, label, message: errorMessage(error) }]
        })
      }
    }
    const downloads = new WeakMap<typeof Source.Type, () => Promise<void>>()
    try {
      checkpoint()
      if (!state.entries) {
        publish({ phase: 'loading' })
        const accounts = loader ? await loader(signal) : await store?.reload?.(state.scope, signal)
        signal.throwIfAborted()
        if (!accounts) {
          throw new Error('Missing account loader')
        }
        state.entries = accounts.map(newEntry)
        checkpoint()
        loader = undefined
      }
      publish({ phase: 'mapping', total: state.entries.length })
      for (const entry of state.entries) {
        signal.throwIfAborted()
        if (entry.complete) {
          continue
        }
        const { account } = entry
        publish({ current: account.label })
        try {
          for await (const source of sources(account, signal)) {
            signal.throwIfAborted()
            const key = source.key ?? source.label
            if (entry.done.includes(key) || entry.failed.some((f) => f.key === key)) {
              continue
            }
            const label = `${account.label} · ${source.label}`
            publish({ current: label })
            try {
              const download = await source.map(signal, autoDownload)
              signal.throwIfAborted()
              entry.done.push(key)
              if (download) {
                const pending = { key, label }
                entry.pending.push(pending)
                downloads.set(pending, download)
              }
            } catch (error) {
              signal.throwIfAborted()
              entry.failed.push({ key, label })
              fail(label, error)
            }
            checkpoint()
          }
        } catch (error) {
          signal.throwIfAborted()
          entry.failed.push({ key: '', label: account.label })
          fail(account.label, error)
        }
        signal.throwIfAborted()
        entry.complete = true
        checkpoint()
        publish({ processed: view.processed + 1 })
      }
      // All browser sessions must be released before admitting their downloads.
      for (const entry of state.entries) {
        for (const pending of [...entry.pending]) {
          signal.throwIfAborted()
          if (entry.failed.some((f) => f.key === pending.key)) {
            continue
          }
          if (autoDownload()) {
            publish({ phase: 'downloading', current: pending.label })
            try {
              const download = downloads.get(pending)
              if (download) {
                await download()
              } else if (store?.download) {
                await store.download(entry.account, pending.key, signal, autoDownload)
              } else {
                throw new Error('Missing download handler')
              }
            } catch (error) {
              signal.throwIfAborted()
              entry.failed.push(pending)
              fail(pending.label, error)
              checkpoint()
              continue
            }
          }
          signal.throwIfAborted()
          entry.pending.splice(entry.pending.indexOf(pending), 1)
          checkpoint()
        }
      }
    } catch (error) {
      fail('', error)
    } finally {
      active = undefined
      const cancelled = cancelling && !problem
      const paused = !cancelled && (signal.aborted || !state.entries)
      if (cancelled || (!(paused || view.errors.length) && save(undefined))) {
        batch = undefined
        loader = undefined
      }
      publish({
        phase: cancelled ? 'cancelled' : paused || problem ? 'paused' : 'finished',
        current: undefined,
        stopping: false,
        problem
      })
    }
  }

  const resume = () => {
    if (!batch || active) {
      return
    }
    cancelling = false
    active = new AbortController()
    void run(batch, active)
  }
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      MutableHashSet.add(listeners, listener)
      return () => {
        MutableHashSet.remove(listeners, listener)
      }
    },
    start(scope: string, input: Loader | readonly MapAccount[]) {
      if (active || snapshot?.phase === 'paused') {
        return
      }
      loader = typeof input === 'function' ? input : undefined
      const accounts = typeof input === 'function' ? undefined : input
      batch = {
        version: 1,
        scope,
        enabled: readAutoDownload(),
        entries: accounts?.map(newEntry) ?? null
      }
      resume()
    },
    resume,
    retry() {
      if (!batch?.entries || active) {
        return
      }
      for (const entry of batch.entries) {
        if (entry.failed.some((f) => !entry.done.includes(f.key))) {
          entry.complete = false
        }
        entry.failed = []
      }
      resume()
    },
    pause() {
      if (active && snapshot && !active.signal.aborted) {
        active.abort()
        update({ ...snapshot, stopping: true })
      }
    },
    cancel() {
      if (!active) {
        return discard()
      }
      if (snapshot && !active.signal.aborted) {
        cancelling = true
        save(undefined)
        active.abort()
        update({ ...snapshot, stopping: true, problem })
      }
    }
  }
}
