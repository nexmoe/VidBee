import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import {
  INSTAGRAM_PROFILE_CATEGORIES,
  normalizeInstagramProfileUrl
} from '@vidbee/downloader-core/instagram-url'
import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { onlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import { categoryLabelKey } from '@vidbee/ui/components/ui/social-profile-dialog'
import {
  resolveDownloadWorkflow,
  resolveProfileMappingSources
} from '@vidbee/ui/lib/download-workflow'
import {
  browserAutoDownloadIds,
  downloadBatches,
  instagramAutoDownload,
  socialAutoDownloadIds
} from '@vidbee/ui/lib/map-auto-download'
import * as MutableHashSet from 'effect/MutableHashSet'
import { useSyncExternalStore } from 'react'
import { refreshMappingJobs } from '../hooks/use-mapping-jobs'
import i18n from '../i18n'
import { browserProfileCommand, browserProfileDownload } from './browser-profile-command'
import { ipcServices } from './ipc'
import { knownDownloadUrls, readMapAutoDownload } from './map-auto-download'
import { createProfileMapQueue, type MapAccount, type MapSource } from './profile-map-queue'

const waitForPoll = () => new Promise<void>((resolve) => setTimeout(resolve, 1000))

const incomplete = (state?: string, message?: string) =>
  new Error(message || i18n.t('profileMapBatch.incomplete', { state: state ?? 'unknown' }))

const matchingJob = async (mapper: MappingJob['mapper'], url: string, category: string) =>
  (await ipcServices.download.listMappingJobs()).find(
    (job) => job.mapper === mapper && job.profileUrl === url && job.category === category
  )

async function mapInstagram(
  url: string,
  category: InstagramProfileCategory,
  signal: AbortSignal
): Promise<InstagramProfileInspection> {
  let settled = false
  const request = ipcServices.download.inspectInstagramProfile(url, [category]).finally(() => {
    settled = true
  })
  const completion = request.then(
    () => undefined,
    () => undefined
  )
  void refreshMappingJobs()
  while (!settled) {
    if (signal.aborted) {
      // Admission can lag the initial IPC call. Keep looking until it settles or is cancelled.
      try {
        const job = await matchingJob('instagram', url, category)
        if (job && (await ipcServices.download.cancelMappingJob(job.id))) {
          break
        }
      } catch {
        // Retry cancellation while the request is still active.
      }
    }
    await Promise.race([completion, waitForPoll()])
  }
  await completion
  void refreshMappingJobs()
  signal.throwIfAborted()
  return request
}

async function mapSocial(url: string, category: string, signal: AbortSignal) {
  let profile = await ipcServices.download.mapSocialProfile(url, category)
  void refreshMappingJobs()
  try {
    while (true) {
      const job = await matchingJob('social', profile.profileUrl, category)
      if (!job) {
        // Read after the job leaves the registry to get its final saved state.
        profile = await ipcServices.download.getSocialProfile(url)
        signal.throwIfAborted()
        return profile
      }
      if (signal.aborted) {
        await ipcServices.download.cancelMappingJob(job.id)
      }
      await waitForPoll()
    }
  } finally {
    void refreshMappingJobs()
  }
}

// The browser saves its final state just before releasing the session lock.
async function afterBrowserRelease<T>(
  run: () => Promise<T>,
  busy: RegExp,
  signal: AbortSignal
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    signal.throwIfAborted()
    try {
      return await run()
    } catch (error) {
      if (attempt >= 20 || !(error instanceof Error && busy.test(error.message))) {
        throw error
      }
      await waitForPoll()
    }
  }
}

async function mapBrowser(url: string, category: 'posts' | 'media', signal: AbortSignal) {
  let profile = await afterBrowserRelease(
    () => browserProfileCommand({ url, category, action: 'map' }),
    /Another (OnlyFans|Fansly) operation is running/,
    signal
  )
  while (profile.state === 'mapping') {
    if (signal.aborted) {
      profile = await browserProfileCommand({ url, action: 'stop' })
    } else {
      await waitForPoll()
      profile = await browserProfileCommand({ url, action: 'get' })
    }
  }
  signal.throwIfAborted()
  return profile
}

async function* mapSources(account: MapAccount, signal: AbortSignal): AsyncIterable<MapSource> {
  const { url, destination } = account
  const instagram = normalizeInstagramProfileUrl(url)
  if (instagram) {
    for (const category of INSTAGRAM_PROFILE_CATEGORIES) {
      yield {
        key: category,
        label: i18n.t(`instagramProfile.categories.${category}`),
        async map(signal, autoDownload) {
          const since = Date.now()
          const inspection = await mapInstagram(instagram.profileUrl, category, signal)
          const mapped = inspection.categories.find((entry) => entry.category === category)
          if (mapped?.state !== 'ready' && mapped?.state !== 'empty') {
            const errorHints = {
              'rate-limited': 'instagramProfile.rateLimitedHint',
              'auth-required': 'instagramProfile.partialHint'
            } as const
            const code = mapped?.errorCode
            const message =
              code === 'rate-limited' || code === 'auth-required' ? i18n.t(errorHints[code]) : code
            throw incomplete(mapped?.state, message)
          }
          const input = instagramAutoDownload(inspection, category, since)
          if (input && autoDownload()) {
            await ipcServices.download.startInstagramProfileDownload({
              ...input,
              newOnly: true,
              customDownloadPath: destination
            })
          }
        }
      }
    }
    return
  }

  const social = resolveMappedProfileSource(url)
  if (social) {
    for (const { key } of social.categories) {
      yield {
        key,
        label: i18n.t(categoryLabelKey(social.platform, key)),
        async map(signal, autoDownload) {
          const profile = await mapSocial(social.profileUrl, key, signal)
          const mapped = profile.categories[key]
          if (mapped?.state !== 'complete') {
            throw incomplete(mapped?.state, mapped?.error)
          }
          if (autoDownload() && mapped.items.some((item) => !item.downloaded)) {
            const ids = socialAutoDownloadIds(profile, key, await knownDownloadUrls())
            for (const batch of downloadBatches(ids)) {
              if (!autoDownload()) {
                break
              }
              await ipcServices.download.downloadSocialProfileItems(
                social.profileUrl,
                key,
                batch,
                destination
              )
            }
          }
        }
      }
    }
    return
  }

  if (resolveDownloadWorkflow(url).surface !== 'browser-profile') {
    throw new Error(i18n.t('profileMapBatch.unsupported'))
  }

  const initial = await browserProfileCommand({ url, action: 'get' })
  const optionsFor = (profile: typeof initial) =>
    resolveProfileMappingSources(url, {
      creatorUsername: profile.creatorUsername,
      chatId: profile.linkedChatId
    }).options

  const options = optionsFor(initial)
  const onlyFans = onlyFansProfile(url)
  if (options.length === 0 && onlyFans) {
    options.push({
      key: 'profile',
      labelKey: 'instagramProfile.categories.posts',
      url: onlyFans.profileUrl,
      category: 'posts'
    })
  }
  const planned = MutableHashSet.fromIterable(options.map((source) => source.url))
  // Mapping a chat can discover its creator. Include the newly linked profile in this batch.
  for (const source of options) {
    signal.throwIfAborted()
    yield {
      key: source.url,
      label: i18n.t(source.labelKey),
      async map(signal, autoDownload) {
        const category = source.key === 'profile' ? 'posts' : source.category
        const mapped = await mapBrowser(source.url, category, signal)
        for (const linked of optionsFor(mapped)) {
          if (!MutableHashSet.has(planned, linked.url)) {
            options.push(linked)
            MutableHashSet.add(planned, linked.url)
          }
        }
        if (mapped.state !== 'complete') {
          throw incomplete(mapped.state, mapped.error)
        }
        if (!autoDownload()) {
          return undefined
        }
        // Browser downloads use the same session as mapping. Admit them after every map.
        return () => downloadBrowserSource(account, source.url, signal, autoDownload)
      }
    }
  }
  if (onlyFans && !onlyFans.purchasedUserId && !options.some(({ key }) => key === 'messages')) {
    throw new Error(i18n.t('profileMapBatch.onlyFansChatMissing'))
  }
}

async function downloadBrowserSource(
  account: MapAccount,
  url: string,
  signal: AbortSignal,
  autoDownload: () => boolean
) {
  if (resolveDownloadWorkflow(url).surface !== 'browser-profile') {
    throw new Error(i18n.t('profileMapBatch.invalid'))
  }

  const latest = await browserProfileCommand({ url, action: 'get' })
  if (latest.state !== 'complete') {
    throw incomplete(latest.state, latest.error)
  }
  for (const itemIds of downloadBatches(browserAutoDownloadIds(latest))) {
    if (!autoDownload()) {
      break
    }
    await afterBrowserRelease(
      () =>
        browserProfileDownload({
          url,
          itemIds,
          newOnly: true,
          customDownloadPath: account.destination
        }),
      /mapping before downloading/,
      signal
    )
  }
}

const storageKey = 'vidbee.profileMapBatch.v1'
export const profileMapQueue = createProfileMapQueue(
  mapSources,
  readMapAutoDownload,
  (error) => (error instanceof Error ? error.message : i18n.t('notifications.downloadFailed')),
  typeof window === 'undefined'
    ? undefined
    : {
        read: () => window.localStorage.getItem(storageKey),
        write: (value) => {
          if (value === null) {
            window.localStorage.removeItem(storageKey)
          } else {
            window.localStorage.setItem(storageKey, value)
          }
        },
        previousFailure: () => i18n.t('profileMapBatch.previousFailure'),
        download: downloadBrowserSource,
        reload: async (scope, signal) => {
          if (!scope.startsWith('party:')) {
            throw new Error(i18n.t('profileMapBatch.invalid'))
          }
          const { loadLinkedMapAccounts } = await import('../pages/parties/PartyMapAccounts')
          return loadLinkedMapAccounts(scope.slice(6), signal)
        }
      }
)

export const useProfileMapQueue = () =>
  useSyncExternalStore(profileMapQueue.subscribe, profileMapQueue.snapshot)

export const profileMapBusy = (state: ReturnType<typeof profileMapQueue.snapshot>) =>
  state?.phase === 'paused' ||
  state?.phase === 'loading' ||
  state?.phase === 'mapping' ||
  state?.phase === 'downloading'

export const mapAllProfileSources = (scope: string, url: string, destination?: string) =>
  profileMapQueue.start(scope, [{ url, label: url, destination }])
