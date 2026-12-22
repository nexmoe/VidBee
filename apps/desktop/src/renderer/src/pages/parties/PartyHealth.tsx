import { Activity, ChevronLeft, ChevronRight, Pause, Play, ScanSearch } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  FailureCode,
  HealthCounts,
  HealthPreview,
  HealthResult,
  HealthScope,
  HealthState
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
import { PartyDialog } from './PartyMaintenance'
import { failureCode, usePartyQuery } from './PartyQueries'
import { PartyDialogContent, PartyError, partyListing, partySite } from './PartyUI'

const states = [
  'missing',
  'partial',
  'never',
  'unavailable',
  'unknown',
  'changed',
  'present'
] as const
const pageSize = 25
const countPosts = (counts: HealthCounts) => states.reduce((sum, key) => sum + counts[key], 0)
const scopeKey = (scope: HealthScope) =>
  JSON.stringify([scope.partyId, scope.accountId, scope.listing, scope.mappedId, scope.itemId])

interface HealthProps {
  partyId?: string
  name?: string
  revision: number
}

export function PartyHealth(props: HealthProps) {
  const { t } = useTranslation()
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button data-testid="health-open" size="sm" variant="outline">
          <Activity aria-hidden="true" />
          {t('partyHealth.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-health">
        <DialogHeader>
          <DialogTitle>{t('partyHealth.title')}</DialogTitle>
          <DialogDescription>{t('partyHealth.description')}</DialogDescription>
        </DialogHeader>
        <HealthPanel {...props} />
      </PartyDialogContent>
    </Dialog>
  )
}

function HealthPanel({ partyId, name, revision }: HealthProps) {
  const { t } = useTranslation()
  const base: HealthScope = partyId ? { partyId } : {}
  const [selection, setSelection] = useState<{ scope: HealthScope; label: string }>()
  const scope = selection?.scope ?? base
  const label = selection?.label ?? name ?? t('partyHealth.global')
  const [state, setState] = useState<HealthState>()
  const [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [preview, setPreview] = useState<HealthPreview>()
  const [result, setResult] = useState<HealthResult>()
  const heading = useRef<HTMLHeadingElement>(null)
  const query = usePartyQuery(JSON.stringify([scope, state, offset]), revision, async () =>
    (await partyClient())['Parties.Health']({
      ...scope,
      ...(state ? { state } : {}),
      offset,
      limit: pageSize
    })
  )
  const report = query.data
  const scan = report?.scan
  const action = scan?.phase === 'running' ? 'pause' : scan?.phase === 'paused' ? 'resume' : 'start'
  const ScanIcon = action === 'pause' ? Pause : action === 'resume' ? Play : ScanSearch

  useEffect(() => {
    if (scan?.phase !== 'running' || query.loading) {
      return
    }
    const timer = window.setTimeout(query.retry, 1000)
    return () => window.clearTimeout(timer)
  }, [scan, query.loading, query.retry])

  useEffect(() => {
    if (report && offset > 0 && offset >= report.total) {
      setOffset(0)
    }
  }, [report, offset])

  const showPage = (next: number, filter?: HealthState) => {
    setState(filter)
    setOffset(next)
    heading.current?.focus()
  }

  const change = (next?: typeof selection) => {
    setSelection(next)
    showPage(0)
    setError(undefined)
    setResult(undefined)
  }

  const run = async (operation: 'scan' | 'preview' | 'apply') => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    setResult(undefined)
    try {
      const client = await partyClient()
      if (operation === 'scan') {
        await client['Parties.ScanHealth']({
          ...(action === 'start' ? scope : scan?.scope),
          action
        })
        query.retry()
      } else if (operation === 'preview') {
        setPreview(await client['Parties.PreviewRecovery'](scope))
      } else if (preview && preview.eligible > 0) {
        setResult(await client['Parties.ApplyRecovery']({ token: preview.token }))
        query.retry()
      }
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      if (operation === 'apply') {
        setPreview(undefined)
      }
      setBusy(false)
    }
  }

  return (
    <div className="party-health-panel">
      <div className="party-row party-between">
        <h3 className="party-break" ref={heading} tabIndex={-1}>
          {label}
        </h3>
        {selection && (
          <Button
            data-testid="health-reset"
            disabled={busy}
            onClick={() => change()}
            size="sm"
            variant="ghost"
          >
            {t('partyHealth.reset')}
          </Button>
        )}
      </div>
      <PartyError code={query.error} retry={query.retry} />
      <PartyError code={error} />
      {result && (
        <p className="party-notice" data-testid="health-result" role="status">
          {t('partyHealth.result', { ...result })}
        </p>
      )}
      {!report && query.loading && <p role="status">{t('parties.loading')}</p>}
      {report && scan && (
        <>
          <div className="party-row party-between">
            <div className="party-row">
              <Button
                data-testid={`health-${action}`}
                disabled={busy}
                onClick={() => void run('scan')}
                size="sm"
                variant="outline"
              >
                <ScanIcon aria-hidden="true" />
                {t(`partyHealth.${action}`)}
              </Button>
              {scan.phase !== 'idle' && (
                <div className="party-health-progress">
                  <span role="status">
                    {t(`partyHealth.${scan.phase}`)} ·{' '}
                    {t('partyHealth.progress', { checked: scan.checked, total: scan.total })}
                  </span>
                  <progress
                    aria-label={t(`partyHealth.${scan.phase}`)}
                    max={Math.max(1, scan.total)}
                    value={scan.checked}
                  />
                  {scopeKey(scan.scope) !== scopeKey(scope) && (
                    <small>{t('partyHealth.otherScope')}</small>
                  )}
                </div>
              )}
            </div>
            <Button
              data-testid="health-preview"
              disabled={busy}
              onClick={() => void run('preview')}
              size="sm"
            >
              {t('partyHealth.preview')}
            </Button>
          </div>
          <div className="party-health-filters">
            {(['all', ...states] as const).map((key) => (
              <button
                aria-pressed={(state ?? 'all') === key}
                data-testid={`health-filter-${key}`}
                disabled={busy}
                key={key}
                onClick={() => showPage(0, key === 'all' ? undefined : key)}
                type="button"
              >
                <span>{t(`partyHealth.${key}`)}</span>
                <strong>{key === 'all' ? countPosts(report.counts) : report.counts[key]}</strong>
              </button>
            ))}
          </div>
          {!scope.mappedId && report.sources.length > 0 && (
            <details>
              <summary data-testid="health-sources">
                {t('partyHealth.sources')} · {report.sources.length}
              </summary>
              <ul className="party-health-sources">
                {report.sources.map((source) => {
                  const { partyId, accountId, listing, party, account, site, counts } = source
                  const profile = [party, partySite(site), account].join(' · ')
                  const category = partyListing(t, listing)
                  return (
                    <li
                      className="party-health-row"
                      key={scopeKey({ partyId, accountId, listing })}
                    >
                      <div>
                        <strong>
                          {profile} · {category || t('partyHealth.noSource')}
                        </strong>
                        <p className="party-muted">
                          {t('partyHealth.all')} {countPosts(counts)}
                          {states.map(
                            (key) =>
                              counts[key] > 0 && (
                                <span key={key}>
                                  {' '}
                                  · {t(`partyHealth.${key}`)} {counts[key]}
                                </span>
                              )
                          )}
                        </p>
                      </div>
                      <div className="party-row">
                        {!scope.partyId && (
                          <Button
                            aria-label={`${t('partyHealth.party')} · ${party}`}
                            data-testid="health-party"
                            disabled={busy}
                            onClick={() => change({ scope: { partyId }, label: party })}
                            size="sm"
                            variant="outline"
                          >
                            {t('partyHealth.party')}
                          </Button>
                        )}
                        <Button
                          aria-label={`${t('partyHealth.account')} · ${profile}`}
                          data-testid="health-account"
                          disabled={busy}
                          onClick={() => change({ scope: { partyId, accountId }, label: profile })}
                          size="sm"
                          variant="outline"
                        >
                          {t('partyHealth.account')}
                        </Button>
                        {listing && (
                          <Button
                            aria-label={`${t('partyHealth.source')} · ${profile} · ${category}`}
                            data-testid="health-source"
                            disabled={busy}
                            onClick={() =>
                              change({
                                scope: { partyId, accountId, listing },
                                label: `${profile} · ${category}`
                              })
                            }
                            size="sm"
                            variant="outline"
                          >
                            {t('partyHealth.source')}
                          </Button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}
          {report.total === 0 ? (
            <p className="party-muted" role="status">
              {t('partyHealth.empty')}
            </p>
          ) : (
            <div className="party-row party-between">
              <span role="status">
                {t('partyHealth.range', {
                  first: offset + 1,
                  last: offset + report.rows.length,
                  total: report.total
                })}
              </span>
              <div className="party-row">
                <Button
                  disabled={busy || !offset}
                  onClick={() => showPage(offset - pageSize, state)}
                  size="sm"
                  variant="outline"
                >
                  <ChevronLeft aria-hidden="true" />
                  {t('partyHealth.previous')}
                </Button>
                <Button
                  disabled={busy || offset + pageSize >= report.total}
                  onClick={() => showPage(offset + pageSize, state)}
                  size="sm"
                  variant="outline"
                >
                  {t('partyHealth.next')}
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
          <ul>
            {report.rows.map((row) => {
              const { partyId, accountId, listing, mappedId } = row
              const postScope = { partyId, accountId, listing, mappedId }
              const profile = [
                row.party,
                partySite(row.site),
                row.account,
                partyListing(t, listing)
              ]
                .filter(Boolean)
                .join(' · ')
              const post = `${profile} · ${row.post}`
              return (
                <li className="party-health-row" key={scopeKey(postScope)}>
                  <div>
                    <small>{profile}</small>
                    <p>
                      <strong>{row.post}</strong>
                    </p>
                    <span className={row.state === 'present' ? 'party-confirmed' : undefined}>
                      {t(`partyHealth.${row.state}`)}
                    </span>
                    <span className="party-muted">
                      {' '}
                      ·{' '}
                      {row.expected === null
                        ? t('parties.savedFiles', { count: row.saved })
                        : t('partyHealth.saved', { saved: row.saved, expected: row.expected })}
                      {(row.expected !== null || row.missing > 0) && (
                        <> · {t('partyHealth.missingCount', { missing: row.missing })}</>
                      )}
                    </span>
                  </div>
                  {!scope.mappedId && (
                    <Button
                      aria-label={`${t('partyHealth.post')} · ${post}`}
                      data-testid="health-post"
                      disabled={busy}
                      onClick={() => change({ scope: postScope, label: post })}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyHealth.post')}
                    </Button>
                  )}
                  {!scope.itemId && row.members.length > 0 && (
                    <details>
                      <summary>
                        {t('partyHealth.members')} · {row.members.length}
                      </summary>
                      <ul>
                        {row.members.map(({ itemId, name }) => (
                          <li className="party-row party-between" key={itemId}>
                            <span>{name}</span>
                            <Button
                              aria-label={`${t('partyHealth.member')} · ${name}`}
                              data-testid="health-member"
                              disabled={busy}
                              onClick={() =>
                                change({
                                  scope: { ...postScope, itemId },
                                  label: `${post} · ${name}`
                                })
                              }
                              size="sm"
                              variant="outline"
                            >
                              {t('partyHealth.member')}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
      {preview && (
        <PartyDialog
          close={() => {
            if (!busy) {
              setPreview(undefined)
            }
          }}
          description={t('partyHealth.warning')}
          title={t('partyHealth.preview')}
        >
          <strong className="party-break">{label}</strong>
          <dl className="party-recovery-stats">
            {(['eligible', 'retry', 'queued', 'unavailable'] as const).map((key) => (
              <div className="party-row party-between" key={key}>
                <dt>{t(`partyHealth.${key}`)}</dt>
                <dd>{key === 'retry' ? preview.failed : preview[key]}</dd>
              </div>
            ))}
          </dl>
          {preview.eligible > 0 && (
            <div className="party-impact">
              <section>
                <h4>{t('parties.whatChanges')}</h4>
                <p>{t('partyHealth.changes')}</p>
              </section>
              <section>
                <h4>{t('parties.whatStays')}</h4>
                <p>{t('partyHealth.stays')}</p>
              </section>
            </div>
          )}
          <div className="party-actions">
            <Button disabled={busy} onClick={() => setPreview(undefined)} variant="outline">
              {t('parties.cancel')}
            </Button>
            <Button
              data-testid="health-apply"
              disabled={busy || !preview.eligible}
              onClick={() => void run('apply')}
            >
              {t('partyHealth.apply')} · {preview.eligible}
            </Button>
          </div>
        </PartyDialog>
      )}
    </div>
  )
}
