import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { afterEach, beforeEach, describe, vi } from 'vitest'
import { downloadEngine, generalFolder } from '../../src/main/lib/download-facade.js'
import { noteDispatch, startedFor } from '../../src/main/lib/legacy/DispatchFolders.driver.js'
import {
  memberKey,
  partyKey,
  routeTask
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'

const mocks = vi.hoisted(() => ({
  root: '',
  tasks: [],
  entries: [],
  settings: {},
  routes: {},
  log: '',
  start: Promise.resolve()
}))
const queue = vi.hoisted(() => ({
  on: vi.fn(),
  getTaskLog: async () => mocks.log,
  get: vi.fn((id) => mocks.tasks.find((task) => task.id === id)),
  findDuplicateDownload: vi.fn(({ url }) => mocks.tasks.find((task) => task.input.url === url)),
  add: vi.fn(async (request) => {
    mocks.tasks.push(request)
    return { id: request.id ?? 'entry' }
  })
}))
vi.mock('../../src/main/settings.compatibility', () => ({
  settingsManager: {
    getAll: () => ({ downloadPath: join(mocks.root, 'general'), ...mocks.settings })
  }
}))
vi.mock('../../src/main/utils/logger', () => ({
  scopedLoggers: { download: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }
}))
vi.mock('../../src/main/lib/task-queue-host', () => ({
  getDesktopTaskQueue: () => queue,
  dispatchInput: ({ id, input }) => dispatch({ taskId: id, input }).input,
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

const dispatch = (context) =>
  routeTask(mocks.routes, context, { general: () => join(mocks.root, 'general') })
const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const request = { url, type: 'video', format: 'best' }
beforeEach(() => {
  mocks.root = mkdtempSync(join(tmpdir(), 'party-start-'))
  mocks.tasks = []
  mocks.settings = {}
  mocks.routes = {}
  mocks.log = ''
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

it('saves the party of a pasted link on its task, but not one that a caller names', async () => {
  const { options } = await started('pasted', { ...request, [startedFor]: 'band' })
  expect(options.partyId).toBe('band')
  mocks.tasks = []
  queue.add.mockClear()
  expect((await started('plain', { ...request, partyId: 'band' })).options).not.toHaveProperty(
    'partyId'
  )
  mocks.entries = [{ id: 'one', url, title: 'One', index: 1 }]
  const list = { url: 'https://www.youtube.com/playlist?list=PL123', type: 'video' }
  await downloadEngine.startPlaylistDownload({ ...list, [startedFor]: 'band' })
  expect(queue.add.mock.lastCall[0].input.options.partyId).toBe('band')
  await downloadEngine.startPlaylistDownload({ ...list, partyId: 'band' })
  expect(queue.add.mock.lastCall[0].input.options).not.toHaveProperty('partyId')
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

describe('with numbered file names', () => {
  const byAuthor = (post) => ({
    ...request,
    url: `https://x.com/northline/status/${post}`,
    singleVideo: true
  })
  const run = (id, input) => {
    const context = { taskId: id, input }
    return noteDispatch(context, dispatch(context)).input.options
  }
  const start = async (id, options) => {
    queue.add.mockClear()
    return await started(id, options)
  }
  const party = (folder) => {
    mocks.routes = {
      [memberKey('x', 'northline')]: 'band',
      ...(folder ? { [partyKey('band')]: folder } : {})
    }
  }
  beforeEach(() => {
    mocks.settings = { sequentialFilenames: true }
  })

  it('never gives a pasted link and a routed download of one party the same name', async () => {
    const band = join(mocks.root, 'band')
    party(band)
    const pasted = await start('pasted', { ...byAuthor('1'), [generalFolder]: band })
    const routed = await start('routed', byAuthor('2'))
    const names = [run('pasted', pasted), run('routed', routed)].map(
      ({ customDownloadPath, customFilenameTemplate }) => [
        customDownloadPath,
        customFilenameTemplate
      ]
    )
    expect(names[0][0]).toBe(names[1][0])
    expect(names.map(([, name]) => name)).toEqual(['0.%(ext)s', '1.%(ext)s'])
    // The general folder does not lose a number to them.
    const usual = await start('usual', { ...byAuthor('3'), url: 'https://x.com/other/status/3' })
    expect(run('usual', usual).customFilenameTemplate).toBe('0.%(ext)s')
  })

  it('continues after the files that a party folder already holds', async () => {
    const band = join(mocks.root, 'band')
    party(band)
    const folder = dispatch({ taskId: 'x', input: await start('first', byAuthor('4')) }).input
      .options.customDownloadPath
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '7.mp4'), 'saved')
    const next = run('second', await start('second', byAuthor('5')))
    expect(next).toMatchObject({
      customDownloadPath: folder,
      customFilenameTemplate: '8.%(ext)s'
    })
  })

  it('numbers a queued download again when the party gets a folder, once for all its attempts', async () => {
    const queued = await start('queued', byAuthor('6'))
    expect(queued.options.customFilenameTemplate).toBe('0.%(ext)s')
    const band = join(mocks.root, 'band')
    party(band)
    const folder = dispatch({ taskId: 'x', input: queued }).input.options.customDownloadPath
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '0.mp4'), 'saved')
    expect(run('queued', queued).customFilenameTemplate).toBe('1.%(ext)s')
    expect(run('queued', queued).customFilenameTemplate).toBe('1.%(ext)s')
  })

  it('leaves a name that a person gave', async () => {
    party(join(mocks.root, 'band'))
    const named = await start('named', { ...byAuthor('7'), customFilenameTemplate: 'Encore' })
    expect(run('named', named).customFilenameTemplate).toBe('Encore')
  })
})

it('removes the partial files of a cancelled download from the folder that it ran in', async () => {
  const [before, after] = ['before', 'after'].map((name) => join(mocks.root, name))
  mocks.routes = { [memberKey('x', 'northline')]: 'band', [partyKey('band')]: before }
  const input = await started('moved', {
    ...request,
    url: 'https://x.com/northline/status/8',
    singleVideo: true
  })
  const context = { taskId: 'moved', input }
  const folder = noteDispatch(context, dispatch(context)).input.options.customDownloadPath
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'Evening session.mp4')
  writeFileSync(`${file}.part`, 'half')
  mocks.log = `[download] Destination: ${file}`
  mocks.routes = { ...mocks.routes, [partyKey('band')]: after }
  await downloadEngine.removeCancelledPartialFiles({ id: 'moved', kind: 'video', input })
  expect(existsSync(`${file}.part`)).toBe(false)
})
