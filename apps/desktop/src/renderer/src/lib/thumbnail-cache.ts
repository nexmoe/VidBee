import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import { ipcServices } from './ipc'
import { logger } from './logger'

const MAX_CACHE_ENTRIES = 500
const resolvedThumbnails = new Map<string, string | undefined>()
const inflightThumbnails = new Map<string, Promise<string | undefined>>()

/** True when the renderer can load this URL directly without a main-process lookup. */
export const isLocalThumbnailUrl = (url: string): boolean =>
  url.startsWith(APP_PROTOCOL_SCHEME) || url.startsWith('file://') || url.startsWith('data:')

/** Store a resolved thumbnail URL in a bounded LRU map. */
const rememberThumbnail = (url: string, localUrl: string | undefined): void => {
  resolvedThumbnails.delete(url)
  resolvedThumbnails.set(url, localUrl)
  if (resolvedThumbnails.size > MAX_CACHE_ENTRIES) {
    const oldest = resolvedThumbnails.keys().next().value
    if (oldest !== undefined) {
      resolvedThumbnails.delete(oldest)
    }
  }
}

/** Return an already-cached local thumbnail URL synchronously without IPC. */
export const peekCachedThumbnail = (url?: string | null): string | undefined => {
  if (!url || url.startsWith('blob:')) {
    return undefined
  }
  if (isLocalThumbnailUrl(url)) {
    return url
  }
  return resolvedThumbnails.get(url)
}

/**
 * Resolve a remote thumbnail URL via the main-process cache with renderer-side
 * LRU caching and in-flight promise deduplication.
 *
 * @param url Source thumbnail URL.
 */
export const resolveCachedThumbnail = async (url?: string | null): Promise<string | undefined> => {
  if (!url || url.startsWith('blob:')) {
    return undefined
  }
  if (isLocalThumbnailUrl(url)) {
    return url
  }
  if (resolvedThumbnails.has(url)) {
    const hit = resolvedThumbnails.get(url)
    rememberThumbnail(url, hit)
    return hit
  }
  const existing = inflightThumbnails.get(url)
  if (existing) {
    return existing
  }
  const pending = (async (): Promise<string | undefined> => {
    try {
      const localUrl = (await ipcServices.thumbnail.getThumbnailPath(url)) ?? undefined
      if (localUrl) {
        rememberThumbnail(url, localUrl)
      }
      return localUrl
    } catch (error) {
      logger.error('Failed to load cached thumbnail:', error)
      return undefined
    } finally {
      inflightThumbnails.delete(url)
    }
  })()
  inflightThumbnails.set(url, pending)
  return pending
}
