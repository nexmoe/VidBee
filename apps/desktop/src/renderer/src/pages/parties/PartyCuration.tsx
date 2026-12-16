import { Scissors } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode } from '../../../../shared/Parties.model'
import {
  type Crop,
  type CurationRequest,
  type Dashboard,
  type Edit,
  wholeImage
} from '../../../../shared/PartyCuration.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode, fileName, usePartyQuery } from './PartyQueries'
import { PartyError } from './PartyUI'

type Row = Dashboard['rows'][number]
const angles = ['front', 'quarter', 'profile'] as const
const version = ({ partyId, generation, revision, draftVersion }: Dashboard) => ({
  partyId,
  generation,
  revision,
  draftVersion
})
const name = (row: Row) =>
  fileName(row.source.copies.find((c) => c.available)?.path ?? row.source.itemId)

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

function Reference({ data, row }: { data: Dashboard; row: Row }) {
  const preview = usePreview(data, row.source.itemId, wholeImage)
  return preview.data ? (
    <img alt={name(row)} className="party-review-reference" src={preview.data.image} />
  ) : (
    <PartyError code={preview.error} />
  )
}

function Editor({
  data,
  row,
  submit,
  dirty,
  onDirty
}: {
  data: Dashboard
  row: Row
  submit: (request: CurationRequest) => void
  dirty: boolean
  onDirty: (value: boolean) => void
}) {
  const { t } = useTranslation()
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
  const [ref, setRef] = useState('')
  const references = data.rows.filter((r) => r.source.reference && !r.reserved && r !== row)
  const reference = references.find((r) => r.source.itemId === ref)
  const valid = edit.crop.left < edit.crop.right && edit.crop.top < edit.crop.bottom
  const preview = usePreview(data, edit.itemId, edit.crop, valid)
  const measures = preview.data?.rendered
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
        <div className="party-review-image">
          {preview.data && <img alt={name(row)} src={preview.data.image} />}
          {preview.loading && <span role="status">{t('parties.loading')}</span>}
          {!valid && <span role="alert">{t('parties.error_invalid')}</span>}
          <PartyError code={preview.error} retry={preview.retry} />
        </div>
        {measures && (
          <small>
            {measures.width} × {measures.height} · {t('curation.light')} {measures.light}/255 ·{' '}
            {t('curation.detail')} {measures.detail}
            {(Math.min(measures.width, measures.height) < 512 ||
              measures.light < 30 ||
              measures.light > 225 ||
              measures.detail < 3) && <strong className="block">{t('curation.quality')}</strong>}
          </small>
        )}
        <div className="party-review-fields">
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
              onChange={(e) => setRef(e.target.value)}
              value={ref}
            >
              <option value="">{t('parties.impact_references')}</option>
              {references.map((r) => (
                <option key={r.source.itemId} value={r.source.itemId}>
                  {name(r)}
                </option>
              ))}
            </select>
          )}
        </div>
        {reference && <Reference data={data} row={reference} />}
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
      <section className="party-social-panel">
        <div className="party-review-fields">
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
        </div>
        <div className="party-review-fields">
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
        </div>
        {(['h3', 'krea'] as const).map((key) => (
          <label key={key}>
            {key === 'h3' ? 'AI Toolkit · MiniMax H3 Image' : 'musubi · Krea 2 Raw'}
            <textarea
              maxLength={4096}
              onChange={(e) => update({ [key]: e.target.value })}
              rows={3}
              value={edit[key]}
            />
            <small>
              {new TextEncoder().encode(edit[key]).length} / {key === 'h3' ? 4000 : 480} B
            </small>
          </label>
        ))}
        <label>
          {t('curation.notes')}
          <Input
            maxLength={160}
            onChange={(e) => update({ notes: e.target.value })}
            value={edit.notes}
          />
        </label>
        <p>{t('curation.check')}</p>
        <div className="party-row">
          {(['review', 'skip', 'evaluate', 'train'] as const).map((key) => (
            <Button
              disabled={key !== 'skip' && !measures}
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
              {t('parties.cancel')}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}

function Workspace({
  partyId,
  revision,
  onDirty,
  dirty
}: {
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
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
  const coverage = (field: 'session' | 'framing' | 'outfit') => {
    const counts = Object.groupBy(
      selected,
      (r) => r.assessment?.edit[field].trim().toLowerCase() ?? ''
    )
    return Object.entries(counts)
      .map(([label, rows]) => `${label} × ${rows?.length}`)
      .join(' · ')
  }
  const changed = revision > data.revision
  const submit = async (request: CurationRequest) => {
    setBusy(true)
    setError(undefined)
    try {
      const next = await (await partyClient())['Parties.Curate'](request)
      setSaved(next)
      onDirty(false)
      setReset((n) => n + 1)
      setConfirm(false)
    } catch (reason) {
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
        code={error ?? (changed ? 'changed' : undefined)}
        retry={() => void submit({ action: 'resume', partyId })}
      />
      {busy && <span role="status">{t('parties.loading')}</span>}
      {!row && <p>{t('parties.noAppearances')}</p>}
      {row && !changed && (
        <>
          <div className="party-row party-between">
            <select
              aria-label={t('parties.appearances')}
              disabled={dirty}
              onChange={(e) => setCurrent(e.target.value)}
              value={row.source.itemId}
            >
              {data.rows.map((r, i) => (
                <option key={r.source.itemId} value={r.source.itemId}>
                  {i + 1} / {data.rows.length} · {name(r)} ·{' '}
                  {t(`curation.${r.assessment?.edit.decision ?? 'pending'}`)}{' '}
                  {r.reserved ? ' ◇' : ''}
                </option>
              ))}
            </select>
            <strong>
              {t('curation.train')} · {selected.length} / {data.rows.length}
            </strong>
          </div>
          <Editor
            data={data}
            dirty={dirty}
            key={`${row.source.itemId}:${reset}`}
            onDirty={(v) => {
              onDirty(v)
              setConfirm(false)
              if (!v) {
                setReset((n) => n + 1)
              }
            }}
            row={row}
            submit={(request) => void submit(request)}
          />
          <hr />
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
            <fieldset className="party-social-panel" disabled={dirty}>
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
  const [open, setOpen] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [dirty, setDirty] = useState(false)
  return (
    <Dialog
      onOpenChange={(value) => {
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
      <DialogContent className="party-dialog party-social-dialog party-curation">
        <DialogHeader>
          <DialogTitle>
            {t('curation.title')} · {name}
          </DialogTitle>
          <DialogDescription>{t('curation.intro')}</DialogDescription>
        </DialogHeader>
        {discard && dirty && (
          <div className="party-row" role="alert">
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
              {t('parties.cancel')}
            </Button>
          </div>
        )}
        {open && (
          <Workspace
            dirty={dirty}
            key={partyId}
            onDirty={setDirty}
            partyId={partyId}
            revision={revision}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
