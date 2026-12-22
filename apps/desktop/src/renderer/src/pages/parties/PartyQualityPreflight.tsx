import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type Dashboard,
  type Measurements,
  similarStills,
  wholeImage
} from '../../../../shared/PartyCuration.model'
import { Button } from '../../components/ui/button'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode } from './PartyQueries'
import { PartyError } from './PartyUI'

type Row = Dashboard['rows'][number]
type Warning = 'small' | 'dim' | 'bright' | 'soft'

export function qualityWarnings(m: Measurements) {
  const warnings: Warning[] = []
  if (Math.min(m.width, m.height) < 512) {
    warnings.push('small')
  }
  if (m.light < 30) {
    warnings.push('dim')
  }
  if (m.light > 225) {
    warnings.push('bright')
  }
  if (m.detail < 3) {
    warnings.push('soft')
  }
  return warnings
}

interface Finding {
  row: Row
  metrics?: Measurements
  similar?: Row
  warnings: Warning[]
}

export function PartyQualityPreflight({
  data,
  disabled,
  name,
  onSelect
}: {
  data: Dashboard
  disabled: boolean
  name: (row: Row) => string
  onSelect: (id: string) => void
}) {
  const { t } = useTranslation()
  const [progress, setProgress] = useState<number>()
  const [results, setResults] = useState<Finding[]>()
  const [changed, setChanged] = useState(false)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  const scan = async () => {
    if (active.current) {
      return
    }
    const controller = new AbortController()
    active.current = controller
    setResults(undefined)
    setProgress(0)
    const checked: Finding[] = []
    const { partyId, generation, revision } = data
    for (const row of data.rows) {
      if (controller.signal.aborted) {
        return
      }
      const finding: Finding = { row, warnings: [] }
      try {
        const client = await partyClient()
        if (controller.signal.aborted) {
          return
        }
        const { rendered } = await client['Parties.PreviewCrop']({
          partyId,
          generation,
          revision,
          itemId: row.source.itemId,
          crop: wholeImage
        })
        if (controller.signal.aborted) {
          return
        }
        finding.metrics = rendered
        finding.warnings = qualityWarnings(rendered)
        for (const other of checked) {
          if (other.metrics && similarStills(rendered, other.metrics)) {
            finding.similar ??= other.row
            other.similar ??= row
          }
        }
      } catch (reason) {
        if (controller.signal.aborted) {
          return
        }
        if (failureCode(reason) === 'changed') {
          active.current = null
          setProgress(undefined)
          setChanged(true)
          return
        }
      }
      checked.push(finding)
      setProgress(checked.length)
    }
    active.current = null
    setProgress(undefined)
    setResults(checked.filter((f) => !f.metrics || f.warnings.length || f.similar))
  }

  const failed = results?.filter((f) => !f.metrics).length ?? 0
  return (
    <section aria-label={t('curation.preflight')} className="party-social-panel party-preflight">
      <div className="party-row">
        {progress === undefined ? (
          <Button
            disabled={disabled || changed}
            onClick={() => void scan()}
            size="sm"
            variant="outline"
          >
            {t('curation.preflight')}
          </Button>
        ) : (
          <Button
            onClick={() => {
              active.current?.abort()
              active.current = null
              setProgress(undefined)
            }}
            size="sm"
            variant="outline"
          >
            {t('parties.cancel')}
          </Button>
        )}
        <span className="party-muted">{t('curation.preflightHint')}</span>
      </div>
      {changed && <PartyError code="changed" />}
      {progress !== undefined && (
        <div role="status">
          {t('curation.preflightProgress', { done: progress, total: data.rows.length })}
          <progress aria-label={t('curation.preflight')} max={data.rows.length} value={progress} />
        </div>
      )}
      {results && (
        <>
          <strong role="status">
            {t('curation.preflightSummary', { flagged: results.length - failed, failed })}
          </strong>
          {results.length > 0 && (
            <ul className="max-h-48 overflow-y-auto">
              {results.map(({ row, metrics, similar, warnings }) => (
                <li className="party-row" key={row.source.itemId}>
                  <Button
                    disabled={disabled}
                    onClick={() => onSelect(row.source.itemId)}
                    size="sm"
                    variant="link"
                  >
                    {name(row)}
                  </Button>
                  {!metrics && <span>{t('curation.unreadable')}</span>}
                  {metrics &&
                    warnings.map((warning) => (
                      <span key={warning}>
                        {t(`curation.${warning}`)} ·{' '}
                        {warning === 'small'
                          ? `${metrics.width} × ${metrics.height}`
                          : warning === 'soft'
                            ? metrics.detail
                            : `${metrics.light}/255`}
                      </span>
                    ))}
                  {similar && (
                    <span>
                      {t('curation.duplicate')} · {name(similar)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
