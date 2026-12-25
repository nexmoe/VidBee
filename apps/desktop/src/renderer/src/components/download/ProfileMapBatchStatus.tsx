import { onlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import { Button } from '@vidbee/ui/components/ui/button'
import type { TFunction } from 'i18next'
import { type Ref, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { MapLabel, MapQueueState } from '../../../../shared/PartyMapQueue.model'
import {
  profileMapBusy,
  profileMapQueue,
  profileMapScope,
  useProfileMapQueue
} from '../../lib/map-queue-client'
import { partySite } from '../../lib/party-site'

const labelText = (t: TFunction, { account, site, category, labelKey }: MapLabel) =>
  [account, site && partySite(site), labelKey ? t(labelKey) : category].filter(Boolean).join(' · ')

const errorText = (
  t: TFunction,
  { code, label, message, state }: MapQueueState['errors'][number]
): string => {
  switch (code) {
    case 'rateLimited':
      return t('instagramProfile.rateLimitedHint')
    case 'authRequired':
      return t('instagramProfile.partialHint')
    case 'unsupported':
      return t('profileMapBatch.unsupported')
    case 'invalid':
      return t('profileMapBatch.invalid')
    case 'chatMissing':
      return t('profileMapBatch.onlyFansChatMissing')
    case 'previousFailure':
      return t('profileMapBatch.previousFailure')
    case 'incomplete':
      return message ?? t('profileMapBatch.incomplete', { state: state ?? 'unknown' })
    default:
      // Without a label the accounts of the party could not be read, and the state is that failure.
      return label === null && state !== null
        ? t([`parties.error_${state}`, 'parties.error_unavailable'])
        : (message ?? t('notifications.downloadFailed'))
  }
}

export function ProfileMapBatchStatus({
  scope,
  progressRef
}: {
  scope: string
  progressRef?: Ref<HTMLFieldSetElement>
}) {
  const statusId = useId()
  const scopeId = useId()
  const { t } = useTranslation()
  const state = useProfileMapQueue()
  const busy = profileMapBusy(state)
  const owner = state ? profileMapScope(state) : ''
  if (!state || (!busy && owner !== scope && !state.errorCount)) {
    return null
  }
  // Only one run exists, so say whose it is before offering its controls here.
  const otherCheck = scope !== 'directory' && owner !== '' && owner !== scope
  const otherProfile = otherCheck && state.partyId === null
  const separateProfile = otherProfile && scope.startsWith('party:')
  const singleOnlyFans =
    state.phase === 'mapping' &&
    !state.stopping &&
    state.total === 1 &&
    state.partyId === null &&
    state.url &&
    onlyFansProfile(state.url)
  const description = otherCheck ? scopeId : undefined
  const className = 'space-y-2 rounded-md border p-3 text-sm'
  const content = (
    <>
      {otherCheck && (
        <p className="font-medium" id={scopeId}>
          {t(otherProfile ? 'profileMapBatch.otherProfile' : 'profileMapBatch.otherParty')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={progressRef ? statusId : undefined} role="status">
          {singleOnlyFans
            ? t('onlyFans.mapping')
            : t(`profileMapBatch.${state.stopping ? 'stopping' : state.phase}`, {
                processed: state.processed,
                total: state.total,
                errors: state.errorCount
              })}
          {state.current && !separateProfile && (
            <span className="block break-all text-muted-foreground">
              {labelText(t, state.current)}
            </span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {state.phase === 'paused' && state.problem !== 'invalid' && (
            <Button
              aria-describedby={description}
              onClick={() => void profileMapQueue.resume(state.runId)}
              size="sm"
            >
              {t('profileMapBatch.resume')}
            </Button>
          )}
          {busy && state.phase !== 'paused' && state.phase !== 'downloading' && (
            <Button
              aria-describedby={description}
              disabled={state.stopping}
              onClick={() => void profileMapQueue.pause(state.runId)}
              size="sm"
              variant="outline"
            >
              {t('profileMapBatch.pause')}
            </Button>
          )}
          {state.phase === 'finished' && state.errorCount > 0 && (
            <Button
              aria-describedby={description}
              onClick={() => void profileMapQueue.retry(state.runId)}
              size="sm"
            >
              {t('profileMapBatch.retry')}
            </Button>
          )}
          {/* The errors of a run that ended, also of a cancelled one, stay until someone discards it. */}
          {(busy || state.errorCount > 0) && (
            <Button
              aria-describedby={description}
              disabled={state.stopping}
              onClick={() => void profileMapQueue.cancel(state.runId)}
              size="sm"
              variant="outline"
            >
              {state.phase === 'paused' || !busy
                ? t('profileMapBatch.discard')
                : t('profileMapBatch.cancel')}
            </Button>
          )}
        </div>
      </div>
      {state.problem && <p role="alert">{t(`profileMapBatch.${state.problem}`)}</p>}
      {state.errorCount > 0 && (
        <details>
          <summary>{t('profileMapBatch.errors', { count: state.errorCount })}</summary>
          <ul className="max-h-40 list-disc space-y-1 overflow-auto pl-5">
            {state.errors.map((error) => (
              <li className="break-words" key={error.id}>
                {error.label && !separateProfile && `${labelText(t, error.label)} · `}
                {errorText(t, error)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
  if (!progressRef) {
    return <div className={className}>{content}</div>
  }
  return (
    <fieldset
      aria-describedby={description}
      aria-labelledby={statusId}
      className={`min-w-0 scroll-my-1 ${className}`}
      ref={progressRef}
      tabIndex={-1}
    >
      {content}
    </fieldset>
  )
}
