import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { it } from '@effect/vitest'
import * as RpcSchema from 'effect/rpc/RpcSchema'
import * as S from 'effect/Schema'
import { AiRpcs } from '../../src/renderer/src/transport/census/Ai.rpc.js'
import * as Downloads from '../../src/renderer/src/transport/census/Downloads.rpc.js'
import { AccountRpcs, McpRpcs } from '../../src/renderer/src/transport/census/Integration.rpc.js'
import { SubscriptionRpcs } from '../../src/renderer/src/transport/census/Subscription.rpc.js'
import { TranscriptRpcs } from '../../src/renderer/src/transport/census/Transcript.rpc.js'

const representation = (schema, original) => {
  const value = S.toRepresentation(schema)
  const failure = value.references['vidbee/shared/Downloads.model/DownloadsFailureEncoded']
  if (failure !== undefined) {
    const properties = failure.propertySignatures
    assert.deepEqual(
      properties.map((field) => field.name),
      ['_tag', 'operation', 'message', 'kind', 'legacyRejection']
    )
    const appended = properties.at(-1)
    assert.equal(appended.isOptional, true)
    assert.equal(appended.isMutable, false)
    assert.deepEqual(
      appended.type,
      S.toRepresentation(Downloads.LegacyRejectionObservation).representation
    )
    if (original) {
      failure.propertySignatures = properties.slice(0, -1)
      for (const key of Object.keys(
        S.toRepresentation(Downloads.LegacyRejectionObservation).references
      )) {
        assert.ok(key.startsWith('vidbee/shared/LegacyRejection.model/'))
        delete value.references[key]
      }
    }
  }
  return value
}
const digest = (schema, original = false) =>
  createHash('sha256')
    .update(JSON.stringify(representation(schema, original)))
    .digest('hex')
export const declarations = () => {
  const result = []
  for (const [capability, groups] of [
    ['downloads', Object.values(Downloads).filter((value) => value?.requests)],
    ['subscriptions', [SubscriptionRpcs]],
    ['transcription', [TranscriptRpcs]],
    ['ai-chat', [AiRpcs]],
    ['integrations', [McpRpcs, AccountRpcs]]
  ]) {
    for (const group of groups) {
      for (const [tag, rpc] of group.requests) {
        const stream = RpcSchema.getStreamSchemas(rpc.successSchema)
        result.push({
          capability,
          tag,
          stream: stream._tag === 'Some',
          payload: digest(rpc.payloadSchema),
          success: digest(rpc.successSchema, true),
          error: digest(rpc.errorSchema, true),
          successWithLegacyRejection: digest(rpc.successSchema),
          errorWithLegacyRejection: digest(rpc.errorSchema)
        })
      }
    }
  }
  return result.sort((a, b) => a.tag.localeCompare(b.tag))
}
it('frozen five-capability exact declaration census: 184 procedures, 169 unary and 15 streams', () => {
  const frozen = JSON.parse(readFileSync(new URL('./declarations.json', import.meta.url), 'utf8'))
  const baseline = JSON.parse(
    execFileSync('git', ['show', '4a112008:apps/desktop/test/transport-corpus/declarations.json'], {
      encoding: 'utf8'
    })
  )
  assert.deepEqual(
    frozen.declarations.map(
      ({ successWithLegacyRejection, errorWithLegacyRejection, ...original }) => original
    ),
    baseline.declarations
  )
  const actual = declarations()
  // Phase 9.2 preserves arbitrary stored quality/container strings on Create.
  // Keep the original corpus immutable and pin the complete revised payload.
  // Owner-approved additions (PLAN.md amendments 2026-12-05): the profile-mapping job queue.
  const unary = {
    capability: 'downloads',
    stream: false,
    success: 'b3eb853bdedd9e12304fae64af204b435c6c09ca2dfbb81f93b71ce8233ab024',
    error: '2f60d3b0d9848a960bd6ad6b329e89e955aba32a3a0f34901a655f69bda650c5',
    successWithLegacyRejection: 'af8459c75b0c33fc7649577aee37ad31588ee644386b644da97967dba421e9d8',
    errorWithLegacyRejection: '2f60d3b0d9848a960bd6ad6b329e89e955aba32a3a0f34901a655f69bda650c5'
  }
  const mappingQueue = [
    {
      ...unary,
      tag: 'Downloads.CancelMappingJob',
      payload: 'b875d695fab4ae3693ec402ceee84257127a8390fc1e9abb95b3c79cbee66bb4'
    },
    {
      ...unary,
      tag: 'Downloads.ListMappingJobs',
      payload: '8d9cda6cdca958a9be6fcdf6ec8ade048ca349069469bc6c91c6012d3484901a'
    },
    // Owner-approved addition (PLAN.md amendments 2026-12-06): the image editor's saved copy.
    {
      ...unary,
      tag: 'Files.SaveImageCopy',
      payload: '8f7c9afa2a63b7c59f82afa8a22675c5f6d77ab2a1bbbd0be59bb2ebb4985057'
    }
  ]
  assert.deepEqual(
    actual,
    [
      ...frozen.declarations.map((entry) =>
        entry.tag === 'Subscriptions.Create'
          ? {
              ...entry,
              payload: 'e55a3cefb906b54cd0b1baee9ef986137e56f1261156f3c0976f62a690cd49e5'
            }
          : // PLAN.md amendments 2026-12-16 and 2026-12-24: the
            // `linkedin-media` and `vk-media` task kinds widen the saved history item.
            entry.tag === 'History.AddHistoryItem'
            ? {
                ...entry,
                payload: 'e97f93ffdd112ca6eaefe4e3e5eec314f166558145224a5870741d8ef4de07f8'
              }
            : entry
      ),
      ...mappingQueue
    ].sort((a, b) => a.tag.localeCompare(b.tag))
  )
  assert.equal(actual.length, 184)
  assert.equal(actual.filter((entry) => entry.stream).length, 15)
  for (const [name, count] of [
    ['downloads', 80],
    ['subscriptions', 8],
    ['transcription', 29],
    ['ai-chat', 51],
    ['integrations', 16]
  ]) {
    assert.equal(actual.filter((entry) => entry.capability === name).length, count, name)
  }
})

it('Desktop aggregate preserves the seven capability groups and the separately served foundation group', async () => {
  const { DesktopRpcs } = await import('../../src/shared/Desktop.rpc.js')
  const { FoundationRpcs } = await import('../../src/shared/Foundation.rpc.js')
  const groups = [
    FoundationRpcs,
    (await import('../../src/shared/Downloads.rpc.js')).DownloadsRpcs,
    (await import('../../src/shared/History.rpc.js')).HistoryRpcs,
    (await import('../../src/shared/Files.rpc.js')).FilesRpcs,
    (await import('../../src/shared/Player.rpc.js')).PlayerRpcs,
    (await import('../../src/shared/Thumbnail.rpc.js')).ThumbnailRpcs,
    (await import('../../src/shared/BrowserCookies.rpc.js')).BrowserCookiesRpcs,
    (await import('../../src/shared/ShareCapture.rpc.js')).ShareCaptureRpcs
  ]
  assert.equal(
    DesktopRpcs.requests.size,
    groups.reduce((total, group) => total + group.requests.size, 0)
  )
  for (const group of groups) {
    for (const [tag, rpc] of group.requests) {
      assert.equal(DesktopRpcs.requests.get(tag), rpc, tag)
      assert.equal(FoundationRpcs.requests.has(tag), group === FoundationRpcs, tag)
    }
  }
})
