import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  GALLERY_DL_MAP_ARGS,
  galleryDlQueueEntry,
  galleryDlUrlMetadata,
  profilePictureReader,
  runGalleryDlJson,
} from "./gallery-dl-json-run.js";
import { buildGalleryDlRuntimeArgs } from "./gallery-runtime-args.js";
import { DataFirst as LinkedInFunctions, linkedInActivityTime, normalizeLinkedInUrl } from "./linkedin.js";
import { DataFirst as ProfileFinalizationFunctions } from "./ProfileFinalization.js";
import type { GalleryDlProfileMapRuntime } from "./gallery-dl-json-run.js";
import type { LinkedInCategory } from "./linkedin.js";
import type { SocialMappedItem } from "./ProfilePersistence.model.js";
import type { DownloadRuntimeSettings } from "./types.js";

/** LinkedIn's block answer is HTTP 999, which the VidBee module names. */
const RATE_LIMITED = /HTTP 999|\b429\b|Too Many Requests/i;
/** `-j --output.jsonl` drops extractor errors, so the module also logs them. */
const MODULE_ERROR = /^\[linkedin\]\[error\] (.+)$/m;

const nonNegative = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;

const text = (value: unknown): string | undefined => {
  const trimmed = typeof value === "string" ? Str.trim(value) : "";
  return trimmed === "" ? undefined : trimmed;
};

/** `photos` reads `[3, …]` asset lines; `posts` reads the `[6, …]` post URLs the module queues. */
const mappedItem = (owner: string, category: LinkedInCategory, line: string): SocialMappedItem | null => {
  if (category === "photos") {
    const metadata = galleryDlUrlMetadata(line);
    const url = metadata?.vidbee_item_url;
    const id = metadata?.id;
    if (metadata?.vidbee_category !== "photos" || typeof url !== "string" || typeof id !== "string") {
      return null;
    }
    const target = normalizeLinkedInUrl(url);
    if ((target?.kind !== "photo" && target?.kind !== "background") || target.url !== url) {
      return null;
    }
    const item: SocialMappedItem = { id, url, author: owner, images: 1, videos: 0 };
    const uploaded = nonNegative(metadata.upload_ms);
    if (uploaded > 0) {
      item.publishedAt = uploaded;
    }
    return item;
  }
  const entry = galleryDlQueueEntry(line);
  if (entry === null || entry.metadata.vidbee_category !== "posts") {
    return null;
  }
  const post = normalizeLinkedInUrl(entry.url);
  if (post?.kind !== "post" || post.id === undefined || post.url !== entry.url) {
    return null;
  }
  const item: SocialMappedItem = {
    id: post.id,
    url: post.url,
    author: owner,
    images: nonNegative(entry.metadata.images),
    videos: nonNegative(entry.metadata.videos),
  };
  const publishedAt = linkedInActivityTime(post.id);
  if (publishedAt !== undefined) {
    item.publishedAt = publishedAt;
  }
  const title = text(entry.metadata.title);
  if (title !== undefined) {
    item.title = title;
  }
  return item;
};

const mapLinkedInProfileUnchecked = Effect.fn("linkedin-profile-map.mapLinkedInProfileUnchecked")(function* (
  owner: string,
  category: LinkedInCategory,
  runtime: GalleryDlProfileMapRuntime,
  settings: DownloadRuntimeSettings | undefined,
  signal: AbortSignal,
  onItem: (item: SocialMappedItem) => Effect.Effect<void>
) {
  const url = LinkedInFunctions.linkedInCategoryUrl(owner, category);
  const readPicture = profilePictureReader({ report: runtime.profilePicture });
  const onLine = Effect.fn("linkedin-profile-map.onLine")(function* (line: string) {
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
    "LinkedIn",
    onLine
  );
  const reported = MODULE_ERROR.exec(result.stderr)?.[1];
  const failure = reported ?? result.error;
  if (failure !== undefined && failure !== "" && RATE_LIMITED.test(failure)) {
    return {
      complete: false,
      error: "RateLimited: LinkedIn is limiting requests from this network. Retry later.",
    };
  }
  // An empty Posts listing is a real answer: many members never post publicly.
  return reported === undefined
    ? { complete: result.complete, error: result.error }
    : { complete: false, error: reported };
});

/**
 * Map one category of a public LinkedIn profile. `photos` is the profile photo
 * and banner; `posts` is one item per recent post the member wrote that has an
 * image or video. Only what the logged-out page lists is reachable.
 */
export const mapLinkedInProfile = Effect.fn("linkedin-profile-map.mapLinkedInProfile")(function* (
  owner: string,
  category: LinkedInCategory,
  runtime: GalleryDlProfileMapRuntime,
  settings: DownloadRuntimeSettings | undefined,
  signal: AbortSignal,
  onItem: (item: SocialMappedItem) => Effect.Effect<void>
) {
  const url = LinkedInFunctions.linkedInCategoryUrl(owner, category);
  const release = yield* runtime.admission?.acquire(url, signal) ?? Effect.undefined;
  return yield* ProfileFinalizationFunctions.finalizeProfile(
    mapLinkedInProfileUnchecked(owner, category, runtime, settings, signal, onItem),
    Effect.gen(function* () {
      if (release !== undefined) yield* release;
    })
  );
});
