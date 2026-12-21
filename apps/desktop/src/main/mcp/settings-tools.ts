import { TikTokSignIn } from '@vidbee/downloader-core/social-media'
import * as S from 'effect/Schema'
import { app } from 'electron'
import { z } from 'zod'
import {
  agentAiSettingsSchema,
  agentSettingsSchema
} from '../../compatibility/shared/agent-settings'
import { SettingKey } from '../../shared/Settings.model'
import { WHATS_NEW_ID } from '../../shared/whats-new'
import { getAgentSettings, manageAgentAi, updateAgentSettings } from '../lib/agent-capability-host'
import { getExtensionCookieConnection } from '../lib/extension-cookies'
import { resetAgentSettings, updateDesktopSettings } from '../lib/settings-host'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { getYtDlpKernelService } from '../lib/ytdlp-kernel-host'
import { settingsManager } from '../settings.compatibility'
import { defineMcpSchemaTool, defineMcpTool } from './tool'

const read = { readOnlyHint: true, idempotentHint: true }

function getSetting(key: SettingKey) {
  switch (key) {
    case 'agentManagementTools':
    case 'lastSeenWhatsNew':
      return settingsManager.get(key)
    case 'tiktokSignIn':
      return settingsManager.get(key) ?? 'auto'
    case 'extensionCookieSources':
      return getExtensionCookieConnection().sources.map(
        ({ id, browser, variant, lastConnectedAt }) => ({
          id,
          browser,
          variant,
          lastConnectedAt
        })
      )
    default: {
      // Keep the public projection, especially for the redacted proxy.
      const { settings } = getAgentSettings()
      return settings[key] ?? null
    }
  }
}

/** Publish app health and validated public settings while keeping saved credentials private. */
export function createMcpSettingsTools() {
  return [
    defineMcpTool(
      'get_app_status',
      'Read Desktop version/platform, downloader readiness, extension connection and queue status.',
      z.object({}),
      () => ({
        version: app.getVersion(),
        platform: process.platform,
        ytDlp: getYtDlpKernelService().getStatus(),
        extension: getExtensionCookieConnection(),
        queue: getDesktopTaskQueue().stats()
      }),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_settings',
      'Read public Desktop preferences. API keys, cookie contents and proxy credentials are never returned.',
      z.object({}),
      getAgentSettings,
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'get_setting',
      'Read one Desktop preference. agentManagementTools is read-only. For source removal revisions use get_extension_connection. Proxy credentials stay redacted.',
      S.Struct({ key: SettingKey }),
      ({ key }) => ({ key, value: getSetting(key) }),
      read
    ),
    defineMcpSchemaTool(
      'set_tiktok_sign_in',
      'Select which existing sign-in to use for TikTok downloads. No credentials are accepted and this does not open a sign-in window.',
      S.Struct({ mode: TikTokSignIn }),
      ({ mode }, signal) => {
        signal.throwIfAborted()
        updateDesktopSettings({ tiktokSignIn: mode })
        return { mode: getSetting('tiktokSignIn') }
      },
      { idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'get_whats_new_status',
      'Check whether Desktop should show the current release card.',
      S.Record(S.String, S.Never),
      () => ({ id: WHATS_NEW_ID, shouldPrompt: settingsManager.shouldPromptWhatsNew() }),
      read
    ),
    defineMcpSchemaTool(
      'mark_whats_new_seen',
      'Dismiss the current release card using the ID from get_whats_new_status.',
      S.Struct({ id: S.Literal(WHATS_NEW_ID) }),
      (_, signal) => {
        signal.throwIfAborted()
        settingsManager.markWhatsNewSeen()
        return { id: WHATS_NEW_ID, shouldPrompt: settingsManager.shouldPromptWhatsNew() }
      },
      { idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'reset_settings',
      'Reset Desktop preferences including paths, login, cookie sources and queue defaults. Preserves the built-in agent management permission. Review get_settings first and supply confirm=true. Does not remove downloaded media.',
      S.Struct({ confirm: S.Literal(true) }),
      (_, signal) => {
        signal.throwIfAborted()
        resetAgentSettings()
        return { reset: true, agentManagementTools: settingsManager.get('agentManagementTools') }
      },
      { destructiveHint: true }
    ),
    defineMcpTool(
      'update_settings',
      'Patch declared Desktop preferences, including download/subtitle defaults, language/theme, concurrency and ASR tier. Unspecified fields are preserved. Paths must be absolute; the ASR tier must be installed.',
      agentSettingsSchema,
      (input, signal) => {
        if (input.proxy) {
          const proxy = URL.parse(input.proxy)
          if (!proxy || proxy.username || proxy.password || proxy.search || proxy.hash) {
            throw new Error('Use a proxy URL without credentials, query or fragment.')
          }
        }
        return updateAgentSettings(input, { approvedPath: true, signal })
      },
      { idempotentHint: true }
    ),
    defineMcpTool(
      'get_ai_settings',
      'Read configured AI providers and saved prompts without API keys or embedded endpoint credentials.',
      z.object({}),
      () => manageAgentAi({ action: 'list' }),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'manage_ai_settings',
      'Manage provider models/capabilities, select or test saved providers, inspect/select Cloud models, and save/delete/restore prompts. Reuse saved keys through copyApiKeyFromId; configure new secrets inside Desktop Settings.',
      agentAiSettingsSchema,
      (input) => manageAgentAi(input),
      { destructiveHint: true, openWorldHint: true }
    )
  ]
}
