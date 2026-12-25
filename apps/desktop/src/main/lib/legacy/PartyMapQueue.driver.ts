import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { InstagramProfileCategory } from '@vidbee/downloader-core'
import { fanslyProfile } from '@vidbee/downloader-core/fansly-profile'
import {
  INSTAGRAM_PROFILE_CATEGORIES,
  normalizeInstagramProfileUrl
} from '@vidbee/downloader-core/instagram-url'
import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import {
  type OnlyFansCommand,
  type OnlyFansProfile,
  onlyFansProfile
} from '@vidbee/downloader-core/onlyfans-profile'
import { categoryLabelKey } from '@vidbee/ui/lib/category-label-key'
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
import * as Effect from 'effect/Effect'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Stream from 'effect/Stream'
import type { MapErrorCode } from '../../../shared/PartyMapQueue.model'
import type { downloadEngine } from '../download-facade'
import { withPartyHost } from '../parties/PartyHost.entry'
import type { MapQueuePort, MapSource } from '../parties/PartyMapQueue'
import { CheckpointProblem, type MapAccount, MapProblem } from '../parties/PartyMapQueue.model'
import type { PartyServices } from '../parties/PartyServices'

/** The parts of the download engine that map a profile and queue what a map found. */
export type MapEngine = Pick<
  typeof downloadEngine,
  | 'cancelMappingJob'
  | 'downloadFanslyProfile'
  | 'downloadOnlyFansProfile'
  | 'downloadSocialProfileItems'
  | 'fanslyProfileCommand'
  | 'getActiveDownloads'
  | 'getSocialProfile'
  | 'inspectInstagramProfile'
  | 'listMappingJobs'
  | 'mapSocialProfile'
  | 'onlyFansProfileCommand'
  | 'startInstagramProfileDownload'
>
interface MapQueueDesktop {
  readonly accounts: MapQueuePort['accounts']
  readonly canMap: MapQueuePort['canMap']
  readonly closing: () => boolean
  readonly engine: MapEngine
  readonly file: string
  /** Finished entries of the download list. */
  readonly history: () => readonly { readonly url: string; readonly status: string }[]
  readonly pollMs?: number
}
type Page = Effect.Success<ReturnType<PartyServices['directory']['profiles']>>
type Wanted = () => Promise<boolean>

const problem = (code: MapErrorCode, state?: string, message?: string) =>
  MapProblem.make({ code, state: state ?? null, message: message || null })
const incomplete = (state?: string, message?: string) =>
  problem('incomplete', state ?? 'unknown', message)
const toProblem = (error: unknown) =>
  error instanceof MapProblem
    ? error
    : problem('failed', undefined, error instanceof Error ? error.message : undefined)

/** Runs one mapper job. An interruption waits until the mapper has let go of the profile. */
const mapperJob = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.callback<A, MapProblem>((resume, signal) => {
    const settled = run(signal).then(
      (value) => resume(Effect.succeed(value)),
      (error: unknown) => resume(Effect.fail(toProblem(error)))
    )
    return Effect.promise(() => settled)
  })

/** The map worked. Only the downloads of what it found could not start. */
const startDownloads = async (start: () => Promise<unknown>): Promise<void> => {
  try {
    await start()
  } catch (error) {
    throw problem('downloadFailed', undefined, error instanceof Error ? error.message : undefined)
  }
}

const instagramErrors: Readonly<Record<string, MapErrorCode>> = {
  'rate-limited': 'rateLimited',
  'auth-required': 'authRequired'
}

const browserOptions = (url: string, profile: OnlyFansProfile) =>
  resolveProfileMappingSources(url, {
    creatorUsername: profile.creatorUsername,
    chatId: profile.linkedChatId
  }).options

/** Never the id of a window or of the MCP server, so their paging stays apart. */
const queueClient = -2

/** Snapshot the linked accounts of a party in the order of the account list. Fails when the party does not exist. */
export const linkedMapAccounts: MapQueuePort['accounts'] = Effect.fn('PartyMapQueue.accounts')(
  function* (partyId: string) {
    const accounts: MapAccount[] = []
    const seen = MutableHashSet.empty<string>()
    let cursor: string | null = null
    do {
      const input = { partyId, limit: 100, ...(cursor ? { cursor } : {}) }
      const page: Page = yield* withPartyHost((host) =>
        host.read((app) =>
          Effect.andThen(
            app.directory.requireParty(partyId),
            app.directory.profiles(queueClient, input)
          )
        )
      ).pipe(Effect.mapError((failure) => problem('failed', failure.code)))
      for (const row of page.rows) {
        if (row.standing === 'live' && !MutableHashSet.has(seen, row.url)) {
          MutableHashSet.add(seen, row.url)
          accounts.push({ url: row.url, name: row.account, site: row.site })
        }
      }
      cursor = page.next
    } while (cursor)
    return accounts
  },
  // The library may change between two pages. Read the list again from its start then.
  Effect.retry({ times: 3, while: ({ state }) => state === 'staleCursor' })
)

export const canMapProfile: MapQueuePort['canMap'] = (partyId, url) =>
  withPartyHost((host) => host.read((app) => app.directory.canMap(partyId, url))).pipe(
    Effect.mapError((failure) => problem('failed', failure.code))
  )

/** Borrow the mappers and the download list for the shared mapping queue. */
export const makeMapQueuePort = ({
  accounts,
  canMap,
  closing,
  engine,
  file,
  history,
  pollMs = 1000
}: MapQueueDesktop): MapQueuePort => {
  const nextPoll = () => new Promise<void>((resolve) => setTimeout(resolve, pollMs))
  const matchingJob = (mapper: MappingJob['mapper'], url: string, category: string) =>
    engine
      .listMappingJobs()
      .find((job) => job.mapper === mapper && job.profileUrl === url && job.category === category)

  /** Post URLs the download list already holds as saved, waiting or running. */
  const knownDownloads = () => {
    const known = MutableHashSet.empty<string>()
    for (const item of history()) {
      if (item.status === 'completed') {
        MutableHashSet.add(known, item.url)
      }
    }
    for (const item of engine.getActiveDownloads()) {
      if (item.status !== 'error' && item.status !== 'cancelled') {
        MutableHashSet.add(known, item.url)
      }
    }
    return { has: (url: string) => MutableHashSet.has(known, url) }
  }

  const mapInstagram = async (
    url: string,
    category: InstagramProfileCategory,
    signal: AbortSignal
  ) => {
    let settled = false
    const request = engine.inspectInstagramProfile(url, [category]).finally(() => {
      settled = true
    })
    const completion = request.then(
      () => undefined,
      () => undefined
    )
    while (!settled) {
      if (signal.aborted) {
        // Admission can lag the request. Keep looking until it settles or is cancelled.
        const job = matchingJob('instagram', url, category)
        if (job && (await engine.cancelMappingJob(job.id).catch(() => false))) {
          break
        }
      }
      await Promise.race([completion, nextPoll()])
    }
    return request
  }

  const mapSocial = async (url: string, category: string, signal: AbortSignal) => {
    const started = engine.mapSocialProfile(url, category)
    while (true) {
      const job = matchingJob('social', started.profileUrl, category)
      if (!job) {
        // Read after the job leaves the registry to get its final saved state.
        return engine.getSocialProfile(url)
      }
      if (signal.aborted) {
        await engine.cancelMappingJob(job.id)
      }
      await nextPoll()
    }
  }

  const browserCommand = async (input: OnlyFansCommand): Promise<OnlyFansProfile> =>
    fanslyProfile(input.url)
      ? engine.fanslyProfileCommand(input)
      : engine.onlyFansProfileCommand(input)

  // The browser saves its final state just before releasing the session lock.
  const afterRelease = async <T>(run: () => Promise<T>, busy: RegExp, signal: AbortSignal) => {
    for (let attempt = 1; ; attempt += 1) {
      signal.throwIfAborted()
      try {
        return await run()
      } catch (error) {
        if (attempt >= 20 || !(error instanceof Error && busy.test(error.message))) {
          throw error
        }
        await nextPoll()
      }
    }
  }

  const mapBrowser = async (url: string, category: 'posts' | 'media', signal: AbortSignal) => {
    let profile = await afterRelease(
      () => browserCommand({ url, category, action: 'map' }),
      /Another (OnlyFans|Fansly) operation is running/,
      signal
    )
    while (profile.state === 'mapping') {
      if (signal.aborted) {
        profile = await browserCommand({ url, action: 'stop' })
      } else {
        await nextPoll()
        profile = await browserCommand({ url, action: 'get' })
      }
    }
    return profile
  }

  const downloadBrowser = async (
    account: MapAccount,
    url: string,
    signal: AbortSignal,
    wanted: Wanted
  ) => {
    if (resolveDownloadWorkflow(url).surface !== 'browser-profile') {
      throw problem('invalid')
    }
    const latest = await browserCommand({ url, action: 'get' })
    if (latest.state !== 'complete') {
      throw incomplete(latest.state, latest.error)
    }
    const download = fanslyProfile(url)
      ? engine.downloadFanslyProfile.bind(engine)
      : engine.downloadOnlyFansProfile.bind(engine)
    for (const itemIds of downloadBatches(browserAutoDownloadIds(latest))) {
      if (!(await wanted())) {
        break
      }
      await afterRelease(
        () => download({ url, itemIds, newOnly: true, customDownloadPath: account.destination }),
        /mapping before downloading/,
        signal
      )
    }
  }

  const source = (
    key: string,
    category: string,
    labelKey: string,
    map: (signal: AbortSignal, wanted: Wanted) => Promise<boolean>
  ): MapSource => ({
    key,
    category,
    labelKey,
    map: (wanted) => mapperJob((signal) => map(signal, () => Effect.runPromise(wanted)))
  })

  async function* mapSources(account: MapAccount): AsyncGenerator<MapSource> {
    const { url, destination } = account
    const instagram = normalizeInstagramProfileUrl(url)
    if (instagram) {
      for (const category of INSTAGRAM_PROFILE_CATEGORIES) {
        yield source(
          category,
          category,
          `instagramProfile.categories.${category}`,
          async (signal, wanted) => {
            const since = Date.now()
            const inspection = await mapInstagram(instagram.profileUrl, category, signal)
            const mapped = inspection.categories.find((entry) => entry.category === category)
            if (mapped?.state !== 'ready' && mapped?.state !== 'empty') {
              const known = instagramErrors[mapped?.errorCode ?? '']
              throw known
                ? problem(known, mapped?.state)
                : incomplete(mapped?.state, mapped?.errorCode)
            }
            const input = instagramAutoDownload(inspection, category, since)
            if (input && (await wanted())) {
              await startDownloads(() =>
                engine.startInstagramProfileDownload({
                  ...input,
                  newOnly: true,
                  customDownloadPath: destination
                })
              )
            }
            return false
          }
        )
      }
      return
    }

    const social = resolveMappedProfileSource(url)
    if (social) {
      for (const { key } of social.categories) {
        yield source(key, key, categoryLabelKey(social.platform, key), async (signal, wanted) => {
          const profile = await mapSocial(social.profileUrl, key, signal)
          const mapped = profile.categories[key]
          if (mapped?.state !== 'complete') {
            throw incomplete(mapped?.state, mapped?.error)
          }
          if (mapped.items.some((item) => !item.downloaded) && (await wanted())) {
            const ids = socialAutoDownloadIds(profile, key, knownDownloads())
            for (const batch of downloadBatches(ids)) {
              if (!(await wanted())) {
                break
              }
              await startDownloads(() =>
                engine.downloadSocialProfileItems(social.profileUrl, key, batch, destination)
              )
            }
          }
          return false
        })
      }
      return
    }

    if (resolveDownloadWorkflow(url).surface !== 'browser-profile') {
      throw problem('unsupported')
    }
    const options = browserOptions(url, await browserCommand({ url, action: 'get' }))
    const onlyFans = onlyFansProfile(url)
    if (options.length === 0 && onlyFans) {
      options.push({
        key: 'profile',
        labelKey: 'instagramProfile.categories.posts',
        url: onlyFans.profileUrl,
        category: 'posts'
      })
    }
    const planned = MutableHashSet.fromIterable(options.map((option) => option.url))
    // Mapping a chat can discover its creator. Include the newly linked profile in this run.
    for (const option of options) {
      yield source(option.url, option.key, option.labelKey, async (signal, wanted) => {
        const category = option.key === 'profile' ? 'posts' : option.category
        const mapped = await mapBrowser(option.url, category, signal)
        for (const linked of browserOptions(url, mapped)) {
          if (!MutableHashSet.has(planned, linked.url)) {
            options.push(linked)
            MutableHashSet.add(planned, linked.url)
          }
        }
        if (mapped.state !== 'complete') {
          throw incomplete(mapped.state, mapped.error)
        }
        // Browser downloads use the same session as mapping. The queue admits them after every map.
        return wanted()
      })
    }
    if (onlyFans && !onlyFans.purchasedUserId && !options.some(({ key }) => key === 'messages')) {
      throw problem('chatMissing')
    }
  }

  const describe: MapQueuePort['describe'] = (url, key) => {
    if (normalizeInstagramProfileUrl(url)) {
      return { category: key, labelKey: `instagramProfile.categories.${key}` }
    }
    const social = resolveMappedProfileSource(url)
    if (social) {
      return { category: key, labelKey: categoryLabelKey(social.platform, key) }
    }
    const known = [url, key]
      .flatMap((address) => resolveProfileMappingSources(address).options)
      .find((option) => option.url === key)
    return known ? { category: known.key, labelKey: known.labelKey } : null
  }

  const storage = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: () => CheckpointProblem.make({}) })
  return {
    accounts,
    canMap,
    closing,
    describe,
    download: (account, key, wanted) =>
      mapperJob((signal) => downloadBrowser(account, key, signal, () => Effect.runPromise(wanted))),
    sources: (account) => Stream.fromAsyncIterable(mapSources(account), toProblem),
    store: {
      read: storage(async () => {
        try {
          return await readFile(file, 'utf8')
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return null
          }
          throw error
        }
      }),
      setAside: Effect.promise(() =>
        rename(file, file.replace(/(\.json)?$/, '.invalid.json')).catch(() => undefined)
      ),
      write: (text) =>
        storage(async () => {
          const temporary = `${file}.tmp`
          try {
            await writeFile(temporary, text, { mode: 0o600 })
            await rename(temporary, file)
          } catch (error) {
            await rm(temporary, { force: true }).catch(() => undefined)
            throw error
          }
        })
    }
  }
}
