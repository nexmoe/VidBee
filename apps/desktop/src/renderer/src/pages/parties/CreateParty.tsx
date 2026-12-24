import { type FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode, Party, PartyKind } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { PartyDialog } from './PartyMaintenance'
import { failureCode } from './PartyQueries'
import { PartyError } from './PartyUI'

const partyKinds = ['person', 'organization', 'collective'] as const

/** Create a party. The saved request ID makes a retry safe after a lost reply. */
export function CreateParty({
  close,
  created,
  initialName = '',
  link
}: {
  close: () => void
  created: (party: Party) => void
  initialName?: string
  link?: string
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(initialName)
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
