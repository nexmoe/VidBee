import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as Semaphore from 'effect/Semaphore'
import type { PartyFailure } from '../../../shared/Parties.model'
import { type Command, Reply } from '../parties/PartyChangeWorker.model'
import type { Directory } from '../parties/PartyDirectory'
import { fail } from '../parties/PartyStore'

export const partyChangeWorkerPath = (moduleDir: string): string =>
  join(
    moduleDir.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2'),
    'party-change-worker.js'
  )

export const makePartyChanges = (
  userData: string,
  workerPath = partyChangeWorkerPath(import.meta.dirname)
): Pick<Directory, 'prepare' | 'commit'> => {
  const permit = Semaphore.makeUnsafe(1)
  const run = (command: Command) =>
    permit.withPermit(
      Effect.callback<Reply, PartyFailure>((resume) => {
        let worker: Worker
        try {
          worker = new Worker(workerPath, { execArgv: [], workerData: command })
        } catch {
          return resume(fail('unavailable'))
        }
        let reply: Reply | undefined
        let failed = false
        const reject = () => {
          failed = true
        }
        worker.once('error', reject)
        worker.once('messageerror', reject)
        worker.on('message', (value: unknown) => {
          if (reply || !S.is(Reply)(value)) {
            reject()
            return
          }
          reply = value
        })
        // Do not release the host gate early on an exception or renderer disconnect.
        worker.once('exit', (code) => {
          if (failed || code !== 0 || !reply) {
            return resume(fail('unavailable'))
          }
          return resume(reply.kind === 'failed' ? fail(reply.code) : Effect.succeed(reply))
        })
      }).pipe(Effect.uninterruptible)
    )
  return {
    prepare: (draft) =>
      run({ kind: 'preview', userData, draft }).pipe(
        Effect.flatMap((reply) =>
          reply.kind === 'preview' ? Effect.succeed(reply.summary) : fail('unavailable')
        )
      ),
    commit: (draft, revision) =>
      run({ kind: 'commit', userData, draft, revision }).pipe(
        Effect.flatMap((reply) =>
          reply.kind === 'committed'
            ? Effect.succeed({ revision: reply.revision })
            : fail('unavailable')
        )
      )
  }
}
