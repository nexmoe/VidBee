import { scopedLoggers } from '../utils/logger'
import { thumbnailCache } from './thumbnail-cache'

const PREVIEW_TIMEOUT_MS = 4000
const MAX_HTML_BYTES = 65_536
const MAX_PREVIEW_CACHE_ENTRIES = 100
const PREVIEW_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/
const BILIBILI_BVID_RE = /\/video\/(BV[0-9A-Za-z]+)/i
const BILIBILI_AID_RE = /\/video\/av(\d+)/i
const META_TAG_RE = /<meta\b[^>]*>/gi
const LINK_TAG_RE = /<link\b[^>]*>/gi
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const PREVIEW_META_KEYS = [
  'og:image:secure_url',
  'og:image',
  'twitter:image',
  'twitter:image:src'
] as const

const previewCache = new Map<string, string | null>()
const pendingPreviews = new Map<string, Promise<string | null>>()

/**
 * Reject non-HTTP(S) schemes and local/private network hosts before fetching preview metadata.
 */
const isSafePreviewUrl = (parsed: URL): boolean => {
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }
  const host = parsed.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.local') || host === '0.0.0.0') {
    return false
  }
  if (
    host === '::1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return false
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return false
  }
  if (/^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    return false
  }
  return true
}

/**
 * Store a resolved preview URL in a bounded LRU map.
 */
const rememberPreview = (url: string, value: string | null): void => {
  previewCache.delete(url)
  previewCache.set(url, value)
  if (previewCache.size > MAX_PREVIEW_CACHE_ENTRIES) {
    const oldest = previewCache.keys().next().value
    if (oldest !== undefined) {
      previewCache.delete(oldest)
    }
  }
}

/**
 * Normalize protocol-relative or relative image URLs against a page URL.
 */
const normalizeImageUrl = (raw: string, baseUrl: string): string | null => {
  const cleaned = raw.trim().replaceAll('&amp;', '&')
  if (!cleaned) {
    return null
  }
  try {
    const resolved = new URL(cleaned, baseUrl)
    if (!isSafePreviewUrl(resolved)) {
      return null
    }
    return resolved.toString()
  } catch {
    return null
  }
}

/**
 * Extract a deterministic 16:9 thumbnail URL for YouTube video links.
 */
const extractYouTubeThumbnailUrl = (parsed: URL): string | null => {
  const host = parsed.hostname.toLowerCase()
  let videoId: string | null = null

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = parsed.pathname.split('/').find(Boolean) ?? null
  } else if (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  ) {
    if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v')
    } else {
      const segments = parsed.pathname.split('/').filter(Boolean)
      if (
        (segments[0] === 'shorts' || segments[0] === 'live' || segments[0] === 'embed') &&
        segments[1]
      ) {
        videoId = segments[1]
      }
    }
  }

  if (!(videoId && YOUTUBE_VIDEO_ID_RE.test(videoId))) {
    return null
  }
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
}

/**
 * Resolve a Bilibili video cover URL through the public web-interface view endpoint.
 */
const fetchBilibiliThumbnailUrl = async (
  parsed: URL,
  signal: AbortSignal
): Promise<string | null> => {
  const host = parsed.hostname.toLowerCase()
  if (!(host === 'bilibili.com' || host.endsWith('.bilibili.com'))) {
    return null
  }

  const bvidMatch = BILIBILI_BVID_RE.exec(parsed.pathname)
  const aidMatch = BILIBILI_AID_RE.exec(parsed.pathname)
  const query = bvidMatch?.[1]
    ? `bvid=${encodeURIComponent(bvidMatch[1])}`
    : aidMatch?.[1]
      ? `aid=${encodeURIComponent(aidMatch[1])}`
      : null
  if (!query) {
    return null
  }

  const response = await fetch(`https://api.bilibili.com/x/web-interface/view?${query}`, {
    headers: { 'User-Agent': PREVIEW_USER_AGENT },
    signal
  })
  if (!response.ok) {
    return null
  }
  const payload = (await response.json()) as { data?: { pic?: unknown } }
  const pic = typeof payload?.data?.pic === 'string' ? payload.data.pic : null
  if (!pic) {
    return null
  }
  const normalized = pic.startsWith('http://') ? `https://${pic.slice(7)}` : pic
  return normalizeImageUrl(normalized, parsed.toString())
}

/**
 * Parse lowercase HTML tag attributes into a plain lookup record.
 */
const readTagAttributes = (tag: string): Record<string, string> => {
  const attrs: Record<string, string> = {}
  ATTR_RE.lastIndex = 0
  let match = ATTR_RE.exec(tag)
  while (match) {
    const key = match[1]?.toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    if (key) {
      attrs[key] = value
    }
    match = ATTR_RE.exec(tag)
  }
  return attrs
}

/**
 * Extract an OpenGraph, Twitter Card, or image_src thumbnail URL from an HTML head snippet.
 */
const extractHtmlMetaThumbnail = (html: string, baseUrl: string): string | null => {
  const found = new Map<string, string>()

  META_TAG_RE.lastIndex = 0
  let metaMatch = META_TAG_RE.exec(html)
  while (metaMatch) {
    const attrs = readTagAttributes(metaMatch[0])
    const key = (attrs.property ?? attrs.name ?? '').trim().toLowerCase()
    const content = attrs.content?.trim()
    if (key && content && !found.has(key)) {
      found.set(key, content)
    }
    metaMatch = META_TAG_RE.exec(html)
  }

  for (const key of PREVIEW_META_KEYS) {
    const candidate = found.get(key)
    if (candidate) {
      const normalized = normalizeImageUrl(candidate, baseUrl)
      if (normalized) {
        return normalized
      }
    }
  }

  LINK_TAG_RE.lastIndex = 0
  let linkMatch = LINK_TAG_RE.exec(html)
  while (linkMatch) {
    const attrs = readTagAttributes(linkMatch[0])
    if (attrs.rel?.toLowerCase() === 'image_src' && attrs.href) {
      const normalized = normalizeImageUrl(attrs.href, baseUrl)
      if (normalized) {
        return normalized
      }
    }
    linkMatch = LINK_TAG_RE.exec(html)
  }

  return null
}

/**
 * Read up to MAX_HTML_BYTES from a response body until `</head>` is seen.
 */
const readHeadSnippet = async (response: Response): Promise<string> => {
  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }
  const decoder = new TextDecoder()
  let html = ''
  let bytes = 0
  try {
    while (bytes < MAX_HTML_BYTES) {
      const { done, value } = await reader.read()
      if (done || !value) {
        break
      }
      bytes += value.byteLength
      html += decoder.decode(value, { stream: true })
      if (html.toLowerCase().includes('</head>')) {
        break
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return html
}

/**
 * Fetch a page's lightweight preview thumbnail without invoking yt-dlp.
 */
const resolveRemotePreviewImageUrl = async (
  parsed: URL,
  signal: AbortSignal
): Promise<string | null> => {
  const youtubeThumb = extractYouTubeThumbnailUrl(parsed)
  if (youtubeThumb) {
    return youtubeThumb
  }

  const bilibiliThumb = await fetchBilibiliThumbnailUrl(parsed, signal).catch(() => null)
  if (bilibiliThumb) {
    return bilibiliThumb
  }

  const response = await fetch(parsed.toString(), {
    headers: {
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      'User-Agent': PREVIEW_USER_AGENT
    },
    redirect: 'follow',
    signal
  })
  if (!response.ok) {
    return null
  }

  const finalUrl = (() => {
    try {
      const next = new URL(response.url || parsed.toString())
      return isSafePreviewUrl(next) ? next : null
    } catch {
      return null
    }
  })()
  if (!finalUrl) {
    await response.body?.cancel().catch(() => {})
    return null
  }

  // Handle short links (e.g. b23.tv) that redirect directly to a known video URL.
  if (finalUrl.toString() !== parsed.toString()) {
    const redirectedYoutube = extractYouTubeThumbnailUrl(finalUrl)
    if (redirectedYoutube) {
      await response.body?.cancel().catch(() => {})
      return redirectedYoutube
    }
    const redirectedBilibili = await fetchBilibiliThumbnailUrl(finalUrl, signal).catch(() => null)
    if (redirectedBilibili) {
      await response.body?.cancel().catch(() => {})
      return redirectedBilibili
    }
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!(contentType.includes('text/html') || contentType.includes('application/xhtml'))) {
    await response.body?.cancel().catch(() => {})
    return null
  }

  const headHtml = await readHeadSnippet(response)
  return extractHtmlMetaThumbnail(headHtml, finalUrl.toString())
}

/**
 * Resolve a best-effort cached local thumbnail URL for a video link shown in the home composer.
 */
export const resolveUrlPreviewThumbnail = async (
  rawUrl: string | null | undefined,
  getProxy: () => string = () => ''
): Promise<string | null> => {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (!isSafePreviewUrl(parsed)) {
    return null
  }

  const normalizedUrl = parsed.toString()
  const readProxy = (): string => getProxy().trim()
  const cacheKey = `${readProxy()}\0${normalizedUrl}`
  if (previewCache.has(cacheKey)) {
    return previewCache.get(cacheKey) ?? null
  }
  const existing = pendingPreviews.get(cacheKey)
  if (existing) {
    return existing
  }

  const task = (async (): Promise<string | null> => {
    try {
      const imageUrl = await resolveRemotePreviewImageUrl(
        parsed,
        AbortSignal.timeout(PREVIEW_TIMEOUT_MS)
      )
      const currentProxy = readProxy()
      const currentCacheKey = `${currentProxy}\0${normalizedUrl}`
      if (!imageUrl) {
        rememberPreview(currentCacheKey, null)
        return null
      }
      const cached = await thumbnailCache.getThumbnailUrl(imageUrl, currentProxy)
      rememberPreview(currentCacheKey, cached)
      return cached
    } catch (error) {
      scopedLoggers.thumbnail.debug('URL preview thumbnail lookup skipped:', normalizedUrl, error)
      rememberPreview(`${readProxy()}\0${normalizedUrl}`, null)
      return null
    } finally {
      pendingPreviews.delete(cacheKey)
    }
  })()

  pendingPreviews.set(cacheKey, task)
  return task
}
