import { Button } from '@vidbee/ui/components/ui/button'
import * as MutableHashSet from 'effect/MutableHashSet'
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { MapAutoDownloadToggle } from '../../components/download/MapAutoDownloadToggle'
import { ProfileMapBatchStatus } from '../../components/download/ProfileMapBatchStatus'
import {
  profileMapBusy,
  profileMapQueue,
  useProfileMapQueue
} from '../../lib/batch-profile-mapping'
import type { MapAccount } from '../../lib/profile-map-queue'
import { partyClient } from '../../runtime/PartyClient.entry'
import { partySite } from './PartyUI'

/** Snapshot the linked accounts through the same paged route as Manage accounts. */
export async function loadLinkedMapAccounts(partyId: string, signal: AbortSignal) {
  const client = await partyClient()
  const accounts: MapAccount[] = []
  const seen = MutableHashSet.empty<string>()
  let cursor: string | null = null
  do {
    signal.throwIfAborted()
    const page = await client['Parties.Profiles']({
      partyId,
      limit: 100,
      ...(cursor ? { cursor } : {})
    })
    for (const row of page.rows) {
      if (!MutableHashSet.has(seen, row.url)) {
        MutableHashSet.add(seen, row.url)
        accounts.push({ url: row.url, label: `${row.account} · ${partySite(row.site)}` })
      }
    }
    cursor = page.next
  } while (cursor)
  signal.throwIfAborted()
  return accounts
}

// Checking accounts can disable or remove the focused button. Keep the next
// action within reach without interrupting someone using a different control.
export function PartyMapProgress({
  scope,
  returnTo,
  fallback,
  children
}: {
  scope: string
  returnTo: RefObject<HTMLElement | null>
  fallback?: RefObject<HTMLElement | null>
  children?: ReactNode
}) {
  const state = useProfileMapQueue()
  const phase = state?.stopping ? 'stopping' : state?.phase
  const progress = useRef<HTMLFieldSetElement>(null)
  const focused = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const previous = focused.current
    const panel = progress.current
    if (!previous) {
      return
    }
    if (previous !== panel && previous.isConnected && !previous.matches(':disabled')) {
      return
    }
    const preferred = phase && panel ? panel : returnTo.current
    const target =
      preferred?.isConnected && !preferred.matches(':disabled') ? preferred : fallback?.current
    if (!target?.isConnected || target.matches(':disabled')) {
      return
    }
    const current = document.activeElement
    if (previous === target) {
      // A failed check can add another row of actions in a narrow dialog.
      if (current === target) {
        target.scrollIntoView({ block: 'nearest' })
      }
    } else if (
      current === previous ||
      current === document.body ||
      current === target.closest('[role="dialog"]')
    ) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    }
  }, [phase, returnTo, fallback])
  return (
    <div
      className={children ? 'grid grid-cols-1 gap-2' : 'contents'}
      onBlurCapture={(event) => {
        if (event.relatedTarget) {
          focused.current = null
        }
      }}
      onFocusCapture={(event) => {
        focused.current = event.target
      }}
    >
      {children}
      <ProfileMapBatchStatus progressRef={progress} scope={scope} />
    </div>
  )
}

export function PartyMapAccounts({
  partyId,
  disabled,
  fallback
}: {
  partyId: string
  disabled: boolean
  fallback: RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const state = useProfileMapQueue()
  const start = useRef<HTMLButtonElement>(null)
  const scope = `party:${partyId}`
  const mapLinked = () =>
    profileMapQueue.start(scope, (signal) => loadLinkedMapAccounts(partyId, signal))
  return (
    <PartyMapProgress fallback={fallback} returnTo={start} scope={scope}>
      <div className="party-row party-between">
        <Button
          disabled={disabled || profileMapBusy(state)}
          onClick={mapLinked}
          ref={start}
          variant="outline"
        >
          {t('profileMapBatch.mapLinked')}
        </Button>
        <MapAutoDownloadToggle />
      </div>
    </PartyMapProgress>
  )
}
