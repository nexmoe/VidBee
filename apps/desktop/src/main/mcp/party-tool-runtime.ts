import path from 'node:path'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure, type Request, requests } from '../../shared/Parties.model'
import { type PartyMethod, partyOperations } from '../lib/parties/PartyOperations'
import { defineMcpSchemaTool } from './tool'

/**
 * Cursor and preview-token scope shared by every MCP session. Renderer documents use positive
 * transport client IDs, so a negative ID never collides with a window.
 */
export const MCP_PARTY_CLIENT = -1

/** Explain each recoverable failure in terms of the next call an agent should make. */
const failureHints: Record<PartyFailure['code'], string> = {
  invalid: 'The request does not match the current record; re-read it and retry with fresh values.',
  claimed: 'The account is already linked to another party; preview a transfer instead.',
  stalePreview: 'The preview token expired or the library changed; run the preview tool again.',
  staleCursor: 'The cursor is no longer valid; restart paging without a cursor.',
  conflict: 'Another change won the race; re-read the record and retry.',
  changed: 'The library changed since it was read; re-read and retry.',
  missing: 'The party, account or item no longer exists.',
  pending: 'Work for this record is still running; wait and read status again.',
  partial: 'Only part of the library could be read; retry after the scan finishes.',
  unavailable: 'The party library is unavailable right now; read get_party_status.',
  cleanup: 'Storage cleanup is still running; retry later.',
  newer: 'The library was written by a newer VidBeep version.',
  recovery: 'The library needs recovery; read get_party_status and run_party_recovery.',
  oversize: 'The selection is too large; narrow it.',
  cancelled: 'The operation was cancelled.',
  folder:
    'The folder cannot be used. Give an absolute path to a folder that exists or can be created, on a connected drive that VidBeep may write to.'
}

/** Run one shared Parties operation as the MCP client, turning PartyFailure into actionable text. */
export async function run<A>(
  effect: Effect.Effect<A, PartyFailure>,
  signal: AbortSignal
): Promise<A> {
  const exit = await Effect.runPromiseExit(effect, { signal })
  if (Exit.isSuccess(exit)) {
    return exit.value
  }
  const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause))
  if (failure instanceof PartyFailure) {
    const holder = failure.holder ? ` Holder: ${failure.holder.name} (${failure.holder.id}).` : ''
    throw new Error(`Party ${failure.code}: ${failureHints[failure.code]}${holder}`)
  }
  throw new Error(signal.aborted ? 'Party operation cancelled' : 'Party operation failed')
}

type Success<K extends PartyMethod> = Effect.Success<ReturnType<(typeof partyOperations)[K]>>

export const call = <K extends PartyMethod>(method: K, input: Request<K>, signal: AbortSignal) =>
  run(
    (
      partyOperations[method] as (
        value: Request<K>,
        client: number
      ) => Effect.Effect<Success<K>, PartyFailure>
    )(input, MCP_PARTY_CLIENT),
    signal
  )

/** Expose one Parties RPC procedure as a tool with the identical payload schema. */
export const procedure = <K extends PartyMethod>(
  name: string,
  method: K,
  description: string,
  annotations: Parameters<typeof defineMcpSchemaTool>[4] = {}
) =>
  defineMcpSchemaTool(
    name,
    description,
    requests[method] as unknown as S.Codec<Request<K>, unknown>,
    (input, signal) => call(method, input, signal),
    annotations
  )

export const read = { readOnlyHint: true, idempotentHint: true }
export const paging =
  'Pages hold up to `limit` rows (default 48, max 100); pass `next` back as `cursor` until it is null.'
export const absolute = S.String.check(
  S.isMaxLength(4096),
  S.makeFilter((value) => path.isAbsolute(value))
).annotate({
  description: 'An absolute path on this computer.'
})
