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
import {
  mapAllPartyAccounts,
  profileMapQueue
} from '../../src/renderer/src/lib/map-queue-client.js'
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { ForgetPartyItem } from '../../src/renderer/src/pages/parties/PartyMaintenance.js'
import { PartyMapAccounts } from '../../src/renderer/src/pages/parties/PartyMapAccounts.js'
import {
  PartyGallery,
  partyListing,
  partySite
} from '../../src/renderer/src/pages/parties/PartyUI.js'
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
// Pasting has its own spec. It needs the desktop bridge, which this screen does not.
vi.mock('../../src/renderer/src/pages/parties/usePartyPaste.js', () => ({ usePartyPaste: vi.fn() }))
vi.mock('../../src/renderer/src/lib/map-queue-client.js', () => ({
  profileMapBusy: (state) => state?.phase === 'mapping' || state?.phase === 'paused',
  profileMapScope: ({ partyId, url }) => (partyId === null ? url : `party:${partyId}`),
  profileMapQueue: { pause: vi.fn(), resume: vi.fn(), retry: vi.fn(), cancel: vi.fn() },
  mapAllPartyAccounts: vi.fn(),
  useMapAutoDownload: () => false,
  useProfileMapQueue: () => fixture.mapping ?? null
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
const folders = { general: '/fixture/general', directory: null, accounts: [] }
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
          fixture.mapping = undefined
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
      const url = 'https://www.instagram.com/publisher/'
      const client = {
        'Parties.Status': async () => ({ revision: 1, pending: 0 }),
        'Parties.Get': async () => owner,
        'Parties.Find': async () => page([guest]),
        'Parties.Profiles': async () =>
          page([{ accountId: 'one', owner, ...source, url, standing: 'live' }]),
        'Parties.Library': vi.fn(async (query) => page(query.confirmed ? [] : photos)),
        'Parties.Appearances': async (query) =>
          page(!query.verdict || query.verdict === 'unjudged' ? photos : [], 2),
        'Parties.Mapped': vi.fn(async () => page([])),
        'Parties.OpenMedia': async ({ itemId }) => photos.find((row) => row.id === itemId),
        'Parties.Details': async ({ section }) =>
          page(section === 'parties' ? [{ party: guest, verdict: 'absent', version: 4 }] : [], 2),
        'Parties.Folders': vi.fn(async ({ partyId }) => ({ partyId, ...folders })),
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

const accountCheck = {
  runId: 'run-1',
  partyId: 'owner',
  url: null,
  phase: 'mapping',
  processed: 0,
  total: 3,
  current: null,
  problem: null,
  errorCount: 0,
  errors: [],
  stopping: false
}

const removableFiles = (client, rows = photos) => {
  let visible = rows
  let revision = 1
  const remove = (id) => {
    visible = visible.filter((row) => row.id !== id)
    revision += 1
    return { revision }
  }
  client['Parties.Status'] = async () => ({ revision, pending: 0 })
  client['Parties.Profiles'] = async () => page([], revision)
  client['Parties.Library'].mockImplementation(async () => page(visible, revision))
  client['Parties.OpenMedia'] = async ({ itemId }) => rows.find((row) => row.id === itemId)
  client['Parties.Details'] = async () => page([], revision)
  client['Parties.SetExcluded'] = vi.fn(async ({ itemId }) => remove(itemId))
  client['Parties.PreviewForget'] = vi.fn(async ({ itemId }) => ({
    ...page([], revision),
    token: `preview-${itemId}`,
    copies: 1,
    sources: 1,
    parties: 1,
    judgments: 0,
    references: 0
  }))
  client['Parties.Forget'] = vi.fn(async ({ token }) => remove(token.slice('preview-'.length)))
  return remove
}

it.live('keeps focus on account checks when an action becomes unavailable', () =>
  workspace('owner', async ({ render }) => {
    const update = (state) => {
      fixture.mapping = state
      render(createElement(PartyMapAccounts, { partyId: 'owner', disabled: false }))
    }
    const copy = en.profileMapBatch
    const onProgress = () => {
      const status = find('p[role="status"]')
      expect(status).toBeTruthy()
      const group = status.closest('fieldset')
      expect(document.activeElement === group).toBe(true)
      expect(group.getAttribute('tabindex')).toBe('-1')
      expect(status.id).not.toBe('')
      expect(group.getAttribute('aria-labelledby')).toBe(status.id)
    }
    update(undefined)
    await wait(() => expect(button(copy.mapLinked)).toBeTruthy())
    const start = button(copy.mapLinked)
    start.focus()
    update(accountCheck)
    await wait(onProgress)
    button(copy.pause).focus()
    update({ ...accountCheck, stopping: true })
    await wait(() => expect(button(copy.pause).disabled).toBe(true))
    onProgress()
    update({ ...accountCheck, phase: 'paused' })
    await wait(() => expect(button(copy.discard)).toBeTruthy())
    onProgress()
    button(copy.discard).focus()
    update(undefined)
    await wait(() => expect(document.activeElement === start).toBe(true))
  })
)

it.live('returns to directory search only when the focused account check disappears', () =>
  workspace(undefined, async ({ render }) => {
    const copy = en.profileMapBatch
    fixture.mapping = accountCheck
    render()
    await wait(() => expect(button(copy.pause)).toBeTruthy())
    const search = find('.party-directory-toolbar input')
    const create = button(p.create)
    expect(button(copy.pause).hasAttribute('aria-describedby')).toBe(false)
    expect(document.body.textContent).not.toContain(copy.otherParty)
    button(copy.pause).focus()
    fixture.mapping = { ...accountCheck, phase: 'finished', processed: 3 }
    render()
    await wait(() => expect(document.activeElement === search).toBe(true))
    fixture.mapping = accountCheck
    render()
    await wait(() => expect(button(copy.pause)).toBeTruthy())
    button(copy.pause).focus()
    create.focus()
    fixture.mapping = undefined
    render()
    await wait(() => expect(button(copy.pause)).toBeUndefined())
    expect(document.activeElement === create).toBe(true)
  })
)

it.live('identifies a different account check before resuming, retrying or discarding it', () =>
  workspace('checks', async ({ render }) => {
    const copy = en.profileMapBatch
    const profile = 'https://example.test/separate-account'
    const show = async (state, action) => {
      fixture.mapping = { ...accountCheck, ...state }
      render(createElement(PartyMapAccounts, { partyId: 'checks', disabled: false }))
      await wait(() => expect(button(copy[action])).toBeTruthy())
      return button(copy[action]).closest('fieldset')
    }
    const describe = (panel, text) => {
      const id = panel.getAttribute('aria-describedby')
      expect(document.getElementById(id)?.textContent).toBe(text)
      expect(panel.textContent).not.toContain(profile)
      expect(panel.textContent).not.toContain(`party:${accountCheck.partyId}`)
      for (const action of panel.querySelectorAll('button')) {
        expect(action.getAttribute('aria-describedby')).toBe(id)
      }
    }
    const paused = await show({ phase: 'paused' }, 'resume')
    describe(paused, copy.otherParty)
    button(copy.resume).click()
    expect(profileMapQueue.resume).toHaveBeenCalledExactlyOnceWith('run-1')
    button(copy.discard).click()
    expect(profileMapQueue.cancel).toHaveBeenCalledExactlyOnceWith('run-1')
    const label = { account: 'Publisher', site: 'x', category: null, labelKey: null }
    const errors = [{ id: 1, label, code: 'failed', state: null, message: 'Offline' }]
    const failed = await show({ phase: 'finished', errorCount: 1, errors }, 'retry')
    expect(failed.textContent).toContain('Publisher · X · Offline')
    describe(failed, copy.otherParty)
    button(copy.retry).click()
    expect(profileMapQueue.retry).toHaveBeenCalledExactlyOnceWith('run-1')
    const separate = await show(
      { partyId: null, url: profile, current: { ...label, account: profile } },
      'pause'
    )
    describe(separate, copy.otherProfile)
    button(copy.pause).click()
    expect(profileMapQueue.pause).toHaveBeenCalledExactlyOnceWith('run-1')
    const own = await show({ phase: 'paused', partyId: 'checks' }, 'resume')
    expect(own.hasAttribute('aria-describedby')).toBe(false)
    expect(own.querySelector('button[aria-describedby]')).toBeNull()
    expect(mapAllPartyAccounts).not.toHaveBeenCalled()
  })
)

for (const reason of ['empty', 'unavailable', 'background']) {
  it.live(`keeps a keyboard destination after discarding a check with ${reason} accounts`, () =>
    workspace(`disabled-${reason}`, async ({ client, render }) => {
      const copy = en.profileMapBatch
      fixture.mapping = { ...accountCheck, phase: 'paused' }
      client['Parties.Profiles'] = async ({ limit }) => {
        if (limit === 25 && reason === 'unavailable') {
          throw new Error('Unavailable')
        }
        return page([])
      }
      render()
      await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
      find('.party-accounts-trigger').click()
      const expected = reason === 'unavailable' ? 'readFailed' : 'noLinked'
      await wait(() =>
        expect(find('[role="dialog"]')?.textContent).toContain(en.partyAccounts[expected])
      )
      expect(button(copy.mapLinked).disabled).toBe(true)
      const title = find('[data-slot="dialog-title"]')
      const linked = button(en.partyAccounts.linked)
      button(copy.discard).focus()
      if (reason === 'background') {
        linked.focus()
      } else {
        button(copy.discard).click()
      }
      fixture.mapping = undefined
      render()
      await wait(() => expect(button(copy.discard)).toBeUndefined())
      expect(document.activeElement === (reason === 'background' ? linked : title)).toBe(true)
    })
  )
}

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

it.live('keeps the focused tool or filter available when its group becomes collapsible', () =>
  workspace('responsive', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-filters select')).toBeTruthy())
    for (const [toggle, control] of [
      ['.party-tools-toggle', '.party-tools button'],
      ['.party-filter-toggle', '.party-filters select']
    ]) {
      const trigger = find(toggle)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      find(control).focus()
      await wait(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'))
      expect(document.activeElement).toBe(find(control))
      trigger.focus()
      trigger.click()
      await wait(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'))
    }
  })
)

it.live('keeps the account and the source total for repeated and distinct origins', () =>
  workspace('sources', async ({ client, render }) => {
    client['Parties.Library'].mockResolvedValue(
      page([
        { ...photos[0], sourceCount: 2 },
        {
          ...photos[1],
          sources: [source, { ...source, account: 'another' }],
          sourceCount: 3
        }
      ])
    )
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile-origin')).toHaveLength(2))
    const [same, distinct] = document.querySelectorAll('.party-tile-origin')
    expect(same.textContent).toContain('Instagram · publisher')
    expect(same.textContent).toContain('2 sources')
    expect(distinct.textContent).toContain('Instagram · publisher')
    expect(distinct.textContent).toContain('3 sources')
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
      await wait(() =>
        expect(document.activeElement).toBe(find('.party-move-bar button:last-child'))
      )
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

for (const action of ['hide', 'forget']) {
  it.live(
    `removes only a successful ${action} from the checked files and keeps other versions`,
    () =>
      workspace(`checked-${action}`, async ({ client, render }) => {
        removableFiles(client)
        render()
        await wait(() => expect(find('.party-file-select')).toBeTruthy())
        const boxes = document.querySelectorAll('.party-file-select')
        boxes[0].click()
        boxes[1].click()
        const count = (value) => p.moveSelected.replace('{{count}}', String(value))
        await wait(() => expect(button(count(2))).toBeTruthy())
        find('.party-tile').click()
        const remove = action === 'hide' ? p.exclude : p.forget
        await wait(() => expect(button(remove)?.disabled).toBe(false))
        if (action === 'forget') {
          button(remove).click()
          await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
          button(p.cancel, find('[role="dialog"]')).click()
          await wait(() => expect(find('[role="dialog"]')).toBeNull())
          expect(client['Parties.Forget']).not.toHaveBeenCalled()
        } else {
          client['Parties.SetExcluded'].mockRejectedValueOnce({ code: 'unavailable' })
          button(remove).click()
          await wait(() => expect(find('.party-inspector [role="alert"]')).toBeTruthy())
        }
        expect(button(count(2))).toBeTruthy()
        expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(2)
        button(remove).click()
        if (action === 'forget') {
          await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
          button(p.confirmForget).click()
        }
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
        expect(find('.party-viewer')).toBeNull()
        expect(document.activeElement).toBe(find('.party-removal-feedback'))
        expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(1)
        button(count(1)).click()
        await wait(() =>
          expect(client['Parties.MoveMedia']).toHaveBeenCalledExactlyOnceWith({
            partyId: `checked-${action}`,
            scope: { items: [{ id: 'trail', version: 8 }] }
          })
        )
        await wait(() => expect(button(count(1))?.disabled).toBe(false))
        find('.party-tile').click()
        await wait(() => expect(button(remove)?.disabled).toBe(false))
        button(remove).click()
        if (action === 'forget') {
          await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
          button(p.confirmForget).click()
        }
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
        expect(find('.party-move-bar')).toBeNull()
      })
  )
}

it.live('explains what unlinking a file does and how to link it again', () =>
  workspace('unlink', async ({ client, render }) => {
    const rows = photos.map((row) => ({ ...row, linked: row.id === 'lake' }))
    const remove = removableFiles(client, rows)
    client['Parties.UnlinkMedia'] = vi.fn(async ({ itemId }) => remove(itemId))
    render()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
    find('.party-tile').click()
    const unlink = () => button(en.partyMedia.unlink)
    await wait(() => expect(unlink()?.disabled).toBe(false))
    expect(document.getElementById(unlink().getAttribute('aria-describedby')).textContent).toBe(
      en.partyMedia.unlinkHelp
    )
    client['Parties.UnlinkMedia'].mockRejectedValueOnce({ code: 'conflict' })
    unlink().click()
    await wait(() => expect(find('.party-inspector [role="alert"]')).toBeTruthy())
    expect(document.querySelectorAll('.party-tile')).toHaveLength(3)
    unlink().click()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
    expect(client['Parties.UnlinkMedia']).toHaveBeenLastCalledWith({
      partyId: 'unlink',
      itemId: 'lake',
      version: 7
    })
    expect(find('.party-viewer')).toBeNull()
    expect(document.activeElement).toBe(find('.party-removal-feedback'))
    expect(document.activeElement.textContent).toContain(en.partyMedia.unlinked)
  })
)

it.live('keeps the newer viewer and its focus when an earlier hide finishes', () =>
  workspace('later-hide', async ({ client, render }) => {
    const remove = removableFiles(client)
    const pending = Promise.withResolvers()
    client['Parties.SetExcluded'].mockReturnValueOnce(pending.promise)
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    find('.party-file-select').click()
    const tiles = document.querySelectorAll('.party-tile')
    tiles[0].click()
    await wait(() => expect(button(p.exclude)?.disabled).toBe(false))
    button(p.exclude).click()
    await wait(() =>
      expect(client['Parties.SetExcluded']).toHaveBeenCalledExactlyOnceWith({
        partyId: 'later-hide',
        itemId: 'lake',
        version: 7,
        excluded: true
      })
    )
    tiles[1].click()
    await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
    button(p.next).focus()
    pending.resolve(remove('lake'))
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
    expect(find('.party-move-bar')).toBeNull()
    expect(find('.party-removal-feedback')).toBeNull()
    expect(find('.party-inspector h2').textContent).toBe('trail.jpg')
    expect(document.activeElement).toBe(button(p.next))
  })
)

for (const close of [true, false]) {
  it.live(
    close
      ? 'does not reopen a closed viewer after verification resolves'
      : 'keeps a verified replacement in the same viewer until its hide completes',
    () =>
      workspace(`verify-${close}`, async ({ client, render }) => {
        const original = { ...photos[0], verified: false }
        const resolved = { ...photos[0], id: 'verified', version: 13, path: '/fixture/merged.jpg' }
        const remove = removableFiles(client, [original, photos[1]])
        const verified = Promise.withResolvers()
        const hidden = Promise.withResolvers()
        client['Parties.OpenMedia'] = async ({ itemId }) =>
          itemId === original.id ? original : resolved
        client['Parties.Verify'] = vi.fn(() => verified.promise)
        client['Parties.SetExcluded'].mockReturnValueOnce(hidden.promise)
        render()
        await wait(() => expect(find('.party-file-select')).toBeTruthy())
        find('.party-file-select').click()
        find('.party-tile').click()
        await wait(() => expect(button(p.exclude)?.disabled).toBe(false))
        button(p.exclude).click()
        await wait(() =>
          expect(client['Parties.Verify']).toHaveBeenCalledExactlyOnceWith({
            partyId: `verify-${close}`,
            itemId: 'lake',
            version: 7
          })
        )
        if (close) {
          button(p.closeViewer).click()
          await wait(() => expect(find('.party-selected')).toBeNull())
          find('.party-library-search input').focus()
        }
        verified.resolve(resolved)
        await wait(() =>
          expect(client['Parties.SetExcluded']).toHaveBeenCalledExactlyOnceWith({
            partyId: `verify-${close}`,
            itemId: resolved.id,
            version: resolved.version,
            excluded: true
          })
        )
        if (close) {
          expect(find('.party-selected')).toBeNull()
        } else {
          await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('merged.jpg'))
          expect(button(p.exclude).disabled).toBe(true)
        }
        hidden.resolve(remove(original.id))
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(1))
        expect(find('.party-selected')).toBeNull()
        expect(find('.party-move-bar')).toBeNull()
        expect(document.activeElement).toBe(
          find(close ? '.party-library-search input' : '.party-removal-feedback')
        )
      })
  )
}

it.live('restores focus as soon as a cancelled account move enables its button again', () =>
  workspace('cancel-account', async ({ client, render }) => {
    const picker = Promise.withResolvers()
    client['Parties.MoveMedia'].mockReturnValueOnce(picker.promise)
    render()
    await wait(() => expect(find('.party-filters option[value="one"]')).toBeTruthy())
    const filter = find('.party-filters select')
    filter.value = 'one'
    filter.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
    const trigger = button(p.moveAccount)
    trigger.click()
    await wait(() => expect(trigger.disabled).toBe(true))
    expect(document.activeElement).not.toBe(trigger)
    // A frame can arrive before React commits the enabled button, or be delayed.
    const frame = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1)
    try {
      picker.resolve({ cancelled: true })
      await wait(() => expect(trigger.disabled).toBe(false))
      expect(document.activeElement === trigger).toBe(true)
      expect(find('.party-move-feedback')).toBeNull()
    } finally {
      frame.mockRestore()
    }
  })
)

it.live('brings move errors and partial results into view when the action bar is far away', () =>
  workspace('move-result', async ({ client, render }) => {
    client['Parties.MoveMedia']
      .mockRejectedValueOnce({ code: 'missing' })
      .mockResolvedValueOnce({ cancelled: false, moved: 1, incomplete: 1 })
      .mockResolvedValueOnce({ cancelled: false, moved: 1 })
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    const checkboxes = document.querySelectorAll('.party-file-select')
    checkboxes[0].click()
    checkboxes[1].click()
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const move = async (role, expected) => {
      await wait(() => expect(find('.party-move-bar button:last-child')?.disabled).toBe(false))
      const control = find('.party-move-bar button:last-child')
      control.focus()
      scroll.mockClear()
      control.click()
      await wait(() => {
        const result = find(`.party-move-feedback[role="${role}"]`)
        expect(result?.textContent).toBe(expected)
        expect(document.activeElement).toBe(result)
        expect(scroll.mock.contexts).toContain(result)
        expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
      })
    }
    try {
      await move('alert', p.error_missing)
      expect(find('.party-move-bar')).toBeTruthy()
      expect(document.activeElement.closest('.party-move-bar')).toBe(find('.party-move-bar'))
      expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(2)
      const success = p.moveDone.replace('{{count}}', '1')
      await move('alert', `${success} ${p.moveIncomplete.replace('{{count}}', '1')}`)
      expect(find('.party-move-bar')).toBeNull()
      expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(0)
      checkboxes[2].click()
      await move('status', success)
      expect(find('.party-move-bar')).toBeNull()
    } finally {
      scroll.mockRestore()
    }
  })
)

for (const goBack of [false, true]) {
  it.live(
    goBack
      ? 'keeps the previous file and focus if the next page arrives after going back'
      : 'advances once when the next page becomes available',
    () =>
      workspace(`page-${goBack}`, async ({ client, render }) => {
        const pending = Promise.withResolvers()
        const last = { ...photos[0], id: 'summit', path: '/fixture/summit.jpg' }
        client['Parties.OpenMedia'] = async ({ itemId }) =>
          [...photos, last].find((row) => row.id === itemId)
        client['Parties.Library'].mockImplementation(async ({ cursor }) =>
          cursor ? pending.promise : { ...page(photos), next: 'more', total: 4 }
        )
        render()
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
        document.querySelectorAll('.party-tile')[2].click()
        const title = () => find('.party-inspector h2')?.textContent
        await wait(() => expect(title()).toBe('ridge.jpg'))
        button(p.next).click()
        await wait(() => expect(button(p.next).disabled).toBe(true))
        if (goBack) {
          button(p.previous).click()
          await wait(() => expect(title()).toBe('trail.jpg'))
        }
        pending.resolve({ ...page([last]), total: 4 })
        await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(4))
        await wait(() => expect(title()).toBe(goBack ? 'trail.jpg' : 'summit.jpg'))
        expect(document.activeElement).toBe(button(goBack ? p.previous : p.closeViewer))
      })
  )
}

for (const boundary of ['page', 'media']) {
  for (const leave of [false, true]) {
    it.live(
      `recovers from a failed ${boundary} read with focus ${leave ? 'elsewhere' : 'on Next'}`,
      () =>
        workspace(`retry-${boundary}-${leave}`, async ({ client, render }) => {
          const pending = Promise.withResolvers()
          let failing = true
          const pageEnd = boundary === 'page'
          const end = { ...photos[0], id: 'summit', path: '/fixture/summit.jpg' }
          if (pageEnd) {
            client['Parties.Library'].mockImplementation(async ({ cursor }) => {
              if (!cursor) {
                return { ...page(photos), next: 'next', total: 4 }
              }
              return failing ? pending.promise : { ...page([end]), total: 4 }
            })
          } else {
            client['Parties.OpenMedia'] = vi.fn(async ({ itemId }) =>
              itemId === 'trail' && failing
                ? pending.promise
                : photos.find((row) => row.id === itemId)
            )
          }
          render()
          await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(3))
          document.querySelectorAll('.party-tile')[pageEnd ? 2 : 0].click()
          await wait(() => expect(button(p.next)?.disabled).toBe(false))
          button(p.next).focus()
          button(p.next).click()
          if (pageEnd) {
            await wait(() => expect(button(p.next)?.disabled).toBe(true))
            expect(document.activeElement).toBe(button(p.closeViewer))
          } else {
            await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('trail.jpg'))
            expect(document.activeElement).toBe(button(p.next))
          }
          const search = find('.party-library-search input')
          if (leave) {
            search.focus()
          }
          failing = false
          pending.reject({ code: 'unavailable' })
          const error = pageEnd
            ? '.party-view-content > [role="alert"]'
            : '.party-selected > [role="alert"]'
          await wait(() => expect(find(error)?.textContent).toContain(p.error_unavailable))
          expect(document.activeElement === (leave ? search : button(p.closeViewer))).toBe(true)
          const retry = button(p.retry, find(error))
          retry.focus()
          retry.click()
          await wait(() => expect(find(error)).toBeNull())
          await wait(() => expect(button(p.next)?.disabled).toBe(false))
          expect(document.activeElement).toBe(button(p.closeViewer))
          expect(find('.party-inspector h2').textContent).toBe(pageEnd ? 'ridge.jpg' : 'trail.jpg')
        })
    )
  }
}

it.live('scrolls a checkbox clear of newly shown move actions only if they cover it', () =>
  workspace('selection-overlap', async ({ render }) => {
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    const checkbox = find('.party-file-select')
    const scroll = vi.spyOn(checkbox, 'scrollIntoView')
    const original = HTMLDivElement.prototype.getBoundingClientRect
    const bounds = vi
      .spyOn(HTMLDivElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        return this.matches('.party-move-bar')
          ? new DOMRect(16, 600, 358, 120)
          : original.call(this)
      })
    try {
      const box = vi.spyOn(checkbox, 'getBoundingClientRect')
      box.mockReturnValue(new DOMRect(16, 556, 44, 44))
      checkbox.click()
      await wait(() => expect(find('.party-move-bar')).toBeTruthy())
      expect(
        document.getElementById(
          find('.party-move-bar button:last-child').getAttribute('aria-describedby')
        )?.textContent
      ).toBe(p.moveHint)
      expect(scroll).not.toHaveBeenCalled()
      checkbox.click()
      await wait(() => expect(find('.party-move-bar')).toBeNull())
      box.mockReturnValue(new DOMRect(16, 576, 44, 44))
      checkbox.click()
      await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' }))
      expect(checkbox.checked).toBe(true)
    } finally {
      bounds.mockRestore()
    }
  })
)

it.live('keeps the preview heading and controls inside the pane and above move actions', () =>
  workspace('preview-clearance', async ({ client, render }) => {
    client['Parties.MoveMedia'].mockRejectedValueOnce({ code: 'conflict' })
    render()
    await wait(() => expect(find('.party-file-select')).toBeTruthy())
    find('.party-file-select').click()
    await wait(() => expect(find('.party-move-bar')).toBeTruthy())
    find('.party-move-bar button:last-child').click()
    await wait(() => expect(find('.party-move-feedback')?.textContent).toBe(p.error_conflict))
    const bar = vi.spyOn(find('.party-move-bar'), 'getBoundingClientRect')
    const pane = vi.spyOn(find('.party-page').parentElement, 'getBoundingClientRect')
    pane.mockReturnValue(new DOMRect(0, 0, 320, 568))
    const original = HTMLDivElement.prototype.getBoundingClientRect
    const bounds = vi
      .spyOn(HTMLDivElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function () {
        return this.matches('.party-viewer-controls')
          ? new DOMRect(16, 278, 288, button(p.fit, this) ? 96 : 44)
          : original.call(this)
      })
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    try {
      const tiles = document.querySelectorAll('.party-tile')
      bar.mockReturnValue(new DOMRect(16, 374, 288, 194))
      tiles[0].click()
      await wait(() => expect(document.activeElement).toBe(button(p.closeViewer)))
      expect(find('.party-move-feedback')).toBeNull()
      expect(scroll).not.toHaveBeenCalled()
      const opening = Promise.withResolvers()
      client['Parties.OpenMedia'] = vi
        .fn(client['Parties.OpenMedia'])
        .mockReturnValueOnce(opening.promise)
      bar.mockReturnValue(new DOMRect(16, 373, 288, 195))
      tiles[1].click()
      await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start' }))
      expect(scroll.mock.contexts[0]).toBe(find('.party-selected'))
      const fit = button(p.fit)
      expect(fit.disabled).toBe(true)
      opening.resolve(photos[1])
      await wait(() => expect(fit.disabled).toBe(false))
      expect(scroll).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(button(p.closeViewer))
      expect(find('.party-file-select').checked).toBe(true)
      button(p.clearSelection).click()
      await wait(() => expect(find('.party-move-bar')).toBeNull())
      scroll.mockClear()
      pane.mockReturnValue(new DOMRect(0, 0, 320, 373))
      tiles[2].click()
      await wait(() => expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start' }))
      expect(scroll.mock.contexts[0]).toBe(find('.party-selected'))
      expect(document.activeElement).toBe(button(p.closeViewer))
    } finally {
      scroll.mockRestore()
      bounds.mockRestore()
      pane.mockRestore()
      bar.mockRestore()
    }
  })
)

it.live('keeps move consequences and the limit visible together at 500 files', () =>
  workspace('move-limit', async ({ render }) => {
    const rows = Array.from({ length: 501 }, (_, id) => ({
      ...photos[0],
      id: String(id),
      path: `/fixture/${id}.jpg`,
      sources: []
    }))
    const onMove = vi.fn()
    const show = (count) =>
      render(
        createElement(PartyGallery, {
          items: rows,
          onOpen: vi.fn(),
          selection: {
            items: rows.slice(0, count),
            busy: false,
            onMove,
            onCheck: (_, checked) => show(count + (checked ? 1 : -1)),
            onClear: () => show(0)
          }
        })
      )
    show(499)
    await wait(() => expect(document.querySelectorAll('.party-file-select')).toHaveLength(501))
    const boxes = document.querySelectorAll('.party-file-select')
    expect(document.querySelectorAll('.party-file-select:checked')).toHaveLength(499)
    const move = () => find('.party-move-bar button:last-child')
    const hint = () => document.getElementById(move().getAttribute('aria-describedby')).textContent
    await wait(() => expect(move()?.textContent).toContain('499'))
    expect(hint()).toBe(p.moveHint)
    expect(boxes[500].disabled).toBe(false)
    boxes[499].click()
    await wait(() => expect(move().textContent).toContain('500'))
    expect(hint()).toBe(`${p.moveHint} ${p.moveLimit}`)
    expect(move().disabled).toBe(false)
    expect(boxes[500].disabled).toBe(true)
    expect(boxes[499].disabled).toBe(false)
    move().click()
    expect(onMove).toHaveBeenCalledExactlyOnceWith(move())
    boxes[499].click()
    await wait(() => expect(boxes[500].disabled).toBe(false))
    expect(hint()).toBe(p.moveHint)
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
      const kind = find('.party-filters option[value="image"]').closest('select')
      kind.value = 'image'
      kind.dispatchEvent(new Event('change', { bubbles: true }))
      await wait(() =>
        expect(client['Parties.Library']).toHaveBeenLastCalledWith({
          partyId: 'folder',
          accountId: 'one',
          kind: 'image',
          limit: 48
        })
      )
      expect(find('.party-file-select:checked')).toBeNull()
      expect(find('.party-filter-toggle').getAttribute('aria-expanded')).toBe('false')
      const description = document.getElementById(
        button(p.moveAccount).getAttribute('aria-describedby')
      )
      expect(description.textContent).toContain('Instagram · publisher')
      expect(description.textContent).toContain(p.moveAccountHint)
      expect(description.textContent).toContain('Moves all available files')
      expect(description.textContent).toContain('outside your filters')
      expect(description.textContent).toContain('Images get new names')
      expect(description.textContent).toContain('Future downloads use this folder')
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

it.live('describes the specific correction shown by the undo preview', () =>
  workspace('correction', async ({ client, render }) => {
    const a = en.partyAccounts
    const owner = { ...(await client['Parties.Get']()), undoId: 'prior-transfer' }
    client['Parties.Get'] = async () => owner
    client['Parties.PreviewAccounts'] = vi.fn(async () => ({
      rows: [{ ...source, owner, accountId: 'one', state: 'claimed' }],
      changes: 1,
      files: 1,
      posts: 0,
      lost: 1,
      gained: 0,
      existing: 0,
      retainedByAccount: 0,
      retainedByAppearance: 0,
      uncertain: 0,
      revision: 1,
      token: 'preview'
    }))
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(button(a.undo)?.disabled).toBe(false))
    button(a.undo).click()
    await wait(() => expect(find('.party-account-impact')).toBeTruthy())
    const preview = find('.party-account-impact').closest('section')
    expect(preview.textContent).toContain('publisher on Instagram')
    expect(preview.textContent).toContain('This undoes the account change shown above.')
    expect(client['Parties.PreviewAccounts']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'correction',
      action: 'undo',
      undoId: 'prior-transfer'
    })
  })
)

it.live('returns to the exact recovery control after cancelling an inline confirmation', () =>
  workspace('maintenance', async ({ client, render }) => {
    client['Parties.ListIgnores'] = async () =>
      page([
        { id: 'first', prefix: 'b215a389' },
        { id: 'second', prefix: 'a903bc43' }
      ])
    render()
    await wait(() => expect(button(p.maintenance)).toBeTruthy())
    button(p.maintenance).click()
    await wait(() => expect(find('.party-settings-list li:nth-child(2) button')).toBeTruthy())
    for (const control of [
      button(p.restoreBackup),
      find('.party-settings-list li:nth-child(2) button')
    ]) {
      control.focus()
      control.click()
      await wait(() => expect(control.getAttribute('aria-expanded')).toBe('true'))
      const cancel = button(p.cancel, find('.party-maintenance-confirm'))
      cancel.focus()
      cancel.click()
      await wait(() => expect(find('.party-maintenance-confirm')).toBeNull())
      expect(control.getAttribute('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(control)
    }
  })
)

it.live('only explains a filter change when a refreshed, editable owner verdict confirms it', () =>
  workspace('review-filter', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    const newer = Array.from({ length: 48 }, (_, index) => ({
      ...photos[1],
      id: `new-${index}`,
      path: `/fixture/${index}.jpg`
    }))
    let revision = 1
    let pinned = photos[0]
    let guestVerdict = 'unjudged'
    let unavailable = false
    client['Parties.Status'] = async () => ({ revision, pending: 0 })
    client['Parties.Refresh'] = async () => {
      revision += 1
      return { revision, pending: 0 }
    }
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.Appearances'] = async ({ verdict, limit, cursor }) => {
      const rows = revision === 1 ? [...newer.slice(1), pinned] : [...newer, pinned]
      const matches = rows.filter((row) => !verdict || verdict === row.verdict)
      const start = cursor ? Number(cursor) : 0
      return {
        ...page(matches.slice(start, start + limit), revision),
        total: matches.length,
        next: matches.length > start + limit ? String(start + limit) : null
      }
    }
    client['Parties.OpenMedia'] = async ({ itemId }) => {
      if (unavailable) {
        throw new Error('Unavailable')
      }
      return itemId === pinned.id ? pinned : newer.find((item) => item.id === itemId)
    }
    client['Parties.Details'] = async ({ section }) =>
      page(
        section === 'parties'
          ? [
              { party: owner, verdict: pinned.verdict, version: 1 },
              { party: guest, verdict: guestVerdict, version: 2 }
            ]
          : [],
        revision
      )
    client['Parties.Find'] = async () => page([owner, guest], revision)
    client['Parties.Judge'].mockImplementation(async ({ targetId, verdict }) => {
      if (targetId === guest.id) {
        guestVerdict = verdict
      } else {
        pinned = { ...pinned, verdict }
      }
      revision += 1
      return { revision }
    })
    render()
    await wait(() => expect(button(p.appearances)).toBeTruthy())
    button(p.appearances).click()
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(48))
    const filter = find('.party-filters fieldset button:nth-child(2)')
    expect(filter.textContent).toContain(p.verdict_unjudged)
    filter.click()
    await wait(() => expect(filter.getAttribute('aria-pressed')).toBe('true'))
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(48))
    document.querySelectorAll('.party-tile')[47].click()
    await wait(() => expect(find('.party-inspector h2')?.textContent).toBe('lake.jpg'))
    button(p.refresh).click()
    await wait(() =>
      expect(find('.party-gallery-heading .party-count')?.textContent.trim()).toBe('49')
    )
    expect(find('.party-tile[aria-pressed="true"]')).toBeNull()
    expect(find('.party-inspector h2').textContent).toBe('lake.jpg')
    const appear = () => button(p.verdict_appears, find('.party-appearance'))
    await wait(() => expect(appear().disabled).toBe(false))
    expect(document.body.textContent).not.toContain(p.reviewedOutsideFilter)
    const choose = async (name) => {
      button(p.changeTarget).click()
      const row = () =>
        [...document.querySelectorAll('.party-target-results button')].find((option) =>
          option.textContent.includes(name)
        )
      await wait(() => expect(row()).toBeTruthy())
      row().click()
      await wait(() => expect(find('.party-question')?.textContent).toContain(name))
      await wait(() => expect(appear().disabled).toBe(false))
    }
    await choose(guest.name)
    appear().click()
    await wait(() => expect(appear().getAttribute('aria-pressed')).toBe('true'))
    expect(document.body.textContent).not.toContain(p.reviewedOutsideFilter)
    await choose(owner.name)
    appear().click()
    await wait(() => expect(document.body.textContent).toContain(p.reviewedOutsideFilter))
    expect(find('.party-inspector h2').textContent).toBe('lake.jpg')
    unavailable = true
    button(p.refresh).click()
    await wait(() => expect(find('.party-selected > [role="alert"]')).toBeTruthy())
    expect(document.body.textContent).not.toContain(p.reviewedOutsideFilter)
  })
)

for (const posts of [false, true]) {
  it.live(`confirms consecutive unavailable file removals in ${posts ? 'Posts' : 'Library'}`, () =>
    workspace(`unavailable-${posts}`, async ({ client, render }) => {
      const owner = await client['Parties.Get']()
      const remove = removableFiles(client, photos.slice(2))
      const missing = photos.slice(0, 2)
      client['Parties.Get'] = async () => ({ ...owner, unavailable: missing.length })
      client['Parties.Unavailable'] = async () => page(missing, 3)
      client['Parties.Mapped'].mockResolvedValue(page([], 3))
      client['Parties.Forget'].mockImplementation(async ({ token }) => {
        missing.shift()
        return remove(token.slice('preview-'.length))
      })
      render()
      await wait(() => expect(find('.party-secondary-files button')).toBeTruthy())
      if (posts) {
        button(p.mapped).click()
        await wait(() => expect(find('.party-post-filters')).toBeTruthy())
      }
      for (const photo of photos.slice(0, 2)) {
        const open = find('.party-secondary-files button')
        expect(open.textContent).toContain(p.unavailableFiles)
        open.focus()
        open.click()
        await wait(() => expect(button(p.forget)?.disabled).toBe(false))
        button(p.forget).click()
        await wait(() => expect(button(p.confirmForget)?.disabled).toBe(false))
        button(p.confirmForget).focus()
        button(p.confirmForget).click()
        await wait(() => expect(find('[role="dialog"]')).toBeNull())
        expect(client['Parties.Forget']).toHaveBeenLastCalledWith({ token: `preview-${photo.id}` })
        const result = find('.party-removal-feedback')
        expect(result?.textContent).toBe(p.forgot)
        expect(document.activeElement === result).toBe(true)
      }
      if (!posts) {
        const search = find('.party-library-search input')
        search.focus()
        input(search, 'r')
        await wait(() => expect(find('.party-removal-feedback')).toBeNull())
        expect(document.activeElement).toBe(search)
      }
    })
  )
}

it.live('returns to the question when Escape closes the subject picker during a save', () =>
  workspace('busy-picker', async ({ client, render }) => {
    const save = Promise.withResolvers()
    client['Parties.Judge'].mockReturnValueOnce(save.promise)
    render()
    await wait(() => expect(button(p.appearances)).toBeTruthy())
    button(p.appearances).click()
    await wait(() => expect(button(p.changeTarget)).toBeTruthy())
    button(p.changeTarget).click()
    await wait(() => expect(find('.party-target-picker input')).toBeTruthy())
    const appear = button(p.verdict_appears, find('.party-appearance'))
    await wait(() => expect(appear.disabled).toBe(false))
    appear.click()
    await wait(() => expect(button(p.changeTarget).disabled).toBe(true))
    const field = find('.party-target-picker input')
    field.focus()
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await wait(() => expect(find('.party-target-picker')).toBeNull())
    expect(document.activeElement === find('.party-question')).toBe(true)
    save.resolve({ revision: 2 })
    await wait(() => expect(button(p.changeTarget).disabled).toBe(false))
    expect(document.activeElement).toBe(find('.party-question'))
  })
)

it.live('keeps guest answers current while reference, cover and hide actions name the owner', () =>
  workspace('owner', async ({ client, render }) => {
    let revision = 1
    let guestAnswer = { party: guest, verdict: 'absent', version: 4 }
    let current = photos[0]
    let visible = photos
    const status = () => ({ revision, pending: 0 })
    client['Parties.Status'] = async () => status()
    client['Parties.Profiles'] = async () => page([], revision)
    client['Parties.Library'].mockImplementation(async () => page(visible, revision))
    client['Parties.Appearances'] = async (query) =>
      page(!query.verdict || query.verdict === 'unjudged' ? visible : [], revision)
    client['Parties.OpenMedia'] = async () => current
    client['Parties.Details'] = async ({ section }) =>
      page(section === 'parties' ? [guestAnswer] : [], revision)
    client['Parties.Judge'].mockImplementation(async ({ verdict }) => {
      guestAnswer = { party: guest, verdict, version: guestAnswer.version + 1 }
      revision += 1
      return { revision }
    })
    client['Parties.Refresh'] = async () => {
      guestAnswer = { party: guest, verdict: 'absent', version: 6 }
      revision += 1
      return status()
    }
    client['Parties.SetReference'] = vi.fn(async ({ action }) => {
      current = { ...current, reference: true, cover: action === 'cover' }
      revision += 1
      return { revision }
    })
    client['Parties.SetExcluded'] = vi.fn(async ({ itemId }) => {
      visible = visible.filter((item) => item.id !== itemId)
      revision += 1
      return { revision }
    })
    render()
    await wait(() => expect(find('.party-tile')).toBeTruthy())
    find('.party-tile').click()
    await wait(() => expect(button(p.reviewAppearances)).toBeTruthy())
    button(p.reviewAppearances).click()
    await wait(() =>
      expect(document.activeElement?.textContent).toBe('Is Northline in this image?')
    )
    for (const selector of ['.party-target-picker input', '.party-target-results button']) {
      button(p.changeTarget).click()
      await wait(() => expect(document.activeElement).toBe(find('.party-target-picker input')))
      await wait(() => expect(find(selector)).toBeTruthy())
      find(selector).focus()
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
      await wait(() => expect(find('.party-target-picker')).toBeNull())
      expect(document.activeElement).toBe(button(p.changeTarget))
      expect(find('.party-question').textContent).toBe('Is Northline in this image?')
    }
    button(p.changeTarget).click()
    await wait(() => expect(find('.party-target-results button')).toBeTruthy())
    find('.party-target-results button').click()
    const group = find('.party-appearance fieldset[aria-labelledby]')
    await wait(() =>
      expect(button(p.verdict_absent, group).getAttribute('aria-pressed')).toBe('true')
    )
    expect(document.getElementById(group.getAttribute('aria-labelledby')).textContent).toBe(
      'Is Rei in this image?'
    )
    expect(find('.party-heading h1').textContent).toBe('Northline')
    expect(find('.party-origin').textContent).toContain('publisher')
    for (const [action, heading] of [
      [p.addReference, p.references],
      [p.setCover, p.references],
      [p.exclude, p.visibility]
    ]) {
      const description = document.getElementById(button(action).getAttribute('aria-describedby'))
      expect(description?.textContent).toBe(`${heading} · Northline`)
    }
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
      expect(find('.party-appearance [role="status"]')?.textContent).toBe(
        p.saved_appears.replace('{{name}}', 'Rei')
      )
    )
    expect(button(p.verdict_appears, group).getAttribute('aria-pressed')).toBe('true')
    const verdict = () => find('.party-appearance > p.party-muted')?.textContent
    expect(verdict()).toBe(p.verdict_appears)
    button(p.refresh).click()
    await wait(() => expect(verdict()).toBe(p.verdict_absent))
    expect(find('.party-appearance [role="status"]')).toBeNull()
    expect(button(p.verdict_absent, group).getAttribute('aria-pressed')).toBe('true')
    expect(button(p.verdict_appears, group).getAttribute('aria-pressed')).toBe('false')
    await wait(() => expect(button(p.verdict_appears, group).disabled).toBe(false))
    button(p.verdict_appears, group).click()
    await wait(() => expect(verdict()).toBe(p.verdict_appears))
    expect(client['Parties.Judge']).toHaveBeenLastCalledWith({
      partyId: 'owner',
      itemId: 'lake',
      version: 7,
      targetId: 'guest',
      verdict: 'appears',
      expected: 'absent',
      expectedVersion: 6
    })
    for (const [label, action, changed] of [
      [p.addReference, 'add', p.removeReference],
      [p.setCover, 'cover', p.clearCover]
    ]) {
      await wait(() => expect(button(label)?.disabled).toBe(false))
      button(label).click()
      await wait(() => expect(button(changed)?.disabled).toBe(false))
      expect(client['Parties.SetReference']).toHaveBeenLastCalledWith({
        partyId: 'owner',
        itemId: 'lake',
        version: 7,
        action
      })
      expect(find('.party-inspector [role="status"]')?.textContent).toBe(p.referenceSaved)
      await wait(() => expect(verdict()).toBe(p.verdict_appears))
    }
    const frame = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1)
    try {
      button(p.exclude).click()
      await wait(() => expect(find('.party-viewer')).toBeNull())
      const message = find('.party-removal-feedback[role="status"]')
      expect(document.activeElement === message).toBe(true)
    } finally {
      frame.mockRestore()
    }
    expect(client['Parties.SetExcluded']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'owner',
      itemId: 'lake',
      version: 7,
      excluded: true
    })
    await wait(() => expect(document.querySelectorAll('.party-tile')).toHaveLength(2))
    expect(find('.party-gallery').textContent).not.toContain('lake.jpg')
    expect(find('.party-view-content > [role="alert"]')).toBeNull()
    const confirmation = find('.party-removal-feedback[role="status"]')
    expect(confirmation.textContent).toBe(p.excludedNotice.replace('{{name}}', 'Northline'))
    await wait(() => expect(document.activeElement).toBe(confirmation))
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

const folderSummary = (scope = document) => scope.querySelector('.party-folder summary')

it.live('chooses, moves into and clears the download folder of a party', () =>
  workspace('folder', async ({ client, render }) => {
    const copy = en.partyFolders
    const chosen = '/fixture/northline'
    let saved = { partyId: 'folder', ...folders }
    client['Parties.Folders'].mockImplementation(async () => saved)
    client['Parties.SetFolder'] = vi.fn(async ({ action, moveExisting }) => {
      saved = { ...saved, directory: action === 'choose' ? chosen : null }
      return {
        folders: saved,
        ...(moveExisting ? { moved: 3, kept: 2 } : { moved: 0 }),
        cancelled: false
      }
    })
    render()
    await wait(() => expect(folderSummary()?.textContent).toContain(copy.general))
    const control = find('.party-folder')
    expect(control.textContent).toContain(folders.general)
    expect(button(copy.useGeneral, control)).toBeUndefined()
    button(copy.choose, control).click()
    await wait(() => expect(folderSummary().textContent).toContain(chosen))
    expect(client['Parties.SetFolder']).toHaveBeenLastCalledWith({
      partyId: 'folder',
      action: 'choose',
      moveExisting: false
    })
    expect(control.querySelector('[role="status"]').textContent).toBe(copy.saved)
    const reads = client['Parties.Library'].mock.calls.length
    control.querySelector('input[type="checkbox"]').click()
    button(copy.choose, control).click()
    await wait(() =>
      expect(control.querySelector('[role="status"]')?.textContent).toBe(
        `${p.moveDone.replace('{{count}}', '3')} ${copy.kept.replace('{{count}}', '2')}`
      )
    )
    expect(client['Parties.SetFolder'].mock.calls[1][0].moveExisting).toBe(true)
    await wait(() => expect(client['Parties.Library'].mock.calls.length).toBeGreaterThan(reads))
    button(copy.useGeneral, control).click()
    await wait(() => expect(folderSummary().textContent).toContain(copy.general))
    expect(client['Parties.SetFolder']).toHaveBeenLastCalledWith({
      partyId: 'folder',
      action: 'clear'
    })
    expect(control.querySelector('[role="status"]').textContent).toBe(copy.cleared)
  })
)

it.live('changes nothing after a cancelled folder dialog and explains a folder it cannot use', () =>
  workspace('folder-refused', async ({ client, render }) => {
    const copy = en.partyFolders
    const dialog = Promise.withResolvers()
    client['Parties.SetFolder'] = vi
      .fn()
      .mockReturnValueOnce(dialog.promise)
      .mockRejectedValueOnce({ code: 'folder' })
      .mockResolvedValueOnce({ folders, moved: 1, incomplete: 2, cancelled: false })
    render()
    await wait(() => expect(folderSummary()).toBeTruthy())
    const control = find('.party-folder')
    control.open = true
    const choose = button(copy.choose, control)
    choose.focus()
    choose.click()
    await wait(() => expect(choose.disabled).toBe(true))
    choose.blur()
    dialog.resolve({ folders, moved: 0, cancelled: true })
    await wait(() => expect(choose.disabled).toBe(false))
    expect(document.activeElement === choose).toBe(true)
    expect(control.querySelector('[role]')).toBeNull()
    choose.click()
    await wait(() =>
      expect(control.querySelector('[role="alert"]')?.textContent).toBe(p.error_folder)
    )
    choose.click()
    await wait(() =>
      expect(control.querySelector('[role="alert"]')?.textContent).toContain(
        p.moveIncomplete.replace('{{count}}', '2')
      )
    )
    expect(folderSummary().textContent).toContain(copy.general)
  })
)

it.live('labels a former account without mapping or folder controls', () =>
  workspace('former', async ({ client, render }) => {
    const owner = await client['Parties.Get']()
    client['Parties.Profiles'] = async () =>
      page([
        {
          ...source,
          owner,
          accountId: 'one',
          standing: 'historical',
          url: 'https://www.instagram.com/publisher/'
        }
      ])
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() =>
      expect(find('[role="dialog"]')?.textContent).toContain(en.partyAccounts.former)
    )
    expect(button(en.profileMapBatch.mapLinked).disabled).toBe(true)
    expect(button(en.partyAccounts.restore)).toBeTruthy()
    expect(button(en.partyAccounts.openProfile)).toBeUndefined()
    expect(find('[role="dialog"] .party-folder')).toBeNull()
  })
)

it.live('gives a linked account its own folder inside the account list', () =>
  workspace('folder-account', async ({ client, render }) => {
    const copy = en.partyFolders
    let saved = { partyId: 'folder-account', ...folders, directory: '/fixture/northline' }
    client['Parties.Folders'].mockImplementation(async () => saved)
    client['Parties.SetFolder'] = vi.fn(async ({ accountId }) => {
      saved = { ...saved, accounts: [{ accountId, directory: '/fixture/publisher' }] }
      return { folders: saved, moved: 0, cancelled: false }
    })
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(folderSummary(find('[role="dialog"]'))).toBeTruthy())
    const control = find('[role="dialog"] .party-folder')
    expect(folderSummary(control.parentElement).textContent).toContain(copy.party)
    expect(control.textContent).toContain('/fixture/northline')
    button(copy.choose, control).click()
    await wait(() =>
      expect(control.querySelector('summary').textContent).toContain('/fixture/publisher')
    )
    expect(client['Parties.SetFolder']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'folder-account',
      accountId: 'one',
      action: 'choose',
      moveExisting: false
    })
    expect(button(copy.useParty, control)).toBeTruthy()
  })
)

it.live('shows folders that someone else changed while the library stays as it is', () =>
  workspace('folder-elsewhere', async ({ client, render }) => {
    const later = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 5000 })
    let changes = 0
    let saved = { partyId: 'folder-elsewhere', ...folders }
    client['Parties.Status'] = async () => ({ revision: 1, folders: changes, pending: 0 })
    client['Parties.Folders'].mockImplementation(async () => saved)
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(folderSummary(find('[role="dialog"]'))).toBeTruthy())
    const reads = client['Parties.Library'].mock.calls.length
    const account = find('[role="dialog"] .party-folder summary')
    const party = [...document.querySelectorAll('.party-folder summary')].find(
      (summary) => summary !== account
    )
    saved = {
      ...saved,
      directory: '/fixture/northline',
      accounts: [{ accountId: 'one', directory: '/fixture/publisher' }]
    }
    changes = 1
    await later(() => expect(account.textContent).toContain('/fixture/publisher'))
    expect(party.textContent).toContain('/fixture/northline')
    saved = { ...saved, accounts: [] }
    changes = 2
    await later(() => expect(account.textContent).toContain(en.partyFolders.party))
    expect(client['Parties.Library'].mock.calls.length).toBe(reads)
  })
)

it.live('says that another party holds an account whose folder cannot change', () =>
  workspace('folder-claimed', async ({ client, render }) => {
    const refusal = { code: 'claimed', holder: guest }
    client['Parties.SetFolder'] = vi.fn().mockRejectedValue(refusal)
    client['Parties.MoveMedia'].mockRejectedValue(refusal)
    render()
    await wait(() => expect(find('.party-accounts-trigger')).toBeTruthy())
    find('.party-accounts-trigger').click()
    await wait(() => expect(folderSummary(find('[role="dialog"]'))).toBeTruthy())
    const control = find('[role="dialog"] .party-folder')
    button(en.partyFolders.choose, control).click()
    await wait(() =>
      expect(control.querySelector('[role="alert"]')?.textContent).toBe(p.error_claimed)
    )
    const filter = find('.party-filters select')
    filter.value = 'one'
    filter.dispatchEvent(new Event('change', { bubbles: true }))
    await wait(() => expect(button(p.moveAccount)?.disabled).toBe(false))
    button(p.moveAccount).click()
    await wait(() => expect(find('.party-move-feedback')?.textContent).toBe(p.error_claimed))
    expect(find('.party-move-feedback').getAttribute('role')).toBe('alert')
  })
)
