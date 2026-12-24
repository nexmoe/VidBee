import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync, readFileSync } from 'node:fs'
import { copyFile, lstat, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import type { Executor } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import { parsePartyProfile } from '../../../shared/PartySourceUrls.model'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import { fileVersion } from '../parties/PartyEvidence'
import { namedStamp, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { fail, type Store, TextId } from '../parties/PartyStore'

type Context = Parameters<Executor['run']>[0]
const File = S.Struct({
  id: S.String,
  path: S.String,
  stamp: S.String,
  kind: S.String,
  sha: S.NullOr(S.String)
})
type File = typeof File.Type
const Routes = S.Record(S.String, S.String)
const routesFile = (root: string) => join(root, 'party-destinations.json')
const digest = (key: string) => createHash('sha256').update(key).digest('hex')
const accountKey = (site: string, handle: string) =>
  digest(JSON.stringify([site, handle.toLowerCase()]))
const assetKey = (input: Context['input']) =>
  digest(JSON.stringify([input.url, input.options?.onlyFansMediaId]))
const contextSchema = S.Struct({ account: S.String, site: S.String })
const cache: { root: string; routes: typeof Routes.Type } = { root: '', routes: {} }

function routes(root: string) {
  if (cache.root !== root) {
    const path = routesFile(root)
    cache.routes = existsSync(path)
      ? S.decodeUnknownSync(S.fromJsonString(Routes))(readFileSync(path, 'utf8'))
      : {}
    cache.root = root
  }
  return cache.routes
}

export function profileDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  return profile ? routes(root)[accountKey(profile.site, profile.account)] : undefined
}

// Apply the saved root at dispatch, including manual retries restored from the queue.
export function routePartyTask(root: string, context: Context): Context {
  const { input } = context
  const options = input.options
  if (
    !options ||
    options.socialInspect ||
    (input.kind !== 'video' &&
      input.kind !== 'social-media' &&
      input.kind !== 'vk-media' &&
      input.kind !== 'instagram-profile-category')
  ) {
    return context
  }
  const source = options.sourceContext
  const directory =
    routes(root)[assetKey(input)] ??
    (typeof options.profileCreator === 'string' && typeof options.onlyFansProfile === 'string'
      ? routes(root)[accountKey('onlyfans', options.profileCreator)]
      : undefined) ??
    (S.is(contextSchema)(source)
      ? (profileDestination(root, source.account) ??
        routes(root)[accountKey(source.site, source.account)])
      : undefined)
  if (!(directory && isAbsolute(directory))) {
    return context
  }
  return {
    ...context,
    input: {
      ...input,
      options: {
        ...options,
        downloadPath: directory,
        customDownloadPath: directory,
        galleryDlBaseDirectory: directory,
        galleryDlDirectoryTemplate: directory,
        galleryDlDirectorySegments: undefined
      }
    }
  }
}

const io = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: () => PartyFailure.make({ code: 'unavailable' })
  })

async function fingerprint(path: string, stamp: string) {
  const handle = await openPhysicalFile(path)
  try {
    if (physicalStamp(await handle.stat({ bigint: true })) !== stamp) {
      throw new Error('File changed')
    }
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk)
    }
    if ((await namedStamp(path)) !== stamp) {
      throw new Error('File changed')
    }
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

// Copy exclusively even across volumes. Keep the original until both owners acknowledge the copy.
export async function stageMedia(file: File, directory: string) {
  const hash = await fingerprint(file.path, file.stamp)
  if (file.sha && hash !== file.sha) {
    throw new Error('Content changed')
  }
  const ext = extname(file.path)
  const name = file.kind === 'image' ? hash + ext.toLowerCase() : basename(file.path)
  const target = join(directory, name)
  if (file.path === target) {
    return
  }
  let path = target
  try {
    await copyFile(file.path, path, constants.COPYFILE_EXCL)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error
    }
    path = join(directory, `${basename(name, extname(name))}-${randomUUID()}${ext}`)
    await copyFile(file.path, path, constants.COPYFILE_EXCL)
  }
  const stamp = await namedStamp(path)
  if (!stamp) {
    throw new Error('Missing copy')
  }
  try {
    if ((await fingerprint(path, stamp)) !== hash || (await namedStamp(file.path)) !== file.stamp) {
      throw new Error('Copy verification failed')
    }
    return { path, stamp }
  } catch (error) {
    await removeUnchanged(path, stamp)
    throw error
  }
}

async function removeUnchanged(path: string, stamp: string) {
  if ((await namedStamp(path)) !== stamp) {
    throw new Error('File changed')
  }
  await unlink(path)
}

const columns =
  'SELECT o.id,o.path,o.stamp,c.kind,c.sha FROM occurrence o JOIN content c ON c.id=o.item_id'
const current = 'o.current=1 AND o.available=1'

export class QueueRollbackFailure extends Error {}

export function makeMediaDestinations(
  root: string,
  choose: () => Promise<string | undefined>,
  task: PartyDesktop['queue']['get'],
  relocate: (from: string, to: string) => Promise<void>
): NonNullable<PartyDesktop['destinations']> {
  const started = Date.now()
  const moveOne = Effect.fnUntraced(function* (db: Store, saved: File, directory: string) {
    // After a restart the record can still hold the drive's former number. Move the file as it is now.
    const found = yield* io(() => namedStamp(saved.path))
    const file =
      found && fileVersion(found) === fileVersion(saved.stamp) ? { ...saved, stamp: found } : saved
    const copy = yield* io(() => stageMedia(file, directory))
    if (!copy) {
      return { moved: false, retained: false }
    }
    const undo = io(async () => {
      // If the source disappeared while a queue update failed, keep the verified copy.
      if ((await namedStamp(file.path)) === file.stamp) {
        await removeUnchanged(copy.path, copy.stamp)
      }
    })
    let referenced = false
    yield* io(async () => {
      try {
        await relocate(file.path, copy.path)
      } catch (error) {
        referenced = error instanceof QueueRollbackFailure
        throw error
      }
    }).pipe(Effect.onError(() => (referenced ? Effect.void : Effect.ignore(undo))))
    yield* db
      .write(
        Effect.gen(function* () {
          yield* db.one(
            TextId,
            `UPDATE occurrence SET path=?,stamp=? WHERE id=? AND path=? AND stamp IN (?,?)
        AND current=1 AND available=1 RETURNING id`,
            copy.path,
            copy.stamp,
            file.id,
            file.path,
            saved.stamp,
            file.stamp
          )
          yield* db.advance()
        })
      )
      .pipe(
        Effect.onError(() =>
          Effect.ignore(io(() => relocate(copy.path, file.path)).pipe(Effect.andThen(undo)))
        )
      )
    const removed = yield* Effect.isSuccess(io(() => removeUnchanged(file.path, file.stamp)))
    return { moved: removed, retained: !removed }
  })
  return {
    move: Effect.fnUntraced(function* (db, { partyId, scope }) {
      const chosen = yield* PartyChosenPath
      const directory = Option.isSome(chosen) ? chosen.value : yield* io(choose)
      if (!directory) {
        return { moved: 0, cancelled: true }
      }
      if (!isAbsolute(directory)) {
        return yield* fail('unavailable')
      }
      const updates: Record<string, string> = {}
      let files: File[] = []
      if ('accountId' in scope) {
        const profile = yield* db.one(
          S.Struct({ site: S.String, handle: S.String }),
          'SELECT site,handle FROM account JOIN claim ON claim.account_id=account.id WHERE account.id=? AND party_id=?',
          scope.accountId,
          partyId
        )
        updates[accountKey(profile.site, profile.handle)] = directory
        files = [
          ...(yield* db.rows(
            File,
            `${columns} WHERE ${current} AND EXISTS (
          SELECT 1 FROM observation b WHERE b.occurrence_id=o.id AND b.account_id=? AND b.state IN ('supported','attached'))`,
            scope.accountId
          ))
        ]
      } else {
        for (const item of scope.items) {
          const file = yield* db.one(
            File,
            `${columns} JOIN gallery g ON g.item_id=c.id
            WHERE ${current} AND g.party_id=? AND g.excluded=0 AND c.id=? AND c.version=?
            ORDER BY o.saved DESC,o.id LIMIT 1`,
            partyId,
            item.id,
            item.version
          )
          if (!files.some((row) => row.id === file.id)) {
            files.push(file)
          }
        }
      }
      let moved = 0
      let incomplete = 0
      let committed = 0
      for (const file of files) {
        const owners = yield* db.rows(
          TextId,
          'SELECT DISTINCT task_id id FROM observation WHERE occurrence_id=?',
          file.id
        )
        const outcome = yield* moveOne(db, file, directory).pipe(Effect.orElseSucceed(() => null))
        if (outcome === null) {
          incomplete++
          continue
        }
        committed++
        if (outcome.retained) {
          incomplete++
        }
        if (outcome.moved) {
          moved++
        }
        for (const owner of owners) {
          const input = task(owner.id)?.input
          if (input) {
            updates[assetKey(input)] = directory
          }
        }
      }
      if (incomplete && !committed) {
        return yield* fail('unavailable')
      }
      yield* io(async () => {
        const next = { ...routes(root), ...updates }
        const path = routesFile(root)
        const temp = `${path}.${randomUUID()}`
        await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
        await rename(temp, path)
        cache.routes = next
      })
      return { moved, cancelled: false, ...(incomplete ? { incomplete } : {}) }
    }),
    nameImages: Effect.fnUntraced(function* (db) {
      // Only images created during this desktop session can be new downloads.
      let after = ''
      while (true) {
        const batch = yield* db.rows(
          File,
          `${columns} WHERE ${current} AND c.kind='image'
          AND o.saved>=? AND o.id>? AND EXISTS (SELECT 1 FROM observation b
          WHERE b.occurrence_id=o.id AND b.task_id<>'') ORDER BY o.id LIMIT 16`,
          started,
          after
        )
        for (const file of batch) {
          after = file.id
          if (/^[a-f0-9]{64}(-[a-f0-9-]+)?\.[^.]+$/i.test(basename(file.path))) {
            continue
          }
          const fresh = yield* io(async () => (await lstat(file.path)).birthtimeMs >= started).pipe(
            Effect.orElseSucceed(() => false)
          )
          if (fresh) {
            yield* moveOne(db, file, dirname(file.path)).pipe(Effect.uninterruptible, Effect.ignore)
          }
          yield* Effect.sleep(75)
        }
        if (batch.length < 16) {
          break
        }
      }
    })
  }
}
