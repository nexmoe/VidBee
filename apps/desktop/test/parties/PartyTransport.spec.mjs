import { expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import {
  onlyFansRecovery,
  resumeDownloadGroups
} from '../../src/renderer/src/runtime/DownloadGroupsClient.entry.js'
import {
  bindPartyDocument,
  isPartyClientAvailable,
  partyClient
} from '../../src/renderer/src/runtime/PartyClient.entry.js'
import {
  DesktopPartiesRpcs,
  DesktopTranscriptRpcs,
  TranscriptCapabilityRpcs
} from '../../src/shared/Desktop.rpc.js'
import { DownloadGroupsRpcs } from '../../src/shared/DownloadGroups.rpc.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'
import { PartyRpcs } from '../../src/shared/Parties.rpc.js'
import { SubscriptionRpcs } from '../../src/shared/subscriptions/Subscription.rpc.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'
import { makeMergedTransport } from '../RendererI4MergedTransportTest.entry.js'

// Supply the existing groups for startup auditing. A test calling any of
// these fixture handlers fails unless it supplied an explicit implementation.
const handlers = (group, overrides = {}) =>
  group.toLayer(
    Object.fromEntries(
      Array.from(group.requests.keys(), (tag) => [
        tag,
        overrides[tag] ?? (() => Effect.die(new Error(`Unexpected fixture call: ${tag}`)))
      ])
    )
  )

const transcriptMounts = {
  subscriptions: () => handlers(SubscriptionRpcs),
  transcript: () => handlers(TranscriptCapabilityRpcs)
}
const partyTags = [...PartyRpcs.requests.keys()]
// The outer production mount also carries the commands for groups of downloads.
const OuterRpcs = PartyRpcs.merge(DownloadGroupsRpcs)
const outerTags = [...OuterRpcs.requests.keys()]

it('mounts the W1 procedures only in the outer production group', () => {
  expect(partyTags).toEqual(
    expect.arrayContaining(['Parties.Status', 'Parties.Create', 'Parties.Find', 'Parties.Get'])
  )
  expect([...DesktopPartiesRpcs.requests.keys()].sort()).toEqual(
    [...DesktopTranscriptRpcs.requests.keys(), ...outerTags].sort()
  )
})

it.effect('rejects a production mount whose Parties handlers are missing', () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.scoped(
        makeMergedTransport('visible', undefined, { ...transcriptMounts, parties: Layer.empty })
      )
    )
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
      message: expect.stringMatching(/^Missing capability handler: Parties\./)
    })
  })
)

it.effect(
  'returns native successes and typed unavailable-store failures through the shared client',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const emptyPage = { rows: [], total: 0, next: null, revision: 0, partial: false }
        const fixture = yield* makeMergedTransport('visible', undefined, {
          ...transcriptMounts,
          parties: handlers(OuterRpcs, {
            'Parties.Status': () => Effect.fail(PartyFailure.make({ code: 'unavailable' })),
            'Parties.Find': () => Effect.succeed(emptyPage)
          })
        })
        const release = bindPartyDocument(fixture.document)
        yield* Effect.addFinalizer(() => Effect.sync(release))
        expect(yield* fromPromise(isPartyClientAvailable)).toBe(true)
        const client = yield* fromPromise(partyClient)
        expect(Object.keys(client).sort()).toEqual([...partyTags].sort())
        yield* fromPromise(() =>
          expect(client['Parties.Status']({})).rejects.toMatchObject({
            _tag: 'PartyFailure',
            code: 'unavailable'
          })
        )
        expect(yield* fromPromise(() => client['Parties.Find']({ search: 'fixture' }))).toEqual(
          emptyPage
        )
        expect(
          yield* fromPromise(() => fixture.runFoundation(fixture.document.calls.app.getPlatform))
        ).toBe('linux')
        expect(fixture.counters().connections).toBe(1)
        const requests = fixture.inputs.filter(({ message }) => partyTags.includes(message.tag))
        expect(requests).toHaveLength(2)
        expect(requests[0].client).toBe(requests[1].client)
      })
    )
)

it.effect('keeps the reduced mount available without a Parties handshake or request', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport('visible')
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
      yield* fromPromise(() =>
        expect(partyClient()).rejects.toMatchObject({ reason: 'UnknownProcedure' })
      )
      expect(
        yield* fromPromise(() => fixture.runFoundation(fixture.document.calls.app.getPlatform))
      ).toBe('linux')
      expect(fixture.inputs.some(({ message }) => partyTags.includes(message.tag))).toBe(false)
      expect(fixture.counters().connections).toBe(1)
    })
  )
)

it.effect('shares a successful Parties acquisition until that document binding is released', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport('visible', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs)
      })
      let attempts = 0
      const document = {
        ...fixture.document,
        capabilityGraph: Effect.suspend(() => {
          attempts++
          return attempts === 1 ? Effect.fail('initial failure') : fixture.document.capabilityGraph
        })
      }
      const release = bindPartyDocument(document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(attempts).toBe(0)
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
      yield* fromPromise(() => Promise.all(Array.from({ length: 32 }, () => partyClient())))
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(true)
      expect(attempts).toBe(2)
      const releaseNext = bindPartyDocument(document)
      yield* Effect.addFinalizer(() => Effect.sync(releaseNext))
      release()
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(true)
      expect(attempts).toBe(3)
      releaseNext()
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
    })
  )
)

it.effect('denies a forged capture call even with Parties mounted', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let calls = 0
      const fixture = yield* makeMergedTransport('capture', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs, {
          'Parties.Status': () =>
            Effect.sync(() => {
              calls++
            })
        })
      })
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
      const exit = yield* Effect.exit(fixture.graph.capabilities.client['Parties.Status']({}))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(fixture.inputs.some(({ message }) => message.tag === 'Parties.Status')).toBe(true)
      expect(calls).toBe(0)
    })
  )
)

it.effect('resumes groups of downloads through the bound document', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const request = { cause: 'browser-check', groups: ['batch:vsco-1', 'batch:vsco-2'] }
      const received = []
      const fixture = yield* makeMergedTransport('visible', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs, {
          'DownloadGroups.OnlyFansRecovery': ({ itemIds, action }) =>
            Effect.succeed({
              checking: false,
              files: [{ id: '1', state: 'missing' }],
              requests: [
                {
                  id: 'pending',
                  action,
                  itemIds,
                  phase: 'waiting',
                  queued: 0,
                  skipped: [],
                  failed: []
                }
              ]
            }),
          'DownloadGroups.Resume': (payload) =>
            Effect.sync(() => {
              received.push(payload)
              return { resumed: 3 }
            })
        })
      })
      yield* fromPromise(() =>
        expect(resumeDownloadGroups(request)).rejects.toMatchObject({ reason: 'Disconnected' })
      )
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(yield* fromPromise(() => resumeDownloadGroups(request))).toEqual({ resumed: 3 })
      expect(received).toEqual([request])
      const selection = { url: 'https://onlyfans.com/example', action: 'restore', itemIds: ['1'] }
      expect(yield* fromPromise(() => onlyFansRecovery(selection))).toMatchObject({
        files: [{ id: '1', state: 'missing' }],
        requests: [{ action: 'restore', itemIds: ['1'], phase: 'waiting' }]
      })
    })
  )
)

it.effect('sends no resume when the mount has no commands for groups of downloads', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport('visible')
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      yield* fromPromise(() =>
        expect(
          resumeDownloadGroups({ cause: 'cookies', groups: ['batch:one'] })
        ).rejects.toMatchObject({ reason: 'UnknownProcedure' })
      )
      expect(fixture.inputs.some(({ message }) => outerTags.includes(message.tag))).toBe(false)
    })
  )
)
