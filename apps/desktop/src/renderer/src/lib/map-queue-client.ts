import * as MutableHashSet from 'effect/MutableHashSet'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type {
  MapQueueChange,
  MapQueueState,
  MapQueueStatus
} from '../../../shared/PartyMapQueue.model'
import i18n from '../i18n'
import { failureCode } from '../pages/parties/PartyQueries'
import { partyClient } from '../runtime/PartyClient.entry'
import { clearStartFailures, reportStartFailure } from '../store/download-notices'

/**
 * The window's view of the mapping queue in the main process. Agents use the same queue, so a run
 * can start, change or end without this window.
 */

const ACTIVE_POLL_MS = 1000
const IDLE_POLL_MS = 5000
/** Where the window kept the queue and the download choice before the main process owned them. */
const SAVED_BATCH_KEY = 'vidbee.profileMapBatch.v1'
const SAVED_CHOICE_KEY = 'vidbee.mapAutoDownload'

const listeners = MutableHashSet.empty<() => void>()
let status: MapQueueStatus | undefined
let changes = 0
let timer: ReturnType<typeof setTimeout> | undefined
let polling = false
let handOver: Promise<void> | undefined

export const profileMapBusy = (state: MapQueueState | null | undefined): boolean =>
  state?.phase === 'paused' ||
  state?.phase === 'loading' ||
  state?.phase === 'mapping' ||
  state?.phase === 'downloading'

/** Name the owner of a run the way the pages name theirs. An unreadable run has no owner. */
export const profileMapScope = (state: MapQueueState): string =>
  state.partyId === null ? (state.url ?? '') : `party:${state.partyId}`

/** The parts of a run whose downloads did not start, as Home names them. */
const startFailures = (state: MapQueueState) =>
  state.errors.flatMap(({ code, id, label, message }) =>
    code === 'downloadFailed' && label
      ? [
          {
            error: id,
            id: ['queue', profileMapScope(state), label.site, label.account, label.category].join(),
            message: message ?? i18n.t('notifications.downloadFailed'),
            owner: label.account
          }
        ]
      : []
  )

/** Home shows what a run could not download, until that run is tried again or discarded. */
const tellHome = (before: MapQueueState | null, now: MapQueueState | null): void => {
  const same = now !== null && before?.runId === now.runId && before.errorCount <= now.errorCount
  if (before && !same && (now === null || profileMapScope(before) === profileMapScope(now))) {
    clearStartFailures(startFailures(before).map(({ id }) => id))
  }
  // Errors are only added while a run goes on, so a dismissed notice does not come back.
  const known = same ? (before?.errors.length ?? 0) : 0
  for (const { error, ...failure } of now ? startFailures(now) : []) {
    if (error >= known) {
      reportStartFailure(failure)
    }
  }
}

const publish = (next: MapQueueStatus): void => {
  if (JSON.stringify(next) === JSON.stringify(status)) {
    return
  }
  tellHome(status?.queue ?? null, next.queue)
  status = next
  for (const listener of listeners) {
    listener()
  }
}

const savedByWindow = (key: string): string | null => {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

/**
 * Offer the main process what this window saved before. It takes the choice when nobody has chosen there, and the run
 * when it has none. What it leaves is out of date, so nothing stays here after an answer.
 */
const giveSavedQueue = async (): Promise<void> => {
  const batch = savedByWindow(SAVED_BATCH_KEY)
  const choice = savedByWindow(SAVED_CHOICE_KEY)
  if (batch === null && choice === null) {
    return
  }
  const client = await partyClient()
  await client['Parties.ControlMapQueue']({
    action: 'import',
    ...(batch === null ? {} : { batch }),
    ...(choice === null ? {} : { autoDownload: choice !== 'off' })
  })
  globalThis.localStorage.removeItem(SAVED_BATCH_KEY)
  globalThis.localStorage.removeItem(SAVED_CHOICE_KEY)
}

const ready = (): Promise<void> => {
  // After a failure the saved queue stays here and is offered again with the next request.
  handOver ??= giveSavedQueue().catch(() => {
    handOver = undefined
  })
  return handOver
}

const refresh = async (): Promise<void> => {
  await ready()
  const asked = changes
  const next = await (await partyClient())['Parties.MapQueue']({})
  // A change sent in the meantime answers with a newer status.
  if (asked === changes) {
    publish(next)
  }
}

/** A run that goes on is followed to its end, also when no page shows it. */
const underWay = (): boolean => profileMapBusy(status?.queue) && status?.queue?.phase !== 'paused'

const poll = async (): Promise<void> => {
  clearTimeout(timer)
  if (polling) {
    return
  }
  polling = true
  try {
    await refresh()
  } catch {
    // A failed poll keeps the last known status; the next one retries.
  } finally {
    polling = false
    if (underWay()) {
      timer = setTimeout(() => void poll(), ACTIVE_POLL_MS)
    } else if (MutableHashSet.size(listeners) > 0) {
      timer = setTimeout(() => void poll(), IDLE_POLL_MS)
    }
  }
}

const control = async (input: MapQueueChange): Promise<void> => {
  changes += 1
  const sent = changes
  try {
    await ready()
    const client = await partyClient()
    const { autoDownload, queue } = await client['Parties.ControlMapQueue'](input)
    if (sent === changes) {
      publish({ autoDownload, queue })
    }
  } catch (error) {
    const code = failureCode(error)
    // The queue works without the party library, so this failure is about the queue itself.
    toast.error(
      i18n.t(code === 'unavailable' ? 'profileMapBatch.unavailable' : `parties.error_${code}`)
    )
  }
  await poll()
}

const subscribe = (listener: () => void): (() => void) => {
  MutableHashSet.add(listeners, listener)
  if (MutableHashSet.size(listeners) === 1) {
    void poll()
  }
  return () => {
    MutableHashSet.remove(listeners, listener)
    if (MutableHashSet.size(listeners) === 0 && !underWay()) {
      clearTimeout(timer)
    }
  }
}

/** The shared run, whoever started it. */
export const useProfileMapQueue = (): MapQueueState | null =>
  useSyncExternalStore(subscribe, () => status?.queue ?? null)

/**
 * Each change names the run on screen. An agent may have started another one since the last poll; the change is then
 * refused, and its answer shows the current run.
 */
export const profileMapQueue = {
  pause: (runId: string) => control({ action: 'pause', runId }),
  resume: (runId: string) => control({ action: 'resume', runId }),
  retry: (runId: string) => control({ action: 'retry', runId }),
  cancel: (runId: string) => control({ action: 'cancel', runId })
}

export const mapAllPartyAccounts = (partyId: string): Promise<void> =>
  control({ action: 'start', partyId })

export const mapAllProfileSources = (url: string, destination?: string): Promise<void> =>
  control({ action: 'start', url, ...(destination ? { destination } : {}) })

/** The choice as last seen by this window. */
export const knownMapAutoDownload = (): boolean =>
  status?.autoDownload ?? savedByWindow(SAVED_CHOICE_KEY) !== 'off'

/** On unless a person or an agent turned it off. */
export const useMapAutoDownload = (): boolean =>
  useSyncExternalStore(subscribe, knownMapAutoDownload)

/** Ask for the choice now, because an agent may have changed it since the last poll. An unknown choice downloads nothing. */
export const readMapAutoDownload = async (): Promise<boolean> => {
  await refresh().catch(() => undefined)
  return status !== undefined && knownMapAutoDownload()
}

export const setMapAutoDownload = (enabled: boolean): Promise<void> => {
  if (status !== undefined) {
    publish({ ...status, autoDownload: enabled })
  }
  return control({ action: 'autoDownload', enabled })
}
