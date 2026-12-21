import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as MutableHashSet from "effect/MutableHashSet";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { YouTubeChannelTab } from "./DownloadLiterals.model.js";
import type { YouTubeUrlKind } from "./DownloadLiterals.model.js";

const CHANNEL_HOSTS = MutableHashSet.fromIterable(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const SHORT_HOST = "youtu.be";
/** Handles are up to 30 letters, digits, `_`, `-`, `.` or `·`, in any script. */
const HANDLE = /^[\p{L}\p{M}\p{N}_.\-·]{1,30}$/u;
const HAN_OR_HANGUL = /[\p{Script=Han}\p{Script=Hangul}]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** YouTube's shortest handle: 1 character with Han or Hangul, 2 with kana, otherwise 3. */
const shortestHandle = (handle: string): number => (HAN_OR_HANGUL.test(handle) ? 1 : KANA.test(handle) ? 2 : 3);
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** The channel's home page; a map of it lists the Videos tab. */
const HOME_TABS = MutableHashSet.fromIterable(["featured"]);
const isChannelTab = S.is(YouTubeChannelTab);

export type YouTubeChannelTab = typeof YouTubeChannelTab.Type;

export interface NormalizedYouTubeUrl {
  /** Video id; empty for a channel. */
  readonly id: string;
  /** `channel` is a whole channel or one of its tabs; `video` is one upload. */
  readonly kind: typeof YouTubeUrlKind.Type;
  /** Handle without `@`, or the `UC…` channel id; empty for a video. */
  readonly owner: string;
  /** Canonical channel URL; empty for a video. */
  readonly profileUrl: string;
  /** Tab the URL names; null for the channel home page or a video. */
  readonly tab: YouTubeChannelTab | null;
  /** Canonical URL: the channel (or its tab), or `watch?v=<id>` for a video. */
  readonly url: string;
}

const decodeSegment = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

/** Canonical watch page for a video id, or null when the id is malformed. */
export const youTubeWatchUrl = (id: string): string | null =>
  VIDEO_ID.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;

const youTubeChannelTabUrlDataFirst = (profileUrl: string, tab: YouTubeChannelTab): string => `${profileUrl}/${tab}`;

/** The channel tab a map lists. */
export const youTubeChannelTabUrl: {
  (tab: YouTubeChannelTab): (profileUrl: string) => string;
  (profileUrl: string, tab: YouTubeChannelTab): string;
} = dual(2, youTubeChannelTabUrlDataFirst);

const video = (id: string | undefined | null): NormalizedYouTubeUrl | null => {
  const url = youTubeWatchUrl(id ?? "");
  return url === null || id === undefined || id === null
    ? null
    : { kind: "video", id, owner: "", profileUrl: "", tab: null, url };
};

/**
 * Normalize YouTube channel and video URLs offline.
 *
 * A channel is `/@handle` or `/channel/UC…`, optionally followed by its home,
 * Videos, Shorts or Live tab. Legacy `/c/` and `/user/` names and the other tabs
 * (playlists, posts, about) are not channels here. A video is `watch?v=`,
 * `/shorts/`, `/live/` or a `youtu.be` link, all normalized to `watch?v=`.
 */
export const normalizeYouTubeUrl = (value: string): NormalizedYouTubeUrl | null => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  const host = Str.toLowerCase(parsed.hostname);
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== ""
  ) {
    return null;
  }
  const segments = A.filter(Str.split(parsed.pathname, "/"), Str.isNonEmpty);
  if (host === SHORT_HOST) {
    return segments.length === 1 ? video(segments[0]) : null;
  }
  if (!MutableHashSet.has(CHANNEL_HOSTS, host)) {
    return null;
  }
  const [first = "", second = "", ...rest] = segments;
  if (first === "watch" && segments.length === 1) {
    return video(parsed.searchParams.get("v"));
  }
  if ((first === "shorts" || first === "live") && segments.length === 2) {
    return video(second);
  }
  let owner: string;
  let profileUrl: string;
  let tabs: readonly string[];
  if (Str.startsWith("@")(first)) {
    const handle = decodeSegment(Str.slice(1)(first));
    // A channel id written as a handle is never a real handle; refusing it keeps
    // an id from becoming a `/@UC…` URL that names no channel.
    if (
      handle === null ||
      !HANDLE.test(handle) ||
      A.fromIterable(handle).length < shortestHandle(handle) ||
      CHANNEL_ID.test(handle)
    ) {
      return null;
    }
    owner = handle;
    profileUrl = new URL(`https://www.youtube.com/@${handle}`).href;
    tabs = segments.slice(1);
  } else if (first === "channel" && CHANNEL_ID.test(second)) {
    owner = second;
    profileUrl = `https://www.youtube.com/channel/${second}`;
    tabs = rest;
  } else {
    return null;
  }
  if (tabs.length > 1) {
    return null;
  }
  const named = tabs[0] === undefined ? undefined : Str.toLowerCase(tabs[0]);
  if (named !== undefined && !MutableHashSet.has(HOME_TABS, named) && !isChannelTab(named)) {
    return null;
  }
  const tab = named !== undefined && isChannelTab(named) ? named : null;
  return {
    kind: "channel",
    id: "",
    owner,
    profileUrl,
    tab,
    url: tab === null ? profileUrl : youTubeChannelTabUrlDataFirst(profileUrl, tab),
  };
};
