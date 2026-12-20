import { readFileSync } from 'node:fs'
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, vi } from 'vitest'
import { createMcpSettingsTools } from '../src/main/mcp/settings-tools'
import { settingsStoreLayer } from '../src/main/SettingsStore.driver'
import { SettingsStore } from '../src/main/SettingsStore.service'
import { makeSettings } from '../src/main/settings'
import { BrowserCookiesRpcs } from '../src/shared/BrowserCookies.rpc'
import { SettingKey } from '../src/shared/Settings.model'
import { SettingsRpcs } from '../src/shared/Settings.rpc'
import { TranscriptRpcs } from '../src/shared/Transcript.rpc'
import { defaultSettings } from '../src/shared/types'
import { WHATS_NEW_ID } from '../src/shared/whats-new'

const host = vi.hoisted(() => ({
  runSettings: vi.fn(),
  refresh: vi.fn(),
  send: vi.fn(),
  get: vi.fn(),
  shouldPromptWhatsNew: vi.fn(),
  markWhatsNewSeen: vi.fn(),
  reset: vi.fn(),
  update: vi.fn(),
  patch: vi.fn()
}))
vi.mock('electron', () => ({
  app: {},
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: host.send } }] }
}))
vi.mock('../src/main/legacy/foundation-events', () => ({ publishFoundationSettings: vi.fn() }))
vi.mock('../src/main/legacy/foundation-runtime', () => ({ installSettingsEffects: vi.fn() }))
vi.mock('../src/main/utils/auto-launch', () => ({ applyAutoLaunchSetting: vi.fn() }))
vi.mock('../src/main/utils/dock', () => ({ applyDockVisibility: vi.fn() }))
vi.mock('../src/main/lib/app-icon-menu', () => ({ refreshAppIconMenus: host.refresh }))
vi.mock('../src/main/settings.compatibility', () => ({
  settingsManager: host,
  runSettings: host.runSettings
}))
vi.mock('../src/main/lib/settings-host', () => ({
  resetAgentSettings: host.reset,
  updateDesktopSettings: host.update
}))
vi.mock('../src/main/lib/agent-capability-host', () => ({
  getAgentSettings: () => ({ settings: { proxy: 'REDACTED', theme: 'dark' } }),
  updateAgentSettings: host.patch,
  manageAgentAi: vi.fn()
}))
vi.mock('../src/main/lib/extension-cookies', () => ({
  getExtensionCookieConnection: () => ({
    sources: [{ id: 'one', browser: 'chrome', token: 'private' }]
  })
}))
vi.mock('../src/main/lib/task-queue-host', () => ({}))
vi.mock('../src/main/lib/ytdlp-kernel-host', () => ({}))

const tools = createMcpSettingsTools()
const invoke = (name: string, input: unknown, signal = new AbortController().signal) => {
  const tool = tools.find((candidate) => candidate.definition.name === name)
  if (!tool) {
    throw new Error('Missing settings tool')
  }
  return tool.execute(input, signal)
}

describe('MCP settings', () => {
  beforeEach(() => vi.resetAllMocks())

  it('reads only known keys, masks the proxy and excludes extension tokens', async () => {
    host.get.mockReturnValue('ask')
    expect(await invoke('get_setting', { key: 'proxy' })).toEqual({
      key: 'proxy',
      value: 'REDACTED'
    })
    expect(await invoke('get_setting', { key: 'agentManagementTools' })).toMatchObject({
      value: 'ask'
    })
    expect(
      JSON.stringify(await invoke('get_setting', { key: 'extensionCookieSources' }))
    ).not.toContain('private')
    await expect(invoke('get_setting', { key: 'unknown' })).rejects.toThrow()
    await expect(invoke('get_setting', { key: 'theme', other: true })).rejects.toThrow()
    for (const key of SettingKey.literals) {
      expect(await invoke('get_setting', { key })).toMatchObject({ key })
    }
  })

  it('prevents permission escalation and credential writes before reaching the host', async () => {
    for (const input of [
      { agentManagementTools: 'full' },
      { theme: 'dark', agentManagementTools: 'auto' },
      { proxy: 'https://user:pass@example.org' },
      { proxy: 'https://example.org?token=x' },
      { extensionCookieSources: [] }
    ]) {
      await expect(invoke('update_settings', input)).rejects.toThrow()
    }
    expect(host.patch).not.toHaveBeenCalled()
    await invoke('update_settings', { theme: 'dark' })
    expect(host.patch).toHaveBeenCalledWith(
      { theme: 'dark' },
      expect.objectContaining({ approvedPath: true })
    )
  })

  it('uses the current release and the Desktop TikTok preference', async () => {
    host.shouldPromptWhatsNew.mockReturnValueOnce(true).mockReturnValue(false)
    expect(await invoke('get_whats_new_status', {})).toEqual({
      id: WHATS_NEW_ID,
      shouldPrompt: true
    })
    await expect(invoke('mark_whats_new_seen', { id: 'stale' })).rejects.toThrow()
    expect(await invoke('mark_whats_new_seen', { id: WHATS_NEW_ID })).toMatchObject({
      shouldPrompt: false
    })
    expect(host.markWhatsNewSeen).toHaveBeenCalledTimes(1)
    await expect(invoke('set_tiktok_sign_in', { mode: 'unknown' })).rejects.toThrow()
    await invoke('set_tiktok_sign_in', { mode: 'dedicated' })
    expect(host.update).toHaveBeenCalledExactlyOnceWith({ tiktokSignIn: 'dedicated' })
  })

  it('refreshes native menu labels after reset and before notifying open windows', async () => {
    const { resetAgentSettings } = await vi.importActual<
      typeof import('../src/main/lib/settings-host')
    >('../src/main/lib/settings-host')
    host.runSettings.mockImplementationOnce(() => {
      throw new Error('write failed')
    })
    expect(resetAgentSettings).toThrow('write failed')
    expect(host.refresh).not.toHaveBeenCalled()
    expect(host.send).not.toHaveBeenCalled()
    resetAgentSettings()
    expect(host.refresh).toHaveBeenCalledTimes(1)
    expect(host.send).toHaveBeenCalledExactlyOnceWith('settings:changed')
    expect(host.refresh).toHaveBeenCalledBefore(host.send)
  })

  it('requires confirmation and observes cancellation before reset', async () => {
    for (const input of [{}, { confirm: false }, { confirm: true, agentManagementTools: 'auto' }]) {
      await expect(invoke('reset_settings', input)).rejects.toThrow()
    }
    await expect(invoke('reset_settings', { confirm: true }, AbortSignal.abort())).rejects.toThrow()
    expect(host.reset).not.toHaveBeenCalled()
    host.get.mockReturnValue('ask')
    expect(await invoke('reset_settings', { confirm: true })).toEqual({
      reset: true,
      agentManagementTools: 'ask'
    })
    expect(host.reset).toHaveBeenCalledTimes(1)
  })

  it('replaces the entire document once with the original management permission, without clearing', async () => {
    for (const mode of ['ask', 'auto', 'full']) {
      const replace = vi.fn()
      const clear = vi.fn()
      const layer = settingsStoreLayer({
        open: () => ({
          environment: {
            effectiveDefaults: defaultSettings,
            defaultDownloadPath: '/downloads',
            oldDefaultDownloadPath: '/old',
            portable: false,
            portableRoot: '',
            previousPortableRoot: '',
            hadExistingStore: true
          },
          get: (key) => (key === 'agentManagementTools' ? mode : undefined),
          document: () => ({}),
          set: vi.fn(),
          replace,
          clear
        }),
        mkdir: vi.fn(),
        rememberPortableRoot: vi.fn(),
        locale: vi.fn(),
        resolve: vi.fn(),
        relative: vi.fn(),
        join: vi.fn(),
        isAbsolute: vi.fn(),
        trim: vi.fn()
      })
      await Effect.runPromise(
        SettingsStore.use((service) => {
          const store = service.forCall({ use: (body) => body(), cleanup: vi.fn() })
          return Effect.andThen(
            store.initialize,
            makeSettings(store).resetPreservingAgentPermission
          )
        }).pipe(Effect.provide(layer))
      )
      expect(clear).not.toHaveBeenCalled()
      expect(replace).toHaveBeenCalledExactlyOnceWith(
        { ...defaultSettings, agentManagementTools: mode },
        'overwrite'
      )
    }
  })
})
it('accounts for each Transcript, Settings and BrowserCookies RPC once and names discoverable tools', () => {
  const ledger = readFileSync(
    new URL('../../../goals/mcp-agent-parity/history/2026-12-19-settings.md', import.meta.url),
    'utf8'
  )
  const discovery: { result: { tools: { name: string }[] } } = JSON.parse(
    readFileSync(new URL('./golden/mcp--tools-list.json', import.meta.url), 'utf8')
  )
  const names = discovery.result.tools.map((tool) => tool.name)
  for (const [domain, group] of Object.entries({
    Transcript: TranscriptRpcs,
    Settings: SettingsRpcs,
    BrowserCookies: BrowserCookiesRpcs
  })) {
    const section = ledger.split(`## ${domain}\n`)[1]?.split('\n## ')[0] ?? ''
    const rows = [...section.matchAll(/^\| (\w+) \| (.+) \|$/gm)].filter(
      (row) => row[1] !== 'Procedure'
    )
    expect(rows.map((row) => `${domain}.${row[1]}`).sort()).toEqual(
      [...group.requests.keys()].sort()
    )
    for (const [, action, route] of rows) {
      const toolsInRow = [...route.matchAll(/`([a-z]+_\w+)`/g)]
      if (!toolsInRow.length) {
        expect(route, action).toMatch(/^(?:Step 15 event replay)/)
      }
      for (const [, name] of toolsInRow) {
        expect(names, action).toContain(name)
      }
    }
  }
})
