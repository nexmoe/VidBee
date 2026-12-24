import { useAtom } from 'jotai'
import { lazy, Suspense } from 'react'
import { partyLinkRequestAtom } from './PartyLinkItem'

const PartyLinkDialog = lazy(() =>
  import('./PartyLinkDialog').then((module) => ({ default: module.PartyLinkDialog }))
)

/** Mounted once in the app frame so a closing menu cannot unmount the dialog it opened. */
export function PartyLinkHost() {
  const [request, setRequest] = useAtom(partyLinkRequestAtom)
  return request?.length ? (
    <Suspense>
      <PartyLinkDialog close={() => setRequest(null)} taskIds={request} />
    </Suspense>
  ) : null
}
