import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'
import {
  accountKey,
  partyKey,
  saveRoutes,
  withPartyFolder
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { makeVideoLibraryActivation } from '../../src/main/lib/legacy/VideoLibraryActivation.entry.js'
import { saveVideoPromptResult } from '../../src/main/lib/video-library-host.js'

const mocks = vi.hoisted(() => ({ root: '', general: '', file: '', warn: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => mocks.root } }))
vi.mock('../../src/main/settings.compatibility', () => ({
  settingsManager: { get: () => mocks.general }
}))
vi.mock('../../src/main/utils/logger', () => ({
  scopedLoggers: { ai: { info: vi.fn(), warn: mocks.warn } }
}))
vi.mock('../../src/main/lib/markdown-export', () => ({
  markdownWithEmbeddedImages: async (text) => text
}))
vi.mock('../../src/main/lib/database', () => ({
  getDatabaseConnection: () => ({
    sqlite: { prepare: () => ({ get: () => undefined, run: () => ({ changes: 0 }) }) }
  })
}))
vi.mock('../../src/main/lib/queue-ref', () => ({
  peekDesktopTaskQueueRef: () => ({
    get: (id) => ({
      id,
      kind: 'video',
      status: 'completed',
      input: { url: 'https://example.com/watch', title: 'Rehearsal' },
      output: { filePath: mocks.file }
    }),
    relocateFileReferences: async (from, to) => {
      if (mocks.file === from) {
        mocks.file = to
      }
    }
  })
}))

const at = (...parts) => join(mocks.root, ...parts)
const save = (routes) => Effect.runPromise(saveRoutes(mocks.root, () => routes))
/** Put a finished video with its captions somewhere. */
const video = (...parts) => {
  mocks.file = at(...parts)
  mkdirSync(dirname(mocks.file), { recursive: true })
  writeFileSync(mocks.file, 'video')
  writeFileSync(mocks.file.replace('.mp4', '.en.vtt'), 'captions')
}
const answer = {
  downloadId: 'video',
  promptId: 'summary',
  status: 'completed',
  text: 'Answer',
  updatedAt: 1
}
beforeEach(() => {
  mocks.root = mkdtempSync(join(tmpdir(), 'party-videos-'))
  mocks.general = at('general')
  mkdirSync(mocks.general)
  mocks.warn.mockClear()
})
afterEach(() => rmSync(mocks.root, { recursive: true, force: true }))

const libraries = [
  { name: 'active library', open: () => makeVideoLibraryActivation().prompt },
  { name: 'fallback', open: () => saveVideoPromptResult }
]
describe.each(libraries)('saved results of the $name', ({ open }) => {
  const saved = async (...folder) => {
    await open()(answer)
    expect(mocks.file).toBe(at(...folder, '0', '0.mp4'))
    expect(existsSync(at(...folder, '0.mp4'))).toBe(false)
    const names = readdirSync(at(...folder, '0'))
    expect(names).toEqual(expect.arrayContaining(['0.mp4', '0.en.vtt']))
    expect(names.filter((name) => name.endsWith('.md'))).toHaveLength(1)
    expect(mocks.warn).not.toHaveBeenCalled()
  }
  const untouched = async (...file) => {
    await open()(answer)
    expect(mocks.file).toBe(at(...file))
    expect(readdirSync(dirname(mocks.file)).sort()).toEqual(['0.en.vtt', '0.mp4'])
  }

  it('lie with the video in the party folder, as in the general one', async () => {
    await save({ [partyKey('band')]: at('band') })
    video('general', 'Generic', '0.mp4')
    await saved('general', 'Generic')
    video('band', 'Generic', '0.mp4')
    await saved('band', 'Generic')
  })

  it('lie with the video in a folder that the party had before', async () => {
    await save(withPartyFolder({ [partyKey('band')]: at('band') }, 'band', null))
    video('band', 'Generic', '0.mp4')
    await saved('band', 'Generic')
  })

  it('lie with the video in a party folder that is a link', async () => {
    mkdirSync(at('drive'))
    symlinkSync(at('drive'), at('band'))
    await save({ [partyKey('band')]: at('band') })
    video('drive', 'Generic', '0.mp4')
    await saved('drive', 'Generic')
  })

  it('need neither the general folder nor the folders of other parties', async () => {
    await save({ [partyKey('atlas')]: at('unplugged'), [partyKey('band')]: at('band') })
    rmSync(mocks.general, { recursive: true })
    video('band', 'Generic', '0.mp4')
    await saved('band', 'Generic')
    mocks.general = ''
    video('band', 'Clips', '0.mp4')
    await saved('band', 'Clips')
  })

  it('leave a video alone that lies outside the general and the party folders', async () => {
    await save({
      [partyKey('band')]: at('band'),
      [accountKey('instagram', 'northline')]: at('own')
    })
    video('own', '0.mp4')
    await untouched('own', '0.mp4')
    video('band-old', '0.mp4')
    await untouched('band-old', '0.mp4')
    expect(mocks.warn).not.toHaveBeenCalled()
  })

  it('still reach the general folder when the saved party folders are damaged', async () => {
    writeFileSync(at('party-destinations.json'), '{')
    video('general', 'Generic', '0.mp4')
    await saved('general', 'Generic')
    video('band', 'Generic', '0.mp4')
    await untouched('band', 'Generic', '0.mp4')
    expect(mocks.warn).toHaveBeenCalledOnce()
  })
})
