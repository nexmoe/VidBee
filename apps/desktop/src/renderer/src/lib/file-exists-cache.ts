import { normalizeSavedFileName } from '../../../shared/utils/download-file'
import type { DownloadRecord } from '../store/downloads'
import { ipcServices } from './ipc'

const MAX_CACHE_ENTRIES = 500
const CACHE_TTL_MS = 30_000

interface CachedFileCheck {
  checkedAt: number
  path: string | null
}

const resolvedFiles = new Map<string, CachedFileCheck>()
const inflightChecks = new Map<string, Promise<string | null>>()

/** Build a stable cache key for an ordered list of file path candidates. */
const cacheKeyFor = (paths: readonly string[]): string => paths.join('\0')

/** Store a resolved file check in a bounded LRU map. */
const rememberFileCheck = (key: string, path: string | null): void => {
  resolvedFiles.delete(key)
  resolvedFiles.set(key, { checkedAt: Date.now(), path })
  if (resolvedFiles.size > MAX_CACHE_ENTRIES) {
    const oldest = resolvedFiles.keys().next().value
    if (oldest !== undefined) {
      resolvedFiles.delete(oldest)
    }
  }
}

/** Return a non-expired cached file resolution synchronously, or undefined on miss. */
export const peekExistingFile = (paths: readonly string[]): string | null | undefined => {
  if (paths.length === 0) {
    return null
  }
  const key = cacheKeyFor(paths)
  const hit = resolvedFiles.get(key)
  if (!hit) {
    return undefined
  }
  if (Date.now() - hit.checkedAt > CACHE_TTL_MS) {
    resolvedFiles.delete(key)
    return undefined
  }
  return hit.path
}

/** Drop cached file-existence entries matching the removed path (or clear all when omitted). */
export const invalidateExistingFileCache = (filePath?: string | null): void => {
  if (!filePath) {
    resolvedFiles.clear()
    return
  }
  for (const [key, entry] of resolvedFiles) {
    if (entry.path === filePath || key.includes(filePath)) {
      resolvedFiles.delete(key)
    }
  }
}

/**
 * Find the first existing local file among candidate paths using a single batched
 * IPC call when available, with renderer-side caching and in-flight deduplication.
 *
 * @param paths Ordered candidate file paths.
 */
export const resolveExistingFile = async (paths: readonly string[]): Promise<string | null> => {
  if (paths.length === 0) {
    return null
  }
  const cached = peekExistingFile(paths)
  if (cached !== undefined) {
    return cached
  }
  const key = cacheKeyFor(paths)
  const inflight = inflightChecks.get(key)
  if (inflight) {
    return inflight
  }
  const pending = (async (): Promise<string | null> => {
    try {
      const fsService = ipcServices.fs as typeof ipcServices.fs & {
        findExistingFile?: (candidates: string[]) => Promise<string | null>
      }
      if (typeof fsService.findExistingFile === 'function') {
        const found = await fsService.findExistingFile([...paths])
        rememberFileCheck(key, found ?? null)
        return found ?? null
      }
      for (const filePath of paths) {
        if (await fsService.fileExists(filePath)) {
          rememberFileCheck(key, filePath)
          return filePath
        }
      }
      rememberFileCheck(key, null)
      return null
    } finally {
      inflightChecks.delete(key)
    }
  })()
  inflightChecks.set(key, pending)
  return pending
}

/**
 * Run a file action against candidate paths until one succeeds.
 *
 * @param paths Ordered candidate file paths.
 * @param operation Async action returning true on success.
 */
export const tryFileOperation = async (
  paths: readonly string[],
  operation: (filePath: string) => Promise<boolean>
): Promise<boolean> => {
  for (const filePath of paths) {
    if (await operation(filePath)) {
      return true
    }
  }
  return false
}

/** Extract a normalized lowercase extension from a saved file name. */
export const getSavedFileExtension = (fileName?: string): string | undefined => {
  const normalized = normalizeSavedFileName(fileName)
  if (!normalized?.includes('.')) {
    return undefined
  }
  return normalized.split('.').pop()?.toLowerCase()
}

/** Resolve the expected file extension for a download or history record. */
export const resolveDownloadExtension = (download: DownloadRecord): string =>
  getSavedFileExtension(download.savedFileName) ??
  download.selectedFormat?.ext?.toLowerCase() ??
  (download.type === 'audio' ? 'mp3' : 'mp4')
