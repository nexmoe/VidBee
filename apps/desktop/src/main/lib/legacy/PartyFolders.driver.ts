import { dirname, isAbsolute, join, resolve } from 'node:path'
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
  accountKey,
  accountKeys,
  assetKey,
  belowGeneral,
  columns,
  current,
  File,
  type FileMover,
  isInside,
  memberKey,
  partyKey,
  prepareFolder,
  type RouteHost,
  type Routes,
  routes,
  routeTask,
  saveRoutes
} from './PartyDestinations.driver'

type Folders = NonNullable<PartyDesktop['folders']>
const Member = S.Struct({ site: S.String, handle: S.String, party: S.String })
const Linked = S.Struct({ id: S.String, site: S.String, handle: S.String })
const OwnedFile = S.Struct({ ...File.fields, owner: S.NullOr(S.String) })

const without = (saved: Routes, drop: (key: string, folder: string) => boolean): Routes =>
  Object.fromEntries(Object.entries(saved).filter(([key, folder]) => !drop(key, folder)))

/** Read the saved routes. A damaged file is reported, not replaced. */
const readRoutes = (root: string) =>
  Effect.try({
    try: () => routes(root),
    catch: () => PartyFailure.make({ code: 'unavailable' })
  })

/**
 * Save which account belongs to which party, for the parties that have a folder.
 * A dispatch reads this without opening the library.
 */
export const refreshMembers = Effect.fnUntraced(function* (
  root: string,
  db: Store,
  change: (saved: Routes) => Routes = (saved) => saved
) {
  const planned = change(yield* readRoutes(root))
  const known = Object.keys(planned).some(
    (key) => key.startsWith('party:') || key.startsWith('member:')
  )
  const parties = known ? yield* db.rows(TextId, 'SELECT id FROM party') : []
  // An account keeps the names of the accounts that were merged into it.
  const members = known
    ? yield* db.rows(
        Member,
        `SELECT DISTINCT a.site,a.handle,c.party_id party FROM account a
          JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)`
      )
    : []
  yield* saveRoutes(root, (saved) => {
    const next = change(saved)
    const kept = without(
      next,
      (key) =>
        key.startsWith('member:') ||
        (key.startsWith('party:') && !parties.some(({ id }) => partyKey(id) === key))
    )
    const owners: Record<string, string> = {}
    for (const { site, handle, party } of members) {
      const key = memberKey(site, handle)
      // Two parties can hold accounts with the same former name. That name decides nothing.
      owners[key] = key in owners && owners[key] !== party ? '' : party
    }
    const listed = Object.entries(owners).filter(([, party]) => party && kept[partyKey(party)])
    return { ...kept, ...Object.fromEntries(listed) }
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
    const accounts = yield* db.rows(
      Linked,
      'SELECT a.id,a.site,a.handle FROM claim c JOIN account a ON a.id=c.account_id WHERE c.party_id=? ORDER BY a.id',
      partyId
    )
    const folders: PartyFolders = {
      partyId,
      general: route.general(),
      directory: saved[partyKey(partyId)] ?? null,
      accounts: accounts.flatMap(({ id, site, handle }) => {
        const directory = saved[accountKey(site, handle)]
        return directory ? [{ accountId: id, directory }] : []
      })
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
    const before = yield* readRoutes(root)
    const former = keys.flatMap((key) => before[key] ?? [])
    // Moved files keep an exact route for their next download. It must not outlive the account's former folder.
    const files = former.length || moveExisting ? yield* accountFiles(db, accountId) : []
    const followed = former.length ? yield* mover.downloads(db, files) : []
    yield* saveRoutes(root, (saved) => {
      const stale = HashSet.fromIterable(followed.map(({ input }) => assetKey(input)))
      const rest = without(
        saved,
        (key, folder) => keys.includes(key) || (HashSet.has(stale, key) && former.includes(folder))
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
    yield* saveRoutes(root, (saved) => ({
      ...saved,
      ...Object.fromEntries(result.placed.map(({ input }) => [assetKey(input), directory]))
    }))
    return result
  })

  /** Move what lies in the general folder or in the party's former folder. Files elsewhere were put there on purpose. */
  const movePartyFiles = Effect.fnUntraced(function* (
    db: Store,
    partyId: string,
    directory: string,
    former: string | undefined
  ) {
    // A file can belong to several parties. The account that it was downloaded from decides, so that
    // two parties never move one file back and forth. A file linked by hand moves only without such an account.
    const files = yield* db.rows(
      OwnedFile,
      `SELECT * FROM (${columns.replace(
        ' FROM ',
        `,(SELECT b.account_id FROM observation b JOIN claim k ON k.account_id=b.account_id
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
    const { accounts } = yield* read(db, partyId)
    const saved = yield* readRoutes(root)
    const others = without(saved, (key) => key === partyKey(partyId))
    const roots = [route.general(), ...(former ? [former] : [])]
    const selected = files.flatMap(({ owner, ...file }) => {
      if (accounts.some(({ accountId }) => accountId === owner) || isInside(directory, file.path)) {
        return []
      }
      const rest = belowGeneral(others, roots, dirname(file.path))
      return rest === undefined ? [] : [{ file, directory: join(directory, rest) }]
    })
    const result = yield* mover.moveFiles(db, selected)
    yield* saveRoutes(root, (now) => {
      const keys = HashSet.fromIterable(result.placed.map(({ input }) => assetKey(input)))
      const rest = without(now, (key) => HashSet.has(keys, key))
      // A task that kept the former folder in its own options needs an exact route to follow its file.
      const exact = result.placed.filter(({ taskId, input }) => {
        const context = { input, taskId, attemptId: '', attemptNumber: 0 }
        const { options } = routeTask(rest, context, route).input
        const path = options?.customDownloadPath ?? options?.downloadPath
        return !(typeof path === 'string' && isAbsolute(path) && isInside(directory, path))
      })
      return {
        ...rest,
        ...Object.fromEntries(exact.map((entry) => [assetKey(entry.input), entry.directory]))
      }
    })
    return result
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
      let result = { moved: 0, incomplete: 0 }
      if (accountId === undefined) {
        const folder = directory
        yield* refreshMembers(root, db, (saved) => {
          const rest = without(saved, (key) => key === partyKey(partyId))
          return folder ? { ...rest, [partyKey(partyId)]: folder } : rest
        })
        if (folder && moveExisting) {
          result = yield* movePartyFiles(db, partyId, folder, before.directory ?? undefined)
        }
      } else {
        result = yield* changeAccount(db, partyId, accountId, directory, moveExisting)
      }
      const { moved, incomplete } = result
      return {
        folders: yield* read(db, partyId),
        moved,
        cancelled: false,
        ...(incomplete ? { incomplete } : {})
      }
    })
  }
}
