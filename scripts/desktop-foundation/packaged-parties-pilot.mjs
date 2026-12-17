// Runs only in the offline runner's private mount. Never accept a caller's photo folder.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { preparePilot, reportPilot, seedPilot } from '../party-library/curation-pilot.entry.mjs'
import { blankBatch } from '../party-library/curation-pilot.mjs'
import { digest } from './packaged-parties-curation-fixture.mjs'

const [, , action, work, directory] = process.argv
assert.match(path.basename(work), /^foundation-parties-[a-zA-Z0-9]{6}$/)
assert.equal(await fs.realpath(work), work)
assert.equal(process.env.TMPDIR, work)
const input = path.join(work, 'stills')
const originals = async () => Promise.all((await fs.readdir(input)).sort()
  .map(async name => digest(await fs.readFile(path.join(input, name)))))
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'))
const record = (file, value) => fs.writeFile(file, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' })
const intake = { unjudged: 1, absent: 1, appears: 5 }

if (action === 'seed') {
  assert.deepEqual((await fs.readdir(input)).sort(), 'ABCDEFGX'.split('').map(id => id + '.png'))
  await record(path.join(work, 'originals.json'), await originals())
  const root = preparePilot(input)
  const file = path.join(root, 'appearances.json')
  const sheet = await read(file)
  assert.deepEqual(sheet.map(row => row.verdict), Array(7).fill('unjudged'))
  assert.deepEqual(sheet[0].copies, ['still-0001.png', 'still-0002.png'])
  const verdicts = ['appears', 'appears', 'unjudged', 'absent', 'appears', 'appears', 'appears']
  await fs.writeFile(file, JSON.stringify(sheet.map((row, i) => ({ ...row, verdict: verdicts[i] }))))
  const initial = await seedPilot(root)
  assert.deepEqual(initial.intake, intake)
  assert.equal(initial.decisions.pending, 5)
  assert.equal(initial.availableCopies, 6)
  for (const name of ['config.json', 'ai.json']) {
    await fs.copyFile(path.join(work, 'main/seed', name), path.join(root, 'userdata', name), fs.constants.COPYFILE_EXCL)
  }
  console.log(path.basename(root))
} else {
  assert.equal(action, 'verify')
  assert.match(directory, /^vidbee-curation-pilot-[a-zA-Z0-9]{6}$/)
  const root = path.join(work, directory)
  assert.equal(await fs.realpath(root), root)
  await fs.rename(path.join(work, 'pilot-restart/userdata'), path.join(root, 'userdata'))
  assert.deepEqual(await originals(), await read(path.join(work, 'originals.json')))
  const saved = await read(path.join(work, 'pilot/saved.json'))
  assert.deepEqual(await read(path.join(root, 'userdata/party-curation', digest('pilot') + '.json')), saved)
  const report = await reportPilot(root)
  assert.deepEqual(report.intake, intake)
  assert.deepEqual(report.decisions, { pending: 0, review: 1, train: 2, evaluate: 1, skip: 1 })
  assert.equal(report.extraCopies, 1)
  assert.equal(report.selection.cropped, 1)
  assert.equal(report.selection.knownGroupShots, 0)
  assert.equal(report.selection.reservedGroups, 1)
  assert.equal(report.selection.noEvaluationWarning, false)
  assert.deepEqual(report.selection.issues, [])
  assert.equal(report.measurements.measured, 4)
  assert.equal(report.measurements.duplicateFlagged, 2)
  assert.deepEqual(report.coverage.angles, { front: 1, quarter: 1, profile: 0 })
  assert.equal(report.effort.time.minutes, null)
  assert.equal(report.effort.untalliedFinalized, 4)
  // Exercise a separate manual tally without assigning automation time to a human.
  await fs.writeFile(path.join(root, 'worksheet.json'), JSON.stringify([{
    ...blankBatch, train: 2, evaluate: 1, skip: 1, groupCropsTried: 1, groupCropsKept: 1,
    skipReasons: { ...blankBatch.skipReasons, quality: 1 }
  }]))
  const tallied = await reportPilot(root)
  assert.equal(tallied.effort.untalliedFinalized, 0)
  assert.equal(tallied.effort.groupCrops.kept, 1)
  assert.equal(tallied.effort.skipReasons.quality, 1)
  assert.deepEqual({ ...tallied, effort: report.effort }, report)
  await record(path.join(work, 'pilot-report.json'), tallied)
}
