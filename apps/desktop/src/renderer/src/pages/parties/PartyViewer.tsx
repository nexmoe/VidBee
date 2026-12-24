import { useAtomValue } from 'jotai'
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react'
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  Detail,
  FailureCode,
  PartyLabel,
  Request,
  Summary,
  Tile
} from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { type ZoomPanHandle, ZoomPanImage } from '../../components/media/ZoomPanImage'
import { TranscriptVideoJsPlayer } from '../../components/transcript/TranscriptVideoJsPlayer'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { toLocalFileSrc } from '../../lib/local-file-src'
import { findDownloadRecord } from '../../lib/transcript-playback-source'
import { partyClient } from '../../runtime/PartyClient.entry'
import { downloadRecordsAtom } from '../../store/downloads'
import { transcriptMapAtom } from '../../store/transcripts'
import { failureCode, fileName, usePartyPages, usePartyQuery } from './PartyQueries'
import { PartyItemSocial } from './PartySocial'
import {
  EmptyPartyView,
  OriginLabel,
  PartyCover,
  PartyError,
  PartyPageFooter,
  SourceReason
} from './PartyUI'

type Section = Detail['section']
type Verdict = Tile['verdict']
type SaveNotice =
  | { kind: 'answer'; revision: number; itemId: string; targetId: string; verdict: Verdict }
  | { kind: 'reference'; revision: number; itemId: string }
const sections: readonly Section[] = ['sources', 'copies', 'parties']
const noop = () => {}

export function DetailRow({ row }: { row: Detail }) {
  const { t } = useTranslation()
  return (
    <li>
      {row.source && (
        <>
          <strong>
            <OriginLabel origin={row.source} />
          </strong>
          <small>{row.source.post}</small>
          <small>
            <SourceReason reason={row.source.reason} />
          </small>
        </>
      )}
      {row.path !== undefined && (
        <>
          <strong className="party-break">{row.path}</strong>
          {row.available !== undefined && (
            <small>{t(row.available ? 'parties.available' : 'parties.unavailableCopy')}</small>
          )}
        </>
      )}
      {row.party && (
        <>
          <strong>
            {row.party.name} <small>· {t(`parties.kind_${row.party.kind}`)}</small>
          </strong>
          {row.verdict && <small>{t(`parties.verdict_${row.verdict}`)}</small>}
          {row.reference && <small>{t(row.cover ? 'parties.cover' : 'parties.reference')}</small>}
          {row.excluded && <small>{t('parties.excluded')}</small>}
        </>
      )}
    </li>
  )
}

function ItemDetails({
  partyId,
  itemId,
  revision
}: {
  partyId: string
  itemId: string
  revision: number
}) {
  const { t } = useTranslation()
  const [section, setSection] = useState<Section>('sources')
  const rows = usePartyPages(itemId + section, revision, async (cursor) =>
    (await partyClient())['Parties.Details']({
      partyId,
      itemId,
      section,
      ...(cursor ? { cursor } : {}),
      limit: 24
    })
  )
  return (
    <section className="party-section">
      <h3>{t('parties.fileDetails')}</h3>
      <fieldset aria-label={t('parties.fileDetails')} className="party-segments">
        {sections.map((name) => (
          <button
            aria-pressed={section === name}
            key={name}
            onClick={() => setSection(name)}
            type="button"
          >
            {t(`parties.section_${name}`)}
          </button>
        ))}
      </fieldset>
      <PartyError code={rows.error} retry={rows.retry} />
      {rows.data?.rows.length === 0 && <p className="party-muted">{t(`parties.no_${section}`)}</p>}
      <ul className="party-detail-list">
        {rows.data?.rows.map((row) => (
          <DetailRow key={row.id} row={row} />
        ))}
      </ul>
      <PartyPageFooter loading={rows.loading} more={rows.more} page={rows.data} />
    </section>
  )
}

function ReviewTarget({
  busy,
  question,
  questionId,
  target,
  onTarget,
  revision
}: {
  busy: boolean
  question: string
  questionId: string
  target: Summary
  onTarget: (row: Summary) => void
  revision: number
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const pickerId = useId()
  const closePicker = () => {
    setOpen(false)
    const trigger = button.current
    const control = trigger?.disabled ? document.getElementById(questionId) : trigger
    control?.focus()
  }
  useEffect(() => {
    if (open) {
      searchField.current?.focus()
    }
  }, [open])
  const [search, setSearch] = useState('')
  const matches = usePartyPages(
    search,
    revision,
    async (cursor) =>
      (await partyClient())['Parties.Find']({ search, ...(cursor ? { cursor } : {}), limit: 16 }),
    open
  )
  return (
    <>
      <div className="party-row party-subject">
        <PartyCover cover={target.cover} name={target.name} portrait={target.portrait} />
        <div className="party-grow">
          <p className="party-question" id={questionId} tabIndex={-1}>
            {question}
          </p>
          <Button
            aria-controls={open ? pickerId : undefined}
            aria-expanded={open}
            disabled={busy}
            onClick={() => setOpen(!open)}
            ref={button}
            size="sm"
            variant="ghost"
          >
            {t('parties.changeTarget')}
          </Button>
        </div>
      </div>
      {open && (
        <fieldset
          aria-label={t('parties.changeTarget')}
          className="party-target-picker"
          id={pickerId}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              closePicker()
            }
          }}
        >
          <Input
            aria-label={t('parties.search')}
            maxLength={256}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('parties.search')}
            ref={searchField}
            type="search"
            value={search}
          />
          <PartyError code={matches.error} retry={matches.retry} />
          {matches.data?.rows.length === 0 && <p>{t('parties.noMatches')}</p>}
          <div className="party-target-results">
            {matches.data?.rows.map((row) => (
              <Button
                disabled={busy}
                key={row.id}
                onClick={() => {
                  onTarget(row)
                  closePicker()
                }}
                size="sm"
                variant="ghost"
              >
                <bdi>{row.name}</bdi> · {t(`parties.kind_${row.kind}`)}
              </Button>
            ))}
          </div>
          <PartyPageFooter loading={matches.loading} more={matches.more} page={matches.data} />
        </fieldset>
      )}
    </>
  )
}

async function answerFor(partyId: string, itemId: string, targetId: string) {
  const api = await partyClient()
  let result = await api['Parties.Details']({ partyId, itemId, section: 'parties', limit: 48 })
  const revision = result.revision
  while (true) {
    if (result.revision !== revision) {
      throw PartyFailure.make({ code: 'staleCursor' })
    }
    const row = result.rows.find(({ party }) => party?.id === targetId)
    if (row) {
      return { expected: row.verdict ?? 'unjudged', expectedVersion: row.version ?? 0 }
    }
    if (result.next === null) {
      return { expected: 'unjudged' as const, expectedVersion: 0 }
    }
    result = await api['Parties.Details']({
      partyId,
      itemId,
      section: 'parties',
      cursor: result.next,
      limit: 48
    })
  }
}

function TranscriptLink({
  taskId,
  path,
  onOpen
}: {
  taskId: string
  path: string
  onOpen: (taskId: string) => void
}) {
  const { t } = useTranslation()
  const download = findDownloadRecord(useAtomValue(downloadRecordsAtom), taskId)
  const snapshot = useAtomValue(transcriptMapAtom)[taskId]
  if (
    download?.filePath !== path ||
    !(snapshot?.transcriptId || snapshot?.record) ||
    (snapshot.sourceFilePath && snapshot.sourceFilePath !== path)
  ) {
    return null
  }
  return (
    <Button onClick={() => onOpen(taskId)} size="sm" variant="outline">
      {t('transcript.title')}
    </Button>
  )
}

interface ViewerProps {
  party: PartyLabel
  item: Tile
  closeButton: RefObject<HTMLButtonElement | null>
  filter?: Verdict
  revision: number
  review: boolean
  target: Summary
  onTarget: (party: Summary) => void
  onReview: () => void
  onTranscript: (taskId: string) => void
  onRevision: (revision: number) => void
  onItem: (item: Tile) => void
  onExclude: (itemId: string) => void
  onForget?: (item: Tile) => void
  onUnlink: (itemId: string) => void
  previous?: () => void
  next?: () => void
}

export function PartyViewer({
  party,
  item,
  closeButton,
  filter,
  revision,
  review,
  target,
  onTarget,
  onReview,
  onTranscript,
  onRevision,
  onItem,
  onExclude,
  onForget,
  onUnlink,
  previous,
  next
}: ViewerProps) {
  const { t } = useTranslation()
  const zoom = useRef<ZoomPanHandle>(null)
  const focusedControl = useRef<HTMLElement | null>(null)
  const questionId = useId()
  const referencesId = useId()
  const visibilityId = useId()
  const unlinkHelpId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [decodeFailed, setDecodeFailed] = useState<string>()
  const [notice, setNotice] = useState<SaveNotice>()
  const partyId = party.id
  const itemId = item.id
  const showOwner = review && target.id !== partyId
  const ownerLabel = showOwner && (
    <>
      {' · '}
      <bdi>{party.name}</bdi>
    </>
  )
  const version = item.version
  const checked = usePartyQuery(JSON.stringify([partyId, itemId, version]), revision, async () =>
    (await partyClient())['Parties.OpenMedia']({ partyId, itemId, version })
  )
  const answer = usePartyQuery(
    JSON.stringify([partyId, itemId, target.id]),
    revision,
    () => answerFor(partyId, itemId, target.id),
    review && item.kind !== 'audio'
  )

  const current = checked.error ? undefined : checked.data
  useLayoutEffect(() => {
    const previous = focusedControl.current
    if (
      checked.error &&
      previous &&
      !previous.isConnected &&
      (document.activeElement === document.body || document.activeElement === previous)
    ) {
      closeButton.current?.focus()
      focusedControl.current = null
    }
  }, [checked.error, closeButton])
  useEffect(() => {
    if (current && (current.id !== itemId || current.version !== version)) {
      onItem(current)
    }
  }, [current, itemId, version, onItem])
  const canEdit = !(busy || checked.loading) && current !== undefined
  const src = current?.path ? toLocalFileSrc(current.path) : undefined
  const expected = answer.data
  const displayVerdict = expected?.expected ?? 'unjudged'
  // A missing row alone can also mean the file moved beyond the loaded page.
  const outsideFilter =
    filter &&
    !showOwner &&
    canEdit &&
    src &&
    decodeFailed !== src &&
    !answer.loading &&
    !answer.error &&
    current.verdict === expected?.expected &&
    current.verdict !== filter
  const saved = notice?.revision === revision && notice.itemId === itemId ? notice : undefined
  const savedAnswer =
    saved?.kind === 'answer' &&
    saved.targetId === target.id &&
    saved.verdict === expected?.expected &&
    !answer.loading &&
    !answer.error
  const prepare = async (): Promise<Request<'Verify'>> => {
    const identity = { partyId, itemId, version }
    if (item.verified) {
      return identity
    }
    const verified = await (await partyClient())['Parties.Verify'](identity)
    onItem(verified)
    return { partyId, itemId: verified.id, version: verified.version }
  }

  const edit = async (
    action: (identity: Request<'Verify'>) => Promise<void>,
    identify = prepare
  ) => {
    if (!canEdit) {
      return
    }
    setBusy(true)
    setNotice(undefined)
    setError(undefined)
    try {
      await action(await identify())
    } catch (reason) {
      const code = failureCode(reason)
      setError(code)
      if (code === 'conflict' || code === 'changed' || code === 'missing') {
        checked.retry()
        answer.retry()
      }
    } finally {
      setBusy(false)
    }
  }

  const judge = (verdict: Verdict) => {
    if (!expected) {
      return
    }
    void edit(async (identity) => {
      const delta = await (await partyClient())['Parties.Judge']({
        ...identity,
        targetId: target.id,
        verdict,
        ...expected
      })
      onRevision(delta.revision)
      setNotice({
        kind: 'answer',
        revision: delta.revision,
        itemId: identity.itemId,
        targetId: target.id,
        verdict
      })
    })
  }
  const reference = (action: Request<'SetReference'>['action']) => {
    void edit(async (identity) => {
      const delta = await (await partyClient())['Parties.SetReference']({ ...identity, action })
      onRevision(delta.revision)
      setNotice({ kind: 'reference', revision: delta.revision, itemId: identity.itemId })
    })
  }
  // A link names no file content, so it can be removed before verification.
  const unlink = () => {
    void edit(
      async (identity) => {
        const delta = await (await partyClient())['Parties.UnlinkMedia'](identity)
        onRevision(delta.revision)
        onUnlink(identity.itemId)
      },
      async () => ({ partyId, itemId, version })
    )
  }
  const exclude = () => {
    void edit(async (identity) => {
      const delta = await (await partyClient())['Parties.SetExcluded']({
        ...identity,
        excluded: true
      })
      onRevision(delta.revision)
      onExclude(identity.itemId)
    })
  }

  if (checked.error) {
    // Loss of membership, including a forget in a second window, invalidates
    // the pinned selection as well as the image or video element.
    return (
      <PartyError
        code={checked.error}
        retry={() => {
          closeButton.current?.focus()
          checked.retry()
        }}
      />
    )
  }
  const fileInfo = (
    <>
      <h2 className="party-break">
        {fileName(current?.path ?? item.path) || t(`parties.kind_${item.kind}`)}
      </h2>
      <p className="party-row party-muted">
        <span>
          {t('parties.impact_sources')} · {item.sourceCount}
        </span>
        <span>
          {t('parties.impact_copies')} · {item.copies}
        </span>
      </p>
      {current?.taskId && current.kind !== 'image' && (
        <TranscriptLink onOpen={onTranscript} path={current.path} taskId={current.taskId} />
      )}
      {item.sources.length === 0 && item.verdict === 'appears' && (
        <p className="party-muted">{t('parties.appearanceOrigin')}</p>
      )}
      {(current ?? item).linked && (
        <div className="party-row party-between">
          <p className="party-muted">
            {t('partyMedia.linkedByYou')}{' '}
            <span id={unlinkHelpId}>{t('partyMedia.unlinkHelp')}</span>
          </p>
          <Button
            aria-describedby={unlinkHelpId}
            disabled={!canEdit}
            onClick={unlink}
            size="sm"
            variant="outline"
          >
            {t('partyMedia.unlink')}
          </Button>
        </div>
      )}
      {!item.verified && <p className="party-muted">{t('parties.verifyBeforeEdit')}</p>}
    </>
  )
  return (
    <div
      className="party-viewer"
      onBlurCapture={(event) => {
        if (event.relatedTarget) {
          focusedControl.current = null
        }
      }}
      onFocusCapture={(event) => {
        focusedControl.current = event.target
      }}
    >
      <div className="party-stage-column">
        <div className="party-stage" data-kind={item.kind}>
          {src && decodeFailed !== src && current?.kind === 'image' && (
            <ZoomPanImage
              alt={fileName(current.path)}
              className="h-full w-full"
              key={src}
              label={t('parties.imageViewer')}
              onError={() => setDecodeFailed(src)}
              ref={zoom}
              src={src}
            />
          )}
          {src && current?.kind !== 'image' && current && (
            <TranscriptVideoJsPlayer
              captionsSrc={null}
              isAudio={current.kind === 'audio'}
              key={src}
              onSeekReady={noop}
              onTime={noop}
              src={src}
              title={fileName(current.path)}
            />
          )}
          {!src && (
            <p className="party-muted" role="status">
              {t(checked.loading ? 'parties.checkingMedia' : 'parties.mediaUnavailable')}
            </p>
          )}
          {src && decodeFailed === src && (
            <EmptyPartyView
              action={
                <Button
                  onClick={() => {
                    setDecodeFailed(undefined)
                    checked.retry()
                  }}
                  size="sm"
                  variant="outline"
                >
                  {t('parties.retry')}
                </Button>
              }
            >
              {t('parties.mediaUnavailable')}
            </EmptyPartyView>
          )}
        </div>
        <PartyError code={checked.error} retry={checked.retry} />
        <div className="party-row party-between party-viewer-controls">
          <div className="party-row">
            <Button
              data-step="previous"
              disabled={busy || !previous}
              onClick={previous}
              size="sm"
              variant="outline"
            >
              <ChevronLeft aria-hidden="true" />
              {t('parties.previous')}
            </Button>
            <Button
              data-step="next"
              disabled={busy || !next}
              onClick={next}
              size="sm"
              variant="outline"
            >
              {t('parties.next')}
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          {/* Keep space for the zoom row while the file opens so the controls stay in view. */}
          {item.kind === 'image' && (src ? decodeFailed !== src : checked.loading) && (
            <div className="party-row">
              <Button
                aria-label={t('parties.zoomOut')}
                disabled={!src}
                onClick={() => zoom.current?.zoomOut()}
                size="sm"
                variant="ghost"
              >
                <Minus aria-hidden="true" />
              </Button>
              <Button disabled={!src} onClick={() => zoom.current?.fit()} size="sm" variant="ghost">
                {t('parties.fit')}
              </Button>
              <Button
                aria-label={t('parties.zoomIn')}
                disabled={!src}
                onClick={() => zoom.current?.zoomIn()}
                size="sm"
                variant="ghost"
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
        {item.sources.length > 0 && (
          <div className="party-row party-muted party-origin">
            <span>{t('parties.section_sources')}</span>
            {item.sources.map((origin) => (
              <OriginLabel
                key={JSON.stringify([origin.site, origin.account, origin.listing])}
                origin={origin}
              />
            ))}
          </div>
        )}
      </div>
      <aside className="party-inspector">
        {!review && fileInfo}
        {item.kind !== 'audio' && (
          <section className="party-section party-appearance">
            {review ? (
              <>
                {outsideFilter && (
                  <p className="party-notice" role="status">
                    {t('parties.reviewedOutsideFilter')}
                  </p>
                )}
                <ReviewTarget
                  busy={busy}
                  onTarget={(value) => {
                    onTarget(value)
                    setNotice(undefined)
                    setError(undefined)
                  }}
                  question={t(
                    item.kind === 'video' ? 'parties.reviewVideo' : 'parties.reviewImage',
                    { name: target.name }
                  )}
                  questionId={questionId}
                  revision={revision}
                  target={target}
                />
                <PartyError code={answer.error} retry={answer.retry} />
                <fieldset aria-labelledby={questionId} className="party-segments">
                  <button
                    aria-pressed={displayVerdict === 'appears'}
                    disabled={!canEdit || answer.loading || !!answer.error || !expected}
                    onClick={() => judge('appears')}
                    type="button"
                  >
                    {t('parties.verdict_appears')}
                  </button>
                  <button
                    aria-pressed={displayVerdict === 'absent'}
                    disabled={!canEdit || answer.loading || !!answer.error || !expected}
                    onClick={() => judge('absent')}
                    type="button"
                  >
                    {t('parties.verdict_absent')}
                  </button>
                  <button
                    disabled={
                      !canEdit || answer.loading || !!answer.error || displayVerdict === 'unjudged'
                    }
                    onClick={() => judge('unjudged')}
                    type="button"
                  >
                    {t('parties.clearAnswer')}
                  </button>
                </fieldset>
                {!answer.error && (
                  <p className="party-muted">
                    {t(answer.loading ? 'parties.loading' : `parties.verdict_${displayVerdict}`)}
                  </p>
                )}
                {savedAnswer && (
                  <p className="party-notice" role="status">
                    {t(`parties.saved_${displayVerdict}`, { name: target.name })}
                  </p>
                )}
              </>
            ) : (
              <div className="party-row party-between">
                <h3>{t('parties.appearances')}</h3>
                <Button onClick={onReview} size="sm" variant="outline">
                  {t('parties.reviewAppearances')}
                </Button>
              </div>
            )}
          </section>
        )}
        <PartyError code={error} />
        {review && fileInfo}
        {item.kind === 'image' && (
          <section className="party-section">
            <h3 className="party-break" id={referencesId}>
              {t('parties.references')}
              {ownerLabel}
            </h3>
            <div className="party-row">
              <Button
                aria-describedby={showOwner ? referencesId : undefined}
                disabled={!canEdit}
                onClick={() => reference(current?.reference ? 'remove' : 'add')}
                size="sm"
                variant="outline"
              >
                {t(current?.reference ? 'parties.removeReference' : 'parties.addReference')}
              </Button>
              <Button
                aria-describedby={showOwner ? referencesId : undefined}
                disabled={!canEdit}
                onClick={() => reference(current?.cover ? 'uncover' : 'cover')}
                size="sm"
                variant="outline"
              >
                {t(current?.cover ? 'parties.clearCover' : 'parties.setCover')}
              </Button>
            </div>
            {saved?.kind === 'reference' && (
              <p className="party-notice" role="status">
                {t('parties.referenceSaved')}
              </p>
            )}
          </section>
        )}
        <ItemDetails itemId={itemId} partyId={partyId} revision={revision} />
        <section className="party-section">
          <h3 className="party-break" id={visibilityId}>
            {t('parties.visibility')}
            {ownerLabel}
          </h3>
          <p className="party-muted">{t('parties.hideHelp')}</p>
          <div className="party-row">
            <Button
              aria-describedby={showOwner ? visibilityId : undefined}
              disabled={!canEdit}
              onClick={exclude}
              size="sm"
              variant="outline"
            >
              {t('parties.exclude')}
            </Button>
            {onForget && (
              <Button
                disabled={!canEdit}
                onClick={() => {
                  void edit(async (identity) =>
                    onForget({
                      ...item,
                      id: identity.itemId,
                      version: identity.version,
                      verified: true
                    })
                  )
                }}
                size="sm"
                variant="ghost"
              >
                {t('parties.forget')}
              </Button>
            )}
          </div>
        </section>
        <PartyItemSocial itemId={itemId} partyId={partyId} revision={revision} />
      </aside>
    </div>
  )
}
