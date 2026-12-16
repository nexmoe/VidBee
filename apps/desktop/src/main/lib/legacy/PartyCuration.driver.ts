import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as O from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import * as M from '../../../shared/PartyCuration.model'
import {
  CurationDraft,
  CurationReview,
  type Selection,
  type Snapshot,
  TrainingExport
} from '../parties/PartyCuration.service'
import type { Store } from '../parties/PartyStore'
import { failure, fingerprint, render, sha } from './PartyRendition.driver'
import { makePublisher } from './PartyTrainingExport.driver'

type Draft = M.Draft
type Assessment = M.Assessment
type Source = M.Source
type Issue = M.Dashboard['issues'][number]
const sourceKey = (s: Source) =>
  fingerprint([s.itemId, s.sha, s.version, s.answerVersion, s.groupShot, s.origins, s.copies])
const io = <T>(run: () => T) => Effect.try({ try: run, catch: failure })
const decode = S.decodeUnknownSync(M.Draft)

function draftStore(userData: string) {
  const root = join(userData, 'party-curation')
  // Managed restore swaps the database file but preserves its cleanup generation.
  const libraryId = () => {
    const { dev, ino, birthtimeNs } = statSync(join(userData, 'parties.db'), { bigint: true })
    return sha(`${dev}/${ino}/${birthtimeNs}`)
  }
  const path = (id: string) => join(root, `${sha(id)}.json`)
  const read = (id: string) => {
    const file = path(id)
    const result = existsSync(file) ? decode(JSON.parse(readFileSync(file, 'utf8'))) : undefined
    if (result && result.partyId !== id) {
      throw PartyFailure.make({ code: 'conflict' })
    }
    return result
  }
  const write = (draft: Draft) => {
    if ((read(draft.partyId)?.draftVersion ?? 0) !== draft.draftVersion) {
      throw PartyFailure.make({ code: 'conflict' })
    }
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const file = path(draft.partyId)
    const next = decode({ ...draft, draftVersion: draft.draftVersion + 1 })
    const tmp = `${file}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true })
      renameSync(tmp, file)
    } finally {
      rmSync(tmp, { force: true })
    }
    return next
  }
  // A forget can affect drafts belonging to several people. Sweep every draft on
  // generation changes, including on the first open after an interrupted cleanup.
  const reconcile = Effect.fnUntraced(function* (db: Store) {
    const meta = yield* db.metadata
    const library = yield* io(libraryId)
    const names = yield* io(() => (existsSync(root) ? readdirSync(root) : []))
    for (const file of names) {
      if (/^[a-f0-9]{64}\.json\.tmp$/.test(file)) {
        yield* io(() => rmSync(join(root, file), { force: true }))
        continue
      }
      if (!/^[a-f0-9]{64}\.json$/.test(file)) {
        continue
      }
      const draft = yield* io(() =>
        decode(JSON.parse(readFileSync(join(root, file), 'utf8')))
      ).pipe(Effect.option)
      if (O.isNone(draft)) {
        // Do not let an unreadable draft prevent cleanup of other parties.
        continue
      }
      const saved = draft.value
      const restored = saved.library !== library
      if (!restored && saved.generation === meta.generation) {
        continue
      }
      if (!(yield* db.number('SELECT count(*) n FROM party WHERE id=?', saved.partyId))) {
        yield* io(() => rmSync(join(root, file), { force: true }))
        continue
      }
      const reviews: Assessment[] = []
      for (const r of saved.reviews) {
        if (yield* db.number('SELECT count(*) n FROM content WHERE id=?', r.edit.itemId)) {
          reviews.push(
            restored
              ? { ...r, original: null, rendered: null, edit: { ...r.edit, decision: 'review' } }
              : r
          )
        }
      }
      const receipts: M.Receipt[] = []
      for (const receipt of saved.receipts) {
        let intact = true
        for (const source of receipt.sources) {
          if (
            !(yield* db.number(
              'SELECT count(*) n FROM content WHERE id=? AND sha=?',
              source.itemId,
              source.sha
            ))
          ) {
            intact = false
            break
          }
        }
        if (intact) {
          receipts.push(receipt)
        }
      }
      yield* io(() =>
        write({
          ...saved,
          library,
          generation: meta.generation,
          confirmation:
            restored || reviews.length !== saved.reviews.length ? null : saved.confirmation,
          reviews,
          stale: saved.stale + saved.receipts.length - receipts.length,
          receipts
        })
      )
    }
  })
  const layer = Layer.succeed(CurationDraft)({
    resume: (snapshot) =>
      io(() => {
        const { partyId, generation, sources } = snapshot
        const library = libraryId()
        const draft = read(partyId)
        if (!draft) {
          return {
            partyId,
            library,
            generation,
            draftVersion: 0,
            trigger: '',
            use: '',
            reviews: [],
            confirmation: null,
            receipts: [],
            stale: 0
          }
        }
        if (draft.library !== library || draft.generation !== generation) {
          throw PartyFailure.make({ code: 'recovery' })
        }
        let changed = false
        const byId = MutableHashMap.fromIterable(sources.map((s) => [s.itemId, s] as const))
        const reviews = draft.reviews.map((r) => {
          const source = O.getOrUndefined(MutableHashMap.get(byId, r.edit.itemId))
          if (
            (source && sourceKey(source) === r.sourceKey) ||
            (r.edit.decision === 'review' && !r.rendered)
          ) {
            return r
          }
          changed = true
          return {
            ...r,
            original: null,
            rendered: null,
            edit: { ...r.edit, decision: 'review' as const }
          }
        })
        return changed ? write({ ...draft, reviews, confirmation: null }) : draft
      }),
    save: (draft) => io(() => write(draft))
  })
  return { layer, reconcile }
}

function validCaption(text: string, trigger: string, bytes: number) {
  // Conservative UTF-8 ceiling leaves space for the trainer's special tokens.
  if (
    !/^[a-zA-Z0-9_]{1,64}$/.test(trigger) ||
    text.trim() !== text ||
    /[\r\n\0]/.test(text) ||
    Buffer.byteLength(text) > bytes
  ) {
    return false
  }
  return text.split(/[^a-zA-Z0-9_]+/).filter((word) => word === trigger).length === 1
}

function similar(a: M.Measurements, b: M.Measurements) {
  if (a.sha256 === b.sha256) {
    return true
  }
  if (Math.abs(a.light - b.light) > 28) {
    return false
  }
  let differences = 0
  for (let i = 0; i < 64; i++) {
    if (a.hash[i] !== b.hash[i]) {
      differences++
    }
  }
  return differences <= 6
}

// Connected groups protect evaluation. Pairwise duplicate warnings remain separate.
export function freeze(snapshot: Snapshot, draft: Draft): Selection {
  const { sources, partyId, generation, revision } = snapshot
  const { draftVersion, trigger, use, stale } = draft
  const byId = MutableHashMap.fromIterable(draft.reviews.map((r) => [r.edit.itemId, r] as const))
  const entries = sources.map((source) => {
    const assessment = O.getOrNull(MutableHashMap.get(byId, source.itemId))
    const { original, rendered } = assessment ?? {}
    return {
      source,
      assessment,
      metrics: [original, rendered].filter((m) => m != null),
      duplicate: null as string | null
    }
  })
  const parents = entries.map((_, i) => i)
  const root = (index: number) => {
    let i = index
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  const joinGroup = (a: number, b: number) => {
    const x = root(a),
      y = root(b)
    parents[Math.max(x, y)] = Math.min(x, y)
  }
  const tags = MutableHashMap.empty<string, number>()
  const issues: Issue[] = []
  function block(issue: Issue) {
    if (!issues.includes(issue)) {
      issues.push(issue)
    }
  }
  const measured: number[] = []
  entries.forEach((a, i) => {
    const session = a.assessment?.edit.session.trim().toLowerCase()
    const keys = a.source.origins.filter((o) => o.post).map((o) => `post/${o.post}`)
    if (session) {
      keys.push(`session/${session}`)
    }
    for (const key of keys) {
      const linked = MutableHashMap.get(tags, key)
      if (O.isSome(linked)) {
        joinGroup(i, linked.value)
      } else {
        MutableHashMap.set(tags, key, i)
      }
    }
    if (!a.metrics.length) {
      return
    }
    for (const j of measured) {
      const b = entries[j]
      if (!a.metrics.some((x) => b.metrics.some((y) => similar(x, y)))) {
        continue
      }
      joinGroup(i, j)
      a.duplicate ??= b.source.itemId
      b.duplicate ??= a.source.itemId
      if (
        a.assessment?.edit.decision === 'train' &&
        b.assessment?.edit.decision === 'train' &&
        a.assessment.rendered &&
        b.assessment.rendered &&
        similar(a.assessment.rendered, b.assessment.rendered)
      ) {
        block('duplicate')
      }
    }
    measured.push(i)
  })
  const evaluation = entries.flatMap((e, i) =>
    e.assessment?.edit.decision === 'evaluate' ? [root(i)] : []
  )
  const selected: Assessment[] = []
  const reserved: string[] = []
  const rows = entries.map(({ source, assessment, duplicate }, i) => {
    const reservedGroup = evaluation.includes(root(i))
    if (reservedGroup) {
      reserved.push(source.itemId)
    }
    if (assessment?.edit.decision === 'train') {
      const e = assessment.edit
      if (reservedGroup) {
        block('leak')
      }
      if (
        !(
          assessment.rendered &&
          e.session.trim() &&
          e.framing.trim() &&
          e.angle.trim() &&
          e.outfit.trim()
        ) ||
        (source.groupShot && fingerprint(e.crop) === fingerprint(M.wholeImage))
      ) {
        block('subject')
      }
      if (!(validCaption(e.h3, trigger, 4000) && validCaption(e.krea, trigger, 480))) {
        block('caption')
      }
      selected.push(assessment)
    }
    return {
      source,
      assessment,
      duplicate,
      group: entries[root(i)].source.itemId,
      reserved: reservedGroup
    }
  })
  if (!selected.length) {
    block('empty')
  }
  if (!use.trim()) {
    block('use')
  }
  const digest = fingerprint([
    'minimax_h3_image',
    'krea2_raw',
    partyId,
    use,
    selected.map((r) => [r.sourceKey, r.edit.crop, r.rendered?.sha256])
  ])
  const history = draft.receipts.map((r) => ({
    at: r.at,
    location: r.location,
    count: r.selected.length,
    warning: !!r.manifest.warning
  }))
  return {
    selected,
    reserved,
    dashboard: {
      partyId,
      generation,
      revision,
      draftVersion,
      trigger,
      use,
      stale,
      rows,
      issues,
      digest,
      confirmed: draft.confirmation?.digest === digest,
      warning: !evaluation.length,
      history
    }
  }
}

export function makeCuration(
  userData: string,
  binary: () => Promise<string>,
  destination: () => Promise<string | undefined>
) {
  const drafts = draftStore(userData)
  const review = Layer.succeed(CurationReview)({
    freeze,
    preview: (source, crop) =>
      Effect.tryPromise({
        try: async (signal) => {
          const { image, rendered } = await render(await binary(), source, crop, signal)
          return { image, rendered }
        },
        catch: failure
      }),
    decide: (source, edit, previewDigest) =>
      Effect.tryPromise({
        try: async (signal) => {
          const base = { edit, updated: Date.now(), sourceKey: sourceKey(source) }
          if (edit.decision === 'skip') {
            return { ...base, original: null, rendered: null }
          }
          const program = await binary()
          const { rendered } = await render(program, source, edit.crop, signal)
          if (rendered.sha256 !== previewDigest) {
            throw PartyFailure.make({ code: 'stalePreview' })
          }
          const original =
            fingerprint(edit.crop) === fingerprint(M.wholeImage)
              ? rendered
              : (await render(program, source, M.wholeImage, signal)).rendered
          return { ...base, original, rendered }
        },
        catch: failure
      })
  })
  return {
    layer: Layer.mergeAll(
      drafts.layer,
      review,
      Layer.succeed(TrainingExport)(makePublisher(binary, destination))
    ),
    reconcile: drafts.reconcile
  }
}
