import { Link, useLocation, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderInput,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  UsersRound,
  X
} from 'lucide-react'
import {
  type FocusEvent,
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import type {
  FailureCode,
  LibraryQuery,
  Party,
  PartyKind,
  Status,
  Summary,
  Tile
} from '../../../shared/Parties.model'
import { PartyFailure } from '../../../shared/Parties.model'
import { DownloadDialog } from '../components/download/DownloadDialog'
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
import { PartyMapProgress } from './parties/PartyMapAccounts'
import { PartyMapped } from './parties/PartyMapped'
import { PartyPortrait } from './parties/PartyPortrait'
import {
  failureCode,
  fileName,
  usePartyPages,
  usePartyQuery,
  usePartyStatus
} from './parties/PartyQueries'
import { PartySocial } from './parties/PartySocial'
import {
  EmptyPartyView,
  PartyCover,
  PartyError,
  PartyPageFooter,
  partySite,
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

// When the pane widens, the disclosure disappears and its controls take its place.
function focusRevealedControl(event: FocusEvent<HTMLButtonElement>) {
  const toggle = event.currentTarget
  if (event.relatedTarget || !toggle.isConnected || toggle.getClientRects().length) {
    return
  }
  const id = toggle.getAttribute('aria-controls')
  if (id) {
    document
      .getElementById(id)
      ?.querySelector<HTMLElement>('button:enabled, select:enabled')
      ?.focus()
  }
}

function PartyTools({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  // A resize must keep a focused tool (or a dialog's return target) visible.
  const [expanded, setExpanded] = useState(false)
  const toolsId = useId()
  return (
    <>
      <Button
        aria-controls={toolsId}
        aria-expanded={expanded}
        className="party-tools-toggle"
        onBlur={focusRevealedControl}
        onClick={() => setExpanded(!expanded)}
        size="sm"
        variant="outline"
      >
        {t('parties.tools')}
        <ChevronDown aria-hidden="true" />
      </Button>
      <div className="party-row party-tools" id={toolsId} onFocusCapture={() => setExpanded(true)}>
        {children}
      </div>
    </>
  )
}

function CreateParty({
  close,
  created,
  link
}: {
  close: () => void
  created: (party: Party) => void
  link?: string
}) {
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
      description={link ? t('parties.chooseForLink', { url: link }) : t('parties.createHelp')}
      title={t('parties.create')}
    >
      <form className="party-form" onSubmit={(event) => void create(event)}>
        <label>
          {t('parties.name')}
          <Input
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
        <div className="party-actions">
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
  reportedError,
  onMaintenance
}: {
  partyId?: string
  index: IndexState
  reportedError?: FailureCode
  onMaintenance: () => void
}) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const status = index.status
  const problem = error ?? index.error ?? (status?.cleanup ? 'cleanup' : undefined)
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
      {problem !== reportedError && <PartyError code={problem} />}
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
  const searchField = useRef<HTMLInputElement>(null)
  const [creating, setCreating] = useState(false)
  const rows = usePartyPages(search, index.revision, async (cursor) =>
    (await partyClient())['Parties.Find']({ search, ...(cursor ? { cursor } : {}), limit: 48 })
  )
  const create = () => setCreating(true)
  return (
    <>
      <header className="party-row party-between party-directory-heading">
        <h1>
          {t('parties.title')}
          {rows.data && <span className="party-count"> {rows.data.total}</span>}
        </h1>
        <Button onClick={create}>
          <Plus aria-hidden="true" />
          {t('parties.create')}
        </Button>
      </header>
      <PartyMapProgress returnTo={searchField} scope="directory" />
      {link && <p className="party-notice">{t('parties.chooseForLink', { url: link })}</p>}
      <div className="party-row party-between party-directory-toolbar">
        <label className="party-search">
          <Search aria-hidden="true" size={16} />
          <Input
            aria-label={t('parties.search')}
            maxLength={256}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('parties.search')}
            ref={searchField}
            type="search"
            value={search}
          />
        </label>
        <PartyTools>
          <PartyDownloads />
          <PartyHealth revision={index.revision} />
        </PartyTools>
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
      {!!rows.data?.rows.length && (
        <div aria-hidden="true" className="party-columns">
          <span>{t('parties.name')}</span>
          <span>{t('parties.partyKind')}</span>
          <span>{t('parties.accounts')}</span>
          <span>{t('parties.files')}</span>
        </div>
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
              <strong>
                <bdi>{party.name}</bdi>
              </strong>
              <span className="party-entry-meta">
                <span>{t(`parties.kind_${party.kind}`)}</span>
                <span className="party-entry-count">
                  <span aria-hidden="true">{party.accounts}</span>
                  <span>{t('parties.accountCount', { count: party.accounts })}</span>
                </span>
                <span className="party-entry-count">
                  <span aria-hidden="true">{party.items}</span>
                  <span>{t('parties.itemCount', { count: party.items })}</span>
                </span>
              </span>
              <ChevronRight aria-hidden="true" size={16} />
            </Link>
          </li>
        ))}
      </ul>
      <PartyPageFooter
        loading={rows.loading}
        more={rows.more}
        page={rows.data}
        partial={rows.data?.partial || index.status?.partial}
      />
      <IndexControls index={index} onMaintenance={onMaintenance} reportedError={rows.error} />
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
          link={link}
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
  target?: Summary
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
  const [target, setTarget] = useState<Summary | undefined>(returning?.target)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersId = useId()
  const moveScopeId = useId()
  const accountSelect = useRef<HTMLSelectElement>(null)
  const librarySearch = useRef<HTMLInputElement>(null)
  const [accountsOpen, setAccountsOpen] = useState(!!link)
  const [exclusionsOpen, setExclusionsOpen] = useState(false)
  const [unavailableOpen, setUnavailableOpen] = useState(false)
  const [forget, setForget] = useState<Tile>()
  const [notice, setNotice] = useState('')
  const removalFeedback = useRef<HTMLParagraphElement>(null)
  const closingViewer = useRef(false)
  const stageHeading = useRef<HTMLButtonElement>(null)
  const tileTrigger = useRef<HTMLElement | null>(null)
  const lastCheck = useRef<HTMLInputElement | null>(null)
  const moveBar = useRef<HTMLDivElement>(null)
  const galleryTitle = useRef<HTMLHeadingElement>(null)
  const advance = useRef<{ from: string; rows: readonly Tile[] } | undefined>(undefined)
  const step = useRef<'previous' | 'next' | undefined>(undefined)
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
  const selectedAccount = accounts.find((profile) => profile.accountId === accountId)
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

  // Changing files remounts the player. Keep keyboard navigation on the same
  // action until the end of the list, then return to the viewer header.
  useLayoutEffect(() => {
    if (!(shown?.id && step.current && stageHeading.current)) {
      return
    }
    const action = stageHeading.current
      .closest('.party-selected')
      ?.querySelector<HTMLButtonElement>(`[data-step="${step.current}"]`)
    step.current = undefined
    const control = action && !action.disabled ? action : stageHeading.current
    control.focus()
  }, [shown?.id])

  useEffect(() => {
    const pending = advance.current
    // A render can still expose the original page before loading starts.
    if (!pending || media.loading || pending.rows === tiles) {
      return
    }
    advance.current = undefined
    if (shown?.id !== pending.from) {
      return
    }
    const nextIndex = tiles?.findIndex((item) => item.id === pending.from) ?? -1
    const nextItem = nextIndex >= 0 ? tiles?.[nextIndex + 1] : undefined
    if (nextItem) {
      step.current = 'next'
      setSelected(nextItem)
    }
  }, [media.loading, tiles, shown?.id])

  // Pin the original reviewed tile across a refreshed verdict filter.
  useEffect(() => {
    if (fallback && !selected) {
      setSelected(fallback)
    }
  }, [fallback, selected])

  const [toMove, setToMove] = useState<Pick<Tile, 'id' | 'version'>[]>([])
  const [moving, setMoving] = useState(false)
  const [moveResult, setMoveResult] = useState<
    { error: FailureCode } | { moved: number; incomplete?: number }
  >()
  const moveFeedback = useRef<HTMLParagraphElement>(null)
  const cancelledMove = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    // The folder picker can close before React has enabled its button again.
    if (moving) {
      return
    }
    const trigger = cancelledMove.current
    if (trigger) {
      cancelledMove.current = null
      if (trigger.isConnected && !trigger.disabled) {
        trigger.focus()
      } else {
        galleryTitle.current?.focus()
      }
    } else if (moveResult && moveFeedback.current) {
      moveFeedback.current.focus({ preventScroll: true })
      moveFeedback.current.scrollIntoView({ block: 'nearest' })
    }
  }, [moving, moveResult])
  // The first check can bring the sticky actions over an already focused box.
  // Leave the scroll position alone whenever the box is still in view.
  useLayoutEffect(() => {
    const box = lastCheck.current
    const bar = moveBar.current
    if (
      toMove.length &&
      box?.isConnected &&
      bar &&
      box.getBoundingClientRect().bottom > bar.getBoundingClientRect().top
    ) {
      box.scrollIntoView({ block: 'nearest' })
    }
  }, [toMove.length])

  const changeFilters = (delta: Partial<ViewFilters>) => {
    setToMove([])
    setMoveResult(undefined)
    restore.current = undefined
    setSelected(undefined)
    setSkipAutoSelect(false)
    setNotice('')
    advance.current = undefined
    setFilters((previous) => ({ ...previous, ...delta }))
  }
  const closeViewer = () => {
    advance.current = undefined
    closingViewer.current = true
    setSelected(undefined)
    setSkipAutoSelect(true)
  }
  useLayoutEffect(() => {
    if (!closingViewer.current || shown) {
      return
    }
    closingViewer.current = false
    if (notice && removalFeedback.current) {
      // The original tile may disappear as soon as the library refreshes.
      removalFeedback.current.focus({ preventScroll: true })
      removalFeedback.current.scrollIntoView({ block: 'nearest' })
    } else if (tileTrigger.current?.isConnected) {
      tileTrigger.current.focus()
    } else {
      galleryTitle.current?.focus()
    }
  }, [shown, notice])
  const stepTo = (item: Tile, direction: 'previous' | 'next') => {
    advance.current = undefined
    step.current = direction
    setSelected(item)
  }
  const openTile = (item: Tile, trigger: HTMLElement) => {
    advance.current = undefined
    setMoveResult(undefined)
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
  const moveFiles = async (account: boolean, trigger: HTMLButtonElement) => {
    if (moving) {
      return
    }
    setMoving(true)
    setMoveResult(undefined)
    setNotice('')
    try {
      const result = await (await partyClient())['Parties.MoveMedia']({
        partyId,
        scope: account ? { accountId } : { items: toMove }
      })
      if (result.cancelled) {
        cancelledMove.current = trigger
      } else {
        setSelected(undefined)
        setToMove([])
        setMoveResult(result)
      }
    } catch (error) {
      setMoveResult({ error: failureCode(error) })
    } finally {
      refreshParty()
      setMoving(false)
    }
  }
  const data = party.data
  const reviewHint = data?.uncertain
    ? t('parties.uncertainSources', { count: data.uncertain })
    : undefined
  const filterCount = [
    accountId,
    mediaKind,
    ...(view === 'library' ? [confirmed, hideAbsent, references] : [verdict])
  ].filter(Boolean).length
  const hasFilters = filterCount > 0 || (view === 'library' && !!search.trim())
  const clearFilters = () => {
    changeFilters(
      view === 'library'
        ? { ...defaultFilters, kind: undefined }
        : { accountId: '', kind: undefined, verdict: undefined }
    )
    const control = view === 'library' ? librarySearch.current : accountSelect.current
    control?.focus()
  }
  const accountFilter = (
    <>
      <label>
        <span className="sr-only">{t('parties.accountFilter')}</span>
        <select
          onChange={(event) => {
            changeFilters({ accountId: event.target.value })
            if (view === 'mapped') {
              // The post scope remounts to discard any prior recovery result.
              requestAnimationFrame(() => accountSelect.current?.focus({ preventScroll: true }))
            }
          }}
          ref={accountSelect}
          value={accountId}
        >
          <option value="">{t('parties.allAccounts')}</option>
          {accountId && !selectedAccount && (
            <option value={accountId}>{t('parties.accountUnavailable')}</option>
          )}
          {accounts.map((profile) => (
            <option key={profile.accountId} value={profile.accountId ?? ''}>
              {partySite(profile.site)} · {profile.account}
            </option>
          ))}
        </select>
      </label>
      {profiles.data?.next && (
        <Button disabled={profiles.loading} onClick={profiles.more} size="sm" variant="outline">
          {t('parties.moreAccounts')}
        </Button>
      )}
    </>
  )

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
              <h1>
                <bdi>{data.name}</bdi>
              </h1>
              <p className="party-muted">
                {t(`parties.kind_${data.kind}`)} ·{' '}
                {t('parties.accountCount', { count: data.accounts })} ·{' '}
                {t('parties.itemCount', { count: data.items })}
              </p>
            </div>
            <Button
              aria-description={reviewHint}
              className="party-accounts-trigger"
              onClick={() => setAccountsOpen(true)}
              size="sm"
              title={reviewHint}
              variant="outline"
            >
              <UsersRound aria-hidden="true" />
              {t('parties.accounts')}{' '}
              {data.uncertain > 0 && (
                <span className="party-count">
                  {t('parties.toReview', { count: data.uncertain })}
                </span>
              )}
            </Button>
            <PartyTools>
              {view === 'library' && (
                <PartySocial
                  moreProfiles={profiles.data?.next ? profiles.more : undefined}
                  name={data.name}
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
              <PartyHealth name={data.name} partyId={partyId} revision={index.revision} />
              {data.kind === 'person' && (
                <PartyCuration name={data.name} partyId={partyId} revision={index.revision} />
              )}
            </PartyTools>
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
                {t(`parties.${value}`)}
              </button>
            ))}
          </nav>
          <PartyError code={profiles.error} retry={profiles.retry} />
          {view !== 'mapped' && (
            <div className="party-row party-toolbar">
              {view === 'library' && (
                <>
                  <label className="party-search party-library-search">
                    <Search aria-hidden="true" size={16} />
                    <Input
                      aria-label={t('partySocial.librarySearchHelp')}
                      maxLength={256}
                      onChange={(event) => changeFilters({ search: event.target.value })}
                      placeholder={t('partySocial.librarySearch')}
                      ref={librarySearch}
                      title={t('partySocial.librarySearchHelp')}
                      type="search"
                      value={search}
                    />
                  </label>
                  <Button
                    aria-controls={filtersId}
                    aria-expanded={filtersOpen}
                    className="party-filter-toggle"
                    onBlur={focusRevealedControl}
                    onClick={() => setFiltersOpen(!filtersOpen)}
                    size="sm"
                    variant="outline"
                  >
                    <SlidersHorizontal aria-hidden="true" />
                    {t('parties.filters')}
                    {filterCount > 0 && <span>{filterCount}</span>}
                  </Button>
                </>
              )}
              <div
                className="party-row party-filters"
                id={filtersId}
                onFocusCapture={() => {
                  if (view === 'library') {
                    setFiltersOpen(true)
                  }
                }}
              >
                {accountFilter}
                <label>
                  <span className="sr-only">{t('parties.mediaFilter')}</span>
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
                {view === 'library' ? (
                  <div className="party-row party-library-checks">
                    {(['confirmed', 'hideAbsent', 'references'] as const).map((key) => (
                      <label className="party-check" key={key}>
                        <input
                          checked={filters[key]}
                          onChange={(event) => changeFilters({ [key]: event.target.checked })}
                          type="checkbox"
                        />
                        {t(`parties.${key}`)}
                      </label>
                    ))}
                  </div>
                ) : (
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
              {hasFilters && (
                <Button className="party-reset" onClick={clearFilters} size="sm" variant="ghost">
                  <X aria-hidden="true" />
                  {t('parties.clearFilters')}
                </Button>
              )}
            </div>
          )}
          {view === 'mapped' ? (
            <PartyMapped
              accountFilter={accountFilter}
              accountId={accountId}
              key={JSON.stringify([partyId, accountId])}
              libraryPartial={index.status?.partial}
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
              <PartyError code={media.error} retry={media.retry} />
              {notice && (
                <p className="party-notice" ref={removalFeedback} role="status" tabIndex={-1}>
                  {notice}
                </p>
              )}
              {shown && (
                <div className="party-selected">
                  <div className="party-row party-between party-selected-heading">
                    <span className="party-muted">
                      {t(`parties.kind_${shown.kind}`)}
                      {position >= 0 && media.data && (
                        <span>
                          {' · '}
                          {t('parties.memberPosition', {
                            current: position + 1,
                            total: media.data.total
                          })}
                        </span>
                      )}
                    </span>
                    <Button onClick={closeViewer} ref={stageHeading} size="sm" variant="ghost">
                      <X aria-hidden="true" />
                      {t('parties.closeViewer')}
                    </Button>
                  </div>
                  {view === 'appearances' &&
                    verdict &&
                    position < 0 &&
                    media.data &&
                    !media.loading && (
                      <p className="party-notice" role="status">
                        {t('parties.reviewedOutsideFilter')}
                      </p>
                    )}
                  <PartyViewer
                    item={shown}
                    key={shown.id}
                    next={
                      after
                        ? () => stepTo(after, 'next')
                        : media.data?.next && tiles && !media.loading
                          ? () => {
                              advance.current = { from: shown.id, rows: tiles }
                              media.more()
                            }
                          : undefined
                    }
                    onExclude={() => {
                      closeViewer()
                      setNotice(t('parties.excludedNotice', { name: data.name }))
                    }}
                    onForget={index.status && !index.status.cleanup ? setForget : undefined}
                    onItem={(item) =>
                      setSelected((previous) =>
                        !previous || previous.id === shown.id ? item : previous
                      )
                    }
                    onReview={() => {
                      changeFilters({ view: 'appearances', verdict: undefined })
                      setSelected(shown)
                    }}
                    onRevision={index.acceptRevision}
                    onTarget={setTarget}
                    onTranscript={openTranscript}
                    party={data}
                    previous={before ? () => stepTo(before, 'previous') : undefined}
                    review={view === 'appearances'}
                    revision={index.revision}
                    target={target && target.id !== data.id ? target : data}
                  />
                </div>
              )}
              <div className="party-row party-between party-gallery-heading">
                <h2
                  className={shown || hasFilters || accountId ? undefined : 'party-gallery-anchor'}
                  ref={galleryTitle}
                  tabIndex={-1}
                >
                  {t(view === 'appearances' ? 'parties.reviewQueue' : 'parties.localMedia')}
                  {media.data && <span className="party-count"> {media.data.total}</span>}
                </h2>
                {view === 'library' && accountId && (
                  <div className="party-account-move">
                    <Button
                      aria-describedby={moveScopeId}
                      disabled={moving || !selectedAccount}
                      onClick={(event) => void moveFiles(true, event.currentTarget)}
                      size="sm"
                      variant="outline"
                    >
                      <FolderInput aria-hidden="true" />
                      {t('parties.moveAccount')}
                    </Button>
                    <span className="party-muted" id={moveScopeId}>
                      <strong>
                        {selectedAccount ? (
                          <bdi>
                            {partySite(selectedAccount.site)} · {selectedAccount.account}
                          </bdi>
                        ) : (
                          t('parties.accountUnavailable')
                        )}
                      </strong>
                      {t('parties.moveAccountHint')}
                    </span>
                  </div>
                )}
              </div>
              {moveResult && (
                <p
                  className="party-notice party-move-feedback"
                  ref={moveFeedback}
                  role={'error' in moveResult || moveResult.incomplete ? 'alert' : 'status'}
                  tabIndex={-1}
                >
                  {'error' in moveResult
                    ? t(`parties.error_${moveResult.error}`)
                    : [
                        t('parties.moveDone', { count: moveResult.moved }),
                        moveResult.incomplete
                          ? t('parties.moveIncomplete', { count: moveResult.incomplete })
                          : ''
                      ]
                        .join(' ')
                        .trim()}
                </p>
              )}
              {media.data?.rows.length === 0 && !shown && (
                <EmptyPartyView
                  action={
                    !hasFilters &&
                    view === 'library' &&
                    data.accounts === 0 && (
                      <Button onClick={() => setAccountsOpen(true)} size="sm" variant="outline">
                        {t('parties.linkAccounts')}
                      </Button>
                    )
                  }
                >
                  {t(
                    hasFilters
                      ? 'partySocial.noMediaMatches'
                      : view === 'appearances'
                        ? 'parties.noAppearances'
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
                          name: fileName(item.path) || t(`parties.kind_${item.kind}`)
                        })}
                        checked={toMove.some((row) => row.id === item.id)}
                        className="party-file-select"
                        disabled={
                          moving ||
                          (toMove.length >= 500 && !toMove.some((row) => row.id === item.id))
                        }
                        onChange={(event) => {
                          const checked = event.target.checked
                          setMoveResult(undefined)
                          lastCheck.current = event.currentTarget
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
              <PartyPageFooter
                loading={media.loading}
                more={media.more}
                page={media.data}
                partial={
                  media.data?.partial ||
                  index.status?.partial ||
                  (view === 'appearances' && counts.data?.partial)
                }
              />
              {view === 'library' && toMove.length > 0 && (
                <div className="party-row party-move-bar" ref={moveBar}>
                  <span className="party-muted party-grow" role="status">
                    {t(toMove.length === 500 ? 'parties.moveLimit' : 'parties.moveHint')}
                  </span>
                  <Button
                    disabled={moving}
                    onClick={() => {
                      setToMove([])
                      setMoveResult(undefined)
                      const trigger = lastCheck.current
                      if (trigger?.isConnected) {
                        trigger.focus()
                      } else {
                        galleryTitle.current?.focus()
                      }
                    }}
                    size="sm"
                    variant="outline"
                  >
                    {t('parties.clearSelection')}
                  </Button>
                  <Button
                    disabled={moving}
                    onClick={(event) => void moveFiles(false, event.currentTarget)}
                    size="sm"
                  >
                    <FolderInput aria-hidden="true" />
                    {moving
                      ? t('parties.moving')
                      : t('parties.moveSelected', { count: toMove.length })}
                  </Button>
                </div>
              )}
            </section>
          )}
          <div className="party-row party-end party-secondary-files">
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
            name={data.name}
            onChanged={refreshParty}
            onOpenChange={handleAccountsOpen}
            open={accountsOpen}
            partyId={partyId}
            revision={index.revision}
          />
        </>
      )}
      <IndexControls
        index={index}
        onMaintenance={onMaintenance}
        partyId={partyId}
        reportedError={party.error ?? media.error ?? profiles.error}
      />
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
    <div className="party-page">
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
    </div>
  )
}
