import path from 'node:path'
import { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { onlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { InstagramProfileInspection } from '@vidbee/downloader-core/types'
import { SocialMediaOptionsSchema } from '@vidbee/downloader-core-legacy/social-media'
import type { SocialMappedProfile } from '@vidbee/downloader-core-legacy/social-media-service'
import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import { resolveProfileMappingSources } from '@vidbee/ui/lib/download-workflow'
import { downloadBatches } from '@vidbee/ui/lib/map-auto-download'
import * as S from 'effect/Schema'
import { z } from 'zod'
import { downloadEngine } from '../lib/download-facade'
import { admitInstagramMap } from './instagram-admission'
import {
  defineMcpSchemaTool,
  defineMcpTool,
  mcpId,
  mcpLimit,
  mcpOffset,
  mcpPage,
  mcpWebUrl
} from './tool'

const destination = z
  .string()
  .min(1)
  .max(4096)
  .refine(path.isAbsolute, 'Use an absolute destination path')
  .optional()
const category = z.string().min(1).max(80)
const instagramCategory = z.enum(['posts', 'reels', 'stories', 'highlights', 'tagged'])
const page = { offset: mcpOffset, limit: mcpLimit }
const selectedIds = z.array(mcpId).min(1).max(100)
const browserIds = z
  .array(z.string().regex(/^\d{1,40}$/))
  .min(1)
  .max(1000)
const browserPlatform = z.enum(['onlyfans', 'fansly'])

/** Omit the potentially large inventories until a category page is requested. */
function profileSummary(profile: SocialMappedProfile) {
  const sources = resolveMappedProfileSource(profile.profileUrl)?.categories ?? []
  return {
    ...profile,
    categories: Object.fromEntries(
      Object.entries(profile.categories).map(([key, value]) => [
        key,
        {
          state: value.state,
          error: value.error ? sanitizeOutput(value.error) : undefined,
          requiresAuth: sources.find((source) => source.key === key)?.requiresAuth,
          total: value.items.length
        }
      ])
    )
  }
}

function browserCommand(
  platform: z.output<typeof browserPlatform>,
  input: {
    url: string
    action: 'get' | 'open' | 'map' | 'stop'
    category: 'media' | 'photos' | 'videos' | 'posts'
  }
) {
  return platform === 'onlyfans'
    ? downloadEngine.onlyFansProfileCommand(input)
    : downloadEngine.fanslyProfileCommand(input)
}

/** The source tabs of the window's browser mapper: each is mapped with its own url and category. */
function browserSources(
  url: string,
  profile?: { creatorUsername?: string; chatId?: string; linkedChatId?: string } | null
) {
  const { options } = resolveProfileMappingSources(url, {
    creatorUsername: profile?.creatorUsername,
    chatId: profile?.linkedChatId ?? profile?.chatId
  })
  const creator = onlyFansProfile(url)
  // The window shows no tabs for a creator without a known chat; the profile itself can be mapped.
  return options.length || !creator
    ? options.map(({ key, url, category }) => ({ key, url, category }))
    : [{ key: 'profile', url: creator.profileUrl, category: 'media' as const }]
}

/** Unlocked items of a saved map that are not saved yet. */
async function newBrowserItems(platform: z.output<typeof browserPlatform>, url: string) {
  const profile = await browserCommand(platform, { url, action: 'get', category: 'media' })
  return (profile?.items ?? [])
    .filter((item) => item.state === 'available' && !item.downloaded)
    .map((item) => item.id)
}

const mapsOnly = (download: string) =>
  `This tool downloads nothing, whatever autoDownload in get_map_queue says: when the map has ended, queue what it found with ${download}. For a map that also downloads what is new while autoDownload is on, call control_map_queue with action start and url; it maps every category of the profile.`

function instagramPage(profile: InstagramProfileInspection, offset: number, limit: number) {
  return {
    ...profile,
    categories: profile.categories.map(({ items, ...summary }) => ({
      ...summary,
      ...mcpPage(items ?? [], offset, limit)
    }))
  }
}

/** Expose all Desktop social mappers and their existing authenticated download paths. */
export function createMcpSocialTools() {
  return [
    defineMcpSchemaTool(
      'list_mapping_jobs',
      'List queued and running Instagram and social profile maps, oldest first. Match profileUrl and category before using cancel_mapping_job. Each page reads the live queue. Following nextOffset can skip jobs as the queue changes, so reaching the end does not prove a job is absent. Restart at offset 0 if a job is missing and check the saved profile for results. For OnlyFans or Fansly use browser_profile_command with action get.',
      S.Struct({
        offset: S.optionalKey(S.Int.check(S.isGreaterThanOrEqualTo(0))),
        limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 })))
      }),
      ({ offset = 0, limit = 25 }) => mcpPage(downloadEngine.listMappingJobs(), offset, limit),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'cancel_mapping_job',
      'Stop one queued or running category map by id from list_mapping_jobs. Other categories keep their places. Returns false if the job is no longer available.',
      S.Struct({ id: MappingJob.fields.id.check(S.isMinLength(1)) }),
      ({ id }) => downloadEngine.cancelMappingJob(id),
      { destructiveHint: true }
    ),
    defineMcpTool(
      'list_social_profiles',
      'List saved Facebook, X, TikTok, RedGIFs, VSCO, Threads, Pinterest, Snapchat, LinkedIn, YouTube and VK maps with per-category counts and progress. Read get_social_profile for item pages.',
      z.object(page),
      ({ offset, limit }) =>
        mcpPage(downloadEngine.listSocialProfiles().map(profileSummary), offset, limit),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_social_profile',
      'Read profile identity, available categories and mapping progress. requiresAuth says that a category can only be mapped while signed in (open_social_profile_login). With category, return a bounded saved item page; follow nextOffset. This initializes a saved map if absent. YouTube items are videos: queue them here, or pass their URLs to download_batch with type subtitles to fetch only their transcripts.',
      z.object({ url: mcpWebUrl, category: category.optional(), ...page }),
      ({ url, category: key, offset, limit }) => {
        const profile = downloadEngine.getSocialProfile(url)
        const selected = key ? profile.categories[key] : undefined
        if (key && !selected) {
          throw new Error('Unsupported profile category')
        }
        return {
          ...profileSummary(profile),
          ...(selected ? { category: key, ...mcpPage(selected.items, offset, limit) } : {})
        }
      },
      { idempotentHint: true }
    ),
    defineMcpTool(
      'map_social_profile',
      `Start a saved profile category map for Facebook, X, TikTok, RedGIFs, VSCO, Threads, Pinterest, Snapchat, LinkedIn, YouTube or VK. Read get_social_profile for available categories first. Returns admission; poll get_social_profile until terminal. ${mapsOnly('download_social_profile_items')} Mapping reuses existing site authentication, except for LinkedIn and VK, which are always mapped anonymously; stop_social_profile cancels traversal and preserves mapped items.`,
      z.object({ url: mcpWebUrl, category }),
      ({ url, category: key }) => profileSummary(downloadEngine.mapSocialProfile(url, key)),
      { openWorldHint: true }
    ),
    defineMcpTool(
      'stop_social_profile',
      'Stop a profile traversal and retain its partial saved inventory.',
      z.object({ url: mcpWebUrl }),
      async ({ url }) => profileSummary(await downloadEngine.stopSocialProfile(url)),
      { idempotentHint: true }
    ),
    defineMcpTool(
      'open_social_profile_login',
      'Open the existing Desktop browser login flow for a supported social profile. The user signs in in the browser; no credentials are accepted or returned.',
      z.object({ url: mcpWebUrl }),
      ({ url }) => downloadEngine.openSocialProfileLogin(url),
      { openWorldHint: true }
    ),
    defineMcpTool(
      'download_social_profile_items',
      'Queue up to 100 saved mapped post IDs, from get_social_profile with a category, through the Desktop platform downloader. Returns the admitted count and the task ids. A post that is already queued or downloaded may add no task. An error next to ids means that queueing stopped there: the tasks of these ids run, but the remaining posts were not queued. Read the url of each task with get_task and call again with the posts that have none. Use the ids with get_task for progress, manage_task for cancellation and link_party_media to add the downloads to a party. Repeat with further saved pages for a whole profile.',
      z.object({ url: mcpWebUrl, category, ids: selectedIds, destination }),
      async ({ url, category: key, ids, destination: folder }) => {
        const taskIds: string[] = []
        try {
          const { count } = await downloadEngine.queueSocialProfileItems(
            url,
            key,
            ids,
            folder,
            (admitted) => {
              taskIds.push(...admitted)
            }
          )
          return { count, ids: taskIds }
        } catch (error) {
          if (!taskIds.length) {
            throw error
          }
          const reason = error instanceof Error ? error.message : 'Queueing failed.'
          return { count: taskIds.length, ids: taskIds, error: sanitizeOutput(reason) }
        }
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'inspect_social_media',
      'Preview a supported X, Reddit or TikTok post/collection without downloading assets. Uses saved authentication and the Desktop bounded preview (three media posts, 30 seconds).',
      z.object({ url: mcpWebUrl }),
      ({ url }) => downloadEngine.inspectSocialMedia(url),
      { readOnlyHint: true, openWorldHint: true }
    ),
    defineMcpTool(
      'download_social_media',
      'Queue X, Reddit or TikTok collection/gallery downloads with category and media/date/post filters. Reuses saved authentication and the original-asset manifest. Returns task IDs; poll get_task and cancel via manage_task. ids is empty when everything found was queued or downloaded before; search list_tasks or list_download_history for the post then. For other gallery-dl URLs use download_media; for mapped posts use download_social_profile_items.',
      z.object({
        url: mcpWebUrl,
        categories: z.array(category).min(1).max(20).optional(),
        options: SocialMediaOptionsSchema.optional(),
        customDownloadPath: destination
      }),
      (input) => downloadEngine.downloadSocialMedia(input),
      { openWorldHint: true }
    ),
    defineMcpTool(
      'list_instagram_profiles',
      'List saved Instagram inspections and mapping status with pagination.',
      z.object(page),
      ({ offset, limit }) => mcpPage(downloadEngine.listInstagramProfiles(), offset, limit),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'inspect_instagram_profile',
      `Map selected Instagram categories (posts, reels, stories, highlights, tagged), or omit categories to read the saved inspection without scanning. Starting a map returns at once with the inspection as it stands: mapping names the category that is queued or running. Call again without categories until mapping is absent, then read the state and errorCode of each category. stop_instagram_profile ends a map and keeps what was collected. wait=true instead holds the call until the map ends, which can take many minutes; if the client gives up on that call, the map is cancelled. Returns a bounded item page per category and the inspectionId. ${mapsOnly('download_instagram_profile with that inspectionId')} For an account linked to a party use map_party_account.`,
      z.object({
        url: mcpWebUrl,
        categories: z.array(instagramCategory).min(1).max(5).optional(),
        wait: z.boolean().default(false),
        ...page
      }),
      async ({ url, categories, wait, offset, limit }, signal) => {
        if (!(categories && wait)) {
          const ended = categories ? await admitInstagramMap(url, categories) : null
          const profile = ended ?? (await downloadEngine.inspectInstagramProfile(url, []))
          return instagramPage(profile, offset, limit)
        }
        const cancel = () => downloadEngine.cancelInstagramProfileMapping(url)
        signal.addEventListener('abort', cancel, { once: true })
        try {
          return instagramPage(
            await downloadEngine.inspectInstagramProfile(url, categories),
            offset,
            limit
          )
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'stop_instagram_profile',
      'Cancel Instagram mapping and preserve collected results.',
      z.object({ url: mcpWebUrl }),
      ({ url }) => ({ cancelled: downloadEngine.cancelInstagramProfileMapping(url) }),
      { idempotentHint: true }
    ),
    defineMcpTool(
      'download_instagram_profile',
      'Queue categories from a saved Instagram inspection, optionally restricting to up to 100 mapped item IDs. Returns task admission; poll get_task and use manage_task for cancellation.',
      z.object({
        inspectionId: mcpId,
        categories: z.array(instagramCategory).min(1).max(5),
        itemIds: selectedIds.optional(),
        customDownloadPath: destination
      }),
      (input) => downloadEngine.startInstagramProfileDownload(input),
      { openWorldHint: true }
    ),
    defineMcpTool(
      'list_browser_profiles',
      'List saved OnlyFans or Fansly browser profile maps with counts, without credentials or full item inventories. sources lists what else can be mapped for the same profile, such as the chat or purchased tabs of OnlyFans; pass its url and category to browser_profile_command.',
      z.object({ platform: browserPlatform, ...page }),
      async ({ platform, offset, limit }) => {
        const profiles = await (platform === 'onlyfans'
          ? downloadEngine.listOnlyFansProfiles()
          : downloadEngine.listFanslyProfiles())
        return mcpPage(
          profiles.map(({ items, ...profile }) => ({
            ...profile,
            total: items.length,
            sources: browserSources(profile.profileUrl, profile)
          })),
          offset,
          limit
        )
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'browser_profile_command',
      `Get, open browser login, start mapping, or stop an OnlyFans/Fansly profile. sources lists what can be mapped for it as key, url and category: for OnlyFans the profile, its chat (messages, photos, videos) once a map has found it, and the purchased tabs of a purchased URL. Repeat action map with the url and category of each source you want. OnlyFans profiles accept the categories media (default), photos, videos and posts; Fansly has only media (default) and posts. Reuses the dedicated Desktop browser session; user login and existing access are required. Never accepts cookies or credentials. Mapping returns admission; poll action get for state and paginated items. Locked, DRM and unsupported items retain their states. ${mapsOnly('download_browser_profile')}`,
      z.object({
        platform: browserPlatform,
        url: mcpWebUrl,
        action: z.enum(['get', 'open', 'map', 'stop']),
        category: z.enum(['media', 'photos', 'videos', 'posts']).default('media'),
        ...page
      }),
      async ({ platform, offset, limit, ...input }) => {
        if (platform === 'fansly' && !['media', 'posts'].includes(input.category)) {
          throw new Error('Fansly has only the categories media and posts')
        }
        const result = await browserCommand(platform, input)
        return result
          ? {
              ...result,
              ...mcpPage(result.items, offset, limit),
              sources: browserSources(input.url, result)
            }
          : result
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'download_browser_profile',
      'Queue accessible mapped OnlyFans/Fansly items through the existing browser-session downloader. Pass up to 1000 itemIds from browser_profile_command, all with state available; one locked item rejects the call. newOnly=true skips items that are already saved, and without itemIds it queues every available item of this url that is not saved yet. Finish or stop mapping first. Returns count, the number of items queued by this call without those that were queued before; read list_tasks for them and cancel with manage_task. An error next to count means that queueing stopped there with up to remaining items left: solve the problem it names, then call again with newOnly=true. No authentication or media restrictions are bypassed.',
      z.object({
        platform: browserPlatform,
        url: mcpWebUrl,
        itemIds: browserIds.optional(),
        newOnly: z.boolean().default(false),
        customDownloadPath: destination
      }),
      async ({ platform, itemIds, ...input }, signal) => {
        if (!(itemIds || input.newOnly)) {
          throw new Error('Pass itemIds, or newOnly=true to queue every available new item')
        }
        const selected = itemIds ?? (await newBrowserItems(platform, input.url))
        const batches = downloadBatches(selected)
        let count = 0
        for (const [index, batch] of batches.entries()) {
          const request = { ...input, itemIds: batch }
          try {
            signal.throwIfAborted()
            const queued =
              platform === 'onlyfans'
                ? await downloadEngine.downloadOnlyFansProfile(request)
                : await downloadEngine.downloadFanslyProfile(request)
            count += queued.count
          } catch (error) {
            // The earlier parts are queued already, so report them next to the failure.
            if (index === 0) {
              throw error
            }
            const reason = error instanceof Error ? error.message : 'Queueing failed.'
            const remaining = batches.slice(index).flat().length
            return { count, remaining, error: sanitizeOutput(reason) }
          }
        }
        return { count }
      },
      { openWorldHint: true }
    )
  ]
}
