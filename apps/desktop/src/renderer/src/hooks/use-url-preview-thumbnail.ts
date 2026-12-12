import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import { ipcServices } from '../lib/ipc'
import { downloadsArrayAtom } from '../store/downloads'
import { useCachedThumbnail } from './use-cached-thumbnail'

const PREVIEW_DEBOUNCE_MS = 250
const MAX_RENDERER_PREVIEW_CACHE = 100

const resolvedPreviewCache = new Map<string, string | null>()

/**
 * Store a resolved preview thumbnail in a bounded renderer cache.
 */
const rememberPreview = (url: string, thumbnail: string | null): void => {
  resolvedPreviewCache.delete(url)
  resolvedPreviewCache.set(url, thumbnail)
  if (resolvedPreviewCache.size > MAX_RENDERER_PREVIEW_CACHE) {
    const oldest = resolvedPreviewCache.keys().next().value
    if (oldest !== undefined) {
      resolvedPreviewCache.delete(oldest)
    }
  }
}

/**
 * Resolve a best-effort cached video thumbnail for a single URL in the home composer.
 */
export const useUrlPreviewThumbnail = (url: string | null): string | null => {
  const normalizedUrl = url?.trim() || null
  const downloads = useAtomValue(downloadsArrayAtom)

  const existingLibraryThumbnail = useMemo(() => {
    if (!normalizedUrl) {
      return undefined
    }
    return downloads.find((item) => item.url.trim() === normalizedUrl && item.thumbnail)?.thumbnail
  }, [downloads, normalizedUrl])

  const cachedLibraryThumbnail = useCachedThumbnail(existingLibraryThumbnail)
  const [fetched, setFetched] = useState<{ url: string; src: string | null } | null>(null)

  useEffect(() => {
    if (!normalizedUrl || existingLibraryThumbnail) {
      return
    }
    if (resolvedPreviewCache.has(normalizedUrl)) {
      setFetched({ url: normalizedUrl, src: resolvedPreviewCache.get(normalizedUrl) ?? null })
      return
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      void ipcServices.thumbnail
        .getUrlPreviewThumbnail(normalizedUrl)
        .then((src) => {
          const next = src ?? null
          rememberPreview(normalizedUrl, next)
          if (!cancelled) {
            setFetched({ url: normalizedUrl, src: next })
          }
        })
        .catch(() => {
          rememberPreview(normalizedUrl, null)
          if (!cancelled) {
            setFetched({ url: normalizedUrl, src: null })
          }
        })
    }, PREVIEW_DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [existingLibraryThumbnail, normalizedUrl])

  if (!normalizedUrl) {
    return null
  }
  if (existingLibraryThumbnail) {
    return cachedLibraryThumbnail ?? null
  }
  if (resolvedPreviewCache.has(normalizedUrl)) {
    return resolvedPreviewCache.get(normalizedUrl) ?? null
  }
  return fetched?.url === normalizedUrl ? fetched.src : null
}
