// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyHealth } from '../../src/renderer/src/pages/parties/PartyHealth.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({
  health: vi.fn(),
  scan: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn()
}))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Health': calls.health,
    'Parties.ScanHealth': calls.scan,
    'Parties.PreviewRecovery': calls.preview,
    'Parties.ApplyRecovery': calls.apply
  })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))

const scope = { partyId: 'P', accountId: 'A', listing: 'posts' }
const profile = { ...scope, site: 'instagram', party: 'Taylor', account: 'taylor' }
const counts = {
  present: 20,
  missing: 1,
  partial: 5,
  never: 0,
  unavailable: 1,
  unknown: 3,
  changed: 0
}
const row = {
  ...profile,
  mappedId: 'M',
  post: 'Gallery',
  state: 'partial',
  expected: 3,
  saved: 2,
  missing: 1,
  members: [{ itemId: 'I', name: 'third.jpg' }]
}
const get = (id) => document.querySelector(`[data-testid="health-${id}"]`)
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === text)
const click = async (id) => {
  await vi.waitFor(() => expect(get(id)?.disabled).toBe(false))
  get(id).click()
}

const scenario = (props, test) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          vi.clearAllMocks()
        })
      )
      let scan = { phase: 'idle', checked: 0, total: 3, updatedAt: 0, scope: {} }
      calls.health.mockImplementation(async (input) => ({
        scan,
        counts,
        sources: [{ ...profile, counts }],
        rows: [row],
        total: input.state ? 5 : 30
      }))
      calls.scan.mockImplementation(async ({ action, ...selection }) => {
        scan = { ...scan, scope: selection, phase: action === 'pause' ? 'paused' : 'running' }
        return scan
      })
      calls.preview.mockResolvedValue({
        token: 'reviewed',
        eligible: 2,
        queued: 3,
        unavailable: 4,
        failed: 1
      })
      calls.apply.mockResolvedValue({ admitted: 1, skipped: 1, failed: 0 })
      root.render(createElement(PartyHealth, { revision: 1, ...props }))
      yield* fromPromise(async () => {
        await click('open')
        await vi.waitFor(() => expect(get('post')).toBeTruthy())
        await test()
      })
    })
  )

it.live('narrows global health to a source, post and missing file before explicit recovery', () =>
  scenario({}, async () => {
    expect(calls.health).toHaveBeenCalledWith({ limit: 25, offset: 0 })
    expect(get('filter-partial').textContent).toContain('5')
    get('sources').click()
    await click('source')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({ ...scope, limit: 25, offset: 0 })
    )
    await click('post')
    await vi.waitFor(() => expect(get('post')).toBeNull())
    await vi.waitFor(() => expect(get('member')).toBeTruthy())
    get('member').closest('details').querySelector('summary').click()
    await click('member')
    await vi.waitFor(() => expect(document.querySelector('h3').textContent).toContain('third.jpg'))
    await click('preview')
    await vi.waitFor(() => expect(get('apply')).toBeTruthy())
    expect(calls.preview).toHaveBeenCalledWith({ ...scope, mappedId: 'M', itemId: 'I' })
    expect([...document.querySelectorAll('dd')].map((el) => el.textContent)).toEqual([
      '2',
      '1',
      '3',
      '4'
    ])
    expect(document.body.textContent).toContain('partyHealth.warning')
    expect(calls.apply).not.toHaveBeenCalled()
    button('parties.cancel').click()
    await vi.waitFor(() => expect(get('apply')).toBeNull())
    expect(calls.apply).not.toHaveBeenCalled()
    await click('preview')
    await click('apply')
    await vi.waitFor(() => expect(get('result')).toBeTruthy())
    expect(calls.apply).toHaveBeenCalledExactlyOnceWith({ token: 'reviewed' })
  })
)

it.live('shows the saved count without implying a complete total when coverage is unknown', () =>
  scenario({}, async () => {
    const current = get('post').closest('.party-health-row')
    expect(current.textContent).toContain('partyHealth.saved')
    expect(current.textContent).toContain('partyHealth.missingCount')
    calls.health.mockResolvedValueOnce({
      scan: { phase: 'idle', checked: 0, total: 0, updatedAt: 0, scope: {} },
      counts,
      sources: [{ ...profile, counts }],
      rows: [{ ...row, state: 'unknown', expected: null, missing: 0, members: [] }],
      total: 1
    })
    await click('filter-unknown')
    await vi.waitFor(() =>
      expect(get('post').closest('.party-health-row').textContent).toContain('parties.savedFiles')
    )
    expect(get('post').closest('.party-health-row').textContent).not.toContain(
      'partyHealth.missingCount'
    )
  })
)

it.live('keeps pagination, state filtering and scan controls scoped to the Party', () =>
  scenario({ partyId: 'P', name: 'Taylor' }, async () => {
    expect(get('party')).toBeNull()
    button('partyHealth.next').click()
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({ partyId: 'P', offset: 25, limit: 25 })
    )
    await click('filter-partial')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({
        partyId: 'P',
        offset: 0,
        limit: 25,
        state: 'partial'
      })
    )
    await click('start')
    await click('pause')
    await click('resume')
    await vi.waitFor(() => expect(get('pause')).toBeTruthy())
    expect(calls.scan.mock.calls).toEqual(
      ['start', 'pause', 'resume'].map((action) => [{ partyId: 'P', action }])
    )
    calls.preview.mockResolvedValueOnce({
      token: 'empty',
      eligible: 0,
      queued: 1,
      unavailable: 2,
      failed: 0
    })
    await click('preview')
    await vi.waitFor(() => expect(get('apply')?.disabled).toBe(true))
    expect(calls.preview).toHaveBeenCalledWith({ partyId: 'P' })
    expect(calls.apply).not.toHaveBeenCalled()
  })
)

it.live('discards stale approvals and returns from an account to global health', () =>
  scenario({}, async () => {
    get('sources').click()
    await click('party')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({ partyId: 'P', limit: 25, offset: 0 })
    )
    await vi.waitFor(() => expect(get('sources')).toBeTruthy())
    get('sources').click()
    await click('account')
    await vi.waitFor(() =>
      expect(calls.health).toHaveBeenLastCalledWith({
        partyId: 'P',
        accountId: 'A',
        limit: 25,
        offset: 0
      })
    )
    calls.apply.mockRejectedValueOnce({ code: 'stalePreview' })
    await click('preview')
    await click('apply')
    expect(calls.preview).toHaveBeenCalledWith({ partyId: 'P', accountId: 'A' })
    await vi.waitFor(() => {
      expect(get('apply')).toBeNull()
      expect(document.querySelector('[role="alert"]').textContent).toContain(
        'parties.error_stalePreview'
      )
    })
    expect(get('result')).toBeNull()
    await click('reset')
    await vi.waitFor(() => expect(calls.health).toHaveBeenLastCalledWith({ limit: 25, offset: 0 }))
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })
)
