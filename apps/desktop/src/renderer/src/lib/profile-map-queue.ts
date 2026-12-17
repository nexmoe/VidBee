import * as MutableHashSet from 'effect/MutableHashSet'
export interface MapAccount {
  readonly url: string
  readonly label: string
  readonly destination?: string
}

export interface MapSource {
  readonly label: string
  /** Optionally returns a download action that needs the mapper to be idle. */
  readonly map: (
    signal: AbortSignal,
    autoDownload: () => boolean
  ) => Promise<void | (() => Promise<void>)>
}

export interface MapQueueSnapshot {
  readonly scope: string
  readonly phase: 'loading' | 'mapping' | 'downloading' | 'finished' | 'cancelled'
  readonly total: number
  readonly processed: number
  readonly current?: string
  readonly stopping: boolean
  readonly errors: readonly {
    readonly id: number
    readonly label: string
    readonly message: string
  }[]
}

/** One worker per window. Each source owns its slot until its traversal has stopped. */
export function createProfileMapQueue(
  sources: (account: MapAccount, signal: AbortSignal) => AsyncIterable<MapSource>,
  readAutoDownload: () => boolean,
  errorMessage: (error: unknown) => string
) {
  const listeners = MutableHashSet.empty<() => void>()
  let snapshot: MapQueueSnapshot | undefined
  let active: AbortController | undefined

  const update = (value: MapQueueSnapshot) => {
    snapshot = value
    for (const listener of listeners) {
      listener()
    }
  }

  const run = async (
    scope: string,
    load: (signal: AbortSignal) => Promise<readonly MapAccount[]>,
    controller: AbortController
  ) => {
    const { signal } = controller
    const enabledAtStart = readAutoDownload()
    const autoDownload = () => enabledAtStart && !signal.aborted && readAutoDownload()
    const pendingDownloads: { label: string; download: () => Promise<void> }[] = []
    let state: MapQueueSnapshot = {
      scope,
      phase: 'loading',
      total: 0,
      processed: 0,
      stopping: false,
      errors: []
    }
    const publish = (change: Partial<MapQueueSnapshot>) => {
      state = { ...state, ...change, stopping: signal.aborted }
      update(state)
    }
    const fail = (label: string, error: unknown) => {
      if (!signal.aborted || error !== signal.reason) {
        const issue = { id: state.errors.length, label, message: errorMessage(error) }
        publish({ errors: [...state.errors, issue] })
      }
    }
    publish({})
    try {
      const accounts = await load(signal)
      signal.throwIfAborted()
      publish({ total: accounts.length, phase: 'mapping' })
      for (const account of accounts) {
        signal.throwIfAborted()
        publish({ current: account.label })
        try {
          for await (const source of sources(account, signal)) {
            signal.throwIfAborted()
            const label = `${account.label} · ${source.label}`
            publish({ current: label })
            try {
              const download = await source.map(signal, autoDownload)
              if (download) {
                pendingDownloads.push({ label, download })
              }
            } catch (error) {
              fail(label, error)
            }
          }
        } catch (error) {
          fail(account.label, error)
        }
        signal.throwIfAborted()
        publish({ processed: state.processed + 1 })
      }
      for (const { label, download } of pendingDownloads) {
        if (!autoDownload()) {
          break
        }
        publish({ current: label, phase: 'downloading' })
        try {
          await download()
        } catch (error) {
          fail(label, error)
        }
      }
    } catch (error) {
      fail('', error)
    } finally {
      active = undefined
      update({
        ...state,
        current: undefined,
        phase: signal.aborted ? 'cancelled' : 'finished',
        stopping: false
      })
    }
  }

  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      MutableHashSet.add(listeners, listener)
      return () => {
        MutableHashSet.remove(listeners, listener)
      }
    },
    start(scope: string, load: (signal: AbortSignal) => Promise<readonly MapAccount[]>) {
      if (active) {
        return
      }
      active = new AbortController()
      void run(scope, load, active)
    },
    cancel() {
      if (active && snapshot && !active.signal.aborted) {
        active.abort()
        update({ ...snapshot, stopping: true })
      }
    }
  }
}
