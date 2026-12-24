import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import { useEffect, useState } from 'react'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'
import { queueImage } from '../lib/media-requests'
import { classifyThumbnailUrl } from './RendererDownload.program'
import { rendererDownloadClients } from './renderer-download-clients'

/**
 * Resolve a thumbnail to a renderer-safe local URL via the main-process cache.
 * Unbound, a remote URL calls `ipcServices.thumbnail.getThumbnailPath(url)`.
 */
export const useCachedThumbnail = (url?: string | null): string | undefined => {
  const [cachedUrl, setCachedUrl] = useState<string | undefined>()

  useEffect(() => {
    let active = true
    const kind = classifyThumbnailUrl(url, APP_PROTOCOL_SCHEME)

    if (kind === 'empty' || kind === 'blob') {
      setCachedUrl(undefined)
      return
    }

    if (kind === 'local') {
      setCachedUrl(url ?? undefined)
      return
    }

    setCachedUrl(undefined)

    const loadThumbnail = async () => {
      try {
        const localUrl = await queueImage(
          () => {
            const clients = rendererDownloadClients()
            return clients
              ? clients.thumbnailPath(url)
              : ipcServices.thumbnail.getThumbnailPath(url)
          },
          () => active
        )
        if (!active) {
          return
        }
        setCachedUrl(localUrl ?? undefined)
      } catch (error) {
        logger.error('Failed to load cached thumbnail:', error)
        if (!active) {
          return
        }
        setCachedUrl(undefined)
      }
    }

    void loadThumbnail()

    return () => {
      active = false
    }
  }, [url])

  return cachedUrl
}
