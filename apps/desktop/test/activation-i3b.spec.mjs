import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { it } from '@effect/vitest'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { transformSync } from 'esbuild'
import { allowsCaptureProcedure } from '../src/main/ipc/RegistrationPolicy.model.ts'
import { ApplicationOperations } from '../src/main/runtime/ApplicationOperations.service.ts'
import { AppRpcs } from '../src/shared/App.rpc.ts'
import { BrowserCookiesRpcs } from '../src/shared/BrowserCookies.rpc.ts'
import { DesktopRpcs } from '../src/shared/Desktop.rpc.ts'
import { DownloadsRpcs } from '../src/shared/Downloads.rpc.ts'
import { FilesRpcs } from '../src/shared/Files.rpc.ts'
import { FoundationRpcs } from '../src/shared/Foundation.rpc.ts'
import { HistoryRpcs } from '../src/shared/History.rpc.ts'
import { PlayerRpcs } from '../src/shared/Player.rpc.ts'
import { SettingsRpcs } from '../src/shared/Settings.rpc.ts'
import { ShareCaptureRpcs } from '../src/shared/ShareCapture.rpc.ts'
import { ThumbnailRpcs } from '../src/shared/Thumbnail.rpc.ts'
import { WindowRpcs } from '../src/shared/Window.rpc.ts'

const nativeRequire = createRequire(import.meta.url)
const load = (source, resolve, globals = {}) => {
  const module = { exports: {} }
  new Function(
    'module',
    'exports',
    'require',
    ...Object.keys(globals),
    transformSync(source, { loader: 'ts', format: 'cjs' }).code
  )(module, module.exports, resolve, ...Object.values(globals))
  return module.exports
}

it('aggregate preserves the exact group schema objects and foundation membership', () => {
  assert.deepEqual(
    [...FoundationRpcs.requests.keys()],
    [...SettingsRpcs.merge(AppRpcs, WindowRpcs).requests.keys()]
  )
  const groups = [
    FoundationRpcs,
    DownloadsRpcs,
    HistoryRpcs,
    FilesRpcs,
    PlayerRpcs,
    ThumbnailRpcs,
    BrowserCookiesRpcs,
    ShareCaptureRpcs
  ]
  assert.equal(
    DesktopRpcs.requests.size,
    groups.reduce((n, group) => n + group.requests.size, 0)
  )
  for (const group of groups) {
    for (const [tag, rpc] of group.requests) {
      assert.equal(DesktopRpcs.requests.get(tag), rpc, tag)
      assert.equal(FoundationRpcs.requests.has(tag), group === FoundationRpcs, tag)
    }
  }
})

const boot = (revision, failed = '', onStage = () => {}) => {
  const trace = []
  const original = Object.create(null)
  const fail = (name) =>
    Effect.sync(() => {
      trace.push(name)
      onStage(name)
      if (name === failed) {
        throw original
      }
    })
  let builds = 0
  const operations = { closeAdmission: fail('closeAdmission'), drain: fail('drain') }
  const services = Layer.sync(ApplicationOperations, () => {
    builds++
    return operations
  })
  const owner = ManagedRuntime.make(services)
  const context = owner.runSync(owner.contextEffect)
  let captured
  let ready = true
  let disposal
  let role
  const foundation = {
    foundationServicesLayer: services,
    foundationRuntime: {
      runSync: owner.runSync,
      contextEffect: owner.contextEffect,
      runPromise: owner.runPromise,
      dispose: () => {
        trace.push('dispose')
        return failed === 'dispose' ? Promise.reject(original) : owner.dispose()
      }
    },
    foundationAdmission: {},
    foundationEvents: {},
    nativeSettingsEffects() {},
    closeLegacyNativeAdmission: () => trace.push('closeLegacyNativeAdmission'),
    drainLegacyNative: fail('drainLegacyNative')
  }
  const suppliers = () => {
    throw new Error('composition stub must not be built by the server stub')
  }
  const mocks = {
    electron: { ipcMain: {} },
    '../../shared/constants': { APP_PROTOCOL_SCHEME: 'vidbee://' },
    '../FoundationServer.entry': {
      runFoundationServer: (options) =>
        Effect.scoped(
          Effect.gen(function* () {
            captured = options
            const selected = yield* ApplicationOperations
            assert.equal(selected, Context.get(context, ApplicationOperations))
            yield* Effect.addFinalizer(() => fail('interrupt'))
            if (ready) {
              options.ready()
            }
            return yield* Effect.never
          })
        )
    },
    '../ipc/ElectronRpcServer.driver': {
      makeElectronWire: (input) => {
        role = input.authority
        return {}
      }
    },
    '../ipc/legacy/CapabilitySuppliers.entry': { capabilitySuppliers: suppliers },
    '../ipc/RegistrationPolicy.model': { allowsCaptureProcedure },
    '../lib/Downloads.layer': { layer: Layer.empty },
    '../lib/foundation-disposal': {
      registerFoundationDisposal: (callback) => {
        disposal = callback
      }
    },
    '../lib/ipc-coalescer': { createKeyedCoalescer() {} },
    '../lib/legacy/DesktopMetadataHost.entry': { metadataLayer: Layer.empty },
    '../lib/legacy/DownloadsDeeplink.entry': { deeplinkHostLayer: Layer.empty },
    '../lib/legacy/DownloadsFacade.entry': { facadeHostLayer: Layer.empty },
    '../runtime/ApplicationOperations.service': { ApplicationOperations },
    './foundation-runtime': foundation,
    './foundation-windows': { foundationWindowRole: () => 'capture' }
  }
  const file = 'apps/desktop/src/main/legacy/foundation-boot.ts'
  const source = revision
    ? execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' })
    : readFileSync(file, 'utf8')
  const api = load(source, (id) => (Object.hasOwn(mocks, id) ? mocks[id] : nativeRequire(id)))
  return {
    api,
    trace,
    original,
    owner,
    context,
    operations,
    suppliers,
    get captured() {
      return captured
    },
    get authority() {
      return role
    },
    get builds() {
      return builds
    },
    get disposal() {
      return disposal
    },
    set ready(value) {
      ready = value
    }
  }
}

it('real foundation boot selects suppliers and role policy using its warmed operations context once', async () => {
  const f = boot()
  try {
    f.api.startFoundationTransport()
    assert.equal(f.captured.capabilities, f.suppliers)
    assert.equal(f.captured.mountDownloads, true)
    assert.equal(f.builds, 1)
    assert.equal(f.disposal, f.api.stopFoundationTransport)
    assert.equal(f.authority.registeredRole(), 'capture')
    for (const tag of [...DesktopRpcs.requests.keys(), 'Unknown.Tag']) {
      for (const role of ['visible', 'capture']) {
        assert.equal(
          f.authority.allowsProcedure(role, tag),
          allowsCaptureProcedure(role, tag),
          `${role}/${tag}`
        )
      }
    }
    const options = f.captured
    f.api.startFoundationTransport()
    assert.equal(f.captured, options)
    await f.api.stopFoundationTransport()
    assert.deepEqual(f.trace, [
      'closeLegacyNativeAdmission',
      'closeAdmission',
      'interrupt',
      'drain',
      'drainLegacyNative',
      'dispose'
    ])
  } finally {
    await f.owner.dispose()
  }
})

it('complete boot forwards the Parties handler layer and awaits a single host stop', async () => {
  const f = boot()
  let startedHostStop
  const hostStopStarted = new Promise((resolve) => {
    startedHostStop = resolve
  })
  let finishHost
  const hostStopped = new Promise((resolve) => {
    finishHost = resolve
  })
  try {
    const handlers = Layer.empty
    f.api.startFoundationTransport(
      () => Layer.empty,
      () => Layer.empty,
      {
        handlers,
        stop: () => {
          f.trace.push('stopParties')
          startedHostStop()
          return hostStopped
        }
      }
    )
    assert.equal(f.captured.parties, handlers)
    assert.equal(f.authority.partiesMounted, true)
    const stopping = f.disposal()
    assert.equal(f.api.stopFoundationTransport(), stopping)
    let settled = false
    const done = stopping.then(() => {
      settled = true
    })
    await hostStopStarted
    assert.equal(settled, false)
    finishHost()
    await done
    assert.deepEqual(f.trace, [
      'closeLegacyNativeAdmission',
      'closeAdmission',
      'interrupt',
      'drain',
      'drainLegacyNative',
      'dispose',
      'stopParties'
    ])
  } finally {
    await f.owner.dispose()
  }
})

for (const failure of ['', 'closeAdmission', 'drain', 'drainLegacyNative', 'dispose']) {
  it(`boot shutdown preserves integration-base trace and cached outcome (${failure || 'success'})`, async () => {
    const observe = async (revision) => {
      const f = boot(revision, failure)
      try {
        f.api.startFoundationTransport()
        const stopping = f.api.stopFoundationTransport()
        assert.equal(f.api.stopFoundationTransport(), stopping)
        let outcome
        try {
          await stopping
          outcome = 'success'
        } catch (error) {
          outcome = error
        }
        assert.equal(f.api.stopFoundationTransport(), stopping)
        const before = f.captured
        f.api.startFoundationTransport()
        assert.equal(f.captured, before)
        return { trace: f.trace, failed: outcome !== 'success' }
      } finally {
        await f.owner.dispose()
      }
    }
    assert.deepEqual(await observe(), await observe('69cee14b'))
  })
}

for (const stage of ['closeAdmission', 'interrupt', 'drain', 'drainLegacyNative']) {
  for (const failure of ['', 'drain']) {
    it(`boot shutdown reentry at ${stage} retains integration-base later calls (${failure || 'success'})`, async () => {
      const observe = async (revision) => {
        let f
        let nested
        let entered = false
        const onStage = (name) => {
          if (name === stage && !entered) {
            entered = true
            nested = f.api.stopFoundationTransport()
            nested.catch(() => {})
          }
        }
        f = boot(revision, failure, onStage)
        const settle = async (promise) => {
          try {
            await promise
            return 'fulfilled'
          } catch {
            return 'rejected'
          }
        }
        try {
          f.api.startFoundationTransport()
          const outer = f.api.stopFoundationTransport()
          const result = await settle(outer)
          assert.equal(entered, !(failure === 'drain' && stage === 'drainLegacyNative'))
          const nestedResult = await settle(nested)
          assert.equal(f.api.stopFoundationTransport(), outer)
          const prior = f.captured
          f.api.startFoundationTransport()
          assert.equal(f.captured, prior)
          assert.equal(f.builds, revision ? 2 : 1)
          return { trace: f.trace, result, nestedResult, samePromise: outer === nested }
        } finally {
          await f.owner.dispose()
        }
      }
      assert.deepEqual(await observe(), await observe('69cee14b'))
    })
  }
}

it('failed synchronous startup publishes no disposal callback and permits the same retry as integration base', async () => {
  for (const revision of ['69cee14b', undefined]) {
    const f = boot(revision)
    try {
      f.ready = false
      assert.throws(() => f.api.startFoundationTransport(), {
        message: 'Foundation transport failed to initialize'
      })
      assert.equal(f.disposal, undefined)
      f.ready = true
      f.api.startFoundationTransport()
      assert.equal(f.disposal, f.api.stopFoundationTransport)
      await f.api.stopFoundationTransport()
    } finally {
      await f.owner.dispose()
    }
  }
})

// Join the actual legacy/native runtime, admission ledger, operation scope, boot
// and quit-preparation owner. Only provider layers and the server endpoint are
// fixtures here; the serialized server graph is exercised separately below it.
const joinedQuit = async (revision, scenario, reenter, original) => {
  const trace = []
  const at = (file) =>
    revision
      ? execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' })
      : readFileSync(file, 'utf8')
  const local = (file, mocks = {}, globals = {}) =>
    load(
      at(file),
      (id) =>
        Object.hasOwn(mocks, id)
          ? mocks[id]
          : nativeRequire(id.startsWith('.') ? `${resolve(dirname(file), id)}.ts` : id),
      globals
    )
  const disposal = local('apps/desktop/src/main/lib/foundation-disposal.ts')
  const telemetry = local('apps/desktop/src/main/lib/telemetry-disposal.ts')
  const runtime = local('apps/desktop/src/main/legacy/foundation-runtime.ts', {
    '../FoundationHosts.driver': {
      makeFoundationHosts: () => ({
        settings: { layer: Layer.empty },
        app: { layer: Layer.empty },
        window: { layer: Layer.empty },
        logging: { emit() {} }
      })
    },
    '../../shared/logging/DesktopLogger.layer': { DesktopLoggerLive: Layer.empty },
    '../ipc/services/app-service': { AppLive: Layer.empty },
    '../ipc/services/window-service': { WindowLive: Layer.empty },
    '../Settings.layer': { SettingsLive: Layer.empty }
  })
  const owner = runtime.foundationRuntime
  const context = owner.runSync(owner.contextEffect)
  const operations = Context.get(context, ApplicationOperations)
  const work = nativeRequire('effect/Deferred').makeUnsafe()
  const native = nativeRequire('effect/Deferred').makeUnsafe()
  let nativeCall
  let options
  let interrupted = 0
  let quit
  let reentered = false
  let inner
  let deadline
  let timerSerial = 0
  const stage = (name) => {
    trace.push(name)
    if (name === reenter && !reentered) {
      reentered = true
      trace.push(['reentry', name, quit.isAppQuitting(), quit.isAppQuitPrepared()])
      inner = quit.prepareAppQuit()
      inner.catch(() => {})
    }
  }
  const foundation = {
    ...runtime,
    closeLegacyNativeAdmission: () => {
      stage('close-native')
      runtime.closeLegacyNativeAdmission()
    },
    drainLegacyNative: Effect.sync(() => stage('drain-native')).pipe(
      Effect.andThen(runtime.drainLegacyNative)
    ),
    foundationRuntime: {
      ...owner,
      dispose: () => {
        stage('dispose')
        if (scenario === 'dispose-throw') {
          throw original
        }
        if (scenario === 'dispose-reject') {
          return Promise.reject(original)
        }
        return owner.dispose()
      }
    }
  }
  const bootApi = local('apps/desktop/src/main/legacy/foundation-boot.ts', {
    electron: { ipcMain: {} },
    '../FoundationServer.entry': {
      runFoundationServer: (input) =>
        Effect.scoped(
          Effect.fnUntraced(function* () {
            options = input
            const selectedOperations = yield* ApplicationOperations
            if (!revision) {
              assert.equal(selectedOperations, operations)
            }
            assert.equal(input.admission, runtime.foundationAdmission)
            assert.equal(input.handlers.events, runtime.foundationEvents)
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                interrupted++
                stage('interrupt')
              })
            )
            if (scenario !== 'failed-start') {
              input.ready()
            }
            return yield* Effect.never
          })()
        )
    },
    '../ipc/ElectronRpcServer.driver': { makeElectronWire: () => ({}) },
    '../ipc/legacy/CapabilitySuppliers.entry': { capabilitySuppliers: () => Layer.empty },
    '../lib/Downloads.layer': { layer: Layer.empty },
    '../lib/foundation-disposal': disposal,
    '../lib/ipc-coalescer': { createKeyedCoalescer() {} },
    '../lib/legacy/DesktopMetadataHost.entry': { metadataLayer: Layer.empty },
    '../lib/legacy/DownloadsDeeplink.entry': { deeplinkHostLayer: Layer.empty },
    '../lib/legacy/DownloadsFacade.entry': { facadeHostLayer: Layer.empty },
    './foundation-runtime': foundation,
    './foundation-windows': { foundationWindowRole: () => 'visible' }
  })
  const stop = (name) => () => {
    stage(name)
    if (scenario === `${name}-throw`) {
      throw original
    }
    return scenario === `${name}-reject` ? Promise.reject(original) : Promise.resolve()
  }
  quit = local(
    'apps/desktop/src/main/lib/app-quit.ts',
    {
      '../utils/logger': { warn: (...args) => trace.push(['warn', ...args]) },
      './agent-chat-runner': { stopAllAgentRuns: stop('agents') },
      './ai-prompt-runner': { stopAllPromptRuns: stop('prompts') },
      './task-queue-host': {
        stopDesktopInstagramProfileMappings: stop('profiles'),
        stopAcquiredDesktopTranscription: () => undefined
      },
      './quit-confirmation-host': { allowAppQuit: () => stage('allow') },
      './foundation-disposal': disposal,
      './telemetry-disposal': telemetry
    },
    {
      setTimeout: (callback, ms) => {
        trace.push(['timer', ms])
        deadline = callback
        return ++timerSerial
      },
      clearTimeout: (id) => trace.push(['clear-timer', id])
    }
  )
  const settle = (promise) =>
    promise.then(
      (value) => ({ value }),
      (error) => ({ error })
    )
  const snapshot = (name) =>
    trace.push([
      name,
      quit.isAppQuitting(),
      quit.isAppQuitPrepared(),
      runtime.foundationAdmission.stats()
    ])
  let handle
  let nativePromise
  try {
    if (scenario === 'failed-start') {
      assert.throws(() => bootApi.startFoundationTransport(), {
        message: 'Foundation transport failed to initialize'
      })
      assert.equal(disposal.takeFoundationDisposal(), undefined)
    } else if (scenario !== 'no-server') {
      bootApi.startFoundationTransport()
      bootApi.startFoundationTransport()
    }
    const savedOptions = options
    runtime.foundationAdmission.connectNow('document', 'window')
    handle = await owner.runPromise(
      operations.accept({
        originAccount: 'window',
        reserveBytes: 32,
        run: (accepted) =>
          Effect.fnUntraced(function* () {
            yield* accepted.registerCleanup(
              Effect.sync(() => {
                stage('operation-cleanup')
                if (scenario === 'operation-cleanup-throw') {
                  throw original
                }
              })
            )
            stage('operation-start')
            yield* nativeRequire('effect/Deferred').await(work)
            yield* accepted.complete(nativeRequire('effect/Exit').succeed('completed'))
            stage('operation-complete')
          })()
      })
    )
    nativePromise = settle(
      runtime.runFoundationPromise((call) => {
        nativeCall = call
        call.cleanup(() => {
          stage('native-cleanup')
          if (scenario === 'native-cleanup-throw') {
            throw original
          }
        })
        return Effect.sync(() => stage('native-start')).pipe(
          Effect.andThen(nativeRequire('effect/Deferred').await(native)),
          Effect.as('native-result')
        )
      })
    )
    telemetry.registerTelemetryDisposal(() => {
      stage('telemetry')
      if (scenario === 'telemetry-throw') {
        throw original
      }
      if (scenario === 'telemetry-reject') {
        return Promise.reject(original)
      }
      if (scenario === 'telemetry-deadline') {
        queueMicrotask(() => deadline())
        return new Promise(() => {})
      }
      return Promise.resolve()
    })
    snapshot('before')
    let preparation
    let syncError
    try {
      preparation = quit.prepareAppQuit()
      assert.equal(quit.prepareAppQuit(), preparation)
    } catch (error) {
      assert.equal(error, original)
      syncError = error
    }
    snapshot('prefix')
    // Explicit host gates outlive quit preparation and document departure.
    runtime.foundationAdmission.disconnectNow('document')
    snapshot('departed')
    const outcomePromise = preparation === undefined ? undefined : settle(preparation)
    await new Promise((done) => setImmediate(done))
    snapshot('pending')
    if (scenario === 'success' && !reenter) {
      assert.equal(quit.isAppQuitPrepared(), false)
      assert.equal(interrupted, 1)
    }
    nativeRequire('effect/Deferred').doneUnsafe(work, nativeRequire('effect/Exit').void)
    await settle(owner.runPromise(handle.released))
    snapshot('operation-released')
    nativeRequire('effect/Deferred').doneUnsafe(native, nativeRequire('effect/Exit').void)
    const nativeResult = await nativePromise
    if (scenario === 'native-cleanup-throw') {
      assert.equal(nativeResult.error, original)
    } else {
      assert.deepEqual(nativeResult, { value: 'native-result' })
    }
    assert.throws(() => nativeCall.use(() => assert.fail('revoked callback ran')))
    const outcome = outcomePromise === undefined ? { error: syncError } : await outcomePromise
    if (inner !== undefined) {
      await settle(inner)
    }
    snapshot('settled')
    if (preparation !== undefined) {
      assert.equal(quit.prepareAppQuit(), preparation)
    }
    if (!syncError) {
      const stopping = bootApi.stopFoundationTransport()
      const stopped = await settle(stopping)
      assert.equal(bootApi.stopFoundationTransport(), stopping)
      trace.push(['later-stop', stopped])
      try {
        bootApi.startFoundationTransport()
        trace.push('later-start-returned')
      } catch (error) {
        trace.push(['later-start-threw', error])
      }
      if (savedOptions !== undefined && scenario !== 'failed-start') {
        assert.equal(options, savedOptions)
      }
    }
    const later = await settle(runtime.runFoundationPromise(() => Effect.succeed('later')))
    trace.push(['later-native', later])
    const remainingFoundation = disposal.takeFoundationDisposal()
    if (remainingFoundation !== undefined) {
      assert.equal(remainingFoundation, bootApi.stopFoundationTransport)
    }
    trace.push([
      'outcome',
      outcome,
      inner === preparation,
      remainingFoundation !== undefined,
      typeof telemetry.takeTelemetryDisposal()
    ])
    if (scenario === 'success' && !reenter) {
      assert.deepEqual(outcome, { value: undefined })
      assert.equal(quit.isAppQuitPrepared(), true)
      assert.equal(later.error.reason, 'NativeClosed')
      assert.equal(runtime.foundationAdmission.stats().appNative, 0)
    }
    return trace
  } finally {
    nativeRequire('effect/Deferred').doneUnsafe(work, nativeRequire('effect/Exit').void)
    nativeRequire('effect/Deferred').doneUnsafe(native, nativeRequire('effect/Exit').void)
    await owner.dispose()
  }
}

for (const scenario of [
  'success',
  'no-server',
  'failed-start',
  'operation-cleanup-throw',
  'native-cleanup-throw',
  'dispose-throw',
  'dispose-reject',
  'prompts-throw',
  'prompts-reject',
  'agents-throw',
  'agents-reject',
  'profiles-throw',
  'profiles-reject',
  'telemetry-throw',
  'telemetry-reject',
  'telemetry-deadline'
]) {
  it(`joined real operations/native runtime and prepare quit preserve base failures and later calls (${scenario})`, async () => {
    const original = Object.assign(Object.create(null), { scenario })
    assert.deepEqual(
      await joinedQuit(undefined, scenario, undefined, original),
      await joinedQuit(
        scenario === 'no-server' ? 'f28d553c' : '69cee14b',
        scenario,
        undefined,
        original
      )
    )
  })
}
for (const stage of [
  'allow',
  'prompts',
  'agents',
  'profiles',
  'close-native',
  'interrupt',
  'operation-cleanup',
  'native-cleanup',
  'dispose',
  'telemetry'
]) {
  it(`joined real operations/native runtime and prepare quit preserve reentry at ${stage}`, async () => {
    const original = Object.create(null)
    assert.deepEqual(
      await joinedQuit(undefined, 'success', stage, original),
      await joinedQuit('69cee14b', 'success', stage, original)
    )
  })
}

const coalescers = () => {
  const registryFile = 'apps/desktop/src/main/lib/legacy/IpcCoalescerActivationRegistry.ts'
  const registry = load(readFileSync(registryFile, 'utf8'), nativeRequire)
  const file = 'apps/desktop/src/main/lib/ipc-coalescer.ts'
  const current = load(readFileSync(file, 'utf8'), (id) =>
    id === './legacy/IpcCoalescerActivationRegistry' ? registry : nativeRequire(id)
  )
  const original = load(
    execFileSync('git', ['show', `f28d553c:${file}`], { encoding: 'utf8' }),
    nativeRequire
  )
  let selected = 0
  const entry = nativeRequire('../src/main/lib/legacy/IpcCoalescer.entry.ts')
  load(
    readFileSync('apps/desktop/src/main/legacy/IpcCoalescerActivation.entry.ts', 'utf8'),
    (id) => {
      if (id === '../lib/legacy/IpcCoalescerActivationRegistry') {
        return registry
      }
      if (id === '../lib/legacy/IpcCoalescer.entry') {
        return {
          createKeyedCoalescer: (...args) => {
            selected++
            return entry.createKeyedCoalescer(...args)
          }
        }
      }
      return nativeRequire(id)
    }
  )
  return {
    registry,
    current,
    original,
    get selected() {
      return selected
    }
  }
}

import { vi } from 'vitest'

const coalescerTrace = (factory, interval, append) => {
  vi.useFakeTimers()
  try {
    const trace = []
    const original = Object.create(null)
    let owner
    let reentered = false
    const options = {
      get intervalMs() {
        trace.push(['interval', interval])
        return interval
      },
      merge(pending, next) {
        assert.equal(this, options)
        trace.push(['merge', pending, next])
        if (next === 'throw') {
          throw original
        }
        return append ? `${pending ?? ''}${next ?? ''}` : next
      },
      emit(key, value) {
        assert.equal(this, options)
        trace.push(['emit', key, value])
        if (key === 'reentry' && !reentered) {
          reentered = true
          owner.push(key, 'again')
        }
      }
    }
    owner = factory(options)
    trace.push(['keys', Reflect.ownKeys(owner)])
    owner.push('a', 'first')
    vi.advanceTimersByTime(interval - 1)
    owner.push('a', 'second')
    trace.push(['timers', vi.getTimerCount()])
    vi.advanceTimersByTime(1)
    owner.push('a', 'pending')
    owner.push('b', undefined)
    owner.clear('a')
    owner.flush('b')
    owner.push('reentry', 'one')
    owner.flush('reentry')
    vi.advanceTimersByTime(interval)
    assert.throws(
      () => owner.push('throw', 'throw'),
      (error) => error === original
    )
    owner.push('drop', 'never delivered')
    owner.dispose()
    vi.advanceTimersByTime(interval * 2)
    trace.push(['timers', vi.getTimerCount()])
    return trace
  } finally {
    vi.useRealTimers()
  }
}

for (const [lifetime, interval, append] of [
  ['main-progress', 250, false],
  ['main-log', 200, true],
  ['transcript-module', 250, false],
  ['transform-attempt', 250, false],
  ['Watch-subscription', 250, false]
]) {
  it(`installed original factory selects strict ${lifetime} state and preserves raw timer/reentry/failure trace`, () => {
    const f = coalescers()
    const candidate = coalescerTrace(f.current.createKeyedCoalescer, interval, append)
    assert.equal(f.selected, 1)
    assert.deepEqual(candidate, coalescerTrace(f.original.createKeyedCoalescer, interval, append))
    assert.equal(f.current.createKeyedCoalescer.name, f.original.createKeyedCoalescer.name)
    assert.equal(f.current.createKeyedCoalescer.length, f.original.createKeyedCoalescer.length)
  })
}

it('coalescer installation refuses incomplete/reentrant proposals then retains first owner through diagnostic failure', () => {
  const registry = load(
    readFileSync('apps/desktop/src/main/lib/legacy/IpcCoalescerActivationRegistry.ts', 'utf8'),
    nativeRequire
  )
  assert.equal(registry.ipcCoalescerFactory, undefined)
  assert.throws(
    () =>
      registry.installIpcCoalescerFactory(
        () => undefined,
        () => {}
      ),
    /Incomplete/
  )
  assert.equal(registry.ipcCoalescerFactory, undefined)
  assert.throws(
    () =>
      registry.installIpcCoalescerFactory(
        () =>
          registry.installIpcCoalescerFactory(
            () => () => {},
            () => {}
          ),
        () => {}
      ),
    /already being prepared/
  )
  assert.equal(registry.ipcCoalescerFactory, undefined)
  const first = () => {}
  assert.equal(
    registry.installIpcCoalescerFactory(
      () => first,
      () => {}
    ),
    first
  )
  let warned = 0
  const proposal = () => {
    throw new Error('later proposal evaluated')
  }
  const diagnostic = () => {
    warned++
    throw new Error('diagnostic failure')
  }
  assert.equal(registry.installIpcCoalescerFactory(proposal, diagnostic), first)
  assert.equal(registry.installIpcCoalescerFactory(proposal, diagnostic), first)
  assert.equal(warned, 1)
  assert.equal(registry.ipcCoalescerFactory, first)
})

import { EventEmitter } from 'node:events'

const sourceAt = (file, revision) =>
  revision
    ? execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' })
    : readFileSync(file, 'utf8')
const section = (source, start, end) => {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from + start.length)
  assert.notEqual(from, -1)
  assert.notEqual(to, -1)
  return source.slice(from, to)
}

it('literal main progress and log registrations select two owners and retain terminal/queued/drop ordering', () => {
  const observe = (revision) => {
    const f = coalescers()
    const factory = revision ? f.original : f.current
    const trace = []
    let healthy = true
    const engine = new EventEmitter()
    vi.useFakeTimers()
    try {
      const code = section(
        sourceAt('apps/desktop/src/main/index.ts', revision),
        'const progressIpc =',
        'const createDownloadId ='
      )
      const compiled = transformSync(`${code}\nsetupDownloadEvents();`, {
        loader: 'ts',
        format: 'cjs'
      }).code
      new Function(
        'createKeyedCoalescer',
        'PROGRESS_IPC_INTERVAL_MS',
        'LOG_IPC_INTERVAL_MS',
        'downloadEngine',
        'sendToRenderer',
        compiled
      )(
        factory.createKeyedCoalescer,
        factory.PROGRESS_IPC_INTERVAL_MS,
        factory.LOG_IPC_INTERVAL_MS,
        engine,
        (...args) => {
          if (healthy) {
            trace.push(args)
          }
        }
      )
      engine.emit('download-progress', 'a', { percent: 0.1 })
      engine.emit('download-log', 'a', 'first')
      vi.advanceTimersByTime(199)
      engine.emit('download-progress', 'a', { percent: 0.2 })
      engine.emit('download-log', 'a', 'second')
      engine.emit('download-completed', 'a')
      engine.emit('download-progress', 'b', { percent: 0.4 })
      engine.emit('download-log', 'b', 'discard')
      engine.emit('download-queued', { id: 'b' })
      vi.advanceTimersByTime(250)
      healthy = false
      engine.emit('download-progress', 'c', { percent: 0.5 })
      engine.emit('download-log', 'c', 'no window')
      vi.advanceTimersByTime(250)
      healthy = true
      engine.emit('download-error', 'c', new Error('failure'))
      trace.push(['timers', vi.getTimerCount()])
      if (!revision) {
        assert.equal(f.selected, 2)
      }
      return trace
    } finally {
      vi.useRealTimers()
    }
  }
  assert.deepEqual(observe(), observe('f28d553c'))
})

it('literal transcript module factory flushes partials before skills and full delivery', () => {
  const observe = (revision) => {
    const f = coalescers()
    const factory = revision ? f.original : f.current
    const trace = []
    vi.useFakeTimers()
    try {
      const body = section(
        sourceAt(
          revision
            ? 'apps/desktop/src/main/lib/transcript-host.ts'
            : 'apps/desktop/src/main/lib/legacy/transcript-host.ts',
          revision
        ),
        'const partialBroadcasts =',
        '/**\n * Publish the stored state'
      )
      const module = { exports: {} }
      new Function(
        'module',
        'exports',
        'createKeyedCoalescer',
        'PROGRESS_IPC_INTERVAL_MS',
        'transcriptionPartials',
        'sendToWindows',
        'runAutoSkillsForTranscript',
        'toTranscriptListSnapshot',
        'retainedTranscriptHost',
        transformSync(body, { loader: 'ts', format: 'cjs' }).code
      )(
        module,
        module.exports,
        factory.createKeyedCoalescer,
        factory.PROGRESS_IPC_INTERVAL_MS,
        { getByDownload: () => ({ taskId: 'transcription' }) },
        (...args) => trace.push(['send', ...args]),
        (...args) => trace.push(['skills', ...args]),
        (snapshot) => ({ downloadTaskId: snapshot.downloadTaskId }),
        undefined
      )
      const first = [{ text: 'first' }]
      const second = [{ text: 'second' }]
      module.exports.broadcastTranscriptPartials('a', first)
      vi.advanceTimersByTime(249)
      module.exports.broadcastTranscriptPartials('a', second)
      const snapshot = { downloadTaskId: 'a', sources: [{ kind: 'captions' }] }
      module.exports.broadcastTranscript(snapshot)
      vi.advanceTimersByTime(250)
      trace.push(['timers', vi.getTimerCount()])
      if (!revision) {
        assert.equal(f.selected, 1)
      }
      return trace
    } finally {
      vi.useRealTimers()
    }
  }
  assert.deepEqual(observe(), observe('f28d553c'))
})

for (const outcome of ['close', 'error-close']) {
  it(`literal transform attempt selects one owner and preserves ${outcome} flush/dispose boundaries`, async () => {
    const observe = async (revision) => {
      const f = coalescers()
      const factory = revision ? f.original : f.current
      const trace = []
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      vi.useFakeTimers()
      vi.setSystemTime(1000)
      try {
        const text = sourceAt('apps/desktop/src/main/lib/media-transform-executor.ts', revision)
        const parser = section(text, 'export function latestOutTimeUs', '/** File conflicts')
        const body = section(
          text,
          '          const duration = input.durationSeconds',
          '\n        })\n        if (cancelled)'
        )
        const compiled = transformSync(`${parser}\nlet stdout = ''; let stderr = '';\n${body}`, {
          loader: 'ts',
          format: 'cjs'
        }).code
        const original = new Error('transform failure')
        let failure
        const completed = new Promise((resolve, reject) => {
          new Function(
            'module',
            'exports',
            'createKeyedCoalescer',
            'PROGRESS_IPC_INTERVAL_MS',
            'input',
            'context',
            'identity',
            'EMPTY_PROGRESS',
            'events',
            'child',
            'timeout',
            'sanitizeOutput',
            'resolve',
            'reject',
            compiled
          )(
            { exports: {} },
            {},
            factory.createKeyedCoalescer,
            factory.PROGRESS_IPC_INTERVAL_MS,
            { durationSeconds: 10 },
            { input: {} },
            { taskId: 'task' },
            { percent: null },
            {
              onProgress: (value) => trace.push(['progress', value]),
              onStd: (value) => trace.push(['std', value])
            },
            child,
            setTimeout(() => {}, 60_000),
            (value) => value,
            resolve,
            reject
          )
        }).catch((error) => {
          failure = error
        })
        child.stdout.emit('data', Buffer.from('out_time_us=1000000\n'))
        vi.advanceTimersByTime(249)
        child.stdout.emit('data', Buffer.from('out_time_us=2000000\n'))
        if (outcome === 'error-close') {
          child.emit('error', original)
        }
        child.emit('close', 0, null)
        await completed
        if (outcome === 'error-close') {
          assert.equal(failure, original)
        } else {
          assert.equal(failure, undefined)
        }
        vi.advanceTimersByTime(500)
        trace.push(['timers', vi.getTimerCount()])
        if (!revision) {
          assert.equal(f.selected, 1)
        }
        return trace
      } finally {
        vi.useRealTimers()
      }
    }
    assert.deepEqual(await observe(), await observe('f28d553c'))
  })
}

import * as Fiber from 'effect/Fiber'
import * as Scheduler from 'effect/Scheduler'
import * as Stream from 'effect/Stream'
import { makeDownloadsStreams } from '../src/main/DownloadsStreams.service.ts'

it('real Watch owns selected timers independently for two recipients and cuts advance at emission', async () => {
  const f = coalescers()
  const callbacks = new Map()
  const delivered = []
  const registered = []
  const releases = []
  const streams = makeDownloadsStreams({
    epoch: 'epoch',
    coalesce: f.current.createKeyedCoalescer,
    server: {
      requestLease: (headers) =>
        Effect.succeed({ request: { session: headers.document, client: 1 } }),
      ownSubscription: (headers, subscription) =>
        Effect.sync(() => registered.push([headers.document, subscription.registered]))
    }
  })
  const start = (document) => {
    const fiber = Effect.runFork(
      Effect.scoped(
        streams
          .watch({ document }, (name, callback) => {
            callbacks.set(`${document}/${name}`, callback)
            return () => {
              releases.push([document, name])
              callbacks.delete(`${document}/${name}`)
            }
          })
          .pipe(Stream.runForEach((event) => Effect.sync(() => delivered.push([document, event]))))
      ),
      {
        scheduler: new Scheduler.MixedScheduler('sync')
      }
    )
    fiber.currentDispatcher.flush()
    return fiber
  }
  const emit = (document, event, ...args) => {
    const listener = callbacks.get(`${document}/${event}`)
    assert.equal(typeof listener, 'function')
    listener(...args)
  }
  const capture = async (document) => {
    const bound = await Effect.runPromise(streams.bindOptional({ document }, ['downloads']))
    return await Effect.runPromise(bound.capture)
  }
  vi.useFakeTimers()
  const first = start('one/1')
  const second = start('two/1')
  try {
    assert.equal(f.selected, 4)
    assert.equal(registered.length, 2)
    const initialFirst = await capture('one/1')
    const initialSecond = await capture('two/1')
    assert.equal(initialFirst[0].through, 0)
    assert.equal(initialSecond[0].through, 0)
    emit('one/1', 'download-progress', 'task', { percent: 0.1 })
    emit('one/1', 'download-log', 'task', 'line')
    assert.deepEqual(await capture('one/1'), initialFirst)
    assert.deepEqual(await capture('two/1'), initialSecond)
    emit('one/1', 'download-completed', 'task')
    first.currentDispatcher.flush()
    assert.equal((await capture('one/1'))[0].through, 3)
    assert.deepEqual(await capture('two/1'), initialSecond)
    const token = registered[0][1].token
    assert.deepEqual(delivered, [
      ['one/1', registered[0][1]],
      ['two/1', registered[1][1]],
      [
        'one/1',
        {
          _tag: 'Observation',
          token,
          epoch: 'epoch',
          sequence: 1,
          value: { _tag: 'Progress', id: 'task', progress: { percent: 0.1 } }
        }
      ],
      [
        'one/1',
        {
          _tag: 'Observation',
          token,
          epoch: 'epoch',
          sequence: 2,
          value: { _tag: 'Log', id: 'task', chunk: 'line' }
        }
      ],
      [
        'one/1',
        {
          _tag: 'Observation',
          token,
          epoch: 'epoch',
          sequence: 3,
          value: { _tag: 'Completed', id: 'task' }
        }
      ]
    ])
    emit('two/1', 'download-progress', 'task', { percent: 0.2 })
    await Effect.runPromise(Fiber.interrupt(second))
    vi.advanceTimersByTime(250)
    assert.equal(delivered.length, 5)
    assert.equal(vi.getTimerCount(), 0)
  } finally {
    await Effect.runPromise(Fiber.interrupt(first))
    await Effect.runPromise(Fiber.interrupt(second))
    vi.useRealTimers()
  }
  assert.equal(callbacks.size, 0)
  const names = [
    'download-removed',
    'download-queued',
    'download-updated',
    'download-started',
    'download-progress',
    'download-log',
    'download-completed',
    'download-error',
    'download-cancelled'
  ]
  assert.deepEqual(releases, [
    ...names.map((name) => ['two/1', name]),
    ...names.map((name) => ['one/1', name])
  ])
})

import * as Tracer from 'effect/Tracer'

it('executed selected coalescers add no spans relative to git integration base, with a positive tracing control', async () => {
  const originalSpan = Tracer.nativeTracer.span
  const collect = (factory) => {
    const spans = []
    Tracer.nativeTracer.span = function (options) {
      spans.push(options.name)
      return originalSpan.call(this, options)
    }
    coalescerTrace(factory, 250, false)
    coalescerTrace(factory, 200, true)
    return spans
  }
  try {
    const f = coalescers()
    const file = 'apps/desktop/src/main/lib/ipc-coalescer.ts'
    const base = load(sourceAt(file, '69cee14b'), nativeRequire)
    const before = collect(base.createKeyedCoalescer)
    const after = collect(f.current.createKeyedCoalescer)
    for (const name of after) {
      assert.ok(before.includes(name), name)
    }
    const control = []
    Tracer.nativeTracer.span = function (options) {
      control.push(options.name)
      return originalSpan.call(this, options)
    }
    await Effect.runPromise(Effect.void.pipe(Effect.withSpan('I3b.coalescer.control')))
    assert.deepEqual(control, ['I3b.coalescer.control'])
  } finally {
    Tracer.nativeTracer.span = originalSpan
  }
})

import { layer as filesLayer } from '../src/main/lib/Files.layer.ts'
import { Files } from '../src/main/lib/Files.service.ts'

for (const mode of ['xdg', 'xdg-failure', 'portable', 'portable-empty']) {
  it(`selected Files directory policy preserves base provider read order and portable path (${mode})`, async () => {
    const observe = async (base) => {
      const trace = []
      const portable = mode.startsWith('portable')
      const directory = () => {
        trace.push(['portable'])
        return mode === 'portable-empty' ? '' : '/portable'
      }
      const home = () => {
        trace.push(['home'])
        return '/fixture'
      }
      const xdg = () => {
        trace.push(['xdg'])
        if (mode === 'xdg-failure') {
          throw new Error('unavailable')
        }
        return '/xdg'
      }
      let result
      if (base) {
        const file = 'apps/desktop/src/main/ipc/services/file-system-service.ts'
        const source = sourceAt(file, 'f28d553c')
        const module = { exports: {} }
        const decorators = {
          IpcService: class {},
          IpcMethod: () => (_target, _key, descriptor) => descriptor
        }
        const fs = {}
        const mocks = {
          'node:child_process': { execFile() {}, execSync: xdg },
          'node:fs/promises': fs,
          'node:os': { homedir: home },
          electron: {},
          'electron-ipc-decorator': decorators,
          '../legacy/Files.entry': { ...decorators, bindFiles() {} },
          '../../portable': { isPortableMode: portable, getPortableDownloadsPath: directory },
          '../../utils/logger': { scopedLoggers: { system: { warn() {} } } }
        }
        new Function(
          'module',
          'exports',
          'require',
          'process',
          transformSync(source, {
            loader: 'ts',
            format: 'cjs',
            tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
          }).code
        )(
          module,
          module.exports,
          (id) => {
            if (Object.hasOwn(mocks, id)) {
              return mocks[id]
            }
            if (id.startsWith('.')) {
              return {}
            }
            return nativeRequire(id)
          },
          { platform: 'linux' }
        )
        result = new module.exports.FileSystemService().getDefaultDownloadPath({})
      } else {
        const runtime = ManagedRuntime.make(
          filesLayer({
            get portableDir() {
              return portable ? directory() : null
            },
            platform: 'linux',
            homedir: home,
            xdgDownload: xdg,
            trace() {}
          })
        )
        const files = runtime.runSync(Files)
        result = runtime.runSync(files.getDefaultDownloadPath)
        await runtime.dispose()
      }
      return { result, trace }
    }
    assert.deepEqual(await observe(false), await observe(true))
  })
}

it('operation cohorts retain transport admission, cleanup and completion after foundation disposal', async () => {
  const Deferred = await import('effect/Deferred')
  const Exit = await import('effect/Exit')
  const Scope = await import('effect/Scope')
  const { makeOperations } = await import('../src/main/runtime/ApplicationOperations.layer.ts')
  const scope = Scope.makeUnsafe('sequential')
  const trace = []
  const operations = await Effect.runPromise(
    makeOperations({
      reserve: () => true,
      release: (_origin, bytes) => trace.push(['release', bytes])
    }).pipe(Effect.provideService(Scope.Scope, scope))
  )
  const gate = Deferred.makeUnsafe()
  const transport = await Effect.runPromise(
    operations.accept({
      cohort: 'transport',
      originAccount: 'transport',
      reserveBytes: 11,
      run: Effect.fnUntraced(function* (handle) {
        yield* handle.registerCleanup(Effect.sync(() => trace.push('transport-cleanup')))
        yield* Deferred.await(gate)
        yield* handle.complete(Exit.succeed('transport-result'))
      })
    })
  )
  await Effect.runPromise(operations.closeAdmission)
  const refused = await Effect.runPromiseExit(
    operations.accept({ originAccount: 'foundation', reserveBytes: 1, run: () => Effect.void })
  )
  assert.equal(Exit.isFailure(refused), true)
  const laterExit = await Effect.runPromiseExit(
    operations.accept({
      cohort: 'transport',
      originAccount: 'later',
      reserveBytes: 3,
      run: (handle) => handle.complete(Exit.succeed('later')).pipe(Effect.orDie)
    })
  )
  assert.equal(Exit.isSuccess(laterExit), true)
  const later = laterExit.value
  assert.equal(await Effect.runPromise(Effect.flatten(later.logical)), 'later')
  await Effect.runPromise(operations.drain)
  await Effect.runPromise(Scope.close(scope, Exit.void))
  assert.equal(trace.includes('transport-cleanup'), false)
  Deferred.doneUnsafe(gate, Exit.void)
  const finalExit = await Effect.runPromiseExit(Effect.flatten(transport.logical))
  assert.equal(Exit.isSuccess(finalExit), true)
  assert.equal(finalExit.value, 'transport-result')
  await Effect.runPromise(transport.released)
  assert.deepEqual(trace, [['release', 3], 'transport-cleanup', ['release', 267]])
})
