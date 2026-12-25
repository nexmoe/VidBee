import type { Dashboard, Edit, Measurements } from '../src/shared/PartyCuration.model'

type Row = Dashboard['rows'][number]

/** A curation dashboard and a health report without any rows. */
export const emptyDashboard: Dashboard = {
  partyId: 'p',
  generation: 1,
  revision: 2,
  draftVersion: 3,
  trigger: '',
  use: '',
  stale: 0,
  rows: [],
  issues: [],
  digest: 'd'.repeat(64),
  confirmed: false,
  warning: true,
  history: []
}
export const emptyHealth = {
  counts: {},
  sources: [],
  rows: [],
  total: 0,
  scan: { phase: 'idle', checked: 0, total: 0, updatedAt: 0, scope: {} }
}

export const measured = (values: Partial<Measurements> = {}): Measurements => ({
  sha256: (values.hash ?? '').replaceAll('1', 'f').padEnd(64, '0'),
  width: 1000,
  height: 1000,
  hash: '0'.repeat(64),
  light: 120,
  detail: 20,
  ...values
})

/** An image that is ready for training, with the given edit or row values changed. */
export const training = (
  itemId: string,
  edit: Partial<Edit> = {},
  row: Partial<Row> = {}
): Row & { assessment: NonNullable<Row['assessment']> } => ({
  source: {
    itemId,
    sha: 'a'.repeat(64),
    version: 1,
    answerVersion: 1,
    reference: false,
    groupShot: false,
    copies: [{ id: 'copy', stamp: 'stamp', path: `/media/${itemId}.jpg`, available: true }],
    origins: []
  },
  group: itemId,
  duplicate: null,
  reserved: false,
  ...row,
  assessment: {
    edit: {
      itemId,
      crop: { left: 0, top: 0, right: 100, bottom: 100 },
      decision: 'train',
      session: 'studio',
      framing: 'portrait',
      angle: 'front',
      outfit: 'coat',
      h3: `vbx7 in picture ${itemId}`,
      krea: `vbx7 in picture ${itemId}`,
      notes: '',
      ...edit
    },
    sourceKey: 'b'.repeat(64),
    original: null,
    rendered: measured(),
    updated: 1
  }
})
