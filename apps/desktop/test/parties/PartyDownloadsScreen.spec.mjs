// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyDownloads } from '../../src/renderer/src/pages/parties/PartyDownloads.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({
  health: vi.fn(),
  preview: vi.fn(),
  start: vi.fn(),
  list: vi.fn(),
  control: vi.fn()
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Health': calls.health,
    'Parties.PreviewDownloads': calls.preview,
    'Parties.StartDownloads': calls.start,
    'Parties.DownloadBatches': calls.list,
    'Parties.ControlDownloads': calls.control
  })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))

const all = (id) => document.querySelectorAll(`[data-testid="downloads-${id}"]`)
const get = (id) => all(id)[0]
async function click(id, index = 0) {
  await vi.waitFor(() => expect(all(id)[index]?.disabled).toBe(false))
  all(id)[index].click()
}
function select(id, value) {
  get(id).value = value
  get(id).dispatchEvent(new Event('change', { bubbles: true }))
}
const sources = ['A', 'B', 'C'].map((id) => ({
  partyId: id,
  party: id,
  accountId: `${id}1`,
  account: id,
  site: 'x',
  listing: id === 'A' ? 'media' : 'posts'
}))
const preview = {
  token: 'reviewed',
  eligible: 3,
  excluded: 2,
  duplicates: 1,
  unavailable: 0,
  knownBytes: 1_250_000,
  unknownSizes: 2,
  destinations: [
    { path: '/archive', free: 3_000_000 },
    { path: '/external', free: null }
  ]
}
const scenario = (props, test) =>
  Effect.scoped(
    Effect.fnUntraced(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.resetAllMocks()
        })
      )
      let rows = []
      calls.health.mockResolvedValue({ sources: props.partyId ? sources.slice(0, 1) : sources })
      calls.preview.mockResolvedValue(preview)
      calls.list.mockImplementation(async () => rows)
      calls.start.mockImplementation(async () => {
        rows = [
          {
            id: 'batch',
            createdAt: 1000,
            phase: 'running',
            scope: calls.preview.mock.lastCall[0],
            total: 3,
            active: 1,
            pending: 1,
            completed: 0,
            failed: 1,
            skipped: 0
          }
        ]
        return rows[0]
      })
      calls.control.mockImplementation(async ({ action }) => {
        rows = [
          {
            ...rows[0],
            phase: { pause: 'paused', resume: 'running', cancel: 'cancelled', retry: 'running' }[
              action
            ],
            reason: action === 'pause' ? 'space' : null
          }
        ]
        return rows[0]
      })
      root.render(createElement(PartyDownloads, props))
      yield* fromPromise(async () => {
        await click('open')
        await vi.waitFor(() => expect(get('preview')).toBeTruthy())
        await test()
      })
    })()
  )

it.live('reviews intersecting library filters and invalidates a preview on edits', () =>
  scenario({}, async () => {
    expect(calls.list).toHaveBeenCalledWith({})
    expect(all('listings')).toHaveLength(2)
    await click('partyIds')
    await click('partyIds', 1)
    await click('accountIds')
    await click('accountIds', 1)
    await click('listings', 1)
    select('policy', 'partial')
    select('media', 'image')
    await click('preview')
    await vi.waitFor(() => expect(get('review')?.textContent).toContain('/archive'))
    await vi.waitFor(() => expect(document.activeElement).toBe(get('review')))
    expect(get('review').textContent).toContain('partyDownloads.unchecked')
    expect(calls.preview).toHaveBeenCalledWith({
      partyIds: ['A', 'B'],
      accountIds: ['A1', 'B1'],
      listings: ['posts'],
      policy: 'partial',
      media: 'image'
    })
    expect(calls.start).not.toHaveBeenCalled()
    select('media', 'video')
    await vi.waitFor(() => expect(get('start')).toBeUndefined())
    calls.preview.mockResolvedValueOnce({ ...preview, eligible: 0 })
    await click('preview')
    await vi.waitFor(() => expect(get('review')).toBeTruthy())
    expect(get('start')).toBeUndefined()
  })
)

it.live('locks the Party, consumes the reviewed token and controls the correct batch', () =>
  scenario({ partyId: 'A', name: 'Alice' }, async () => {
    expect(get('partyIds')).toBeUndefined()
    expect(calls.list).toHaveBeenCalledWith({ partyId: 'A' })
    expect(calls.health).toHaveBeenCalledWith({ partyId: 'A', offset: 0, limit: 1 })
    await click('preview')
    await click('start')
    await vi.waitFor(() =>
      expect(document.activeElement?.textContent).toBe('partyDownloads.activity')
    )
    await click('pause')
    expect(calls.preview).toHaveBeenCalledWith({
      partyIds: ['A'],
      accountIds: [],
      listings: [],
      policy: 'new',
      media: 'all'
    })
    expect(calls.start).toHaveBeenCalledWith({ token: 'reviewed' })
    await vi.waitFor(() =>
      expect(get('batch')?.textContent).toContain('partyDownloads.reason_space')
    )
    expect(get('start')).toBeUndefined()
    expect(get('batch').querySelector('progress').value).toBe(1)
    await click('resume')
    await vi.waitFor(() => expect(get('batch').dataset.phase).toBe('running'))
    await click('retry')
    await vi.waitFor(() => expect(calls.control).toHaveBeenCalledTimes(3))
    await click('cancel')
    await vi.waitFor(() => expect(get('batch').dataset.phase).toBe('cancelled'))
    expect(get('retry')).toBeUndefined()
    await vi.waitFor(() => expect(calls.control).toHaveBeenCalledTimes(4))
    expect(calls.control.mock.calls).toEqual(
      ['pause', 'resume', 'retry', 'cancel'].map((action) => [{ id: 'batch', action }])
    )
  })
)

it.live('requires a fresh review after a stale start', () =>
  scenario({}, async () => {
    calls.start.mockRejectedValueOnce({ code: 'stalePreview' })
    await click('preview')
    await click('start')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'parties.error_stalePreview'
      )
    )
    expect(get('start')).toBeUndefined()
    expect(get('preview').disabled).toBe(false)
  })
)
