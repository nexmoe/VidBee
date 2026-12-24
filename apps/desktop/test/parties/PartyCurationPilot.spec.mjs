import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  preparePilot,
  reportPilot,
  seedPilot
} from '../../../../scripts/party-library/curation-pilot.entry.mjs'
import {
  blankBatch,
  summarizePilot,
  summarizeWorksheet
} from '../../../../scripts/party-library/curation-pilot.mjs'
import { freeze, makeCuration } from '../../src/main/lib/legacy/PartyCuration.driver.js'
import { sha } from '../../src/main/lib/legacy/PartyRendition.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import {
  curate,
  curationSource,
  previewCuration
} from '../../src/main/lib/parties/PartyCuration.js'
import { physicalStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { wholeImage } from '../../src/shared/PartyCuration.model.js'

const secret = 'private-label'
const source = (itemId, post = '') => ({
  itemId,
  sha: sha(itemId),
  version: 1,
  answerVersion: 1,
  reference: false,
  groupShot: itemId === 'C',
  copies: [{ id: itemId, available: true, path: secret, stamp: secret }],
  origins: [{ id: secret, post, version: 1, copy: itemId, account: secret, member: secret }]
})
const review = (itemId, decision, hash, extra = {}) => {
  const metrics = hash
    ? {
        width: 1024,
        height: 1024,
        light: 110,
        detail: 5,
        hash: hash.repeat(64 / hash.length),
        sha256: sha(itemId)
      }
    : null
  return {
    edit: {
      itemId,
      decision,
      h3: `tok ${secret}`,
      krea: `tok, ${secret}`,
      notes: secret,
      framing: secret,
      outfit: secret,
      session: itemId,
      angle: 'front',
      crop: wholeImage,
      ...extra
    },
    sourceKey: sha(secret),
    updated: 42,
    original: metrics,
    rendered: metrics
  }
}
const snapshot = (sources, reviews) =>
  freeze(
    { partyId: secret, generation: 0, revision: 1, sources },
    { reviews, draftVersion: 1, trigger: 'tok', use: secret, receipts: [], stale: 0 }
  ).dashboard

describe('aggregate pilot measures', () => {
  it('distinguishes pending, review and final decisions, co-appearances, related groups and flags', () => {
    const sources = [
      source('A'),
      source('C'),
      source('F', secret),
      source('G'),
      source('H', secret),
      source('I')
    ]
    sources[0].copies.push(
      { ...sources[0].copies[0], id: 'B' },
      { ...sources[0].copies[0], id: 'offline', available: false }
    )
    const reviews = [
      review('A', 'train', '0'),
      review('C', 'train', '1', {
        crop: { ...wholeImage, right: 50 },
        angle: 'quarter',
        outfit: ' PRIVATE-LABEL '
      }),
      review('F', 'evaluate', '01'),
      review('G', 'review', '0'),
      review('I', 'skip', null)
    ]
    reviews[3].rendered = { ...reviews[3].rendered, detail: 2 }
    const data = snapshot(sources, reviews)
    const before = structuredClone(data)
    const report = summarizePilot(data)
    expect(report).toEqual({
      eligible: 6,
      availableCopies: 7,
      extraCopies: 1,
      finalized: 4,
      decisions: { pending: 1, review: 1, train: 2, evaluate: 1, skip: 1 },
      measurements: { measured: 4, unmeasured: 2, duplicateFlagged: 2, qualityFlagged: 1 },
      selection: {
        issues: [],
        cropped: 1,
        knownGroupShots: 1,
        knownGroupShotsSelectedCropped: 1,
        selectedGroups: 2,
        reservedGroups: 1,
        reservedRows: 2,
        overlappingRows: 0,
        noEvaluationWarning: false
      },
      coverage: {
        angles: { front: 1, quarter: 1, profile: 0 },
        unknownAngle: 0,
        sessions: { distinct: 2, missing: 0, largest: 1 },
        framing: { distinct: 1, missing: 0, largest: 2 },
        outfits: { distinct: 1, missing: 0, largest: 2 }
      }
    })
    expect(data).toEqual(before)
    expect(JSON.stringify(report)).not.toContain(secret)
  })

  it('distinguishes a blocked split from a valid holdout without inferring duplicates from sessions', () => {
    const data = snapshot(
      [source('A'), source('C')],
      [
        review('A', 'evaluate', '0'),
        review('C', 'train', '1', { session: ' a ', framing: '', krea: '' })
      ]
    )
    const report = summarizePilot(data)
    expect(report.measurements.duplicateFlagged).toBe(0)
    expect(report.selection.issues).toEqual(['leak', 'subject', 'caption'])
    expect(report.selection.overlappingRows).toBe(1)
    expect(report.coverage.framing).toEqual({ distinct: 0, missing: 1, largest: 0 })
  })

  it('reports no evaluation group and no measured images even for a stale saved review', () => {
    const report = summarizePilot(snapshot([source('A')], [review('A', 'review', null)]))
    expect(report.measurements.measured).toBe(0)
    expect(report.finalized).toBe(0)
    expect(report.selection.noEvaluationWarning).toBe(true)
    expect(report.selection.issues).toEqual(['empty'])
    expect(summarizePilot(snapshot([], [])).eligible).toBe(0)
  })

  it('refuses malformed, duplicated or misattributed rows without printing private values', () => {
    expect(() => summarizePilot({ partyId: secret })).toThrow('Expected a curation dashboard')
    const data = snapshot([source('A')], [review('A', 'skip', null)])
    expect(() => summarizePilot({ ...data, rows: [...data.rows, ...data.rows] })).toThrow(
      'Inconsistent'
    )
    data.rows[0].assessment.edit.itemId = 'B'
    expect(() => summarizePilot(data)).toThrow('Inconsistent')
  })
})

const renderFixture = (folder, filename, pattern) =>
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `${pattern}=size=640x640`,
    '-frames:v',
    '1',
    '-threads',
    '1',
    join(folder, filename)
  ])

describe('isolated pilot folder', () => {
  it('seeds only explicit verdicts and checks the resumed desktop review without modifying it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'pilot-source-'))
    let root
    try {
      renderFixture(folder, 'a.png', 'testsrc')
      copyFileSync(join(folder, 'a.png'), join(folder, 'b.png'))
      renderFixture(folder, 'c.png', 'testsrc2')
      renderFixture(folder, 'd.png', 'smptebars')
      const originals = () =>
        readdirSync(folder).map((name) => sha(readFileSync(join(folder, name))))
      const before = originals()
      root = preparePilot(folder)
      const sheet = join(root, 'appearances.json')
      const rows = JSON.parse(readFileSync(sheet, 'utf8'))
      expect(rows.map((r) => r.verdict)).toEqual(['unjudged', 'unjudged', 'unjudged'])
      expect(rows[0].copies.length).toBe(2)
      rows[0].verdict = 'appears'
      rows[1].verdict = 'absent'
      writeFileSync(sheet, JSON.stringify(rows))
      const initial = await seedPilot(root)
      expect(initial.intake).toEqual({ unjudged: 1, absent: 1, appears: 1 })
      expect(initial.eligible).toBe(1)
      expect(initial.extraCopies).toBe(1)
      await expect(seedPilot(root)).rejects.toThrow()
      const profile = join(root, 'userdata')
      const storage = makePartyStorage(profile)
      let resumed
      try {
        const db = await Effect.runPromise(storage.open)
        const files = {
          inspect: (path) => Effect.sync(() => physicalStamp(lstatSync(path, { bigint: true })))
        }
        const { layer } = makeCuration(
          profile,
          async () => 'ffmpeg',
          async () => undefined
        )
        const live = Layer.merge(layer, curationSource({ db, files }))
        const run = (effect) => Effect.runPromise(Effect.provide(effect, live))
        const request = { partyId: 'pilot', action: 'resume' }
        const {
          generation,
          revision,
          draftVersion,
          rows: [{ source: item }]
        } = await run(curate(request))
        const identity = { partyId: 'pilot', generation, revision }
        const { edit } = review(item.itemId, 'train', '0')
        const { rendered } = await run(
          previewCuration({ ...identity, itemId: item.itemId, crop: edit.crop })
        )
        await run(
          curate({
            ...identity,
            action: 'save',
            draftVersion,
            trigger: 'tok',
            use: secret,
            edit,
            previewDigest: rendered.sha256
          })
        )
        resumed = await run(curate(request))
      } finally {
        storage.close()
      }
      const draft = join(profile, 'party-curation', `${sha('pilot')}.json`)
      const check = () =>
        [draft, join(profile, 'parties.db')].map((path) => sha(readFileSync(path)))
      const sealed = check()
      const result = await reportPilot(root)
      expect(result).toEqual({
        intake: initial.intake,
        ...summarizePilot(resumed),
        effort: {
          ...initial.effort,
          untalliedFinalized: 1
        }
      })
      const worksheet = join(root, 'worksheet.json')
      writeFileSync(
        worksheet,
        JSON.stringify([{ ...blankBatch, train: 1, focusedMinutes: 3.5, h3Corrected: 0 }])
      )
      const measured = await reportPilot(root)
      expect(measured.effort.time.minutesPerTrain).toBe(3.5)
      expect(measured.effort.h3.corrected).toBe(0)
      expect(measured.effort.krea.corrected).toBeNull()
      expect(result.decisions.train).toBe(1)
      expect(JSON.stringify(result)).not.toContain(secret)
      expect(check()).toEqual(sealed)
      expect(originals()).toEqual(before)
      // After a restart the drive can have another number. The sealed files are still the same.
      const restarted = makePartyStorage(profile)
      try {
        const db = await Effect.runPromise(restarted.open)
        await Effect.runPromise(
          db.exec("UPDATE occurrence SET stamp='1:7'||substr(stamp,instr(substr(stamp,3),':')+2)")
        )
      } finally {
        restarted.close()
      }
      expect(await reportPilot(root)).toEqual(measured)
      rows[1].verdict = 'unjudged'
      writeFileSync(sheet, JSON.stringify(rows))
      await expect(reportPilot(root)).rejects.toThrow('evidence changed')
      writeFileSync(join(root, 'stills', rows[0].copies[0]), 'changed')
      await expect(reportPilot(root)).rejects.toThrow('files or sheet changed')
    } finally {
      if (root) {
        rmSync(root, { recursive: true, force: true })
      }
      rmSync(folder, { recursive: true, force: true })
    }
  }, 30_000)

  it('rejects linked images and changed verdict sheets before creating a profile', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'pilot-source-'))
    let root
    try {
      renderFixture(folder, 'a.png', 'testsrc')
      symlinkSync(join(folder, 'a.png'), join(folder, 'link.png'))
      expect(() => preparePilot(folder)).toThrow('isolated file')
      rmSync(join(folder, 'link.png'))
      root = preparePilot(folder)
      const sheet = join(root, 'appearances.json')
      writeFileSync(sheet, readFileSync(sheet, 'utf8').replace('still-0001.png', '../a.png'))
      await expect(seedPilot(root)).rejects.toThrow()
      expect(existsSync(join(root, 'userdata'))).toBe(false)
    } finally {
      if (root) {
        rmSync(root, { recursive: true, force: true })
      }
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

describe('operator batch worksheet', () => {
  const report = {
    finalized: 7,
    decisions: { train: 3, skip: 3, evaluate: 1 },
    selection: { cropped: 1 }
  }
  const batch = {
    ...blankBatch,
    train: 2,
    evaluate: 1,
    skip: 2,
    focusedMinutes: 9,
    h3Corrected: 1,
    groupCropsTried: 2,
    groupCropsKept: 1,
    skipReasons: { ...blankBatch.skipReasons, subject: 1 }
  }

  it('keeps denominators specific to the observed batches and distinguishes zero from unknown', () => {
    const second = { ...blankBatch, train: 1, kreaCorrected: 0 }
    const effort = summarizeWorksheet([batch, second], report)
    expect(effort.batches).toBe(2)
    expect(effort.untalliedFinalized).toBe(1)
    expect(effort.time).toEqual({ minutes: 9, timedTrain: 2, minutesPerTrain: 4.5 })
    expect(effort.h3).toEqual({ checked: 2, corrected: 1, fraction: 0.5 })
    expect(effort.krea).toEqual({ checked: 1, corrected: 0, fraction: 0 })
    expect(effort.groupCrops).toEqual({ tried: 2, kept: 1, fraction: 0.5 })
    expect(effort.skipReasons).toMatchObject({ subject: 1, duplicate: null, unclassified: 2 })
    const empty = summarizeWorksheet([blankBatch], report)
    expect(empty.time.minutesPerTrain).toBeNull()
    expect(empty.groupCrops).toBeNull()
    expect(empty.h3.fraction).toBeNull()
  })

  it('rejects impossible counts, extra text and totals beyond the dashboard', () => {
    for (const extra of [
      { h3Corrected: 3 },
      { groupCropsTried: 0 },
      { groupCropsKept: null },
      { focusedMinutes: -1 },
      { notes: secret },
      { skip: 0 },
      { train: 4 }
    ]) {
      expect(() => summarizeWorksheet([{ ...batch, ...extra }], report)).toThrow()
    }
    expect(() => summarizeWorksheet([batch, batch], report)).toThrow()
  })
})
