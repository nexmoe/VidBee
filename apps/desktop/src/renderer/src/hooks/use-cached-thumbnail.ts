import { useEffect, useState } from 'react'
import { ipcEvents } from '../lib/ipc'
import {
  isLocalThumbnailUrl,
  peekCachedThumbnail,
  resolveCachedThumbnail
} from '../lib/thumbnail-cache'

const settingsChangeListeners = new Set<() => void>()
let settingsListenerAttached = false

/** Subscribe to persisted settings changes through one shared IPC listener. */
const subscribeSettingsChanged = (listener: () => void): (() => void) => {
  if (!settingsListenerAttached && typeof ipcEvents?.on === 'function') {
    settingsListenerAttached = true
    ipcEvents.on('settings:changed', () => {
      for (const callback of settingsChangeListeners) {
        callback()
      }
    })
  }
  settingsChangeListeners.add(listener)
  return () => {
    settingsChangeListeners.delete(listener)
  }
}

/**
 * Resolve a thumbnail to a renderer-safe local URL via the shared renderer and main cache.
 */
export const useCachedThumbnail = (url?: string | null): string | undefined => {
  const [cachedUrl, setCachedUrl] = useState<string | undefined>(() => peekCachedThumbnail(url))

  useEffect(() => {
    let isActive = true
    let requestSequence = 0
    let resolvedUrl: string | undefined

    if (!url || url.startsWith('blob:')) {
      setCachedUrl(undefined)
      return
    }

    if (isLocalThumbnailUrl(url)) {
      setCachedUrl(url)
      return
    }

    const hit = peekCachedThumbnail(url)
    if (hit !== undefined) {
      resolvedUrl = hit
      setCachedUrl(hit)
      return
    }

    setCachedUrl(undefined)

    const loadThumbnail = async () => {
      const request = ++requestSequence
      const localUrl = await resolveCachedThumbnail(url)
      if (!isActive || request !== requestSequence) {
        return
      }
      resolvedUrl = localUrl
      setCachedUrl(resolvedUrl)
    }

    void loadThumbnail()
    const unsubscribe = subscribeSettingsChanged(() => {
      if (!resolvedUrl) {
        void loadThumbnail()
      }
    })

    return () => {
      isActive = false
      unsubscribe()
    }
  }, [url])

  return cachedUrl
}
