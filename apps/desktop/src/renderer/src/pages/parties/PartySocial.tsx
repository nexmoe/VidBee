import { Network, X } from 'lucide-react'
import { type FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type Collection,
  type FailureCode,
  listingsForSite,
  type Profile,
  type Request
} from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode, usePartyPages } from './PartyQueries'
import { OriginLabel, PartyError, PartyPageFooter } from './PartyUI'

type Listing = Request<'Collect'>['listings'][number]
type Section = Request<'SocialEvidence'>['section']
interface PanelProps {
  partyId: string
  revision: number
}
interface CollectionProps extends PanelProps {
  onRevision: (revision: number) => void
}
interface ProfileProps {
  profiles: readonly Profile[]
  profilesLoading: boolean
  profilesError?: FailureCode
  retryProfiles: () => void
  moreProfiles?: () => void
}
const sections = ['posts', 'comments', 'tags', 'followers', 'following'] as const
const panels = ['collect', 'history', 'evidence'] as const

const collectionReasons: Readonly<Record<string, string>> = {
  challenge: 'restricted',
  forbidden: 'restricted',
  private: 'restricted',
  restricted: 'restricted',
  rate: 'rate',
  rate_limited: 'rate',
  session: 'session',
  session_unavailable: 'session',
  missing: 'missing',
  post_unavailable: 'missing',
  connection: 'connection',
  request_failed: 'connection',
  incomplete: 'incomplete',
  post_changed: 'incomplete',
  comment_data_incomplete: 'incomplete',
  record_limit: 'limit',
  request_limit: 'limit',
  verification: 'verification',
  no_results: 'noResults',
  reader: 'reader',
  missing_dependency: 'reader',
  web_comments_unavailable: 'reader'
}

function ProfileOptions({ profiles }: { profiles: readonly Profile[] }) {
  return profiles.map((profile) => (
    <option key={profile.accountId} value={profile.accountId ?? ''}>
      {profile.site} · {profile.account}
    </option>
  ))
}

function CollectForm({
  partyId,
  onRevision,
  profiles,
  profilesLoading,
  profilesError,
  retryProfiles,
  moreProfiles
}: Omit<CollectionProps, 'revision'> & ProfileProps) {
  const { t } = useTranslation()
  const [accountId, setAccountId] = useState('')
  const [selected, setSelected] = useState<readonly Listing[]>([])
  const [busy, setBusy] = useState(false)
  const [queued, setQueued] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const request = useRef<Request<'Collect'> | undefined>(undefined)
  const supported = profiles.filter((profile) => listingsForSite(profile.site).length > 0)
  const account = supported.find((profile) => profile.accountId === accountId)
  const available = account ? listingsForSite(account.site) : []

  const collect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!account?.accountId || selected.length === 0 || busy) {
      return
    }
    request.current ??= {
      partyId,
      accountId: account.accountId,
      requestId: crypto.randomUUID(),
      listings: selected
    }
    setBusy(true)
    setError(undefined)
    setQueued(false)
    try {
      const result = await (await partyClient())['Parties.Collect'](request.current)
      onRevision(result.revision)
      request.current = undefined
      setSelected([])
      setQueued(true)
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="party-social-panel" onSubmit={(event) => void collect(event)}>
      <p className="party-muted">{t('partySocial.authorization')}</p>
      <div className="party-social-controls">
        <label>
          <span>{t('partySocial.linkedAccount')}</span>
          <select
            disabled={busy}
            onChange={(event) => {
              setAccountId(event.target.value)
              setSelected([])
              setQueued(false)
              setError(undefined)
              request.current = undefined
            }}
            value={account?.accountId ?? ''}
          >
            <option value="">{t('partySocial.chooseAccount')}</option>
            <ProfileOptions profiles={supported} />
          </select>
        </label>
        {moreProfiles && (
          <Button
            disabled={profilesLoading || busy}
            onClick={moreProfiles}
            size="sm"
            type="button"
            variant="outline"
          >
            {t('parties.moreAccounts')}
          </Button>
        )}
      </div>
      <PartyError code={profilesError} retry={retryProfiles} />
      {profilesLoading && <p role="status">{t('parties.loading')}</p>}
      {!(profilesLoading || profilesError) && supported.length === 0 && (
        <p className="party-muted">{t('partySocial.noSupportedAccounts')}</p>
      )}
      {account && (
        <fieldset className="party-social-options" disabled={busy}>
          <legend>{t('partySocial.listings')}</legend>
          <div>
            {available.map((listing) => (
              <label className="party-check" key={listing}>
                <input
                  checked={selected.includes(listing)}
                  onChange={(event) => {
                    setSelected(
                      event.target.checked
                        ? [...selected, listing]
                        : selected.filter((value) => value !== listing)
                    )
                    setQueued(false)
                    setError(undefined)
                    request.current = undefined
                  }}
                  type="checkbox"
                />
                {t(`partySocial.listing.${listing}`)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {account?.site === 'instagram' && (
        <p className="party-muted">{t('partySocial.commentScope')}</p>
      )}
      <PartyError code={error} />
      <div className="party-row party-between">
        {queued && <span role="status">{t('partySocial.queued')}</span>}
        <Button aria-disabled={!account || selected.length === 0 || busy} size="sm" type="submit">
          {t(busy ? 'partySocial.starting' : 'partySocial.start')}
        </Button>
      </div>
    </form>
  )
}

function CollectionHistory({ partyId, revision, onRevision }: CollectionProps) {
  const { t, i18n } = useTranslation()
  const [cancelling, setCancelling] = useState<string>()
  const [cancelled, setCancelled] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const heading = useRef<HTMLHeadingElement>(null)
  const history = usePartyPages(partyId, revision, async (cursor) =>
    (await partyClient())['Parties.Collections']({
      partyId,
      ...(cursor ? { cursor } : {}),
      limit: 20
    })
  )

  const cancel = async (row: Collection, button: HTMLButtonElement) => {
    if (cancelling) {
      return
    }
    setCancelling(row.id)
    setCancelled(false)
    setError(undefined)
    try {
      const result = await (await partyClient())['Parties.CancelCollection']({
        partyId,
        id: row.id
      })
      if (document.activeElement === button) {
        heading.current?.focus({ preventScroll: true })
      }
      onRevision(result.revision)
      history.retry()
      setCancelled(true)
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setCancelling(undefined)
    }
  }

  return (
    <section className="party-social-panel">
      <div className="party-row party-between">
        <h3 ref={heading} tabIndex={-1}>
          {t('partySocial.history')}
        </h3>
        <Button
          aria-disabled={history.loading}
          onClick={() => {
            if (!history.loading) {
              history.retry()
            }
          }}
          size="sm"
          variant="outline"
        >
          {t('partySocial.refreshHistory')}
        </Button>
      </div>
      <p className="party-muted">{t('partySocial.historyHelp')}</p>
      <PartyError code={history.error} retry={history.retry} />
      <PartyError code={error} />
      {cancelled && <p role="status">{t('partySocial.cancelRequested')}</p>}
      {history.data?.total === 0 && <p className="party-muted">{t('partySocial.emptyHistory')}</p>}
      <ul className="party-social-list">
        {history.data?.rows.map((row) => {
          const reason =
            row.reason && Object.hasOwn(collectionReasons, row.reason)
              ? collectionReasons[row.reason]
              : 'unknown'
          const active = row.status === 'queued' || row.status === 'running'
          return (
            <li className="party-social-run" key={row.id}>
              <div className="party-social-record">
                <strong>{t(`partySocial.listing.${row.listing}`)}</strong>
                <small>
                  <OriginLabel origin={{ site: row.site, account: row.handle, listing: '' }} />
                </small>
                <small>{new Date(row.startedAt).toLocaleString(i18n.language)}</small>
                {row.reason && <p>{t(`partySocial.reason.${reason}`)}</p>}
              </div>
              <div className="party-social-run-status">
                <span className="party-social-label">{t(`partySocial.status.${row.status}`)}</span>
                <small>{t('partySocial.recordCount', { count: row.count })}</small>
                {active && (
                  <Button
                    aria-disabled={!!cancelling}
                    aria-label={t('partySocial.cancelListing', {
                      listing: t(`partySocial.listing.${row.listing}`),
                      account: row.handle
                    })}
                    onClick={(event) => void cancel(row, event.currentTarget)}
                    size="sm"
                    variant="outline"
                  >
                    {t(cancelling === row.id ? 'partySocial.cancelling' : 'parties.cancel')}
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <PartyPageFooter loading={history.loading} more={history.more} page={history.data} />
    </section>
  )
}

function EvidenceBrowser({
  partyId,
  revision,
  itemId,
  profiles
}: PanelProps & { itemId?: string; profiles?: ProfileProps }) {
  const { t, i18n } = useTranslation()
  const [section, setSection] = useState<Section>('posts')
  const [search, setSearch] = useState('')
  const [accountId, setAccountId] = useState('')
  const account = profiles?.profiles.find((profile) => profile.accountId === accountId)
  const query: Request<'SocialEvidence'> = {
    partyId,
    section,
    ...(itemId ? { itemId } : {}),
    ...(account?.accountId ? { accountId: account.accountId } : {}),
    ...(search.trim() ? { search: search.trim() } : {})
  }
  const evidence = usePartyPages(JSON.stringify(query), revision, async (cursor) =>
    (await partyClient())['Parties.SocialEvidence']({
      ...query,
      ...(cursor ? { cursor } : {}),
      limit: 24
    })
  )

  return (
    <div className="party-social-panel">
      <fieldset aria-label={t('partySocial.evidenceTypes')} className="party-segments">
        {sections
          .filter((value) => !itemId || (value !== 'followers' && value !== 'following'))
          .map((value) => (
            <button
              aria-pressed={section === value}
              key={value}
              onClick={() => setSection(value)}
              type="button"
            >
              {t(`partySocial.section.${value}`)}
            </button>
          ))}
      </fieldset>
      <p className="party-muted">
        {t(
          section === 'followers' || section === 'following'
            ? 'partySocial.followsHelp'
            : 'partySocial.evidenceHelp'
        )}
      </p>
      <div className="party-social-controls">
        <label className="party-social-search">
          <span>{t('partySocial.evidenceSearch')}</span>
          <Input
            maxLength={256}
            onChange={(event) => setSearch(event.target.value)}
            type="search"
            value={search}
          />
        </label>
        {profiles && (
          <label>
            <span>{t('partySocial.linkedAccount')}</span>
            <select
              onChange={(event) => setAccountId(event.target.value)}
              value={account?.accountId ?? ''}
            >
              <option value="">{t('parties.allAccounts')}</option>
              <ProfileOptions profiles={profiles.profiles} />
            </select>
          </label>
        )}
        {profiles?.moreProfiles && (
          <Button
            disabled={profiles.profilesLoading}
            onClick={profiles.moreProfiles}
            size="sm"
            variant="outline"
          >
            {t('parties.moreAccounts')}
          </Button>
        )}
      </div>
      {profiles && <PartyError code={profiles.profilesError} retry={profiles.retryProfiles} />}
      <PartyError code={evidence.error} retry={evidence.retry} />
      {evidence.data?.total === 0 && (
        <p className="party-muted">{t('partySocial.emptyEvidence')}</p>
      )}
      <ul className="party-social-list">
        {evidence.data?.rows.map((row) => (
          <li className="party-social-record" key={row.id}>
            <div className="party-row">
              <span className="party-social-label">
                {t(
                  row.kind === 'comment' && row.parent
                    ? 'partySocial.reply'
                    : `partySocial.kind.${row.kind}`
                )}
              </span>
              <strong>
                <OriginLabel origin={{ site: row.site, account: row.account ?? '', listing: '' }} />
              </strong>
              <small>{new Date(row.observedAt).toLocaleString(i18n.language)}</small>
            </div>
            {row.text && (
              <p className="party-social-text" dir="auto">
                {row.text}
              </p>
            )}
            {row.url && <small className="party-social-source">{row.url}</small>}
          </li>
        ))}
      </ul>
      <PartyPageFooter loading={evidence.loading} more={evidence.more} page={evidence.data} />
    </div>
  )
}

function GraphExport() {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ saved: boolean; nodes: number }>()
  const [error, setError] = useState<FailureCode>()
  const save = async () => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    setResult(undefined)
    try {
      setResult(await (await partyClient())['Parties.ExportGraph']({}))
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="party-social-disclosure">
      <summary>{t('partySocial.export')}</summary>
      <div className="party-social-panel">
        <p className="party-muted">{t('partySocial.exportHelp')}</p>
        <div className="party-row">
          <Button aria-disabled={busy} onClick={() => void save()} size="sm" variant="outline">
            {t(busy ? 'partySocial.exporting' : 'partySocial.saveGraph')}
          </Button>
          {result && (
            <span role="status">
              {result.saved
                ? t('partySocial.graphSaved', { count: result.nodes })
                : t('partySocial.graphCancelled')}
            </span>
          )}
        </div>
        <PartyError code={error} />
      </div>
    </details>
  )
}

export function PartySocial({
  partyId,
  revision,
  onRevision,
  ...profiles
}: CollectionProps & ProfileProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [panel, setPanel] = useState<(typeof panels)[number]>('collect')
  return (
    <Dialog
      onOpenChange={setOpen}
      onOpenChangeComplete={(visible) => {
        // Base UI restores focus without scrolling. The underlying gallery
        // may have reflowed while a long translated dialog was open.
        if (!visible && trigger.current === document.activeElement) {
          trigger.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button className="party-social-trigger" ref={trigger} size="sm" variant="outline">
          <Network aria-hidden="true" />
          {t('partySocial.open')}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="party-dialog party-social-dialog"
        finalFocus={trigger}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{t('partySocial.open')}</DialogTitle>
          <DialogDescription>{t('partySocial.description')}</DialogDescription>
        </DialogHeader>
        <fieldset aria-label={t('partySocial.navigation')} className="party-segments">
          {panels.map((value) => (
            <button
              aria-pressed={panel === value}
              key={value}
              onClick={() => setPanel(value)}
              type="button"
            >
              {t(`partySocial.${value}`)}
            </button>
          ))}
        </fieldset>
        {open && (
          <div hidden={panel !== 'collect'}>
            <CollectForm {...profiles} onRevision={onRevision} partyId={partyId} />
          </div>
        )}
        {open && panel === 'history' && (
          <CollectionHistory onRevision={onRevision} partyId={partyId} revision={revision} />
        )}
        {open && panel === 'evidence' && (
          <EvidenceBrowser partyId={partyId} profiles={profiles} revision={revision} />
        )}
        <GraphExport />
        <DialogClose asChild>
          <Button
            aria-label={t('partySocial.close')}
            className="party-social-close"
            size="icon"
            variant="ghost"
          >
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

export function PartyItemSocial({ itemId, partyId, revision }: PanelProps & { itemId: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <details
      className="party-section party-social-disclosure"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t('partySocial.itemEvidence')}</summary>
      {open && <EvidenceBrowser itemId={itemId} partyId={partyId} revision={revision} />}
    </details>
  )
}
