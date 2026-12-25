import { Button } from '@vidbee/ui/components/ui/button'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PartyFolders } from '../../../../shared/PartyFolders.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { failureCode, usePartyQuery } from './PartyQueries'

/**
 * Read where new downloads of a party go, again after each library or folder change. Both counts only rise,
 * so their sum changes with either.
 */
export const usePartyFolders = (partyId: string, revision: number, changes: number) =>
  usePartyQuery(partyId, revision + changes, async () => {
    const client = await partyClient()
    return client['Parties.Folders']({ partyId })
  })

/** Show and change the download folder of a party, or of one linked account. */
export function PartyFolder({
  partyId,
  account,
  folders,
  disabled = false,
  onChanged
}: {
  partyId: string
  account?: { readonly id: string; readonly label: string }
  folders: PartyFolders
  disabled?: boolean
  onChanged: (moved: boolean) => void
}) {
  const { t } = useTranslation()
  const hint = useId()
  const [moveExisting, setMoveExisting] = useState(false)
  const [busy, setBusy] = useState<'choose' | 'clear' | false>(false)
  const [outcome, setOutcome] = useState<{ readonly text: string; readonly problem: boolean }>()
  const choose = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  // The folder dialog and a finished change both leave a button that was disabled or removed.
  useLayoutEffect(() => {
    if (busy || !restore.current) {
      return
    }
    restore.current = false
    const button = choose.current
    const focused = document.activeElement
    if (focused === document.body || focused === button?.closest('[role="dialog"]')) {
      button?.focus()
    }
  }, [busy])

  const own = account
    ? folders.accounts.find(({ accountId }) => accountId === account.id)?.directory
    : folders.directory
  const inherited = folders.directory && account ? 'party' : 'general'

  const change = async (action: 'choose' | 'clear') => {
    setBusy(action)
    setOutcome(undefined)
    restore.current = true
    const target = { partyId, ...(account ? { accountId: account.id } : {}) }
    try {
      const client = await partyClient()
      const result = await client['Parties.SetFolder'](
        action === 'choose' ? { ...target, action, moveExisting } : { ...target, action }
      )
      if (!result.cancelled) {
        const text = [
          t(
            action === 'clear'
              ? 'partyFolders.cleared'
              : moveExisting
                ? 'parties.moveDone'
                : 'partyFolders.saved',
            { count: result.moved }
          ),
          ...(result.kept ? [t('partyFolders.kept', { count: result.kept })] : []),
          ...(result.incomplete ? [t('parties.moveIncomplete', { count: result.incomplete })] : [])
        ].join(' ')
        setOutcome({ text, problem: Boolean(result.incomplete) })
        onChanged(result.moved > 0)
      }
    } catch (error) {
      setOutcome({ text: t(`parties.error_${failureCode(error)}`), problem: true })
      // The folder can be saved before moving the files fails.
      onChanged(moveExisting)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="party-folder">
      <summary>
        {t('partyFolders.title')}
        {account && <span className="sr-only"> · {account.label}</span>}
        {' · '}
        {own ? <bdi dir="ltr">{own}</bdi> : <span>{t(`partyFolders.${inherited}`)}</span>}
      </summary>
      <fieldset
        aria-busy={Boolean(busy)}
        aria-describedby={hint}
        aria-label={
          account ? `${t('partyFolders.title')} · ${account.label}` : t('partyFolders.title')
        }
      >
        <p className="party-muted" id={hint}>
          {!own && (
            <>
              <bdi dir="ltr">{folders.directory ?? folders.general}</bdi>
              <br />
            </>
          )}
          {t(account ? 'partyFolders.accountHint' : 'partyFolders.partyHint')}
        </p>
        <div className="party-row">
          <Button
            disabled={Boolean(busy) || disabled}
            onClick={() => void change('choose')}
            ref={choose}
            size="sm"
            variant="outline"
          >
            {t('partyFolders.choose')}
          </Button>
          {own && (
            <Button
              disabled={Boolean(busy) || disabled}
              onClick={() => void change('clear')}
              size="sm"
              variant="ghost"
            >
              {t(inherited === 'party' ? 'partyFolders.useParty' : 'partyFolders.useGeneral')}
            </Button>
          )}
          <label className="party-check">
            <input
              checked={moveExisting}
              disabled={Boolean(busy) || disabled}
              onChange={(event) => setMoveExisting(event.currentTarget.checked)}
              type="checkbox"
            />
            {t(account ? 'partyFolders.moveAccount' : 'partyFolders.moveParty')}
          </label>
        </div>
        {busy === 'choose' && moveExisting && (
          <p className="party-notice" role="status">
            {t('parties.moving')}
          </p>
        )}
        {outcome && (
          <p className="party-notice" role={outcome.problem ? 'alert' : 'status'}>
            {outcome.text}
          </p>
        )}
      </fieldset>
    </details>
  )
}
