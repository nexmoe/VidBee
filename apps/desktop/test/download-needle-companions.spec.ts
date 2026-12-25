import { strict as assert } from 'node:assert/strict'
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { Window } from 'happy-dom'
import { createStore, Provider } from 'jotai'
import { act, createElement, StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { appendCappedLog } from '../src/compatibility/shared/live-log'
import { buildFilePathCandidates } from '../src/compatibility/shared/utils/download-file'
import * as legacyFormats from '../src/renderer/src/components/download/format-presentation'
import * as strictFormats from '../src/renderer/src/components/download/format-presentation.strict'
import type { DownloadEventPorts } from '../src/renderer/src/hooks/use-download-events.strict'
import { useDownloadEvents as useStrictEvents } from '../src/renderer/src/hooks/use-download-events.strict'
import { useDownloadSelection as useLegacySelection } from '../src/renderer/src/hooks/use-download-selection'
import { useDownloadSelection as useStrictSelection } from '../src/renderer/src/hooks/use-download-selection.strict'
import { useExtensionCookieConnection as useStrictConnection } from '../src/renderer/src/hooks/use-extension-cookie-connection.strict'
import {
  cookieSetupAutoPromptedAtom,
  cookieSetupRequestAtom
} from '../src/renderer/src/store/cookie-setup'
import { downloadLivePatchesAtom } from '../src/renderer/src/store/download-live-patch'
import {
  addDownloadAtom,
  addHistoryRecordAtom,
  downloadRecordsAtom,
  removeDownloadAtom,
  removeHistoryRecordAtom,
  updateDownloadAtom
} from '../src/renderer/src/store/downloads'

const dom = new Window()
const ipcRenderer: { invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown> } =
  {
    invoke: async () => undefined
  }
const api: {
  on: (channel: string, callback: (payload: unknown) => void) => unknown
  removeListener: (channel: string, callback: unknown) => void
  send: () => void
  getPathForFile: () => null
} = {
  on: () => undefined,
  removeListener: () => {},
  send: () => {},
  getPathForFile: () => null
}
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  navigator: dom.navigator,
  IS_REACT_ACT_ENVIRONMENT: true
})
Object.assign(dom, { electron: { ipcRenderer }, api })

const format = (fields: {
  format_id: string
  ext: string
  vcodec?: string
  acodec?: string
  video_ext?: string
  protocol?: string
  tbr?: number
  filesize?: number
  height?: number
}) => fields

it.effect('format presentation matches the legacy picker', () =>
  Effect.sync(() => {
    const formats = [
      format({ format_id: '18', ext: 'mp4', vcodec: 'avc1', video_ext: 'mp4' }),
      format({ format_id: '140', ext: 'm4a', acodec: 'mp4a', vcodec: 'none', video_ext: 'none' }),
      format({ format_id: '299', ext: 'mp4', vcodec: 'none' })
    ]
    assert.deepEqual(
      strictFormats.filterFormatsByType(formats, 'video'),
      legacyFormats.filterFormatsByType(formats, 'video')
    )
    assert.deepEqual(
      strictFormats.filterFormatsByType(formats, 'audio'),
      legacyFormats.filterFormatsByType(formats, 'audio')
    )
    assert.deepEqual(
      strictFormats.getDisplayFormats({ formats, type: 'video' }),
      legacyFormats.getDisplayFormats({ formats, type: 'video' })
    )
    assert.deepEqual(
      strictFormats.getDisplayFormats({ formats, type: 'audio', codec: 'auto' }),
      legacyFormats.getDisplayFormats({ formats, type: 'audio', codec: 'auto' })
    )
    const ranked = [
      format({
        format_id: '18',
        ext: 'mp4',
        vcodec: 'avc1',
        video_ext: 'mp4',
        protocol: 'm3u8',
        tbr: 500,
        filesize: 20,
        height: 720
      }),
      format({
        format_id: '96',
        ext: 'mp4',
        vcodec: 'avc1',
        video_ext: 'mp4',
        protocol: 'http',
        tbr: 500,
        filesize: 20,
        height: 720
      }),
      format({
        format_id: '22',
        ext: 'mp4',
        vcodec: 'avc1',
        video_ext: 'mp4',
        protocol: 'http',
        tbr: 800,
        filesize: 30,
        height: 720
      }),
      format({
        format_id: '140',
        ext: 'm4a',
        acodec: 'mp4a',
        vcodec: 'none',
        video_ext: 'none',
        tbr: 128,
        filesize: 1
      }),
      format({
        format_id: '141',
        ext: 'm4a',
        acodec: 'mp4a',
        vcodec: 'none',
        video_ext: 'none',
        tbr: 128,
        filesize: 9
      })
    ]
    assert.deepEqual(
      strictFormats.getDisplayFormats({ formats: ranked, type: 'video' }),
      legacyFormats.getDisplayFormats({ formats: ranked, type: 'video' })
    )
    assert.deepEqual(
      strictFormats.filterFormatsByType(ranked, 'video'),
      legacyFormats.filterFormatsByType(ranked, 'video')
    )
  })
)

const selectionScript = async (useSelection: typeof useLegacySelection) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let current: ReturnType<typeof useSelection> | undefined
  const seen: string[] = []
  const Probe = ({ ordered, range }: { ordered: string[]; range: string[] }) => {
    const value = useSelection(ordered, range)
    current = value
    useEffect(() => {
      seen.push(
        value.selectedIds instanceof Set
          ? [...value.selectedIds].join(',')
          : value.selectedIds.join(',')
      )
    })
    return null
  }
  const render = async (ordered: string[], range: string[]) => {
    await act(async () => {
      root.render(createElement(StrictMode, null, createElement(Probe, { ordered, range })))
    })
  }
  await render(['a', 'b', 'c'], ['a', 'b', 'c'])
  await act(async () => {
    current?.selectItem('b')
  })
  await act(async () => {
    current?.selectItem('c', { range: true })
  })
  await act(async () => {
    current?.selectIds(['a'])
  })
  await act(async () => {
    current?.toggleSelectAll()
  })
  await render(['a'], ['a'])
  await render(['a', 'b'], ['a', 'b'])
  await act(async () => {
    current?.selectItem('a')
  })
  await act(async () => {
    current?.selectItem('b')
  })
  await act(async () => {
    current?.selectItem('b', { toggle: false })
  })
  const toggled =
    current?.selectedIds instanceof Set
      ? [...current.selectedIds]
      : [...(current?.selectedIds ?? [])]
  await render(['a', 'c'], ['', 'a', 'c'])
  await act(async () => {
    current?.selectItem('c', { range: true, anchorId: '', toggle: false })
  })
  const ranged =
    current?.selectedIds instanceof Set
      ? [...current.selectedIds]
      : [...(current?.selectedIds ?? [])]
  const selected =
    current?.selectedIds instanceof Set
      ? [...current.selectedIds]
      : [...(current?.selectedIds ?? [])]
  const allSelected = current?.allSelected === true
  await act(async () => {
    root.unmount()
  })
  host.remove()
  return { selected, allSelected, seen, toggled, ranged }
}

it.effect('selection state matches under StrictMode', () =>
  Effect.promise(async () => {
    const legacy = await selectionScript(useLegacySelection)
    const strict = await selectionScript(useStrictSelection)
    assert.deepEqual(strict.selected, legacy.selected)
    assert.deepEqual(strict.toggled, legacy.toggled)
    assert.deepEqual(strict.ranged, ['c'])
    assert.deepEqual(legacy.ranged, ['c'])
    assert.equal(strict.allSelected, legacy.allSelected)
    assert.deepEqual(strict.seen, legacy.seen)
  })
)

it.effect(
  'extension connection polls match under StrictMode',
  () =>
    Effect.promise(async () => {
      const calls: string[] = []
      let next: { connected: boolean; sites: unknown[]; sources: unknown[] } = {
        connected: false,
        sites: [],
        sources: []
      }
      const read = async () => {
        calls.push('read')
        return next
      }
      const changes: number[] = []
      const legacyMod = await import('../src/renderer/src/hooks/use-extension-cookie-connection')
      const shownOf = (value: {
        connected: boolean
        sites: readonly unknown[]
        sources: readonly unknown[]
      }) => `${value.connected}:${JSON.stringify(value.sites)}:${JSON.stringify(value.sources)}`
      const run = async (kind: 'legacy' | 'strict') => {
        calls.length = 0
        changes.length = 0
        next = { connected: true, sites: [undefined], sources: ['one'] }
        const seen: string[] = []
        const host = document.createElement('div')
        document.body.append(host)
        const root = createRoot(host)
        let shown = ''
        const LegacyProbe = () => {
          const value = legacyMod.useExtensionCookieConnection(() => {
            changes.push(1)
          })
          shown = shownOf(value)
          seen.push(shown)
          return null
        }
        const StrictProbe = () => {
          const value = useStrictConnection(
            read,
            () => {},
            () => {
              changes.push(1)
            }
          )
          shown = shownOf(value)
          seen.push(shown)
          return null
        }
        ipcRenderer.invoke = async (channel: string) => {
          calls.push(channel)
          if (channel === 'browserCookies.getExtensionConnection') {
            return next
          }
          return undefined
        }
        await act(async () => {
          root.render(
            createElement(
              StrictMode,
              null,
              createElement(kind === 'legacy' ? LegacyProbe : StrictProbe)
            )
          )
        })
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        next = { connected: true, sites: [null], sources: ['one'] }
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 2100))
        })
        const afterEqualSites = { shown, changes: changes.length, seen: [...seen] }
        next = { connected: true, sites: [null], sources: ['two'] }
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 2100))
        })
        const readCount = () =>
          calls.filter(
            (call) => call === 'read' || call === 'browserCookies.getExtensionConnection'
          ).length
        const beforeUnmount = readCount()
        await act(async () => {
          root.unmount()
        })
        host.remove()
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 2100))
        })
        return {
          shown,
          calls: [...calls],
          changes: changes.length,
          seen,
          afterEqualSites,
          readsAfterUnmount: readCount() - beforeUnmount
        }
      }
      const legacy = await run('legacy')
      const strict = await run('strict')
      assert.equal(strict.shown, legacy.shown)
      assert.equal(strict.shown.includes('two'), true)
      assert.equal(strict.afterEqualSites.shown, legacy.afterEqualSites.shown)
      assert.equal(strict.afterEqualSites.changes, legacy.afterEqualSites.changes)
      assert.deepEqual(strict.seen, legacy.seen)
      assert.equal(strict.changes, legacy.changes)
      assert.equal(
        strict.calls.includes('read') ||
          strict.calls.includes('browserCookies.getExtensionConnection'),
        true
      )
      assert.equal(legacy.calls.includes('browserCookies.getExtensionConnection'), true)
      assert.equal(strict.readsAfterUnmount, 0)
      assert.equal(legacy.readsAfterUnmount, 0)
    }),
  { timeout: 20_000 }
)

const pack = (store: ReturnType<typeof createStore>) => ({
  records: [...store.get(downloadRecordsAtom).entries()],
  live: [...store.get(downloadLivePatchesAtom).entries()],
  request: store.get(cookieSetupRequestAtom),
  prompted: store.get(cookieSetupAutoPromptedAtom)
})

it.effect('download events match under StrictMode', () =>
  Effect.promise(async () => {
    const legacyMod = await import('../src/renderer/src/hooks/use-download-events')
    const errors: string[] = []
    const run = async (kind: 'legacy' | 'strict') => {
      const calls: string[] = []
      const listeners: Array<{ channel: string; callback: (payload: unknown) => void }> = []
      const store = createStore()
      const { settingsAtom } = await import('../src/renderer/src/store/settings')
      const currentSettings = store.get(settingsAtom)
      store.set(settingsAtom, { ...currentSettings, enableDownloadNotifications: false })
      const invoke = async (channel: string, ...args: readonly unknown[]) => {
        calls.push(`${channel}:${args.map((arg) => JSON.stringify(arg)).join(',')}`)
        if (channel === 'download.getActiveDownloads') {
          return []
        }
        if (channel === 'history.getHistoryById') {
          return {
            id: 'row',
            status: 'completed',
            title: 'Row',
            downloadPath: '/tmp/row.mp4',
            type: 'video',
            savedFileName: 'row.mp4'
          }
        }
        return undefined
      }
      const on = (channel: string, callback: (payload: unknown) => void) => {
        calls.push(`on:${channel}`)
        listeners.push({ channel, callback })
        return callback
      }
      const off = (channel: string, subscription: unknown) => {
        calls.push(`off:${channel}`)
        const index = listeners.findIndex((listener) => listener.callback === subscription)
        if (index >= 0) {
          listeners.splice(index, 1)
        }
      }
      ipcRenderer.invoke = invoke
      api.on = on
      api.removeListener = off
      const ports: DownloadEventPorts = {
        notificationsEnabled: false,
        translate: (key) => key,
        logError: (message) => {
          errors.push(message)
        },
        appendLog: (current, chunk) => appendCappedLog(current, chunk),
        filePaths: (downloadPath, title, extension, savedFileName, filePath) =>
          buildFilePathCandidates(downloadPath, title, extension, savedFileName, filePath),
        invoke,
        on,
        off,
        updateDownload: (update) => {
          store.set(updateDownloadAtom, update)
        },
        addDownload: (item) => {
          store.set(addDownloadAtom, item)
        },
        addHistory: (item) => {
          store.set(addHistoryRecordAtom, item)
        },
        removeDownload: (id) => {
          store.set(removeDownloadAtom, id)
        },
        removeHistory: (id) => {
          store.set(removeHistoryRecordAtom, id)
        },
        liveLog: (id) => store.get(downloadLivePatchesAtom).get(id)?.ytDlpLog ?? '',
        hasActive: (id) => store.get(downloadRecordsAtom).has(`active:${id}`),
        now: () => Date.now()
      }
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      const LegacyProbe = () => {
        legacyMod.useDownloadEvents()
        return null
      }
      const StrictProbe = () => {
        useStrictEvents(ports)
        return null
      }
      await act(async () => {
        root.render(
          createElement(
            Provider,
            { store },
            createElement(
              StrictMode,
              null,
              createElement(kind === 'strict' ? StrictProbe : LegacyProbe)
            )
          )
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      const emit = async (channel: string, payload: unknown) => {
        await act(async () => {
          for (const listener of [...listeners]) {
            if (listener.channel === channel) {
              listener.callback(payload)
            }
          }
        })
      }
      await emit('download:queued', {
        id: 'row',
        url: 'https://example.test/row',
        title: 'Row',
        type: 'video',
        status: 'pending',
        createdAt: 1
      })
      await emit('download:progress', { id: 'row', progress: { percent: 10, currentSpeed: 5 } })
      await emit('download:log', { id: 'row', chunk: 'line' })
      await emit('download:error', { id: 'row', error: 'login required' })
      await emit('download:completed', 'row')
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      const completedToasts = calls.filter((call) =>
        call.includes('showDownloadCompletedNotification')
      ).length
      const state = pack(store)
      const subscribed = calls.filter((call) => call.startsWith('on:')).length
      await act(async () => {
        root.unmount()
      })
      host.remove()
      return {
        state,
        subscribed,
        removed: calls.filter((call) => call.startsWith('off:')).length,
        calls,
        completedToasts
      }
    }
    const now = Date.now
    Date.now = () => 100
    try {
      const legacy = await run('legacy')
      const strict = await run('strict')
      assert.deepEqual(strict.state, legacy.state)
      assert.equal(strict.subscribed, legacy.subscribed)
      assert.equal(strict.removed, legacy.removed)
      assert.equal(strict.removed, strict.subscribed)
      assert.equal(strict.completedToasts, 0)
      assert.equal(legacy.completedToasts, 0)
    } finally {
      Date.now = now
    }
  })
)
