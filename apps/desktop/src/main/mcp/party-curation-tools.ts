import { randomUUID } from 'node:crypto'
import * as Effect from 'effect/Effect'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import {
  CurationRequest,
  type Dashboard,
  type Measurements,
  similarStills,
  wholeImage
} from '../../shared/PartyCuration.model'
import {
  auditCaptions,
  type CurationIssue,
  type CurationRow,
  coverageGaps,
  type QualityWarning,
  qualityWarnings,
  rowsWithIssue,
  trainingRows
} from '../../shared/PartyCurationRules.model'
import { PartyChosenPath } from '../lib/parties/PartyChosenPath'
import { partyOperations } from '../lib/parties/PartyOperations'
import {
  absolute,
  boundedRows,
  call,
  type FailureHints,
  MCP_PARTY_CLIENT,
  PartyToolError,
  read,
  run
} from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool, McpImageResult } from './tool'

const actions = CurationRequest.members
const withoutAction = <F extends { readonly action: unknown }>({ action: _action, ...fields }: F) =>
  fields
/** Longest id list in one answer. The rows themselves are paged. */
const maxIds = 100
const decisions = ['train', 'evaluate', 'review', 'skip', 'unreviewed'] as const
const issueCodes = ['empty', 'caption', 'leak', 'duplicate', 'use', 'subject'] as const

const issueTexts: Record<CurationIssue, string> = {
  empty: 'No image has decision=train yet. Save at least one.',
  caption:
    'A training image has an h3 or krea caption that breaks a rule. captionProblems names each caption and its rule.',
  leak: 'Related images are in both train and evaluate. Give the training images listed here the same decision as the rest of their group, or skip them.',
  duplicate: 'These training images look the same after the crop. Keep one and skip the others.',
  use: 'The intended use is empty. Save it with use.',
  subject:
    'These training images lack a current crop preview or one of session, framing, angle and outfit, or are group shots that still use the whole picture. Call preview_party_crop and save them again.'
}
const captionRules =
  'The trigger is 1 to 64 letters, digits or underscores and occurs exactly once in each caption. A caption is one line without spaces at its ends, h3 up to 4000 bytes and krea up to 480 bytes.'
const curationHints: FailureHints = {
  invalid:
    'The party is not a person, or the values break a rule. Read get_party_curation: its issues and captionProblems say what is missing.',
  conflict:
    'The draft was changed since it was read. Read get_party_curation and use its draftVersion.',
  changed:
    'The library changed since it was read. Read get_party_curation and use its generation, revision and draftVersion.',
  stalePreview:
    'The digest does not belong to the current draft or crop. For save_party_curation call preview_party_crop again with the same crop; for publish_party_curation use digest from get_party_curation.'
}

const decisionOf = (row: CurationRow) => row.assessment?.edit.decision ?? 'unreviewed'
const idsOf = (rows: readonly CurationRow[]) => rows.map((row) => row.source.itemId)

/** The review of one image without file fingerprints, which only the app compares. */
const compactRow = ({ source, assessment, group, duplicate, reserved }: CurationRow) => ({
  itemId: source.itemId,
  version: source.version,
  decision: assessment?.edit.decision ?? 'unreviewed',
  reserved,
  group,
  similarTo: duplicate,
  reference: source.reference,
  groupShot: source.groupShot,
  files: source.copies.map((copy) => ({ path: copy.path, available: copy.available })),
  sources: source.origins.map(({ account, post }) => ({ account, post })),
  edit: assessment?.edit ?? null,
  previewDigest: assessment?.rendered?.sha256 ?? null
})

const issuesOf = (data: Dashboard) =>
  data.issues.map((code) => {
    const ids = idsOf(rowsWithIssue({ rows: data.rows, trigger: data.trigger, issue: code }))
    return { code, fix: issueTexts[code], itemIds: ids.slice(0, maxIds), itemTotal: ids.length }
  })

const countBy = (values: readonly string[]) => {
  const counts = MutableHashMap.empty<string, number>()
  for (const value of values) {
    MutableHashMap.set(
      counts,
      value,
      Option.getOrElse(MutableHashMap.get(counts, value), () => 0) + 1
    )
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

const versionsOf = (data: Dashboard) => ({
  partyId: data.partyId,
  generation: data.generation,
  revision: data.revision,
  draftVersion: data.draftVersion,
  digest: data.digest,
  confirmed: data.confirmed
})
const decisionCounts = (data: Dashboard) =>
  Object.fromEntries(
    decisions.map((decision) => [
      decision,
      data.rows.filter((row) => decisionOf(row) === decision).length
    ])
  )

const summaryOf = (data: Dashboard) => {
  const training = trainingRows(data.rows)
  const labels = (field: 'session' | 'framing' | 'angle' | 'outfit') =>
    countBy(training.map((row) => row.assessment?.edit[field].trim().toLowerCase() ?? '')).slice(
      0,
      50
    )
  const gaps = coverageGaps(data.rows)
  const captions = auditCaptions(data)
  return {
    images: data.rows.length,
    decisions: decisionCounts(data),
    labels: {
      session: labels('session'),
      framing: labels('framing'),
      angle: labels('angle'),
      outfit: labels('outfit')
    },
    missingAngles: gaps.angles.map(({ angle, drafts }) => ({
      angle,
      draftItemIds: idsOf(drafts).slice(0, maxIds)
    })),
    dominantSession: gaps.session && {
      name: gaps.session.name,
      count: gaps.session.count,
      total: gaps.session.total,
      otherDraftItemIds: idsOf(gaps.session.drafts).slice(0, maxIds)
    },
    captionProblems: captions.slice(0, maxIds).map((finding) => ({
      itemId: finding.row.source.itemId,
      profile: finding.profile,
      issue: finding.issue,
      bytes: finding.bytes,
      limit: finding.limit,
      onlyTrigger: finding.bare,
      sameAs: finding.repeated?.source.itemId ?? null
    })),
    captionProblemTotal: captions.length
  }
}

const curationQuery = S.Struct({
  partyId: requests.Get.fields.partyId,
  decision: S.optionalKey(
    S.Literals(decisions).annotate({
      description: 'Only rows with this decision. unreviewed means that nothing was saved yet.'
    })
  ),
  issue: S.optionalKey(
    S.Literals(issueCodes).annotate({ description: 'Only rows that cause this issue.' })
  ),
  itemId: S.optionalKey(requests.OpenMedia.fields.itemId),
  offset: S.optionalKey(
    S.Int.check(S.isGreaterThanOrEqualTo(0)).annotate({
      description: 'Rows to skip: nextOffset of the previous page. Default 0.'
    })
  ),
  limit: S.optionalKey(
    S.Int.check(S.isBetween({ minimum: 1, maximum: 100 })).annotate({
      description: 'Rows per page. Default 25.'
    })
  )
})

/** Filter and page the dashboard here: the window needs all rows, an agent rarely does. */
async function readCuration(input: typeof curationQuery.Type, signal: AbortSignal) {
  const { partyId, decision, issue, itemId, offset = 0, limit = 25 } = input
  const data = await call('Curate', { action: 'resume', partyId }, signal, curationHints)
  const scope = issue ? rowsWithIssue({ rows: data.rows, trigger: data.trigger, issue }) : data.rows
  const rows = scope.filter(
    (row) =>
      (itemId === undefined || row.source.itemId === itemId) &&
      (decision === undefined || decisionOf(row) === decision)
  )
  return {
    ...versionsOf(data),
    trigger: data.trigger,
    use: data.use,
    canPublish: data.issues.length === 0,
    issues: issuesOf(data),
    noEvaluationSet: data.warning,
    outdatedReviews: data.stale,
    summary: summaryOf(data),
    published: data.history.slice(0, 10),
    ...boundedRows(rows.map(compactRow), offset, limit)
  }
}

const maxImages = 50
/** A call stops here so that it answers before a client with a one minute limit gives up. */
const pageMillis = 40_000
const checkLifetime = 30 * 60_000
interface CheckedImage {
  readonly itemId: string
  readonly rendered: Measurements
}
/** One paused quality check. A cursor names it and is never changed, so a page can be repeated. */
interface CheckState {
  readonly partyId: string
  readonly generation: number
  readonly revision: number
  readonly pending: readonly string[]
  readonly total: number
  readonly checked: readonly CheckedImage[]
  readonly flagged: number
  readonly failed: number
  readonly expires: number
}
const checks = MutableHashMap.empty<string, CheckState>()
const remember = (state: CheckState) => {
  const now = Date.now()
  for (const [cursor, entry] of [...checks]) {
    if (entry.expires < now) {
      MutableHashMap.remove(checks, cursor)
    }
  }
  const oldest = [...checks].sort(([, a], [, b]) => a.expires - b.expires)[0]
  if (oldest && MutableHashMap.size(checks) >= 16) {
    MutableHashMap.remove(checks, oldest[0])
  }
  const cursor = randomUUID()
  MutableHashMap.set(checks, cursor, state)
  return cursor
}
const qualityQuery = S.Struct({
  partyId: requests.Get.fields.partyId,
  cursor: S.optionalKey(requests.Find.fields.cursor.schema),
  limit: S.optionalKey(
    S.Int.check(S.isBetween({ minimum: 1, maximum: maxImages })).annotate({
      description: `Images to measure in this call, at most ${maxImages}. Default 20.`
    })
  )
})

async function startCheck(partyId: string, signal: AbortSignal): Promise<CheckState> {
  const data = await call('Curate', { action: 'resume', partyId }, signal, curationHints)
  return {
    partyId,
    generation: data.generation,
    revision: data.revision,
    pending: idsOf(data.rows),
    total: data.rows.length,
    checked: [],
    flagged: 0,
    failed: 0,
    expires: 0
  }
}

/** Measure the next images one by one with the operation the window's quality check uses. */
async function checkQuality(input: typeof qualityQuery.Type, signal: AbortSignal) {
  const { partyId, cursor, limit = 20 } = input
  const saved = cursor && Option.getOrUndefined(MutableHashMap.get(checks, cursor))
  if (cursor && !(saved && saved.partyId === partyId && saved.expires > Date.now())) {
    throw new PartyToolError(
      'staleCursor',
      'This quality check expired. Start it again without a cursor.'
    )
  }
  const state = saved || (await startCheck(partyId, signal))
  const { generation, revision } = state
  const checked = [...state.checked]
  const images: {
    itemId: string
    width: number
    height: number
    light: number
    detail: number
    warnings: readonly QualityWarning[]
    similarTo: string[]
  }[] = []
  const failed: { itemId: string; reason: string }[] = []
  const deadline = Date.now() + pageMillis
  let done = 0
  for (const itemId of state.pending.slice(0, limit)) {
    if (done > 0 && Date.now() > deadline) {
      break
    }
    signal.throwIfAborted()
    try {
      const { rendered } = await call(
        'PreviewCrop',
        { partyId, generation, revision, itemId, crop: wholeImage },
        signal
      )
      const similarTo = checked
        .filter((other) => similarStills(rendered, other.rendered))
        .map((other) => other.itemId)
      const { width, height, light, detail } = rendered
      images.push({
        itemId,
        width,
        height,
        light,
        detail,
        warnings: qualityWarnings(rendered),
        similarTo: similarTo.slice(0, 20)
      })
      checked.push({ itemId, rendered })
    } catch (error) {
      if (signal.aborted || !(error instanceof PartyToolError)) {
        throw error
      }
      if (error.code === 'changed') {
        throw new PartyToolError(
          'changed',
          'The library changed during the quality check. Start it again without a cursor.'
        )
      }
      failed.push({ itemId, reason: error.message })
    }
    done += 1
  }
  const pending = state.pending.slice(done)
  const flagged =
    state.flagged + images.filter((image) => image.warnings.length || image.similarTo.length).length
  const failedTotal = state.failed + failed.length
  return {
    partyId,
    generation,
    revision,
    progress: {
      done: state.total - pending.length,
      total: state.total,
      flagged,
      failed: failedTotal
    },
    images,
    failed,
    next: pending.length
      ? remember({
          ...state,
          pending,
          checked,
          flagged,
          failed: failedTotal,
          expires: Date.now() + checkLifetime
        })
      : null
  }
}

/** The LoRA image review of a person: read, check, save and publish. */
export function createMcpPartyCurationTools(): DesktopMcpTool[] {
  return [
    defineMcpSchemaTool(
      'get_party_curation',
      `Read the training image review of a party of kind person: its verified images with a confirmed appearance, the decision, labels and captions saved for each, and what still blocks publishing. The top level holds generation, revision and draftVersion, which save_party_curation, preview_party_crop and publish_party_curation need, and digest for publishing. issues explains each blocking rule and lists the item ids that cause it. summary covers all images: counts per decision, label counts and missing face angles of the training images, and captionProblems. rows is one page of images, filtered by decision, issue or itemId; pass nextOffset as offset until it is null. previewDigest of a row is null until its crop was previewed and saved. ${captionRules}`,
      curationQuery,
      readCuration,
      read
    ),
    defineMcpSchemaTool(
      'check_party_curation_quality',
      'Measure all images of the training image review and report small (shorter side below 512 pixels), dim, bright and soft ones and images that look the same. It changes nothing and returns no pictures. Each call measures the next images and returns progress counts; pass next as cursor until it is null. similarTo lists images measured earlier in the same check, so a pair is reported once, on its second image. failed lists images that could not be read, for example because their drive is not connected. Use the result to choose decisions for save_party_curation.',
      qualityQuery,
      checkQuality,
      read
    ),
    defineMcpSchemaTool(
      'preview_party_crop',
      'Render a crop of one image from get_party_curation and look at it. The picture comes back as image content. rendered.sha256 is the previewDigest that save_party_curation needs for exactly this crop; rendered also holds the size in pixels, light (0 to 255) and detail. warnings names small, dim, bright or soft. crop is in whole percent of the upright picture, with 0, 0, 100, 100 for all of it. Nothing is saved.',
      requests.PreviewCrop,
      async (input, signal) => {
        const { image, rendered } = await call('PreviewCrop', input, signal, curationHints)
        return new McpImageResult({ rendered, warnings: qualityWarnings(rendered) }, [image])
      },
      read
    ),
    defineMcpSchemaTool(
      'save_party_curation',
      `Save the review of one image, or only trigger and use when edit is null. trigger and use are always written, so repeat the saved values to keep them. decision: train puts the image in the training set, evaluate reserves it (and images like it) for testing, review keeps a draft, skip leaves it out. Every decision except skip needs previewDigest, which is rendered.sha256 from preview_party_crop for the same crop; use null with skip or without an edit. A training image needs session, framing, outfit and angle (front, quarter or profile) and both captions. ${captionRules} Returns the changed row, the new draftVersion and digest for the next call, and the remaining issues.`,
      S.Struct(withoutAction(actions[1].fields)),
      async (input, signal) => {
        const data = await call('Curate', { action: 'save', ...input }, signal, curationHints)
        const saved = data.rows.find((row) => row.source.itemId === input.edit?.itemId)
        return {
          ...versionsOf(data),
          trigger: data.trigger,
          use: data.use,
          row: saved ? compactRow(saved) : null,
          canPublish: data.issues.length === 0,
          issues: issuesOf(data),
          decisions: decisionCounts(data)
        }
      }
    ),
    defineMcpSchemaTool(
      'publish_party_curation',
      "Write the training images and captions for both model families to a new folder at destination, which must not exist yet. It works only while get_party_curation reports canPublish=true; digest is its digest. confirm=true records, in the user's name, the statement that they have permission to use this person's likeness and these images to train both models. Ask the user for that permission first and never set it on your own. confirm may be false when get_party_curation already reports confirmed=true for this digest. Returns the folder and the image count. The window asks with a save dialog; here destination replaces it.",
      S.Struct({ ...withoutAction(actions[2].fields), destination: absolute }),
      async ({ destination, ...input }, signal) => {
        const data = await run(
          partyOperations
            .Curate({ action: 'publish', ...input }, MCP_PARTY_CLIENT)
            .pipe(Effect.provideService(PartyChosenPath, Option.some(destination))),
          signal,
          {
            ...curationHints,
            invalid:
              'Publishing is blocked. Read get_party_curation: issues must be empty, and confirm must be true unless confirmed is already true.',
            conflict:
              'Something already exists at destination, or the draft was changed since it was read. Choose a new folder name and read get_party_curation for its draftVersion and digest.',
            folder:
              'The destination cannot be used. Its parent folder must exist, on a connected drive that VidBeep may write to.'
          }
        )
        return { ...versionsOf(data), published: data.history[0] ?? null }
      }
    )
  ]
}
