import * as S from "effect/Schema";
import * as Str from "effect/String";

/** JavaScript truthiness as a boolean, so empty strings stay absent. */
const present = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) return false;
  if (typeof value === "number" && (Number.isNaN(value) || Object.is(value, -0))) return false;
  return true;
};

/**
 * User-facing recovery text for one known download failure class.
 *
 * **Example** (Reject a missing message)
 *
 * ```ts
 * import { DownloadErrorGuidance } from "./DownloadGuidance.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeUnknownResult(DownloadErrorGuidance)(1);
 * Result.isFailure(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const DownloadErrorGuidance = S.NullOr(S.String);

/**
 * One guidance rule. The first included pattern wins.
 *
 * **Example** (Name the cookie rule)
 *
 * ```ts
 * import { guidanceMessageFor } from "./DownloadGuidance.model.js"
 * import * as Str from "effect/String"
 * const message = guidanceMessageFor("secretstorage not available")
 * message !== null && message !== undefined && Str.includes("secretstorage")(message) // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
interface DownloadErrorGuidanceRule {
  readonly message: string;
  readonly patterns: ReadonlyArray<string>;
}

const DOWNLOAD_ERROR_GUIDANCE_RULES: ReadonlyArray<DownloadErrorGuidanceRule> = [
  {
    message:
      "This download needs signed-in cookies. Add browser cookies in Settings, or export a Netscape cookies file and select it there.",
    patterns: [
      "sign in to confirm your age",
      "sign in to confirm you're not a bot",
      "sign in to confirm you’re not a bot",
    ],
  },
  {
    message:
      "VidBeep cannot read Chrome/Chromium cookies on this Linux build because the system keyring (secretstorage) is unavailable. Switch to Firefox cookies in Settings, or export a Netscape cookies file and select it there.",
    patterns: ["secretstorage not available"],
  },
  {
    message:
      "macOS is blocking VidBeep from reading this browser's cookies. Open System Settings → Privacy & Security → Files & Folders, enable VidBeep for this browser, then retry. If you already allowed it, quit VidBeep fully and open it again.",
    patterns: ["macos files & folders permission is required"],
  },
  {
    message:
      "VidBeep could not copy the Chrome cookies database while Chrome is running. Quit Chrome completely (including background/tray processes) and retry, or switch to Firefox cookies or an exported Netscape cookies file in Settings.",
    patterns: [
      "could not copy chrome cookie database",
      "could not find chrome cookies database",
      "could not find chromium cookies database",
      "failed to decrypt with dpapi",
    ],
  },
  {
    message:
      'The selected cookies file is not a valid Netscape cookies.txt export — it looks like a binary browser cookies database. Export cookies as a Netscape text file (e.g. with the "Get cookies.txt" extension) and select that file in Settings.',
    patterns: [
      "utf-8' codec can't decode byte",
      "cookies file must be netscape formatted",
      "does not look like a netscape format cookies file",
    ],
  },
  {
    message:
      "This site checks that a person is using the browser. Open it in your browser, wait until the posts load, then retry.",
    patterns: ["cloudflare challenge", "cloudflare captcha", "challengeerror"],
  },
  {
    message:
      "YouTube blocked this request (HTTP 403). Refresh your browser cookies or sign in again, then retry. If the issue persists, try a different network or proxy in Settings.",
    patterns: ["http error 403: forbidden"],
  },
  {
    message:
      "VidBeep could not resolve the host name for this download. Check your network connection, DNS, or proxy settings — if you have a proxy configured, verify it is reachable.",
    patterns: [
      "name or service not known",
      "name (or service) not known",
      "could not resolve host",
      "failed to resolve",
      "temporary failure in name resolution",
      "getaddrinfo failed",
      "errno -2",
    ],
  },
  {
    message:
      "This source no longer exposes the requested format. Refresh the video info and choose another available format.",
    patterns: ["requested format is not available"],
  },
  {
    message:
      "Post-processing or stream merge failed for this download. Retry with a different format or container (e.g. switch to MP4 or pick another quality preset). The raw video and audio files are kept in your download folder so you can merge them manually if needed.",
    patterns: ["invalid data found when processing input", "postprocessing: conversion failed!"],
  },
  {
    message:
      "The download failed after multiple retries. Check your network stability or proxy, then retry. For very large videos, choose a lower quality preset to avoid long-running fragment downloads.",
    patterns: ["more expected. giving up after", "giving up after"],
  },
  {
    message: "The site closed the connection before video info finished loading. Wait a moment and try again.",
    patterns: ["incompleteread", "error reading response", "read timed out", "connection reset", "connection aborted"],
  },
  {
    message:
      "This source is DRM protected. VidBeep will try to record in-browser playback when Xvfb and Chrome/Brave are available; otherwise it cannot decode the file.",
    patterns: ["this video is drm protected", "requested site is known to use drm protection"],
  },
  {
    message:
      "VidBeep could not find downloadable media at this link. Check that it points to a public audio or video page, then try again.",
    patterns: ["unable to extract video info", "unsupported url"],
  },
];

const MACOS_COOKIE_DATABASE = "macos files & folders permission is required";

/**
 * Normalize a raw download error string for stable pattern matching.
 *
 * **Example** (Trim and lowercase)
 *
 * ```ts
 * import { normalizeDownloadError } from "./DownloadGuidance.model.js"
 * normalizeDownloadError("  HTTP  ") // => "http"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const normalizeDownloadError = (rawError: string | undefined | null): string =>
  rawError === null || rawError === undefined ? "" : Str.toLowerCase(Str.trim(rawError));

const messageForPattern = (pattern: string): string | null => {
  for (const rule of DOWNLOAD_ERROR_GUIDANCE_RULES) {
    for (const candidate of rule.patterns) {
      if (candidate === pattern) return rule.message;
    }
  }
  return null;
};

/**
 * Convert repeated raw download failures into short user guidance.
 *
 * **Example** (Empty text has no guidance)
 *
 * ```ts
 * import { guidanceMessageFor } from "./DownloadGuidance.model.js"
 * guidanceMessageFor("   ") // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const guidanceMessageFor = (rawError: string | undefined | null): string | null => {
  const normalizedError = normalizeDownloadError(rawError);
  if (!present(normalizedError)) return null;
  const macosCookieDbMissing =
    Str.includes("could not find")(normalizedError) &&
    Str.includes("cookies database")(normalizedError) &&
    (Str.includes("/library/application support/")(normalizedError) ||
      Str.includes("/library/safari")(normalizedError) ||
      Str.includes("/library/cookies")(normalizedError));
  if (macosCookieDbMissing) return messageForPattern(MACOS_COOKIE_DATABASE);
  for (const rule of DOWNLOAD_ERROR_GUIDANCE_RULES) {
    for (const pattern of rule.patterns) {
      if (Str.includes(pattern)(normalizedError)) return rule.message;
    }
  }
  return null;
};

/**
 * Public name kept by the download error banner and the event hook.
 *
 * **Example** (Match the secretstorage class)
 *
 * ```ts
 * import { getDownloadErrorGuidance } from "./DownloadGuidance.model.js"
 * getDownloadErrorGuidance("SecretStorage not available") !== null // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const getDownloadErrorGuidance = guidanceMessageFor;
