import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import { normalize } from '../../scripts/port/golden/normalize.mjs'
import { runPartyDownloadCases } from '../../scripts/port/golden/party-cases.mjs'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makeDownloadBatches } from '../../src/main/lib/parties/PartyDownloadBatches.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { createMcpPartyTools } from '../../src/main/mcp/party-tools.js'

const operations = vi.hoisted(() => ({}))
vi.mock('../../src/main/lib/download-facade', () => ({ downloadEngine: {} }))
vi.mock('../../src/main/lib/parties/PartyOperations', () => ({ partyOperations: operations }))

const tools = createMcpPartyTools()
const fixture = (name) => new URL(`../golden/mcp--${name}.json`, import.meta.url)
const read = (name) => JSON.parse(readFileSync(fixture(name), 'utf8'))
it('publishes the recorded MCP schemas for Party downloads', () => {
  const listing = read('tools-list')
  const definitions = tools
    .map(({ definition }) => definition)
    .filter(({ name }) => name.includes('party_download'))
  expect(definitions).toHaveLength(4)
  expect(listing.result.tools.filter(({ name }) => name.includes('party_download'))).toEqual(
    definitions
  )
})

it('matches the MCP batch fixtures without touching the network or queue', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-mcp-batches-'))
  const storage = makePartyStorage(root)
  try {
    const db = await Effect.runPromise(storage.open)
    const app = makePartyServices({ db, storage, files: {}, liveTask: () => false })
    const port = { prepare: vi.fn(), admit: vi.fn(), status: vi.fn() }
    const batches = makeDownloadBatches(port)
    operations.PreviewDownloads = (input, client) => batches.preview(app, input, client)
    operations.StartDownloads = (input, client) => batches.start(app, input, client)
    operations.DownloadBatches = (input) => batches.list(app, input)
    operations.ControlDownloads = (input) => batches.control(app, input)
    await runPartyDownloadCases(async (label, name, input) => {
      const tool = tools.find((entry) => entry.definition.name === name)
      const response = await tool.execute(input, new AbortController().signal).then(
        (result) => ({
          content: [{ type: 'text', text: JSON.stringify({ result }) }],
          structuredContent: { result }
        }),
        (error) => ({ content: [{ type: 'text', text: error.message }], isError: true })
      )
      expect(normalize({ status: 200, result: response })).toEqual(read(`${name}--${label}`))
      return response.structuredContent?.result
    })
    expect(port.prepare).not.toHaveBeenCalled()
    expect(port.admit).not.toHaveBeenCalled()
  } finally {
    storage.close()
    rmSync(root, { recursive: true, force: true })
  }
})
