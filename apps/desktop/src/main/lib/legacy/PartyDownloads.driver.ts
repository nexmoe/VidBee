import { constants } from 'node:fs'
import { access, readdir, readFile, stat, statfs } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { fanslyAdapter } from '@vidbee/browser-capture/fansly-profile'
import { onlyFansAdapter } from '@vidbee/browser-capture/onlyfans-profile'
import { resolveDownloadTaskKind, shouldUseGalleryDl } from '@vidbee/downloader-core'
import { failureCause, pausedCauseKey } from '@vidbee/downloader-core/DownloadFailure.model'
import { isMappedProfilePostUrl } from '@vidbee/downloader-core/mapped-profile-source'
import { OnlyFansProfileSchema } from '@vidbee/downloader-core/onlyfans-profile'
import {
  InstagramInventoryJson,
  SocialInventoryJson
} from '@vidbee/downloader-core/ProfilePersistence.model'
import { resolveSocialSource, SocialMediaOptionsSchema } from '@vidbee/downloader-core/social-media'
import type { Task, TaskInput } from '@vidbee/task-queue/Task.model'
import { isDownloadTaskKind } from '@vidbee/task-queue/types'
import type { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as M from 'effect/MutableHashMap'
import * as H from 'effect/MutableHashSet'
import * as O from 'effect/Option'
import * as S from 'effect/Schema'
import { app } from 'electron'
import { PartyFailure } from '../../../shared/Parties.model'
import {
  browserRoute,
  parsePartyPost,
  parsePartyProfile
} from '../../../shared/PartySourceUrls.model'
import { settingsManager } from '../../settings.compatibility'
import { toSharedSettings } from '../command-utils'
import { buildDownloadTaskInput } from '../DownloadsControl.driver'
import type { Candidate, DownloadPort, Outcome, Target } from '../parties/PartyDownloadPort'
import type { PartyServices } from '../parties/PartyServices'
import { peekDesktopTaskQueueRef } from '../queue-ref'
import { retryOptions } from '../retry-options'
import { previewSavedDownload } from './DownloadReconciliation.entry'
import { startOverFailedGroups } from './FailurePause.driver'
import {
  formerFolders,
  isInside,
  partyDestination,
  partyKey,
  profileDestination,
  routePartyTask,
  routes
} from './PartyDestinations.driver'

type Request = Parameters<TaskQueueAPI['add']>[0]
type Settings = ReturnType<typeof settingsManager.getAll>
interface Source {
  readonly file: string
  readonly version: string
  readonly downloaded: boolean
  readonly build: (id: string, directory: string, settings: Settings) => Request
}
type Index = M.MutableHashMap<string, readonly Source[]>
const lookup = <A>(map: M.MutableHashMap<string, A>, key: string) =>
  O.getOrUndefined(M.get(map, key))
const sourceKey = (profile: string, listing: string, post: string) =>
  JSON.stringify([profile, listing, post])
const browserJson = S.decodeUnknownSync(S.fromJsonString(OnlyFansProfileSchema))
const instagramJson = S.decodeUnknownSync(InstagramInventoryJson)
const socialJson = S.decodeUnknownSync(SocialInventoryJson)
const socialOptions = S.decodeUnknownSync(SocialMediaOptionsSchema)
const labels = ['posts', 'reels', 'stories', 'highlights', 'tagged']
const version = async (path: string) => {
  const info = await stat(path, { bigint: true })
  if (!info.isFile() || info.size > 16n * 1024n * 1024n) {
    throw new Error('Invalid inventory')
  }
  return [info.dev, info.ino, info.size, info.ctimeNs].join(':')
}

// Index each inventory once. Never invoke a mapper, refresh a session or inspect a remote URL.
async function inventory(root: string, family: string): Promise<Index> {
  const index = M.empty<string, readonly Source[]>()
  const folder = join(root, `${family}-profiles`)
  const profiles = M.empty<
    string,
    { readonly map: typeof OnlyFansProfileSchema.Type; readonly version: string }
  >()
  const creators = M.empty<string, string>()
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!(entry.isFile() && entry.name.endsWith('.json'))) {
      continue
    }
    const file = join(folder, entry.name)
    try {
      const stamp = await version(file)
      const text = await readFile(file, 'utf8')
      if (family === 'instagram') {
        const map = instagramJson(text)
        const profile = parsePartyProfile(map.profile.profileUrl)
        if (profile?.site !== family || profile.account !== map.profile.username.toLowerCase()) {
          continue
        }
        for (const { category, items } of map.categories) {
          const label = category[0].toUpperCase() + category.slice(1)
          for (const item of items ?? []) {
            const post = parsePartyPost(item.url)
            if (post?.site !== family || !item.assetCount) {
              continue
            }
            const key = sourceKey(profile.url, category, post.post)
            M.set(index, key, [
              {
                file,
                version: stamp,
                downloaded: !!item.downloaded,
                build(id, directory, settings) {
                  const username =
                    map.profile.username.replace(/[.\s]+$/g, '') || 'instagram-profile'
                  const base = join(directory, 'Instagram', username)
                  const path = join(base, label)
                  return {
                    groupKey: 'instagram-profile',
                    maxAttempts: 3,
                    input: {
                      kind: 'instagram-profile-category',
                      url: item.url,
                      title: `@${profile.account} · ${label}`,
                      thumbnail: map.profile.avatarUrl,
                      options: {
                        sourceContext: {
                          version: 1,
                          site: family,
                          account: profile.url,
                          listing: category,
                          post: item.id,
                          ...(item.assetCount === 1 && item.assetIds?.length === 1
                            ? { member: item.assetIds[0] }
                            : {})
                        },
                        type: 'video',
                        settings: toSharedSettings(settings),
                        customDownloadPath: path,
                        downloadPath: path,
                        ...(category === 'highlights'
                          ? {
                              galleryDlBaseDirectory: base,
                              galleryDlDirectorySegments: [label, '{highlight_title}']
                            }
                          : {}),
                        galleryDlDirectoryTemplate: path,
                        galleryDlFilenameTemplate: '{date:%Y-%m-%d}_{media_id}.{extension}',
                        expectedAssetCount: item.assetCount,
                        batchId: id,
                        batchKind: 'instagram-profile',
                        batchTitle: `@${profile.account}`,
                        batchCategory: category,
                        batchOrder: labels.indexOf(category),
                        batchSourceCount: 1,
                        batchAssetCount: item.assetCount
                      }
                    }
                  }
                }
              }
            ])
          }
        }
      } else if (family === 'social') {
        const map = socialJson(text)
        const profile = parsePartyProfile(map.profileUrl)
        if (profile?.site !== map.platform || profile.account !== map.owner.toLowerCase()) {
          continue
        }
        for (const [listing, category] of Object.entries(map.categories)) {
          for (const item of category.items) {
            const post = parsePartyPost(item.url)
            if (post?.site !== map.platform || !isMappedProfilePostUrl(map.platform, item.url)) {
              continue
            }
            const key = sourceKey(profile.url, listing, post.post)
            M.set(index, key, [
              {
                file,
                version: stamp,
                downloaded: !!item.downloaded,
                build(id, directory, settings) {
                  const sourceContext = {
                    version: 1,
                    site: map.platform,
                    account: map.profileUrl,
                    listing,
                    post: item.id
                  }
                  const batch = { batchId: id, batchTitle: `@${map.owner}`, batchOrder: 0 }
                  if (map.platform === 'x' || map.platform === 'tiktok') {
                    return {
                      groupKey: `social:${map.platform}`,
                      input: {
                        kind: 'social-media',
                        url: item.url,
                        title: `${map.platform}: ${item.author}`,
                        options: {
                          ...batch,
                          sourceContext,
                          socialMedia: socialOptions({}),
                          settings: toSharedSettings(settings),
                          customDownloadPath: directory,
                          downloadPath: directory,
                          batchKind: 'social-media',
                          sourceMediaKind: 'mixed'
                        }
                      }
                    }
                  }
                  const input = buildDownloadTaskInput(
                    id,
                    {
                      ...batch,
                      url: item.url,
                      title: item.title,
                      type: 'video',
                      singleVideo: !shouldUseGalleryDl(item.url) && item.videos > 0,
                      customDownloadPath: directory
                    },
                    {
                      readSettings: () => settings,
                      runtimeSettings: toSharedSettings,
                      resolveKind: resolveDownloadTaskKind,
                      resolveSource: resolveSocialSource,
                      parseSocialOptions: socialOptions
                    }
                  )
                  return { input: { ...input, options: { ...input.options, sourceContext } } }
                }
              }
            ])
          }
        }
      } else {
        const map = browserJson(text)
        const route = browserRoute(map.profileUrl)
        if (
          route?.site !== family ||
          route.username !== map.username ||
          route.chatId !== map.chatId ||
          route.purchasedUserId !== map.purchasedUserId ||
          (map.purchasedRoute && route.purchasedRoute !== map.purchasedRoute) ||
          (map.chatRoute && (route.chatRoute ?? 'messages') !== map.chatRoute)
        ) {
          continue
        }
        if (map.linkedChatId && !route.chatId && !route.purchasedUserId) {
          const previous = lookup(creators, map.linkedChatId)
          M.set(
            creators,
            map.linkedChatId,
            previous === undefined || previous === map.username ? map.username : ''
          )
        }
        M.set(profiles, file, { map, version: stamp })
      }
    } catch {
      // A damaged or concurrently replaced map does not authorize any fallback URL.
    }
  }
  for (const [path, { map, version: stamp }] of profiles) {
    const route = browserRoute(map.profileUrl)
    const file = { file: path, version: stamp }
    if (!route) {
      continue
    }
    const owner = route.purchasedUserId
      ? lookup(creators, route.purchasedUserId)
      : route.chatId
        ? map.creatorUsername
        : route.username
    if (!owner) {
      continue
    }
    const profile = parsePartyProfile(`https://${family}.com/${owner}`)
    if (!profile) {
      continue
    }
    const adapter = family === 'onlyfans' ? onlyFansAdapter : fanslyAdapter
    const scope = route.chatId
      ? `chat:${route.chatId}:${route.chatRoute ?? 'messages'}:`
      : route.purchasedUserId
        ? `purchased:${route.purchasedUserId}:${route.purchasedRoute ?? 'all'}:`
        : ''
    for (const item of map.items) {
      if (item.state !== 'available') {
        continue
      }
      const post = route.chatId ? `chat:${route.chatId}:${item.postId}` : item.postId
      const key = sourceKey(profile.url, scope + item.category, post)
      M.set(index, key, [
        ...(lookup(index, key) ?? []),
        {
          ...file,
          downloaded: item.downloaded,
          build(_id, directory, settings) {
            return {
              groupKey: `${family}-browser`,
              input: {
                kind: item.category === 'videos' ? 'video' : 'social-media',
                url: adapter.queueUrl(item, map),
                title: `@${owner} · ${item.category} · ${item.id}`,
                options: {
                  sourceContext: {
                    version: 1,
                    site: family,
                    account: map.profileUrl,
                    listing: route.purchasedRoute ?? route.chatRoute ?? item.category,
                    post: item.postId,
                    member: item.id
                  },
                  ...(scope ? { profileCreator: owner } : {}),
                  onlyFansProfile: map.profileUrl,
                  onlyFansMediaId: item.id,
                  settings: toSharedSettings(settings),
                  customDownloadPath: directory
                }
              }
            }
          }
        }
      ])
    }
  }
  return index
}

const identity = (input: TaskInput) => {
  const member = input.options?.onlyFansMediaId
  if (typeof member === 'string') {
    return JSON.stringify([browserRoute(String(input.options?.onlyFansProfile))?.site, member])
  }
  const post = parsePartyPost(input.url)
  return post ? JSON.stringify([post.site, post.post]) : input.url
}
const queues = new WeakMap<TaskQueueAPI, M.MutableHashMap<string, H.MutableHashSet<string>>>()
function queued(queue: TaskQueueAPI) {
  const known = queues.get(queue)
  if (known) {
    return known
  }
  const index = M.empty<string, H.MutableHashSet<string>>()
  const remember = (task: Readonly<Task> | undefined) => {
    if (
      !(task && isDownloadTaskKind(task.kind)) ||
      task.kind === 'subtitles' ||
      task.input.options?.socialInspect
    ) {
      return
    }
    const key = identity(task.input)
    const ids = lookup(index, key) ?? H.empty<string>()
    H.add(ids, task.id)
    M.set(index, key, ids)
  }
  let cursor: string | null = null
  do {
    const page = queue.list({ limit: 500, cursor })
    for (const task of page.tasks) {
      remember(task)
    }
    cursor = page.nextCursor
  } while (cursor)
  queue.on('transition', (event) => remember(queue.get(event.taskId)))
  queues.set(queue, index)
  return index
}
function duplicate(queue: TaskQueueAPI, input: TaskInput, row: Candidate, id: string) {
  for (const other of lookup(queued(queue), identity(input)) ?? []) {
    if (id === other) {
      continue
    }
    const task = queue.get(other)
    if (!task || task.status === 'failed' || task.status === 'cancelled') {
      continue
    }
    if (
      task.status !== 'completed' ||
      row.kind === 'new' ||
      (row.receipt && task.input.options?.recoveryOf === row.receipt)
    ) {
      return true
    }
  }
  return false
}

async function storage(path: string, anchor: string): Promise<Target> {
  if (!(isAbsolute(path) && isAbsolute(anchor))) {
    throw new Error('Invalid destination')
  }
  let folder = path
  for (;;) {
    try {
      const info = await stat(folder, { bigint: true })
      if (!info.isDirectory()) {
        throw new Error('Invalid directory')
      }
      await access(folder, constants.W_OK + constants.X_OK)
      const space = await statfs(folder, { bigint: true })
      return { path, volume: String(info.dev), free: Number(space.bavail * space.bsize) }
    } catch (error) {
      if (
        !(error instanceof Error && 'code' in error && error.code === 'ENOENT') ||
        folder === anchor ||
        dirname(folder) === folder
      ) {
        throw error
      }
      folder = dirname(folder)
    }
  }
}

/** The queue paused this download, because others of its group failed again and again. */
const isHeld = (task: Readonly<Task>) =>
  task.status === 'paused' && pausedCauseKey(task.statusReason) !== null
function outcome(task: Readonly<Task> | undefined): Outcome {
  if (!task) {
    return 'unavailable'
  }
  if (task.status === 'completed') {
    return 'completed'
  }
  if (task.status === 'cancelled') {
    return 'skipped'
  }
  if (task.status !== 'failed') {
    return isHeld(task) ? 'repeated' : 'queued'
  }
  switch (task.lastError?.category) {
    case 'network-transient':
      return 'network'
    case 'auth-required':
      return 'session'
    case 'http-429':
      return 'rate'
    case 'disk-full':
      return 'space'
    case 'permission-denied':
      return 'storage'
    default:
      return 'failed'
  }
}
const status = (id: string): Outcome => {
  // Opening the library can race queue hydration. Keep the slot until the queue is ready.
  const queue = peekDesktopTaskQueueRef()
  return queue ? outcome(queue.get(id)) : 'queued'
}
const cause = (id: string) =>
  failureCause(peekDesktopTaskQueueRef()?.get(id)?.lastError?.rawMessage)
const invalid = () => PartyFailure.make({ code: 'unavailable' })
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: invalid })
const unavailable = { state: 'unavailable', target: { path: '', free: null, volume: '' } } as const
const present = S.Struct({ member: S.String })
const mediaId = (input: TaskInput) => String(input.options?.onlyFansMediaId)

/** Borrow the recovered queue. Previews only inspect saved inventories, receipts and filesystems. */
export function makePartyDownloads(root: string): DownloadPort {
  const maps = M.empty<string, Index>()
  const volumes = M.empty<string, Target>()
  let snapshot: Settings | undefined
  const begin = () => {
    M.clear(maps)
    M.clear(volumes)
    snapshot = undefined
  }
  const plan = Effect.fnUntraced(function* (
    services: PartyServices,
    row: Candidate,
    id: string,
    preview: boolean
  ) {
    const queue = peekDesktopTaskQueueRef()
    if (!queue) {
      return yield* Effect.fail(invalid())
    }
    const profile = parsePartyProfile(row.profile)
    if (
      !profile ||
      profile.site !== row.site ||
      row.kind === 'excluded' ||
      row.kind === 'unavailable'
    ) {
      return
    }
    if (preview && !snapshot) {
      snapshot = settingsManager.getAll()
    }
    const settings = preview && snapshot ? snapshot : settingsManager.getAll()
    const configured = settings.downloadPath?.trim()
    const base = configured || join(app.getPath('downloads'), 'VidBee')
    const {
      saved: folders,
      custom,
      party
    } = yield* Effect.try({
      try: () => ({
        saved: routes(root),
        custom: profileDestination(root, row.profile),
        party: partyDestination(root, row.profile)
      }),
      catch: invalid
    })
    let requests: readonly Request[]
    if (row.receipt === null) {
      const browser = row.site === 'onlyfans' || row.site === 'fansly'
      const family = browser || row.site === 'instagram' ? row.site : 'social'
      let index = lookup(maps, family)
      if (!index) {
        index = yield* io(() => inventory(root, family))
        M.set(maps, family, index)
      }
      const key = sourceKey(profile.url, row.listing, row.post)
      let matches = lookup(index, key)
      if (!matches?.length || matches.length > 1024) {
        return
      }
      if (!preview) {
        for (const source of matches) {
          if ((yield* io(() => version(source.file))) !== source.version) {
            index = yield* io(() => inventory(root, family))
            M.set(maps, family, index)
            matches = lookup(index, key)
            if (!matches?.length || matches.length > 1024) {
              return
            }
            break
          }
        }
      }
      const held = H.empty<string>()
      if (browser && (row.partial || row.member !== undefined)) {
        const existingMembers = yield* services.db.rows(
          present,
          `SELECT DISTINCT s.member FROM mapped_post m
          JOIN observation s ON s.observed_id=m.observed_id AND s.listing=m.listing AND s.post=m.post
          JOIN occurrence o ON o.id=s.occurrence_id WHERE m.id=? AND o.current=1 AND o.available=1
          AND s.state IN ('supported','attached')`,
          row.mappedId
        )
        for (const { member } of existingMembers) {
          H.add(held, member)
        }
      }
      requests = matches
        .filter((source) => row.kind !== 'new' || !source.downloaded)
        .map((source) => source.build(id, base, settings))
        .filter((request) => !H.has(held, String(request.input.options?.onlyFansMediaId)))
      if (!requests.length) {
        return { duplicate: true } as const
      }
    } else {
      const saved = queue.get(row.receipt)
      if (
        saved?.status !== 'completed' ||
        saved.enteredStatusAt !== row.saved ||
        !isDownloadTaskKind(saved.kind) ||
        saved.kind === 'playlist' ||
        saved.kind === 'subtitles' ||
        saved.input.options?.socialInspect
      ) {
        return
      }
      const paths = yield* services.evidence.reconciliationPaths(
        saved.id,
        saved.createdAt,
        row.saved,
        saved.output?.filePath
      )
      const check = yield* io(() =>
        previewSavedDownload(saved, paths, new AbortController().signal)
      )
      if (check === 'queued' || check === 'replaced') {
        return { duplicate: true } as const
      }
      if (check === 'unavailable' || queue.get(saved.id)?.updatedAt !== saved.updatedAt) {
        return
      }
      requests = [
        {
          priority: saved.priority,
          groupKey: saved.groupKey,
          maxAttempts: saved.maxAttempts,
          input: { ...saved.input, options: { ...saved.input.options, recoveryOf: saved.id } }
        }
      ]
    }
    // The dispatch finds the folder. It can change while a task waits, so the task keeps the usual path.
    const routed = requests.map((built) => {
      const request = custom
        ? built
        : {
            ...built,
            input: { ...built.input, options: { partyId: row.partyId, ...built.input.options } }
          }
      const { input } = routePartyTask(
        root,
        { input: request.input, taskId: id, attemptId: '', attemptNumber: 0 },
        { general: () => base }
      )
      const followed = input !== request.input
      const options = input.options ?? {}
      const path =
        (followed ? undefined : custom) ||
        options.customDownloadPath ||
        options.downloadPath ||
        base
      if (typeof path !== 'string' || !isAbsolute(path)) {
        return undefined
      }
      return {
        path,
        followed,
        request: followed
          ? request
          : {
              ...request,
              input: {
                ...input,
                options: { ...options, customDownloadPath: path, downloadPath: path }
              }
            }
      }
    })
    const first = routed[0]
    if (!first || routed.some((next) => next?.path !== first.path)) {
      return
    }
    const { path, followed } = first
    const seen = H.empty<string>()
    const resolved = routed
      .flatMap((next) => next?.request ?? [])
      .filter((request) => {
        const key = identity(request.input)
        if (H.has(seen, key)) {
          return false
        }
        H.add(seen, key)
        return true
      })
    // A browser post can contain multiple independent queue tasks. Keep the
    // remaining members when another queue owner has already admitted one.
    const pending = resolved.filter(
      ({ input }) =>
        (row.member === undefined || mediaId(input) === row.member) &&
        !duplicate(queue, input, row, id)
    )
    if (!pending.length) {
      return { duplicate: true } as const
    }
    // The usual subfolders are created on demand below a party folder or the general folder.
    const home = [folders[partyKey(row.partyId)], party].find(
      (folder) => folder !== undefined && isInside(folder, path)
    )
    const automatic = (followed || !row.receipt) && isInside(base, path)
    const anchor = custom
      ? path
      : (home ?? (automatic ? configured || app.getPath('downloads') : path))
    return { duplicate: false, requests: pending, path, anchor, followed } as const
  })
  const prepare = Effect.fnUntraced(function* (services: PartyServices, row: Candidate) {
    const next = yield* plan(services, row, '', true)
    if (!next) {
      return unavailable
    }
    if (next.duplicate) {
      return { ...unavailable, state: 'duplicate' } as const
    }
    let target = lookup(volumes, next.path)
    if (!target) {
      target = yield* io(() => storage(next.path, next.anchor))
      M.set(volumes, next.path, target)
    }
    if (row.receipt === null && (row.site === 'onlyfans' || row.site === 'fansly')) {
      const members = next.requests.map((request) => mediaId(request.input))
      return { state: 'eligible', target, members } as const
    }
    return { state: 'eligible', target } as const
  })
  const admit = Effect.fnUntraced(function* (
    services: PartyServices,
    row: Candidate,
    target: Target,
    id: string,
    retry: boolean
  ) {
    const queue = peekDesktopTaskQueueRef()
    if (!queue) {
      return yield* Effect.fail(invalid())
    }
    const known = queue.get(id)
    if (known && isHeld(known)) {
      return yield* io(async () => {
        await queue.resume(id)
        return status(id)
      })
    }
    // Held here and started again in Home, it can have failed there for a reason that stops a batch.
    // Without a new attempt, that old failure would stop the batch each time the user goes on.
    const again = retry || (known?.status === 'failed' && outcome(known) !== 'failed')
    if (known && !again) {
      return status(id)
    }
    const next = yield* plan(services, row, id, false)
    if (!next || next.duplicate) {
      return 'skipped' as const
    }
    // The party can change its folder after the preview, and the account can get its own. The rest of
    // the batch follows, as waiting downloads do. Any other change needs a new preview.
    const moved =
      next.path !== target.path &&
      (next.followed ||
        formerFolders(routes(root), row.partyId).some((folder) => isInside(folder, target.path)))
    if (next.path !== target.path && !moved) {
      return 'storage' as const
    }
    const current = yield* Effect.option(io(() => storage(next.path, next.anchor)))
    if (O.isNone(current) || !(moved || current.value.volume === target.volume)) {
      return 'storage' as const
    }
    if ((current.value.free ?? 0) < Math.max(row.bytes ?? 0, 1)) {
      return 'space' as const
    }
    return yield* io(async (): Promise<Outcome> => {
      const group = next.requests[0].groupKey
      if (
        group &&
        (group === 'instagram-profile' || group.endsWith('-browser') || group.startsWith('social:'))
      ) {
        await queue.setMaxPerGroup(group, 1)
      }
      if (row.receipt) {
        const receipt = queue.get(row.receipt)
        if (receipt?.status !== 'completed' || receipt.enteredStatusAt !== row.saved) {
          return 'skipped'
        }
      }
      // One durable claim always corresponds to one queue task, including browser galleries.
      const request = next.requests[0]
      if (next.requests.length !== 1) {
        return 'unavailable'
      }
      const existing = queue.get(id)
      if (existing) {
        if (identity(existing.input) !== identity(request.input)) {
          return 'unavailable'
        }
        if (again && (existing.status === 'failed' || existing.status === 'cancelled')) {
          await queue.retryManual(id, retryOptions(existing))
        }
        return status(id)
      }
      if (duplicate(queue, request.input, row, id)) {
        return 'skipped'
      }
      const added = await queue.add({ ...request, id })
      return added.id === id ? 'queued' : 'skipped'
    }).pipe(Effect.orElseSucceed(() => 'failed' as const))
  })
  return {
    begin,
    status,
    cause,
    startOver: startOverFailedGroups,
    prepare: (services, row) =>
      prepare(services, row).pipe(Effect.orElseSucceed(() => unavailable)),
    admit
  }
}
