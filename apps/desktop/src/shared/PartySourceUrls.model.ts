import { fanslyProfile } from "@vidbee/downloader-core/fansly-profile";
import { normalizeInstagramProfileUrl } from "@vidbee/downloader-core/instagram-url";
import { normalizeLinkedInUrl } from "@vidbee/downloader-core/linkedin";
import { resolveMappedProfileSource } from "@vidbee/downloader-core/mapped-profile-source";
import { onlyFansProfile } from "@vidbee/downloader-core/onlyfans-profile";
import { normalizePinterestUrl } from "@vidbee/downloader-core/pinterest";
import { normalizeSnapchatUrl } from "@vidbee/downloader-core/snapchat";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import { normalizeThreadsUrl } from "@vidbee/downloader-core/threads";
import { normalizeVkUrl } from "@vidbee/downloader-core/vk";
import { normalizeVscoUrl } from "@vidbee/downloader-core/vsco";
import { normalizeYouTubeUrl } from "@vidbee/downloader-core/youtube";
import * as R from "effect/Record";
import * as Str from "effect/String";
import type { SourceProfile } from "./PartySources.model.js";

const instagramHosts = ["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am"];
const facebookHosts = ["facebook.com", "www.facebook.com", "m.facebook.com", "mbasic.facebook.com", "web.facebook.com"];
const onlyFansHosts = ["onlyfans.com", "www.onlyfans.com"];
const fanslyHosts = ["fansly.com", "www.fansly.com"];

const safeUrl = (value: string): URL | null => {
  try {
    const url = new URL(value);
    return !["http:", "https:"].includes(url.protocol) ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== "" ||
      Str.includes("//")(url.pathname)
      ? null
      : url;
  } catch {
    return null;
  }
};

/**
 * Resolves supported account URLs offline. Invalid URLs, credentials and post-only routes yield null.
 *
 * **Example** (Normalize a profile pasted into account lookup)
 *
 * ```ts
 * import { parsePartyProfile } from "./PartySourceUrls.model.js"
 *
 * const profile = parsePartyProfile("https://x.com/Quartz_Demo")
 * export const lookup = profile === null ? null : { urls: [profile.url] }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parsePartyProfile = (value: string): SourceProfile | null => {
  const url = safeUrl(value);
  if (url === null) return null;
  const href = url.href;
  const instagram = normalizeInstagramProfileUrl(href);
  if (instagram !== null) return { site: "instagram", account: instagram.username, url: instagram.profileUrl };
  const onlyFans = onlyFansProfile(href);
  if (onlyFans !== null && onlyFans.chatId === undefined && onlyFans.purchasedUserId === undefined) {
    return { site: "onlyfans", account: onlyFans.username, url: onlyFans.profileUrl };
  }
  const fansly = fanslyProfile(href);
  if (fansly !== null) return { site: "fansly", account: fansly.username, url: fansly.profileUrl };
  const mapped = resolveMappedProfileSource(href);
  if (mapped === null) return null;
  const account = Str.toLowerCase(mapped.owner);
  if (mapped.platform === "x" && account === "i") return null;
  return { site: mapped.platform, account, url: mapped.profileUrl };
};

const profileTemplates: Readonly<Record<string, string>> = {
  instagram: "https://www.instagram.com/{account}/",
  x: "https://x.com/{account}",
  tiktok: "https://www.tiktok.com/@{account}",
  threads: "https://www.threads.com/@{account}",
  snapchat: "https://www.snapchat.com/@{account}",
  linkedin: "https://www.linkedin.com/in/{account}/",
  vsco: "https://vsco.co/{account}/gallery",
  pinterest: "https://www.pinterest.com/{account}/",
  facebook: "https://www.facebook.com/{account}",
  redgifs: "https://www.redgifs.com/users/{account}",
  youtube: "https://www.youtube.com/@{account}",
  vk: "https://vk.com/{account}",
  onlyfans: "https://onlyfans.com/{account}",
  fansly: "https://fansly.com/{account}",
};

/**
 * Builds a canonical profile URL for a supported site and handle. Unknown sites or handles that fail validation yield null.
 *
 * **Example** (Restore a profile URL from saved task provenance)
 *
 * ```ts
 * import { profileForAccount } from "./PartySourceUrls.model.js"
 * import type { SourceContext } from "./PartySources.model.js"
 *
 * const saved: SourceContext = { version: 1, site: "x", account: "quartz_demo", listing: "media" }
 * export const profileUrl = profileForAccount(saved)?.url ?? null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const profileForAccount = ({ site, account }: Pick<SourceProfile, "site" | "account">): SourceProfile | null => {
  const url = R.has(profileTemplates, site) ? profileTemplates[site] : undefined;
  if (url === undefined || !/^[a-z0-9._-]{1,64}$/i.test(account)) return null;
  const profile = parsePartyProfile(Str.replace("{account}", account)(url));
  return profile?.site === site && profile.account === Str.toLowerCase(account) ? profile : null;
};

interface PostUrl {
  readonly author?: string;
  readonly post: string;
  readonly site: string;
  readonly url: string;
}

const instagramPost = (url: URL): PostUrl | null => {
  const publication = /^\/(?:(?<author>[a-z0-9._]+)\/)?(?:p|reel|tv)\/(?<id>[\w-]+)\/?$/i.exec(url.pathname);
  const id = publication?.groups?.id;
  if (id !== undefined) {
    const author = publication?.groups?.author;
    const kind = /\/(reel|tv)\//.exec(url.pathname)?.[1] ?? "p";
    return {
      site: "instagram",
      post: id,
      url: `https://www.instagram.com/${kind}/${id}/`,
      ...(author === undefined ? {} : { author: Str.toLowerCase(author) }),
    };
  }
  const highlight = /^\/stories\/highlights\/(\d+)\/(\d+)\/?$/.exec(url.pathname);
  const highlightId = highlight?.[1];
  const highlightMember = highlight?.[2];
  if (highlightId !== undefined && highlightMember !== undefined) {
    return {
      site: "instagram",
      post: `story:${highlightMember}`,
      url: `https://www.instagram.com/stories/highlights/${highlightId}/${highlightMember}/`,
    };
  }
  const story = /^\/stories\/([a-z0-9._]+)\/(\d+)\/?$/i.exec(url.pathname);
  const handle = story?.[1];
  const mediaId = story?.[2];
  if (handle === undefined || mediaId === undefined || handle === "highlights") return null;
  return {
    site: "instagram",
    post: `story:${mediaId}`,
    url: `https://www.instagram.com/stories/${handle}/${mediaId}/`,
    author: Str.toLowerCase(handle),
  };
};

const facebookPost = (url: URL): PostUrl | null => {
  const legacyPhoto = /^\/[a-z0-9.]+\/photos\/\d+\/(\d+)\/?$/i.exec(url.pathname)?.[1];
  const photo = /^\/photo(?:\.php)?\/?$/.test(url.pathname) ? url.searchParams.get("fbid") : (legacyPhoto ?? null);
  if (
    photo !== null &&
    /^\d+$/.test(photo) &&
    (legacyPhoto !== undefined || url.searchParams.getAll("fbid").length === 1)
  ) {
    return { site: "facebook", post: `photo:${photo}`, url: `https://www.facebook.com/photo/?fbid=${photo}` };
  }
  const reel = /^\/reel\/(\d+)\/?$/.exec(url.pathname)?.[1];
  if (reel !== undefined)
    return { site: "facebook", post: `reel:${reel}`, url: `https://www.facebook.com/reel/${reel}` };
  const video =
    /^\/(?:[a-z0-9.]+\/)?videos\/(\d+)\/?$/i.exec(url.pathname)?.[1] ??
    (/^\/watch\/?$/.test(url.pathname) && url.searchParams.getAll("v").length === 1 ? url.searchParams.get("v") : null);
  return video !== null && /^\d+$/.test(video)
    ? { site: "facebook", post: `video:${video}`, url: `https://www.facebook.com/watch/?v=${video}` }
    : null;
};

/**
 * Extracts a site-scoped post key and canonical permalink. The author is present when the URL exposes a usable handle.
 *
 * **Example** (Index a post whose URL carries an author)
 *
 * ```ts
 * import { parsePartyPost } from "./PartySourceUrls.model.js"
 *
 * const post = parsePartyPost("https://x.com/quartz_demo/status/17?s=20")
 * export const locator = post === null ? null : { key: post.site + ":" + post.post, author: post.author }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parsePartyPost = (value: string): PostUrl | null => {
  const url = safeUrl(value);
  if (url === null) return null;
  const href = url.href;
  const host = url.hostname;
  if (instagramHosts.includes(host)) return instagramPost(url);
  if (facebookHosts.includes(host)) return facebookPost(url);
  if (onlyFansHosts.includes(host)) {
    const id = /^\/(\d+)\/[a-z0-9._-]+\/?$/i.exec(url.pathname)?.[1];
    return id === undefined
      ? null
      : {
          site: "onlyfans",
          post: id,
          url: `https://onlyfans.com${url.pathname}`,
        };
  }
  if (fanslyHosts.includes(host)) {
    const id = /^\/post\/(\d+)\/?$/.exec(url.pathname)?.[1];
    return id === undefined ? null : { site: "fansly", post: id, url: `https://fansly.com/post/${id}` };
  }
  if (["redgifs.com", "www.redgifs.com"].includes(host)) {
    const id = /^\/watch\/([a-z0-9-]{2,100})\/?$/i.exec(url.pathname)?.[1];
    if (id === undefined) return null;
    const post = Str.toLowerCase(id);
    return { site: "redgifs", post, url: `https://www.redgifs.com/watch/${post}` };
  }
  const social = resolveSocialSource(href);
  if (social?.kind === "post" && (social.platform === "x" || social.platform === "tiktok")) {
    const post = /\/(?:status|photo|video)\/(\d+)$/.exec(social.url)?.[1];
    if (post === undefined) return null;
    const author = profileForAccount({ site: social.platform, account: social.owner })?.account;
    const canonical = new URL(social.url);
    canonical.search = "";
    return { site: social.platform, post, url: canonical.href, ...(author === undefined ? {} : { author }) };
  }
  const threads = normalizeThreadsUrl(href);
  if (threads?.kind === "post" && threads.shortcode !== undefined) {
    return { site: "threads", post: threads.shortcode, url: threads.url, author: threads.username };
  }
  const snap = normalizeSnapchatUrl(href);
  if ((snap?.kind === "story-snap" || snap?.kind === "spotlight") && snap.id !== undefined) {
    const post = snap.kind === "story-snap" ? `story:${snap.username}:${snap.id}` : `spotlight:${snap.id}`;
    return { site: "snapchat", post, url: snap.url, author: snap.username };
  }
  const linkedIn = normalizeLinkedInUrl(href);
  if (linkedIn?.kind === "post" && linkedIn.id !== undefined) {
    return { site: "linkedin", post: linkedIn.id, url: linkedIn.url };
  }
  if (linkedIn?.kind === "photo" || linkedIn?.kind === "background") {
    return {
      site: "linkedin",
      post: `${linkedIn.kind}:${linkedIn.username}`,
      url: linkedIn.url,
      author: linkedIn.username,
    };
  }
  const vk = normalizeVkUrl(href);
  if (vk?.id !== undefined) {
    return { site: "vk", post: `${vk.kind}:${vk.id}`, url: vk.url };
  }
  const youtube = normalizeYouTubeUrl(href);
  if (youtube?.kind === "video") {
    return { site: "youtube", post: youtube.id, url: youtube.url };
  }
  const vsco = normalizeVscoUrl(href);
  if (vsco?.kind === "media" || vsco?.kind === "video") {
    return {
      site: "vsco",
      post: `${vsco.kind}:${Str.toLowerCase(vsco.username)}:${vsco.id}`,
      url: vsco.url,
      author: Str.toLowerCase(vsco.username),
    };
  }
  const pin = normalizePinterestUrl(href);
  return pin?.kind === "pin" ? { site: "pinterest", post: pin.id, url: pin.url } : null;
};

/**
 * Classifies browser capture URLs for supported providers. Route metadata distinguishes ordinary profiles from chat and purchased-media listings.
 *
 * **Example** (Identify a chat gallery from a captured tab URL)
 *
 * ```ts
 * import { browserRoute } from "./PartySourceUrls.model.js"
 *
 * const route = browserRoute("https://onlyfans.com/my/chats/chat/17001/gallery/photos")
 * export const gallery = route?.chatId === undefined ? null : { chatId: route.chatId, view: route.chatRoute }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const browserRoute = (value: string) => {
  if (safeUrl(value) === null) return null;
  const onlyFans = onlyFansProfile(value);
  if (onlyFans !== null) return { site: "onlyfans", ...onlyFans };
  const fansly = fanslyProfile(value);
  return fansly === null
    ? null
    : {
        site: "fansly",
        ...fansly,
        chatId: undefined,
        chatRoute: undefined,
        purchasedUserId: undefined,
        purchasedRoute: undefined,
      };
};

/**
 * Identifies a supported browser capture provider by host. This works even for pages without an account or a supported listing route.
 *
 * **Example** (Identify the provider from a capture tab's home page)
 *
 * ```ts
 * import { browserSite } from "./PartySourceUrls.model.js"
 *
 * const provider = browserSite("https://fansly.com/")
 * export const showCaptureControls = provider !== null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const browserSite = (value: string): string | null => {
  const url = safeUrl(value);
  if (url === null) return null;
  if (onlyFansHosts.includes(url.hostname)) return "onlyfans";
  if (fanslyHosts.includes(url.hostname)) return "fansly";
  return null;
};
