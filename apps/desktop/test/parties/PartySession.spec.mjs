import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makeSession } from '../../src/main/lib/parties/PartySession.js'

const fixture = (rows) => {
  const session = makeSession()
  const calls = []
  const page = ({ client = 1, name = 'library', revision = 2, search = '', cursor, limit } = {}) =>
    session.page(
      client,
      name,
      { partyId: 'northline', search, cursor, limit },
      { revision, partial: 0 },
      rows.length,
      (after, count) => {
        calls.push({ after, count })
        const index = after ? 1 + rows.findIndex((row) => row.id === after.id) : 0
        return Effect.succeed(rows.slice(index, index + count))
      },
      (row) => ({ id: row.id, rank: 42 })
    )
  return { session, page, calls }
}

it.effect('T12 sizes escaped UTF-8 rows and seeks from the last included row', () =>
  Effect.gen(function* () {
    const text = '猫🎶"\n'.repeat(12_000)
    const rows = ['a', 'b', 'c'].map((id) => ({ id, text }))
    const { page, calls } = fixture(rows)
    const seen = []
    let cursor
    do {
      const result = yield* page({ cursor })
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(256 * 1024)
      expect(result.rows).toHaveLength(1)
      expect(result.total).toBe(3)
      seen.push(...result.rows)
      cursor = result.next
      expect(calls.length).toBeLessThanOrEqual(3)
    } while (cursor)
    expect(seen).toEqual(rows)
    expect(calls).toEqual([
      { after: undefined, count: 49 },
      { after: { id: 'a', rank: 42 }, count: 49 },
      { after: { id: 'b', rank: 42 }, count: 49 }
    ])
  })
)

it.effect('T12 accepts a row at the payload limit and rejects one more byte', () =>
  Effect.gen(function* () {
    const base = { id: 'a', text: '' }
    const capacity = 252 * 1024 - Buffer.byteLength(JSON.stringify(base)) - 1
    const boundary = { ...base, text: 'x'.repeat(capacity) }
    const { page } = fixture([boundary, { id: 'b', text: `${boundary.text}x` }])
    const first = yield* page()
    expect(first.rows).toEqual([boundary])
    expect(first.next).toBeTypeOf('string')
    expect((yield* Effect.flip(page({ cursor: first.next }))).code).toBe('oversize')
  })
)

it.effect('T12 keeps cursors bound to a document, view, query and revision', () =>
  Effect.gen(function* () {
    const { session, calls, page } = fixture([{ id: 'a' }, { id: 'b' }])
    const { next: cursor } = yield* page({ limit: 1, search: 'one' })
    const request = { cursor, search: 'one' }
    for (const change of [{ client: 2 }, { name: 'mapped' }, { search: 'two' }, { revision: 3 }]) {
      expect((yield* Effect.flip(page({ ...request, ...change }))).code).toBe('staleCursor')
    }
    expect(calls).toHaveLength(1)
    expect((yield* page(request)).rows).toEqual([{ id: 'b' }])
    session.clear()
    expect((yield* Effect.flip(page(request))).code).toBe('staleCursor')
    expect(calls).toHaveLength(2)
  })
)

it.effect('continues a list for an agent after a change and says so, but not for a window', () =>
  Effect.gen(function* () {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const { session, page } = fixture(rows)
    const { next: cursor } = yield* page({ client: -1, limit: 1 })
    rows.splice(1, 0, { id: 'added' })
    const second = yield* page({ client: -1, limit: 2, cursor, revision: 3 })
    expect(second).toMatchObject({
      rows: [{ id: 'added' }, { id: 'b' }],
      revision: 3,
      changed: true
    })
    // The new cursor belongs to the new revision, so nothing changed since it was made.
    const third = yield* page({ client: -1, cursor: second.next, revision: 3 })
    expect(third.rows).toEqual([{ id: 'c' }])
    expect(third).not.toHaveProperty('changed')
    expect(
      (yield* Effect.flip(page({ client: -1, cursor, search: 'other', revision: 3 }))).code
    ).toBe('staleCursor')
    const { next: window } = yield* page({ limit: 1 })
    expect((yield* Effect.flip(page({ limit: 1, cursor: window, revision: 3 }))).code).toBe(
      'staleCursor'
    )
    session.clear()
    expect((yield* Effect.flip(page({ client: -1, limit: 1, cursor, revision: 3 }))).code).toBe(
      'staleCursor'
    )
  })
)
