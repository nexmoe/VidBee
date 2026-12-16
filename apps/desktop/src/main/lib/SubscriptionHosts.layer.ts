import { sourceContextOptions } from "@vidbee/downloader-core";
import { resolveDownloadTaskKind } from "@vidbee/downloader-core/gallery-dl-executor";
import { instagramInspectionId } from "@vidbee/downloader-core/instagram-profile";
import { normalizeInstagramProfileUrl } from "@vidbee/downloader-core/instagram-url";
import { isMappedProfilePostUrl } from "@vidbee/downloader-core/mapped-profile-source";
import { InstagramProfileCategory } from "@vidbee/downloader-core/Profile.model";
import { ProfileFeed } from "@vidbee/subscriptions-core/ProfileFeed.service";
import { SubscriptionPlatform } from "@vidbee/subscriptions-core/Subscription.model";
import { SubscriptionQueue } from "@vidbee/subscriptions-core/SubscriptionQueue.service";
import { HostFailure } from "@vidbee/subscriptions-core/Subscriptions.errors";
import { profileItemCategory } from "@vidbee/subscriptions-core/types";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PositionalSubscriptions } from "./DesktopSubscriptions.layer.js";
import { buildSubscriptionTaskInput, subscriptionTagOrder } from "./SubscriptionEnqueue.model.js";
import {
  SubscriptionAdmission,
  SubscriptionDirectories,
  SubscriptionHistory,
  SubscriptionMetadata,
  SubscriptionProfilePorts,
  SubscriptionSettings,
  SubscriptionTaskAccess,
} from "./SubscriptionHosts.service.js";
import { classifyProfileMapError, mapperCategory, openProfileAbort } from "./SubscriptionProfile.model.js";
import type { MappedProfilePlatform } from "@vidbee/downloader-core/mapped-profile-source";
import type { CheckToken } from "@vidbee/subscriptions-core/CheckCancellation.service";
import type { StoredSubscriptionRule } from "@vidbee/subscriptions-core/Feed.model";
import type { ProfileCheckResult, ProfileFeedItem } from "@vidbee/subscriptions-core/Subscription.model";
import type { StoredEnqueueItemContext } from "@vidbee/subscriptions-core/Subscriptions.model";
import type { SubscriptionTaskSettings, SubscriptionTaskSource } from "./SubscriptionEnqueue.model.js";

const RATE_LIMIT_RETRY_MS = 15 * 60 * 1000;
const SUBSCRIPTION_PRIORITY = 10;
const CATEGORY_TITLES: { readonly [key: string]: string } = {
  stories: "Story",
  highlights: "Highlight",
  posts: "Post",
  reels: "Reel",
  tagged: "Tagged post",
  media: "Media",
  "posts-with-media": "Post",
  spotlight: "Spotlight",
};
const MAPPED_PLATFORMS = ["x", "tiktok", "redgifs", "facebook", "vsco", "threads", "pinterest", "snapchat"] as const;

const hostFailure = (original: unknown) =>
  HostFailure.make({
    original,
    legacyMessage: original instanceof Error ? original.message : String(original),
  });

const itemTitle = (owner: string, category: string, title: string | undefined): string => {
  if (title !== undefined && Str.trim(title).length > 0) return Str.trim(title);
  const label = CATEGORY_TITLES[category];
  return `@${owner} · ${label === undefined ? category : label}`;
};

const isMappedPlatform = (platform: string): platform is MappedProfilePlatform =>
  A.some(MAPPED_PLATFORMS, (candidate) => candidate === platform);

const taskSource = (subscription: StoredSubscriptionRule): SubscriptionTaskSource => ({
  id: subscription.id,
  platform: subscription.platform,
  tags: subscription.tags,
  ...(subscription.downloadContainer === undefined ? {} : { downloadContainer: subscription.downloadContainer }),
  ...(subscription.downloadDirectory === undefined ? {} : { downloadDirectory: subscription.downloadDirectory }),
  ...(subscription.downloadQuality === undefined ? {} : { downloadQuality: subscription.downloadQuality }),
  ...(subscription.downloadType === undefined ? {} : { downloadType: subscription.downloadType }),
  ...(subscription.namingTemplate === undefined ? {} : { namingTemplate: subscription.namingTemplate }),
});

const checkInstagram = Effect.fnUntraced(function* (
  ports: SubscriptionProfilePorts["Service"],
  subscription: StoredSubscriptionRule,
  settings: SubscriptionTaskSettings
) {
  const inspection = yield* ports.inspectInstagram({
    sourceUrl: subscription.sourceUrl,
    settings,
    categories: subscription.categories,
  });
  const result: ProfileCheckResult = {
    title: inspection.profile.displayName ?? `@${inspection.profile.username}`,
    avatarUrl: inspection.profile.avatarUrl,
    items: [],
    categoryErrors: {},
  };
  for (const summary of inspection.categories) {
    if (A.some(subscription.categories, (category) => category === summary.category) === false) continue;
    if (P.isTruthy(summary.errorCode)) {
      result.categoryErrors[summary.category] =
        summary.errorCode === "rate-limited" || summary.errorCode === "auth-required" ? summary.errorCode : "error";
      if (result.error === undefined) result.error = `Instagram ${summary.category}: ${summary.errorCode}`;
      if (summary.retryAfter !== undefined && P.isTruthy(summary.retryAfter)) {
        result.retryAfter = Math.max(result.retryAfter ?? 0, summary.retryAfter);
      }
    }
    for (const item of summary.items ?? []) {
      const version = summary.category === "highlights" ? (item.sourceVersion ?? String(item.assetCount)) : "";
      result.items.push({
        id: version.length > 0 ? `${item.url}#${version}` : item.url,
        category: summary.category,
        url: item.url,
        title: itemTitle(inspection.profile.username, summary.category, item.title),
        versioned: version.length > 0,
      });
    }
  }
  return result;
});

const checkSocial = Effect.fnUntraced(function* (
  ports: SubscriptionProfilePorts["Service"],
  subscription: StoredSubscriptionRule,
  token: CheckToken,
  settings: SubscriptionSettings["Service"]
) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const abort = openProfileAbort();
      const unsubscribe = yield* token.cancellation.subscribe({
        emit: () => Effect.sync(() => abort.abort()),
      });
      yield* Effect.addFinalizer(() => Effect.asVoid(unsubscribe));
      const owner = subscription.profileOwner ?? subscription.title;
      const result: ProfileCheckResult = { title: `@${owner}`, items: [], categoryErrors: {} };
      for (const category of subscription.categories) {
        const snapshot = yield* token.cancellation.snapshot;
        if (snapshot.aborted === true) break;
        const key = mapperCategory(subscription.platform, category);
        const snapshotSettings = yield* settings.snapshot;
        const profile = yield* ports.mapAndWait({
          sourceUrl: subscription.sourceUrl,
          category: key,
          settings: snapshotSettings,
          signal: abort.signal,
        });
        const mapped = profile.categories[key];
        if (mapped === undefined) {
          result.categoryErrors[category] = "error";
          continue;
        }
        if (mapped.state !== "complete") {
          const error = mapped.state === "auth-required" ? "auth-required" : classifyProfileMapError(mapped.error);
          result.categoryErrors[category] = error;
          if (result.error === undefined) result.error = mapped.error ?? `${category} mapping did not finish`;
          if (error === "rate-limited") {
            const now = yield* ports.now;
            result.retryAfter = now + RATE_LIMIT_RETRY_MS;
          }
        }
        for (const item of mapped.items) {
          const entry: ProfileFeedItem = {
            id: item.id,
            category,
            url: item.url,
            title: itemTitle(owner, category, item.title),
          };
          if (item.publishedAt !== undefined) entry.publishedAt = item.publishedAt;
          result.items.push(entry);
        }
      }
      return result;
    })
  );
});

const enqueueProfile = Effect.fn("SubscriptionAdmission.enqueueProfile")(function* (
  context: StoredEnqueueItemContext,
  ports: SubscriptionProfilePorts["Service"],
  tasks: SubscriptionTaskAccess["Service"],
  settings: SubscriptionSettings["Service"]
) {
  const snapshot = yield* settings.snapshot;
  const directory = context.subscription.downloadDirectory;
  const destinationSource = directory === undefined ? "" : Str.trim(directory);
  const destination = destinationSource.length > 0 ? destinationSource : yield* ports.defaultDownloadDirectory;
  const itemId = String(context.item.id);
  const category = S.is(SubscriptionPlatform)(context.subscription.platform)
    ? profileItemCategory(context.subscription.platform, itemId)
    : undefined;
  const batch = context.batch ?? {
    id: `subscription_${context.subscription.id}_${uuidV4Unsafe()}`,
    title: context.subscription.title,
  };
  if (context.subscription.platform === "instagram") {
    const username = normalizeInstagramProfileUrl(context.subscription.sourceUrl)?.username;
    if (username === undefined || category === undefined || S.is(InstagramProfileCategory)(category) === false)
      return null;
    const inspectionId = instagramInspectionId(username);
    const inspection = yield* ports.readInstagram(inspectionId);
    if (inspection === undefined) return null;
    const summary = O.getOrUndefined(A.findFirst(inspection.categories, (entry) => entry.category === category));
    const inspected = summary === undefined || summary.items === undefined ? [] : summary.items;
    const reference = O.getOrUndefined(A.findFirst(inspected, (entry) => entry.url === context.item.url));
    if (reference === undefined) return null;
    const result = yield* ports.enqueueInstagram({
      inspectionId,
      itemIds: [reference.id],
      categories: [category],
      destination,
      settings: snapshot,
      batch,
    });
    const queued = O.getOrUndefined(A.head(result.tasks));
    if (queued === undefined || queued.downloadId === undefined) return null;
    return queued.downloadId;
  }
  if (!isMappedPlatform(context.subscription.platform)) return null;
  if (
    typeof context.item.url !== "string" ||
    !isMappedProfilePostUrl(context.subscription.platform, context.item.url)
  ) {
    return null;
  }
  const source = sourceContextOptions({
    version: 1,
    site: context.subscription.platform,
    account: context.subscription.sourceUrl,
    ...(category === undefined
      ? {}
      : {
          listing: mapperCategory(context.subscription.platform, category),
          post: Str.slice(category.length + 1)(itemId),
        }),
  });
  if (context.subscription.platform === "x" || context.subscription.platform === "tiktok") {
    const result = yield* ports.downloadSocial({
      url: context.item.url,
      destination,
      settings: snapshot,
      batch,
      ...source,
    });
    return O.getOrUndefined(A.head(result.ids)) ?? null;
  }
  yield* tasks.setMaxPerGroup(context.subscription.id, 1).pipe(Effect.mapError(hostFailure));
  const id = uuidV4Unsafe();
  const thumbnail =
    typeof context.item.thumbnail === "string" && context.item.thumbnail.length > 0
      ? context.item.thumbnail
      : undefined;
  const title = typeof context.item.title === "string" ? context.item.title : undefined;
  const added = yield* tasks
    .add({
      id,
      input: {
        url: context.item.url,
        kind: resolveDownloadTaskKind(context.item.url, "video"),
        subscriptionId: context.subscription.id,
        ...(title === undefined ? {} : { title }),
        ...(thumbnail === undefined ? {} : { thumbnail }),
        options: {
          ...source,
          type: "video",
          customDownloadPath: destination,
          downloadPath: destination,
          settings: snapshot,
          origin: context.trigger === "auto" ? "subscription" : "manual",
          tags: subscriptionTagOrder(context.subscription.platform, context.subscription.tags),
          subscriptionId: context.subscription.id,
          itemId: context.item.id,
          batchId: batch.id,
          batchKind: "social-media",
          batchTitle: batch.title,
          batchCategory: category,
        },
      },
      priority: SUBSCRIPTION_PRIORITY,
      groupKey: context.subscription.id,
    })
    .pipe(Effect.mapError(hostFailure));
  return added.id;
});

/** Build queue admission and profile checks from the injected desktop ports.
 *
 * **Example** (Provide the host layer to subscription core services)
 *
 * ```ts
 * import { subscriptionHostsLayer } from "./SubscriptionHosts.layer.js"
 * export const hosts = subscriptionHostsLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const makeSubscriptionHosts = Effect.fn("SubscriptionHosts.make")(function* () {
  const settingsPort = yield* SubscriptionSettings;
  const metadata = yield* SubscriptionMetadata;
  const directories = yield* SubscriptionDirectories;
  const history = yield* SubscriptionHistory;
  const tasks = yield* SubscriptionTaskAccess;
  const ports = yield* SubscriptionProfilePorts;
  const fetchProfile = Effect.fnUntraced(function* (subscription: StoredSubscriptionRule, token: CheckToken) {
    if (subscription.platform === "instagram") {
      const settings = yield* settingsPort.snapshot;
      return yield* checkInstagram(ports, subscription, settings);
    }
    return yield* checkSocial(ports, subscription, token, settingsPort);
  });
  const enqueue = Effect.fn("SubscriptionAdmission.enqueue")(function* (context: StoredEnqueueItemContext) {
    if (context.subscription.sourceKind === "profile") {
      const directory = context.subscription.downloadDirectory;
      if (directory !== undefined && directory.length > 0) yield* directories.ensure(directory);
      return yield* enqueueProfile(context, ports, tasks, settingsPort);
    }
    const positional = yield* PositionalSubscriptions;
    const timing = positional?.timing;
    const settings = yield* settingsPort.snapshot;
    const hydrate = metadata.hydrate(context.item);
    const hydrated = yield* timing === undefined
      ? hydrate
      : hydrate.pipe(
          Effect.onExit(() =>
            timing
              .turn("desktop:queueItem:metadata-result")
              .pipe(
                Effect.andThen(timing.turn("desktop:queueItem:adopt-metadata")),
                Effect.andThen(timing.turn("desktop:queueItem:await-metadata"))
              )
          )
        );
    const built = buildSubscriptionTaskInput({
      settings,
      subscription: taskSource(context.subscription),
      item: hydrated,
      trigger: context.trigger,
      creation: context.creation,
    });
    yield* directories.ensure(built.downloadDirectory);
    const add = tasks
      .add({ input: built.task, priority: SUBSCRIPTION_PRIORITY, groupKey: context.subscription.id })
      .pipe(
        Effect.mapError((error) => hostFailure(positional === undefined ? error : positional.mapQueueError(error)))
      );
    const added = yield* timing === undefined
      ? add
      : add.pipe(
          Effect.onExit(() =>
            timing
              .turn("desktop:queueItem:queue-add-result")
              .pipe(
                Effect.andThen(timing.turn("desktop:queueItem:enqueue-result")),
                Effect.andThen(timing.turn("desktop:queueItem:adopt-enqueue")),
                Effect.andThen(timing.turn("desktop:queueItem:resume-enqueue"))
              )
          )
        );
    return added.id;
  });
  const historyContains = (url: unknown) => history.contains(url);
  const admission = SubscriptionAdmission.of({ enqueue, fetchProfile, historyContains });
  const queue = SubscriptionQueue.of({
    enqueue,
    historyContains,
    taskLookupAvailable: true,
    taskExists: Effect.fnUntraced(function* (id: string) {
      return yield* tasks.hasTask(id).pipe(Effect.mapError(hostFailure));
    }),
  });
  const profile = ProfileFeed.of({
    configured: true,
    available: true,
    fetch: fetchProfile,
  });
  return { admission, profile, queue };
});

/** Queue, profile, and admission services for one desktop subscription owner.
 *
 * **Example** (Build the host service layer)
 *
 * ```ts
 * import { subscriptionHostsLayer } from "./SubscriptionHosts.layer.js"
 * export const layer = subscriptionHostsLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const subscriptionHostsLayer = Layer.effectContext(
  Effect.gen(function* () {
    const made = yield* makeSubscriptionHosts();
    return Context.make(SubscriptionQueue, made.queue).pipe(
      Context.add(ProfileFeed, made.profile),
      Context.add(SubscriptionAdmission, made.admission)
    );
  })
);
