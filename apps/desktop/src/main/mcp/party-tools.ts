import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure, type Profile, type Request, requests } from '../../shared/Parties.model'
import { CurationRequest } from '../../shared/PartyCuration.model'
import { downloadEngine } from '../lib/download-facade'
import { PartyChosenPath } from '../lib/parties/PartyChosenPath'
import { type PartyMethod, partyOperations } from '../lib/parties/PartyOperations'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

/**
 * Cursor and preview-token scope shared by every MCP session. Renderer documents use positive
 * transport client IDs, so a negative ID never collides with a window.
 */
export const MCP_PARTY_CLIENT = -1

/** Explain each recoverable failure in terms of the next call an agent should make. */
const failureHints: Record<PartyFailure['code'], string> = {
  invalid: 'The request does not match the current record; re-read it and retry with fresh values.',
  claimed: 'The account is already linked to another party; preview a transfer instead.',
  stalePreview: 'The preview token expired or the library changed; run the preview tool again.',
  staleCursor: 'The cursor is no longer valid; restart paging without a cursor.',
  conflict: 'Another change won the race; re-read the record and retry.',
  changed: 'The library changed since it was read; re-read and retry.',
  missing: 'The party, account or item no longer exists.',
  pending: 'Work for this record is still running; wait and read status again.',
  partial: 'Only part of the library could be read; retry after the scan finishes.',
  unavailable: 'The party library is unavailable right now; read get_party_status.',
  cleanup: 'Storage cleanup is still running; retry later.',
  newer: 'The library was written by a newer VidBeep version.',
  recovery: 'The library needs recovery; read get_party_status and run_party_recovery.',
  oversize: 'The selection is too large; narrow it.',
  cancelled: 'The operation was cancelled.'
}

/** Run one shared Parties operation as the MCP client, turning PartyFailure into actionable text. */
async function run<A>(effect: Effect.Effect<A, PartyFailure>, signal: AbortSignal): Promise<A> {
  const exit = await Effect.runPromiseExit(effect, { signal })
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause))
  if (failure instanceof PartyFailure) {
    const holder = failure.holder ? ` Holder: ${failure.holder.name} (${failure.holder.id}).` : ''
    throw new Error(`Party ${failure.code}: ${failureHints[failure.code]}${holder}`)
  }
  throw new Error(signal.aborted ? 'Party operation cancelled' : 'Party operation failed')
}

type Success<K extends PartyMethod> = Effect.Success<ReturnType<(typeof partyOperations)[K]>>

const call = <K extends PartyMethod>(method: K, input: Request<K>, signal: AbortSignal) =>
  run(
    (
      partyOperations[method] as (
        value: Request<K>,
        client: number
      ) => Effect.Effect<Success<K>, PartyFailure>
    )(input, MCP_PARTY_CLIENT),
    signal
  )

/** Expose one Parties RPC procedure as a tool with the identical payload schema. */
const procedure = <K extends PartyMethod>(
  name: string,
  method: K,
  description: string,
  annotations: Parameters<typeof defineMcpSchemaTool>[4] = {}
) =>
  defineMcpSchemaTool(
    name,
    description,
    requests[method] as unknown as S.Codec<Request<K>, unknown>,
    (input, signal) => call(method, input, signal),
    annotations
  )

const read = { readOnlyHint: true, idempotentHint: true }
const paging =
  'Pages hold up to `limit` rows (default 48, max 100); pass `next` back as `cursor` until it is null.'
const absolute = S.String.check(
  S.isMaxLength(4096),
  S.makeFilter((value) => path.isAbsolute(value))
).annotate({
  description: 'An absolute path on this computer.'
})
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

/**
 * Pick the mapper the Desktop "open account controls" button uses for this profile URL:
 * social profiles map one category at a time, OnlyFans/Fansly use the dedicated browser and
 * everything else is an Instagram inspection.
 */
async function mapAccount(
  input: { readonly partyId: string; readonly accountId: string; readonly category?: string },
  signal: AbortSignal
) {
  let cursor: string | undefined
  let profile: Profile | undefined
  do {
    const page = await call(
      'Profiles',
      { partyId: input.partyId, limit: 100, ...(cursor ? { cursor } : {}) },
      signal
    )
    profile = page.rows.find((row) => row.accountId === input.accountId)
    cursor = page.next ?? undefined
  } while (!profile && cursor)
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
      poll: { tool: 'get_social_profile', url }
    }
  }
  const workflow = resolveDownloadWorkflow(url)
  if (workflow.surface === 'browser-profile') {
    const category = (input.category ?? 'media') as 'media' | 'photos' | 'videos' | 'posts'
    if (!['media', 'photos', 'videos', 'posts'].includes(category)) {
      throw new Error('Use one of media, photos, videos or posts for this account.')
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
      poll: { tool: 'browser_profile_command', platform: workflow.provider, url, action: 'get' }
    }
  }
  const categories = ['posts', 'reels', 'stories', 'highlights', 'tagged'] as const
  const selected = input.category
    ? categories.filter((entry) => entry === input.category)
    : ['posts' as const]
  if (!selected.length) {
    throw new Error(`Use one of ${categories.join(', ')} for this account.`)
  }
  // The inspection runs until mapping ends. Return admission and let the agent poll it.
  void downloadEngine.inspectInstagramProfile(url, [...selected]).catch(() => undefined)
  return {
    mapper: 'instagram',
    url,
    started: true,
    categories: selected,
    poll: { tool: 'inspect_instagram_profile', url }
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
      `Start mapping one linked account with the mapper the Desktop account controls use: a saved social profile map (category required when the profile has several), the OnlyFans/Fansly browser mapper, or an Instagram inspection. Returns admission and the tool to poll. Mapped posts then appear in list_party_mapped_posts. Nothing downloads by itself: the window's "download what a map finds" choice only follows maps started from its own dialogs, so queue new posts with download_social_profile_items, download_instagram_profile or download_browser_profile.`,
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
    )
  ]
}
