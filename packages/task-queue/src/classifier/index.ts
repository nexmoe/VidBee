import * as A from "effect/Array";
import * as DateTime from "effect/DateTime";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { ClassifierRuleMissing } from "../Classifier.model.js";
import type { ClassifyInput, ClassifierRule as Rule } from "../Classifier.model.js";
/**
 * ErrorClassifier — single normative table mapping yt-dlp/ffmpeg stderr to a
 * ClassifiedError. Every host adapter MUST use this; no host-local matching.
 *
 * Rules are evaluated **in order**; the first regex that matches wins. If
 * nothing matches, the result is `unknown` with conservative retryability.
 *
 * Reference: docs/vidbee-task-queue-state-machine-design.md §7.1.
 */
import type { ClassifiedError, ErrorCategory } from "../types.js";

export type { ClassifyInput } from "../Classifier.model.js";

/**
 * Order matters — DO NOT REORDER without updating the design doc.
 *
 * Rule 10 (`stalled`) and rule 11 (`cancelled-by-user`) are virtual: they have
 * no stderr regex and are produced by the Watchdog and the cancel path
 * respectively. They live here so callers can reach the same metadata
 * (maxAttempts, hints, message key) by category.
 */
export const CLASSIFIER_RULES: readonly Rule[] = [
  {
    category: "http-429",
    regex: /HTTP Error 429|Too Many Requests/i,
    exitCodeHint: null,
    defaultMaxAttempts: 3,
    defaultBackoffMs: 30_000,
    uiActionHints: ["retry-later"],
    uiMessageKey: "task.error.http429",
  },
  {
    category: "auth-required",
    regex:
      /Sign in to confirm|Login required|Private (?:video|profile)|members-only|cookies are no longer valid|redirect to (?:login|challenge) page|authentication required/i,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["import-cookies"],
    uiMessageKey: "task.error.authRequired",
  },
  {
    category: "geo-blocked",
    regex: /not available in your country|geo-restricted|geo restricted|content isn't available in your country/i,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["set-proxy"],
    uiMessageKey: "task.error.geoBlocked",
  },
  {
    category: "not-found",
    regex:
      /HTTP Error 404|Video unavailable|This video has been removed|Requested format is not available|NotFoundError|profile not found/i,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["remove-task"],
    uiMessageKey: "task.error.notFound",
  },
  {
    category: "disk-full",
    regex: /ENOSPC|No space left on device/i,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["open-folder", "free-disk"],
    uiMessageKey: "task.error.diskFull",
  },
  {
    category: "permission-denied",
    regex: /EACCES|EPERM|Permission denied/i,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["choose-folder"],
    uiMessageKey: "task.error.permissionDenied",
  },
  {
    category: "binary-missing",
    regex: /yt-dlp.*not found|gallery-dl.*not found|ffmpeg.*not found|ffprobe.*not found/i,
    exitCodeHint: 127,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["report-bug"],
    uiMessageKey: "task.error.binaryMissing",
  },
  {
    category: "ffmpeg",
    regex: /ffmpeg|Postprocessing|Conversion failed/i,
    exitCodeHint: null,
    defaultMaxAttempts: 1,
    defaultBackoffMs: 5000,
    uiActionHints: ["report-bug"],
    uiMessageKey: "task.error.ffmpeg",
  },
  {
    category: "network-transient",
    regex:
      /socket hang up|ECONNRESET|ECONNREFUSED|getaddrinfo ENOTFOUND|Connection timed out|HTTP Error 5\d\d|Read timed out/i,
    exitCodeHint: null,
    defaultMaxAttempts: 5,
    defaultBackoffMs: null,
    uiActionHints: ["retry"],
    uiMessageKey: "task.error.networkTransient",
  },
  // Virtual rules — produced by Watchdog/cancel; never matched against stderr.
  {
    category: "stalled",
    regex: null,
    exitCodeHint: null,
    defaultMaxAttempts: 3,
    defaultBackoffMs: 5000,
    uiActionHints: ["retry"],
    uiMessageKey: "task.error.stalled",
  },
  {
    category: "cancelled-by-user",
    regex: null,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: [],
    uiMessageKey: "task.error.cancelledByUser",
  },
  {
    // Virtual: produced by `processing → completed` guard when the output
    // file is missing or zero-byte. Non-retryable by default.
    category: "output-missing",
    regex: null,
    exitCodeHint: null,
    defaultMaxAttempts: 0,
    defaultBackoffMs: null,
    uiActionHints: ["report-bug"],
    uiMessageKey: "task.error.outputMissing",
  },
  {
    category: "unknown",
    regex: null,
    exitCodeHint: null,
    defaultMaxAttempts: 1,
    defaultBackoffMs: null,
    uiActionHints: ["retry", "report-bug"],
    uiMessageKey: "task.error.unknown",
  },
];

export function getRuleForCategory(c: ErrorCategory): Rule {
  // The category model and exhaustive normative table have the same members.
  const found = A.findFirst(CLASSIFIER_RULES, (rule) => rule.category === c);
  if (Option.isNone(found)) throw ClassifierRuleMissing.make({ category: c });
  return found.value;
}

const STDERR_TAIL_BYTES = 8 * 1024;
const REDACTED = "<redacted>";

/** A host that nobody takes for a user name, with or without a port, or the drive of a file address. */
const CERTAIN_HOST = /^(?:[a-z]:|(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\])(?::\d*)?[^\w@]*)$/i;

/** Text that carries a secret, and what to print in its place. Each pattern reads a character a fixed number of times. */
const SECRETS: readonly (readonly [pattern: RegExp, print: (match: RegExpExecArray) => string])[] = [
  // Addresses, also those inside another address. A program can print a mistyped one with one slash or three.
  [
    /((?<=\b(?:https?|ftp|socks(?:4a?|5h?)?)):\/+|:\/\/+)((?:(?!:\/\/|\bhttps?:\/)[^\s"])+)/gi,
    ([, separator, address = ""]) => `${separator}${hideUserInfo(address)}`,
  ],
  // The same in an address that is a query value: %3A%2F%2F is "://" and %40 is "@". In an address that is encoded
  // twice these are %253A%252F%252F and %2540. A sign that is encoded more often than its address is part of the password.
  // Some programs leave ":", "/" or "@" as they are. The number of slashes can be wrong here too.
  [
    /((?::|%((?:25){0,4})3A)(?:(?:\/|%\2(?:2F)){2,}|(?<=(?:https?|ftp|socks(?:4a?|5h?)?)(?::|%\2(?:3A)))(?:\/|%\2(?:2F))))(?:(?!%\2(?:2F|3F|23))[^\s"&/?#@])+(@|%\2(?:40))/gi,
    ([, separator, , at]) => `${separator}${REDACTED}${at}`,
  ],
  // The part of "user:password" that a library reads as the host or the port
  [
    /(?:'([^'\r\n]*)'|"([^"\r\n]*)")(?= (?:is not a valid host or port|contains invalid character))/g,
    ([quoted, single, double = ""]) => {
      const host = single ?? double;
      return Str.includes(":")(host) && !CERTAIN_HOST.test(host) ? `'${REDACTED}'` : quoted;
    },
  ],
  [/(cast to integer value as |nonnumeric port: )(?:'[^'\r\n]*'|"[^"\r\n]*")/g, ([, text]) => `${text}'${REDACTED}'`],
  // yt-dlp makes the ID of a plain address from its last part, which can be the user name and password
  [/(\[generic\] |\[info\] (?=\S+: Downloading ))[^\s@]\S*@/g, ([, tag]) => `${tag}${REDACTED}@`],
  // Authorization / cookie / api key headers
  [/(authorization|cookie|x-api-key|x-auth-token):\s*[^\r\n]+/gi, hideValue],
  // Inline cookies/tokens that yt-dlp may print as flags
  [/(--cookies(?:-from-browser)?)\s+(?:"[^"]*"|'[^']*'|\S+)/gi, hideValue],
  [/(token|secret|password)=[^\s&]+/gi, hideValue],
  // Signed addresses and sessions. A longer word such as "design" is not meant.
  [/((?<![a-z\d])(?:sig|signature|session[-_]?id|api[-_]?key|key-pair-id))=[^\s&]+/gi, hideValue],
  // Ordinary text has "auth=" and "policy=" too, so these count only in a query.
  [/([?&;](?:auth|policy))=[^\s&]+/gi, hideValue],
  // The same names in an encoded query, where %3D is "=" and %26 is "&"
  [
    /(token|secret|password|(?:(?<![a-z\d])|%(?:25)*(?:3F|26))(?:sig|signature|session[-_]?id|api[-_]?key|key-pair-id)|%(?:25)*(?:3F|26)(?:auth|policy))%((?:25)*)3D(?:(?!%(?:\2)?26)[^\s&])+/gi,
    hideValue,
  ],
];

function hideValue([, name]: RegExpExecArray): string {
  return `${name}: ${REDACTED}`;
}

/** Replaces the user name and password in front of a host. Takes the address without its scheme. */
function hideUserInfo(address: string): string {
  const [authority = "", user = "", host = ""] = /^(?:([^/\\?#]*)@)?([^/\\?#@]*)/.exec(address) ?? [];
  let end = user.length;
  // A full name is the host after a user name, and also in front of a port number. A later "@" belongs to the path.
  // So "first.last:12/password@host" stays as it is: nothing tells it from a host with a port and a path.
  const full = /^[\w-]+(?:\.[\w-]+)*\.[a-z][\w-]*(?::(\d*))?$/i.exec(host);
  const named = full !== null && (user !== "" || (full[1] ?? "") !== "");
  if (Str.includes(":")(authority) && !named && !CERTAIN_HOST.test(host)) {
    // An unescaped "/", "?" or "#" in a password ends the authority too early, so the last "@" counts.
    // A handle ("/@name") and an e-mail address in a query ("?u=a@b.example") are no user names.
    const signs = /[?&;][^=&;?/@]+=[^=&;?/@]*@|\/@|(@)/g;
    signs.lastIndex = authority.length;
    let first = 0;
    let last = 0;
    for (let sign = signs.exec(address); sign !== null; sign = signs.exec(address)) {
      const at = signs.lastIndex - 1;
      first = first || at;
      last = sign[1] === undefined ? last : at;
    }
    // Without a host or with a port that is no number, the password must go on up to some "@".
    const cut = /^[^:]+(?::\d+)?$/.test(host) ? 0 : first;
    end = last || cut || end;
  }
  return end > 0 ? `${REDACTED}${Str.slice(end)(address)}` : address;
}

/**
 * Sanitize stderr/stdout tails before persisting. Header values, tokens,
 * inline cookie params and the user info of addresses are redacted. The
 * redaction is intentionally aggressive because attempts.stderr_tail is read
 * by support engineers and agents.
 *
 * **Example** (Hide a sign-in)
 *
 * ```ts
 * import { sanitizeOutput } from "@vidbee/task-queue/classifier"
 *
 * console.log(sanitizeOutput("Failed to parse: http://user:password@media.example/clip.mp4"))
 * // "Failed to parse: http://<redacted>@media.example/clip.mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function sanitizeOutput(s: string): string {
  let out = s;
  for (const [pattern, print] of SECRETS) {
    let redacted = "";
    let end = 0;
    pattern.lastIndex = 0;
    for (let match = pattern.exec(out); match !== null; match = pattern.exec(out)) {
      redacted += Str.slice(end, match.index)(out) + print(match);
      end = match.index + match[0].length;
    }
    out = redacted + Str.slice(end)(out);
  }
  return out;
}

export const takeStderrTail: { (s: string, bytes?: number): string; (bytes?: number): (s: string) => string } = dual(
  (args) => args.length >= 2 || (args.length === 1 && args[0] !== undefined && typeof args[0] !== "number"),
  (s: string, bytes = STDERR_TAIL_BYTES): string => {
    if (new TextEncoder().encode(s).length <= bytes) {
      return s;
    }
    // We work in characters here; close enough for tail-of-log purposes and
    // never longer than `bytes` bytes after the slice.
    while (new TextEncoder().encode(s).length > bytes) {
      s = Str.slice(Math.floor(s.length * 0.1))(s);
    }
    return s;
  }
);

/**
 * Parse the value of an HTTP `Retry-After` header, in milliseconds.
 * Accepts both delta-seconds and HTTP-date forms. Returns null on parse
 * failure or if the header is absent.
 */
/** The native parser treats zone-less timestamps as UTC. Compatibility callers supply Date.parse. */
const nativeParseDate = (value: string): number => {
  const parsed = DateTime.make(value);
  return Option.isSome(parsed) ? DateTime.toEpochMillis(parsed.value) : Number.NaN;
};
export const parseRetryAfterWithDateParser: {
  (header: string | null | undefined, now: number, parseDate: (value: string) => number): number | null;
  (now: number, parseDate: (value: string) => number): (header: string | null | undefined) => number | null;
} = dual(3, (header: string | null | undefined, now: number, parseDate: (value: string) => number): number | null => {
  if (!P.isTruthy(header) || header == null) {
    return null;
  }
  const trimmed = Str.trim(header);
  if (trimmed === "") {
    return null;
  }
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    if (Number.isFinite(secs) && secs >= 0) {
      return secs * 1000;
    }
    return null;
  }
  const parsed = parseDate(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const delta = parsed - now;
  return delta > 0 ? delta : 0;
});
export const parseRetryAfter: {
  (header: string | null | undefined, now: number): number | null;
  (now: number): (header: string | null | undefined) => number | null;
} = dual(2, (header: string | null | undefined, now: number) =>
  parseRetryAfterWithDateParser(header, now, nativeParseDate)
);

const RETRY_AFTER_REGEX = /Retry-After:\s*([^\r\n]+)/i;

export const classifyWithDateParser: {
  (input: ClassifyInput, now: number, parseDate: (value: string) => number): ClassifiedError;
  (now: number, parseDate: (value: string) => number): (input: ClassifyInput) => ClassifiedError;
} = dual(3, (input: ClassifyInput, now: number, parseDate: (value: string) => number): ClassifiedError => {
  const tail = takeStderrTail(input.stderr ?? "");
  // A cut inside an address would hide where its password begins, so it comes last.
  const sanitizedTail = takeStderrTail(sanitizeOutput(input.stderr ?? ""));

  for (const rule of CLASSIFIER_RULES) {
    if (rule.regex === null) {
      continue;
    }
    if (rule.regex.test(tail) || (rule.exitCodeHint != null && input.exitCode === rule.exitCodeHint)) {
      return buildError(rule, sanitizedTail, input, now, parseDate);
    }
  }
  // Fallback: unknown.
  const unknown = getRuleForCategory("unknown");
  return buildError(unknown, sanitizedTail, input, now, parseDate);
});
export const classify: {
  (input: ClassifyInput, now: number): ClassifiedError;
  (now: number): (input: ClassifyInput) => ClassifiedError;
} = dual(2, (input: ClassifyInput, now: number) => classifyWithDateParser(input, now, nativeParseDate));

/**
 * Construct a virtual ClassifiedError (used by Watchdog `stalled` and cancel
 * `cancelled-by-user`). No stderr regex is consulted; the rule's defaults are
 * used directly.
 */
export const virtualError: {
  (category: ErrorCategory, rawMessage: string): ClassifiedError;
  (rawMessage: string): (category: ErrorCategory) => ClassifiedError;
} = dual(2, (category: ErrorCategory, rawMessage: string): ClassifiedError => {
  const rule = getRuleForCategory(category);
  return {
    category,
    exitCode: null,
    rawMessage,
    uiMessageKey: rule.uiMessageKey,
    uiActionHints: rule.uiActionHints,
    retryable: rule.defaultMaxAttempts > 0,
    suggestedRetryAfterMs: rule.defaultBackoffMs,
  };
});

function buildError(
  rule: Rule,
  sanitizedTail: string,
  input: ClassifyInput,
  now: number,
  parseDate: (value: string) => number
): ClassifiedError {
  let suggestedRetryAfterMs = rule.defaultBackoffMs;
  if (rule.category === "http-429") {
    const fromInput = parseRetryAfterWithDateParser(input.retryAfterHeader ?? null, now, parseDate);
    if (fromInput == null) {
      const m = RETRY_AFTER_REGEX.exec(sanitizedTail);
      if (m !== null && m[1] !== undefined && m[1] !== "") {
        const fromTail = parseRetryAfterWithDateParser(m[1], now, parseDate);
        if (fromTail != null) {
          suggestedRetryAfterMs = fromTail;
        }
      }
    } else {
      suggestedRetryAfterMs = fromInput;
    }
  }
  return {
    category: rule.category,
    exitCode: input.exitCode ?? null,
    rawMessage: sanitizedTail,
    uiMessageKey: rule.uiMessageKey,
    uiActionHints: rule.uiActionHints,
    retryable: rule.defaultMaxAttempts > 0,
    suggestedRetryAfterMs,
  };
}

/**
 * Resolve the maxAttempts to use for a category. Adapters can override per
 * task by supplying an explicit value; otherwise the table default is used.
 */
export function defaultMaxAttempts(c: ErrorCategory): number {
  return getRuleForCategory(c).defaultMaxAttempts;
}
