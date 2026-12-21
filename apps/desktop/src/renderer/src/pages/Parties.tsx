import { Link, useLocation, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { ChevronLeft, Plus, RefreshCw, Search, Settings2, X } from 'lucide-react'
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  FailureCode,
  LibraryQuery,
  Party,
  PartyKind,
  PartyLabel,
  Status,
  Tile
} from '../../../shared/Parties.model'
import { PartyFailure } from '../../../shared/Parties.model'
import { DownloadDialog } from '../components/download/DownloadDialog'
import { ProfileMapBatchStatus } from '../components/download/ProfileMapBatchStatus'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { partyClient } from '../runtime/PartyClient.entry'
import { PartyAccounts } from './parties/PartyAccounts'
import { PartyCuration } from './parties/PartyCuration'
import { PartyDownloads } from './parties/PartyDownloads'
import { PartyHealth } from './parties/PartyHealth'
import {
  ForgetPartyItem,
  PartyDialog,
  PartyExclusions,
  PartyMaintenance,
  PartyUnavailable
} from './parties/PartyMaintenance'
import { PartyMapped } from './parties/PartyMapped'
import { PartyPortrait } from './parties/PartyPortrait'
import { failureCode, usePartyPages, usePartyQuery, usePartyStatus } from './parties/PartyQueries'
import { PartySocial } from './parties/PartySocial'
import {
  EmptyPartyView,
  PartyCover,
  PartyError,
  PartyPageFooter,
  TileLabel,
  TilePreview
} from './parties/PartyUI'
import { PartyViewer } from './parties/PartyViewer'
import './parties/parties.css'

const partyKinds = ['person', 'organization', 'collective'] as const
const mediaKinds = ['image', 'video', 'audio'] as const
const views = ['library', 'mapped', 'appearances'] as const
const verdicts = ['unjudged', 'appears', 'absent'] as const
type View = (typeof views)[number]
type Verdict = (typeof verdicts)[number]
type IndexState = ReturnType<typeof usePartyStatus>

function CreateParty({ close, created }: { close: () => void; created: (party: Party) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<PartyKind>('person')
  const [error, setError] = useState<FailureCode>()
  const [busy, setBusy] = useState(false)
  const request = useRef<{ name: string; kind: PartyKind; id: string } | undefined>(undefined)
  const create = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || busy) {
      return
    }
    if (request.current?.name !== trimmed || request.current.kind !== kind) {
      request.current = { name: trimmed, kind, id: crypto.randomUUID() }
    }
    setBusy(true)
    setError(undefined)
    try {
      created(
        await (await partyClient())['Parties.Create']({
          name: trimmed,
          kind,
          requestId: request.current.id
        })
      )
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <PartyDialog
      close={() => {
        if (!busy) {
          close()
        }
      }}
      description={t('parties.createHelp')}
      title={t('parties.create')}
    >
      <form className="party-form" onSubmit={(event) => void create(event)}>
        <label>
          {t('parties.name')}
          <Input
            autoFocus
            disabled={busy}
            maxLength={160}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </label>
        <label>
          {t('parties.partyKind')}
          <select
            disabled={busy}
            onChange={(event) => {
              const choice = partyKinds.find((value) => value === event.target.value)
              if (choice) {
                setKind(choice)
              }
            }}
            value={kind}
          >
            {partyKinds.map((value) => (
              <option key={value} value={value}>
                {t(`parties.kind_${value}`)}
              </option>
            ))}
          </select>
        </label>
        <PartyError code={error} />
        <div className="party-row party-end">
          <Button disabled={busy} onClick={close} type="button" variant="outline">
            {t('parties.cancel')}
          </Button>
          <Button disabled={busy || !name.trim()} type="submit">
            {t('parties.create')}
          </Button>
        </div>
      </form>
    </PartyDialog>
  )
}

function IndexControls({
  partyId,
  index,
  onMaintenance
}: {
  partyId?: string
  index: IndexState
  onMaintenance: () => void
}) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const status = index.status
  const refresh = async () => {
    setBusy(true)
    setError(undefined)
    try {
      index.acceptStatus(await (await partyClient())['Parties.Refresh'](partyId ? { partyId } : {}))
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="party-index">
      <div className="party-row party-between">
        <span className="party-muted" role="status">
          {status?.scanning
            ? t('parties.indexing', { count: status.pending })
            : status && status.pending > 0
              ? t('parties.pendingCount', { count: status.pending })
              : status?.lastRefresh
                ? t('parties.updated', {
                    when: new Date(status.lastRefresh).toLocaleString(i18n.language)
                  })
                : t('parties.localIndex')}
        </span>
        <div className="party-row">
          <Button
            disabled={busy || status?.scanning}
            onClick={() => void refresh()}
            size="sm"
            variant="ghost"
          >
            <RefreshCw aria-hidden="true" />
            {t('parties.refresh')}
          </Button>
          <Button onClick={onMaintenance} size="sm" variant="ghost">
            <Settings2 aria-hidden="true" />
            {t('parties.maintenance')}
          </Button>
        </div>
      </div>
      <PartyError code={error ?? index.error ?? (status?.cleanup ? 'cleanup' : undefined)} />
      {status?.partial && <p className="party-muted">{t('parties.partial')}</p>}
    </div>
  )
}

function Directory({
  link,
  index,
  onMaintenance
}: {
  link?: string
  index: IndexState
  onMaintenance: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const rows = usePartyPages(search, index.revision, async (cursor) =>
    (await partyClient())['Parties.Find']({ search, ...(cursor ? { cursor } : {}), limit: 48 })
  )
  const create = () => setCreating(true)
  return (
    <>
      <header className="party-row party-between party-directory-heading">
        <h1>{t('parties.title')}</h1>
        <div className="party-row">
          <PartyHealth revision={index.revision} />
          <Button onClick={create}>
            <Plus aria-hidden="true" />
            {t('parties.create')}
          </Button>
          <PartyDownloads />
        </div>
      </header>
      <ProfileMapBatchStatus scope="directory" />
      {link && <p className="party-notice">{t('parties.chooseForLink', { url: link })}</p>}
      <div className="party-directory-toolbar">
        <label className="party-search">
          <Search aria-hidden="true" size={16} />
          <Input
            aria-label={t('parties.search')}
            maxLength={256}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('parties.search')}
            value={search}
          />
        </label>
      </div>
      <PartyError code={rows.error} retry={rows.retry} />
      {rows.data?.rows.length === 0 && (
        <EmptyPartyView
          action={
            !search.trim() && (
              <Button onClick={create} size="sm" variant="outline">
                {t('parties.create')}
              </Button>
            )
          }
        >
          {t(search.trim() ? 'parties.noMatches' : 'parties.noParties')}
        </EmptyPartyView>
      )}
      <ul className="party-directory">
        {rows.data?.rows.map((party) => (
          <li key={party.id}>
            <Link
              className="party-entry"
              params={{ partyId: party.id }}
              search={link ? { link } : {}}
              to="/parties/$partyId"
            >
              <PartyCover cover={party.cover} name={party.name} portrait={party.portrait} />
              <span className="party-grow">
                <strong>{party.name}</strong>
                <small>
                  {t(`parties.kind_${party.kind}`)} ·{' '}
                  {t('parties.accountCount', { count: party.accounts })}
                </small>
              </span>
              <span className="party-muted">{t('parties.itemCount', { count: party.items })}</span>
            </Link>
          </li>
        ))}
      </ul>
      <PartyPageFooter loading={rows.loading} more={rows.more} page={rows.data} />
      <IndexControls index={index} onMaintenance={onMaintenance} />
      {creating && (
        <CreateParty
          close={() => setCreating(false)}
          created={(party) => {
            setCreating(false)
            void navigate({
              to: '/parties/$partyId',
              params: { partyId: party.id },
              search: link ? { link } : {}
            })
          }}
        />
      )}
    </>
  )
}

interface ViewFilters {
  view: View
  search: string
  accountId: string
  kind?: Tile['kind']
  confirmed: boolean
  hideAbsent: boolean
  references: boolean
  verdict?: Verdict
}

const defaultFilters: ViewFilters = {
  view: 'library',
  search: '',
  accountId: '',
  confirmed: false,
  hideAbsent: false,
  references: false
}
const recentFilters = MutableHashMap.empty<string, ViewFilters>()

// Keep the return point in this window only. Always resolve the selected file
// again after Back, since another window can remove it during playback.
interface PartyReturn {
  entry: string
  partyId: string
  itemId: string
  rows: number
  scroll: number
  filters: ViewFilters
  target?: PartyLabel
}
let transcriptReturn: PartyReturn | undefined

function PartyDetail({
  partyId,
  link,
  index,
  onMaintenance
}: {
  partyId: string
  link?: string
  index: IndexState
  onMaintenance: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const entry = useLocation({ select: ({ state }) => state.__TSR_key ?? state.key ?? '' })
  const [returning] = useState(() =>
    transcriptReturn?.partyId === partyId && transcriptReturn.entry === entry
      ? transcriptReturn
      : undefined
  )
  const restore = useRef(returning)
  const [filters, setFilters] = useState(
    () =>
      returning?.filters ??
      Option.getOrUndefined(MutableHashMap.get(recentFilters, partyId)) ??
      defaultFilters
  )
  const [selected, setSelected] = useState<Tile>()
  const [skipAutoSelect, setSkipAutoSelect] = useState(false)
  const [target, setTarget] = useState<PartyLabel | undefined>(returning?.target)
  const [accountsOpen, setAccountsOpen] = useState(!!link)
  const [exclusionsOpen, setExclusionsOpen] = useState(false)
  const [unavailableOpen, setUnavailableOpen] = useState(false)
  const [forget, setForget] = useState<Tile>()
  const [notice, setNotice] = useState('')
  const stageHeading = useRef<HTMLButtonElement>(null)
  const tileTrigger = useRef<HTMLElement | null>(null)
  const galleryTitle = useRef<HTMLHeadingElement>(null)
  const advance = useRef<string | undefined>(undefined)
  const { view, search, accountId, kind, confirmed, hideAbsent, references, verdict } = filters

  useEffect(() => {
    MutableHashMap.remove(recentFilters, partyId)
    MutableHashMap.set(recentFilters, partyId, filters)
    if (MutableHashMap.size(recentFilters) > 20) {
      const first = Array.from(MutableHashMap.keys(recentFilters))[0]
      if (first !== undefined) {
        MutableHashMap.remove(recentFilters, first)
      }
    }
  }, [partyId, filters])
  useEffect(() => {
    if (link) {
      setAccountsOpen(true)
    }
  }, [link])

  const party = usePartyQuery(partyId, index.revision, async () =>
    (await partyClient())['Parties.Get']({ partyId })
  )
  const profiles = usePartyPages(partyId, index.revision, async (cursor) =>
    (await partyClient())['Parties.Profiles']({ partyId, ...(cursor ? { cursor } : {}), limit: 48 })
  )
  const accounts =
    profiles.data?.rows.filter((profile) => profile.owner?.id === partyId && profile.accountId) ??
    []
  const mediaKind = view === 'appearances' && kind === 'audio' ? undefined : kind
  const query: LibraryQuery = {
    partyId,
    ...(view === 'library' && search.trim() ? { search: search.trim() } : {}),
    ...(accountId ? { accountId } : {}),
    ...(mediaKind ? { kind: mediaKind } : {}),
    ...(view === 'library' && confirmed ? { confirmed } : {}),
    ...(view === 'library' && hideAbsent ? { hideAbsent } : {}),
    ...(view === 'library' && references ? { references } : {}),
    ...(view === 'appearances' && verdict ? { verdict } : {})
  }
  const media = usePartyPages(
    JSON.stringify([view, query]),
    index.revision,
    async (cursor) => {
      const api = await partyClient()
      return api[view === 'appearances' ? 'Parties.Appearances' : 'Parties.Library']({
        ...query,
        ...(cursor ? { cursor } : {}),
        limit: 48
      })
    },
    view !== 'mapped'
  )
  const counts = usePartyQuery(
    JSON.stringify([partyId, accountId, mediaKind]),
    index.revision,
    async () => {
      const api = await partyClient()
      const pages = await Promise.all(
        verdicts.map((value) =>
          api['Parties.Appearances']({
            partyId,
            ...(accountId ? { accountId } : {}),
            ...(mediaKind ? { kind: mediaKind } : {}),
            verdict: value,
            limit: 1
          })
        )
      )
      if (pages.some((page) => page.revision !== pages[0]?.revision)) {
        throw PartyFailure.make({ code: 'staleCursor' })
      }
      return {
        unjudged: pages[0]?.total,
        appears: pages[1]?.total,
        absent: pages[2]?.total,
        partial: pages.some((page) => page.partial)
      }
    },
    view === 'appearances'
  )
  const tiles = media.data?.rows
  const current =
    selected &&
    (tiles?.find((item) => item.id === selected.id && item.version >= selected.version) ?? selected)
  const first = tiles?.[0]
  const fallback = view === 'appearances' && !skipAutoSelect && !restore.current ? first : undefined
  const shown = view === 'mapped' ? undefined : (current ?? fallback)
  const position = shown ? (tiles?.findIndex((item) => item.id === shown.id) ?? -1) : -1
  const before = position > 0 ? tiles?.[position - 1] : undefined
  const after = position >= 0 ? tiles?.[position + 1] : first
  const waitingForNext = advance.current

  useLayoutEffect(() => {
    const point = restore.current
    if (!point || media.loading || !media.data || !galleryTitle.current) {
      return
    }
    const item = media.data.rows.find((row) => row.id === point.itemId)
    if (!item && media.data.next && media.data.rows.length < point.rows) {
      media.more()
      return
    }
    // The party header, gallery and selected viewer can commit separately.
    // Keep the return point until the target control is actually mounted.
    if (item && shown?.id !== item.id) {
      setSelected(item)
      return
    }
    const control = item ? stageHeading.current : galleryTitle.current
    if (!control) {
      return
    }
    restore.current = undefined
    transcriptReturn = undefined
    if (!item) {
      setSelected(undefined)
      setSkipAutoSelect(true)
    }
    const root = galleryTitle.current.closest('.party-page')
    const scroll = root?.parentElement
    if (scroll) {
      scroll.scrollTop = point.scroll
    }
    tileTrigger.current =
      root?.querySelector<HTMLElement>('.party-tile[aria-pressed="true"]') ?? null
    control.focus({ preventScroll: true })
  }, [media.data, media.loading, media.more, shown?.id])

  const openTranscript = (taskId: string) => {
    if (!shown) {
      return
    }
    transcriptReturn = {
      entry,
      partyId,
      itemId: shown.id,
      rows: tiles?.length ?? 0,
      filters,
      target,
      scroll: galleryTitle.current?.closest('.party-page')?.parentElement?.scrollTop ?? 0
    }
    void navigate({
      to: '/downloads/$downloadId/transcript',
      params: { downloadId: taskId },
      search: {},
      state: (previous) => ({ ...previous, fromParty: true })
    })
  }

  useEffect(() => {
    if (waitingForNext === undefined || media.loading) {
      return
    }
    advance.current = undefined
    const nextIndex = tiles?.findIndex((item) => item.id === waitingForNext) ?? -1
    const nextItem = nextIndex >= 0 ? tiles?.[nextIndex + 1] : undefined
    if (nextItem) {
      setSelected(nextItem)
    }
  }, [waitingForNext, media.loading, tiles])

  // Pin the original reviewed tile across a refreshed verdict filter.
  useEffect(() => {
    if (fallback && !selected) {
      setSelected(fallback)
    }
  }, [fallback, selected])

  const [toMove, setToMove] = useState<Pick<Tile, 'id' | 'version'>[]>([])
  const [moving, setMoving] = useState(false)
  const [moveError, setMoveError] = useState<FailureCode>()
  const changeFilters = (delta: Partial<ViewFilters>) => {
    setToMove([])
    setMoveError(undefined)
    restore.current = undefined
    setSelected(undefined)
    setSkipAutoSelect(false)
    setNotice('')
    advance.current = undefined
    setFilters((previous) => ({ ...previous, ...delta }))
  }
  const closeViewer = () => {
    setSelected(undefined)
    setSkipAutoSelect(true)
    requestAnimationFrame(() => {
      if (tileTrigger.current?.isConnected) {
        tileTrigger.current.focus({ preventScroll: true })
      } else {
        galleryTitle.current?.focus({ preventScroll: true })
      }
    })
  }
  const openTile = (item: Tile, trigger: HTMLElement) => {
    tileTrigger.current = trigger
    setSelected(item)
    setSkipAutoSelect(false)
    setNotice('')
    requestAnimationFrame(() => stageHeading.current?.focus())
  }
  const handleAccountsOpen = (open: boolean) => {
    setAccountsOpen(open)
    if (!open && link) {
      void navigate({ to: '/parties/$partyId', params: { partyId }, search: {}, replace: true })
    }
  }
  const refreshParty = () => {
    party.retry()
    profiles.retry()
    media.retry()
    counts.retry()
  }
  const moveFiles = async (account: boolean) => {
    if (moving) {
      return
    }
    setMoving(true)
    setMoveError(undefined)
    setNotice('')
    try {
      const result = await (await partyClient())['Parties.MoveMedia']({
        partyId,
        scope: account ? { accountId } : { items: toMove }
      })
      if (!result.cancelled) {
        setSelected(undefined)
        setToMove([])
        setNotice(t('parties.moveDone', { count: result.moved }))
        if (result.incomplete) {
          setNotice(
            (message) => `${message} ${t('parties.moveIncomplete', { count: result.incomplete })}`
          )
        }
      }
    } catch (error) {
      setMoveError(failureCode(error))
    } finally {
      refreshParty()
      setMoving(false)
    }
  }
  const data = party.data

  return (
    <>
      <div className="party-row party-breadcrumb">
        <Link search={link ? { link } : {}} to="/parties">
          <ChevronLeft aria-hidden="true" size={16} />
          {t('parties.title')}
        </Link>
      </div>
      <PartyError code={party.error} retry={party.retry} />
      {!(data || party.error) && <p role="status">{t('parties.loading')}</p>}
      {data && (
        <>
          <header className="party-heading">
            <PartyPortrait
              onRevision={index.acceptRevision}
              party={data}
              revision={index.revision}
            />
            <div className="party-grow">
              <h1>{data.name}</h1>
              <p className="party-muted">
                {t(`parties.kind_${data.kind}`)} ·{' '}
                {t('parties.accountCount', { count: data.accounts })} ·{' '}
                {t('parties.itemCount', { count: data.items })}
              </p>
            </div>
            <div className="party-row">
              <PartyHealth name={data.name} partyId={partyId} revision={index.revision} />
              {data.kind === 'person' && (
                <PartyCuration name={data.name} partyId={partyId} revision={index.revision} />
              )}
              <Button onClick={() => setAccountsOpen(true)} size="sm" variant="outline">
                {t('parties.accounts')}
                {data.uncertain > 0 && (
                  <span
                    className="party-count"
                    title={t('parties.uncertainSources', { count: data.uncertain })}
                  >
                    {data.uncertain}
                  </span>
                )}
              </Button>
              {view === 'library' && (
                <PartySocial
                  moreProfiles={profiles.data?.next ? profiles.more : undefined}
                  onRevision={index.acceptRevision}
                  partyId={partyId}
                  profiles={accounts}
                  profilesError={profiles.error}
                  profilesLoading={profiles.loading}
                  retryProfiles={profiles.retry}
                  revision={index.revision}
                />
              )}
              <PartyDownloads name={data.name} partyId={partyId} />
            </div>
          </header>
          <nav aria-label={t('parties.views')} className="party-tabs">
            {views.map((value) => (
              <button
                aria-current={view === value ? 'page' : undefined}
                key={value}
                onClick={() => {
                  if (value !== view) {
                    changeFilters({ view: value })
                  }
                }}
                type="button"
              >
                {t(`parties.${value}`)}{' '}
                <span className="party-count">
                  {value === 'library'
                    ? data.items
                    : value === 'mapped'
                      ? data.mapped
                      : data.confirmed}
                </span>
              </button>
            ))}
          </nav>
          <PartyError code={profiles.error} retry={profiles.retry} />
          {view === 'library' && (
            <label className="party-search party-library-search">
              <Search aria-hidden="true" size={16} />
              <Input
                aria-label={t('partySocial.librarySearch')}
                maxLength={256}
                onChange={(event) => changeFilters({ search: event.target.value })}
                placeholder={t('partySocial.librarySearch')}
                type="search"
                value={search}
              />
            </label>
          )}
          <div className="party-filters">
            <label>
              <span>{t('parties.accountFilter')}</span>
              <select
                onChange={(event) => changeFilters({ accountId: event.target.value })}
                value={accountId}
              >
                <option value="">{t('parties.allAccounts')}</option>
                {accountId && !accounts.some((profile) => profile.accountId === accountId) && (
                  <option value={accountId}>{t('parties.accountUnavailable')}</option>
                )}
                {accounts.map((profile) => (
                  <option key={profile.accountId} value={profile.accountId ?? ''}>
                    {profile.site} · {profile.account}
                  </option>
                ))}
              </select>
            </label>
            {profiles.data?.next && (
              <Button
                disabled={profiles.loading}
                onClick={profiles.more}
                size="sm"
                variant="outline"
              >
                {t('parties.moreAccounts')}
              </Button>
            )}
            {view !== 'mapped' && (
              <label>
                <span>{t('parties.mediaFilter')}</span>
                <select
                  onChange={(event) =>
                    changeFilters({
                      kind: mediaKinds.find((value) => value === event.target.value)
                    })
                  }
                  value={mediaKind ?? ''}
                >
                  <option value="">{t('parties.allMedia')}</option>
                  {mediaKinds
                    .filter((value) => view === 'library' || value !== 'audio')
                    .map((value) => (
                      <option key={value} value={value}>
                        {t(`parties.kind_${value}`)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {view === 'library' && (
              <>
                <label className="party-check">
                  <input
                    checked={confirmed}
                    onChange={(event) => changeFilters({ confirmed: event.target.checked })}
                    type="checkbox"
                  />
                  {t('parties.confirmed')}
                </label>
                <label className="party-check">
                  <input
                    checked={hideAbsent}
                    onChange={(event) => changeFilters({ hideAbsent: event.target.checked })}
                    type="checkbox"
                  />
                  {t('parties.hideAbsent')}
                </label>
                <label className="party-check">
                  <input
                    checked={references}
                    onChange={(event) => changeFilters({ references: event.target.checked })}
                    type="checkbox"
                  />
                  {t('parties.references')}
                </label>
              </>
            )}
            {view === 'appearances' && (
              <fieldset aria-label={t('parties.verdictFilter')} className="party-segments">
                <button
                  aria-pressed={verdict === undefined}
                  onClick={() => changeFilters({ verdict: undefined })}
                  type="button"
                >
                  {t('parties.allVerdicts')}
                </button>
                {verdicts.map((value) => (
                  <button
                    aria-pressed={verdict === value}
                    key={value}
                    onClick={() => changeFilters({ verdict: value })}
                    type="button"
                  >
                    {t(`parties.verdict_${value}`)}{' '}
                    {counts.data?.[value] !== undefined && (
                      <span className="party-count">{counts.data[value]}</span>
                    )}
                  </button>
                ))}
              </fieldset>
            )}
          </div>
          {view === 'mapped' ? (
            <PartyMapped
              accountId={accountId}
              key={JSON.stringify([partyId, accountId])}
              partyId={partyId}
              profiles={accounts}
              revision={index.revision}
            />
          ) : (
            <section aria-label={t(`parties.${view}`)} className="party-view-content">
              <PartyError
                code={counts.error && view === 'appearances' ? counts.error : undefined}
                retry={counts.retry}
              />
              {view === 'appearances' && counts.data?.partial && (
                <p className="party-muted">{t('parties.partial')}</p>
              )}
              <PartyError code={media.error} retry={media.retry} />
              {notice && (
                <p className="party-notice" role="status">
                  {notice}
                </p>
              )}
              {shown && (
                <div className="party-selected">
                  <div className="party-row party-between party-selected-heading">
                    <span className="party-muted">
                      {t(view === 'appearances' ? 'parties.appearances' : 'parties.selectedFile')}
                    </span>
                    <Button onClick={closeViewer} ref={stageHeading} size="sm" variant="ghost">
                      <X aria-hidden="true" />
                      {t('parties.closeViewer')}
                    </Button>
                  </div>
                  <PartyViewer
                    item={shown}
                    key={shown.id}
                    next={
                      after
                        ? () => setSelected(after)
                        : media.data?.next && !media.loading
                          ? () => {
                              advance.current = shown.id
                              media.more()
                            }
                          : undefined
                    }
                    onExclude={() => {
                      closeViewer()
                      setNotice(t('parties.excludedNotice'))
                    }}
                    onForget={index.status && !index.status.cleanup ? setForget : undefined}
                    onItem={(item) =>
                      setSelected((previous) =>
                        !previous || previous.id === shown.id ? item : previous
                      )
                    }
                    onReview={() => {
                      setSelected(shown)
                      setFilters((previous) => ({ ...previous, view: 'appearances' }))
                    }}
                    onRevision={index.acceptRevision}
                    onTarget={setTarget}
                    onTranscript={openTranscript}
                    party={data}
                    previous={before ? () => setSelected(before) : undefined}
                    review={view === 'appearances'}
                    revision={index.revision}
                    target={target ?? data}
                  />
                </div>
              )}
              <div className="party-row party-between party-gallery-heading">
                <h2 ref={galleryTitle} tabIndex={-1}>
                  {t(view === 'appearances' ? 'parties.reviewQueue' : 'parties.localMedia')}
                </h2>
                {media.data && (
                  <span className="party-muted">
                    {t('parties.itemCount', { count: media.data.total })}
                  </span>
                )}
              </div>
              {view === 'library' && (
                <>
                  <div className="party-row">
                    {accountId && (
                      <Button
                        disabled={moving}
                        onClick={() => void moveFiles(true)}
                        size="sm"
                        variant="outline"
                      >
                        {t('parties.moveAccount')}
                      </Button>
                    )}
                    <Button
                      disabled={moving || !toMove.length}
                      onClick={() => void moveFiles(false)}
                      size="sm"
                      variant="outline"
                    >
                      {moving
                        ? t('parties.moving')
                        : t('parties.moveSelected', { count: toMove.length })}
                    </Button>
                    {(accountId || toMove.length > 0) && (
                      <span className="party-muted">{t('parties.moveHint')}</span>
                    )}
                  </div>
                  <PartyError code={moveError} />
                </>
              )}
              {media.data?.rows.length === 0 && (
                <EmptyPartyView
                  action={
                    (view === 'library' && search.trim()) ||
                    mediaKind ||
                    accountId ||
                    confirmed ||
                    hideAbsent ||
                    references ||
                    verdict ? (
                      <Button
                        onClick={() =>
                          changeFilters({
                            ...defaultFilters,
                            view,
                            kind: undefined,
                            verdict: undefined
                          })
                        }
                        size="sm"
                        variant="outline"
                      >
                        {t('parties.clearFilters')}
                      </Button>
                    ) : (
                      view === 'library' &&
                      data.accounts === 0 && (
                        <Button onClick={() => setAccountsOpen(true)} size="sm" variant="outline">
                          {t('parties.linkAccounts')}
                        </Button>
                      )
                    )
                  }
                >
                  {t(
                    view === 'appearances'
                      ? 'parties.noAppearances'
                      : search.trim()
                        ? 'partySocial.noMediaMatches'
                        : 'parties.noMedia'
                  )}
                </EmptyPartyView>
              )}
              <ul className={shown ? 'party-gallery party-gallery-compact' : 'party-gallery'}>
                {tiles?.map((item) => (
                  <li key={item.id}>
                    {view === 'library' && (
                      <input
                        aria-label={t('parties.selectMove', {
                          name: item.path.split(/[\\/]/).pop()
                        })}
                        checked={toMove.some((row) => row.id === item.id)}
                        disabled={
                          moving ||
                          (toMove.length >= 500 && !toMove.some((row) => row.id === item.id))
                        }
                        onChange={(event) => {
                          const checked = event.target.checked
                          setToMove((rows) =>
                            checked
                              ? [...rows, { id: item.id, version: item.version }]
                              : rows.filter((row) => row.id !== item.id)
                          )
                        }}
                        type="checkbox"
                      />
                    )}
                    <button
                      aria-pressed={shown?.id === item.id}
                      className="party-tile"
                      onClick={(event) => openTile(item, event.currentTarget)}
                      type="button"
                    >
                      <TilePreview item={item} />
                      <TileLabel item={item} />
                    </button>
                  </li>
                ))}
              </ul>
              <PartyPageFooter loading={media.loading} more={media.more} page={media.data} />
            </section>
          )}
          <div className="party-row party-end">
            {data.unavailable > 0 && (
              <Button onClick={() => setUnavailableOpen(true)} size="sm" variant="ghost">
                {t('parties.unavailableFiles')}{' '}
                <span className="party-count">{data.unavailable}</span>
              </Button>
            )}
            <Button onClick={() => setExclusionsOpen(true)} size="sm" variant="ghost">
              {t('parties.exclusions')} <span className="party-count">{data.excluded}</span>
            </Button>
          </div>
          <PartyAccounts
            initialUrl={link}
            onChanged={refreshParty}
            onOpenChange={handleAccountsOpen}
            open={accountsOpen}
            partyId={partyId}
            revision={index.revision}
          />
        </>
      )}
      <IndexControls index={index} onMaintenance={onMaintenance} partyId={partyId} />
      {unavailableOpen && (
        <PartyUnavailable
          close={() => setUnavailableOpen(false)}
          onForget={
            index.status && !index.status.cleanup
              ? (tile) => {
                  setUnavailableOpen(false)
                  setForget(tile)
                }
              : undefined
          }
          partyId={partyId}
          revision={index.revision}
        />
      )}
      {exclusionsOpen && (
        <PartyExclusions
          close={() => setExclusionsOpen(false)}
          onRevision={index.acceptRevision}
          partyId={partyId}
          revision={index.revision}
        />
      )}
      {forget && (
        <ForgetPartyItem
          close={() => setForget(undefined)}
          item={forget}
          onForgot={(revision) => {
            setForget(undefined)
            closeViewer()
            index.acceptRevision(revision)
            setNotice(t('parties.forgot'))
          }}
          partyId={partyId}
          revision={index.revision}
        />
      )}
    </>
  )
}

export function Parties() {
  const { partyId } = useParams({ strict: false })
  const { link } = useSearch({ strict: false })
  const index = usePartyStatus()
  const [maintenance, setMaintenance] = useState(false)
  const openMaintenance = () => setMaintenance(true)
  const handleStatus = (status: Status) => index.acceptStatus(status)
  return (
    <main className="party-page">
      {partyId && <DownloadDialog profilesOnly />}
      {partyId ? (
        <PartyDetail
          index={index}
          key={partyId}
          link={link}
          onMaintenance={openMaintenance}
          partyId={partyId}
        />
      ) : (
        <Directory index={index} link={link} onMaintenance={openMaintenance} />
      )}
      {maintenance && (
        <PartyMaintenance
          close={() => setMaintenance(false)}
          onRevision={index.acceptRevision}
          onStatus={handleStatus}
          revision={index.revision}
          status={index.status}
          statusError={index.error}
        />
      )}
    </main>
  )
}
