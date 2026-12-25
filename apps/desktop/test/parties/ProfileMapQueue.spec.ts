import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import type { OnlyFansCommand } from '@vidbee/downloader-core/onlyfans-profile'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import { vi } from 'vitest'
import {
  linkedMapAccounts,
  type MapEngine,
  makeMapQueuePort
} from '../../src/main/lib/legacy/PartyMapQueue.driver'
import {
  type MapQueuePort,
  type MapSource,
  makePartyMapQueue,
  type PartyMapQueue
} from '../../src/main/lib/parties/PartyMapQueue'
import {
  CheckpointProblem,
  type MapAccount,
  MapProblem
} from '../../src/main/lib/parties/PartyMapQueue.model'
import type { MapQueueChange } from '../../src/shared/PartyMapQueue.model'

const party = vi.hoisted(() => ({ profiles: vi.fn(), requireParty: vi.fn() }))
vi.mock('../../src/main/lib/download-facade', () => ({ downloadEngine: {} }))
vi.mock('../../src/main/lib/parties/PartyHost.entry', () => ({
  withPartyHost: (run: (host: unknown) => unknown) =>
    run({ read: (use: (app: unknown) => unknown) => use({ directory: party }) })
}))

const accounts: MapAccount[] = Array.from({ length: 250 }, (_, index) => ({
  url: `https://www.instagram.com/user.${index}/`,
  name: `user ${index}`,
  site: 'instagram'
}))
const failed = (message: string) => MapProblem.make({ code: 'failed', state: null, message })

type Step = (account: MapAccount, wanted: () => Promise<boolean>) => Promise<unknown>
/** A category of every account. A step returning true asks for a download after all maps. */
const step = (key: string, run: Step) => ({ key, run })

const memory = (value: string | null = null) => {
  const file = {
    value,
    aside: null as string | null,
    broken: false,
    unreadable: false,
    /** Holds writes back until it resolves. */
    slow: undefined as Promise<void> | undefined
  }
  const store: MapQueuePort['store'] = {
    read: Effect.suspend(() =>
      file.unreadable ? Effect.fail(CheckpointProblem.make({})) : Effect.succeed(file.value)
    ),
    setAside: Effect.sync(() => {
      file.aside = file.value
      file.value = null
    }),
    write: (text) =>
      Effect.gen(function* () {
        const { slow } = file
        if (slow !== undefined) {
          yield* Effect.promise(() => slow)
        }
        if (file.broken) {
          return yield* CheckpointProblem.make({})
        }
        file.value = text
      })
  }
  return { file, store }
}
const saved = (file: { value: string | null }) => JSON.parse(file.value ?? 'null')

const open = (
  steps: ReturnType<typeof step>[],
  options: Partial<MapQueuePort> & { readonly linked?: MapAccount[] } = {}
) =>
  makePartyMapQueue({
    canMap: () => Effect.succeed(true),
    accounts: () => Effect.succeed(options.linked ?? accounts.slice(0, 1)),
    closing: () => false,
    describe: (_url, key) => ({ category: key, labelKey: `label.${key}` }),
    download: () => Effect.void,
    sources: (account) =>
      Stream.fromIterable(
        steps.map(
          ({ key, run }): MapSource => ({
            category: key,
            key,
            labelKey: `label.${key}`,
            map: (wanted) =>
              Effect.callback((resume) => {
                const settled = run(account, () => Effect.runPromise(wanted)).then(
                  (later) => resume(Effect.succeed(later === true)),
                  (error: unknown) =>
                    resume(Effect.fail(error instanceof MapProblem ? error : failed(String(error))))
                )
                return Effect.promise(() => settled)
              })
          })
        )
      ),
    store: memory().store,
    ...options
  })
const send = (queue: PartyMapQueue, input: MapQueueChange) =>
  Effect.runPromise(queue.control(input))
const view = async (queue: PartyMapQueue) => (await Effect.runPromise(queue.status)).queue
const reaches = (queue: PartyMapQueue, phase: string) =>
  vi.waitFor(async () => expect((await view(queue))?.phase).toBe(phase), {
    interval: 5,
    timeout: 5000
  })
const startParty = { action: 'start', partyId: 'party-1' } as const

describe('one shared mapping queue', () => {
  it('checks retirement between mapping, automatic downloads and later categories', async () => {
    let live = true
    const answers: boolean[] = []
    const later = vi.fn(async () => true)
    const download = vi.fn(() => Effect.void)
    const queue = open(
      [
        step('posts', async (_account, wanted) => {
          answers.push(await wanted())
          live = false
          answers.push(await wanted())
          return true
        }),
        step('stories', later)
      ],
      { canMap: () => Effect.succeed(live), download }
    )
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect(answers).toEqual([true, false])
    expect(later).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('maps a large party one source at a time and keeps going after a failure', async () => {
    let active = 0
    let peak = 0
    const map = vi.fn(async () => {
      active += 1
      peak = Math.max(peak, active)
      await Promise.resolve()
      active -= 1
    })
    const queue = open(
      [
        step('posts', async (account) => {
          await map()
          if (account.name === 'user 5') {
            throw failed('403 for https://example.test/api?token=abc123')
          }
        }),
        step('stories', map)
      ],
      { linked: accounts }
    )
    expect(await send(queue, startParty)).toMatchObject({
      accepted: true,
      queue: { partyId: 'party-1', url: null, phase: 'loading' }
    })
    // Nothing follows the run here, just like after the window is closed.
    await reaches(queue, 'finished')
    expect(await view(queue)).toMatchObject({
      total: 250,
      processed: 250,
      current: null,
      errorCount: 1,
      errors: [
        {
          code: 'failed',
          message: '403 for https://example.test/api?token: <redacted>',
          label: {
            account: 'user 5',
            site: 'instagram',
            category: 'posts',
            labelKey: 'label.posts'
          }
        }
      ]
    })
    expect(peak).toBe(1)
    expect(map).toHaveBeenCalledTimes(500)
  })

  it('accepts one of two starts that arrive together and refuses others while it runs', async () => {
    const release = Promise.withResolvers<void>()
    const map = vi.fn(() => release.promise)
    const queue = open([step('posts', map)])
    const url = 'https://www.instagram.com/another/'
    const answers = await Promise.all([
      send(queue, startParty),
      send(queue, { action: 'start', url })
    ])
    expect(answers.map(({ accepted }) => accepted)).toEqual([true, false])
    expect(answers[1].queue).toMatchObject({ partyId: 'party-1', url: null })
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    expect((await send(queue, { action: 'resume' })).accepted).toBe(false)
    expect((await send(queue, { action: 'retry' })).accepted).toBe(false)

    const pauses = await Promise.all([
      send(queue, { action: 'pause' }),
      send(queue, { action: 'pause' })
    ])
    expect(pauses.map(({ accepted }) => accepted)).toEqual([true, false])
    expect(pauses[0].queue?.stopping).toBe(true)
    release.resolve()
    await reaches(queue, 'paused')
    // A paused run keeps its place until someone resumes or discards it.
    expect((await send(queue, { action: 'start', url })).accepted).toBe(false)
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    expect((await send(queue, { action: 'start', url })).queue).toMatchObject({ url })
    await reaches(queue, 'finished')
  })

  it('changes only the run that a request names', async () => {
    const release = Promise.withResolvers<void>()
    const url = 'https://www.instagram.com/another/'
    const { file, store } = memory()
    const map = vi.fn(async (account: MapAccount) => {
      if (account.url !== url) {
        throw failed('Login required')
      }
      await release.promise
    })
    const queue = open([step('posts', map), step('stories', map)], { store })
    const first = (await send(queue, startParty)).queue?.runId
    await reaches(queue, 'finished')
    // The window still shows the first run when an agent starts another one.
    const second = (await send(queue, { action: 'start', url })).queue?.runId
    expect(second).not.toBe(first)
    await vi.waitFor(() => expect(map).toHaveBeenCalledTimes(3))
    const refused = async (action: 'pause' | 'resume' | 'retry' | 'cancel') =>
      expect(await send(queue, { action, runId: first })).toMatchObject({
        accepted: false,
        queue: { runId: second, url, stopping: false }
      })
    await refused('pause')
    await refused('cancel')
    expect(saved(file).batch).toMatchObject({ url })

    expect((await send(queue, { action: 'pause', runId: second })).accepted).toBe(true)
    release.resolve()
    await reaches(queue, 'paused')
    await refused('resume')
    await refused('cancel')
    expect((await send(queue, { action: 'resume', runId: second })).queue?.runId).toBe(second)
    await reaches(queue, 'finished')
    expect(await send(queue, { action: 'cancel', runId: second })).toMatchObject({
      accepted: true,
      queue: null
    })
    expect((await send(queue, { action: 'cancel', runId: second })).accepted).toBe(false)
  })

  it('refuses a cancel that waits behind the start of another run', async () => {
    const { file, store } = memory()
    const release = Promise.withResolvers<void>()
    const map = vi.fn().mockRejectedValueOnce(failed('Offline')).mockReturnValue(release.promise)
    const queue = open([step('posts', map)], { store })
    const first = (await send(queue, startParty)).queue?.runId
    await reaches(queue, 'finished')
    const write = Promise.withResolvers<void>()
    file.slow = write.promise
    // The slow write of the choice keeps both later requests waiting.
    const answers = Promise.all([
      send(queue, { action: 'autoDownload', enabled: false }),
      send(queue, { action: 'start', partyId: 'party-2' }),
      send(queue, { action: 'cancel', runId: first })
    ])
    write.resolve()
    const [, started, cancelled] = await answers
    expect(started).toMatchObject({ accepted: true, queue: { partyId: 'party-2' } })
    expect(cancelled).toMatchObject({
      accepted: false,
      queue: { runId: started.queue?.runId, stopping: false }
    })
    release.resolve()
    await reaches(queue, 'finished')
  })

  it('settles a run that is paused before its first step', async () => {
    const map = vi.fn(async () => undefined)
    const queue = open([step('posts', map)])
    await Promise.all([send(queue, startParty), send(queue, { action: 'pause' })])
    await reaches(queue, 'paused')
    expect(map).not.toHaveBeenCalled()
    expect((await send(queue, { action: 'resume' })).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledOnce()
  })

  it('keeps its slot during cancellation and drops the remaining work', async () => {
    const release = Promise.withResolvers<void>()
    const map = vi.fn(() => release.promise)
    const { file, store } = memory()
    const queue = open([step('posts', map)], { linked: accounts, store })
    await send(queue, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    // A restart from here on no longer brings the run back.
    expect(saved(file).batch).toBeNull()
    expect((await send(queue, { action: 'start', partyId: 'party-2' })).accepted).toBe(false)
    expect((await view(queue))?.stopping).toBe(true)
    release.resolve()
    await reaches(queue, 'cancelled')
    expect(await view(queue)).toMatchObject({ partyId: 'party-1', errorCount: 0, stopping: false })
    expect(map).toHaveBeenCalledOnce()
    expect(await view(open([], { store }))).toBeNull()
  })

  it('discards a run that was cancelled after a failure, but does not retry it', async () => {
    const release = Promise.withResolvers<void>()
    const held = vi.fn(() => release.promise)
    const queue = open([
      step('posts', () =>
        Promise.reject(failed('Failed to parse: http://alice:s3cr/et@media.example.test:99999'))
      ),
      step('stories', held)
    ])
    await send(queue, startParty)
    await vi.waitFor(() => expect(held).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    release.resolve()
    await reaches(queue, 'cancelled')
    expect(await view(queue)).toMatchObject({
      stopping: false,
      errorCount: 1,
      errors: [{ message: 'Failed to parse: http://<redacted>@media.example.test:99999' }]
    })
    expect(await send(queue, { action: 'retry' })).toMatchObject({
      accepted: false,
      queue: { phase: 'cancelled' }
    })
    expect(await send(queue, { action: 'cancel' })).toMatchObject({ accepted: true, queue: null })
  })

  it('reads the shared download choice while a run is active', async () => {
    const release = Promise.withResolvers<void>()
    const download = vi.fn(() => Effect.void)
    const map = vi.fn(async () => {
      await release.promise
      return true
    })
    const { file, store } = memory()
    const queue = open([step('posts', map)], { download, store })
    await send(queue, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    expect(await send(queue, { action: 'autoDownload', enabled: false })).toMatchObject({
      accepted: true,
      autoDownload: false
    })
    release.resolve()
    await reaches(queue, 'finished')
    expect(download).not.toHaveBeenCalled()
    expect(saved(file)).toMatchObject({ autoDownload: false, batch: null })
    expect((await Effect.runPromise(open([], { store }).status)).autoDownload).toBe(false)
  })

  it('names the reason when the accounts of a party cannot be read, and forgets it once they can', async () => {
    let broken = true
    const map = vi.fn(async () => undefined)
    const { file, store } = memory()
    const queue = open([step('posts', map)], {
      store,
      accounts: () =>
        broken
          ? Effect.fail(MapProblem.make({ code: 'failed', state: 'recovery', message: null }))
          : Effect.succeed(accounts.slice(0, 1))
    })
    await send(queue, startParty)
    await reaches(queue, 'paused')
    expect((await view(queue))?.errors).toMatchObject([
      { label: null, code: 'failed', state: 'recovery' }
    ])
    await send(queue, { action: 'resume' })
    await reaches(queue, 'paused')
    expect((await view(queue))?.errorCount).toBe(1)
    broken = false
    await send(queue, { action: 'resume' })
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledOnce()
    expect(await view(queue)).toMatchObject({ processed: 1, errorCount: 0, errors: [] })
    expect(saved(file).batch).toBeNull()
    expect(await view(open([], { store }))).toBeNull()
  })

  it('cancels a run that ends while the cancellation is being saved', async () => {
    const { file, store } = memory()
    const map = vi.fn(async () => undefined)
    const write = Promise.withResolvers<void>()
    const queue = open([step('posts', map)], {
      store: {
        ...store,
        write: (text) => {
          // The last write of a run drops its batch.
          if (saved({ value: text }).batch === null) {
            file.slow = write.promise
          }
          return store.write(text)
        }
      }
    })
    await send(queue, startParty)
    await vi.waitFor(() => expect(file.slow).toBeDefined())
    const cancelled = send(queue, { action: 'cancel' })
    write.resolve()
    expect(await cancelled).toMatchObject({ accepted: true, queue: null })
    expect(saved(file).batch).toBeNull()
    expect((await send(queue, startParty)).accepted).toBe(true)
    await reaches(queue, 'finished')
  })

  it('says when the download choice could not be saved, and uses it until then', async () => {
    const { file, store } = memory()
    const queue = open([], { store })
    file.broken = true
    await expect(send(queue, { action: 'autoDownload', enabled: false })).rejects.toMatchObject({
      code: 'unavailable'
    })
    expect((await Effect.runPromise(queue.status)).autoDownload).toBe(false)
    file.broken = false
    expect(await send(queue, { action: 'autoDownload', enabled: false })).toMatchObject({
      accepted: true,
      autoDownload: false
    })
    expect(saved(file).autoDownload).toBe(false)
  })
})

describe('the checkpoint of a run', () => {
  it('restores a 63-account run as paused and resumes inside the third account', async () => {
    const { file, store } = memory()
    const calls: string[] = []
    const release = Promise.withResolvers<void>()
    const run =
      (key: string): Step =>
      async ({ name }, wanted) => {
        calls.push(name + key)
        expect(await wanted()).toBe(false)
        if (calls.length === 6) {
          await release.promise
        }
      }
    const make = () =>
      open([step('posts', run('posts')), step('stories', run('stories'))], {
        linked: accounts.slice(0, 63),
        store
      })
    const first = make()
    await send(first, { action: 'autoDownload', enabled: false })
    await send(first, startParty)
    await vi.waitFor(() => expect(calls).toHaveLength(6))
    const checkpoint = file.value
    await send(first, { action: 'pause' })
    release.resolve()
    await reaches(first, 'paused')
    file.value = checkpoint
    const next = make()
    expect(await view(next)).toMatchObject({
      partyId: 'party-1',
      phase: 'paused',
      processed: 2,
      total: 63
    })
    expect(calls).toHaveLength(6)
    expect((await send(next, { action: 'resume' })).accepted).toBe(true)
    await reaches(next, 'finished')
    expect(calls.slice(4, 8)).toEqual([
      'user 2posts',
      'user 2stories',
      'user 2stories',
      'user 3posts'
    ])
    expect(calls).toHaveLength(127)
    expect(saved(file).batch).toBeNull()
  })

  it('gives a restored run a new id and refuses the one from before the restart', async () => {
    const { file, store } = memory()
    let broken = true
    const map = vi.fn(async () => {
      if (broken) {
        throw failed('Login required')
      }
    })
    const make = () => open([step('posts', map)], { store })
    const first = make()
    const before = (await send(first, startParty)).queue?.runId
    await reaches(first, 'finished')
    broken = false
    const checkpoint = file.value
    expect(checkpoint).not.toContain(before)

    // The old id is refused also when it arrives before anything else has read the checkpoint.
    const second = make()
    const answer = await send(second, { action: 'cancel', runId: before })
    expect(answer).toMatchObject({ accepted: false, queue: { partyId: 'party-1', errorCount: 1 } })
    expect(file.value).toBe(checkpoint)
    const after = answer.queue?.runId
    expect((await view(second))?.runId).toBe(after)
    expect((await send(second, { action: 'retry', runId: after })).accepted).toBe(true)
    await vi.waitFor(async () =>
      expect(await view(second)).toMatchObject({ runId: after, phase: 'finished', errorCount: 0 })
    )
  })

  it('leaves a paused run behind when the application quits during a map', async () => {
    const { store } = memory()
    let closing = false
    let hold = true
    const blocked = Promise.withResolvers<void>()
    const map = vi.fn(async () => {
      if (hold) {
        await blocked.promise
        // The mapper was stopped by the shutdown, so its answer is no result.
        throw failed('Mapper stopped')
      }
    })
    const make = () =>
      open([step('posts', map), step('stories', map)], { closing: () => closing, store })
    const first = make()
    await send(first, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    closing = true
    blocked.resolve()
    await Effect.runPromise(first.stop)
    expect((await send(first, { action: 'resume' })).accepted).toBe(false)
    closing = false
    hold = false
    const second = make()
    expect(await view(second)).toMatchObject({ phase: 'paused', processed: 0, errorCount: 0 })
    await send(second, { action: 'resume' })
    await reaches(second, 'finished')
    expect(map).toHaveBeenCalledTimes(3)
    expect((await view(second))?.errorCount).toBe(0)
  })

  it('does not hold up a quit when a mapper keeps its profile', async () => {
    const { file, store } = memory()
    const map = vi.fn(() => new Promise(() => undefined))
    const queue = open([step('posts', map)], { store })
    await send(queue, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    const since = Date.now()
    await Effect.runPromise(queue.stop)
    expect(Date.now() - since).toBeLessThan(5000)
    expect(saved(file).batch.entries).toHaveLength(1)
  })

  it('retries only failed sources after a restart and keeps the original download choice', async () => {
    const { file, store } = memory()
    const calls: string[] = []
    const run =
      (key: string): Step =>
      async (_account, wanted) => {
        calls.push(key)
        expect(await wanted()).toBe(false)
        if (calls.length === 1) {
          throw failed('private provider detail')
        }
      }
    const make = () =>
      open([step('posts', run('posts')), step('stories', run('stories'))], { store })
    const first = make()
    await send(first, { action: 'autoDownload', enabled: false })
    await send(first, startParty)
    await reaches(first, 'finished')
    expect(file.value).not.toContain('private provider detail')
    const second = make()
    expect(await view(second)).toMatchObject({
      phase: 'finished',
      errors: [{ code: 'previousFailure', label: { account: 'user 0', category: 'posts' } }]
    })
    await send(second, { action: 'autoDownload', enabled: true })
    expect((await send(second, { action: 'retry' })).accepted).toBe(true)
    await vi.waitFor(async () =>
      expect(await view(second)).toMatchObject({ phase: 'finished', errorCount: 0 })
    )
    expect(calls).toEqual(['posts', 'stories', 'posts'])
    expect(saved(file).batch).toBeNull()
  })

  it('keeps waiting downloads across restarts and retries them without mapping again', async () => {
    const { file, store } = memory()
    const release = Promise.withResolvers<void>()
    const map = vi.fn(async () => true)
    const attempts: unknown[][] = []
    const download: MapQueuePort['download'] = (account, key) =>
      Effect.callback((resume) => {
        attempts.push([account, key])
        if (attempts.length === 1) {
          const settled = release.promise.then(() => resume(Effect.void))
          return Effect.promise(() => settled)
        }
        resume(attempts.length === 2 ? Effect.fail(failed('busy')) : Effect.void)
        return undefined
      })
    const make = () => open([step('chat', map)], { download, store })
    const url = 'https://onlyfans.com/fixture'
    const first = make()
    await send(first, { action: 'start', url, destination: '/fixture' })
    await vi.waitFor(() => expect(attempts).toHaveLength(1))
    expect((await view(first))?.phase).toBe('downloading')
    await send(first, { action: 'pause' })
    release.resolve()
    await reaches(first, 'paused')
    const second = make()
    expect(await view(second)).toMatchObject({ url, phase: 'paused' })
    await send(second, { action: 'resume' })
    await reaches(second, 'finished')
    expect((await view(second))?.errors).toMatchObject([
      { code: 'downloadFailed', label: { category: 'chat' }, message: 'busy' }
    ])
    const third = make()
    await send(third, { action: 'retry' })
    await vi.waitFor(async () =>
      expect(await view(third)).toMatchObject({ phase: 'finished', errorCount: 0 })
    )
    expect(attempts).toHaveLength(3)
    expect(attempts[2]).toEqual([{ url, name: url, site: null, destination: '/fixture' }, 'chat'])
    expect(map).toHaveBeenCalledOnce()
    expect(saved(file).batch).toBeNull()
  })

  it('sets a corrupt checkpoint aside and maps nothing until it is discarded', async () => {
    const { file, store } = memory('{broken')
    const map = vi.fn(async () => undefined)
    const queue = open([step('posts', map)], { store })
    expect(await Effect.runPromise(queue.status)).toMatchObject({
      autoDownload: true,
      queue: { partyId: null, url: null, phase: 'paused', problem: 'invalid' }
    })
    expect(file.aside).toBe('{broken')
    expect((await send(queue, startParty)).accepted).toBe(false)
    expect((await send(queue, { action: 'resume' })).accepted).toBe(false)
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    expect((await send(queue, startParty)).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledOnce()
  })

  it('keeps the download choice of a checkpoint whose run is unreadable', async () => {
    const { store } = memory('{"version":1,"autoDownload":false,"batch":{"entries":7}}')
    const status = await Effect.runPromise(open([], { store }).status)
    expect(status).toMatchObject({ autoDownload: false, queue: { problem: 'invalid' } })
    // The unreadable file is out of the way now, so the choice must be in the new one.
    expect(await Effect.runPromise(open([], { store }).status)).toEqual({
      autoDownload: false,
      queue: null
    })
  })

  it('leaves a checkpoint alone that cannot be read for a moment', async () => {
    const entry = { complete: false, done: [], failed: [], pending: [] }
    const value = JSON.stringify({
      version: 1,
      autoDownload: false,
      batch: {
        partyId: 'party-1',
        url: null,
        enabled: false,
        entries: [{ ...entry, account: accounts[0] }]
      }
    })
    const { file, store } = memory(value)
    file.unreadable = true
    const queue = open([], { store })
    await expect(Effect.runPromise(queue.status)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(send(queue, startParty)).rejects.toMatchObject({ code: 'unavailable' })
    expect(file).toMatchObject({ value, aside: null })
    file.unreadable = false
    expect(await Effect.runPromise(queue.status)).toMatchObject({
      autoDownload: false,
      queue: { partyId: 'party-1', phase: 'paused', problem: null }
    })
  })

  it('stops before the next mapper when progress cannot be saved', async () => {
    const { file, store } = memory()
    file.broken = true
    const map = vi.fn(async () => undefined)
    const queue = open([step('posts', map)], { store })
    await send(queue, startParty)
    await vi.waitFor(async () =>
      expect(await view(queue)).toMatchObject({ phase: 'paused', problem: 'storageError' })
    )
    expect(map).not.toHaveBeenCalled()
    file.broken = false
    await send(queue, { action: 'resume' })
    await reaches(queue, 'finished')
    expect(await view(queue)).toMatchObject({ problem: null, errorCount: 0 })
  })
})

describe('the hand-over from the window', () => {
  const batch = JSON.stringify({
    version: 1,
    scope: 'party:party-1',
    enabled: true,
    entries: [
      {
        account: { url: accounts[0].url, label: 'user · 0 · Instagram' },
        complete: false,
        done: ['posts'],
        failed: [{ key: 'reels', label: 'user · 0 · Instagram · Reels' }],
        pending: []
      }
    ]
  })

  it('accepts the saved run once and continues it', async () => {
    const { store } = memory()
    const calls: string[] = []
    const run = (key: string) => step(key, async () => calls.push(key))
    const queue = open([run('posts'), run('reels'), run('stories')], { store })
    const answers = await Promise.all([
      send(queue, { action: 'import', batch, autoDownload: false }),
      send(queue, { action: 'import', batch, autoDownload: true })
    ])
    expect(answers.map(({ accepted }) => accepted)).toEqual([true, false])
    expect(answers[1]).toMatchObject({
      autoDownload: false,
      queue: {
        partyId: 'party-1',
        phase: 'paused',
        errors: [
          {
            code: 'previousFailure',
            label: { account: 'user · 0', site: 'instagram', category: 'reels' }
          }
        ]
      }
    })
    const restarted = open([run('posts'), run('reels'), run('stories')], { store })
    expect((await send(restarted, { action: 'import', batch })).accepted).toBe(false)
    await send(restarted, { action: 'resume' })
    await reaches(restarted, 'finished')
    expect(calls).toEqual(['stories'])
  })

  it('takes the download choice also when an agent has already started a run', async () => {
    const { file, store } = memory()
    const release = Promise.withResolvers<void>()
    const download = vi.fn(() => Effect.void)
    const map = vi.fn(async () => {
      await release.promise
      return true
    })
    const queue = open([step('posts', map)], { download, store })
    await send(queue, { action: 'start', partyId: 'party-2' })
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    file.broken = true
    await expect(
      send(queue, { action: 'import', batch, autoDownload: false })
    ).rejects.toMatchObject({ code: 'unavailable' })
    expect(await Effect.runPromise(queue.status)).toMatchObject({
      autoDownload: true,
      queue: { partyId: 'party-2', phase: 'mapping' }
    })
    file.broken = false
    expect(await send(queue, { action: 'import', batch, autoDownload: false })).toMatchObject({
      accepted: true,
      autoDownload: false,
      queue: { partyId: 'party-2', phase: 'mapping' }
    })
    release.resolve()
    await reaches(queue, 'finished')
    expect(download).not.toHaveBeenCalled()
    expect(saved(file)).toMatchObject({ autoDownload: false, batch: null })
  })

  it('takes the saved run beside a choice that was made first', async () => {
    const queue = open([])
    await send(queue, { action: 'autoDownload', enabled: false })
    expect(await send(queue, { action: 'import', batch, autoDownload: true })).toMatchObject({
      accepted: true,
      autoDownload: false,
      queue: { partyId: 'party-1', phase: 'paused' }
    })
  })

  it('leaves the run with the window when it cannot be saved, and reports an unreadable one', async () => {
    const { file, store } = memory()
    file.broken = true
    const queue = open([], { store })
    await expect(send(queue, { action: 'import', batch })).rejects.toMatchObject({
      code: 'unavailable'
    })
    expect(await view(queue)).toBeNull()
    file.broken = false
    expect(await send(queue, { action: 'import', batch: '{broken' })).toMatchObject({
      accepted: true,
      queue: { phase: 'paused', problem: 'invalid' }
    })
  })

  it('does not blame an earlier run of an agent for an unreadable one of the window', async () => {
    const queue = open([step('posts', async () => undefined)])
    await send(queue, { action: 'start', partyId: 'party-2' })
    await reaches(queue, 'finished')
    const earlier = (await view(queue))?.runId
    const { queue: unreadable } = await send(queue, { action: 'import', batch: '{broken' })
    expect(unreadable).toMatchObject({
      partyId: null,
      phase: 'paused',
      problem: 'invalid',
      total: 0
    })
    expect((await send(queue, { action: 'cancel', runId: earlier })).accepted).toBe(false)
    expect((await send(queue, { action: 'cancel', runId: unreadable?.runId })).queue).toBeNull()
  })
})

describe('the sites of the queue', () => {
  const folders: string[] = []
  const engine = {
    cancelMappingJob: vi.fn(),
    downloadFanslyProfile: vi.fn(),
    downloadOnlyFansProfile: vi.fn(),
    downloadSocialProfileItems: vi.fn(),
    fanslyProfileCommand: vi.fn(),
    getActiveDownloads: vi.fn(),
    getSocialProfile: vi.fn(),
    inspectInstagramProfile: vi.fn(),
    listMappingJobs: vi.fn(),
    mapSocialProfile: vi.fn(),
    onlyFansProfileCommand: vi.fn(),
    startInstagramProfileDownload: vi.fn()
  }
  const history = vi.fn((): { url: string; status: string }[] => [])
  const openDesktop = async () => {
    const folder = await mkdtemp(join(tmpdir(), 'vidbee-map-queue-'))
    folders.push(folder)
    const file = join(folder, 'map-queue.json')
    const queue = makePartyMapQueue(
      makeMapQueuePort({
        canMap: () => Effect.succeed(true),
        accounts: () => Effect.succeed([]),
        closing: () => false,
        engine: engine as unknown as MapEngine,
        file,
        history,
        pollMs: 5
      })
    )
    return { file, folder, queue }
  }
  afterEach(async () => {
    for (const mock of Object.values(engine)) {
      mock.mockReset()
    }
    history.mockReset().mockReturnValue([])
    for (const folder of folders.splice(0)) {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('maps every Instagram category and downloads successful categories only', async () => {
    engine.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      categories: [
        {
          category,
          state: category === 'stories' ? 'auth-required' : 'ready',
          errorCode: category === 'stories' ? 'auth-required' : undefined,
          mappedAt: Date.now(),
          items: [{ id: '1' }]
        }
      ],
      inspectionId: category
    }))
    engine.startInstagramProfileDownload.mockResolvedValue({ tasks: [] })
    const url = 'https://www.instagram.com/sample/'
    const { file, folder, queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/sample' })
    await reaches(queue, 'finished')
    expect(engine.inspectInstagramProfile.mock.calls).toEqual(
      ['highlights', 'posts', 'reels', 'tagged', 'stories'].map((category) => [url, [category]])
    )
    expect(engine.startInstagramProfileDownload).toHaveBeenCalledTimes(4)
    expect(engine.startInstagramProfileDownload).toHaveBeenCalledWith({
      categories: ['posts'],
      customDownloadPath: '/sample',
      newOnly: true,
      inspectionId: 'posts'
    })
    expect((await view(queue))?.errors).toMatchObject([
      {
        code: 'authRequired',
        label: { category: 'stories', labelKey: 'instagramProfile.categories.stories' }
      }
    ])
    // The failed category stays in the checkpoint file, and no temporary file is left.
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1, batch: { url } })
    expect(await readdir(folder)).toEqual(['map-queue.json'])
  })

  it('queues nothing after an Instagram map while automatic downloads are off', async () => {
    engine.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      categories: [{ category, state: 'ready', mappedAt: Date.now(), items: [{ id: '1' }] }],
      inspectionId: category
    }))
    const { queue } = await openDesktop()
    await send(queue, { action: 'autoDownload', enabled: false })
    await send(queue, { action: 'start', url: 'https://www.instagram.com/sample/' })
    await reaches(queue, 'finished')
    expect(engine.inspectInstagramProfile).toHaveBeenCalledTimes(5)
    expect(engine.startInstagramProfileDownload).not.toHaveBeenCalled()
  })

  it('cancels an admitted Instagram job by ID and dispatches no further categories', async () => {
    const url = 'https://www.instagram.com/stop_me/'
    const request = Promise.withResolvers<unknown>()
    engine.inspectInstagramProfile.mockReturnValue(request.promise)
    engine.listMappingJobs.mockReturnValue([
      { id: 'instagram-cancel', mapper: 'instagram', profileUrl: url, category: 'highlights' }
    ])
    engine.cancelMappingJob.mockImplementation(async () => {
      request.resolve({ categories: [{ category: 'highlights', state: 'cancelled' }] })
      return true
    })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await vi.waitFor(() => expect(engine.inspectInstagramProfile).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    await reaches(queue, 'cancelled')
    expect(engine.cancelMappingJob).toHaveBeenCalledWith('instagram-cancel')
    expect(engine.inspectInstagramProfile).toHaveBeenCalledOnce()
    expect(engine.startInstagramProfileDownload).not.toHaveBeenCalled()
  })

  it('waits for a queued social category and cancels the actual mapper job', async () => {
    const url = 'https://x.com/sample'
    engine.mapSocialProfile.mockImplementation((_url, category) => {
      engine.listMappingJobs.mockReturnValue([
        { id: 'queued-source', mapper: 'social', profileUrl: url, category }
      ])
      return { profileUrl: url }
    })
    engine.cancelMappingJob.mockImplementation(async () => {
      engine.listMappingJobs.mockReturnValue([])
      return true
    })
    engine.getSocialProfile.mockReturnValue({ profileUrl: url, categories: {} })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await vi.waitFor(() => expect(engine.listMappingJobs).toHaveBeenCalled())
    await send(queue, { action: 'cancel' })
    await reaches(queue, 'cancelled')
    expect(engine.cancelMappingJob).toHaveBeenCalledWith('queued-source')
    expect(engine.mapSocialProfile).toHaveBeenCalledOnce()
  })

  it('downloads the new posts of a social map and skips what the download list holds', async () => {
    const url = 'https://x.com/sample'
    const item = (id: string) => ({ id, url: `${url}/status/${id}`, downloaded: false })
    engine.listMappingJobs.mockReturnValue([])
    engine.mapSocialProfile.mockReturnValue({ profileUrl: url })
    engine.getSocialProfile.mockImplementation(() => {
      const category = engine.mapSocialProfile.mock.lastCall?.[1]
      const items = category === 'media' ? ['1', '2', '3', '4'].map(item) : []
      return { profileUrl: url, categories: { [category]: { state: 'complete', items } } }
    })
    history.mockReturnValue([
      { url: item('1').url, status: 'completed' },
      { url: item('2').url, status: 'error' }
    ])
    engine.getActiveDownloads.mockReturnValue([{ url: item('3').url, status: 'pending' }])
    engine.downloadSocialProfileItems.mockResolvedValue({ count: 2 })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/sample' })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toEqual([])
    expect(engine.downloadSocialProfileItems).toHaveBeenCalledExactlyOnceWith(
      url,
      'media',
      ['2', '4'],
      '/sample'
    )
  })

  it('tells a download that did not start apart from a map that failed', async () => {
    const url = 'https://x.com/sample'
    const item = { id: '1', url: `${url}/status/1`, downloaded: false }
    engine.listMappingJobs.mockReturnValue([])
    engine.mapSocialProfile.mockReturnValue({ profileUrl: url })
    engine.getSocialProfile.mockImplementation(() => {
      const category = engine.mapSocialProfile.mock.lastCall?.[1]
      const state = category === 'media' ? 'complete' : 'partial'
      return { profileUrl: url, categories: { [category]: { state, items: [item] } } }
    })
    engine.getActiveDownloads.mockReturnValue([])
    engine.downloadSocialProfileItems.mockRejectedValue(new Error('The folder is gone'))
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    const errors = (await view(queue))?.errors ?? []
    const media = errors.filter(({ label }) => label?.category === 'media')
    expect(media).toMatchObject([{ code: 'downloadFailed', message: 'The folder is gone' }])
    const others = errors.filter((error) => !media.includes(error))
    expect(others.length).toBeGreaterThan(0)
    expect(others.every(({ code }) => code === 'incomplete')).toBe(true)
  })

  it('maps OnlyFans posts and six linked chat routes before admitting browser downloads', async () => {
    const url = 'https://onlyfans.com/sample'
    const chat = 'https://onlyfans.com/my/chats/chat/123'
    const events: string[] = []
    engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        events.push(`map:${input.url}:${input.category}`)
      }
      return { state: 'complete', linkedChatId: '123', items: [{ id: '1', state: 'available' }] }
    })
    engine.downloadOnlyFansProfile.mockImplementation(async ({ url }) => {
      events.push(`download:${url}`)
      return { count: 1 }
    })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/sample' })
    await reaches(queue, 'finished')
    expect(events.slice(0, 7)).toEqual([
      `map:${url}:posts`,
      ...[
        '',
        '/gallery',
        '/gallery/opened',
        '/gallery/purchased',
        '/gallery/photos',
        '/gallery/videos'
      ].map((route) => `map:${chat}${route}:media`)
    ])
    expect(events[7]).toBe(`download:${url}`)
    expect(engine.downloadOnlyFansProfile).toHaveBeenCalledTimes(7)
    expect((await view(queue))?.errors).toEqual([])
  })

  it('waits for the browser session to be released before it maps or downloads', async () => {
    const url = 'https://onlyfans.com/sample'
    let busy = 2
    engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map' && busy > 0) {
        busy -= 1
        throw new Error('Another OnlyFans operation is running')
      }
      return { state: 'complete', linkedChatId: '123', items: [{ id: '1', state: 'available' }] }
    })
    engine.downloadOnlyFansProfile
      .mockRejectedValueOnce(new Error('Finish mapping before downloading'))
      .mockResolvedValue({ count: 1 })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toEqual([])
    expect(engine.downloadOnlyFansProfile).toHaveBeenCalledTimes(8)
  })

  it('keeps deferred Fansly posts when the shared profile fails during media mapping', async () => {
    const url = 'https://fansly.com/sample'
    const posts = `${url}/posts`
    const media = `${url}/media`
    const mapped: string[] = []
    let broken = false
    engine.fanslyProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        mapped.push(input.url)
        broken = input.url === media && mapped.length === 2
      }
      if (broken) {
        return { state: 'failed', error: 'Media unavailable', items: [] }
      }
      return {
        state: 'complete',
        items: input.url === posts ? [{ id: 'post-1', state: 'available' }] : []
      }
    })
    engine.downloadFanslyProfile.mockResolvedValue({ count: 1 })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/fixture' })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toMatchObject([
      { code: 'incomplete', state: 'failed', message: 'Media unavailable' },
      { code: 'downloadFailed', state: 'failed', message: 'Media unavailable' }
    ])
    expect(engine.downloadFanslyProfile).not.toHaveBeenCalled()

    await send(queue, { action: 'retry' })
    await vi.waitFor(async () =>
      expect(await view(queue)).toMatchObject({ phase: 'finished', errorCount: 0 })
    )
    expect(mapped).toEqual([posts, media, media])
    expect(engine.downloadFanslyProfile).toHaveBeenCalledExactlyOnceWith({
      url: posts,
      itemIds: ['post-1'],
      newOnly: true,
      customDownloadPath: '/fixture'
    })
  })

  it('stops an active Fansly map and leaves the second route queued out', async () => {
    const url = 'https://fansly.com/sample'
    let active = false
    engine.fanslyProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        active = true
      }
      if (input.action === 'stop') {
        active = false
      }
      return { state: active ? 'mapping' : 'idle', items: [] }
    })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await vi.waitFor(() => expect(active).toBe(true))
    await send(queue, { action: 'cancel' })
    await reaches(queue, 'cancelled')
    const commands = engine.fanslyProfileCommand.mock.calls.map(([input]) => input)
    expect(commands.filter(({ action }) => action === 'map')).toEqual([
      { url: `${url}/posts`, category: 'posts', action: 'map' }
    ])
    expect(commands).toContainEqual({ url: `${url}/posts`, action: 'stop' })
    expect(active).toBe(false)
    expect(engine.downloadFanslyProfile).not.toHaveBeenCalled()
  })

  it('reports an address no mapper knows', async () => {
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url: 'https://example.com/someone' })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toMatchObject([
      { code: 'unsupported', label: { account: 'https://example.com/someone', category: null } }
    ])
  })

  it('keeps a corrupt checkpoint file beside the new one', async () => {
    const { file, folder, queue } = await openDesktop()
    await writeFile(file, '{broken')
    expect((await view(queue))?.problem).toBe('invalid')
    await send(queue, { action: 'cancel' })
    expect((await readdir(folder)).sort()).toEqual(['map-queue.invalid.json', 'map-queue.json'])
    expect(await readFile(join(folder, 'map-queue.invalid.json'), 'utf8')).toBe('{broken')
  })

  it('does not move a checkpoint that exists but cannot be read', async () => {
    const { file, folder, queue } = await openDesktop()
    // Reading a folder fails like a file without permission does, also for a privileged user.
    await mkdir(file)
    await expect(view(queue)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await readdir(folder)).toEqual(['map-queue.json'])
    await rmdir(file)
    expect(await view(queue)).toBeNull()
  })
})

describe('the accounts of a party', () => {
  const page = (cursor: string | undefined, limit: number) => {
    const start = Number(cursor ?? 0)
    const next = start + limit
    return {
      rows: accounts
        .slice(start, next)
        .map(({ name, site, url }) => ({ site, account: name, url, standing: 'live' })),
      next: next < accounts.length ? String(next) : null
    }
  }

  beforeEach(() => {
    party.requireParty.mockReset().mockReturnValue(Effect.void)
  })

  it('refuses a party that does not exist instead of mapping nothing', async () => {
    party.requireParty.mockReturnValue(Effect.fail({ _tag: 'PartyFailure', code: 'missing' }))
    party.profiles.mockReturnValue(Effect.succeed({ rows: [], next: null }))
    const queue = open([], { accounts: linkedMapAccounts })
    await send(queue, { action: 'start', partyId: 'party-404' })
    await reaches(queue, 'paused')
    expect((await view(queue))?.errors).toMatchObject([
      { label: null, code: 'failed', state: 'missing' }
    ])
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    party.profiles.mockReset()
  })

  it('skips former names even when listed before a live account at the same URL', async () => {
    const live = page(undefined, 1).rows[0]
    party.profiles.mockReturnValueOnce(
      Effect.succeed({
        rows: [{ ...live, standing: 'historical', account: 'former' }, live],
        next: null
      })
    )
    expect(await Effect.runPromise(linkedMapAccounts('party-1'))).toEqual(accounts.slice(0, 1))
  })

  it('reads every page and starts again when the library changes in between', async () => {
    party.profiles
      .mockImplementationOnce((_client, { limit }) => Effect.succeed(page(undefined, limit)))
      .mockImplementationOnce(() => Effect.fail({ _tag: 'PartyFailure', code: 'staleCursor' }))
      .mockImplementation((_client, { cursor, limit }) => Effect.succeed(page(cursor, limit)))
    const rows = await Effect.runPromise(linkedMapAccounts('party-1'))
    expect(rows).toEqual(accounts)
    expect(party.profiles.mock.calls.slice(2).map(([, input]) => input)).toEqual([
      { partyId: 'party-1', limit: 100 },
      { partyId: 'party-1', limit: 100, cursor: '100' },
      { partyId: 'party-1', limit: 100, cursor: '200' }
    ])
  })

  it('passes on why the library cannot be read', async () => {
    party.profiles.mockReturnValue(Effect.fail({ _tag: 'PartyFailure', code: 'recovery' }))
    const failure = await Effect.runPromise(Effect.flip(linkedMapAccounts('party-1')))
    expect(failure).toMatchObject({ code: 'failed', state: 'recovery' })
  })
})
