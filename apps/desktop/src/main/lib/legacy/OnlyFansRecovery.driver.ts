import { randomUUID } from 'node:crypto'
import {
  type OnlyFansDownload,
  type OnlyFansItem,
  type OnlyFansRecoveryRequest,
  type OnlyFansRecoveryView,
  onlyFansProfile
} from '@vidbee/downloader-core/onlyfans-profile'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Option from 'effect/Option'

type Files = OnlyFansRecoveryView['files']
type Request = OnlyFansRecoveryView['requests'][number]
type Issue = Request['skipped'][number]
interface Host {
  items(url: string): readonly OnlyFansItem[]
  mapping(): boolean
  closing(): boolean
  directory(): string
  verify(url: string, items: readonly OnlyFansItem[]): Promise<Files>
  restore(url: string, id: string, directory: string): Promise<boolean>
  enqueue(input: OnlyFansDownload): Promise<{ count: number }>
}
interface Selection {
  id: string
  action: Request['action']
  itemIds: string[]
  phase: Request['phase']
  queued: number
  skipped: Issue[]
  failed: Issue[]
  directory: string
  duplicates: Issue[]
}
interface Profile {
  files: Files
  checking: boolean
  stale: boolean
  requests: Selection[]
}

/** Own selections in the desktop session. Poll the browser lock only while work is waiting. */
export const makeOnlyFansRecovery = (host: Host) => {
  const profiles = MutableHashMap.empty<string, Profile>()
  const pending: { url: string; profile: Profile; selection: Selection }[] = []
  let draining = false
  let wake: ReturnType<typeof setTimeout> | undefined
  let admission = Promise.resolve()

  // The checker and manual selections can race for the same ID in different folders.
  const serialize = <A>(work: () => Promise<A>): Promise<A> => {
    const result = admission.then(work)
    admission = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  const invalidate = (url: string) => {
    const profile = Option.getOrUndefined(
      MutableHashMap.get(profiles, onlyFansProfile(url)?.profileUrl ?? url)
    )
    if (profile) {
      profile.stale = true
    }
  }

  const refresh = (url: string, profile: Profile, items: readonly OnlyFansItem[]) => {
    if (profile.checking) {
      return
    }
    profile.stale = false
    profile.checking = true
    profile.files = []
    void host
      .verify(url, items)
      .then(
        (files) => {
          profile.files = files
        },
        () => {
          profile.files = items.map(({ id }) => ({ id, state: 'unverified' }))
        }
      )
      .finally(() => {
        profile.checking = false
      })
  }

  const dispatch = async (url: string, selection: Selection) => {
    const { itemIds, action, directory } = selection
    const offset = selection.queued + selection.skipped.length + selection.failed.length
    const wanted = MutableHashSet.fromIterable(itemIds.slice(offset))
    const items = host.items(url).filter((item) => MutableHashSet.has(wanted, item.id))
    const files = await host.verify(url, items)
    const evidence = MutableHashMap.fromIterable(files.map((file) => [file.id, file] as const))
    const available = MutableHashSet.fromIterable(
      host
        .items(url)
        .filter((item) => item.state === 'available')
        .map((item) => item.id)
    )
    for (const id of itemIds.slice(offset)) {
      if (selection.phase === 'cancelled' || host.closing() || host.mapping()) {
        return
      }
      selection.phase = 'running'
      const state = Option.getOrUndefined(MutableHashMap.get(evidence, id))?.state
      if (!MutableHashSet.has(available, id)) {
        selection.skipped.push({ id, reason: 'access' })
      } else if (state === (action === 'restore' ? 'missing' : 'never')) {
        try {
          const queued =
            action === 'restore'
              ? await host.restore(url, id, directory)
              : (
                  await host.enqueue({
                    url,
                    itemIds: [id],
                    customDownloadPath: directory,
                    newOnly: true
                  })
                ).count > 0
          if (queued) {
            selection.queued += 1
          } else {
            selection.skipped.push({ id, reason: 'changed' })
          }
        } catch {
          if (host.mapping()) {
            return
          }
          selection.failed.push({ id, reason: 'failed' })
        }
      } else {
        selection.skipped.push({ id, reason: state ?? 'changed' })
      }
    }
    selection.phase = 'done'
  }

  const drain = async () => {
    if (draining || host.closing()) {
      return
    }
    draining = true
    try {
      while (pending.length && !host.closing()) {
        const next = pending[0]
        if (!next) {
          break
        }
        const { selection, url, profile } = next
        if (selection.phase === 'waiting') {
          if (host.mapping()) {
            break
          }
          try {
            await serialize(() => dispatch(url, selection))
          } catch {
            const offset = selection.queued + selection.skipped.length + selection.failed.length
            for (const id of selection.itemIds.slice(offset)) {
              selection.failed.push({ id, reason: 'failed' })
            }
            selection.phase = 'done'
          }
        }
        if (selection.phase === 'running') {
          selection.phase = 'waiting'
        }
        if (selection.phase === 'waiting') {
          break
        }
        pending.shift()
        profile.stale = true
      }
    } finally {
      draining = false
      if (!wake && pending.length && !host.closing()) {
        wake = setTimeout(() => {
          wake = undefined
          void drain()
        }, 500)
        wake.unref()
      }
    }
  }

  const command = (input: OnlyFansRecoveryRequest): OnlyFansRecoveryView => {
    const url = onlyFansProfile(input.url)?.profileUrl
    if (!url) {
      throw new Error('Invalid OnlyFans profile')
    }
    let profile = Option.getOrUndefined(MutableHashMap.get(profiles, url))
    if (!profile) {
      profile = { files: [], requests: [], checking: false, stale: true }
      MutableHashMap.set(profiles, url, profile)
    }
    const items = host.items(url)
    if (input.action === 'verify' || profile.stale || items.length !== profile.files.length) {
      refresh(url, profile, items)
    }
    const { action } = input
    if (action === 'download' || action === 'restore') {
      if (!input.itemIds?.length) {
        throw new Error('Select media first')
      }
      const reserved = MutableHashSet.empty<string>()
      for (const request of profile.requests) {
        if (request.phase === 'waiting' || request.phase === 'running') {
          for (const id of request.itemIds) {
            MutableHashSet.add(reserved, id)
          }
        }
      }
      const unique = [...MutableHashSet.fromIterable(input.itemIds)]
      const itemIds = unique.filter((id) => !MutableHashSet.has(reserved, id))
      const selection: Selection = {
        id: randomUUID(),
        duplicates: unique
          .filter((id) => MutableHashSet.has(reserved, id))
          .map((id) => ({ id, reason: 'active' })),
        action,
        itemIds,
        directory: input.customDownloadPath?.trim() || host.directory(),
        phase: itemIds.length ? 'waiting' : 'done',
        queued: 0,
        skipped: [],
        failed: []
      }
      profile.requests = profile.requests.filter(
        (row, index) => index < 19 || row.phase === 'waiting' || row.phase === 'running'
      )
      profile.requests.unshift(selection)
      if (itemIds.length) {
        pending.push({ url, profile, selection })
        void drain()
      }
    } else if (action === 'cancel') {
      const selection = profile.requests.find((request) => request.id === input.requestId)
      if (selection?.phase === 'waiting') {
        selection.phase = 'cancelled'
      }
    }
    return {
      checking: profile.checking,
      files: profile.files,
      requests: profile.requests.map(({ directory: _directory, duplicates, ...request }) => ({
        ...request,
        itemIds: [...request.itemIds, ...duplicates.map((issue) => issue.id)],
        skipped: [...duplicates, ...request.skipped],
        failed: [...request.failed]
      }))
    }
  }

  const automatic = (input: OnlyFansDownload) =>
    serialize(async () => {
      const url = onlyFansProfile(input.url)?.profileUrl
      if (!url || host.closing()) {
        return { count: 0 }
      }
      const wanted = MutableHashSet.fromIterable(input.itemIds)
      const items = host
        .items(url)
        .filter(
          (item) =>
            !item.downloaded && item.state === 'available' && MutableHashSet.has(wanted, item.id)
        )
      if (!items.length) {
        return { count: 0 }
      }
      const files = await host.verify(url, items)
      const itemIds = files.filter((file) => file.state === 'never').map((file) => file.id)
      return itemIds.length ? host.enqueue({ ...input, itemIds, newOnly: true }) : { count: 0 }
    })
  return { command, automatic, invalidate }
}
