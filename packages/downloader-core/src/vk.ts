import { dual } from "effect/Function";
import * as Str from "effect/String";
import type { VkMapCategory, VkUrlKind } from "./DownloadLiterals.model.js";

export type VkCategory = typeof VkMapCategory.Type;
export interface NormalizedVkUrl {
  directorySegments: readonly string[];
  id?: string;
  kind: typeof VkUrlKind.Type;
  owner: string;
  url: string;
}

const ROOT = "https://vk.com";
// Screen names may start with a route word, so only the exact route shapes are reserved.
const SYSTEM =
  /^(?:(?:feed|login|join|reg|settings|friends|groups|communities|messenger|search|news|notifications|bookmarks|fave|apps|music|services|support|help|about|dev|ads|share|explore|catalog|restore|mail|id|club|public|event|terms|privacy|blog|jobs)|(?:wall|albums|photos|videos|clips|audios|audio_playlist|docs|board|app|gifts|games|market|podcasts?|stories|write|im|tag|away)(?:\d+(?:_\d+)*)?|(?:album|photo|video|clip|audio|doc|topic|story|playlist|product|article|page|poll)(?:\d+_\d+)?|.*\.(?:php|txt|ico))$/;
const ITEM = /^(photo|video|clip)((-?[1-9]\d*)_[1-9]\d*)$/;
const TAB = /^(photos\/|clips\/@?|video\/@|@)([^/]+)(?:\/(all|videos|clips))?$/;
const numericOwner = (id: string) => (Str.startsWith("-")(id) ? `club${Str.slice(1)(id)}` : `id${id}`);

export const vkProfileUrl = (owner: string) => `${ROOT}/${Str.toLowerCase(owner)}`;
const vkCategoryUrlDataFirst = (owner: string, category: VkCategory) =>
  `${ROOT}/${category === "videos" ? "video/@" : `${category}/`}${Str.toLowerCase(owner)}`;
export const vkCategoryUrl: {
  (category: VkCategory): (owner: string) => string;
  (owner: string, category: VkCategory): string;
} = dual(2, vkCategoryUrlDataFirst);

export const normalizeVkUrl = (value: string): NormalizedVkUrl | null => {
  try {
    const parsed = new URL(Str.trim(value));
    if (
      !/^https?:$/.test(parsed.protocol) ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.port !== "" ||
      !/^(?:(?:www|m)\.)?(?:vk\.(?:com|ru)|vkvideo\.ru)$/.test(parsed.hostname)
    )
      return null;
    const path = Str.toLowerCase(Str.replace(/\/$/, "")(Str.slice(1)(parsed.pathname)));
    const overlay = parsed.searchParams.get("z");
    const item = ITEM.exec(overlay === null ? path : (Str.split(overlay, "/")[0] ?? ""));
    if (item !== null) {
      const kind = item[1];
      const id = item[2];
      if ((kind !== "photo" && kind !== "video" && kind !== "clip") || id === undefined || item[3] === undefined)
        return null;
      const owner = numericOwner(item[3]);
      return { kind, id, owner, url: `${ROOT}/${kind}${id}`, directorySegments: ["VK", owner] };
    }
    // `w` and `z` open something over the page, such as a wall post.
    if (overlay !== null || parsed.searchParams.has("w")) return null;
    const tab = TAB.exec(path);
    const list = /^(photos|videos|clips)(-?[1-9]\d*)$/.exec(path);
    const videoHost = Str.endsWith("vkvideo.ru")(parsed.hostname);
    if (videoHost && tab === null && list === null) return null;
    if (tab?.[1] === "@" && !videoHost) return null;
    const suffix = tab?.[3];
    if (suffix !== undefined && tab?.[1] !== "@" && tab?.[1] !== "video/@") return null;
    const section = list?.[1] ?? (suffix === "clips" ? suffix : tab?.[1]);
    const kind =
      section === undefined
        ? "profile"
        : Str.startsWith("photos")(section)
          ? "photos"
          : Str.startsWith("clips")(section)
            ? "clips"
            : "videos";
    // Videos maps the profile's own uploads; playlists and other sections differ.
    const filtered = parsed.searchParams.get("section");
    if (kind === "videos" && filtered !== null && filtered !== "all" && filtered !== "uploaded") return null;
    const name = list?.[2] !== undefined ? numericOwner(list[2]) : (tab?.[2] ?? path);
    if (!/^[a-z0-9_][a-z0-9._]{0,63}$/.test(name) || SYSTEM.test(name) || /^(?:id|club|public|event)0\d*$/.test(name))
      return null;
    const owner = Str.replace(/^(?:public|event)(\d+)$/, "club$1")(name);
    const url = kind === "profile" ? vkProfileUrl(owner) : vkCategoryUrlDataFirst(owner, kind);
    return { kind, owner, url, directorySegments: ["VK", owner] };
  } catch {
    return null;
  }
};

/** Video and clip permalinks must reach yt-dlp. */
export const normalizeVkGalleryUrl = (value: string) => {
  const target = normalizeVkUrl(value);
  return target?.kind === "profile" || target?.kind === "photo" || target?.kind === "photos" ? target : null;
};
export const DataFirst = { vkCategoryUrl: vkCategoryUrlDataFirst };
