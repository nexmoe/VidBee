import { $DownloaderCoreId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { CLASSIFIER_RULES } from "@vidbee/task-queue/classifier";
import * as A from "effect/Array";
import { dual, pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { getCookieSetupFailureKind } from "./cookie-setup.js";
import type { ErrorCategory } from "@vidbee/task-queue/Task.model";

const $I = $DownloaderCoreId.create("DownloadFailure.model");

/**
 * Why several downloads of one group can fail alike. `browser-check` is a Cloudflare page that a person has to pass in
 * a browser, `tool` a missing yt-dlp, gallery-dl or FFmpeg, and `other` every reason without its own instructions.
 *
 * **Example** (Offer the cookie setup)
 *
 * ```ts
 * import type { FailureKind } from "./DownloadFailure.model.js"
 * export const needsCookies = (kind: FailureKind) => kind === "cookies"
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FailureKind = LiteralKit([
  "browser-check",
  "cookies",
  "rate-limit",
  "region",
  "network",
  "disk-full",
  "folder-access",
  "tool",
  "other",
]).pipe($I.annoteSchema("FailureKind", { description: "The kind of problem that stops every download of a group." }));
/**
 * Decoded kind of a failure. See {@link FailureKind} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type FailureKind = typeof FailureKind.Type;

/**
 * The reason that failed downloads share. Two failures have the same cause when their `key` is equal. A known kind is
 * its own key; `other` adds the error line without its addresses and numbers, so an unknown error counts as well.
 *
 * **Example** (Compare two failures)
 *
 * ```ts
 * import type { FailureCause } from "./DownloadFailure.model.js"
 * export const same = (left: FailureCause, right: FailureCause) => left.key === right.key
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FailureCause = S.Struct({
  kind: FailureKind,
  key: S.NonEmptyString.check(S.isMaxLength(200)),
}).pipe(
  $I.annoteSchema("FailureCause", { description: "The kind of a failure and the key that equal failures share." })
);
/**
 * Decoded cause. See {@link FailureCause} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type FailureCause = typeof FailureCause.Type;

/**
 * Failures of one group since its last finished download. `tripped` is the cause the group waits for.
 *
 * **Example** (Start without failures)
 *
 * ```ts
 * import { emptyStreak } from "./DownloadFailure.model.js"
 * emptyStreak.count // => 0
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const FailureStreak = S.Struct({
  key: S.NullOr(S.String),
  count: S.Int.check(S.isGreaterThanOrEqualTo(0)),
  tripped: S.NullOr(S.String),
}).pipe(
  $I.annoteSchema("FailureStreak", {
    description: "The cause of the latest failures, how many followed each other, and the cause that paused the group.",
  })
);
/**
 * Decoded streak. See {@link FailureStreak} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type FailureStreak = typeof FailureStreak.Type;

/**
 * Failures with one cause, directly after each other, that pause a group.
 *
 * **Example** (Read the limit)
 *
 * ```ts
 * import { FAILURE_STREAK_LIMIT } from "./DownloadFailure.model.js"
 * FAILURE_STREAK_LIMIT // => 5
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const FAILURE_STREAK_LIMIT = 5;

/**
 * The streak of a group whose latest download finished, or that has none yet.
 *
 * **Example** (Compare a new group)
 *
 * ```ts
 * import { emptyStreak } from "./DownloadFailure.model.js"
 * emptyStreak.tripped // => null
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const emptyStreak: FailureStreak = { key: null, count: 0, tripped: null };

const BROWSER_CHECK = /cloudflare (?:challenge|captcha)|ChallengeError/i;

/** The post itself is gone, closed or has nothing to save. The next post of the group can still work. */
const ONE_POST =
  /HTTP Error 4(?:04|10)|\b4(?:04|10) (?:Not Found|Gone)\b|video unavailable|(?:has been|was) (?:removed|deleted)|no longer available|this (?:video|post|content|story|tweet|reel) is (?:private|unavailable|not available)|private video|members[- ]only|join this channel|requested format is not available|no video (?:formats|could be) found|there is no video in this|NotFoundError|could not be found|unsupported url|premieres in|live event (?:will begin|has ended)|is not currently live|drm protect/i;

const COOKIES = /AuthRequired|AuthorizationError|HTTP Error 401|\b401 Unauthorized\b|log ?in required|account cookies/i;

const NETWORK =
  /name (?:or service|\(or service\)) not known|could not resolve host|failed to resolve|temporary failure in name resolution|getaddrinfo failed|\[errno -2\]|giving up after|incompleteread|connection (?:aborted|reset|refused)|network is unreachable|proxyerror|unable to connect to proxy/i;

const kindOf = (category: ErrorCategory): FailureKind | null => {
  switch (category) {
    case "http-429":
      return "rate-limit";
    case "auth-required":
      return "cookies";
    case "geo-blocked":
      return "region";
    case "disk-full":
      return "disk-full";
    case "permission-denied":
      return "folder-access";
    case "binary-missing":
      return "tool";
    case "network-transient":
      return "network";
    default:
      return null;
  }
};

const knownKind = (text: string): FailureKind | null => {
  if (BROWSER_CHECK.test(text)) return "browser-check";
  if (getCookieSetupFailureKind(text) !== null || COOKIES.test(text)) return "cookies";
  for (const rule of CLASSIFIER_RULES) {
    const kind = kindOf(rule.category);
    if (kind !== null && rule.regex?.test(text) === true) return kind;
  }
  return NETWORK.test(text) ? "network" : null;
};

/**
 * The line of a download log that says what went wrong: the last one that names an error, or else the last line.
 *
 * **Example** (Skip the lines before the error)
 *
 * ```ts
 * import { failureLine } from "./DownloadFailure.model.js"
 * failureLine("[info] Reading\nERROR: The site is closed\n") // => "ERROR: The site is closed"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const failureLine = (text: string): string => {
  const lines = A.filter(A.map(Str.split(text, /\r?\n/), Str.trim), Str.isNonEmpty);
  const named = A.findLast(lines, (line) => /\berror\b|exception/i.test(line));
  return Option.getOrElse(
    Option.orElse(named, () => A.last(lines)),
    () => ""
  );
};

/** The error line without the parts that differ between two posts: addresses, post ids, quoted names and numbers. */
const comparable = (line: string): string =>
  pipe(
    Str.toLowerCase(line),
    Str.replace(/\b[a-z][a-z\d+.-]*:\/\/\S+/g, ""),
    Str.replace(/(\[[\w:.+-]+\]) [^\s:]+:/g, "$1"),
    Str.replace(/'[^']*'|"[^"]*"/g, ""),
    Str.replace(/\S*\d\S*/g, ""),
    Str.replace(/\s+/g, " "),
    Str.trim,
    Str.slice(0, 120)
  );

/**
 * The cause that a failed download shares with others, from its stored error text. None when there is no text, or when
 * the error belongs to one post, such as a deleted or private one: those never pause a group.
 *
 * **Example** (Recognize a browser check)
 *
 * ```ts
 * import { failureCause } from "./DownloadFailure.model.js"
 * import * as Option from "effect/Option"
 * const cause = failureCause("ChallengeError: Cloudflare challenge (403 Forbidden)")
 * Option.isSome(cause) && cause.value.kind // => "browser-check"
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const failureCause = (text: string | null | undefined): Option.Option<FailureCause> => {
  if (text === null || text === undefined) return Option.none();
  const line = failureLine(text);
  if (line === "" || ONE_POST.test(line)) return Option.none();
  const kind = knownKind(text);
  if (kind !== null) return Option.some({ kind, key: kind });
  return Option.some({ kind: "other", key: Str.trim(`other: ${comparable(line)}`) });
};

const REPEATED = "repeated-failure:";

/**
 * Pause reason that the queue stores on a waiting download, so that the cause is still known after a restart.
 *
 * **Example** (Name the reason)
 *
 * ```ts
 * import { pauseReason } from "./DownloadFailure.model.js"
 * pauseReason("browser-check") // => "repeated-failure:browser-check"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const pauseReason = (causeKey: string): string => `${REPEATED}${causeKey}`;

/**
 * The cause key inside a stored pause reason, or null when a person or the queue itself paused the download.
 *
 * **Example** (Ignore a pause by the user)
 *
 * ```ts
 * import { pausedCauseKey } from "./DownloadFailure.model.js"
 * pausedCauseKey("user") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const pausedCauseKey = (reason: string | null | undefined): string | null =>
  reason !== null && reason !== undefined && Str.startsWith(REPEATED)(reason)
    ? Str.slice(REPEATED.length)(reason)
    : null;

/**
 * The cause behind a stored key. The kind of a known cause is its key.
 *
 * **Example** (Read a stored key)
 *
 * ```ts
 * import { causeFromKey } from "./DownloadFailure.model.js"
 * causeFromKey("cookies").kind // => "cookies"
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const causeFromKey = (key: string): FailureCause => ({
  kind: S.is(FailureKind)(key) ? key : "other",
  key,
});

/**
 * One queued or saved download, reduced to what names its group.
 *
 * **Example** (Describe a playlist entry)
 *
 * ```ts
 * import type { GroupMember } from "./DownloadFailure.model.js"
 * export const entry: GroupMember = { url: "https://example.com/1", playlistId: "playlist_group_1" }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GroupMember {
  readonly batchId?: string | undefined;
  readonly playlistId?: string | undefined;
  readonly url: string;
}

const creatorGroup = (address: string): string | null => {
  if (!URL.canParse(address)) return null;
  const parsed = new URL(address);
  const host = Str.replace(/^www\./, "")(Str.toLowerCase(parsed.hostname));
  const segments = A.filter(Str.split(parsed.pathname, "/"), Str.isNonEmpty);
  const [first, second, third, fourth] = segments;
  if (first === undefined) return null;
  if (host === "onlyfans.com") {
    if (first === "my" && second === "chats" && third === "chat" && fourth !== undefined)
      return `creator:onlyfans:chat:${fourth}`;
    const [, bought] = /^\/my\/collections\/user-lists\/purchased\/posts\/(\d+)\/?$/.exec(parsed.pathname) ?? [];
    if (bought !== undefined) return `creator:onlyfans:purchased:${bought}`;
    return segments.length === 2 && second !== undefined && /^\d+$/.test(first)
      ? `creator:onlyfans:${Str.toLowerCase(second)}`
      : null;
  }
  return host === "fansly.com" && first !== "post" ? `creator:fansly:${Str.toLowerCase(first)}` : null;
};

/**
 * The group whose downloads wait together: a profile batch, a playlist, or one creator of a site that queues every
 * file on its own. Null for a single download.
 *
 * **Example** (Keep a single download alone)
 *
 * ```ts
 * import { failureGroup } from "./DownloadFailure.model.js"
 * failureGroup({ url: "https://example.com/video" }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const failureGroup = (member: GroupMember): string | null => {
  if (member.batchId !== undefined && member.batchId !== "") return `batch:${member.batchId}`;
  if (member.playlistId !== undefined && member.playlistId !== "") return `playlist:${member.playlistId}`;
  return creatorGroup(member.url);
};

/**
 * The streak after one more failure. A failure of one post changes nothing, a failure with another cause starts again
 * at one, and the group is tripped at {@link FAILURE_STREAK_LIMIT}. A tripped group keeps its cause until a download
 * finishes or the user resumes it.
 *
 * **Example** (Trip a group with the fifth failure)
 *
 * ```ts
 * import { emptyStreak, streakAfterFailure } from "./DownloadFailure.model.js"
 * const four = { ...emptyStreak, key: "cookies", count: 4 }
 * streakAfterFailure(four, { kind: "cookies", key: "cookies" }).tripped // => "cookies"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const streakAfterFailure: {
  (streak: FailureStreak, cause: FailureCause): FailureStreak;
  (cause: FailureCause): (streak: FailureStreak) => FailureStreak;
} = dual(2, (streak: FailureStreak, cause: FailureCause): FailureStreak => {
  const count = streak.key === cause.key ? streak.count + 1 : 1;
  return {
    key: cause.key,
    count,
    tripped: count >= FAILURE_STREAK_LIMIT ? cause.key : streak.tripped,
  };
});
