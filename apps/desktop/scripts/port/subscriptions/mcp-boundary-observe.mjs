import { main, retained, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const handlers = {},
    trace = []
  let outcome
  const definitions = [
    'list_subscriptions',
    'get_subscription',
    'test_subscription',
    'create_subscription',
    'update_subscription',
    'remove_subscription',
    'refresh_subscription',
    'list_subscription_items',
    'queue_subscription_item'
  ]
  const tools = definitions.map((name) => ({
    definition: { name },
    execute: async (input, signal) => {
      trace.push([name, input, signal.aborted])
      if (outcome?.failed) {
        throw outcome.error
      }
      return outcome?.value
    }
  }))
  const load = sourceLoader({
    $transform: transformer(mutation),
    electron: { app: { getVersion: () => 'fixture' } },
    '@modelcontextprotocol/sdk/server/index.js': {
      Server: class {
        setRequestHandler(schema, fn) {
          handlers[schema.shape.method.value] = fn
        }
      }
    },
    './subscription-tools': { createMcpSubscriptionTools: () => tools },
    './social-tools': { createMcpSocialTools: () => [] },
    './party-tools': { createMcpPartyTools: () => [] },
    './browser-cookie-tools': { createMcpBrowserCookieTools: () => [] },
    './settings-tools': { createMcpSettingsTools: () => [] },
    './download-tools': { createMcpDownloadTools: () => [] },
    './history-tools': { createMcpHistoryTools: () => [] },
    './file-tools': { createMcpFileTools: () => [] },
    './task-tools': { createMcpTaskTools: () => [] },
    './ai-tools': { createMcpAiTools: () => [] },
    './export-tools': { createMcpExportTools: () => [] },
    './transcript-tools': { createMcpTranscriptTools: () => [] }
  })
  load(`${main}mcp/server.ts`).createDesktopMcpServer()
  const rows = [],
    signal = new AbortController().signal
  for (const name of definitions) {
    for (const value of [undefined, null, false, 0, { queued: true, taskId: 'task' }]) {
      outcome = { value }
      rows.push({
        name,
        value: retained(value),
        result: await handlers['tools/call'](
          { params: { name, arguments: { id: 'sub' } } },
          { signal }
        )
      })
    }
  }
  for (const error of [
    new Error(`prefix ${'x'.repeat(4100)}`),
    new Error('Authorization: Bearer abcdefghijklmnopqrstuvwxyz token=super-secret-value'),
    false,
    'raw rejection'
  ]) {
    outcome = { failed: true, error }
    rows.push({
      error: retained(error),
      result: await handlers['tools/call'](
        { params: { name: 'refresh_subscription', arguments: { id: 'sub' } } },
        { signal }
      )
    })
  }
  outcome = { value: { subscriptions: [], total: 0, nextOffset: null } }
  rows.push({
    resource: await handlers['resources/read'](
      { params: { uri: 'vidbee://subscriptions' } },
      { signal }
    )
  })
  try {
    await handlers['tools/call']({ params: { name: 'unknown' } }, { signal })
  } catch (error) {
    rows.push({ unknown: retained(error) })
  }
  return retained({ rows, trace })
}
