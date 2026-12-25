import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { resolveDownloadTaskKind } from '@vidbee/downloader-core'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { transform } from 'esbuild'
import { toSharedSettings } from '../src/main/download-engine/args-builder.ts'
import {
  applyDownloadSequentialFilename,
  buildDownloadTaskInput,
  reserveDownloadIndex
} from '../src/main/lib/DownloadsControl.driver.ts'

const compile = async (source, exposeAdapter = false) =>
  (
    await transform(
      `${source}\n${exposeAdapter ? "const applySequentialFilename = (options) => require('./DownloadsControl.driver').applyDownloadSequentialFilename(options, sequentialFilenameHost);" : ''}\nexport { buildTaskInput, applySequentialFilename };`,
      {
        loader: 'ts',
        format: 'cjs'
      }
    )
  ).code
const base = await compile(
  execFileSync('git', ['show', 'f28d553c:apps/desktop/src/main/lib/download-facade.ts'], {
    encoding: 'utf8'
  })
)
const current = await compile(
  readFileSync(new URL('../src/main/lib/download-facade.ts', import.meta.url), 'utf8')
)
const original = new Error('original preparation failure')
const load = (code, imports) => {
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, (id) => {
    if (Object.hasOwn(imports, id)) {
      return imports[id]
    }
    return new Proxy(
      {},
      {
        get: (_target, key) => () => {
          throw new Error(`unexpected preparation provider ${id}.${String(key)}`)
        }
      }
    )
  })
  return module.exports
}
const fixture = (shape, scenario) => {
  const trace = []
  const options = { url: 'https://www.youtube.com/watch?v=sample', type: 'video', ...shape }
  const settings = {
    downloadPath: '/root',
    sequentialFilenames: true,
    browserForCookies: 'chrome',
    subtitleLanguages: ['en'],
    proxy: 'http://proxy',
    language: 'en',
    embedMetadata: true
  }
  const readSettings = () => {
    trace.push(['settings'])
    if (scenario === 'settings-throw') {
      throw original
    }
    if (scenario === 'disabled') {
      settings.sequentialFilenames = false
    }
    if (scenario === 'no-root') {
      settings.downloadPath = ''
    }
    return settings
  }
  const runtimeSettings = (input) => {
    trace.push(['runtime', input === settings])
    if (scenario === 'runtime-throw') {
      throw original
    }
    return toSharedSettings(input)
  }
  const parseSocialOptions = (value) => {
    trace.push(['parse', value, value === options.socialMedia])
    if (scenario === 'parse-throw') {
      throw original
    }
    return { media: 'all', ...value }
  }
  const listNames = (directory) => {
    trace.push(['list', directory])
    if (scenario === 'list-throw') {
      throw original
    }
    if (scenario === 'overflow') {
      return [`${'9'.repeat(400)}.mp4`, '4.mp4']
    }
    if (scenario === 'empty') {
      return []
    }
    if (scenario === 'partial-iteration-throw') {
      return {
        *[Symbol.iterator]() {
          yield '22.mp4'
          throw original
        }
      }
    }
    if (scenario === 'growing') {
      return [`${trace.filter((row) => row[0] === 'list').length * 20}.mp4`]
    }
    return ['3.mp4', '0009.webm', '12.txt', 'no-number.mp4', '-20.mp4', '15x.mp4', '1.abc']
  }
  for (const key of [
    'url',
    'type',
    'socialMedia',
    'singleVideo',
    'customDownloadPath',
    'title',
    'origin',
    'batchId'
  ]) {
    const value = options[key]
    Object.defineProperty(options, key, {
      enumerable: true,
      get: () => {
        trace.push(['option', key])
        if (scenario === `get-${key}-throw`) {
          throw original
        }
        return value
      }
    })
  }
  const reserved = new Map()
  const taskHost = {
    readSettings,
    runtimeSettings,
    parseSocialOptions,
    resolveKind: resolveDownloadTaskKind,
    resolveSource: resolveSocialSource
  }
  const sequentialHost = {
    readSettings,
    listNames,
    reserved: (directory) => reserved.get(directory),
    commit: (directory, next) => {
      reserved.set(directory, next + 1)
    }
  }
  const imports = {
    'node:events': { EventEmitter },
    'node:fs': { readdirSync: listNames },
    '@vidbee/downloader-core': { resolveDownloadTaskKind },
    '@vidbee/downloader-core/social-media': { resolveSocialSource },
    '@vidbee/downloader-core-legacy/social-media': {
      SocialMediaOptionsSchema: { parse: parseSocialOptions }
    },
    '../settings.compatibility': { settingsManager: { getAll: readSettings } },
    './command-utils': { toSharedSettings: runtimeSettings },
    './legacy/DispatchFolders.driver': { shareSequentialNumbers: () => undefined },
    './DownloadsControl.driver': {
      applyDownloadSequentialFilename,
      buildDownloadTaskInput,
      reserveDownloadIndex
    },
    '../utils/logger': { scopedLoggers: { download: {} } }
  }
  return { trace, options, settings, taskHost, sequentialHost, imports }
}
const run = (mode, operation, shape, scenario) => {
  const f = fixture(shape, scenario)
  const owner =
    mode === 'native'
      ? {
          buildTaskInput: (id, options) => buildDownloadTaskInput(id, options, f.taskHost),
          applySequentialFilename: (options) =>
            applyDownloadSequentialFilename(options, f.sequentialHost)
        }
      : load(mode === 'base' ? base : current, f.imports)
  try {
    if (operation === 'input') {
      const input = owner.buildTaskInput('client', f.options)
      const identity = {
        tags: input.options.tags === f.options.tags,
        audio: input.options.audioFormatIds === f.options.audioFormatIds,
        selected: input.options.selectedFormat === f.options.selectedFormat
      }
      return { input, identity, trace: f.trace }
    }
    const results = []
    for (let iteration = 0; iteration < 3; iteration += 1) {
      const value = owner.applySequentialFilename(f.options)
      results.push({
        value: value === f.options ? { retainedInput: true } : value,
        same: value === f.options
      })
    }
    return { results, trace: f.trace }
  } catch (error) {
    if (error !== original) {
      throw error
    }
    return { error: { message: error.message, original: error === original }, trace: f.trace }
  }
}
const shapes = [
  {},
  { url: 'https://x.com/person/status/123', socialMedia: { media: 'images' } },
  { url: 'https://www.tiktok.com/@person/video/123', socialMedia: { media: 'videos' } },
  { url: 'https://www.instagram.com/p/ABC/', singleVideo: true },
  { type: 'audio', format: 'best', audioFormat: 'mp3', audioFormatIds: ['1', '2'] },
  { type: 'subtitles', customDownloadPath: null, customFilenameTemplate: null },
  { customDownloadPath: '  /custom  ', customFilenameTemplate: '  ' },
  { customDownloadPath: '', customFilenameTemplate: 'explicit.%(ext)s' },
  {
    origin: 'subscription',
    subscriptionId: 'sub',
    batchId: 'batch',
    batchTitle: 'Batch',
    batchOrder: 3,
    title: 'Title',
    thumbnail: 'thumb',
    description: 'desc',
    uploader: 'uploader',
    channel: 'channel',
    viewCount: 123,
    duration: 45,
    selectedFormat: { format_id: '137' },
    tags: ['one'],
    startTime: '00:01',
    endTime: '00:03',
    containerFormat: 'mkv'
  }
]
const scenarios = [
  'success',
  'settings-throw',
  'runtime-throw',
  'parse-throw',
  'list-throw',
  'empty',
  'overflow',
  'disabled',
  'no-root',
  'partial-iteration-throw',
  'growing',
  'get-url-throw',
  'get-type-throw',
  'get-socialMedia-throw',
  'get-singleVideo-throw',
  'get-customDownloadPath-throw',
  'get-title-throw',
  'get-origin-throw',
  'get-batchId-throw'
]
for (const mode of ['native', 'facade']) {
  for (const operation of ['input', 'sequential']) {
    for (const [index, shape] of shapes.entries()) {
      for (const scenario of scenarios) {
        test(`preparation ${mode} ${operation} ${scenario} shape ${index} equals live f28d553c`, () => {
          assert.deepEqual(
            run(mode, operation, shape, scenario),
            run('base', operation, shape, scenario)
          )
        })
      }
    }
  }
}
