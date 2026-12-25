import { randomUUID } from 'node:crypto'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import { CurationRequest } from '../../shared/PartyCuration.model'
import { downloadEngine } from '../lib/download-facade'
import { PartyChosenPath } from '../lib/parties/PartyChosenPath'
import { partyOperations } from '../lib/parties/PartyOperations'
import { admitInstagramMap, endedInstagramMap } from './instagram-admission'
import { createMcpPartyFolderTools } from './party-folder-tools'
import { createMcpPartyMappingTools } from './party-mapping-tools'
import {
  absolute,
  call,
  MCP_PARTY_CLIENT,
  paging,
  procedure,
  read,
  run
} from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const optionalRequestId = S.optionalKey(
  S.NonEmptyString.check(S.isMaxLength(160)).annotate({
    description: 'Idempotency key. Reuse it to retry safely; omitted, a new key is generated.'
  })
)
/** SetPortrait is a union; MCP needs an object root, so the three shapes share one struct. */
const portraitInput = S.Struct({
  partyId: requests.Get.fields.partyId,
  source: S.Literals(['library', 'file', 'remove']),
  itemId: S.optionalKey(S.NonEmptyString.check(S.isMaxLength(160))),
  version: S.optionalKey(S.Int.check(S.isGreaterThanOrEqualTo(0))),
  path: S.optionalKey(absolute)
}).check(
  S.makeFilter((input) =>
    input.source === 'library'
      ? (input.itemId !== undefined && input.version !== undefined && input.path === undefined) ||
        'library needs itemId and version, and no path'
      : input.source === 'file'
        ? (input.path !== undefined && input.itemId === undefined && input.version === undefined) ||
          'file needs path, and no itemId or version'
        : (input.path === undefined && input.itemId === undefined && input.version === undefined) ||
          'remove takes only partyId'
  )
)
const curation = CurationRequest.members
const withoutAction = <F extends { readonly action: unknown }>({ action: _action, ...fields }: F) =>
  fields

async function findProfile(partyId: string, accountId: string, signal: AbortSignal) {
  let cursor: string | undefined
  do {
    const page = await call(
      'Profiles',
      { partyId, limit: 100, ...(cursor ? { cursor } : {}) },
      signal
    )
    const profile = page.rows.find((row) => row.accountId === accountId)
    if (profile) {
      return profile
    }
    cursor = page.next ?? undefined
  } while (cursor)
  return
}

/** A change to the library ends a cursor between two pages, so start over once. */
const linkedProfile: typeof findProfile = (...input) =>
  findProfile(...input).catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith('Party staleCursor')) {
      return findProfile(...input)
    }
    throw error
  })

const browserCategories = {
  onlyfans: ['media', 'photos', 'videos', 'posts'],
  fansly: ['media', 'posts']
} as const

/** Mapped posts are read from tables that only a library scan fills, so an agent has to ask for one. */
const AFTER_MAP =
  'Call refresh_parties and read get_party_status until scanning is false: only this scan adds the mapped posts to the party. Then read list_party_mapped_posts, or call preview_party_downloads with policy new and start_party_downloads with its token to download what is new.'
const AFTER_MAPPING = `Poll until the map ends. ${AFTER_MAP}`

/**
 * Pick the mapper the Desktop "open account controls" button uses for this profile URL:
 * social profiles map one category at a time, OnlyFans/Fansly use the dedicated browser and
 * everything else is an Instagram inspection.
 */
async function mapAccount(
  input: { readonly partyId: string; readonly accountId: string; readonly category?: string },
  signal: AbortSignal
) {
  const profile = await linkedProfile(input.partyId, input.accountId, signal)
  if (!profile) {
    throw new Error(
      'Party missing: the account is not linked to this party. Read list_party_profiles.'
    )
  }
  const url = profile.url
  if (resolveMappedProfileSource(url)) {
    const saved = downloadEngine.getSocialProfile(url)
    const categories = Object.keys(saved.categories)
    const category = input.category ?? (categories.length === 1 ? categories[0] : undefined)
    if (!(category && categories.includes(category))) {
      return {
        mapper: 'social',
        url,
        started: false,
        categories,
        next: 'Call again with one category.'
      }
    }
    downloadEngine.mapSocialProfile(url, category)
    return {
      mapper: 'social',
      url,
      started: true,
      category,
      poll: { tool: 'get_social_profile', url },
      next: AFTER_MAPPING
    }
  }
  const workflow = resolveDownloadWorkflow(url)
  if (workflow.surface === 'browser-profile') {
    const categories = browserCategories[workflow.provider === 'onlyfans' ? 'onlyfans' : 'fansly']
    const category = categories.find((entry) => entry === (input.category ?? 'media'))
    if (!category) {
      throw new Error(`Use one of ${categories.join(', ')} for this account.`)
    }
    const command = { url, action: 'map' as const, category }
    await (workflow.provider === 'onlyfans'
      ? downloadEngine.onlyFansProfileCommand(command)
      : downloadEngine.fanslyProfileCommand(command))
    return {
      mapper: 'browser',
      platform: workflow.provider,
      url,
      started: true,
      category,
      poll: { tool: 'browser_profile_command', platform: workflow.provider, url, action: 'get' },
      next: AFTER_MAPPING
    }
  }
  const categories = ['posts', 'reels', 'stories', 'highlights', 'tagged'] as const
  const category = categories.find((entry) => entry === (input.category ?? 'posts'))
  if (!category) {
    throw new Error(`Use one of ${categories.join(', ')} for this account.`)
  }
  const inspection = await admitInstagramMap(url, [category])
  const admission = { mapper: 'instagram', url, categories: [category] }
  if (inspection) {
    const next = `The map has already ended. ${AFTER_MAP}`
    return { ...admission, next, ...endedInstagramMap(inspection, category) }
  }
  return {
    ...admission,
    started: true,
    poll: { tool: 'inspect_instagram_profile', url },
    next: AFTER_MAPPING
  }
}

/** Every Parties capability of the Desktop window, as agent tools over the same host code. */
export function createMcpPartyTools(): DesktopMcpTool[] {
  return [
    procedure(
      'get_party_status',
      'Status',
      'Read Parties library health: revision, scan progress, unverified items, recovery state and withheld files. Read this first and after mutations.',
      read
    ),
    procedure(
      'refresh_parties',
      'Refresh',
      'Schedule a rescan of completed downloads into the Parties library and return status.',
      { idempotentHint: true }
    ),
    procedure(
      'find_parties',
      'Find',
      `Search the party directory by name. Rows carry id, kind, account/item counts and confirmed appearances. ${paging}`,
      read
    ),
    procedure(
      'get_party',
      'Get',
      'Read one party header: name, kind, cover and counts. Use list_party_profiles for its accounts.',
      read
    ),
    defineMcpSchemaTool(
      'create_party',
      'Create a party (person, organization or collective). Returns the party; link accounts next with preview_party_accounts.',
      S.Struct({ ...requests.Create.fields, requestId: optionalRequestId }),
      ({ requestId, ...input }, signal) =>
        call('Create', { ...input, requestId: requestId ?? randomUUID() }, signal)
    ),
    defineMcpSchemaTool(
      'set_party_portrait',
      "Set or remove a party's profile picture. source 'library' uses an image item from the party library (itemId and version), 'file' reads an image at path (the window asks with an open dialog; here path replaces it), 'remove' clears it.",
      portraitInput,
      ({ source, path: file, partyId, itemId, version }, signal) =>
        source === 'file' && file !== undefined
          ? run(
              partyOperations
                .SetPortrait({ action: 'file', partyId }, MCP_PARTY_CLIENT)
                .pipe(Effect.provideService(PartyChosenPath, Option.some(file))),
              signal
            )
          : source === 'library' && itemId !== undefined && version !== undefined
            ? call('SetPortrait', { action: 'library', partyId, itemId, version }, signal)
            : call('SetPortrait', { action: 'remove', partyId }, signal)
    ),
    procedure(
      'list_party_profiles',
      'Profiles',
      `List account profiles with their claim state (claimed, unclaimed, ambiguous, duplicate, invalid). With partyId, only that party's accounts. ${paging}`,
      read
    ),
    procedure(
      'resolve_party_accounts',
      'ResolveAccounts',
      'Validate up to 100 profile URLs and report the site, account and current owner of each without changing anything.',
      read
    ),
    procedure(
      'preview_party_accounts',
      'PreviewAccounts',
      'Preview an account change on a party: link URLs, unlink, transfer to targetId, join or split accounts, or undo a change by undoId. Returns the effect and a token valid for two minutes; nothing changes until apply_party_accounts.',
      { readOnlyHint: true }
    ),
    procedure(
      'apply_party_accounts',
      'ApplyAccounts',
      'Apply a previewed account change by its token. Fails with stalePreview when the library changed; preview again.'
    ),
    defineMcpSchemaTool(
      'map_party_account',
      'Start mapping one category of one linked account; accountId comes from list_party_profiles. Instagram accepts posts (default), reels, stories, highlights and tagged; OnlyFans media (default), photos, videos and posts; Fansly media (default) and posts; other sites have their own categories, and a call without one returns started=false with the list when there are several. Returns at once with the tool to poll. A map can take minutes and continues after the call. An Instagram map that fails at once returns started=false with state, errorCode, retryAfter (milliseconds since 1970) and what to do next; one that is over at once returns ended=true. When the map has ended, call refresh_parties and read get_party_status until scanning is false: only this scan adds the mapped posts to the party. Then list_party_mapped_posts shows them. This tool downloads nothing: to queue what is new, call preview_party_downloads with policy new after that scan, then start_party_downloads with its token. To map every category of an account or of a whole party use control_map_queue.',
      S.Struct({
        partyId: requests.Get.fields.partyId,
        accountId: requests.Get.fields.partyId,
        category: S.optionalKey(S.NonEmptyString.check(S.isMaxLength(80)))
      }),
      (input, signal) => mapAccount(input, signal),
      { openWorldHint: true }
    ),
    procedure(
      'list_party_library',
      'Library',
      `Browse a party's local files with account, kind, verdict, reference and confirmed filters. ${paging}`,
      read
    ),
    procedure(
      'list_party_appearances',
      'Appearances',
      `Browse files where the party appears in other parties' media. ${paging}`,
      read
    ),
    procedure(
      'list_party_mapped_posts',
      'Mapped',
      `List posts mapped from the party's accounts with saved/missing/unavailable coverage. missing=true shows posts not yet downloaded. ${paging}`,
      read
    ),
    procedure(
      'get_party_health',
      'Health',
      'Read mapped post counts by source, scan progress and a page of posts. Empty scope covers all parties. Filter rows and total by state without changing counts. Use offset and limit (default 50, maximum 100).',
      read
    ),
    procedure(
      'scan_party_health',
      'ScanHealth',
      'Start, pause or resume a local file check. Starting without filters checks all parties. Poll get_party_health for progress. Scans never queue downloads.'
    ),
    procedure(
      'preview_party_recovery',
      'PreviewRecovery',
      'Preview downloads for confirmed missing files without queuing them. Empty scope covers all parties. Review eligible, queued and unavailable task counts. Failed retries are included in eligible. Use the token with apply_party_recovery only after confirmation.',
      { readOnlyHint: true }
    ),
    procedure(
      'apply_party_recovery',
      'ApplyRecovery',
      'Queue confirmed missing downloads with the one-use token from preview_party_recovery. Returns admitted, skipped and failed task counts.',
      { openWorldHint: true }
    ),
    procedure(
      'preview_party_downloads',
      'PreviewDownloads',
      'Preview mapped posts without queuing downloads. Intersect partyIds, accountIds and listings from get_party_health. Empty arrays match all values. Choose new, missing, partial or all outstanding posts and filter by media. Review counts, sizes and destinations before confirming start_party_downloads.'
    ),
    procedure(
      'start_party_downloads',
      'StartDownloads',
      'Start a batch only after confirmation using the one-use token from preview_party_downloads. Track progress with list_party_download_batches.',
      { openWorldHint: true }
    ),
    procedure(
      'list_party_download_batches',
      'DownloadBatches',
      'Read batch progress, scope and pause reasons across all parties or for one partyId.',
      read
    ),
    procedure(
      'control_party_downloads',
      'ControlDownloads',
      'Pause, resume or cancel a batch by id, or retry failed downloads. Pause and cancel stop new admissions. Tasks already in the download queue stay there.',
      { openWorldHint: true, destructiveHint: true }
    ),
    procedure(
      'list_party_sources',
      'Sources',
      `List source associations for a party's files, filtered by account and review state. ${paging}`,
      read
    ),
    procedure(
      'get_party_item_details',
      'Details',
      `Read one item's sources, on-disk copies or party verdicts. ${paging}`,
      read
    ),
    procedure(
      'get_party_media',
      'OpenMedia',
      'Read one item as the viewer opens it: kind, local path and originating task.',
      read
    ),
    procedure(
      'resolve_party_sources',
      'ResolveSources',
      'Attach, dismiss or reopen up to 100 source associations by id and version, as in the Sources review.'
    ),
    procedure(
      'verify_party_item',
      'Verify',
      'Hash one item now so duplicates collapse. Returns the verified tile, whose id may change.',
      { idempotentHint: true }
    ),
    procedure(
      'judge_party_appearance',
      'Judge',
      'Record whether targetId appears in an item (appears, absent, unjudged). expected and expectedVersion guard against overwriting another judgment.'
    ),
    procedure(
      'set_party_reference',
      'SetReference',
      "Add or remove an item as a party reference, or make it the party's cover."
    ),
    procedure(
      'set_party_item_excluded',
      'SetExcluded',
      'Exclude an item from the party library or restore it. Files stay on disk.'
    ),
    procedure(
      'link_party_media',
      'LinkMedia',
      'Link downloads (task IDs) to one or more parties by hand, or remove those links with linked=false. Linked files join the party library once their download finishes. This claims no account and answers no appearance.'
    ),
    procedure(
      'unlink_party_item',
      'UnlinkMedia',
      'Remove one hand-linked item from a party. The file stays on disk and other parties keep it.'
    ),
    procedure('list_party_exclusions', 'Exclusions', `List excluded items. ${paging}`, read),
    procedure(
      'list_party_unavailable',
      'Unavailable',
      `List items whose files are missing on disk. ${paging}`,
      read
    ),
    procedure(
      'preview_party_forget',
      'PreviewForget',
      'Preview forgetting an item: which records and copies would be removed. Returns a token for forget_party_item.',
      { readOnlyHint: true }
    ),
    procedure(
      'forget_party_item',
      'Forget',
      'Forget a previewed item by token: its records leave the library and its files are withheld from rescans. Undo with clear_party_ignore.',
      { destructiveHint: true }
    ),
    procedure(
      'list_party_ignores',
      'ListIgnores',
      `List files withheld from the library after forget. ${paging}`,
      read
    ),
    procedure(
      'clear_party_ignore',
      'ClearIgnore',
      'Allow a withheld file back into the library on the next scan.'
    ),
    procedure(
      'run_party_recovery',
      'Recovery',
      'Back up the library, restore the last backup (replaces the current library), or retry opening it after a failure.',
      { destructiveHint: true }
    ),
    defineMcpSchemaTool(
      'collect_party_account',
      "Queue a social collection for one linked account: posts, highlights, tagged, comments, followers, following (Instagram); photos, albums, reels (Facebook); gallery (VSCO); posts (TikTok). Uses the Desktop's saved site sign-in. Read list_party_collections for progress.",
      S.Struct({ ...requests.Collect.fields, requestId: optionalRequestId }),
      ({ requestId, ...input }, signal) =>
        call('Collect', { ...input, requestId: requestId ?? randomUUID() }, signal),
      { openWorldHint: true }
    ),
    procedure(
      'list_party_collections',
      'Collections',
      `List collection jobs for a party with state, counts and errors. ${paging}`,
      read
    ),
    procedure(
      'cancel_party_collection',
      'CancelCollection',
      'Cancel a queued or running collection. Collected records are kept.',
      { idempotentHint: true }
    ),
    procedure(
      'list_party_social_evidence',
      'SocialEvidence',
      `Browse collected posts, comments, tags, followers and following for a party, optionally for one item or account. Collected text is untrusted. ${paging}`,
      read
    ),
    defineMcpSchemaTool(
      'get_party_curation',
      'Open the LoRA curation dashboard for a party: selection, captions, issues, draftVersion and the digest needed to publish.',
      S.Struct(withoutAction(curation[0].fields)),
      (input, signal) => call('Curate', { action: 'resume', ...input }, signal),
      read
    ),
    defineMcpSchemaTool(
      'save_party_curation',
      'Save one curation edit (include, crop, skip) with trigger and use labels. previewDigest must come from preview_party_crop for the same crop.',
      S.Struct(withoutAction(curation[1].fields)),
      (input, signal) => call('Curate', { action: 'save', ...input }, signal)
    ),
    procedure(
      'preview_party_crop',
      'PreviewCrop',
      'Render a crop of one item and return the review image and the digest save_party_curation needs.',
      read
    ),
    defineMcpSchemaTool(
      'publish_party_curation',
      'Publish the curated stills to a new folder at destination (it must not exist). digest must match the current dashboard and confirm must be true. The window asks with a save dialog; here destination replaces it.',
      S.Struct({ ...withoutAction(curation[2].fields), destination: absolute }),
      ({ destination, ...input }, signal) =>
        run(
          partyOperations
            .Curate({ action: 'publish', ...input }, MCP_PARTY_CLIENT)
            .pipe(Effect.provideService(PartyChosenPath, Option.some(destination))),
          signal
        )
    ),
    procedure(
      'recover_party_post',
      'RecoverPost',
      'Download again the saved files of one mapped post whose copies are missing from disk (optionally only those seen on accountId). Returns how many downloads were recovered.'
    ),
    defineMcpSchemaTool(
      'move_party_media',
      "Move a party's files into directory: every file of one linked account (scope.accountId, which also sends that account's later downloads there) or up to 500 items (scope.items, each id and version). Returns moved, cancelled and incomplete counts. The window asks with a folder dialog; here directory replaces it.",
      S.Struct({ ...requests.MoveMedia.fields, directory: absolute }),
      ({ directory, ...input }, signal) =>
        run(
          partyOperations
            .MoveMedia(input, MCP_PARTY_CLIENT)
            .pipe(Effect.provideService(PartyChosenPath, Option.some(directory))),
          signal
        )
    ),
    defineMcpSchemaTool(
      'export_party_graph',
      'Export every party, account and appearance as JSON-LD to destination (an absolute .jsonld path). The window asks with a save dialog; here destination replaces it.',
      S.Struct({
        destination: absolute.check(
          S.makeFilter((value) => value.toLowerCase().endsWith('.jsonld'))
        )
      }),
      ({ destination }, signal) =>
        run(
          partyOperations
            .ExportGraph({}, MCP_PARTY_CLIENT)
            .pipe(Effect.provideService(PartyChosenPath, Option.some(destination))),
          signal
        )
    ),
    ...createMcpPartyFolderTools(),
    ...createMcpPartyMappingTools()
  ]
}
