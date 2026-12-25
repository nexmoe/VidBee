import { describe, expect, it } from '@effect/vitest'
import * as HashSet from 'effect/HashSet'
import {
  accountDraftUrls,
  canApplyAccountPreview,
  canPreviewAccountUrls,
  selectedSourceVersions
} from '../src/renderer/src/pages/parties/PartyAccounts.model.js'
import {
  historyPartyProfile,
  isPartyShortcut,
  subscriptionPartyProfile,
  validatePartyLinkSearch
} from '../src/renderer/src/pages/parties/PartyShortcuts.model.js'
import type {
  AccountDraft,
  AccountPreview,
  Association,
  Profile
} from '../src/shared/Parties.model.js'

const instagram = 'https://www.instagram.com/northline/'
const holder = { id: 'other', name: 'Northline', kind: 'collective' } as const
const profile: Profile = {
  standing: 'live',
  account: 'northline',
  accountId: 'instagram:northline',
  site: 'instagram',
  url: instagram,
  state: 'unclaimed',
  owner: null,
  files: 2,
  posts: 1
}
const link: AccountDraft = { action: 'link', partyId: 'rei', urls: [instagram] }
const preview: AccountPreview = {
  token: 'preview',
  revision: 3,
  rows: [profile],
  files: 2,
  posts: 1,
  uncertain: 1,
  gained: 2,
  existing: 0,
  lost: 0,
  retainedByAccount: 0,
  retainedByAppearance: 0,
  changes: 1
}

describe('Parties account controls', () => {
  it('keeps invalid URLs editable and respects the batch request bounds', () => {
    expect(accountDraftUrls(` \n${instagram}\tbad-address  ${instagram}\r\n`)).toEqual([
      instagram,
      'bad-address'
    ])
    expect(canPreviewAccountUrls([])).toBe(false)
    expect(canPreviewAccountUrls([instagram, 'bad-address'])).toBe(true)
    expect(canPreviewAccountUrls(['x'.repeat(2049)])).toBe(false)
    expect(canPreviewAccountUrls(Array.from({ length: 101 }, (_, index) => String(index)))).toBe(
      false
    )
  })

  it('requires a fresh token and an explicit transfer for claims held by another party', () => {
    const claimed = { ...preview, rows: [{ ...profile, state: 'claimed' as const, owner: holder }] }
    expect(canApplyAccountPreview(link, preview, 2)).toBe(true)
    expect(canApplyAccountPreview(link, preview, 3)).toBe(true)
    expect(canApplyAccountPreview(link, preview, 4)).toBe(false)
    expect(canApplyAccountPreview(link, { ...preview, token: null }, 3)).toBe(false)
    expect(canApplyAccountPreview(link, claimed, 3)).toBe(false)
    expect(
      canApplyAccountPreview(
        link,
        {
          ...claimed,
          rows: [{ ...profile, state: 'duplicate', owner: holder }]
        },
        3
      )
    ).toBe(false)
    expect(
      canApplyAccountPreview(
        { action: 'transfer', partyId: 'rei', accountId: 'instagram:northline' },
        claimed,
        3
      )
    ).toBe(true)
  })

  it('sends only explicitly selected current-page source IDs and versions', () => {
    const row: Association = {
      id: 'source-3',
      accountId: 'instagram:northline',
      account: 'northline',
      site: 'instagram',
      post: 'post-a',
      path: '/synthetic/file.jpg',
      listing: 'tagged',
      reason: 'saved listing',
      state: 'uncertain',
      version: 5
    }
    expect(
      selectedSourceVersions(
        [row, { ...row, id: 'source-4', version: 2 }],
        HashSet.fromIterable(['source-3', 'removed'])
      )
    ).toEqual([{ id: 'source-3', version: 5 }])
  })
})

describe('Parties profile shortcuts', () => {
  it('sanitizes route search to a supported profile URL', () => {
    expect(
      validatePartyLinkSearch({
        link: 'https://instagram.com/Northline/?utm_source=ignored#fragment',
        extra: true
      })
    ).toEqual({ link: instagram })
    for (const link of [
      'https://instagram.com/p/C123/',
      'https://name:secret@instagram.com/northline/',
      'https://x.com/i',
      'https://redgifs.com/watch/sample',
      'https://onlyfans.com/my/chats/chat/10',
      'javascript:alert(1)',
      [instagram]
    ]) {
      expect(validatePartyLinkSearch({ link })).toEqual({})
    }
  })

  it('uses identifiable Home sources and excludes feed or ambiguous inputs', () => {
    expect(historyPartyProfile(instagram)).toBe(instagram)
    expect(historyPartyProfile('https://instagram.com/northline/reel/C123/')).toBe(instagram)
    expect(historyPartyProfile('https://instagram.com/reel/C123/')).toBeUndefined()
    expect(historyPartyProfile('https://x.com/i/web/status/123')).toBeUndefined()
    expect(historyPartyProfile(instagram, 'subscription')).toBeUndefined()
    expect(subscriptionPartyProfile('feed', instagram)).toBeUndefined()
    expect(subscriptionPartyProfile('profile', instagram)).toBe(instagram)
    expect(subscriptionPartyProfile('profile', 'https://instagram.com/p/C123/')).toBeUndefined()
  })

  it('offers actions only for a resolved owner or an unclaimed account', () => {
    expect(isPartyShortcut(profile)).toBe(true)
    expect(isPartyShortcut({ ...profile, state: 'claimed', owner: holder })).toBe(true)
    expect(isPartyShortcut({ ...profile, state: 'claimed' })).toBe(false)
    expect(isPartyShortcut({ ...profile, state: 'ambiguous', owner: holder })).toBe(false)
    expect(isPartyShortcut({ ...profile, state: 'invalid' })).toBe(false)
  })
})
