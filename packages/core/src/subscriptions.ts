/** Download kinds supported by subscriptions. */
export type SubscriptionDownloadType = 'video' | 'audio' | 'subtitles'

/** A platform-neutral feed entry. */
export interface SubscriptionFeedItem {
  id: string
  title: string
  url: string
  publishedAt: number | null
  description?: string
  thumbnail?: string
  durationSeconds?: number
}

/** Parsed RSS or Atom feed. */
export interface SubscriptionFeed {
  title: string
  url: string
  link?: string
  description?: string
  image?: string
  items: SubscriptionFeedItem[]
}

interface XmlNode {
  name: string
  attributes: Record<string, string>
  children: XmlNode[]
  text: string
}

/** Decode XML character references without resolving external entities. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
    if (entity[0] !== '#') {
      return named[entity.toLowerCase()] ?? whole
    }
    const code =
      entity[1]?.toLowerCase() === 'x'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10)
    return code > 0 && code <= 0x10_ff_ff && !(code >= 0xd8_00 && code <= 0xdf_ff)
      ? String.fromCodePoint(code)
      : '\ufffd'
  })
}

/** Parse the small XML tree needed for RSS and Atom, without a DOM or entity expansion. */
function readXml(xml: string): XmlNode {
  if (/<!DOCTYPE/i.test(xml)) {
    throw new Error('XML document types are not supported')
  }
  const root: XmlNode = { name: '', attributes: {}, children: [], text: '' }
  const stack = [root]
  const tokens =
    xml.match(
      /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g
    ) ?? []
  if (tokens.join('') !== xml) {
    throw new Error('Invalid XML')
  }
  for (const token of tokens) {
    const current = stack.at(-1) ?? root
    if (token.startsWith('<!--') || token.startsWith('<?')) {
      continue
    }
    if (token.startsWith('<![CDATA[')) {
      current.text += token.slice(9, -3)
      continue
    }
    if (token.startsWith('</')) {
      if (stack.length === 1 || current.name !== token.slice(2, -1).trim().toLowerCase()) {
        throw new Error('Invalid XML closing tag')
      }
      stack.pop()
      const parent = stack.at(-1) ?? root
      parent.text += current.text
      continue
    }
    if (token.startsWith('<')) {
      const match = token.match(/^<([\w:.-]+)([\s\S]*?)(\/?)>$/)
      if (!match) {
        throw new Error('Invalid XML tag')
      }
      const node: XmlNode = { name: match[1].toLowerCase(), attributes: {}, children: [], text: '' }
      for (const attr of match[2].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        node.attributes[attr[1].toLowerCase()] = decodeEntities(attr[2] ?? attr[3] ?? '')
      }
      current.children.push(node)
      if (!match[3]) {
        stack.push(node)
      }
      continue
    }
    current.text += decodeEntities(token)
  }
  if (stack.length !== 1 || root.children.length !== 1) {
    throw new Error('Invalid XML document')
  }
  return root.children[0]
}

/** Find a direct child by its qualified XML name. */
function child(node: XmlNode, ...names: string[]): XmlNode | undefined {
  for (const name of names) {
    const found = node.children.find((entry) => entry.name === name)
    if (found) {
      return found
    }
  }
  return undefined
}

/** Read the textual contents of a node. */
function textOf(node?: XmlNode): string {
  return node?.text.trim() ?? ''
}

/** Resolve a feed link against the downloaded feed URL. */
function absoluteUrl(value: string | undefined, base: string): string | undefined {
  if (!value) {
    return undefined
  }
  try {
    return new URL(value, base).href
  } catch {
    return undefined
  }
}

/** Parse an iTunes duration in seconds or colon-separated clock format. */
export function parseSubscriptionDuration(value: string): number | undefined {
  const parts = value.trim().split(':')
  if (!parts.length || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) {
    return undefined
  }
  if (parts.length > 1 && parts.slice(1).some((part) => Number(part) > 59)) {
    return undefined
  }
  return parts.reduce((total, part) => total * 60 + Number(part), 0)
}

/** Parse RSS 2.0 or Atom XML, including YouTube and podcast extensions. */
export function parseFeedXml(xml: string, feedUrl: string): SubscriptionFeed {
  const root = readXml(xml.replace(/^\uFEFF/, ''))
  const atom = root.name === 'feed'
  const channel = atom ? root : root.name === 'rss' ? child(root, 'channel') : undefined
  if (!channel) {
    throw new Error('Expected an RSS 2.0 or Atom feed')
  }
  const linkFor = (node: XmlNode): string | undefined => {
    const links = node.children.filter((entry) => entry.name === 'link')
    const link = links.find(
      (entry) => !entry.attributes.rel || entry.attributes.rel === 'alternate'
    )
    return absoluteUrl(link?.attributes.href || textOf(link), feedUrl)
  }
  const imageFor = (node: XmlNode): string | undefined => {
    const image = child(node, 'itunes:image', 'media:thumbnail', 'image')
    return absoluteUrl(
      image?.attributes.href || image?.attributes.url || textOf(child(image ?? node, 'url')),
      feedUrl
    )
  }
  const items = channel.children
    .filter((entry) => entry.name === (atom ? 'entry' : 'item'))
    .flatMap((entry): SubscriptionFeedItem[] => {
      const enclosure = child(entry, 'enclosure', 'media:content')
      const url = linkFor(entry) ?? absoluteUrl(enclosure?.attributes.url, feedUrl)
      const id = textOf(child(entry, 'yt:videoid', 'guid', 'id')) || url
      const title = textOf(child(entry, 'title'))
      if (!(id && url && title)) {
        return []
      }
      const date = textOf(child(entry, 'published', 'pubdate', 'updated', 'dc:date'))
      const timestamp = date ? Date.parse(date) : Number.NaN
      const duration = textOf(child(entry, 'itunes:duration', 'media:duration'))
      const group = child(entry, 'media:group')
      return [
        {
          id,
          title,
          url,
          publishedAt: Number.isNaN(timestamp) ? null : timestamp,
          description:
            textOf(
              child(
                entry,
                'description',
                'summary',
                'content:encoded',
                'content',
                'media:description'
              )
            ) ||
            (group ? textOf(child(group, 'media:description')) : '') ||
            undefined,
          thumbnail: imageFor(entry) ?? (group ? imageFor(group) : undefined),
          durationSeconds: duration ? parseSubscriptionDuration(duration) : undefined
        }
      ]
    })
  return {
    title: textOf(child(channel, 'title')),
    url: feedUrl,
    link: linkFor(channel),
    description: textOf(child(channel, 'description', 'subtitle')) || undefined,
    image: imageFor(channel),
    items
  }
}

/** Resolve a channel or feed URL without network access. */
export function resolveSubscriptionFeedUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return ''
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(normalized)
    const host = url.hostname.toLowerCase()
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      const channel = url.pathname.match(/^\/channel\/([\w-]+)\/?$/i)
      if (channel) {
        return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channel[1])}`
      }
      const user =
        url.pathname.match(/^\/(?:user|c)\/([^/]+)\/?$/i) ?? url.pathname.match(/^\/@([^/]+)\/?$/)
      if (user) {
        return `https://www.youtube.com/feeds/videos.xml?user=${encodeURIComponent(user[1])}`
      }
    }
    const bili =
      host === 'space.bilibili.com'
        ? url.pathname.match(/^\/(\d+)/)
        : host === 'bilibili.com' || host.endsWith('.bilibili.com')
          ? url.pathname.match(/^\/(?:space|user)\/(\d+)/)
          : null
    return bili ? `https://rsshub.app/bilibili/user/video/${bili[1]}` : normalized
  } catch {
    return normalized
  }
}

/** Check the same case-insensitive OR keyword rule used by Desktop. */
export function matchesSubscriptionKeywords(
  item: Pick<SubscriptionFeedItem, 'title'>,
  keywords: readonly string[]
): boolean {
  return (
    keywords.length === 0 ||
    keywords.some((keyword) => item.title.toLowerCase().includes(keyword.toLowerCase()))
  )
}

/** Check duration bounds; entries with unknown duration cannot satisfy a specified bound. */
export function matchesSubscriptionDuration(
  item: Pick<SubscriptionFeedItem, 'durationSeconds'>,
  minSeconds?: number,
  maxSeconds?: number
): boolean {
  if (minSeconds === undefined && maxSeconds === undefined) {
    return true
  }
  return (
    item.durationSeconds !== undefined &&
    (minSeconds === undefined || item.durationSeconds >= minSeconds) &&
    (maxSeconds === undefined || item.durationSeconds <= maxSeconds)
  )
}

/** Filter entries using keyword and duration constraints without mutating the input. */
export function filterSubscriptionItems<
  T extends Pick<SubscriptionFeedItem, 'title' | 'durationSeconds'>
>(
  items: readonly T[],
  options: { keywords?: readonly string[]; minSeconds?: number; maxSeconds?: number } = {}
): T[] {
  return items.filter(
    (item) =>
      matchesSubscriptionKeywords(item, options.keywords ?? []) &&
      matchesSubscriptionDuration(item, options.minSeconds, options.maxSeconds)
  )
}
