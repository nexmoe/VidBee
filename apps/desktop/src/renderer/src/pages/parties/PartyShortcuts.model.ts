import type { Profile } from '../../../../shared/Parties.model'
import {
  parsePartyPost,
  parsePartyProfile,
  profileForAccount
} from '../../../../shared/PartySourceUrls.model'

/** Strip incidental URL data before putting a profile in the route or an RPC payload. */
export const partyProfileLink = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= 2048
    ? parsePartyProfile(value.trim())?.url
    : undefined

export const validatePartyLinkSearch = (search: Record<string, unknown>): { link?: string } => {
  const link = partyProfileLink(search.link)
  return link === undefined ? {} : { link }
}

/** Use the actual source URL, including an explicit author on a post when available. */
export const historyPartyProfile = (
  value: string | null | undefined,
  origin?: string
): string | undefined => {
  if (origin === 'subscription' || !value || value.length > 2048) {
    return undefined
  }
  const direct = partyProfileLink(value)
  if (direct) {
    return direct
  }
  const post = parsePartyPost(value)
  return post?.author
    ? profileForAccount({ site: post.site, account: post.author })?.url
    : undefined
}

export const subscriptionPartyProfile = (sourceKind: string, sourceUrl: unknown) =>
  sourceKind === 'profile' ? partyProfileLink(sourceUrl) : undefined

export const isPartyShortcut = (profile: Profile) =>
  (profile.state === 'unclaimed' && profile.owner === null) ||
  (profile.state === 'claimed' && profile.owner !== null)

/** A failed or cancelled download has no file to link. Retrying it makes it linkable again. */
export const canLinkToParty = ({ status }: { status: string }): boolean =>
  status !== 'error' && status !== 'cancelled'
