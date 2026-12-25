import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { describe, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import {
  assetKey,
  makeFileMover,
  makeMediaDestinations,
  partyDestination,
  profileDestination,
  QueueRollbackFailure,
  routePartyTask,
  routes,
  saveRoutes
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { makePartyFolders } from '../../src/main/lib/legacy/PartyFolders.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { PartyChosenPath } from '../../src/main/lib/parties/PartyChosenPath.js'
import { namedStamp } from '../../src/main/lib/parties/PartyFilesNode.js'

const url = 'https://www.instagram.com/northline/'
const input = {
  url: 'https://www.instagram.com/p/one/',
  kind: 'instagram-profile-category',
  options: { sourceContext: { site: 'instagram', account: url, version: 1 } }
}
const PathRow = S.Struct({ path: S.String })
const fixture = async (check) => {
  const root = mkdtempSync(join(tmpdir(), 'party-folders-'))
  const storage = makePartyStorage(root)
  try {
    const db = await Effect.runPromise(storage.open)
    const directory = join(root, 'new')
    mkdirSync(directory)
    const file = join(root, 'sample.JPG')
    writeFileSync(file, 'fixture')
    const hash = createHash('sha256').update('fixture').digest('hex')
    const stamp = await namedStamp(file)
    const target = join(directory, `${hash}.jpg`)
    const commands = [
      ["INSERT INTO party VALUES ('p','Northline','person','r')"],
      ["INSERT INTO account(id,site,handle,url) VALUES ('a','instagram','northline',?)", url],
      ["INSERT INTO claim VALUES ('a','p')"],
      ["INSERT INTO content(id,sha,kind) VALUES ('i',?,'image')", hash],
      ["INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES ('o','i',?,?,1)", file, stamp],
      [
        "INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state) VALUES ('b','o','a','a','posts','one','','task','task-output','supported')"
      ]
    ]
    for (const command of commands) {
      await Effect.runPromise(db.exec(...command))
    }
    await Effect.runPromise(db.advance())
    const make = (relocate, pick = directory) =>
      makeMediaDestinations(
        root,
        async () => pick,
        () => ({ input }),
        relocate
      )
    await check({ root, db, directory, file, target, make })
  } finally {
    storage.close()
    rmSync(root, { recursive: true, force: true })
  }
}

const account = { partyId: 'p', scope: { accountId: 'a' } }
it('moves a linked account, protects a collision, and redirects later posts and retries', () =>
  fixture(async ({ root, db, directory, file, target, make }) => {
    writeFileSync(target, 'unrelated')
    const moved = []
    const owner = make(async (from, to) => moved.push([from, to]))
    await Effect.runPromise(owner.nameImages(db))
    expect(moved).toEqual([])
    expect(await Effect.runPromise(owner.move(db, account))).toEqual({ moved: 1, cancelled: false })
    expect(readFileSync(target, 'utf8')).toBe('unrelated')
    expect(existsSync(file)).toBe(false)
    const path = moved[0][1]
    expect(path.startsWith(target.slice(0, -4))).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('fixture')
    expect(
      await Effect.runPromise(
        db.number(
          'SELECT count(*) n FROM occurrence WHERE path=? AND stamp=?',
          path,
          await namedStamp(path)
        )
      )
    ).toBe(1)
    expect(
      routePartyTask(root, { input: { ...input, url: `${input.url}two` } }).input.options
        .customDownloadPath
    ).toBe(directory)
  }))
it('moves just the selected asset and preserves unrelated account destinations', () =>
  fixture(async ({ root, db, file, target, directory, make }) => {
    const owner = make(async () => {})
    const request = { partyId: 'p', scope: { items: [{ id: 'i', version: 1 }] } }
    await Effect.runPromise(owner.move(db, request))
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(target, 'utf8')).toBe('fixture')
    expect(routePartyTask(root, { input }).input.options.customDownloadPath).toBe(directory)
    expect(
      routePartyTask(root, { input: { ...input, url: `${input.url}other` } }).input.options
        .customDownloadPath
    ).toBeUndefined()
  }))
it('retains the original and removes the staged copy when the queue rejects relocation', () =>
  fixture(async ({ db, file, target, make }) => {
    const owner = make(async () => {
      throw new Error('in use')
    })
    await expect(Effect.runPromise(owner.move(db, account))).rejects.toBeDefined()
    expect(readFileSync(file, 'utf8')).toBe('fixture')
    expect(existsSync(target)).toBe(false)
  }))

it('names only fresh image downloads, then skips them on the next pass', () =>
  fixture(async ({ root, db, file, target, make }) => {
    const moved = []
    const owner = make(async (from, to) => moved.push([from, to]))
    await new Promise((resolve) => setTimeout(resolve, 40))
    rmSync(file)
    writeFileSync(file, 'fixture')
    await Effect.runPromise(
      db.exec('UPDATE occurrence SET stamp=?,saved=?', await namedStamp(file), Date.now())
    )
    await Effect.runPromise(owner.nameImages(db))
    await Effect.runPromise(owner.nameImages(db))
    expect(moved).toEqual([[file, join(root, basename(target))]])
    expect(existsSync(file)).toBe(false)
  }))

it('uses a creator destination for linked conversation downloads', () =>
  fixture(async ({ root, db, directory, make }) => {
    await Effect.runPromise(
      db.exec("UPDATE account SET site='onlyfans',url='https://onlyfans.com/northline'")
    )
    await Effect.runPromise(make(async () => {}).move(db, account))
    const chat = 'https://onlyfans.com/my/chats/chat/123'
    const download = {
      kind: 'social-media',
      url: chat,
      options: { onlyFansProfile: chat, onlyFansMediaId: '42', profileCreator: 'Northline' }
    }
    expect(routePartyTask(root, { input: download }).input.options.customDownloadPath).toBe(
      directory
    )
  }))

it('keeps both versions when queue rollback cannot release the staged file', () =>
  fixture(async ({ db, file, target, make }) => {
    const owner = make(async () => {
      throw new QueueRollbackFailure('rollback failed')
    })
    await expect(Effect.runPromise(owner.move(db, account))).rejects.toBeDefined()
    expect(readFileSync(file, 'utf8')).toBe('fixture')
    expect(readFileSync(target, 'utf8')).toBe('fixture')
  }))

it('persists committed moves when another account file disappeared', () =>
  fixture(async ({ root, db, file, target, directory, make }) => {
    await Effect.runPromise(
      db.exec(
        "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES ('lost','i',?,'gone',2)",
        join(root, 'gone.jpg')
      )
    )
    await Effect.runPromise(
      db.exec(
        "INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state) VALUES ('lost','lost','a','a','posts','two','','other','task-output','supported')"
      )
    )
    const result = await Effect.runPromise(make(async () => {}).move(db, account))
    expect(result).toEqual({ moved: 1, incomplete: 1, cancelled: false })
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(target, 'utf8')).toBe('fixture')
    expect(routePartyTask(root, { input }).input.options.customDownloadPath).toBe(directory)
  }))

it('sends a queued VK photo to the account destination', () =>
  fixture(async ({ root, db, directory, make }) => {
    const profile = 'https://vk.com/fixture_vk'
    await Effect.runPromise(
      db.exec("UPDATE account SET site='vk',handle='fixture_vk',url=?", profile)
    )
    await Effect.runPromise(make(async () => {}).move(db, account))
    const photo = {
      kind: 'vk-media',
      url: 'https://vk.com/photo-98765432101_42',
      options: {
        customDownloadPath: root,
        sourceContext: { version: 1, site: 'vk', account: profile, listing: 'photos' }
      }
    }
    expect(routePartyTask(root, { input: photo }).input.options.customDownloadPath).toBe(directory)
  }))

for (const scanned of [false, true]) {
  // A scan can save the present number while the copy is being checked.
  it(`moves a file whose drive got another number${scanned ? ' that a scan saves meanwhile' : ''}`, () =>
    fixture(async ({ db, file, target, make }) => {
      const present = await namedStamp(file)
      const former = present.replace(/^1:(\d+):/, (_, drive) => `1:${BigInt(drive) + 7n}:`)
      const store = (stamp) => Effect.runPromise(db.exec('UPDATE occurrence SET stamp=?', stamp))
      await store(former)
      const owner = make(async () => {
        if (scanned) {
          await store(present)
        }
      })
      expect(await Effect.runPromise(owner.move(db, account))).toEqual({
        moved: 1,
        cancelled: false
      })
      expect(existsSync(file)).toBe(false)
      expect(readFileSync(target, 'utf8')).toBe('fixture')
      expect(
        await Effect.runPromise(
          db.number(
            'SELECT count(*) n FROM occurrence WHERE path=? AND stamp=?',
            target,
            await namedStamp(target)
          )
        )
      ).toBe(1)
    }))
}

it('never moves a file that changed after the drive got another number', () =>
  fixture(async ({ db, file, target, make }) => {
    const former = (await namedStamp(file)).replace(
      /^1:(\d+):/,
      (_, drive) => `1:${BigInt(drive) + 7n}:`
    )
    await Effect.runPromise(db.exec('UPDATE occurrence SET stamp=?', former))
    writeFileSync(file, 'replacement')
    await expect(Effect.runPromise(make(async () => {}).move(db, account))).rejects.toBeDefined()
    expect(readFileSync(file, 'utf8')).toBe('replacement')
    expect(existsSync(target)).toBe(false)
  }))

describe('party folders', () => {
  const run = (effect) => Effect.runPromise(effect)
  /** One party with a general folder, and the changes that the window and agents make. */
  const setup = (check, pick) =>
    fixture(async ({ root, db }) => {
      const general = join(root, 'general')
      const folder = join(root, 'northline')
      const tasks = {}
      const host = { general: () => general }
      const make = () =>
        makePartyFolders({
          root,
          route: host,
          choose: async () => pick,
          mover: makeFileMover(
            (id) => tasks[id],
            async () => {}
          )
        })
      const folders = make()
      const change = (request) => {
        const { directory, ...rest } = request
        const effect = folders.change(db, { partyId: 'p', ...rest })
        return run(
          directory === undefined
            ? effect
            : effect.pipe(Effect.provideService(PartyChosenPath, Option.some(directory)))
        )
      }
      const set = (directory, rest = {}) =>
        change({ action: 'choose', moveExisting: false, directory, ...rest })
      /** Where a new download of an address goes. */
      const route = (options, target = `${input.url}new`, kind = input.kind) =>
        routePartyTask(
          root,
          {
            taskId: 'new',
            input: {
              url: target,
              kind,
              options: { ...input.options, settings: { downloadPath: general }, ...options }
            }
          },
          host
        ).input.options
      /** A saved file of the party with the task that downloaded it. */
      const save = async (id, path, { account = 'a', options = {} } = {}) => {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, id)
        const sha = createHash('sha256').update(id).digest('hex')
        tasks[id] = {
          input: {
            url: `https://www.instagram.com/p/${id}/`,
            kind: input.kind,
            options: { ...input.options, settings: { downloadPath: general }, ...options }
          }
        }
        await run(db.exec("INSERT INTO content(id,sha,kind) VALUES (?,?,'video')", id, sha))
        await run(
          db.exec(
            'INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES (?,?,?,?,1)',
            id,
            id,
            path,
            await namedStamp(path)
          )
        )
        if (account) {
          await run(
            db.exec(
              `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
               VALUES (?,?,?,?,'posts',?,'',?,'source-context:post-manifest','supported')`,
              id,
              id,
              account,
              account,
              id,
              id
            )
          )
        }
      }
      const where = (id) =>
        run(db.one(PathRow, 'SELECT path FROM occurrence WHERE id=?', id)).then(({ path }) => path)
      await check({
        root,
        db,
        general,
        folder,
        tasks,
        folders,
        make,
        change,
        set,
        route,
        save,
        where
      })
    })

  it('replaces the general folder and keeps the usual subfolders of each site', () =>
    setup(async ({ general, folder, set, route }) => {
      expect(await set(folder)).toEqual({
        folders: { partyId: 'p', general, directory: folder, accounts: [] },
        moved: 0,
        cancelled: false
      })
      expect(route({}).customDownloadPath).toBe(folder)
      const posts = join('Instagram', 'northline', 'Posts')
      const routed = route({
        customDownloadPath: join(general, posts),
        galleryDlBaseDirectory: general,
        galleryDlDirectoryTemplate: join(general, posts)
      })
      expect(routed).toMatchObject({
        customDownloadPath: join(folder, posts),
        downloadPath: join(folder, posts),
        galleryDlBaseDirectory: folder,
        galleryDlDirectoryTemplate: join(folder, posts)
      })
      // A retry of the routed task stays where it is.
      expect(route(routed)).toEqual(routed)
    }))

  it('follows the present general folder and a task that kept a former one', () =>
    setup(async ({ root, general, folder, set, route }) => {
      await set(folder)
      const former = join(root, 'former')
      expect(
        route({
          settings: { downloadPath: former },
          customDownloadPath: join(former, 'Instagram')
        }).customDownloadPath
      ).toBe(join(folder, 'Instagram'))
      expect(
        route({
          settings: { downloadPath: former },
          customDownloadPath: join(general, 'Instagram')
        }).customDownloadPath
      ).toBe(join(folder, 'Instagram'))
    }))

  it('leaves a folder that was chosen for one download outside the general folder', () =>
    setup(async ({ root, folder, set, route }) => {
      await set(folder)
      const chosen = join(root, 'elsewhere')
      expect(route({ customDownloadPath: chosen }).customDownloadPath).toBe(chosen)
    }))

  it('does not nest a party folder that lies below the general folder', () =>
    setup(async ({ general, set, route }) => {
      const inner = join(general, 'Northline')
      await set(inner)
      const once = route({ customDownloadPath: join(general, 'Instagram') })
      expect(once.customDownloadPath).toBe(join(inner, 'Instagram'))
      expect(route(once).customDownloadPath).toBe(join(inner, 'Instagram'))
    }))

  it('saves the files of an account with its own folder there directly', () =>
    setup(async ({ root, general, folder, change, set, route }) => {
      const own = join(root, 'own')
      await set(folder)
      const { folders } = await set(own, { accountId: 'a' })
      expect(folders).toEqual({
        partyId: 'p',
        general,
        directory: folder,
        accounts: [{ accountId: 'a', directory: own }]
      })
      expect(route({ customDownloadPath: join(general, 'Instagram') }).customDownloadPath).toBe(own)
      expect(profileDestination(root, url)).toBe(own)
      await change({ action: 'clear', accountId: 'a' })
      expect(route({ customDownloadPath: join(general, 'Instagram') }).customDownloadPath).toBe(
        join(folder, 'Instagram')
      )
      expect((await change({ action: 'clear' })).folders.directory).toBeNull()
      expect(route({}).customDownloadPath).toBeUndefined()
    }))

  it('routes a subscription and an entry of a linked channel, but no stranger', () =>
    setup(async ({ root, db, general, folder, set }) => {
      const channel = 'https://www.youtube.com/@northline'
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('y','youtube','northline',?)",
          channel
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('y','p')"))
      await set(folder)
      const video = 'https://www.youtube.com/watch?v=abcdefghijk'
      const at = (options, subscription) =>
        routePartyTask(
          root,
          {
            taskId: 'feed',
            input: {
              url: video,
              kind: 'video',
              options: { settings: { downloadPath: general }, ...options }
            }
          },
          { general: () => general, subscription }
        ).input.options.customDownloadPath
      const saved = Object.keys(routes(root)).filter((key) => key.startsWith('member:'))
      expect(saved).toHaveLength(2)
      expect(at({}, () => ({ site: 'youtube', account: 'northline' }))).toBe(folder)
      expect(at({ playlistUrl: channel, customDownloadPath: join(general, 'Playlists') })).toBe(
        join(folder, 'Playlists')
      )
      expect(at({ playlistUrl: 'https://www.youtube.com/@otherplace' })).toBeUndefined()
      expect(at({})).toBeUndefined()
    }))

  it('sends a collection of a linked account to the party folder', () =>
    setup(async ({ root, folder, set }) => {
      expect(partyDestination(root, url)).toBeUndefined()
      await set(folder)
      expect(partyDestination(root, url)).toBe(folder)
      expect(profileDestination(root, url)).toBeUndefined()
    }))

  it('follows an account to its next party and forgets it when it is unlinked', () =>
    setup(async ({ root, db, folder, folders, set, route }) => {
      await run(db.exec("INSERT INTO party VALUES ('q','Southline','person','s')"))
      await set(folder)
      const next = join(root, 'southline')
      await set(next, { partyId: 'q' })
      expect(route({}).customDownloadPath).toBe(folder)
      await run(db.exec("UPDATE claim SET party_id='q' WHERE account_id='a'"))
      await run(folders.refresh(db))
      expect(route({}).customDownloadPath).toBe(next)
      await run(db.exec("DELETE FROM claim WHERE account_id='a'"))
      await run(folders.refresh(db))
      expect(route({}).customDownloadPath).toBeUndefined()
      await run(db.exec("DELETE FROM party WHERE id='q'"))
      await run(folders.refresh(db))
      expect(Object.keys(routes(root))).toEqual(['party:p'])
    }))

  it('refuses a folder that cannot take files and changes nothing', () =>
    setup(async ({ root, folder, folders, db, set }) => {
      await set(folder)
      const file = join(root, 'plain')
      writeFileSync(file, 'text')
      const locked = join(root, 'locked')
      mkdirSync(locked)
      chmodSync(locked, 0o500)
      try {
        const bad = ['relative/folder', file, join(file, 'below')]
        for (const directory of process.getuid?.() === 0 ? bad : [...bad, locked]) {
          await expect(set(directory, { moveExisting: true })).rejects.toMatchObject({
            code: 'folder'
          })
          await expect(set(directory, { accountId: 'a' })).rejects.toMatchObject({ code: 'folder' })
        }
      } finally {
        chmodSync(locked, 0o700)
      }
      expect(await run(folders.read(db, { partyId: 'p' }))).toMatchObject({
        directory: folder,
        accounts: []
      })
      await expect(set(folder, { accountId: 'unknown' })).rejects.toMatchObject({ code: 'missing' })
      await expect(set(folder, { partyId: 'unknown' })).rejects.toBeDefined()
    }))

  // Node's recursive mkdir would never answer here.
  it.skipIf(!existsSync('/proc/self'))('refuses a folder below a special file system', () =>
    setup(async ({ db, folders, set }) => {
      await expect(set('/proc/not-here/deeper')).rejects.toMatchObject({ code: 'folder' })
      expect(await run(folders.read(db, { partyId: 'p' }))).toMatchObject({ directory: null })
    })
  )
  it('changes nothing when the dialog is cancelled', () =>
    setup(async ({ root, general, change }) => {
      expect(await change({ action: 'choose', moveExisting: true })).toEqual({
        folders: { partyId: 'p', general, directory: null, accounts: [] },
        moved: 0,
        cancelled: true
      })
      expect(existsSync(join(root, 'party-destinations.json'))).toBe(false)
    }))

  it('moves existing files with their subfolders and leaves files that lie elsewhere', () =>
    setup(async ({ root, db, general, folder, set, route, save, tasks, where }) => {
      const posts = join('Instagram', 'northline', 'Posts')
      await save('one', join(general, posts, 'one.mp4'), {
        options: { customDownloadPath: join(general, posts) }
      })
      await save('hand', join(general, 'Videos', 'hand.mp4'), { account: null })
      await run(
        db.exec("INSERT INTO party_item(party_id,item_id,task_id) VALUES ('p','hand','hand')")
      )
      const elsewhere = join(root, 'elsewhere', 'away.mp4')
      await save('away', elsewhere)
      const stranger = join(general, 'stranger.mp4')
      await save('stranger', stranger, { account: null })
      expect(await set(folder, { moveExisting: true })).toMatchObject({
        moved: 2,
        cancelled: false
      })
      expect(await where('one')).toBe(join(folder, posts, 'one.mp4'))
      expect(await where('hand')).toBe(join(folder, 'Videos', 'hand.mp4'))
      expect(readFileSync(join(folder, posts, 'one.mp4'), 'utf8')).toBe('one')
      expect(existsSync(join(general, posts, 'one.mp4'))).toBe(false)
      expect(await where('away')).toBe(elsewhere)
      expect(existsSync(stranger)).toBe(true)
      // A retry of a moved download follows its file, also after the next change.
      const { url: address, options } = tasks.one.input
      expect(route(options, address).customDownloadPath).toBe(join(folder, posts))
      const second = join(root, 'second')
      expect(await set(second, { moveExisting: true })).toMatchObject({ moved: 2 })
      expect(await where('one')).toBe(join(second, posts, 'one.mp4'))
      expect(route(options, address).customDownloadPath).toBe(join(second, posts))
    }))

  it('leaves the files of an account with its own folder and of an account of another party', () =>
    setup(async ({ root, db, general, folder, set, save, where }) => {
      await run(db.exec("INSERT INTO party VALUES ('q','Southline','person','s')"))
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('s','instagram','southline','https://www.instagram.com/southline/')"
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('s','q')"))
      await save('mine', join(general, 'mine.mp4'))
      await save('theirs', join(general, 'theirs.mp4'), { account: 's' })
      await run(
        db.exec("INSERT INTO party_item(party_id,item_id,task_id) VALUES ('p','theirs','theirs')")
      )
      const own = join(root, 'own')
      await set(own, { accountId: 'a' })
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 0 })
      expect(await where('mine')).toBe(join(general, 'mine.mp4'))
      expect(await where('theirs')).toBe(join(general, 'theirs.mp4'))
      // The fixture's own image goes along. It lies outside the general folder.
      expect(await set(own, { accountId: 'a', moveExisting: true })).toMatchObject({ moved: 2 })
      expect(await where('mine')).toBe(join(own, 'mine.mp4'))
    }))

  it('counts a file that cannot be moved and keeps the new folder', () =>
    setup(async ({ general, folder, set, save, where }) => {
      await save('kept', join(general, 'kept.mp4'))
      await save('gone', join(general, 'gone.mp4'))
      rmSync(join(general, 'gone.mp4'))
      expect(await set(folder, { moveExisting: true })).toMatchObject({
        folders: { directory: folder },
        moved: 1,
        incomplete: 1
      })
      expect(await where('kept')).toBe(join(folder, 'kept.mp4'))
      expect(await where('gone')).toBe(join(general, 'gone.mp4'))
    }))

  /** A second party with its own linked account. */
  const second = async (db) => {
    await run(db.exec("INSERT INTO party VALUES ('q','Southline','person','s')"))
    await run(
      db.exec(
        "INSERT INTO account(id,site,handle,url) VALUES ('s','instagram','southline','https://www.instagram.com/southline/')"
      )
    )
    await run(db.exec("INSERT INTO claim VALUES ('s','q')"))
  }
  const posts = join('Instagram', 'northline', 'Posts')

  for (const inner of ['', 'Instagram']) {
    it(`works while another party has the folder general/${inner}`, () =>
      setup(async ({ db, general, folder, set, route, save, where }) => {
        await second(db)
        await set(join(general, inner), { partyId: 'q' })
        await save('one', join(general, posts, 'one.mp4'))
        const { moved } = await set(folder, { moveExisting: true })
        expect(moved).toBe(1)
        expect(await where('one')).toBe(join(folder, posts, 'one.mp4'))
        expect(route({ customDownloadPath: join(general, posts) }).customDownloadPath).toBe(
          join(folder, posts)
        )
      }))
  }

  it('keeps a link that was pasted into another party, also when the files move', () =>
    setup(async ({ root, db, general, folder, set, route, save, where }) => {
      await second(db)
      const other = join(general, 'southline')
      await set(folder)
      await set(other, { partyId: 'q' })
      const pasted = { settings: { downloadPath: other } }
      expect(route({ ...pasted, customDownloadPath: other }).customDownloadPath).toBe(other)
      expect(route(pasted).customDownloadPath).toBeUndefined()
      await save('gift', join(other, 'gift.mp4'), { options: pasted })
      await run(
        db.exec("INSERT INTO party_item(party_id,item_id,task_id) VALUES ('q','gift','gift')")
      )
      const { moved, kept } = await set(join(root, 'next'), { moveExisting: true })
      expect({ moved, kept }).toEqual({ moved: 0, kept: 2 })
      expect(await where('gift')).toBe(join(other, 'gift.mp4'))
      // The folder of the other party can change later. The link follows it and is not taken over.
      const south = join(root, 'south')
      await set(south, { partyId: 'q' })
      expect(route({ ...pasted, customDownloadPath: other }).customDownloadPath).toBe(south)
    }))

  /** Former and next folder: apart, both below the general folder, and one inside the other. */
  const changes = [
    ['one', 'two'],
    ['general/one', 'general/two'],
    ['one', 'one/two'],
    ['one/two', 'one'],
    ['general/one', 'two'],
    ['one', 'general/two'],
    ['general/one', 'general/one/two']
  ]
  it.each(changes)('sends waiting batch downloads from %s to %s and back', (first, next) =>
    setup(async ({ root, general, change, set, route }) => {
      // Batches used to save the folder that the party had when they were started.
      const waiting = (folder) => [
        { customDownloadPath: folder, downloadPath: folder },
        {
          customDownloadPath: join(folder, posts),
          galleryDlBaseDirectory: join(folder, 'Instagram', 'northline'),
          galleryDlDirectoryTemplate: join(folder, posts)
        },
        { recoveryOf: 'old', customDownloadPath: join(folder, 'Videos') }
      ]
      const expected = (folder) => [
        { customDownloadPath: folder, downloadPath: folder },
        {
          customDownloadPath: join(folder, posts),
          galleryDlBaseDirectory: join(folder, 'Instagram', 'northline'),
          galleryDlDirectoryTemplate: join(folder, posts)
        },
        { customDownloadPath: join(folder, 'Videos') }
      ]
      const [before, after] = [join(root, first), join(root, next)]
      const check = (folder, ...saves) => {
        for (const saved of [general, ...saves]) {
          waiting(saved).forEach((options, index) => {
            expect(route(options)).toMatchObject(expected(folder)[index])
          })
        }
      }
      await set(before)
      check(before, before)
      await set(after)
      check(after, before, after)
      await change({ action: 'clear' })
      check(general, before, after)
      await set(before)
      check(before, before, after)
    })
  )

  it('keeps the usual subfolder of a site that a party had as its folder', () =>
    setup(async ({ general, folder, set, route }) => {
      await set(join(general, 'Instagram'))
      await set(folder)
      expect(route({ customDownloadPath: join(general, posts) }).customDownloadPath).toBe(
        join(folder, posts)
      )
    }))

  it('leaves a former folder that was chosen for one download', () =>
    setup(async ({ root, folder, set, route }) => {
      await set(join(root, 'one'))
      await set(folder)
      const chosen = join(root, 'one', 'Mixes')
      expect(
        route({ customDownloadPath: chosen, sourceContext: undefined }, url, 'video')
          .customDownloadPath
      ).toBe(chosen)
    }))

  const strange = 'https://x.com/stranger/status/9'
  it.each(changes)(
    'sends waiting pasted links of strangers from %s to %s and back',
    (first, next) =>
      setup(async ({ root, general, change, set, route }) => {
        const [before, after] = [join(root, first), join(root, next)]
        const pasted = (kept, path, options) =>
          route(
            {
              sourceContext: undefined,
              settings: { downloadPath: kept },
              customDownloadPath: join(kept, path),
              ...options
            },
            strange,
            'video'
          ).customDownloadPath
        const check = (folder) => {
          for (const path of ['', 'YouTube/Atlas']) {
            // Links that waited before the party was saved on them are known by their folder.
            expect(pasted(before, path)).toBe(join(folder, path))
            expect(pasted(before, path, { partyId: 'p' })).toBe(join(folder, path))
            expect(pasted(general, path, { partyId: 'p' })).toBe(join(folder, path))
            expect(pasted(general, path)).toBe(join(general, path))
          }
        }
        await set(before)
        check(before)
        await set(after)
        check(after)
        await change({ action: 'clear' })
        check(general)
        // A new start of a finished collection names the present general folder, but keeps its own.
        await set(after)
        expect(
          route(
            { sourceContext: undefined, partyId: 'p', customDownloadPath: before },
            strange,
            'social-media'
          ).customDownloadPath
        ).toBe(after)
      })
  )

  it('leaves the folder that was chosen for one download of a party', () =>
    setup(async ({ root, folder, set, route }) => {
      const chosen = join(root, 'elsewhere')
      await set(join(root, 'one'))
      await set(folder)
      for (const options of [{ partyId: 'p' }, { settings: { downloadPath: join(root, 'one') } }]) {
        const task = { ...options, sourceContext: undefined, customDownloadPath: chosen }
        expect(route(task, strange, 'video').customDownloadPath).toBe(chosen)
      }
    }))

  it('never guesses between two parties that used the same folder', () =>
    setup(async ({ root, db, general, change, set, route }) => {
      await second(db)
      const shared = join(root, 'shared')
      const pasted = (options) =>
        route(
          {
            sourceContext: undefined,
            settings: { downloadPath: shared },
            customDownloadPath: join(shared, 'YouTube'),
            ...options
          },
          strange,
          'video'
        ).customDownloadPath
      await set(shared)
      await set(shared, { partyId: 'q' })
      expect(pasted()).toBe(join(shared, 'YouTube'))
      await set(join(root, 'north'))
      // One party left, the other stayed. The saved party decides, and without it nothing changes.
      expect(pasted()).toBe(join(shared, 'YouTube'))
      expect(pasted({ partyId: 'p' })).toBe(join(root, 'north', 'YouTube'))
      expect(pasted({ partyId: 'q' })).toBe(join(shared, 'YouTube'))
      await set(join(root, 'south'), { partyId: 'q' })
      expect(pasted()).toBe(join(shared, 'YouTube'))
      expect(pasted({ partyId: 'q' })).toBe(join(root, 'south', 'YouTube'))
      // Both lead to one place, so there is nothing left to guess.
      await change({ action: 'clear' })
      await change({ action: 'clear', partyId: 'q' })
      expect(pasted()).toBe(join(general, 'YouTube'))
    }))

  it('keeps a pasted link of a linked account with its party, but not from the own folder of the account', () =>
    setup(async ({ root, db, folder, set, route }) => {
      await second(db)
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('x','x','northline','https://x.com/northline')"
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('x','p')"))
      await set(folder)
      await set(join(root, 'southline'), { partyId: 'q' })
      // Only the address of a pasted link names its account.
      const target = () =>
        route(
          { partyId: 'q', sourceContext: undefined },
          'https://x.com/northline/status/9',
          'video'
        ).customDownloadPath
      expect(target()).toBe(join(root, 'southline'))
      const own = join(root, 'own')
      await set(own, { accountId: 'x' })
      expect(target()).toBe(own)
    }))

  it('sends a waiting batch download to the party that its account has now', () =>
    setup(async ({ root, db, general, folder, folders, set, route }) => {
      await second(db)
      const south = join(root, 'south')
      await set(folder)
      await set(south, { partyId: 'q' })
      const waiting = { partyId: 'p', customDownloadPath: join(general, posts) }
      expect(route(waiting).customDownloadPath).toBe(join(folder, posts))
      await run(db.exec("UPDATE claim SET party_id='q' WHERE account_id='a'"))
      await run(folders.refresh(db))
      expect(route(waiting).customDownloadPath).toBe(join(south, posts))
      // An account that no party holds any more leaves the download with the party of its batch.
      await run(db.exec("DELETE FROM claim WHERE account_id='a'"))
      await run(folders.refresh(db))
      expect(route(waiting).customDownloadPath).toBe(join(folder, posts))
    }))

  it('uses the party folder for a task that was saved with a blank general folder', () =>
    setup(async ({ folder, set, route }) => {
      await set(folder)
      for (const downloadPath of ['', ' ']) {
        expect(route({ settings: { downloadPath } }).customDownloadPath).toBe(folder)
      }
    }))

  it('reroutes a chosen folder only inside the general folder, unless the account has its own', () =>
    setup(async ({ root, general, folder, set, route }) => {
      await set(folder)
      const inside = join(general, 'Projects', 'a')
      const outside = join(root, 'else')
      expect(route({ customDownloadPath: inside }).customDownloadPath).toBe(
        join(folder, 'Projects', 'a')
      )
      expect(route({ customDownloadPath: outside }).customDownloadPath).toBe(outside)
      const own = join(root, 'own')
      await set(own, { accountId: 'a' })
      for (const customDownloadPath of [inside, outside]) {
        expect(route({ customDownloadPath }).customDownloadPath).toBe(own)
      }
    }))

  it('saves captions of a linked account in the Exports folder of the party', () =>
    setup(async ({ root, general, folder, set, route }) => {
      const captions = (options) => route(options, `${input.url}new`, 'subtitles')
      await set(folder)
      expect(captions({}).customDownloadPath).toBe(join(folder, 'Exports'))
      expect(captions({ customDownloadPath: join(general, 'Text') }).customDownloadPath).toBe(
        join(folder, 'Text')
      )
      expect(captions({ customDownloadPath: join(root, 'else') }).customDownloadPath).toBe(
        join(root, 'else')
      )
    }))

  it('moves files that an earlier change left in a former folder, and counts what stays', () =>
    setup(async ({ root, general, folder, set, change, save, where }) => {
      await set(folder)
      await save('old', join(folder, 'Instagram', 'old.mp4'))
      const next = join(root, 'next')
      expect(await set(next)).not.toHaveProperty('kept')
      const again = await set(next, { moveExisting: true })
      expect(again).toMatchObject({ moved: 1, kept: 1 })
      expect(await where('old')).toBe(join(next, 'Instagram', 'old.mp4'))
      // Clearing in between forgets no folder either.
      await change({ action: 'clear' })
      const last = join(root, 'last')
      expect(await set(last, { moveExisting: true })).toMatchObject({ moved: 1, kept: 1 })
      expect(await where('old')).toBe(join(last, 'Instagram', 'old.mp4'))
      // An account with its own folder keeps its files. They are named, not silently left out.
      await set(join(root, 'own'), { accountId: 'a' })
      await save('rest', join(general, 'rest.mp4'))
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 0, kept: 3 })
      expect(await where('rest')).toBe(join(general, 'rest.mp4'))
    }))

  it('moves files up when the new folder holds the general or the former folder', () =>
    setup(async ({ root, general, set, save, where }) => {
      await save('one', join(general, posts, 'one.mp4'))
      const all = join(root, 'parties')
      const inner = join(all, 'northline')
      expect(await set(root, { moveExisting: true })).toMatchObject({ moved: 1 })
      expect(await where('one')).toBe(join(root, posts, 'one.mp4'))
      await set(inner, { moveExisting: true })
      expect(await where('one')).toBe(join(inner, posts, 'one.mp4'))
      expect(await set(all, { moveExisting: true })).toMatchObject({ moved: 2 })
      expect(await where('one')).toBe(join(all, posts, 'one.mp4'))
      // Nothing is left to move the second time.
      expect(await set(all, { moveExisting: true })).toMatchObject({ moved: 0 })
      expect(await where('one')).toBe(join(all, posts, 'one.mp4'))
    }))

  /** A folder that leads to another drive, as `~/Videos` often does. */
  const link = (path, drive) => {
    mkdirSync(drive, { recursive: true })
    symlinkSync(drive, path)
  }
  /** An account that no party holds. Its files follow the party only when they are linked by hand. */
  const stranger = async (db) => {
    await second(db)
    await run(db.exec("DELETE FROM claim WHERE account_id='s'"))
  }
  const byHand = (db, id) =>
    run(db.exec('INSERT INTO party_item(party_id,item_id,task_id) VALUES (?,?,?)', 'p', id, id))

  it('moves files that a downloader saved under the real path of a linked general folder', () =>
    setup(async ({ root, general, folder, set, save, where }) => {
      const drive = join(root, 'disk', 'media')
      link(general, drive)
      await save('named', join(general, posts, 'named.mp4'))
      await save('real', join(drive, 'X', 'northline', 'real.mp4'))
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 2, kept: 1 })
      expect(await where('named')).toBe(join(folder, posts, 'named.mp4'))
      expect(await where('real')).toBe(join(folder, 'X', 'northline', 'real.mp4'))
    }))

  it('moves files that lie under the real path of a linked former folder', () =>
    setup(async ({ root, folder, set, save, where }) => {
      const drive = join(root, 'disk')
      link(folder, drive)
      await set(folder)
      await save('real', join(drive, 'X', 'northline', 'real.mp4'))
      const next = join(root, 'next')
      expect(await set(next, { moveExisting: true })).toMatchObject({ moved: 1, kept: 1 })
      expect(await where('real')).toBe(join(next, 'X', 'northline', 'real.mp4'))
    }))

  it('leaves files that lie in the new folder already, under whichever name', () =>
    setup(async ({ root, general, set, save, where }) => {
      const drive = join(root, 'disk')
      link(general, drive)
      const named = join(general, 'northline', 'X', 'named.mp4')
      const real = join(drive, 'northline', 'X', 'real.mp4')
      await save('named', named)
      await save('real', real)
      const inside = join(drive, 'northline')
      expect(await set(inside, { moveExisting: true })).toMatchObject({ moved: 0, kept: 1 })
      // The same folder under its other name moves nothing either.
      const other = join(general, 'northline')
      expect(await set(other, { moveExisting: true })).toMatchObject({ moved: 0, kept: 1 })
      expect(await where('named')).toBe(named)
      expect(await where('real')).toBe(real)
    }))

  it('moves files below a usual subfolder that leads to another drive', () =>
    setup(async ({ root, general, folder, set, save, where }) => {
      mkdirSync(general)
      link(join(general, 'X'), join(root, 'disk'))
      await save('far', join(general, 'X', 'northline', 'far.mp4'))
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 1 })
      expect(await where('far')).toBe(join(folder, 'X', 'northline', 'far.mp4'))
    }))

  it('counts no file as left behind that lies in the linked folder of its account', () =>
    setup(async ({ root, folder, set, save }) => {
      const own = join(root, 'own')
      link(own, join(root, 'disk'))
      await set(own, { accountId: 'a' })
      await save('mine', join(root, 'disk', 'mine.mp4'))
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 0, kept: 1 })
    }))

  it('drops an exact route into a former folder that was reached through a link', () =>
    setup(async ({ root, folder, tasks, change, set, save }) => {
      const drive = join(root, 'disk')
      link(folder, drive)
      await set(folder)
      await save('one', join(drive, 'Videos', 'one.mp4'))
      const key = assetKey(tasks.one.input)
      await run(saveRoutes(root, (saved) => ({ ...saved, [key]: join(drive, 'Videos') })))
      await change({ action: 'clear' })
      expect(routes(root)).not.toHaveProperty([key])
    }))

  it('does not repeat the subfolders of the downloader in the exact route of a moved post', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save, where }) => {
      const post = 'https://x.com/stranger/status/1'
      const options = { sourceContext: undefined }
      const usual = join('X', 'stranger', 'c.mp4')
      await stranger(db)
      await save('c', join(general, usual), { account: 's' })
      tasks.c.input = {
        url: post,
        kind: 'social-media',
        options: { settings: { downloadPath: general } }
      }
      await byHand(db, 'c')
      const next = () => route(options, post, 'social-media').customDownloadPath
      expect(next()).toBeUndefined()
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 1 })
      expect(await where('c')).toBe(join(folder, usual))
      // The downloader adds X/stranger to this folder itself.
      expect(next()).toBe(folder)
      const two = join(root, 'two')
      expect(await set(two, { moveExisting: true })).toMatchObject({ moved: 1 })
      expect(await where('c')).toBe(join(two, usual))
      expect(next()).toBe(two)
      await change({ action: 'clear' })
      expect(next()).toBeUndefined()
    }))

  it('keeps the subfolders that a post was moved to or that its task names', () =>
    setup(async ({ root, db, general, folder, tasks, set, route, save }) => {
      const strange = { sourceContext: undefined }
      const next = (id) => route(tasks[id].input.options, tasks[id].input.url).customDownloadPath
      // The person moved this one to a folder below the general folder before.
      await stranger(db)
      await save('chosen', join(general, 'Best', 'chosen.mp4'), { account: 's', options: strange })
      const key = assetKey(tasks.chosen.input)
      await run(saveRoutes(root, (saved) => ({ ...saved, [key]: join(general, 'Best') })))
      // Here the task names the subfolders below another folder. An exact route replaces them.
      const profile = join(general, 'Instagram', 'stranger')
      const title = join('Instagram', 'stranger', 'Highlights', 'Tour')
      await save('tour', join(general, title, 'tour.mp4'), {
        account: 's',
        options: {
          ...strange,
          customDownloadPath: join(profile, 'Highlights'),
          galleryDlBaseDirectory: profile,
          galleryDlDirectorySegments: ['Highlights', '{highlight_title}']
        }
      })
      await byHand(db, 'chosen')
      await byHand(db, 'tour')
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 2 })
      expect(next('chosen')).toBe(join(folder, 'Best'))
      expect(next('tour')).toBe(join(folder, title))
      const two = join(root, 'two')
      expect(await set(two, { moveExisting: true })).toMatchObject({ moved: 2 })
      expect(next('chosen')).toBe(join(two, 'Best'))
      expect(next('tour')).toBe(join(two, title))
    }))

  it('gives no exact route to an address that names more than one download', () =>
    setup(async ({ root, db, general, folder, tasks, set, route, save, where }) => {
      await second(db)
      await run(db.exec("DELETE FROM claim WHERE account_id='s'"))
      const stranger = 'https://www.instagram.com/southline/'
      await save('hand', join(general, 'Instagram', 'hand.mp4'), { account: 's' })
      tasks.hand.input = {
        url: stranger,
        kind: input.kind,
        options: { settings: { downloadPath: general }, sourceContext: undefined }
      }
      await run(
        db.exec("INSERT INTO party_item(party_id,item_id,task_id) VALUES ('p','hand','hand')")
      )
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 1 })
      expect(await where('hand')).toBe(join(folder, 'Instagram', 'hand.mp4'))
      const strange = { sourceContext: undefined, customDownloadPath: join(general, 'Instagram') }
      expect(route(strange, stranger).customDownloadPath).toBe(join(general, 'Instagram'))
      expect(Object.values(routes(root))).not.toContain(join(folder, 'Instagram'))
    }))

  it('drops the exact routes of moved files when the party folder is cleared or replaced', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save }) => {
      const options = {
        sourceContext: undefined,
        customDownloadPath: join(general, 'Videos')
      }
      await second(db)
      await run(db.exec("DELETE FROM claim WHERE account_id='s'"))
      await save('hand', join(general, 'Videos', 'hand.mp4'), { account: 's', options })
      await run(
        db.exec("INSERT INTO party_item(party_id,item_id,task_id) VALUES ('p','hand','hand')")
      )
      const retry = () => route(options, tasks.hand.input.url).customDownloadPath
      await set(folder, { moveExisting: true })
      expect(retry()).toBe(join(folder, 'Videos'))
      await change({ action: 'clear' })
      expect(retry()).toBe(join(general, 'Videos'))
      await set(folder, { moveExisting: true })
      await set(join(root, 'other'), { moveExisting: true })
      expect(retry()).toBe(join(root, 'other', 'Videos'))
      await set(folder)
      expect(retry()).toBe(join(general, 'Videos'))
    }))

  it('shows, uses and clears one folder for an account that was merged under a new name', () =>
    setup(async ({ root, db, general, folder, folders, change, set, route, save, where }) => {
      const own = join(root, 'own')
      await set(own, { accountId: 'a' })
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('n','instagram','northline.new','https://www.instagram.com/northline.new/')"
        )
      )
      await run(db.exec("UPDATE account SET canonical='n' WHERE id='a'"))
      await run(db.exec("UPDATE claim SET account_id='n'"))
      await save('late', join(general, 'late.mp4'), { account: 'n' })
      const read = () => run(folders.read(db, { partyId: 'p' }))
      await run(folders.refresh(db))
      expect((await read()).accounts).toEqual([{ accountId: 'n', directory: own }])
      const renamed = {
        sourceContext: { site: 'instagram', account: 'northline.new', version: 1 }
      }
      expect(route({}).customDownloadPath).toBe(own)
      expect(route(renamed).customDownloadPath).toBe(own)
      expect(await set(folder, { moveExisting: true })).toMatchObject({ moved: 0 })
      expect(await where('late')).toBe(join(general, 'late.mp4'))
      await change({ action: 'clear', accountId: 'n' })
      expect((await read()).accounts).toEqual([])
      expect(route({}).customDownloadPath).toBe(folder)
      expect(route(renamed).customDownloadPath).toBe(folder)
    }))

  it('takes a shared account folder back when the join of two accounts is undone', () =>
    setup(async ({ root, db, folder, folders, change, set, route }) => {
      const own = join(root, 'own')
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('n','instagram','northline.new','https://www.instagram.com/northline.new/')"
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('n','p')"))
      await set(own, { accountId: 'a' })
      const renamed = {
        sourceContext: { site: 'instagram', account: 'northline.new', version: 1 }
      }
      const profile = 'https://www.instagram.com/northline.new/'
      const custom = (options) => route(options).customDownloadPath
      const owners = async () => (await run(folders.read(db, { partyId: 'p' }))).accounts
      const merge = async (source, target) => {
        await run(db.exec('DELETE FROM claim WHERE account_id=?', source))
        await run(db.exec('UPDATE account SET canonical=? WHERE id=?', target, source))
        await run(folders.refresh(db))
      }
      const undo = async (source) => {
        await run(db.exec('UPDATE account SET canonical=NULL WHERE id=?', source))
        await run(db.exec("INSERT INTO claim VALUES (?,'p')", source))
        await run(folders.refresh(db))
      }
      await set(folder)
      const apart = readFileSync(join(root, 'party-destinations.json'), 'utf8')
      expect([custom({}), custom(renamed)]).toEqual([own, folder])
      // The folder belongs to the account that is joined, or to the one that it is joined to.
      for (const [source, target] of [
        ['a', 'n'],
        ['n', 'a']
      ]) {
        await merge(source, target)
        expect([custom({}), custom(renamed)]).toEqual([own, own])
        expect(profileDestination(root, profile)).toBe(own)
        expect(await owners()).toEqual([{ accountId: target, directory: own }])
        // A second refresh does not turn the shared folder into an own one.
        await run(folders.refresh(db))
        await undo(source)
        expect([custom({}), custom(renamed)]).toEqual([own, folder])
        expect(profileDestination(root, profile)).toBeUndefined()
        expect(await owners()).toEqual([{ accountId: 'a', directory: own }])
        expect(JSON.parse(readFileSync(join(root, 'party-destinations.json'), 'utf8'))).toEqual(
          JSON.parse(apart)
        )
      }
      // Clearing the folder of the joined account clears it for both names, also after the undo.
      await merge('a', 'n')
      await change({ action: 'clear', accountId: 'n' })
      expect([custom({}), custom(renamed)]).toEqual([folder, folder])
      await undo('a')
      expect([custom({}), custom(renamed)]).toEqual([folder, folder])
      expect(await owners()).toEqual([])
    }))

  it('uses the account folder that is shown when joined names have different ones', () =>
    setup(async ({ root, db, folder, folders, set, route }) => {
      const [first, second] = ['first', 'second'].map((name) => join(root, name))
      for (const id of ['b', 'c']) {
        const url = `https://www.instagram.com/northline.${id}/`
        await run(
          db.exec(
            'INSERT INTO account(id,site,handle,url) VALUES (?,?,?,?)',
            id,
            'instagram',
            `northline.${id}`,
            url
          )
        )
        await run(db.exec("INSERT INTO claim VALUES (?,'p')", id))
      }
      const goes = (account) =>
        route({ sourceContext: { site: 'instagram', account, version: 1 } }).customDownloadPath
      const merge = async (source) => {
        await run(db.exec('DELETE FROM claim WHERE account_id=?', source))
        await run(db.exec("UPDATE account SET canonical='c' WHERE id=?", source))
        await run(folders.refresh(db))
      }
      await set(folder)
      await set(first, { accountId: 'a' })
      await set(second, { accountId: 'b' })
      expect(goes('northline.c')).toBe(folder)
      for (const source of ['a', 'b']) {
        await merge(source)
        const { accounts } = await run(folders.read(db, { partyId: 'p' }))
        expect(accounts).toContainEqual({ accountId: 'c', directory: first })
        expect(goes('northline.c')).toBe(first)
        expect(profileDestination(root, 'https://www.instagram.com/northline.c/')).toBe(first)
        expect([goes('northline'), goes('northline.b')]).toEqual([first, second])
      }
    }))

  it('uses the account folder that is shown after a split and a join', () =>
    setup(async ({ root, db, general, folder, folders, change, set, route, save, where }) => {
      const page = (handle) => `https://www.instagram.com/${handle}/`
      const linked = async (id, handle) => {
        await run(
          db.exec(
            "INSERT INTO account(id,site,handle,url) VALUES (?,'instagram',?,?)",
            id,
            handle,
            page(handle)
          )
        )
        await run(db.exec("INSERT INTO claim VALUES (?,'p')", id))
      }
      const joined = async (source, target) => {
        await run(db.exec('DELETE FROM claim WHERE account_id=?', source))
        await run(db.exec('UPDATE account SET canonical=? WHERE id=?', target, source))
        await run(folders.refresh(db))
      }
      /** The shown folder of each account is the one that its next download gets. */
      const goes = async (expected) => {
        const { accounts } = await run(folders.read(db, { partyId: 'p' }))
        expect(
          Object.fromEntries(accounts.map(({ accountId, directory }) => [accountId, directory]))
        ).toEqual(expected)
        for (const [id, handle] of [
          ['a', 'northline'],
          ['c', 'northline.c']
        ]) {
          const context = { sourceContext: { site: 'instagram', account: handle, version: 1 } }
          expect(route(context).customDownloadPath, id).toBe(expected[id] ?? folder)
          expect(profileDestination(root, page(handle)), id).toBe(expected[id])
        }
      }
      const media = makeMediaDestinations(
        root,
        async () => undefined,
        () => undefined,
        async () => {}
      )
      const move = (accountId, directory) =>
        run(
          media
            .move(db, { partyId: 'p', scope: { accountId } })
            .pipe(Effect.provideService(PartyChosenPath, Option.some(directory)))
        )
      const [own, third, fourth] = ['own', 'third', 'fourth'].map((name) => join(root, name))
      await linked('c', 'northline.c')
      await set(folder)
      await set(own, { accountId: 'a' })
      // A split gives the new account the same name. Then that account is joined to a third one.
      await linked('split', 'northline')
      await joined('split', 'c')
      await goes({ a: own })
      await set(third, { accountId: 'c' })
      await goes({ a: own, c: third })
      await set(fourth, { accountId: 'a' })
      await goes({ a: fourth, c: third })
      await change({ action: 'clear', accountId: 'c' })
      await goes({ a: fourth })
      await save('late', join(general, 'late.mp4'), { account: 'c' })
      expect(await move('c', third)).toMatchObject({ moved: 1 })
      expect(await where('late')).toBe(join(third, 'late.mp4'))
      await goes({ a: fourth, c: third })
      expect(await move('a', own)).toMatchObject({ cancelled: false })
      await goes({ a: own, c: third })
      await change({ action: 'clear', accountId: 'a' })
      await goes({ c: third })
      await run(folders.refresh(db))
      await goes({ c: third })
    }))

  it('lends the folder of a common name to the joined names of each account that has it', () =>
    setup(async ({ root, db, folder, folders, change, set, route }) => {
      const [own, next] = ['own', 'next'].map((name) => join(root, name))
      const former = {
        sourceContext: { site: 'instagram', account: 'northline.old', version: 1 }
      }
      const add = "INSERT INTO account(id,site,handle,url,canonical) VALUES (?,'instagram',?,?,?)"
      const old = 'https://www.instagram.com/northline.old/'
      await run(db.exec(add, 'old', 'northline.old', old, 'a'))
      await run(db.exec(add, 'split', 'northline', url, null))
      await run(db.exec("INSERT INTO claim VALUES ('split','p')"))
      await set(folder)
      const goes = async (directory) => {
        const { accounts } = await run(folders.read(db, { partyId: 'p' }))
        expect(accounts).toEqual(
          directory ? ['a', 'split'].map((accountId) => ({ accountId, directory })) : []
        )
        expect(route({}).customDownloadPath).toBe(directory ?? folder)
        expect(route(former).customDownloadPath).toBe(directory ?? folder)
      }
      await goes()
      for (const directory of [own, next]) {
        await set(directory, { accountId: 'split' })
        await goes(directory)
      }
      await change({ action: 'clear', accountId: 'split' })
      await goes()
      await set(own, { accountId: 'a' })
      await goes(own)
      await change({ action: 'clear', accountId: 'a' })
      await goes()
      // Each account can also change or clear the folder that the other one had chosen.
      for (const [first, second] of [
        ['a', 'split'],
        ['split', 'a']
      ]) {
        await set(own, { accountId: first })
        await set(next, { accountId: second })
        await goes(next)
        await set(own, { accountId: first })
        await change({ action: 'clear', accountId: second })
        await goes()
      }
    }))

  it('sends downloads of a name to the party of its account, not to one with a joined former name', () =>
    setup(async ({ root, db, folder, folders, set, route }) => {
      const page = 'https://www.instagram.com/northline.z/'
      await run(db.exec("INSERT INTO party VALUES ('q','Southline','person','s')"))
      // A split keeps the name. The new account goes to another party, and the first one is joined to a third.
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('split','instagram','northline',?),('z','instagram','northline.z',?)",
          url,
          page
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('split','q'),('z','p')"))
      await set(folder)
      // Two present accounts have the name here, so it decides nothing.
      expect(route({}).customDownloadPath).toBeUndefined()
      await run(db.exec("DELETE FROM claim WHERE account_id='a'"))
      await run(db.exec("UPDATE account SET canonical='z' WHERE id='a'"))
      await run(folders.refresh(db))
      expect(route({}).customDownloadPath).toBeUndefined()
      const second = join(root, 'southline')
      await set(second, { partyId: 'q' })
      expect(route({}).customDownloadPath).toBe(second)
      const third = { sourceContext: { site: 'instagram', account: 'northline.z', version: 1 } }
      expect(route(third).customDownloadPath).toBe(folder)
    }))

  it('drops the exact routes of every account that loses its folder with a common name', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save, where }) => {
      const own = join(root, 'own')
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('split','instagram','northline',?)",
          url
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('split','p')"))
      await set(folder)
      const later = (id) => route({}, tasks[id].input.url).customDownloadPath
      for (const [index, accountId] of ['a', 'split'].entries()) {
        const id = `post${index}`
        await save(id, join(general, `${id}.mp4`), { account: 'split' })
        await set(own, { accountId: 'split', moveExisting: true })
        expect(await where(id)).toBe(join(own, `${id}.mp4`))
        expect(later(id)).toBe(own)
        await change({ action: 'clear', accountId })
        expect(later(id), accountId).toBe(folder)
      }
    }))

  it('drops the exact route of a moved file that is missing while its folder changes', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save, where }) => {
      const own = join(root, 'own')
      const other = join(root, 'other')
      const options = { customDownloadPath: join(general, 'Videos') }
      const later = (id) => route(options, tasks[id].input.url).customDownloadPath
      const missing = (id) => run(db.exec('UPDATE occurrence SET available=0 WHERE id=?', id))
      for (const [id, next, expected] of [
        ['cleared', () => change({ action: 'clear', accountId: 'a' }), join(general, 'Videos')],
        ['replaced', () => set(other, { accountId: 'a' }), other]
      ]) {
        await save(id, join(general, 'Videos', `${id}.mp4`), { options })
        await set(own, { accountId: 'a', moveExisting: true })
        expect(await where(id)).toBe(join(own, `${id}.mp4`))
        expect(later(id)).toBe(own)
        await missing(id)
        await next()
        expect(later(id), id).toBe(expected)
      }
      // The same for the folder of the party. A pasted link has no account that decides.
      const pasted = { ...options, sourceContext: undefined }
      await second(db)
      await run(db.exec("DELETE FROM claim WHERE account_id='s'"))
      await save('hand', join(general, 'Videos', 'hand.mp4'), { account: 's', options: pasted })
      await run(
        db.exec("INSERT INTO party_item(party_id,item_id,task_id) VALUES ('p','hand','hand')")
      )
      const retry = () => route(pasted, tasks.hand.input.url).customDownloadPath
      await set(folder, { moveExisting: true })
      expect(retry()).toBe(join(folder, 'Videos'))
      await missing('hand')
      await change({ action: 'clear' })
      expect(retry()).toBe(join(general, 'Videos'))
    }))

  it('keeps the exact routes when the same account folder is chosen again', () =>
    setup(async ({ root, general, tasks, set, save }) => {
      const own = join(root, 'own')
      const file = join(root, 'party-destinations.json')
      await save('post', join(general, 'post.mp4'))
      await set(own, { accountId: 'a', moveExisting: true })
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      expect(saved[assetKey(tasks.post.input)]).toBe(own)
      await set(own, { accountId: 'a' })
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(saved)
    }))

  it('drops the exact routes of a joined account whose name is common', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save }) => {
      const own = join(root, 'own')
      await set(folder)
      await save('joined', join(general, 'joined.mp4'))
      await set(own, { accountId: 'a', moveExisting: true })
      expect(route({}, tasks.joined.input.url).customDownloadPath).toBe(own)
      // The account is joined to another one, and a third account of the party has its name.
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('n','instagram','northline.new','https://www.instagram.com/northline.new/')"
        )
      )
      await run(db.exec("UPDATE account SET canonical='n' WHERE id='a'"))
      await run(db.exec("UPDATE claim SET account_id='n' WHERE account_id='a'"))
      await run(db.exec("UPDATE observation SET account_id='n' WHERE account_id='a'"))
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('split','instagram','northline',?)",
          url
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('split','p')"))
      await change({ action: 'clear', accountId: 'split' })
      expect(route({}, tasks.joined.input.url).customDownloadPath).toBe(folder)
    }))

  it('takes back the exact routes into the former folder when Move files changes the folder', () =>
    setup(async ({ root, db, general, tasks, set, route, save, where }) => {
      const own = join(root, 'own')
      const next = join(root, 'next')
      const later = (id) => route({}, tasks[id].input.url).customDownloadPath
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('split','instagram','northline',?)",
          url
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('split','p')"))
      for (const [id, account] of [
        ['moved', 'a'],
        ['stuck', 'a'],
        ['other', 'split']
      ]) {
        await save(id, join(general, `${id}.mp4`), { account })
      }
      for (const accountId of ['a', 'split']) {
        await set(own, { accountId, moveExisting: true })
      }
      expect(['moved', 'stuck', 'other'].map(later)).toEqual([own, own, own])
      // One file cannot be moved, because it changed after the last scan.
      writeFileSync(await where('stuck'), 'changed')
      const media = makeMediaDestinations(
        root,
        async () => next,
        (id) => tasks[id],
        async () => {}
      )
      // The second one is the file that the account has from the start.
      expect(await run(media.move(db, { partyId: 'p', scope: { accountId: 'a' } }))).toEqual({
        moved: 2,
        cancelled: false,
        incomplete: 1
      })
      expect(await where('moved')).toBe(join(next, 'moved.mp4'))
      expect(['moved', 'stuck', 'other'].map(later)).toEqual([next, next, next])
    }))

  it('takes the posts of pasted links along when the folder of their account changes', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save, where }) => {
      const [own, next, third] = ['own', 'next', 'third'].map((name) => join(root, name))
      // Only its exact route tells where such a post goes.
      const options = { sourceContext: undefined }
      const later = () =>
        ['moved', 'stuck'].map((id) => route(options, tasks[id].input.url).customDownloadPath)
      for (const id of ['moved', 'stuck']) {
        await save(id, join(general, `${id}.mp4`), { options })
      }
      await set(folder)
      await set(own, { accountId: 'a', moveExisting: true })
      expect(later()).toEqual([own, own])
      // One file cannot be moved, because it changed after the last scan.
      writeFileSync(await where('stuck'), 'changed')
      const media = makeMediaDestinations(
        root,
        async () => next,
        (id) => tasks[id],
        async () => {}
      )
      expect(await run(media.move(db, { partyId: 'p', scope: { accountId: 'a' } }))).toMatchObject({
        incomplete: 1
      })
      expect(await where('moved')).toBe(join(next, 'moved.mp4'))
      expect(later()).toEqual([next, next])
      await set(third, { accountId: 'a' })
      expect(later()).toEqual([third, third])
      await change({ action: 'clear', accountId: 'a' })
      expect(later()).toEqual([undefined, undefined])
    }))

  it('leaves the posts of an account in its own folder when only a former name is common', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save }) => {
      const [own, next] = ['own', 'next'].map((name) => join(root, name))
      const add = "INSERT INTO account(id,site,handle,url,canonical) VALUES (?,'instagram',?,?,?)"
      const page = 'https://www.instagram.com/northline.b/'
      await run(db.exec(add, 'b', 'northline.b', page, null))
      await run(db.exec(add, 'old', 'northline', url, 'b'))
      await run(db.exec("INSERT INTO claim VALUES ('b','p')"))
      const options = { sourceContext: undefined }
      const later = (id) => route(options, tasks[id].input.url).customDownloadPath
      await save('first', join(general, 'first.mp4'), { options })
      await save('second', join(general, 'second.mp4'), { account: 'b', options })
      await set(folder)
      for (const accountId of ['a', 'b']) {
        await set(own, { accountId, moveExisting: true })
      }
      expect(['first', 'second'].map(later)).toEqual([own, own])
      await set(next, { accountId: 'a' })
      expect(['first', 'second'].map(later)).toEqual([next, own])
      await change({ action: 'clear', accountId: 'a' })
      expect(['first', 'second'].map(later)).toEqual([undefined, own])
    }))

  /** Link a second account to the party. */
  const linkSecond = async (db, id = 'b', handle = 'northline.b') => {
    await run(
      db.exec(
        "INSERT INTO account(id,site,handle,url) VALUES (?,'instagram',?,?)",
        id,
        handle,
        `https://www.instagram.com/${handle}/`
      )
    )
    await run(db.exec("INSERT INTO claim VALUES (?,'p')", id))
  }
  /** What the library notes about an account that is tagged in a post of another one. */
  const tag = (db, file, account, id) =>
    run(
      db.exec(
        `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
         VALUES (?,?,?,?,'tagged',?,'',?,'structured-tag-post','supported')`,
        id,
        file,
        account,
        account,
        file,
        `tag:${file}`
      )
    )

  it('leaves a post in the folder of its account when an account tagged in it changes', () =>
    setup(async ({ root, db, general, folder, tasks, change, set, route, save }) => {
      const [own, next] = ['own', 'next'].map((name) => join(root, name))
      const options = { sourceContext: undefined }
      const later = () =>
        ['first', 'second'].map((id) => route(options, tasks[id].input.url).customDownloadPath)
      await linkSecond(db)
      await save('first', join(general, 'first.mp4'), { options })
      await save('second', join(general, 'second.mp4'), { account: 'b', options })
      await tag(db, 'second', 'a', '0')
      await set(folder)
      // The files of an account include the posts that it is tagged in.
      await set(own, { accountId: 'a', moveExisting: true })
      expect(later()).toEqual([own, own])
      await set(own, { accountId: 'b' })
      await set(next, { accountId: 'a' })
      expect(later()).toEqual([next, own])
      await change({ action: 'clear', accountId: 'a' })
      expect(later()).toEqual([undefined, own])
      await set(own, { accountId: 'a', moveExisting: true })
      await change({ action: 'clear', accountId: 'b' })
      expect(later()).toEqual([own, undefined])
    }))

  it('drops the route of a post when a tagged account without its download gives up the folder', () =>
    setup(async ({ root, db, general, folder, tasks, set, route, save }) => {
      const [own, next] = ['own', 'next'].map((name) => join(root, name))
      await linkSecond(db)
      await save('second', join(general, 'second.mp4'), { account: 'b' })
      await tag(db, 'second', 'a', '0')
      await set(folder)
      await set(own, { accountId: 'a', moveExisting: true })
      await set(next, { accountId: 'a' })
      const context = { sourceContext: { site: 'instagram', account: 'northline.b', version: 1 } }
      expect(route(context, tasks.second.input.url).customDownloadPath).toBe(folder)
    }))

  it('sends a post that two accounts downloaded to the folder of each', () =>
    setup(async ({ root, db, general, folder, tasks, set, route, save }) => {
      const [own, next] = ['own', 'next'].map((name) => join(root, name))
      await linkSecond(db)
      await save('first', join(general, 'first.mp4'))
      await save('second', join(general, 'second.mp4'), { account: 'b' })
      tasks.second.input.url = tasks.first.input.url
      await tag(db, 'second', 'a', '0')
      await set(folder)
      for (const accountId of ['a', 'b']) {
        await set(own, { accountId, moveExisting: true })
      }
      await set(next, { accountId: 'a' })
      const later = ['northline', 'northline.b'].map(
        (handle) =>
          route(
            { sourceContext: { site: 'instagram', account: handle, version: 1 } },
            tasks.first.input.url
          ).customDownloadPath
      )
      expect(later).toEqual([next, own])
    }))

  it('takes the posts of a joined account along when its former name is common', () =>
    setup(async ({ root, db, general, folder, folders, tasks, change, set, route, save }) => {
      const [own, next] = ['own', 'next'].map((name) => join(root, name))
      const options = { sourceContext: undefined }
      const later = () =>
        ['first', 'joined'].map((id) => route(options, tasks[id].input.url).customDownloadPath)
      await linkSecond(db, 'c', 'northline.c')
      await linkSecond(db, 'split', 'northline')
      await save('first', join(general, 'first.mp4'), { options })
      await save('joined', join(general, 'joined.mp4'), { account: 'split', options })
      await set(folder)
      await set(own, { accountId: 'a', moveExisting: true })
      await set(own, { accountId: 'split', moveExisting: true })
      expect(later()).toEqual([own, own])
      await run(db.exec("DELETE FROM claim WHERE account_id='split'"))
      await run(db.exec("UPDATE account SET canonical='c' WHERE id='split'"))
      await run(db.exec("UPDATE observation SET account_id='c' WHERE account_id='split'"))
      await run(folders.refresh(db))
      await set(next, { accountId: 'c' })
      expect(later()).toEqual([own, next])
      await change({ action: 'clear', accountId: 'c' })
      expect(later()).toEqual([own, undefined])
      expect(profileDestination(root, url)).toBe(own)
    }))

  for (const order of ['first', 'last']) {
    it(`gives a post to the account that downloaded it, with the tag of another one ${order}`, () =>
      setup(async ({ root, db, general, folder, tasks, set, route, save, where }) => {
        const own = join(folder, 'own')
        const second = join(root, 'second')
        await linkSecond(db)
        await save('first', join(general, 'first.mp4'))
        await save('pasted', join(general, 'pasted.mp4'), { account: 'b' })
        // The account of the download decides, not the order of the notes.
        await tag(db, 'pasted', 'a', order === 'first' ? '0' : 'z')
        const later = () =>
          ['northline', 'northline.b'].map(
            (handle, index) =>
              route(
                { sourceContext: { site: 'instagram', account: handle, version: 1 } },
                tasks[index === 0 ? 'first' : 'pasted'].input.url
              ).customDownloadPath
          )
        await set(folder)
        await set(own, { accountId: 'a', moveExisting: true })
        expect(await where('pasted')).toBe(join(own, 'pasted.mp4'))
        expect(later()).toEqual([own, own])
        await set(second)
        expect(later()).toEqual([own, second])
        expect(await set(second, { moveExisting: true })).toMatchObject({ moved: 1 })
        expect(await where('pasted')).toBe(join(second, 'own', 'pasted.mp4'))
        expect(await where('first')).toBe(join(own, 'first.mp4'))
      }))
  }

  it('keeps the posts of an account folder that lies in the party folder', () =>
    setup(async ({ root, general, folder, tasks, change, set, route, save }) => {
      const own = join(folder, 'own')
      const options = { sourceContext: undefined }
      const later = () => route(options, tasks.pasted.input.url).customDownloadPath
      await save('pasted', join(general, 'pasted.mp4'), { options })
      await set(folder)
      await set(own, { accountId: 'a', moveExisting: true })
      expect(later()).toBe(own)
      await set(join(root, 'second'))
      expect(later()).toBe(own)
      await set(folder)
      await change({ action: 'clear' })
      expect(later()).toBe(own)
      await change({ action: 'clear', accountId: 'a' })
      expect(later()).toBeUndefined()
    }))

  it('keeps a party folder that is set while the last account folder is cleared', () =>
    setup(async ({ root, db, folder, folders, change, set, route }) => {
      const own = join(root, 'own')
      for (let round = 0; round < 20; round += 1) {
        await set(own, { accountId: 'a' })
        await Promise.all([
          change({ action: 'clear', accountId: 'a' }),
          new Promise((resolve) => setTimeout(resolve, round / 8)).then(() => set(folder))
        ])
        const { directory, accounts } = await run(folders.read(db, { partyId: 'p' }))
        expect({ round, directory, accounts }).toEqual({ round, directory: folder, accounts: [] })
        expect(route({}).customDownloadPath).toBe(folder)
        await change({ action: 'clear' })
      }
    }))

  it('leaves the folder of an account alone whose name another party holds too', () =>
    setup(async ({ root, db, general, folder, folders, change, set, route, save, where }) => {
      const own = join(root, 'own')
      const file = join(root, 'party-destinations.json')
      await run(db.exec("INSERT INTO party VALUES ('q','Southline','person','s')"))
      await set(folder)
      await set(own, { accountId: 'a' })
      await save('late', join(general, 'late.mp4'))
      const saved = readFileSync(file, 'utf8')
      let asked = 0
      const pick = async () => {
        asked += 1
        return join(root, 'other')
      }
      const mover = makeFileMover(
        () => undefined,
        async () => {}
      )
      const window = makePartyFolders({
        root,
        route: { general: () => general },
        choose: pick,
        mover
      })
      const media = makeMediaDestinations(
        root,
        pick,
        () => undefined,
        async () => {}
      )
      const attempts = (accountId, partyId) => {
        const target = { partyId, accountId }
        const preset = Effect.provideService(PartyChosenPath, Option.some(join(root, 'other')))
        const move = { partyId, scope: { accountId } }
        return [
          window.change(db, { ...target, action: 'clear' }),
          window.change(db, { ...target, action: 'choose', moveExisting: true }),
          window.change(db, { ...target, action: 'choose', moveExisting: false }).pipe(preset),
          window.check(db, { ...target, action: 'choose', moveExisting: true }),
          media.move(db, move),
          media.move(db, move).pipe(preset),
          media.check(db, move)
        ]
      }
      const refused = async (accountId, partyId, holder) => {
        for (const attempt of attempts(accountId, partyId)) {
          expect(await run(Effect.flip(attempt))).toMatchObject({ code: 'claimed', holder })
        }
        expect(asked).toBe(0)
        expect(readFileSync(file, 'utf8')).toBe(saved)
        expect(existsSync(join(root, 'other'))).toBe(false)
        expect(await where('late')).toBe(join(general, 'late.mp4'))
      }
      // A split keeps the name. The new account can then go to another party.
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('split','instagram','Northline',?)",
          url
        )
      )
      await run(db.exec("INSERT INTO claim VALUES ('split','q')"))
      await refused('a', 'p', { id: 'q', name: 'Southline' })
      await refused('split', 'q', { id: 'p', name: 'Northline' })
      // A joined account gives its name back to the one that still has it. Both accounts are free again.
      await run(
        db.exec(
          "INSERT INTO account(id,site,handle,url) VALUES ('s','instagram','southline','https://www.instagram.com/southline/')"
        )
      )
      await run(db.exec("UPDATE claim SET account_id='s' WHERE account_id='split'"))
      await run(db.exec("UPDATE account SET canonical='s' WHERE id='split'"))
      const [other, next] = ['southline', 'next'].map((name) => join(root, name))
      const southline = () => profileDestination(root, 'https://www.instagram.com/southline/')
      const northline = () => profileDestination(root, url)
      const theirs = (request) =>
        run(window.change(db, { ...request, partyId: 'q', accountId: 's' }))
      await run(folders.refresh(db))
      expect([northline(), southline()]).toEqual([own, undefined])
      const choose = window.change(db, {
        partyId: 'q',
        accountId: 's',
        action: 'choose',
        moveExisting: false
      })
      await run(Effect.provideService(choose, PartyChosenPath, Option.some(other)))
      expect([northline(), southline()]).toEqual([own, other])
      await set(next, { accountId: 'a' })
      expect([northline(), southline()]).toEqual([next, other])
      expect((await run(folders.read(db, { partyId: 'q' }))).accounts).toEqual([
        { accountId: 's', directory: other }
      ])
      await theirs({ action: 'clear' })
      expect([northline(), southline()]).toEqual([next, undefined])
      // The folder of the whole party has nothing to do with it.
      expect(await set(join(root, 'second'))).toMatchObject({ cancelled: false })

      // Another account of the same party, or of none, takes nothing from anyone.
      await run(db.exec("UPDATE claim SET party_id='p' WHERE account_id='s'"))
      expect(await change({ action: 'clear', accountId: 'a' })).toMatchObject({ cancelled: false })
      await run(db.exec("DELETE FROM claim WHERE account_id='s'"))
      expect(await set(own, { accountId: 'a' })).toMatchObject({ cancelled: false })
      expect(route({}).customDownloadPath).toBe(own)
      expect((await run(folders.read(db, { partyId: 'p' }))).accounts).toEqual([
        { accountId: 'a', directory: own }
      ])
    }))

  it('reads folders saved by an older version and keeps party folders over a restart', () =>
    setup(async ({ root, db, folder, folders, set, route }) => {
      const own = join(root, 'own')
      const handle = createHash('sha256')
        .update(JSON.stringify(['instagram', 'northline']))
        .digest('hex')
      const path = join(root, 'party-destinations.json')
      writeFileSync(path, JSON.stringify({ [handle]: own }))
      expect(route({}).customDownloadPath).toBe(own)
      // Opening the library leaves an older file as it is.
      await run(folders.refresh(db))
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ [handle]: own })
      await set(folder)
      const saved = readFileSync(path, 'utf8')
      expect(routes(join(root, 'another-profile'))).toEqual({})
      expect(routes(root)).toEqual(JSON.parse(saved))
      expect(routes(root)).toMatchObject({ [handle]: own, 'party:p': folder })
    }))
})
