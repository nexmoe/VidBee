import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import {
  makeMediaDestinations,
  QueueRollbackFailure,
  routePartyTask
} from '../../src/main/lib/legacy/PartyDestinations.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { namedStamp } from '../../src/main/lib/parties/PartyFilesNode.js'

const url = 'https://www.instagram.com/northline/'
const input = {
  url: 'https://www.instagram.com/p/one/',
  kind: 'instagram-profile-category',
  options: { sourceContext: { site: 'instagram', account: url, version: 1 } }
}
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
