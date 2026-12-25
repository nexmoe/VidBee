import { it } from '@effect/vitest'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import {
  downloadBrowserProfileWhenMapped,
  downloadInstagramWhenMapped,
  downloadSocialWhenMapped,
  mapIds
} from '../src/renderer/src/lib/map-auto-download.js'
import {
  clearStartFailures,
  homeAttentionAtom,
  startFailureGroupsAtom
} from '../src/renderer/src/store/download-notices.js'

const main = vi.hoisted(() => ({
  downloadItems: vi.fn(),
  jobs: vi.fn(),
  social: vi.fn(),
  startInstagram: vi.fn()
}))
vi.mock('../src/renderer/src/i18n.js', () => ({ default: { t: (key) => key } }))
vi.mock('../src/renderer/src/lib/map-queue-client.js', () => ({
  knownMapAutoDownload: () => true,
  readMapAutoDownload: async () => true
}))
vi.mock('../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: {
    download: {
      downloadSocialProfileItems: main.downloadItems,
      getActiveDownloads: async () => [],
      getSocialProfile: main.social,
      listMappingJobs: main.jobs,
      startInstagramProfileDownload: main.startInstagram
    },
    history: { getHistory: async () => [] }
  }
}))

const store = getDefaultStore()
const notices = () => store.get(startFailureGroupsAtom)
const settle = () => vi.advanceTimersByTimeAsync(5000)

const mappedSocial = (state) => ({
  categories: { media: { state, items: [{ id: 'a', url: 'https://example.test/a' }] } }
})

const instagram = (category, change = {}) =>
  downloadInstagramWhenMapped(
    Promise.resolve({
      inspectionId: 'fixture',
      profile: { username: 'Rei' },
      categories: [
        {
          category,
          state: 'ready',
          mappedAt: Date.now(),
          items: [{ id: 'p', downloaded: false }],
          ...change
        }
      ]
    }),
    category
  )

/** `states` is what the job list says at each look; a job that is gone has no state. */
const social = (...states) => {
  for (const state of states) {
    main.jobs.mockResolvedValueOnce([
      { category: 'media', mapper: 'social', owner: 'rei', platform: 'vsco', state }
    ])
  }
  downloadSocialWhenMapped('https://vsco.co/rei', 'media', { owner: 'Rei', platform: 'vsco' })
}

beforeEach(() => {
  vi.useFakeTimers()
  main.jobs.mockReset().mockResolvedValue([])
  main.downloadItems.mockReset().mockResolvedValue(undefined)
  main.social.mockReset().mockResolvedValue(mappedSocial('complete'))
  main.startInstagram.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  clearStartFailures(notices().flatMap((notice) => notice.ids))
  vi.useRealTimers()
})

it('names the profile whose downloads did not start, and drops the notice once they do', async () => {
  main.downloadItems.mockRejectedValueOnce(new Error('The folder is gone'))
  social('running')
  await settle()
  expect(notices()).toEqual([
    { ids: ['social:vsco:rei:media'], message: 'The folder is gone', owner: '@Rei' }
  ])
  expect(store.get(homeAttentionAtom)).toBe(true)

  social('running')
  await settle()
  expect(main.downloadItems).toHaveBeenCalledTimes(2)
  expect(notices()).toEqual([])
  expect(store.get(homeAttentionAtom)).toBe(false)
})

it('keeps the notice when the next map is cancelled before it ran', async () => {
  main.downloadItems.mockRejectedValueOnce(new Error('The folder is gone'))
  social('running')
  await settle()
  social('queued')
  await settle()
  expect(main.downloadItems).toHaveBeenCalledTimes(1)
  expect(notices()).toHaveLength(1)
})

it('keeps the notice when the next map stops before its end', async () => {
  main.downloadItems.mockRejectedValueOnce(new Error('The folder is gone'))
  social('running')
  await settle()
  main.social.mockResolvedValue(mappedSocial('partial'))
  social('running')
  await settle()
  expect(main.downloadItems).toHaveBeenCalledTimes(1)
  expect(notices()).toHaveLength(1)

  // The names of the maps are shared with the dialogs, which clear the notice after a download by hand.
  clearStartFailures([mapIds.social('vsco', 'Rei', 'media')])
  expect(notices()).toEqual([])
})

it('drops the notice once a finished map finds nothing left to download', async () => {
  main.startInstagram.mockRejectedValueOnce(new Error('The folder is gone'))
  instagram('posts')
  await settle()
  expect(notices()).toHaveLength(1)

  // A cancelled request answers with an earlier map, and a failed one says nothing about downloads.
  instagram('posts', { mappedAt: 1 })
  instagram('posts', { state: 'partial' })
  await settle()
  expect(notices()).toHaveLength(1)

  instagram('posts', { items: [{ id: 'p', downloaded: true }] })
  await settle()
  expect(main.startInstagram).toHaveBeenCalledTimes(1)
  expect(notices()).toEqual([])
})

it('shows one notice for the parts of a profile that fail for the same reason', async () => {
  main.startInstagram.mockRejectedValue(new Error('The folder is gone'))
  instagram('posts')
  instagram('reels')
  await settle()
  expect(notices()).toEqual([
    {
      ids: ['instagram:@rei:posts', 'instagram:@rei:reels'],
      message: 'The folder is gone',
      owner: '@Rei'
    }
  ])

  // Only the part that started is done; the other one still needs a look.
  main.startInstagram.mockResolvedValue(undefined)
  instagram('posts')
  await settle()
  expect(notices().map((notice) => notice.ids)).toEqual([['instagram:@rei:reels']])
})

it('names the creator of a browser profile, or shows the link when a chat has no name', async () => {
  const map = (url, profile) =>
    downloadBrowserProfileWhenMapped(
      url,
      undefined,
      async () => ({
        items: [{ id: 'new', state: 'available', downloaded: false }],
        state: 'complete',
        ...profile
      }),
      async () => {
        throw new Error('The folder is gone')
      }
    )
  map('https://onlyfans.com/rei', { username: 'rei' })
  map('https://onlyfans.com/my/chats/chat/7', { chatId: '7', username: 'chat-7' })
  map('https://onlyfans.com/my/chats/chat/8', {
    chatId: '8',
    creatorUsername: 'north',
    username: 'chat-8'
  })
  await settle()
  expect(notices().map((notice) => notice.owner)).toEqual([
    '@rei',
    'https://onlyfans.com/my/chats/chat/7',
    '@north'
  ])
})
