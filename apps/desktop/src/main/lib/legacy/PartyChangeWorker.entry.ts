import { parentPort, workerData } from 'node:worker_threads'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { Command, type Reply } from '../parties/PartyChangeWorker.model'
import { makeDirectory } from '../parties/PartyDirectory'
import { makeEvidence } from '../parties/PartyEvidence'
import { makeSession } from '../parties/PartySession'
import { fail } from '../parties/PartyStore'
import { withPartyChangeStore } from './PartyStorage.driver'

// One command per worker. The connection closes before the reply is posted.
// A terminated worker cannot retry an uncertain commit.
const execute = (command: Command) =>
  withPartyChangeStore<Reply>(command.userData, (db) =>
    Effect.gen(function* () {
      const directory = makeDirectory({ db, evidence: makeEvidence(db), session: makeSession() })
      if (command.kind === 'preview') {
        if (command.draft.action === 'link') {
          return yield* fail('invalid')
        }
        const result = yield* directory.prepare(command.draft)
        return { kind: 'preview' as const, summary: result }
      }
      const delta = yield* directory.commit(command.draft, command.revision)
      return { kind: 'committed' as const, ...delta }
    })
  )

const request: unknown = workerData
const handle = S.is(Command)(request) ? execute(request) : fail('invalid')
const complete = (result: Reply) => parentPort?.postMessage(result)
void Effect.runPromise(
  handle.pipe(
    Effect.match({
      onSuccess: complete,
      onFailure: ({ code }) => complete({ kind: 'failed', code })
    })
  )
).catch(() => complete({ kind: 'failed', code: 'unavailable' }))
