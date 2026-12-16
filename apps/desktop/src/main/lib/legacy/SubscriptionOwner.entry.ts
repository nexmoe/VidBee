import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { InstagramProfileCategory } from '@vidbee/downloader-core/Profile.model'
import { enqueueInstagramProfileWithQueue } from '@vidbee/downloader-core-legacy/instagram-profile'
import { downloadSocialMediaWithQueue } from '@vidbee/downloader-core-legacy/social-media-service'
import { CheckCancellation } from '@vidbee/subscriptions-core/CheckCancellation.service'
import { SubscriptionDates } from '@vidbee/subscriptions-core/SubscriptionDates.service'
import { layer as eventsLayer } from '@vidbee/subscriptions-core/SubscriptionEvents.layer'
import { SubscriptionFeed } from '@vidbee/subscriptions-core/SubscriptionFeed.service'
import { layer as leaderLayer } from '@vidbee/subscriptions-core/SubscriptionLeader.layer'
import { LeaderStateSink } from '@vidbee/subscriptions-core/SubscriptionLeader.service'
import { SubscriptionMeta } from '@vidbee/subscriptions-core/SubscriptionMeta.service'
import { layer as policyLayer } from '@vidbee/subscriptions-core/SubscriptionPolicy.layer'
import { SubscriptionPolicyHistory } from '@vidbee/subscriptions-core/SubscriptionPolicy.service'
import { SubscriptionQueue } from '@vidbee/subscriptions-core/SubscriptionQueue.service'
import { SubscriptionStore } from '@vidbee/subscriptions-core/SubscriptionStore.service'
import { layer as coreLayer } from '@vidbee/subscriptions-core/Subscriptions.layer'
import type { Operation } from '@vidbee/subscriptions-core/SubscriptionTimers.service'
import { createSqliteMetaStore, RssParserFeedFetcher } from '@vidbee/subscriptions-core-legacy'
import {
  createDrizzleSubscriptionsDriver,
  drizzleSegmentEffect
} from '@vidbee/subscriptions-core-legacy/DrizzleSubscriptions.driver'
import { feedCancellationHost } from '@vidbee/subscriptions-core-legacy/FeedCancellation.driver'
import {
  hostFailure,
  hostLayers,
  legacyError,
  promise,
  sync
} from '@vidbee/subscriptions-core-legacy/Host.driver'
import { createSqliteSubscriptionsStore } from '@vidbee/subscriptions-core-legacy/store'
import { LegacyTiming } from '@vidbee/task-queue/LegacyTiming.service'
import {
  legacyError as queueLegacyError,
  runLegacyPromise,
  runLegacySync
} from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as S from 'effect/Schema'
import { DownloadOptions } from '../../../shared/Downloads.model'
import { DesktopSubscriptionList } from '../../../shared/subscriptions/Subscription.model'
import type { makeDownloadsStreams } from '../../DownloadsStreams.service'
import { subscriptionDeliveryLayer } from '../../ipc/SubscriptionDelivery.layer'
import { foundationEvents, foundationRuntime } from '../../legacy/foundation-runtime'
import { settingsManager } from '../../settings.compatibility'
import { scopedLoggers } from '../../utils/logger'
import { DesktopMetadata } from '../DesktopMetadata.service'
import { downloadQueue } from '../DesktopQueueHost.layer'
import { DesktopQueueHost } from '../DesktopQueueHost.service'
import type { DesktopSubscriptionFailure } from '../DesktopSubscriptions.errors'
import { PositionalSubscriptions } from '../DesktopSubscriptions.layer'
import { type DesktopSubscriptionHost, DesktopSubscriptions } from '../DesktopSubscriptions.service'
import type { getDatabaseConnection } from '../database'
import { historyManager } from '../history-manager'
import { shareDownloadSettings } from '../SubscriptionEnqueue.model'
import { subscriptionHostsLayer } from '../SubscriptionHosts.layer'
import {
  SubscriptionDirectories,
  SubscriptionHistory,
  SubscriptionMetadata,
  SubscriptionProfilePorts,
  SubscriptionSettings,
  SubscriptionTaskAccess
} from '../SubscriptionHosts.service'
import { getSocialProfileManager } from '../social-profile-manager'
import { getDesktopInstagramProfileInspector, getDesktopTaskQueue } from '../task-queue-host'
import { metadataLayer } from './DesktopMetadataHost.entry'
import { downloadsActivation } from './DownloadsActivationRegistry'
import { bindDesktopSubscriptions } from './desktop-subscriptions'

const logger = scopedLoggers.engine
const mapQueueError = (error: unknown) => queueLegacyError(Cause.fail(error))
const defaultDirectory = () => join(settingsManager.getAll().downloadPath, 'Subscriptions')
const tasks = Effect.sync(() => {
  const activation = downloadsActivation
  if (activation === undefined) {
    throw new Error('Desktop queue activation is unavailable')
  }
  return activation.queue.runSync(DesktopQueueHost.use((owner) => owner.queue))
})
const taskAccess = Layer.succeed(SubscriptionTaskAccess, {
  add: (request) => Effect.flatMap(tasks, (queue) => queue.add(request)),
  cancel: (id, reason) => Effect.flatMap(tasks, (queue) => queue.cancel(id, reason)),
  get: (id) => Effect.flatMap(tasks, (queue) => queue.get(id)),
  hasTask: (id) => Effect.flatMap(tasks, (queue) => queue.hasTask(id)),
  list: (options) => Effect.flatMap(tasks, (queue) => queue.list(options)),
  on: (type, listener) => Effect.flatMap(tasks, (queue) => queue.on(type, listener)),
  retryManual: (id, options) => Effect.flatMap(tasks, (queue) => queue.retryManual(id, options)),
  setMaxPerGroup: (group, maximum) =>
    Effect.flatMap(tasks, (queue) => queue.setMaxPerGroup(group, maximum))
})
const settings = Layer.succeed(SubscriptionSettings, {
  snapshot: sync(() => settingsManager.getAll())
})
const directories = Layer.succeed(SubscriptionDirectories, {
  ensure: (directory) =>
    sync(() => {
      if (!directory) {
        return
      }
      try {
        mkdirSync(directory, { recursive: true })
      } catch (error) {
        logger.warn('subscriptions: failed to ensure subscription download directory', error)
      }
    })
})
const history = Layer.succeed(SubscriptionHistory, {
  contains: (url) => sync(() => historyManager.hasHistoryForUrl(S.decodeUnknownSync(S.String)(url)))
})
const metadata = Layer.effect(
  SubscriptionMetadata,
  Effect.map(DesktopMetadata, (native) => ({
    hydrate: Effect.fnUntraced(function* (item) {
      const row = yield* S.decodeUnknownEffect(
        S.Struct({
          id: S.String,
          url: S.String,
          title: S.String,
          thumbnail: S.optional(S.Unknown)
        })
      )(item).pipe(Effect.mapError(hostFailure))
      const hydrated = yield* native
        .hydrateDownloadMetadata(
          DownloadOptions.make({
            url: row.url,
            type: 'video',
            title: row.title,
            ...(typeof row.thumbnail === 'string' ? { thumbnail: row.thumbnail } : {})
          })
        )
        .pipe(Effect.mapError((error) => hostFailure(error.original)))
      return {
        id: row.id,
        url: row.url,
        title: typeof hydrated.title === 'string' ? hydrated.title : row.title,
        ...(typeof hydrated.thumbnail === 'string' ? { thumbnail: hydrated.thumbnail } : {})
      }
    })
  }))
).pipe(Layer.provide(metadataLayer))
const profileEnqueue = Effect.fnUntraced(function* <A, E>(
  operation: (queue: ReturnType<typeof downloadQueue>) => Effect.Effect<A, E>
) {
  const positional = yield* PositionalSubscriptions
  const queue = yield* tasks
  const effect = operation(
    downloadQueue({
      queue,
      identity: getDesktopTaskQueue(),
      timing: positional?.timing,
      original: mapQueueError
    })
  )
  if (positional === undefined) {
    return yield* effect.pipe(Effect.mapError(hostFailure))
  }
  const { timing } = positional
  return yield* effect.pipe(
    Effect.onExit(() =>
      timing
        .turn('desktop:profile:platform-result')
        .pipe(
          Effect.andThen(timing.turn('desktop:profile:await-provider')),
          Effect.andThen(timing.turn('desktop:profile:await-enqueue')),
          Effect.andThen(timing.turn('desktop:profile:adopt-enqueue-result'))
        )
    ),
    Effect.mapError(hostFailure)
  )
})
const profile = Layer.succeed(SubscriptionProfilePorts, {
  defaultDownloadDirectory: sync(defaultDirectory),
  now: sync(Date.now),
  mapAndWait: ({ sourceUrl, category, settings, signal }) =>
    promise(() =>
      getSocialProfileManager().mapAndWait(sourceUrl, category, shareDownloadSettings(settings), {
        incremental: true,
        signal
      })
    ),
  inspectInstagram: ({ sourceUrl, settings, categories }) =>
    promise(() =>
      getDesktopInstagramProfileInspector().inspectStoredProfile(
        sourceUrl,
        shareDownloadSettings(settings),
        categories
      )
    ),
  readInstagram: (id) => sync(() => getDesktopInstagramProfileInspector().get(id)?.inspection),
  enqueueInstagram: ({ inspectionId, itemIds, categories, destination, settings, batch }) =>
    profileEnqueue((queue) =>
      enqueueInstagramProfileWithQueue(
        queue,
        getDesktopInstagramProfileInspector().nativeService(),
        {
          input: {
            inspectionId,
            itemIds: [...itemIds],
            categories: categories.filter(S.is(InstagramProfileCategory)),
            customDownloadPath: destination,
            settings: shareDownloadSettings(settings)
          },
          defaultDownloadDir: defaultDirectory(),
          batch,
          priority: 10
        }
      )
    ),
  downloadSocial: ({ url, destination, settings, batch, sourceContext }) =>
    profileEnqueue((queue) =>
      downloadSocialMediaWithQueue(
        queue,
        {
          url,
          customDownloadPath: destination,
          settings: shareDownloadSettings(settings),
          ...(sourceContext === undefined ? {} : { sourceContext })
        },
        { ...batch, order: 0 }
      )
    )
})
const host = subscriptionHostsLayer.pipe(
  Layer.provide(Layer.mergeAll(taskAccess, settings, directories, history, metadata, profile))
)

const taskExists = (id: string) => getDesktopTaskQueue().hasTask(id)

const storeOn = (db: ReturnType<typeof getDatabaseConnection>['db']) => {
  const driver = createDrizzleSubscriptionsDriver({ db })
  const store = createSqliteSubscriptionsStore({ db }, driver)
  const segment = <A>(body: () => A) => drizzleSegmentEffect(db, body)
  const layer = Layer.succeed(SubscriptionStore, {
    add: (input) => segment(() => driver.add(input)),
    addDesktop: (input) => segment(() => driver.addDesktop(input)),
    clearOrphanedQueueLinks: () => promise(() => store.clearOrphanedQueueLinks(taskExists)),
    clearQueueLinks: (selector) => segment(() => driver.clearQueueLinks(selector)),
    findDuplicateFeed: (url, id) => segment(() => driver.findDuplicateFeed(url, id)),
    get: (id) => segment(() => driver.get(id)),
    list: segment(driver.list),
    markItemQueued: (id, item, task) => segment(() => driver.markItemQueued(id, item, task)),
    mergeItems: (id, items) => segment(() => driver.mergeItems(id, items)),
    remove: (id) =>
      Effect.flatMap(PositionalSubscriptions, (positional) => {
        const remove = segment(() => driver.remove(id))
        return positional === undefined
          ? remove
          : remove.pipe(
              Effect.onExit(() => positional.timing.turn('desktop:remove:await-store-remove'))
            )
      }),
    replaceItems: (id, items) => segment(() => driver.replaceItems(id, items)),
    update: (id, patch) => segment(() => driver.update(id, patch))
  })
  return { layer, store }
}

/** Assemble subscription services from the desktop's supplied database and existing native owners. */
export const makeDesktopSubscriptionBinding = (
  db: ReturnType<typeof getDatabaseConnection>['db']
) => {
  const context = foundationRuntime.runSync(foundationRuntime.contextEffect)
  const application = Layer.succeedContext(context)
  let runtime:
    | ManagedRuntime.ManagedRuntime<DesktopSubscriptionHost | DesktopSubscriptions, never>
    | undefined
  const dispatch = (operation: Operation<void>) => {
    if (runtime === undefined) {
      throw new Error('Desktop subscription dispatch started before owner binding')
    }
    void runLegacyPromise(runtime, operation, legacyError)
  }
  const log = (level: 'info' | 'warn' | 'error', message: string, meta?: unknown) => {
    const text = meta === undefined ? message : `${message} ${JSON.stringify(meta)}`
    if (level === 'info') {
      logger.info(`subscriptions: ${text}`)
    } else if (level === 'warn') {
      logger.warn(`subscriptions: ${text}`)
    } else {
      logger.error(`subscriptions: ${text}`)
    }
  }
  const edges = hostLayers(dispatch, { log })
  const cancellation = feedCancellationHost((operation) => foundationRuntime.runSync(operation))
  const meta = createSqliteMetaStore({ db })
  const leader = leaderLayer({ kind: 'desktop', pid: process.pid }).pipe(
    Layer.provide(
      Layer.mergeAll(
        edges,
        Layer.succeed(LeaderStateSink, { emit: () => Effect.void }),
        Layer.succeed(SubscriptionMeta, {
          casLeader: (request) => promise(() => meta.casLeader(request)),
          readLeader: promise(() => meta.readLeader()),
          readPreferred: promise(() => meta.readPreferred()),
          writePreferred: (kind) => promise(() => meta.writePreferred(kind))
        })
      )
    )
  )
  const feed = new RssParserFeedFetcher()
  const timing = LegacyTiming.of({
    turn: () => Effect.callback<void>((resume) => queueMicrotask(() => resume(Effect.void)))
  })
  const dates = Layer.succeed(SubscriptionDates, {
    parse: (value) =>
      sync(() => {
        const parsed = Date.parse(`${value}`)
        return Number.isNaN(parsed) ? null : parsed
      })
  })
  const policy = policyLayer.pipe(
    Layer.provide(
      Layer.mergeAll(
        host,
        edges,
        dates,
        Layer.effect(
          SubscriptionPolicyHistory,
          Effect.map(SubscriptionQueue, (queue) => ({
            contains: queue.historyContains
          }))
        ).pipe(Layer.provide(host))
      )
    )
  )
  const { layer: storeLayer, store } = storeOn(db)
  const dependencies = Layer.mergeAll(
    host,
    edges,
    leader,
    Layer.succeed(LegacyTiming, timing),
    dates,
    policy,
    storeLayer,
    Layer.effect(
      SubscriptionQueue,
      Effect.map(SubscriptionQueue, (queue) => ({
        ...queue,
        taskExists: (id) => promise(() => Promise.resolve(taskExists(id)))
      }))
    ).pipe(Layer.provide(host)),
    eventsLayer.pipe(Layer.provide(edges)),
    Layer.succeed(SubscriptionFeed, {
      fetch: (url) => promise(() => feed.fetch(url)),
      probe: (url) => promise(() => feed.probe(url))
    }),
    Layer.succeed(CheckCancellation, {
      make: Effect.sync(() => {
        const controller = new AbortController()
        const signal = cancellation.borrow(controller.signal)
        return {
          cancellation: signal.token,
          aborted: Effect.sync(() => controller.signal.aborted),
          cancel: sync(() => controller.abort())
        }
      })
    })
  )
  const bound = bindDesktopSubscriptions(coreLayer().pipe(Layer.provide(dependencies)))
  runtime = ManagedRuntime.make(
    bound.subscriptions.pipe(Layer.provide(Layer.mergeAll(settings, taskAccess, application)))
  )
  const desktopRuntime = runtime
  const mapPositionalError = (cause: Cause.Cause<DesktopSubscriptionFailure>) => {
    const error = legacyError(cause)
    return error instanceof Error && '_tag' in error && 'legacyMessage' in error
      ? legacyError(Cause.fail(error))
      : error
  }
  const positionalContext = {
    timing,
    mapQueueError,
    cancel: (id: string) => promise(() => getDesktopTaskQueue().cancel(id)).pipe(Effect.ignore)
  }
  const positional = {
    resolve: (url: string) =>
      runLegacySync(
        desktopRuntime,
        DesktopSubscriptions.use((service) => service.resolve(url)).pipe(
          Effect.withTracerEnabled(false)
        ),
        mapPositionalError
      ),
    queueItem: (id: string, itemId: string) =>
      runLegacyPromise(
        desktopRuntime,
        DesktopSubscriptions.use((service) => service.queueItem(id, itemId)).pipe(
          Effect.onExit(() =>
            timing
              .turn('desktop:queueItem:acknowledge')
              .pipe(Effect.andThen(timing.turn('desktop:queueItem:adopt-handler-result')))
          ),
          Effect.provideService(PositionalSubscriptions, positionalContext),
          Effect.withTracerEnabled(false)
        ),
        mapPositionalError
      ),
    run: <A>(
      operation: (
        service: DesktopSubscriptions['Service']
      ) => Effect.Effect<A, DesktopSubscriptionFailure>
    ) =>
      runLegacyPromise(
        desktopRuntime,
        DesktopSubscriptions.use(operation).pipe(
          Effect.provideService(PositionalSubscriptions, positionalContext),
          Effect.withTracerEnabled(false)
        ),
        mapPositionalError
      )
  }
  return { owner: bound.owner, runtime, positional, store, feed, taskExists, log }
}

/** Admit a completed snapshot at the existing renderer send point. */
export const publishDesktopSubscriptionSnapshot = (windowId: number, snapshot: unknown): void => {
  try {
    if (S.is(S.toType(DesktopSubscriptionList))(snapshot)) {
      foundationEvents.subscriptions.publish(String(windowId), snapshot)
    }
  } catch (error) {
    logger.warn('Failed to publish foundation subscriptions:', error)
  }
}

/** Supply the one bound desktop service to clients of the expanded server. */
export const makeDesktopSubscriptionHandlers =
  (service: DesktopSubscriptions['Service']) =>
  (streams: ReturnType<typeof makeDownloadsStreams>) =>
    subscriptionDeliveryLayer({ streams, listen: foundationEvents.subscriptions.listen }).pipe(
      Layer.provide(Layer.succeed(DesktopSubscriptions, service))
    )
