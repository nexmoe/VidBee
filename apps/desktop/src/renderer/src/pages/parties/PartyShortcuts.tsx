import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@vidbee/ui/components/ui/button'
import { ContextMenuItem } from '@vidbee/ui/components/ui/context-menu'
import * as A from 'effect/Array'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { UsersRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Profile } from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { usePartyQuery } from './PartyQueries'
import { isPartyShortcut } from './PartyShortcuts.model'

/** A history-only user has no separate library to preserve. */
export function PartyHistoryNotice() {
  const { t } = useTranslation()
  const library = usePartyQuery('history-notice', 0, async () =>
    (await partyClient())['Parties.Find']({ limit: 1 })
  )
  return library.data?.rows.length || library.error ? (
    <p className="text-muted-foreground text-sm">{t('partyAccounts.historyNotice')}</p>
  ) : null
}

/** Resolve each distinct visible profile in bounded local batches. */
export function usePartyShortcuts(values: ReadonlyArray<string | undefined>) {
  const key = JSON.stringify(A.dedupe(values.filter((value) => value !== undefined)).sort())
  const [resolved, setResolved] = useState<{
    key: string
    profiles: MutableHashMap.MutableHashMap<string, Profile>
  }>()
  useEffect(() => {
    const urls: string[] = JSON.parse(key)
    if (urls.length === 0) {
      return
    }
    let active = true
    const load = async () => {
      const client = await partyClient()
      const profiles = MutableHashMap.empty<string, Profile>()
      for (let offset = 0; offset < urls.length && active; offset += 100) {
        const rows = await client['Parties.ResolveAccounts']({
          urls: urls.slice(offset, offset + 100)
        })
        for (const row of rows) {
          if (isPartyShortcut(row)) {
            MutableHashMap.set(profiles, row.url, row)
          }
        }
      }
      if (active) {
        setResolved({ key, profiles })
      }
    }
    void load().catch(() => {
      if (active) {
        setResolved(undefined)
      }
    })
    return () => {
      active = false
    }
  }, [key])
  return resolved?.key === key
    ? { get: (url: string) => Option.getOrUndefined(MutableHashMap.get(resolved.profiles, url)) }
    : undefined
}

export function PartyShortcutItem({ profile }: { profile: Profile }) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  return (
    <ContextMenuItem
      onSelect={() => {
        if (profile.owner) {
          void navigate({ to: '/parties/$partyId', params: { partyId: profile.owner.id } })
        } else {
          void navigate({ to: '/parties', search: { link: profile.url } })
        }
      }}
    >
      <UsersRound aria-hidden="true" className="size-4" />
      {profile.owner
        ? t('partyAccounts.openParty', {
            account: profile.account,
            site: profile.site,
            name: profile.owner.name
          })
        : t('partyAccounts.linkToParty', { account: profile.account, site: profile.site })}
    </ContextMenuItem>
  )
}

/** A keyboard-accessible shortcut for a collapsed group or selected subscription. */
export function PartyShortcutButton({ profile }: { profile: Profile }) {
  const { t } = useTranslation()
  const label = profile.owner
    ? t('partyAccounts.openParty', {
        account: profile.account,
        site: profile.site,
        name: profile.owner.name
      })
    : t('partyAccounts.linkToParty', { account: profile.account, site: profile.site })
  return (
    <Button aria-label={label} asChild size="icon" title={label} variant="ghost">
      {profile.owner ? (
        <Link params={{ partyId: profile.owner.id }} to="/parties/$partyId">
          <UsersRound aria-hidden="true" />
        </Link>
      ) : (
        <Link search={{ link: profile.url }} to="/parties">
          <UsersRound aria-hidden="true" />
        </Link>
      )}
    </Button>
  )
}
