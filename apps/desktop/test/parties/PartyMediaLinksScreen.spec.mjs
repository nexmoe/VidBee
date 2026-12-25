// @vitest-environment happy-dom

import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { PartyLinkDialog } from '../../src/renderer/src/pages/parties/PartyLinkDialog.js'
import {
  classifyPastedLink,
  LINK_PARTY_LIMIT,
  linkMedia,
  sameMediaLink,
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
      Object.assign(fixture.download, {
        resolveUrl: vi.fn(async (url) => url),
        startDownload: vi.fn(async () => true),
        startPlaylistDownload: vi.fn(),
        cancelDownload: vi.fn(async () => true)
      })
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        root.render(
          createElement(Provider, { store }, createElement(I18nextProvider, { i18n }, element))
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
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

it('separates single media from profiles and collections', () => {
  const kinds = {
    [talk]: 'media',
    [post]: 'media',
    'https://youtu.be/dQw4w9WgXcQ?list=RDdQw4w9WgXcQ': 'media',
    'https://x.com/northline/status/123': 'media',
    'https://www.instagram.com/northline/': 'profile',
    'https://www.youtube.com/playlist?list=PL123': 'collection',
    'https://www.reddit.com/r/music/': 'collection',
    'https://vk.com/photo1_2': 'media',
    'https://vk.ru/video-1_2': 'media',
    'https://vk.com/clip1_2': 'media',
    'https://vk.ru/northline': 'profile',
    'https://example.test/clip.mp4': 'media'
  }
  for (const [url, kind] of Object.entries(kinds)) {
    expect(classifyPastedLink(url).kind, url).toBe(kind)
  }
  const list = 'list=PL123&index=2&start_radio=1'
  for (const path of ['watch?v=dQw4w9WgXcQ&', 'shorts/dQw4w9WgXcQ?', 'live/dQw4w9WgXcQ?']) {
    const url = `https://www.youtube.com/${path}${list}`
    const pasted = classifyPastedLink(url)
    expect(pasted.kind, url).toBe('media')
    expect(new URL(pasted.url).searchParams.has('list'), url).toBe(false)
    expect(sameMediaLink(url, talk), url).toBe(true)
  }
  // "videoseries" has as many characters as a video ID, but it names a playlist.
  expect(classifyPastedLink(`https://www.youtube.com/embed/videoseries?${list}`).kind).toBe(
    'collection'
  )
  expect(classifyPastedLink(`${talk}&list=RDx&index=2&start_radio=1`)).toEqual({
    kind: 'media',
    url: talk
  })
  expect(classifyPastedLink('https://www.facebook.com/photo/?fbid=123&set=a.456')).toEqual({
    kind: 'media',
    url: 'https://www.facebook.com/photo/?fbid=123'
  })
  expect(sameMediaLink(`${talk}&list=RDx`, talk)).toBe(true)
  expect(sameMediaLink(`${post}?igsh=abc`, post)).toBe(true)
  expect(sameMediaLink('https://m.vk.com/photo1_2', 'https://vk.ru/photo1_2')).toBe(true)
  expect(sameMediaLink(undefined, post)).toBe(false)
  expect(sameMediaLink('https://www.instagram.com/p/Other/', post)).toBe(false)
})

it.live('downloads pasted links once and links them to the open party', () =>
  screen(createElement(Page), async () => {
    expect(paste(`${talk}\n${post}`).defaultPrevented).toBe(true)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    const calls = fixture.download.startDownload.mock.calls
    expect(calls.map(([, { url }]) => url)).toEqual([talk, post])
    const ids = calls.map(([id]) => id)
    expect(fixture.client['Parties.LinkMedia']).toHaveBeenCalledExactlyOnceWith({
      partyIds: ['band'],
      taskIds: ids,
      linked: true
    })
    const [message, { action, duration }] = fixture.toast.success.mock.calls[0]
    expect(duration).toBe(UNDO_DURATION)
    expect(message).toBe('Downloading for Northline. Downloads: 2.')
    action.onClick()
    await wait(() => expect(fixture.download.cancelDownload).toHaveBeenCalledTimes(2))
    expect(fixture.client['Parties.LinkMedia']).toHaveBeenLastCalledWith({
      partyIds: ['band'],
      taskIds: ids,
      linked: false
    })
  })
)

it.live('downloads a VK item opened from a list as one item and keeps its list key', () =>
  screen(createElement(Page), async () => {
    // yt-dlp sends the list key to VK. Some videos open only with it.
    const urls = [
      'https://vk.com/video-1_2?list=ln-abc123',
      'https://vk.com/photo-1_2?list=album-1_3'
    ]
    paste(urls.join('\n'))
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.download.startDownload.mock.calls.map(([, { url }]) => url)).toEqual(urls)
    expect(fixture.download.startPlaylistDownload).not.toHaveBeenCalled()
  })
)

it.live('links the saved copy when the pasted media was already downloaded', () =>
  screen(createElement(Page), async (store) => {
    const saved = {
      id: 'old',
      url: `${post}?igsh=x`,
      type: 'video',
      taskKind: 'social-media',
      status: 'completed',
      filePath: '/synthetic/one.jpg'
    }
    store.set(downloadRecordsAtom, new Map([['history:old', saved]]))
    paste(post)
    await wait(() =>
      expect(fixture.toast.success.mock.calls[0]?.[0]).toBe(
        'Already downloaded. Linked to Northline.'
      )
    )
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(2))
    expect(fixture.download.startDownload).not.toHaveBeenCalled()
    expect(fixture.download.cancelDownload).not.toHaveBeenCalled()
  })
)

const link = (extra) => async () => ({
  linked: 1,
  waiting: 0,
  missing: 0,
  already: [],
  restored: [],
  ...extra
})

it.live('links the usable copy and offers no undo for a link the party already had', () =>
  screen(createElement(Page), async (store) => {
    fixture.download.startDownload.mockResolvedValue(false)
    fixture.client['Parties.LinkMedia'].mockImplementation(
      link({ already: [{ partyId: 'band', taskIds: ['video'] }] })
    )
    const rows = [
      { id: 'failed', status: 'error', type: 'video' },
      { id: 'audio', status: 'completed', type: 'audio' },
      { id: 'video', status: 'completed', type: 'video' }
    ]
    store.set(
      downloadRecordsAtom,
      new Map(rows.map((row) => [`history:${row.id}`, { ...row, url: post }]))
    )
    paste(post)
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    expect(fixture.client['Parties.LinkMedia'].mock.calls[0][0].taskIds).toEqual(['video'])
    expect(fixture.toast.success.mock.calls[0][1].action).toBeUndefined()
  })
)

it.live('says so when a pasted link added nothing', () =>
  screen(createElement(Page), async () => {
    fixture.client['Parties.LinkMedia'].mockImplementation(link({ linked: 0, missing: 1 }))
    paste(post)
    await wait(() => expect(fixture.toast.error.mock.calls[0]?.[0]).toBe(m.noFiles))
    expect(fixture.toast.success).not.toHaveBeenCalled()
  })
)

it.live('cancels only the downloads that the paste started', () =>
  screen(createElement(Page), async (store) => {
    store.set(
      downloadRecordsAtom,
      new Map([
        ['active:running', { id: 'running', url: talk, status: 'downloading' }],
        ['active:fresh', { id: 'fresh', status: 'pending', playlistId: 'group' }]
      ])
    )
    fixture.download.startPlaylistDownload.mockResolvedValue({
      groupId: 'group',
      entries: [{ downloadId: 'running' }, { downloadId: 'fresh' }]
    })
    paste('https://onlyfans.com/123/northline')
    await wait(() => expect(fixture.toast.success).toHaveBeenCalledTimes(1))
    fixture.toast.success.mock.calls[0][1].action.onClick()
    await wait(() =>
      expect(fixture.download.cancelDownload).toHaveBeenCalledExactlyOnceWith('fresh')
    )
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
    const [search, check] = document.querySelectorAll('input')
    expect(paste(talk, search).defaultPrevented).toBe(false)
    expect(paste('no link here').defaultPrevented).toBe(false)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    expect(paste(talk).defaultPrevented).toBe(false)
    dialog.remove()
    paste('https://www.instagram.com/northline/')
    await wait(() =>
      expect(fixture.navigate).toHaveBeenCalledExactlyOnceWith({
        to: '/parties/$partyId',
        params: { partyId: 'band' },
        search: { link: 'https://www.instagram.com/northline/' }
      })
    )
    paste('https://www.youtube.com/playlist?list=PL123')
    await wait(() => expect(fixture.toast.error.mock.calls[0]?.[0]).toBe(m.collection))
    expect(fixture.download.startDownload).not.toHaveBeenCalled()
    expect(paste(talk, check).defaultPrevented).toBe(true)
    await wait(() => expect(fixture.download.startDownload).toHaveBeenCalledTimes(1))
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
