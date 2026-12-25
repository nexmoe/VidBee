import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import type { PartyFolders } from '../../../shared/PartyFolders.model'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { type Store, TextId } from '../parties/PartyStore'
import {
  accountFiles,
  accountFolder,
  accountKey,
  accountKeys,
  assetKey,
  assetRoutes,
  belowGeneral,
  columns,
  current,
  File,
  type FileMover,
  folderParty,
  formerFolders,
  formerPrefix,
  isInside,
  memberKey,
  partyKey,
  prepareFolder,
  type RouteHost,
  type Routes,
  routes,
  routeTask,
  saveRoutes,
  sharedKey,
  withPartyFolder
} from './PartyDestinations.driver'

type Folders = NonNullable<PartyDesktop['folders']>
const Member = S.Struct({ site: S.String, handle: S.String, party: S.String })
const Linked = S.Struct({ id: S.String, site: S.String, handle: S.String })
const OwnedFile = S.Struct({ ...File.fields, item: S.String, owner: S.NullOr(S.String) })
const Hand = S.Struct({ item: S.String, party: S.String })

const realPath = async (path: string): Promise<string> => {
  try {
    return await realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await realPath(parent), basename(path))
  }
}
/**
 * Where a path leads. A folder can be a link to another drive, and some downloaders save the real path.
 * Folders that do not exist keep their names.
 */
const physical = (path: string) => Effect.promise(() => realPath(path))

const without = (saved: Routes, drop: (key: string, folder: string) => boolean): Routes =>
  Object.fromEntries(Object.entries(saved).filter(([key, folder]) => !drop(key, folder)))

/** Read the saved routes. A damaged file is reported, not replaced. */
const readRoutes = (root: string) =>
  Effect.try({
    try: () => routes(root),
    catch: () => PartyFailure.make({ code: 'unavailable' })
  })

/** A joined name without a folder of its own gets the one that `read` shows for the account. */
const shareFolders = (saved: Routes, names: readonly (typeof Linked.Type)[]): Routes => {
  const next: Record<string, string> = { ...saved }
  for (const { id, site, handle } of names) {
    const own = names.flatMap((name) =>
      name.id === id ? (saved[accountKey(name.site, name.handle)] ?? []) : []
    )
    const key = accountKey(site, handle)
    if (saved[key] === undefined && own.length > 0) {
      next[sharedKey(key)] = own[0]
    }
  }
  return next
}

/**
 * Save which account belongs to which party, for the parties that have or had a folder.
 * A dispatch reads this without opening the library.
 */
export const refreshMembers = Effect.fnUntraced(function* (
  root: string,
  db: Store,
  change: (saved: Routes) => Routes = (saved) => saved
) {
  const known = Object.keys(change(yield* readRoutes(root))).length > 0
  const parties = known ? yield* db.rows(TextId, 'SELECT id FROM party') : []
  // An account keeps the names of the accounts that were merged into it.
  const members = known
    ? yield* db.rows(
        Member,
        `SELECT DISTINCT a.site,a.handle,c.party_id party FROM account a
          JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)`
      )
    : []
  const merged = known
    ? yield* db.rows(
        Linked,
        `SELECT DISTINCT coalesce(a.canonical,a.id) id,a.site,a.handle FROM account a
          WHERE (a.canonical IS NOT NULL OR EXISTS(SELECT 1 FROM account b WHERE b.canonical=a.id))
          AND NOT EXISTS(SELECT 1 FROM account b WHERE b.site=a.site AND b.handle=a.handle
            AND coalesce(b.canonical,b.id)<>coalesce(a.canonical,a.id))
          ORDER BY id,a.canonical IS NOT NULL,a.id`
      )
    : []
  yield* saveRoutes(root, (saved) => {
    const kept = without(
      change(saved),
      (key) =>
        key.startsWith('member:') ||
        key.startsWith(sharedKey('')) ||
        (key.startsWith('party:') && !parties.some(({ id }) => partyKey(id) === key)) ||
        (key.startsWith('former:') && !parties.some(({ id }) => key.startsWith(formerPrefix(id))))
    )
    const owners: Record<string, string> = {}
    for (const { site, handle, party } of members) {
      const key = memberKey(site, handle)
      // Two parties can hold accounts with the same former name. That name decides nothing.
      owners[key] = key in owners && owners[key] !== party ? '' : party
    }
    // Waiting downloads of an account also follow its party back to the general folder.
    const housed = HashSet.fromIterable(Object.keys(kept).map(folderParty))
    const listed = Object.entries(owners).filter(([, party]) => party && HashSet.has(housed, party))
    return { ...shareFolders(kept, merged), ...Object.fromEntries(listed) }
  })
})

export function makePartyFolders(host: {
  readonly root: string
  readonly route: RouteHost
  readonly choose: () => Promise<string | undefined>
  readonly mover: FileMover
}): Folders {
  const { root, route, mover } = host
  const read = Effect.fnUntraced(function* (db: Store, partyId: string) {
    yield* db.one(TextId, 'SELECT id FROM party WHERE id=?', partyId)
    const saved = yield* readRoutes(root)
    // An account can have several names after a merge. Its present name comes first.
    const names = yield* db.rows(
      Linked,
      `SELECT DISTINCT c.account_id id,a.site,a.handle FROM claim c
        JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
        WHERE c.party_id=? ORDER BY c.account_id,a.canonical IS NOT NULL,a.id`,
      partyId
    )
    const accounts: PartyFolders['accounts'][number][] = []
    for (const { id, site, handle } of names) {
      const directory = accountFolder(saved, site, handle)
      if (directory && accounts.at(-1)?.accountId !== id) {
        accounts.push({ accountId: id, directory })
      }
    }
    const folders: PartyFolders = {
      partyId,
      general: route.general(),
      directory: saved[partyKey(partyId)] ?? null,
      accounts
    }
    return folders
  })

  /** An account's folder takes its files directly, exactly as Move files does. */
  const changeAccount = Effect.fnUntraced(function* (
    db: Store,
    partyId: string,
    accountId: string,
    directory: string | null,
    moveExisting: boolean
  ) {
    const keys = yield* accountKeys(db, partyId, accountId)
    const held = keys.flatMap((key) => [key, sharedKey(key)])
    const before = yield* readRoutes(root)
    const former = held.flatMap((key) => before[key] ?? [])
    // Moved files keep an exact route for their next download. It must not outlive the account's former folder.
    const files = former.length || moveExisting ? yield* accountFiles(db, accountId) : []
    const followed = former.length ? yield* mover.downloads(db, files) : []
    yield* saveRoutes(root, (saved) => {
      const stale = HashSet.fromIterable(followed.map(({ input }) => assetKey(input)))
      const rest = without(
        saved,
        (key, folder) => held.includes(key) || (HashSet.has(stale, key) && former.includes(folder))
      )
      return directory
        ? { ...rest, ...Object.fromEntries(keys.map((key) => [key, directory])) }
        : rest
    })
    if (!(directory && moveExisting)) {
      return { moved: 0, incomplete: 0 }
    }
    const result = yield* mover.moveFiles(
      db,
      files.map((file) => ({ file, directory }))
    )
    yield* saveRoutes(root, (saved) => ({ ...saved, ...assetRoutes(result.placed) }))
    return result
  })

  /**
   * The saved files that follow the party's folder. A file can belong to several parties. The account that it
   * was downloaded from decides, so that two parties never move one file back and forth. A file linked by hand
   * follows only without such an account.
   */
  const partyFiles = (db: Store, partyId: string) =>
    db.rows(
      OwnedFile,
      `SELECT * FROM (${columns.replace(
        ' FROM ',
        `,o.item_id item,(SELECT b.account_id FROM observation b JOIN claim k ON k.account_id=b.account_id
          WHERE b.occurrence_id=o.id AND b.state IN ('supported','attached')
          ORDER BY CASE b.reason WHEN 'source-context' THEN 0 WHEN 'subscription' THEN 1 ELSE 2 END,b.id
          LIMIT 1) owner FROM `
      )} WHERE ${current} AND (
        EXISTS(SELECT 1 FROM party_item p WHERE p.party_id=? AND p.item_id=c.id)
        OR EXISTS(SELECT 1 FROM observation b JOIN claim k ON k.account_id=b.account_id
          WHERE b.occurrence_id=o.id AND k.party_id=? AND b.state IN ('supported','attached')))
      ) WHERE owner IS NULL OR owner IN (SELECT account_id FROM claim WHERE party_id=?)`,
      partyId,
      partyId,
      partyId
    )

  /** Moved files keep an exact route. It must not outlive the party folder that it points to. */
  const dropFormerAssets = Effect.fnUntraced(function* (db: Store, partyId: string) {
    const former = formerFolders(yield* readRoutes(root), partyId)
    if (former.length === 0) {
      return
    }
    const followed = yield* mover.downloads(db, yield* partyFiles(db, partyId))
    const saved = yield* readRoutes(root)
    const present = saved[partyKey(partyId)]
    const holders = yield* Effect.forEach(former, physical)
    const target = present && (yield* physical(present))
    const stale: Record<string, string> = {}
    for (const { input } of followed) {
      const key = assetKey(input)
      const path = saved[key]
      const real = path && (yield* physical(path))
      if (
        real &&
        holders.some((folder) => isInside(folder, real)) &&
        !(target && isInside(target, real))
      ) {
        stale[key] = path
      }
    }
    yield* saveRoutes(root, (now) => without(now, (key, path) => stale[key] === path))
  })

  /** Move what lies in the general folder or in a former folder of the party. Count what stays on purpose. */
  const movePartyFiles = Effect.fnUntraced(function* (
    db: Store,
    partyId: string,
    directory: string,
    earlier: Routes
  ) {
    const files = yield* partyFiles(db, partyId)
    const accounts = yield* Effect.forEach(
      (yield* read(db, partyId)).accounts,
      Effect.fnUntraced(function* (own) {
        return { accountId: own.accountId, real: yield* physical(own.directory) }
      })
    )
    const saved = yield* readRoutes(root)
    const general = route.general()
    const roots = [general, ...formerFolders(saved, partyId)]
    const target = yield* physical(directory)
    const realRoots = yield* Effect.forEach(roots, physical)
    /** The folder that takes the place of another one. It is undefined for a folder that stays. */
    const movedTo = Effect.fnUntraced(function* (folder: string) {
      const real = yield* physical(folder)
      const rest =
        belowGeneral(target, realRoots, real) ??
        // A usual subfolder can lead to another drive.
        (isInside(target, real) ? undefined : belowGeneral(directory, roots, folder))
      return rest === undefined ? undefined : join(directory, rest)
    })
    // A file that was put into the folder of another party by hand belongs there.
    const hands = HashSet.fromIterable(
      (yield* db.rows(
        Hand,
        'SELECT DISTINCT item_id item,party_id party FROM party_item WHERE party_id<>?',
        partyId
      )).map(({ item, party }) => JSON.stringify([partyKey(party), item]))
    )
    const others: { readonly key: string; readonly real: string }[] = []
    for (const [key, folder] of Object.entries(saved)) {
      const real = key.startsWith('party:') ? yield* physical(folder) : target
      if (real !== target && real !== realRoots[0]) {
        others.push({ key, real })
      }
    }
    let kept = 0
    const selected: { readonly file: File; readonly directory: string }[] = []
    for (const { owner, item, ...file } of files) {
      const folder = dirname(file.path)
      const real = yield* physical(folder)
      const own = accounts.find(({ accountId }) => accountId === owner)
      if (own) {
        kept += isInside(own.real, real) ? 0 : 1
        continue
      }
      const next = yield* movedTo(folder)
      const shared = others.some(
        (other) =>
          isInside(other.real, real) && HashSet.has(hands, JSON.stringify([other.key, item]))
      )
      if (next === undefined || shared) {
        kept += isInside(target, real) ? 0 : 1
      } else if ((yield* physical(next)) !== real) {
        selected.push({ file, directory: next })
      }
    }
    const result = yield* mover.moveFiles(db, selected)
    // The next download of a file gets the folder of its task, where the engine adds its subfolders again.
    const placed = yield* Effect.forEach(
      result.placed,
      Effect.fnUntraced(function* (owner) {
        const { input } = owner
        const { customDownloadPath, downloadPath, galleryDlDirectorySegments } = input.options ?? {}
        const own = earlier[assetKey(input)] ?? customDownloadPath ?? downloadPath
        const usual = own === undefined && input.kind !== 'subtitles' ? directory : undefined
        const next = typeof own === 'string' && isAbsolute(own) ? yield* movedTo(own) : usual
        // An exact route replaces the subfolders that a task names itself.
        return next !== undefined && !galleryDlDirectorySegments && isInside(next, owner.directory)
          ? { ...owner, directory: next }
          : owner
      })
    )
    yield* saveRoutes(root, (now) => {
      const keys = HashSet.fromIterable(placed.map(({ input }) => assetKey(input)))
      const rest = without(now, (key) => HashSet.has(keys, key))
      // A task that kept another folder in its own options needs an exact route to follow its file.
      const exact = placed.filter(({ taskId, input, directory: next }) => {
        const context = { input, taskId, attemptId: '', attemptNumber: 0 }
        const { options } = routeTask(rest, context, route).input
        const path = options?.customDownloadPath ?? options?.downloadPath
        const follows =
          typeof path === 'string' &&
          isAbsolute(path) &&
          isInside(directory, path) &&
          isInside(path, next)
        return !follows
      })
      return { ...rest, ...assetRoutes(exact) }
    })
    return { ...result, kept }
  })

  return {
    read: (db, { partyId }) => read(db, partyId),
    refresh: (db) => refreshMembers(root, db),
    change: Effect.fnUntraced(function* (db, input) {
      const { partyId, accountId } = input
      const before = yield* read(db, partyId)
      if (accountId !== undefined) {
        yield* accountKeys(db, partyId, accountId)
      }
      let directory: string | null = null
      if (input.action === 'choose') {
        const preset = yield* PartyChosenPath
        const chosen = Option.isSome(preset)
          ? preset.value
          : yield* Effect.tryPromise({
              try: host.choose,
              catch: () => PartyFailure.make({ code: 'unavailable' })
            })
        if (!chosen) {
          return { folders: before, moved: 0, cancelled: true }
        }
        yield* prepareFolder(chosen)
        directory = resolve(chosen)
      }
      const moveExisting = input.action === 'choose' && input.moveExisting
      let result: { moved: number; incomplete: number; kept?: number } = {
        moved: 0,
        incomplete: 0
      }
      if (accountId === undefined) {
        const folder = directory
        const earlier = yield* readRoutes(root)
        yield* refreshMembers(root, db, (saved) => withPartyFolder(saved, partyId, folder))
        yield* dropFormerAssets(db, partyId)
        if (folder && moveExisting) {
          result = yield* movePartyFiles(db, partyId, folder, earlier)
        }
      } else {
        result = yield* changeAccount(db, partyId, accountId, directory, moveExisting)
      }
      const { moved, incomplete, kept } = result
      return {
        folders: yield* read(db, partyId),
        moved,
        cancelled: false,
        ...(incomplete ? { incomplete } : {}),
        ...(kept ? { kept } : {})
      }
    })
  }
}
