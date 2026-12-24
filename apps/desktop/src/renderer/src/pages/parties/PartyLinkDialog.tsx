import * as HashMap from 'effect/HashMap'
import { Plus, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { FailureCode } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { CreateParty } from './CreateParty'
import { PartyDialog } from './PartyMaintenance'
import {
  hasNewLinks,
  LINK_PARTY_LIMIT,
  type LinkOutcome,
  linkMedia,
  UNDO_DURATION,
  undoLink
} from './PartyMediaLinks.model'
import { failureCode, usePartyPages } from './PartyQueries'
import { EmptyPartyView, PartyCover, PartyError, PartyPageFooter } from './PartyUI'
import './parties.css'

/** Choose any number of parties for downloads from Home or a detail page. */
export function PartyLinkDialog({
  taskIds,
  close
}: {
  taskIds: readonly string[]
  close: () => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search.trim())
  const [chosen, setChosen] = useState(HashMap.empty<string, string>())
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  // After a failed request a retry sends only the downloads that are not linked yet.
  const [remaining, setRemaining] = useState(taskIds)
  const parties = usePartyPages(query, created, async (cursor) =>
    (await partyClient())['Parties.Find']({
      search: query,
      ...(cursor ? { cursor } : {}),
      limit: 48
    })
  )
  const count = HashMap.size(chosen)
  const full = count >= LINK_PARTY_LIMIT
  const undo = async (partyIds: readonly string[], outcome: LinkOutcome) => {
    try {
      await undoLink(partyIds, outcome)
      toast.success(t('partyMedia.undone'))
    } catch (reason) {
      toast.error(t(`parties.error_${failureCode(reason)}`))
    }
  }
  const link = async () => {
    if (busy || count === 0) {
      return
    }
    setBusy(true)
    setError(undefined)
    const partyIds = Array.from(HashMap.keys(chosen))
    const outcome = await linkMedia(partyIds, remaining, true)
    const total = outcome.linked + outcome.waiting
    if (total > 0) {
      toast.success(
        t('partyMedia.linked', {
          count: total,
          names: Array.from(HashMap.values(chosen)).join(', ')
        }),
        {
          duration: UNDO_DURATION,
          description:
            [
              outcome.waiting > 0 && t('partyMedia.waiting'),
              outcome.missing > 0 && t('partyMedia.missing', { count: outcome.missing })
            ]
              .filter(Boolean)
              .join(' ') || undefined,
          action: hasNewLinks(partyIds, outcome)
            ? {
                label: t('partyMedia.undo'),
                onClick: () => void undo(partyIds, outcome)
              }
            : undefined
        }
      )
    }
    if (outcome.failure) {
      setRemaining(remaining.slice(outcome.taskIds.length))
      setError(failureCode(outcome.failure.reason))
      setBusy(false)
      return
    }
    if (total === 0) {
      toast.error(t('partyMedia.noFiles'))
    }
    close()
  }

  if (creating) {
    return (
      <CreateParty
        close={() => setCreating(false)}
        created={(party) => {
          setChosen((previous) => HashMap.set(previous, party.id, party.name))
          setRemaining(taskIds)
          setSearch('')
          setCreated((previous) => previous + 1)
          setCreating(false)
        }}
        initialName={parties.data?.rows.length === 0 ? search.trim() : ''}
      />
    )
  }
  return (
    <PartyDialog
      close={() => {
        if (!busy) {
          close()
        }
      }}
      description={t('partyMedia.linkHelp', { count: remaining.length })}
      title={t('partyMedia.linkTitle')}
    >
      <label className="party-search">
        <Search aria-hidden="true" size={16} />
        <Input
          aria-label={t('parties.search')}
          maxLength={256}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('parties.search')}
          type="search"
          value={search}
        />
      </label>
      <PartyError code={parties.error} retry={parties.retry} />
      {parties.data?.rows.length === 0 && (
        <EmptyPartyView>{t(query ? 'parties.noMatches' : 'parties.noParties')}</EmptyPartyView>
      )}
      <ul className="party-link-options">
        {parties.data?.rows.map((party) => {
          const checked = HashMap.has(chosen, party.id)
          return (
            <li key={party.id}>
              <label className="party-link-option">
                <input
                  checked={checked}
                  disabled={busy || (full && !checked)}
                  onChange={(event) => {
                    const add = event.target.checked
                    setRemaining(taskIds)
                    setChosen((previous) =>
                      add
                        ? HashMap.set(previous, party.id, party.name)
                        : HashMap.remove(previous, party.id)
                    )
                  }}
                  type="checkbox"
                />
                <PartyCover cover={party.cover} name={party.name} portrait={party.portrait} />
                <bdi>{party.name}</bdi>
              </label>
            </li>
          )
        })}
      </ul>
      <PartyPageFooter loading={parties.loading} more={parties.more} page={parties.data} />
      <PartyError code={error} />
      <div className="party-actions">
        <Button
          className="party-link-new"
          disabled={busy || full}
          onClick={() => setCreating(true)}
          variant="ghost"
        >
          <Plus aria-hidden="true" />
          {t('partyMedia.newParty')}
        </Button>
        <span className="party-muted" role="status">
          {full
            ? t('partyMedia.limit', { count })
            : count > 0 && t('partyMedia.selected', { count })}
        </span>
        <Button disabled={busy || count === 0} onClick={() => void link()}>
          {t('partyMedia.confirm')}
        </Button>
      </div>
    </PartyDialog>
  )
}
