import type { DesktopMcpTool } from './tool'

type JsonObject = Record<string, unknown>
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const item = 'Item id from list_party_library, list_party_appearances or verify_party_item.'
/** What each identifier or version field is and which tool returns it. */
const roles: Record<string, string> = {
  partyId: 'Party id from find_parties or create_party.',
  partyIds: 'Party ids from find_parties.',
  accountId: 'accountId of a linked account from list_party_profiles.',
  accountIds: 'accountId values from list_party_profiles.',
  itemId: item,
  mappedId: 'Post id: id from list_party_mapped_posts, or mappedId from get_party_health.',
  taskIds: 'Download ids from list_tasks or list_download_history.',
  version:
    'version of the item, from the same row as its id. It changes with the item, so read it again after a change.',
  generation: 'generation from get_party_curation.',
  revision: 'revision from get_party_curation.',
  draftVersion:
    'draftVersion from get_party_curation or from the answer to the last save_party_curation.',
  cursor: 'next from the previous page of this tool, with the same filters.'
}
const forTool: Record<string, Record<string, string>> = {
  preview_party_accounts: {
    partyId:
      'Id of the party whose accounts change, from find_parties. For transfer it is the party that receives the account.',
    accountId:
      'accountId from list_party_profiles: the account to retire, restore, unlink, transfer, join or split. For link it may be an unclaimed account.',
    targetId: 'Only for join: accountId of the account that remains after joining.',
    observationIds:
      'Only for split: id values from list_party_sources that belong to the new account. That tool lists one state per call.',
    undoId: 'Only for undo: undoId from get_party.'
  },
  apply_party_accounts: { token: 'token from preview_party_accounts.' },
  apply_party_recovery: { token: 'token from preview_party_recovery.' },
  start_party_downloads: { token: 'token from preview_party_downloads.' },
  forget_party_item: { token: 'token from preview_party_forget.' },
  list_party_download_batches: { id: 'Batch id from this tool or from start_party_downloads.' },
  control_party_downloads: {
    id: 'Batch id from list_party_download_batches or start_party_downloads.'
  },
  resolve_party_sources: {
    id: 'Source id from list_party_sources.',
    version: 'version of the source from the same row as its id.'
  },
  judge_party_appearance: {
    partyId: 'Id of a party whose library or appearances list shows the item.',
    targetId: 'Id of the party you judge, from find_parties. It can be the same as partyId.',
    expectedVersion:
      'version of the current answer for targetId from get_party_item_details section=parties; 0 when targetId is not listed there. This is not the item version.'
  },
  control_map_queue: {
    runId:
      'Only for pause, resume, retry and cancel: the run you mean, from queue.runId of get_map_queue or of the answer to start with accepted=true. A refused start returns the run that blocks it.'
  },
  move_party_media: { id: item },
  clear_party_ignore: {
    id: 'id from list_party_ignores.',
    revision: 'revision of the list_party_ignores page that returned the id.'
  },
  cancel_party_collection: { id: 'Collection id from list_party_collections.' }
}

const definitionKey = (value: unknown) =>
  isObject(value) && Object.keys(value).length === 1 && typeof value.$ref === 'string'
    ? value.$ref.replace('#/$defs/', '').replaceAll('~1', '/').replaceAll('~0', '~')
    : ''
/** Only the shared identifier and counter schemas say nothing about where a value comes from. */
const isGeneric = (key: string) => /\/Part[^/]*\.model\/(?:id|count)$/i.test(key)

/** Name the role of every generic id and version in an input schema. What is accepted stays the same. */
export function withPartyIdRoles(tool: DesktopMcpTool): DesktopMcpTool {
  const { name, inputSchema } = tool.definition
  const known = { ...roles, ...forTool[name] }
  const definitions = isObject(inputSchema.$defs) ? inputSchema.$defs : {}
  const describe = (field: string, value: unknown): unknown => {
    const description = known[field]
    const list = isObject(value) && isObject(value.items) ? value : undefined
    const key = definitionKey(list ? list.items : value)
    const definition = definitions[key]
    if (!(description && isGeneric(key) && isObject(definition))) {
      return visit(value)
    }
    const { title: _title, description: _generic, ...bounds } = definition
    return list ? { ...list, items: bounds, description } : { ...bounds, description }
  }
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(visit)
    }
    if (!isObject(value)) {
      return value
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        key === 'properties' && isObject(entry)
          ? Object.fromEntries(
              Object.entries(entry).map(([field, schema]) => [field, describe(field, schema)])
            )
          : visit(entry)
      ])
    )
  }
  const described = visit(inputSchema) as typeof inputSchema
  return { ...tool, definition: { ...tool.definition, inputSchema: described } }
}
