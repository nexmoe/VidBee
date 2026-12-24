import { ContextMenuItem } from '@vidbee/ui/components/ui/context-menu'
import { atom, useSetAtom } from 'jotai'
import { UsersRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/** Download IDs waiting for a party choice. Every screen opens the same dialog through this value. */
export const partyLinkRequestAtom = atom<readonly string[] | null>(null)

export function PartyLinkItem({ taskIds }: { taskIds: readonly string[] }) {
  const { t } = useTranslation()
  const request = useSetAtom(partyLinkRequestAtom)
  return (
    <ContextMenuItem disabled={taskIds.length === 0} onSelect={() => request(taskIds)}>
      <UsersRound aria-hidden="true" className="size-4" />
      {t('partyMedia.link')}
    </ContextMenuItem>
  )
}
