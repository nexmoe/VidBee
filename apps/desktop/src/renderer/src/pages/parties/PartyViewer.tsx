import { useAtomValue } from 'jotai'
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  Detail,
  FailureCode,
  PartyLabel,
  Request,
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
import { EmptyPartyView, OriginLabel, PartyError, PartyPageFooter, SourceReason } from './PartyUI'

type Section = Detail['section']
type Verdict = Tile['verdict']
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
  target,
  onTarget,
  revision
}: {
  target: PartyLabel
  onTarget: (row: PartyLabel) => void
  revision: number
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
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
      <div className="party-row party-between">
        <span>
          <strong>{target.name}</strong> <small>{t(`parties.kind_${target.kind}`)}</small>
        </span>
        <Button aria-expanded={open} onClick={() => setOpen(!open)} size="sm" variant="outline">
          {t('parties.changeTarget')}
        </Button>
      </div>
      {open && (
        <div className="party-target-picker">
          <Input
            aria-label={t('parties.search')}
            maxLength={256}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('parties.search')}
            value={search}
          />
          <PartyError code={matches.error} retry={matches.retry} />
          {matches.data?.rows.length === 0 && <p>{t('parties.noMatches')}</p>}
          <div className="party-target-results">
            {matches.data?.rows.map((row) => (
              <Button
                key={row.id}
                onClick={() => {
                  onTarget(row)
                  setOpen(false)
                }}
                size="sm"
                variant="ghost"
              >
                {row.name} · {t(`parties.kind_${row.kind}`)}
              </Button>
            ))}
          </div>
          <PartyPageFooter loading={matches.loading} more={matches.more} page={matches.data} />
        </div>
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
  revision: number
  review: boolean
  target: PartyLabel
  onTarget: (party: PartyLabel) => void
  onReview: () => void
  onTranscript: (taskId: string) => void
  onRevision: (revision: number) => void
  onItem: (item: Tile) => void
  onExclude: () => void
  onForget?: (item: Tile) => void
  previous?: () => void
  next?: () => void
}

export function PartyViewer({
  party,
  item,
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
  previous,
  next
}: ViewerProps) {
  const { t } = useTranslation()
  const zoom = useRef<ZoomPanHandle>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [decodeFailed, setDecodeFailed] = useState<string>()
  const [notice, setNotice] = useState('')
  const partyId = party.id
  const itemId = item.id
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
  useEffect(() => {
    if (current && (current.id !== itemId || current.version !== version)) {
      onItem(current)
    }
  }, [current, itemId, version, onItem])
  const canEdit = !(busy || checked.loading) && current !== undefined
  const src = current?.path ? toLocalFileSrc(current.path) : undefined
  const expected = answer.data
  const displayVerdict = expected?.expected ?? 'unjudged'
  const prepare = async (): Promise<Request<'Verify'>> => {
    const identity = { partyId, itemId, version }
    if (item.verified) {
      return identity
    }
    const verified = await (await partyClient())['Parties.Verify'](identity)
    onItem(verified)
    return { partyId, itemId: verified.id, version: verified.version }
  }

  const edit = async (action: (identity: Request<'Verify'>) => Promise<void>) => {
    if (!canEdit) {
      return
    }
    setBusy(true)
    setNotice('')
    setError(undefined)
    try {
      await action(await prepare())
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
      setNotice(t(`parties.saved_${verdict}`, { name: target.name }))
    })
  }
  const reference = (action: Request<'SetReference'>['action']) => {
    void edit(async (identity) => {
      const delta = await (await partyClient())['Parties.SetReference']({ ...identity, action })
      onRevision(delta.revision)
      setNotice(t('parties.referenceSaved'))
    })
  }
  const exclude = () => {
    void edit(async (identity) => {
      const delta = await (await partyClient())['Parties.SetExcluded']({
        ...identity,
        excluded: true
      })
      onRevision(delta.revision)
      onExclude()
    })
  }

  if (checked.error) {
    // Loss of membership, including a forget in a second window, invalidates
    // the pinned selection as well as the image or video element.
    return <PartyError code={checked.error} retry={checked.retry} />
  }
  return (
    <div className="party-viewer">
      <div className="party-stage-column">
        <div className="party-stage">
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
            <Button disabled={busy || !previous} onClick={previous} size="sm" variant="outline">
              <ChevronLeft aria-hidden="true" />
              {t('parties.previous')}
            </Button>
            <Button disabled={busy || !next} onClick={next} size="sm" variant="outline">
              {t('parties.next')}
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          {src && item.kind === 'image' && decodeFailed !== src && (
            <div className="party-row">
              <Button
                aria-label={t('parties.zoomOut')}
                onClick={() => zoom.current?.zoomOut()}
                size="sm"
                variant="ghost"
              >
                <Minus aria-hidden="true" />
              </Button>
              <Button onClick={() => zoom.current?.fit()} size="sm" variant="ghost">
                {t('parties.fit')}
              </Button>
              <Button
                aria-label={t('parties.zoomIn')}
                onClick={() => zoom.current?.zoomIn()}
                size="sm"
                variant="ghost"
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      </div>
      <aside className="party-inspector">
        <h2 className="party-break">
          {fileName(current?.path ?? item.path) || t(`parties.kind_${item.kind}`)}
        </h2>
        <p className="party-muted">
          {t('parties.mediaFacts', { sources: item.sourceCount, copies: item.copies })}
        </p>
        {current?.taskId && current.kind !== 'image' && (
          <TranscriptLink onOpen={onTranscript} path={current.path} taskId={current.taskId} />
        )}
        {item.sources.length === 0 && item.verdict === 'appears' && (
          <p className="party-muted">{t('parties.appearanceOrigin')}</p>
        )}
        {!item.verified && <p className="party-muted">{t('parties.verifyBeforeEdit')}</p>}
        <PartyError code={error} />
        {notice && (
          <p className="party-notice" role="status">
            {notice}
          </p>
        )}
        {item.kind !== 'audio' && (
          <section className="party-section">
            <h3>{t('parties.appearances')}</h3>
            {review ? (
              <>
                <ReviewTarget
                  onTarget={(value) => {
                    onTarget(value)
                    setNotice('')
                    setError(undefined)
                  }}
                  revision={revision}
                  target={target}
                />
                <p>
                  {t(item.kind === 'video' ? 'parties.reviewVideo' : 'parties.reviewImage', {
                    name: target.name
                  })}
                </p>
                <PartyError code={answer.error} retry={answer.retry} />
                <fieldset aria-label={t('parties.appearances')} className="party-segments">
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
                <p className="party-muted">{t(`parties.verdict_${displayVerdict}`)}</p>
              </>
            ) : (
              <Button onClick={onReview} size="sm" variant="outline">
                {t('parties.reviewAppearances')}
              </Button>
            )}
          </section>
        )}
        {item.kind === 'image' && (
          <section className="party-section">
            <h3>{t('parties.references')}</h3>
            <div className="party-row">
              <Button
                disabled={!canEdit}
                onClick={() => reference(current?.reference ? 'remove' : 'add')}
                size="sm"
                variant="outline"
              >
                {t(current?.reference ? 'parties.removeReference' : 'parties.addReference')}
              </Button>
              <Button
                disabled={!canEdit}
                onClick={() => reference(current?.cover ? 'uncover' : 'cover')}
                size="sm"
                variant="outline"
              >
                {t(current?.cover ? 'parties.clearCover' : 'parties.setCover')}
              </Button>
            </div>
          </section>
        )}
        <ItemDetails itemId={itemId} partyId={partyId} revision={revision} />
        <section className="party-section">
          <h3>{t('parties.visibility')}</h3>
          <p className="party-muted">{t('parties.exclusionHelp')}</p>
          <div className="party-row">
            <Button disabled={!canEdit} onClick={exclude} size="sm" variant="outline">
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
