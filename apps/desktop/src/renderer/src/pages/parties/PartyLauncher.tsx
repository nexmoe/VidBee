import { partyProfileLink } from './PartyShortcuts.model'

/** Open the existing mapper from an explicit profile action in any desktop page. */
export function openPartyProfile(url: string): void {
  const profileUrl = partyProfileLink(url)
  if (profileUrl) {
    window.dispatchEvent(new CustomEvent('vidbee:open-profile-mapper', { detail: profileUrl }))
  }
}
