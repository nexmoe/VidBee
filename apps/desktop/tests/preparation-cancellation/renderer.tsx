import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider
} from '@tanstack/react-router'
import { createStore, Provider } from 'jotai'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import { UnifiedDownloadHistory } from '../../src/renderer/src/components/download/UnifiedDownloadHistory'
import i18n from '../../src/renderer/src/i18n'
import { ipcServices } from '../../src/renderer/src/lib/ipc'
import { replaceHistoryRecordsAtom } from '../../src/renderer/src/store/downloads'
import { loadSettingsAtom, settingsAtom } from '../../src/renderer/src/store/settings'

const store = createStore()
function App() {
  const [clicks, setClicks] = useState(0)
  return (
    <Provider store={store}>
      <button id="responsive" onClick={() => setClicks((n) => n + 1)} type="button">
        Interaction {clicks}
      </button>
      <output id="clicks">{clicks}</output>
      <UnifiedDownloadHistory />
      <Toaster />
    </Provider>
  )
}
const route = createRootRoute({ component: App })
const router = createRouter({
  routeTree: route,
  history: createMemoryHistory({ initialEntries: ['/'] })
})
window.probe = {
  async init() {
    await store.set(loadSettingsAtom)
    await i18n.changeLanguage('en')
    return store.get(settingsAtom)
  },
  async refresh() {
    const history = await ipcServices.history.getHistory()
    store.set(replaceHistoryRecordsAtom, history)
    return history
  },
  start(id, options) {
    return ipcServices.download.startDownload(id, options)
  },
  cancel(id) {
    return ipcServices.download.cancelDownload(id)
  },
  pause(id) {
    return ipcServices.download.pauseDownload(id)
  },
  resume(id) {
    return ipcServices.download.resumeDownload(id)
  },
  remove(id, filePath) {
    return ipcServices.history.removeHistoryItem(id, filePath)
  },
  removeMany(ids) {
    return ipcServices.history.removeHistoryItems(ids)
  },
  state() {
    return {
      text: document.body.innerText,
      clicks: Number(document.querySelector('#clicks')?.textContent),
      rows: [...document.querySelectorAll('[data-download-id]')].map((el) =>
        el.getAttribute('data-download-id')
      ),
      dialog: document.querySelector('[role=dialog]')?.textContent,
      dialogButtons: [...document.querySelectorAll('[role=dialog] button')].map((b) => ({
        text: b.textContent,
        disabled: b.disabled
      })),
      toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((el) => el.textContent)
    }
  },
  click(selector) {
    const target = document.querySelector(selector)
    if (!target) {
      throw new Error(`Missing ${selector}`)
    }
    target.click()
  },
  clickText(text, scope = 'body') {
    const target = [...document.querySelectorAll(`${scope} button`)].find(
      (el) => el.textContent?.trim() === text || el.getAttribute('aria-label') === text
    )
    if (!target) {
      throw new Error(`Missing button ${text}`)
    }
    target.click()
  },
  key(selector, key, ctrlKey = false) {
    const target = document.querySelector(selector)
    if (!target) {
      throw new Error(`Missing ${selector}`)
    }
    target.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true }))
  }
}
createRoot(document.getElementById('root')).render(<RouterProvider router={router} />)
