import { type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Detail, FailureCode, Request, Status, Tile } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode, fileName, usePartyPages, usePartyQuery } from './PartyQueries'
import {
  EmptyPartyView,
  PartyDialogContent,
  PartyError,
  PartyPageFooter,
  TileLabel,
  TilePreview
} from './PartyUI'
import { DetailRow } from './PartyViewer'

export function PartyDialog({
  title,
  description,
  close,
  finalFocus,
  children
}: {
  title: string
  description: string
  close: () => void
  finalFocus?: () => boolean
  children: ReactNode
}) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
      open
    >
      <PartyDialogContent finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </PartyDialogContent>
    </Dialog>
  )
}

interface ForgetProps {
  partyId: string
  item: Tile
  revision: number
  close: () => void
  onForgot: (revision: number) => void
}
const sections = ['copies', 'sources', 'parties'] as const

export function ForgetPartyItem({ partyId, item, revision, close, onForgot }: ForgetProps) {
  const { t } = useTranslation()
  const [section, setSection] = useState<Detail['section']>('copies')
  const [busy, setBusy] = useState(false)
  const forgotten = useRef(false)
  const [error, setError] = useState<FailureCode>()
  const identity = { partyId, itemId: item.id, version: item.version }
  // The owner validates the impact at commit. Freeze the reviewed token until an explicit re-preview.
  const preview = usePartyQuery(item.id, 0, async () =>
    (await partyClient())['Parties.PreviewForget']({ ...identity, section: 'copies', limit: 24 })
  )
  const impact = usePartyPages(
    JSON.stringify([section, preview.data?.token]),
    0,
    async (cursor) => {
      if (section === 'copies' && cursor === undefined && preview.data) {
        return preview.data
      }
      const page = await (await partyClient())['Parties.PreviewForget']({
        ...identity,
        section,
        ...(cursor ? { cursor } : {}),
        limit: 24
      })
      if (page.revision !== preview.data?.revision) {
        throw PartyFailure.make({ code: 'stalePreview' })
      }
      return page
    },
    preview.data !== undefined && !preview.error
  )
  const stale = preview.data !== undefined && revision > preview.data.revision
  const rePreview = () => {
    setError(undefined)
    setSection('copies')
    preview.retry()
  }
  const forget = async () => {
    if (!preview.data || busy || stale) {
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const delta = await (await partyClient())['Parties.Forget']({ token: preview.data.token })
      // The confirmation takes focus on success, even if the opener survives.
      forgotten.current = true
      onForgot(delta.revision)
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
      description={t('parties.forgetHelp')}
      finalFocus={() => !forgotten.current}
      title={t('parties.forget')}
    >
      <strong className="party-break">
        <bdi>{fileName(item.path) || t(`parties.kind_${item.kind}`)}</bdi>
      </strong>
      <PartyError code={preview.error} retry={rePreview} />
      <PartyError code={error ?? (stale ? 'stalePreview' : undefined)} retry={rePreview} />
      {preview.loading && <p role="status">{t('parties.loading')}</p>}
      {preview.data && !stale && (
        <>
          {(preview.data.partial || impact.data?.partial) && (
            <p role="status">{t('parties.partial')}</p>
          )}
          <dl className="party-metrics">
            {(['copies', 'sources', 'parties', 'judgments', 'references'] as const).map((key) => (
              <div key={key}>
                <dt>{t(`parties.impact_${key}`)}</dt>
                <dd>{preview.data?.[key]}</dd>
              </div>
            ))}
          </dl>
          <fieldset aria-label={t('parties.impact')} className="party-segments">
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
          <PartyError code={impact.error} retry={rePreview} />
          {impact.data?.rows.length === 0 && (
            <p className="party-muted">{t(`parties.no_${section}`)}</p>
          )}
          <ul className="party-detail-list">
            {impact.data?.rows.map((row) => (
              <DetailRow key={row.id} row={row} />
            ))}
          </ul>
          <PartyPageFooter
            loading={impact.loading}
            more={impact.more}
            page={impact.data}
            partial={false}
          />
          {!(preview.loading || preview.error || impact.loading || impact.error || error) && (
            <div className="party-impact">
              <section>
                <h4>{t('parties.whatChanges')}</h4>
                <p>{t('parties.forgetChanges')}</p>
              </section>
              <section>
                <h4>{t('parties.whatStays')}</h4>
                <p>{t('parties.forgetStays')}</p>
              </section>
            </div>
          )}
        </>
      )}
      <div className="party-actions">
        <Button disabled={busy} onClick={close} variant="outline">
          {t('parties.cancel')}
        </Button>
        <Button
          disabled={
            busy ||
            stale ||
            !preview.data ||
            impact.loading ||
            preview.loading ||
            !!preview.error ||
            !!error ||
            !!impact.error
          }
          onClick={() => void forget()}
          variant="destructive"
        >
          {t('parties.confirmForget')}
        </Button>
      </div>
    </PartyDialog>
  )
}

interface MaintenanceProps {
  revision: number
  onRevision: (revision: number) => void
  close: () => void
}

export function PartyUnavailable({
  partyId,
  revision,
  close,
  onForget
}: Omit<MaintenanceProps, 'onRevision'> & { partyId: string; onForget?: (tile: Tile) => void }) {
  const { t } = useTranslation()
  const rows = usePartyPages(partyId, revision, async (cursor) =>
    (await partyClient())['Parties.Unavailable']({
      partyId,
      ...(cursor ? { cursor } : {}),
      limit: 24
    })
  )
  return (
    <PartyDialog
      close={close}
      description={t('parties.unavailableHelp')}
      title={t('parties.unavailableFiles')}
    >
      <PartyError code={rows.error} retry={rows.retry} />
      {rows.data?.rows.length === 0 && (
        <EmptyPartyView>{t('parties.noUnavailable')}</EmptyPartyView>
      )}
      <ul className="party-settings-list">
        {rows.data?.rows.map((item) => (
          <li key={item.id}>
            <TileLabel item={item} />
            <Button
              disabled={!(onForget && item.verified) || rows.loading}
              onClick={() => onForget?.(item)}
              size="sm"
              variant="outline"
            >
              {t('parties.forget')}
            </Button>
          </li>
        ))}
      </ul>
      <PartyPageFooter loading={rows.loading} more={rows.more} page={rows.data} />
    </PartyDialog>
  )
}

export function PartyExclusions({
  partyId,
  revision,
  onRevision,
  close
}: MaintenanceProps & { partyId: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const rows = usePartyPages(partyId, revision, async (cursor) =>
    (await partyClient())['Parties.Exclusions']({
      partyId,
      ...(cursor ? { cursor } : {}),
      limit: 24
    })
  )
  const restore = async (item: Tile) => {
    setBusy(true)
    setError(undefined)
    const identity = { partyId, itemId: item.id, version: item.version }
    try {
      const api = await partyClient()
      const verified = item.verified ? item : await api['Parties.Verify'](identity)
      const delta = await api['Parties.SetExcluded']({
        partyId,
        itemId: verified.id,
        version: verified.version,
        excluded: false
      })
      onRevision(delta.revision)
    } catch (reason) {
      setError(failureCode(reason))
      rows.retry()
    } finally {
      setBusy(false)
    }
  }
  return (
    <PartyDialog
      close={close}
      description={t('parties.exclusionHelp')}
      title={t('parties.exclusions')}
    >
      <PartyError code={error ?? rows.error} retry={rows.retry} />
      {rows.data?.rows.length === 0 && <EmptyPartyView>{t('parties.noExclusions')}</EmptyPartyView>}
      <ul className="party-settings-list">
        {rows.data?.rows.map((item) => (
          <li key={item.id}>
            <TilePreview item={item} />
            <TileLabel item={item} />
            <Button
              disabled={busy || rows.loading}
              onClick={() => void restore(item)}
              size="sm"
              variant="outline"
            >
              {t('parties.restoreItem')}
            </Button>
          </li>
        ))}
      </ul>
      <PartyPageFooter loading={rows.loading} more={rows.more} page={rows.data} />
    </PartyDialog>
  )
}

type RecoveryAction = Request<'Recovery'>['action']

export function PartyMaintenance({
  status,
  statusError,
  revision,
  onRevision,
  onStatus,
  close
}: MaintenanceProps & {
  status?: Status
  statusError?: FailureCode
  onStatus: (status: Status) => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [restore, setRestore] = useState(false)
  const [ignore, setIgnore] = useState<{ id: string; revision: number }>()
  const restoreTrigger = useRef<HTMLButtonElement>(null)
  const ignoreTrigger = useRef<HTMLButtonElement>(null)
  const [notice, setNotice] = useState('')
  const rows = usePartyPages('ignores', revision, async (cursor) =>
    (await partyClient())['Parties.ListIgnores']({ ...(cursor ? { cursor } : {}), limit: 24 })
  )
  const recover = async (action: RecoveryAction) => {
    setBusy(true)
    setError(undefined)
    setNotice('')
    try {
      const next = await (await partyClient())['Parties.Recovery']({ action })
      onStatus(next)
      if (action === 'restore') {
        setRestore(false)
      }
      rows.retry()
      setNotice(t(`parties.recoveryDone_${action}`))
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }
  const clear = async () => {
    if (!ignore) {
      return
    }
    setBusy(true)
    setError(undefined)
    setNotice('')
    try {
      const result = await (await partyClient())['Parties.ClearIgnore'](ignore)
      onRevision(result.revision)
      setIgnore(undefined)
      setNotice(t('parties.ignoreCleared'))
    } catch (reason) {
      setError(failureCode(reason))
      setIgnore(undefined)
      rows.retry()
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
      description={t('parties.maintenanceHelp')}
      title={t('parties.maintenance')}
    >
      <PartyError code={error ?? statusError} />
      {notice && (
        <p className="party-notice" role="status">
          {notice}
        </p>
      )}
      <section className="party-section">
        <h3>{t('parties.recovery')}</h3>
        <p className="party-muted">
          {t(status?.cleanup ? 'parties.cleanupHelp' : 'parties.backupHelp')}
        </p>
        <div className="party-row party-maintenance-tools">
          <Button
            disabled={busy || status?.cleanup === true || !!statusError}
            onClick={() => void recover('backup')}
            size="sm"
            variant="outline"
          >
            {t('parties.backup')}
          </Button>
          <Button
            aria-expanded={restore}
            disabled={busy || status?.backup === false || status?.cleanup === true}
            onClick={() => setRestore(!restore)}
            ref={restoreTrigger}
            size="sm"
            variant="outline"
          >
            {t('parties.restoreBackup')}
          </Button>
          <Button disabled={busy} onClick={() => void recover('retry')} size="sm" variant="outline">
            {t('parties.retryRecovery')}
          </Button>
        </div>
        {restore && (
          <div className="party-maintenance-confirm">
            <div className="party-impact">
              <section>
                <h4>{t('parties.whatChanges')}</h4>
                <p>{t('parties.restoreHelp')}</p>
              </section>
              <section>
                <h4>{t('parties.whatStays')}</h4>
                <p>{t('parties.restoreStays')}</p>
              </section>
            </div>
            <div className="party-actions">
              <Button
                disabled={busy}
                onClick={() => {
                  setRestore(false)
                  restoreTrigger.current?.focus()
                }}
                size="sm"
                variant="outline"
              >
                {t('parties.cancel')}
              </Button>
              <Button
                disabled={busy}
                onClick={() => void recover('restore')}
                size="sm"
                variant="destructive"
              >
                {t('parties.confirmRestore')}
              </Button>
            </div>
          </div>
        )}
      </section>
      <section className="party-section">
        <h3>{t('parties.ignores')}</h3>
        <p className="party-muted">{t('parties.ignoreHelp')}</p>
        <PartyError code={rows.error} retry={rows.retry} />
        {rows.data?.rows.length === 0 && <p className="party-muted">{t('parties.noIgnores')}</p>}
        <ul className="party-settings-list">
          {rows.data?.rows.map((row) => (
            <li key={row.id}>
              <code>{row.prefix}</code>
              <Button
                aria-expanded={ignore?.id === row.id}
                disabled={busy || rows.loading}
                onClick={(event) => {
                  if (ignore?.id === row.id) {
                    setIgnore(undefined)
                  } else if (rows.data) {
                    ignoreTrigger.current = event.currentTarget
                    setIgnore({ id: row.id, revision: rows.data.revision })
                  }
                }}
                size="sm"
                variant="outline"
              >
                {t('parties.clearIgnore')}
              </Button>
              {ignore?.id === row.id && (
                <div className="party-maintenance-confirm">
                  <div className="party-impact">
                    <section>
                      <h4>{t('parties.whatChanges')}</h4>
                      <p>{t('parties.clearIgnoreHelp')}</p>
                    </section>
                    <section>
                      <h4>{t('parties.whatStays')}</h4>
                      <p>{t('parties.ignoreStays')}</p>
                    </section>
                  </div>
                  <div className="party-actions">
                    <Button
                      disabled={busy}
                      onClick={() => {
                        setIgnore(undefined)
                        ignoreTrigger.current?.focus()
                      }}
                      size="sm"
                      variant="outline"
                    >
                      {t('parties.cancel')}
                    </Button>
                    <Button disabled={busy} onClick={() => void clear()} size="sm">
                      {t('parties.confirmClearIgnore')}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        <PartyPageFooter loading={rows.loading} more={rows.more} page={rows.data} />
      </section>
    </PartyDialog>
  )
}
