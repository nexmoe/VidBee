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
  progressRef?: Ref<HTMLDivElement>
}) {
  const statusId = useId()
  const { t } = useTranslation()
  const state = useProfileMapQueue()
  const busy = profileMapBusy(state)
  if (!state || (!busy && state.scope !== scope && !state.errors.length)) {
    return null
  }
  const className = 'space-y-2 rounded-md border p-3 text-sm'
  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={progressRef ? statusId : undefined} role="status">
          {t(`profileMapBatch.${state.stopping ? 'stopping' : state.phase}`, {
            processed: state.processed,
            total: state.total,
            errors: state.errors.length
          })}
          {state.current && (
            <span className="block break-all text-muted-foreground">{state.current}</span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {state.phase === 'paused' && state.problem !== 'invalid' && (
            <Button onClick={profileMapQueue.resume} size="sm">
              {t('profileMapBatch.resume')}
            </Button>
          )}
          {busy && state.phase !== 'paused' && state.phase !== 'downloading' && (
            <Button
              disabled={state.stopping}
              onClick={profileMapQueue.pause}
              size="sm"
              variant="outline"
            >
              {t('profileMapBatch.pause')}
            </Button>
          )}
          {state.phase === 'finished' && state.errors.length > 0 && (
            <Button onClick={profileMapQueue.retry} size="sm">
              {t('profileMapBatch.retry')}
            </Button>
          )}
          {(busy || (state.phase === 'finished' && state.errors.length > 0)) && (
            <Button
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
                {label ? `${label} · ${message}` : message}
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
    <div
      aria-labelledby={statusId}
      className={`scroll-my-1 ${className}`}
      ref={progressRef}
      role="group"
      tabIndex={-1}
    >
      {content}
    </div>
  )
}
