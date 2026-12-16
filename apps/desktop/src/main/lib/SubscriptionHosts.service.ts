import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { SourceContextV1 } from "@vidbee/downloader-core";
import type { CheckToken } from "@vidbee/subscriptions-core/CheckCancellation.service";
import type { StoredSubscriptionRule } from "@vidbee/subscriptions-core/Feed.model";
import type { ProfileCheckResult } from "@vidbee/subscriptions-core/Subscription.model";
import type { StoredEnqueueItemContext } from "@vidbee/subscriptions-core/Subscriptions.model";
import type { SubscriptionFailure } from "@vidbee/subscriptions-core/SubscriptionTimers.service";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type * as Effect from "effect/Effect";
import type { SubscriptionTaskSettings } from "./SubscriptionEnqueue.model.js";
import type { InstagramInspection, MappedProfile } from "./SubscriptionProfile.model.js";

const $I = $DesktopId.create("main/lib/SubscriptionHosts.service");

/** Queue operations the subscription host is allowed to use. 9.1 supplies the implementation.
 *
 * **Example** (Read task existence through the injected queue)
 *
 * ```ts
 * import { SubscriptionTaskAccess } from "./SubscriptionHosts.service.js"
 * export const exists = SubscriptionTaskAccess.use((tasks) => tasks.hasTask)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionTaskAccess extends Context.Service<
  SubscriptionTaskAccess,
  Pick<TaskQueueShape, "add" | "hasTask" | "get" | "list" | "cancel" | "setMaxPerGroup" | "on" | "retryManual">
>()($I`SubscriptionTaskAccess`) {}

/** One settings read. A later settings change does not alter an in-flight snapshot.
 *
 * **Example** (Capture subscription settings)
 *
 * ```ts
 * import { SubscriptionSettings } from "./SubscriptionHosts.service.js"
 * export const snapshot = SubscriptionSettings.use((settings) => settings.snapshot)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionSettings extends Context.Service<
  SubscriptionSettings,
  { readonly snapshot: Effect.Effect<SubscriptionTaskSettings, SubscriptionFailure> }
>()($I`SubscriptionSettings`) {}

/** Hydrate feed metadata before the task builder reads the item.
 *
 * **Example** (Hydrate one feed item)
 *
 * ```ts
 * import { SubscriptionMetadata } from "./SubscriptionHosts.service.js"
 * export const hydrate = SubscriptionMetadata.use((metadata) => metadata.hydrate)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionMetadata extends Context.Service<
  SubscriptionMetadata,
  {
    readonly hydrate: (
      item: StoredEnqueueItemContext["item"]
    ) => Effect.Effect<
      { readonly id: string; readonly thumbnail?: string | undefined; readonly title: string; readonly url: string },
      SubscriptionFailure
    >;
  }
>()($I`SubscriptionMetadata`) {}

/** Ensure a download directory. A filesystem failure is warned and does not fail admission.
 *
 * **Example** (Ensure a subscription directory)
 *
 * ```ts
 * import { SubscriptionDirectories } from "./SubscriptionHosts.service.js"
 * export const ensure = SubscriptionDirectories.use((directories) => directories.ensure)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionDirectories extends Context.Service<
  SubscriptionDirectories,
  { readonly ensure: (directory: string | undefined) => Effect.Effect<void, SubscriptionFailure> }
>()($I`SubscriptionDirectories`) {}

/** History lookup used before automatic admission. Failures stay failures.
 *
 * **Example** (Ask whether a URL was already downloaded)
 *
 * ```ts
 * import { SubscriptionHistory } from "./SubscriptionHosts.service.js"
 * export const seen = SubscriptionHistory.use((history) => history.contains)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionHistory extends Context.Service<
  SubscriptionHistory,
  { readonly contains: (url: unknown) => Effect.Effect<boolean, SubscriptionFailure> }
>()($I`SubscriptionHistory`) {}

/** Desktop profile inspector, mapper, and platform enqueue ports.
 *
 * **Example** (Inspect an Instagram profile without a signal)
 *
 * ```ts
 * import { SubscriptionProfilePorts } from "./SubscriptionHosts.service.js"
 * export const inspect = SubscriptionProfilePorts.use((ports) => ports.inspectInstagram)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionProfilePorts extends Context.Service<
  SubscriptionProfilePorts,
  {
    readonly defaultDownloadDirectory: Effect.Effect<string, SubscriptionFailure>;
    readonly downloadSocial: (input: {
      readonly batch: { readonly id: string; readonly title: string };
      readonly destination: string;
      readonly settings: SubscriptionTaskSettings;
      readonly sourceContext?: SourceContextV1;
      readonly url: string;
    }) => Effect.Effect<{ readonly ids: ReadonlyArray<string> }, SubscriptionFailure>;
    readonly enqueueInstagram: (input: {
      readonly batch: { readonly id: string; readonly title: string };
      readonly categories: ReadonlyArray<string>;
      readonly destination: string;
      readonly inspectionId: string;
      readonly itemIds: ReadonlyArray<string>;
      readonly settings: SubscriptionTaskSettings;
    }) => Effect.Effect<
      { readonly tasks: ReadonlyArray<{ readonly downloadId?: string | undefined }> },
      SubscriptionFailure
    >;
    readonly inspectInstagram: (input: {
      readonly categories: ReadonlyArray<string>;
      readonly settings: SubscriptionTaskSettings;
      readonly sourceUrl: string;
    }) => Effect.Effect<InstagramInspection, SubscriptionFailure>;
    readonly mapAndWait: (input: {
      readonly category: string;
      readonly settings: SubscriptionTaskSettings;
      readonly signal: AbortSignal;
      readonly sourceUrl: string;
    }) => Effect.Effect<MappedProfile, SubscriptionFailure>;
    readonly now: Effect.Effect<number, SubscriptionFailure>;
    readonly readInstagram: (
      inspectionId: string
    ) => Effect.Effect<InstagramInspection | undefined, SubscriptionFailure>;
  }
>()($I`SubscriptionProfilePorts`) {}

/** Host log lines whose text matches the legacy subscription logger.
 *
 * **Example** (Write a subscription warning)
 *
 * ```ts
 * import { SubscriptionHostLog } from "./SubscriptionHosts.service.js"
 * export const warn = SubscriptionHostLog.use((log) => log.write)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionHostLog extends Context.Service<
  SubscriptionHostLog,
  {
    readonly write: (
      level: "error" | "warn" | "info",
      message: string,
      meta?: unknown
    ) => Effect.Effect<void, SubscriptionFailure>;
  }
>()($I`SubscriptionHostLog`) {}

/** Native admission over the injected queue, settings, and profile ports.
 *
 * **Example** (Enqueue one stored subscription item)
 *
 * ```ts
 * import { SubscriptionAdmission } from "./SubscriptionHosts.service.js"
 * export const enqueue = SubscriptionAdmission.use((admission) => admission.enqueue)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class SubscriptionAdmission extends Context.Service<
  SubscriptionAdmission,
  {
    readonly enqueue: (context: StoredEnqueueItemContext) => Effect.Effect<string | null, SubscriptionFailure>;
    readonly fetchProfile: (
      subscription: StoredSubscriptionRule,
      token: CheckToken
    ) => Effect.Effect<ProfileCheckResult, SubscriptionFailure>;
    readonly historyContains: (url: unknown) => Effect.Effect<boolean, SubscriptionFailure>;
  }
>()($I`SubscriptionAdmission`) {}
