import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { setImmediate, setTimeout as waitForTimer } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { MessageChannel as NativeMessageChannel } from 'node:worker_threads'
import * as S from 'effect/Schema'
import * as Tracer from 'effect/Tracer'
import type { IpcRenderer } from 'electron'
import { Window } from 'happy-dom'
import type { SubscriptionRule } from '../src/shared/types/index.js'
import { observe, ScenarioOutput } from './RendererI4BindingOutput.model.js'

const scenario = process.argv[2]
const weakThumbnailScenarios = [
  { name: 'app-thumbnail-false', value: false },
  { name: 'app-thumbnail-zero', value: 0 },
  { name: 'app-thumbnail-nan', value: Number.NaN }
]
const weakThumbnail = weakThumbnailScenarios.find(
  ({ name }) => scenario === name || scenario === `${name}-base`
)
const selectedApp =
  (weakThumbnail !== undefined && scenario === weakThumbnail.name) ||
  scenario === 'app-selection' ||
  scenario === 'app-deeplink' ||
  scenario === 'app-video' ||
  scenario === 'app-files' ||
  scenario === 'app-social' ||
  scenario === 'app-settings'
const settingsScenario = scenario === 'app-settings' || scenario === 'app-settings-base'
const socialScenario = scenario === 'app-social' || scenario === 'app-social-base'
const filesScenario = scenario === 'app-files' || scenario === 'app-files-base'
const videoScenario = scenario === 'app-video' || scenario === 'app-video-base'
const selectionScenario = scenario === 'app-selection' || scenario === 'app-selection-base'
// The selected capture page mounted through the whole renderer graph (lane I4c).
const captureSelected = scenario === 'capture-selected'
const deeplinkScenario = scenario === 'app-deeplink' || scenario === 'app-deeplink-base'
const outputPath = process.argv[3]
assert(outputPath)
assert.equal(process.env.NODE_ENV, 'development')
assert.equal(import.meta.env.MODE, 'development')
assert.equal(import.meta.env.DEV, true)
assert.equal(import.meta.env.PROD, false)

const rootModuleUrl = new URL(import.meta.url)
const dist = rootModuleUrl.href.slice(0, rootModuleUrl.href.lastIndexOf('/') + 1)
const browser = new Window({
  url:
    deeplinkScenario || videoScenario
      ? 'https://renderer.invalid/#/about'
      : 'https://renderer.invalid/#/',
  settings: {
    device: { prefersReducedMotion: 'reduce' },
    enableCSSFileLoading: true,
    disableJavaScriptEvaluation: true,
    fetch: {
      interceptor: {
        beforeAsyncRequest: ({ request, window }) => {
          const asset = new URL(request.url)
          assert(asset.href.startsWith(dist), `Unexpected browser request ${asset.href}`)
          return Promise.resolve(
            new window.Response(readFileSync(fileURLToPath(asset), 'utf8'), {
              headers: { 'content-type': 'text/css' }
            })
          )
        }
      }
    }
  }
})
const hostDocument = browser.document
// Happy DOM has no compositor. Expose the browser library's JS frame path.
Reflect.deleteProperty(browser.Element.prototype, 'animate')
let frameNow = 0
let frameId = 0
const frameTasks: Array<{ readonly id: number; readonly callback: FrameRequestCallback }> = []
const requestFrame = (callback: FrameRequestCallback) => {
  const id = ++frameId
  frameTasks.push({ id, callback })
  return id
}
const cancelFrame = (id: number) => {
  const index = frameTasks.findIndex((frame) => frame.id === id)
  if (index >= 0) {
    frameTasks.splice(index, 1)
  }
}
Object.defineProperty(globalThis.performance, 'now', { value: () => frameNow })
let intervalNow = 0
let intervalId = 0
const intervals: Array<{
  readonly id: number
  readonly period: number
  readonly run: () => void
  next: number
}> = []
const setBrowserInterval = (
  callback: (...args: unknown[]) => void,
  delay = 0,
  ...args: unknown[]
) => {
  const id = ++intervalId
  const period = Math.max(1, delay)
  intervals.push({ id, period, next: intervalNow + period, run: () => callback(...args) })
  return id
}
const clearBrowserInterval = (id: number) => {
  const index = intervals.findIndex((interval) => interval.id === id)
  if (index >= 0) {
    intervals.splice(index, 1)
  }
}
const advanceBrowserIntervals = (elapsed: number) => {
  const end = intervalNow + elapsed
  while (true) {
    const interval = intervals.toSorted((left, right) => left.next - right.next)[0]
    if (interval === undefined || interval.next > end) {
      break
    }
    intervalNow = interval.next
    interval.next += interval.period
    interval.run()
  }
  intervalNow = end
}
Object.assign(browser, {
  requestAnimationFrame: requestFrame,
  cancelAnimationFrame: cancelFrame,
  setInterval: setBrowserInterval,
  clearInterval: clearBrowserInterval
})
// React's browser act implementation allocates MessageChannels for its turns.
// The child owns their Node handles independently of document-owned resources.
const channelsForTurns: NativeMessageChannel[] = []
class BrowserMessageChannel extends NativeMessageChannel {
  constructor() {
    super()
    channelsForTurns.push(this)
  }
}
Object.assign(browser, { MessageChannel: BrowserMessageChannel })
const dimensions = { width: 1024, height: 768 }
Object.defineProperties(browser.HTMLElement.prototype, {
  offsetWidth: { configurable: true, get: () => dimensions.width },
  offsetHeight: { configurable: true, get: () => dimensions.height },
  clientWidth: { configurable: true, get: () => dimensions.width },
  clientHeight: { configurable: true, get: () => dimensions.height },
  getBoundingClientRect: {
    configurable: true,
    value: () => new browser.DOMRect(0, 0, dimensions.width, dimensions.height)
  }
})
hostDocument.body.innerHTML = '<div id="root"></div>'

for (const key of [
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLDivElement',
  'HTMLImageElement',
  'HTMLFormElement',
  'HTMLLabelElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLOptionElement',
  'DOMException',
  'SVGElement',
  'Node',
  'NodeFilter',
  'Event',
  'EventTarget',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'PointerEvent',
  'MutationObserver',
  'ResizeObserver',
  'IntersectionObserver',
  'DOMParser',
  'DOMRect',
  'CSS',
  'Document',
  'DocumentFragment',
  'Range',
  'Text'
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(browser, key) })
}
Object.assign(globalThis, {
  window: browser,
  self: browser,
  IS_REACT_ACT_ENVIRONMENT: true,
  MessageChannel: BrowserMessageChannel,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: requestFrame,
  cancelAnimationFrame: cancelFrame,
  matchMedia: browser.matchMedia.bind(browser),
  addEventListener: browser.addEventListener.bind(browser),
  removeEventListener: browser.removeEventListener.bind(browser),
  dispatchEvent: browser.dispatchEvent.bind(browser),
  scrollTo: browser.scrollTo.bind(browser),
  fetch: (url: unknown) => Promise.reject(new Error(`Unexpected renderer fetch: ${String(url)}`))
})

const document = globalThis.document
let seed = 134_329
const random = () => {
  seed = (seed * 48_271) % 2_147_483_647
  return seed / 2_147_483_647
}
const milliseconds = 1_761_234_567_000
const NativeDate = Date
globalThis.Date = new Proxy(NativeDate, {
  apply: () => new NativeDate(milliseconds).toString(),
  construct: (dateClass, args) =>
    Reflect.construct(dateClass, args.length === 0 ? [milliseconds] : args),
  get: (target, key) => (key === 'now' ? () => milliseconds : Reflect.get(target, key))
})
browser.Date = Date
Math.random = random
process.hrtime.bigint = () => BigInt(milliseconds) * 1_000_000n

const trace: S.Json[] = []
const record = (label: string, ...items: readonly unknown[]) => {
  trace.push([label, ...items.map((item) => observe(item))])
}

const makeSpan = Tracer.nativeTracer.span.bind(Tracer.nativeTracer)
const spans: Tracer.Span[] = []
Tracer.nativeTracer.span = (options) => {
  const span = makeSpan(options)
  spans.push(span)
  return span
}

const native = new EventEmitter()
const ids = new WeakMap<object, number>()
const callbackId = (callback: object) => {
  const existing = ids.get(callback)
  if (existing !== undefined) {
    return existing
  }
  const id = nextCallback++
  ids.set(callback, id)
  return id
}
let nextCallback = 1
const subscribe = (channel: string, callback: (...args: unknown[]) => void) => {
  record('listen', channel, callbackId(callback))
  return native.on(channel, callback)
}
const unsubscribe = (channel: string, callback: (...args: unknown[]) => void) => {
  record('remove', channel, callbackId(callback))
  return native.removeListener(channel, callback)
}
const emit = (channel: string, ...args: readonly unknown[]) => {
  record('deliver', channel, native.listenerCount(channel), args)
  native.emit(channel, undefined, ...args)
}

const historyRequests: ReturnType<typeof Promise.withResolvers<readonly unknown[]>>[] = []
const legacyActiveReads: Array<{
  readonly args: readonly unknown[]
  readonly reply: ReturnType<typeof Promise.withResolvers<readonly unknown[]>>
}> = []
const playlistRequests: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
const hydrationRequests: ReturnType<typeof Promise.withResolvers<unknown>>[] = []
const hydrationIds: unknown[] = []
const downloadNotifications: unknown[] = []
const legacyIconStates: unknown[] = []
let clipboardFixturePaths: string[] = []
let legacyClipboardReads = 0
const thumbSource = 'https://fixtures.invalid/held-image.jpg'
const thumbLocal = 'vidbee://thumbnails/held-image.jpg'
let imageRequests = Promise.withResolvers<string>()
const legacyThumbnailCalls: unknown[][] = []
const selectedThumbnailRequests: Incoming[] = []
const retryRequests: Array<{
  id: unknown
  reply: ReturnType<typeof Promise.withResolvers<boolean>>
}> = []
const positionalRowActions: Array<{
  channel: string
  args: readonly unknown[]
  reply: ReturnType<typeof Promise.withResolvers<boolean>>
}> = []
const legacyCancelAllCalls: unknown[][] = []
const cancelAllReply = Promise.withResolvers<unknown>()
let cookieHealthReady = false
const activity = {
  id: 'observed-download',
  title: 'Queued from native',
  url: 'https://www.youtube.com/watch?v=fixture',
  type: 'video' as const,
  status: 'pending' as const,
  createdAt: milliseconds
}
const lateActivity = { ...activity, id: 'terminal-after-remount', title: 'Terminal after remount' }
const transcriptFixture = {
  downloadTaskId: activity.id,
  error: null,
  listState: 'running',
  record: null,
  sourceFilePath: null,
  stage: null,
  transcriptId: null,
  transcriptionTaskId: 'transcribing',
  updatedAt: 3
}
const transcriptSegment = {
  id: 'fixture-segment',
  startMs: 0,
  endMs: 1000,
  text: 'One committed caption',
  speakerId: null,
  sortIndex: 0
}
const historyRow = (id: string) => ({
  ...activity,
  id,
  title: id,
  status: 'completed',
  downloadedAt: milliseconds,
  completedAt: milliseconds
})
const rowDirectory = '/fixture/row-actions'
const recordedRowPath = '/fixture/recorded-but-missing.mp4'
const fallbackRowPath = `${rowDirectory}/matched.mp4`
const collectionDirectory = '/fixture/social-collection'
const posterPath = 'vidbee://thumbnails/poster.jpg'
const rowLegacyCalls: Array<readonly [string, readonly unknown[]]> = []
const storedLogRow = 'mounted-persisted-log'
const storedLog = '[fixture] Persisted downloader output'
const storedLogReply = Promise.withResolvers<{ ytDlpLog: string }>()
const deleteRowFile = Promise.withResolvers<boolean>()
const removeRowRecord = Promise.withResolvers<boolean>()
const failSelectedRemoval = Promise.withResolvers<number>()
const removeSelectedRows = Promise.withResolvers<number>()
const failedRemovalMessage = 'Fixture history write rejected'
let selectedRemovalAttempts = 0
const removePlaylistRows = Promise.withResolvers<number>()
const openRowSource = Promise.withResolvers<boolean>()
const getRowFileResult = (path: unknown) => path === fallbackRowPath
const rowFileProcedures = [
  { tag: 'Files.FileExists', channel: 'fs.fileExists' },
  { tag: 'Files.OpenFile', channel: 'fs.openFile' },
  { tag: 'Files.OpenFileLocation', channel: 'fs.openFileLocation' },
  { tag: 'Files.CopyFileToClipboard', channel: 'fs.copyFileToClipboard' },
  { tag: 'Files.DeleteFile', channel: 'fs.deleteFile' },
  { tag: 'History.RemoveHistoryItem', channel: 'history.removeHistoryItem' },
  { tag: 'History.RemoveHistoryItems', channel: 'history.removeHistoryItems' },
  { tag: 'History.RemoveHistoryByPlaylistId', channel: 'history.removeHistoryByPlaylistId' },
  { tag: 'Thumbnail.GetLocalPoster', channel: 'thumbnail.getLocalPoster' }
]
const rowFileReply = (tag: string, first: unknown) => {
  if (tag === 'Files.FileExists') {
    return getRowFileResult(first)
  }
  if (tag === 'Files.DeleteFile') {
    return first === fallbackRowPath ? deleteRowFile.promise : true
  }
  if (tag === 'History.RemoveHistoryItem') {
    return first === 'file-actions-row' ? removeRowRecord.promise : true
  }
  if (tag === 'History.RemoveHistoryItems') {
    return ++selectedRemovalAttempts === 1
      ? failSelectedRemoval.promise
      : removeSelectedRows.promise
  }
  if (tag === 'History.RemoveHistoryByPlaylistId') {
    return removePlaylistRows.promise
  }
  if (tag === 'Thumbnail.GetLocalPoster') {
    return posterPath
  }
  return first === fallbackRowPath || first === collectionDirectory
}
const legacyTranscriptImports: unknown[] = []
const transcriptImportResult = { imported: [], rejected: [] }
const transcriptExports: unknown[][] = []
const savedText = '/fixture/exported.txt'
const textSaveReplies = [null, { path: savedText }]
const legacyTextSaves: unknown[][] = []
const revealCalls: unknown[][] = []
const settingsUser = {
  id: 'fixture-account+desktop',
  name: 'Fixture Desktop Account',
  email: 'desktop@renderer.invalid',
  image: null
}
const pricingUrl = 'http://localhost:4321/pricing/?from=desktop&account=fixture-account%2Bdesktop'
const pricingReply = Promise.withResolvers<boolean>()
const skill = {
  name: 'Fixture skill',
  content: 'Fixture prompt body',
  description: 'Fixture skill description',
  createdAt: 1,
  updatedAt: 1,
  sortOrder: 0,
  isPreset: false
}
const skillDocument = '---\nname: Fixture skill\n---\n\nExported skill body\n'
const skillRead = Promise.withResolvers<string>()
const skillSave = Promise.withResolvers<{ path: string }>()
const skillReads: unknown[][] = []
const agentThreadId = 'mounted-export-thread'
const agentFilePath = '/fixture/agent file.mp4'
const agentReplyText =
  'Fixture agent reply with [local media](/fixture/agent%20file.mp4), [empty target](), ' +
  '[relative media](clip.mp4) and [network file](file://fixture.invalid/shared.mp4).'
const agentThread = {
  id: agentThreadId,
  downloadId: 'agent-workspace',
  promptId: 'chat',
  leafId: 'mounted-export-reply',
  seq: 1,
  messages: [
    {
      id: 'mounted-export-reply',
      parentId: null,
      runId: null,
      role: 'assistant',
      text: agentReplyText,
      thinking: '',
      thinkingMs: 0,
      createdAt: milliseconds
    }
  ],
  runs: [],
  artifacts: []
}
const agentMarkdownSaves = [
  Promise.withResolvers<null>(),
  Promise.withResolvers<{ path: string }>()
]
const agentPdfSaves = [Promise.withResolvers<null>(), Promise.withResolvers<{ path: string }>()]
const legacyPdfSaves: unknown[][] = []
const legacyAgentFileOpens: unknown[][] = []
const agentFileOpens = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()]
const sharePng = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 128, 255)
const captureShareReply = Promise.withResolvers<Uint8Array>()
const saveImageReply = Promise.withResolvers<{ path: string }>()
const saveSplitReply = Promise.withResolvers<{ path: string; count: number }>()
const nativeShareReply = Promise.withResolvers<boolean>()
const legacyImageSaves: unknown[][] = []
const legacySplitSaves: unknown[][] = []
const legacyNativeShares: unknown[][] = []
let agentRouteMounted = false
let holdInitialDownloadWatch = settingsScenario
let installInitialDownloadWatch: (() => void) | undefined
let nextAgentMarkdownSave = 0
let nextAgentPdfSave = 0
let nextAgentFileOpen = 0
const nextMarkdownReply = () => {
  const pending = agentMarkdownSaves[nextAgentMarkdownSave++]
  assert(pending, 'The two mounted Markdown actions have separate native results')
  return pending.promise
}
const nextPdfReply = () => {
  const pending = agentPdfSaves[nextAgentPdfSave++]
  assert(pending, 'The two mounted PDF actions have separate native results')
  return pending.promise
}
const nextFileOpenReply = () => {
  const pending = agentFileOpens[nextAgentFileOpen++]
  assert(pending, 'Each mounted local-file click has its own native result')
  return pending.promise
}
const legacyPlayerCalls: unknown[][] = []
const exportSource = '/fixture/export-source.mp4'
const exportedVideo = '/fixture/exported.mp4'
const attachment = { playablePath: 'vidbee://media/export-source.mp4' }
let exportReply = Promise.withResolvers<unknown>()
const exceptionCalls: Array<readonly [string, readonly unknown[]]> = []
const legacyCapabilityExceptions = [
  'fs.openExternal',
  'browserCookies.inspectCookieHealth',
  'download.downloadFanslyProfile',
  'download.getVideoInfo',
  'download.getVideoInfoWithCommand'
]
const shortPlaylistUrl = 'https://vm.tiktok.com/fixture/'
const supersededPlaylistUrl = 'https://www.youtube.com/playlist?list=PLSupersededFixture'
const currentPlaylistUrl = 'https://www.youtube.com/playlist?list=PLCurrentFixture'
const positionalResolveCalls: unknown[][] = []
const positionalDirectoryCalls: unknown[][] = []
const positionalPlaylistReads: unknown[][] = []
const settingsDirectory = '/fixture/settings-output'
const singleVideoDirectory = '/fixture/single-video-output'
const instagramDirectory = '/fixture/instagram-output'
const directoryReplies: Array<string | null> = [
  null,
  '/fixture/playlist-output',
  null,
  settingsDirectory
]
if (videoScenario) {
  directoryReplies.splice(
    0,
    directoryReplies.length,
    null,
    singleVideoDirectory,
    null,
    instagramDirectory
  )
}
const positionalPlaylistStarts: Array<{
  options: unknown
  reply: ReturnType<typeof Promise.withResolvers<unknown>>
}> = []
const playlistInfo = {
  id: 'fixture-playlist',
  title: 'Selected fixture playlist',
  entries: [
    { id: 'fixture-member', title: 'Fixture playlist member', url: activity.url, index: 1 }
  ],
  entryCount: 1
}
const listedInstagram = 'fixture_instagram'
const instagramUrl = `https://www.instagram.com/${listedInstagram}/`
const instagramInspectionId = 'instagram-inspection'
const instagramItem = {
  id: 'saved-instagram-item',
  url: 'https://www.instagram.com/p/fixture/',
  title: 'Instagram item kept after stop',
  assetCount: 2
}
const instagramInspection = {
  inspectionId: instagramInspectionId,
  expiresAt: milliseconds + 60_000,
  complete: true,
  profile: { username: listedInstagram, profileUrl: instagramUrl },
  totalSourceCount: 0,
  totalAssetCount: 0,
  categories: [{ category: 'posts', state: 'unscanned', sourceCount: 0, assetCount: 0 }]
}
const mappedInstagram = Promise.withResolvers<unknown>()
const instagramStarts = Promise.withResolvers<unknown>()
const legacyInstagramCalls: unknown[][] = []
let instagramMapping = false
const inspectInstagram = (categories: unknown) => {
  if (Array.isArray(categories) && categories.length > 0) {
    instagramMapping = true
    return mappedInstagram.promise
  }
  return Promise.resolve(
    instagramMapping
      ? { ...instagramInspection, mapping: { category: 'posts', state: 'running' } }
      : instagramInspection
  )
}
const listedFansly = 'fixture_fansly'
const listedOnlyFans = 'fixture-onlyfans'
const listedSocial = 'fixture-social'
const historySocialUrls = [
  'https://x.com/fixture-social/status/81',
  'https://x.com/fixture-social/status/82'
]
const historyChatId = '544'
const historyChatUrl = `https://onlyfans.com/my/chats/chat/${historyChatId}`
const profileListRoutes = [
  {
    legacy: 'download.listInstagramProfiles',
    procedure: 'Downloads.ListInstagramProfiles',
    reply: [
      {
        inspectionId: instagramInspectionId,
        profile: {
          username: listedInstagram,
          profileUrl: instagramUrl
        },
        totalSourceCount: 1,
        totalAssetCount: 2
      }
    ]
  },
  {
    legacy: 'download.listFanslyProfiles',
    procedure: 'Downloads.ListFanslyProfiles',
    reply: [
      {
        username: listedFansly,
        profileUrl: `https://fansly.com/${listedFansly}`,
        state: 'complete',
        updatedAt: milliseconds,
        pages: 1,
        items: []
      }
    ]
  },
  {
    legacy: 'download.listOnlyFansProfiles',
    procedure: 'Downloads.ListOnlyFansProfiles',
    reply: [
      {
        username: listedOnlyFans,
        profileUrl: `https://onlyfans.com/${listedOnlyFans}`,
        ...(filesScenario ? { linkedChatId: historyChatId } : {}),
        state: 'complete',
        updatedAt: milliseconds,
        pages: 1,
        items: []
      }
    ]
  },
  {
    legacy: 'download.listSocialProfiles',
    procedure: 'Downloads.ListSocialProfiles',
    reply: [
      {
        profileUrl: `https://x.com/${listedSocial}`,
        platform: 'x',
        owner: listedSocial,
        categories: filesScenario
          ? {
              posts: {
                state: 'complete',
                items: historySocialUrls.map((url, index) => ({
                  id: String(index + 1),
                  url,
                  author: listedSocial,
                  images: 0,
                  videos: 1
                }))
              }
            }
          : {},
        updatedAt: milliseconds
      }
    ]
  }
]
let showSavedProfiles = filesScenario
const legacyProfileLists: unknown[][] = []
const browserProfileRoutes = [
  {
    username: listedFansly,
    url: `https://fansly.com/${listedFansly}/media`,
    command: 'Downloads.FanslyProfileCommand',
    commandChannel: 'download.fanslyProfileCommand',
    enqueue: 'Downloads.DownloadFanslyProfile',
    enqueueChannel: 'download.downloadFanslyProfile',
    itemId: '101'
  },
  {
    username: listedOnlyFans,
    url: `https://onlyfans.com/${listedOnlyFans}`,
    command: 'Downloads.OnlyFansProfileCommand',
    commandChannel: 'download.onlyFansProfileCommand',
    enqueue: 'Downloads.DownloadOnlyFansProfile',
    enqueueChannel: 'download.downloadOnlyFansProfile',
    itemId: '102'
  }
]
const browserProfileReply = ({ username, url, itemId }: (typeof browserProfileRoutes)[number]) => ({
  username,
  profileUrl: url,
  state: 'complete',
  updatedAt: milliseconds,
  pages: 1,
  items: [{ id: itemId, postId: '701', category: 'photos', state: 'available', downloaded: false }]
})
const rawBrowserProfileCalls: Array<readonly [string, readonly unknown[]]> = []
const rawBrowserProfileStarts: ReturnType<typeof Promise.withResolvers<{ count: number }>>[] = []
const mediaUrl = 'https://www.tiktok.com/@fixture/video/600'
const collectionUrl = 'https://www.tiktok.com/@fixture'
const tiktokProfile = {
  profileUrl: collectionUrl,
  platform: 'tiktok',
  owner: 'fixture',
  categories: Object.fromEntries(
    ['posts', 'reposts', 'stories', 'likes', 'saved'].map((key) => [
      key,
      { state: 'unscanned', items: [] }
    ])
  ),
  updatedAt: milliseconds
}
const mappedUrl = 'https://x.com/fixture_mapped'
const mappedCategory = 'tweets'
const mappedItem = {
  id: '601',
  url: `${mappedUrl}/status/601`,
  author: 'fixture_mapped',
  title: 'Mounted mapped post',
  images: 1,
  videos: 0
}
const mappedProfile = {
  profileUrl: mappedUrl,
  platform: 'x',
  owner: mappedItem.author,
  categories: { [mappedCategory]: { state: 'partial', items: [mappedItem] } },
  updatedAt: milliseconds
}
const inspectMediaReply = Promise.withResolvers<unknown>()
const openMappedLogin = Promise.withResolvers<void>()
const downloadMediaReply = Promise.withResolvers<unknown>()
const downloadMappedReply = Promise.withResolvers<{ count: number }>()
const socialProcedures = [
  {
    name: 'InspectSocialMedia',
    channel: 'download.inspectSocialMedia',
    reply: () => inspectMediaReply.promise
  },
  {
    name: 'DownloadSocialMedia',
    channel: 'download.downloadSocialMedia',
    reply: () => downloadMediaReply.promise
  },
  { name: 'GetSocialProfile', channel: 'download.getSocialProfile', reply: () => mappedProfile },
  {
    name: 'OpenSocialProfileLogin',
    channel: 'download.openSocialProfileLogin',
    reply: () => openMappedLogin.promise
  },
  {
    name: 'MapSocialProfile',
    channel: 'download.mapSocialProfile',
    reply: () => ({
      ...mappedProfile,
      categories: { [mappedCategory]: { state: 'mapping', items: [mappedItem] } }
    })
  },
  { name: 'StopSocialProfile', channel: 'download.stopSocialProfile', reply: () => mappedProfile },
  {
    name: 'DownloadSocialProfileItems',
    channel: 'download.downloadSocialProfileItems',
    reply: () => downloadMappedReply.promise
  }
]
const legacySocialCalls: Array<readonly [string, readonly unknown[]]> = []
const subscriptionDirectory = '/fixture/subscription-output'
const rssDocs = 'https://vidbee.org/docs/rss/?utm_source=vidbee-desktop&utm_medium=app'
const subscriptionDownloads = [
  {
    id: 'feed-entry-1',
    url: mediaUrl,
    title: 'Fixture feed event',
    addedToQueue: true,
    downloadId: 'feed-downloaded'
  },
  {
    id: 'feed-entry-2',
    url: 'invalid fixture feed URL',
    title: 'Fixture invalid feed link',
    addedToQueue: false
  }
]
const subscriptionRule: SubscriptionRule = {
  id: 'mounted-rss-subscription',
  title: 'Fixture RSS channel',
  sourceUrl: 'https://example.test/channel',
  feedUrl: 'https://example.test/channel/rss',
  platform: 'custom',
  sourceKind: 'feed',
  status: 'up-to-date',
  keywords: [],
  tags: [],
  categories: [],
  onlyDownloadLatest: false,
  autoDownload: false,
  enabled: true,
  createdAt: milliseconds,
  updatedAt: milliseconds,
  items: subscriptionDownloads.map((item) => ({ ...item, publishedAt: milliseconds }))
}
const rssDocsReplies = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()]
let rssDocsOpened = 0
if (socialScenario) {
  directoryReplies.splice(0, directoryReplies.length, null, subscriptionDirectory)
}
let legacyPlaylistCalls = 0
let cookieConnectionReads = 0
let holdCookiePolls = false
const pickedMedia = ['/fixture/from-picker.mov', '/fixture/from-picker.wav']
const mediaPickerReplies = [[], pickedMedia]
const legacyMediaPicks: unknown[][] = []
const validCookiePath = '/fixture/cookies.txt'
const invalidCookiePath = '/fixture/cookies.sqlite'
const settingsConfigPath = '/fixture/yt-dlp.conf'
const filePickerReplies: Array<string | null> = [
  null,
  settingsConfigPath,
  null,
  '',
  invalidCookiePath,
  validCookiePath
]
const legacyFilePicks: unknown[][] = []
const legacyCookieValidations: unknown[][] = []
const legacyBrowserProfiles: unknown[][] = []
const legacyProfileValidations: unknown[][] = []
const chromeProfile = '/fixture/chrome/Default'
const firefoxProfile = '/fixture/firefox/default'
const unknownBrowser = 'unknown-fixture-browser'
const portableProfile = '/fixture/portable-profile'
const missingProfile = '/fixture/missing-profile'
const detectProfile = (browser: unknown) => {
  if (browser === 'chrome') {
    return chromeProfile
  }
  if (browser === 'firefox') {
    return firefoxProfile
  }
  return ''
}
const validateProfile = (profile: unknown) =>
  [chromeProfile, firefoxProfile, portableProfile].some((path) => path === profile)
    ? { valid: true }
    : { valid: false, reason: 'pathNotFound' }
const legacyPrivacySettingsCalls: unknown[][] = []
const privacySettingsReplies = [false, true, false]
let holdVideoMetadata = false
const videoMetadataReads: Array<{
  readonly url: unknown
  readonly reply: ReturnType<typeof Promise.withResolvers<unknown>>
}> = []
const legacyVideoStarts: unknown[][] = []
let legacyVideoStartReply = Promise.withResolvers<boolean>()
let cookieHealthNeedsPermission = false
const cookieGuideUrl = 'https://vidbee.org/docs/cookies/?utm_source=vidbee-desktop&utm_medium=app'
const cookieGuideReply = Promise.withResolvers<boolean>()
const cookieValidation = (path: unknown) =>
  path === validCookiePath ? { valid: true } : { valid: false, reason: 'sqlite' }
const cookiePolls: Array<(connected: boolean) => void> = []
const cookieConnection = (connected: boolean) => ({
  connected,
  sites: connected ? [{ id: 'youtube', label: 'YouTube', expired: false }] : [],
  sources: extensionSources
})
const primaryExtension = { id: 'primary-fixture', browser: 'chrome', connected: true, sites: [] }
const offlineExtension = { id: 'offline-fixture', browser: 'firefox', connected: false, sites: [] }
let extensionSources: (typeof primaryExtension)[] = []
let extensionConnected = false
const legacyCookieMutations: unknown[][] = []
const updateExtensionSources = (ids: unknown[]) => {
  extensionSources = ids.map((id) => {
    const source = extensionSources.find((entry) => entry.id === id)
    assert(source, 'Only displayed fixture sources may be changed')
    return source
  })
  return cookieConnection(extensionConnected)
}
const legacyInvoke = (channel: string, ...args: readonly unknown[]): Promise<unknown> => {
  record('invoke', channel, args)
  const result = (() => {
    if (settingsScenario) {
      switch (channel) {
        case 'account.getOverview':
          return Promise.resolve({
            credits: null,
            invitationOverview: null,
            reservations: [],
            invitedUsers: { items: [], nextCursor: null },
            giftedCreditRecords: { items: [], nextCursor: null }
          })
        case 'fs.openExternal':
          exceptionCalls.push([channel, args])
          return pricingReply.promise
        case 'ai.exportSkillDocument':
          skillReads.push([...args])
          return skillRead.promise
        case 'ai.getAgentThread':
          assert.deepEqual(args, [
            {
              downloadId: agentThread.downloadId,
              promptId: agentThread.promptId,
              threadId: agentThreadId
            }
          ])
          return Promise.resolve(agentThread)
        case 'ai.getAgentEvents':
          return Promise.resolve({ snapshot: agentThread })
        case 'ai.getAgentThinkingOptions':
          return Promise.resolve(null)
        case 'fs.openFile':
          legacyAgentFileOpens.push([...args])
          return nextFileOpenReply()
        case 'fs.saveMarkdownPdf':
          legacyPdfSaves.push([...args])
          return nextPdfReply()
        case 'fs.saveBinaryFile':
          legacyImageSaves.push([...args])
          return saveImageReply.promise
        case 'fs.saveSplitShareImage':
          legacySplitSaves.push([...args])
          return saveSplitReply.promise
        case 'fs.shareFile':
          legacyNativeShares.push([...args])
          return nativeShareReply.promise
        default:
          break
      }
    }
    if (filesScenario) {
      const fileRoute = rowFileProcedures.find((route) => route.channel === channel)
      if (fileRoute) {
        rowLegacyCalls.push([channel, args])
        return Promise.resolve(rowFileReply(fileRoute.tag, args[0]))
      }
      if (channel === 'fs.openExternal') {
        exceptionCalls.push([channel, args])
        return openRowSource.promise
      }
    }
    if (socialScenario) {
      if (channel === 'subscriptions.list') {
        return Promise.resolve([subscriptionRule])
      }
      if (channel === 'fs.openExternal') {
        exceptionCalls.push([channel, args])
        if (args[0] === rssDocs) {
          const reply = rssDocsReplies[rssDocsOpened++]
          assert(reply, 'Two distinct mounted RSS documentation controls open the same raw route')
          return reply.promise
        }
        return Promise.resolve(args[0] === mediaUrl)
      }
      const social = socialProcedures.find((route) => route.channel === channel)
      if (social) {
        legacySocialCalls.push([channel, args])
        if (social.name === 'GetSocialProfile' && args[0] === collectionUrl) {
          return Promise.resolve(tiktokProfile)
        }
        return Promise.resolve(social.reply())
      }
    }
    if (videoScenario) {
      const command = browserProfileRoutes.find((route) => route.commandChannel === channel)
      if (command) {
        rawBrowserProfileCalls.push([channel, args])
        return Promise.resolve(browserProfileReply(command))
      }
      if (browserProfileRoutes.some((route) => route.enqueueChannel === channel)) {
        rawBrowserProfileCalls.push([channel, args])
        const reply = Promise.withResolvers<{ count: number }>()
        rawBrowserProfileStarts.push(reply)
        return reply.promise
      }
    }
    if (channel === 'history.getHistory') {
      const pending = Promise.withResolvers<readonly unknown[]>()
      historyRequests.push(pending)
      return pending.promise
    }
    if (channel === 'download.resolveUrl') {
      positionalResolveCalls.push([...args])
      return Promise.resolve(supersededPlaylistUrl)
    }
    if (channel === 'download.retryDownload') {
      const reply = Promise.withResolvers<boolean>()
      retryRequests.push({ id: args[0], reply })
      return reply.promise
    }
    if (
      ['download.pauseDownload', 'download.resumeDownload', 'download.cancelDownload'].includes(
        channel
      )
    ) {
      const reply = Promise.withResolvers<boolean>()
      positionalRowActions.push({ channel, args, reply })
      return reply.promise
    }
    if (channel === 'download.cancelAllDownloads') {
      legacyCancelAllCalls.push([...args])
      return cancelAllReply.promise
    }
    if (channel === 'download.startPlaylistDownload') {
      const reply = Promise.withResolvers<unknown>()
      positionalPlaylistStarts.push({ options: args[0], reply })
      return reply.promise
    }
    if (channel === 'download.startDownload') {
      legacyVideoStarts.push([...args])
      return legacyVideoStartReply.promise
    }
    if (channel === 'download.inspectInstagramProfile') {
      legacyInstagramCalls.push([channel, ...args])
      return inspectInstagram(args[1])
    }
    if (channel === 'download.cancelInstagramProfileMapping') {
      legacyInstagramCalls.push([channel, ...args])
      return Promise.resolve(true)
    }
    if (channel === 'download.startInstagramProfileDownload') {
      legacyInstagramCalls.push([channel, ...args])
      return instagramStarts.promise
    }
    if (channel === 'fs.selectDirectory') {
      positionalDirectoryCalls.push([...args])
      return Promise.resolve(directoryReplies.shift() ?? null)
    }
    if (channel === 'download.getPlaylistInfo') {
      legacyPlaylistCalls++
      positionalPlaylistReads.push([...args])
      const pending = Promise.withResolvers<unknown>()
      playlistRequests.push(pending)
      return pending.promise
    }
    if (channel === 'transcript.getStatusMap') {
      return Promise.resolve({})
    }
    if (channel === 'transcript.importLocal') {
      legacyTranscriptImports.push(...args)
      return Promise.resolve(transcriptImportResult)
    }
    if (channel === 'transcript.exportVideo') {
      transcriptExports.push([...args])
      return exportReply.promise
    }
    if (channel === 'fs.saveTextFile') {
      legacyTextSaves.push([...args])
      if (agentRouteMounted) {
        return nextMarkdownReply()
      }
      return settingsScenario ? skillSave.promise : Promise.resolve(textSaveReplies.shift())
    }
    if (channel === 'fs.selectMediaFiles') {
      legacyMediaPicks.push([...args])
      return Promise.resolve(mediaPickerReplies.shift())
    }
    if (channel === 'fs.selectFile') {
      legacyFilePicks.push([...args])
      return Promise.resolve(filePickerReplies.shift())
    }
    if (channel === 'fs.validateCookiesFile') {
      legacyCookieValidations.push([...args])
      return Promise.resolve(cookieValidation(args[0]))
    }
    if (channel === 'fs.openMacFilesAndFoldersSettings') {
      legacyPrivacySettingsCalls.push([...args])
      return Promise.resolve(privacySettingsReplies.shift())
    }
    if (channel === 'fs.openFileLocation') {
      revealCalls.push([...args])
      return Promise.resolve(typeof args[0] === 'string' && args[0].length > 0)
    }
    if (channel === 'transcript.getForDownload') {
      return Promise.resolve(transcriptFixture)
    }
    if (channel === 'transcript.getPartials' || channel === 'ai.listAgentThreads') {
      return Promise.resolve([])
    }
    if (channel === 'transcript.getModelPrepStatus') {
      return Promise.resolve({ ready: true, downloading: false, percent: 100 })
    }
    if (channel === 'ai.takeAgentNotificationTarget') {
      return Promise.resolve(null)
    }
    if (channel === 'ai.listAgentHistory') {
      return Promise.resolve([])
    }
    if (channel === 'ai.getSnapshot') {
      return Promise.resolve({ providers: [], prompts: settingsScenario ? [skill] : [] })
    }
    if (channel === 'mcp.getStatus') {
      return Promise.resolve({ enabled: false })
    }
    if (channel === 'mcp.getCapabilities') {
      return Promise.resolve([])
    }
    if (channel === 'browserCookies.getExtensionConnection') {
      cookieConnectionReads++
      if (holdCookiePolls) {
        const pending = Promise.withResolvers<ReturnType<typeof cookieConnection>>()
        cookiePolls.push((connected) => pending.resolve(cookieConnection(connected)))
        return pending.promise
      }
      return Promise.resolve(cookieConnection(extensionConnected))
    }
    if (channel === 'browserCookies.setExtensionSourceOrder') {
      legacyCookieMutations.push([channel, ...args])
      assert(Array.isArray(args[0]))
      return Promise.resolve(updateExtensionSources(args[0]))
    }
    if (channel === 'browserCookies.removeExtensionSource') {
      legacyCookieMutations.push([channel, ...args])
      return Promise.resolve(
        updateExtensionSources(
          extensionSources.filter(({ id }) => id !== args[0]).map(({ id }) => id)
        )
      )
    }
    if (channel === 'browserCookies.getBrowserProfilePath') {
      legacyBrowserProfiles.push([...args])
      return Promise.resolve(detectProfile(args[0]))
    }
    if (channel === 'browserCookies.validateBrowserProfilePath') {
      legacyProfileValidations.push([...args])
      return Promise.resolve(validateProfile(args[1]))
    }
    if (settingsScenario && channel === 'download.getActiveDownloads') {
      const reply = Promise.withResolvers<readonly unknown[]>()
      legacyActiveReads.push({ args, reply })
      return reply.promise
    }
    if (channel === 'subscriptions.list' || channel === 'download.getActiveDownloads') {
      return Promise.resolve([])
    }
    const profileList = profileListRoutes.find(({ legacy }) => legacy === channel)
    if (profileList) {
      legacyProfileLists.push([channel, ...args])
      return Promise.resolve(showSavedProfiles ? profileList.reply : [])
    }
    if (channel === 'history.getHistoryById') {
      hydrationIds.push(args[0])
      if (filesScenario && args[0] === storedLogRow) {
        return storedLogReply.promise
      }
      if (socialScenario && args[0] === 'feed-downloaded') {
        return Promise.resolve(historyRow('feed-downloaded'))
      }
      if (
        (args[0] !== activity.id && args[0] !== lateActivity.id) ||
        hydrationRequests.length >= 2
      ) {
        return Promise.resolve(null)
      }
      const pending = Promise.withResolvers<unknown>()
      hydrationRequests.push(pending)
      return pending.promise
    }
    if (channel === 'player.syncIconMenu') {
      legacyIconStates.push(args[0])
      return Promise.resolve(undefined)
    }
    if (channel === 'player.attach') {
      legacyPlayerCalls.push([channel, ...args])
      return Promise.resolve(attachment)
    }
    if (channel === 'player.detach') {
      legacyPlayerCalls.push([channel, ...args])
      return Promise.resolve(undefined)
    }
    if (channel === 'thumbnail.getThumbnailPath') {
      legacyThumbnailCalls.push([...args])
      if (args[0] === thumbSource) {
        return imageRequests.promise
      }
      return Promise.resolve(null)
    }
    if (channel === 'fs.showDownloadCompletedNotification') {
      const [title, body, filePaths, downloadPath] = args
      downloadNotifications.push({ title, body, filePaths, downloadPath })
      return Promise.resolve(true)
    }
    if (channel === 'fs.fileExists') {
      return Promise.resolve(false)
    }
    if (channel === 'window.isMaximized') {
      return Promise.resolve(false)
    }
    if (channel === 'fs.readClipboardFilePaths') {
      legacyClipboardReads++
      return Promise.resolve(clipboardFixturePaths)
    }
    if (legacyCapabilityExceptions.includes(channel)) {
      exceptionCalls.push([channel, args])
      if (channel === 'fs.openExternal' && args[0] === cookieGuideUrl) {
        return cookieGuideReply.promise
      }
      if (channel === 'download.getVideoInfoWithCommand' && holdVideoMetadata) {
        const reply = Promise.withResolvers<unknown>()
        videoMetadataReads.push({ url: args[0], reply })
        return reply.promise
      }
      if (channel === 'browserCookies.inspectCookieHealth' && cookieHealthNeedsPermission) {
        return Promise.resolve({
          status: 'invalid',
          source: 'browser',
          sites: [],
          reason: 'macos-files-permission'
        })
      }
      return Promise.resolve(
        channel === 'browserCookies.inspectCookieHealth' && cookieHealthReady
          ? {
              status: 'ok',
              source: 'extension',
              sites: [{ id: 'youtube', label: 'YouTube', expired: false }]
            }
          : undefined
      )
    }
    throw new Error(`Unexpected legacy invoke ${channel}`)
  })()
  return result.then(
    (value) => {
      record('resolve', channel, value)
      return value
    },
    (error: unknown) => {
      record('reject', channel, error)
      throw error
    }
  )
}

const api = {
  on: (channel: string, original: (...args: unknown[]) => void) => {
    const wrapper = (_event: unknown, ...args: unknown[]) => original(...args)
    subscribe(channel, wrapper)
    return wrapper
  },
  removeListener: unsubscribe,
  send: (channel: string, ...args: readonly unknown[]) => record('send', channel, args),
  getPathForFile: () => null
}

const { channels, Input, Output, ResponseExit } = await import(
  '../src/renderer/src/transport/ElectronRpc.model.js'
)
const { makePreloadBridge } = await import('../src/preload/DesktopRpcBridge.driver.js')
const desktopContracts = await import('../src/shared/Desktop.rpc.js')
// The archived 9.1 trees expose the original group.
const DesktopRpcs =
  'DesktopSubscriptionsRpcs' in desktopContracts
    ? desktopContracts.DesktopSubscriptionsRpcs
    : desktopContracts.DesktopRpcs
const { DownloadsFailure } = await import('../src/shared/Downloads.model.js')
const playlistUrl = 'https://www.youtube.com/playlist?list=PLFixture'
let clipboardText = playlistUrl
Object.defineProperty(browser.navigator.clipboard, 'readText', {
  value: () => {
    record('clipboard-read', clipboardText)
    return Promise.resolve(clipboardText)
  }
})
const { defaultSettings } = await import('../src/shared/types/index.js')
const { Rpc, RpcSchema, RpcSerialization } = await import('effect/rpc')
const Exit = await import('effect/Exit')

const decodeInput = S.decodeUnknownSync(S.fromJsonString(Input))
const encodeOutput = S.encodeSync(S.fromJsonString(Output))
type Request = Extract<typeof Input.Type.message, { readonly _tag: 'Request' }>
interface Incoming {
  readonly client: number
  readonly message: Request
}
interface Stream {
  readonly request: Incoming
  readonly token: {
    document: string
    client: string
    generation: number
    family: string
    serial: number
  }
  readonly epoch: string
}
const session = 'fixture-document'
const streams: Stream[] = []
const retiredStreams = new WeakSet<Stream>()
const requests: Incoming[] = []
const boundPlaylists: Incoming[] = []
const boundPlaylistStarts: Incoming[] = []
const boundRetries: Incoming[] = []
const activeRequests: Incoming[] = []
const boundHistoryRequests: Incoming[] = []
let kernelReady = true
let kernelSequence = 0
const kernel = () => ({
  error: null,
  nodeVersion: null,
  preparationStep: kernelReady ? null : 'copying',
  progress: kernelReady ? 100 : 0,
  ready: kernelReady,
  source: null,
  state: kernelReady ? 'up-to-date' : 'preparing',
  ytDlpVersion: null
})
const reply = (request: Incoming, message: typeof Output.Type.message) => {
  emit(channels.message, encodeOutput({ session, version: 1, client: request.client, message }))
}
const decodePayload = ({ message }: Incoming) => {
  const procedure = DesktopRpcs.requests.get(message.tag)
  assert(procedure, message.tag)
  return S.decodeUnknownSync(RpcSerialization.json.codecFor(procedure.payloadSchema))(
    message.payload
  )
}
const exitFrame = (request: Incoming, outcome: unknown) => {
  const procedure = DesktopRpcs.requests.get(request.message.tag)
  assert(procedure, request.message.tag)
  const exit = S.encodeUnknownSync(RpcSerialization.json.codecFor(Rpc.exitSchema(procedure)))(
    outcome
  )
  reply(
    request,
    S.decodeUnknownSync(ResponseExit)({ _tag: 'Exit', requestId: request.message.id, exit })
  )
}
const finish = (request: Incoming, value: unknown) =>
  exitFrame(request, Exit.succeed({ exit: { _tag: 'Success', value }, cuts: [] }))
const chunk = (stream: Stream, value: unknown) => {
  const procedure = DesktopRpcs.requests.get(stream.request.message.tag)
  assert(procedure, stream.request.message.tag)
  const streamSchemas = procedure.successSchema
  assert(RpcSchema.isStreamSchema(streamSchemas), stream.request.message.tag)
  const encoded = S.encodeUnknownSync(
    RpcSerialization.json.codecFor(S.NonEmptyArray(streamSchemas.success))
  )([value])
  const values = S.decodeUnknownSync(S.NonEmptyArray(S.Unknown))(encoded)
  reply(stream.request, { _tag: 'Chunk', requestId: stream.request.message.id, values })
}
const register = (stream: Stream) =>
  chunk(stream, { _tag: 'Registered', token: stream.token, epoch: stream.epoch })

const setKernel = (ready: boolean) => {
  const stream = streams.find(({ request }) => request.message.tag === 'App.WatchYtDlpKernelStatus')
  assert(stream, 'Actual kernel stream registered')
  kernelReady = ready
  chunk(stream, {
    _tag: 'Observation',
    token: stream.token,
    epoch: stream.epoch,
    sequence: ++kernelSequence,
    value: kernel()
  })
}

const family = (tag: string) => {
  if (tag === 'ShareCapture.Watch') {
    return 'capture-card'
  }
  if (tag === 'ShareCapture.WatchMermaid') {
    return 'capture-mermaid'
  }
  if (tag === 'Player.WatchIconMenu') {
    return 'icon-menu'
  }
  if (tag === 'Subscriptions.Changes') {
    return 'subscriptions'
  }
  if (tag.startsWith('Downloads.')) {
    return 'downloads'
  }
  return tag
}
const wire = (raw: unknown) => {
  const packet = decodeInput(raw)
  record('client-frame', raw, packet)
  assert.equal(packet.session, session)
  if (packet.message._tag === 'Interrupt') {
    const requestId = packet.message.requestId
    const stream = streams.find(
      ({ request }) => request.client === packet.client && request.message.id === requestId
    )
    if (stream !== undefined && !retiredStreams.has(stream)) {
      retiredStreams.add(stream)
      queueMicrotask(() => exitFrame(stream.request, Exit.void))
    }
    return
  }
  if (packet.message._tag !== 'Request') {
    return
  }
  const request = { client: packet.client, message: packet.message }
  requests.push(request)
  const tag = request.message.tag
  const profileList = profileListRoutes.find(({ procedure }) => procedure === tag)
  const rowFileRoute = rowFileProcedures.find((route) => route.tag === tag)
  const browserProfile = browserProfileRoutes.find((route) => route.command === tag)
  const social = socialProcedures.find((route) => `Downloads.${route.name}` === tag)
  if (tag.includes('.Watch') || tag === 'Subscriptions.Changes') {
    const install = () => {
      const serial = streams.length + 1
      const stream = {
        request,
        token: {
          document: session,
          client: String(packet.client),
          generation: 1,
          family: family(tag),
          serial
        },
        epoch: `epoch-${serial}`
      }
      streams.push(stream)
      if (
        selectedApp ||
        captureSelected ||
        !(
          tag.startsWith('ShareCapture.') ||
          tag.startsWith('Downloads.') ||
          tag.startsWith('Player.')
        )
      ) {
        register(stream)
      }
    }
    if (holdInitialDownloadWatch && tag === 'Downloads.Watch') {
      assert.equal(installInitialDownloadWatch, undefined)
      installInitialDownloadWatch = install
    } else {
      install()
    }
    return
  }
  if (tag === 'Subscriptions.List') {
    const changes = streams.findLast(
      (stream) =>
        stream.request.message.tag === 'Subscriptions.Changes' &&
        stream.request.client === request.client &&
        !retiredStreams.has(stream)
    )
    assert(changes)
    assert.deepEqual(decodePayload(request), { token: changes.token })
    finish(request, socialScenario ? [subscriptionRule] : [])
  } else if (tag === 'App.GetYtDlpKernelStatus') {
    finish(request, kernel())
  } else if (tag === 'App.GetVersion') {
    finish(request, '9.1.0')
  } else if (tag === 'App.GetOsVersion') {
    finish(request, 'Fixture Linux')
  } else if (tag === 'App.GetPlatform') {
    finish(request, settingsScenario ? 'darwin' : 'linux')
  } else if (settingsScenario && tag === 'Window.CaptureShareCard') {
    void captureShareReply.promise.then((png) => finish(request, png))
  } else if (tag === 'Window.IsMaximized' || tag === 'Settings.ShouldPromptWhatsNew') {
    finish(request, false)
  } else if (tag === 'Settings.GetAll') {
    finish(request, defaultSettings)
  } else if (selectionScenario && tag === 'Settings.Set') {
    finish(request, undefined)
  } else if (tag === 'App.GetSiteIcon') {
    finish(request, null)
  } else if (tag === 'ShareCapture.Ready') {
    finish(request, undefined)
  } else if (tag === 'Downloads.GetActiveDownloads') {
    activeRequests.push(request)
  } else if (tag === 'History.GetHistory') {
    boundHistoryRequests.push(request)
  } else if (selectedApp && socialScenario && social) {
    if (
      social.name === 'GetSocialProfile' &&
      S.decodeUnknownSync(S.Struct({ url: S.String }))(decodePayload(request)).url === collectionUrl
    ) {
      finish(request, tiktokProfile)
    } else if (
      social.name !== 'DownloadSocialMedia' &&
      social.name !== 'DownloadSocialProfileItems'
    ) {
      void Promise.resolve(social.reply()).then((value) => finish(request, value))
    }
  } else if (selectedApp && videoScenario && browserProfile) {
    finish(request, browserProfileReply(browserProfile))
  } else if (selectedApp && videoScenario && tag === 'Downloads.DownloadOnlyFansProfile') {
    // The dialog awaits its queued observation before rendering the count.
  } else if (selectedApp && tag === 'Downloads.GetPlaylistInfo') {
    boundPlaylists.push(request)
  } else if (selectedApp && tag === 'Downloads.StartPlaylistDownload') {
    boundPlaylistStarts.push(request)
  } else if (selectedApp && tag === 'Downloads.StartDownload') {
    // The app scenario releases the completion after publishing its prefix.
  } else if (selectedApp && tag === 'Downloads.InspectInstagramProfile') {
    const { categories } = S.decodeUnknownSync(
      S.Struct({
        categories: S.Array(S.String)
      })
    )(decodePayload(request))
    void inspectInstagram(categories).then((preview) => finish(request, preview))
  } else if (selectedApp && tag === 'Downloads.CancelInstagramProfileMapping') {
    finish(request, true)
  } else if (selectedApp && tag === 'Downloads.StartInstagramProfileDownload') {
    // The app scenario releases the completion after publishing its prefix.
  } else if (selectedApp && tag === 'Files.SelectDirectory') {
    finish(request, directoryReplies.shift() ?? null)
  } else if (selectedApp && tag === 'Downloads.ResolveUrl') {
    finish(request, supersededPlaylistUrl)
  } else if (selectedApp && tag === 'Downloads.RetryDownload') {
    boundRetries.push(request)
  } else if (
    selectedApp &&
    [
      'Downloads.PauseDownload',
      'Downloads.ResumeDownload',
      'Downloads.CancelDownload',
      'Downloads.CancelAllDownloads'
    ].includes(tag)
  ) {
    // The mounted row scenario releases these accepted replies and their cuts explicitly.
  } else if (selectedApp && tag === 'BrowserCookies.GetExtensionConnection') {
    if (holdCookiePolls) {
      cookiePolls.push((connected) => finish(request, cookieConnection(connected)))
    } else {
      finish(request, cookieConnection(extensionConnected))
    }
  } else if (selectedApp && tag === 'BrowserCookies.SetExtensionSourceOrder') {
    const { sourceIds } = S.decodeUnknownSync(S.Struct({ sourceIds: S.Array(S.String) }))(
      decodePayload(request)
    )
    finish(request, updateExtensionSources([...sourceIds]))
  } else if (selectedApp && tag === 'BrowserCookies.RemoveExtensionSource') {
    const { sourceId } = S.decodeUnknownSync(S.Struct({ sourceId: S.String }))(
      decodePayload(request)
    )
    finish(
      request,
      updateExtensionSources(
        extensionSources.filter(({ id }) => id !== sourceId).map(({ id }) => id)
      )
    )
  } else if (selectedApp && tag === 'BrowserCookies.GetBrowserProfilePath') {
    const { browser } = S.decodeUnknownSync(S.Struct({ browser: S.String }))(decodePayload(request))
    finish(request, detectProfile(browser))
  } else if (selectedApp && tag === 'BrowserCookies.ValidateBrowserProfilePath') {
    const { profilePath } = S.decodeUnknownSync(S.Struct({ profilePath: S.String }))(
      decodePayload(request)
    )
    finish(request, validateProfile(profilePath))
  } else if (selectedApp && (tag === 'Player.SyncIconMenu' || tag === 'Player.Detach')) {
    finish(request, undefined)
  } else if (selectedApp && tag === 'Player.Attach') {
    finish(request, attachment)
  } else if (selectedApp && tag === 'Files.ShowDownloadCompletedNotification') {
    downloadNotifications.push(request.message.payload)
    finish(request, true)
  } else if (selectedApp && filesScenario && rowFileRoute) {
    const payload = S.decodeUnknownSync(
      S.Struct({
        filePath: S.optional(S.String),
        id: S.optional(S.String)
      })
    )(decodePayload(request))
    void Promise.resolve(rowFileReply(tag, payload.filePath ?? payload.id)).then(
      (value) => finish(request, value),
      () =>
        exitFrame(
          request,
          Exit.succeed({
            exit: {
              _tag: 'Failure',
              error: DownloadsFailure.make({
                kind: 'persistence',
                operation: 'removeHistoryItems',
                message: failedRemovalMessage,
                legacyRejection: { _tag: 'Text', text: `Error: ${failedRemovalMessage}` }
              })
            },
            cuts: []
          })
        )
    )
  } else if (selectedApp && tag === 'Files.FileExists') {
    finish(request, false)
  } else if (selectedApp && tag === 'Files.OpenFileLocation') {
    finish(request, true)
  } else if (selectedApp && settingsScenario && tag === 'Files.OpenFile') {
    void nextFileOpenReply().then((opened) => finish(request, opened))
  } else if (selectedApp && settingsScenario && tag === 'Files.SaveMarkdownPdf') {
    void nextPdfReply().then((saved) => finish(request, saved))
  } else if (selectedApp && settingsScenario && tag === 'Files.SaveBinaryFile') {
    void saveImageReply.promise.then((saved) => finish(request, saved))
  } else if (selectedApp && settingsScenario && tag === 'Files.SaveSplitShareImage') {
    void saveSplitReply.promise.then((saved) => finish(request, saved))
  } else if (selectedApp && settingsScenario && tag === 'Files.ShareFile') {
    void nativeShareReply.promise.then((shared) => finish(request, shared))
  } else if (selectedApp && tag === 'Files.SaveTextFile') {
    if (agentRouteMounted) {
      void nextMarkdownReply().then((saved) => finish(request, saved))
    } else if (settingsScenario) {
      void skillSave.promise.then((saved) => finish(request, saved))
    } else {
      finish(request, textSaveReplies.shift())
    }
  } else if (selectedApp && tag === 'Files.SelectMediaFiles') {
    finish(request, mediaPickerReplies.shift())
  } else if (selectedApp && tag === 'Files.SelectFile') {
    finish(request, filePickerReplies.shift())
  } else if (selectedApp && tag === 'Files.ValidateCookiesFile') {
    const { filePath } = S.decodeUnknownSync(S.Struct({ filePath: S.String }))(
      decodePayload(request)
    )
    finish(request, cookieValidation(filePath))
  } else if (selectedApp && tag === 'Files.OpenMacFilesAndFoldersSettings') {
    finish(request, privacySettingsReplies.shift())
  } else if (selectedApp && tag === 'Thumbnail.GetThumbnailPath') {
    const payload = decodePayload(request)
    if (S.is(S.Struct({ url: S.String }))(payload) && payload.url === thumbSource) {
      selectedThumbnailRequests.push(request)
      void imageRequests.promise.then((path) => finish(request, path))
    } else {
      finish(request, null)
    }
  } else if (selectedApp && tag === 'Files.ReadClipboardFilePaths') {
    finish(request, clipboardFixturePaths)
  } else if (selectedApp && tag === 'Downloads.ListMappingJobs') {
    // Owner-approved addition (PLAN.md amendments 2026-12-05): the profile-mapping
    // job queue. No fixture profile maps, so the queue stays empty.
    finish(request, [])
  } else if (selectedApp && tag === 'Downloads.CancelMappingJob') {
    finish(request, false)
  } else if (selectedApp && tag === 'Parties.MapQueue') {
    // This scenario pins the calls a map makes on its own, so the shared choice is off. The
    // follow-up download is covered by packages/ui/test/map-auto-download.test.ts.
    finish(request, { autoDownload: false, queue: null })
  } else if (selectedApp && profileList) {
    finish(request, showSavedProfiles ? profileList.reply : [])
  } else if (selectedApp && tag === 'Transcript.ImportLocal') {
    throw new Error('Transcript import must use its original positional channel')
  } else {
    throw new Error(`Unexpected RPC ${tag}`)
  }
}
const unsupportedIpc = () => {
  throw new Error('Unexpected native IPC method')
}
native.on('newListener', (channel: string, callback: object) => {
  if (channel === channels.message) {
    record('listen', channel, callbackId(callback))
  }
})
native.on('removeListener', (channel: string, callback: object) => {
  if (channel === channels.message) {
    record('remove', channel, callbackId(callback))
  }
})
const ipc: IpcRenderer = Object.assign(native, {
  invoke: (channel: string, ...args: readonly unknown[]) => {
    if (channel === channels.connect) {
      record('connect', channel)
      return Promise.resolve({ session, generation: 1, version: 1 })
    }
    return legacyInvoke(channel, ...args)
  },
  send: (channel: string, ...args: readonly unknown[]) => {
    if (channel === channels.message) {
      try {
        wire(args[0])
      } catch (error) {
        process.stderr.write(`${String(error)}\n`)
        throw error
      }
    } else {
      api.send(channel, ...args)
    }
  },
  sendSync: unsupportedIpc,
  sendToHost: unsupportedIpc,
  postMessage: unsupportedIpc
})
Object.assign(browser, {
  api,
  electron: { ipcRenderer: ipc, process: { platform: 'linux', versions: {} } },
  vidbeeRpc: makePreloadBridge(ipc)
})
if (settingsScenario) {
  Object.assign(browser, {
    getUser: () => Promise.resolve(settingsUser),
    onAuthenticated: () => () => undefined,
    onUserUpdated: () => () => undefined,
    onAuthError: () => () => undefined
  })
}

const consoleMethods = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error
}
for (const method of ['log', 'info', 'warn', 'error'] as const) {
  console[method] = (...items: readonly unknown[]) => {
    record('console', method, items)
    if (process.env.VIDBEE_I4_DEBUG === '1') {
      consoleMethods[method](...items)
    }
  }
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { createElement: h, act, StrictMode, useEffect } = React
assert.equal(typeof act, 'function')
const target = document.getElementById('root')
assert(target)
const rendererErrors: unknown[] = []
const root = createRoot(
  target,
  weakThumbnail ? { onCaughtError: (error) => rendererErrors.push(error) } : undefined
)
const replay: string[] = []
function Replay() {
  useEffect(() => {
    replay.push('setup')
    return () => {
      replay.push('cleanup')
    }
  }, [])
  return null
}
await act(async () => root.render(h(StrictMode, null, h(Replay))))
assert.deepEqual(replay, ['setup', 'cleanup', 'setup'])
await act(async () => root.render(null))
assert.deepEqual(replay, ['setup', 'cleanup', 'setup', 'cleanup'])
record('strict-replay', replay)

const turns = async (count: number) => {
  for (let index = 0; index < count; index++) {
    await setImmediate()
    frameNow += 16
    for (const { callback } of frameTasks.splice(0)) {
      callback(frameNow)
    }
  }
}
const flush = async (action: () => void = () => {}) => {
  await act(async () => {
    action()
    await turns(12)
  })
  await act(() => turns(12))
}
const snapshot = (name: string) => record('dom', name, document.body.outerHTML)
const getStream = (tag: string) => {
  const stream = streams.findLast(({ request }) => request.message.tag === tag)
  assert(stream, `Expected stream ${tag}`)
  return stream
}
const notify = (stream: Stream, sequence: number, value: unknown) =>
  chunk(stream, { _tag: 'Observation', token: stream.token, epoch: stream.epoch, sequence, value })
const count = (tag: string) => requests.filter(({ message }) => message.tag === tag).length
const assertEnded = async (
  document: ReturnType<typeof import('../src/renderer/src/legacy/document.js').getDesktopDocument>,
  stream: Stream,
  through: number
) => {
  await assert.rejects(
    document.runtime.runPromise(
      document.owner.delivery.awaitCuts([{ token: stream.token, epoch: stream.epoch, through }])
    ),
    /DeliveryLost/
  )
}

const bindings = import.meta.glob<
  typeof import('../src/renderer/src/legacy/RendererBinding.entry.js')
>('../src/renderer/src/legacy/RendererBinding.entry.ts')
const loadBindings = () => {
  const load = bindings['../src/renderer/src/legacy/RendererBinding.entry.ts']
  assert(load, 'Candidate did not bundle the existing binding entry')
  return load()
}
const boundFacade = import.meta.glob<
  typeof import('../src/renderer/src/runtime/RendererCapabilities.entry.js')
>('../src/renderer/src/runtime/RendererCapabilities.entry.ts')
const loadFacade = () => {
  const load = boundFacade['../src/renderer/src/runtime/RendererCapabilities.entry.ts']
  assert(load, 'Candidate did not bundle the existing facade')
  return load()
}

const completeCard = {
  requestId: 41,
  payload: {
    kind: 'caption' as const,
    tagline: 'Binding caption',
    quote: { before: '', quote: 'Measured card', after: '', startMs: 0, endMs: 100 }
  }
}

const runCaptureBinding = async (caseName: string) => {
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const owner = getDesktopDocument()
  const { makeCaptureRendererBinding } = await loadBindings()
  const binding = await makeCaptureRendererBinding(owner)
  const readyOutcomes: string[] = []
  const captureSetup: string[] = []
  const Capture = () => {
    const [card, setCard] = React.useState('')
    const [readiness, setReadiness] = React.useState('waiting')
    useEffect(() => {
      captureSetup.push('setup')
      const lease = binding.acquireCaptureBinding({
        card: (message) => {
          record('card-prefix', message)
          setCard(message.payload.tagline)
        },
        mermaid: (message) => record('mermaid-prefix', message)
      })
      void lease.ready({ requestId: 0, width: 0, height: 0 }).then(
        () => {
          readyOutcomes.push('fulfilled')
          setReadiness('ready')
        },
        (error: unknown) => {
          record('ready-failure', error)
          readyOutcomes.push('rejected')
          setReadiness('rejected')
        }
      )
      return () => {
        captureSetup.push('cleanup')
        lease.release()
      }
    }, [])
    return h('output', { 'data-capture': true, 'data-readiness': readiness }, card)
  }
  await flush(() => root.render(h(StrictMode, null, h(Capture))))
  assert.deepEqual(captureSetup, ['setup', 'cleanup', 'setup'])
  assert.equal(count('ShareCapture.Watch'), 1)
  assert.equal(count('ShareCapture.WatchMermaid'), 1)
  const card = getStream('ShareCapture.Watch')
  const mermaid = getStream('ShareCapture.WatchMermaid')
  const first = caseName.endsWith('-mermaid-first') ? mermaid : card
  const second = first === card ? mermaid : card
  await flush(() => register(first))
  assert.equal(count('ShareCapture.Ready'), 0, 'One registration cannot authorize Ready')
  assert.deepEqual(readyOutcomes, [])
  assert(target.querySelector('[data-readiness=waiting]'))
  snapshot('only-first-registration')
  if (caseName.startsWith('capture-ended-')) {
    await flush(() => exitFrame(first.request, Exit.void))
    const beforeLateRegistration = {
      outcomes: [...readyOutcomes],
      rejected: target.querySelector('[data-readiness=rejected]') !== null,
      siblingInterrupted: retiredStreams.has(second),
      delivery: owner.owner.delivery.stats()
    }
    snapshot('registered-family-ended-before-late-registration')
    await flush(() => register(second))
    assert.equal(
      count('ShareCapture.Ready'),
      0,
      'Ended capture family cannot authorize a pending Ready'
    )
    assert.deepEqual(
      beforeLateRegistration,
      {
        outcomes: ['rejected', 'rejected'],
        rejected: true,
        siblingInterrupted: true,
        delivery: { tokens: 1, pending: 0 }
      },
      'An ended Registered family aborts acquisition while the other registration is still pending'
    )
    assert.deepEqual(
      readyOutcomes,
      ['rejected', 'rejected'],
      'Ended family fails pending Ready continuations'
    )
    assert(target.querySelector('[data-readiness=rejected]'))
    assert(retiredStreams.has(second), 'Failed acquisition interrupts the other capture watch')
    await assertEnded(owner, first, 1)
    assert.deepEqual(
      owner.owner.delivery.stats(),
      { tokens: 1, pending: 0 },
      'Only the ended watermark remains after the late registration'
    )
    snapshot('registered-family-ended')
  } else if (caseName === 'capture-card-first' || caseName === 'capture-mermaid-first') {
    await flush(() => exitFrame(second.request, Exit.void))
    assert.deepEqual(
      readyOutcomes,
      ['rejected', 'rejected'],
      'Partial startup rejects both live Ready waiters'
    )
    assert.equal(count('ShareCapture.Ready'), 0, 'Failed capture registration sends no Ready')
    await assertEnded(owner, first, 1)
    assert.equal(owner.owner.delivery.stats().pending, 0)
    assert(target.querySelector('[data-readiness=rejected]'))
    snapshot('partial-acquisition-failed')
  } else if (caseName === 'capture-disposal') {
    // Production permanent-root teardown closes admission before effect cleanup.
    const closing = owner.close()
    await flush(() => root.unmount())
    await closing
    await flush(() => register(second))
    assert.deepEqual(
      readyOutcomes,
      [],
      'Document disposal abandons both replayed Ready invocations'
    )
    assert.equal(count('ShareCapture.Ready'), 0)
    assert.equal(native.listenerCount(channels.message), 0)
    const retained = owner.retentionStats()
    assert.equal(retained.leases, 0, 'All document leases released')
    assert.equal(retained.documents, 0, 'Document budget released')
    record('retention', retained)
    return
  } else {
    await flush(() => register(second))
    assert.deepEqual(
      readyOutcomes,
      ['fulfilled', 'fulfilled'],
      'Both dormant Ready continuations settle'
    )
    assert(target.querySelector('[data-readiness=ready]'))
    const startup = requests.filter(({ message }) => message.tag === 'ShareCapture.Ready')
    assert.equal(startup.length, 2, 'Replay retains both startup Ready-0 sends')
    const procedure = DesktopRpcs.requests.get('ShareCapture.Ready')
    assert(procedure)
    for (const request of startup) {
      assert.equal(request.client, card.request.client)
      const value = S.decodeUnknownSync(RpcSerialization.json.codecFor(procedure.payloadSchema))(
        request.message.payload
      )
      assert.deepEqual(value, {
        message: { requestId: 0, width: 0, height: 0 },
        tokens: [card.token, mermaid.token]
      })
    }
    await flush(() => notify(card, 1, completeCard))
    assert.equal(target.textContent, 'Binding caption')
    snapshot('card-prefix')
    await flush(() => exitFrame(card.request, Exit.void))
    assert.deepEqual(
      readyOutcomes,
      ['fulfilled', 'fulfilled'],
      'Retirement preserves earlier completed Ready calls'
    )
    assert.equal(count('ShareCapture.Ready'), 2, 'Retirement never replays completed Ready calls')
    assert(target.querySelector('[data-readiness=ready]'))
    await assertEnded(owner, card, 2)
    assert.equal(owner.owner.delivery.stats().pending, 0)
    snapshot('completed-ready-after-retirement')
  }
  await flush(() => root.unmount())
  assert.deepEqual(captureSetup, ['setup', 'cleanup', 'setup', 'cleanup'])
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0)
  assert.deepEqual(owner.owner.delivery.stats(), { tokens: 0, pending: 0 })
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'All document leases released')
  assert.equal(retained.documents, 0, 'Document budget released')
  record('retention', retained)
}

const runVisibleBinding = async (caseName: string) => {
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const { getDefaultStore, useAtomValue } = await import('jotai')
  const { addDownloadAtom, downloadRecordsAtom } = await import(
    '../src/renderer/src/store/downloads.js'
  )
  const { ipcServices } = await import('../src/renderer/src/lib/ipc.js')
  const { makeVisibleRendererBinding } = await loadBindings()
  const { makeCapabilityFacade } = await loadFacade()
  const owner = getDesktopDocument()
  const store = getDefaultStore()
  const binding = await makeVisibleRendererBinding(owner, store)
  const facade = makeCapabilityFacade({
    document: owner.owner,
    services: binding.capabilities,
    legacy: {
      openExternal: ipcServices.fs.openExternal,
      inspectCookieHealth: ipcServices.browserCookies.inspectCookieHealth,
      hiddenThumbnail: ipcServices.thumbnail.getThumbnailPath
    }
  })
  const ready: string[] = []
  const linkCalls: string[] = []
  const callback = (generation: string) => (url: string) => {
    linkCalls.push(`${generation}:${url}`)
    record('deeplink-callback', generation, url)
  }
  const observeReady = (value: Promise<void>, generation: string) => {
    void value.then(
      () => {
        ready.push(generation)
        record('visible-ready', generation)
      },
      (error: unknown) => {
        ready.push(`${generation}:failed`)
        record('visible-rejected', generation, error)
      }
    )
  }
  const Visible = ({ generation }: { readonly generation: string }) => {
    const state = useAtomValue(downloadRecordsAtom)
    useEffect(() => {
      const original = callback(generation)
      binding.links.on('download:deeplink', original)
      const lease = binding.acquireVisibleBinding({
        prefix: (event) => {
          record('visible-prefix', event)
          if (event._tag === 'Queued') {
            // This composition reads the same projected records as the application.
            const item = event.item
            if (
              typeof item.title === 'string' &&
              (typeof item.description === 'string' || item.description === undefined)
            ) {
              store.set(addDownloadAtom, {
                id: item.id,
                url: item.url,
                title: item.title,
                type: item.type,
                status: item.status,
                createdAt: item.createdAt,
                description: item.description
              })
            }
          }
        },
        deeplink: () => {},
        iconMenu: () => {}
      })
      observeReady(lease.ready, generation)
      return () => {
        binding.links.removeListener('download:deeplink', original)
        lease.release()
      }
    }, [generation])
    return h(
      'output',
      { 'data-bound-downloads': generation },
      Array.from(state.values(), (item) => item.title).join('|')
    )
  }
  const show = (generation: string) => root.render(h(Visible, { key: generation, generation }))
  await flush(() => show('first'))
  const downloads = getStream('Downloads.Watch')
  const links = getStream('Downloads.WatchDeeplink')
  const menu = getStream('Player.WatchIconMenu')
  assert.notEqual(links.request.client, downloads.request.client)
  const read = facade.download.getActiveDownloads()
  void read.catch((error: unknown) => record('active-read-failure', error))
  await flush()
  assert.equal(activeRequests.length, 0, 'Held registration blocks actual facade read')
  await flush(() => register(downloads))
  const pending = activeRequests[0]
  assert(pending, 'Registered active stream starts the held facade read')
  assert.equal(pending.client, downloads.request.client)
  if (caseName === 'visible-partial') {
    await flush(() => exitFrame(menu.request, Exit.void))
    assert.deepEqual(ready, ['first:failed'])
    finish(pending, [])
    await read
    snapshot('visible-partial-failure')
  } else if (caseName.startsWith('visible-ended-')) {
    const ended = caseName === 'visible-ended-menu' ? menu : links
    const waiting = ended === menu ? links : menu
    await flush(() => register(ended))
    assert.deepEqual(ready, [], 'Visible startup still awaits its third registration')
    await flush(() => exitFrame(ended.request, Exit.void))
    assert.deepEqual(
      ready,
      ['first:failed'],
      'Registered visible observer retirement aborts startup'
    )
    assert(retiredStreams.has(waiting), 'Visible rollback interrupts the unregistered observer')
    assert(
      retiredStreams.has(downloads),
      'Visible rollback interrupts the Registered Downloads watch'
    )
    await flush(() => register(waiting))
    assert.deepEqual(ready, ['first:failed'], 'Late registration cannot reopen the visible join')
    await assertEnded(owner, ended, 1)
    await assertEnded(owner, downloads, 1)
    assert.deepEqual(owner.owner.delivery.stats(), { tokens: 2, pending: 0 })
    finish(pending, [])
    assert.deepEqual(await read, [], 'Accepted active read survives visible startup rollback')
    snapshot('visible-registered-observer-ended')
  } else {
    await flush(() => {
      register(links)
      register(menu)
    })
    assert.deepEqual(ready, ['first'])
    await flush(() => notify(downloads, 1, { _tag: 'Queued', item: activity }))
    assert.equal(target.textContent, activity.title)
    const retainedPrefix = binding.prefixes.on('Removed', () => {})
    await flush(() => root.render(null))
    assert.equal(target.textContent, '')
    await flush(() => {
      notify(downloads, 2, {
        _tag: 'Queued',
        item: { ...activity, id: 'zero', title: 'Lost zero-port frame' }
      })
      notify(links, 1, { url: 'hidden', type: 'single' })
    })
    await owner.runtime.runPromise(
      owner.owner.delivery.awaitCuts([
        { token: downloads.token, epoch: downloads.epoch, through: 2 }
      ])
    )
    assert(
      !Array.from(store.get(downloadRecordsAtom).values()).some(({ id }) => id === 'zero'),
      'Live stream with no Queued port applies the cut without publishing state'
    )
    await flush(() => binding.prefixes.removeListener('Removed', retainedPrefix))
    await flush(() =>
      notify(downloads, 3, {
        _tag: 'Queued',
        item: { ...activity, id: 'old', title: 'Lost old frame' }
      })
    )
    assert.deepEqual(linkCalls, ['first:hidden'], 'Leaked original receives hidden delivery')
    await flush(() => show('second'))
    const replacement = getStream('Downloads.Watch')
    assert.notEqual(replacement.request.message.id, downloads.request.message.id)
    assert.equal(replacement.request.client, downloads.request.client)
    await flush(() => {
      register(replacement)
      register(getStream('Player.WatchIconMenu'))
    })
    assert.deepEqual(ready, ['first', 'second'])
    assert.equal(
      target.textContent,
      activity.title,
      'Remount retains ledger without replaying obsolete frame'
    )
    await flush(() => notify(links, 2, { url: 'remounted', type: 'single' }))
    assert.deepEqual(linkCalls, ['first:hidden', 'first:remounted', 'second:remounted'])
    finish(pending, [])
    assert.deepEqual(await read, [], 'Accepted old read can still settle after remount')
    snapshot('visible-remount')
  }
  await flush(() => root.unmount())
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0)
  assert.deepEqual(owner.owner.delivery.stats(), { tokens: 0, pending: 0 })
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'All document leases released')
  assert.equal(retained.documents, 0, 'Document budget released')
  record('retention', retained)
}

const runVisibleSuppliers = async () => {
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const { createStore, useAtomValue } = await import('jotai')
  const { historyDownloadsArrayAtom } = await import('../src/renderer/src/store/downloads.js')
  const { ipcServices } = await import('../src/renderer/src/lib/ipc.js')
  const { makeVisibleRendererBinding } = await loadBindings()
  const owner = getDesktopDocument()
  const store = createStore()
  const binding = await makeVisibleRendererBinding(owner, store)
  // This required scenario also bundles against the pre-integration checkpoint.
  assert(
    'makeSuppliers' in binding && typeof binding.makeSuppliers === 'function',
    'Composed visible witness requires the integrated makeSuppliers entry'
  )
  const suppliers: unknown = binding.makeSuppliers({
    openExternal: ipcServices.fs.openExternal,
    inspectCookieHealth: ipcServices.browserCookies.inspectCookieHealth,
    hiddenThumbnail: ipcServices.thumbnail.getThumbnailPath,
    importLocal: ({ paths }: { paths: readonly string[] }) =>
      ipcServices.transcript.importLocal({ paths: [...paths] })
  })
  assert(suppliers && typeof suppliers === 'object')
  assert('syncHistory' in suppliers && typeof suppliers.syncHistory === 'function')
  assert('hookClients' in suppliers && suppliers.hookClients)
  const { hookClients, syncHistory } = suppliers
  assert(typeof hookClients === 'object')
  assert('importLocal' in hookClients && typeof hookClients.importLocal === 'function')
  const { importLocal } = hookClients

  const lifecycle: string[] = []
  const imports: unknown[] = []
  const settlements: string[] = []
  const VisibleHistory = ({ generation }: { readonly generation: string }) => {
    const history = useAtomValue(historyDownloadsArrayAtom, { store })
    useEffect(() => {
      lifecycle.push(`setup:${generation}`)
      const lease = binding.acquireVisibleBinding({
        prefix: (event) => record('history-binding-prefix', generation, event),
        deeplink: () => {},
        iconMenu: () => {}
      })
      void lease.ready.then(
        () => record('history-binding-ready', generation),
        (error: unknown) => record('history-binding-rejected', generation, error)
      )
      if (generation === 'first') {
        const pending: Promise<void> = syncHistory()
        void pending.then(
          () => {
            settlements.push('resolved')
            record('history-sync-resolved')
          },
          (error: unknown) => {
            settlements.push('rejected')
            record('history-sync-rejected', error)
          }
        )
      }
      return () => {
        lifecycle.push(`cleanup:${generation}`)
        lease.release()
      }
    }, [generation])
    return h(
      'output',
      { 'data-bound-history': generation },
      history.map(({ title }) => title).join('|')
    )
  }
  const show = (generation: string) =>
    root.render(h(VisibleHistory, { key: generation, generation }))

  await flush(() => show('first'))
  const downloads = getStream('Downloads.Watch')
  await flush(() => {
    register(getStream('Downloads.WatchDeeplink'))
    register(getStream('Player.WatchIconMenu'))
  })
  assert.equal(boundHistoryRequests.length, 0, 'Held Downloads Registered blocks supplier history')
  assert.equal(historyRequests.length, 0, 'Supplier history stays off the legacy history channel')
  assert.deepEqual(settlements, [])
  await flush(() => register(downloads))
  assert.equal(
    boundHistoryRequests.length,
    1,
    'Downloads Registered releases one supplier history read'
  )
  const pending = boundHistoryRequests[0]
  assert(pending)
  assert.equal(pending.client, downloads.request.client)
  assert.deepEqual(pending.message.payload, { token: downloads.token })
  snapshot('bound-history-pending')

  await flush(() => root.render(null))
  assert.equal(target.innerHTML, '')
  await flush(() => show('second'))
  const replacement = getStream('Downloads.Watch')
  assert.notEqual(replacement.request.message.id, downloads.request.message.id)
  await flush(() => {
    register(replacement)
    register(getStream('Downloads.WatchDeeplink'))
    register(getStream('Player.WatchIconMenu'))
  })
  assert.deepEqual(lifecycle, ['setup:first', 'cleanup:first', 'setup:second'])
  assert.deepEqual(settlements, [], 'History reply remains held across component remount')
  assert.equal(target.textContent, '')
  const older = {
    ...historyRow('bound-history-older'),
    createdAt: 10,
    downloadedAt: 20,
    completedAt: 20
  }
  const newer = {
    ...historyRow('bound-history-newer'),
    createdAt: 30,
    downloadedAt: 40,
    completedAt: 40
  }
  const publications: unknown[] = []
  const unsubscribe = store.sub(historyDownloadsArrayAtom, () => {
    publications.push(
      store.get(historyDownloadsArrayAtom).map(({ id, downloadedAt }) => ({ id, downloadedAt }))
    )
  })
  await flush(() => finish(pending, [older, newer]))
  unsubscribe()
  assert.deepEqual(settlements, ['resolved'])
  assert.deepEqual(publications, [
    [
      { id: newer.id, downloadedAt: 40 },
      { id: older.id, downloadedAt: 20 }
    ]
  ])
  assert.equal(target.textContent, 'bound-history-newer|bound-history-older')
  assert.equal(boundHistoryRequests.length, 1, 'Remount publishes the held reply without a retry')
  snapshot('bound-history-after-remount')

  const importPaths = ['/fixture/clip.mp4', '/fixture/audio.wav']
  const beforeImport = requests.length
  await flush(() => {
    const result: Promise<unknown> = importLocal(importPaths)
    void result.then(
      (value) => imports.push(value),
      (error: unknown) => record('legacy-transcript-import-rejected', error)
    )
  })
  assert.deepEqual(legacyTranscriptImports, [{ paths: importPaths }])
  assert.deepEqual(imports, [transcriptImportResult])
  assert.equal(
    requests.length,
    beforeImport,
    'Explicit legacy transcript port sends no RPC request'
  )

  await flush(() => root.unmount())
  assert.deepEqual(lifecycle, ['setup:first', 'cleanup:first', 'setup:second', 'cleanup:second'])
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0)
  assert.deepEqual(owner.owner.delivery.stats(), { tokens: 0, pending: 0 })
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'Composed suppliers release every document lease')
  assert.equal(retained.documents, 0, 'Composed suppliers release the document budget')
  record('history-binding-lifecycle', lifecycle)
  record('retention', retained)
}

if (
  scenario === 'app' ||
  scenario === 'capture' ||
  captureSelected ||
  selectionScenario ||
  deeplinkScenario ||
  videoScenario ||
  filesScenario ||
  socialScenario ||
  settingsScenario ||
  weakThumbnail !== undefined
) {
  await import('../src/renderer/src/assets/main.css')
  await import('../src/renderer/src/assets/global.css')
  const { getDesktopDocument } = await import('../src/renderer/src/legacy/document.js')
  const { DesktopAtomProvider } = await import('../src/renderer/src/runtime/DesktopAtomProvider.js')
  const i18n = (await import('../src/renderer/src/i18n.js')).default
  const owner = getDesktopDocument()
  const page =
    scenario === 'capture' || captureSelected
      ? (await import('../src/renderer/src/pages/ShareCapture.js')).ShareCapturePage
      : (await import('../src/renderer/src/App.js')).default
  const linkChannel = 'download:deeplink'
  const droppedLink = { url: supersededPlaylistUrl, type: 'playlist' }
  if (deeplinkScenario) {
    assert.equal(native.listenerCount(linkChannel), 0)
    assert.equal(count('Downloads.WatchDeeplink'), 0)
    emit(linkChannel, droppedLink)
  }
  await flush(() =>
    root.render(
      h(
        StrictMode,
        null,
        h(
          DesktopAtomProvider,
          { document: owner, failureMessage: () => i18n.t('errors.desktopConnectionLost') },
          h(page)
        )
      )
    )
  )
  snapshot('mount')
  if (weakThumbnail !== undefined) {
    const wireBefore = requests.length
    const legacyBefore = legacyThumbnailCalls.length
    const item = { ...activity, thumbnail: weakThumbnail.value }
    await flush(() => {
      if (selectedApp) {
        notify(getStream('Downloads.Watch'), 1, { _tag: 'Queued', item })
      } else {
        emit('download:queued', item)
      }
    })
    const message = document.body.textContent
    assert(message.includes(i18n.t('error.title')))
    assert.match(message, /startsWith/)
    const rendererError = rendererErrors[0]
    assert(rendererError instanceof TypeError)
    assert.match(rendererError.stack ?? '', /useCachedThumbnail|classifyThumbnailUrl/)
    // The new row also renders a platform icon, which can request its own image.
    assert(legacyThumbnailCalls.slice(legacyBefore).every(([url]) => typeof url === 'string'))
    const thumbnailPayload = S.Struct({ url: S.String })
    assert(
      requests
        .slice(wireBefore)
        .filter(({ message }) => message.tag === 'Thumbnail.GetThumbnailPath')
        .every((request) => S.is(thumbnailPayload)(decodePayload(request)))
    )
    record('thumbnail-classification', weakThumbnail.value, rendererError.name)
  } else if (deeplinkScenario) {
    const { desktopRouter } = await import('../src/renderer/src/router.js')
    const { ipcEvents } = await import('../src/renderer/src/lib/ipc.js')
    const calls = () => (selectedApp ? boundPlaylists.length : playlistRequests.length)
    const link = { url: currentPlaylistUrl, type: 'playlist' }
    const stream = selectedApp ? getStream('Downloads.WatchDeeplink') : undefined
    const sendLink = (sequence: number) =>
      stream ? notify(stream, sequence, link) : emit(linkChannel, link)
    assert.equal(desktopRouter.state.location.pathname, '/about')
    assert.equal(calls(), 0, 'A link sent before any listener is not replayed')
    await flush(() => sendLink(1))
    assert.equal(
      desktopRouter.state.location.pathname,
      '/about',
      'The layout-only consumer ignores the legacy object argument'
    )
    assert.equal(calls(), 0, 'The layout alone does not fetch playlist metadata')
    record('deeplink-observation', 'layout-only', desktopRouter.state.location.pathname)

    await act(async () => {
      await desktopRouter.navigate({ to: '/' })
    })
    await flush()
    assert.equal(calls(), 0, 'The dialog does not replay either earlier link')
    const payloads: unknown[][] = []
    const original = (...args: unknown[]) => payloads.push(args)
    const wrapper = ipcEvents.on(linkChannel, original)
    ipcEvents.removeListener(linkChannel, original)
    await flush(() => sendLink(2))
    assert.deepEqual(payloads, [[link]], 'The mismatch retains the exact one-object callback')
    ipcEvents.removeListener(linkChannel, wrapper)
    assert(document.querySelector('button[data-slot="dialog-close"]'), 'The link opens the dialog')
    await act(async () => {
      await waitForTimer(110)
    })
    await flush()
    assert.equal(calls(), 1, 'The dialog fetches exactly one playlist')
    assert.deepEqual(positionalPlaylistReads, selectedApp ? [] : [[link.url]])
    const request = boundPlaylists[0]
    if (stream) {
      assert(request)
      assert.notEqual(stream.request.client, getStream('Downloads.Watch').request.client)
      assert.deepEqual(decodePayload(request), { url: link.url })
      await flush(() => finish(request, playlistInfo))
    } else {
      const pending = playlistRequests[0]
      assert(pending)
      await flush(() => pending.resolve(playlistInfo))
    }
    const member = playlistInfo.entries[0]?.title
    assert(member && document.body.textContent.includes(member))
    record('deeplink-observation', 'dialog-and-layout', payloads, member)
  } else if (videoScenario) {
    const { desktopRouter } = await import('../src/renderer/src/router.js')
    const { getDefaultStore } = await import('jotai')
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const store = getDefaultStore()
    const active = (id: string) => store.get(downloadRecordsAtom).get(`active:${id}`)
    const click = async (key: string) => {
      const label = i18n.t(key)
      const button = [...document.querySelectorAll('button')].find(
        (control) => control.textContent.trim() === label
      )
      assert(button, label)
      await flush(() => button.click())
    }
    await act(async () => {
      await desktopRouter.navigate({ to: '/' })
    })
    await flush()
    const videoAtoms = await import('../src/renderer/src/store/video.js')
    const oldVideoUrl = 'https://www.youtube.com/watch?v=older-fixture'
    const newVideoUrl = 'https://www.youtube.com/watch?v=newer-fixture'
    const currentVideoTitle = 'Current single video fixture'
    const olderVideoTitle = 'Superseded single video fixture'
    const format = { format_id: '22', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 720 }
    const videoInfo = {
      id: 'newer-fixture',
      title: currentVideoTitle,
      webpage_url: newVideoUrl,
      description: false,
      formats: [format]
    }
    const currentCommand = 'current metadata command'
    holdVideoMetadata = true
    const currentLinks = selectedApp ? getStream('Downloads.WatchDeeplink') : undefined
    const openVideoLink = async (sequence: number, url: string) => {
      const link = { url, type: 'single' }
      await flush(() =>
        currentLinks ? notify(currentLinks, sequence, link) : emit('download:deeplink', link)
      )
      await act(async () => {
        await waitForTimer(110)
      })
      await flush()
    }
    await openVideoLink(1, oldVideoUrl)
    const close = document.querySelector('button[data-slot="dialog-close"]')
    assert(close instanceof browser.HTMLButtonElement)
    await flush(() => close.click())
    await openVideoLink(2, newVideoUrl)
    assert.deepEqual(
      videoMetadataReads.map(({ url }) => url),
      [oldVideoUrl, newVideoUrl]
    )
    const [olderMetadata, currentMetadata] = videoMetadataReads
    assert(olderMetadata && currentMetadata)
    await flush(() =>
      currentMetadata.reply.resolve({ info: videoInfo, ytDlpCommand: currentCommand })
    )
    assert.equal(store.get(videoAtoms.currentVideoInfoAtom), videoInfo)
    assert.equal(store.get(videoAtoms.currentVideoInfoSourceUrlAtom), newVideoUrl)
    assert.equal(store.get(videoAtoms.videoInfoCommandAtom), currentCommand)
    assert(
      document.body.textContent.includes(currentVideoTitle) ||
        [...document.querySelectorAll('input')].some((input) => input.value === currentVideoTitle)
    )
    await flush(() =>
      olderMetadata.reply.resolve({
        info: { ...videoInfo, title: olderVideoTitle },
        ytDlpCommand: 'superseded metadata command'
      })
    )
    assert.equal(store.get(videoAtoms.currentVideoInfoAtom), videoInfo)
    assert.equal(store.get(videoAtoms.videoInfoCommandAtom), currentCommand)
    assert.equal(count('Downloads.GetVideoInfoWithCommand'), 0)

    const formatControl = document.getElementById('video-22')
    assert(formatControl instanceof browser.HTMLButtonElement)
    await flush(() => formatControl.click())
    const videoDirectoryStart = count('Files.SelectDirectory')
    const legacyVideoDirectoryStart = positionalDirectoryCalls.length
    await click('download.autoFolderPlaceholder')
    assert(!document.body.textContent.includes(singleVideoDirectory))
    await click('download.autoFolderPlaceholder')
    assert(document.body.textContent.includes(singleVideoDirectory))
    assert.deepEqual(
      requests
        .filter(({ message }) => message.tag === 'Files.SelectDirectory')
        .slice(videoDirectoryStart)
        .map(decodePayload),
      selectedApp ? [undefined, undefined] : []
    )
    assert.deepEqual(
      positionalDirectoryCalls.slice(legacyVideoDirectoryStart),
      selectedApp ? [] : [[], []]
    )
    await click('download.downloadVideo')
    const admittedStart = (index: number) => {
      const starts = requests.filter(({ message }) => message.tag === 'Downloads.StartDownload')
      assert.equal(starts.length, selectedApp ? index + 1 : 0)
      assert.equal(legacyVideoStarts.length, selectedApp ? 0 : index + 1)
      const request = starts[index]
      const payload = request
        ? decodePayload(request)
        : { id: legacyVideoStarts[index]?.[0], options: legacyVideoStarts[index]?.[1] }
      const start = S.decodeUnknownSync(S.Struct({ id: S.String, options: S.Unknown }))(payload)
      assert.match(start.id, /^download_\d+_[a-z\d]+$/)
      return { start, request }
    }
    const { start, request: selectedStart } = admittedStart(0)
    const startOptions = {
      url: newVideoUrl,
      type: 'video',
      singleVideo: true,
      format: '22/bestvideo+bestaudio/best',
      audioFormat: '',
      startTime: undefined,
      endTime: undefined,
      customDownloadPath: singleVideoDirectory,
      title: currentVideoTitle,
      thumbnail: undefined,
      description: false,
      channel: undefined,
      uploader: undefined,
      viewCount: undefined,
      duration: undefined,
      selectedFormat: format
    }
    assert.deepEqual(start.options, startOptions)
    assert.equal(active(start.id), undefined, 'The manual form has not continued yet')
    const newDownload = { ...activity, id: start.id, title: currentVideoTitle, url: newVideoUrl }
    const currentDownloads = selectedApp ? getStream('Downloads.Watch') : undefined
    if (currentDownloads && selectedStart) {
      await flush(() =>
        exitFrame(
          selectedStart,
          Exit.succeed({
            exit: { _tag: 'Success', value: true },
            cuts: [{ token: currentDownloads.token, epoch: currentDownloads.epoch, through: 1 }]
          })
        )
      )
      assert.equal(active(start.id), undefined, 'The reply waits for the queued observation')
      await flush(() => notify(currentDownloads, 1, { _tag: 'Queued', item: newDownload }))
    } else {
      await flush(() => emit('download:queued', newDownload))
      await flush(() => legacyVideoStartReply.resolve(true))
    }
    assert.equal(active(start.id)?.title, currentVideoTitle)
    assert.equal(document.querySelector('button[data-slot="dialog-close"]'), null)
    record(
      'video-observation',
      'single-video-start',
      currentCommand,
      startOptions,
      active(start.id)?.title
    )

    const quickUrl = 'https://www.youtube.com/watch?v=quick-fixture'
    clipboardText = quickUrl
    legacyVideoStartReply = Promise.withResolvers<boolean>()
    await click('download.pasteUrlButton')
    assert.equal(document.querySelector('textarea')?.value, quickUrl)
    await click('download.fetch')
    const { start: quick, request: selectedQuick } = admittedStart(1)
    const quickOptions = {
      url: quickUrl,
      type: 'video',
      format: 'bestvideo+bestaudio[abr<=320]/bestvideo+bestaudio/best',
      containerFormat: 'auto',
      customDownloadPath: undefined
    }
    assert.deepEqual(quick.options, quickOptions)
    assert.equal(
      active(quick.id)?.status,
      'pending',
      'One-click start first adds its optimistic row'
    )
    const duplicate = { ...activity, id: quick.id, url: quickUrl, title: 'Duplicate queued signal' }
    if (currentDownloads && selectedQuick) {
      await flush(() =>
        exitFrame(
          selectedQuick,
          Exit.succeed({
            exit: { _tag: 'Success', value: false },
            cuts: [{ token: currentDownloads.token, epoch: currentDownloads.epoch, through: 2 }]
          })
        )
      )
      assert.equal(active(quick.id)?.status, 'pending', 'The pending row stays until the cut')
      await flush(() => notify(currentDownloads, 2, { _tag: 'Queued', item: duplicate }))
    } else {
      await flush(() => emit('download:queued', duplicate))
      await flush(() => legacyVideoStartReply.resolve(false))
    }
    assert.equal(active(quick.id), undefined, 'A false one-click result removes its optimistic row')
    assert.equal(videoMetadataReads.length, 2, 'Quick start does not request metadata')
    record('video-observation', 'one-click-start', quickOptions, 'optimistic row removed')

    clipboardText = [currentPlaylistUrl, supersededPlaylistUrl].join('\n')
    await click('download.pasteUrlButton')
    assert.equal(document.querySelector('textarea')?.value, clipboardText)
    await click('download.fetch')
    const admittedPlaylist = (index: number, url: string) => {
      assert.equal(boundPlaylistStarts.length, selectedApp ? index + 1 : 0)
      assert.equal(positionalPlaylistStarts.length, selectedApp ? 0 : index + 1)
      const request = boundPlaylistStarts[index]
      const legacy = positionalPlaylistStarts[index]
      const options = {
        url,
        type: 'video',
        format: quickOptions.format,
        containerFormat: 'auto',
        customDownloadPath: undefined
      }
      assert.deepEqual(request ? decodePayload(request) : { options: legacy?.options }, { options })
      return { request, legacy, options }
    }
    const firstBatch = admittedPlaylist(0, currentPlaylistUrl)
    const batchMember = { ...activity, id: 'batch-playlist-member', title: 'Queued batch member' }
    const batchReply = {
      groupId: 'batch-group',
      playlistId: playlistInfo.id,
      playlistTitle: playlistInfo.title,
      type: 'video',
      totalCount: 1,
      startIndex: 1,
      endIndex: 1,
      entries: [
        {
          downloadId: batchMember.id,
          entryId: 'batch-entry',
          title: batchMember.title,
          url: batchMember.url,
          index: 1
        }
      ]
    }
    if (currentDownloads && firstBatch.request) {
      const request = firstBatch.request
      await flush(() =>
        exitFrame(
          request,
          Exit.succeed({
            exit: { _tag: 'Success', value: batchReply },
            cuts: [{ token: currentDownloads.token, epoch: currentDownloads.epoch, through: 3 }]
          })
        )
      )
      assert.equal(boundPlaylistStarts.length, 1, 'The second submission waits for the first cut')
      assert.equal(active(batchMember.id), undefined)
      await flush(() => notify(currentDownloads, 3, { _tag: 'Queued', item: batchMember }))
    } else {
      await flush(() => emit('download:queued', batchMember))
      await flush(() => firstBatch.legacy?.reply.resolve(batchReply))
    }
    assert.equal(active(batchMember.id)?.title, batchMember.title)
    const secondBatch = admittedPlaylist(1, supersededPlaylistUrl)
    const emptyBatch = { ...batchReply, groupId: 'empty-batch', totalCount: 0, entries: [] }
    await flush(() => {
      if (secondBatch.request) {
        finish(secondBatch.request, emptyBatch)
      } else {
        secondBatch.legacy?.reply.resolve(emptyBatch)
      }
    })
    assert.equal(document.querySelector('textarea'), null)
    assert.equal(count('Downloads.GetPlaylistInfo'), 0)
    assert.equal(legacyPlaylistCalls, 0)
    record(
      'video-observation',
      'one-click-playlist-batch',
      firstBatch.options,
      secondBatch.options,
      active(batchMember.id)?.title
    )
    const requestBeforeProfiles = requests.length
    const legacyBeforeProfiles = legacyProfileLists.length
    showSavedProfiles = true
    await click('instagramResume.savedProfiles')
    const profileLists = requests
      .slice(requestBeforeProfiles)
      .filter(({ message }) => profileListRoutes.some(({ procedure }) => procedure === message.tag))
    assert.deepEqual(
      profileLists.map((request) => [request.message.tag, decodePayload(request)]),
      selectedApp ? profileListRoutes.map(({ procedure }) => [procedure, undefined]) : []
    )
    assert.deepEqual(
      legacyProfileLists.slice(legacyBeforeProfiles),
      selectedApp ? [] : profileListRoutes.map(({ legacy }) => [legacy])
    )
    const shownProfiles = [...document.querySelectorAll('[role="listbox"] [role="option"]')].map(
      (option) => option.querySelector('span')?.textContent
    )
    assert.deepEqual(
      shownProfiles,
      [listedInstagram, listedFansly, listedOnlyFans, listedSocial].map((profile) => `@${profile}`)
    )
    record('video-observation', 'saved-profiles', shownProfiles)
    const profileOption = [...document.querySelectorAll('[role="listbox"] [role="option"]')].find(
      (option) => option.querySelector('span')?.textContent === `@${listedInstagram}`
    )
    assert(profileOption instanceof browser.HTMLElement)
    await flush(() => profileOption.click())
    assert(document.body.textContent.includes(i18n.t('instagramResume.unscanned')))
    await click('instagramResume.map')
    assert(document.body.textContent.includes(i18n.t('instagramResume.stop')))
    const inspections = () =>
      requests.filter(({ message }) => message.tag === 'Downloads.InspectInstagramProfile')
    assert.equal(selectedApp ? inspections().length : legacyInstagramCalls.length, 2)
    await act(async () => {
      await waitForTimer(1050)
    })
    await flush()
    const expectedInspections = [[], ['posts'], []]
    assert.deepEqual(
      inspections().map(decodePayload),
      selectedApp
        ? expectedInspections.map((categories) => ({ url: instagramUrl, categories }))
        : []
    )
    assert.deepEqual(
      legacyInstagramCalls,
      selectedApp
        ? []
        : expectedInspections.map((categories) => [
            'download.inspectInstagramProfile',
            instagramUrl,
            categories
          ])
    )
    await click('instagramResume.stop')
    const cancellations = requests.filter(
      ({ message }) => message.tag === 'Downloads.CancelInstagramProfileMapping'
    )
    assert.deepEqual(cancellations.map(decodePayload), selectedApp ? [{ url: instagramUrl }] : [])
    assert.deepEqual(
      legacyInstagramCalls.slice(3),
      selectedApp ? [] : [['download.cancelInstagramProfileMapping', instagramUrl]]
    )
    await flush(() =>
      mappedInstagram.resolve({
        ...instagramInspection,
        categories: [
          {
            category: 'posts',
            state: 'cancelled',
            sourceCount: 1,
            assetCount: 2,
            items: [instagramItem]
          }
        ],
        totalSourceCount: 1,
        totalAssetCount: 2
      })
    )
    assert.equal(document.body.textContent.includes(i18n.t('instagramResume.stop')), false)
    assert(document.body.textContent.includes(instagramItem.title))
    await click('download.autoFolderPlaceholder')
    assert(!document.body.textContent.includes(instagramDirectory))
    await click('download.autoFolderPlaceholder')
    assert(document.body.textContent.includes(instagramDirectory))
    const profileDirectories = requests
      .filter(({ message }) => message.tag === 'Files.SelectDirectory')
      .slice(videoDirectoryStart + 2)
      .map(decodePayload)
    assert.deepEqual(profileDirectories, selectedApp ? [undefined, undefined] : [])
    assert.deepEqual(
      positionalDirectoryCalls.slice(legacyVideoDirectoryStart + 2),
      selectedApp ? [] : [[], []]
    )
    await click('instagramProfile.downloadSelected')
    const instagramOptions = {
      inspectionId: instagramInspectionId,
      itemIds: [instagramItem.id],
      categories: ['posts'],
      customDownloadPath: instagramDirectory
    }
    const instagramRequest = requests.filter(
      ({ message }) => message.tag === 'Downloads.StartInstagramProfileDownload'
    )
    assert.deepEqual(
      instagramRequest.map(decodePayload),
      selectedApp ? [{ input: instagramOptions }] : []
    )
    assert.deepEqual(
      legacyInstagramCalls.slice(4),
      selectedApp ? [] : [['download.startInstagramProfileDownload', instagramOptions]]
    )
    const instagramRow = { ...activity, id: 'instagram-queued-item', title: instagramItem.title }
    const instagramResult = {
      groupId: 'instagram-group',
      username: listedInstagram,
      totalSourceCount: 1,
      totalAssetCount: 2,
      tasks: [{ downloadId: instagramRow.id, category: 'posts', sourceCount: 1, assetCount: 2 }]
    }
    const instagramStart = instagramRequest[0]
    if (currentDownloads && instagramStart) {
      await flush(() =>
        exitFrame(
          instagramStart,
          Exit.succeed({
            exit: { _tag: 'Success', value: instagramResult },
            cuts: [{ token: currentDownloads.token, epoch: currentDownloads.epoch, through: 4 }]
          })
        )
      )
      assert.equal(active(instagramRow.id), undefined)
      await flush(() => notify(currentDownloads, 4, { _tag: 'Queued', item: instagramRow }))
    } else {
      await flush(() => emit('download:queued', instagramRow))
      await flush(() => instagramStarts.resolve(instagramResult))
    }
    const instagramNotice = i18n.t('instagramProfile.downloadStarted', { count: 2 })
    await act(async () => {
      await waitForTimer(20)
      await turns(12)
    })
    assert(document.body.textContent.includes(instagramNotice))
    assert.equal(active(instagramRow.id)?.title, instagramItem.title)
    record(
      'video-observation',
      'instagram-mapping',
      expectedInspections,
      instagramOptions,
      instagramNotice
    )
    for (const [index, route] of browserProfileRoutes.entries()) {
      const selectedEnqueue = selectedApp && route.username === listedOnlyFans
      const currentWire = requests.length
      const currentRaw = rawBrowserProfileCalls.length
      const nextRawStart = rawBrowserProfileStarts.length
      await click('instagramResume.savedProfiles')
      const option = [...document.querySelectorAll('[role="listbox"] [role="option"]')].find(
        (node) => node.querySelector('span')?.textContent === `@${route.username}`
      )
      assert(option instanceof browser.HTMLElement, route.username)
      await flush(() => option.click())
      const dialog = document.querySelector('[role="dialog"]')
      assert(dialog?.textContent.includes(`701 / ${route.itemId}`), route.username)
      const firstCommand = { url: route.url, action: 'get' }
      const rawCommand =
        route.username === listedFansly ? { ...firstCommand, category: 'media' } : firstCommand
      const selectedCommands = () =>
        requests.filter(({ message }) => message.tag === route.command).map(decodePayload)
      const commandPayload = { input: rawCommand }
      const assertCommands = (times: number) => {
        assert.deepEqual(
          selectedCommands(),
          selectedApp ? Array.from({ length: times }, () => commandPayload) : []
        )
        assert.deepEqual(
          rawBrowserProfileCalls
            .slice(currentRaw)
            .filter(([channel]) => channel === route.commandChannel),
          selectedApp
            ? []
            : Array.from({ length: times }, () => [route.commandChannel, [rawCommand]])
        )
      }
      assertCommands(2)
      const selection = [...dialog.querySelectorAll('button')].find(
        (node) => node.textContent.trim() === i18n.t('onlyFans.selectNotDownloaded', { count: 1 })
      )
      assert(selection && !selection.disabled)
      await flush(() => selection.click())
      const submit = [...dialog.querySelectorAll('button')].find(
        (node) => node.textContent.trim() === `${i18n.t('instagramProfile.downloadSelected')} (1)`
      )
      assert(submit && !submit.disabled)
      await flush(() => submit.click())
      const enqueue = { url: route.url, itemIds: [route.itemId], customDownloadPath: undefined }
      const starts = requests
        .slice(currentWire)
        .filter(({ message }) => message.tag === route.enqueue)
      assert.deepEqual(starts.map(decodePayload), selectedEnqueue ? [{ input: enqueue }] : [])
      const rawStarts = () =>
        rawBrowserProfileCalls
          .slice(currentRaw)
          .filter(([channel]) => channel === route.enqueueChannel)
      assert.deepEqual(rawStarts(), selectedEnqueue ? [] : [[route.enqueueChannel, [enqueue]]])
      const queuedRow = {
        ...activity,
        id: `queued-profile-${route.username}`,
        title: route.username
      }
      const notice = i18n.t('onlyFans.queued', { count: 1 })
      const sequence = 5 + index
      const queueProfile = () =>
        currentDownloads
          ? notify(currentDownloads, sequence, { _tag: 'Queued', item: queuedRow })
          : emit('download:queued', queuedRow)
      if (selectedEnqueue && currentDownloads && starts[0]) {
        const request = starts[0]
        await flush(() =>
          exitFrame(
            request,
            Exit.succeed({
              exit: { _tag: 'Success', value: { count: 1 } },
              cuts: [
                { token: currentDownloads.token, epoch: currentDownloads.epoch, through: sequence }
              ]
            })
          )
        )
        assert(!dialog.textContent.includes(notice), 'The count awaits its queued prefix')
        assert.equal(active(queuedRow.id), undefined)
        await flush(queueProfile)
      } else {
        const start = rawBrowserProfileStarts[nextRawStart]
        assert(start)
        await flush(queueProfile)
        await flush(() => start.resolve({ count: 1 }))
      }
      assert.equal(active(queuedRow.id)?.title, route.username)
      assert(dialog.textContent.includes(notice))
      assertCommands(3)
      record('video-observation', 'browser-profile', route.username, rawCommand, enqueue, notice)
      const dismiss = dialog.querySelector('button[data-slot="dialog-close"]')
      assert(dismiss instanceof browser.HTMLButtonElement)
      await flush(() => dismiss.click())
    }
    const thumbnailInputs = [
      {},
      { thumbnail: undefined },
      { thumbnail: null },
      { thumbnail: false },
      { thumbnail: 0 },
      { thumbnail: Number.NaN },
      { thumbnail: '' },
      { thumbnail: thumbSource }
    ]
    const thumbnailWireStart = requests.length
    const thumbnailLegacyStart = legacyThumbnailCalls.length
    for (const [index, input] of thumbnailInputs.entries()) {
      const url = `https://www.youtube.com/watch?v=thumbnail-fixture-${index}`
      const title = `Preview thumbnail ${index}`
      const metadataStart = videoMetadataReads.length
      await openVideoLink(3 + index, url)
      const metadata = videoMetadataReads[metadataStart]
      assert.equal(metadata?.url, url)
      await flush(() =>
        metadata?.reply.resolve({
          info: { ...videoInfo, ...input, title, webpage_url: url },
          ytDlpCommand: currentCommand
        })
      )
      const preview = document.querySelector('[role="dialog"]')
      assert(preview?.textContent.includes(title), title)
      const previewImage = () => preview.querySelector(`img[alt="${title}"]`)
      assert.equal(previewImage(), null)
      if (input.thumbnail === thumbSource) {
        await flush(() => imageRequests.resolve(thumbLocal))
        assert.equal(previewImage()?.getAttribute('src'), thumbLocal)
      }
      const dismiss = preview.querySelector('button[data-slot="dialog-close"]')
      assert(dismiss instanceof browser.HTMLButtonElement)
      await flush(() => dismiss.click())
    }
    assert.deepEqual(
      requests
        .slice(thumbnailWireStart)
        .filter(({ message }) => message.tag === 'Thumbnail.GetThumbnailPath')
        .map(decodePayload),
      selectedApp ? [{ url: thumbSource }, { url: thumbSource }] : []
    )
    assert.deepEqual(
      legacyThumbnailCalls.slice(thumbnailLegacyStart),
      selectedApp ? [] : [[thumbSource], [thumbSource]]
    )
    record('video-observation', 'single-video-thumbnail-guards', thumbnailInputs, thumbLocal)
    record(
      'selected-traffic',
      requests.map(({ message }) => message.tag)
    )
  } else if (settingsScenario) {
    const { desktopRouter } = await import('../src/renderer/src/router.js')
    const { getDefaultStore } = await import('jotai')
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const layoutStore = getDefaultStore()
    const activeTitle = (id: string) =>
      layoutStore.get(downloadRecordsAtom).get(`active:${id}`)?.title
    const firstSnapshot = { ...activity, id: 'snapshot-first', title: 'First snapshot row' }
    const secondSnapshot = { ...activity, id: 'snapshot-second', title: 'Second snapshot row' }
    const startupQueued = { ...activity, id: 'startup-queued', title: 'Queued during startup' }
    const capturedWithoutWatch = legacyActiveReads.length > 0
    if (capturedWithoutWatch) {
      assert(!streams.some(({ request }) => request.message.tag === 'Downloads.Watch'))
      await flush(() => emit('download:queued', startupQueued))
      assert.equal(
        activeTitle(startupQueued.id),
        startupQueued.title,
        'Queued after snapshot capture survives startup'
      )
    }
    if (selectedApp) {
      assert.equal(
        legacyActiveReads.length,
        0,
        'Watch registration precedes active snapshot capture'
      )
      assert.equal(historyRequests.length, 0, 'Watch registration precedes history capture')
      assert(installInitialDownloadWatch, 'The fixture holds the host Watch installation')
      assert(!streams.some(({ request }) => request.message.tag === 'Downloads.Watch'))
      holdInitialDownloadWatch = false
      await flush(installInitialDownloadWatch)
      assert.equal(historyRequests.length, 2)
      await flush(() =>
        notify(getStream('Downloads.Watch'), 1, { _tag: 'Queued', item: startupQueued })
      )
      assert.equal(
        activeTitle(startupQueued.id),
        startupQueued.title,
        'Queued after snapshot capture survives startup'
      )
    }
    const snapshots = legacyActiveReads.map(({ args }) => args)
    assert.deepEqual(snapshots, [[], []], 'Both no-argument legacy snapshots are captured')
    const [firstRead, secondRead] = legacyActiveReads
    assert(firstRead && secondRead)
    assert.equal(count('Downloads.GetActiveDownloads'), 0, 'No wider active rows enter the wire')
    assert.equal(activeTitle(firstSnapshot.id), undefined)
    await flush(() => secondRead.reply.resolve([secondSnapshot]))
    assert.equal(activeTitle(secondSnapshot.id), secondSnapshot.title)
    assert.equal(activeTitle(firstSnapshot.id), undefined)
    await flush(() => firstRead.reply.resolve([firstSnapshot]))
    assert.equal(activeTitle(firstSnapshot.id), firstSnapshot.title)
    assert.equal(activeTitle(secondSnapshot.id), secondSnapshot.title)
    assert.equal(
      legacyActiveReads.length,
      2,
      'Registering the observer does not retry raw snapshots'
    )
    assert.equal(activeTitle(startupQueued.id), startupQueued.title)
    record(
      'settings-observation',
      'retained-active-snapshots',
      activeTitle(startupQueued.id),
      snapshots,
      firstSnapshot.title,
      secondSnapshot.title
    )
    const { cookieSetupRequestAtom } = await import('../src/renderer/src/store/cookie-setup.js')
    const cookieRequest = { failureKind: 'needed' } as const
    const promptObservations: unknown[] = []
    const unsubscribePrompt = layoutStore.sub(cookieSetupRequestAtom, () => {
      promptObservations.push(layoutStore.get(cookieSetupRequestAtom))
    })
    await flush(() => {
      layoutStore.set(cookieSetupRequestAtom, cookieRequest)
      assert.equal(layoutStore.get(cookieSetupRequestAtom), cookieRequest)
      layoutStore.set(cookieSetupRequestAtom, cookieRequest)
      assert.equal(promptObservations.length, 1, 'Repeated writes of one request notify once')
      assert.equal(promptObservations[0], cookieRequest)
      unsubscribePrompt()
      layoutStore.set(cookieSetupRequestAtom, null)
    })
    if (selectedApp) {
      const { rendererDownloadClients } = await import(
        '../src/renderer/src/hooks/renderer-download-clients.js'
      )
      const clients = rendererDownloadClients()
      assert(clients)
      const paths = Object.freeze(['/fixture/readonly.mp4'])
      const requestCount = requests.length
      assert.deepEqual(await clients.importLocal(paths), transcriptImportResult)
      assert.equal(Reflect.get(legacyTranscriptImports.at(-1), 'paths'), paths)
      assert.equal(requests.length, requestCount)
    }
    const showSettings = async (tab: 'account' | 'prompts') => {
      await act(async () => desktopRouter.navigate({ to: '/settings', search: { tab } }))
      await flush()
    }
    const click = async (label: string) => {
      const button = [...document.querySelectorAll('button')].find(
        (control) =>
          control.textContent.trim() === label || control.getAttribute('aria-label') === label
      )
      assert(button && !button.disabled, label)
      await flush(() => button.click())
    }

    await showSettings('account')
    assert(document.body.textContent.includes(settingsUser.name))
    await click(i18n.t('settings.account.creditsTopUp'))
    assert.deepEqual(exceptionCalls, [['fs.openExternal', [pricingUrl]]])
    assert.equal(count('Files.OpenExternal'), 0)
    await flush(() => pricingReply.resolve(false))
    const topUpError = i18n.t('settings.account.creditsTopUpError')
    assert(!document.body.textContent.includes(topUpError))
    record('settings-observation', 'account-pricing', exceptionCalls, false)

    await showSettings('prompts')
    await click(skill.name)
    assert(document.querySelector('[role="dialog"]')?.textContent.includes(skill.name))
    await click(i18n.t('settings.ai.exportSkill'))
    assert.deepEqual(skillReads, [[skill.name]])
    assert.equal(count('Files.SaveTextFile'), 0)
    assert.deepEqual(legacyTextSaves, [])
    await flush(() => skillRead.resolve(skillDocument))
    const savePayload = { content: skillDocument, defaultFileName: `${skill.name}.SKILL.md` }
    const saveRequests = requests.filter(({ message }) => message.tag === 'Files.SaveTextFile')
    assert.deepEqual(saveRequests.map(decodePayload), selectedApp ? [{ options: savePayload }] : [])
    assert.deepEqual(legacyTextSaves, selectedApp ? [] : [[savePayload]])
    assert(document.querySelector('[role="dialog"]'))
    const saved = { path: '/fixture/exported.SKILL.md' }
    await flush(() => skillSave.resolve(saved))
    assert(document.querySelector('[role="dialog"]'))
    assert(!document.body.textContent.includes(i18n.t('settings.ai.saveError')))
    record('settings-observation', 'skill-export', skillReads, savePayload, saved)

    const closeSkill = document.querySelector('button[data-slot="dialog-close"]')
    assert(closeSkill instanceof browser.HTMLButtonElement)
    await flush(() => closeSkill.click())
    agentRouteMounted = true
    await act(async () =>
      desktopRouter.navigate({ to: '/chat', search: { thread: agentThreadId } })
    )
    await flush()
    const { toast } = await import('sonner')
    const countToast = (type: string, title: string) =>
      toast
        .getHistory()
        .filter((entry) => 'type' in entry && entry.type === type && entry.title === title).length
    const rawRequests = (tag: string) =>
      requests.filter(({ message }) => message.tag === tag).map(decodePayload)
    const fileLink = [...document.querySelectorAll('a')].find(
      (node) => node.textContent === 'local media'
    )
    assert(fileLink instanceof browser.HTMLAnchorElement)
    assert.equal(fileLink.getAttribute('href'), 'file:///fixture/agent%20file.mp4')
    const openEvent = new browser.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0
    })
    await flush(() => fileLink.dispatchEvent(openEvent))
    assert(openEvent.defaultPrevented)
    assert.deepEqual(
      rawRequests('Files.OpenFile'),
      selectedApp ? [{ filePath: agentFilePath }] : []
    )
    assert.deepEqual(legacyAgentFileOpens, selectedApp ? [] : [[agentFilePath]])
    const openFailure = i18n.t('notifications.openFileFailed')
    assert.equal(countToast('error', openFailure), 0)
    await flush(() => agentFileOpens[0]?.resolve(false))
    assert.equal(countToast('error', openFailure), 1)
    const guardedLinks = ['empty target', 'relative media', 'network file']
    const linkDispositions: [string, string | null, boolean][] = []
    for (const label of guardedLinks) {
      const link = [...document.querySelectorAll('a')].find((node) => node.textContent === label)
      if (link) {
        let preventedByRenderer: boolean | undefined
        // Observe the React handlers' disposition without letting Happy DOM navigate.
        const observeClick = (event: Event) => {
          preventedByRenderer = event.defaultPrevented
          event.preventDefault()
        }
        document.addEventListener('click', observeClick, { once: true })
        await flush(() =>
          link.dispatchEvent(new browser.MouseEvent('click', { bubbles: true, cancelable: true }))
        )
        assert.equal(preventedByRenderer, false, label)
        linkDispositions.push([label, link.getAttribute('href'), preventedByRenderer])
      } else {
        assert(document.body.textContent.includes(label), label)
        linkDispositions.push([label, null, false])
      }
    }
    assert.deepEqual(
      rawRequests('Files.OpenFile'),
      selectedApp ? [{ filePath: agentFilePath }] : []
    )
    assert.deepEqual(legacyAgentFileOpens, selectedApp ? [] : [[agentFilePath]])
    assert.equal(countToast('error', openFailure), 1)
    await flush(() => fileLink.click())
    assert.deepEqual(
      rawRequests('Files.OpenFile'),
      selectedApp ? [{ filePath: agentFilePath }, { filePath: agentFilePath }] : []
    )
    assert.deepEqual(legacyAgentFileOpens, selectedApp ? [] : [[agentFilePath], [agentFilePath]])
    await flush(() => agentFileOpens[1]?.resolve(true))
    assert.equal(countToast('error', openFailure), 1)
    record(
      'settings-observation',
      'agent-local-link',
      agentFilePath,
      openFailure,
      linkDispositions,
      countToast('error', openFailure)
    )

    const chooseExport = async (format: 'markdown' | 'pdf') => {
      const trigger = document.querySelector('[data-testid="transcript-prompt-more"]')
      assert(trigger instanceof browser.HTMLButtonElement)
      await flush(() =>
        trigger.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      )
      const menuItem = document.querySelector(`[data-testid="transcript-prompt-export-${format}"]`)
      assert(menuItem instanceof browser.HTMLElement)
      await flush(() => menuItem.click())
    }
    const savedNotice = i18n.t('transcript.promptExportSaved')
    const markdownOptions = {
      content: agentReplyText,
      defaultFileName: 'VidBeep via VidBeep.md',
      threadId: agentThreadId
    }
    const markdownResult = { path: '/fixture/agent reply.md' }
    const pdfOptions = {
      defaultFileName: 'VidBeep via VidBeep.pdf',
      markdown: agentReplyText,
      title: undefined,
      threadId: agentThreadId
    }
    const pdfResult = { path: '/fixture/agent reply.pdf' }
    const assertReveals = (paths: string[]) => {
      assert.deepEqual(
        rawRequests('Files.OpenFileLocation'),
        selectedApp ? paths.map((filePath) => ({ filePath })) : []
      )
      assert.deepEqual(revealCalls, selectedApp ? [] : paths.map((path) => [path]))
    }
    await chooseExport('markdown')
    assertReveals([])
    await flush(() => agentMarkdownSaves[0]?.resolve(null))
    assertReveals([])
    assert.equal(countToast('success', savedNotice), 0)
    await chooseExport('markdown')
    assert.deepEqual(
      rawRequests('Files.SaveTextFile').slice(1),
      selectedApp ? [{ options: markdownOptions }, { options: markdownOptions }] : []
    )
    assert.deepEqual(
      legacyTextSaves.slice(1),
      selectedApp ? [] : [[markdownOptions], [markdownOptions]]
    )
    assertReveals([])
    await flush(() => agentMarkdownSaves[1]?.resolve(markdownResult))
    assertReveals([markdownResult.path])
    assert.equal(countToast('success', savedNotice), 1)
    await chooseExport('pdf')
    assertReveals([markdownResult.path])
    await flush(() => agentPdfSaves[0]?.resolve(null))
    assertReveals([markdownResult.path])
    assert.equal(countToast('success', savedNotice), 1)
    await chooseExport('pdf')
    assert.deepEqual(
      rawRequests('Files.SaveMarkdownPdf'),
      selectedApp ? [{ options: pdfOptions }, { options: pdfOptions }] : []
    )
    assert.deepEqual(legacyPdfSaves, selectedApp ? [] : [[pdfOptions], [pdfOptions]])
    assertReveals([markdownResult.path])
    await flush(() => agentPdfSaves[1]?.resolve(pdfResult))
    assertReveals([markdownResult.path, pdfResult.path])
    assert.equal(countToast('success', savedNotice), 2)
    record(
      'settings-observation',
      'agent-exports',
      markdownOptions,
      markdownResult,
      pdfOptions,
      null,
      pdfResult
    )

    const clickTestId = async (id: string) => {
      const button = document.querySelector(`[data-testid="${id}"]`)
      assert(button instanceof browser.HTMLButtonElement && !button.disabled, id)
      await flush(() => button.click())
    }
    const chooseImageSave = async (key: string) => {
      const button = document.querySelector('[data-testid="transcript-share-image-download"]')
      assert(button instanceof browser.HTMLButtonElement && !button.disabled)
      await flush(() =>
        button.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      )
      const menuItem = [...document.querySelectorAll('[role="menuitem"]')].find(
        (node) => node.textContent.trim() === i18n.t(key)
      )
      assert(menuItem instanceof browser.HTMLElement, key)
      await flush(() => menuItem.click())
    }
    await clickTestId('transcript-prompt-share')
    const preview = document.querySelector('[data-testid="transcript-share-image-preview"]')
    assert(preview?.textContent.includes('Fixture agent reply'))
    await chooseImageSave('transcript.promptShareDownloadFull')
    assert.equal(count('Window.CaptureShareCard'), 1)
    const capturePayloads = rawRequests('Window.CaptureShareCard')
    const capture = S.decodeUnknownSync(S.Struct({ payload: S.Unknown }))(capturePayloads[0])
    assert.equal(count('Files.SaveBinaryFile'), 0)
    assert.deepEqual(legacyImageSaves, [])
    await flush(() => captureShareReply.resolve(sharePng))
    const defaultImageName = 'VidBeep via VidBeep.png'
    assert.deepEqual(
      rawRequests('Files.SaveBinaryFile'),
      selectedApp ? [{ options: { data: sharePng, defaultFileName: defaultImageName } }] : []
    )
    assert.deepEqual(
      legacyImageSaves,
      selectedApp ? [] : [[{ data: sharePng.buffer, defaultFileName: defaultImageName }]]
    )
    const shareSaved = i18n.t('transcript.promptShareSaved')
    assert.equal(countToast('success', shareSaved), 0)
    await flush(() => saveImageReply.resolve({ path: '/fixture/agent reply.png' }))
    assert.equal(countToast('success', shareSaved), 1)
    await clickTestId('transcript-share-image-native')
    assert.deepEqual(
      rawRequests('Files.ShareFile'),
      selectedApp ? [{ options: { data: sharePng, fileName: defaultImageName } }] : []
    )
    assert.deepEqual(
      legacyNativeShares,
      selectedApp ? [] : [[{ data: sharePng.buffer, fileName: defaultImageName }]]
    )
    assert.equal(count('Window.CaptureShareCard'), 1, 'Sharing reuses the rendered PNG')
    const nativeShareError = i18n.t('transcript.promptShareNativeFailed')
    assert.equal(countToast('error', nativeShareError), 0)
    await flush(() => nativeShareReply.resolve(false))
    assert.equal(countToast('error', nativeShareError), 1)

    await chooseImageSave('transcript.promptShareDownloadSplit')
    const splitDialog = document.querySelector('[data-testid="share-split-options"]')
    assert(splitDialog)
    const splitInput = splitDialog.querySelector('input')
    assert(splitInput instanceof browser.HTMLInputElement)
    assert.equal(splitInput.value, '')
    const splitForm = splitDialog.querySelector('form')
    assert(splitForm)
    await flush(() =>
      splitForm.dispatchEvent(new browser.Event('submit', { bubbles: true, cancelable: true }))
    )
    const splitOptions = {
      payload: capture.payload,
      defaultFileName: defaultImageName,
      imageCount: undefined
    }
    assert.deepEqual(
      rawRequests('Files.SaveSplitShareImage'),
      selectedApp ? [{ options: splitOptions }] : []
    )
    assert.deepEqual(legacySplitSaves, selectedApp ? [] : [[splitOptions]])
    assert.equal(count('Window.CaptureShareCard'), 1)
    assert(splitDialog.isConnected)
    await flush(() => saveSplitReply.resolve({ path: '/fixture/agent parts', count: 3 }))
    assert(!splitDialog.isConnected)
    assert.equal(countToast('success', shareSaved), 2)
    record(
      'settings-observation',
      'agent-share',
      defaultImageName,
      sharePng,
      nativeShareError,
      splitOptions
    )
  } else if (socialScenario) {
    const { resolveSocialSource } = await import('@vidbee/downloader-core/social-media')
    const { getDefaultStore } = await import('jotai')
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const store = getDefaultStore()
    const active = (id: string) => store.get(downloadRecordsAtom).get(`active:${id}`)
    const links = selectedApp ? getStream('Downloads.WatchDeeplink') : undefined
    const downloads = selectedApp ? getStream('Downloads.Watch') : undefined
    const openLink = async (sequence: number, url: string) => {
      const link = { url, type: 'single' }
      await flush(() => (links ? notify(links, sequence, link) : emit('download:deeplink', link)))
      const dialog = document.querySelector('[role="dialog"]')
      assert(dialog, url)
      return dialog
    }
    const clickSocial = async (dialog: Element, key: string) => {
      const label = i18n.t(key)
      const button = [...dialog.querySelectorAll('button')].find(
        (element) => element.textContent.trim() === label
      )
      assert(button && !button.disabled, key)
      await flush(() => button.click())
      return button
    }
    const assertSocial = (name: string, expected: unknown[], positional: unknown[]) => {
      const route = socialProcedures.find((entry) => entry.name === name)
      assert(route, name)
      const routed = requests.filter(({ message }) => message.tag === `Downloads.${name}`)
      const raw = legacySocialCalls
        .filter(([channel]) => channel === route.channel)
        .map(([, args]) => args)
      assert.deepEqual(routed.map(decodePayload), selectedApp ? expected : [], name)
      assert.deepEqual(raw, selectedApp ? [] : positional, route.channel)
      return routed[0]
    }
    const publishQueued = async (
      sequence: number,
      request: Incoming | undefined,
      value: unknown,
      settleLegacy: () => void
    ) => {
      const row = { ...activity, id: `social-queued-${sequence}` }
      if (downloads && request) {
        await flush(() =>
          exitFrame(
            request,
            Exit.succeed({
              exit: { _tag: 'Success', value },
              cuts: [{ token: downloads.token, epoch: downloads.epoch, through: sequence }]
            })
          )
        )
      }
      assert.equal(active(row.id), undefined)
      await flush(() =>
        downloads
          ? notify(downloads, sequence, { _tag: 'Queued', item: row })
          : emit('download:queued', row)
      )
      if (!selectedApp) {
        await flush(settleLegacy)
      }
      assert.equal(active(row.id)?.status, 'pending')
    }
    const mediaDialog = await openLink(1, mediaUrl)
    await clickSocial(mediaDialog, 'socialMedia.preview')
    assertSocial('InspectSocialMedia', [{ url: mediaUrl }], [[mediaUrl]])
    const source = resolveSocialSource(mediaUrl)
    assert(source)
    const preview = { posts: 2, images: 0, videos: 2, limited: true }
    const counts = i18n.t('socialMedia.previewCounts', preview)
    assert(!mediaDialog.textContent.includes(counts))
    await flush(() => inspectMediaReply.resolve({ source, preview }))
    assert(mediaDialog.textContent.includes(counts))
    const form = mediaDialog.querySelector('form')
    assert(form)
    await flush(() =>
      form.dispatchEvent(new browser.Event('submit', { bubbles: true, cancelable: true }))
    )
    const input = {
      url: mediaUrl,
      options: {
        media: 'all',
        scope: 'post',
        authorOnly: false,
        expandThreads: false,
        linkedMedia: true,
        slideshowAudio: false
      },
      categories: undefined,
      customDownloadPath: undefined
    }
    const mediaStart = assertSocial('DownloadSocialMedia', [{ request: input }], [[input]])
    assert(mediaDialog.isConnected)
    const mediaResult = { groupId: 'media-fixture-group', ids: ['social-queued-1'] }
    await publishQueued(1, mediaStart, mediaResult, () => downloadMediaReply.resolve(mediaResult))
    assert.equal(mediaDialog.isConnected, false)
    record(
      'social-observation',
      'media-preview-and-enqueue',
      counts,
      input,
      mediaDialog.isConnected
    )

    const profileDialog = await openLink(2, mappedUrl)
    assertSocial(
      'GetSocialProfile',
      [{ url: mappedUrl }, { url: mappedUrl }],
      [[mappedUrl], [mappedUrl]]
    )
    assert(profileDialog.textContent.includes(mappedItem.title))
    assert(profileDialog.textContent.includes(i18n.t('onlyFans.partial')))
    const browserButton = await clickSocial(profileDialog, 'onlyFans.openBrowser')
    assertSocial('OpenSocialProfileLogin', [{ url: mappedUrl }], [[mappedUrl]])
    assert(browserButton.disabled)
    await flush(() => openMappedLogin.resolve())
    assert.equal(browserButton.disabled, false)
    await clickSocial(profileDialog, 'instagramResume.map')
    assertSocial(
      'MapSocialProfile',
      [{ url: mappedUrl, category: mappedCategory }],
      [[mappedUrl, mappedCategory]]
    )
    assert(profileDialog.textContent.includes(i18n.t('onlyFans.mapping')))
    await clickSocial(profileDialog, 'instagramResume.stop')
    assertSocial('StopSocialProfile', [{ url: mappedUrl }], [[mappedUrl]])
    assert(!profileDialog.textContent.includes(i18n.t('instagramResume.stop')))
    assert(profileDialog.textContent.includes(mappedItem.title))
    await clickSocial(profileDialog, 'history.selectAll')
    await clickSocial(profileDialog, 'instagramProfile.downloadSelected')
    const profileStart = assertSocial(
      'DownloadSocialProfileItems',
      [{ url: mappedUrl, category: mappedCategory, ids: [mappedItem.id], destination: undefined }],
      [[mappedUrl, mappedCategory, [mappedItem.id], undefined]]
    )
    const profileResult = { count: 1 }
    const queued = i18n.t('onlyFans.queued', profileResult)
    assert(!profileDialog.textContent.includes(queued))
    await publishQueued(2, profileStart, profileResult, () =>
      downloadMappedReply.resolve(profileResult)
    )
    assert(profileDialog.textContent.includes(queued))
    record(
      'social-observation',
      'profile-load-login-map-stop-and-enqueue',
      mappedUrl,
      mappedCategory,
      mappedItem.id,
      mappedItem.title,
      queued
    )
    const closeProfile = profileDialog.querySelector('button[data-slot="dialog-close"]')
    assert(closeProfile instanceof browser.HTMLButtonElement)
    await flush(() => closeProfile.click())
    const { resolveCollectionProfile } = await import('@vidbee/ui/lib/url-kind')
    const collection = resolveCollectionProfile(collectionUrl)
    assert.equal(collection?.platform, 'TikTok')
    const collectionSource = resolveSocialSource(collectionUrl)
    assert(collectionSource && collectionSource.categories.length > 0)
    const tiktokDialog = await openLink(3, collectionUrl)
    assertSocial(
      'GetSocialProfile',
      [{ url: mappedUrl }, { url: mappedUrl }, { url: collectionUrl }, { url: collectionUrl }],
      [[mappedUrl], [mappedUrl], [collectionUrl], [collectionUrl]]
    )
    assert(
      [...tiktokDialog.querySelectorAll('button')].some(
        (button) => button.textContent.trim() === i18n.t('onlyFans.openBrowser')
      ),
      'The TikTok collection reaches the mapped-profile dialog'
    )
    assertSocial('InspectSocialMedia', [{ url: mediaUrl }], [[mediaUrl]])
    assertSocial('DownloadSocialMedia', [{ request: input }], [[input]])
    record('tiktok-collection-dispatch', collectionUrl, collectionSource.categories)
    const closeTikTok = tiktokDialog.querySelector('button[data-slot="dialog-close"]')
    assert(closeTikTok instanceof browser.HTMLButtonElement)
    await flush(() => closeTikTok.click())
    record('social-observation', 'tiktok-collection-dispatches-to-mapped-profile', collectionUrl)

    const { desktopRouter } = await import('../src/renderer/src/router.js')
    await act(async () => desktopRouter.navigate({ to: '/subscriptions' }))
    await flush()
    assert.equal(desktopRouter.state.location.pathname, '/subscriptions')
    await clickSocial(document.body, 'subscriptions.rssHub.openDocs')
    assert.deepEqual(exceptionCalls, [['fs.openExternal', [rssDocs]]])
    await flush(() => rssDocsReplies[0]?.resolve(false))

    await clickSocial(document.body, 'subscriptions.add.title')
    const subscriptionDialog = document.querySelector('[role="dialog"]')
    assert(subscriptionDialog)
    const docTip = [...subscriptionDialog.querySelectorAll('button')].find(
      (button) => button.title === i18n.t('subscriptions.rssHub.openDocs')
    )
    assert(docTip)
    await flush(() => docTip.click())
    assert.deepEqual(exceptionCalls, [
      ['fs.openExternal', [rssDocs]],
      ['fs.openExternal', [rssDocs]]
    ])
    await flush(() => rssDocsReplies[1]?.resolve(true))
    assert(subscriptionDialog.isConnected)
    const directoryInput = subscriptionDialog.querySelector('input[readonly]')
    assert(directoryInput instanceof browser.HTMLInputElement)
    const initialDirectory = directoryInput.value
    await clickSocial(subscriptionDialog, 'subscriptions.actions.selectDirectory')
    assert.equal(directoryInput.value, initialDirectory)
    await clickSocial(subscriptionDialog, 'subscriptions.actions.selectDirectory')
    assert.equal(directoryInput.value, subscriptionDirectory)
    assert.deepEqual(
      requests.filter(({ message }) => message.tag === 'Files.SelectDirectory').map(decodePayload),
      selectedApp ? [undefined, undefined] : []
    )
    assert.deepEqual(positionalDirectoryCalls, selectedApp ? [] : [[], []])
    assert.equal(count('Files.OpenExternal'), 0)
    assert.equal(count('History.GetHistoryById'), 0)
    assert.deepEqual(hydrationIds, ['feed-downloaded'])
    const closeForm = subscriptionDialog.querySelector('button[data-slot="dialog-close"]')
    assert(closeForm instanceof browser.HTMLButtonElement)
    await flush(() => closeForm.click())
    for (const entry of subscriptionDownloads) {
      const article = [...document.querySelectorAll('article')].find(
        (element) => element.querySelector('p[title]')?.getAttribute('title') === entry.title
      )
      assert(article, entry.title)
      await flush(() =>
        article.dispatchEvent(
          new browser.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
        )
      )
      const open = [...document.querySelectorAll('[role="menuitem"]')].find(
        (element) => element.textContent.trim() === i18n.t('subscriptions.items.actions.open')
      )
      assert(open instanceof browser.HTMLElement)
      await flush(() => open.click())
    }
    assert.deepEqual(exceptionCalls, [
      ['fs.openExternal', [rssDocs]],
      ['fs.openExternal', [rssDocs]],
      ...subscriptionDownloads.map(({ url }) => ['fs.openExternal', [url]])
    ])
    assert.equal(count('Files.OpenExternal'), 0)
    record(
      'social-observation',
      'subscription-directory-and-raw-links',
      initialDirectory,
      directoryInput.value,
      exceptionCalls,
      hydrationIds
    )

    record(
      'selected-traffic',
      requests.map(({ message }) => message.tag)
    )
  } else if (filesScenario) {
    const { toast } = await import('sonner')
    const hasToast = (type: string, message: string) =>
      toast
        .getHistory()
        .some((entry) => 'type' in entry && entry.type === type && entry.title === message)
    const ordinary = {
      ...historyRow('file-actions-row'),
      downloadPath: rowDirectory,
      filePath: recordedRowPath,
      savedFileName: 'matched.mp4'
    }
    const collection = {
      ...historyRow('collection-actions-row'),
      downloadPath: rowDirectory,
      outputDirectory: collectionDirectory,
      collectionSummary: {
        posts: 1,
        images: 1,
        videos: 0,
        downloaded: 1,
        existing: 0,
        failed: 0,
        totalSize: 10,
        reason: 'exhausted',
        manifestPath: `${collectionDirectory}/manifest.json`,
        startedAt: milliseconds
      }
    }
    const assertRoute = (
      tag: string,
      expectedPayloads: readonly unknown[],
      expectedPositional: readonly unknown[]
    ) => {
      const route = rowFileProcedures.find((entry) => entry.tag === tag)
      assert(route, tag)
      assert.deepEqual(
        requests.filter(({ message }) => message.tag === tag).map(decodePayload),
        selectedApp ? expectedPayloads : [],
        tag
      )
      assert.deepEqual(
        rowLegacyCalls.filter(([channel]) => channel === route.channel).map(([, args]) => args),
        selectedApp ? [] : expectedPositional,
        route.channel
      )
    }
    const rowElement = (id: string) => document.querySelector(`[data-download-id="${id}"]`)
    const weakPaths = [undefined, null, false, 0, Number.NaN, '']
    const menuAction = async (id: string, key: string) => {
      const row = rowElement(id)
      assert(row, id)
      await flush(() =>
        row.dispatchEvent(
          new browser.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
        )
      )
      const label = i18n.t(key)
      const control = [...document.querySelectorAll('[role="menuitem"]')].find(
        (element) => element.textContent.trim() === label
      )
      assert(control instanceof browser.HTMLElement, key)
      assert.equal(control.hasAttribute('data-disabled'), false, key)
      await flush(() => control.click())
    }
    const menuDisabled = async (id: string, key: string) => {
      const row = rowElement(id)
      assert(row, id)
      await flush(() =>
        row.dispatchEvent(
          new browser.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
        )
      )
      const label = i18n.t(key)
      const control = [...document.querySelectorAll('[role="menuitem"]')].find(
        (element) => element.textContent.trim() === label
      )
      assert(control instanceof browser.HTMLElement, key)
      assert.equal(control.hasAttribute('data-disabled'), true, key)
      await flush(() =>
        document.dispatchEvent(
          new browser.KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })
        )
      )
    }
    const firstHistory = historyRequests[0]
    assert(firstHistory, 'The mounted App reads persisted rows')
    await flush(() => firstHistory.resolve([ordinary]))
    const downloads = selectedApp ? getStream('Downloads.Watch') : undefined
    await flush(() => {
      if (downloads) {
        notify(downloads, 1, { _tag: 'Queued', item: collection })
      } else {
        emit('download:queued', collection)
      }
    })
    assert(rowElement(ordinary.id))
    assert(rowElement(collection.id))

    const existsPayloads = requests
      .filter(({ message }) => message.tag === 'Files.FileExists')
      .map(decodePayload)
    const existsPaths = selectedApp
      ? existsPayloads
          .map(S.decodeUnknownSync(S.Struct({ filePath: S.String })))
          .map(({ filePath }) => filePath)
      : rowLegacyCalls.filter(([channel]) => channel === 'fs.fileExists').map(([, args]) => args[0])
    const ordinaryPaths = existsPaths.filter(
      (path) => path === recordedRowPath || path === fallbackRowPath
    )
    assert.deepEqual(ordinaryPaths, [
      recordedRowPath,
      recordedRowPath,
      recordedRowPath,
      recordedRowPath,
      fallbackRowPath,
      fallbackRowPath
    ])
    assert.equal(rowElement(ordinary.id)?.querySelector('img')?.getAttribute('src'), posterPath)
    const posterRequests = [
      { directory: null, filePath: fallbackRowPath },
      { directory: collectionDirectory, filePath: null }
    ]
    const actualPosters = selectedApp
      ? requests
          .filter(({ message }) => message.tag === 'Thumbnail.GetLocalPoster')
          .map(decodePayload)
      : rowLegacyCalls
          .filter(([channel]) => channel === 'thumbnail.getLocalPoster')
          .map(([, args]) => args)
    assert.deepEqual(
      actualPosters,
      selectedApp
        ? posterRequests.map((request) => ({ request }))
        : posterRequests.map((request) => [request])
    )
    assert.equal(
      selectedApp
        ? rowLegacyCalls.filter(([channel]) => channel === 'thumbnail.getLocalPoster').length
        : count('Thumbnail.GetLocalPoster'),
      0
    )
    record('file-observation', 'exists-and-poster', ordinaryPaths, posterRequests, posterPath)

    await menuAction(ordinary.id, 'history.openFile')
    await menuAction(ordinary.id, 'history.openFileLocation')
    await menuAction(collection.id, 'history.openFileLocation')
    await menuAction(ordinary.id, 'history.copyToClipboard')
    const attemptedPaths = [recordedRowPath, fallbackRowPath]
    const openedPaths = [...attemptedPaths, collectionDirectory]
    assertRoute(
      'Files.OpenFile',
      openedPaths.map((filePath) => ({ filePath })),
      openedPaths.map((path) => [path])
    )
    assertRoute(
      'Files.OpenFileLocation',
      attemptedPaths.map((filePath) => ({ filePath })),
      attemptedPaths.map((path) => [path])
    )
    assertRoute(
      'Files.CopyFileToClipboard',
      attemptedPaths.map((filePath) => ({ filePath })),
      attemptedPaths.map((path) => [path])
    )
    const copied = i18n.t('notifications.videoCopied')
    assert(hasToast('success', copied))
    record('file-observation', 'open-reveal-copy', openedPaths, attemptedPaths, copied)

    await menuAction(ordinary.id, 'history.openSourceInBrowser')
    assert.deepEqual(
      exceptionCalls.filter(([channel]) => channel === 'fs.openExternal'),
      [['fs.openExternal', [ordinary.url]]]
    )
    assert.equal(count('Files.OpenExternal'), 0)
    const sourceFailure = i18n.t('notifications.openInBrowserFailed')
    assert(!hasToast('error', sourceFailure))
    await flush(() => openRowSource.resolve(false))
    assert(hasToast('error', sourceFailure))
    record('file-observation', 'source-rejection', ordinary.url, sourceFailure)

    await menuAction(ordinary.id, 'history.deleteFile')
    assertRoute(
      'Files.DeleteFile',
      [{ filePath: fallbackRowPath, allowMissing: true }],
      [[fallbackRowPath, true]]
    )
    assert(rowElement(ordinary.id), 'The row stays visible with deletion held')
    assertRoute('History.RemoveHistoryItem', [], [])
    await flush(() => deleteRowFile.resolve(true))
    assertRoute('History.RemoveHistoryItem', [{ id: ordinary.id }], [[ordinary.id]])
    assert(rowElement(ordinary.id), 'Successful file deletion still waits for removal')
    await flush(() => removeRowRecord.resolve(true))
    assert.equal(rowElement(ordinary.id), null)
    assert(rowElement(collection.id))
    await menuAction(collection.id, 'history.deleteRecord')
    assertRoute(
      'History.RemoveHistoryItem',
      [{ id: ordinary.id }, { id: collection.id }],
      [[ordinary.id], [collection.id]]
    )
    assert.equal(rowElement(collection.id), null)
    assertRoute(
      'Files.DeleteFile',
      [{ filePath: fallbackRowPath, allowMissing: true }],
      [[fallbackRowPath, true]]
    )
    record(
      'file-observation',
      'delete-file-then-record-and-record-only',
      fallbackRowPath,
      ordinary.id,
      collection.id
    )
    const clickControl = async (selector: string, label?: string) => {
      const control = [...document.querySelectorAll(selector)].find(
        (element) => label === undefined || element.textContent.trim() === label
      )
      assert(control instanceof browser.HTMLElement, label ?? selector)
      await flush(() => control.click())
    }
    const bulkRows = ['bulk-first', 'bulk-second'].map((id) => ({
      ...historyRow(id),
      downloadPath: rowDirectory,
      filePath: `${rowDirectory}/${id}.mp4`
    }))
    const bulkWeakRows = weakPaths.map((filePath, index) => ({
      ...historyRow(`bulk-weak-${index}`),
      downloadPath: rowDirectory,
      filePath,
      savedFileName: `bulk-weak-${index}.mp4`
    }))
    const allBulkRows = [...bulkRows, ...bulkWeakRows]
    const playlistId = 'bulk-playlist'
    const playlistRows = ['playlist-first', 'playlist-second'].map((id, index) => ({
      ...historyRow(id),
      downloadPath: rowDirectory,
      filePath: `${rowDirectory}/${id}.mp4`,
      playlistId,
      playlistTitle: 'Mounted history playlist',
      playlistIndex: index + 1
    }))
    const secondHistory = historyRequests[1]
    assert(secondHistory)
    await flush(() => secondHistory.resolve([...allBulkRows, ...playlistRows]))
    for (const { id } of allBulkRows) {
      await clickControl(`[data-download-id="${id}"] [role="checkbox"]`)
    }
    await clickControl('[data-testid="download-selection-delete"]')
    const bulkDialog = document.querySelector('[role="dialog"]')
    assert(bulkDialog?.textContent.includes(i18n.t('history.confirmDeleteSelectedTitle')))
    await clickControl('[role="dialog"] [role="checkbox"]')
    await clickControl('[role="dialog"] button', i18n.t('history.removeAction'))
    const ids = allBulkRows.map(({ id }) => id)
    assertRoute('History.RemoveHistoryItems', [{ ids }], [[ids]])
    assert(allBulkRows.every(({ id }) => rowElement(id)))
    assertRoute(
      'Files.DeleteFile',
      [{ filePath: fallbackRowPath, allowMissing: true }],
      [[fallbackRowPath, true]]
    )
    const removeFailed = i18n.t('notifications.itemsRemoveFailed')
    assert(!hasToast('error', removeFailed))
    await flush(() =>
      failSelectedRemoval.reject(
        new Error(
          `Error invoking remote method 'history.removeHistoryItems': Error: ${failedRemovalMessage}`
        )
      )
    )
    assert(hasToast('error', removeFailed))
    assert(allBulkRows.every(({ id }) => rowElement(id)))
    assert(bulkDialog.isConnected)
    assertRoute(
      'Files.DeleteFile',
      [{ filePath: fallbackRowPath, allowMissing: true }],
      [[fallbackRowPath, true]]
    )
    await clickControl('[role="dialog"] button', i18n.t('history.removeAction'))
    assertRoute('History.RemoveHistoryItems', [{ ids }, { ids }], [[ids], [ids]])
    await flush(() => removeSelectedRows.resolve(allBulkRows.length))
    assert(allBulkRows.every(({ id }) => !rowElement(id)))
    assert.equal(bulkDialog.isConnected, false)
    const bulkPaths = [
      ...bulkRows.map(({ filePath }) => filePath),
      ...bulkWeakRows.map(({ savedFileName }) => `${rowDirectory}/${savedFileName}`)
    ]
    const deleteWire = [
      { filePath: fallbackRowPath, allowMissing: true },
      ...bulkPaths.map((filePath) => ({ filePath }))
    ]
    const deletePositional = [[fallbackRowPath, true], ...bulkPaths.map((path) => [path])]
    assertRoute('Files.DeleteFile', deleteWire, deletePositional)
    record(
      'file-observation',
      'remove-selection-then-files',
      ids,
      removeFailed,
      bulkPaths,
      bulkDialog.isConnected
    )

    await clickControl(`button[aria-label="${i18n.t('history.deletePlaylist')}"]`)
    const playlistDialog = document.querySelector('[role="dialog"]')
    assert(playlistDialog?.textContent.includes(i18n.t('history.confirmDeletePlaylistTitle')))
    await clickControl('[role="dialog"] button', i18n.t('history.removeAction'))
    assertRoute('History.RemoveHistoryByPlaylistId', [{ playlistId }], [[playlistId]])
    assert(playlistDialog.isConnected)
    assertRoute('Files.DeleteFile', deleteWire, deletePositional)
    await flush(() => removePlaylistRows.resolve(playlistRows.length))
    assert.equal(playlistDialog.isConnected, false)
    assert(!document.body.textContent.includes('Mounted history playlist'))
    const playlistPaths = playlistRows.map(({ filePath }) => filePath)
    assertRoute(
      'Files.DeleteFile',
      [...deleteWire, ...playlistPaths.map((filePath) => ({ filePath }))],
      [...deletePositional, ...playlistPaths.map((path) => [path])]
    )
    record(
      'file-observation',
      'remove-playlist-then-files',
      playlistId,
      playlistPaths,
      playlistDialog.isConnected
    )
    const { getDefaultStore } = await import('jotai')
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const store = getDefaultStore()
    const active = (id: string) => store.get(downloadRecordsAtom).get(`active:${id}`)
    await flush(() => setKernel(false))
    await flush(() => setKernel(true))
    const retryStream = selectedApp ? getStream('Downloads.Watch') : undefined
    const pickedRetries = ['selected-cancelled-first', 'selected-cancelled-second'].map((id) => ({
      ...historyRow(id),
      status: 'cancelled'
    }))
    const groupRetries = ['group-failed-first', 'group-failed-second'].map((id, index) => ({
      ...historyRow(id),
      status: 'error',
      error: 'Fixture failed group item',
      playlistId: 'retry-playlist',
      playlistTitle: 'Mounted retry playlist',
      playlistIndex: index + 1
    }))
    const replayHistory = historyRequests[2]
    assert(replayHistory)
    await flush(() => replayHistory.resolve([...pickedRetries, ...groupRetries]))
    for (const { id } of pickedRetries) {
      await clickControl(`[data-download-id="${id}"] [role="checkbox"]`)
    }
    const firstPicked = pickedRetries[0]
    const secondPicked = pickedRetries[1]
    const firstGroup = groupRetries[0]
    const secondGroup = groupRetries[1]
    assert(firstPicked && secondPicked && firstGroup && secondGroup)
    const retryIds = () =>
      selectedApp
        ? boundRetries
            .map(decodePayload)
            .map(S.decodeUnknownSync(S.Struct({ id: S.String })))
            .map(({ id }) => id)
        : retryRequests.map(({ id }) => id)
    const settleRetry = async (index: number, accepted: boolean) => {
      if (selectedApp) {
        const request = boundRetries[index]
        assert(request)
        await flush(() => finish(request, accepted))
      } else {
        const request = retryRequests[index]
        assert(request)
        await flush(() => request.reply.resolve(accepted))
      }
    }
    await menuAction(firstPicked.id, 'download.retry')
    assert.deepEqual(retryIds(), [firstPicked.id])
    assert.equal(active(firstPicked.id), undefined)
    assert.equal(active(secondPicked.id), undefined)
    await settleRetry(0, false)
    assert.deepEqual(retryIds(), [firstPicked.id, secondPicked.id])
    await settleRetry(1, true)
    assert.equal(active(firstPicked.id), undefined)
    assert.equal(active(secondPicked.id)?.status, 'pending')
    const queuedNotice = i18n.t('notifications.downloadAlreadyQueued')
    assert(hasToast('info', queuedNotice))
    record(
      'file-observation',
      'selection-retry',
      retryIds(),
      active(secondPicked.id)?.status,
      queuedNotice
    )

    const groupRetry = i18n.t('playlist.groupRetryFailed', { count: 2 })
    await clickControl(`button[aria-label="${groupRetry}"]`)
    assert.deepEqual(retryIds(), [firstPicked.id, secondPicked.id, firstGroup.id])
    if (retryStream) {
      const request = boundRetries[2]
      assert(request)
      await flush(() =>
        exitFrame(
          request,
          Exit.succeed({
            exit: { _tag: 'Success', value: true },
            cuts: [{ token: retryStream.token, epoch: retryStream.epoch, through: 1 }]
          })
        )
      )
      assert.equal(active(firstGroup.id), undefined)
      assert.equal(retryIds().length, 3)
    }
    const prefixRow = { ...activity, id: 'mounted-group-retry-prefix' }
    await flush(() =>
      retryStream
        ? notify(retryStream, 1, { _tag: 'Queued', item: prefixRow })
        : emit('download:queued', prefixRow)
    )
    if (!selectedApp) {
      assert.equal(active(firstGroup.id), undefined)
      await settleRetry(2, true)
    }
    assert.equal(active(prefixRow.id)?.status, 'pending')
    assert.equal(active(firstGroup.id)?.status, 'pending')
    assert.deepEqual(retryIds(), [firstPicked.id, secondPicked.id, firstGroup.id, secondGroup.id])
    await settleRetry(3, false)
    assert.equal(active(secondGroup.id), undefined)
    const groupNotice = i18n.t('playlist.groupRetriedFailed', { count: 1 })
    assert(hasToast('success', groupNotice))
    assert.equal(selectedApp ? retryRequests.length : boundRetries.length, 0)
    record(
      'file-observation',
      'group-retry',
      retryIds().slice(2),
      active(firstGroup.id)?.status,
      groupNotice
    )
    const relabelHistory = historyRequests[3]
    assert(relabelHistory)
    const groupedUrls = [...historySocialUrls, historyChatUrl, historyChatUrl]
    await flush(() =>
      relabelHistory.resolve(
        groupedUrls.map((url, index) => ({ ...historyRow(`group-labeled-${index}`), url }))
      )
    )
    const groupLabels = [...document.querySelectorAll('button[aria-expanded]')].map(
      (button) => button.querySelector('p')?.textContent
    )
    const profileLabels = [`@${listedSocial}`, `@${listedOnlyFans}`]
    for (const label of profileLabels) {
      assert(groupLabels.includes(label), label)
    }
    const historyLabelRoutes = [
      ['Downloads.ListSocialProfiles', 'download.listSocialProfiles'],
      ['Downloads.ListOnlyFansProfiles', 'download.listOnlyFansProfiles']
    ]
    for (const [tag, channel] of historyLabelRoutes) {
      const payloads = requests.filter(({ message }) => message.tag === tag).map(decodePayload)
      const positional = legacyProfileLists.filter(([name]) => name === channel)
      assert.deepEqual(payloads, selectedApp ? [undefined, undefined, undefined, undefined] : [])
      assert.deepEqual(positional, selectedApp ? [] : [[channel], [channel], [channel], [channel]])
    }
    record('file-observation', 'history-group-labels', groupedUrls, profileLabels)

    const fileGuardStart = requests.length
    const legacyFileGuardStart = rowLegacyCalls.length
    let fileSequence = 1
    for (const [index, filePath] of weakPaths.entries()) {
      const id = `mounted-file-guard-${index}`
      const item = { ...activity, id, title: id, filePath }
      await flush(() =>
        retryStream
          ? notify(retryStream, ++fileSequence, { _tag: 'Queued', item })
          : emit('download:queued', item)
      )
      assert(rowElement(id), 'The weak explicit path stays in the mounted row')
      assert.equal(rowElement(id)?.querySelector(`img[alt="${id}"]`), null)
      await flush(() =>
        retryStream
          ? notify(retryStream, ++fileSequence, { _tag: 'Removed', id })
          : emit('download:removed', id)
      )
      assert.equal(rowElement(id), null)
    }
    assert(
      !requests
        .slice(fileGuardStart)
        .some(({ message }) =>
          ['Files.FileExists', 'Thumbnail.GetLocalPoster'].includes(message.tag)
        )
    )
    assert.deepEqual(rowLegacyCalls.slice(legacyFileGuardStart), [])
    record('file-observation', 'row-weak-file-and-empty-poster-guards', weakPaths)

    const legacyFallbackStart = rowLegacyCalls.length
    const wireFallbackStart = requests.length
    for (const [index, filePath] of weakPaths.entries()) {
      const id = `mounted-file-fallback-${index}`
      const item = {
        ...activity,
        id,
        title: id,
        status: 'completed',
        filePath,
        downloadPath: rowDirectory,
        savedFileName: 'matched.mp4'
      }
      await flush(() =>
        retryStream
          ? notify(retryStream, ++fileSequence, { _tag: 'Queued', item })
          : emit('download:queued', item)
      )
      assert.equal(
        rowElement(id)?.querySelector(`img[alt="${id}"]`)?.getAttribute('src'),
        posterPath
      )
      await menuAction(id, 'history.openFile')
      await menuAction(id, 'history.openFileLocation')
      await menuAction(id, 'history.copyToClipboard')
      await menuAction(id, 'history.deleteFile')
      assert.equal(rowElement(id), null)
    }
    assert.deepEqual(
      requests
        .slice(wireFallbackStart)
        .filter(({ message }) => message.tag === 'Files.FileExists')
        .map(decodePayload),
      selectedApp
        ? weakPaths.flatMap(() => [{ filePath: fallbackRowPath }, { filePath: fallbackRowPath }])
        : []
    )
    assert.deepEqual(
      rowLegacyCalls
        .slice(legacyFallbackStart)
        .filter(([channel]) => channel === 'fs.fileExists')
        .map(([, args]) => args),
      selectedApp ? [] : weakPaths.flatMap(() => [[fallbackRowPath], [fallbackRowPath]])
    )
    const actionRoutes = [
      ['Files.OpenFile', 'fs.openFile'],
      ['Files.OpenFileLocation', 'fs.openFileLocation'],
      ['Files.CopyFileToClipboard', 'fs.copyFileToClipboard'],
      ['Files.DeleteFile', 'fs.deleteFile']
    ] as const
    for (const [tag, channel] of actionRoutes) {
      const allowMissing = tag === 'Files.DeleteFile'
      const payload = allowMissing
        ? { filePath: fallbackRowPath, allowMissing: true }
        : { filePath: fallbackRowPath }
      const positional = allowMissing ? [fallbackRowPath, true] : [fallbackRowPath]
      assert.deepEqual(
        requests
          .slice(wireFallbackStart)
          .filter(({ message }) => message.tag === tag)
          .map(decodePayload),
        selectedApp ? weakPaths.map(() => payload) : [],
        tag
      )
      assert.deepEqual(
        rowLegacyCalls
          .slice(legacyFallbackStart)
          .filter(([name]) => name === channel)
          .map(([, args]) => args),
        selectedApp ? [] : weakPaths.map(() => positional),
        channel
      )
    }
    record(
      'file-observation',
      'weak-recorded-path-fallback',
      weakPaths,
      fallbackRowPath,
      posterPath
    )

    const collectionWireStart = requests.length
    const collectionLegacyStart = rowLegacyCalls.length
    const missingName = 'missing-collection.mp4'
    const missingPath = `${rowDirectory}/${missingName}`
    for (const [index, outputDirectory] of weakPaths.entries()) {
      const id = `mounted-collection-guard-${index}`
      const item = { ...collection, id, title: id, outputDirectory, savedFileName: missingName }
      await flush(() =>
        retryStream
          ? notify(retryStream, ++fileSequence, { _tag: 'Queued', item })
          : emit('download:queued', item)
      )
      assert.equal(rowElement(id)?.querySelector(`img[alt="${id}"]`), null)
      if (selectedApp) {
        // Pinned change 2026-12-05 (fix/media-kind-ui): a collection with no output folder has
        // nothing to reveal, so the action is disabled instead of opening a missing path.
        await menuDisabled(id, 'history.openFileLocation')
      } else {
        await menuAction(id, 'history.openFileLocation')
        assert(hasToast('error', i18n.t('notifications.openFolderFailed')))
      }
      await flush(() =>
        retryStream
          ? notify(retryStream, ++fileSequence, { _tag: 'Removed', id })
          : emit('download:removed', id)
      )
    }
    const collectionTags = ['Files.OpenFile', 'Files.OpenFileLocation', 'Thumbnail.GetLocalPoster']
    const collectionChannels = ['fs.openFile', 'fs.openFileLocation', 'thumbnail.getLocalPoster']
    assert.deepEqual(
      requests
        .slice(collectionWireStart)
        .filter(({ message }) => collectionTags.includes(message.tag))
        .map((request) => [request.message.tag, decodePayload(request)]),
      []
    )
    assert.deepEqual(
      rowLegacyCalls
        .slice(collectionLegacyStart)
        .filter(([channel]) => collectionChannels.includes(channel)),
      selectedApp ? [] : weakPaths.map(() => ['fs.openFileLocation', [missingPath]])
    )
    record('file-observation', 'weak-collection-directory', weakPaths, missingPath)

    const loggedRow = { ...activity, id: storedLogRow, title: storedLogRow }
    const loggedError = { id: storedLogRow, error: 'Fixture terminal error' }
    await flush(() => {
      if (retryStream) {
        notify(retryStream, ++fileSequence, { _tag: 'Queued', item: loggedRow })
        notify(retryStream, ++fileSequence, { _tag: 'Error', ...loggedError })
      } else {
        emit('download:queued', loggedRow)
        emit('download:error', loggedError)
      }
    })
    assert(hydrationIds.includes(storedLogRow), 'A failed row requests its retained log')
    assert.equal(count('History.GetHistoryById'), 0)
    await clickControl(`[data-download-id="${storedLogRow}"] button`, i18n.t('download.viewLogs'))
    const logSheet = document.querySelector('[role="dialog"]')
    assert(logSheet?.textContent.includes(storedLogRow))
    assert(!logSheet.textContent.includes(storedLog))
    await flush(() => storedLogReply.resolve({ ...historyRow(storedLogRow), ytDlpLog: storedLog }))
    assert(logSheet.textContent.includes(storedLog))
    record(
      'file-observation',
      'persisted-row-log',
      hydrationIds.filter((id) => id === storedLogRow),
      storedLog
    )

    record(
      'selected-traffic',
      requests.map(({ message }) => message.tag)
    )
  } else if (selectionScenario) {
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const { downloadLivePatchesAtom } = await import(
      '../src/renderer/src/store/download-live-patch.js'
    )
    const { LIVE_LOG_CHAR_CAP } = await import('../src/shared/live-log.js')
    const { getDefaultStore } = await import('jotai')
    const { ipcServices } = await import('../src/renderer/src/lib/ipc.js')
    const { transcriptMapAtom } = await import('../src/renderer/src/store/transcripts.js')
    const store = getDefaultStore()
    assert.equal(native.listenerCount('download:queued'), selectedApp ? 0 : 1)
    assert.equal(native.listenerCount('download:deeplink') === 0, selectedApp)
    assert.equal(native.listenerCount('playback:icon-menu'), selectedApp ? 0 : 1)
    assert(native.listenerCount('transcript:updated') > 0)
    const firstHistory = historyRequests[0]
    const secondHistory = historyRequests[1]
    assert(firstHistory && secondHistory, 'StrictMode issues two legacy history reads')
    assert.equal(boundHistoryRequests.length, 0, 'History rows retain their legacy route')
    const watch = selectedApp ? getStream('Downloads.Watch') : undefined
    const links = selectedApp ? getStream('Downloads.WatchDeeplink') : undefined
    if (watch && links) {
      assert.notEqual(watch.request.client, links.request.client)
      assert.equal(watch.request.client, getStream('Player.WatchIconMenu').request.client)
    }
    const download = () => store.get(downloadRecordsAtom).get(`active:${activity.id}`)
    const prefixTrace: Array<readonly [string, string | undefined]> = []
    const stopDownloads = store.sub(downloadRecordsAtom, () => {
      prefixTrace.push(['download', download()?.status])
    })
    const stopTranscripts = store.sub(transcriptMapAtom, () => {
      prefixTrace.push(['transcript', store.get(transcriptMapAtom)[activity.id]?.listState])
    })
    const live = () => store.get(downloadLivePatchesAtom).get(activity.id)
    const sendDownload = (() => {
      let sequence = 0
      return (value: unknown, legacyChannel: string, ...payload: unknown[]) =>
        watch ? notify(watch, ++sequence, value) : emit(legacyChannel, ...payload)
    })()
    const failed = { ...activity, id: 'error-during-prefix' }
    const cancelled = { ...activity, id: 'cancelled-during-prefix' }
    const removed = { ...activity, id: 'removed-during-prefix' }
    const feed = [
      { id: activity.id, chunk: `dropped${'a'.repeat(LIVE_LOG_CHAR_CAP)}` },
      { id: activity.id, chunk: 'last line' }
    ]
    const records = () => store.get(downloadRecordsAtom)
    const active = (id: string) => records().get(`active:${id}`)
    await flush(() => {
      sendDownload({ _tag: 'Queued', item: activity }, 'download:queued', activity)
      assert.equal(
        download()?.status,
        'pending',
        'Queued prefix is already visible inside IPC delivery'
      )
      emit('transcript:updated', { ...transcriptFixture })
      assert.equal(store.get(transcriptMapAtom)[activity.id]?.listState, 'running')
      const duplicate = { ...activity, title: 'Duplicate should not replace original' }
      sendDownload({ _tag: 'Queued', item: duplicate }, 'download:queued', duplicate)
      assert.equal(download()?.title, activity.title, 'Duplicate Queued is add-if-absent')

      sendDownload({ _tag: 'Started', id: activity.id }, 'download:started', activity.id)
      assert.equal(download()?.startedAt, milliseconds)
      const progress = { id: activity.id, progress: { percent: 27, currentSpeed: '3MiB/s' } }
      sendDownload({ _tag: 'Progress', ...progress }, 'download:progress', progress)
      assert.deepEqual(live()?.progress, {
        percent: 27,
        currentSpeed: '3MiB/s',
        eta: '',
        downloaded: '',
        total: ''
      })
      assert.equal(live()?.speed, '3MiB/s')
      for (const part of feed) {
        sendDownload({ _tag: 'Log', ...part }, 'download:log', part)
      }
      assert.equal(
        live()?.ytDlpLog?.endsWith(feed[1]?.chunk ?? ''),
        true,
        'Log preserves complete appended chunk'
      )
      assert.equal(
        live()?.ytDlpLog,
        feed
          .map(({ chunk }) => chunk)
          .join('')
          .slice(-LIVE_LOG_CHAR_CAP)
      )

      const update = { id: activity.id, updates: { title: 'Updated from native' } }
      sendDownload({ _tag: 'Updated', ...update }, 'download:updated', update)
      assert.equal(download()?.title, update.updates.title)
      const finishTranscript = { ...transcriptFixture, listState: 'completed', updatedAt: 4 }
      emit('transcript:updated', finishTranscript)
      assert.equal(store.get(transcriptMapAtom)[activity.id]?.listState, 'completed')
      sendDownload({ _tag: 'Completed', id: activity.id }, 'download:completed', activity.id)
      assert.equal(download()?.completedAt, milliseconds)

      sendDownload({ _tag: 'Queued', item: failed }, 'download:queued', failed)
      const error = { id: failed.id, error: 'Fixture terminal failure' }
      sendDownload({ _tag: 'Error', ...error }, 'download:error', error)
      assert.equal(active(failed.id)?.status, 'error')
      assert.equal(active(failed.id)?.error, error.error)
      assert.deepEqual(
        hydrationIds,
        [activity.id, failed.id],
        'Terminal callbacks admit independent reads'
      )

      sendDownload({ _tag: 'Queued', item: cancelled }, 'download:queued', cancelled)
      sendDownload({ _tag: 'Cancelled', id: cancelled.id }, 'download:cancelled', cancelled.id)
      assert.equal(active(cancelled.id), undefined, 'Cancelled removes the row inline')
      sendDownload({ _tag: 'Queued', item: removed }, 'download:queued', removed)
      sendDownload({ _tag: 'Removed', id: removed.id }, 'download:removed', removed.id)
      assert.equal(active(removed.id), undefined, 'Removed removes the row inline')
    })
    stopDownloads()
    stopTranscripts()
    assert.equal(download()?.status, 'completed')
    assert.equal(hydrationRequests.length, 1, 'Selected terminal prefix started detached hydration')
    const errors = [...document.querySelectorAll('[data-sonner-toast][data-type="error"]')]
    assert.deepEqual(
      errors.map((toast) => toast.textContent),
      // The base revision still raised a toast; now the list shows the failure.
      selectedApp ? [] : [i18n.t('notifications.downloadFailed')]
    )
    record('mounted-observation', 'combined-prefix', prefixTrace)
    const beforeLateHydration = hydrationIds.length
    await flush(() => {
      sendDownload({ _tag: 'Queued', item: lateActivity }, 'download:queued', lateActivity)
      sendDownload(
        { _tag: 'Completed', id: lateActivity.id },
        'download:completed',
        lateActivity.id
      )
      assert.equal(active(lateActivity.id)?.status, 'completed')
      assert.deepEqual(hydrationIds.slice(beforeLateHydration), [lateActivity.id])
    })
    const lateHydration = hydrationRequests[1]
    assert(lateHydration, 'The second terminal hydration remains in flight')
    await flush(() => {
      setKernel(false)
      assert.equal(
        owner.registry.get(owner.atoms.kernel).ready,
        true,
        'Foundation observer remains asynchronous'
      )
    })
    assert.equal(owner.registry.get(owner.atoms.kernel).ready, false)
    await flush(() =>
      hydrationRequests[0]?.resolve({
        ...historyRow(activity.id),
        title: 'Hydrated during hide',
        downloadPath: '/fixture/finished',
        savedFileName: 'archive.mkv'
      })
    )
    assert.equal(
      store.get(downloadRecordsAtom).get(`history:${activity.id}`)?.title,
      'Hydrated during hide'
    )
    assert.deepEqual(
      downloadNotifications,
      [
        {
          title: 'Hydrated during hide',
          body: i18n.t('notifications.downloadCompleted'),
          filePaths: ['/fixture/finished/archive.mkv'],
          downloadPath: '/fixture/finished'
        }
      ],
      'One detached notification retains the legacy file resolution'
    )
    record(
      'mounted-observation',
      'detached',
      store.get(downloadRecordsAtom).get(`history:${activity.id}`)?.title,
      downloadNotifications
    )
    const historyFormat = { ext: 'mkv', customPersistedKey: ['original'] }
    const persisted = (id: string) => ({
      ...historyRow(id),
      description: false,
      selectedFormat: historyFormat
    })
    const assertHistory = (id: string, previous?: string) => {
      const row = records().get(`history:${id}`)
      assert.equal(row?.description, false)
      assert.equal(row?.selectedFormat, historyFormat)
      if (previous !== undefined) {
        assert.equal(records().has(`history:${previous}`), false)
      }
    }
    await flush(() => secondHistory.resolve([persisted('settled-while-hidden')]))
    assertHistory('settled-while-hidden')
    const readsWhileHidden = historyRequests.length
    await flush(() => setKernel(true))
    assert.equal(native.listenerCount('download:queued'), selectedApp ? 0 : 1)
    if (watch) {
      assert.notEqual(getStream('Downloads.Watch'), watch)
      assert.equal(
        getStream('Downloads.WatchDeeplink'),
        links,
        'Stale deeplink callbacks retain the watch'
      )
    }
    const latePath = '/fixture/after-remount'
    await flush(() =>
      lateHydration.resolve({
        ...historyRow(lateActivity.id),
        title: lateActivity.title,
        downloadPath: latePath,
        description: false,
        selectedFormat: { ext: 'mkv' }
      })
    )
    assert.equal(records().get(`history:${lateActivity.id}`)?.description, false)
    assert.deepEqual(downloadNotifications[1], {
      title: lateActivity.title,
      body: i18n.t('notifications.downloadCompleted'),
      filePaths: [
        `${latePath}/${lateActivity.title} via VidBeep.mkv`,
        `${latePath}/${lateActivity.title} via VidBee.mkv`,
        `${latePath}/${lateActivity.title}.mkv`
      ],
      downloadPath: latePath
    })
    assert.equal(downloadNotifications.length, 2)
    assert.equal(count('Files.ShowDownloadCompletedNotification'), selectedApp ? 2 : 0)
    record('mounted-observation', 'notification-after-remount', downloadNotifications[1])
    assert(historyRequests.length > readsWhileHidden, 'Replay admits a new history read')
    const newestHistory = historyRequests.at(-1)
    assert(newestHistory && newestHistory !== secondHistory)
    assertHistory('settled-while-hidden')
    await flush(() => newestHistory.resolve([persisted('settled-after-remount')]))
    assertHistory('settled-after-remount', 'settled-while-hidden')
    await flush(() => firstHistory.resolve([persisted('old-request-settled-last')]))
    assertHistory('old-request-settled-last', 'settled-after-remount')
    assert.equal(historyRequests.length, readsWhileHidden + 2, 'Each mount setup reads once')
    const oldHistory = records().get('history:old-request-settled-last')
    record(
      'mounted-observation',
      'history-settlement',
      oldHistory?.description,
      oldHistory?.selectedFormat
    )
    const cookieTip = () => document.body.textContent.includes(i18n.t('history.cookiesTipTitle'))
    const countSelectedPolls = () =>
      requests.filter(({ message }) => message.tag === 'BrowserCookies.GetExtensionConnection')
    const pollStart = countSelectedPolls().length
    const legacyPollStart = cookieConnectionReads
    assert.equal(cookieTip(), true)
    holdCookiePolls = true
    await flush(() => advanceBrowserIntervals(4000))
    holdCookiePolls = false
    assert.equal(cookiePolls.length, 2, 'Two polls admitted while the older call stays pending')
    assert.equal(cookieConnectionReads - legacyPollStart, selectedApp ? 0 : 2)
    const pollPayloads = countSelectedPolls()
      .slice(pollStart)
      .map(({ message }) => message.payload)
    assert.deepEqual(pollPayloads, selectedApp ? [null, null] : [])
    const olderPoll = cookiePolls[0]
    const newerPoll = cookiePolls[1]
    assert(olderPoll && newerPoll)
    await flush(() => newerPoll(true))
    const afterNewerPoll = cookieTip()
    assert.equal(afterNewerPoll, false)
    await flush(() => olderPoll(false))
    const afterOlderPoll = cookieTip()
    assert.equal(afterOlderPoll, true, 'An older poll can publish after a newer result')
    record('mounted-observation', 'overlapping-cookie-polls', afterNewerPoll, afterOlderPoll)
    const click = async (key: string) => {
      const label = i18n.t(key)
      const control = [...document.querySelectorAll('button')].find(
        (button) =>
          button.textContent.trim() === label || button.getAttribute('aria-label') === label
      )
      assert(control, label)
      await flush(() => control.click())
    }
    await click('download.pasteUrlButton')
    assert.equal(document.querySelector('textarea')?.value, playlistUrl)
    await click('download.fetch')
    const playlistError = 'Files & Folders permission is required to read browser cookies'
    const playlistFailure = `Error invoking remote method 'download.getPlaylistInfo': Error: ${playlistError}`
    const queued = { ...activity, id: 'playlist-prefix', title: 'Playlist cut prefix' }
    if (watch) {
      const current = getStream('Downloads.Watch')
      const request = boundPlaylists[0]
      assert(request, 'Playlist owner accepted the first request')
      await flush(() =>
        exitFrame(
          request,
          Exit.succeed({
            exit: {
              _tag: 'Failure',
              error: DownloadsFailure.make({
                kind: 'metadata',
                operation: 'getPlaylistInfo',
                message: playlistError,
                legacyRejection: { _tag: 'Text', text: `Error: ${playlistError}` }
              })
            },
            cuts: [{ token: current.token, epoch: current.epoch, through: 1 }]
          })
        )
      )
      assert(!document.body.textContent.includes(playlistFailure), 'Held cut delays the rejection')
      await flush(() => notify(current, 1, { _tag: 'Queued', item: queued }))
    } else {
      const request = playlistRequests[0]
      assert(request, 'Legacy playlist owner accepted the first request')
      await flush(() => emit('download:queued', queued))
      await flush(() => request.reject(new Error(playlistFailure)))
    }
    assert.equal(store.get(downloadRecordsAtom).get(`active:${queued.id}`)?.title, queued.title)
    assert(document.body.textContent.includes(playlistFailure), 'The original rejection is visible')
    const privacyTag = 'Files.OpenMacFilesAndFoldersSettings'
    const privacyCalls = () => requests.filter(({ message }) => message.tag === privacyTag)
    const privacyKey = 'download.cookiesSetupOpenFilesSettings'
    await click(privacyKey)
    assert.deepEqual(privacyCalls().map(decodePayload), selectedApp ? [undefined] : [])
    assert.deepEqual(legacyPrivacySettingsCalls, selectedApp ? [] : [[]])
    await click('download.startDownload')
    if (selectedApp) {
      const request = boundPlaylists[1]
      assert(request, 'Playlist owner accepted the retry')
      await flush(() => finish(request, playlistInfo))
    } else {
      const request = playlistRequests[1]
      assert(request, 'Legacy playlist owner accepted the retry')
      await flush(() => request.resolve(playlistInfo))
    }
    const playlist = requests.filter(({ message }) => message.tag === 'Downloads.GetPlaylistInfo')
    assert.equal(
      playlist.length,
      selectedApp ? 2 : 0,
      'Real dialog selected the serialized playlist procedure'
    )
    if (selectedApp) {
      assert.deepEqual(
        playlist.map(({ message }) => message.payload),
        [{ url: playlistUrl }, { url: playlistUrl }]
      )
    }
    assert.equal(legacyPlaylistCalls, selectedApp ? 0 : 2, 'Playlist uses exactly one route')
    assert(document.body.textContent.includes(playlistInfo.entries[0]?.title ?? 'Missing member'))
    record(
      'mounted-observation',
      'playlist',
      document.querySelector('textarea')?.value,
      playlistInfo.entries[0]?.title,
      playlistFailure,
      queued.title
    )
    await Promise.all([
      ipcServices.fs.openExternal('https://example.test/'),
      ipcServices.browserCookies.inspectCookieHealth({
        browser: 'none',
        profile: '',
        cookiesPath: ''
      }),
      ipcServices.download.downloadFanslyProfile({
        url: 'https://fansly.com/example',
        category: 'photos'
      }),
      ipcServices.download.getVideoInfo(playlistUrl),
      ipcServices.download.getVideoInfoWithCommand(playlistUrl),
      ipcServices.transcript.importLocal({ paths: ['/fixture.mp4'] })
    ])
    assert.deepEqual(
      exceptionCalls.map(([channel]) => channel),
      legacyCapabilityExceptions
    )
    assert.deepEqual(legacyTranscriptImports, [{ paths: ['/fixture.mp4'] }])
    record('mounted-observation', 'legacy-exceptions', exceptionCalls, legacyTranscriptImports)
    assert.equal(
      requests.filter(({ message }) =>
        [
          'Files.OpenExternal',
          'BrowserCookies.InspectCookieHealth',
          'Downloads.DownloadFanslyProfile',
          'Downloads.GetVideoInfo',
          'Downloads.GetVideoInfoWithCommand',
          'Transcript.ImportLocal'
        ].includes(message.tag)
      ).length,
      0,
      'Exact legacy exceptions produced no RPC traffic'
    )
    const { cookieSetupAutoPromptedAtom, cookieSetupRequestAtom } = await import(
      '../src/renderer/src/store/cookie-setup.js'
    )
    const cookieRetry = { ...activity, id: 'mounted-cookie-retry', title: 'Cookie retry fixture' }
    const retryError = { id: cookieRetry.id, error: playlistError }
    const currentWatch = selectedApp ? getStream('Downloads.Watch') : undefined
    cookieHealthReady = true
    const sendRetryEvent = (seq: number, value: unknown, channel: string, ...args: unknown[]) =>
      currentWatch ? notify(currentWatch, seq, value) : emit(channel, ...args)
    const firstCookieProbe = exceptionCalls.length
    await flush(() => {
      sendRetryEvent(2, { _tag: 'Queued', item: cookieRetry }, 'download:queued', cookieRetry)
      sendRetryEvent(3, { _tag: 'Error', ...retryError }, 'download:error', retryError)
    })
    assert.equal(active(cookieRetry.id)?.status, 'error')
    // The base revision opened the setup by itself; now only its button does.
    assert.equal(store.get(cookieSetupAutoPromptedAtom), !selectedApp)
    if (selectedApp) {
      assert.equal(store.get(cookieSetupRequestAtom), null, 'A failure opens no window by itself')
      await flush(() =>
        store.set(cookieSetupRequestAtom, {
          downloadId: cookieRetry.id,
          failureKind: 'macos-files-permission'
        })
      )
    }
    assert.equal(store.get(cookieSetupRequestAtom)?.downloadId, cookieRetry.id)
    assert.equal(store.get(cookieSetupRequestAtom)?.failureKind, 'macos-files-permission')
    assert(document.body.textContent.includes(i18n.t('download.cookiesSetupDialogTitle')))
    const mountedHealthProbes = exceptionCalls.slice(firstCookieProbe)
    assert(mountedHealthProbes.length > 0, 'The real cookie panel probed health')
    for (const [channel, payload] of mountedHealthProbes) {
      assert.equal(channel, 'browserCookies.inspectCookieHealth')
      assert.deepEqual(payload, [{ cookiesPath: '', browser: 'none', profile: '' }])
    }
    await click(privacyKey)
    assert.deepEqual(privacyCalls().map(decodePayload), selectedApp ? [undefined, undefined] : [])
    assert.deepEqual(legacyPrivacySettingsCalls, selectedApp ? [] : [[], []])
    await click('download.cookiesSetupRetry')
    const retryProgress = { id: cookieRetry.id, progress: { percent: 5 } }
    const advanceRetryPrefix = () =>
      sendRetryEvent(4, { _tag: 'Progress', ...retryProgress }, 'download:progress', retryProgress)
    if (currentWatch) {
      const retry = boundRetries[0]
      assert(retry, 'Cookie wizard admitted the selected retry')
      assert.deepEqual(retry.message.payload, { id: cookieRetry.id })
      assert.equal(retryRequests.length, 0)
      await flush(() =>
        exitFrame(
          retry,
          Exit.succeed({
            exit: { _tag: 'Success', value: true },
            cuts: [{ token: currentWatch.token, epoch: currentWatch.epoch, through: 4 }]
          })
        )
      )
      assert.equal(active(cookieRetry.id)?.status, 'error', 'Held retry reply leaves the old row')
      await flush(advanceRetryPrefix)
    } else {
      const retry = retryRequests[0]
      assert(retry)
      assert.equal(retry.id, cookieRetry.id)
      await flush(advanceRetryPrefix)
      await flush(() => retry.reply.resolve(true))
    }
    assert.equal(store.get(cookieSetupRequestAtom), null)
    assert.equal(active(cookieRetry.id)?.status, 'pending')
    record('mounted-observation', 'cookie-retry', active(cookieRetry.id)?.status, cookieRetry.id)
    const firstImage = {
      ...activity,
      id: 'first-image',
      title: 'First shared thumbnail',
      thumbnail: thumbSource
    }
    const liveImage = {
      ...activity,
      id: 'live-image',
      title: 'Surviving shared thumbnail',
      thumbnail: thumbSource
    }
    const matchingImage = (title: string) => document.querySelector(`img[alt="${title}"]`)
    imageRequests = Promise.withResolvers<string>()
    await flush(() => {
      sendRetryEvent(5, { _tag: 'Queued', item: firstImage }, 'download:queued', firstImage)
      sendRetryEvent(6, { _tag: 'Queued', item: liveImage }, 'download:queued', liveImage)
    })
    assert(document.body.textContent.includes(liveImage.title))
    assert.equal(matchingImage(liveImage.title), null, 'Remote source stays pending behind cache')
    if (selectedApp) {
      assert(
        !legacyThumbnailCalls.some(([url]) => url === thumbSource),
        'Visible image consumers take the selected path'
      )
      assert.equal(
        selectedThumbnailRequests.length,
        8,
        'Both image consumers run for both StrictMode rows'
      )
      for (const request of selectedThumbnailRequests) {
        assert.deepEqual(decodePayload(request), { url: thumbSource })
      }
    } else {
      assert.deepEqual(
        legacyThumbnailCalls.filter(([url]) => url === thumbSource),
        Array.from({ length: 8 }, () => [thumbSource])
      )
      assert.equal(selectedThumbnailRequests.length, 0)
    }
    await flush(() =>
      sendRetryEvent(7, { _tag: 'Removed', id: firstImage.id }, 'download:removed', firstImage.id)
    )
    await flush(() => imageRequests.resolve(thumbLocal))
    assert.equal(matchingImage(firstImage.title), null)
    const shownThumb = matchingImage(liveImage.title)?.getAttribute('src')
    assert.equal(
      shownThumb,
      thumbLocal,
      'Held thumbnail reply still renders for the surviving consumer'
    )
    record('mounted-observation', 'thumbnail-survives-unmount', shownThumb)
    const readCount = legacyClipboardReads
    const startImport = legacyTranscriptImports.length
    const readClipboardRequests = () =>
      requests.filter(({ message }) => message.tag === 'Files.ReadClipboardFilePaths')
    const startClipboardRequests = readClipboardRequests().length
    const clipboardFiles = ['/fixture/from-clipboard.mov', '/fixture/audio.wav']
    clipboardFixturePaths = clipboardFiles
    const paste = new browser.ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: new browser.DataTransfer()
    })
    await flush(() => {
      document.body.dispatchEvent(paste)
    })
    clipboardFixturePaths = []
    assert.equal(paste.defaultPrevented, true, 'A native path paste continues to legacy import')
    assert.equal(legacyClipboardReads - readCount, selectedApp ? 0 : 1)
    assert.deepEqual(
      readClipboardRequests()
        .slice(startClipboardRequests)
        .map(({ message }) => message.payload),
      selectedApp ? [null] : []
    )
    const clipboardImports = legacyTranscriptImports.slice(startImport)
    assert.deepEqual(clipboardImports, [{ paths: clipboardFiles }])
    record('mounted-observation', 'clipboard-import', clipboardImports)

    const importBeforePicker = legacyTranscriptImports.length
    const pickLocalMedia = async () => {
      // Radix restores focus from a zero-delay unmount task. Let that task finish
      // before opening a fresh menu whose outside handler would observe it.
      await act(() => waitForTimer(0))
      const trigger = document.querySelector('[data-testid="add-url-more"]')
      assert(trigger instanceof browser.HTMLButtonElement)
      assert.equal(trigger.getAttribute('aria-expanded'), 'false')
      await flush(() => {
        trigger.dispatchEvent(new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      assert.equal(trigger.getAttribute('aria-expanded'), 'true')
      const pick = document.querySelector('[data-testid="add-local-media"]')
      assert(pick instanceof browser.HTMLElement, 'The Add URL menu contains the native picker')
      await flush(() => pick.click())
      assert.equal(trigger.getAttribute('aria-expanded'), 'false', 'The picker closes its menu')
    }
    await pickLocalMedia()
    assert.equal(
      legacyTranscriptImports.length,
      importBeforePicker,
      'Cancel leaves imports unchanged'
    )
    await pickLocalMedia()
    const pickerImports = legacyTranscriptImports.slice(importBeforePicker)
    assert.deepEqual(pickerImports, [{ paths: pickedMedia }])
    assert.deepEqual(legacyMediaPicks, selectedApp ? [] : [[], []])
    assert.deepEqual(
      requests.filter(({ message }) => message.tag === 'Files.SelectMediaFiles').map(decodePayload),
      selectedApp ? [undefined, undefined] : []
    )
    assert.equal(count('Transcript.ImportLocal'), 0)
    record('mounted-observation', 'native-picker-import', pickerImports)

    const {
      closePlaybackSessionAtom,
      playbackClockAtom,
      playbackControlsAtom,
      playbackSessionAtom
    } = await import('../src/renderer/src/store/transcript-playback.js')
    const { playbackPlaylistAtom } = await import(
      '../src/renderer/src/store/transcript-playlist.js'
    )
    const syncIconRecords = () =>
      requests.filter(({ message }) => message.tag === 'Player.SyncIconMenu')
    const iconWireStart = syncIconRecords().length
    const iconLegacyStart = legacyIconStates.length
    await flush(() => {
      store.set(playbackPlaylistAtom, [activity.id, 'menu-neighbor'])
      store.set(playbackSessionAtom, {
        downloadId: activity.id,
        filePath: null,
        isAudio: false,
        playWhenReady: false,
        seekTo: null,
        started: false,
        subtitle: null,
        thumbnail: null,
        title: activity.title
      })
    })
    const iconExpected = { canNext: true, canPrevious: true, canToggle: true, playing: true }
    const iconWrites = () =>
      selectedApp
        ? syncIconRecords()
            .slice(iconWireStart)
            .map(({ message }) => message.payload)
        : legacyIconStates.slice(iconLegacyStart).map((state) => ({ state }))
    const iconStates = [{ state: { ...iconExpected, playing: false } }, { state: iconExpected }]
    await flush(() => store.set(playbackClockAtom, { currentTime: 6, duration: 20, playing: true }))
    assert.deepEqual(iconWrites(), iconStates, 'Mounted icon menu publishes current state')
    await flush(() => store.set(playbackClockAtom, { currentTime: 8, duration: 20, playing: true }))
    assert.deepEqual(iconWrites(), iconStates, 'Clock-only changes do not resend menu state')
    const menuCalls: unknown[] = []
    const controls = (label: string) => ({
      pause: () => {},
      play: () => {},
      seek: (seconds: number) => {
        menuCalls.push([label, 'seek', seconds])
      },
      setPlaybackRate: () => {},
      setVolume: () => {},
      toggle: () => {
        menuCalls.push([label, 'toggle'])
      },
      toggleMute: () => {}
    })
    const menu = selectedApp ? getStream('Player.WatchIconMenu') : undefined
    const sendMenu = (seq: number, command: 'toggle' | 'previous') =>
      menu ? notify(menu, seq, command) : emit('playback:icon-menu', command)
    await flush(() => store.set(playbackControlsAtom, controls('first')))
    await flush(() => sendMenu(1, 'toggle'))
    await flush(() => store.set(playbackControlsAtom, controls('current')))
    await flush(() => sendMenu(2, 'previous'))
    assert.deepEqual(menuCalls, [
      ['first', 'toggle'],
      ['current', 'seek', 0]
    ])
    assert.equal(legacyIconStates.length - iconLegacyStart, selectedApp ? 0 : 2)
    record('mounted-observation', 'current-icon-menu', iconWrites(), menuCalls)
    const closeDownloadDialog = async () => {
      const close = document.querySelector('button[data-slot="dialog-close"]')
      assert(close instanceof browser.HTMLButtonElement, 'The real dialog close control is mounted')
      await flush(() => close.click())
    }
    const pasteUrlInHome = async (url: string) => {
      const data = new browser.DataTransfer()
      data.setData('text/plain', url)
      const event = new browser.ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: data
      })
      await flush(() => {
        document.body.dispatchEvent(event)
      })
      assert.equal(event.defaultPrevented, true)
    }
    await closeDownloadDialog()
    await pasteUrlInHome(shortPlaylistUrl)
    const outstandingBase = playlistRequests[2]
    const outstandingSelected = boundPlaylists[2]
    assert(
      selectedApp ? outstandingSelected : outstandingBase,
      'Redirect admitted a playlist request'
    )
    assert.deepEqual(positionalResolveCalls, selectedApp ? [] : [[shortPlaylistUrl]])
    const resolveCalls = requests.filter(({ message }) => message.tag === 'Downloads.ResolveUrl')
    assert.deepEqual(
      resolveCalls.map(({ message }) => message.payload),
      selectedApp ? [{ url: shortPlaylistUrl }] : []
    )
    if (outstandingSelected) {
      assert.deepEqual(outstandingSelected.message.payload, { url: supersededPlaylistUrl })
    }
    await closeDownloadDialog()
    await pasteUrlInHome(currentPlaylistUrl)
    const currentBase = playlistRequests[3]
    const currentSelected = boundPlaylists[3]
    assert(
      selectedApp ? currentSelected : currentBase,
      'Replacement dialog admitted a new metadata request'
    )
    if (currentSelected) {
      assert.deepEqual(currentSelected.message.payload, { url: currentPlaylistUrl })
    }
    const playlistWithTitle = (title: string) => ({
      ...playlistInfo,
      entries: playlistInfo.entries.map((entry) => ({ ...entry, title }))
    })
    const currentTitle = 'Current mounted playlist member'
    const staleTitle = 'Stale mounted playlist member'
    await flush(() => {
      const result = playlistWithTitle(currentTitle)
      if (currentSelected) {
        finish(currentSelected, result)
      } else {
        currentBase?.resolve(result)
      }
    })
    assert(document.body.textContent.includes(currentTitle))
    await flush(() => {
      const result = playlistWithTitle(staleTitle)
      if (outstandingSelected) {
        finish(outstandingSelected, result)
      } else {
        outstandingBase?.resolve(result)
      }
    })
    assert(document.body.textContent.includes(currentTitle), 'Older reply leaves current metadata')
    assert(
      !document.body.textContent.includes(staleTitle),
      'Older reply never publishes stale metadata'
    )
    record('mounted-observation', 'playlist-redirect-and-replacement', currentTitle)
    await click('download.autoFolderPlaceholder')
    assert(document.body.textContent.includes(i18n.t('download.autoFolderPlaceholder')))
    assert(!document.body.textContent.includes('/fixture/playlist-output'))
    await click('download.autoFolderPlaceholder')
    assert(document.body.textContent.includes('/fixture/playlist-output'))
    const directoryCalls = requests.filter(({ message }) => message.tag === 'Files.SelectDirectory')
    assert.deepEqual(
      directoryCalls.map(({ message }) => message.payload),
      selectedApp ? [null, null] : []
    )
    assert.deepEqual(positionalDirectoryCalls, selectedApp ? [] : [[], []])

    await click('playlist.downloadCurrentRange')
    const playlistOptions = {
      url: currentPlaylistUrl,
      type: 'video',
      format: 'bestvideo+bestaudio[abr<=320]/bestvideo+bestaudio/best',
      startIndex: 1,
      endIndex: undefined,
      entryIds: undefined,
      customDownloadPath: '/fixture/playlist-output',
      containerFormat: 'auto'
    }
    const startedMember = { ...activity, id: 'actual-playlist-member', title: currentTitle }
    const playlistStarted = {
      groupId: 'started-fixture-playlist',
      playlistId: playlistInfo.id,
      playlistTitle: playlistInfo.title,
      type: 'video',
      totalCount: 1,
      startIndex: 1,
      endIndex: 1,
      entries: [
        {
          downloadId: startedMember.id,
          entryId: playlistInfo.entries[0]?.id,
          title: currentTitle,
          url: activity.url,
          index: 1
        }
      ]
    }
    const queueMember = () =>
      sendRetryEvent(8, { _tag: 'Queued', item: startedMember }, 'download:queued', startedMember)
    if (currentWatch) {
      const start = boundPlaylistStarts[0]
      assert(start, 'The mounted playlist submission sends a selected start')
      assert.deepEqual(decodePayload(start), { options: playlistOptions })
      assert.equal(positionalPlaylistStarts.length, 0)
      await flush(() =>
        exitFrame(
          start,
          Exit.succeed({
            exit: { _tag: 'Success', value: playlistStarted },
            cuts: [{ token: currentWatch.token, epoch: currentWatch.epoch, through: 8 }]
          })
        )
      )
      assert(
        document.querySelector('button[data-slot="dialog-close"]'),
        'Held start leaves the playlist open'
      )
      await flush(queueMember)
    } else {
      const start = positionalPlaylistStarts[0]
      assert(start)
      assert.deepEqual(start.options, playlistOptions)
      await flush(queueMember)
      await flush(() => start.reply.resolve(playlistStarted))
    }
    assert.equal(active(startedMember.id)?.title, currentTitle)
    assert.equal(document.querySelector('button[data-slot="dialog-close"]'), null)
    record(
      'mounted-observation',
      'playlist-start',
      playlistOptions,
      active(startedMember.id)?.title
    )

    const { desktopRouter } = await import('../src/renderer/src/router.js')
    await act(async () => {
      await desktopRouter.navigate({
        to: '/downloads/$downloadId/transcript',
        params: { downloadId: activity.id }
      })
    })
    await flush()
    assert(native.listenerCount('transcript:partial') > 0)
    const transcriptTrace: unknown[] = []
    const stopTranscriptTrace = store.sub(transcriptMapAtom, () => {
      transcriptTrace.push([
        'transcript-state',
        store.get(transcriptMapAtom)[activity.id]?.listState
      ])
    })
    const stopDownloadTrace = store.sub(downloadRecordsAtom, () => {
      transcriptTrace.push(['download-state', active(startedMember.id)?.title])
    })
    const updateDuringTranscript = (sequence: number, title: string) => {
      const update = { id: startedMember.id, updates: { title } }
      sendRetryEvent(sequence, { _tag: 'Updated', ...update }, 'download:updated', update)
      assert.equal(active(startedMember.id)?.title, title)
    }
    const partialText = 'Partial caption interleaved with download'
    await flush(() => {
      updateDuringTranscript(9, 'Download before partial')
      emit('transcript:partial', {
        downloadTaskId: activity.id,
        segments: [{ startMs: 0, endMs: 1000, speakerKey: null, text: partialText }]
      })
      transcriptTrace.push(['partial-delivered'])
    })
    assert(document.body.textContent.includes(partialText))
    transcriptTrace.push(['partial-rendered', partialText])
    await flush(() => {
      emit('transcript:updated', {
        ...transcriptFixture,
        listState: 'completed',
        sourceKind: 'asr',
        sourceFilePath: exportSource,
        transcriptId: 'fixture-transcript',
        updatedAt: 5,
        record: {
          id: 'fixture-transcript',
          resultKind: 'transcript',
          language: 'en',
          sourceKind: 'asr',
          segmentsLoaded: true,
          segments: [transcriptSegment],
          updatedAt: 5
        }
      })
      updateDuringTranscript(10, 'Download after full transcript')
    })
    assert(document.body.textContent.includes(transcriptSegment.text))
    const attachments = requests.filter(({ message }) => message.tag === 'Player.Attach')
    assert.deepEqual(
      attachments.map(decodePayload),
      selectedApp ? [{ input: { filePath: exportSource } }] : []
    )
    assert.deepEqual(
      legacyPlayerCalls.filter(([channel]) => channel === 'player.attach'),
      selectedApp ? [] : [['player.attach', { filePath: exportSource }]]
    )
    const attached = [...document.querySelectorAll('video[src], video source[src]')].map((source) =>
      source.getAttribute('src')
    )
    assert(attached.includes(attachment.playablePath), `Playback sources: ${attached.join(', ')}`)
    transcriptTrace.push(['full-rendered', transcriptSegment.text])
    const openExportDialog = async () => {
      await click('transcript.export.action')
      assert.equal(native.listenerCount('transcript:export-progress'), 1)
      const videoStyle = document.querySelector('[data-testid="transcript-export-style-video"]')
      assert(videoStyle instanceof browser.HTMLButtonElement)
      const dialog = videoStyle.closest('[role="dialog"]')
      assert(dialog, 'The real export dialog is open')
      return { dialog, videoStyle }
    }
    const submitExport = async (dialog: Element) => {
      const action = [...dialog.querySelectorAll('button')].find(
        (control) => control.textContent.trim() === i18n.t('transcript.export.action')
      )
      assert(action && !action.disabled, 'The mounted transcript can export')
      await flush(() => action.click())
    }
    const startVideoExport = async () => {
      const { dialog, videoStyle } = await openExportDialog()
      await flush(() => videoStyle.click())
      await submitExport(dialog)
      return dialog
    }
    const exportDialog = await startVideoExport()
    assert.equal(transcriptExports.length, 1, 'Video export uses one legacy invocation')
    assert.equal(count('Transcript.ExportVideo'), 0)
    transcriptTrace.push(['export-started', transcriptExports[0]])
    await flush(() => {
      updateDuringTranscript(11, 'Download during export')
      emit('transcript:export-progress', { percent: 0.5 })
      transcriptTrace.push(['export-progress-delivered'])
    })
    const progressLabel = i18n.t('transcript.export.progress', { percent: 0.5 })
    assert(
      exportDialog?.textContent.includes(progressLabel),
      'Legacy progress reaches the open export'
    )
    transcriptTrace.push(['export-progress-rendered', progressLabel])
    await flush(() => exportReply.resolve({ status: 'saved', path: exportedVideo }))
    const revealRequests = requests.filter(
      ({ message }) => message.tag === 'Files.OpenFileLocation'
    )
    assert.deepEqual(
      revealRequests.map(decodePayload),
      selectedApp ? [{ filePath: exportedVideo }] : []
    )
    assert.deepEqual(revealCalls, selectedApp ? [] : [[exportedVideo]])
    assert.equal(native.listenerCount('transcript:export-progress'), 0)
    transcriptTrace.push(['export-revealed', exportedVideo])
    for (const path of [false, '']) {
      exportReply = Promise.withResolvers<unknown>()
      await startVideoExport()
      await flush(() => exportReply.resolve({ status: 'saved', path }))
      assert.equal(native.listenerCount('transcript:export-progress'), 0)
      assert.equal(count('Files.OpenFileLocation'), selectedApp ? 1 : 0)
      transcriptTrace.push(['weak-export-closed', path])
    }
    assert.equal(transcriptExports.length, 3)
    assert.deepEqual(revealCalls, selectedApp ? [] : [[exportedVideo], [false], ['']])

    // Reopening retains the export style, so explicitly select text after the video vectors.
    const { dialog: textDialog } = await openExportDialog()
    const textStyle = textDialog.querySelector('[data-testid="transcript-export-style-transcript"]')
    assert(textStyle instanceof browser.HTMLButtonElement)
    await flush(() => textStyle.click())
    const preview = textDialog.querySelector('pre')?.textContent
    assert(preview?.includes(transcriptSegment.text))
    await submitExport(textDialog)
    assert(textDialog.isConnected, 'A cancelled text save leaves the export open')
    assert.equal(textDialog.querySelector('pre')?.textContent, preview)
    assert.equal(count('Files.OpenFileLocation'), selectedApp ? 1 : 0)
    assert.equal(revealCalls.length, selectedApp ? 0 : 3)
    transcriptTrace.push(['text-save-cancelled', preview])
    await submitExport(textDialog)
    const textSaves = requests.filter(({ message }) => message.tag === 'Files.SaveTextFile')
    const save = selectedApp ? textSaves.map(decodePayload)[0] : legacyTextSaves[0]?.[0]
    const textOptions = S.Struct({ content: S.String, defaultFileName: S.String })
    const options = S.decodeUnknownSync(textOptions)(
      selectedApp ? S.decodeUnknownSync(S.Struct({ options: S.Unknown }))(save).options : save
    )
    assert.equal(options.content, preview)
    assert(options.defaultFileName.endsWith('.txt'))
    assert.deepEqual(save, selectedApp ? { options } : options)
    assert.deepEqual(textSaves.map(decodePayload), selectedApp ? [{ options }, { options }] : [])
    assert.deepEqual(legacyTextSaves, selectedApp ? [] : [[options], [options]])
    assert.deepEqual(
      requests.filter(({ message }) => message.tag === 'Files.OpenFileLocation').map(decodePayload),
      selectedApp ? [{ filePath: exportedVideo }, { filePath: savedText }] : []
    )
    assert.deepEqual(revealCalls, selectedApp ? [] : [[exportedVideo], [false], [''], [savedText]])
    assert.equal(native.listenerCount('transcript:export-progress'), 0)
    transcriptTrace.push(['text-saved-and-revealed', options, savedText])

    const beforeDetach = count('Player.Detach')
    const beforeLegacyDetach = legacyPlayerCalls.length
    await flush(() => {
      store.set(playbackPlaylistAtom, [])
      store.set(closePlaybackSessionAtom)
    })
    const detach = requests.filter(({ message }) => message.tag === 'Player.Detach')
    assert.deepEqual(
      detach.slice(beforeDetach).map(({ message }) => message.payload),
      selectedApp ? [null, null] : []
    )
    assert.deepEqual(
      legacyPlayerCalls.slice(beforeLegacyDetach),
      selectedApp ? [] : [['player.detach'], ['player.detach']]
    )
    assert.equal(store.get(playbackSessionAtom), null)
    assert.equal(document.querySelector(`source[src="${attachment.playablePath}"]`), null)
    transcriptTrace.push(['player-detached', store.get(playbackSessionAtom)])
    stopDownloadTrace()
    stopTranscriptTrace()
    record('mounted-observation', 'transcript-download-interleave', transcriptTrace)

    await act(async () => {
      await desktopRouter.navigate({ to: '/' })
    })
    await flush()
    const row = { ...activity, id: 'mounted-row-actions', title: 'Mounted row actions' }
    let rowSequence = 11
    const rowEvent = (value: unknown, channel: string, ...args: unknown[]) =>
      sendRetryEvent(++rowSequence, value, channel, ...args)
    const rowStatus = () => active(row.id)?.status
    const updateRowStatus = (status: string, subStatus?: 'paused') => {
      const update = { id: row.id, updates: { status, subStatus } }
      rowEvent({ _tag: 'Updated', ...update }, 'download:updated', update)
    }
    const clickRow = async (key: string) => {
      const node = document.querySelector(`[data-download-id="${row.id}"]`)
      const button = [...(node?.querySelectorAll('button') ?? [])].find(
        (element) => element.getAttribute('aria-label') === i18n.t(key)
      )
      assert(button, key)
      await flush(() => button.click())
    }
    await flush(() => {
      rowEvent({ _tag: 'Queued', item: row }, 'download:queued', row)
      rowEvent({ _tag: 'Started', id: row.id }, 'download:started', row.id)
    })
    const rowTrace: unknown[] = []
    const commands = [
      {
        control: 'download.pause',
        channel: 'download.pauseDownload',
        tag: 'Downloads.PauseDownload',
        next: 'pending',
        subStatus: 'paused' as const
      },
      {
        control: 'download.resume',
        channel: 'download.resumeDownload',
        tag: 'Downloads.ResumeDownload',
        next: 'downloading'
      },
      {
        control: 'download.cancel',
        channel: 'download.cancelDownload',
        tag: 'Downloads.CancelDownload',
        next: 'downloading'
      }
    ]
    for (const command of commands) {
      const before = rowStatus()
      await clickRow(command.control)
      if (currentWatch) {
        const rpc = requests.filter(({ message }) => message.tag === command.tag)
        const request = rpc[0]
        assert.equal(rpc.length, 1)
        assert(request)
        assert.deepEqual(decodePayload(request), { id: row.id })
        await flush(() =>
          exitFrame(
            request,
            Exit.succeed({
              exit: { _tag: 'Success', value: true },
              cuts: [
                { token: currentWatch.token, epoch: currentWatch.epoch, through: rowSequence + 1 }
              ]
            })
          )
        )
        assert.equal(rowStatus(), before, 'The row still awaits its operation prefix')
        await flush(() => updateRowStatus(command.next, command.subStatus))
      } else {
        const positional = positionalRowActions.at(-1)
        assert(positional)
        assert.equal(positional.channel, command.channel)
        assert.deepEqual(positional.args, [row.id])
        await flush(() => updateRowStatus(command.next, command.subStatus))
        await flush(() => positional.reply.resolve(true))
      }
      assert.equal(
        rowStatus(),
        command.tag === 'Downloads.CancelDownload' ? undefined : command.next
      )
      assert.equal(
        active(row.id)?.subStatus,
        command.tag === 'Downloads.CancelDownload' ? undefined : 'paused'
      )
      rowTrace.push([command.channel, row.id, before, rowStatus(), active(row.id)?.subStatus])
    }
    assert.equal(positionalRowActions.length, selectedApp ? 0 : commands.length)
    const rowError = { id: row.id, error: 'Mounted retry failure' }
    await flush(() => {
      rowEvent({ _tag: 'Queued', item: row }, 'download:queued', row)
      rowEvent({ _tag: 'Error', ...rowError }, 'download:error', rowError)
    })
    const beforeRetryWire = boundRetries.length
    const beforeRetryLegacy = retryRequests.length
    await clickRow('download.retry')
    if (currentWatch) {
      const retry = boundRetries[beforeRetryWire]
      assert(retry)
      assert.deepEqual(decodePayload(retry), { id: row.id })
      await flush(() =>
        exitFrame(
          retry,
          Exit.succeed({
            exit: { _tag: 'Success', value: true },
            cuts: [
              { token: currentWatch.token, epoch: currentWatch.epoch, through: rowSequence + 1 }
            ]
          })
        )
      )
      assert.equal(rowStatus(), 'error')
      await flush(() => updateRowStatus('error'))
    } else {
      const retry = retryRequests[beforeRetryLegacy]
      assert(retry)
      assert.equal(retry.id, row.id)
      await flush(() => updateRowStatus('error'))
      await flush(() => retry.reply.resolve(true))
    }
    assert.equal(boundRetries.length, beforeRetryWire + (selectedApp ? 1 : 0))
    assert.equal(retryRequests.length, beforeRetryLegacy + (selectedApp ? 0 : 1))
    assert.equal(rowStatus(), 'pending')
    rowTrace.push(['download.retryDownload', row.id, 'error', rowStatus()])
    record('mounted-observation', 'download-row-actions', rowTrace)

    await click('download.stopAllJobs')
    const stopLabel = i18n.t('download.stopAllJobs')
    const stopDialog = [...document.querySelectorAll('[role="dialog"]')].find((dialog) =>
      dialog.textContent.includes(i18n.t('download.stopAllConfirmTitle'))
    )
    const confirmStop = [...(stopDialog?.querySelectorAll('button') ?? [])].find(
      (control) => control.textContent.trim() === stopLabel
    )
    assert(confirmStop, 'Stop All requires the actual history confirmation')
    await flush(() => confirmStop.click())
    const stoppedIds = [row.id, startedMember.id, cookieRetry.id, queued.id]
    const removeStoppedItems = () => {
      for (const id of stoppedIds) {
        rowEvent({ _tag: 'Cancelled', id }, 'download:cancelled', id)
      }
    }
    const cancelledAll = { cancelled: stoppedIds.length, failed: 0 }
    const stopRequests = requests.filter(
      ({ message }) => message.tag === 'Downloads.CancelAllDownloads'
    )
    assert.equal(stopRequests.length, selectedApp ? 1 : 0)
    assert.deepEqual(legacyCancelAllCalls, selectedApp ? [] : [[]])
    const stopRequest = stopRequests[0]
    if (currentWatch && stopRequest) {
      assert.equal(stopRequest.message.payload, null)
      await flush(() =>
        exitFrame(
          stopRequest,
          Exit.succeed({
            exit: { _tag: 'Success', value: cancelledAll },
            cuts: [
              {
                token: currentWatch.token,
                epoch: currentWatch.epoch,
                through: rowSequence + stoppedIds.length
              }
            ]
          })
        )
      )
      assert(
        stopDialog?.isConnected && active(row.id),
        'The stop confirmation awaits the removal prefix'
      )
      await flush(removeStoppedItems)
    } else {
      await flush(removeStoppedItems)
      await flush(() => cancelAllReply.resolve(cancelledAll))
    }
    for (const id of stoppedIds) {
      assert.equal(active(id), undefined, `Stopped row removed: ${id}`)
    }
    assert.equal(stopDialog?.isConnected, false)
    const stoppedNotice = i18n.t('download.jobsStopped', { count: stoppedIds.length })
    assert(document.body.textContent.includes(stoppedNotice))
    record('mounted-observation', 'stop-all-downloads', stoppedIds, stoppedNotice)

    const thumbnailLegacyStart = legacyThumbnailCalls.length
    const thumbnailWireStart = requests.length
    const thumbnailGuards = [
      { id: 'omitted-thumbnail', fields: {}, expected: null },
      { id: 'undefined-thumbnail', fields: { thumbnail: undefined }, expected: null },
      { id: 'null-thumbnail', fields: { thumbnail: null }, expected: null },
      { id: 'empty-thumbnail', fields: { thumbnail: '' }, expected: null },
      { id: 'blob-thumbnail', fields: { thumbnail: 'blob:fixture-preview' }, expected: null },
      { id: 'local-thumbnail', fields: { thumbnail: thumbLocal }, expected: thumbLocal }
    ]
    const thumbnailGuardTrace: [string, string | null][] = []
    for (const { id, fields, expected } of thumbnailGuards) {
      const title = `Thumbnail guard ${id}`
      const item = { ...activity, id, title, ...fields }
      await flush(() => rowEvent({ _tag: 'Queued', item }, 'download:queued', item))
      assert(document.body.textContent.includes(title))
      const source = matchingImage(title)?.getAttribute('src') ?? null
      assert.equal(source, expected)
      thumbnailGuardTrace.push([id, source])
      await flush(() => rowEvent({ _tag: 'Removed', id }, 'download:removed', id))
    }
    const isGuardUrl = (url: unknown) =>
      thumbnailGuards.some(({ fields }) => fields.thumbnail === url)
    assert(!legacyThumbnailCalls.slice(thumbnailLegacyStart).some(([url]) => isGuardUrl(url)))
    const thumbnailPayload = S.decodeUnknownSync(S.Struct({ url: S.String }))
    assert(
      !requests
        .slice(thumbnailWireStart)
        .filter(({ message }) => message.tag === 'Thumbnail.GetThumbnailPath')
        .some((request) => isGuardUrl(thumbnailPayload(decodePayload(request)).url))
    )
    record('mounted-observation', 'cached-thumbnail-guards', thumbnailGuardTrace)

    const beforeMenuHide = menuCalls.length
    await flush(() => setKernel(false))
    assert.equal(native.listenerCount('playback:icon-menu'), 0)
    if (menu) {
      assert(retiredStreams.has(menu), 'The mounted menu wrapper released the owner')
    }
    await flush(() => {
      store.set(playbackControlsAtom, controls('hidden'))
      sendMenu(3, 'toggle')
    })
    assert.equal(menuCalls.length, beforeMenuHide)
    await flush(() => setKernel(true))
    assert.equal(native.listenerCount('playback:icon-menu'), selectedApp ? 0 : 1)
    const remountedMenu = selectedApp ? getStream('Player.WatchIconMenu') : undefined
    if (remountedMenu) {
      assert.notEqual(remountedMenu, menu)
    }
    assert.equal(menuCalls.length, beforeMenuHide, 'Remount does not replay the hidden command')
    await flush(() => store.set(playbackControlsAtom, controls('remounted')))
    await flush(() =>
      remountedMenu ? notify(remountedMenu, 1, 'toggle') : emit('playback:icon-menu', 'toggle')
    )
    assert.deepEqual(menuCalls.slice(beforeMenuHide), [['remounted', 'toggle']])
    record('mounted-observation', 'icon-menu-remount', menuCalls.slice(beforeMenuHide))

    const playable = { id: 'playable-menu-source', path: '/fixture/menu-source.mp4' }
    const neighbor = { id: 'playable-menu-neighbor', path: '/fixture/menu-neighbor.wav' }
    await flush(() => {
      for (const { id, path } of [playable, neighbor]) {
        emit('transcript:updated', {
          ...transcriptFixture,
          downloadTaskId: id,
          sourceFilePath: path
        })
      }
      store.set(playbackSessionAtom, {
        downloadId: playable.id,
        filePath: playable.path,
        isAudio: false,
        playWhenReady: false,
        seekTo: null,
        started: false,
        subtitle: null,
        thumbnail: null,
        title: 'Menu source fixture'
      })
      store.set(playbackPlaylistAtom, [playable.id, 'unplayable-menu-gap', neighbor.id])
    })
    const menuPath = () => store.get(playbackSessionAtom)?.filePath
    assert.equal(menuPath(), playable.path)
    const skipMenu = (sequence: number, command: 'previous' | 'next') =>
      remountedMenu ? notify(remountedMenu, sequence, command) : emit('playback:icon-menu', command)
    await flush(() => skipMenu(2, 'next'))
    assert.equal(menuPath(), neighbor.path, 'Next skips the unplayable neighbor')
    await flush(() => store.set(playbackClockAtom, { currentTime: 0, duration: 20, playing: true }))
    await flush(() => skipMenu(3, 'previous'))
    assert.equal(menuPath(), playable.path, 'Previous below the rewind threshold skips the gap')
    record('mounted-observation', 'icon-menu-playable-neighbors', neighbor.path, menuPath())

    const showSettings = async (tab: 'general' | 'advanced' | 'cookies') => {
      await act(async () => {
        await desktopRouter.navigate({ to: '/settings', search: { tab } })
      })
      await flush()
    }
    await showSettings('general')
    const directoryStart = count('Files.SelectDirectory')
    const legacyDirectoryStart = positionalDirectoryCalls.length
    const settingStart = count('Settings.Set')
    const displayedPath = (path: string) =>
      [...document.querySelectorAll('input')].some((input) => input.value === path)
    await click('settings.selectPath')
    assert.equal(count('Settings.Set'), settingStart, 'Cancel writes no download path')
    assert.equal(displayedPath(settingsDirectory), false)
    await click('settings.selectPath')
    assert.equal(displayedPath(settingsDirectory), true)
    assert.deepEqual(
      requests
        .filter(({ message }) => message.tag === 'Files.SelectDirectory')
        .slice(directoryStart)
        .map(decodePayload),
      selectedApp ? [undefined, undefined] : []
    )
    assert.deepEqual(
      positionalDirectoryCalls.slice(legacyDirectoryStart),
      selectedApp ? [] : [[], []]
    )
    const settingWrites = requests
      .filter(({ message }) => message.tag === 'Settings.Set')
      .slice(settingStart)
      .map(decodePayload)
    assert.equal(settingWrites.length, 1)
    assert.deepEqual(
      S.decodeUnknownSync(S.Struct({ key: S.String, value: S.String }))(settingWrites[0]),
      {
        key: 'downloadPath',
        value: settingsDirectory
      }
    )
    record('mounted-observation', 'settings-directory', settingsDirectory)

    await showSettings('advanced')
    const settingsFileStart = count('Files.SelectFile')
    const settingsLegacyFileStart = legacyFilePicks.length
    const settingsConfigStart = count('Settings.Set')
    await click('settings.selectPath')
    assert.equal(count('Settings.Set'), settingsConfigStart)
    assert.equal(displayedPath(settingsConfigPath), false)
    await click('settings.selectPath')
    assert.equal(displayedPath(settingsConfigPath), true)
    assert.deepEqual(
      requests
        .filter(({ message }) => message.tag === 'Files.SelectFile')
        .slice(settingsFileStart)
        .map(decodePayload),
      selectedApp ? [undefined, undefined] : []
    )
    assert.deepEqual(legacyFilePicks.slice(settingsLegacyFileStart), selectedApp ? [] : [[], []])
    const configWrites = requests
      .filter(({ message }) => message.tag === 'Settings.Set')
      .slice(settingsConfigStart)
      .map(decodePayload)
    assert.equal(configWrites.length, 1)
    assert.deepEqual(
      S.decodeUnknownSync(S.Struct({ key: S.String, value: S.String }))(configWrites[0]),
      {
        key: 'configPath',
        value: settingsConfigPath
      }
    )
    record('mounted-observation', 'settings-config-file', settingsConfigPath)

    extensionSources = [primaryExtension, offlineExtension]
    await showSettings('cookies')
    const priorityList = () =>
      [...document.querySelectorAll('ol')].find(
        (list) =>
          list.getAttribute('aria-label') === i18n.t('settings.cookiesSetup.extensionPriority')
      )
    const priorities = () =>
      [...(priorityList()?.querySelectorAll('li p:first-child') ?? [])].map(
        (label) => label.textContent
      )
    const firstOrder = priorities()
    assert.equal(firstOrder.length, 2)
    const findSourceButton = (label: string) => {
      const control = [...(priorityList()?.querySelectorAll('button[aria-label]') ?? [])].find(
        (button) => button.getAttribute('aria-label') === label && !button.disabled
      )
      assert(control, label)
      return control
    }
    const healthStart = exceptionCalls.length
    extensionConnected = true
    await flush(() => advanceBrowserIntervals(2000))
    const healthRefreshes = exceptionCalls.slice(healthStart)
    assert.deepEqual(healthRefreshes, [
      ['browserCookies.inspectCookieHealth', [{ browser: 'none', cookiesPath: '', profile: '' }]]
    ])
    assert.equal(count('BrowserCookies.InspectCookieHealth'), 0)
    const offlineLabel = firstOrder[1]
    assert(offlineLabel)
    const reorder = findSourceButton(
      i18n.t('settings.cookiesSetup.extensionMoveUp', { browser: offlineLabel })
    )
    await flush(() => reorder.click())
    assert.deepEqual(priorities(), [...firstOrder].reverse())
    const remove = findSourceButton(
      i18n.t('settings.cookiesSetup.extensionRemoveLabel', { browser: offlineLabel })
    )
    await flush(() => remove.click())
    assert.deepEqual(priorities(), firstOrder.slice(0, 1))
    const cookieMutations = requests.filter(({ message }) =>
      ['BrowserCookies.SetExtensionSourceOrder', 'BrowserCookies.RemoveExtensionSource'].includes(
        message.tag
      )
    )
    assert.deepEqual(
      cookieMutations.map(decodePayload),
      selectedApp
        ? [
            { sourceIds: [offlineExtension.id, primaryExtension.id] },
            { sourceId: offlineExtension.id }
          ]
        : []
    )
    assert.deepEqual(
      legacyCookieMutations,
      selectedApp
        ? []
        : [
            ['browserCookies.setExtensionSourceOrder', [offlineExtension.id, primaryExtension.id]],
            ['browserCookies.removeExtensionSource', offlineExtension.id]
          ]
    )
    record(
      'mounted-observation',
      'settings-extension-sources',
      firstOrder,
      priorities(),
      healthRefreshes
    )

    const beforeGuide = exceptionCalls.length
    const openLinkError = i18n.t('settings.openLinkError')
    const openLinkNotices = () =>
      [...document.querySelectorAll('[data-sonner-toast]')].filter(
        (item) => item.textContent === openLinkError
      ).length
    const previousNotices = openLinkNotices()
    await click('settings.cookiesGuideLink')
    const cookieGuideCalls = exceptionCalls.slice(beforeGuide)
    assert.deepEqual(cookieGuideCalls, [['fs.openExternal', [cookieGuideUrl]]])
    assert.equal(count('Files.OpenExternal'), 0)
    assert.equal(
      openLinkNotices(),
      previousNotices,
      'The pending shell result has no renderer notice'
    )
    await flush(() => cookieGuideReply.resolve(false))
    assert.equal(openLinkNotices(), previousNotices, 'Cookie links ignore a resolved false')
    record('mounted-observation', 'settings-cookies-guide', cookieGuideCalls, false)

    const cookiesFileStart = count('Files.SelectFile')
    const cookiesLegacyFileStart = legacyFilePicks.length
    const cookiesSettingStart = count('Settings.Set')
    for (const cancelledPath of ['cancelled', 'empty']) {
      await click('settings.selectPath')
      assert.equal(count('Settings.Set'), cookiesSettingStart, cancelledPath)
      assert.equal(count('Files.ValidateCookiesFile'), 0, cancelledPath)
      assert.equal(legacyCookieValidations.length, 0, cancelledPath)
    }
    await click('settings.selectPath')
    const invalidMessage = i18n.t('settings.cookiesFileInvalidSqlite')
    assert.equal(count('Files.ValidateCookiesFile'), selectedApp ? 1 : 0)
    assert.deepEqual(legacyCookieValidations, selectedApp ? [] : [[invalidCookiePath]])
    // Sonner schedules the error render independently of the picker continuation.
    await act(async () => {
      await waitForTimer(20)
      await turns(12)
    })
    assert(
      document.body.textContent.includes(invalidMessage),
      JSON.stringify(
        [...document.querySelectorAll('[data-sonner-toast]')].map((item) => item.textContent)
      )
    )
    assert.equal(count('Settings.Set'), cookiesSettingStart)
    await click('settings.selectPath')
    assert(document.body.textContent.includes(validCookiePath))
    const fileSelections = requests
      .filter(({ message }) => message.tag === 'Files.SelectFile')
      .slice(cookiesFileStart)
      .map(decodePayload)
    assert.deepEqual(
      fileSelections,
      selectedApp ? [undefined, undefined, undefined, undefined] : []
    )
    assert.deepEqual(
      legacyFilePicks.slice(cookiesLegacyFileStart),
      selectedApp ? [] : [[], [], [], []]
    )
    const validations = requests
      .filter(({ message }) => message.tag === 'Files.ValidateCookiesFile')
      .map(decodePayload)
    assert.deepEqual(
      validations,
      selectedApp ? [{ filePath: invalidCookiePath }, { filePath: validCookiePath }] : []
    )
    assert.deepEqual(
      legacyCookieValidations,
      selectedApp ? [] : [[invalidCookiePath], [validCookiePath]]
    )
    const cookieSettings = requests
      .filter(({ message }) => message.tag === 'Settings.Set')
      .slice(cookiesSettingStart)
      .map(decodePayload)
      .map((update) => S.decodeUnknownSync(S.Struct({ key: S.String, value: S.String }))(update))
    assert.deepEqual(cookieSettings, [
      { key: 'browserForCookies', value: 'none' },
      { key: 'cookiesPath', value: validCookiePath }
    ])
    record('mounted-observation', 'settings-cookie-file', invalidMessage, cookieSettings)
    cookieHealthNeedsPermission = true
    await click('settings.cookiesSetup.checkStatus')
    await click(privacyKey)
    assert.deepEqual(
      privacyCalls().map(decodePayload),
      selectedApp ? [undefined, undefined, undefined] : []
    )
    assert.deepEqual(legacyPrivacySettingsCalls, selectedApp ? [] : [[], [], []])
    assert.deepEqual(privacySettingsReplies, [])
    record(
      'mounted-observation',
      'mac-permission-controls',
      ['banner', 'wizard', 'settings'],
      i18n.t(privacyKey)
    )

    cookieHealthNeedsPermission = false
    const { settingsAtom } = await import('../src/renderer/src/store/settings.js')
    const selectedProfile = () =>
      [...document.querySelectorAll('input')].find(
        (input) => input.getAttribute('aria-label') === i18n.t('settings.browserForCookiesProfile')
      )
    const setSavedBrowser = (browserForCookies: string) =>
      flush(() =>
        store.set(settingsAtom, { ...store.get(settingsAtom), browserForCookies, cookiesPath: '' })
      )
    const profileRequests = (tag: string) =>
      requests.filter(({ message }) => message.tag === tag).map(decodePayload)
    const profileValidationTag = 'BrowserCookies.ValidateBrowserProfilePath'
    assert.equal(selectedProfile(), undefined)
    await setSavedBrowser(unknownBrowser)
    assert.equal(selectedProfile(), undefined)
    assert.deepEqual(
      profileRequests(profileValidationTag),
      [],
      'An empty profile does not validate'
    )
    assert.deepEqual(legacyProfileValidations, [])
    await setSavedBrowser(`${unknownBrowser}:${portableProfile}`)
    assert.equal(selectedProfile(), undefined)
    await setSavedBrowser(`chrome:${missingProfile}`)
    const missingInput = selectedProfile()
    assert.equal(missingInput?.value, missingProfile)
    assert(missingInput?.parentElement?.querySelector('[data-slot="tooltip-trigger"]'))
    await setSavedBrowser('chrome')
    assert.equal(
      selectedProfile()?.value,
      chromeProfile,
      'An existing browser setting auto-detects its missing profile'
    )
    assert.equal(
      selectedProfile()?.parentElement?.querySelector('[data-slot="tooltip-trigger"]'),
      null
    )
    const chooseBrowser = document.querySelector('button[role="combobox"]')
    assert(chooseBrowser instanceof browser.HTMLButtonElement)
    await flush(() => {
      chooseBrowser.focus()
      chooseBrowser.dispatchEvent(
        new browser.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      )
    })
    const firefox = [...document.querySelectorAll('[role="option"]')].find(
      (item) => item.textContent.trim() === i18n.t('settings.browserOptions.firefox')
    )
    assert(firefox instanceof browser.HTMLElement)
    await flush(() => firefox.click())
    assert.equal(
      selectedProfile()?.value,
      firefoxProfile,
      'Explicit browser choice replaces the displayed profile'
    )
    assert.deepEqual(
      profileRequests('BrowserCookies.GetBrowserProfilePath'),
      selectedApp
        ? [{ browser: unknownBrowser }, { browser: 'chrome' }, { browser: 'firefox' }]
        : []
    )
    assert.deepEqual(
      legacyBrowserProfiles,
      selectedApp ? [] : [[unknownBrowser], ['chrome'], ['firefox']]
    )
    assert.deepEqual(
      profileRequests(profileValidationTag),
      selectedApp
        ? [
            { browser: unknownBrowser, profilePath: portableProfile },
            { browser: 'chrome', profilePath: missingProfile },
            { browser: 'chrome', profilePath: chromeProfile },
            { browser: 'firefox', profilePath: firefoxProfile }
          ]
        : []
    )
    assert.deepEqual(
      legacyProfileValidations,
      selectedApp
        ? []
        : [
            [unknownBrowser, portableProfile],
            ['chrome', missingProfile],
            ['chrome', chromeProfile],
            ['firefox', firefoxProfile]
          ]
    )
    record(
      'mounted-observation',
      'settings-browser-profile',
      chromeProfile,
      selectedProfile()?.value
    )

    record(
      'selected-traffic',
      requests.map(({ message }) => message.tag)
    )
  } else if (scenario === 'app') {
    const { downloadRecordsAtom } = await import('../src/renderer/src/store/downloads.js')
    const { transcriptMapAtom } = await import('../src/renderer/src/store/transcripts.js')
    const { getDefaultStore } = await import('jotai')
    const store = getDefaultStore()
    const downloadState = () => Array.from(store.get(downloadRecordsAtom))
    const stopDownloads = store.sub(downloadRecordsAtom, () =>
      record('download-records', downloadState())
    )
    const stopTranscripts = store.sub(transcriptMapAtom, () =>
      record('transcript-map', store.get(transcriptMapAtom))
    )
    record('download-records', downloadState())
    const button = (label: string) => {
      const element = Array.from(document.querySelectorAll('button')).find(
        (candidate) =>
          candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label
      )
      assert(
        element,
        'Expected a button labeled ' +
          label +
          ': ' +
          [...document.querySelectorAll('button')].map((item) => item.textContent).join(' | ')
      )
      return element
    }
    assert(historyRequests.length >= 2, 'StrictMode starts two actual history snapshots')
    await flush(() => {
      historyRequests[1]?.resolve([historyRow('initial-history')])
      record('continuation', 'initial history released')
    })
    assert(
      document.body.textContent.includes('initial-history'),
      `Initial actual list: ${document.body.textContent.slice(-800)}`
    )
    snapshot('initial-history')
    const initialCookieReads = cookieConnectionReads
    assert(initialCookieReads > 0, 'The App mounted the real cookie connection hook')
    await flush(() => advanceBrowserIntervals(2000))
    assert.equal(cookieConnectionReads, initialCookieReads + 1, 'One live cookie poll fired')

    await flush(() => button(i18n.t('download.pasteUrlButton')).click())
    const input = document.querySelector('textarea')
    assert(input, 'Real Add URL popover rendered its input')
    assert.equal(input.value, playlistUrl)
    assert(input.id, 'Real popover produced an input ID')
    snapshot('url-popover')

    await flush(() => button(i18n.t('download.fetch')).click())
    const pendingPlaylist = playlistRequests[0]
    assert(pendingPlaylist, 'Real dialog called the old playlist channel')
    snapshot('playlist-pending')
    const failure = new Error('Fixture playlist rejection')
    failure.stack = 'Error: Fixture playlist rejection (native fixture)'
    await flush(() => {
      record('continuation', 'playlist rejected')
      pendingPlaylist.reject(failure)
    })
    assert(
      document.body.textContent.includes(failure.message),
      'Real dialog rendered playlist rejection'
    )
    snapshot('playlist-rejection')

    await flush(() => {
      emit('download:queued', activity)
      emit('transcript:updated', {
        downloadTaskId: activity.id,
        listState: 'running',
        updatedAt: 1
      })
      emit('download:updated', { id: activity.id, updates: { title: 'Updated in ordered trace' } })
      emit('transcript:updated', {
        downloadTaskId: activity.id,
        listState: 'completed',
        updatedAt: 2
      })
      emit('download:completed', activity.id)
      assert.equal(hydrationRequests.length, 1, 'Completed starts detached history hydration')
      emit('download:error', { id: activity.id, error: 'Fixture terminal failure' })
      assert.equal(
        hydrationRequests.length,
        2,
        'Error independently starts detached history hydration'
      )
    })
    assert.equal(store.get(transcriptMapAtom)[activity.id]?.listState, 'completed')
    assert(downloadState().some(([, item]) => item.title === 'Updated in ordered trace'))
    assert(document.querySelector('[data-sonner-toast]'), 'Terminal event produces a real toast')
    snapshot('combined-events')

    const deeplinks = native.listenerCount('download:deeplink')
    assert(deeplinks >= 2)
    await flush(() => setKernel(false))
    assert.equal(native.listenerCount('download:queued'), 0, 'KernelGate really hid the layout')
    assert.equal(
      native.listenerCount('download:deeplink'),
      deeplinks,
      'Raw deeplink removal leaves its wrappers'
    )
    snapshot('kernel-hidden')
    await flush(() => {
      emit('download:queued', { ...activity, id: 'lost-while-hidden' })
      record('continuation', 'history released while hidden')
      historyRequests[0]?.resolve([historyRow('settled-before-remount')])
    })
    await flush(() => {
      record('continuation', 'terminal hydration released while hidden')
      hydrationRequests[0]?.resolve({
        ...historyRow(activity.id),
        title: 'Hydrated before remount'
      })
    })
    assert(downloadState().some(([, item]) => item.id === 'settled-before-remount'))
    assert(downloadState().some(([, item]) => item.title === 'Hydrated before remount'))
    assert(!downloadState().some(([, item]) => item.id === 'lost-while-hidden'))

    await flush(() => setKernel(true))
    assert.equal(
      native.listenerCount('download:queued'),
      1,
      'KernelGate really remounted the layout'
    )
    assert(native.listenerCount('download:deeplink') > deeplinks)
    assert(historyRequests.length >= 4, 'New mount starts its own history snapshots')
    assert(document.body.textContent.includes('settled-before-remount'))
    snapshot('kernel-remounted')
    await flush(() => {
      record('continuation', 'history released after remount')
      historyRequests[2]?.resolve([historyRow('settled-after-remount')])
    })
    await flush(() => {
      record('continuation', 'terminal hydration released after remount')
      hydrationRequests[1]?.resolve({ ...historyRow(activity.id), title: 'Hydrated after remount' })
    })
    assert(document.body.textContent.includes('settled-after-remount'))
    assert(document.body.textContent.includes('Hydrated after remount'))
    assert(!downloadState().some(([, item]) => item.id === 'lost-while-hidden'))
    snapshot('late-settlement')

    const { desktopRouter } = await import('../src/renderer/src/router.js')
    await act(async () => {
      await desktopRouter.navigate({
        to: '/downloads/$downloadId/transcript',
        params: { downloadId: activity.id }
      })
    })
    await flush()
    assert(native.listenerCount('transcript:partial') > 0, 'Actual lazy transcript route mounted')
    await flush(() => {
      emit('download:updated', { id: activity.id, updates: { title: 'Transcript route download' } })
      emit('transcript:partial', {
        downloadTaskId: activity.id,
        segments: [
          {
            startMs: 0,
            endMs: 1000,
            speakerKey: null,
            text: 'Partial caption'
          }
        ]
      })
    })
    assert(
      document.body.textContent.includes('Partial caption'),
      'Partial transcript renders real streamed text'
    )
    snapshot('transcript-partial')
    await flush(() => {
      emit('download:progress', { id: activity.id, progress: { percent: 0.8 } })
      emit('transcript:updated', {
        ...transcriptFixture,
        listState: 'completed',
        sourceKind: 'asr',
        transcriptId: 'fixture-transcript',
        updatedAt: 4,
        record: {
          id: 'fixture-transcript',
          resultKind: 'transcript',
          language: 'en',
          sourceKind: 'asr',
          segmentsLoaded: true,
          segments: [transcriptSegment],
          updatedAt: 4
        }
      })
    })
    assert(
      document.body.textContent.includes(transcriptSegment.text),
      'Full transcript renders replacement text'
    )
    await flush(() => button(i18n.t('transcript.export.action')).click())
    assert.equal(
      native.listenerCount('transcript:export-progress'),
      1,
      document.body.textContent.slice(-300)
    )
    await flush(() => {
      emit('download:updated', {
        id: activity.id,
        updates: { title: 'Download updated during export' }
      })
      emit('transcript:export-progress', { percent: 0.5 })
    })
    snapshot('transcript-export')
    stopDownloads()
    stopTranscripts()
  } else if (captureSelected) {
    await flush(() => undefined)
    const sends = trace.filter((item) => Array.isArray(item) && item[0] === 'send')
    assert.deepEqual(sends, [], 'The selected capture page sends nothing on the legacy channel')
    assert.equal(count('ShareCapture.Watch'), 1, 'StrictMode replay shares one card watch')
    assert.equal(
      count('ShareCapture.WatchMermaid'),
      1,
      'StrictMode replay shares one Mermaid watch'
    )
    const card = getStream('ShareCapture.Watch')
    const mermaid = getStream('ShareCapture.WatchMermaid')
    const procedure = DesktopRpcs.requests.get('ShareCapture.Ready')
    assert(procedure)
    const startup = requests.filter(({ message }) => message.tag === 'ShareCapture.Ready')
    assert.equal(startup.length, 2, 'Both replayed setups keep their Ready-0')
    for (const request of startup) {
      assert.equal(request.client, card.request.client, 'Ready uses the primary capture client')
      assert.deepEqual(
        S.decodeUnknownSync(RpcSerialization.json.codecFor(procedure.payloadSchema))(
          request.message.payload
        ),
        { message: { requestId: 0, width: 0, height: 0 }, tokens: [card.token, mermaid.token] },
        'Ready-0 carries exactly the Registered card and Mermaid tokens'
      )
    }
    for (const channel of [
      'share-capture:render',
      'share-capture:mermaid',
      'share-capture:ready'
    ]) {
      assert.equal(native.listenerCount(channel), 0, `No raw ${channel} listener`)
    }
    record('capture-selection', startup.map(decodePayload))
  } else {
    const sends = trace.filter((item) => Array.isArray(item) && item[0] === 'send')
    assert.deepEqual(
      sends,
      Array.from({ length: 2 }, () => [
        'send',
        observe('share-capture:ready'),
        observe([{ requestId: 0, width: 0, height: 0 }])
      ]),
      'Two real capture-page Ready-0 sends'
    )
    assert.equal(native.listenerCount('share-capture:render'), 2)
  }
  await flush(() => root.unmount())
  assert.equal(target.innerHTML, '', 'The real renderer tree unmounted')
  assert.equal(intervals.length, 0, 'Unmount releases browser intervals')
  if (scenario === 'capture') {
    assert.equal(
      native.listenerCount('share-capture:render'),
      2,
      'Raw card callbacks remain after cleanup'
    )
    assert.equal(native.listenerCount('share-capture:mermaid'), 0, 'Mermaid wrapper is released')
  }
  if (captureSelected) {
    const card = getStream('ShareCapture.Watch')
    const mermaid = getStream('ShareCapture.WatchMermaid')
    // The leaked raw card callback keeps both registrations alive until the document departs.
    assert(!retiredStreams.has(card), 'Raw card callbacks keep the card watch after cleanup')
    assert(!retiredStreams.has(mermaid), 'The paired Mermaid watch stays with the card watch')
    assert.equal(native.listenerCount('share-capture:render'), 0)
  }
  await owner.close()
  assert.equal(native.listenerCount(channels.message), 0, 'Document released the preload wire')
  snapshot('unmounted')
  const retained = owner.retentionStats()
  assert.equal(retained.leases, 0, 'All document leases released')
  assert.equal(retained.documents, 0, 'Document budget released')
  record('retention', retained)
} else if (scenario?.startsWith('capture-')) {
  await runCaptureBinding(scenario)
} else if (scenario === 'visible-suppliers') {
  await runVisibleSuppliers()
} else if (scenario?.startsWith('visible-')) {
  await runVisibleBinding(scenario)
} else {
  throw new Error(`Unknown scenario ${scenario}`)
}

const spanIdentity = (span: Tracer.AnySpan) => ({
  tag: span._tag,
  spanId: span.spanId,
  traceId: span.traceId,
  sampled: span.sampled
})
for (const span of spans) {
  record(
    'span',
    span.name,
    spanIdentity(span),
    span.kind,
    span.parent._tag === 'Some' ? spanIdentity(span.parent.value) : undefined,
    Array.from(span.attributes),
    span.links.map(({ span, attributes }) => [spanIdentity(span), attributes]),
    span.status._tag === 'Started'
      ? span.status
      : {
          ...span.status,
          exit: Exit.isSuccess(span.status.exit) ? 'Success' : span.status.exit
        }
  )
}
writeFileSync(outputPath, S.encodeSync(ScenarioOutput)(trace))
await browser.happyDOM.close()
for (const channel of channelsForTurns) {
  channel.port1.close()
  channel.port2.close()
}
