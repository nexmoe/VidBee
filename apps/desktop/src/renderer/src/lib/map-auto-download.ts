import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansCommand, OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import {
  browserAutoDownloadIds,
  downloadBatches,
  instagramAutoDownload,
  socialAutoDownloadIds
} from '@vidbee/ui/lib/map-auto-download'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import i18n from '../i18n'
import { ipcServices } from './ipc'

/**
 * Downloads what a map found once the map finishes, so a mapped profile does not
 * wait for someone to come back and select its media. Only maps started from the
 * profile dialogs are followed; subscriptions queue their own new items.
 */

const PREFERENCE_KEY = 'vidbee.mapAutoDownload'
const POLL_MS = 1500
/** A map that has not ended by then is no longer followed. */
const GIVE_UP_MS = 12 * 60 * 60 * 1000
const listeners = new Set<() => void>()

/** The choice for this window; storage only carries it to the next one. */
let preference: boolean | undefined

export const readMapAutoDownload = (): boolean => {
  if (preference === undefined) {
    try {
      preference = globalThis.localStorage?.getItem(PREFERENCE_KEY) !== 'off'
    } catch {
      preference = true
    }
  }
  return preference
}

export const setMapAutoDownload = (enabled: boolean): void => {
  preference = enabled
  try {
    globalThis.localStorage?.setItem(PREFERENCE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Without storage the choice lasts until the window closes.
  }
  for (const listener of listeners) {
    listener()
  }
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** On unless the person turned it off in a profile dialog. */
export const useMapAutoDownload = (): boolean =>
  useSyncExternalStore(subscribe, readMapAutoDownload)

const following = new Set<string>()

const started = (owner: string): void => {
  toast.success(i18n.t('mapAutoDownload.started', { owner }))
}

const failed = (error: unknown): void => {
  toast.error(error instanceof Error ? error.message : i18n.t('notifications.downloadFailed'))
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Runs `settle` once per key after `pending` reports the map has ended. */
const follow = (
  key: string,
  pending: () => Promise<boolean>,
  settle: () => Promise<void>
): void => {
  if (!readMapAutoDownload() || following.has(key)) {
    return
  }
  following.add(key)
  const deadline = Date.now() + GIVE_UP_MS
  void (async () => {
    try {
      while (await pending()) {
        if (Date.now() > deadline) {
          return
        }
        await wait(POLL_MS)
      }
      // The choice is read again here: turning it off mid-map cancels the download.
      if (readMapAutoDownload()) {
        await settle()
      }
    } catch (error) {
      failed(error)
    } finally {
      following.delete(key)
    }
  })()
}

/**
 * An Instagram map request resolves when its category is mapped, so the request
 * itself is the signal. A rejected request has already been reported by its caller.
 */
export const downloadInstagramWhenMapped = (
  request: Promise<InstagramProfileInspection>,
  category: InstagramProfileCategory,
  customDownloadPath?: string
): void => {
  if (!readMapAutoDownload()) {
    return
  }
  const since = Date.now()
  void (async () => {
    let inspection: InstagramProfileInspection
    try {
      inspection = await request
    } catch {
      return
    }
    const input = instagramAutoDownload(inspection, category, since)
    if (!(input && readMapAutoDownload())) {
      return
    }
    try {
      const result = await ipcServices.download.startInstagramProfileDownload({
        ...input,
        newOnly: true,
        customDownloadPath
      })
      if (result.tasks.length > 0) {
        started(`@${inspection.profile.username}`)
      }
    } catch (error) {
      failed(error)
    }
  })()
}

/** Post URLs the download list already holds as saved, waiting or running. */
export const knownDownloadUrls = async (): Promise<Set<string>> => {
  const [history, active] = await Promise.all([
    ipcServices.history.getHistory(),
    ipcServices.download.getActiveDownloads()
  ])
  const known = new Set<string>()
  for (const item of history) {
    if (item.status === 'completed') {
      known.add(item.url)
    }
  }
  for (const item of active) {
    if (item.status !== 'error' && item.status !== 'cancelled') {
      known.add(item.url)
    }
  }
  return known
}

/**
 * Follows one queued social category through the shared job list, then queues the
 * posts that are not saved yet. A job that leaves the list without ever running was
 * cancelled while it waited, and queues nothing.
 */
export const downloadSocialWhenMapped = (
  url: string,
  category: string,
  mapped: SocialMappedProfile,
  destination?: string
): void => {
  const owner = mapped.owner.toLowerCase()
  let ran = false
  follow(
    `social:${mapped.platform}:${owner}:${category}`,
    async () => {
      const jobs = await ipcServices.download.listMappingJobs()
      const job = jobs.find(
        (entry) =>
          entry.mapper === 'social' &&
          entry.platform === mapped.platform &&
          entry.owner.toLowerCase() === owner &&
          entry.category === category
      )
      ran ||= job?.state === 'running'
      return job !== undefined
    },
    async () => {
      if (!ran) {
        return
      }
      const profile = await ipcServices.download.getSocialProfile(url)
      const ids = socialAutoDownloadIds(profile, category, await knownDownloadUrls())
      if (ids.length === 0) {
        return
      }
      const result = await ipcServices.download.downloadSocialProfileItems(
        url,
        category,
        ids,
        destination
      )
      if (result.count > 0) {
        started(`@${profile.owner}`)
      }
    }
  )
}

/** A map marks itself complete a moment before it lets go of the profile. */
const RELEASE_TRIES = 20
const STILL_MAPPING = /mapping before downloading/

/** Follows a browser-profile (OnlyFans, Fansly) map by its saved state. */
export const downloadBrowserProfileWhenMapped = (
  url: string,
  customDownloadPath: string | undefined,
  command: (input: OnlyFansCommand) => Promise<OnlyFansProfile>,
  download: (input: {
    url: string
    itemIds: string[]
    newOnly?: boolean
    customDownloadPath?: string
  }) => Promise<{ count: number }>
): void => {
  let latest: OnlyFansProfile | undefined
  const send = async (itemIds: string[]): Promise<number> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return (await download({ url, itemIds, customDownloadPath, newOnly: true })).count
      } catch (error) {
        const releasing = error instanceof Error && STILL_MAPPING.test(error.message)
        if (!releasing || attempt >= RELEASE_TRIES) {
          throw error
        }
        await wait(POLL_MS)
      }
    }
  }
  follow(
    `browser:${url}`,
    async () => {
      latest = await command({ url, action: 'get' })
      return latest.state === 'mapping'
    },
    async () => {
      let count = 0
      for (const itemIds of downloadBatches(latest ? browserAutoDownloadIds(latest) : [])) {
        count += await send(itemIds)
      }
      if (count > 0) {
        started(`@${latest?.creatorUsername ?? latest?.username ?? ''}`)
      }
    }
  )
}
