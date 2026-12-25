import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { deferred, lib, loader, mutation, outcome, turns } from './continuation-harness.mjs'
import { recordConsumerError, rememberOriginalError } from './fix1-errors.mjs'
import { facade } from './observe.mjs'

const quiet = { info() {}, error() {}, warn() {}, debug() {} }
export const dCases = {
  'D/complete-projection-field-presence-census'(mutant) {
    const load = loader(
        { './social-media-file': { resolveLegacySocialMediaFile: () => '/fixture/resolved.mp4' } },
        mutant
      ),
      api = load(`${lib}projection.ts`),
      base = load('packages/task-queue-legacy/test/fixtures.ts').task('task')
    const fields = [
      'title',
      'thumbnail',
      'description',
      'channel',
      'uploader',
      'viewCount',
      'duration',
      'tags',
      'selectedFormat',
      'resolvedFormatId',
      'subtitleStatus',
      'subtitleLanguages',
      'cookieSources',
      'playlistTitle',
      'playlistSize',
      'mediaKind',
      'batchId',
      'batchKind',
      'batchTitle',
      'batchCategory',
      'batchOrder',
      'batchSourceCount',
      'batchAssetCount',
      'outputDirectory',
      'fileCount',
      'downloadedCount',
      'skippedCount',
      'failedCount',
      'totalSize',
      'sourceMediaKind',
      'collectionSummary',
      'ytDlpCommand',
      'origin',
      'agentConversation',
      'startedAt',
      'completedAt'
    ]
    const rows = []
    for (const field of fields) {
      for (const value of [undefined, null, false, 0, '', Number.NaN, 'value']) {
        const task = {
          ...base,
          input: {
            kind: 'video',
            url: 'https://fixture.invalid/a',
            [field]: value,
            options: { [field]: value }
          },
          output: {
            filePath: '/fixture/output.mp4',
            size: 10,
            durationMs: 1250,
            sha256: null,
            [field]: value
          }
        }
        const row = { field, value }
        for (const [key, method] of [
          ['active', 'projectTaskForRenderer'],
          ['history', 'projectTaskForRendererHistory']
        ]) {
          try {
            row[key] = { value: api[method](task) }
          } catch (error) {
            recordConsumerError(error)
            row[key] = { error: { name: error.name, message: error.message } }
          }
        }
        rows.push(row)
      }
    }
    for (const status of [
      'queued',
      'running',
      'processing',
      'paused',
      'retry-scheduled',
      'failed',
      'cancelled',
      'completed'
    ]) {
      for (const parentId of [undefined, null, 'parent']) {
        const task = {
          ...base,
          status,
          parentId,
          input: {
            ...base.input,
            options: {
              origin: 'agent',
              agentConversation: { downloadId: 'task', threadId: 'thread', promptId: 'prompt' },
              selectedFormat: {
                format_id: 'f',
                ext: 'mp4',
                vcodec: null,
                headers: { x: undefined }
              }
            }
          },
          progress: { ...base.progress, percent: Number.NaN },
          nextRetryAt: status === 'retry-scheduled' ? 12 : null
        }
        rows.push({
          status,
          parentId,
          active: api.projectTaskForRenderer(task),
          history: api.projectTaskForRendererHistory(task)
        })
      }
    }
    return rows
  },
  async 'D/start-duplicates-sequence-defaults-selection'(mutant) {
    const rows = []
    for (const failed of [false, true]) {
      const h = facade(mutant, {
        ready: true,
        settings: { sequentialFilenames: true },
        immediateAdd: true,
        failAdd: failed
      })
      h.engine.startDownload('one', {
        url: 'https://fixture.invalid/one',
        type: 'video',
        customDownloadPath: '/fixture/output'
      })
      await turns()
      h.engine.startDownload('two', {
        url: 'https://fixture.invalid/two',
        type: 'video',
        customDownloadPath: '/fixture/output'
      })
      await turns()
      h.engine.startDownload('three', {
        url: 'https://fixture.invalid/three',
        type: 'video',
        customDownloadPath: '/fixture/output'
      })
      await turns()
      rows.push({ failed, trace: h.trace })
    }
    const h = facade(mutant, {
      ready: true,
      tasks: [{ id: 'existing', status: 'running', kind: 'video', createdAt: 1 }]
    })
    rows.push({
      existing: h.engine.startDownload('existing', { url: 'u', type: 'video' }),
      pending: h.engine.startDownload('pending', {
        url: 'https://fixture.invalid/a',
        type: 'video'
      }),
      sameId: h.engine.startDownload('pending', {
        url: 'https://fixture.invalid/b',
        type: 'video'
      }),
      sameIdentity: h.engine.startDownload('other', {
        url: 'https://fixture.invalid/a',
        type: 'video'
      })
    })
    await h.engine.cancelDownload('pending')
    h.admission.resolve({ id: 'pending' })
    await turns()
    const social = loader()(
      'packages/downloader-core-legacy/src/social-media.ts'
    ).SocialMediaOptionsSchema
    for (const socialMedia of [{}, { media: 'images' }]) {
      const c = facade(mutant, { ready: true, immediateAdd: true, socialSchema: social })
      const selected = {
        format_id: 'f',
        ext: 'mp4',
        vcodec: null,
        nullable: null,
        headers: { own: undefined }
      }
      c.engine.startDownload('social', {
        url: 'https://social.invalid/post',
        type: 'video',
        socialMedia,
        selectedFormat: selected
      })
      await turns()
      rows.push({ socialMedia, trace: c.trace })
    }
    return rows
  },
  async 'D/playlist-range-selection-partial-admission'(mutant) {
    const rows = []
    for (const selection of [
      { entryIds: ['c', 'a'], startIndex: 2, endIndex: 2 },
      { startIndex: 3, endIndex: 1 },
      { startIndex: -1, endIndex: 0 },
      { entryIds: ['missing'] }
    ]) {
      const h = facade(mutant, {
        ready: true,
        immediateAdd: true,
        failAdd: true,
        playlist: {
          id: 'playlist',
          title: 'A/B',
          entryCount: 3,
          entries: ['a', 'b', 'c'].map((id, i) => ({
            id,
            title: id,
            url: `https://fixture.invalid/${id}`,
            index: i + 1
          }))
        },
        Date: class extends Date {
          static now() {
            return 1000
          }
        }
      })
      h.load.inRealm('Math.random=()=>0.5')
      rows.push({
        selection,
        result: await h.engine.startPlaylistDownload({
          url: 'u',
          type: 'video',
          ...selection,
          filenameFormat: 'ignored',
          folderFormat: 'ignored'
        }),
        trace: h.trace
      })
    }
    return rows
  },
  async 'D/metadata-real-retry-abort-hydration'(mutant) {
    const api = loader({}, mutant)('packages/downloader-core-legacy/src/yt-dlp-args.ts'),
      rows = []
    for (const message of [
      'Connection reset',
      'read timed out',
      'Unexpected token',
      'Metadata request aborted'
    ]) {
      for (const successesAt of [2, 99]) {
        const trace = []
        let attempt = 0
        const original = rememberOriginalError(new Error(message))
        const result = await outcome(
          api.retryTransientYtDlpNetworkError(
            async () => {
              trace.push(['attempt', ++attempt])
              if (attempt < successesAt) {
                throw original
              }
              return 'ok'
            },
            async (ms) => trace.push(['sleep', ms])
          )
        )
        rows.push({ message, successesAt, result, trace })
      }
    }
    for (const aborted of [false, true]) {
      const controller = new AbortController(),
        original = rememberOriginalError(new Error('metadata sentinel'))
      if (aborted) {
        controller.abort(original)
      }
      const load = loader(
        {
          '../utils/logger': { scopedLoggers: { download: quiet } },
          './yt-dlp-info': {
            fetchVideoInfo: async () => {
              throw original
            }
          }
        },
        mutant
      )
      rows.push({
        aborted,
        hydrate: await outcome(
          load(`${lib}download-metadata.ts`).hydrateDownloadMetadata(
            { url: 'u', type: 'video' },
            controller.signal
          )
        )
      })
    }
    return rows
  },
  async 'D/migration-transactions-markers-partial-commit'(mutant) {
    const rows = []
    for (const mode of [
      'empty',
      'nonempty-standalone',
      'already-migrated',
      'history-failure',
      'marker-failure',
      'session-read-error'
    ]) {
      const trace = [],
        stored = [],
        session =
          mode === 'empty'
            ? undefined
            : {
                version: 1,
                items: [
                  {
                    id: 'a',
                    options: { url: 'https://fixture.invalid/a', type: 'video' },
                    item: {
                      id: 'a',
                      url: 'https://fixture.invalid/a',
                      type: 'video',
                      status: 'completed',
                      createdAt: 1
                    }
                  }
                ]
              }
      const db = {
        pragma: (q) => trace.push(['pragma', q]),
        exec: (q) => trace.push(['exec', q.trim()]),
        prepare: (sql) => ({
          get: () =>
            sql.includes('COUNT')
              ? { n: mode === 'nonempty-standalone' ? 3 : 0 }
              : sql.includes('sqlite_master')
                ? { name: 'download_history' }
                : { value: mode === 'already-migrated' ? '1' : '0' },
          all: () => {
            if (mode === 'history-failure') {
              throw rememberOriginalError(new Error('history read sentinel'))
            }
            return []
          },
          run: (...args) => {
            trace.push(['run', sql.trim(), args])
            if (mode === 'marker-failure' && sql.includes("VALUES (?, '1')")) {
              throw rememberOriginalError(new Error('marker sentinel'))
            }
            if (sql.includes('INSERT INTO tasks')) {
              stored.push(args[0])
            }
            return { changes: 1 }
          }
        }),
        transaction:
          (fn) =>
          (...args) => {
            trace.push(['tx-begin'])
            const result = fn(...args)
            trace.push(['tx-commit'])
            return result
          },
        close: () => trace.push(['close'])
      }
      const fs = {
        mkdirSync: (...a) => trace.push(['mkdir', ...a]),
        existsSync: (p) =>
          p.endsWith('download-session.json')
            ? Boolean(session)
            : p.endsWith('task-queue.db')
              ? mode === 'nonempty-standalone'
              : p.endsWith('task-queue.db.migrated')
                ? mode === 'already-migrated'
                : false,
        readFileSync: () => {
          if (mode === 'session-read-error') {
            throw rememberOriginalError(new Error('session read sentinel'))
          }
          return JSON.stringify(session)
        },
        renameSync: (...a) => trace.push(['rename', ...a])
      }
      const load = loader(
        {
          'node:fs': fs,
          'better-sqlite3': class {
            constructor() {
              Object.assign(this, db)
            }
          },
          electron: { app: { getPath: () => '/fixture/profile' } },
          $Date: class extends Date {
            static now() {
              return 1000
            }
          },
          './database-path': { getDatabaseFilePath: () => '/fixture/db' },
          '../utils/logger': { scopedLoggers: { engine: quiet } },
          '@vidbee/db/legacy/task-queue': { TASK_QUEUE_DDL_V1: 'queue DDL' },
          '@vidbee/db/legacy/transcripts': { TRANSCRIPT_DDL_V1: 'transcript DDL' }
        },
        mutant
      )
      rows.push({
        mode,
        result: load(`${lib}task-queue-migrate.ts`).runDesktopTaskQueueMigration(),
        stored,
        trace
      })
    }
    return rows
  },
  async 'D/library-exact-bytes-collision-symlink'(mutant) {
    const rows = []
    for (const mode of [
      'new',
      'external-edit',
      'older',
      'empty',
      'unsafe',
      'manifest-symlink',
      'destination-symlink',
      'revision-collision',
      'malformed-manifest'
    ]) {
      const trace = [],
        files = {},
        kinds = {}
      const manifest = '/fixture/.vidbee-ai-results.json'
      const fs = {
        existsSync: (p) => Object.hasOwn(files, p),
        lstatSync: (p) => ({ isFile: () => kinds[p] !== 'symlink', isDirectory: () => false }),
        readFileSync: (p) => files[p],
        writeFileSync: (p, text, options) => {
          trace.push(['write', p, text, options])
          files[p] = text
        },
        renameSync: (from, to) => {
          trace.push(['rename', from, to])
          files[to] = files[from]
          delete files[from]
        },
        unlinkSync: (p) => {
          trace.push(['unlink', p])
          delete files[p]
        }
      }
      const api = loader({ 'node:fs': fs }, mutant)(`${lib}video-library-files.ts`),
        document = {
          skill: mode === 'unsafe' ? '???' : 'Skill title',
          text: mode === 'empty' ? '  ' : ' answer\n',
          title: 'Title',
          sourceUrl: 'https://fixture.invalid',
          model: 'model',
          runId: 'run',
          createdAt: 1000
        }
      if (mode === 'manifest-symlink') {
        files[manifest] = '{}'
        kinds[manifest] = 'symlink'
      }
      if (mode === 'malformed-manifest') {
        files[manifest] = '{'
      }
      if (mode === 'destination-symlink') {
        files['/fixture/Skill-title.md'] = 'external'
        kinds['/fixture/Skill-title.md'] = 'symlink'
      }
      if (['external-edit', 'older', 'revision-collision'].includes(mode)) {
        api.writeVideoSkillDocument('/fixture/video.mp4', document)
        if (mode === 'older') {
          document.createdAt = 0
        } else {
          files['/fixture/Skill-title.md'] = 'external edit'
          document.text = 'new answer'
          if (mode === 'revision-collision') {
            files['/fixture/Skill-title.generated-run.md'] = 'existing revision'
          }
        }
      }
      let result
      try {
        result = { value: api.writeVideoSkillDocument('/fixture/video.mp4', document) }
      } catch (error) {
        recordConsumerError(error)
        result = { error: error.message }
      }
      rows.push({ mode, result, files, kinds, trace })
    }
    for (const mode of ['success', 'source-symlink', 'destination-collision']) {
      const trace = [],
        _files = ['/fixture/video.mp4', '/fixture/video.srt', '/fixture/video.md'],
        fs = {
          lstatSync: (p) => ({
            isFile: () => !(mode === 'source-symlink' && p.endsWith('.srt')),
            isDirectory: () => p === '/fixture/video'
          }),
          existsSync: (p) => mode === 'destination-collision' && p === '/fixture/video/video.mp4',
          readdirSync: () => ['video.mp4', 'video.srt', 'video.md', 'videoOther.txt'],
          mkdirSync: (p) => trace.push(['mkdir', p]),
          linkSync: (...a) => trace.push(['link', ...a]),
          unlinkSync: (p) => trace.push(['unlink', p])
        }
      const api = loader({ 'node:fs': fs }, mutant)(`${lib}video-library-files.ts`)
      rows.push({
        mode,
        result: await outcome(
          api.groupVideoFiles('/fixture/video.mp4', async (...a) => trace.push(['reference', ...a]))
        ),
        trace
      })
    }
    return rows
  }
}
export const dMutations = [
  mutation(
    'D/complete-projection-field-presence-census',
    `${lib}projection.ts`,
    'title: proj.title ?? proj.url',
    'title: proj.title || proj.url',
    'erase successful empty title'
  ),
  mutation(
    'D/start-duplicates-sequence-defaults-selection',
    `${lib}download-facade.ts`,
    'sequentialNextByDir.set(dir, next + 1)',
    'sequentialNextByDir.set(dir, next)',
    'lose process sequence reservation'
  ),
  mutation(
    'D/playlist-range-selection-partial-admission',
    `${lib}download-facade.ts`,
    'if (options.entryIds && options.entryIds.length > 0) {',
    'if (false) {',
    'range overrides explicit selected IDs'
  ),
  mutation(
    'D/metadata-real-retry-abort-hydration',
    'packages/downloader-core/src/yt-dlp-args.ts',
    'number < METADATA_NETWORK_ATTEMPTS',
    'number < 1',
    'remove transient metadata retry'
  ),
  mutation(
    'D/migration-transactions-markers-partial-commit',
    `${lib}task-queue-migrate.ts`,
    'if (fs.existsSync(standaloneQueueDb) && standaloneQueueDb !== taskQueueDbPath) {',
    'if (false) {',
    'skip standalone merge into nonempty target'
  ),
  mutation(
    'D/library-exact-bytes-collision-symlink',
    `${lib}video-library-files.ts`,
    ['const text = `---\\n$', '{frontmatter}\\n---\\n\\n$', '{document.text.trim()}\\n`'].join(''),
    'const text = document.text',
    'change exact Markdown bytes'
  )
]

dCases['D/main-terminal-flush-order'] = (mutant) => {
  const trace = [],
    timers = [],
    events = new EventEmitter(),
    file = 'apps/desktop/src/main/index.ts'
  const load = loader(
    {
      $setTimeout: (fn, ms) => {
        const t = { fn, ms }
        timers.push(t)
        return t
      }
    },
    mutant,
    (source, path) =>
      path === file
        ? `import {createKeyedCoalescer,LOG_IPC_INTERVAL_MS,PROGRESS_IPC_INTERVAL_MS} from './lib/ipc-coalescer';export function run(downloadEngine,sendToRenderer){${source.slice(source.indexOf('const progressIpc ='), source.indexOf('const createDownloadId ='))};setupDownloadEvents();}`
        : source
  )
  load.inRealm('(host=>{globalThis.clearTimeout=host})')((t) => {
    const i = timers.indexOf(t)
    if (i >= 0) {
      timers.splice(i, 1)
    }
  })
  load(file).run(events, (...args) => trace.push(args))
  for (const terminal of ['completed', 'error', 'cancelled', 'removed']) {
    events.emit('download-queued', { id: terminal })
    events.emit('download-started', terminal)
    events.emit('download-progress', terminal, { percent: 1 })
    events.emit('download-progress', terminal, { percent: 2 })
    events.emit('download-log', terminal, 'first')
    events.emit('download-log', terminal, 'second')
    events.emit('download-updated', terminal, { title: '' })
    events.emit(
      `download-${terminal}`,
      terminal,
      rememberOriginalError(new Error('terminal sentinel'))
    )
    assert.equal(timers.length, 0)
  }
  events.emit('download-progress', 'reused', { percent: 9 })
  events.emit('download-log', 'reused', 'discarded')
  events.emit('download-queued', { id: 'reused' })
  assert.equal(timers.length, 0)
  events.emit('download-progress', 'tick', { percent: 3 })
  events.emit('download-log', 'tick', 'log')
  for (const timer of [...timers]) {
    timers.splice(timers.indexOf(timer), 1)
    trace.push(['tick', timer.ms])
    timer.fn()
  }
  events.emit('download-completed', 'tick')
  return trace
}
dMutations.push(
  mutation(
    'D/main-terminal-flush-order',
    'apps/desktop/src/main/index.ts',
    'progressIpc.flush(id)\n  logIpc.flush(id)',
    'logIpc.flush(id)\n  progressIpc.flush(id)',
    'reverse progress and log terminal flush'
  )
)
dCases['D/library-owner-chains-agent-guard-reference-rollback'] = async (
  mutant,
  validThread = false
) => {
  const rows = []
  for (const mode of [
    'success',
    'running-agent',
    'external',
    'transcript-failure',
    'group-failure',
    'followup',
    'chat'
  ]) {
    const trace = [],
      gate = deferred(),
      task = {
        id: 'video',
        kind: 'video',
        status: 'completed',
        input: { title: 'title', url: 'url' },
        output: { filePath: '/fixture/library/video.mp4' }
      },
      queue = {
        get: () => task,
        relocateFileReferences: async (...a) => trace.push(['queue-relocate', ...a])
      }
    let groups = 0
    const load = loader(
      {
        'node:fs': { realpathSync: (value) => value },
        '../settings.compatibility': {
          settingsManager: { get: () => (mode === 'external' ? '/elsewhere' : '/fixture/library') }
        },
        '../utils/logger': {
          scopedLoggers: {
            ai: {
              warn: (...a) => trace.push(['warn', ...a]),
              info: (...a) => trace.push(['info', ...a])
            }
          }
        },
        './database': {
          getDatabaseConnection: () => ({
            sqlite: {
              prepare: (sql) => ({
                get: () => (mode === 'running-agent' ? { running: 1 } : undefined),
                run: (...a) => {
                  trace.push(['sql', sql, ...a])
                  if (mode === 'transcript-failure') {
                    throw rememberOriginalError(new Error('transcript sentinel'))
                  }
                }
              })
            }
          })
        },
        electron: { app: { getPath: () => '/fixture/profile' } },
        './legacy/PartyDestinations.driver': { partyFolders: () => [] },
        './queue-ref': { peekDesktopTaskQueueRef: () => queue },
        './source-file': { resolveTaskSourceFile: () => task.output.filePath },
        './markdown-export': {
          markdownWithEmbeddedImages: async (text, id) => {
            trace.push(['embedded', text, id])
            return `embedded ${text}`
          }
        },
        './video-library-files': {
          groupVideoFiles: async (source, refs) => {
            trace.push(['group-start', ++groups, source])
            if (groups === 1) {
              await gate.promise
            }
            if (mode === 'group-failure') {
              throw rememberOriginalError(new Error('group sentinel'))
            }
            await refs(source, '/fixture/library/video/video.mp4')
            trace.push(['group-end', groups])
            return '/fixture/library/video/video.mp4'
          },
          writeVideoSkillDocument: (...a) => {
            trace.push(['document', ...a])
            return '/fixture/library/video/skill.md'
          }
        }
      },
      mutant
    )
    const api = load(`${lib}video-library-host.ts`),
      thread = {
        id: 'thread',
        downloadId: 'video',
        promptId: mode === 'chat' ? 'chat' : 'summary',
        messages: [
          { id: 'u', role: 'user', text: 'root' },
          { id: 'a', role: 'assistant', parentId: 'u', runId: 'run', text: 'root answer' },
          { id: 'u2', role: 'user', parentId: 'a', text: 'follow-up' },
          {
            id: 'a2',
            role: 'assistant',
            parentId: mode === 'followup' ? 'u2' : 'u',
            runId: 'run',
            text: 'latest answer'
          }
        ],
        runs: [{ id: 'run', status: 'completed', model: 'fixture', createdAt: 1 }]
      }
    if (validThread) {
      thread.leafId = 'a2'
      thread.messages[0].parentId = null
    }
    const first = api.saveVideoAgentResults(thread),
      second = api.saveVideoPromptResult({
        status: 'completed',
        text: 'legacy answer',
        downloadId: 'video',
        promptId: 'summary',
        updatedAt: 2
      })
    await turns()
    const prefix = [...trace]
    assert(groups <= 1, 'Same-video library work must serialize')
    gate.resolve()
    await Promise.all([first, second])
    rows.push({ mode, prefix, trace })
  }
  return rows
}
dMutations.push(
  mutation(
    'D/library-owner-chains-agent-guard-reference-rollback',
    `${lib}video-library-host.ts`,
    'if (running) {',
    'if (false) {',
    'ignore active agent guard'
  )
)
dCases['D/import-caller-post-loop-transcript-publication'] = async (mutant) => {
  const file = `${lib}transcript-host.ts`,
    rows = []
  for (const mode of ['success', 'partial-failure', 'empty']) {
    const trace = [],
      gate = deferred(),
      load = loader({}, mutant, (source, path) =>
        path === file
          ? `export function make(host){const {importLocalMediaFiles,getDesktopTaskQueueRef,getTranscriptStore,readUiLanguage,readActiveAsrTier,settingsManager,broadcastTranscript,getTranscriptSnapshot}=host;${source.slice(source.indexOf('export const importLocalMediaForTranscription ='), source.indexOf('/**\n * Enqueue a transcript for a finished download.')).replace('export const', 'const')}return importLocalMediaForTranscription}`
          : source
      )
    const fn = load(file).make({
      importLocalMediaFiles: async (options) => {
        trace.push(['import-start', options])
        await gate.promise
        if (mode === 'partial-failure') {
          throw rememberOriginalError(new Error('second item sentinel'))
        }
        return {
          imported: mode === 'empty' ? [] : [{ downloadId: 'first' }, { downloadId: 'second' }],
          rejected: []
        }
      },
      getDesktopTaskQueueRef: () => '<queue>',
      getTranscriptStore: () => '<store>',
      readUiLanguage: () => 'en',
      readActiveAsrTier: () => 'base',
      settingsManager: { get: (key) => key },
      broadcastTranscript: (value) => trace.push(['broadcast', value]),
      getTranscriptSnapshot: (id) => {
        trace.push(['snapshot', id])
        return { id }
      }
    })
    const pending = outcome(fn(['/fixture/a.mp4', '/fixture/b.mp4']))
    await turns()
    const prefix = [...trace]
    gate.resolve()
    const result = await pending
    rows.push({ mode, prefix, result, trace })
  }
  return rows
}
dMutations.push(
  mutation(
    'D/import-caller-post-loop-transcript-publication',
    `${lib}transcript-host.ts`,
    'for (const item of result.imported) {',
    'for (const item of [...result.imported].reverse()) {',
    'reverse caller transcript publication'
  )
)

dMutations.push(
  mutation(
    'C-controls/no-op-and-caps',
    `${lib}download-facade.ts`,
    "logger.debug('download-facade: updateDownloadInfo dropped', { id, updates })",
    'this.queue.rename(id, updates.title)',
    'wire UpdateInfo to rename'
  ),
  mutation(
    'C-start-races/queued-reentry',
    `${lib}download-facade.ts`,
    "this.emit('download-queued', buildPendingDownloadItem(id, options))",
    "queueMicrotask(()=>this.emit('download-queued', buildPendingDownloadItem(id, options)))",
    'delay Queued event'
  )
)

dMutations.push(
  mutation(
    'C-metadata/payloads',
    `${lib}yt-dlp-info.ts`,
    'const parsed = JSON.parse(stdout) as {',
    'const parsed = parseVideoInfoPayload(stdout) as {',
    'add playlist fallback parsing'
  )
)

dCases['D/library-agent-root-answer-policy'] = (mutant) =>
  dCases['D/library-owner-chains-agent-guard-reference-rollback'](mutant, true)
dMutations.push(
  mutation(
    'D/library-agent-root-answer-policy',
    `${lib}video-library-host.ts`,
    "message.role === 'assistant' && user?.role === 'user' && !user.parentId",
    "message.role === 'assistant' && user?.role === 'user'",
    'let follow-up overwrite root skill answer'
  )
)
