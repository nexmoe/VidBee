import { Button } from '@vidbee/ui/components/ui/button'
import * as HashSet from 'effect/HashSet'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Association, CorrectionResult } from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { selectedSourceVersions } from './PartyAccounts.model'
import { fileName, usePartyQuery } from './PartyQueries'
import { partyListing, partySite, SourceReason } from './PartyUI'

type ReviewState = 'uncertain' | 'attached' | 'dismissed'
type ReviewAction = 'attach' | 'dismiss' | 'reopen'

interface PartyAccountSourcesProps {
  partyId: string
  accountId?: string
  revision: number
  busy: boolean
  onSplit?: (observationIds: string[]) => void
  onResolve?: (action: ReviewAction, rows: ReturnType<typeof selectedSourceVersions>) => void
  result?: CorrectionResult
}

export function PartyAccountsSources({
  partyId,
  accountId,
  revision,
  busy,
  onSplit,
  onResolve,
  result
}: PartyAccountSourcesProps) {
  const { t } = useTranslation()
  const [reviewState, setReviewState] = useState<ReviewState>('uncertain')
  const [cursor, setCursor] = useState<string>()
  const [selection, setSelection] = useState<{ revision: number; ids: HashSet.HashSet<string> }>()
  const state = onSplit ? 'supported' : reviewState
  const query = usePartyQuery(
    JSON.stringify([partyId, accountId, state, cursor]),
    revision,
    async () => {
      const client = await partyClient()
      return client['Parties.Sources']({
        partyId,
        ...(accountId ? { accountId } : {}),
        ...(cursor ? { cursor } : {}),
        state,
        limit: 30
      })
    }
  )
  const page = query.data
  const selected = selection?.revision === page?.revision ? selection?.ids : undefined
  const chosen = selectedSourceVersions(page?.rows ?? [], selected ?? HashSet.empty<string>())
  const toggleSelection = (id: string) => {
    if (!page) {
      return
    }
    const current = selected ?? HashSet.empty<string>()
    const ids = HashSet.has(current, id) ? HashSet.remove(current, id) : HashSet.add(current, id)
    setSelection({ revision: page.revision, ids })
  }
  const changePage = (next?: string) => {
    setCursor(next)
    setSelection(undefined)
  }
  const locked = busy || query.loading || Boolean(query.error)
  const renderRow = (row: Association) => (
    <li key={row.id}>
      <label className="flex cursor-pointer items-start gap-3">
        <input
          checked={selected !== undefined && HashSet.has(selected, row.id)}
          className="mt-1 size-5 shrink-0 accent-current"
          disabled={locked}
          onChange={() => toggleSelection(row.id)}
          type="checkbox"
        />
        <span className="min-w-0 space-y-1">
          <span className="party-break block font-medium">{fileName(row.path)}</span>
          <span className="party-break party-muted block">{row.path}</span>
          <span className="party-break block">
            {t('partyAccounts.sourceContext', {
              site: partySite(row.site),
              account: row.account,
              listing: partyListing(t, row.listing),
              post: row.post
            })}
          </span>
          <span className="party-break party-muted block">
            <SourceReason reason={row.reason} />
          </span>
        </span>
      </label>
    </li>
  )
  return (
    <section
      aria-label={t(onSplit ? 'partyAccounts.split' : 'partyAccounts.review')}
      className="space-y-4"
    >
      <p className="text-muted-foreground text-sm">
        {t(onSplit ? 'partyAccounts.splitHelp' : 'partyAccounts.reviewHelp')}
      </p>
      {!onSplit && (
        <label className="grid gap-2 font-medium text-sm">
          {t('partyAccounts.sourceStatus')}
          <select
            className="min-w-0 max-w-full"
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value
              if (next === 'uncertain' || next === 'attached' || next === 'dismissed') {
                setReviewState(next)
                changePage()
              }
            }}
            value={reviewState}
          >
            <option value="uncertain">{t('partyAccounts.uncertain')}</option>
            <option value="attached">{t('partyAccounts.attached')}</option>
            <option value="dismissed">{t('partyAccounts.dismissed')}</option>
          </select>
        </label>
      )}
      {result && (
        <p className="party-notice" role="status">
          {t('partyAccounts.reviewResult', {
            changed: result.changed.length,
            skipped: result.skipped.length,
            conflicted: result.conflicted.length
          })}
        </p>
      )}
      {query.loading && <p role="status">{t('partyAccounts.loading')}</p>}
      {query.error && (
        <div className="party-notice" role="alert">
          {t('partyAccounts.readFailed')}
          <Button
            onClick={() => {
              changePage()
              query.retry()
            }}
            size="sm"
            variant="outline"
          >
            {t('partyAccounts.retry')}
          </Button>
        </div>
      )}
      {page && (
        <>
          {page.partial && (
            <p className="text-muted-foreground text-sm">{t('partyAccounts.partial')}</p>
          )}
          {page.rows.length > 0 ? (
            <ul className="party-account-list text-sm">{page.rows.map(renderRow)}</ul>
          ) : (
            !(query.loading || query.error) && (
              <p className="text-muted-foreground text-sm">{t('partyAccounts.noSources')}</p>
            )
          )}
          <div className="party-row">
            {cursor && (
              <Button disabled={locked} onClick={() => changePage()} size="sm" variant="outline">
                {t('partyAccounts.firstPage')}
              </Button>
            )}
            {page.next && (
              <Button
                disabled={locked}
                onClick={() => changePage(page.next ?? undefined)}
                size="sm"
                variant="outline"
              >
                {t('partyAccounts.nextPage')}
              </Button>
            )}
            <p className="party-muted" role="status">
              {t('partyAccounts.selected', { selected: chosen.length })}
            </p>
          </div>
          <div className="party-row">
            {onSplit ? (
              <Button
                disabled={locked || chosen.length === 0}
                onClick={() => onSplit(chosen.map((row) => row.id))}
                size="sm"
              >
                {t('partyAccounts.previewSplit')}
              </Button>
            ) : reviewState === 'uncertain' ? (
              <>
                <Button
                  disabled={locked || chosen.length === 0}
                  onClick={() => onResolve?.('attach', chosen)}
                  size="sm"
                >
                  {t('partyAccounts.attach')}
                </Button>
                <Button
                  disabled={locked || chosen.length === 0}
                  onClick={() => onResolve?.('dismiss', chosen)}
                  size="sm"
                  variant="outline"
                >
                  {t('partyAccounts.dismiss')}
                </Button>
              </>
            ) : (
              <Button
                disabled={locked || chosen.length === 0}
                onClick={() => onResolve?.('reopen', chosen)}
                size="sm"
              >
                {t('partyAccounts.reopen')}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
