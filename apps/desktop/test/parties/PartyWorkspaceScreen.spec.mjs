// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import de from '../../../../packages/i18n/src/locales/de.json' with { type: 'json' }
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { ForgetPartyItem } from '../../src/renderer/src/pages/parties/PartyMaintenance.js'
import { partyListing, partySite } from '../../src/renderer/src/pages/parties/PartyUI.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({ client: {}, navigate: vi.fn() }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => fixture.client
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }) => createElement('a', { className, href: '/parties' }, children),
  useLocation: () => 'entry',
  useNavigate: () => fixture.navigate,
  useParams: () => ({ partyId: fixture.partyId }),
  useSearch: () => ({ link: fixture.link })
}))
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../../src/renderer/src/components/download/ProfileMapBatchStatus.js', () => ({
  ProfileMapBatchStatus: () => null
}))
vi.mock('../../src/renderer/src/pages/parties/PartyMapAccounts.js', () => ({
  PartyMapAccounts: () => null
}))
vi.mock('../../src/renderer/src/lib/map-auto-download.js', () => ({
  useMapAutoDownload: () => false
}))
vi.mock('../../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: () => null
}))
vi.mock('../../src/renderer/src/components/transcript/TranscriptVideoJsPlayer.js', () => ({
  TranscriptVideoJsPlayer: () => null
}))
vi.mock('../../src/renderer/src/store/downloads.js', () => ({ downloadRecordsAtom: null }))
vi.mock('../../src/renderer/src/store/transcripts.js', () => ({ transcriptMapAtom: null }))

const p = en.parties
const guest = { id: 'guest', name: 'Rei', kind: 'person', cover: null }
const source = { site: 'instagram', account: 'publisher', listing: 'posts' }
const photos = ['lake', 'trail', 'ridge'].map((id, index) => ({
  id,
  kind: 'image',
  version: 7 + index,
  verified: true,
  path: `/fixture/${id}.jpg`,
  copies: 1,
  sources: [source],
  sourceCount: 1,
  verdict: 'unjudged',
  reference: false
}))
const page = (rows, revision = 1) => ({
  rows,
  total: rows.length,
  next: null,
  partial: false,
  revision
})
const find = (selector) => document.querySelector(selector)
const button = (text, scope = document) =>
  [...scope.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const input = (field, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

// Each case has its own party. The renderer deliberately remembers filters across mounts.
const workspace = (id, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
          fixture.navigate.mockReset()
        })
      )
      const owner = {
        id,
        name: 'Northline',
        kind: 'collective',
        accounts: 1,
        items: 3,
        cover: null,
        unavailable: 0,
        excluded: 0,
        uncertain: 2
      }
      const client = {
        'Parties.Status': async () => ({ revision: 1, pending: 0 }),
        'Parties.Get': async () => owner,
        'Parties.Find': async () => page([guest]),
        'Parties.Profiles': async () => page([{ accountId: 'one', owner, ...source }]),
        'Parties.Library': vi.fn(async (query) => page(query.confirmed ? [] : photos)),
        'Parties.Appearances': async (query) =>
          page(!query.verdict || query.verdict === 'unjudged' ? photos : [], 2),
        'Parties.Mapped': vi.fn(async () => page([])),
        'Parties.OpenMedia': async ({ itemId }) => photos.find((row) => row.id === itemId),
        'Parties.Details': async ({ section }) =>
          page(section === 'parties' ? [{ party: guest, verdict: 'absent', version: 4 }] : [], 2),
        'Parties.MoveMedia': vi.fn(async () => ({ cancelled: true })),
        'Parties.Judge': vi.fn(async () => ({ revision: 2 }))
      }
      fixture.partyId = id
      fixture.link = undefined
      fixture.client = client
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        const render = (element = createElement(Parties)) =>
          root.render(createElement(I18nextProvider, { i18n }, element))
        await check({ client, render })
      })
    })
  )

it.live('uses account and category labels without rewriting custom source titles', () =>
  fromPromise(async () => {
    const locale = createInstance()
    await locale.init({ lng: 'de', resources: { de: { translation: de } } })
    const t = locale.getFixedT('de')
    expect(partySite('instagram')).toBe('Instagram')
    expect(partySite('x')).toBe('X')
    expect(partySite('Local archive')).toBe('Local archive')
    expect(partyListing(t, 'posts')).toBe('Beiträge')
    expect(partyListing(t, 'with_replies')).toBe(de.socialMedia.categories.with_replies)
    expect(partyListing(t, 'purchased')).toBe(de.onlyFans.routes.purchased)
    expect(partyListing(t, 'Spring 2026 · highlights')).toBe('Spring 2026 · highlights')
    expect(partyListing(t, 'unlisted')).toBe('unlisted')
  })
)

it.live(
  'keeps a pending profile address visible through creation, including a zero result count',
  () =>
    workspace(undefined, async ({ client, render }) => {
      fixture.link = 'https://www.instagram.com/publisher/'
      client['Parties.Find'] = async () => page([])
      client['Parties.Create'] = vi.fn(async () => guest)
      render()
      await wait(() => expect(find('h1 .party-count')?.textContent.trim()).toBe('0'))
      button(p.create).click()
      await wait(() => expect(find('[role="dialog"]')?.textContent).toContain(fixture.link))
      const submit = find('form button[type="submit"]')
      expect(submit.disabled).toBe(true)
      input(find('form input'), ' Rei ')
      await wait(() => expect(submit.disabled).toBe(false))
      submit.click()
      await wait(() =>
        expect(fixture.navigate).toHaveBeenCalledWith({
          to: '/parties/$partyId',
          params: { partyId: guest.id },
          search: { link: fixture.link }
        })
      )
      expect(client['Parties.Create']).toHaveBeenCalledWith({
        name: 'Rei',
        kind: 'person',
        requestId: expect.any(String)
      })
    })
)

it.live(
  'shows one library error with a working retry, then one notice for incomplete results',
  () =>
    workspace(undefined, async ({ client, render }) => {
      client['Parties.Status'] = vi.fn(async () => {
        throw new Error('unavailable')
      })
      client['Parties.Find'] = vi
        .fn()
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValue({ ...page([guest]), partial: true })
      render()
      await wait(() => {
        expect(client['Parties.Status']).toHaveBeenCalled()
        expect(button(p.retry)).toBeTruthy()
      })
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1)
      expect(find('[role="alert"]').textContent).toContain(p.error_unavailable)
      const refreshed = { revision: 1, pending: 0, partial: true }
      client['Parties.Status'].mockResolvedValue(refreshed)
      client['Parties.Refresh'] = vi.fn(async () => refreshed)
      button(p.retry).click()
      await wait(() => expect(find('.party-entry strong')?.textContent).toBe(guest.name))
      button(p.refresh).click()
      await wait(() => expect(find('[role="alert"]')).toBeNull())
      expect(document.body.textContent.split(p.partial).length - 1).toBe(1)
    })
)

it.live(
  'separates preview from versioned file selection and retains the selection on cancellation',
  () =>
    workspace('selection', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-file-select')).toBeTruthy())
      const checkbox = find('.party-file-select')
      expect(checkbox.getAttribute('aria-label')).toContain('lake.jpg')
      checkbox.click()
      await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      expect(find('.party-viewer')).toBeNull()
      find('.party-move-bar button:last-child').click()
      await wait(() =>
        expect(client['Parties.MoveMedia']).toHaveBeenCalledWith({
          partyId: 'selection',
          scope: { items: [{ id: 'lake', version: 7 }] }
        })
      )
      await wait(() => expect(button(p.clearSelection).disabled).toBe(false))
      expect(checkbox.checked).toBe(true)
      button(p.clearSelection).click()
      await wait(() => expect(find('.party-move-bar')).toBeNull())
      expect(document.activeElement).toBe(checkbox)
      expect(checkbox.checked).toBe(false)
      find('.party-tile').click()
      await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
      button(p.next).click()
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
      expect(document.activeElement).toBe(button(p.next))
      button(p.next).click()
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('ridge.jpg'))
      expect(button(p.next).disabled).toBe(true)
      expect(document.activeElement).toBe(button(p.closeViewer))
      button(p.previous).click()
      await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
      expect(document.activeElement).toBe(button(p.previous))
      button(p.closeViewer).click()
      await wait(() => expect(document.activeElement).toBe(find('.party-tile')))
      expect(checkbox.checked).toBe(false)
    })
)

it.live('scrolls a checkbox clear of newly shown move actions only if they cover it', () =>
  workspace('selection-overlap', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    const checkbox = find('.party-file-select')
    const scroll = vi.spyOn(checkbox, 'scrollIntoView')
    const bounds = vi.spyOn(checkbox, 'getBoundingClientRect')
    bounds.mockReturnValue(new DOMRect(0, -60, 44, 44))
    checkbox.click()
    await wait(() => expect(find('.party-move-bar')).toBeTruthy())
    expect(scroll).not.toHaveBeenCalled()
    checkbox.click()
    await wait(() => expect(find('.party-move-bar')).toBeNull())
    bounds.mockReturnValue(new DOMRect(0, -10, 44, 44))
    checkbox.click()
    await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' }))
    expect(checkbox.checked).toBe(true)
  })
)

it.live(
  'names the whole account even with filters closed and blocks the action if its link disappears',
  () =>
    workspace('folder', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-filters option[value="one"]')).toBeTruthy())
      const filter = find('.party-filters select')
      filter.value = 'one'
      filter.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
      expect(find('.party-filter-toggle').getAttribute('aria-expanded')).toBe('false')
      const description = document.getElementById(
        button(p.moveAccount).getAttribute('aria-describedby')
      )
      expect(description.textContent).toContain('Instagram · publisher')
      expect(description.textContent).toContain(p.moveAccountHint)
      client['Parties.Profiles'] = async () => page([])
      button(p.moveAccount).click()
      await wait(() =>
        expect(client['Parties.MoveMedia']).toHaveBeenCalledExactlyOnceWith({
          partyId: 'folder',
          scope: { accountId: 'one' }
        })
      )
      await wait(() => expect(description.textContent).toContain(p.accountUnavailable))
      expect(button(p.moveAccount).disabled).toBe(true)
    })
)

it.live(
  'resets filters, zero results and selected versions, then retains focus through a post scope change',
  () =>
    workspace('filter', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-file-select')).toBeTruthy())
      find('.party-file-select').click()
      await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      find('.party-filter-toggle').click()
      find('.party-library-checks input').click()
      await wait(() =>
        expect(find('.party-empty')?.textContent).toContain(en.partySocial.noMediaMatches)
      )
      expect(find('.party-gallery-heading .party-count').textContent.trim()).toBe('0')
      expect(find('.party-move-bar')).toBeNull()
      expect(find('.party-filter-toggle').textContent).toContain('1')
      button(p.clearFilters).click()
      await wait(() => expect(find('.party-file-select')?.checked).toBe(false))
      expect(document.activeElement).toBe(find('.party-library-search input'))
      expect(client['Parties.Library']).toHaveBeenLastCalledWith({ partyId: 'filter', limit: 48 })
      button(p.mapped).click()
      await wait(() => expect(find('.party-post-filters .party-check')).toBeTruthy())
      expect(find('.party-post-filters .party-check').textContent).toContain(
        'Hide fully saved posts'
      )
      find('.party-post-filters input').click()
      await wait(() =>
        expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
          partyId: 'filter',
          missing: true,
          limit: 48
        })
      )
      const account = find('.party-post-filters select')
      account.focus()
      account.value = 'one'
      account.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() =>
        expect(client['Parties.Mapped']).toHaveBeenLastCalledWith({
          partyId: 'filter',
          accountId: 'one',
          limit: 48
        })
      )
      await wait(() => expect(document.activeElement).toBe(find('.party-post-filters select')))
      expect(find('.party-post-filters input').checked).toBe(false)
    })
)

it.live(
  'labels answers with the selected subject and submits that guest’s own previous answer',
  () =>
    workspace('owner', async ({ client, render }) => {
      render()
      await wait(() => expect(find('.party-tile')).toBeTruthy())
      find('.party-tile').click()
      await wait(() => expect(button(p.reviewAppearances)).toBeTruthy())
      button(p.reviewAppearances).click()
      await wait(() =>
        expect(document.activeElement?.textContent).toBe('Is Northline in this image?')
      )
      button(p.changeTarget).click()
      await wait(() => expect(document.activeElement).toBe(find('.party-target-picker input')))
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
      await wait(() => expect(document.activeElement).toBe(button(p.changeTarget)))
      button(p.changeTarget).click()
      await wait(() => expect(find('.party-target-results button')).toBeTruthy())
      find('.party-target-results button').click()
      const group = find('.party-appearance fieldset')
      await wait(() =>
        expect(button(p.verdict_absent, group).getAttribute('aria-pressed')).toBe('true')
      )
      expect(document.getElementById(group.getAttribute('aria-labelledby')).textContent).toBe(
        'Is Rei in this image?'
      )
      expect(find('.party-heading h1').textContent).toBe('Northline')
      expect(find('.party-origin').textContent).toContain('publisher')
      expect(client['Parties.Judge']).not.toHaveBeenCalled()
      button(p.verdict_appears, group).click()
      await wait(() =>
        expect(client['Parties.Judge']).toHaveBeenCalledWith({
          partyId: 'owner',
          itemId: 'lake',
          version: 7,
          targetId: 'guest',
          verdict: 'appears',
          expected: 'absent',
          expectedVersion: 4
        })
      )
      await wait(() =>
        expect(find('.party-inspector [role="status"]')?.textContent).toContain('Rei')
      )
    })
)

it.live(
  'withdraws the forget decision when the preview expires and uses only the rechecked token',
  () =>
    workspace('forget', async ({ client, render }) => {
      const preview = (revision) => ({
        ...page([], revision),
        partial: true,
        token: `token-${revision}`,
        copies: 1,
        sources: 1,
        parties: 2,
        judgments: 0,
        references: 0
      })
      client['Parties.PreviewForget'] = vi
        .fn()
        .mockResolvedValueOnce(preview(1))
        .mockResolvedValueOnce(preview(2))
      client['Parties.Forget'] = vi.fn(async () => ({ revision: 3 }))
      const onForgot = vi.fn()
      const show = (revision) =>
        render(
          createElement(ForgetPartyItem, {
            partyId: 'forget',
            item: photos[0],
            revision,
            close: vi.fn(),
            onForgot
          })
        )
      show(1)
      await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
      expect(find('.party-impact').textContent).toContain(p.forgetStays)
      expect(document.body.textContent.split(p.partial).length - 1).toBe(1)
      expect(
        [...document.querySelectorAll('.party-metrics dd')].map((node) => node.textContent)
      ).toEqual(['1', '1', '2', '0', '0'])
      show(2)
      await wait(() => expect(button(p.confirmForget)?.disabled).toBe(true))
      expect(find('.party-impact')).toBeNull()
      expect(client['Parties.Forget']).not.toHaveBeenCalled()
      button(p.retry).click()
      await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
      button(p.confirmForget).click()
      await wait(() => expect(onForgot).toHaveBeenCalledWith(3))
      expect(client['Parties.Forget']).toHaveBeenCalledExactlyOnceWith({ token: 'token-2' })
    })
)
