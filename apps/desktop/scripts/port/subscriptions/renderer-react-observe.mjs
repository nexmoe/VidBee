import assert from 'node:assert/strict'
import * as Jotai from 'jotai'
import { createStore } from 'jotai/vanilla'
import { deferred, renderer, retained, rule, turns } from './harness.mjs'
import { reactHost } from './react-host.mjs'
import {
  capabilitiesModule,
  capabilitiesSource,
  projectionModule,
  selectedProjection
} from './selected-renderer-host.mjs'
export async function observe(mutation) {
  const rows = [],
    trace = [],
    calls = [],
    listeners = new Map(),
    timers = []
  const noop = () => {},
    write = () => Jotai.atom(null, noop),
    store = createStore()
  const settings = {
    settingsAtom: Jotai.atom({ theme: 'system', downloadPath: '/library' }),
    loadSettingsAtom: write()
  }
  const ipcEvents = {
    on: (name, fn) => {
      let set = listeners.get(name)
      if (!set) {
        set = new Set()
        listeners.set(name, set)
      }
      set.add(fn)
      trace.push(['on', name])
      return fn
    },
    removeListener: (name, fn) => {
      trace.push(['off', name, listeners.get(name)?.delete(fn)])
    }
  }
  const ipc = {
    subscriptions: new Proxy(
      {},
      {
        get:
          (_t, method) =>
          (...args) => {
            const d = deferred()
            calls.push({ method, args, ...d })
            trace.push(['call', method, args])
            return d.promise
          }
      }
    ),
    ai: { takeAgentNotificationTarget: async () => null }
  }
  let h, Page, m, selected
  let layoutReads = 0
  const actions = {}
  function Caller({ name }) {
    const [exit, setExit] = h.React.useState('idle')
    const update = Jotai.useSetAtom(m.updateSubscriptionAtom)
    actions[name] = async () => {
      try {
        await update({ id: 'sub', data: { title: name } })
        trace.push(['own-ack', name, store.get(m.subscriptionsAtom)])
        setExit('ok')
      } catch (error) {
        trace.push(['own-failure', name, error])
        setExit(error.message)
      }
    }
    return h.React.createElement('span', { 'data-caller': name }, exit)
  }
  const inert = new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : noop) })
  // Phase 9.1 mounts the layout outlet after selecting a document binding.
  // Supply the unrelated download host and leave that mount path in the layout.
  const document = {}
  const binding = {
    makeSuppliers: () => ({ facade: { fs: {} }, hookClients: {} }),
    onDeparture: async () => {},
    downloadsReady: async () => {},
    events: () => undefined,
    loadSubscriptions: () => {
      layoutReads += 1
      return selected.load()
    },
    acquireVisibleBinding: () => ({ ready: Promise.resolve(), release: noop })
  }
  const ipcFixture = {
    ipcServices: { ...ipc, history: {} },
    ipcEvents,
    visibleLegacyPorts: () => ({}),
    publishVisibleIpc: () => noop
  }
  h = await reactHost(mutation, {
    jotai: Jotai,
    'react-i18next': { useTranslation: () => ({ t: (key) => key }) },
    'next-themes': { useTheme: () => ({ setTheme: noop }) },
    '@tanstack/react-router': {
      useRouteContext: () => ({ platform: 'linux' }),
      useNavigate: () => noop,
      useRouterState: () => '/subscriptions',
      Outlet: () =>
        h.React.createElement(
          h.React.Fragment,
          null,
          h.React.createElement(Page),
          h.React.createElement(Caller, { name: 'a' }),
          h.React.createElement(Caller, { name: 'b' })
        )
    },
    './components/ui/remote-image': { VisibleRemoteImageProvider: ({ children }) => children },
    './desktop-chrome': { DesktopChromeContext: { Provider: ({ children }) => children } },
    './hooks/renderer-download-clients': { bindRendererDownloadClients: () => noop },
    './legacy/RendererBinding.entry': {
      getVisibleRendererDocument: () => document,
      makeVisibleRendererBinding: async () => binding
    },
    './composition/TranscriptModelsBanner': { TranscriptModelsBanner: noop },
    './runtime/TranscriptBinding.entry': { makeTranscriptBinding: async () => undefined },
    './store/TranscriptCues.atoms': { bindTranscriptCueReader: () => noop },
    './store/transcript-map.atom': { bindTranscriptRegistry: () => noop },
    './lib/foundation': {
      foundationEvents: ipcEvents,
      foundationClients: { app: { getVersion: async () => 'fixture' } }
    },
    './lib/transcript-playback': {
      isTranscriptDetailPathname: () => false,
      shouldShowPlaybackBar: () => false,
      shouldCollapsePlaybackBar: () => false,
      playbackBarReservedHeightPx: () => 0,
      PLAYBACK_BAR_HEIGHT_VAR: '--fixture'
    },
    './store/transcript-playback': { playbackSessionAtom: Jotai.atom(null) },
    './store/downloads': {
      activeDownloadsArrayAtom: Jotai.atom([]),
      addDownloadAtom: write(),
      removeDownloadAtom: write(),
      replaceHistoryRecordsAtom: write()
    },
    './store/transcript-playlist': { playbackPlaylistAtom: Jotai.atom([]) },
    './store/transcripts': {
      loadTranscriptMapAtom: Jotai.atom(null, async () => {}),
      upsertTranscriptAtom: write(),
      transcriptMapAtom: Jotai.atom({})
    },
    $require: (id, _file) => {
      if (id === capabilitiesModule) {
        return h.load(capabilitiesSource)
      }
      if (id === projectionModule) {
        return selected.projection
      }
      if (id.endsWith('/store/settings')) {
        return settings
      }
      if (id.endsWith('/lib/ipc')) {
        return ipcFixture
      }
      if (id.endsWith('/lib/logger')) {
        return { logger: { error: (...args) => trace.push(['error', ...args]) } }
      }
      if (id === '@renderer/lib/utils') {
        return { cn: (...x) => x.filter(Boolean).join(' ') }
      }
      if (id.endsWith('/lib/url')) {
        return { withDesktopUtm: (x) => `${x}?fixture` }
      }
      if (id.includes('use-import-local-media')) {
        return { useImportLocalMedia: () => ({ applyImportResult: noop }) }
      }
      if (id === '@renderer/store/downloads') {
        return { downloadsArrayAtom: Jotai.atom([]) }
      }
      if (id.startsWith('@renderer/components/ui/')) {
        return h.ui
      }
      if (
        id.startsWith('@renderer/components/') ||
        id === '@renderer/pages/parties/PartyLinkHost' ||
        id.startsWith('./hooks/') ||
        id.startsWith('./lib/') ||
        id.startsWith('@vidbee/ui/')
      ) {
        return inert
      }
      return undefined
    },
    sonner: {
      toast: {
        error: (...x) => trace.push(['toast-error', ...x]),
        success: (...x) => trace.push(['toast-success', ...x])
      }
    }
  })
  try {
    h.window.setInterval = (fn, ms) => {
      timers.push({ fn, ms, live: true })
      return timers.length
    }
    h.window.clearInterval = (id) => {
      timers[id - 1].live = false
    }
    selected = selectedProjection(h.load, store, ipc.subscriptions, {
      observe: (...entry) => trace.push(['changes', ...entry]),
      log: (...entry) => trace.push(['error', ...entry])
    })
    Page = h.load(`${renderer}pages/Subscriptions.tsx`).Subscriptions
    const Layout = h.load(`${renderer}app-layout.tsx`).AppLayout
    m = selected.projection
    store.sub(m.subscriptionsAtom, () => trace.push(['view', store.get(m.subscriptionsAtom)]))
    const element = () =>
      h.React.createElement(
        h.React.StrictMode,
        null,
        h.React.createElement(Jotai.Provider, { store }, h.React.createElement(Layout))
      )
    await h.render(element())
    assert.deepEqual(calls, [], 'List must wait for Changes registration')
    await h.act(async () => {
      selected.register()
      await turns()
    })
    rows.push({
      case: 'strict-mount',
      calls: calls.map((x) => x.method),
      layoutReads,
      timers: timers.map((x) => [x.ms, x.live]),
      legacySubscriptionListeners: listeners.get('subscriptions:updated')?.size ?? 0
    })
    await h.act(async () => {
      for (const c of calls) {
        c.reject(new Error('initial list'))
      }
      await turns(20)
    })
    rows.push({
      case: 'failed-initial',
      value: retained(store.get(m.subscriptionsAtom)),
      legacySubscriptionListeners: listeners.get('subscriptions:updated')?.size ?? 0
    })
    await h.act(async () => {
      selected.publish([rule({ title: 'event', items: [] })])
      await turns()
    })
    await h.act(async () => {
      timers.find((t) => t.live).fn()
      timers.find((t) => t.live).fn()
    })
    const a = calls.at(-2),
      b = calls.at(-1)
    await h.act(async () => {
      b.resolve([rule({ title: 'newer poll', items: [] })])
      await turns(20)
    })
    rows.push({ case: 'newer-first', value: retained(store.get(m.subscriptionsAtom)) })
    await h.act(async () => {
      a.resolve([rule({ title: 'older poll', items: [] })])
      await turns(20)
    })
    let callerA, callerB
    await h.act(async () => {
      callerA = actions.a()
      callerB = actions.b()
    })
    const updates = calls.filter((c) => c.method === 'update')
    rows.push({ case: 'held-invocation-overlap', admitted: updates.length })
    if (updates.length === 2) {
      const updateA = calls.at(-2),
        updateB = calls.at(-1)
      await h.act(async () => {
        updateB.resolve(rule({ title: 'b', items: [] }))
        await callerB
      })
      rows.push({
        case: 'caller-b-first',
        exits: Array.from(h.container.querySelectorAll('[data-caller]')).map((x) => [
          x.dataset.caller,
          x.textContent
        ]),
        view: retained(store.get(m.subscriptionsAtom))
      })
      await h.act(async () => {
        updateA.reject(new Error('caller-a-failure'))
        await callerA
      })
      rows.push({
        case: 'caller-a-failure',
        exits: Array.from(h.container.querySelectorAll('[data-caller]')).map((x) => [
          x.dataset.caller,
          x.textContent
        ]),
        view: retained(store.get(m.subscriptionsAtom))
      })
    } else {
      // A sharing/serialization regression must terminate and differ, rather
      // than fail setup because a second fixture request never arrived.
      for (let attempt = 0; attempt < 4; attempt++) {
        await h.act(async () => {
          for (const call of calls.filter((c) => c.method === 'update')) {
            call.resolve(rule({ title: 'unexpected-shared', items: [] }))
          }
          await turns(20)
        })
      }
      await Promise.all([callerA, callerB])
      rows.push({
        case: 'unexpected-shared-exits',
        count: calls.filter((c) => c.method === 'update').length,
        text: h.container.textContent
      })
    }
    const pending = store.set(m.loadSubscriptionsAtom)
    await h.render(null)
    await h.act(async () => {
      calls.at(-1).resolve([rule({ title: 'after-unmount', items: [] })])
      await pending
    })
    rows.push({
      case: 'cleanup-pending',
      value: retained(store.get(m.subscriptionsAtom)),
      timers: timers.map((t) => [t.ms, t.live]),
      legacySubscriptionListeners: listeners.get('subscriptions:updated')?.size ?? 0,
      text: h.container.textContent
    })
    const beforeRemount = calls.length
    const layoutReadsBeforeRemount = layoutReads
    await h.render(element())
    await h.act(async () => {
      for (const c of calls) {
        c.resolve([])
      }
      await turns(20)
    })
    rows.push({
      case: 'remount',
      calls: calls.map((x) => x.method),
      mountReads: calls.slice(beforeRemount).map((call) => call.method),
      layoutReads: layoutReads - layoutReadsBeforeRemount,
      liveTimers: timers.filter((t) => t.live).length,
      legacySubscriptionListeners: listeners.get('subscriptions:updated')?.size ?? 0
    })
  } finally {
    try {
      await h.close()
    } finally {
      await selected?.close(() => rows.push({ case: 'final-trace', trace: retained(trace) }))
    }
  }
  return retained(rows)
}
