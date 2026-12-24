import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  GALLERY_DL_MAP_ARGS,
  galleryDlFailureMessage,
  galleryDlQueueEntry,
  galleryDlUrlMetadata,
  profilePictureReader,
  runGalleryDlJson,
} from "./gallery-dl-json-run.js";
import { buildGalleryDlRuntimeArgs } from "./gallery-runtime-args.js";
import { DataFirst as ProfileFinalizationFunctions } from "./ProfileFinalization.js";
import { normalizeVkUrl, DataFirst as VkFunctions } from "./vk.js";
import type { GalleryDlProfileMapRuntime } from "./gallery-dl-json-run.js";
import type { SocialMappedItem } from "./ProfilePersistence.model.js";
import type { DownloadRuntimeSettings } from "./types.js";
import type { VkCategory } from "./vk.js";

const RATE_LIMITED = /RateLimited:|\b429\b|Too Many Requests/i;
const MODULE_ERROR = /^\[vk\]\[error\] (.+)$/m;

const mappedItem = (owner: string, category: VkCategory, line: string): SocialMappedItem | null => {
  const entry = category === "photos" ? null : galleryDlQueueEntry(line);
  const metadata = category === "photos" ? galleryDlUrlMetadata(line) : entry?.metadata;
  const url = entry?.url ?? metadata?.vidbee_item_url;
  if (metadata?.vidbee_category !== category || typeof url !== "string") return null;
  const target = normalizeVkUrl(url);
  if (
    target?.id === undefined ||
    target.url !== url ||
    `${target.kind}s` !== category ||
    target.id !== (category === "photos" ? metadata.id : metadata.post_id)
  )
    return null;
  const photo = category === "photos";
  const item: SocialMappedItem = { id: target.id, url, author: owner, images: photo ? 1 : 0, videos: photo ? 0 : 1 };
  const date = metadata.upload_ms;
  if (typeof date === "number" && Number.isSafeInteger(date) && date > 0) item.publishedAt = date;
  const title = typeof metadata.title === "string" ? Str.trim(metadata.title) : "";
  if (title !== "") item.title = title;
  return item;
};

const mapVkProfileUnchecked = Effect.fn("vk-profile-map.mapVkProfileUnchecked")(function* (
  owner: string,
  category: VkCategory,
  runtime: GalleryDlProfileMapRuntime,
  settings: DownloadRuntimeSettings | undefined,
  signal: AbortSignal,
  onItem: (item: SocialMappedItem) => Effect.Effect<void>
) {
  if (signal.aborted) return { complete: false };
  const url = VkFunctions.vkCategoryUrl(owner, category);
  const readPicture = profilePictureReader({ report: runtime.profilePicture });
  let extractionError: string | null = null;
  const onLine = Effect.fn("vk-profile-map.onLine")(function* (line: string) {
    extractionError ??= galleryDlFailureMessage(line);
    readPicture(line);
    const item = mappedItem(owner, category, line);
    if (item !== null) {
      yield* onItem(item);
    }
  });
  const extraArgs = runtime.resolveGalleryDlArgs?.(settings, url) ?? (yield* buildGalleryDlRuntimeArgs(settings));
  const result = yield* runGalleryDlJson(
    runtime.resolveGalleryDlPath(),
    [...GALLERY_DL_MAP_ARGS, ...extraArgs, url],
    signal,
    "VK",
    onLine
  );
  const reported = MODULE_ERROR.exec(result.stderr)?.[1] ?? extractionError ?? undefined;
  const failure = reported ?? result.error;
  if (failure !== undefined && failure !== "" && RATE_LIMITED.test(failure)) {
    return {
      complete: false,
      error: "RateLimited: VK is limiting requests from this network. Retry later.",
    };
  }
  return reported === undefined
    ? { complete: result.complete, error: result.error }
    : { complete: false, error: reported };
});

export const mapVkProfile = Effect.fn("vk-profile-map.mapVkProfile")(function* (
  owner: string,
  category: VkCategory,
  runtime: GalleryDlProfileMapRuntime,
  settings: DownloadRuntimeSettings | undefined,
  signal: AbortSignal,
  onItem: (item: SocialMappedItem) => Effect.Effect<void>
) {
  const url = VkFunctions.vkCategoryUrl(owner, category);
  const release = yield* runtime.admission?.acquire(url, signal) ?? Effect.undefined;
  return yield* ProfileFinalizationFunctions.finalizeProfile(
    mapVkProfileUnchecked(owner, category, runtime, settings, signal, onItem),
    Effect.gen(function* () {
      if (release !== undefined) yield* release;
    })
  );
});
