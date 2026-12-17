// Only the counts below leave the pilot. Never echo a decoder failure containing private inputs.
import * as HashSet from 'effect/HashSet'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { Dashboard, wholeImage } from '../../apps/desktop/src/shared/PartyCuration.model.ts'

const distinct = values => HashSet.size(HashSet.fromIterable(values))
const count = (rows, predicate) => rows.filter(predicate).length
const decision = row => row.assessment?.edit.decision ?? 'pending'
const cropped = row => Object.keys(wholeImage).some(edge =>
  row.assessment.edit.crop[edge] !== wholeImage[edge])
const selected = row => decision(row) === 'train'
const groups = rows => distinct(rows.map(row => row.group))

function coverage(rows, key) {
  const labels = rows.map(row => row.assessment.edit[key].trim().toLowerCase()).filter(Boolean)
  const counts = Object.values(Object.groupBy(labels, label => label))
  return {
    distinct: counts.length,
    missing: rows.length - labels.length,
    largest: counts.reduce((largest, group) => Math.max(largest, group.length), 0)
  }
}

// Same whole-rendition advisory thresholds as the desktop preview.
function flagged({ width, height, light, detail }) {
  return Math.min(width, height) < 512 || light < 30 || light > 225 || detail < 3
}

export function summarizePilot(input) {
  if (!S.is(Dashboard)(input)) throw Error('Expected a curation dashboard')
  const { rows, issues, warning } = input
  if (distinct(rows.map(r => r.source.itemId)) !== rows.length ||
      distinct(rows.map(r => r.source.sha)) !== rows.length ||
      rows.some(r => !r.source.copies.some(c => c.available) ||
        (r.assessment && r.assessment.edit.itemId !== r.source.itemId))) {
    throw Error('Inconsistent curation snapshot')
  }
  const availableCopies = rows.reduce((n, r) => n + count(r.source.copies, c => c.available), 0)
  const decisions = Object.fromEntries(['pending', 'review', 'train', 'evaluate', 'skip']
    .map(key => [key, count(rows, row => decision(row) === key)]))
  const training = rows.filter(selected)
  const reserved = rows.filter(row => row.reserved)
  const measured = rows.filter(r => r.assessment?.rendered)
  const groupShots = rows.filter(r => r.source.groupShot)
  const angles = ['front', 'quarter', 'profile']
  return {
    eligible: rows.length,
    availableCopies,
    extraCopies: availableCopies - rows.length,
    decisions,
    finalized: decisions.train + decisions.evaluate + decisions.skip,
    measurements: {
      measured: measured.length,
      unmeasured: rows.length - measured.length,
      duplicateFlagged: count(measured, row => row.duplicate !== null),
      qualityFlagged: count(measured, row => flagged(row.assessment.rendered))
    },
    selection: {
      issues: [...issues],
      cropped: count(training, cropped),
      knownGroupShots: groupShots.length,
      knownGroupShotsSelectedCropped: count(groupShots, row => selected(row) && cropped(row)),
      selectedGroups: groups(training),
      reservedGroups: groups(reserved),
      reservedRows: reserved.length,
      overlappingRows: count(reserved, selected),
      noEvaluationWarning: warning
    },
    coverage: {
      angles: Object.fromEntries(angles.map(key =>
        [key, count(training, row => row.assessment.edit.angle === key)])),
      unknownAngle: count(training, row => !angles.includes(row.assessment.edit.angle)),
      sessions: coverage(training, 'session'),
      framing: coverage(training, 'framing'),
      outfits: coverage(training, 'outfit')
    }
  }
}

// A batch covers disjoint, finalized decisions. Null means the operator did not tally that measure.
const tally = S.Int.check(S.isGreaterThanOrEqualTo(0))
const optionalTally = S.NullOr(tally)
const reasons = ['duplicate', 'subject', 'quality', 'coverage', 'other']
const Worksheet = S.Array(S.Struct({
  train: tally,
  evaluate: tally,
  skip: tally,
  focusedMinutes: S.NullOr(S.Number.check(S.isFinite(), S.isGreaterThan(0))),
  skipReasons: S.Struct(Object.fromEntries(reasons.map(key => [key, optionalTally]))),
  h3Corrected: optionalTally,
  kreaCorrected: optionalTally,
  groupCropsTried: optionalTally,
  groupCropsKept: optionalTally
}))
export const blankBatch = {
  train: 0, evaluate: 0, skip: 0, focusedMinutes: null,
  skipReasons: Object.fromEntries(reasons.map(key => [key, null])),
  h3Corrected: null, kreaCorrected: null, groupCropsTried: null, groupCropsKept: null
}

const sum = (rows, get) => rows.reduce((n, row) => n + get(row), 0)
const finalized = row => row.train + row.evaluate + row.skip
const rate = (numerator, denominator) => denominator ? numerator / denominator : null

export function summarizeWorksheet(input, report) {
  const decoded = S.decodeUnknownResult(Worksheet, { onExcessProperty: 'error' })(input)
  if (Result.isFailure(decoded)) throw Error('Invalid pilot worksheet')
  const rows = decoded.success.filter(row => finalized(row) > 0)
  for (const row of decoded.success) {
    const tried = row.groupCropsTried
    const kept = row.groupCropsKept
    if ((finalized(row) === 0 && (row.focusedMinutes !== null || tried !== null)) ||
        (row.h3Corrected ?? 0) > row.train || (row.kreaCorrected ?? 0) > row.train ||
        (tried === null) !== (kept === null) ||
        (tried !== null && (kept > row.train || kept > tried || tried - kept > row.skip)) ||
        sum(reasons, key => row.skipReasons[key] ?? 0) > row.skip) {
      throw Error('Inconsistent pilot batch')
    }
  }
  const counts = Object.fromEntries(['train', 'skip', 'evaluate'].map(key =>
    [key, sum(rows, row => row[key])]))
  if (Object.keys(counts).some(key => counts[key] > report.decisions[key]) ||
      sum(rows, row => row.groupCropsKept ?? 0) > report.selection.cropped) {
    throw Error('Batch counts exceed the saved decisions')
  }
  const timed = rows.filter(row => row.focusedMinutes !== null)
  const minutes = timed.length ? sum(timed, row => row.focusedMinutes) : null
  const timedTrain = sum(timed, row => row.train)
  const corrections = key => {
    const measured = rows.filter(row => row[key] !== null)
    const checked = sum(measured, row => row.train)
    const corrected = sum(measured, row => row[key])
    return { checked, corrected: checked ? corrected : null, fraction: rate(corrected, checked) }
  }
  const byReason = Object.fromEntries(reasons.map(key => {
    const measured = rows.filter(row => row.skipReasons[key] !== null)
    return [key, measured.length ? sum(measured, row => row.skipReasons[key]) : null]
  }))
  const observed = rows.filter(row => row.groupCropsTried !== null)
  const tried = sum(observed, row => row.groupCropsTried)
  const kept = sum(observed, row => row.groupCropsKept)
  return {
    batches: rows.length,
    tallied: counts,
    untalliedFinalized: report.finalized - sum(rows, finalized),
    time: { minutes, timedTrain, minutesPerTrain: rate(minutes, timedTrain) },
    skipReasons: { ...byReason, unclassified: report.decisions.skip - sum(reasons, key => byReason[key] ?? 0) },
    h3: corrections('h3Corrected'),
    krea: corrections('kreaCorrected'),
    groupCrops: observed.length ? { tried, kept, fraction: rate(kept, tried) } : null
  }
}
