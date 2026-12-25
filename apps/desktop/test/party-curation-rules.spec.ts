import { describe, expect, it } from 'vitest'
import {
  auditCaptions,
  coverageGaps,
  qualityWarnings,
  rowsWithIssue
} from '../src/shared/PartyCurationRules.model'
import { measured, training } from './mcp-party-fixtures'

const ids = (rows: readonly { source: { itemId: string } }[]) =>
  rows.map((row) => row.source.itemId)

describe('party curation rules', () => {
  it('warns on both sides of each measurement limit', () => {
    expect(qualityWarnings(measured({ width: 512, light: 30, detail: 3 }))).toEqual([])
    expect(qualityWarnings(measured({ height: 511, light: 29, detail: 2 }))).toEqual([
      'small',
      'dim',
      'soft'
    ])
    expect(qualityWarnings(measured({ light: 225 }))).toEqual([])
    expect(qualityWarnings(measured({ light: 226 }))).toEqual(['bright'])
  })

  it('finds broken, wordless and repeated captions of training images only', () => {
    const rows = [
      training('one', { h3: 'vbx7 at a window', krea: 'vbx7' }),
      training('two', { h3: 'VBX7 at  a window', krea: 'vbx7 outside' }),
      training('draft', { decision: 'review', h3: '', krea: '' })
    ]
    const found = auditCaptions({ rows, trigger: 'vbx7' }).map((finding) => ({
      item: finding.row.source.itemId,
      profile: finding.profile,
      issue: finding.issue,
      bare: finding.bare,
      sameAs: finding.repeated?.source.itemId
    }))
    expect(found).toEqual([
      { item: 'one', profile: 'h3', issue: null, bare: false, sameAs: 'two' },
      { item: 'two', profile: 'h3', issue: 'triggerCount', bare: false, sameAs: 'one' },
      { item: 'one', profile: 'krea', issue: null, bare: true, sameAs: undefined }
    ])
  })

  it('suggests drafts for missing angles and against a dominant session', () => {
    const rows = [
      training('a'),
      training('b', { session: ' Studio ' }),
      training('c', { session: 'park', angle: 'quarter' }),
      training('draft', { decision: 'review', session: 'beach', angle: 'profile' }),
      training(
        'reserved',
        { decision: 'review', session: 'beach', angle: 'profile' },
        { reserved: true }
      )
    ]
    const gaps = coverageGaps(rows)
    expect(gaps.angles.map(({ angle, drafts }) => [angle, ids(drafts)])).toEqual([
      ['profile', ['draft']]
    ])
    expect(gaps.session).toMatchObject({ name: 'studio', count: 2, total: 3 })
    expect(ids(gaps.session?.drafts ?? [])).toEqual(['draft'])
    expect(coverageGaps([training('draft', { decision: 'review' })])).toEqual({
      angles: [],
      session: null
    })
  })

  it('names the images that cause each issue', () => {
    const pixels = (id: string, hash: string) => {
      const row = training(id)
      return { ...row, assessment: { ...row.assessment, rendered: measured({ hash }) } }
    }
    const group = pixels('group', '01'.repeat(32))
    const rows = [
      pixels('same', '0'.repeat(64)),
      pixels('twin', '0'.repeat(64)),
      { ...pixels('reserved', '1'.repeat(64)), reserved: true },
      { ...group, source: { ...group.source, groupShot: true } },
      training('unlabelled', { outfit: ' ', h3: '' })
    ]
    const caused = (issue: Parameters<typeof rowsWithIssue>[0]['issue']) =>
      ids(rowsWithIssue({ rows, trigger: 'vbx7', issue }))
    expect(caused('duplicate')).toEqual(['same', 'twin', 'unlabelled'])
    expect(caused('leak')).toEqual(['reserved'])
    expect(caused('subject')).toEqual(['group', 'unlabelled'])
    expect(caused('caption')).toEqual(['unlabelled'])
    expect(caused('use')).toEqual([])
  })
})
