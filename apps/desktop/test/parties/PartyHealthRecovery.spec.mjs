import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as TestClock from 'effect/testing/TestClock'
import { makeHealthRecovery } from '../../src/main/lib/parties/PartyHealthRecovery.js'
import { fail } from '../../src/main/lib/parties/PartyStore.js'

const fixture = () => {
  const attempted = []
  const missing = ['original', 'changed', 'returned', 'failed']
  const updated = new Set()
  const returned = new Set()
  const app = {
    db: { rows: () => Effect.succeed(missing.map((id) => ({ id, saved: 2 }))) },
    evidence: { reconciliationPaths: () => Effect.succeed([]) }
  }
  const bridge = makeHealthRecovery({
    queue: {
      get: (id) => ({
        id,
        status: 'completed',
        kind: 'video',
        createdAt: 1,
        enteredStatusAt: 2,
        updatedAt: updated.has(id) ? 3 : 2
      })
    },
    previewDownload: ({ id }) => Effect.succeed(returned.has(id) ? 'unavailable' : 'eligible'),
    recoverDownload: ({ id }) => {
      attempted.push(id)
      return id === 'failed' ? fail('unavailable') : Effect.succeed(true)
    }
  })
  return { app, bridge, attempted, missing, updated, returned }
}

it.effect(
  'intersects the approved receipts with the current evidence and isolates queue failures',
  () =>
    Effect.gen(function* () {
      const { app, bridge, attempted, missing, updated, returned } = fixture()
      const { token, eligible } = yield* bridge.preview(app, {}, 7)
      expect(eligible).toBe(4)
      expect((yield* Effect.flip(bridge.apply(app, { token }, 8))).code).toBe('stalePreview')
      missing.push('new')
      updated.add('changed')
      returned.add('returned')
      expect(yield* bridge.apply(app, { token }, 7)).toEqual({ admitted: 1, failed: 1, skipped: 2 })
      expect(attempted).toEqual(['original', 'failed'])
    })
)

it.effect('expires an unattended preview without starting downloads', () =>
  Effect.gen(function* () {
    const { app, bridge, attempted } = fixture()
    const { token } = yield* bridge.preview(app, {}, 7)
    yield* TestClock.adjust(300_001)
    expect((yield* Effect.flip(bridge.apply(app, { token }, 7))).code).toBe('stalePreview')
    expect(attempted).toEqual([])
  })
)
