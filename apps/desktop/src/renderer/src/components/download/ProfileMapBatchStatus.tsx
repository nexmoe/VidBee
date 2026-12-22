import { Button } from '@vidbee/ui/components/ui/button'
import { type Ref, useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  profileMapBusy,
  profileMapQueue,
  useProfileMapQueue
} from '../../lib/batch-profile-mapping'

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
  if (!state || (!busy && state.scope !== scope && !state.errors.length)) {
    return null
  }
  const otherCheck = scope.startsWith('party:') && state.scope !== '' && state.scope !== scope
  const separateProfile = otherCheck && !state.scope.startsWith('party:')
  const description = otherCheck ? scopeId : undefined
  const className = 'space-y-2 rounded-md border p-3 text-sm'
  const content = (
    <>
      {otherCheck && (
        <p className="font-medium" id={scopeId}>
          {t(separateProfile ? 'profileMapBatch.otherProfile' : 'profileMapBatch.otherParty')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={progressRef ? statusId : undefined} role="status">
          {t(`profileMapBatch.${state.stopping ? 'stopping' : state.phase}`, {
            processed: state.processed,
            total: state.total,
            errors: state.errors.length
          })}
          {state.current && !separateProfile && (
            <span className="block break-all text-muted-foreground">{state.current}</span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {state.phase === 'paused' && state.problem !== 'invalid' && (
            <Button aria-describedby={description} onClick={profileMapQueue.resume} size="sm">
              {t('profileMapBatch.resume')}
            </Button>
          )}
          {busy && state.phase !== 'paused' && state.phase !== 'downloading' && (
            <Button
              aria-describedby={description}
              disabled={state.stopping}
              onClick={profileMapQueue.pause}
              size="sm"
              variant="outline"
            >
              {t('profileMapBatch.pause')}
            </Button>
          )}
          {state.phase === 'finished' && state.errors.length > 0 && (
            <Button aria-describedby={description} onClick={profileMapQueue.retry} size="sm">
              {t('profileMapBatch.retry')}
            </Button>
          )}
          {(busy || (state.phase === 'finished' && state.errors.length > 0)) && (
            <Button
              aria-describedby={description}
              disabled={state.stopping}
              onClick={profileMapQueue.cancel}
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
      {state.errors.length > 0 && (
        <details>
          <summary>{t('profileMapBatch.errors', { count: state.errors.length })}</summary>
          <ul className="max-h-40 list-disc space-y-1 overflow-auto pl-5">
            {state.errors.map(({ id, label, message }) => (
              <li className="break-words" key={id}>
                {label && !separateProfile ? `${label} · ${message}` : message}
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
