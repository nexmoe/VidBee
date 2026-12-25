import type { TFunction } from 'i18next'
import { Download } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  DownloadBatch,
  DownloadPreview,
  DownloadScope,
  FailureCode,
  HealthReport,
  Request
} from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode, usePartyQuery } from './PartyQueries'
import { PartyDialogContent, PartyError, partyListing, partySite } from './PartyUI'

interface Props {
  readonly partyId?: string
  readonly name?: string
}

const policies = ['new', 'missing', 'partial', 'all'] as const
const media = ['all', 'image', 'video'] as const
const groups = ['partyIds', 'accountIds', 'listings'] as const
type Group = (typeof groups)[number]
type Control = Request<'ControlDownloads'>
type Labels = Readonly<Record<Group, Readonly<Record<string, string>>>>

function labelsFor(
  sources: HealthReport['sources'],
  t: TFunction,
  { partyId, name }: Props
): Labels {
  return {
    partyIds: {
      ...Object.fromEntries(sources.map((s) => [s.partyId, s.party])),
      ...(partyId && name ? { [partyId]: name } : {})
    },
    accountIds: Object.fromEntries(
      sources.map((s) => [s.accountId, [s.party, partySite(s.site), s.account].join(' · ')])
    ),
    listings: Object.fromEntries(
      sources.filter((s) => s.listing).map((s) => [s.listing, partyListing(t, s.listing)])
    )
  }
}

function size(bytes: number) {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte']
  const index = Math.min(4, Math.floor(Math.log10(Math.max(bytes, 1)) / 3))
  return (bytes / 1000 ** index).toLocaleString(undefined, {
    style: 'unit',
    unit: units[index],
    maximumFractionDigits: 2
  })
}

export function PartyDownloads(props: Props) {
  const { t } = useTranslation()
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button data-testid="downloads-open" size="sm" variant="outline">
          <Download aria-hidden="true" />
          {t('partyDownloads.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-health">
        <DialogHeader>
          <DialogTitle className="party-break">
            {t('partyDownloads.title')}
            {props.name && ` · ${props.name}`}
          </DialogTitle>
          <DialogDescription>{t('partyDownloads.description')}</DialogDescription>
        </DialogHeader>
        <Planner {...props} />
      </PartyDialogContent>
    </Dialog>
  )
}

function Planner({ partyId, name }: Props) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<DownloadScope>({
    partyIds: partyId ? [partyId] : [],
    accountIds: [],
    listings: [],
    policy: 'new',
    media: 'all'
  })
  const [preview, setPreview] = useState<DownloadPreview>()
  const [error, setError] = useState<FailureCode>()
  const [busy, setBusy] = useState(false)
  const activity = useRef<HTMLHeadingElement>(null)
  const filter = partyId ? { partyId } : {}
  const health = usePartyQuery(partyId ?? '', 0, async () =>
    (await partyClient())['Parties.Health']({ ...filter, offset: 0, limit: 1 })
  )
  const labels = useMemo(
    () => labelsFor(health.data?.sources ?? [], t, { partyId, name }),
    [health.data, t, partyId, name]
  )
  const batches = usePartyQuery(partyId ?? '', 0, async () =>
    (await partyClient())['Parties.DownloadBatches'](filter)
  )
  const { data, loading, retry } = batches
  const failed = batches.error !== undefined
  useEffect(() => {
    if (loading || busy || failed) {
      return
    }
    // An agent can start or resume a batch while this dialog is open.
    const active = data?.some((row) => row.phase === 'running' || row.active > 0)
    const timer = window.setTimeout(retry, active ? 1500 : 5000)
    return () => window.clearTimeout(timer)
  }, [busy, data, failed, loading, retry])

  function change(next: DownloadScope) {
    setScope(next)
    setPreview(undefined)
    setError(undefined)
  }

  async function run(operation: 'preview' | 'start' | Control) {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    setPreview(undefined)
    try {
      const client = await partyClient()
      if (operation === 'preview') {
        setPreview(await client['Parties.PreviewDownloads'](scope))
      } else if (operation === 'start') {
        if (preview && preview.eligible > 0) {
          await client['Parties.StartDownloads']({ token: preview.token })
          retry()
          activity.current?.focus()
        }
      } else {
        await client['Parties.ControlDownloads'](operation)
        retry()
      }
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="party-health-panel">
      <PartyError code={health.error} retry={health.retry} />
      {health.loading && <p role="status">{t('parties.loading')}</p>}
      {health.data?.sources.length === 0 && <p>{t('partyDownloads.empty')}</p>}
      {!!health.data?.sources.length && (
        <>
          <p className="party-muted">{t('partyDownloads.scope')}</p>
          <div className="party-download-options">
            {groups.map((group) => {
              const options = Object.entries(labels[group])
              if ((partyId && group === 'partyIds') || options.length === 0) {
                return null
              }
              const selected = scope[group]
              return (
                <fieldset disabled={busy} key={group}>
                  <legend>
                    {t(`partyDownloads.${group}`)}{' '}
                    <span className="party-muted">
                      {selected.length
                        ? `${selected.length}/${options.length}`
                        : t('partyDownloads.included')}
                    </span>
                  </legend>
                  <div>
                    {options.map(([id, label]) => (
                      <label key={id}>
                        <input
                          checked={selected.includes(id)}
                          data-testid={`downloads-${group}`}
                          onChange={(event) =>
                            change({
                              ...scope,
                              [group]: event.target.checked
                                ? [...selected, id]
                                : selected.filter((item) => item !== id)
                            })
                          }
                          type="checkbox"
                          value={id}
                        />
                        <bdi>{label}</bdi>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )
            })}
          </div>
          <div className="party-row">
            <label className="party-grow">
              {t('partyDownloads.policy')}
              <select
                data-testid="downloads-policy"
                disabled={busy}
                onChange={(event) => {
                  const policy = policies.find((value) => value === event.target.value)
                  if (policy) {
                    change({ ...scope, policy })
                  }
                }}
                value={scope.policy}
              >
                {policies.map((value) => (
                  <option key={value} value={value}>
                    {t(`partyDownloads.${value}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="party-grow">
              {t('partyDownloads.media')}
              <select
                data-testid="downloads-media"
                disabled={busy}
                onChange={(event) => {
                  const next = media.find((value) => value === event.target.value)
                  if (next) {
                    change({ ...scope, media: next })
                  }
                }}
                value={scope.media}
              >
                {media.map((value) => (
                  <option key={value} value={value}>
                    {t(`partyDownloads.media_${value}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {scope.media !== 'all' && <small>{t('partyDownloads.specific')}</small>}
          <div className="party-actions">
            <Button
              data-testid="downloads-preview"
              disabled={busy}
              onClick={() => run('preview')}
              variant={preview ? 'outline' : 'default'}
            >
              {t('partyDownloads.preview')}
            </Button>
            {busy && <span role="status">{t('parties.loading')}</span>}
          </div>
          {preview && (
            <Review labels={labels} preview={preview} scope={scope} start={() => run('start')} />
          )}
        </>
      )}
      <PartyError code={error} />
      <h3 ref={activity} tabIndex={-1}>
        {t('partyDownloads.activity')}
      </h3>
      <PartyError code={batches.error} retry={retry} />
      {data?.length === 0 && <p className="party-muted">{t('partyDownloads.idle')}</p>}
      {data?.map((batch) => (
        <Batch
          batch={batch}
          busy={busy}
          control={run}
          key={batch.id}
          labels={labels}
          partyId={partyId}
        />
      ))}
    </div>
  )
}

function ScopeLabels({
  labels,
  scope
}: {
  readonly labels: Labels
  readonly scope: DownloadScope
}) {
  const { t } = useTranslation()
  return (
    <>
      {scope.partyIds.length === 0 && scope.accountIds.length === 0 && (
        <small>{t('partyHealth.global')}</small>
      )}
      {groups.map((group) => {
        const keys = scope[group]
        if (!keys.length) {
          return null
        }
        const names = keys.map((key) =>
          group === 'listings'
            ? partyListing(t, key)
            : Object.hasOwn(labels[group], key) && labels[group][key]
        )
        return (
          <small key={group}>
            {t(`partyDownloads.${group}`)} ·{' '}
            <bdi>{names.every(Boolean) ? names.join(', ') : keys.length}</bdi>
          </small>
        )
      })}
    </>
  )
}

function Review({
  labels,
  preview,
  scope,
  start
}: {
  readonly labels: Labels
  readonly preview: DownloadPreview
  readonly scope: DownloadScope
  readonly start: () => void
}) {
  const { t } = useTranslation()
  const review = useRef<HTMLElement>(null)
  useEffect(() => {
    review.current?.focus()
  }, [])
  return (
    <section
      aria-label={t('partyDownloads.preview')}
      className="party-download-card"
      data-testid="downloads-review"
      ref={review}
      tabIndex={-1}
    >
      <h4>
        {t(`partyDownloads.${scope.policy}`)} · {t(`partyDownloads.media_${scope.media}`)}
      </h4>
      <ScopeLabels labels={labels} scope={scope} />
      <div role="status">
        <dl className="party-download-stats">
          {(['eligible', 'excluded', 'duplicates', 'unavailable'] as const).map((key) => (
            <div key={key}>
              <dt>{t(`partyDownloads.${key}`)}</dt>
              <dd>{preview[key]}</dd>
            </div>
          ))}
          <div>
            <dt>{t('partyDownloads.estimate')}</dt>
            <dd>{size(preview.knownBytes)}</dd>
          </div>
          <div>
            <dt>{t('partyDownloads.unknown')}</dt>
            <dd>{preview.unknownSizes}</dd>
          </div>
        </dl>
      </div>
      {preview.destinations.length > 0 && <h4>{t('partyDownloads.destinations')}</h4>}
      <ul>
        {preview.destinations.map(({ path, free }) => (
          <li className="party-row party-between" key={path}>
            <bdi>{path}</bdi>
            <span>
              {free === null
                ? t('partyDownloads.unchecked')
                : t('partyDownloads.free', { size: size(free) })}
            </span>
          </li>
        ))}
      </ul>
      {preview.eligible > 0 && (
        <>
          <div className="party-impact">
            <section>
              <h4>{t('parties.whatChanges')}</h4>
              <p>{t('partyDownloads.changes')}</p>
            </section>
            <section>
              <h4>{t('parties.whatStays')}</h4>
              <p>{t('partyDownloads.stays')}</p>
            </section>
          </div>
          <div className="party-actions">
            <Button data-testid="downloads-start" onClick={start}>
              {t('partyDownloads.start', { total: preview.eligible })}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}

interface BatchProps {
  readonly batch: DownloadBatch
  readonly partyId?: string
  readonly labels: Labels
  readonly busy: boolean
  readonly control: (request: Control) => void
}

function Batch({ batch, labels, busy, control, partyId }: BatchProps) {
  const { t } = useTranslation()
  const scopeId = useId()
  const { id, phase, scope, reason } = batch
  const shared = partyId && (scope.partyIds.length !== 1 || scope.partyIds[0] !== partyId)
  const mayPauseOrResume = phase === 'running' || phase === 'paused'
  const mayRetry = phase !== 'cancelled' && batch.failed > 0
  const done = batch.completed + batch.failed + batch.skipped
  const title = [
    new Date(batch.createdAt).toLocaleString(),
    t(`partyDownloads.${scope.policy}`),
    t(`partyDownloads.media_${scope.media}`)
  ].join(' · ')
  function action(value: Control['action']) {
    return (
      <Button
        aria-describedby={shared ? scopeId : undefined}
        data-testid={`downloads-${value}`}
        disabled={busy}
        onClick={() => control({ id, action: value })}
        size="sm"
        variant="outline"
      >
        {value === 'retry' && phase === 'paused'
          ? t('partyDownloads.retryPaused')
          : t(`partyDownloads.${value}`)}
      </Button>
    )
  }
  return (
    <article
      aria-label={title}
      className="party-download-card"
      data-id={id}
      data-phase={phase}
      data-testid="downloads-batch"
    >
      <div className="party-row party-between">
        <h4>{title}</h4>
        <strong role="status">
          {t(`partyDownloads.${phase}`)} · {done}/{batch.total}
        </strong>
      </div>
      <ScopeLabels labels={labels} scope={scope} />
      <progress aria-label={title} max={batch.total || 1} value={done} />
      <dl className="party-download-stats">
        {(['completed', 'failed', 'skipped'] as const).map((key) => (
          <div key={key}>
            <dt>{t(`partyDownloads.${key}`)}</dt>
            <dd>{batch[key]}</dd>
          </div>
        ))}
      </dl>
      {reason && <p className="party-notice">{t(`partyDownloads.reason_${reason}`)}</p>}
      {shared && (mayPauseOrResume || mayRetry) && (
        <p className="party-notice" id={scopeId}>
          {t('partyDownloads.sharedBatch')}
        </p>
      )}
      <div className="party-batch-queue">
        <section>
          <h5>
            {t('partyDownloads.pending')} · {batch.pending}
          </h5>
          {mayPauseOrResume && (
            <>
              <p className="party-muted">{t('partyDownloads.queue')}</p>
              <div className="party-row">
                {action(phase === 'running' ? 'pause' : 'resume')}
                {action('cancel')}
              </div>
            </>
          )}
        </section>
        <section>
          <h5>
            {t('partyDownloads.active')} · {batch.active}
          </h5>
          {(mayPauseOrResume || batch.active > 0) && (
            <p className="party-muted">{t('partyDownloads.continue')}</p>
          )}
        </section>
      </div>
      {mayRetry && <div className="party-actions">{action('retry')}</div>}
    </article>
  )
}
