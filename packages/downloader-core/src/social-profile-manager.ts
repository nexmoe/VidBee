import { sha256 } from "@vidbee/task-queue/util/sha256";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { pipe } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { BoundaryDecodeError, InvalidDownload, ProfileIdentityMismatch } from "./Downloader.errors.js";
import { DownloadFiles } from "./DownloadFiles.service.js";
import { DownloadHost } from "./DownloadHost.service.js";
import { DownloadTiming } from "./DownloadTiming.service.js";
import { resolveMappedProfileSource } from "./mapped-profile-source.js";
import { SocialInventoryCodec } from "./SocialInventoryCodec.service.js";
import { SocialTraversal } from "./SocialTraversal.service.js";
import type { HostFailure } from "./Downloader.errors.js";
import type { MappingJob, MappingJobState } from "./MappingJob.model.js";
import type { MappedProfilePlatform, SocialMappedItem, SocialMappedProfile } from "./ProfilePersistence.model.js";
import type { DownloadRuntimeSettings } from "./types.js";

export interface SocialProfileManagerOptions {
  readonly storageDir: string;
}
export interface SocialMapOptions {
  readonly incremental?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}
type ManagerError = HostFailure | InvalidDownload | ProfileIdentityMismatch | BoundaryDecodeError;
export interface SocialProfileManagerOperations {
  readonly get: (url: string) => Effect.Effect<SocialMappedProfile, ManagerError>;
  /** Queued and running jobs across every profile, oldest first. */
  readonly jobs: Effect.Effect<MappingJob[]>;
  readonly list: Effect.Effect<SocialMappedProfile[], ManagerError>;
  readonly map: (
    url: string,
    category: string,
    settings?: DownloadRuntimeSettings,
    options?: SocialMapOptions
  ) => Effect.Effect<SocialMappedProfile, ManagerError>;
  readonly mapAndWait: (
    url: string,
    category: string,
    settings?: DownloadRuntimeSettings,
    options?: SocialMapOptions
  ) => Effect.Effect<SocialMappedProfile, ManagerError>;
  /** Stops the profile's queued and running jobs, or only the job for `category`. */
  readonly stop: (url: string, category?: string) => Effect.Effect<SocialMappedProfile, ManagerError>;
}
export class SocialProfileManager extends Context.Service<SocialProfileManager, SocialProfileManagerOperations>()(
  "@vidbee/downloader-core/social-profile-manager/SocialProfileManager"
) {}

const profileSource = (url: string) => {
  const source = resolveMappedProfileSource(url);
  return source === null
    ? Effect.fail(
        InvalidDownload.make({
          operation: "profileSource",
          legacyMessage: "Enter a Facebook, X, TikTok, Redgifs, VSCO, Threads, Pinterest, or Snapchat profile URL.",
        })
      )
    : Effect.succeed(source);
};
const preAggregated = HashSet.make("facebook", "vsco", "threads", "pinterest", "snapchat", "linkedin", "youtube", "vk");
const codec = S.fromJsonString(S.Unknown);

/** Each layer owns its active scans and their continuation scope. */
export const socialProfileManagerLayer = (options: SocialProfileManagerOptions) =>
  Layer.effect(
    SocialProfileManager,
    Effect.gen(function* () {
      const files = yield* DownloadFiles;
      const inventoryCodec = yield* SocialInventoryCodec;
      const path = yield* Path.Path;
      const traversal = yield* SocialTraversal;
      const scope = yield* Scope.Scope;
      const timing = yield* DownloadTiming;
      const host = yield* DownloadHost;
      let active = HashMap.empty<
        string,
        { readonly controller: AbortController; readonly done: Fiber.Fiber<void, HostFailure | BoundaryDecodeError> }
      >();
      const filename = (platform: string, owner: string) =>
        path.join(options.storageDir, `${sha256(`${platform}:${Str.toLowerCase(owner)}`)}.json`);
      const save = Effect.fn("SocialProfileManager.save")(function* (profile: SocialMappedProfile) {
        yield* files.makeDirectory(options.storageDir, true, 0o700);
        profile.updatedAt = yield* Clock.currentTimeMillis;
        const target = filename(profile.platform, profile.owner);
        const text = yield* S.encodeEffect(codec)(profile).pipe(
          Effect.mapError((cause) =>
            BoundaryDecodeError.make({ operation: "social.save", legacyMessage: cause.message, cause })
          )
        );
        yield* files.write(`${target}.tmp`, text, 0o600);
        yield* files.rename(`${target}.tmp`, target);
      });
      const read = Effect.fn("SocialProfileManager.read")(function* (target: string) {
        const text = yield* files.read(target);
        return yield* inventoryCodec.decode(text);
      });
      const get = Effect.fn("SocialProfileManager.get")(function* (url: string) {
        const source = yield* profileSource(url);
        const target = filename(source.platform, source.owner);
        if (!(yield* files.exists(target))) {
          const profile: SocialMappedProfile = {
            profileUrl: source.profileUrl,
            platform: source.platform,
            owner: source.owner,
            categories: {},
            updatedAt: yield* Clock.currentTimeMillis,
          };
          for (const category of source.categories)
            profile.categories[category.key] = { state: "unscanned", items: [] };
          yield* save(profile);
          return profile;
        }
        const profile = yield* read(target);
        if (profile.platform !== source.platform || Str.toLowerCase(profile.owner) !== Str.toLowerCase(source.owner))
          return yield* ProfileIdentityMismatch.make({
            operation: "social.get",
            legacyMessage: "Saved social profile identity does not match.",
          });
        for (const category of source.categories) {
          const saved = profile.categories[category.key] ?? { state: "unscanned", items: [] };
          profile.categories[category.key] = saved;
          if (saved.state === "mapping" && !HashMap.has(active, target)) saved.state = "partial";
        }
        return profile;
      });
      const list = Effect.fn("SocialProfileManager.list")(function* () {
        if (!(yield* files.exists(options.storageDir))) return [];
        const results: SocialMappedProfile[] = [];
        for (const name of yield* files.readDirectory(options.storageDir)) {
          if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
          const profile = yield* read(path.join(options.storageDir, name)).pipe(
            Effect.flatMap((saved) => get(saved.profileUrl)),
            Effect.option
          );
          if (Option.isSome(profile)) results.push(profile.value);
        }
        return results.sort((left, right) => Str.localeCompare(right.owner)(left.owner));
      });
      interface QueuedJob {
        readonly category: string;
        readonly categoryUrl: string;
        readonly controller: AbortController;
        readonly enqueuedAt: number;
        /** Completes when the job ends; fails when it could not start, so waiters see why. */
        readonly finished: Deferred.Deferred<void, ManagerError>;
        /** Set once the traversal fiber owns settling the job. */
        forked: boolean;
        readonly id: string;
        readonly mapOptions: SocialMapOptions;
        readonly owner: string;
        readonly platform: MappedProfilePlatform;
        readonly profileUrl: string;
        readonly settings: DownloadRuntimeSettings | undefined;
        state: MappingJobState;
        readonly target: string;
        readonly url: string;
      }
      /** Jobs per saved profile, in queue order; only the head runs, because they share one file. */
      let queues = HashMap.empty<string, ReadonlyArray<QueuedJob>>();
      const queueOf = (target: string): ReadonlyArray<QueuedJob> =>
        Option.getOrElse(HashMap.get(queues, target), (): ReadonlyArray<QueuedJob> => []);
      const dequeue = (job: QueuedJob): void => {
        const rest = A.filter(queueOf(job.target), (entry) => entry !== job);
        queues = rest.length === 0 ? HashMap.remove(queues, job.target) : HashMap.set(queues, job.target, rest);
      };
      const settle = (job: QueuedJob, outcome: Exit.Exit<void, ManagerError> = Exit.void): Effect.Effect<void> =>
        Effect.gen(function* () {
          dequeue(job);
          yield* Deferred.done(job.finished, outcome);
          const next = A.findFirst(queueOf(job.target), (entry) => entry.state === "queued");
          if (Option.isSome(next))
            yield* Effect.forkIn(launch(next.value).pipe(Effect.ignore), scope, { startImmediately: true });
        });
      const launchBody = Effect.fn("SocialProfileManager.launch")(function* (job: QueuedJob) {
        if (job.controller.signal.aborted) {
          yield* settle(job);
          return yield* get(job.url);
        }
        job.state = "running";
        const profile = yield* get(job.url);
        const mapped = profile.categories[job.category];
        if (mapped === undefined)
          return yield* InvalidDownload.make({
            operation: "social.map",
            legacyMessage: "Unsupported profile category.",
          });
        const { controller, target } = job;
        const canStopEarly = job.mapOptions.incremental === true && mapped.state === "complete";
        mapped.state = "mapping";
        mapped.error = undefined;
        yield* save(profile);
        let items = HashMap.fromIterable(A.map(mapped.items, (item) => [item.id, item] as const));
        const order = A.map(mapped.items, (item) => item.id);
        let seen = HashMap.empty<string, SocialMappedItem>();
        const onItem = Effect.fn("SocialProfileManager.onItem")(function* (entry: SocialMappedItem) {
          const current = HashMap.get(seen, entry.id);
          const next =
            Option.isSome(current) && !HashSet.has(preAggregated, job.platform)
              ? {
                  ...current.value,
                  url: entry.images !== 0 ? entry.url : current.value.url,
                  images: current.value.images + entry.images,
                  videos: current.value.videos + entry.videos,
                }
              : entry;
          seen = HashMap.set(seen, entry.id, next);
          if (!HashMap.has(items, entry.id)) order.push(entry.id);
          items = HashMap.set(items, entry.id, next);
          mapped.items = A.map(order, (id) => HashMap.getUnsafe(items, id));
          yield* save(profile);
        });
        const knownIds = canStopEarly && mapped.items.length > 0 ? A.map(mapped.items, (item) => item.id) : undefined;
        let completed = false;
        const work = traversal
          .map(
            {
              platform: job.platform,
              url: job.categoryUrl,
              category: job.category,
              owner: job.owner,
              profileUrl: job.profileUrl,
              settings: job.settings,
              signal: controller.signal,
              knownIds,
            },
            onItem
          )
          .pipe(
            Effect.flatMap(
              Effect.fn("SocialProfileManager.complete")(function* (result) {
                const authRequired = Boolean(result.authRequired);
                mapped.state = result.complete
                  ? "complete"
                  : authRequired ||
                      (result.error !== undefined &&
                        result.error !== null &&
                        Str.includes("AuthRequired")(result.error))
                    ? "auth-required"
                    : "partial";
                mapped.error = result.error;
                yield* save(profile);
              })
            ),
            Effect.catch(
              Effect.fn("SocialProfileManager.failed")(function* (failure) {
                // A missing, explicitly selected sign-in can stop a TikTok map before extraction.
                mapped.state = controller.signal.aborted
                  ? "partial"
                  : job.platform === "tiktok" && Str.startsWith("AuthRequired:")(failure.legacyMessage)
                    ? "auth-required"
                    : "error";
                mapped.error = failure.legacyMessage;
                yield* save(profile);
              })
            ),
            Effect.ensuring(
              Effect.suspend(() => {
                completed = true;
                active = HashMap.remove(active, target);
                return settle(job);
              })
            )
          );
        const snapshot = structuredClone(profile);
        job.forked = true;
        const done = yield* Effect.forkIn(work, scope, { startImmediately: true });
        if (!completed) active = HashMap.set(active, target, { controller, done });
        return snapshot;
      });
      /**
       * Any failure or defect before the traversal forks must still release the queue, and reaches
       * the job's waiters through `finished`.
       */
      const launch = (job: QueuedJob) =>
        launchBody(job).pipe(
          Effect.onError((cause) => (job.forked ? Effect.void : settle(job, Exit.failCause(cause))))
        );
      /** Drops a job that has not started; it starts no other job, because the head still runs. */
      const dropQueued = (job: QueuedJob): Effect.Effect<void> =>
        Effect.suspend(() => {
          job.controller.abort();
          if (job.state !== "queued") return Effect.void;
          dequeue(job);
          return Deferred.succeed(job.finished, undefined).pipe(Effect.asVoid);
        });
      const stop = Effect.fn("SocialProfileManager.stop")(function* (url: string, category?: string) {
        const source = yield* profileSource(url);
        const target = filename(source.platform, source.owner);
        // Drop waiting jobs first, so stopping the running one does not start the next.
        for (const job of queueOf(target)) {
          if (job.state !== "queued" || (category !== undefined && job.category !== category)) continue;
          yield* dropQueued(job);
        }
        const runningJob = A.findFirst(queueOf(target), (job) => job.state === "running");
        const running = HashMap.get(active, target);
        if (
          Option.isSome(running) &&
          (category === undefined || (Option.isSome(runningJob) && runningJob.value.category === category))
        ) {
          running.value.controller.abort();
          yield* Fiber.join(running.value.done);
        }
        return yield* get(url);
      });
      /** Queues the category behind the profile's earlier jobs; a repeat request joins the existing job. */
      const enqueue = Effect.fn("SocialProfileManager.enqueue")(function* (
        url: string,
        category: string,
        settings: DownloadRuntimeSettings | undefined,
        mapOptions: SocialMapOptions
      ) {
        const source = yield* profileSource(url);
        const selected = Option.getOrUndefined(A.findFirst(source.categories, (entry) => entry.key === category));
        if (selected === undefined)
          return yield* InvalidDownload.make({
            operation: "social.map",
            legacyMessage: "Unsupported profile category.",
          });
        const target = filename(source.platform, source.owner);
        // A cancelled job is on its way out, so a new request queues afresh instead of joining it.
        const existing = A.findFirst(
          queueOf(target),
          (job) => job.category === category && !job.controller.signal.aborted
        );
        if (Option.isSome(existing)) return { job: existing.value, snapshot: yield* get(url) };
        const job: QueuedJob = {
          id: host.uuid(),
          target,
          url,
          platform: source.platform,
          owner: source.owner,
          profileUrl: source.profileUrl,
          category,
          categoryUrl: selected.url,
          settings,
          mapOptions,
          enqueuedAt: yield* Clock.currentTimeMillis,
          controller: host.makeAbortController(),
          finished: yield* Deferred.make<void, ManagerError>(),
          state: "queued",
          forked: false,
        };
        const ahead = queueOf(target).length > 0;
        queues = HashMap.set(queues, target, [...queueOf(target), job]);
        return { job, snapshot: ahead ? yield* get(url) : yield* launch(job) };
      });
      const map = Effect.fn("SocialProfileManager.map")(function* (
        url: string,
        category: string,
        settings?: DownloadRuntimeSettings,
        mapOptions: SocialMapOptions = {}
      ) {
        return (yield* enqueue(url, category, settings, mapOptions)).snapshot;
      });
      const mapAndWait = Effect.fn("SocialProfileManager.mapAndWait")(function* (
        url: string,
        category: string,
        settings?: DownloadRuntimeSettings,
        mapOptions: SocialMapOptions = {}
      ) {
        yield* timing.turn("social.mapAndWait.previous");
        const { job } = yield* enqueue(url, category, settings, mapOptions);
        const { signal } = mapOptions;
        // Aborting a queued job removes it at once; aborting the running one stops its traversal.
        // As before, only an abort event counts; a signal that is already aborted is not observed.
        const aborted = Effect.callback<void>((resume) => {
          const abort = () => resume(Effect.void);
          signal?.addEventListener("abort", abort, { once: true });
          return Effect.sync(() => signal?.removeEventListener("abort", abort));
        });
        yield* Effect.raceFirst(
          Deferred.await(job.finished),
          aborted.pipe(Effect.andThen(dropQueued(job)), Effect.andThen(Deferred.await(job.finished)))
        );
        yield* timing.turn("social.mapAndWait.done");
        return yield* get(url);
      });
      const toJob = (job: QueuedJob): MappingJob => ({
        id: job.id,
        mapper: "social",
        platform: job.platform,
        owner: job.owner,
        profileUrl: job.profileUrl,
        category: job.category,
        state: job.state,
        enqueuedAt: job.enqueuedAt,
      });
      const jobs = Effect.sync(() =>
        pipe(
          HashMap.values(queues),
          A.fromIterable,
          A.flatMap((queue) =>
            A.map(
              A.filter(queue, (job) => !job.controller.signal.aborted),
              toJob
            )
          ),
          A.sort(Order.mapInput(Order.Number, (job: MappingJob) => job.enqueuedAt))
        )
      );
      return SocialProfileManager.of({ get, list: list(), stop, map, mapAndWait, jobs });
    })
  );

export { SocialProfileManager as SocialProfiles };
