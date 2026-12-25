import { Button } from '@vidbee/ui/components/ui/button'
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { MapAutoDownloadToggle } from '../../components/download/MapAutoDownloadToggle'
import { ProfileMapBatchStatus } from '../../components/download/ProfileMapBatchStatus'
import { mapAllPartyAccounts, profileMapBusy, useProfileMapQueue } from '../../lib/map-queue-client'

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
  return (
    <PartyMapProgress fallback={fallback} returnTo={start} scope={`party:${partyId}`}>
      <div className="party-row party-between">
        <Button
          disabled={disabled || profileMapBusy(state)}
          onClick={() => void mapAllPartyAccounts(partyId)}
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
