import { execFile, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from '@effect/vitest'
import { transform } from 'esbuild'
import { runDownloadsAutomationCases } from './downloads-automation-cases.mjs'
import { phaseStartProjection } from './downloads-phase-start-projection.mjs'
import { automationLifecycle, openObservedEventStream } from './downloads-sse.mjs'

const exec = promisify(execFile)
// bunx --bun puts a "node" symlink to Bun ahead of the installed Node. Every copy of the same
// Bun version shares that symlink, so it can point to a different copy than the one running
// here. The packaged runner and its loader need native Node: Bun would run the loader file as
// the script and exit successfully. File names do not identify the runtime behind a shim, so
// ask each candidate.
const findNativeNode = (searchPath) =>
  searchPath
    .split(path.delimiter)
    .map((directory) => path.join(directory, 'node'))
    .find(
      (file) =>
        spawnSync(file, ['-e', "process.stdout.write(process.versions.bun ? 'bun' : 'node')"], {
          encoding: 'utf8',
          timeout: 10_000
        }).stdout === 'node'
    )
const node = process.versions.bun ? findNativeNode(process.env.PATH) : process.execPath
if (!node) {
  throw new Error('Native Node is required for Downloads harness tests')
}
const worker = fileURLToPath(new URL('./worker.mjs', import.meta.url))
const runner = fileURLToPath(new URL('./run.mjs', import.meta.url))
const loader = `
  export async function load(url, context, next) {
    if (url.endsWith('/client.mjs')) {
      return { shortCircuit: true, format: 'module', source:
        'export const goldenExtensionOrigin = ""; export const createClient = () => ({rpc: async () => {}})' }
    }
    if (url.endsWith('/downloads-cases.mjs')) {
      return { shortCircuit: true, format: 'module', source: \`
        import { readFile } from 'node:fs/promises'
        import { selectDownloadsCases } from './downloads-registration.mjs'
        const target = 'renderer/share-capture/abort'
        export async function runDownloadsCases({ record }) {
          for (const name of selectDownloadsCases(undefined, false)) {
            if (process.env.GOLDEN_PLANT === 'missing' && name === target) continue
            const value = JSON.parse(await readFile(new URL(
              '../../../test/golden/' + name.replaceAll('/', '--') + '.json', import.meta.url
            )))
            await record(name, value)
            if (process.env.GOLDEN_PLANT === 'duplicate' && name === target) await record(name, value)
          }
          if (process.env.GOLDEN_PLANT === 'extra') await record('unexpected/case', {})
        }
      \` }
    }
    return next(url, context)
  }
  export async function resolve(specifier, context, next) {
    if (specifier === 'node:fs/promises' && context.parentURL?.endsWith('/golden/worker.mjs')) {
      const source = \`
        import { writeFile as write } from 'node:fs/promises'
        export * from 'node:fs/promises'
        export function writeFile(file, ...args) {
          if (file.includes('/test/golden/')) throw new Error('ATTEMPTED EXPECTATION WRITE')
          return write(file, ...args)
        }
      \`
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    }
    return next(specifier, context)
  }
`

it('selects native Node by its runtime, not its file name', async () => {
  const dir = await mkdtemp(path.join(process.cwd(), '.native-node-'))
  try {
    const install = async (name, script) => {
      const bin = path.join(dir, name)
      await mkdir(bin)
      await writeFile(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
      await symlink(name, path.join(bin, 'node'))
      return bin
    }
    // Like Bun given an unknown loader, this exits successfully without running Node.
    const shim = await install('runtime-shim', 'exit 0')
    const native = await install('bundled-node', `exec '${node}' "$@"`)
    expect(findNativeNode([path.join(dir, 'missing'), shim, native].join(path.delimiter))).toBe(
      path.join(native, 'node')
    )
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})

it('rejects missing, duplicate and extra observations in the Downloads worker', async () => {
  const dir = await mkdtemp(path.join(process.cwd(), '.downloads-worker-'))
  try {
    await writeFile(path.join(dir, 'tmp-root'), path.join(dir, 'tmp'))
    const loaderFile = path.join(dir, 'replay-loader.mjs')
    await writeFile(loaderFile, loader)
    const testWorker = (plant, ...selector) =>
      exec(
        node,
        ['--experimental-loader', loaderFile, worker, dir, dir, '--downloads-only', ...selector],
        { env: { ...process.env, GOLDEN_PLANT: plant }, timeout: 20_000 }
      )
    for (const [plant, message] of [
      ['missing', 'Missing Downloads cases: renderer/share-capture/abort'],
      ['duplicate', 'Duplicate Downloads case: renderer/share-capture/abort'],
      ['extra', 'Unregistered Downloads case: unexpected/case']
    ]) {
      await expect(testWorker(plant)).rejects.toThrow(message)
    }
    expect(await readdir(path.join(dir, 'actual'))).toEqual([])
    await expect(testWorker('missing', '--subset', 'renderer/share-capture')).rejects.toThrow(
      'Missing Downloads cases: renderer/share-capture/abort'
    )
    expect(await readdir(path.join(dir, 'actual'))).toEqual([])
    expect((await testWorker('missing', '--subset', 'mcp/download_batch')).stdout).toMatch(
      /Compared 2 downloads cases; 0 failures/
    )
    expect((await readdir(path.join(dir, 'actual'))).sort()).toEqual([
      'mcp--download_batch--invalid-empty.json',
      'mcp--download_batch--mixed-admission.json'
    ])
    expect((await testWorker('')).stdout).toMatch(/Compared 81 downloads cases; 0 failures/)
    const expected = (await readdir(path.join(dir, 'actual')))
      .filter((name) => name.replaceAll('--', '/').includes('-'))
      .sort()
    await rm(path.join(dir, 'actual'), { recursive: true })
    const hyphenated = await testWorker('', '--subset', '-')
    expect((await readdir(path.join(dir, 'actual'))).sort()).toEqual(expected)
    expect(hyphenated.stdout).toContain(`Compared ${expected.length} downloads cases; 0 failures`)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}, 30_000)

it('rejects unchecked Downloads recording before scratch setup or expectation writes', async () => {
  const dir = await mkdtemp(path.join(process.cwd(), '.downloads-recording-'))
  try {
    for (const [selector, message] of [
      [[], 'Downloads recording requires an explicit --subset'],
      [['--subset'], '--subset requires one non-empty value'],
      [['--subset', ''], '--subset requires one non-empty value'],
      [['--subset', '--update'], '--subset requires one non-empty value'],
      [
        ['--subset', 'renderer/share-capture/abort', '--subset', 'mcp/download_batch'],
        '--subset requires one non-empty value'
      ],
      [['--subset', 'wrong-no-match'], 'No registered Downloads cases match'],
      [['--subset', 'renderer/share-capture/abort'], 'requires the admitted phase-start build']
    ]) {
      const flags = ['--downloads-only', '--update', ...selector]
      await expect(
        exec(node, [runner, '--build', dir, '--scratch', path.join(dir, 'scratch'), ...flags])
      ).rejects.toThrow(message)
      await expect(exec(node, [worker, dir, dir, ...flags])).rejects.toThrow(message)
      expect(await readdir(dir)).toEqual([])
    }
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}, 30_000)

function lifecycleFixture() {
  const id = 'fixture-task'
  const input = { kind: 'video', url: 'http://127.0.0.1/slow-automation-cancel.mp4' }
  const frame = (event, data) => ({ event, data: { type: event, taskId: id, ...data } })
  const frames = [{ event: 'connected', data: { ok: true } }]
  let from = null
  for (const [status, publicStatus, attempt, at] of [
    ['queued', 'pending', 0, 10],
    ['running', 'downloading', 1, 20],
    ['cancelled', 'cancelled', 1, 30]
  ]) {
    const reason = status === 'cancelled' ? 'user' : null
    frames.push(frame('transition', { from, to: status, reason, attempt, at }))
    frames.push(
      frame('snapshot-changed', {
        at,
        task: {
          id,
          kind: 'video',
          status,
          prevStatus: from,
          statusReason: status === 'cancelled' ? 'user' : null,
          createdAt: 10,
          enteredStatusAt: at,
          updatedAt: at,
          attempt,
          maxAttempts: 1,
          input: { ...input, options: { tags: ['first', 'second'] } },
          progress: status === 'cancelled' ? { bytesDownloaded: 1024 } : {}
        },
        projection: {
          id,
          url: input.url,
          type: 'video',
          internalStatus: status,
          status: publicStatus,
          statusReason: status === 'cancelled' ? 'user' : null,
          createdAt: 10,
          attempt,
          maxAttempts: 1,
          tags: ['first', 'second'],
          ...(status === 'queued' ? { subStatus: 'queued' } : {}),
          ...(status === 'cancelled'
            ? {
                completedAt: at,
                progress: { percent: 0, indeterminate: true, downloaded: '1.00KB' }
              }
            : {})
        }
      })
    )
    from = status
  }
  const snapshot = ({ body }) => ({ task: body.task })
  return { id, frames, input: { maxAttempts: 1, input }, snapshot }
}

it('rejects duplicate lifecycle transitions and snapshots delivered before their transition', () => {
  const { id, frames, input, snapshot } = lifecycleFixture()
  expect(automationLifecycle(frames, id, input, snapshot).finalSnapshot.task.status).toBe(
    'cancelled'
  )
  const cancelled = frames[5]
  expect(() => automationLifecycle([...frames, cancelled], id, input, snapshot)).toThrow(
    'ordered Automation SSE lifecycle'
  )
  expect(() =>
    automationLifecycle([...frames.slice(0, 5), frames[6], cancelled], id, input, snapshot)
  ).toThrow('ordered Automation SSE lifecycle')
})

it.each([
  [
    'duplicate connection',
    (frames) => frames.splice(1, 0, structuredClone(frames[0])),
    /connected frame/
  ],
  ['late connection', (frames) => frames.push(frames.shift()), /connected frame/],
  [
    'queued predecessor',
    (frames) => {
      frames[1].data.from = 'completed'
    },
    /queued predecessor/
  ],
  [
    'running snapshot task ID',
    (frames) => {
      frames[4].data.task.id = 'unrelated'
    },
    /snapshot task ID/
  ],
  [
    'queued snapshot projection ID',
    (frames) => {
      frames[2].data.projection.id = 'unrelated'
    },
    /queued snapshot payload/
  ],
  [
    'running projection status',
    (frames) => {
      frames[4].data.projection.internalStatus = 'queued'
    },
    /running snapshot payload/
  ],
  [
    'running public status',
    (frames) => {
      frames[4].data.projection.status = 'pending'
    },
    /running snapshot payload/
  ],
  [
    'missing queued public status',
    (frames) => {
      frames[2].data.projection.status = undefined
    },
    /queued snapshot payload/
  ],
  [
    'missing running input',
    (frames) => {
      frames[4].data.task.input = undefined
    },
    /snapshot input is present/
  ],
  [
    'running attempt reset to zero',
    (frames) => {
      frames[4].data.task.attempt = 0
    },
    /snapshot attempt/
  ],
  [
    'queued attempt advanced to one',
    (frames) => {
      frames[2].data.task.attempt = 1
    },
    /snapshot attempt/
  ],
  [
    'queued input kind',
    (frames) => {
      frames[2].data.task.input.kind = 'audio'
    },
    /snapshot input kind/
  ],
  [
    'running input URL',
    (frames) => {
      frames[4].data.task.input.url = 'http://127.0.0.1/unrelated.mp4'
    },
    /snapshot input URL/
  ],
  [
    'queued projection URL',
    (frames) => {
      frames[2].data.projection.url = 'http://127.0.0.1/unrelated.mp4'
    },
    /queued snapshot payload/
  ],
  [
    'running projection attempt',
    (frames) => {
      frames[4].data.projection.attempt = 0
    },
    /running snapshot payload/
  ],
  [
    'unexpected own key with undefined value',
    (frames) => {
      frames[2].data.projection.unexpected = undefined
    },
    /queued snapshot payload/
  ],
  [
    'running snapshot timestamp',
    (frames) => {
      frames[4].data.at++
    },
    /running snapshot payload/
  ],
  [
    'running projection tag ordering',
    (frames) => {
      frames[4].data.projection.tags.reverse()
    },
    /running snapshot payload/
  ],
  [
    'cancelled nested progress',
    (frames) => {
      frames[6].data.projection.progress.downloaded = '0B'
    },
    /cancelled snapshot payload/
  ],
  [
    'queued raw task kind with matching projection type',
    (frames) => {
      frames[2].data.task.kind = 'audio'
      frames[2].data.projection.type = 'audio'
    },
    /Automation SSE raw task kind/
  ],
  [
    'running raw and projected attempt limit',
    (frames) => {
      frames[4].data.task.maxAttempts = 2
      frames[4].data.projection.maxAttempts = 2
    },
    /Automation SSE raw task maxAttempts/
  ],
  [
    'missing queued raw previous status',
    (frames) => {
      Reflect.deleteProperty(frames[2].data.task, 'prevStatus')
    },
    /Automation SSE raw task previous status/
  ],
  [
    'missing running transition attempt',
    (frames) => {
      Reflect.deleteProperty(frames[3].data, 'attempt')
    },
    /Automation SSE running transition payload/
  ],
  [
    'cancelled transition reason',
    (frames) => {
      frames[5].data.reason = null
    },
    /Automation SSE cancelled transition payload/
  ],
  [
    'queued transition timestamp',
    (frames) => {
      frames[1].data.at += 1234
    },
    /Automation SSE queued transition payload/
  ],
  [
    'extra cancelled transition key',
    (frames) => {
      frames[5].data.unexpected = true
    },
    /Automation SSE cancelled transition payload/
  ],
  [
    'cancelled transition disguised as progress',
    (frames) => frames.push({ ...frames[5], event: 'progress' }),
    /event name/
  ]
])('rejects Automation SSE corruption in %s', (_label, mutate, message) => {
  const { id, frames, input, snapshot } = lifecycleFixture()
  expect(() => automationLifecycle(frames, id, input, snapshot)).not.toThrow()
  mutate(frames)
  expect(() => automationLifecycle(frames, id, input, snapshot)).toThrow(message)
})

async function replayCancellation(frames, id, stopAfterLifecycle) {
  const cancelRoute = 'slow-automation-cancel.mp4'
  const server = {
    url: 'http://127.0.0.1',
    requests: [{ path: `/${cancelRoute}`, method: 'GET' }]
  }
  const running = structuredClone(frames[4].data)
  running.task.progress.bytesDownloaded = 1024
  const replies = [
    ['add', { id }],
    ['get', running],
    ['cancel', {}],
    ['get', frames[6].data]
  ]
  await runDownloadsAutomationCases({
    client: {
      events: async () => ({
        frames,
        values: frames.map(({ data }) => data),
        close: async () => {},
        observedDisconnect: async () => true
      }),
      http: async (method, route, input) => {
        const [operation, body] = replies.shift()
        expect(method).toBe('POST')
        expect(route).toBe(`/automation/v1/${operation}`)
        if (operation === 'add') {
          expect(input.input.url).toBe(`${server.url}/${cancelRoute}`)
        } else {
          expect(input).toEqual({ id })
        }
        return { status: 200, body }
      }
    },
    server,
    alias: '/scratch/downloads',
    raw: [],
    record: async (name) => {
      if (name === 'http/automation/events/task-lifecycle') {
        throw stopAfterLifecycle
      }
    }
  })
}

it('compares the lifecycle against the cancellation admission', async () => {
  const { id, frames } = lifecycleFixture()
  const recorded = new Error('Reached the lifecycle comparison')
  await expect(replayCancellation(frames, id, recorded)).rejects.toBe(recorded)

  for (const index of [2, 4, 6]) {
    const { task, projection } = frames[index].data
    task.input.url = 'http://127.0.0.1/unrelated.mp4'
    projection.url = task.input.url
  }
  await expect(replayCancellation(frames, id, recorded)).rejects.toThrow(
    'Automation SSE snapshot input URL'
  )
})

it.each([
  [
    'queued raw kind',
    (frames) => {
      frames[2].data.task.kind = 'audio'
      frames[2].data.projection.type = 'audio'
    },
    'Automation SSE raw task kind'
  ],
  [
    'running attempt limit',
    (frames) => {
      frames[4].data.task.maxAttempts = 2
      frames[4].data.projection.maxAttempts = 2
    },
    'Automation SSE raw task maxAttempts'
  ],
  [
    'queued previous status',
    (frames) => {
      Reflect.deleteProperty(frames[2].data.task, 'prevStatus')
    },
    'Automation SSE raw task previous status'
  ],
  [
    'running transition attempt',
    (frames) => {
      Reflect.deleteProperty(frames[3].data, 'attempt')
    },
    'Automation SSE running transition payload'
  ],
  [
    'cancelled transition reason',
    (frames) => {
      frames[5].data.reason = null
    },
    'Automation SSE cancelled transition payload'
  ],
  [
    'queued transition timestamp',
    (frames) => {
      frames[1].data.at += 1234
    },
    'Automation SSE queued transition payload'
  ],
  [
    'cancelled transition key',
    (frames) => {
      frames[5].data.unexpected = true
    },
    'Automation SSE cancelled transition payload'
  ]
])(
  'rejects a corrupt raw task or transition in the Automation case: %s',
  async (_label, mutate, message) => {
    const { id, frames } = lifecycleFixture()
    mutate(frames)
    await expect(replayCancellation(frames, id, new Error('Reached comparison'))).rejects.toThrow(
      message
    )
  }
)

it.each([
  [2, 'url', 'http://127.0.0.1/unrelated.mp4'],
  [4, 'attempt', 0]
])('rejects a corrupt projection in Automation frame %i at %s', async (index, key, value) => {
  const { id, frames } = lifecycleFixture()
  const { task, projection } = frames[index].data
  projection[key] = value
  await expect(replayCancellation(frames, id, new Error('Reached comparison'))).rejects.toThrow(
    `Automation SSE ${task.status} snapshot payload`
  )
})

it('observes both endpoints closing a dedicated SSE transport', async () => {
  let released = false
  const server = createServer((req, res) => {
    req.once('close', () => {
      released = true
    })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('event: connected\ndata: {"ok":true}\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await openObservedEventStream(
      `http://127.0.0.1:${server.address().port}/events`,
      {}
    )
    const reader = response.body.getReader()
    expect((await reader.read()).done).toBe(false)
    // A close routine that merely resolves leaves the accepted response live.
    await expect(response.observedDisconnect()).rejects.toThrow('accepted server peer closed')
    expect(released).toBe(false)
    await reader.cancel()
    await expect(response.observedDisconnect()).resolves.toBe(true)
    expect(released).toBe(true)
  } finally {
    server.closeAllConnections()
    await promisify(server.close.bind(server))()
  }
}, 15_000)

const projectionBase = '01458e78'
const projectionSource = 'packages/task-queue/src/projection/index.ts'

// The archived phase-start projector, executed from Git rather than from the working tree.
async function archivedProjector() {
  const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
  const source = (
    await exec('git', ['show', `${projectionBase}:${projectionSource}`], { cwd: repoRoot })
  ).stdout
  const terminal = (
    await exec('git', ['show', `${projectionBase}:packages/task-queue/src/types.ts`], {
      cwd: repoRoot
    })
  ).stdout.match(/export const TERMINAL_STATUSES = .+;/)?.[0]
  expect(terminal).toBeDefined()
  const { code } = await transform(source, { loader: 'ts', format: 'esm' })
  const imported = 'import { TERMINAL_STATUSES } from "../types.js";'
  expect(code).toContain(imported)
  const located = code.replace(imported, terminal.replace(/<TaskStatus>/, ''))
  const cache = path.join(repoRoot, '.cache')
  await mkdir(cache, { recursive: true })
  const directory = await mkdtemp(path.join(cache, 'projection-base-'))
  const target = path.join(directory, 'projection.mjs')
  await writeFile(target, located)
  try {
    return (await import(pathToFileURL(target).href)).projectTaskToLegacy
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function projectionOutcome(project, task) {
  try {
    return ['return', JSON.parse(JSON.stringify(project(task)))]
  } catch (error) {
    // Engine messages name local variables, so the failure class is the compared outcome.
    return [error.constructor.name]
  }
}

it('matches the archived phase-start projector on malformed and clean tasks', async () => {
  const project = await archivedProjector()
  const { frames } = lifecycleFixture()
  const seed = frames[6].data.task
  const cases = [
    ['clean cancelled task', () => {}],
    [
      'explicit output directory with null file',
      (task) => {
        task.output = { filePath: null, outputDirectory: '/scratch' }
      }
    ],
    [
      'explicit output directory with omitted file',
      (task) => {
        task.output = { outputDirectory: '/scratch' }
      }
    ],
    [
      'social output directory with null file',
      (task) => {
        task.kind = 'social-media'
        task.output = { filePath: null, outputDirectory: '/scratch' }
      }
    ],
    [
      'social output directory with omitted file',
      (task) => {
        task.kind = 'social-media'
        task.output = { outputDirectory: '/scratch' }
      }
    ],
    [
      'social manifest output',
      (task) => {
        task.kind = 'social-media'
        task.progress = { collectionSummary: { images: 1, videos: 0, manifestPath: '/a/b/m.json' } }
        task.output = { filePath: '/a/b/m.json', outputDirectory: '/a' }
      }
    ],
    [
      'Windows output file',
      (task) => {
        task.output = { filePath: 'C:\\scratch\\file.mp4', size: 3 }
      }
    ],
    [
      'inherited status name',
      (task) => {
        task.status = 'constructor'
      }
    ],
    [
      'inherited status method',
      (task) => {
        task.status = 'toString'
      }
    ]
  ]
  for (const [label, change] of cases) {
    const task = structuredClone(seed)
    change(task)
    expect(projectionOutcome(phaseStartProjection, task), label).toStrictEqual(
      projectionOutcome(project, task)
    )
  }
  const malformed = structuredClone(seed)
  malformed.output = { outputDirectory: '/scratch' }
  expect(projectionOutcome(project, malformed)).toStrictEqual(['TypeError'])
  const inherited = structuredClone(seed)
  inherited.status = 'constructor'
  expect(projectionOutcome(project, inherited)[1].status).toBe('constructor')
})
