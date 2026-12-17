import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as Str from "effect/String";
import type { LinkedInMapCategory, LinkedInUrlKind } from "./DownloadLiterals.model.js";

/** Public profile slugs: letters, digits and inner hyphens. */
const LINKEDIN_SLUG = /^[A-Za-z0-9][A-Za-z0-9-]{1,98}[A-Za-z0-9]$/;
/** Activity ids are snowflakes; the top bits carry the epoch milliseconds. */
const ACTIVITY_ID = /^\d{15,22}$/;
/** `/posts/<slug>_<words>-activity-<id>-<code>` permalinks. */
const POST_SLUG = /-activity-(\d{15,22})-[\w-]+$/;
const ROOT = "https://www.linkedin.com";

export type LinkedInCategory = typeof LinkedInMapCategory.Type;

export interface NormalizedLinkedInUrl {
  /** Folder below the download directory. A post's owner is only known once it is fetched. */
  directorySegments: readonly string[];
  /** Activity id of a `post`. */
  id?: string | undefined;
  /**
   * `profile` is a member page (photo and banner); `photo` and `background`
   * narrow it to one of them; `posts` is the member's recent activity; `post`
   * is one post.
   */
  kind: typeof LinkedInUrlKind.Type;
  url: string;
  /** Lower-cased profile slug; empty for a `post`, which names no owner. */
  username: string;
}

/** LinkedIn serves the same pages on `www`, the bare domain and country subdomains. */
const isLinkedInHost = (hostname: string): boolean => {
  const host = Str.toLowerCase(hostname);
  return host === "linkedin.com" || /^(?:www|[a-z]{2})\.linkedin\.com$/.test(host);
};

export const linkedInProfileUrl = (username: string): string => `${ROOT}/in/${Str.toLowerCase(username)}/`;

export const linkedInPostUrl = (activityId: string): string => `${ROOT}/feed/update/urn:li:activity:${activityId}/`;

/** The URL the VidBee gallery-dl module maps for one category. */
const linkedInCategoryUrlDataFirst = (username: string, category: LinkedInCategory): string =>
  category === "posts" ? `${linkedInProfileUrl(username)}recent-activity/all/` : linkedInProfileUrl(username);

export const linkedInCategoryUrl: {
  (category: LinkedInCategory): (username: string) => string;
  (username: string, category: LinkedInCategory): string;
} = dual(2, linkedInCategoryUrlDataFirst);

/** Date a post was published, decoded from its activity id. */
export const linkedInActivityTime = (activityId: string): number | undefined => {
  if (!ACTIVITY_ID.test(activityId)) {
    return undefined;
  }
  const time = Number(BigInt(activityId) >> 22n);
  return time > 0 ? time : undefined;
};

const profileResult = (kind: NormalizedLinkedInUrl["kind"], username: string): NormalizedLinkedInUrl => {
  const user = Str.toLowerCase(username);
  const base = linkedInProfileUrl(user);
  switch (kind) {
    case "photo":
      return { kind, username: user, url: `${base}overlay/photo/`, directorySegments: ["LinkedIn", user] };
    case "background":
      return {
        kind,
        username: user,
        url: `${base}overlay/background-image/`,
        directorySegments: ["LinkedIn", user],
      };
    case "posts":
      return {
        kind,
        username: user,
        url: linkedInCategoryUrlDataFirst(user, "posts"),
        directorySegments: ["LinkedIn", user],
      };
    default:
      return { kind, username: user, url: base, directorySegments: ["LinkedIn", user] };
  }
};

const postResult = (id: string): NormalizedLinkedInUrl => ({
  kind: "post",
  username: "",
  id,
  url: linkedInPostUrl(id),
  directorySegments: ["LinkedIn"],
});

/**
 * Normalize public LinkedIn member URLs: `/in/<slug>`, its photo and banner
 * overlays, its `/recent-activity` listings, and one post as
 * `/feed/update/urn:li:activity:<id>` or a `/posts/...-activity-<id>-...`
 * permalink. Company pages, articles and signed-in routes yield null.
 */
export const normalizeLinkedInUrl = (value: string): NormalizedLinkedInUrl | null => {
  try {
    const parsed = new URL(Str.trim(value));
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      !isLinkedInHost(parsed.hostname) ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.port !== ""
    ) {
      return null;
    }
    const parts = A.filter(Str.split(parsed.pathname, "/"), Boolean);
    if (parts[0] === "in") {
      const username = parts[1] ?? "";
      if (!LINKEDIN_SLUG.test(username)) {
        return null;
      }
      const rest = parts.slice(2);
      if (rest.length === 0) {
        return profileResult("profile", username);
      }
      if (rest[0] === "recent-activity" && rest.length <= 2) {
        return profileResult("posts", username);
      }
      if (rest.length === 2 && rest[0] === "overlay" && rest[1] === "photo") {
        return profileResult("photo", username);
      }
      if (rest.length === 2 && rest[0] === "overlay" && rest[1] === "background-image") {
        return profileResult("background", username);
      }
      return null;
    }
    if (parts.length === 3 && parts[0] === "feed" && parts[1] === "update") {
      const id = /^urn:li:activity:(\d{15,22})$/.exec(parts[2] ?? "")?.[1];
      return id === undefined ? null : postResult(id);
    }
    if (parts.length === 2 && parts[0] === "posts") {
      const id = POST_SLUG.exec(parts[1] ?? "")?.[1];
      return id === undefined ? null : postResult(id);
    }
    return null;
  } catch {
    return null;
  }
};

/** Plain implementations for internal data-first calls. */
export const DataFirst = {
  linkedInCategoryUrl: linkedInCategoryUrlDataFirst,
};
