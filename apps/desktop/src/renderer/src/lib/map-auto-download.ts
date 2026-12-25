import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansCommand, OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import {
  browserAutoDownloadIds,
  downloadBatches,
  instagramAutoDownload,
  socialAutoDownloadIds
} from '@vidbee/ui/lib/map-auto-download'
import i18n from '../i18n'
import { clearStartFailures, reportStartFailure } from '../store/download-notices'
import { ipcServices } from './ipc'
import { knownMapAutoDownload, readMapAutoDownload } from './map-queue-client'

/**
 * Downloads what a map found once the map finishes, so a mapped profile does not
 * wait for someone to come back and select its media. Only maps started from the
 * profile dialogs are followed; subscriptions queue their own new items, and the shared
 * mapping queue downloads what its own maps find.
 */

const POLL_MS = 1500
/** A map that has not ended by then is no longer followed. */
const GIVE_UP_MS = 12 * 60 * 60 * 1000

const following = new Set<string>()

/** Each map by the name that a notice about its downloads carries. */
export const mapIds = {
  browser: (url: string): string => `browser:${url}`,
  instagram: (username: string, category: string): string =>
    `instagram:@${username.toLowerCase()}:${category}`,
  social: (platform: string, owner: string, category: string): string =>
    `social:${platform}:${owner.toLowerCase()}:${category}`
}

/** The new group in the download list shows a start. Home shows a notice when there is none. */
const failed = (id: string, owner: string, error: unknown): void => {
  reportStartFailure({
    id,
    message: error instanceof Error ? error.message : i18n.t('notifications.downloadFailed'),
    owner
  })
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
 * Runs `settle` once per key after `pending` reports the map has ended. `settle` returns false
 * when the map did not finish, so an earlier notice about its downloads still holds.
 */
const follow = (
  key: string,
  owner: () => string,
  pending: () => Promise<boolean>,
  settle: () => Promise<boolean>
): void => {
  if (!knownMapAutoDownload() || following.has(key)) {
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
      if ((await readMapAutoDownload()) && (await settle())) {
        clearStartFailures([key])
      }
    } catch (error) {
      failed(key, owner(), error)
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
  if (!knownMapAutoDownload()) {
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
    const mapped = inspection.categories.find((entry) => entry.category === category)
    const finished =
      (mapped?.state === 'ready' || mapped?.state === 'empty') && (mapped.mappedAt ?? 0) >= since
    if (!(finished && (await readMapAutoDownload()))) {
      return
    }
    const { username } = inspection.profile
    const id = mapIds.instagram(username, category)
    const input = instagramAutoDownload(inspection, category, since)
    try {
      if (input) {
        await ipcServices.download.startInstagramProfileDownload({
          ...input,
          newOnly: true,
          customDownloadPath
        })
      }
      clearStartFailures([id])
    } catch (error) {
      failed(id, `@${username}`, error)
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
    mapIds.social(mapped.platform, owner, category),
    () => `@${mapped.owner}`,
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
        return false
      }
      const profile = await ipcServices.download.getSocialProfile(url)
      const ids = socialAutoDownloadIds(profile, category, await knownDownloadUrls())
      if (ids.length > 0) {
        await ipcServices.download.downloadSocialProfileItems(url, category, ids, destination)
      }
      return profile.categories[category]?.state === 'complete'
    }
  )
}

/** A map marks itself complete a moment before it lets go of the profile. */
const RELEASE_TRIES = 20
const STILL_MAPPING = /mapping before downloading/

/** The creator of a browser profile. The link of a saved chat does not hold the name. */
const browserProfileOwner = (url: string, profile: OnlyFansProfile | undefined): string => {
  const name = profile?.creatorUsername ?? (profile?.chatId ? undefined : profile?.username)
  return name ? `@${name}` : url
}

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
  const send = async (itemIds: string[]): Promise<void> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await download({ url, itemIds, customDownloadPath, newOnly: true })
        return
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
    mapIds.browser(url),
    () => browserProfileOwner(url, latest),
    async () => {
      latest = await command({ url, action: 'get' })
      return latest.state === 'mapping'
    },
    async () => {
      for (const itemIds of downloadBatches(latest ? browserAutoDownloadIds(latest) : [])) {
        await send(itemIds)
      }
      return latest?.state === 'complete'
    }
  )
}
