import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import { useEffect, useState } from 'react'
import { ipcEvents, ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'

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

/** True when the renderer can load this URL without fetching a remote host. */
const isLocalThumbnailUrl = (url: string): boolean => {
  return url.startsWith(APP_PROTOCOL_SCHEME) || url.startsWith('file://') || url.startsWith('data:')
}

/**
 * Resolve a thumbnail to a renderer-safe local URL via the main-process cache.
 */
export const useCachedThumbnail = (url?: string | null): string | undefined => {
  const [cachedUrl, setCachedUrl] = useState<string | undefined>()

  useEffect(() => {
    let isActive = true
    let requestSequence = 0
    let resolvedUrl: string | undefined

    if (!url) {
      setCachedUrl(undefined)
      return
    }

    if (url.startsWith('blob:')) {
      setCachedUrl(undefined)
      return
    }

    if (isLocalThumbnailUrl(url)) {
      setCachedUrl(url)
      return
    }

    setCachedUrl(undefined)

    const loadThumbnail = async () => {
      const request = ++requestSequence
      try {
        const localUrl = await ipcServices.thumbnail.getThumbnailPath(url)
        if (!isActive || request !== requestSequence) {
          return
        }
        resolvedUrl = localUrl ?? undefined
        setCachedUrl(resolvedUrl)
      } catch (error) {
        logger.error('Failed to load cached thumbnail:', error)
        if (!isActive || request !== requestSequence) {
          return
        }
        resolvedUrl = undefined
        setCachedUrl(undefined)
      }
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
