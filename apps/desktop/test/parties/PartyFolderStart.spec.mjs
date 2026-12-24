import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { afterEach, beforeEach, vi } from 'vitest'
import { downloadEngine, generalFolder } from '../../src/main/lib/download-facade.js'

const mocks = vi.hoisted(() => ({
  root: '',
  tasks: [],
  entries: [],
  start: Promise.resolve()
}))
const queue = vi.hoisted(() => ({
  on: vi.fn(),
  get: vi.fn((id) => mocks.tasks.find((task) => task.id === id)),
  findDuplicateDownload: vi.fn(({ url }) => mocks.tasks.find((task) => task.input.url === url)),
  add: vi.fn(async (request) => {
    mocks.tasks.push(request)
    return { id: request.id ?? 'entry' }
  })
}))
vi.mock('../../src/main/settings.compatibility', () => ({
  settingsManager: { getAll: () => ({ downloadPath: join(mocks.root, 'general') }) }
}))
vi.mock('../../src/main/utils/logger', () => ({
  scopedLoggers: { download: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }
}))
vi.mock('../../src/main/lib/task-queue-host', () => ({
  getDesktopTaskQueue: () => queue,
  startDesktopTaskQueue: () => mocks.start
}))
vi.mock('../../src/main/lib/command-utils', () => ({ toSharedSettings: (value) => value }))
vi.mock('../../src/main/lib/download-metadata', () => ({
  hydrateDownloadMetadata: async (options) => ({ ...options, uploader: 'Northline' })
}))
vi.mock('../../src/main/lib/yt-dlp-info', () => ({
  fetchPlaylistInfo: async () => ({
    id: 'list',
    title: 'Sessions',
    entries: mocks.entries,
    entryCount: mocks.entries.length
  })
}))
vi.mock('../../src/main/lib/gallery-dl-manager', () => ({ galleryDlManager: {} }))
vi.mock('../../src/main/lib/social-profile-manager', () => ({ getSocialProfileManager: vi.fn() }))
vi.mock('../../src/main/lib/social-session-manager', () => ({ socialSessionManager: {} }))

const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const request = { url, type: 'video', format: 'best' }
beforeEach(() => {
  mocks.root = mkdtempSync(join(tmpdir(), 'party-start-'))
  mocks.tasks = []
  mocks.start = Promise.resolve()
  queue.add.mockClear()
})
afterEach(() => rmSync(mocks.root, { recursive: true, force: true }))

const started = async (id, options) => {
  expect(downloadEngine.startDownload(id, options)).toBe(true)
  await vi.waitFor(() => expect(queue.add).toHaveBeenCalled())
  return queue.add.mock.lastCall[0].input
}

it('puts a party folder in the place of the general folder and keeps the usual subfolders', async () => {
  const general = join(mocks.root, 'general')
  const band = join(mocks.root, 'band')
  const usual = (await started('usual', request)).options.customDownloadPath
  expect(usual.startsWith(`${general}/`)).toBe(true)
  mocks.tasks = []
  queue.add.mockClear()
  const { options } = await started('party', { ...request, [generalFolder]: band })
  expect(options.customDownloadPath).toBe(band + usual.slice(general.length))
  expect(options.settings.downloadPath).toBe(band)
})

it('ignores a folder that a caller names in plain data', async () => {
  const { options } = await started('plain', { ...request, generalFolder: '/fixture/elsewhere' })
  expect(options.customDownloadPath.startsWith(join(mocks.root, 'general'))).toBe(true)
})

it('names the saved or starting download that holds a link', async () => {
  expect(downloadEngine.findExistingDownload(request)).toBeUndefined()
  const gate = Promise.withResolvers()
  mocks.start = gate.promise
  expect(downloadEngine.startDownload('first', request)).toBe(true)
  expect(downloadEngine.startDownload('second', request)).toBe(false)
  expect(downloadEngine.findExistingDownload(request)).toBe('first')
  gate.resolve()
  await vi.waitFor(() => expect(mocks.tasks).toHaveLength(1))
  expect(downloadEngine.findExistingDownload(request)).toBe('first')
})

it('keeps the address of a channel on its entries, so that an account decides their folder', async () => {
  mocks.entries = [{ id: 'one', url, title: 'One', index: 1 }]
  const start = async (address) => {
    await downloadEngine.startPlaylistDownload({ url: address, type: 'video' })
    return queue.add.mock.lastCall[0].input.options
  }
  expect((await start('https://www.youtube.com/@northline/videos')).playlistUrl).toBe(
    'https://www.youtube.com/@northline'
  )
  expect(await start('https://www.youtube.com/playlist?list=PL123')).not.toHaveProperty(
    'playlistUrl'
  )
})
