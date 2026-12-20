import { Download } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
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
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode, usePartyQuery } from './PartyQueries'
import { PartyError } from './PartyUI'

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

function labelsFor(sources: HealthReport['sources']): Labels {
  return {
    partyIds: Object.fromEntries(sources.map((s) => [s.partyId, s.party])),
    accountIds: Object.fromEntries(
      sources.map((s) => [s.accountId, [s.party, s.site, s.account].join(' · ')])
    ),
    listings: Object.fromEntries(
      sources.filter((s) => s.listing).map((s) => [s.listing, s.listing])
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
      <DialogContent className="party-dialog party-health">
        <DialogHeader>
          <DialogTitle className="party-break">
            {t('partyDownloads.title')}
            {props.name && ` · ${props.name}`}
          </DialogTitle>
          <DialogDescription>{t('partyDownloads.description')}</DialogDescription>
        </DialogHeader>
        <Planner {...props} />
      </DialogContent>
    </Dialog>
  )
}

function Planner({ partyId }: Props) {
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
  const labels = useMemo(() => labelsFor(health.data?.sources ?? []), [health.data])
  const batches = usePartyQuery(partyId ?? '', 0, async () =>
    (await partyClient())['Parties.DownloadBatches'](filter)
  )
  const { data, loading, retry } = batches
  useEffect(() => {
    if (loading || busy || !data?.some((row) => row.phase === 'running' || row.active > 0)) {
      return
    }
    const timer = window.setTimeout(retry, 1500)
    return () => window.clearTimeout(timer)
  }, [busy, data, loading, retry])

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
                    {t(`partyDownloads.${group}`)} · {selected.length}/{options.length}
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
                        {label}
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
          <div className="party-row">
            <Button
              data-testid="downloads-preview"
              disabled={busy}
              onClick={() => run('preview')}
              variant="outline"
            >
              {t('partyDownloads.preview')}
            </Button>
            {busy && <span role="status">{t('parties.loading')}</span>}
          </div>
          {preview && <Review preview={preview} start={() => run('start')} />}
        </>
      )}
      <PartyError code={error} />
      <h3 ref={activity} tabIndex={-1}>
        {t('partyDownloads.activity')}
      </h3>
      <PartyError code={batches.error} retry={retry} />
      {data?.length === 0 && <p className="party-muted">{t('partyDownloads.idle')}</p>}
      {!!data?.length && <p className="party-muted">{t('partyDownloads.queue')}</p>}
      {data?.map((batch) => (
        <Batch batch={batch} busy={busy} control={run} key={batch.id} labels={labels} />
      ))}
    </div>
  )
}

function Review({
  preview,
  start
}: {
  readonly preview: DownloadPreview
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
      <div role="status">
        <dl className="party-download-stats">
          {(['eligible', 'excluded', 'duplicates', 'unavailable'] as const).map((key) => (
            <div key={key}>
              <dt>{t(`partyDownloads.${key}`)}</dt>
              <dd>{preview[key]}</dd>
            </div>
          ))}
        </dl>
        <p>
          {t('partyDownloads.estimate')} · {size(preview.knownBytes)} ·{' '}
          {t('partyDownloads.unknown')} · {preview.unknownSizes}
        </p>
      </div>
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
        <Button data-testid="downloads-start" onClick={start}>
          {t('partyDownloads.start', { total: preview.eligible })}
        </Button>
      )}
    </section>
  )
}

interface BatchProps {
  readonly batch: DownloadBatch
  readonly labels: Labels
  readonly busy: boolean
  readonly control: (request: Control) => void
}

function Batch({ batch, labels, busy, control }: BatchProps) {
  const { t } = useTranslation()
  const { id, phase, scope, reason } = batch
  const done = batch.completed + batch.failed + batch.skipped
  const title = [
    new Date(batch.createdAt).toLocaleString(),
    t(`partyDownloads.${scope.policy}`),
    t(`partyDownloads.media_${scope.media}`)
  ].join(' · ')
  function action(value: Control['action']) {
    return (
      <Button
        data-testid={`downloads-${value}`}
        disabled={busy}
        onClick={() => control({ id, action: value })}
        size="sm"
        variant="outline"
      >
        {t(`partyDownloads.${value}`)}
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
      {groups.map(
        (group) =>
          scope[group].length > 0 && (
            <small key={group}>
              {t(`partyDownloads.${group}`)} ·{' '}
              {scope[group].map((key) => labels[group][key] ?? key).join(', ')}
            </small>
          )
      )}
      <progress aria-label={title} max={batch.total || 1} value={done} />
      <dl className="party-download-stats">
        {(['pending', 'active', 'completed', 'failed', 'skipped'] as const).map((key) => (
          <div key={key}>
            <dt>{t(`partyDownloads.${key}`)}</dt>
            <dd>{batch[key]}</dd>
          </div>
        ))}
      </dl>
      {reason && <p className="party-notice">{t(`partyDownloads.reason_${reason}`)}</p>}
      <div className="party-row">
        {phase === 'running' && action('pause')}
        {phase === 'paused' && action('resume')}
        {(phase === 'running' || phase === 'paused') && action('cancel')}
        {phase !== 'cancelled' && batch.failed > 0 && action('retry')}
      </div>
    </article>
  )
}
