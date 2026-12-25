import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { beforeEach, describe, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  operations: {} as Record<string, ReturnType<typeof vi.fn>>,
  engine: {
    getSocialProfile: vi.fn(),
    mapSocialProfile: vi.fn(),
    onlyFansProfileCommand: vi.fn(),
    fanslyProfileCommand: vi.fn(),
    inspectInstagramProfile: vi.fn()
  }
}))
vi.mock('../src/main/lib/download-facade', () => ({ downloadEngine: mocks.engine }))
vi.mock('../src/main/lib/parties/PartyOperations', async () => {
  const { requests } = await import('../src/shared/Parties.model')
  const { succeed } = await import('effect/Effect')
  const { emptyDashboard, emptyHealth } = await import('./mcp-party-fixtures')
  const answers: Record<string, unknown> = {
    Curate: emptyDashboard,
    Health: emptyHealth,
    PreviewCrop: { image: '', rendered: { width: 0, height: 0, light: 0, detail: 0 } }
  }
  for (const method of Object.keys(requests)) {
    mocks.operations[method] = vi.fn(() => succeed(answers[method] ?? { rows: [], next: null }))
  }
  return { partyOperations: mocks.operations }
})

import { PartyChosenPath } from '../src/main/lib/parties/PartyChosenPath'
import { MCP_PARTY_CLIENT } from '../src/main/mcp/party-tool-runtime'
import { createMcpPartyTools } from '../src/main/mcp/party-tools'
import { mcpToolResult } from '../src/main/mcp/tool'
import { PartyFailure, requests } from '../src/shared/Parties.model'
import { PartyRpcs } from '../src/shared/Parties.rpc'
import { emptyDashboard, emptyHealth, measured, training } from './mcp-party-fixtures'

const tools = createMcpPartyTools()
const toolNamed = (name: string) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool
}
const invoke = (name: string, input: unknown, signal = new AbortController().signal) =>
  toolNamed(name).execute(input, signal)
/** The JSON object an agent reads. */
const answer = async (name: string, input: unknown) =>
  mcpToolResult(await invoke(name, input)).structuredContent?.result as Record<string, unknown>
const fails = (method: string, code: PartyFailure['code']) =>
  mocks.operations[method].mockReturnValueOnce(Effect.fail(PartyFailure.make({ code })))
const picture = (text: string) => `data:image/jpeg;base64,${text}`
const downloadScope = {
  partyIds: ['p'],
  accountIds: ['a'],
  listings: ['posts'],
  policy: 'missing',
  media: 'video'
}
const digest = 'a'.repeat(64)
const crop = { left: 0, top: 0, right: 100, bottom: 100 }
const snapshot = { partyId: 'p', generation: 1, revision: 2 }
const item = { partyId: 'p', itemId: 'i', version: 3 }

/** A valid call for every Party tool, keyed by the RPC method it must reach. */
const calls: Record<string, readonly [string, unknown]> = {
  Status: ['get_party_status', {}],
  Refresh: ['refresh_parties', {}],
  Find: ['find_parties', { search: 'Rei', limit: 10 }],
  Get: ['get_party', { partyId: 'p' }],
  Create: ['create_party', { name: 'Rei', kind: 'person' }],
  Profiles: ['list_party_profiles', { partyId: 'p' }],
  ResolveAccounts: ['resolve_party_accounts', { urls: ['https://www.instagram.com/rei/'] }],
  PreviewAccounts: [
    'preview_party_accounts',
    { partyId: 'p', action: 'link', urls: ['https://www.instagram.com/rei/'] }
  ],
  ApplyAccounts: ['apply_party_accounts', { token: 't' }],
  Library: ['list_party_library', { partyId: 'p', kind: 'image' }],
  Appearances: ['list_party_appearances', { partyId: 'p' }],
  Mapped: ['list_party_mapped_posts', { partyId: 'p', missing: true }],
  Health: ['get_party_health', { state: 'partial', offset: 10, limit: 100 }],
  ScanHealth: ['scan_party_health', { action: 'start', partyId: 'p' }],
  PreviewRecovery: ['preview_party_recovery', { mappedId: 'm' }],
  ApplyRecovery: ['apply_party_recovery', { token: 't' }],
  PreviewDownloads: ['preview_party_downloads', downloadScope],
  StartDownloads: ['start_party_downloads', { token: 't' }],
  DownloadBatches: ['list_party_download_batches', { partyId: 'p' }],
  ControlDownloads: ['control_party_downloads', { id: 'b', action: 'pause' }],
  Sources: ['list_party_sources', { partyId: 'p' }],
  Details: ['get_party_item_details', { partyId: 'p', itemId: 'i', section: 'sources' }],
  OpenMedia: ['get_party_media', item],
  ResolveSources: [
    'resolve_party_sources',
    { partyId: 'p', action: 'attach', rows: [{ id: 'o', version: 1 }] }
  ],
  Verify: ['verify_party_item', item],
  Judge: [
    'judge_party_appearance',
    { ...item, targetId: 'q', verdict: 'appears', expected: 'unjudged', expectedVersion: 0 }
  ],
  SetReference: ['set_party_reference', { ...item, action: 'cover' }],
  SetExcluded: ['set_party_item_excluded', { ...item, excluded: true }],
  LinkMedia: ['link_party_media', { partyIds: ['p'], taskIds: ['t'], linked: true }],
  UnlinkMedia: ['unlink_party_item', item],
  Exclusions: ['list_party_exclusions', { partyId: 'p' }],
  Unavailable: ['list_party_unavailable', { partyId: 'p' }],
  PreviewForget: ['preview_party_forget', item],
  Forget: ['forget_party_item', { token: 't' }],
  ListIgnores: ['list_party_ignores', {}],
  ClearIgnore: ['clear_party_ignore', { id: 'x', revision: 1 }],
  Recovery: ['run_party_recovery', { action: 'backup' }],
  Collect: ['collect_party_account', { partyId: 'p', accountId: 'a', listings: ['posts'] }],
  Collections: ['list_party_collections', { partyId: 'p' }],
  CancelCollection: ['cancel_party_collection', { partyId: 'p', id: 'c' }],
  SocialEvidence: ['list_party_social_evidence', { partyId: 'p', section: 'comments' }],
  Curate: ['get_party_curation', { partyId: 'p' }],
  PreviewCrop: ['preview_party_crop', { ...snapshot, itemId: 'i', crop }],
  ExportGraph: ['export_party_graph', { destination: '/tmp/out/Parties.jsonld' }],
  RecoverPost: ['recover_party_post', { partyId: 'p', mappedId: 'm' }],
  MoveMedia: [
    'move_party_media',
    { partyId: 'p', scope: { accountId: 'a' }, directory: '/tmp/media' }
  ],
  SetPortrait: ['set_party_portrait', { partyId: 'p', source: 'remove' }],
  Folders: ['get_party_folders', { partyId: 'p' }],
  SetFolder: ['set_party_folder', { partyId: 'p', action: 'clear' }],
  AddLinks: ['add_party_links', { partyId: 'p', urls: ['https://x.com/rei/status/1'] }],
  MapQueue: ['get_map_queue', {}],
  ControlMapQueue: ['control_map_queue', { action: 'start', partyId: 'p' }]
}

beforeEach(() => {
  for (const operation of Object.values(mocks.operations)) {
    operation.mockClear()
  }
})

describe('Party MCP parity', () => {
  it('reaches every Parties RPC procedure through a tool', async () => {
    expect(Object.keys(calls).sort()).toEqual(Object.keys(requests).sort())
    expect([...PartyRpcs.requests.keys()].map((tag) => tag.replace('Parties.', '')).sort()).toEqual(
      Object.keys(requests).sort()
    )
    for (const [method, [tool, input]] of Object.entries(calls)) {
      await invoke(tool, input)
      expect(mocks.operations[method], `${tool} -> ${method}`).toHaveBeenCalledTimes(1)
      expect(mocks.operations[method].mock.calls[0][1]).toBe(MCP_PARTY_CLIENT)
    }
  })

  it('publishes object input schemas whose references all resolve', () => {
    for (const { definition } of tools) {
      const schema = definition.inputSchema as Record<string, unknown>
      expect(schema.type, definition.name).toBe('object')
      const defs = (schema.$defs ?? {}) as Record<string, unknown>
      const refs = JSON.stringify(schema).match(/"\$ref":"[^"]+"/g) ?? []
      for (const ref of refs) {
        const key = ref
          .slice(8, -1)
          .replace('#/$defs/', '')
          .replaceAll('~1', '/')
          .replaceAll('~0', '~')
        expect(defs[key], `${definition.name} ${ref}`).toBeDefined()
      }
    }
    expect(new Set(tools.map((tool) => tool.definition.name)).size).toBe(tools.length)
  })

  it('validates with the RPC schemas and rejects unknown keys before any call', async () => {
    await expect(invoke('find_parties', { limit: 500 })).rejects.toThrow()
    await expect(invoke('get_party', { partyId: 'p', extra: true })).rejects.toThrow()
    await expect(invoke('export_party_graph', { destination: 'relative.jsonld' })).rejects.toThrow(
      'Give an absolute path'
    )
    await expect(invoke('export_party_graph', { destination: '/tmp/graph.json' })).rejects.toThrow(
      'The file name must end in .jsonld'
    )
    expect(mocks.operations.Find).not.toHaveBeenCalled()
    expect(mocks.operations.Get).not.toHaveBeenCalled()
    expect(mocks.operations.ExportGraph).not.toHaveBeenCalled()
  })

  it('sets a party folder without the dialog of the window', async () => {
    let chosen: unknown
    mocks.operations.SetFolder.mockImplementation(() =>
      Effect.map(PartyChosenPath, (path) => {
        chosen = Option.getOrNull(path)
        return { moved: 0, cancelled: false }
      })
    )
    const account = { partyId: 'p', accountId: 'a' }
    await invoke('set_party_folder', { ...account, action: 'set', directory: '/tmp/northline' })
    expect(chosen).toBe('/tmp/northline')
    expect(mocks.operations.SetFolder).toHaveBeenLastCalledWith(
      { ...account, action: 'choose', moveExisting: false },
      MCP_PARTY_CLIENT
    )
    await invoke('set_party_folder', { ...account, action: 'clear' })
    expect(chosen).toBeNull()
    expect(mocks.operations.SetFolder).toHaveBeenLastCalledWith(
      { ...account, action: 'clear' },
      MCP_PARTY_CLIENT
    )
    mocks.operations.SetFolder.mockClear()
    for (const input of [
      { partyId: 'p', action: 'set' },
      { partyId: 'p', action: 'set', directory: 'northline' },
      { partyId: 'p', action: 'choose', directory: '/tmp/northline' },
      { partyId: 'p', action: 'clear', moveExisting: true },
      { partyId: 'p', action: 'clear', directory: '/tmp/northline' }
    ]) {
      await expect(invoke('set_party_folder', input)).rejects.toThrow()
    }
    expect(mocks.operations.SetFolder).not.toHaveBeenCalled()
  })

  it('explains a folder that cannot be used', async () => {
    mocks.operations.SetFolder.mockReturnValueOnce(
      Effect.fail(PartyFailure.make({ code: 'folder' }))
    )
    await expect(
      invoke('set_party_folder', { partyId: 'p', action: 'set', directory: '/tmp/northline' })
    ).rejects.toThrow(/folder/i)
  })

  it('refuses the folder of an account whose name another party holds too', async () => {
    const claimed = Effect.fail(
      PartyFailure.make({
        code: 'claimed',
        holder: { id: 'q', name: 'Southline', kind: 'person' }
      })
    )
    mocks.operations.SetFolder.mockReturnValueOnce(claimed)
    mocks.operations.MoveMedia.mockReturnValueOnce(claimed)
    const target = { partyId: 'p', directory: '/tmp/northline' }
    const attempts = [
      ['set_party_folder', { ...target, accountId: 'a', action: 'set' }],
      ['move_party_media', { ...target, scope: { accountId: 'a' } }]
    ] as const
    for (const [name, input] of attempts) {
      const text = await invoke(name, input).then(
        () => '',
        (error: Error) => error.message
      )
      expect(text).toMatch(/^Party claimed: .*another party.*same name/)
      // The general hint speaks of this account, but it is another one with the same name.
      expect(text).not.toContain('preview a transfer instead')
      expect(text).toContain('Holder: Southline (q).')
      expect(toolNamed(name).definition.description).toMatch(/refused.*another party.*same name/)
    }
  })

  it('names the count of folder changes in the status', async () => {
    mocks.operations.Status.mockReturnValueOnce(Effect.succeed({ revision: 4, folders: 2 }))
    expect(await answer('get_party_status', {})).toMatchObject({ revision: 4, folders: 2 })
    expect(toolNamed('get_party_status').definition.description).toMatch(
      /folders rises .*get_party_folders/
    )
  })

  it('marks the tool that downloads from the web', () => {
    const hint = (name: string) =>
      tools.find(({ definition }) => definition.name === name)?.definition.annotations
        ?.openWorldHint
    expect(hint('add_party_links')).toBe(true)
    expect(hint('set_party_folder')).toBe(false)
  })

  it('marks the queue control that reaches the sites and drops a saved run', () => {
    expect(toolNamed('control_map_queue').definition.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: true,
      destructiveHint: true
    })
    expect(toolNamed('get_map_queue').definition.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false
    })
  })

  it('bounds the links of one request', async () => {
    const url = 'https://x.com/northline/status/1'
    await expect(invoke('add_party_links', { partyId: 'p', urls: [] })).rejects.toThrow()
    await expect(
      invoke('add_party_links', { partyId: 'p', urls: Array.from({ length: 51 }, () => url) })
    ).rejects.toThrow()
    expect(mocks.operations.AddLinks).not.toHaveBeenCalled()
  })

  it('takes a signed media address that is longer than an account address', async () => {
    const urls = [8192, 8193].map((length) => {
      const start = 'https://media.example.test/clip.mp4?signature='
      return start + 's'.repeat(length - start.length)
    })
    await expect(invoke('add_party_links', { partyId: 'p', urls: [urls[1]] })).rejects.toThrow(
      /8192/
    )
    expect(mocks.operations.AddLinks).not.toHaveBeenCalled()
    await invoke('add_party_links', { partyId: 'p', urls: [urls[0]] })
    expect(mocks.operations.AddLinks).toHaveBeenCalledTimes(1)
  })

  it('refuses a sign-in inside a link and says why without repeating it', async () => {
    const urls = ['https://x.com/rei/status/1', 'https://rei:hush@media.example.test/clip.mp4']
    const refusal = await invoke('add_party_links', { partyId: 'p', urls }).then(
      () => '',
      (error: Error) => error.message
    )
    expect(refusal).toMatch(/user name or password/)
    expect(refusal).toMatch(/party's page/)
    expect(refusal).not.toContain('hush')
    await expect(
      invoke('add_party_links', { partyId: 'p', urls: ['https://rei@media.example.test/a.mp4'] })
    ).rejects.toThrow(/user name or password/)
    expect(mocks.operations.AddLinks).not.toHaveBeenCalled()
  })

  it('marks only batch listing as read-only because previews stage a selection', () => {
    for (const name of [
      'preview_party_downloads',
      'start_party_downloads',
      'list_party_download_batches',
      'control_party_downloads'
    ]) {
      const tool = tools.find((entry) => entry.definition.name === name)
      expect(tool?.definition.annotations?.readOnlyHint, name).toBe(
        name === 'list_party_download_batches'
      )
    }
  })

  it('keeps batch inspection separate from token-only admission', async () => {
    const preview = {
      token: 'preview',
      eligible: 2,
      excluded: 1,
      unavailable: 0,
      duplicates: 0,
      knownBytes: 120,
      unknownSizes: 1,
      destinations: [{ path: '/media', free: null }]
    }
    mocks.operations.PreviewDownloads.mockReturnValueOnce(Effect.succeed(preview))
    expect(await invoke('preview_party_downloads', downloadScope)).toEqual(preview)
    expect(mocks.operations.PreviewDownloads).toHaveBeenCalledWith(downloadScope, MCP_PARTY_CLIENT)
    await invoke('list_party_download_batches', {})
    expect(mocks.operations.DownloadBatches).toHaveBeenCalledWith({}, MCP_PARTY_CLIENT)
    const input = { token: preview.token }
    await expect(invoke('start_party_downloads', downloadScope)).rejects.toThrow()
    await expect(invoke('start_party_downloads', { ...downloadScope, ...input })).rejects.toThrow()
    expect(mocks.operations.StartDownloads).not.toHaveBeenCalled()
    expect(mocks.operations.ControlDownloads).not.toHaveBeenCalled()
    await invoke('start_party_downloads', input)
    expect(mocks.operations.StartDownloads).toHaveBeenCalledWith(input, MCP_PARTY_CLIENT)
    mocks.operations.StartDownloads.mockReturnValueOnce(
      Effect.fail(PartyFailure.make({ code: 'stalePreview' }))
    )
    await expect(invoke('start_party_downloads', input)).rejects.toThrow(
      /run the preview tool again/
    )
    expect(mocks.operations.PreviewDownloads).toHaveBeenCalledTimes(1)
  })

  it('requires an explicit batch action and rejects invalid download filters', async () => {
    for (const change of [{ policy: 'recent' }, { media: 'mixed' }, { partyIds: 'p' }]) {
      await expect(
        invoke('preview_party_downloads', { ...downloadScope, ...change })
      ).rejects.toThrow()
    }
    await expect(invoke('control_party_downloads', { id: 'b', action: 'start' })).rejects.toThrow()
    expect(mocks.operations.PreviewDownloads).not.toHaveBeenCalled()
    expect(mocks.operations.ControlDownloads).not.toHaveBeenCalled()
    for (const action of ['pause', 'resume', 'cancel', 'retry']) {
      const input = { id: 'b', action }
      await invoke('control_party_downloads', input)
      expect(mocks.operations.ControlDownloads).toHaveBeenLastCalledWith(input, MCP_PARTY_CLIENT)
    }
    expect(mocks.operations.StartDownloads).not.toHaveBeenCalled()
  })

  it('keeps health reads and scans separate from recovery', async () => {
    await invoke('get_party_health', {})
    for (const action of ['start', 'pause', 'resume']) {
      await invoke('scan_party_health', { action, partyId: 'p' })
      expect(mocks.operations.ScanHealth).toHaveBeenLastCalledWith(
        { action, partyId: 'p' },
        MCP_PARTY_CLIENT
      )
    }
    await expect(invoke('get_party_health', { limit: 101 })).rejects.toThrow()
    await expect(invoke('scan_party_health', { action: 'apply' })).rejects.toThrow()
    expect(mocks.operations.Health).toHaveBeenCalledTimes(1)
    expect(mocks.operations.ScanHealth).toHaveBeenCalledTimes(3)
    expect(mocks.operations.PreviewRecovery).not.toHaveBeenCalled()
    expect(mocks.operations.ApplyRecovery).not.toHaveBeenCalled()
  })

  it('previews the selected scope and requires a separate token-only recovery call', async () => {
    const scope = { partyId: 'p', accountId: 'a', listing: 'posts', mappedId: 'm', itemId: 'i' }
    const preview = { token: 'preview', eligible: 2, queued: 1, unavailable: 0, failed: 1 }
    mocks.operations.PreviewRecovery.mockReturnValueOnce(Effect.succeed(preview))
    expect(await invoke('preview_party_recovery', scope)).toEqual(preview)
    expect(mocks.operations.PreviewRecovery).toHaveBeenCalledWith(scope, MCP_PARTY_CLIENT)
    await expect(invoke('apply_party_recovery', scope)).rejects.toThrow()
    await expect(
      invoke('apply_party_recovery', { ...scope, token: preview.token })
    ).rejects.toThrow()
    expect(mocks.operations.ApplyRecovery).not.toHaveBeenCalled()
    const result = { admitted: 1, skipped: 1, failed: 0 }
    mocks.operations.ApplyRecovery.mockReturnValueOnce(Effect.succeed(result))
    const input = { token: preview.token }
    expect(await invoke('apply_party_recovery', input)).toEqual(result)
    expect(mocks.operations.ApplyRecovery).toHaveBeenCalledWith(input, MCP_PARTY_CLIENT)
    mocks.operations.ApplyRecovery.mockReturnValueOnce(
      Effect.fail(PartyFailure.make({ code: 'stalePreview' }))
    )
    await expect(invoke('apply_party_recovery', input)).rejects.toThrow(
      /run the preview tool again/
    )
  })

  it('generates idempotency keys and keeps supplied ones', async () => {
    await invoke('create_party', { name: 'Rei', kind: 'person' })
    await invoke('create_party', { name: 'Rei', kind: 'person', requestId: 'fixed' })
    const [generated, supplied] = mocks.operations.Create.mock.calls.map(([input]) => input)
    expect(generated.requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(supplied.requestId).toBe('fixed')
  })

  it('routes curation actions and replaces save dialogs with the destination', async () => {
    const chosen = Effect.map(PartyChosenPath, (path) => ({
      ...emptyDashboard,
      history: [{ at: 1, location: Option.getOrElse(path, () => ''), count: 2, warning: true }]
    }))
    mocks.operations.Curate.mockReturnValueOnce(Effect.succeed(emptyDashboard))
    mocks.operations.Curate.mockReturnValueOnce(chosen)
    mocks.operations.ExportGraph.mockImplementation(() =>
      Effect.map(PartyChosenPath, Option.getOrNull)
    )
    const edit = { previewDigest: null, edit: null, trigger: 'rei', use: 'portrait' }
    await invoke('save_party_curation', { ...snapshot, draftVersion: 1, ...edit })
    expect(mocks.operations.Curate.mock.calls[0][0]).toMatchObject({ action: 'save' })
    expect(
      await invoke('publish_party_curation', {
        ...snapshot,
        draftVersion: 1,
        digest,
        confirm: true,
        destination: '/tmp/stills'
      })
    ).toMatchObject({ published: { location: '/tmp/stills', count: 2 } })
    expect(mocks.operations.Curate.mock.calls[1][0]).toMatchObject({ action: 'publish' })
    expect(mocks.operations.Curate.mock.calls[1][0]).not.toHaveProperty('destination')
    expect(await invoke('export_party_graph', { destination: '/tmp/a.jsonld' })).toBe(
      '/tmp/a.jsonld'
    )
  })

  it('replaces the folder and image dialogs with the chosen path', async () => {
    mocks.operations.MoveMedia.mockImplementation(() =>
      Effect.map(PartyChosenPath, Option.getOrNull)
    )
    mocks.operations.SetPortrait.mockImplementation(() =>
      Effect.map(PartyChosenPath, Option.getOrNull)
    )
    const items = { items: [{ id: 'i', version: 2 }] }
    expect(
      await invoke('move_party_media', { partyId: 'p', scope: items, directory: '/tmp/m' })
    ).toBe('/tmp/m')
    expect(mocks.operations.MoveMedia.mock.calls[0][0]).toEqual({ partyId: 'p', scope: items })
    expect(
      await invoke('set_party_portrait', { partyId: 'p', source: 'file', path: '/tmp/me.png' })
    ).toBe('/tmp/me.png')
    expect(mocks.operations.SetPortrait.mock.calls[0][0]).toEqual({ partyId: 'p', action: 'file' })
    expect(
      await invoke('set_party_portrait', {
        partyId: 'p',
        source: 'library',
        itemId: 'i',
        version: 3
      })
    ).toBeNull()
    expect(mocks.operations.SetPortrait.mock.calls[1][0]).toEqual({
      partyId: 'p',
      action: 'library',
      itemId: 'i',
      version: 3
    })
    for (const bad of [
      { partyId: 'p', source: 'file' },
      { partyId: 'p', source: 'file', path: 'me.png' },
      { partyId: 'p', source: 'library', itemId: 'i' },
      { partyId: 'p', source: 'remove', path: '/tmp/me.png' }
    ]) {
      await expect(invoke('set_party_portrait', bad), JSON.stringify(bad)).rejects.toThrow()
    }
    await expect(
      invoke('move_party_media', { partyId: 'p', scope: { items: [] }, directory: '/tmp/m' })
    ).rejects.toThrow()
    expect(mocks.operations.SetPortrait).toHaveBeenCalledTimes(2)
    expect(mocks.operations.MoveMedia).toHaveBeenCalledTimes(1)
  })

  it('sets and clears folders with the directory in place of the dialog', async () => {
    mocks.operations.SetFolder.mockImplementation(() =>
      Effect.map(PartyChosenPath, Option.getOrNull)
    )
    const set = { partyId: 'p', action: 'set', directory: '/tmp/quartz' }
    expect(await invoke('set_party_folder', set)).toBe('/tmp/quartz')
    expect(mocks.operations.SetFolder.mock.calls[0][0]).toEqual({
      partyId: 'p',
      action: 'choose',
      moveExisting: false
    })
    await invoke('set_party_folder', { ...set, accountId: 'a', moveExisting: true })
    expect(mocks.operations.SetFolder.mock.calls[1][0]).toEqual({
      partyId: 'p',
      accountId: 'a',
      action: 'choose',
      moveExisting: true
    })
    expect(await invoke('set_party_folder', { partyId: 'p', action: 'clear' })).toBeNull()
    for (const bad of [
      { partyId: 'p', action: 'set' },
      { ...set, directory: 'quartz' },
      { ...set, action: 'clear' },
      { partyId: 'p', action: 'clear', moveExisting: true }
    ]) {
      await expect(invoke('set_party_folder', bad), JSON.stringify(bad)).rejects.toThrow()
    }
    expect(mocks.operations.SetFolder).toHaveBeenCalledTimes(3)
  })

  it('maps every queue action to the shared queue and refuses mixed fields', async () => {
    const url = 'https://vsco.co/rei'
    for (const [input, expected] of [
      [
        { action: 'start', partyId: 'p' },
        { action: 'start', partyId: 'p' }
      ],
      [
        { action: 'start', url, destination: '/tmp/m' },
        { action: 'start', url, destination: '/tmp/m' }
      ],
      [
        { action: 'set_auto_download', enabled: false },
        { action: 'autoDownload', enabled: false }
      ],
      // One address for each mapper
      ...[
        'https://www.instagram.com/northline/',
        'https://onlyfans.com/northline',
        'https://fansly.com/northline',
        'https://www.tiktok.com/@northline',
        'https://x.com/northline'
      ].map((address) => [
        { action: 'start', url: address },
        { action: 'start', url: address }
      ]),
      ...['pause', 'resume', 'retry', 'cancel'].flatMap((action) => [
        [{ action }, { action }],
        [
          { action, runId: 'r' },
          { action, runId: 'r' }
        ]
      ])
    ]) {
      await invoke('control_map_queue', input)
      expect(mocks.operations.ControlMapQueue).toHaveBeenLastCalledWith(expected, MCP_PARTY_CLIENT)
    }
    mocks.operations.ControlMapQueue.mockClear()
    for (const bad of [
      { action: 'start' },
      { action: 'start', partyId: 'p', url },
      { action: 'start', partyId: 'p', destination: '/tmp/m' },
      { action: 'start', partyId: 'p', runId: 'r' },
      { action: 'pause', partyId: 'p' },
      // Every agent can read the queue, so a sign-in must never get into it, however it is written.
      ...[
        'https://alice:s3cret@vsco.co/rei',
        'https://alice@vsco.co/rei',
        'https://alice:s3cr/et@vsco.co/rei',
        'https://alice:s3cr#et@vsco.co/rei',
        'https://alice:s3cr?et@vsco.co/rei',
        'https://alice:12/s3cret@vsco.co/rei',
        'https://alice:12/s3cret@www.instagram.com/northline',
        // An Instagram address with a port is none that the queue can map.
        'https://www.instagram.com:8443/northline/',
        '//alice:s3cret@vsco.co/rei',
        'alice:s3cret@vsco.co/rei',
        'ftp://vsco.co/rei',
        'https://social.example/northline'
      ].map((address) => ({ action: 'start', url: address })),
      { action: 'set_auto_download' },
      { action: 'set_auto_download', enabled: true, runId: 'r' },
      { action: 'import', batch: '{}' }
    ]) {
      await expect(invoke('control_map_queue', bad), JSON.stringify(bad)).rejects.toThrow()
    }
    expect(mocks.operations.ControlMapQueue).not.toHaveBeenCalled()
    // A description that follows a check of our own is missing from the schema that agents read.
    expect(toolNamed('control_map_queue').definition.inputSchema.properties).toMatchObject({
      url: { maxLength: 2048, description: expect.stringMatching(/one profile address/) }
    })
  })

  it('reports PartyFailure codes with a recovery hint', async () => {
    mocks.operations.Find.mockImplementationOnce(() =>
      Effect.fail(PartyFailure.make({ code: 'staleCursor' }))
    )
    await expect(invoke('find_parties', { cursor: 'old' })).rejects.toThrow(
      /Party staleCursor: .*restart paging/
    )
  })

  it('returns pictures as image content and never inside the JSON', async () => {
    const party = { id: 'p', name: 'Rei', kind: 'person', portrait: picture('UG9ydHJhaXQ=') }
    mocks.operations.Get.mockReturnValue(Effect.succeed(party))
    mocks.operations.Find.mockReturnValueOnce(
      Effect.succeed({ rows: [party, { ...party, id: 'q', portrait: null }], next: null })
    )
    mocks.operations.Create.mockReturnValueOnce(Effect.succeed(party))
    expect(await answer('find_parties', {})).toMatchObject({
      rows: [
        { id: 'p', hasPortrait: true },
        { id: 'q', hasPortrait: false }
      ]
    })
    for (const [name, input] of [
      ['get_party', { partyId: 'p' }],
      ['create_party', { name: 'Rei', kind: 'person' }]
    ] as const) {
      const result = await answer(name, input)
      expect(result).toMatchObject({ id: 'p', hasPortrait: true })
      expect(result).not.toHaveProperty('portrait')
    }
    const shown = mcpToolResult(await invoke('get_party_picture', { partyId: 'p' }))
    expect(shown.content).toEqual([
      { type: 'text', text: JSON.stringify(shown.structuredContent) },
      { type: 'image', mimeType: 'image/jpeg', data: 'UG9ydHJhaXQ=' }
    ])
    mocks.operations.Get.mockReturnValue(Effect.succeed({ ...party, portrait: null }))
    const without = mcpToolResult(await invoke('get_party_picture', { partyId: 'p' }))
    expect(without.content).toHaveLength(1)
    expect(without.structuredContent).toEqual({
      result: { partyId: 'p', name: 'Rei', hasPortrait: false }
    })

    const rendered = measured({ width: 300, light: 10 })
    mocks.operations.PreviewCrop.mockReturnValueOnce(
      Effect.succeed({ image: picture('Q3JvcA=='), rendered })
    )
    const crops = mcpToolResult(
      await invoke('preview_party_crop', { ...snapshot, itemId: 'i', crop })
    )
    expect(crops.structuredContent).toEqual({ result: { rendered, warnings: ['small', 'dim'] } })
    expect(crops.content[1]).toEqual({ type: 'image', mimeType: 'image/jpeg', data: 'Q3JvcA==' })
    expect(JSON.stringify(crops.structuredContent)).not.toContain('Q3JvcA==')
  })

  it('pages and filters the image review and names the items behind each issue', async () => {
    const rows = [
      training('good'),
      training('leaking', {}, { reserved: true }),
      training('wordless', { krea: 'no trigger here' }),
      training('draft', { decision: 'review', angle: 'profile' }),
      { ...training('untouched'), assessment: null }
    ]
    const history = Array.from({ length: 12 }, (_, index) => ({
      at: 12 - index,
      location: `/tmp/stills-${12 - index}`,
      count: 2,
      warning: false
    }))
    mocks.operations.Curate.mockReturnValue(
      Effect.succeed({
        ...emptyDashboard,
        trigger: 'vbx7',
        rows,
        issues: ['leak', 'caption', 'use'],
        history
      })
    )
    const first = await answer('get_party_curation', { partyId: 'p', limit: 2 })
    expect(first).toMatchObject({
      published: history,
      revision: emptyDashboard.revision,
      draftVersion: emptyDashboard.draftVersion,
      digest: emptyDashboard.digest,
      canPublish: false,
      total: 5,
      nextOffset: 2,
      rows: [
        { itemId: 'good', decision: 'train' },
        { itemId: 'leaking', reserved: true }
      ],
      issues: [
        { code: 'leak', itemIds: ['leaking'], itemTotal: 1 },
        { code: 'caption', itemIds: ['wordless'], itemTotal: 1 },
        { code: 'use', itemIds: [], itemTotal: 0 }
      ],
      summary: {
        images: 5,
        decisions: { train: 3, evaluate: 0, review: 1, skip: 0, unreviewed: 1 },
        missingAngles: [
          { angle: 'quarter', draftItemIds: [] },
          { angle: 'profile', draftItemIds: ['draft'] }
        ]
      }
    })
    expect(first.summary).toMatchObject({
      captionProblems: expect.arrayContaining([
        expect.objectContaining({ itemId: 'wordless', profile: 'krea', issue: 'triggerCount' })
      ])
    })
    const ids = async (filter: object) => {
      const page = await answer('get_party_curation', { partyId: 'p', ...filter })
      return (page.rows as { itemId: string }[]).map((row) => row.itemId)
    }
    expect(await ids({ limit: 2, offset: 4 })).toEqual(['untouched'])
    expect(await ids({ decision: 'unreviewed' })).toEqual(['untouched'])
    expect(await ids({ issue: 'leak' })).toEqual(['leaking'])
    expect(await ids({ itemId: 'draft' })).toEqual(['draft'])

    const { edit } = training('draft', { decision: 'review' }).assessment
    const saved = await answer('save_party_curation', {
      ...snapshot,
      draftVersion: 1,
      edit,
      previewDigest: digest,
      trigger: 'vbx7',
      use: 'portrait'
    })
    expect(saved).toMatchObject({
      row: { itemId: 'draft', decision: 'review' },
      draftVersion: emptyDashboard.draftVersion,
      issues: [{ code: 'leak' }, { code: 'caption' }, { code: 'use' }]
    })
    expect(saved).not.toHaveProperty('rows')
    mocks.operations.Curate.mockReturnValue(Effect.succeed(emptyDashboard))
  })

  it('checks image quality in bounded calls and stops when asked', async () => {
    const ids = ['a', 'b', 'c', 'd']
    mocks.operations.Curate.mockReturnValue(
      Effect.succeed({ ...emptyDashboard, rows: ids.map((id) => training(id)) })
    )
    const looks: Record<string, ReturnType<typeof measured>> = {
      a: measured({ hash: '0'.repeat(64) }),
      b: measured({ hash: '1'.repeat(64), width: 100 }),
      d: measured({ hash: `${'0'.repeat(63)}1` })
    }
    mocks.operations.PreviewCrop.mockImplementation(({ itemId }: { itemId: string }) =>
      looks[itemId]
        ? Effect.succeed({ image: picture('U3RpbGw='), rendered: looks[itemId] })
        : Effect.fail(PartyFailure.make({ code: 'unavailable' }))
    )
    const first = await answer('check_party_curation_quality', { partyId: 'p', limit: 2 })
    expect(first).toMatchObject({
      progress: { done: 2, total: 4, flagged: 1, failed: 0 },
      images: [
        { itemId: 'a', warnings: [], similarTo: [] },
        { itemId: 'b', warnings: ['small'], similarTo: [] }
      ]
    })
    expect(JSON.stringify(first)).not.toContain('U3RpbGw=')
    const resume = { partyId: 'p', limit: 2, cursor: first.next }
    const last = await answer('check_party_curation_quality', resume)
    expect(last).toMatchObject({
      progress: { done: 4, total: 4, flagged: 2, failed: 1 },
      images: [{ itemId: 'd', similarTo: ['a'] }],
      failed: [{ itemId: 'c' }],
      next: null
    })
    expect(mocks.operations.Curate).toHaveBeenCalledTimes(1)
    await expect(
      invoke('check_party_curation_quality', { ...resume, partyId: 'q' })
    ).rejects.toThrow(/staleCursor/)

    // The same code with the same library versions is a file that differs from the verified one.
    fails('PreviewCrop', 'changed')
    expect(await answer('check_party_curation_quality', { partyId: 'p' })).toMatchObject({
      changed: false,
      progress: { done: 4, total: 4, failed: 2 },
      images: [{ itemId: 'b' }, { itemId: 'd' }],
      failed: [
        { itemId: 'a', reason: expect.stringMatching(/list_party_unavailable/) },
        { itemId: 'c' }
      ],
      next: null
    })
    fails('PreviewCrop', 'cleanup')
    await expect(invoke('check_party_curation_quality', { partyId: 'p' })).rejects.toThrow(
      /run_party_recovery with action=retry/
    )
    const stop = new AbortController()
    mocks.operations.PreviewCrop.mockClear()
    mocks.operations.PreviewCrop.mockImplementation(() =>
      Effect.sync(() => {
        stop.abort()
        return { image: '', rendered: looks.a }
      })
    )
    await expect(
      invoke('check_party_curation_quality', { partyId: 'p' }, stop.signal)
    ).rejects.toThrow()
    expect(mocks.operations.PreviewCrop).toHaveBeenCalledTimes(1)
    mocks.operations.Curate.mockReturnValue(Effect.succeed(emptyDashboard))
  })

  it('goes on with a quality check when the library changes between two images', async () => {
    const still = (id: string, sha = 'a') => {
      const row = training(id)
      return { ...row, source: { ...row.source, sha: sha.repeat(64) } }
    }
    const review = (revision: number, ...rows: ReturnType<typeof still>[]) =>
      mocks.operations.Curate.mockReturnValue(Effect.succeed({ ...emptyDashboard, revision, rows }))
    review(2, still('a'), still('b'), still('c'))
    mocks.operations.PreviewCrop.mockImplementation(({ itemId }: { itemId: string }) =>
      Effect.succeed({
        image: '',
        rendered: measured({ hash: itemId === 'a' ? '0'.repeat(64) : '1'.repeat(64) })
      })
    )
    const first = await answer('check_party_curation_quality', { partyId: 'p', limit: 2 })
    expect(first).toMatchObject({ changed: false, revision: 2, progress: { done: 2, total: 3 } })

    // b has other content now, c is gone and d is new. Only a keeps its result.
    review(5, still('a'), still('b', 'c'), still('d'))
    mocks.operations.PreviewCrop.mockClear()
    fails('PreviewCrop', 'changed')
    expect(
      await answer('check_party_curation_quality', { partyId: 'p', cursor: first.next })
    ).toMatchObject({
      changed: true,
      revision: 5,
      progress: { done: 3, total: 3, failed: 0 },
      images: [{ itemId: 'b' }, { itemId: 'd', similarTo: ['b'] }],
      next: null
    })
    expect(mocks.operations.PreviewCrop.mock.calls.slice(1)).toMatchObject([
      [{ itemId: 'b', revision: 5 }, MCP_PARTY_CLIENT],
      [{ itemId: 'd', revision: 5 }, MCP_PARTY_CLIENT]
    ])

    // A library that never rests ends the call with a cursor instead of an error.
    let revision = 10
    mocks.operations.Curate.mockImplementation(() =>
      Effect.sync(() => ({ ...emptyDashboard, revision: revision++, rows: [still('a')] }))
    )
    mocks.operations.PreviewCrop.mockReturnValue(
      Effect.fail(PartyFailure.make({ code: 'changed' }))
    )
    expect(await answer('check_party_curation_quality', { partyId: 'p' })).toMatchObject({
      changed: true,
      progress: { done: 0, total: 1 },
      next: expect.any(String)
    })
    mocks.operations.Curate.mockReturnValue(Effect.succeed(emptyDashboard))
  })

  it('restores the library only after an explicit confirmation', async () => {
    for (const input of [{ action: 'restore' }, { action: 'restore', confirm: false }]) {
      await expect(invoke('run_party_recovery', input)).rejects.toThrow(/confirm=true/)
    }
    expect(mocks.operations.Recovery).not.toHaveBeenCalled()
    await invoke('run_party_recovery', { action: 'restore', confirm: true })
    await invoke('run_party_recovery', { action: 'backup' })
    expect(mocks.operations.Recovery.mock.calls.map(([input]) => input)).toEqual([
      { action: 'restore' },
      { action: 'backup' }
    ])
  })

  it('bounds the health report and says what it left out', async () => {
    const members = Array.from({ length: 30 }, (_, index) => ({ path: `/m/${index}` }))
    const sources = Array.from({ length: 120 }, (_, index) => ({ accountId: `a${index}` }))
    mocks.operations.Health.mockReturnValue(
      Effect.succeed({ ...emptyHealth, sources, rows: [{ mappedId: 'm', members }], total: 3 })
    )
    const report = await answer('get_party_health', { partyId: 'p', offset: 1 })
    expect(report).toMatchObject({
      sourcesTotal: 120,
      nextSourcesOffset: 100,
      rows: [{ mappedId: 'm', memberTotal: 30 }],
      nextOffset: 2
    })
    const listed = (value: Record<string, unknown>) =>
      (value.rows as { members: unknown[] }[])[0].members.length
    expect(listed(report)).toBe(20)
    expect(listed(await answer('get_party_health', { mappedId: 'm' }))).toBe(30)
    const rest = await answer('get_party_health', { sourcesOffset: 100 })
    expect(rest.sources).toHaveLength(20)
    expect(rest.nextSourcesOffset).toBeNull()
    expect(await answer('get_party_health', { includeSources: false })).toMatchObject({
      sources: [],
      sourcesTotal: 120
    })
    // The MCP-only fields never reach the shared operation.
    expect(mocks.operations.Health).toHaveBeenLastCalledWith({}, MCP_PARTY_CLIENT)
    mocks.operations.Health.mockReturnValue(Effect.succeed(emptyHealth))
  })

  it('shares one answer between sources and rows without skipping any of them', async () => {
    const bulk = 'x'.repeat(3000)
    const sources = Array.from({ length: 100 }, (_, index) => ({ accountId: `a${index}`, bulk }))
    const rows = Array.from({ length: 100 }, (_, index) => ({
      mappedId: `m${index}`,
      bulk,
      members: []
    }))
    mocks.operations.Health.mockImplementation(({ offset = 0 }: { offset?: number }) =>
      Effect.succeed({ ...emptyHealth, sources, rows: rows.slice(offset), total: rows.length })
    )
    const seen = { sources: 0, rows: 0 }
    let input: Record<string, unknown> | undefined = {}
    while (input) {
      const page: Record<string, unknown> = await answer('get_party_health', input)
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(256 * 1024)
      expect((page.rows as unknown[]).length).toBeGreaterThan(0)
      seen.sources += (page.sources as unknown[]).length
      const next: number | null = page.nextSourcesOffset as number | null
      input = next === null ? undefined : { sourcesOffset: next }
    }
    let offset: number | null = 0
    while (offset !== null) {
      const page: Record<string, unknown> = await answer('get_party_health', {
        includeSources: false,
        offset
      })
      seen.rows += (page.rows as unknown[]).length
      offset = page.nextOffset as number | null
    }
    expect(seen).toEqual({ sources: 100, rows: 100 })
    mocks.operations.Health.mockReset()
    mocks.operations.Health.mockReturnValue(Effect.succeed(emptyHealth))
  })

  it('explains counts that could not be read after a failed restore', async () => {
    mocks.operations.Status.mockReturnValueOnce(
      Effect.succeed({ revision: 0, partial: true, error: 'unavailable' })
    )
    expect(await answer('get_party_status', {})).toMatchObject({
      error: 'unavailable',
      note: expect.stringMatching(/run_party_recovery/)
    })
    mocks.operations.Status.mockReturnValueOnce(Effect.succeed({ revision: 4 }))
    expect(await answer('get_party_status', {})).not.toHaveProperty('note')
  })

  it('says when a batch action changed nothing', async () => {
    const batch = { id: 'b', phase: 'complete', failed: 0 }
    mocks.operations.ControlDownloads.mockReturnValueOnce(
      Effect.succeed({ ...batch, changed: false })
    )
    expect(await answer('control_party_downloads', { id: 'b', action: 'pause' })).toMatchObject({
      changed: false,
      note: expect.stringMatching(/Nothing was changed/)
    })
    mocks.operations.ControlDownloads.mockReturnValueOnce(
      Effect.succeed({ ...batch, changed: true })
    )
    expect(
      await answer('control_party_downloads', { id: 'b', action: 'retry' })
    ).not.toHaveProperty('note')
  })

  it('names the next call for failures that mean something else in one tool', async () => {
    fails('ClearIgnore', 'stalePreview')
    await expect(invoke('clear_party_ignore', { id: 'x', revision: 1 })).rejects.toThrow(
      /list_party_ignores again/
    )
    fails('Judge', 'pending')
    await expect(invoke('judge_party_appearance', calls.Judge[1])).rejects.toThrow(
      /verify_party_item/
    )
    fails('CancelCollection', 'changed')
    await expect(invoke(...calls.CancelCollection)).rejects.toThrow(/list_party_collections/)
    fails('Find', 'cleanup')
    await expect(invoke('find_parties', {})).rejects.toThrow(/run_party_recovery with action=retry/)
    fails('ExportGraph', 'folder')
    await expect(invoke(...calls.ExportGraph)).rejects.toThrow(/existing folder/)
  })

  it('says where every party id comes from without changing what is accepted', async () => {
    const field = (name: string, key: string) => {
      const { properties } = toolNamed(name).definition.inputSchema
      return (properties as Record<string, Record<string, unknown>>)[key]
    }
    expect(field('list_party_library', 'partyId')).toMatchObject({
      type: 'string',
      maxLength: expect.any(Number),
      description: expect.stringContaining('find_parties')
    })
    expect(field('preview_party_accounts', 'footprints')).toMatchObject({
      maxItems: 100,
      minItems: 1
    })
    expect(field('preview_party_accounts', 'accountId').description).toMatch(/retire, restore/)
    expect(field('preview_party_accounts', 'partyId').description).toMatch(/receives/)
    expect(field('control_map_queue', 'runId').description).toMatch(/get_map_queue/)
    expect(field('list_party_sources', 'state').description).toMatch(/Default uncertain/)
    expect(field('judge_party_appearance', 'expectedVersion').description).toMatch(
      /section=parties/
    )
    for (const { definition } of tools) {
      const properties = (definition.inputSchema.properties ?? {}) as Record<string, object>
      for (const [key, schema] of Object.entries(properties)) {
        expect(JSON.stringify(schema), `${definition.name}.${key}`).not.toMatch(
          /"#\/\$defs\/vidbee~1shared~1Part[^"]*~1(?:Id|id)"/
        )
      }
    }
  })

  it('passes former names and standing changes through the account preview', async () => {
    const footprint = { site: 'instagram', handle: 'old_rei' }
    for (const extra of [
      { urls: ['https://x.com/rei'] },
      { accountId: 'a' },
      { action: 'retire' }
    ]) {
      await expect(
        invoke('preview_party_accounts', {
          partyId: 'p',
          action: 'link',
          footprints: [footprint],
          ...extra
        })
      ).rejects.toThrow()
    }
    for (const draft of [
      { partyId: 'p', action: 'link', footprints: [footprint] },
      { partyId: 'p', action: 'retire', accountId: 'a' },
      { partyId: 'p', action: 'restore', accountId: 'a' }
    ]) {
      await invoke('preview_party_accounts', draft)
      expect(mocks.operations.PreviewAccounts).toHaveBeenLastCalledWith(draft, MCP_PARTY_CLIENT)
    }
    await expect(
      invoke('preview_party_accounts', {
        partyId: 'p',
        action: 'link',
        footprints: Array.from({ length: 101 }, () => footprint)
      })
    ).rejects.toThrow()
  })

  it('keeps former names off the single-account mapper', async () => {
    mocks.operations.Profiles.mockImplementation(() =>
      Effect.succeed({ rows: [{ accountId: 'a', standing: 'historical' }], next: null })
    )
    await expect(invoke('map_party_account', { partyId: 'p', accountId: 'a' })).rejects.toThrow(
      /historical/
    )
  })

  it('maps a linked account with the mapper the Desktop controls use', async () => {
    const profiles = (url: string) =>
      Effect.succeed({
        rows: [{ url, accountId: 'a', site: 'x', account: 'rei', owner: null, state: 'claimed' }],
        next: null
      })
    mocks.operations.Profiles.mockImplementation(() => profiles('https://vsco.co/rei'))
    mocks.engine.getSocialProfile.mockReturnValue({ categories: { gallery: {} } })
    expect(await invoke('map_party_account', { partyId: 'p', accountId: 'a' })).toMatchObject({
      mapper: 'social',
      started: true,
      category: 'gallery'
    })
    expect(mocks.engine.mapSocialProfile).toHaveBeenCalledWith('https://vsco.co/rei', 'gallery')

    mocks.operations.Profiles.mockImplementation(() => profiles('https://onlyfans.com/rei'))
    expect(await invoke('map_party_account', { partyId: 'p', accountId: 'a' })).toMatchObject({
      mapper: 'browser',
      platform: 'onlyfans'
    })
    expect(mocks.engine.onlyFansProfileCommand).toHaveBeenCalledWith({
      url: 'https://onlyfans.com/rei',
      action: 'map',
      category: 'media'
    })

    mocks.engine.inspectInstagramProfile.mockResolvedValue({
      categories: [{ category: 'reels', state: 'ready' }]
    })
    mocks.operations.Profiles.mockImplementation(() => profiles('https://www.instagram.com/rei/'))
    expect(
      await invoke('map_party_account', { partyId: 'p', accountId: 'a', category: 'reels' })
    ).toMatchObject({
      mapper: 'instagram',
      categories: ['reels'],
      started: true,
      ended: true,
      state: 'ready',
      next: expect.stringMatching(/already ended.*refresh_parties.*get_party_status/)
    })
    expect(mocks.engine.inspectInstagramProfile).toHaveBeenCalledWith(
      'https://www.instagram.com/rei/',
      ['reels']
    )

    await expect(invoke('map_party_account', { partyId: 'p', accountId: 'other' })).rejects.toThrow(
      /not linked/
    )
  })
  it('reports an Instagram map that fails at once and unknown browser categories', async () => {
    const link = (url: string) =>
      mocks.operations.Profiles.mockImplementation(() =>
        Effect.succeed({ rows: [{ accountId: 'a', url }], next: null })
      )
    link('https://www.instagram.com/rei/')
    mocks.engine.inspectInstagramProfile.mockRejectedValueOnce(new Error('Sign in first'))
    await expect(invoke('map_party_account', { partyId: 'p', accountId: 'a' })).rejects.toThrow(
      'Sign in first'
    )
    link('https://fansly.com/rei')
    mocks.engine.fanslyProfileCommand.mockClear()
    await expect(
      invoke('map_party_account', { partyId: 'p', accountId: 'a', category: 'photos' })
    ).rejects.toThrow('Use one of media, posts')
    expect(mocks.engine.fanslyProfileCommand).not.toHaveBeenCalled()
  })

  it('reports the failure an Instagram map records on its category', async () => {
    mocks.operations.Profiles.mockImplementation(() =>
      Effect.succeed({
        rows: [{ accountId: 'a', url: 'https://www.instagram.com/rei/' }],
        next: null
      })
    )
    const map = (summary: object) => {
      mocks.engine.inspectInstagramProfile.mockResolvedValueOnce({
        categories: [
          { category: 'posts', ...summary },
          { category: 'reels', state: 'ready' }
        ]
      })
      return invoke('map_party_account', { partyId: 'p', accountId: 'a' })
    }
    const retryAfter = Date.UTC(2030, 0, 1)
    const limited = await map({ state: 'unavailable', errorCode: 'rate-limited', retryAfter })
    expect(limited).toMatchObject({
      started: false,
      state: 'unavailable',
      errorCode: 'rate-limited',
      retryAfter,
      next: expect.stringContaining('2030-01-01T00:00:00.000Z')
    })
    expect(limited).not.toHaveProperty('poll')
    expect(await map({ state: 'auth-required', errorCode: 'auth-required' })).toMatchObject({
      started: false,
      state: 'auth-required',
      next: expect.stringContaining('sign in')
    })
    expect(await map({ state: 'cancelled' })).toMatchObject({ started: false, state: 'cancelled' })
  })

  it('asks for polling only while an Instagram map runs', async () => {
    vi.useFakeTimers()
    try {
      mocks.engine.inspectInstagramProfile.mockReturnValueOnce(new Promise(() => undefined))
      mocks.operations.Profiles.mockImplementation(() =>
        Effect.succeed({
          rows: [{ accountId: 'a', url: 'https://www.instagram.com/rei/' }],
          next: null
        })
      )
      const running = invoke('map_party_account', { partyId: 'p', accountId: 'a' })
      await vi.advanceTimersByTimeAsync(5000)
      expect(await running).toMatchObject({
        started: true,
        poll: { tool: 'inspect_instagram_profile' },
        next: expect.stringMatching(/^Poll.*refresh_parties.*scanning is false/)
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts paging over once when the library changed between two pages', async () => {
    const stale = () => Effect.fail(new PartyFailure({ code: 'staleCursor' }))
    const first = () => Effect.succeed({ rows: [], next: 'cursor' })
    const found = () =>
      Effect.succeed({ rows: [{ accountId: 'a', url: 'https://vsco.co/rei' }], next: null })
    mocks.engine.getSocialProfile.mockReturnValue({ categories: { gallery: {} } })
    mocks.operations.Profiles.mockImplementationOnce(first)
      .mockImplementationOnce(stale)
      .mockImplementationOnce(first)
      .mockImplementationOnce(found)
    expect(await invoke('map_party_account', { partyId: 'p', accountId: 'a' })).toMatchObject({
      started: true
    })
    expect(mocks.operations.Profiles.mock.calls.map(([input]) => input.cursor)).toEqual([
      undefined,
      'cursor',
      undefined,
      'cursor'
    ])

    mocks.operations.Profiles.mockClear()
    mocks.operations.Profiles.mockImplementation(stale)
    await expect(invoke('map_party_account', { partyId: 'p', accountId: 'a' })).rejects.toThrow(
      /staleCursor/
    )
    expect(mocks.operations.Profiles).toHaveBeenCalledTimes(2)
  })
})
