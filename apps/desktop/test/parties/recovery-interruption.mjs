// Executed only by PartyRecovery.spec.mjs in a fresh process on its disposable database.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import * as Effect from 'effect/Effect'

const [, , root, point] = process.argv
assert.equal(dirname(root), tmpdir())
assert.match(basename(root), /^vidbee-isolated-party-recovery-[A-Za-z0-9]+$/)
const stop = () => process.exit(73)
const rename = fs.renameSync
const recovery = join(root, 'party-recovery')
fs.renameSync = (source, target) => {
  rename(source, target)
  if (point === 'snapshot' && target === join(recovery, 'library.db')) {
    stop()
  }
  if (point === 'generation' && target === join(recovery, 'generation')) {
    stop()
  }
  if (point === 'prior' && target === join(recovery, 'previous.db')) {
    stop()
  }
  if (point === 'damaged' && target === join(recovery, 'damaged.db')) {
    stop()
  }
  if (point === 'swap' && source === join(recovery, 'staging.db')) {
    stop()
  }
}
const remove = fs.rmSync
fs.rmSync = (path, options) => {
  if (point === 'clean' && path === join(recovery, 'restore-blocked')) {
    stop()
  }
  return remove(path, options)
}
syncBuiltinESMExports()
const { makePartyStorage } = await import('../../src/main/lib/legacy/PartyStorage.driver.ts')
const { makePartyServices } = await import('../../src/main/lib/parties/PartyServices.ts')
const owner = makePartyStorage(root)
if (point === 'damaged') {
  await Effect.runPromise(owner.restore(undefined, 'preserve'))
  assert.fail('damaged primary swap boundary not reached')
}
const db = await Effect.runPromise(owner.open)
if (point === 'prior' || point === 'swap') {
  await Effect.runPromise(owner.restore())
} else {
  const storage = {
    ...owner,
    block: (generation) =>
      owner.block(generation).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (point === 'block') {
              stop()
            }
          })
        )
      ),
    finish: point === 'commit' ? Effect.sync(stop) : owner.finish
  }
  const app = makePartyServices({
    db: point === 'transaction' ? { ...db, advance: () => Effect.sync(stop) } : db,
    storage,
    files: { inspect: () => Effect.succeed('stamp') },
    liveTask: () => false
  })
  const preview = await Effect.runPromise(
    app.library.previewForget(1, {
      partyId: 'p',
      itemId: 'a',
      version: 1
    })
  )
  await Effect.runPromise(app.recovery.forget(1, preview.token))
}
throw new Error('Requested interruption point was not reached')
