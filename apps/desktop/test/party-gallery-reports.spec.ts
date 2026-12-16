import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { expect, it } from '@effect/vitest'
import { GalleryDlExecutor } from '@vidbee/downloader-core-legacy'
import type {
  Executor,
  ExecutorContext,
  ExecutorFinishEvent,
  TaskQueueEvent
} from '@vidbee/task-queue-legacy'
import { MemoryPersistAdapter, TaskQueueAPI, virtualError } from '@vidbee/task-queue-legacy'
import { vi } from 'vitest'
import {
  installGalleryReports,
  observeGalleryDispatches,
  offerGalleryMembers
} from '../src/main/lib/parties/GalleryReports.js'

import { namedStamp, validateGalleryPaths } from '../src/main/lib/parties/PartyFilesNode.js'

async function fixture(count = 2) {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-party-reports-'))
  const paths = Array.from({ length: count }, (_, index) => path.join(root, `${index}.jpg`))
  await Promise.all(paths.map((file) => writeFile(file, 'media')))
  return { root, paths, remove: () => rm(root, { force: true, recursive: true }) }
}

const observeQueue = (queue: () => TaskQueueAPI) =>
  observeGalleryDispatches({
    queue,
    expire: () => () => {},
    validate: (paths, done) => {
      void validateGalleryPaths(paths).then(done, () => done([]))
    }
  })

for (const [branch, metadataCase] of [
  ['standard', 'none'],
  ['standard', 'ordinary'],
  ['standard', 'overflow'],
  ['social', 'ordinary'],
  ['social', 'overflow']
] as const) {
  it(`publishes the two ${branch} files with ${metadataCase} metadata after the real queue commits`, async () => {
    const withMetadata = metadataCase !== 'none'
    const files = await fixture()
    const [first, second] = files.paths
    const reports = vi.fn<Parameters<typeof installGalleryReports>[0]>()
    const stop = installGalleryReports(reports)
    const manifest = path.join(files.root, '.vidbee', 'social-media.sqlite')
    const prefix = '__VIDBEE_GDL__'
    let lines = [
      `${prefix}\tprepare\t${first}`,
      `${prefix}\tafter\t${first}`,
      `${prefix}\tprepare\t${second}`,
      `${prefix}\tskip\t${second}`
    ]
    if (branch === 'social') {
      await mkdir(path.dirname(manifest))
      await writeFile(manifest, 'manifest')
      lines = [
        { type: 'asset', path: first, kind: 'image' },
        { type: 'asset', path: second, kind: 'image' },
        { type: 'asset', path: second, kind: 'image' },
        {
          type: 'complete',
          summary: {
            posts: 1,
            images: 2,
            videos: 0,
            downloaded: 1,
            existing: 1,
            failed: 0,
            totalSize: 10,
            reason: 'exhausted',
            manifestPath: manifest,
            startedAt: 1,
            finishedAt: 2
          }
        }
      ].map((frame) => `__VIDBEE_SOCIAL__\t${JSON.stringify(frame)}`)
    }
    const metadata = { caption: 'private fixture 🐝', extractorFields: { tags: ['one', 2] } }
    const frame = (path: string | undefined, metadata: unknown) =>
      `__VIDBEE_PARTY__\t${JSON.stringify({ path, metadata })}`
    if (metadataCase === 'ordinary') {
      lines.push(frame(first, metadata), frame(first, { caption: 'duplicate private fixture' }))
    } else if (metadataCase === 'overflow') {
      const unreported = path.join(files.root, 'unreported.jpg')
      await writeFile(unreported, 'media')
      lines.unshift(
        frame(unreported, { caption: 'unreported private fixture' }),
        frame(first, ['unsupported private fixture']),
        '__VIDBEE_PARTY__\tmalformed private fixture'
      )
      lines.push(frame(second, { caption: '界'.repeat(24 * 1024) }))
      if (branch === 'standard') {
        // Each object fits individually. The last matching object exceeds the remaining report budget.
        const full = { caption: 'x'.repeat(64 * 1024 - JSON.stringify({ caption: '' }).length) }
        lines.push(frame(first, metadata), frame(first, { caption: 'duplicate private fixture' }))
        for (let index = 0; index < 16; index++) {
          lines.push(frame(path.join(files.root, `unreported-${index}.jpg`), full))
        }
        lines.push(frame(second, full))
      } else {
        // A private line larger than the social protocol carry limit cannot invalidate traversal.
        lines.push(frame(second, { caption: 'x'.repeat(1024 * 1024) }), frame(first, metadata))
      }
    }
    const bin = path.join(files.root, 'gallery')
    await writeFile(
      bin,
      `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(lines.join('\n'))})\n`,
      {
        mode: 0o755
      }
    )
    let invoked: ExecutorContext | undefined
    const finished = vi.fn<(event: ExecutorFinishEvent) => void>()
    const gallery = new GalleryDlExecutor({
      resolveBinaryPath: () => bin,
      defaultDownloadDir: files.root,
      offerMembers(report) {
        offerGalleryMembers(report)
        if (branch === 'social') {
          throw new Error('fixture offer failure')
        }
      }
    })
    const execute = observeQueue(() => queue)({
      run(context, events) {
        invoked = context
        return gallery.run(context, {
          ...events,
          onFinish(event) {
            finished(event)
            events.onFinish(event)
          }
        })
      }
    })
    const persist = new MemoryPersistAdapter()
    const upsert = vi.spyOn(persist, 'upsertTask')
    const queue: TaskQueueAPI = new TaskQueueAPI({
      persist,
      executor: execute
    })
    try {
      const seen: TaskQueueEvent[] = []
      queue.subscribe((event) => seen.push(event))
      await queue.start()
      const { id } = await queue.add({
        input:
          branch === 'standard'
            ? {
                kind: 'instagram-profile-category',
                url: 'https://instagram.com/p/case',
                options: { expectedAssetCount: 2 }
              }
            : { kind: 'social-media', url: 'https://x.com/fixture/status/123' }
      })
      await vi.waitFor(() => expect(reports).toHaveBeenCalledOnce())
      const task = queue.get(id)
      expect(task?.status).toBe('completed')
      expect(task?.output).toMatchObject({ filePath: first, fileCount: 2 })
      expect(task?.output).not.toHaveProperty('paths')
      expect(reports).toHaveBeenCalledWith({
        taskId: id,
        attemptId: invoked?.attemptId,
        createdAt: task?.createdAt,
        ...(metadataCase === 'overflow' ? { partial: true } : {}),
        members: await Promise.all(
          files.paths.map(async (path, index) => ({
            path,
            stamp: await namedStamp(path),
            ...(withMetadata && index === 0 ? { metadata: JSON.stringify(metadata) } : {})
          }))
        )
      })
      expect(finished).toHaveBeenCalledOnce()
      expect(finished.mock.calls[0]?.[0].stdoutTail).toBe(
        lines.filter((line) => !line.startsWith('__VIDBEE_PARTY__')).join('\n') +
          (withMetadata ? '\n' : '')
      )
      const publicData = JSON.stringify({ seen, task, persisted: upsert.mock.calls })
      expect(publicData).not.toContain('__VIDBEE_PARTY__')
      expect(publicData).not.toContain('private fixture')
      expect(
        seen.filter((event) => event.type === 'transition' && event.to === 'completed')
      ).toHaveLength(1)
    } finally {
      stop()
      await queue.stop()
      await files.remove()
    }
  })
}

for (const branch of ['standard', 'social'] as const) {
  for (const count of [256, 257]) {
    for (const overflowMetadata of [false, true]) {
      it(`keeps bounded ${branch} evidence for ${count} paths with metadata overflow=${overflowMetadata}`, async () => {
        const files = await fixture(count)
        const reports = vi.fn<Parameters<typeof installGalleryReports>[0]>()
        const stop = installGalleryReports(reports)
        const manifest = path.join(files.root, '.vidbee', 'social-media.sqlite')
        const bin = path.join(files.root, 'gallery')
        const gallery = new GalleryDlExecutor({
          resolveBinaryPath: () => bin,
          defaultDownloadDir: files.root,
          offerMembers: offerGalleryMembers
        })
        const persist = new MemoryPersistAdapter()
        const upsert = vi.spyOn(persist, 'upsertTask')
        const queue: TaskQueueAPI = new TaskQueueAPI({
          persist,
          executor: observeQueue(() => queue)(gallery)
        })
        try {
          const captionBytes = 64 * 1024 - JSON.stringify({ caption: '' }).length
          const full = {
            caption: '界'.repeat(Math.floor(captionBytes / 3)) + 'x'.repeat(captionBytes % 3)
          }
          const encoded = JSON.stringify(full)
          expect(Buffer.byteLength(encoded)).toBe(64 * 1024)
          const frame = (path: string, metadata: unknown) =>
            `__VIDBEE_PARTY__\t${JSON.stringify({ path, metadata })}`
          const limit = overflowMetadata ? 17 : 16
          const metadata = files.paths
            .slice(0, limit)
            .flatMap((file) => [frame(file, full), frame(file, { caption: 'duplicate' })])
          let lines = files.paths.map(
            (file, index) => `__VIDBEE_GDL__\t${index === 0 ? 'after' : 'skip'}\t${file}`
          )
          if (branch === 'social') {
            await mkdir(path.dirname(manifest))
            await writeFile(manifest, 'manifest')
            // Repeated asset frames must never spend additional space or hide the final distinct path.
            lines = [
              ...files.paths.flatMap((path) => [
                { type: 'asset', path, kind: 'image' },
                { type: 'asset', path, kind: 'image' }
              ]),
              {
                type: 'complete',
                summary: {
                  posts: count,
                  images: count,
                  videos: 0,
                  downloaded: 1,
                  existing: count - 1,
                  failed: 0,
                  totalSize: count * 5,
                  reason: 'exhausted',
                  manifestPath: manifest,
                  startedAt: 1,
                  finishedAt: 2
                }
              }
            ].map((frame) => `__VIDBEE_SOCIAL__\t${JSON.stringify(frame)}`)
          }
          await writeFile(
            bin,
            `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify([...metadata, ...lines].join('\n'))})\n`,
            { mode: 0o755 }
          )
          await queue.start()
          const { id } = await queue.add({
            input:
              branch === 'standard'
                ? {
                    kind: 'instagram-profile-category',
                    url: 'https://instagram.com/p/case',
                    options: { expectedAssetCount: count }
                  }
                : { kind: 'social-media', url: 'https://x.com/fixture/status/123' }
          })
          await vi.waitFor(() => expect(reports).toHaveBeenCalledOnce(), { timeout: 3000 })
          const task = queue.get(id)
          expect(task?.status).toBe('completed')
          expect(task?.output).toMatchObject({
            filePath: files.paths[0],
            fileCount: count,
            downloadedCount: 1,
            skippedCount: count - 1,
            totalSize: count * 5
          })
          expect(task?.output).not.toHaveProperty('partial')
          expect(task?.output).not.toHaveProperty('paths')
          expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ task }))
          const report = reports.mock.calls[0]?.[0]
          expect(report?.taskId).toBe(id)
          expect(report?.members.map((member) => member.path)).toEqual(files.paths.slice(0, 256))
          expect(report?.members.flatMap((member) => member.metadata ?? [])).toEqual(
            Array.from({ length: 16 }, () => encoded)
          )
          if (count > 256 || overflowMetadata) {
            expect(report?.partial).toBe(true)
          } else {
            expect(report).not.toHaveProperty('partial')
          }
        } finally {
          stop()
          await queue.stop()
          await files.remove()
        }
      })
    }
  }
}

for (const scenario of [
  'missing sink',
  'throwing sink',
  'output probe',
  'cancelled',
  'persistence',
  'retry',
  'retry without a new report',
  'overflow',
  'distinct overflow',
  'path byte overflow',
  'malformed paths',
  'malformed metadata',
  'malformed partial flag',
  'metadata report overflow',
  'shutdown'
] as const) {
  it(`keeps the queue authoritative with ${scenario}`, async () => {
    const files = await fixture(scenario === 'distinct overflow' ? 257 : 2)
    const primary = files.paths[0] ?? ''
    const reports = vi.fn<Parameters<typeof installGalleryReports>[0]>(() => {
      if (scenario === 'throwing sink') {
        throw new Error('fixture consumer')
      }
    })
    const stop = scenario === 'missing sink' ? () => {} : installGalleryReports(reports)
    const attempts: string[] = []
    let finish: ((result?: ExecutorFinishEvent['result']) => void) | undefined
    const persist = new MemoryPersistAdapter()
    if (scenario === 'persistence') {
      const original = persist.upsertTask.bind(persist)
      vi.spyOn(persist, 'upsertTask').mockImplementation((input) =>
        input.task.status === 'completed'
          ? Promise.reject(new Error('completion write failed'))
          : original(input)
      )
    }
    const executor: Executor = {
      run(context, events) {
        attempts.push(context.attemptId)
        finish = (
          result = {
            type: 'success',
            output: { filePath: primary, size: 5, durationMs: null, sha256: null }
          }
        ) =>
          events.onFinish({
            taskId: context.taskId,
            attemptId: context.attemptId,
            result,
            stdoutTail: '',
            stderrTail: '',
            closedAt: Date.now()
          })
        if (scenario !== 'retry without a new report' || attempts.length === 1) {
          const offer = { taskId: context.taskId, attemptId: context.attemptId, paths: files.paths }
          if (scenario === 'overflow') {
            offerGalleryMembers({ ...offer, paths: Array.from({ length: 257 }, () => primary) })
          } else if (scenario === 'path byte overflow') {
            offerGalleryMembers({
              ...offer,
              paths: [primary, path.join(files.root, '界'.repeat(1400))]
            })
          } else if (scenario === 'malformed paths') {
            offerGalleryMembers({ ...offer, paths: [primary, null] })
          } else if (scenario === 'malformed metadata') {
            offerGalleryMembers({ ...offer, metadata: [{ path: primary, metadata: '[]' }] })
          } else if (scenario === 'malformed partial flag') {
            offerGalleryMembers({ ...offer, partial: 'true' })
          } else if (scenario === 'metadata report overflow') {
            const paths = [
              primary,
              ...Array.from({ length: 16 }, (_, index) =>
                path.join(files.root, `meta-${index}.jpg`)
              )
            ]
            const encoded = JSON.stringify({ caption: 'x'.repeat(64 * 1024 - 14) })
            offerGalleryMembers({
              ...offer,
              paths,
              metadata: paths.map((path) => ({ path, metadata: encoded }))
            })
          } else {
            offerGalleryMembers(offer)
          }
        }
        return { cancel: async () => finish?.(), pause: async () => finish?.() }
      }
    }
    const queue: TaskQueueAPI = new TaskQueueAPI({
      persist,
      executor: observeQueue(() => queue)(executor),
      filePresent: () => scenario !== 'output probe'
    })
    try {
      await queue.start()
      const { id } = await queue.add({
        input: { kind: 'video', url: 'https://fixture.invalid/post' }
      })
      await vi.waitFor(() => expect(attempts).toHaveLength(1))
      if (scenario === 'cancelled') {
        await queue.cancel(id)
      } else if (scenario === 'retry' || scenario === 'retry without a new report') {
        const staleFinish = finish
        finish?.({
          type: 'error',
          error: { ...virtualError('unknown', 'fixture failure'), retryable: false },
          exitCode: 1
        })
        await vi.waitFor(() => expect(queue.get(id)?.status).toBe('failed'))
        await queue.retryManual(id)
        await vi.waitFor(() => expect(attempts).toHaveLength(2))
        const staleId = attempts[0] ?? ''
        offerGalleryMembers({
          taskId: id,
          attemptId: staleId,
          paths: files.paths,
          metadata: [{ path: primary, metadata: '{"caption":"stale private fixture"}' }]
        })
        staleFinish?.()
        finish?.()
        if (scenario === 'retry') {
          await vi.waitFor(() => expect(reports).toHaveBeenCalledOnce())
          expect(reports.mock.calls[0]?.[0].attemptId).toBe(attempts[1])
          expect(reports.mock.calls[0]?.[0].members[0]).not.toHaveProperty('metadata')
        }
      } else {
        finish?.()
      }
      if (scenario === 'shutdown') {
        stop()
      }

      if (scenario === 'persistence') {
        await vi.waitFor(() =>
          expect(persist.upsertTask).toHaveBeenCalledWith(
            expect.objectContaining({
              task: expect.objectContaining({ status: 'completed' })
            })
          )
        )
        await setImmediate()
        expect(queue.get(id)?.status).toBe('running')
      } else {
        const expected =
          scenario === 'cancelled'
            ? 'cancelled'
            : scenario === 'output probe'
              ? 'failed'
              : 'completed'
        await vi.waitFor(() => expect(queue.get(id)?.status).toBe(expected))
      }
      if (scenario === 'throwing sink') {
        await vi.waitFor(() => expect(reports).toHaveBeenCalledOnce())
      } else if (scenario !== 'retry') {
        await setImmediate()
        expect(reports).not.toHaveBeenCalled()
      }
    } finally {
      stop()
      await queue.stop()
      await files.remove()
    }
  })
}
