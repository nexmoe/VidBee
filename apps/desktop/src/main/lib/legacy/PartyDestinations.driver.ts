import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync, readFileSync } from 'node:fs'
import { access, copyFile, lstat, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import type { Executor } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import * as Semaphore from 'effect/Semaphore'
import { PartyFailure, PartyLabel } from '../../../shared/Parties.model'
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
/**
 * The folder that a name of a joined account takes from its other names. It is worked out again with the
 * members, so it ends when the accounts are separated.
 */
export const sharedKey = (key: string) => `shared:${key}`
/** The own folder of an account, also when it was saved under another of its names. */
export const accountFolder = (saved: Routes, site: string, handle: string): string | undefined => {
  const key = accountKey(site, handle)
  return saved[key] ?? saved[sharedKey(key)]
}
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
/** The party that has, or had, the folder saved under a key. */
export const folderParty = (key: string) =>
  key.startsWith('party:')
    ? key.slice('party:'.length)
    : key.startsWith('former:')
      ? key.slice('former:'.length, key.lastIndexOf(':'))
      : undefined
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

/** Read the saved routes. A damaged file is reported, not replaced. */
export const readRoutes = (root: string) =>
  Effect.try({
    try: () => routes(root),
    catch: () => PartyFailure.make({ code: 'unavailable' })
  })
export const without = (saved: Routes, drop: (key: string, folder: string) => boolean): Routes =>
  Object.fromEntries(Object.entries(saved).filter(([key, folder]) => !drop(key, folder)))

/** The folders that parties have or had. VidBeep arranges their files as in the general folder. */
export const partyFolders = (root: string): readonly string[] =>
  Object.entries(routes(root)).flatMap(([key, folder]) =>
    folderParty(key) === undefined ? [] : [folder]
  )

/** The own folder of one account. Its files are saved there directly. */
export function profileDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  return profile ? accountFolder(routes(root), profile.site, profile.account) : undefined
}

/** The folder of the party that an account is linked to. It takes the place of the general folder. */
export function partyDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  const saved = routes(root)
  const partyId = profile ? saved[memberKey(profile.site, profile.account)] : undefined
  return partyId ? saved[partyKey(partyId)] : undefined
}

interface Account {
  readonly site: string
  readonly account: string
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
/** The most specific of the folders that hold a path. */
const holding = (folders: readonly string[], path: string): string | undefined =>
  isAbsolute(path)
    ? folders
        .filter((folder) => isAbsolute(folder) && isInside(folder, path))
        .map((folder) => resolve(folder))
        .sort((first, second) => second.length - first.length)[0]
    : undefined
/**
 * The part of a path below one of the general folders. It is undefined when the path lies elsewhere
 * or already in the folder that it would move to.
 */
export function belowGeneral(folder: string, generals: readonly string[], path: string) {
  const general = holding(generals, path)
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

/**
 * The parties that a task can belong to, the most certain first. It is undefined when several parties
 * used the folder that the task was pasted into and they went to different places since.
 */
function taskParties(
  saved: Routes,
  options: Record<string, unknown>,
  members: readonly string[],
  pastedInto: string | undefined
): readonly string[] | undefined {
  const party = text(options.partyId)
  if (party) {
    // The account of a saved post decides, as it does for its files. It can have a new party by now.
    const known = members.length > 0 && S.is(contextSchema)(options.sourceContext)
    return known ? members : [party, ...members]
  }
  // Links that were pasted before their party was saved name only the folder that it had then.
  const holders = Object.entries(saved).flatMap(([key, folder]) =>
    folder === pastedInto ? (folderParty(key) ?? []) : []
  )
  const targets = HashSet.fromIterable(holders.map((id) => saved[partyKey(id)]))
  return HashSet.size(targets) > 1 ? undefined : [...holders, ...members]
}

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
  const members: string[] = []
  if (!flat) {
    for (const { site, account } of taskAccounts(context, host)) {
      flat = accountFolder(saved, site, account)
      const member = saved[memberKey(site, account)]
      if (member) {
        members.push(member)
      }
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
  const general = host?.general()
  const kept = S.is(settingsPath)(options.settings)
    ? text(options.settings.downloadPath)
    : undefined
  const chosen = text(options.customDownloadPath) ?? text(options.downloadPath)
  const pastedInto =
    kept && kept !== general && (chosen === undefined || isInside(kept, chosen)) ? kept : undefined
  const parties = taskParties(saved, options, members, pastedInto)
  if (!parties) {
    return context
  }
  const folder = parties
    .map((id) => saved[partyKey(id)])
    .find((path) => path !== undefined && isAbsolute(path))
  const formers = parties.flatMap((id) => formerFolders(saved, id))

  // Batches used to save the folder that the party had then, but named the general one in their settings.
  const savedByBatch = (former: string, path: string) =>
    (options.partyId === undefined && typeof options.recoveryOf === 'string') ||
    ((input.kind === 'social-media' || S.is(contextSchema)(options.sourceContext)) &&
      (path === former || isInside(join(former, 'Instagram'), path)))
  /** The folder that a path was planned in. Below it lie the usual subfolders. */
  const rootOf = (path: string) => {
    const base = holding([kept ?? '', general ?? ''], path)
    const former = holding(formers, path)
    if (former === undefined || (base !== undefined && base.length >= former.length)) {
      return base
    }
    // Another former folder can be a usual subfolder of the general one, or a folder that a person chose.
    return savedByBatch(former, path) || (base === undefined && options.partyId !== undefined)
      ? former
      : base
  }
  const move = (path: string) => {
    const root = rootOf(path)
    const target = folder ?? (root !== undefined && formers.includes(root) ? general : undefined)
    const rest = root && target ? belowGeneral(target, [root], path) : undefined
    return rest === undefined || !target ? path : join(target, rest)
  }
  const source = chosen ?? kept ?? general
  const target = source === undefined ? folder : move(source)
  if (target === undefined || target === source) {
    return context
  }
  // Captions without a folder of their own go to Exports, as they do in the general folder.
  const path = chosen === undefined && input.kind === 'subtitles' ? join(target, 'Exports') : target
  const template = text(options.galleryDlDirectoryTemplate)
  const base = text(options.galleryDlBaseDirectory)
  // Without a custom path the engine adds its usual subfolders to this folder.
  return at({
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
/** The files that the library lists. A missing file can come back, and its download can run again. */
export const listedFiles = 'o.current=1'
export const current = `${listedFiles} AND o.available=1`

export class QueueRollbackFailure extends Error {}

type Tasks = PartyDesktop['queue']['get']
/** A download of a file and the account that it ran for. */
const Owner = S.Struct({ taskId: S.String, accountId: S.String })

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
  /**
   * The downloads that saved a file and that the queue still knows. A tag of a post and the publisher of a
   * tagged post are observations too, but they name no download.
   */
  const downloads = Effect.fnUntraced(function* (db: Store, files: readonly File[]) {
    const found: (typeof Owner.Type & { readonly input: Context['input'] })[] = []
    for (const file of files) {
      const owners = yield* db.rows(
        Owner,
        'SELECT DISTINCT task_id taskId,account_id accountId FROM observation WHERE occurrence_id=?',
        file.id
      )
      for (const owner of owners) {
        const input = task(owner.taskId)?.input
        if (input) {
          found.push({ ...owner, input })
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
export const accountFiles = (db: Store, accountId: string, among = current) =>
  db.rows(
    File,
    `${columns} WHERE ${among} AND EXISTS (
      SELECT 1 FROM observation b WHERE b.occurrence_id=o.id AND b.account_id=? AND b.state IN ('supported','attached'))`,
    accountId
  )

const Handle = S.Struct({ site: S.String, handle: S.String })
/** SQL: whether an account that is not joined with `a` has the name of `a` too. */
export const commonName = `EXISTS(SELECT 1 FROM account b WHERE b.standing='live' AND b.site=a.site AND b.handle=a.handle
  AND coalesce(b.canonical,b.id)<>coalesce(a.canonical,a.id))`
/**
 * SQL: whether the name of `a` decides where its account saves. The present name does. The name of a joined
 * account does only while no other account has it, because its downloads can then belong to that account.
 */
export const ownName = `a.standing='live' AND (a.canonical IS NULL OR NOT ${commonName})`
/**
 * The route keys of an account linked to the party. A route knows only the site and the name. If an account of
 * another party has the same present name, a change would also be a change for that party, so it is refused.
 */
export const accountKeys = Effect.fnUntraced(function* (
  db: Store,
  partyId: string,
  accountId: string
) {
  const handles = yield* db.rows(
    Handle,
    `SELECT DISTINCT a.site,a.handle FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
      WHERE c.account_id=? AND c.party_id=? AND ${ownName}`,
    accountId,
    partyId
  )
  if (handles.length === 0) {
    return yield* fail('missing')
  }
  const [holder] = yield* db.rows(
    PartyLabel,
    `SELECT p.id,p.name,p.kind FROM account a JOIN account b ON b.standing='live' AND b.site=a.site AND b.handle=a.handle
      JOIN claim c ON c.account_id=b.id JOIN party p ON p.id=c.party_id
      WHERE a.id=? AND p.id<>? ORDER BY p.id LIMIT 1`,
    accountId,
    partyId
  )
  if (holder) {
    return yield* PartyFailure.make({ code: 'claimed', holder })
  }
  return handles.map(({ site, handle }) => accountKey(site, handle))
})

/**
 * How an account gives up its folder for another one, or for none. Moved files keep an exact route for their
 * next download. It must not outlive the folder, so it follows to the next one. Every account of the party
 * whose present name gets the folder follows. One that only had such a name earlier loses what it borrowed,
 * but keeps a folder of its own.
 */
export const leaveFolder = Effect.fnUntraced(function* (
  root: string,
  db: Store,
  { downloads }: Pick<FileMover, 'downloads'>,
  partyId: string,
  keys: readonly string[],
  next: string | null
) {
  const before = yield* readRoutes(root)
  const former = keys.flatMap((key) => before[key] ?? before[sharedKey(key)] ?? [])
  const rows = keys.length
    ? yield* db.rows(
        S.Struct({ id: S.String, ...Handle.fields, present: S.Int, common: S.Int }),
        `SELECT c.account_id id,a.site,a.handle,a.canonical IS NULL present,${commonName} common
          FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id WHERE c.party_id=?`,
        partyId
      )
    : []
  const names = rows.map(({ site, handle, ...name }) => ({
    ...name,
    key: accountKey(site, handle)
  }))
  const leads = (key: string, folders = former) =>
    before[key] !== undefined && before[key] !== next && folders.includes(before[key])
  /** Whether a route leads to the own folder of an account. */
  const houses = Effect.fnUntraced(function* (accountId: string, key: string) {
    const [present] = yield* db.rows(
      Handle,
      'SELECT site,handle FROM account WHERE id=?',
      accountId
    )
    return present && accountFolder(before, present.site, present.handle) === before[key]
  })
  const following = [...keys]
  const ending: string[] = []
  for (const { id, key } of names.filter(({ present }) => present === 1)) {
    const others = names.filter((name) => name.id === id && name.key !== key)
    const follows = keys.includes(key)
    const borrows = before[key] === undefined && others.some((other) => keys.includes(other.key))
    if (!(follows || borrows)) {
      continue
    }
    if (follows) {
      const own = others.filter(({ common }) => common === 0).map((other) => other.key)
      ending.push(...own.filter((other) => !keys.includes(other) && leads(other)))
    }
    // Its posts can also have been moved to the folder of a joined name that belongs to another account now.
    const shared = others
      .filter(({ common }) => common === 1)
      .flatMap(({ key: k }) => before[k] ?? [])
    const held = follows ? [...former, ...shared] : former
    const files = held.length ? yield* accountFiles(db, id, listedFiles) : []
    const saved = (yield* downloads(db, files)).map((owner) => ({
      ...owner,
      route: assetKey(owner.input)
    }))
    const own = saved.filter(({ accountId }) => accountId === id)
    const tasks = HashSet.fromIterable(own.map(({ taskId }) => taskId))
    // The account can also be tagged in a post that another account downloaded.
    const foreign = saved.filter(({ taskId }) => !HashSet.has(tasks, taskId))
    const contested = HashSet.fromIterable(foreign.map(({ route }) => route))
    for (const { route } of own.filter((owner) => leads(owner.route, held))) {
      // Two accounts downloaded this post. Each finds its own folder without the exact route.
      ;(follows && !HashSet.has(contested, route) ? following : ending).push(route)
    }
    for (const { accountId, route } of foreign.filter((owner) => leads(owner.route))) {
      if (!(yield* houses(accountId, route))) {
        ending.push(route)
      }
    }
  }
  const changed = HashSet.fromIterable([...following, ...ending])
  return (saved: Routes): Routes => {
    const rest = without(saved, (key) => HashSet.has(changed, key))
    return next === null
      ? rest
      : { ...rest, ...Object.fromEntries(following.map((key) => [key, next])) }
  }
})

export function makeMediaDestinations(
  root: string,
  choose: () => Promise<string | undefined>,
  task: Tasks,
  relocate: (from: string, to: string) => Promise<void>
): NonNullable<PartyDesktop['destinations']> {
  const started = Date.now()
  const mover = makeFileMover(task, relocate)
  const { moveOne, moveFiles } = mover
  const ask = io(choose)
  return {
    choose: ask,
    check: Effect.fnUntraced(function* (db, { partyId, scope }) {
      yield* db.one(TextId, 'SELECT id FROM party WHERE id=?', partyId)
      if ('accountId' in scope) {
        yield* accountKeys(db, partyId, scope.accountId)
      }
    }),
    move: Effect.fnUntraced(function* (db, { partyId, scope }) {
      const keys = 'accountId' in scope ? yield* accountKeys(db, partyId, scope.accountId) : []
      const chosen = yield* PartyChosenPath
      const directory = Option.isSome(chosen) ? chosen.value : yield* ask
      if (!directory) {
        return { moved: 0, cancelled: true }
      }
      let files: File[] = []
      if ('accountId' in scope) {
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
      const leave = yield* leaveFolder(root, db, mover, partyId, keys, directory)
      const { moved, incomplete, committed, placed } = yield* moveFiles(
        db,
        files.map((file) => ({ file, directory }))
      )
      if (incomplete && !committed) {
        return yield* fail('unavailable')
      }
      yield* saveRoutes(root, (saved) => ({ ...leave(saved), ...assetRoutes(placed) }))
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
