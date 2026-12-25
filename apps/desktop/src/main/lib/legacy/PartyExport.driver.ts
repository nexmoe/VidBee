import { randomUUID } from 'node:crypto'
import { linkSync } from 'node:fs'
import { open, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import Database from 'better-sqlite3'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import { graphContext } from '../parties/PartyGraph'

const state = S.decodeUnknownSync(S.Struct({ revision: S.Int, generation: S.Int, cleanup: S.Int }))
const node = S.decodeUnknownSync(S.Struct({ node: S.String }))

/** Export a consistent snapshot without ever materializing the entire graph in memory. */
export async function exportPartyGraph(userData: string, target: string, signal?: AbortSignal) {
  if (!target.toLowerCase().endsWith('.jsonld')) {
    throw new Error('Invalid graph extension')
  }
  const source = new Database(join(userData, 'parties.db'), {
    readonly: true,
    fileMustExist: true,
    timeout: 75
  })
  const staging = join(dirname(target), `.vidbee-${randomUUID()}.part`)
  let created = false
  try {
    const readState = () =>
      state(
        source.prepare('SELECT revision,generation,cleanup FROM library WHERE singleton=1').get()
      )
    const before = readState()
    if (before.cleanup) {
      throw PartyFailure.make({ code: 'cleanup' })
    }
    const file = await open(staging, 'wx', 0o600)
    created = true
    let nodes = 0
    try {
      let chunk = `{"@context":${graphContext},"@graph":[`
      for (const entry of source.prepare('SELECT node FROM party_graph').iterate()) {
        signal?.throwIfAborted()
        chunk += `${nodes ? ',' : ''}\n${node(entry).node}`
        nodes++
        if (chunk.length >= 65_536 || nodes % 128 === 0) {
          await file.writeFile(chunk, 'utf8')
          chunk = ''
          await setImmediate()
        }
      }
      await file.writeFile(`${chunk}\n]}\n`, 'utf8')
      await file.sync()
    } finally {
      await file.close()
    }
    signal?.throwIfAborted()
    const after = readState()
    if (
      before.revision !== after.revision ||
      before.generation !== after.generation ||
      after.cleanup
    ) {
      throw PartyFailure.make({ code: 'changed' })
    }
    // A file created after the save dialog must never be overwritten.
    linkSync(staging, target)
    return { saved: true, nodes }
  } finally {
    source.close()
    if (created) {
      await unlink(staging)
    }
  }
}
