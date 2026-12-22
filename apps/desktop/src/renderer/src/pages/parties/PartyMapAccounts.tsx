import { Button } from '@vidbee/ui/components/ui/button'
import * as MutableHashSet from 'effect/MutableHashSet'
import { useTranslation } from 'react-i18next'
import { MapAutoDownloadToggle } from '../../components/download/MapAutoDownloadToggle'
import { ProfileMapBatchStatus } from '../../components/download/ProfileMapBatchStatus'
import {
  profileMapBusy,
  profileMapQueue,
  useProfileMapQueue
} from '../../lib/batch-profile-mapping'
import type { MapAccount } from '../../lib/profile-map-queue'
import { partyClient } from '../../runtime/PartyClient.entry'
import { partySite } from './PartyUI'

/** Snapshot the linked accounts through the same paged route as Manage accounts. */
export async function loadLinkedMapAccounts(partyId: string, signal: AbortSignal) {
  const client = await partyClient()
  const accounts: MapAccount[] = []
  const seen = MutableHashSet.empty<string>()
  let cursor: string | null = null
  do {
    signal.throwIfAborted()
    const page = await client['Parties.Profiles']({
      partyId,
      limit: 100,
      ...(cursor ? { cursor } : {})
    })
    for (const row of page.rows) {
      if (!MutableHashSet.has(seen, row.url)) {
        MutableHashSet.add(seen, row.url)
        accounts.push({ url: row.url, label: `${row.account} · ${partySite(row.site)}` })
      }
    }
    cursor = page.next
  } while (cursor)
  signal.throwIfAborted()
  return accounts
}

export function PartyMapAccounts({ partyId, disabled }: { partyId: string; disabled: boolean }) {
  const { t } = useTranslation()
  const state = useProfileMapQueue()
  const scope = `party:${partyId}`
  const mapLinked = () =>
    profileMapQueue.start(scope, (signal) => loadLinkedMapAccounts(partyId, signal))
  return (
    <div className="space-y-2">
      <div className="party-row party-between">
        <Button disabled={disabled || profileMapBusy(state)} onClick={mapLinked} variant="outline">
          {t('profileMapBatch.mapLinked')}
        </Button>
        <MapAutoDownloadToggle />
      </div>
      <ProfileMapBatchStatus scope={scope} />
    </div>
  )
}
