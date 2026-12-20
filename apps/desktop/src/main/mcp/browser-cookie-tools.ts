import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import path from 'node:path'
import {
  CookieBrowserId,
  CookieHealth,
  InstalledCookieBrowser
} from '@vidbee/downloader-core/Cookie.model'
import * as S from 'effect/Schema'
import { ExtensionCookieConnection } from '../../shared/extension-cookies'
import { mcpBrowserCookies as host } from '../lib/legacy/McpBrowserCookies.entry'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const read = { readOnlyHint: true, idempotentHint: true }
const empty = S.Record(S.String, S.Never)
const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/))
const profile = S.String.check(S.isMaxLength(4096), S.isPattern(/^[^\0\r\n]*$/))
const cookiesPath = profile.check(
  S.isTrimmed(),
  S.makeFilter((value) => !value || path.isAbsolute(value))
)
const browser = S.Union([CookieBrowserId, S.Literal('none'), S.Literal('')])
const validation = S.Struct({
  valid: S.Boolean,
  reason: S.optional(
    S.Literals([
      'browserUnsupported',
      'empty',
      'cookiesFileNotFound',
      'pathNotFound',
      'profileNotFound'
    ])
  )
})

// Extension site labels and IDs come from clients. Count them without returning arbitrary text.
function siteCounts(sites: readonly { expired: boolean }[]) {
  return { total: sites.length, expired: sites.filter((site) => site.expired).length }
}

function connection(value: ExtensionCookieConnection) {
  const current = S.decodeUnknownSync(ExtensionCookieConnection)(value)
  const sources = current.sources.map((source) => {
    const identity = {
      id: S.decodeUnknownSync(digest)(source.id),
      browser: S.decodeUnknownSync(CookieBrowserId)(source.browser),
      variant: source.variant,
      legacy: source.legacy,
      lastConnectedAt: source.lastConnectedAt
    }
    return {
      ...identity,
      connected: source.connected,
      lastSeenAt: source.lastSeenAt,
      sites: siteCounts(source.sites),
      revision: createHash('sha256').update(JSON.stringify(identity)).digest('hex')
    }
  })
  return {
    connected: current.connected,
    activeSourceId: sources.find((source) => source.connected)?.id,
    sites: siteCounts(current.sites),
    sources
  }
}

// Both schema diagnostics and host exceptions can contain private input.
function protect(tool: DesktopMcpTool): DesktopMcpTool {
  return {
    definition: tool.definition,
    async execute(input, signal) {
      try {
        return await tool.execute(input, signal)
      } catch {
        throw new Error(
          signal.aborted
            ? 'Browser cookie operation cancelled.'
            : 'Browser cookie operation failed. Check the arguments and refresh extension sources.'
        )
      }
    }
  }
}

export function createMcpBrowserCookieTools() {
  return [
    defineMcpSchemaTool(
      'list_installed_browsers',
      'List detected browser IDs and whether Desktop supports reading their cookies.',
      empty,
      () => S.decodeUnknownSync(S.Array(InstalledCookieBrowser))(host.installed()),
      read
    ),
    defineMcpSchemaTool(
      'get_extension_connection',
      'Read extension sources in priority order, connection state, site counts and removal revisions.',
      empty,
      () => connection(host.connection()),
      read
    ),
    defineMcpSchemaTool(
      'set_extension_source_order',
      'Prioritize source IDs from get_extension_connection. Omitted sources keep their relative order after these IDs.',
      S.Struct({ sourceIds: S.Array(digest).check(S.isMaxLength(64), S.isUnique()) }),
      ({ sourceIds }, signal) => {
        signal.throwIfAborted()
        return connection(host.order(sourceIds))
      },
      { idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'remove_extension_source',
      'Forget one offline extension source. Read get_extension_connection first and confirm its ID and revision. Refresh after a reconnect.',
      S.Struct({ sourceId: digest, revision: digest, confirm: S.Literal(true) }),
      ({ sourceId, revision }, signal) => {
        signal.throwIfAborted()
        const current = connection(host.connection())
        const matches = current.sources.filter((source) => source.id === sourceId)
        if (matches.length !== 1 || matches[0]?.connected || matches[0]?.revision !== revision) {
          throw new Error('Source unavailable')
        }
        return connection(host.remove(sourceId))
      },
      { destructiveHint: true }
    ),
    defineMcpSchemaTool(
      'inspect_cookie_health',
      'Check extension, absolute local cookie file, then browser in Desktop priority order. Use empty strings for unused fields. Returns status and site counts only. Never supply cookies.',
      S.Struct({ input: S.Struct({ browser, profile, cookiesPath }) }),
      ({ input }) => {
        if (input.cookiesPath) {
          const file = lstatSync(input.cookiesPath, { throwIfNoEntry: false })
          if (file && !file.isFile()) {
            throw new Error('Expected a regular file')
          }
        }
        const health = S.decodeUnknownSync(CookieHealth)(host.health(input))
        return {
          status: health.status,
          source: health.source,
          reason: health.reason,
          browser: S.is(CookieBrowserId)(health.browser) ? health.browser : undefined,
          sites: siteCounts(health.sites)
        }
      },
      read
    ),
    defineMcpSchemaTool(
      'get_browser_profile_path',
      'Resolve the default browser profile directory. An empty string means none was found.',
      S.Struct({ browser: CookieBrowserId }),
      ({ browser }) => host.profile(browser),
      read
    ),
    defineMcpSchemaTool(
      'validate_browser_profile_path',
      'Check a browser profile name or path and return validity and a reason code.',
      S.Struct({ browser: CookieBrowserId, profilePath: profile }),
      ({ browser, profilePath }) =>
        S.decodeUnknownSync(validation)(host.validate(browser, profilePath)),
      read
    )
  ].map(protect)
}
