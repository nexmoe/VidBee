import { Camera } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode, Request, Summary } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { partyClient } from '../../runtime/PartyClient.entry'
import { PartyDialog } from './PartyMaintenance'
import { failureCode, fileName, usePartyPages } from './PartyQueries'
import { PartyCover, PartyError, PartyPageFooter, TilePreview } from './PartyUI'

export function PartyPortrait({
  party,
  revision,
  onRevision
}: {
  party: Summary
  revision: number
  onRevision: (revision: number) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        aria-label={t('parties.profilePicture')}
        className="party-portrait-button"
        onClick={() => setOpen(true)}
        title={t('parties.profilePicture')}
        type="button"
      >
        <PartyCover cover={party.cover} name={party.name} portrait={party.portrait} />
        <span aria-hidden="true" className="party-portrait-camera">
          <Camera size={14} />
        </span>
      </button>
      {open && (
        <PortraitPicker
          close={() => setOpen(false)}
          onRevision={onRevision}
          party={party}
          revision={revision}
        />
      )}
    </>
  )
}

function PortraitPicker({
  close,
  onRevision,
  party,
  revision
}: {
  close: () => void
  onRevision: (revision: number) => void
  party: Summary
  revision: number
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const photos = usePartyPages(party.id, revision, async (cursor) =>
    (await partyClient())['Parties.Library']({
      partyId: party.id,
      kind: 'image',
      limit: 24,
      ...(cursor === undefined ? {} : { cursor })
    })
  )
  const save = async (input: Request<'SetPortrait'>) => {
    setBusy(true)
    setError(undefined)
    try {
      const changed = await (await partyClient())['Parties.SetPortrait'](input)
      if (changed) {
        onRevision(changed.revision)
        close()
      }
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
      description={t('parties.profilePictureDescription')}
      title={`${t('parties.profilePicture')} · ${party.name}`}
    >
      <div className="party-row">
        <Button disabled={busy} onClick={() => void save({ partyId: party.id, action: 'file' })}>
          {t('parties.chooseProfilePictureFile')}
        </Button>
        {party.portrait && (
          <Button
            disabled={busy}
            onClick={() => void save({ partyId: party.id, action: 'remove' })}
            variant="outline"
          >
            {t('parties.removeProfilePicture')}
          </Button>
        )}
      </div>
      <PartyError code={error} />
      <PartyError code={photos.error} retry={photos.retry} />
      {photos.loading && !photos.data && <p role="status">{t('parties.loading')}</p>}
      {photos.data?.rows.length === 0 && <p>{t('parties.noProfilePictures')}</p>}
      <ul className="party-gallery party-portrait-options">
        {photos.data?.rows.map((photo) => {
          const name = fileName(photo.path)
          return (
            <li key={photo.id}>
              <button
                aria-label={t('parties.useProfilePicture', { name })}
                className="party-tile"
                disabled={busy || photos.loading}
                onClick={() =>
                  void save({
                    partyId: party.id,
                    action: 'library',
                    itemId: photo.id,
                    version: photo.version
                  })
                }
                type="button"
              >
                <TilePreview item={photo} />
                <span className="party-tile-label">
                  <strong title={name}>{name}</strong>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <PartyPageFooter loading={photos.loading} more={photos.more} page={photos.data} />
    </PartyDialog>
  )
}
