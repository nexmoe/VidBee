import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'
import { browserCookiesSupplierFiles } from '../src/main/ipc/legacy/BrowserCookiesSupplier.entry'
import { createMcpBrowserCookieTools } from '../src/main/mcp/browser-cookie-tools'
import { BrowserCookiesRpcs } from '../src/shared/BrowserCookies.rpc'

const extension = vi.hoisted(() => ({
  getExtensionCookieConnection: vi.fn(),
  setExtensionCookieSourceOrder: vi.fn(),
  removeExtensionCookieSource: vi.fn(),
  extensionCookieHealth: vi.fn()
}))
vi.mock('../src/main/lib/extension-cookies', () => extension)

const tools = createMcpBrowserCookieTools()
const routes = {
  ListInstalledBrowsers: 'list_installed_browsers',
  GetExtensionConnection: 'get_extension_connection',
  SetExtensionSourceOrder: 'set_extension_source_order',
  RemoveExtensionSource: 'remove_extension_source',
  InspectCookieHealth: 'inspect_cookie_health',
  GetBrowserProfilePath: 'get_browser_profile_path',
  ValidateBrowserProfilePath: 'validate_browser_profile_path'
}
function invoke(name: string, input: unknown = {}, signal = new AbortController().signal) {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool.execute(input, signal)
}

const sourceId = 'a'.repeat(64)
const sites = [{ id: 'private', label: 'private', expired: true }]
const source = {
  id: sourceId,
  browser: 'chrome',
  connected: false,
  lastConnectedAt: 123,
  sites,
  token: 'private'
}
const snapshot = { connected: false, sources: [source], sites, cookie: 'private' }
const input = { browser: 'none', profile: '', cookiesPath: '' }

async function removal() {
  const result = await invoke(routes.GetExtensionConnection)
  expect(JSON.stringify(result)).not.toContain('private')
  if (
    !result ||
    typeof result !== 'object' ||
    !('sources' in result) ||
    !Array.isArray(result.sources)
  ) {
    throw new Error('Missing source revision')
  }
  return { sourceId, revision: result.sources[0].revision, confirm: true }
}

describe('BrowserCookies MCP', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(browserCookiesSupplierFiles, 'isDirectory').mockReturnValue(false)
    extension.getExtensionCookieConnection.mockReturnValue(snapshot)
    extension.extensionCookieHealth.mockReturnValue(null)
    extension.setExtensionCookieSourceOrder.mockReturnValue(snapshot)
    extension.removeExtensionCookieSource.mockReturnValue({ ...snapshot, sources: [] })
  })

  it('tracks the complete RPC surface and marks removal destructive', () => {
    expect([...BrowserCookiesRpcs.requests.keys()].sort()).toEqual(
      Object.keys(routes)
        .map((key) => `BrowserCookies.${key}`)
        .sort()
    )
    expect(tools.map((tool) => tool.definition.name).sort()).toEqual(Object.values(routes).sort())
    expect(
      tools
        .filter((tool) => tool.definition.annotations?.destructiveHint)
        .map((tool) => tool.definition.name)
    ).toEqual([routes.RemoveExtensionSource])
  })

  it('uses the renderer file supplier for discovery, path resolution and validation', async () => {
    await expect(invoke(routes.ListInstalledBrowsers)).resolves.toEqual([])
    expect(browserCookiesSupplierFiles.isDirectory).toHaveBeenCalled()
    await expect(invoke(routes.GetBrowserProfilePath, { browser: 'chrome' })).resolves.toBe('')
    await expect(
      invoke(routes.ValidateBrowserProfilePath, { browser: 'chrome', profilePath: '' })
    ).resolves.toEqual({ valid: false, reason: 'empty' })
  })

  it('keeps extension priority without returning cookie data, site text or paths', async () => {
    await expect(invoke(routes.InspectCookieHealth, { input })).resolves.toMatchObject({
      source: 'none'
    })
    extension.extensionCookieHealth.mockReturnValue({
      source: 'extension',
      status: 'ok',
      browser: 'chrome',
      cookiesPath: 'private',
      token: 'private',
      sites
    })
    const result = await invoke(routes.InspectCookieHealth, {
      input: { ...input, browser: 'chrome' }
    })
    expect(result).toEqual({
      source: 'extension',
      browser: 'chrome',
      status: 'ok',
      sites: { total: 1, expired: 1 }
    })
    expect(browserCookiesSupplierFiles.isDirectory).not.toHaveBeenCalled()
  })

  it('forwards partial priority lists and returns only projected snapshots', async () => {
    const result = await invoke(routes.SetExtensionSourceOrder, { sourceIds: [sourceId] })
    expect(extension.setExtensionCookieSourceOrder).toHaveBeenCalledWith([sourceId])
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it('requires explicit confirmation and a fresh offline identity', async () => {
    const request = await removal()
    for (const confirm of [false, undefined]) {
      await expect(invoke(routes.RemoveExtensionSource, { ...request, confirm })).rejects.toThrow()
    }
    for (const sources of [
      [],
      [{ ...source, connected: true }],
      [{ ...source, lastConnectedAt: 124 }],
      [source, source]
    ]) {
      extension.getExtensionCookieConnection.mockReturnValueOnce({ ...snapshot, sources })
      await expect(invoke(routes.RemoveExtensionSource, request)).rejects.toThrow()
    }
    expect(extension.removeExtensionCookieSource).not.toHaveBeenCalled()
    await expect(invoke(routes.RemoveExtensionSource, request)).resolves.toMatchObject({
      sources: []
    })
    expect(extension.removeExtensionCookieSource).toHaveBeenCalledExactlyOnceWith(sourceId)
  })

  it('rejects bad inputs and cancellation before host operations and hides diagnostics', async () => {
    for (const sourceIds of [[sourceId, sourceId], ['private']]) {
      await expect(invoke(routes.SetExtensionSourceOrder, { sourceIds })).rejects.toThrow(
        /^Browser cookie operation failed/
      )
    }
    await expect(
      invoke(routes.SetExtensionSourceOrder, { sourceIds: [], token: 'private' })
    ).rejects.toThrow()
    await expect(
      invoke(routes.SetExtensionSourceOrder, { sourceIds: [] }, AbortSignal.abort('private'))
    ).rejects.toThrow('cancelled')
    expect(extension.setExtensionCookieSourceOrder).not.toHaveBeenCalled()
    for (const extra of [{ cookie: 'private' }, { cookiesPath: 'relative.txt' }]) {
      await expect(
        invoke(routes.InspectCookieHealth, { input: { ...input, ...extra } })
      ).rejects.toThrow()
    }
    expect(extension.extensionCookieHealth).not.toHaveBeenCalled()
    extension.getExtensionCookieConnection.mockImplementation(() => {
      throw new Error('private')
    })
    await expect(invoke(routes.GetExtensionConnection)).rejects.toThrow(
      /^Browser cookie operation failed\. Check the arguments and refresh extension sources\.$/
    )
  })
})
