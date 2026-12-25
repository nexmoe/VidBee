import { randomUUID } from 'node:crypto'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import { type Measurements, similarStills, wholeImage } from '../../shared/PartyCuration.model'
import { type QualityWarning, qualityWarnings } from '../../shared/PartyCurationRules.model'
import { call, PartyToolError, read } from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const maxImages = 50
/** A call stops here so that it answers before a client with a one minute limit gives up. */
const pageMillis = 40_000
const checkLifetime = 30 * 60_000
/** Library changes one call follows before it hands the rest to the next call. */
const maxChanges = 5

/** An image of the review with the content it had when the check read the list. */
interface Target {
  readonly itemId: string
  readonly sha: string
}
interface CheckedImage extends Target {
  readonly rendered: Measurements
  readonly flagged: boolean
}
/** One paused quality check. A cursor names it and is never changed, so a page can be repeated. */
interface CheckState {
  readonly partyId: string
  readonly generation: number
  readonly revision: number
  readonly pending: readonly Target[]
  readonly checked: readonly CheckedImage[]
  readonly failed: readonly Target[]
}
interface SavedCheck {
  readonly state: CheckState
  readonly expires: number
}
const checks = MutableHashMap.empty<string, SavedCheck>()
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
  MutableHashMap.set(checks, cursor, { state, expires: now + checkLifetime })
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

/** Read the images to check now, and keep every finished one whose content is still the same. */
async function currentState(
  partyId: string,
  signal: AbortSignal,
  earlier?: CheckState
): Promise<CheckState> {
  const data = await call('Curate', { action: 'resume', partyId }, signal, {
    invalid: 'Only a party of kind person has a training image review.',
    changed: 'The library is changing right now. Wait a few seconds and repeat this call.'
  })
  const targets = data.rows.map(
    ({ source }): Target => ({
      itemId: source.itemId,
      sha: source.sha
    })
  )
  const contents = HashMap.fromIterable(targets.map(({ itemId, sha }) => [itemId, sha] as const))
  const same = ({ itemId, sha }: Target) =>
    Option.getOrUndefined(HashMap.get(contents, itemId)) === sha
  const checked = (earlier?.checked ?? []).filter(same)
  // A file that is gone also leaves the list. It stays reported as failed.
  const failed = (earlier?.failed ?? []).filter(
    (target) => same(target) || !HashMap.has(contents, target.itemId)
  )
  const finished = HashSet.fromIterable([...checked, ...failed].map(({ itemId }) => itemId))
  return {
    partyId,
    generation: data.generation,
    revision: data.revision,
    pending: targets.filter(({ itemId }) => !HashSet.has(finished, itemId)),
    checked,
    failed
  }
}

/** A failure that says something about one image. Any other one stops the whole check. */
const isImageFailure = (error: unknown): error is PartyToolError =>
  error instanceof PartyToolError &&
  ['changed', 'unavailable', 'invalid', 'missing', 'oversize'].includes(error.code)
const unreadable =
  'The file is gone, damaged or different from the verified one. Run refresh_parties, then look for it in list_party_unavailable or call verify_party_item. The check goes on without it.'

/** Measure the next images one by one with the operation the window's quality check uses. */
async function checkQuality(input: typeof qualityQuery.Type, signal: AbortSignal) {
  const { partyId, cursor, limit = 20 } = input
  const saved = cursor && Option.getOrUndefined(MutableHashMap.get(checks, cursor))
  if (cursor && !(saved && saved.state.partyId === partyId && saved.expires > Date.now())) {
    throw new PartyToolError(
      'staleCursor',
      'This quality check expired. Start it again without a cursor.'
    )
  }
  let state = saved ? saved.state : await currentState(partyId, signal)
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
  let changes = 0
  for (let done = 0; done < limit && state.pending[0]; ) {
    if (done > 0 && Date.now() > deadline) {
      break
    }
    signal.throwIfAborted()
    const [target, ...pending] = state.pending
    const { itemId } = target
    const { generation, revision, checked } = state
    try {
      const { rendered } = await call(
        'PreviewCrop',
        { partyId, generation, revision, itemId, crop: wholeImage },
        signal
      )
      const { width, height, light, detail } = rendered
      const similarTo = checked
        .filter((other) => similarStills(rendered, other.rendered))
        .map((other) => other.itemId)
      const warnings = qualityWarnings(rendered)
      images.push({
        itemId,
        width,
        height,
        light,
        detail,
        warnings,
        similarTo: similarTo.slice(0, 20)
      })
      const flagged = warnings.length + similarTo.length > 0
      state = { ...state, pending, checked: [...checked, { ...target, rendered, flagged }] }
      done += 1
    } catch (error) {
      if (signal.aborted || !isImageFailure(error)) {
        throw error
      }
      // The same code reports an unreadable file and a changed library. The versions tell them apart.
      if (error.code === 'changed') {
        const next = await currentState(partyId, signal, state)
        if (next.generation !== generation || next.revision !== revision) {
          state = next
          changes += 1
          if (changes >= maxChanges) {
            break
          }
          continue
        }
      }
      failed.push({ itemId, reason: error.code === 'changed' ? unreadable : error.message })
      state = { ...state, pending, failed: [...state.failed, target] }
      done += 1
    }
  }
  const { generation, revision, pending, checked } = state
  const done = checked.length + state.failed.length
  // Leave out what this call read before the content changed. It is still pending.
  const waiting = HashSet.fromIterable(pending.map(({ itemId }) => itemId))
  const isDone = ({ itemId }: { itemId: string }) => !HashSet.has(waiting, itemId)
  return {
    partyId,
    generation,
    revision,
    changed: changes > 0,
    progress: {
      done,
      total: done + pending.length,
      flagged: checked.filter((image) => image.flagged).length,
      failed: state.failed.length
    },
    images: images.filter(isDone),
    failed: failed.filter(isDone),
    next: pending.length ? remember(state) : null
  }
}

/** The quality check of all images in a training image review. */
export const createMcpCurationQualityTool = (): DesktopMcpTool =>
  defineMcpSchemaTool(
    'check_party_curation_quality',
    'Measure all images of the training image review and report small (shorter side below 512 pixels), dim, bright and soft ones and images that look the same. It changes nothing and returns no pictures. Each call measures the next images and returns progress counts; pass next as cursor until it is null. similarTo lists images measured earlier in the same check, so a pair is reported once, on its second image. failed lists images whose file could not be read; the check goes on without them. changed=true means that the library changed during this call: finished measurements are kept, new images are added, and progress and revision follow the library. Like get_party_curation, the check covers only images whose file can be reached; list_party_unavailable lists the others. Use the result to choose decisions for save_party_curation.',
    qualityQuery,
    checkQuality,
    read
  )
