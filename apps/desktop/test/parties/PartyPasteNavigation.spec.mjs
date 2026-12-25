// @vitest-environment happy-dom
// Pasting while the user moves on: the real Parties screen, the real paste hook and a real router.

import { it } from '@effect/vitest'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider
} from '@tanstack/react-router'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { Parties } from '../../src/renderer/src/pages/Parties.js'
import { validatePartyLinkSearch } from '../../src/renderer/src/pages/parties/PartyShortcuts.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const fixture = vi.hoisted(() => ({
  client: {},
  download: {},
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('sonner', () => ({ toast: fixture.toast }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  bindPartyDocument: () => () => undefined,
  isPartyClientAvailable: () => true,
  partyClient: async () => fixture.client
}))
vi.mock('../../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { download: fixture.download },
  ipcEvents: { on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../src/renderer/src/components/download/DownloadDialog.js', () => ({
  DownloadDialog: () => null
}))
vi.mock('../../src/renderer/src/lib/batch-profile-mapping.js', () => ({
  profileMapBusy: () => false,
  profileMapQueue: {},
  useProfileMapQueue: () => undefined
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
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
}

const post = 'https://www.instagram.com/p/StageSet/'
const profile = 'https://www.instagram.com/northline/'
const wait = (assertion) => vi.waitFor(assertion, { interval: 10, timeout: 5000 })
const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
const page = (rows) => ({ rows, total: rows.length, next: null, partial: false, revision: 1 })
const names = { a: 'Northline', b: 'Rei' }
const dialog = () => document.querySelector('[role="dialog"]')

afterEach(() => {
  vi.clearAllMocks()
  document.body.replaceChildren()
})

const app = (check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() => Effect.sync(() => root.unmount()))
      fixture.client = {
        'Parties.Status': async () => ({ revision: 1, pending: 0 }),
        'Parties.Get': async ({ partyId }) => ({
          id: partyId,
          name: names[partyId],
          kind: 'person',
          accounts: 0,
          items: 0,
          cover: null,
          unavailable: 0,
          excluded: 0,
          uncertain: 0
        }),
        'Parties.Find': async () => page([]),
        'Parties.Profiles': async () => page([]),
        'Parties.Library': async () => page([]),
        'Parties.Appearances': async () => page([]),
        'Parties.Mapped': async () => page([]),
        'Parties.PreviewAccounts': async () => new Promise(() => undefined),
        'Parties.ResolveAccounts': async () => new Promise(() => undefined),
        'Parties.LinkMedia': vi.fn(async ({ taskIds }) => ({
          linked: taskIds.length,
          waiting: 0,
          missing: 0,
          already: [],
          restored: []
        }))
      }
      Object.assign(fixture.download, {
        resolveUrl: vi.fn(async (url) => url),
        startDownload: vi.fn(async () => true),
        startPlaylistDownload: vi.fn(),
        cancelDownload: vi.fn(async () => true)
      })
      const rootRoute = createRootRoute({ component: Outlet })
      const route = (path, component) =>
        createRoute({
          getParentRoute: () => rootRoute,
          path,
          validateSearch: validatePartyLinkSearch,
          component
        })
      const router = createRouter({
        routeTree: rootRoute.addChildren([
          route('/', () => null),
          route('/parties', Parties),
          route('/parties/$partyId', Parties)
        ]),
        history: createMemoryHistory({ initialEntries: ['/parties/a'] })
      })
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        root.render(
          createElement(
            Provider,
            { store: createStore() },
            createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router }))
          )
        )
        const visit = async (partyId) => {
          await router.navigate({ to: '/parties/$partyId', params: { partyId }, search: {} })
          await wait(() => expect(document.querySelector('h1')?.textContent).toBe(names[partyId]))
          await settle()
        }
        await visit('a')
        await check({ router, visit })
      })
    })
  )

const paste = (text) => {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      items: [],
      types: ['text/plain'],
      getData: (type) => (type === 'text/plain' ? text : '')
    }
  })
  document.body.dispatchEvent(event)
}
/** Hold one stubbed call until the test releases it. */
const hold = (mock) => {
  const { promise, resolve } = Promise.withResolvers()
  const answer = mock.getMockImplementation()
  mock.mockImplementationOnce(async (...args) => {
    await promise
    return answer(...args)
  })
  return resolve
}
const state = (router) => ({
  path: router.state.location.pathname,
  link: router.state.location.search.link,
  dialog: dialog() !== null
})

it.live('opens the account dialog during the same visit', () =>
  app(async ({ router }) => {
    paste(`${post}\n${profile}`)
    await wait(() => expect(dialog()).toBeTruthy())
    expect(state(router)).toEqual({ path: '/parties/a', link: profile, dialog: true })
  })
)

for (const [name, step, text] of [
  ['the link request is slow', () => fixture.client['Parties.LinkMedia'], `${post}\n${profile}`],
  ['the download start is slow', () => fixture.download.startDownload, `${post}\n${profile}`],
  ['resolving the profile alone is slow', () => fixture.download.resolveUrl, profile]
]) {
  it.live(`stays on party B when ${name}`, () =>
    app(async ({ router, visit }) => {
      const mock = step()
      const release = hold(mock)
      paste(text)
      await wait(() => expect(mock).toHaveBeenCalled())
      await visit('b')
      release()
      await settle()
      expect(state(router)).toEqual({ path: '/parties/b', link: undefined, dialog: false })
    })
  )

  it.live(`opens nothing on a new visit to A when ${name}`, () =>
    app(async ({ router, visit }) => {
      const mock = step()
      const release = hold(mock)
      paste(text)
      await wait(() => expect(mock).toHaveBeenCalled())
      await visit('b')
      await visit('a')
      release()
      await settle()
      expect(state(router)).toEqual({ path: '/parties/a', link: undefined, dialog: false })
    })
  )
}

it.live('stays on Home when the link request is slow, and the link still names A', () =>
  app(async ({ router }) => {
    const mock = fixture.client['Parties.LinkMedia']
    const release = hold(mock)
    paste(`${post}\n${profile}`)
    await wait(() => expect(mock).toHaveBeenCalled())
    await router.navigate({ to: '/' })
    await settle()
    release()
    await settle()
    expect(mock.mock.calls[0][0].partyIds).toEqual(['a'])
    expect(state(router)).toEqual({ path: '/', link: undefined, dialog: false })
  })
)
