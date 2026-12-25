import { setTimeout as delay } from 'node:timers/promises'

// Party reads, including previews that issue a token without changing the library.
export const PARTY_READ_TOOLS = [
  'get_party_status',
  'get_party_health',
  'list_party_download_batches',
  'preview_party_recovery',
  'find_parties',
  'get_party',
  'list_party_profiles',
  'resolve_party_accounts',
  'preview_party_accounts',
  'list_party_library',
  'list_party_appearances',
  'list_party_mapped_posts',
  'list_party_sources',
  'get_party_item_details',
  'get_party_media',
  'list_party_exclusions',
  'list_party_unavailable',
  'preview_party_forget',
  'list_party_ignores',
  'list_party_collections',
  'list_party_social_evidence',
  'get_party_curation',
  'preview_party_crop',
  'get_party_picture',
  'check_party_curation_quality',
  'get_party_folders',
  'get_map_queue'
]

const account = 'https://www.instagram.com/golden.party/'
const DIGEST = /"digest":"[0-9a-f]{64}"/g

/**
 * Curation digests hash the snapshot, which includes the generated party ID, so each run
 * gets a new one. Replace them in the structured result and in its JSON text copy.
 */
export function normalizePartyDigests(value) {
  return JSON.parse(
    JSON.stringify(value, (key, entry) => {
      if (key === 'digest' && typeof entry === 'string' && /^[0-9a-f]{64}$/.test(entry)) {
        return '<digest>'
      }
      return typeof entry === 'string' ? entry.replace(DIGEST, '"digest":"<digest>"') : entry
    })
  )
}

/** Wait for the current scan so revisions and counts do not depend on timing. */
async function settle(mcp) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const status = (await mcp('get_party_status')).result?.structuredContent?.result
    if (status && !status.scanning && status.pending === 0) {
      return
    }
    await delay(250)
  }
  throw new Error('Parties scan did not settle')
}

/**
 * Create a party, link an account with the two-step preview/apply flow and read every Party
 * view for it. Unknown items and invalid input record the answers an agent gets back.
 */
export async function runPartyCases({ mcp, call }) {
  await settle(mcp)
  await call('default', 'get_party_status')
  await call('invalid-extra-property', 'get_party_status', { unexpected: true })
  await call('empty', 'find_parties')
  const emptyScope = { partyId: 'golden-unknown' }
  await call('empty', 'get_party_health', emptyScope)
  const recovery = await call('empty', 'preview_party_recovery', emptyScope)
  if (typeof recovery?.token !== 'string' || recovery.eligible !== 0) {
    throw new Error('Expected an empty recovery preview for the synthetic scope')
  }
  await call('empty', 'apply_party_recovery', { token: recovery.token })
  await call('replay', 'apply_party_recovery', { token: recovery.token })
  await runPartyDownloadCases(call)
  await call('invalid-limit', 'find_parties', { limit: 500 })

  const create = { name: 'Golden Party', kind: 'person', requestId: 'golden-party' }
  const party = await call('person', 'create_party', create)
  await call('replay', 'create_party', create)
  await call('invalid-kind', 'create_party', { ...create, kind: 'robot' })
  const partyId = party?.id
  if (typeof partyId !== 'string') {
    throw new Error('create_party did not return a party id')
  }
  await call('default', 'get_party', { partyId })
  await call('unknown', 'get_party', { partyId: 'golden-unknown' })
  await call('default', 'get_party_picture', { partyId })
  await call('search', 'find_parties', { search: 'Golden' })

  await call('default', 'resolve_party_accounts', { urls: [account, 'file:///private'] })
  const preview = await call('link', 'preview_party_accounts', {
    partyId,
    action: 'link',
    urls: [account]
  })
  if (typeof preview?.token !== 'string') {
    throw new Error('preview_party_accounts did not return a token')
  }
  await call('link', 'apply_party_accounts', { token: preview.token })
  await call('replay', 'apply_party_accounts', { token: preview.token })
  await call('unknown-token', 'apply_party_accounts', { token: 'golden-unknown' })
  const profiles = await call('party', 'list_party_profiles', { partyId })
  await call('linked', 'resolve_party_accounts', { urls: [account] })
  await call('linked', 'get_party', { partyId })
  const accountId = profiles?.rows?.[0]?.accountId
  if (typeof accountId !== 'string') {
    throw new Error('list_party_profiles did not return the linked account')
  }

  const scoped = { partyId }
  await call('default', 'list_party_library', scoped)
  await call('images', 'list_party_library', { ...scoped, kind: 'image', accountId })
  await call('default', 'list_party_appearances', scoped)
  await call('default', 'list_party_mapped_posts', { ...scoped, accountId })
  await call('default', 'list_party_sources', scoped)
  await call('default', 'list_party_exclusions', scoped)
  await call('default', 'list_party_unavailable', scoped)
  await call('default', 'list_party_collections', scoped)
  await call('default', 'list_party_social_evidence', { ...scoped, section: 'posts' })
  await call('default', 'list_party_ignores')
  const curation = await call('default', 'get_party_curation', scoped)
  await call('default', 'check_party_curation_quality', scoped)

  const item = { partyId, itemId: 'golden-unknown' }
  await call('unknown', 'get_party_item_details', { ...item, section: 'sources' })
  await call('unknown', 'get_party_media', { ...item, version: 0 })
  await call('unknown', 'preview_party_forget', { ...item, version: 0 })
  await call('unknown', 'preview_party_crop', {
    partyId,
    generation: curation?.generation ?? 0,
    revision: curation?.revision ?? 0,
    itemId: 'golden-unknown',
    crop: { left: 0, top: 0, right: 100, bottom: 100 }
  })
  await call('invalid-crop', 'preview_party_crop', {
    partyId,
    generation: 0,
    revision: 0,
    itemId: 'golden-unknown',
    crop: { left: 50, top: 0, right: 50, bottom: 100 }
  })
  await runPartyFolderCases(call, partyId)
  await call('idle', 'get_map_queue')
  await call('unknown-run', 'control_map_queue', { action: 'cancel', runId: 'golden-unknown' })
  await settle(mcp)
  await call('after-journey', 'get_party_status')
}

/** Give the party a folder of its own, read it back and return to the general folder. */
async function runPartyFolderCases(call, partyId) {
  const folders = await call('default', 'get_party_folders', { partyId })
  await call('unknown', 'get_party_folders', { partyId: 'golden-unknown' })
  if (typeof folders?.general !== 'string') {
    throw new Error('get_party_folders did not return the general folder')
  }
  await call('relative', 'set_party_folder', { partyId, action: 'set', directory: 'golden-party' })
  await call('set', 'set_party_folder', {
    partyId,
    action: 'set',
    directory: `${folders.general}/golden-party`
  })
  await call('set', 'get_party_folders', { partyId })
  await call('clear', 'set_party_folder', { partyId, action: 'clear' })
}

/** Exercise batch admission only after verifying the synthetic preview is empty. */
export async function runPartyDownloadCases(call) {
  const emptyScope = { partyId: 'golden-unknown' }
  const downloads = await call('empty', 'preview_party_downloads', {
    partyIds: [emptyScope.partyId],
    accountIds: [],
    listings: [],
    policy: 'all',
    media: 'all'
  })
  if (typeof downloads?.token !== 'string' || downloads.eligible !== 0) {
    throw new Error('Expected an empty download preview for the synthetic scope')
  }
  await call('empty', 'list_party_download_batches', emptyScope)
  const batch = await call('empty', 'start_party_downloads', { token: downloads.token })
  if (typeof batch?.id !== 'string' || batch.total !== 0 || batch.phase !== 'complete') {
    throw new Error('Expected a completed empty download batch')
  }
  await call('replay', 'start_party_downloads', { token: downloads.token })
  await call('complete', 'control_party_downloads', { id: batch.id, action: 'pause' })
}
