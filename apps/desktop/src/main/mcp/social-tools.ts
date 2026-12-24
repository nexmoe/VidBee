import path from 'node:path'
import { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { SocialMediaOptionsSchema } from '@vidbee/downloader-core-legacy/social-media'
import type { SocialMappedProfile } from '@vidbee/downloader-core-legacy/social-media-service'
import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import * as S from 'effect/Schema'
import { z } from 'zod'
import { downloadEngine } from '../lib/download-facade'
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
const browserPlatform = z.enum(['onlyfans', 'fansly'])

/** Omit the potentially large inventories until a category page is requested. */
function profileSummary(profile: SocialMappedProfile) {
  return {
    ...profile,
    categories: Object.fromEntries(
      Object.entries(profile.categories).map(([key, value]) => [
        key,
        {
          state: value.state,
          error: value.error ? sanitizeOutput(value.error) : undefined,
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
      'Read profile identity, available categories and mapping progress. With category, return a bounded saved item page; follow nextOffset. This initializes a saved map if absent.',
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
      'Start a saved profile category map for Facebook, X, TikTok, RedGIFs, VSCO, Threads, Pinterest, Snapchat, LinkedIn, YouTube or VK. Read get_social_profile for available categories first. Returns admission; poll get_social_profile until terminal. Mapping reuses existing site authentication, except for LinkedIn and VK, which are always mapped anonymously; stop_social_profile cancels traversal and preserves mapped items.',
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
      'Queue up to 100 saved mapped post IDs from one profile category through the Desktop platform downloader. Returns admitted count; use list_tasks/get_task for progress and manage_task for cancellation. Repeat with further saved pages for a whole profile.',
      z.object({ url: mcpWebUrl, category, ids: selectedIds, destination }),
      ({ url, category: key, ids, destination: folder }) =>
        downloadEngine.downloadSocialProfileItems(url, key, ids, folder),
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
      'Queue X, Reddit or TikTok collection/gallery downloads with category and media/date/post filters. Reuses saved authentication and the original-asset manifest. Returns task IDs; poll get_task and cancel via manage_task. For other gallery-dl URLs use download_media; for mapped posts use download_social_profile_items.',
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
      'Map selected Instagram categories (posts, reels, stories, highlights, tagged). Omit categories to read the current saved inspection without scanning. Returns a bounded item page per category and inspectionId for downloads. Mapping may take time; cancellation stops traversal; other calls can read progress or stop it.',
      z.object({
        url: mcpWebUrl,
        categories: z.array(instagramCategory).min(1).max(5).optional(),
        ...page
      }),
      async ({ url, categories, offset, limit }, signal) => {
        const cancel = () => downloadEngine.cancelInstagramProfileMapping(url)
        signal.addEventListener('abort', cancel, { once: true })
        try {
          const profile = await downloadEngine.inspectInstagramProfile(url, categories ?? [])
          return {
            ...profile,
            categories: profile.categories.map(({ items, ...summary }) => ({
              ...summary,
              ...mcpPage(items ?? [], offset, limit)
            }))
          }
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
      'List saved OnlyFans or Fansly browser profile maps with counts, without credentials or full item inventories.',
      z.object({ platform: browserPlatform, ...page }),
      async ({ platform, offset, limit }) => {
        const profiles = await (platform === 'onlyfans'
          ? downloadEngine.listOnlyFansProfiles()
          : downloadEngine.listFanslyProfiles())
        return mcpPage(
          profiles.map(({ items, ...profile }) => ({ ...profile, total: items.length })),
          offset,
          limit
        )
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'browser_profile_command',
      'Get, open browser login, start mapping, or stop an OnlyFans/Fansly profile (including supported chats/purchased routes). Reuses the dedicated Desktop browser session; user login and existing access are required. Never accepts cookies or credentials. Mapping returns admission; poll action get for state and paginated items. Locked, DRM and unsupported items retain their states.',
      z.object({
        platform: browserPlatform,
        url: mcpWebUrl,
        action: z.enum(['get', 'open', 'map', 'stop']),
        category: z.enum(['media', 'photos', 'videos', 'posts']).default('media'),
        ...page
      }),
      async ({ platform, offset, limit, ...input }) => {
        const result = await browserCommand(platform, input)
        return result ? { ...result, ...mcpPage(result.items, offset, limit) } : result
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'download_browser_profile',
      'Queue up to 100 accessible mapped OnlyFans/Fansly item IDs through the existing browser-session downloader. Returns queue admission IDs; read get_task and cancel with manage_task. No authentication or media restrictions are bypassed.',
      z.object({
        platform: browserPlatform,
        url: mcpWebUrl,
        itemIds: selectedIds,
        customDownloadPath: destination
      }),
      ({ platform, ...input }) =>
        platform === 'onlyfans'
          ? downloadEngine.downloadOnlyFansProfile(input)
          : downloadEngine.downloadFanslyProfile(input),
      { openWorldHint: true }
    )
  ]
}
