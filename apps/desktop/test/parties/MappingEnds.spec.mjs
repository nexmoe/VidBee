import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import {
  announceBrowserMaps,
  announceInstagramMaps,
  announceSocialMaps
} from '../../src/main/lib/legacy/MappingEnds.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { announceMappingEnd, observeMappingEnds } from '../../src/main/lib/parties/MappingEnds.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'

const account = 'https://x.com/fixture'
const post = 'https://x.com/i/web/status/123'
const openHost = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'party-mapping-ends-'))
  const storage = makePartyStorage(root)
  let scans = 0
  let queueStopped = false
  const host = makePartyHost({
    userData: root,
    storage,
    files: { probe: () => Effect.succeed({ state: 'missing' }), close: Effect.void },
    destinations: {
      move: () => Effect.die('unexpected move'),
      // The last step of every library scan.
      nameImages: () =>
        Effect.sync(() => {
          scans += 1
        })
    },
    mapQueue: {
      status: Effect.succeed({ autoDownload: true, queue: null }),
      control: () => Effect.die('unexpected control'),
      stop: Effect.sync(() => {
        queueStopped = true
      })
    },
    observeMaps: observeMappingEnds,
    observeReports: () => () => undefined,
    queue: { get: () => undefined, list: async () => ({ tasks: [], nextCursor: null }) },
    previewDownload: () => Effect.succeed('eligible'),
    recoverDownload: () => Effect.die('unexpected recovery')
  })
  yield* Effect.addFinalizer(() =>
    Effect.andThen(
      host.stop,
      Effect.sync(() => {
        storage.close()
        rmSync(root, { recursive: true, force: true })
      })
    )
  )
  return { host, root, scans: () => scans, storage, stopped: () => queueStopped }
})

it.live(
  'reads a finished map into the library with one scan for maps that end together',
  () =>
    Effect.gen(function* () {
      const { host, root, scans, stopped } = yield* openHost()
      yield* host.read(({ db }) =>
        db.write(
          Effect.gen(function* () {
            yield* db.exec("INSERT INTO party VALUES('p','Fixture','person','request')")
            yield* db.exec(
              "INSERT INTO account(id,site,handle,url) VALUES('a','x','fixture',?)",
              account
            )
            yield* db.exec("INSERT INTO claim VALUES('a','p')")
            yield* db.advance()
          })
        )
      )
      yield* Effect.promise(() => vi.waitFor(() => expect(scans()).toBe(1), { timeout: 10_000 }))
      mkdirSync(join(root, 'social-profiles'))
      writeFileSync(
        join(root, 'social-profiles', 'fixture.json'),
        JSON.stringify({
          platform: 'x',
          profileUrl: account,
          owner: 'fixture',
          updatedAt: 1,
          categories: {
            media: {
              state: 'complete',
              items: [{ id: '123', url: post, author: 'fixture', images: 1, videos: 0 }]
            }
          }
        })
      )
      announceMappingEnd()
      announceMappingEnd()
      yield* Effect.sleep('1 second')
      announceMappingEnd()
      expect(scans()).toBe(1)
      yield* Effect.promise(() => vi.waitFor(() => expect(scans()).toBe(2), { timeout: 10_000 }))
      const mapped = yield* host.read((app) => app.library.mapped(1, { partyId: 'p', limit: 10 }))
      expect(mapped.rows.map((row) => row.url)).toEqual([post])
      yield* Effect.sleep('3500 millis')
      expect(scans()).toBe(2)
      announceMappingEnd()
      yield* host.stop
      expect(stopped()).toBe(true)
      yield* Effect.sleep('3500 millis')
      expect(scans()).toBe(2)
    }),
  // The quiet periods alone take about eight seconds.
  60_000
)

it.live(
  'leaves an application without a library alone',
  () =>
    Effect.gen(function* () {
      const { root, scans } = yield* openHost()
      announceMappingEnd()
      yield* Effect.sleep('3500 millis')
      expect(scans()).toBe(0)
      expect(existsSync(join(root, 'parties.db'))).toBe(false)
    }),
  30_000
)

it('reports the end of each kind of map, whoever asked for it', async () => {
  const ended = vi.fn()
  const detach = observeMappingEnds(ended)
  const settles = async (count) =>
    vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(count), { interval: 2 })
  try {
    // The inspector keeps its own state, so the wrapped method must still be called on it.
    const instagram = announceInstagramMaps({
      mapped: ['posts'],
      async inspectStoredProfile() {
        if (this.mapped.length === 0) {
          throw new Error('Rate limited')
        }
        return this.mapped
      }
    })
    // Reading what is saved is how windows and agents poll a map. It ends nothing.
    expect(await instagram.inspectStoredProfile(account, {}, [])).toEqual(['posts'])
    expect(await instagram.inspectStoredProfile(account, {}, ['posts'])).toEqual(['posts'])
    await settles(1)
    instagram.mapped = []
    await expect(instagram.inspectStoredProfile(account)).rejects.toThrow('Rate limited')
    await settles(2)

    const social = announceSocialMaps(
      {
        active: [],
        jobs() {
          return this.active
        },
        map(profileUrl, category) {
          this.active = [{ profileUrl, category }]
          return { profileUrl }
        },
        mapAndWait: async (profileUrl) => ({ profileUrl }),
        stop: async (profileUrl) => ({ profileUrl })
      },
      5
    )
    social.map(account, 'media')
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(ended).toHaveBeenCalledTimes(2)
    social.active = [{ profileUrl: account, category: 'posts' }]
    await settles(3)
    await social.mapAndWait(account, 'media')
    await settles(4)
    await social.stop(account)
    await settles(5)

    const browser = announceBrowserMaps(
      {
        state: 'idle',
        get() {
          return { state: this.state }
        },
        async command({ action }) {
          this.state = action === 'map' ? 'mapping' : this.state
          return this.get()
        }
      },
      5
    )
    await browser.command({ url: 'https://fansly.com/fixture', action: 'get' })
    await browser.command({ url: 'https://fansly.com/fixture', action: 'map' })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(ended).toHaveBeenCalledTimes(5)
    browser.state = 'complete'
    await settles(6)
  } finally {
    detach()
  }
  announceMappingEnd()
  expect(ended).toHaveBeenCalledTimes(6)
})
