import { sourceContextOptions } from "@vidbee/downloader-core";
import { DownloadProcess } from "@vidbee/downloader-core/DownloadProcess.service";
import { parseRetryAfter } from "@vidbee/task-queue/classifier";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { make as makePacing } from "@vidbee/task-queue/SourcePacing.layer";
import { SourcePacing } from "@vidbee/task-queue/SourcePacing.service";
import { sha256 } from "@vidbee/task-queue/util/sha256";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { BrowserProfiles, ProfileCodec, ProfileHost } from "./BrowserProfiles.service.js";
import {
  BoundaryDecodeError,
  HostFailure,
  MediaTransferFailure,
  MediaUnavailable,
  MediaWithheld,
  notMappedMessage,
  ProfileBusy,
  ProfileIdentityMismatch,
  ProfileUnavailable,
  SiteRateLimited,
} from "./Capture.errors.js";
import { CaptureFiles } from "./CaptureFiles.service.js";
import { CaptureHost } from "./CaptureHost.service.js";
import { CaptureTimers } from "./CaptureTimers.service.js";
import { missingBundleMember, restoreBundleMember } from "./FanslyBundle.js";
import { MediaTransport } from "./MediaTransport.service.js";
import { Playwright } from "./Playwright.service.js";
import { LockProvenance, nextLockProvenance, trustedLock } from "./Profile.model.js";
import type { ProcessRun } from "@vidbee/downloader-core/DownloadProcess.service";
import type { DownloadQueueOperations } from "@vidbee/downloader-core/DownloadQueue.service";
import type * as OnlyFans from "@vidbee/downloader-core/onlyfans-profile";
import type { ProfileOptions, TransferSink } from "./BrowserProfiles.service.js";
import type { CaptureError } from "./Capture.errors.js";
import type { MediaResponse } from "./MediaTransport.service.js";
import type { BrowserPage, BrowserSession, LocatorRef, ResponseRef } from "./Playwright.service.js";

const Json = S.fromJsonString(S.Unknown);
/** Pacing waits at least this long are announced to the task (log line and watchdog allowance). */
const announcedWaitMs = 10_000;
const ProvenanceJson = S.fromJsonString(LockProvenance);
const noProvenance = (): LockProvenance => ({ lockedAt: {} });
const record = (value: unknown): Record<string, unknown> => (P.isObject(value) ? value : {});
const failure = (operation: string, cause: unknown) =>
  HostFailure.make({
    operation,
    cause,
    legacyMessage: cause instanceof Error ? cause.message : String(cause),
  });
const attempt = <A>(operation: string, action: () => A) =>
  Effect.try({
    try: action,
    catch: (cause) => failure(operation, cause),
  });
// Cleanup failures replace the prior result, matching an awaited JavaScript finally.
const finalize = <A, E, R, E2, R2>(work: Effect.Effect<A, E, R>, cleanup: Effect.Effect<void, E2, R2>) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.flatMap(Effect.exit(restore(work)), (exit) =>
      cleanup.pipe(Effect.andThen(Exit.isFailure(exit) ? Effect.failCause(exit.cause) : Effect.succeed(exit.value)))
    )
  );
const keyOf = (
  profile: Pick<OnlyFans.OnlyFansProfile, "username" | "chatId" | "chatRoute" | "purchasedUserId" | "purchasedRoute">
) => {
  if (P.isTruthy(profile.purchasedUserId))
    return `purchased-${profile.purchasedUserId}-${profile.purchasedRoute ?? "all"}`;
  return P.isTruthy(profile.chatId) && P.isTruthy(profile.chatRoute) && profile.chatRoute !== "messages"
    ? `${profile.username}-${profile.chatRoute}`
    : profile.username;
};
export const browserProfilesLayer = (options: ProfileOptions) =>
  Layer.effect(
    BrowserProfiles,
    Effect.gen(function* () {
      const files = yield* CaptureFiles;
      const host = yield* CaptureHost;
      const timers = yield* CaptureTimers;
      const codec = yield* ProfileCodec;
      const profileHost = yield* ProfileHost;
      const transport = yield* MediaTransport;
      const playwright = yield* Playwright;
      const process = yield* DownloadProcess;
      const path = yield* Path.Path;
      const timing = yield* LegacyTiming;
      // A shared pacing service may be supplied; otherwise each site layer paces itself.
      const sharedPacing = yield* Effect.serviceOption(SourcePacing);
      const pacing = Option.getOrElse(sharedPacing, () => makePacing());
      const scope = yield* Effect.scope;
      const adapter = options.adapter;
      const storageDir = options.storageDir;
      const profiles = MutableHashMap.empty<string, OnlyFans.OnlyFansProfile>();
      const media = MutableHashMap.empty<string, string>();
      let context: BrowserSession | null = null;
      let page: BrowserPage | null = null;
      let opening: {
        done: Deferred.Deferred<BrowserSession, CaptureError>;
      } | null = null;
      let login: ProcessRun | null = null;
      let active: {
        lastResponseAt?: number;
        profileUrl: string;
        controller: AbortController;
        done: Deferred.Deferred<void, CaptureError>;
      } | null = null;
      let downloading = false;
      const mediaKey = (username: string, id: string) => `${username}/${id}`;
      const saved = (key: string) => Option.getOrUndefined(MutableHashMap.get(profiles, key));
      const unavailable = (message: string) =>
        ProfileUnavailable.make({
          operation: "profile",
          legacyMessage: message,
        });
      const mediaError = (message: string) =>
        MediaUnavailable.make({
          operation: "media",
          legacyMessage: message,
        });
      const busy = (message: string) =>
        ProfileBusy.make({
          operation: "profile",
          legacyMessage: message,
        });
      const save = Effect.fn("BrowserProfiles.save")(function* (profile: OnlyFans.OnlyFansProfile) {
        yield* files.mkdir(storageDir, {
          recursive: true,
          mode: 0o700,
          sync: true,
        });
        profile.updatedAt = yield* timers.now;
        const target = path.join(storageDir, `${keyOf(profile)}.json`);
        const text = yield* S.encodeUnknownEffect(Json)(profile).pipe(
          Effect.mapError((cause) => failure("encode profile", cause))
        );
        yield* files.write(`${target}.tmp`, text, {
          mode: 0o600,
          sync: true,
        });
        yield* files.rename(`${target}.tmp`, target, {
          sync: true,
        });
      });
      const provenanceDir = path.join(storageDir, "lock-provenance");
      const provenanceFile = (key: string) => path.join(provenanceDir, `${key}.json`);
      // Unreadable or missing provenance means no trusted lock: the download asks the site again.
      const readProvenance = Effect.fnUntraced(function* (key: string) {
        const file = provenanceFile(key);
        if (!(yield* files.exists(file))) return noProvenance();
        const text = yield* files.readText(file, { sync: true });
        return yield* S.decodeEffect(ProvenanceJson)(text);
      });
      const loadProvenance = (key: string) => readProvenance(key).pipe(Effect.orElseSucceed(noProvenance));
      /** Stamps the locks a healthy full map saw; written only when there is something to keep. */
      const recordLocks = Effect.fnUntraced(function* (
        profile: OnlyFans.OnlyFansProfile,
        seen: MutableHashSet.MutableHashSet<string>
      ) {
        const key = keyOf(profile);
        const file = provenanceFile(key);
        const existed = yield* files.exists(file);
        const previous = existed ? yield* loadProvenance(key) : noProvenance();
        const now = yield* timers.now;
        const next = nextLockProvenance(previous, profile.items, (id) => MutableHashSet.has(seen, id), now);
        if (!existed && R.isEmptyRecord(next.lockedAt)) return;
        const text = yield* S.encodeUnknownEffect(ProvenanceJson)(next).pipe(
          Effect.mapError((cause) => failure("encode lock provenance", cause))
        );
        yield* files.mkdir(provenanceDir, { recursive: true, mode: 0o700, sync: true });
        yield* files.write(`${file}.tmp`, text, { mode: 0o600, sync: true });
        yield* files.rename(`${file}.tmp`, file, { sync: true });
      });
      const get = Effect.fn("BrowserProfiles.get")(function* (url: string, projectPresence?: boolean) {
        const normalized = yield* attempt("normalize profile", () => adapter.normalize(url));
        if (normalized === null || !P.isTruthy(normalized))
          return yield* unavailable(`Enter a ${adapter.name} profile URL.`);
        const key = keyOf(normalized);
        let profile = saved(key);
        if (profile === undefined) {
          const filename = path.join(storageDir, `${key}.json`);
          if (yield* files.exists(filename)) {
            const text = yield* files.readText(filename, {
              sync: true,
            });
            profile = yield* codec.read(text);
            if (
              profile.username !== normalized.username ||
              profile.profileUrl !== normalized.profileUrl ||
              profile.chatId !== normalized.chatId ||
              profile.chatRoute !== normalized.chatRoute ||
              profile.purchasedUserId !== normalized.purchasedUserId ||
              profile.purchasedRoute !== normalized.purchasedRoute
            )
              return yield* ProfileIdentityMismatch.make({
                operation: "get profile",
                legacyMessage: "Saved profile identity does not match.",
              });
            if (profile.state === "mapping") profile.state = "partial";
          } else {
            const updatedAt = yield* timers.now;
            profile = {
              ...normalized,
              state: "idle",
              updatedAt,
              pages: 0,
              items: [],
            };
          }
          MutableHashMap.set(profiles, key, profile);
        }
        const snapshot = structuredClone(profile);
        // Activity belongs to this run only. Never write it to the saved profile.
        if (
          snapshot.state === "mapping" &&
          active?.profileUrl === snapshot.profileUrl &&
          active.lastResponseAt !== undefined
        )
          snapshot.lastResponseAt = active.lastResponseAt;
        if (projectPresence !== false && options.missingDownload !== undefined)
          for (const item of snapshot.items)
            if (item.downloaded && options.missingDownload(snapshot.profileUrl, item.id)) item.downloaded = false;
        return snapshot;
      });
      const list = Effect.fn("BrowserProfiles.list")(function* () {
        if (!(yield* files.exists(storageDir))) return [];
        const names = yield* files.list(storageDir, {
          sync: true,
        });
        const result: OnlyFans.OnlyFansProfile[] = [];
        for (const name of names) {
          if (!/^[a-z0-9._-]+\.json$/.test(name)) continue;
          const readListed = Effect.fn("BrowserProfiles.readListed")(function* () {
            const text = yield* files.readText(path.join(storageDir, name), {
              sync: true,
            });
            const profile = yield* codec.read(text);
            return yield* get(profile.profileUrl);
          });
          const next = yield* Effect.result(readListed());
          if (next._tag === "Success") result.push(next.success);
        }
        return result;
      });
      const linkUsername = Effect.fn("BrowserProfiles.linkUsername")(function* (
        profile: OnlyFans.OnlyFansProfile,
        username: string
      ) {
        if (!(P.isTruthy(profile.chatId) && adapter.key === "onlyfans")) return;
        const owner = yield* attempt("normalize owner", () => adapter.normalize(`${adapter.origin}/${username}`));
        if (owner === null || P.isTruthy(owner.chatId)) return;
        for (const route of yield* list()) {
          if (route.chatId !== profile.chatId) continue;
          const stored = saved(keyOf(route));
          if (stored !== undefined && stored.creatorUsername !== owner.username) {
            stored.creatorUsername = owner.username;
            yield* save(stored);
          }
        }
        profile.creatorUsername = owner.username;
        yield* save(profile);
        const creator = yield* get(owner.profileUrl);
        const stored = saved(keyOf(creator));
        if (stored !== undefined && stored.linkedChatId !== profile.chatId) {
          stored.linkedChatId = profile.chatId;
          yield* save(stored);
        }
      });
      const linkCreator = Effect.fn("BrowserProfiles.linkCreator")(function* (
        current: BrowserPage,
        profile: OnlyFans.OnlyFansProfile
      ) {
        if (!(P.isTruthy(profile.chatId) && adapter.key === "onlyfans")) return;
        const href = yield* attempt("owner locator", () =>
          current.locator("h1.g-page-title a.g-user-name[href]").first()
        ).pipe(
          Effect.flatMap((locator) =>
            locator.getAttribute("href", {
              timeout: 5000,
            })
          ),
          Effect.orElseSucceed(() => null)
        );
        if (href === null || !P.isTruthy(href)) return;
        const owner = yield* attempt("linked profile", () =>
          adapter.normalize(new URL(href, adapter.origin).href)
        ).pipe(Effect.orElseSucceed(() => null));
        if (owner !== null && !P.isTruthy(owner.chatId)) yield* linkUsername(profile, owner.username);
      });
      const loginAlive = Effect.fn("BrowserProfiles.loginAlive")(() =>
        login === null || login.isRunning === undefined
          ? Effect.succeed(false)
          : login.isRunning.pipe(Effect.orElseSucceed(() => false))
      );
      const browser = Effect.fn("BrowserProfiles.browser")(function* () {
        if (context !== null) {
          return context;
        }
        if (yield* loginAlive())
          return yield* unavailable("Close the dedicated login window after signing in, then map the profile.");
        if (opening === null) {
          const work = Effect.fn("BrowserProfiles.openBrowser")(function* () {
            const executablePath = yield* host.browser("chrome");
            if (executablePath === null || !P.isTruthy(executablePath))
              return yield* unavailable(
                `Install Chrome or Chromium on the VidBeep host to open its ${adapter.name} session.`
              );
            const directory = path.join(storageDir, "browser-session");
            const opened = yield* playwright.launchProfile({
              executablePath,
              userDataDir: directory,
              prepareDirectory: files.mkdir(directory, {
                recursive: true,
                mode: 0o700,
                sync: true,
              }),
            });
            context = opened;
            yield* opened.onClosed(() => {
              context = null;
              page = null;
            });
            return opened;
          });
          const done = yield* Deferred.make<BrowserSession, CaptureError>();
          const pending = {
            done,
          };
          opening = pending;
          yield* Effect.forkIn(
            work().pipe(
              Effect.onExit((exit) =>
                timing.turn("profile.browser.finally.callback").pipe(
                  Effect.andThen(
                    Effect.sync(() => {
                      if (opening === pending) opening = null;
                    })
                  ),
                  Effect.andThen(timing.turn("profile.browser.finally.returnedPromise")),
                  Effect.andThen(timing.turn("profile.browser.finally.adoption")),
                  Effect.andThen(Deferred.done(done, exit))
                )
              )
            ),
            scope,
            {
              startImmediately: true,
            }
          );
          return yield* Deferred.await(done).pipe(
            Effect.onExit(() => timing.turn("profile.browser.returnOpening.adoption"))
          );
        }
        const pending = opening;
        if (pending === null && context !== null) return context;
        if (pending === null) return yield* unavailable("Saved profile is unavailable.");
        return yield* Deferred.await(pending.done).pipe(
          Effect.onExit(() => timing.turn("profile.browser.returnOpening.adoption"))
        );
      });
      const browserPage = Effect.fn("BrowserProfiles.browserPage")(function* () {
        const opened = yield* browser().pipe(Effect.onExit(() => timing.turn("profile.browserPage.browser.await")));
        if (page === null || page.isClosed()) page = opened.pages()[0] ?? (yield* opened.newPage);
        return page;
      });
      const awaitBrowserPage = Effect.fn("BrowserProfiles.awaitBrowserPage")(() =>
        browserPage().pipe(Effect.onExit(() => timing.turn("profile.browserPage.return.await")))
      );
      /**
       * Merge a payload into the saved map. A `map` run is the authority on item states. A
       * single-post `refresh` during download may upgrade states and refresh media URLs, but
       * never downgrades an available or downloaded item: a throttled or signed-out response
       * looks exactly like locked media.
       */
      const collect = Effect.fn("BrowserProfiles.collect")(function* (
        profile: OnlyFans.OnlyFansProfile,
        payload: unknown,
        mode: "map" | "refresh" = "map"
      ) {
        const ordered: OnlyFans.OnlyFansItem[] = [];
        const positions = MutableHashMap.empty<string, number>();
        for (const item of profile.items) {
          const index = Option.getOrUndefined(MutableHashMap.get(positions, item.id));
          if (index === undefined) {
            MutableHashMap.set(positions, item.id, ordered.length);
            ordered.push(item);
          } else ordered[index] = item;
        }
        const entries = yield* attempt("profile items", () => adapter.items(payload));
        for (const { item, mediaUrl } of entries) {
          const route = profile.chatRoute ?? profile.purchasedRoute;
          if ((route === "photos" || route === "videos") && item.category !== route) continue;
          const index = A.findFirstIndex(ordered, (entry) => entry.id === item.id);
          const previous = Option.isSome(index) ? ordered[index.value] : undefined;
          const keep =
            mode === "refresh" &&
            !(adapter.key === "fansly" && item.category === "photos" && item.state === "unsupported") &&
            previous !== undefined &&
            item.state !== "available" &&
            (previous.state === "available" || previous.downloaded);
          const next = {
            ...item,
            state: keep && previous !== undefined ? previous.state : item.state,
            downloaded: previous?.downloaded ?? false,
          };
          if (Option.isSome(index)) ordered[index.value] = next;
          else ordered.push(next);
          if (mediaUrl !== null && P.isTruthy(mediaUrl))
            MutableHashMap.set(media, mediaKey(profile.username, item.id), mediaUrl);
        }
        profile.items = ordered;
        yield* save(profile);
        return A.map(entries, (entry) => entry.item.id);
      });
      const map = Effect.fn("BrowserProfiles.map")(function* (
        profile: OnlyFans.OnlyFansProfile,
        category: OnlyFans.OnlyFansCommand["category"],
        signal: AbortSignal
      ) {
        let current: BrowserPage | null = null;
        let finished = false;
        let lastResponse = yield* timers.now;
        let ownerId: string | null = profile.chatId ?? profile.purchasedUserId ?? null;
        const observed: string[] = [];
        let unreadable = 0;
        // Items this run's feed responses listed, for lock provenance.
        const seen = MutableHashSet.empty<string>();
        let closing: Fiber.Fiber<void, CaptureError> | undefined;
        const pending: Array<{
          done: Deferred.Deferred<void, CaptureError>;
        }> = [];
        let responseChain:
          | {
              done: Deferred.Deferred<void, CaptureError>;
            }
          | undefined;
        const readJson = Effect.fn("BrowserProfiles.readJson")((response: ResponseRef) =>
          response.json.pipe(
            Effect.catch(() => {
              unreadable += 1;
              return Effect.undefined;
            })
          )
        );
        const handle = Effect.fn("BrowserProfiles.handleResponse")(function* (response: ResponseRef) {
          const url = yield* attempt("response URL", () => new URL(response.url()));
          if (
            url.origin === adapter.origin &&
            Str.startsWith("/api2/v2/")(url.pathname) &&
            observed.length < 12 &&
            !A.contains(observed, url.pathname)
          )
            observed.push(url.pathname);
          if (
            P.isTruthy(profile.chatId) &&
            adapter.key === "onlyfans" &&
            url.origin === adapter.origin &&
            url.pathname === `/api2/v2/chats/${profile.chatId}` &&
            response.ok()
          ) {
            const payload = yield* readJson(response);
            if (payload === undefined) return;
            const username = record(record(payload).withUser).username;
            if (typeof username === "string") yield* linkUsername(profile, username);
            return;
          }
          if (
            !P.isTruthy(profile.chatId) &&
            (yield* attempt("owner response", () => adapter.ownerResponse(url, profile.username)))
          ) {
            if (!response.ok()) {
              profile.state = A.contains([401, 403], response.status()) ? "auth-required" : "error";
              finished = true;
              return;
            }
            const payload = yield* readJson(response);
            if (payload !== undefined)
              ownerId = yield* attempt("owner id", () => adapter.ownerId(payload, profile.username));
            return;
          }
          if (
            ownerId === null ||
            !P.isTruthy(ownerId) ||
            !(yield* attempt("feed response", () => adapter.feedResponse(url, ownerId ?? "", profile)))
          )
            return;
          if (!response.ok()) {
            profile.state = A.contains([401, 403], response.status()) ? "auth-required" : "error";
            profile.error =
              response.status() === 429
                ? `${adapter.name} asked to slow down. Stop and retry later.`
                : `${adapter.name} could not load this page. Check the dedicated browser.`;
            finished = true;
            return;
          }
          const payload = yield* readJson(response);
          if (payload === undefined) return;
          if (P.isTruthy(record(payload).error) || record(payload).success === false) {
            profile.state = "auth-required";
            finished = true;
            return;
          }
          const listedIds = yield* collect(profile, payload);
          for (const id of listedIds) MutableHashSet.add(seen, id);
          profile.pages += 1;
          lastResponse = yield* timers.now;
          if (adapter.key === "onlyfans" && active?.controller.signal === signal) active.lastResponseAt = lastResponse;
          if (adapter.sideList?.(url) === true) return;
          finished = finished || (yield* attempt("feed complete", () => adapter.complete(payload)));
        });
        const listener = Effect.fn("BrowserProfiles.responseListener")(function* (response: ResponseRef) {
          const previous = responseChain;
          const work = Effect.fn("BrowserProfiles.responseChain")(function* () {
            if (previous !== undefined) yield* previous.done.pipe(Deferred.await, Effect.exit);
            yield* timing.turn("profile.response.then");
            yield* handle(response);
          });
          const done = yield* Deferred.make<void, CaptureError>();
          const entry = {
            done,
          };
          responseChain = entry;
          pending.push(entry);
          const guarded = work().pipe(
            Effect.catchCause((cause) =>
              Effect.sync(() => {
                const error = cause.pipe(Cause.findErrorOption, Option.getOrUndefined) ?? Cause.squash(cause);
                profile.state = "error";
                const original = S.is(HostFailure)(error) ? error.cause : error;
                const kind = original instanceof Error ? original.name : "UnknownError";
                profile.error = `Mapping stopped while processing a response (${kind}). The saved map has been retained.`;
                finished = true;
              })
            )
          );
          yield* Effect.forkIn(
            guarded.pipe(
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  const index = Option.getOrUndefined(A.findFirstIndex(pending, (value) => value === entry));
                  if (index !== undefined) pending.splice(index, 1);
                }).pipe(Effect.andThen(Deferred.done(done, exit)))
              )
            ),
            scope,
            {
              startImmediately: true,
            }
          );
        });
        const abort = Effect.fn("BrowserProfiles.mapAbort")(function* () {
          if (current !== null && context !== null)
            closing = yield* Effect.forkIn(
              context.close.pipe(
                Effect.ignore,
                Effect.ensuring(
                  Effect.sync(() => {
                    context = null;
                    page = null;
                  })
                )
              ),
              scope,
              {
                startImmediately: true,
              }
            );
        });
        const abortFiber = yield* Effect.forkIn(
          Effect.callback<void>((resume) => {
            const callback = () => resume(abort());
            signal.addEventListener("abort", callback, {
              once: true,
            });
            return Effect.sync(() => signal.removeEventListener("abort", callback));
          }),
          scope,
          {
            startImmediately: true,
          }
        );
        const work = Effect.fn("BrowserProfiles.mapping")(function* () {
          current = yield* awaitBrowserPage();
          const cookies = adapter.requiresCookies && context !== null ? yield* context.cookies(adapter.origin) : [];
          if (
            adapter.requiresCookies &&
            !(
              A.some(cookies, (cookie) => cookie.name === "sess") &&
              A.some(cookies, (cookie) => cookie.name === "auth_id")
            )
          ) {
            profile.state = "auth-required";
            return;
          }
          yield* current.onResponse(listener);
          yield* current.goto(
            P.isTruthy(profile.chatId) || P.isTruthy(profile.purchasedUserId)
              ? profile.profileUrl
              : `${profile.profileUrl}/${category}`,
            {
              waitUntil: "domcontentloaded",
              timeout: 45000,
            }
          );
          yield* linkCreator(current, profile);
          const deadline = (yield* timers.now) + 2 * 60 * 60 * 1000;
          while (!finished && (yield* timers.now) < deadline && (yield* timers.now) - lastResponse < 8 * 60000) {
            yield* attempt("mapping abort", () => signal.throwIfAborted());
            const normalized = yield* attempt("mapping identity", () => adapter.normalize(current?.url() ?? ""));
            if (
              normalized?.username !== profile.username ||
              (P.isTruthy(profile.chatId) && normalized?.profileUrl !== profile.profileUrl)
            )
              return yield* unavailable("The browser left the mapped profile.");
            const responseAtScroll = lastResponse;
            const scroll = yield* attempt("scroll mode", () => adapter.scrollMode(profile));
            const moved = yield* current.profileScroll(scroll);
            const pauseMs = moved ? 1500 : 4000;
            for (let waited = 0; waited < pauseMs && !finished; waited += 250) {
              yield* profileHost.delay(Math.min(250, pauseMs - waited), signal);
              if (lastResponse !== responseAtScroll) break;
            }
          }
          if (profile.state === "mapping") {
            profile.state = finished ? "complete" : "partial";
            if (profile.pages === 0 && !finished)
              profile.error =
                observed.length > 0
                  ? `No matching media response was captured. Observed API paths: ${A.join(observed, ", ")}`
                  : "No media API response was captured. Check that the page loaded in the dedicated browser.";
            else if (!finished && unreadable > 0)
              profile.error = `The site did not finish loading older media. ${unreadable} response bodies could not be read; mapped items were retained.`;
          }
        });
        const recoverMapping = Effect.fn("BrowserProfiles.recoverMapping")(function* () {
          if (profile.state === "mapping") {
            profile.state = signal.aborted ? "partial" : "error";
            profile.error = signal.aborted
              ? undefined
              : (yield* loginAlive())
                ? "Close the dedicated login window after signing in, then map the profile."
                : "The browser could not finish mapping. Reopen it and retry; saved items are retained.";
          }
        });
        const recover = work().pipe(Effect.catchCause(() => recoverMapping()));
        const cleanup = Effect.fn("BrowserProfiles.mapCleanup")(function* () {
          yield* Fiber.interrupt(abortFiber);
          if (current !== null) yield* current.offResponse(listener);
          yield* Effect.forEach([...pending], (entry) => entry.done.pipe(Deferred.await, Effect.exit), {
            concurrency: "unbounded",
            discard: true,
          });
          if (closing !== undefined) yield* Fiber.join(closing);
          if (signal.aborted && profile.state === "mapping") profile.state = "partial";
          yield* save(profile);
          // Only a map that finished without an error or rate limit vouches for its locks.
          if (profile.state === "complete") yield* recordLocks(profile, seen);
        });
        yield* finalize(recover, cleanup());
      });
      const command = Effect.fn("BrowserProfiles.command")(function* (raw: OnlyFans.OnlyFansCommand) {
        const input = yield* codec.command(raw);
        const snapshot = yield* get(input.url);
        const profile = saved(keyOf(snapshot));
        if (profile === undefined) return yield* unavailable("Saved profile is unavailable.");
        if (input.action === "get") {
          const running = active;
          if (running !== null && running.profileUrl === profile.profileUrl && snapshot.state !== "mapping") {
            yield* Deferred.await(running.done);
            return yield* get(input.url);
          }
          return snapshot;
        }
        if (input.action === "stop") {
          const running = active;
          if (running !== null && running.profileUrl === profile.profileUrl) {
            running.controller.abort();
            yield* Deferred.await(running.done);
          }
          return yield* get(input.url);
        }
        if (active !== null || downloading)
          return yield* busy(`Another ${adapter.name} operation is running. Stop it or wait for it to finish.`);
        if (input.action === "open" && adapter.key === "fansly") {
          if (context !== null) yield* context.close;
          const executable = yield* host.browser("chrome");
          if (executable === null || !P.isTruthy(executable))
            return yield* unavailable("Install Chrome or Chromium to sign in.");
          const directory = path.join(storageDir, "browser-session");
          yield* files.mkdir(directory, {
            recursive: true,
            mode: 0o700,
            sync: true,
          });
          if (!(yield* loginAlive())) {
            const ready = yield* Deferred.make<void, CaptureError>();
            const started = yield* process
              .start(
                {
                  command: executable,
                  argv: [`--user-data-dir=${directory}`, "--no-first-run", profile.profileUrl],
                  env: undefined,
                  extendEnv: true,
                  cwd: undefined,
                  detached: false,
                  windowsHide: false,
                  stdin: "ignore",
                  stdout: "ignore",
                  stderr: "ignore",
                  stdoutConsumption: "unread",
                  stderrConsumption: "unread",
                  rawErrorObservation: "once",
                  rawSpawnObservation: "once",
                  rawExitObservation: "omit",
                  rawCloseObservation: "omit",
                },
                {
                  abort: Effect.void,
                  emit: (event) =>
                    event._tag === "rawSpawn"
                      ? Deferred.succeed(ready, undefined).pipe(Effect.asVoid)
                      : event._tag === "rawError"
                        ? Deferred.fail(ready, failure("login spawn", event.error)).pipe(Effect.asVoid)
                        : Effect.void,
                }
              )
              .pipe(Effect.mapError((error) => failure("login spawn", error.cause)));
            if (started._tag === "NativeSpawnFailure") return yield* failure("login spawn", started.error);
            login = started.run;
            if (started.run.activateObservations !== undefined) yield* started.run.activateObservations;
            if (started.run.backend !== "Native") yield* Deferred.await(ready);
          }
          yield* save(profile);
          return yield* get(input.url);
        }
        if (input.action === "open") {
          const current = yield* awaitBrowserPage();
          yield* current.goto(profile.profileUrl, {
            waitUntil: "domcontentloaded",
            timeout: 45000,
          });
          yield* linkCreator(current, profile);
          yield* current.bringToFront;
          yield* save(profile);
          return yield* get(input.url);
        }
        const controller = host.makeAbortController();
        profile.state = "mapping";
        profile.category = input.category;
        profile.pages = 0;
        profile.error = undefined;
        yield* save(profile);
        const done = yield* Deferred.make<void, CaptureError>();
        const running = {
          profileUrl: profile.profileUrl,
          controller,
          done,
        };
        active = running;
        yield* Effect.forkIn(
          map(profile, input.category, controller.signal).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                if (active === running) active = null;
              }).pipe(Effect.andThen(Deferred.done(done, exit)))
            )
          ),
          scope,
          {
            startImmediately: true,
          }
        );
        const initial = yield* get(input.url);
        if (initial.state === "mapping") return initial;
        yield* Deferred.await(done);
        return yield* get(input.url);
      });
      const enqueue = Effect.fn("BrowserProfiles.enqueue")(function* (
        queue: DownloadQueueOperations,
        raw: OnlyFans.OnlyFansDownload
      ) {
        if (active !== null) return yield* busy(`Finish or stop ${adapter.name} mapping before downloading.`);
        const input = yield* codec.download(raw);
        const profile = yield* get(input.url, input.newOnly !== true);
        const wanted = HashSet.fromIterable(input.itemIds);
        const taskIdOf = Effect.fnUntraced(function* (item: OnlyFans.OnlyFansItem) {
          const directory = path.resolve(
            P.isTruthy(input.customDownloadPath)
              ? (input.customDownloadPath ?? "")
              : yield* profileHost.defaultDirectory
          );
          return {
            directory,
            taskId: `${adapter.key}_${profile.username}_${item.id}_${Str.slice(0, 16)(sha256(directory))}`,
          };
        });
        // Newly selected media must be available. A task that already exists may be queued
        // again whatever the saved state, because download re-asks the site.
        // The directory and task id are settled once per item: the default directory can
        // change while the queue group is configured, and a second derivation would then
        // miss the existing task.
        const selected: Array<{ item: OnlyFans.OnlyFansItem; directory: string; taskId: string }> = [];
        for (const item of profile.items) {
          if (!HashSet.has(wanted, item.id)) continue;
          const target = yield* taskIdOf(item);
          if (item.state === "available") {
            selected.push({ item, ...target });
            continue;
          }
          const existing = yield* queue.get(target.taskId);
          if (existing !== undefined) selected.push({ item, ...target });
        }
        if (selected.length !== HashSet.size(wanted))
          return yield* mediaError("Select available mapped media. Locked and DRM media cannot be downloaded.");
        yield* queue
          .setMaxPerGroup(`${adapter.key}-browser`, 1)
          .pipe(Effect.mapError((error) => failure("queue group", error.cause)));
        let count = 0;
        for (const { item, directory, taskId } of selected) {
          if (input.newOnly === true && item.downloaded) continue;
          const existing = yield* queue.get(taskId);
          if (existing?.status === "completed" && input.newOnly !== true && queue.restoreMissing !== undefined) {
            const restored = yield* queue
              .restoreMissing(existing)
              .pipe(Effect.mapError((error) => failure("queue recovery", error.cause)));
            if (restored !== undefined) count += 1;
            continue;
          }
          if (existing !== undefined && !A.contains(["failed", "cancelled"], existing.status)) continue;
          if (existing !== undefined)
            yield* queue.retryManual(taskId).pipe(Effect.mapError((error) => failure("queue retry", error.cause)));
          else {
            const url = yield* attempt("queue URL", () => adapter.queueUrl(item, profile));
            yield* queue
              .add({
                id: taskId,
                priority: 0,
                groupKey: `${adapter.key}-browser`,
                input: {
                  kind: item.category === "videos" ? "video" : "social-media",
                  url,
                  title: `@${profile.creatorUsername ?? profile.username} · ${item.category} · ${item.id}`,
                  options: {
                    ...sourceContextOptions({
                      version: 1,
                      site: adapter.key,
                      account: profile.profileUrl,
                      listing: profile.purchasedRoute ?? profile.chatRoute ?? item.category,
                      post: item.postId,
                      member: item.id,
                    }),
                    ...(profile.chatId === undefined || profile.creatorUsername === undefined
                      ? {}
                      : { profileCreator: profile.creatorUsername }),
                    onlyFansProfile: profile.profileUrl,
                    onlyFansMediaId: item.id,
                    customDownloadPath: directory,
                  },
                },
              })
              .pipe(Effect.mapError((error) => failure("queue add", error.cause)));
          }
          count += 1;
        }
        return {
          count,
        };
      });
      const openCovered = Effect.fn("BrowserProfiles.openCovered")(function* (
        current: BrowserPage,
        item: OnlyFans.OnlyFansItem,
        profile: OnlyFans.OnlyFansProfile,
        signal: AbortSignal,
        /** Sees every response while the cover opens, so a rate limit there is not lost. */
        observe?: (candidate: ResponseRef, url: URL) => Effect.Effect<void, HostFailure>
      ) {
        if (!(yield* attempt("cover site", () => adapter.isSite(current.url())))) return null;
        const viewport = yield* current.viewport;
        const visible: LocatorRef[] = [];
        const covers = yield* current.getByText("Click to open", {
          exact: true,
        }).all;
        for (const cover of covers) {
          if (!(yield* cover.isVisible)) continue;
          const box = yield* cover.boundingBox;
          if (box !== null) {
            if (viewport === null || viewport === undefined)
              return yield* BoundaryDecodeError.make({
                operation: "viewport",
                legacyMessage: "Invalid browser-capture data.",
              });
            const raw = record(viewport);
            const numeric = (value: unknown) =>
              typeof value === "number" ? value : value === undefined ? undefined : Number(value);
            const width = numeric(raw.width);
            const height = numeric(raw.height);
            const projected = yield* S.decodeEffect(
              S.Struct({
                width: S.optional(S.Finite),
                height: S.optional(S.Finite),
              })
            )({
              width,
              height,
            }).pipe(
              Effect.mapError((cause) =>
                BoundaryDecodeError.make({
                  operation: "viewport",
                  legacyMessage: "Invalid browser-capture data.",
                  cause,
                })
              )
            );
            if (
              projected.width !== undefined &&
              projected.height !== undefined &&
              box.x < projected.width &&
              box.x + box.width > 0 &&
              box.y < projected.height &&
              box.y + box.height > 0
            )
              visible.push(cover);
          }
        }
        const cover = visible[0];
        if (visible.length !== 1 || cover === undefined) return null;
        yield* attempt("cover abort", () => signal.throwIfAborted());
        const wait = yield* Effect.forkIn(
          current
            .waitForResponse(
              Effect.fn("BrowserProfiles.coverResponse")(function* (candidate) {
                const url = yield* attempt("cover URL", () => new URL(candidate.url()));
                if (observe !== undefined) yield* observe(candidate, url);
                if (
                  !(
                    candidate.ok() && (yield* attempt("cover match", () => adapter.refreshResponse(url, item, profile)))
                  )
                )
                  return false;
                const payload = yield* candidate.json;
                const entries = yield* attempt("cover items", () => adapter.items(payload));
                return A.some(entries, ({ item: entry, mediaUrl }) => entry.id === item.id && P.isTruthy(mediaUrl));
              }),
              {
                timeout: 15000,
              }
            )
            .pipe(Effect.orElseSucceed(() => null)),
          scope,
          {
            startImmediately: true,
          }
        );
        yield* cover.click({
          timeout: 5000,
        });
        return yield* Fiber.join(wait);
      });
      const download = Effect.fn("BrowserProfiles.download")(function* (
        profileUrl: string,
        mediaId: string,
        destination: string,
        signal: AbortSignal,
        sink: TransferSink
      ) {
        if (active !== null || downloading)
          return yield* busy(`Finish or stop ${adapter.name} mapping before downloading.`);
        const snapshot = yield* get(profileUrl);
        const profile = saved(keyOf(snapshot));
        if (profile === undefined) return yield* unavailable("Saved profile is unavailable.");
        // Every mapped item is refreshed, whatever its saved state: a saved lock may be the
        // trace of a throttled response, so the site's current answer decides.
        // The exception is a lock a healthy full map recorded within the last 24 hours.
        const item = Option.getOrUndefined(A.findFirst(profile.items, (entry) => entry.id === mediaId));
        if (item === undefined)
          return yield* MediaUnavailable.make({ operation: "media", legacyMessage: notMappedMessage });
        if (item.state !== "available" && !item.downloaded) {
          const provenance = yield* loadProvenance(keyOf(profile));
          const now = yield* timers.now;
          if (trustedLock(provenance, item.id, now))
            return yield* MediaUnavailable.make({ operation: "media", legacyMessage: notMappedMessage });
        }
        const listed = (entry: OnlyFans.OnlyFansItem | undefined) =>
          entry !== undefined && (entry.state === "available" || entry.downloaded);
        const savedAvailable = listed(item);
        const coverable = item.state === "available";
        const pacingKey = adapter.key;
        const apiResponse = adapter.apiResponse;
        const retryAfterOf = Effect.fnUntraced(function* (header: string | null | undefined) {
          const now = yield* Clock.currentTimeMillis;
          return parseRetryAfter(header ?? null, now) ?? undefined;
        });
        const readHeader = (response: ResponseRef) =>
          attempt("retry after", () => response.header?.("retry-after") ?? null).pipe(Effect.orElseSucceed(() => null));
        downloading = true;
        /** One refresh of the post and one media request; a rate limit anywhere ends it as `Throttled`. */
        const fetchOnce = Effect.fnUntraced(function* (current: BrowserPage) {
          let response: ResponseRef | null = null;
          let payload: unknown = null;
          const seen: { throttled: boolean; retryAfterMs: number | undefined } = {
            throttled: false,
            retryAfterMs: undefined,
          };
          /** Several responses can be rate limited in one refresh; the longest wait asked for is kept. */
          const throttledBy = Effect.fnUntraced(function* (limited: ResponseRef) {
            const header = yield* readHeader(limited);
            const asked = yield* retryAfterOf(header);
            seen.throttled = true;
            if (asked !== undefined) seen.retryAfterMs = Math.max(seen.retryAfterMs ?? 0, asked);
          });
          const observe = Effect.fnUntraced(function* (candidate: ResponseRef, url: URL) {
            if (
              candidate.ok() ||
              candidate.status() !== 429 ||
              apiResponse === undefined ||
              !(yield* attempt("api response", () => apiResponse(url)))
            )
              return;
            yield* throttledBy(candidate);
          });
          const resolveBundle = Effect.fnUntraced(function* (post: unknown) {
            const missing = missingBundleMember({ payload: post, item });
            if (missing === null) return post;
            const feed = yield* Effect.forkIn(
              current
                .waitForResponse(
                  Effect.fn("BrowserProfiles.bundleFeed")(function* (candidate) {
                    const url = yield* attempt("bundle URL", () => new URL(candidate.url()));
                    yield* observe(candidate, url);
                    if (seen.throttled) return true;
                    if (
                      url.pathname !== "/api/v1/mediaoffers/location" ||
                      !adapter.feedResponse(url, missing.owner, profile)
                    )
                      return false;
                    if (!candidate.ok()) return true;
                    const body = yield* candidate.json;
                    return restoreBundleMember({ post, feed: body, item }) !== null || adapter.complete(body);
                  }),
                  { timeout: 25000 }
                )
                .pipe(Effect.orElseSucceed(() => null)),
              scope,
              { startImmediately: true }
            );
            yield* current.goto(`${profile.profileUrl}/media`, { waitUntil: "domcontentloaded", timeout: 45000 });
            // Older bundles can be several pages down. Stop scrolling as soon as the waiter settles.
            const scroll = Effect.fnUntraced(function* () {
              while (true) {
                yield* profileHost.delay(1500, signal);
                if (seen.throttled || adapter.normalize(current.url())?.username !== profile.username) return null;
                yield* current.profileScroll(adapter.scrollMode(profile));
              }
            });
            const page = yield* Effect.raceFirst(Fiber.join(feed), scroll());
            if (seen.throttled || page?.ok() !== true) return post;
            const body = yield* page.json;
            return restoreBundleMember({ post, feed: body, item }) ?? post;
          });
          for (let attemptIndex = 0; attemptIndex < 2; attemptIndex += 1) {
            const waiter = yield* Effect.forkIn(
              current
                .waitForResponse(
                  Effect.fn("BrowserProfiles.refreshResponse")(function* (candidate) {
                    const url = yield* attempt("refresh URL", () => new URL(candidate.url()));
                    yield* observe(candidate, url);
                    const matches = yield* attempt("refresh match", () => adapter.refreshResponse(url, item, profile));
                    if (!(matches && P.isTruthy(profile.chatId) && candidate.ok())) return matches;
                    const body = yield* candidate.json;
                    const items = yield* attempt("refresh items", () => adapter.items(body));
                    return A.some(items, ({ item: entry }) => entry.id === mediaId);
                  }),
                  {
                    timeout: 8000,
                  }
                )
                .pipe(Effect.orElseSucceed(() => null)),
              scope,
              {
                startImmediately: true,
              }
            );
            const refreshUrl = yield* attempt("refresh URL", () => adapter.refreshUrl(item, profile));
            yield* current.goto(refreshUrl, {
              waitUntil: "domcontentloaded",
              timeout: 45000,
            });
            response = yield* Fiber.join(waiter);
            if (response !== null && !response.ok() && response.status() === 429) yield* throttledBy(response);
            if (seen.throttled) break;
            payload = response?.ok() === true ? yield* response.json : null;
            if (adapter.key === "fansly" && savedAvailable && response?.ok() === true) {
              payload = yield* resolveBundle(payload);
              if (seen.throttled) break;
            }
            const found = yield* attempt("refreshed media", () =>
              A.some(
                adapter.items(payload),
                ({ item: entry, mediaUrl }) => entry.id === mediaId && P.isTruthy(mediaUrl)
              )
            );
            // Covers are only opened for media the map already lists as available.
            if (!found && coverable && adapter.key !== "fansly") {
              const opened = yield* openCovered(current, item, profile, signal, observe);
              if (seen.throttled) break;
              if (opened !== null) {
                response = opened;
                payload = yield* opened.json;
              }
            }
            if (response === null || response.ok()) break;
            if (attemptIndex === 0) yield* profileHost.delay(1500, signal);
          }
          if (seen.throttled)
            return {
              _tag: "Throttled",
              retryAfterMs: seen.retryAfterMs,
            } as const;
          if (response === null)
            return yield* mediaError("The post did not return media in the dedicated browser. Reopen it and retry.");
          if (!response.ok())
            return yield* mediaError(
              `The post request failed (HTTP ${response.status()}). Check access in the dedicated browser.`
            );
          const entries = yield* attempt("refreshed items", () => adapter.items(payload));
          if (
            adapter.key === "fansly" &&
            A.some(
              entries,
              (entry) => entry.item.id === mediaId && entry.item.category === "photos" && entry.mediaUrl === null
            )
          ) {
            yield* collect(profile, payload, "refresh");
            return yield* mediaError("Fansly did not provide an accessible photo. Check access and remap the profile.");
          }
          const withheld = A.every(entries, ({ mediaUrl }) => !P.isTruthy(mediaUrl));
          const listedBefore =
            savedAvailable ||
            A.some(entries, ({ item: entry }) =>
              listed(A.findFirst(profile.items, (stored) => stored.id === entry.id).pipe(Option.getOrUndefined))
            );
          MutableHashMap.remove(media, mediaKey(profile.username, mediaId));
          yield* collect(profile, payload, "refresh");
          const url = Option.getOrUndefined(MutableHashMap.get(media, mediaKey(profile.username, mediaId)));
          if (url === undefined || !P.isTruthy(url)) {
            if (withheld && listedBefore) {
              // Media the map lists as viewable came back unviewable all at once: treat it as throttling.
              const retryAfterMs = yield* pacing.record(pacingKey, { _tag: "Throttled" });
              return yield* MediaWithheld.make({
                operation: "media",
                throttled: true,
                retryAfterMs,
                legacyMessage: `${adapter.name} returned the post without its media, as it does when rate limiting or signed out. Retry later.`,
              });
            }
            if (!savedAvailable) return yield* mediaError("This media is locked or has no downloadable original.");
            return yield* MediaWithheld.make({
              operation: "media",
              throttled: false,
              legacyMessage: `${adapter.name} returned the post without this media. Retry later or remap the profile.`,
            });
          }
          yield* attempt("media abort", () => signal.throwIfAborted());
          const pathname = yield* attempt("media URL", () => new URL(url).pathname);
          const extension = Str.toLowerCase(path.extname(pathname));
          if (!/^\.(?:jpe?g|png|webp|gif|mp4|mov|m4v)$/.test(extension))
            return yield* mediaError("Unsupported original media format.");
          const folder = path.join(destination, adapter.name, profile.username, item.category);
          yield* files.mkdir(folder, {
            recursive: true,
            sync: true,
          });
          const target = path.join(folder, `${item.postId}_${item.id}${extension}`);
          const mediaResponse = yield* transport.open(url, `${adapter.origin}/`, signal);
          if (mediaResponse.status === 429) {
            yield* mediaResponse.release;
            return {
              _tag: "Throttled",
              retryAfterMs: yield* retryAfterOf(mediaResponse.retryAfter),
            } as const;
          }
          return { _tag: "Ready", mediaResponse, target } as const;
        });
        const consume = Effect.fn("BrowserProfiles.consumeMedia")(function* (
          mediaResponse: MediaResponse,
          target: string
        ) {
          if (!(mediaResponse.ok && mediaResponse.hasBody))
            return yield* MediaTransferFailure.make({
              operation: "media request",
              legacyMessage: `${adapter.name} media download failed (HTTP ${mediaResponse.status}). Remap and retry.`,
            });
          if (!/^(?:image\/|video\/|application\/octet-stream)/i.test(mediaResponse.contentType ?? ""))
            return yield* mediaError("The server returned a page instead of a media file.");
          const copied = yield* mediaResponse.copy(`${target}.part`, signal, sink);
          if (!P.isTruthy(copied.bytes) || (P.isTruthy(copied.total) && copied.bytes !== copied.total))
            return yield* MediaTransferFailure.make({
              operation: "media length",
              legacyMessage: "The downloaded file is incomplete.",
            });
          yield* files.rename(`${target}.part`, target, {
            sync: true,
          });
          const stored = Option.getOrUndefined(A.findFirst(profile.items, (entry) => entry.id === mediaId));
          if (stored !== undefined) stored.downloaded = true;
          yield* save(profile);
          const info = yield* files.stat(target, {
            sync: true,
          });
          return {
            filePath: target,
            size: info.size,
          };
        });
        const transfer = Effect.fn("BrowserProfiles.transfer")(function* () {
          yield* attempt("download abort", () => signal.throwIfAborted());
          const current = yield* awaitBrowserPage();
          // A rate limit pauses the site; the same attempt waits it out a bounded number of times.
          for (let throttles = 0; throttles <= pacing.policy.throttleRetries; throttles += 1) {
            const wait = yield* pacing.remaining(pacingKey);
            if (wait >= announcedWaitMs && sink.waiting !== undefined)
              yield* sink.waiting(
                wait,
                `${adapter.name} is pacing requests after a rate limit; waiting ${Math.ceil(wait / 1000)} s.`
              );
            if (wait > 0) yield* profileHost.delay(wait, signal);
            const outcome = yield* fetchOnce(current);
            if (outcome._tag === "Ready")
              return yield* finalize(consume(outcome.mediaResponse, outcome.target), outcome.mediaResponse.release);
            yield* pacing.record(pacingKey, { _tag: "Throttled", retryAfterMs: outcome.retryAfterMs });
          }
          return yield* SiteRateLimited.make({
            operation: "media",
            legacyMessage: `${adapter.name} asked to slow down. Retry later.`,
            retryAfterMs: yield* pacing.remaining(pacingKey),
          });
        });
        const paced = transfer().pipe(
          Effect.onExit((exit) =>
            pacing.record(pacingKey, Exit.isSuccess(exit) ? { _tag: "Success" } : { _tag: "Neutral" })
          )
        );
        return yield* finalize(
          paced,
          Effect.sync(() => {
            downloading = false;
          })
        );
      });
      const stop = Effect.fn("BrowserProfiles.stop")(function* () {
        const running = active;
        if (running !== null) running.controller.abort();
        if (running !== null) yield* Deferred.await(running.done);
        else yield* timing.turn("profile.stop.noActive");
        if (context !== null) yield* context.close;
        else yield* timing.turn("profile.stop.noContext");
      });
      return BrowserProfiles.of({
        mapping: Effect.sync(() => active !== null),
        get,
        list: list(),
        command,
        enqueue,
        download,
        stop: stop(),
      });
    })
  );
