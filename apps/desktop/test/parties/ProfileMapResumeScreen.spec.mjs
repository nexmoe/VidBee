// @vitest-environment happy-dom
import { afterEach, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { makePartyMapQueue } from '../../src/main/lib/parties/PartyMapQueue'
import { MapProblem } from '../../src/main/lib/parties/PartyMapQueue.model'
import { PartyFailure } from '../../src/shared/Parties.model'

const fixture = vi.hoisted(() => ({ client: {}, toast: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => String(key) }) }))
vi.mock('../../src/renderer/src/i18n', () => ({ default: { t: (key) => key } }))
vi.mock('sonner', () => ({ toast: { error: fixture.toast } }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry', () => ({
  partyClient: async () => fixture.client
}))

const url = 'https://www.instagram.com/fixture/'
const batchKey = 'vidbee.profileMapBatch.v1'
const choiceKey = 'vidbee.mapAutoDownload'
const categories = ['highlights', 'posts', 'reels', 'tagged', 'stories']
let cleanup = []

/** The queue of the main process, with a mapper that a test can hold or fail. */
const connect = (map) => {
  const download = vi.fn()
  const queue = makePartyMapQueue({
    canMap: () => Effect.succeed(true),
    accounts: () => Effect.succeed([{ url, name: 'Fixture', site: 'instagram' }]),
    closing: () => false,
    describe: (_url, key) => ({ category: key, labelKey: null }),
    download: (_account, key) =>
      Effect.try({
        try: () => download(key),
        catch: ({ message }) => MapProblem.make({ code: 'failed', state: null, message })
      }),
    sources: () =>
      Stream.fromIterable(
        categories.map((key) => ({
          key,
          category: key,
          labelKey: null,
          map: (wanted) =>
            Effect.andThen(
              // Like a real mapper, an interruption waits until it has let go of the profile.
              Effect.uninterruptible(
                Effect.tryPromise({
                  try: () => map(key),
                  catch: () => MapProblem.make({ code: 'authRequired', state: null, message: null })
                })
              ),
              wanted
            )
        }))
      ),
    store: { read: Effect.succeed(null), setAside: Effect.void, write: () => Effect.void }
  })
  const control = vi.fn((input) => Effect.runPromise(queue.control(input)))
  fixture.client = {
    'Parties.MapQueue': () => Effect.runPromise(queue.status),
    'Parties.ControlMapQueue': control
  }
  return { control, download, queue }
}
const show = async (scope) => {
  const { ProfileMapBatchStatus } = await import(
    '../../src/renderer/src/components/download/ProfileMapBatchStatus'
  )
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const close = () => {
    root.unmount()
    host.remove()
  }
  cleanup.push(close)
  root.render(createElement(ProfileMapBatchStatus, { scope }))
  const button = (key) =>
    Array.from(host.querySelectorAll('button')).find(
      (node) => node.textContent === `profileMapBatch.${key}`
    )
  return { button, close, host }
}
const open = (scope) => {
  // A fresh module is a reloaded window: it knows nothing about earlier runs.
  vi.resetModules()
  return show(scope)
}
const saveInWindow = () => {
  window.localStorage.setItem(choiceKey, 'off')
  window.localStorage.setItem(
    batchKey,
    JSON.stringify({
      version: 1,
      scope: 'party:fixture',
      enabled: false,
      entries: [
        {
          account: { url, label: 'Fixture' },
          complete: false,
          done: ['highlights', 'posts', 'reels', 'tagged'],
          failed: [],
          pending: []
        }
      ]
    })
  )
}
afterEach(() => {
  for (const close of cleanup) {
    close()
  }
  cleanup = []
  window.localStorage.clear()
  fixture.toast.mockReset()
})

it('hands work saved by the window over and retries only the remaining source', async () => {
  saveInWindow()
  const map = vi.fn().mockRejectedValueOnce(new Error('Sign in')).mockResolvedValue(undefined)
  const { control, download, queue } = connect(map)
  const { button } = await open('directory')
  await vi.waitFor(() => expect(button('resume')).toBeDefined())
  expect(button('discard')).toBeDefined()
  expect(control).toHaveBeenCalledExactlyOnceWith({
    action: 'import',
    batch: expect.any(String),
    autoDownload: false
  })
  expect(window.localStorage.length).toBe(0)
  expect(map).not.toHaveBeenCalled()
  button('resume').click()
  await vi.waitFor(() => expect(button('retry')).toBeDefined(), { timeout: 5000 })
  expect(map).toHaveBeenCalledExactlyOnceWith('stories')
  button('retry').click()
  await vi.waitFor(
    async () =>
      expect((await Effect.runPromise(queue.status)).queue).toMatchObject({
        phase: 'finished',
        processed: 1,
        errors: []
      }),
    { timeout: 5000 }
  )
  expect(map).toHaveBeenCalledTimes(2)
  expect(map).toHaveBeenLastCalledWith('stories')
  expect(download).not.toHaveBeenCalled()
})

it('keeps the saved work in the window until the main process has taken it', async () => {
  saveInWindow()
  const { control } = connect(vi.fn())
  control.mockRejectedValueOnce(PartyFailure.make({ code: 'unavailable' }))
  const first = await open('directory')
  await vi.waitFor(() => expect(control).toHaveBeenCalledOnce())
  expect(window.localStorage.getItem(batchKey)).toBeTruthy()
  first.close()
  const second = await open('directory')
  await vi.waitFor(() => expect(second.button('resume')).toBeDefined())
  expect(window.localStorage.getItem(batchKey)).toBeNull()
})

it('hands the download choice over although an agent was first with a run', async () => {
  saveInWindow()
  const release = Promise.withResolvers()
  const { download, queue } = connect(() => release.promise)
  await Effect.runPromise(queue.control({ action: 'start', partyId: 'other' }))
  const { button } = await open('directory')
  await vi.waitFor(() => expect(button('pause')).toBeDefined())
  expect((await Effect.runPromise(queue.status)).autoDownload).toBe(false)
  expect(window.localStorage.length).toBe(0)
  release.resolve()
  await vi.waitFor(async () =>
    expect((await Effect.runPromise(queue.status)).queue?.phase).toBe('finished')
  )
  expect(download).not.toHaveBeenCalled()
})

it('tells Home which downloads of a run did not start, also after its page was closed', async () => {
  const release = Promise.withResolvers()
  const map = vi.fn(() => release.promise)
  const { download, queue } = connect(map)
  const broken = (key) => {
    if (key === 'posts' || key === 'reels') {
      throw new Error('The folder is gone')
    }
  }
  download.mockImplementation(broken)
  const page = await open('party:fixture')
  const { getDefaultStore } = await import('jotai')
  const { clearStartFailures, startFailureGroupsAtom } = await import(
    '../../src/renderer/src/store/download-notices'
  )
  const { mapAllPartyAccounts, profileMapQueue } = await import(
    '../../src/renderer/src/lib/map-queue-client'
  )
  const notices = () => getDefaultStore().get(startFailureGroupsAtom)
  await mapAllPartyAccounts('fixture')
  await vi.waitFor(() => expect(page.button('pause')).toBeDefined())
  page.close()
  release.resolve()
  await vi.waitFor(() => expect(notices()).toHaveLength(1), { timeout: 5000 })
  expect(notices()).toMatchObject([{ message: 'The folder is gone', owner: 'Fixture' }])
  expect(notices()[0].ids).toHaveLength(2)

  // A dismissed notice stays away until the downloads fail again.
  clearStartFailures(notices()[0].ids)
  const again = await show('party:fixture')
  await vi.waitFor(() => expect(again.button('retry')).toBeDefined())
  expect(notices()).toEqual([])
  const { runId } = (await Effect.runPromise(queue.status)).queue
  await profileMapQueue.retry(runId)
  await vi.waitFor(() => expect(notices()).toHaveLength(1), { timeout: 5000 })

  download.mockImplementation(() => undefined)
  await profileMapQueue.retry(runId)
  await vi.waitFor(() => expect(notices()).toEqual([]), { timeout: 5000 })
  expect(map).toHaveBeenCalledTimes(categories.length)
})

it('downloads nothing after a map while the shared choice cannot be read', async () => {
  const { queue } = connect(vi.fn())
  const answer = fixture.client['Parties.MapQueue']
  fixture.client['Parties.MapQueue'] = () =>
    Promise.reject(PartyFailure.make({ code: 'unavailable' }))
  vi.resetModules()
  const { readMapAutoDownload } = await import('../../src/renderer/src/lib/map-queue-client')
  expect(await readMapAutoDownload()).toBe(false)
  fixture.client['Parties.MapQueue'] = answer
  expect(await readMapAutoDownload()).toBe(true)
  await Effect.runPromise(queue.control({ action: 'autoDownload', enabled: false }))
  expect(await readMapAutoDownload()).toBe(false)
})

it('shows a run an agent started, also after the window was closed in between', async () => {
  const release = Promise.withResolvers()
  const { queue } = connect(() => release.promise)
  await Effect.runPromise(queue.control({ action: 'start', partyId: 'other' }))
  const first = await open('party:fixture')
  await vi.waitFor(() => expect(first.button('pause')).toBeDefined())
  expect(first.host.textContent).toContain('profileMapBatch.otherParty')
  first.close()
  const second = await open(url)
  await vi.waitFor(() => expect(second.button('pause')).toBeDefined())
  expect(second.host.textContent).toContain('profileMapBatch.otherParty')
  second.button('pause').click()
  await vi.waitFor(() => expect(second.host.textContent).toContain('profileMapBatch.stopping'))
  release.resolve()
  await vi.waitFor(() => expect(second.button('resume')).toBeDefined(), { timeout: 5000 })
  second.button('discard').click()
  await vi.waitFor(() => expect(second.host.textContent).toBe(''))
})

it('discards the run on screen, never one that an agent started since the last poll', async () => {
  const release = Promise.withResolvers()
  const map = vi.fn().mockRejectedValue(new Error('Sign in'))
  const { control, queue } = connect(map)
  await Effect.runPromise(queue.control({ action: 'start', url }))
  await vi.waitFor(async () =>
    expect((await Effect.runPromise(queue.status)).queue?.phase).toBe('finished')
  )
  const { button, host } = await open(url)
  await vi.waitFor(() => expect(button('discard')).toBeDefined())
  const shown = (await Effect.runPromise(queue.status)).queue.runId
  map.mockReset().mockReturnValue(release.promise)
  const { queue: started } = await Effect.runPromise(
    queue.control({ action: 'start', partyId: 'other' })
  )
  // An idle window reads the queue every five seconds, so it still shows the finished run.
  button('discard').click()
  await vi.waitFor(() => expect(button('pause')).toBeDefined())
  expect(host.textContent).toContain('profileMapBatch.otherParty')
  expect(control).toHaveBeenCalledExactlyOnceWith({ action: 'cancel', runId: shown })
  expect((await Effect.runPromise(queue.status)).queue).toMatchObject({
    runId: started.runId,
    phase: 'mapping',
    stopping: false
  })
  button('cancel').click()
  await vi.waitFor(() => expect(host.textContent).toContain('profileMapBatch.stopping'))
  expect(control).toHaveBeenLastCalledWith({ action: 'cancel', runId: started.runId })
  release.resolve()
})

it('removes a run that was cancelled after an account failed, also from the page of another party', async () => {
  const release = Promise.withResolvers()
  const map = vi.fn().mockRejectedValueOnce(new Error('Sign in')).mockReturnValue(release.promise)
  const { control, queue } = connect(map)
  await Effect.runPromise(queue.control({ action: 'start', partyId: 'other' }))
  await vi.waitFor(() => expect(map).toHaveBeenCalledTimes(2))
  const screens = [
    await open('party:other'),
    await open('directory'),
    await open('party:fixture'),
    await open(url)
  ]
  for (const { button } of screens) {
    await vi.waitFor(() => expect(button('cancel')).toBeDefined())
  }
  screens[0].button('cancel').click()
  // The mapper still works, so nothing can be removed yet.
  await vi.waitFor(() => expect(screens[0].button('cancel').disabled).toBe(true))
  expect(screens[0].button('discard')).toBeUndefined()
  release.resolve()
  const { runId } = (await Effect.runPromise(queue.status)).queue
  for (const { button, host } of screens) {
    await vi.waitFor(() => expect(button('discard')).toBeDefined(), { timeout: 8000 })
    expect(button('discard').disabled).toBe(false)
    expect(host.textContent).toContain('profileMapBatch.cancelled')
    // The queue refuses to retry a cancelled run.
    for (const key of ['cancel', 'pause', 'resume', 'retry']) {
      expect(button(key), key).toBeUndefined()
    }
  }
  expect(
    screens.map(({ host }) => host.textContent.includes('profileMapBatch.otherParty'))
  ).toEqual([false, false, true, true])
  const { button, host } = screens[2]
  expect(
    document.getElementById(button('discard').getAttribute('aria-describedby')).textContent
  ).toBe('profileMapBatch.otherParty')
  button('discard').click()
  await vi.waitFor(() => expect(host.textContent).toBe(''))
  expect(control).toHaveBeenLastCalledWith({ action: 'cancel', runId })
  expect((await Effect.runPromise(queue.status)).queue).toBeNull()
})

it('says when a command did not reach the queue and keeps the run on screen', async () => {
  const { control, queue } = connect(() => new Promise(() => undefined))
  await Effect.runPromise(queue.control({ action: 'start', url }))
  const { button, host } = await open(url)
  await vi.waitFor(() => expect(button('pause')).toBeDefined())
  expect(host.textContent).not.toContain('profileMapBatch.otherProfile')
  control.mockRejectedValueOnce(PartyFailure.make({ code: 'pending' }))
  button('pause').click()
  await vi.waitFor(() =>
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith('parties.error_pending')
  )
  expect(button('pause')).toBeDefined()
})

it.each([1, 2])(
  'shows an OnlyFans source while keeping counts for a batch of %i',
  async (total) => {
    const source = 'https://onlyfans.com/sample/media'
    fixture.client = {
      'Parties.MapQueue': async () => ({
        autoDownload: true,
        queue: {
          runId: 'check',
          url: total === 1 ? source : null,
          partyId: total === 1 ? null : 'fixture',
          total,
          processed: 0,
          current: { account: source, site: null, category: 'Posts', labelKey: null },
          phase: 'mapping',
          errorCount: 0,
          errors: [],
          stopping: false,
          problem: null
        }
      })
    }
    const { host, button } = await open(source)
    await vi.waitFor(() => expect(button('pause')).toBeDefined())
    expect(host.textContent).toContain('Posts')
    expect(host.textContent).toContain(total === 1 ? 'onlyFans.mapping' : 'profileMapBatch.mapping')
    if (total === 1) {
      expect(host.textContent).not.toContain('profileMapBatch.mapping')
    }
  }
)
