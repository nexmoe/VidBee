import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync, readFileSync } from 'node:fs'
import { access, copyFile, lstat, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import type { Executor } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import * as Semaphore from 'effect/Semaphore'
import { PartyFailure } from '../../../shared/Parties.model'
import {
  browserRoute,
  parsePartyPost,
  parsePartyProfile
} from '../../../shared/PartySourceUrls.model'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import { fileVersion } from '../parties/PartyEvidence'
import { namedStamp, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { fail, type Store, TextId } from '../parties/PartyStore'

type Context = Parameters<Executor['run']>[0]
export const File = S.Struct({
  id: S.String,
  path: S.String,
  stamp: S.String,
  kind: S.String,
  sha: S.NullOr(S.String)
})
export type File = typeof File.Type
const io = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: () => PartyFailure.make({ code: 'unavailable' })
  })

const Routes = S.Record(S.String, S.String)
export type Routes = typeof Routes.Type
const routesFile = (root: string) => join(root, 'party-destinations.json')
const digest = (key: string) => createHash('sha256').update(key).digest('hex')
export const accountKey = (site: string, handle: string) =>
  digest(JSON.stringify([site, handle.toLowerCase()]))
export const assetKey = (input: Context['input']) =>
  digest(JSON.stringify([input.url, input.options?.onlyFansMediaId]))
/**
 * Whether an address names one download. An address of a profile, a category or a playlist also
 * brings files of others, so it never gets an exact route.
 */
export const namesItem = ({ url, kind, options }: Context['input']) =>
  typeof options?.onlyFansMediaId === 'string' ||
  parsePartyPost(url) !== null ||
  resolveSocialSource(url)?.kind === 'post' ||
  (['video', 'audio'].includes(kind) &&
    parsePartyProfile(url) === null &&
    !/\/playlists?\b/i.test(url))
/** Exact routes for the downloads whose files were moved. */
export const assetRoutes = (
  placed: readonly { readonly input: Context['input']; readonly directory: string }[]
): Routes =>
  Object.fromEntries(
    placed.flatMap(({ input, directory }) =>
      namesItem(input) ? [[assetKey(input), directory]] : []
    )
  )
/** The folder of a party. Account and asset keys are plain digests, so they never meet these prefixes. */
export const partyKey = (partyId: string) => `party:${partyId}`
/** The party that an account belongs to, saved so that a dispatch needs no open library. */
export const memberKey = (site: string, handle: string) => `member:${accountKey(site, handle)}`
/** Former folders of a party share this prefix. A digest of the folder makes each key unique. */
export const formerPrefix = (partyId: string) => `former:${partyId}:`
/** The folders that a party had before. Its files can still lie there. */
export const formerFolders = (saved: Routes, partyId: string) =>
  Object.entries(saved).flatMap(([key, folder]) =>
    key.startsWith(formerPrefix(partyId)) ? [folder] : []
  )
/** Give a party its folder, or none, and remember the one that it had. */
export const withPartyFolder = (saved: Routes, partyId: string, folder: string | null): Routes => {
  const before = saved[partyKey(partyId)]
  const former = (path: string) => formerPrefix(partyId) + digest(path)
  const next: Record<string, string> = { ...saved }
  if (before !== undefined && before !== folder) {
    next[former(before)] = before
  }
  if (folder === null) {
    delete next[partyKey(partyId)]
  } else {
    next[partyKey(partyId)] = folder
    delete next[former(folder)]
  }
  return next
}
const contextSchema = S.Struct({ account: S.String, site: S.String })
const cache: { root: string; routes: Routes } = { root: '', routes: {} }

export function routes(root: string): Routes {
  if (cache.root !== root) {
    const path = routesFile(root)
    cache.routes = existsSync(path)
      ? S.decodeUnknownSync(S.fromJsonString(Routes))(readFileSync(path, 'utf8'))
      : {}
    cache.root = root
  }
  return cache.routes
}

const saving = Semaphore.makeUnsafe(1)
/** Replace the saved routes in one step. Two changes never overwrite each other. */
export const saveRoutes = (root: string, update: (current: Routes) => Routes) =>
  saving.withPermit(
    io(async () => {
      const current = routes(root)
      const next = update(current)
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return
      }
      const path = routesFile(root)
      const temp = `${path}.${randomUUID()}`
      await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      await rename(temp, path)
      cache.routes = next
    }).pipe(Effect.uninterruptible)
  )

/** The own folder of one account. Its files are saved there directly. */
export function profileDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  return profile ? routes(root)[accountKey(profile.site, profile.account)] : undefined
}

/** The folder of the party that an account is linked to. It takes the place of the general folder. */
export function partyDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  return profile ? memberFolder(routes(root), profile)?.folder : undefined
}

interface Account {
  readonly site: string
  readonly account: string
}
const memberFolder = (saved: Routes, { site, account }: Account) => {
  const partyId = saved[memberKey(site, account)]
  const folder = partyId ? saved[partyKey(partyId)] : undefined
  return partyId && folder ? { partyId, folder } : undefined
}

/** What a dispatch asks the desktop. Tests and older callers can leave it out. */
export interface RouteHost {
  /** The general download folder as it is set now. */
  readonly general: () => string
  /** The profile that a subscription follows. */
  readonly subscription?: (taskId: string, subscriptionId?: string) => Account | null
  /** The linked account that a post without an author in its address was mapped from. */
  readonly author?: (site: string, post: string) => Account | null
}

export const isInside = (folder: string, path: string) => {
  const rest = relative(folder, path)
  return !(rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest))
}
/**
 * The part of a path below one of the general folders. It is undefined when the path lies elsewhere
 * or already in the folder that it would move to.
 */
export function belowGeneral(folder: string, generals: readonly string[], path: string) {
  if (!isAbsolute(path)) {
    return
  }
  const general = generals
    .filter((candidate) => isAbsolute(candidate) && isInside(candidate, path))
    .map((candidate) => resolve(candidate))
    .sort((first, second) => second.length - first.length)[0]
  // The folder can lie below the general folder, or above it.
  if (
    general === undefined ||
    (isInside(folder, path) && resolve(folder).length >= general.length)
  ) {
    return
  }
  return relative(general, path)
}

const routed = [
  'video',
  'audio',
  'social-media',
  'vk-media',
  'instagram-profile-category',
  'subscription-item',
  'subtitles'
]
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)
const settingsPath = S.Struct({ downloadPath: S.String })

/** The accounts that a task can belong to, the most certain first. */
function* taskAccounts({ input, taskId }: Context, host?: RouteHost): Generator<Account> {
  const options = input.options ?? {}
  if (typeof options.profileCreator === 'string' && typeof options.onlyFansProfile === 'string') {
    yield {
      site: browserRoute(options.onlyFansProfile)?.site ?? 'onlyfans',
      account: options.profileCreator
    }
  }
  const source = options.sourceContext
  if (S.is(contextSchema)(source)) {
    yield parsePartyProfile(source.account) ?? source
  }
  const subscription = host?.subscription?.(
    taskId,
    text(input.subscriptionId) ?? text(options.subscriptionId)
  )
  if (subscription) {
    yield subscription
  }
  const listed = text(options.playlistUrl)
  const profile = parsePartyProfile(input.url) ?? (listed ? parsePartyProfile(listed) : null)
  if (profile) {
    yield profile
  }
  const post = parsePartyPost(input.url)
  const author = post?.author
    ? { site: post.site, account: post.author }
    : post && !S.is(contextSchema)(source)
      ? host?.author?.(post.site, post.post)
      : null
  if (author) {
    yield author
  }
}

const isRouted = ({ options, kind }: Context['input']) =>
  options !== undefined && !options.socialInspect && routed.includes(kind)

/** Whether a folder is, or was, the folder of another party. */
const ofAnotherParty = (saved: Routes, partyId: string, folder: string) =>
  Object.entries(saved).some(
    ([key, path]) =>
      path === folder &&
      ((key.startsWith('party:') && key !== partyKey(partyId)) ||
        (key.startsWith('former:') && !key.startsWith(formerPrefix(partyId))))
  )

/** Find the folder for one task among the saved routes. */
export function routeTask(saved: Routes, context: Context, host?: RouteHost): Context {
  const { input } = context
  const options = input.options
  if (!(options && isRouted(input)) || Object.keys(saved).length === 0) {
    return context
  }
  const at = (changes: Record<string, unknown>): Context => ({
    ...context,
    input: { ...input, options: { ...options, ...changes } }
  })
  let flat: string | undefined = saved[assetKey(input)]
  let party: ReturnType<typeof memberFolder>
  if (!flat) {
    for (const account of taskAccounts(context, host)) {
      flat = saved[accountKey(account.site, account.account)]
      party ??= memberFolder(saved, account)
      if (flat) {
        break
      }
    }
  }
  if (flat && isAbsolute(flat)) {
    return at({
      downloadPath: flat,
      customDownloadPath: flat,
      galleryDlBaseDirectory: flat,
      galleryDlDirectoryTemplate: flat,
      galleryDlDirectorySegments: undefined
    })
  }
  if (!(party && isAbsolute(party.folder))) {
    return context
  }
  const { folder, partyId } = party
  const settings = options.settings
  const kept = S.is(settingsPath)(settings) ? settings.downloadPath : undefined
  const generals = [...(kept ? [kept] : []), ...(host ? [host.general()] : [])]
  const chosen = text(options.customDownloadPath) ?? text(options.downloadPath)
  // A link pasted on the page of another party stays with that party.
  if (
    kept &&
    kept !== host?.general() &&
    (chosen === undefined || isInside(kept, chosen)) &&
    ofAnotherParty(saved, partyId, kept)
  ) {
    return context
  }
  const move = (path: string) => {
    const rest = belowGeneral(folder, generals, path)
    return rest === undefined ? path : join(folder, rest)
  }
  // Captions without a folder of their own go to Exports, as they do in the general folder.
  const usual = input.kind === 'subtitles' ? join(folder, 'Exports') : folder
  const path = chosen === undefined ? usual : move(chosen)
  const template = text(options.galleryDlDirectoryTemplate)
  const base = text(options.galleryDlBaseDirectory)
  // Without a custom path the engine adds its usual subfolders to this folder.
  return path === chosen
    ? context
    : at({
        downloadPath: path,
        customDownloadPath: path,
        ...(base ? { galleryDlBaseDirectory: move(base) } : {}),
        ...(template ? { galleryDlDirectoryTemplate: move(template) } : {})
      })
}

// Apply the saved folders at dispatch, including manual retries restored from the queue.
// The saved folders are read only for a task that they can apply to.
export const routePartyTask = (root: string, context: Context, host?: RouteHost): Context =>
  isRouted(context.input) ? routeTask(routes(root), context, host) : context

const isErrno = (error: unknown, code: string) =>
  error instanceof Error && 'code' in error && error.code === code

/**
 * Create a folder and its missing parents. Node's recursive `mkdir` never answers when the file
 * system reports a new folder below an existing one as missing, as `/proc` does.
 */
const makeFolder = async (directory: string): Promise<void> => {
  const found = await stat(directory).then(
    () => true,
    (error: unknown) => {
      if (isErrno(error, 'ENOENT')) {
        return false
      }
      throw error
    }
  )
  if (found) {
    return
  }
  const parent = dirname(directory)
  if (parent === directory) {
    throw new Error('No such drive')
  }
  await makeFolder(parent)
  await mkdir(directory).catch((error: unknown) => {
    // Another start may have created it in the meantime.
    if (!isErrno(error, 'EEXIST')) {
      throw error
    }
  })
}

/** Refuse a folder that cannot take a file before anything is saved. A missing folder is created. */
export const prepareFolder = (directory: string) =>
  Effect.tryPromise({
    try: async () => {
      if (!isAbsolute(directory)) {
        throw new Error('Not an absolute path')
      }
      await makeFolder(directory)
      if (!(await stat(directory)).isDirectory()) {
        throw new Error('Not a folder')
      }
      await access(directory, constants.W_OK + constants.X_OK)
    },
    catch: () => PartyFailure.make({ code: 'folder' })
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

export const columns =
  'SELECT o.id,o.path,o.stamp,c.kind,c.sha FROM occurrence o JOIN content c ON c.id=o.item_id'
export const current = 'o.current=1 AND o.available=1'

export class QueueRollbackFailure extends Error {}

type Tasks = PartyDesktop['queue']['get']

/** Move saved files with verified copies. The library and the queue follow each file. */
export function makeFileMover(task: Tasks, relocate: (from: string, to: string) => Promise<void>) {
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
  /** The downloads that saved a file and that the queue still knows. */
  const downloads = Effect.fnUntraced(function* (db: Store, files: readonly File[]) {
    const found: { readonly taskId: string; readonly input: Context['input'] }[] = []
    for (const file of files) {
      const owners = yield* db.rows(
        TextId,
        'SELECT DISTINCT task_id id FROM observation WHERE occurrence_id=?',
        file.id
      )
      for (const { id } of owners) {
        const input = task(id)?.input
        if (input) {
          found.push({ taskId: id, input })
        }
      }
    }
    return found
  })
  /** Move each file into its folder. One failed file does not stop the others. */
  const moveFiles = Effect.fnUntraced(function* (
    db: Store,
    files: readonly { readonly file: File; readonly directory: string }[]
  ) {
    let moved = 0
    let incomplete = 0
    let committed = 0
    const placed: {
      readonly taskId: string
      readonly input: Context['input']
      readonly directory: string
    }[] = []
    for (const { file, directory } of files) {
      const owners = yield* downloads(db, [file])
      const outcome = yield* io(() => makeFolder(directory)).pipe(
        Effect.andThen(moveOne(db, file, directory)),
        Effect.orElseSucceed(() => null)
      )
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
      placed.push(...owners.map((owner) => ({ ...owner, directory })))
    }
    return { moved, incomplete, committed, placed }
  })
  return { moveOne, moveFiles, downloads }
}
export type FileMover = ReturnType<typeof makeFileMover>

/** The files that an account's own downloads saved. */
export const accountFiles = (db: Store, accountId: string) =>
  db.rows(
    File,
    `${columns} WHERE ${current} AND EXISTS (
      SELECT 1 FROM observation b WHERE b.occurrence_id=o.id AND b.account_id=? AND b.state IN ('supported','attached'))`,
    accountId
  )

const Handle = S.Struct({ site: S.String, handle: S.String })
/** The route keys of an account linked to the party, including the names of accounts merged into it. */
export const accountKeys = Effect.fnUntraced(function* (
  db: Store,
  partyId: string,
  accountId: string
) {
  const handles = yield* db.rows(
    Handle,
    `SELECT DISTINCT a.site,a.handle FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
      WHERE c.account_id=? AND c.party_id=?`,
    accountId,
    partyId
  )
  if (handles.length === 0) {
    return yield* fail('missing')
  }
  return handles.map(({ site, handle }) => accountKey(site, handle))
})

export function makeMediaDestinations(
  root: string,
  choose: () => Promise<string | undefined>,
  task: Tasks,
  relocate: (from: string, to: string) => Promise<void>
): NonNullable<PartyDesktop['destinations']> {
  const started = Date.now()
  const { moveOne, moveFiles } = makeFileMover(task, relocate)
  return {
    move: Effect.fnUntraced(function* (db, { partyId, scope }) {
      const chosen = yield* PartyChosenPath
      const directory = Option.isSome(chosen) ? chosen.value : yield* io(choose)
      if (!directory) {
        return { moved: 0, cancelled: true }
      }
      let keys: string[] = []
      let files: File[] = []
      if ('accountId' in scope) {
        keys = yield* accountKeys(db, partyId, scope.accountId)
        files = [...(yield* accountFiles(db, scope.accountId))]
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
      yield* prepareFolder(directory)
      const { moved, incomplete, committed, placed } = yield* moveFiles(
        db,
        files.map((file) => ({ file, directory }))
      )
      if (incomplete && !committed) {
        return yield* fail('unavailable')
      }
      yield* saveRoutes(root, (saved) => ({
        ...saved,
        ...Object.fromEntries(keys.map((key) => [key, directory])),
        ...assetRoutes(placed)
      }))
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
