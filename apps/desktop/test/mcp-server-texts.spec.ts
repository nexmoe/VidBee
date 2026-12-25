import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// The texts need only the tool definitions, so every host behind the tools is empty.
vi.mock('electron', () => ({ app: { getVersion: () => '0.0.0' }, nativeImage: {} }))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../src/main/lib/agent-capability-host', () => ({ getAgentSettings: vi.fn() }))
vi.mock('../src/main/lib/agent-chat-runner', () => ({}))
vi.mock('../src/main/lib/agent-chat-store', () => ({}))
vi.mock('../src/main/lib/agent-management-host', () => ({}))
vi.mock('../src/main/lib/ai-prompt-runner', () => ({}))
vi.mock('../src/main/lib/ai-store', () => ({}))
vi.mock('../src/main/lib/download-facade', () => ({}))
vi.mock('../src/main/lib/download-metadata', () => ({}))
vi.mock('../src/main/lib/export-video-subtitles', () => ({}))
vi.mock('../src/main/lib/extension-cookies', () => ({}))
vi.mock('../src/main/lib/history-manager', () => ({}))
vi.mock('../src/main/lib/markdown-pdf', () => ({}))
vi.mock('../src/main/lib/mermaid-diagrams', () => ({}))
vi.mock('../src/main/lib/parties/PartyOperations', () => ({}))
vi.mock('../src/main/lib/settings-host', () => ({}))
vi.mock('../src/main/lib/share-capture-window', () => ({}))
vi.mock('../src/main/lib/share-image-split', () => ({}))
vi.mock('../src/main/lib/subscriptions-host', () => ({}))
vi.mock('../src/main/lib/task-queue-host', () => ({}))
vi.mock('../src/main/lib/transcript-host', () => ({}))
vi.mock('../src/main/lib/ytdlp-kernel-host', () => ({}))
vi.mock('../src/main/lib/legacy/McpBrowserCookies.entry', () => ({}))
vi.mock('../src/main/lib/legacy/McpFiles.entry', () => ({}))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: {} }))

import { createDesktopMcpServer } from '../src/main/mcp/server'

const client = new Client({ name: 'texts', version: '0.0.0' })
const toolWord = /\b[a-z]+(?:_[a-z]+)+\b/g
/** A tool name followed by the fields to call it with, such as `name action=start with enabled=false`. */
const callWithFields = /\b([a-z]+(?:_[a-z]+)+)((?:(?:,| and| with)? [a-zA-Z]+=[a-z0-9_["\]-]+)+)/g

let schemas: Record<string, { properties: Record<string, unknown>; text: string }> = {}
let instructions = ''
const texts: Record<string, string> = {}

async function prompt(name: string, argument: string) {
  const { messages } = await client.getPrompt({ name, arguments: { [argument]: 'northline' } })
  return messages.map(({ content }) => (content.type === 'text' ? content.text : '')).join('\n')
}
/** Agents follow a text from the start, so a step has to come before the steps that depend on it. */
function expectOrder(text: string, ...parts: string[]) {
  let from = 0
  for (const part of parts) {
    const at = text.indexOf(part, from)
    expect(at, `"${part}" is missing after position ${from}`).toBeGreaterThanOrEqual(0)
    from = at + part.length
  }
}

describe('Texts of the Desktop MCP server', () => {
  beforeAll(async () => {
    const [near, far] = InMemoryTransport.createLinkedPair()
    await Promise.all([createDesktopMcpServer().connect(far), client.connect(near)])
    const { tools } = await client.listTools()
    schemas = Object.fromEntries(
      tools.map(({ name, inputSchema }) => [
        name,
        { properties: inputSchema.properties ?? {}, text: JSON.stringify(inputSchema) }
      ])
    )
    instructions = client.getInstructions() ?? ''
    texts.instructions = instructions
    for (const { name, arguments: fields = [] } of (await client.listPrompts()).prompts) {
      texts[name] = await prompt(name, fields[0].name)
    }
  })

  it('names only tools, fields and values that exist', () => {
    for (const [source, text] of Object.entries(texts)) {
      for (const [word] of text.matchAll(toolWord)) {
        const isValue = Object.values(schemas).some((schema) => schema.text.includes(`"${word}"`))
        expect(word in schemas || isValue, `${source} names ${word}`).toBe(true)
      }
      for (const [, name, fields] of text.matchAll(callWithFields)) {
        const schema = schemas[name]
        for (const [, field, value] of fields.matchAll(/([a-zA-Z]+)=([a-z0-9_["\]-]+)/g)) {
          const label = `${source} calls ${name} with ${field}=${value}`
          expect(schema?.properties, label).toHaveProperty(field)
          if (/^[a-z_]+$/.test(value) && !['true', 'false'].includes(value)) {
            expect(schema?.text, label).toContain(`"${value}"`)
          }
        }
      }
    }
  })

  it('lets the user decide about downloads before the party is mapped', () => {
    const text = texts.grow_party_library
    expectOrder(
      text,
      'get_party_folders',
      'get_map_queue',
      'autoDownload=true',
      'ask',
      'control_map_queue action=set_auto_download with enabled=false',
      'control_map_queue action=start',
      'preview_party_downloads',
      'Only after the user agrees',
      'start_party_downloads'
    )
  })

  it('tells what to do when the mapping queue refuses the run or a step fails', () => {
    const text = texts.grow_party_library
    expectOrder(text, 'control_map_queue action=start', 'accepted=false')
    expect(text).toContain('queue.partyId')
    expect(text).toContain('control_map_queue action=retry')
    expect(text).toContain('control_map_queue action=resume')
  })

  // A pause by hand leaves no reason, and a cancelled batch never becomes complete.
  it('does not wait for a batch that was cancelled or resume one that was paused by hand', () => {
    expectOrder(
      texts.grow_party_library,
      'list_party_download_batches',
      'complete or cancelled',
      'control_party_downloads action=resume',
      'without a reason',
      'ask the user',
      'control_party_downloads action=retry'
    )
  })

  it('reviews the new files only after a scan that follows the downloads', () => {
    expectOrder(
      texts.grow_party_library,
      'start_party_downloads',
      'list_party_download_batches',
      'refresh_parties',
      'list_party_appearances with verdict=unjudged',
      'verify_party_item',
      'judge_party_appearance'
    )
  })

  it('names every tool that needs a token and the ones that download or move without one', () => {
    const needToken = Object.entries(schemas).flatMap(([name, { properties }]) =>
      'token' in properties ? [name] : []
    )
    expect(needToken.length).toBeGreaterThan(0)
    const atOnce = [
      'add_party_links',
      'recover_party_post',
      'control_map_queue',
      'set_party_folder',
      'move_party_media',
      'run_party_recovery'
    ]
    for (const name of [...needToken, ...atOnce]) {
      expect(instructions, name).toContain(name)
    }
    expectOrder(instructions, 'get_party_folders', 'set_party_folder', 'control_map_queue')
  })

  it('says which rows block a whole account link', async () => {
    const { tools } = await client.listTools()
    const text = tools.find(({ name }) => name === 'preview_party_accounts')?.description ?? ''
    // PartyStore.spec.mjs shows that one such row takes the token away from the new accounts beside it.
    expectOrder(text, 'footprints', 'site', 'handle', 'action=retire', 'action=restore')
    expectOrder(text, 'token is null', 'invalid', 'ambiguous', 'another party', 'action=transfer')
  })

  it('sends agents that want the party folder from partyIds to add_party_links', async () => {
    const { tools } = await client.listTools()
    for (const name of ['download_media', 'download_batch']) {
      const { properties = {} } = tools.find((tool) => tool.name === name)?.inputSchema ?? {}
      expect(JSON.stringify(properties), name).toMatch(
        /partyIds.*"description":"[^"]*add_party_links/
      )
    }
  })
})
