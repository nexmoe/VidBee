import { Scissors, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode } from '../../../../shared/Parties.model'
import {
  type Crop,
  type CurationRequest,
  type Dashboard,
  type Edit,
  inspectCaption,
  wholeImage
} from '../../../../shared/PartyCuration.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { PartyQualityPreflight, qualityWarnings } from './PartyQualityPreflight'
import { failureCode, fileName, usePartyQuery } from './PartyQueries'
import { PartyDialogContent, PartyError } from './PartyUI'

type Row = Dashboard['rows'][number]
const profiles = ['h3', 'krea'] as const
const angles = ['front', 'quarter', 'profile'] as const
const version = ({ partyId, generation, revision, draftVersion }: Dashboard) => ({
  partyId,
  generation,
  revision,
  draftVersion
})
const name = (row: Row) =>
  fileName(row.source.copies.find((c) => c.available)?.path ?? row.source.itemId)
const decisionLabel = (decision?: Edit['decision']) =>
  decision ? `curation.decision.${decision}` : 'curation.pending'

function usePreview(data: Dashboard, itemId: string, crop: Crop, enabled = true) {
  const request = {
    partyId: data.partyId,
    generation: data.generation,
    revision: data.revision,
    itemId,
    crop
  }
  return usePartyQuery(
    JSON.stringify(request),
    data.revision,
    async () => (await partyClient())['Parties.PreviewCrop'](request),
    enabled
  )
}

const referenceLimit = 3

function Reference({ data, row, remove }: { data: Dashboard; row: Row; remove: () => void }) {
  const { t } = useTranslation()
  const preview = usePreview(data, row.source.itemId, wholeImage)
  return (
    <figure className="party-comparison-tile">
      <figcaption>
        <span title={name(row)}>{name(row)}</span>
        <Button
          aria-label={t('curation.removeReference', { file: name(row) })}
          onClick={remove}
          size="icon"
          variant="ghost"
        >
          <X aria-hidden="true" />
        </Button>
      </figcaption>
      {preview.loading && <span role="status">{t('parties.loading')}</span>}
      {preview.data && (
        <img alt={name(row)} className="party-review-reference" src={preview.data.image} />
      )}
      <PartyError code={preview.error} retry={preview.retry} />
    </figure>
  )
}

interface SaveFailure {
  code: FailureCode
  decision: Edit['decision']
}

function Editor({
  failure,
  changed,
  data,
  row,
  submit,
  dirty,
  onDirty
}: {
  failure?: SaveFailure
  changed: boolean
  data: Dashboard
  row: Row
  submit: (request: CurationRequest) => void
  dirty: boolean
  onDirty: (value: boolean) => void
}) {
  const { t } = useTranslation()
  const notice = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (failure || changed) {
      notice.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [failure, changed])
  const [edit, setEdit] = useState<Edit>(
    row.assessment?.edit ?? {
      itemId: row.source.itemId,
      crop: wholeImage,
      decision: 'review',
      session: '',
      framing: '',
      angle: '',
      outfit: '',
      notes: '',
      h3: '',
      krea: ''
    }
  )
  const [trigger, setTrigger] = useState(data.trigger)
  const [use, setUse] = useState(data.use)
  const [referenceIds, setReferenceIds] = useState<string[]>([])
  const references = changed
    ? []
    : data.rows.filter(
        (r) => r.source.reference && !r.reserved && r.source.itemId !== row.source.itemId
      )
  const comparison = referenceIds.flatMap((id) => references.filter((r) => r.source.itemId === id))
  const available = references.filter((r) => !referenceIds.includes(r.source.itemId))
  const full = comparison.length >= referenceLimit
  const valid = edit.crop.left < edit.crop.right && edit.crop.top < edit.crop.bottom
  const preview = usePreview(data, edit.itemId, edit.crop, valid)
  const measures = preview.data?.rendered
  const warnings = measures ? qualityWarnings(measures) : []
  const update = (partial: Partial<Edit>) => {
    onDirty(true)
    setEdit({ ...edit, ...partial })
  }
  const approve = (decision: Edit['decision']) =>
    submit({
      action: 'save',
      ...version(data),
      trigger,
      use,
      edit: { ...edit, decision },
      previewDigest: measures?.sha256 ?? null
    })
  return (
    <div className="party-review-grid">
      <section className="party-social-panel">
        <div className={comparison.length ? 'party-comparison' : undefined}>
          <div className="party-review-image">
            {comparison.length > 0 && <strong>{t('curation.currentCrop')}</strong>}
            {preview.data && <img alt={name(row)} src={preview.data.image} />}
            {preview.loading && <span role="status">{t('parties.loading')}</span>}
            {!valid && <span role="alert">{t('parties.error_invalid')}</span>}
            <PartyError code={preview.error} retry={preview.retry} />
          </div>
          {comparison.map((r) => (
            <Reference
              data={data}
              key={r.source.itemId}
              remove={() => setReferenceIds((ids) => ids.filter((id) => id !== r.source.itemId))}
              row={r}
            />
          ))}
        </div>
        {measures && (
          <small>
            {measures.width} × {measures.height} · {t('curation.light')} {measures.light}/255 ·{' '}
            {t('curation.detail')} {measures.detail}
            {warnings.length > 0 && (
              <strong className="block">
                {t('curation.quality')} · {warnings.map((key) => t(`curation.${key}`)).join(' · ')}
              </strong>
            )}
          </small>
        )}
        <h3>{t('curation.crop')}</h3>
        <div className="party-review-fields party-crop-fields">
          {(['left', 'top', 'right', 'bottom'] as const).map((edge) => (
            <label key={edge}>
              {t(`curation.${edge}`)} %
              <Input
                max={100}
                min={0}
                onChange={(e) =>
                  update({
                    crop: {
                      ...edit.crop,
                      [edge]: Math.min(100, Math.max(0, Math.round(Number(e.target.value))))
                    }
                  })
                }
                type="number"
                value={edit.crop[edge]}
              />
            </label>
          ))}
        </div>
        <div className="party-row">
          <Button onClick={() => update({ crop: wholeImage })} size="sm" variant="outline">
            {t('curation.reset')}
          </Button>
          {references.length > 0 && (
            <select
              aria-label={t('parties.impact_references')}
              disabled={full || !available.length}
              onChange={(e) => {
                const id = e.target.value
                if (!full && available.some((r) => r.source.itemId === id)) {
                  setReferenceIds([...comparison.map((r) => r.source.itemId), id])
                }
              }}
              value=""
            >
              <option value="">
                {t('curation.compare')} · {comparison.length}/
                {Math.min(referenceLimit, references.length)}
              </option>
              {available.map((r) => (
                <option key={r.source.itemId} value={r.source.itemId}>
                  {name(r)}
                </option>
              ))}
            </select>
          )}
        </div>
        {row.source.groupShot && <p className="party-notice">{t('curation.group')}</p>}
        {row.duplicate && (
          <p className="party-notice">
            {t('curation.duplicate')} ·{' '}
            {data.rows.filter((r) => r.source.itemId === row.duplicate).map(name)}
          </p>
        )}
        {row.source.copies.map((c) => (
          <small key={c.id}>{c.path}</small>
        ))}
      </section>
      <section className="party-social-panel party-edit">
        <fieldset aria-label={t('curation.settings')} className="party-review-fields">
          <label>
            {t('curation.trigger')}
            <Input
              maxLength={64}
              onChange={(e) => {
                onDirty(true)
                setTrigger(e.target.value)
              }}
              value={trigger}
            />
          </label>
          <label>
            {t('curation.intended')}
            <Input
              maxLength={160}
              onChange={(e) => {
                onDirty(true)
                setUse(e.target.value)
              }}
              value={use}
            />
          </label>
        </fieldset>
        <fieldset aria-label={t('curation.imageDetails')} className="party-review-fields">
          {(['session', 'framing', 'outfit'] as const).map((key) => (
            <label key={key}>
              {t(`curation.${key}`)}
              <Input
                maxLength={160}
                onChange={(e) => update({ [key]: e.target.value })}
                value={edit[key]}
              />
            </label>
          ))}
          <label>
            {t('curation.angle')}
            <select onChange={(e) => update({ angle: e.target.value })} value={edit.angle}>
              <option value="">—</option>
              {angles.map((key) => (
                <option key={key} value={key}>
                  {t(`curation.${key}`)}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {profiles.map((key) => {
          const { bytes, limit, issue } = inspectCaption({ profile: key, text: edit[key], trigger })
          return (
            <label key={key}>
              <span>
                {t('curation.captionFor', {
                  model: key === 'h3' ? 'MiniMax H3 Image' : 'Krea 2 Raw'
                })}
              </span>
              <textarea
                maxLength={4096}
                onChange={(e) => update({ [key]: e.target.value })}
                rows={3}
                value={edit[key]}
              />
              <small>
                {bytes} / {limit} B
                {issue && (edit[key] || edit.decision === 'train') && (
                  <> · {t(`curation.${issue}`)}</>
                )}
              </small>
            </label>
          )
        })}
        <label>
          {t('curation.notes')}
          <Input
            maxLength={160}
            onChange={(e) => update({ notes: e.target.value })}
            value={edit.notes}
          />
        </label>
        <p className="party-muted">{t('curation.check')}</p>
        {(failure || changed) && (
          <div className="party-notice" ref={notice} role="alert">
            <span>{t(`parties.error_${changed ? 'changed' : failure?.code}`)}</span>
            {failure && (
              <strong>
                {t('curation.saveFailed', {
                  saved: t(decisionLabel(row.assessment?.edit.decision)),
                  attempted: t(decisionLabel(failure.decision))
                })}
              </strong>
            )}
            {failure && !changed && (
              <Button
                disabled={failure.decision !== 'skip' && !measures}
                onClick={() => approve(failure.decision)}
                size="sm"
                variant="outline"
              >
                {t('parties.retry')}
              </Button>
            )}
          </div>
        )}
        <div className="party-row party-decisions">
          {(['review', 'skip', 'evaluate', 'train'] as const).map((key) => (
            <Button
              disabled={changed || (key !== 'skip' && !measures)}
              key={key}
              onClick={() => approve(key)}
              size="sm"
              variant={key === 'train' ? 'default' : 'outline'}
            >
              {t(`curation.${key}`)}
            </Button>
          ))}
          {dirty && (
            <Button onClick={() => onDirty(false)} size="sm" variant="ghost">
              {t('curation.discard')}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}

function CaptionAudit({
  selected,
  trigger,
  disabled,
  open
}: {
  selected: Row[]
  trigger: string
  disabled: boolean
  open: (id: string) => void
}) {
  const { t } = useTranslation()
  const findings = profiles.flatMap((profile) => {
    const captions = selected.map((row) => {
      const text = row.assessment?.edit[profile] ?? ''
      return { row, text, normalized: text.trim().replace(/\s+/gu, ' ').toLowerCase() }
    })
    const groups = Object.groupBy(captions, (entry) => entry.normalized)
    return captions.flatMap(({ row, text, normalized }) => {
      const { issue, bytes, limit } = inspectCaption({ profile, text, trigger })
      const other = normalized && groups[normalized]?.find((entry) => entry.row !== row)
      const bare = !(issue || /[\p{L}\p{N}]/u.test(text.replace(trigger, '')))
      if (!(issue || bare || other)) {
        return []
      }
      return [
        <li className="party-row" key={profile + row.source.itemId}>
          <Button
            disabled={disabled}
            onClick={() => open(row.source.itemId)}
            size="sm"
            variant="link"
          >
            {name(row)} · {profile === 'h3' ? 'MiniMax H3 Image' : 'Krea 2 Raw'}
          </Button>
          {issue && (
            <strong>
              {t(`curation.${issue}`)} · {bytes}/{limit} B
            </strong>
          )}
          {bare && <span>{t('curation.descriptionMissing')}</span>}
          {other && <span>{t('curation.captionRepeated', { file: name(other.row) })}</span>}
        </li>
      ]
    })
  })
  if (!findings.length) {
    return null
  }
  return (
    <section aria-label={t('curation.captionAudit')} className="party-social-panel">
      <strong>{t('curation.captionAudit')}</strong>
      <ul className="max-h-48 overflow-y-auto">{findings}</ul>
    </section>
  )
}

const sessionName = (row: Row) => row.assessment?.edit.session.trim().toLowerCase() ?? ''

function CoverageGaps({
  rows,
  selected,
  disabled,
  open
}: {
  rows: Dashboard['rows']
  selected: Row[]
  disabled: boolean
  open: (id: string) => void
}) {
  const { t } = useTranslation()
  if (!selected.length) {
    return null
  }
  const missing = angles.filter(
    (angle) => !selected.some((r) => r.assessment?.edit.angle === angle)
  )
  const majority = Object.entries(Object.groupBy(selected, sessionName)).find(
    ([label, group]) => label && group && group.length >= 2 && group.length > selected.length / 2
  )
  if (!(missing.length || majority)) {
    return null
  }

  const candidates = rows.filter((r) => !r.reserved && r.assessment?.edit.decision === 'review')
  const links = (matches: Row[]) =>
    matches.length > 0 && (
      <div className="party-row max-h-32 overflow-y-auto">
        <small>{t('curation.drafts')}</small>
        {matches.map((r) => (
          <Button
            disabled={disabled}
            key={r.source.itemId}
            onClick={() => open(r.source.itemId)}
            size="sm"
            variant="link"
          >
            {name(r)}
          </Button>
        ))}
      </div>
    )
  return (
    <section aria-label={t('curation.gaps')} className="party-social-panel">
      <strong>{t('curation.gaps')}</strong>
      {missing.map((angle) => (
        <div key={angle}>
          <div>
            {t('curation.missingView')} · {t(`curation.${angle}`)}
          </div>
          {links(candidates.filter((r) => r.assessment?.edit.angle === angle))}
        </div>
      ))}
      {majority && (
        <div>
          <div>
            {t('curation.mainSession')} · {majority[0]} ({majority[1]?.length}/{selected.length})
          </div>
          {links(candidates.filter((r) => sessionName(r) && sessionName(r) !== majority[0]))}
        </div>
      )}
    </section>
  )
}

function Workspace({
  busy,
  setBusy,
  partyId,
  revision,
  onDirty,
  dirty
}: {
  busy: boolean
  setBusy: (value: boolean) => void
  partyId: string
  revision: number
  dirty: boolean
  onDirty: (value: boolean) => void
}) {
  const { t } = useTranslation()
  const initial = usePartyQuery(partyId, 0, async () =>
    (await partyClient())['Parties.Curate']({ partyId, action: 'resume' })
  )
  const [saved, setSaved] = useState<Dashboard>()
  const [failure, setFailure] = useState<SaveFailure>()
  const [error, setError] = useState<FailureCode>()
  const picker = useRef<HTMLSelectElement>(null)
  const [current, setCurrent] = useState('')
  const [reset, setReset] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const data = saved ?? initial.data
  if (!data) {
    return (
      <>
        <PartyError code={initial.error} retry={initial.retry} />
        {initial.loading && <p>{t('parties.loading')}</p>}
      </>
    )
  }
  const row = data.rows.find((r) => r.source.itemId === current) ?? data.rows[0]
  const selected = data.rows.filter((r) => r.assessment?.edit.decision === 'train')
  const open = (id: string) => {
    setCurrent(id)
    picker.current?.focus()
    picker.current?.scrollIntoView({ block: 'center' })
  }
  const coverage = (field: 'session' | 'framing' | 'outfit') => {
    const counts = Object.groupBy(
      selected,
      (r) => r.assessment?.edit[field].trim().toLowerCase() ?? ''
    )
    return Object.entries(counts)
      .map(([label, rows]) => `${label || t('curation.unspecified')} × ${rows?.length}`)
      .join(' · ')
  }
  const changed = revision > data.revision
  const submit = async (request: CurationRequest) => {
    if (busy || (dirty && request.action !== 'save')) {
      return
    }
    if (request.action === 'save' && request.edit !== null) {
      onDirty(true)
      setConfirm(false)
    }
    setBusy(true)
    setError(undefined)
    try {
      const next = await (await partyClient())['Parties.Curate'](request)
      setSaved(next)
      setFailure(undefined)
      onDirty(false)
      setReset((n) => n + 1)
      setConfirm(false)
    } catch (reason) {
      if (request.action === 'save' && request.edit !== null) {
        setFailure({ code: failureCode(reason), decision: request.edit.decision })
        return
      }
      setError(failureCode(reason))
      if (request.action === 'publish') {
        setConfirm(false)
        const next = await partyClient()
          .then((api) => api['Parties.Curate']({ action: 'resume', partyId }))
          .catch(() => undefined)
        if (next) {
          setSaved(next)
        }
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset className="party-social-panel" disabled={busy}>
      <PartyError
        code={dirty ? undefined : (error ?? (changed ? 'changed' : undefined))}
        retry={() => void submit({ action: 'resume', partyId })}
      />
      {busy && <span role="status">{t('parties.loading')}</span>}
      {!row && <p>{t('parties.noAppearances')}</p>}
      {row && (!changed || dirty) && (
        <>
          {!changed && (
            <PartyQualityPreflight
              data={data}
              disabled={dirty}
              key={`${data.partyId}:${data.generation}:${data.revision}`}
              name={name}
              onSelect={setCurrent}
            />
          )}
          <div className="party-row party-between">
            <select
              aria-label={t('parties.appearances')}
              disabled={dirty}
              onChange={(e) => setCurrent(e.target.value)}
              ref={picker}
              value={row.source.itemId}
            >
              {data.rows.map((r, i) => (
                <option key={r.source.itemId} value={r.source.itemId}>
                  {i + 1} / {data.rows.length} · {name(r)} ·{' '}
                  {t(decisionLabel(r.assessment?.edit.decision))}
                  {r.reserved && r.assessment?.edit.decision !== 'evaluate'
                    ? ` · ${t('curation.reserved')}`
                    : ''}
                </option>
              ))}
            </select>
            <strong>
              {t('curation.selection')} · {selected.length} / {data.rows.length}
            </strong>
          </div>
          <Editor
            changed={changed}
            data={data}
            dirty={dirty}
            failure={failure}
            key={`${row.source.itemId}:${reset}`}
            onDirty={(v) => {
              onDirty(v)
              setConfirm(false)
              if (!v) {
                setFailure(undefined)
                setReset((n) => n + 1)
              }
            }}
            row={row}
            submit={(request) => void submit(request)}
          />
          <h3 className="party-selection-title">{t('curation.selection')}</h3>
          <div className="party-row">
            {angles.map((key) => (
              <span key={key}>
                {t(`curation.${key}`)} ·{' '}
                {selected.filter((r) => r.assessment?.edit.angle === key).length}
              </span>
            ))}
          </div>
          {selected.length > 0 &&
            (['framing', 'session', 'outfit'] as const).map((field) => (
              <small key={field}>
                {t(`curation.${field}`)} · {coverage(field)}
              </small>
            ))}
          {!changed && (
            <>
              <CoverageGaps disabled={dirty} open={open} rows={data.rows} selected={selected} />
              <CaptionAudit
                disabled={dirty}
                open={open}
                selected={selected}
                trigger={data.trigger}
              />
            </>
          )}
          {selected.map((r) => (
            <div className="party-row" key={r.source.itemId}>
              <Button
                disabled={dirty}
                onClick={() => setCurrent(r.source.itemId)}
                size="sm"
                variant="outline"
              >
                {name(r)}
              </Button>
              <small>
                {r.assessment?.rendered?.width} × {r.assessment?.rendered?.height} ·{' '}
                {r.assessment && (
                  <>
                    {t('curation.left')} {r.assessment.edit.crop.left}% · {t('curation.top')}{' '}
                    {r.assessment.edit.crop.top}% · {t('curation.right')}{' '}
                    {r.assessment.edit.crop.right}% · {t('curation.bottom')}{' '}
                    {r.assessment.edit.crop.bottom}%
                  </>
                )}
              </small>
            </div>
          ))}
          {data.issues.map((key) => (
            <p className="party-notice" key={key}>
              {t(`curation.${key}`)}
            </p>
          ))}
          {data.warning && <p role="status">{t('curation.warning')}</p>}
          {!data.issues.length && (
            <fieldset className="party-social-panel party-training-export" disabled={dirty}>
              <strong>MiniMax H3 Image + Krea 2 Raw · {data.use}</strong>
              <label className="party-check">
                <input
                  checked={data.confirmed || confirm}
                  disabled={data.confirmed}
                  onChange={(e) => setConfirm(e.target.checked)}
                  type="checkbox"
                />
                {t('curation.confirm')}
              </label>
              <Button
                disabled={!(confirm || data.confirmed)}
                onClick={() =>
                  void submit({ action: 'publish', ...version(data), digest: data.digest, confirm })
                }
              >
                {t('curation.export')}
              </Button>
            </fieldset>
          )}
        </>
      )}
      {data.stale > 0 && (
        <p>
          {t('curation.stale')} · {data.stale}
        </p>
      )}
      {data.history.length > 0 && <h3>{t('curation.history')}</h3>}
      {data.history.map((h) => (
        <small key={h.at} role="status">
          {new Date(h.at).toLocaleString()} · {h.count} · {h.location}{' '}
          {h.warning && t('curation.warning')}
        </small>
      ))}
    </fieldset>
  )
}

export function PartyCuration({
  partyId,
  name,
  revision
}: {
  partyId: string
  name: string
  revision: number
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [dirty, setDirty] = useState(false)
  return (
    <Dialog
      onOpenChange={(value) => {
        if (busy) {
          return
        }
        if (!value && dirty) {
          setDiscard(true)
          return
        }
        setDiscard(false)
        setDirty(false)
        setOpen(value)
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Scissors />
          {t('curation.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-social-dialog party-curation">
        <DialogHeader>
          <DialogTitle>
            {t('curation.title')} · {name}
          </DialogTitle>
          <DialogDescription>{t('curation.intro')}</DialogDescription>
        </DialogHeader>
        {discard && dirty && !busy && (
          <div className="party-row party-discard" role="alert">
            <strong>{t('curation.leave')}</strong>
            <Button
              onClick={() => {
                setDirty(false)
                setDiscard(false)
                setOpen(false)
              }}
              variant="destructive"
            >
              {t('curation.discard')}
            </Button>
            <Button onClick={() => setDiscard(false)} variant="outline">
              {t('curation.keepEditing')}
            </Button>
          </div>
        )}
        {open && (
          <Workspace
            busy={busy}
            dirty={dirty}
            key={partyId}
            onDirty={(value) => {
              setDiscard(false)
              setDirty(value)
            }}
            partyId={partyId}
            revision={revision}
            setBusy={setBusy}
          />
        )}
      </PartyDialogContent>
    </Dialog>
  )
}
