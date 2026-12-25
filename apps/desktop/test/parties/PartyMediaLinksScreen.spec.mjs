// @vitest-environment happy-dom

import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { createElement, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { PartyLinkDialog } from '../../src/renderer/src/pages/parties/PartyLinkDialog.js'
import {
  LINK_PARTY_LIMIT,
  linkMedia,
  UNDO_DURATION,
  undoLink
} from '../../src/renderer/src/pages/parties/PartyMediaLinks.model.js'
import { usePartyPaste } from '../../src/renderer/src/pages/parties/usePartyPaste.js'
import { downloadRecordsAtom } from '../../src/renderer/src/store/downloads.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({
  client: {},
  navigate: vi.fn(),
  download: {},
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original()),
  useNavigate: () => fixture.navigate
}))
vi.mock('sonner', () => ({ toast: fixture.toast }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => undefined,
  isPartyClientAvailable: () => true,
  partyClient: async () => fixture.client
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { download: fixture.download, fs: { fileExists: async () => true } },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
}

const m = en.partyMedia
const wait = (assertion) => vi.waitFor(assertion, { interval: 10 })
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const talk = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const post = 'https://www.instagram.com/p/StageSet/'
const parties = [
  { id: 'band', name: 'Northline', kind: 'collective' },
  { id: 'rei', name: 'Rei', kind: 'person' }
]

afterEach(() => {
  vi.clearAllMocks()
  document.body.replaceChildren()
})

const added = (started, extra) => ({
  started,
  existing: [],
  link: { linked: 0, waiting: started.length, missing: 0, already: [], restored: [] },
  skipped: [],
  ...extra
})

/** Rendered after the tested element, so its effect runs once the element listens. */
function Ready({ resolve }) {
  useEffect(() => resolve(), [resolve])
  return null
}

const screen = (element, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()))
      const store = createStore()
      fixture.client['Parties.LinkMedia'] = vi.fn(async ({ taskIds, linked }) => ({
        linked: linked ? taskIds.length : 0,
        waiting: 0,
        missing: 0,
        already: [],
        restored: []
      }))
      fixture.client['Parties.Find'] = vi.fn(async () => ({
        rows: parties,
        total: 2,
        next: null,
        partial: false,
        revision: 1
      }))
      fixture.client['Parties.AddLinks'] = vi.fn(async ({ urls }) => added(urls))
      fixture.download.cancelDownload = vi.fn(async () => true)
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        await new Promise((resolve) => {
          root.render(
            createElement(
              Provider,
              { store },
              createElement(I18nextProvider, { i18n }, element, createElement(Ready, { resolve }))
            )
          )
        })
        await check(store)
      })
    })
  )

const paste = (text, target = document.body) => {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      items: [],
      types: ['text/plain'],
      getData: (type) => (type === 'text/plain' ? text : '')
    }
  })
  target.dispatchEvent(event)
  return event
}
function Page() {
  usePartyPaste(parties[0])
  return createElement(
    'div',
    null,
    createElement('input', { type: 'search' }),
    createElement('input', { type: 'checkbox' })
  )
}

it.live('downloads pasted links in the main process and links them to the open party', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(added(['one', 'two']))
    expect(paste(`${talk}\n${post}`).defaultPrevented).toBe(true)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledExactlyOnceWith({
      partyId: 'band',
      urls: [talk, post]
    })
    const [message, { action, duration }] = fixture.toast.success.mock.calls[0]
    expect(message).toBe('Downloading for Northline. Downloads: 2.')
    expect(duration).toBe(UNDO_DURATION)
    action.onClick()
    await wait(() => expect(fixture.download.cancelDownload).toHaveBeenCalledTimes(2))
    expect(fixture.client['Parties.LinkMedia']).toHaveBeenCalledExactlyOnceWith({
      partyIds: ['band'],
      taskIds: ['one', 'two'],
      linked: false
    })
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
  })
)

it.live('undo removes the link of a saved copy and keeps its download', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['old'],
        link: { linked: 1, waiting: 0, missing: 0, already: [], restored: [] }
      })
    )
    paste(post)
    await wait(() =>
      expect(fixture.toast.success.mock.calls[0]?.[0]).toBe(
        'Already downloaded. Linked to Northline.'
      )
    )
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(2))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].taskIds).toEqual(['old'])
    expect(fixture.download.cancelDownload).not.toHaveBeenCalled()
  })
)

it.live('offers no undo for a link that the party already had', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['video'],
        link: {
          linked: 1,
          waiting: 0,
          missing: 0,
          already: [{ partyId: 'band', taskIds: ['video'] }],
          restored: []
        }
      })
    )
    paste(post)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.toast.success.mock.calls[0][1].action).toBeUndefined()
  })
)

it.live('undo takes back a file that the link brought back', () =>
  screen(createElement(Page), async () => {
    const file = { partyId: 'band', itemId: 'photo', version: 2 }
    fixture.client['Parties.UnlinkMedia'] = vi.fn(async () => 1)
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['photo'],
        link: {
          linked: 1,
          waiting: 0,
          missing: 0,
          already: [{ partyId: 'band', taskIds: ['photo'] }],
          restored: [file]
        }
      })
    )
    paste(post)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
    expect(fixture.client['Parties.UnlinkMedia'].mock.calls).toEqual([[file]])
    expect(fixture.client['Parties.LinkMedia']).not.toHaveBeenCalled()
  })
)

it.live('says so when a pasted link added nothing', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added([], {
        existing: ['gone'],
        link: { linked: 0, waiting: 0, missing: 1, already: [], restored: [] }
      })
    )
    paste(post)
    await wait(() => expect(fixture.toast.error.mock.calls[0]?.[0]).toBe(m.noFiles))
    expect(fixture.toast.success).not.toHaveBeenCalled()
  })
)

it.live('undo cancels only downloads that the paste started and that still run', () =>
  screen(createElement(Page), async (store) => {
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added(['fresh', 'finished'], { existing: ['running'] })
    )
    paste('https://onlyfans.com/123/northline')
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    store.set(
      downloadRecordsAtom,
      new Map([
        ['active:running', { id: 'running', url: talk, status: 'downloading' }],
        ['history:finished', { id: 'finished', url: post, status: 'completed' }]
      ])
    )
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() =>
      expect(fixture.download.cancelDownload).toHaveBeenCalledExactlyOnceWith('fresh')
    )
  })
)

it.live('sends many pasted links in bounded requests and keeps what a failure left behind', () =>
  screen(createElement(Page), async () => {
    const urls = Array.from({ length: 51 }, (_, index) => `https://example.test/${index}.mp4`)
    const long = `https://example.test/${'a'.repeat(8192)}`
    fixture.client['Parties.AddLinks']
      .mockResolvedValueOnce(added(['one']))
      .mockRejectedValueOnce({ code: 'folder' })
    paste([...urls, long].join('\n'))
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(
      fixture.client['Parties.AddLinks'].mock.calls.map(([{ urls: batch }]) => batch.length)
    ).toEqual([50, 1])
    expect(fixture.toast.error.mock.calls).toEqual([
      [m.failed, { description: long }],
      [en.parties.error_folder, undefined]
    ])
  })
)

it.live('after a refused link, cancel stops only what the party does not have', () =>
  screen(createElement(Page), async () => {
    const urls = Array.from({ length: 51 }, (_, index) => `https://example.test/${index}.mp4`)
    fixture.client['Parties.AddLinks'].mockResolvedValue(
      added(['one', 'two'], {
        existing: ['old'],
        link: { linked: 0, waiting: 1, missing: 0, already: [], restored: [] },
        unlinked: { code: 'cleanup', taskIds: ['two', 'old'] }
      })
    )
    paste(urls.join('\n'))
    await wait(() => expect(fixture.toast.error).toHaveBeenCalledTimes(2))
    // The second request would only meet the same refusal.
    expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledOnce()
    expect(fixture.toast.error.mock.calls[0]).toEqual([m.failed, { description: urls[50] }])
    const [message, { action, description }] = fixture.toast.error.mock.calls[1]
    expect(message).toBe(en.parties.error_cleanup)
    expect(description).toBe(m.notLinked.replace('{{name}}', 'Northline'))
    action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(en.download.cancelled))
    expect(fixture.download.cancelDownload.mock.calls).toEqual([['two']])
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenLastCalledWith(m.undone))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].taskIds).toEqual(['one'])
    expect(fixture.download.cancelDownload.mock.calls).toEqual([['two'], ['one']])
  })
)

it.live('undoes only the links that the action added', () =>
  screen(null, async () => {
    const file = { partyId: 'band', itemId: 'photo', version: 2 }
    fixture.client['Parties.UnlinkMedia'] = vi.fn(async () => 1)
    await undoLink(['band', 'rei'], {
      taskIds: ['a', 'b'],
      already: [{ partyId: 'band', taskIds: ['a'] }],
      restored: [file]
    })
    expect(fixture.client['Parties.UnlinkMedia'].mock.calls).toEqual([[file]])
    expect(fixture.client['Parties.LinkMedia'].mock.calls).toEqual([
      [{ partyIds: ['band'], taskIds: ['b'], linked: false }],
      [{ partyIds: ['rei'], taskIds: ['a', 'b'], linked: false }]
    ])
  })
)

it.live('leaves text fields and dialogs alone and routes other links safely', () =>
  screen(createElement(Page), async () => {
    const profile = 'https://www.instagram.com/northline/'
    const playlist = 'https://www.youtube.com/playlist?list=PL123'
    const [search, check] = document.querySelectorAll('input')
    expect(paste(talk, search).defaultPrevented).toBe(false)
    expect(paste('no link here').defaultPrevented).toBe(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    expect(paste(talk).defaultPrevented).toBe(false)
    dialog.remove()
    expect(fixture.client['Parties.AddLinks']).not.toHaveBeenCalled()
    fixture.client['Parties.AddLinks'].mockResolvedValueOnce(
      added([], {
        skipped: [
          { url: profile, reason: 'profile', message: null },
          { url: playlist, reason: 'collection', message: null }
        ]
      })
    )
    paste(`${profile}\n${playlist}`)
    await wait(() =>
      expect(fixture.navigate).toHaveBeenCalledExactlyOnceWith({
        to: '/parties/$partyId',
        params: { partyId: 'band' },
        search: { link: profile }
      })
    )
    expect(fixture.toast.error.mock.calls).toEqual([[m.collection, { description: playlist }]])
    expect(fixture.toast.success).not.toHaveBeenCalled()
    expect(paste(talk, check).defaultPrevented).toBe(true)
    await wait(() => expect(fixture.client['Parties.AddLinks']).toHaveBeenCalledTimes(2))
  })
)

const close = vi.fn()
it.live('links many downloads to several chosen parties and can undo it', () =>
  screen(createElement(PartyLinkDialog, { close, taskIds: ['a', 'b', 'c'] }), async () => {
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(2))
    expect(button(m.confirm).disabled).toBe(true)
    for (const box of document.querySelectorAll('.party-link-option input')) {
      box.click()
    }
    await wait(() => expect(button(m.confirm).disabled).toBe(false))
    button(m.confirm).click()
    await wait(() => expect(close).toHaveBeenCalledTimes(1))
    const request = { partyIds: expect.any(Array), taskIds: ['a', 'b', 'c'] }
    const { calls } = fixture.client['Parties.LinkMedia'].mock
    expect(calls).toEqual([[{ ...request, linked: true }]])
    expect([...calls[0][0].partyIds].sort()).toEqual(['band', 'rei'])
    const [, { action, duration }] = fixture.toast.success.mock.calls[0]
    expect(duration).toBe(UNDO_DURATION)
    action.onClick()
    await wait(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toEqual([{ ...calls[0][0], linked: false }])
  })
)

it.live('keeps the choice and explains a failed link', () =>
  screen(createElement(PartyLinkDialog, { close, taskIds: ['a'] }), async () => {
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(2))
    fixture.client['Parties.LinkMedia'].mockRejectedValueOnce({ code: 'cleanup' })
    document.querySelector('.party-link-option input').click()
    await wait(() => expect(button(m.confirm).disabled).toBe(false))
    button(m.confirm).click()
    await wait(() => expect(document.body.textContent).toContain(en.parties.error_cleanup))
    expect(document.querySelector('.party-link-option input').checked).toBe(true)
    expect(close).not.toHaveBeenCalled()
  })
)

it.live('keeps saved links undoable when a later request fails and retries only the rest', () => {
  const ids = Array.from({ length: 501 }, (_, index) => `task-${index}`)
  return screen(createElement(PartyLinkDialog, { close, taskIds: ids }), async () => {
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(2))
    const answer = fixture.client['Parties.LinkMedia'].getMockImplementation()
    const { calls } = fixture.client['Parties.LinkMedia'].mock
    fixture.client['Parties.LinkMedia'].mockImplementationOnce(answer)
    fixture.client['Parties.LinkMedia'].mockRejectedValueOnce({ code: 'cleanup' })
    document.querySelector('.party-link-option input').click()
    await wait(() => expect(button(m.confirm).disabled).toBe(false))
    button(m.confirm).click()
    await wait(() => expect(document.body.textContent).toContain(en.parties.error_cleanup))
    expect(close).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain(m.linkHelp.replace('{{count}}', '1'))
    const [message, { action }] = fixture.toast.success.mock.calls[0]
    expect(message).toBe('Linked to Northline. Downloads: 500.')
    button(m.confirm).click()
    await wait(() => expect(close).toHaveBeenCalledTimes(1))
    expect(calls[2][0].taskIds).toEqual(ids.slice(500))
    action.onClick()
    await wait(() => expect(calls).toHaveLength(4))
    expect(calls[3][0]).toMatchObject({ taskIds: ids.slice(0, 500), linked: false })
  })
})

it.live('sends large selections in bounded requests', () =>
  screen(null, async () => {
    const ids = Array.from({ length: 1101 }, (_, index) => `task-${index}`)
    expect(await linkMedia(['band'], ids, true)).toEqual({
      linked: 1101,
      waiting: 0,
      missing: 0,
      already: [],
      restored: [],
      taskIds: ids
    })
    const sizes = fixture.client['Parties.LinkMedia'].mock.calls.map(
      ([{ taskIds }]) => taskIds.length
    )
    expect(sizes).toEqual([500, 500, 101])
  })
)

it.live('stops at the party limit for new parties too and says why', () =>
  screen(createElement(PartyLinkDialog, { close, taskIds: ['a'] }), async () => {
    const many = Array.from({ length: LINK_PARTY_LIMIT + 1 }, (_, index) => ({
      id: `party-${index}`,
      name: `Party ${index}`,
      kind: 'person'
    }))
    fixture.client['Parties.Find'].mockResolvedValue({
      rows: many,
      total: many.length,
      next: null,
      partial: false,
      revision: 1
    })
    const search = document.querySelector('input[type="search"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'party')
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(() => expect(document.querySelectorAll('.party-link-option')).toHaveLength(21))
    const boxes = [...document.querySelectorAll('.party-link-option input')]
    for (const box of boxes.slice(0, LINK_PARTY_LIMIT)) {
      box.click()
    }
    const status = () => document.querySelector('.party-actions [role="status"]').textContent
    await wait(() => expect(status()).toBe(m.limit.replace('{{count}}', '20')))
    expect(boxes[LINK_PARTY_LIMIT].disabled).toBe(true)
    expect(button(m.newParty).disabled).toBe(true)
    boxes[0].click()
    await wait(() => expect(status()).toBe(m.selected.replace('{{count}}', '19')))
    expect(button(m.newParty).disabled).toBe(false)
    boxes[LINK_PARTY_LIMIT].click()
    await wait(() => expect(status()).toBe(m.limit.replace('{{count}}', '20')))
    button(m.confirm).click()
    await wait(() => expect(close).toHaveBeenCalledTimes(1))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].partyIds).toHaveLength(20)
  })
)
