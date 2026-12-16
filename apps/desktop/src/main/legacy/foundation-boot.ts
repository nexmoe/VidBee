import { randomUUID } from 'node:crypto'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Scheduler from 'effect/Scheduler'
import { ipcMain } from 'electron'
import { APP_PROTOCOL_SCHEME } from '../../shared/constants'
import { runFoundationServer } from '../FoundationServer.entry'
import { makeElectronWire } from '../ipc/ElectronRpcServer.driver'
import { capabilitySuppliers } from '../ipc/legacy/CapabilitySuppliers.entry'
import { allowsCaptureProcedure } from '../ipc/RegistrationPolicy.model'
import { layer as downloadsLayer } from '../lib/Downloads.layer'
import { registerFoundationDisposal } from '../lib/foundation-disposal'
import { createKeyedCoalescer } from '../lib/ipc-coalescer'
import { metadataLayer } from '../lib/legacy/DesktopMetadataHost.entry'
import { deeplinkHostLayer } from '../lib/legacy/DownloadsDeeplink.entry'
import { facadeHostLayer } from '../lib/legacy/DownloadsFacade.entry'
import { ApplicationOperations } from '../runtime/ApplicationOperations.service'
import {
  closeLegacyNativeAdmission,
  drainLegacyNative,
  foundationAdmission,
  foundationEvents,
  foundationRuntime,
  nativeSettingsEffects
} from './foundation-runtime'
import { foundationWindowRole } from './foundation-windows'

const downloadsHosts = downloadsLayer.pipe(
  Layer.provide(facadeHostLayer),
  Layer.provide(metadataLayer),
  Layer.provide(deeplinkHostLayer)
)
const makeTransportRuntime = () => {
  const sharedContext = foundationRuntime.runSync(foundationRuntime.contextEffect)
  return ManagedRuntime.make(
    Layer.mergeAll(
      Layer.succeedContext(sharedContext),
      facadeHostLayer,
      deeplinkHostLayer,
      downloadsHosts
    )
  )
}
let foundationTransportRuntime: ReturnType<typeof makeTransportRuntime> | undefined
let server: ReturnType<ReturnType<typeof makeTransportRuntime>['runFork']> | undefined
let stopParties: (() => Promise<void>) | undefined
let stopping: Promise<void> | undefined
export const startFoundationTransport = (
  subscriptions?: Parameters<typeof runFoundationServer>[0]['subscriptions'],
  transcript?: Parameters<typeof runFoundationServer>[0]['transcript'],
  parties?: {
    readonly handlers: NonNullable<Parameters<typeof runFoundationServer>[0]['parties']>
    readonly stop: () => Promise<void>
  }
): void => {
  if (server) {
    return
  }
  const wire = makeElectronWire({
    ipc: ipcMain,
    authority: {
      packagedRendererUrl: `${APP_PROTOCOL_SCHEME}renderer/index.html`,
      ...(process.env.ELECTRON_RENDERER_URL
        ? { developmentRendererUrl: process.env.PORTLESS_URL || process.env.ELECTRON_RENDERER_URL }
        : {}),
      transcriptMounted: transcript !== undefined && subscriptions !== undefined,
      ...(parties === undefined ? {} : { partiesMounted: true }),
      registeredRole: foundationWindowRole,
      allowsProcedure: allowsCaptureProcedure
    }
  })
  let ready = false
  try {
    foundationTransportRuntime ??= makeTransportRuntime()
  } catch {
    throw new Error('Foundation transport failed to initialize')
  }
  const running = foundationTransportRuntime.runFork(
    runFoundationServer({
      wire,
      admission: foundationAdmission,
      handlers: {
        events: foundationEvents,
        settingsNative: nativeSettingsEffects,
        epoch: randomUUID()
      },
      mountDownloads: true,
      recipientDownloads: true,
      capabilities: capabilitySuppliers,
      ...(subscriptions === undefined ? {} : { subscriptions }),
      ...(transcript === undefined ? {} : { transcript }),
      ...(parties === undefined ? {} : { parties: parties.handlers }),
      coalesce: createKeyedCoalescer,
      ready: () => {
        ready = true
      }
    }),
    { scheduler: new Scheduler.MixedScheduler('sync') }
  )
  running.currentDispatcher.flush()
  if (!ready) {
    running.interruptUnsafe()
    throw new Error('Foundation transport failed to initialize')
  }
  server = running
  stopParties = parties?.stop
  registerFoundationDisposal(stopFoundationTransport)
}
export const stopFoundationTransport = (): Promise<void> => {
  if (stopping !== undefined) {
    return stopping
  }
  const foundation = foundationRuntime
    .runPromise(
      Effect.gen(function* () {
        const operations = yield* ApplicationOperations
        closeLegacyNativeAdmission()
        yield* operations.closeAdmission
        if (server) {
          yield* Fiber.interrupt(server)
        }
        yield* operations.drain
        yield* drainLegacyNative
      })
    )
    .then(() => foundationRuntime.dispose())
  stopping = stopParties === undefined ? foundation : foundation.finally(stopParties)
  return stopping
}
