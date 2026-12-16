import * as A from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import type { OnlyFansItem } from "@vidbee/downloader-core/onlyfans-profile";

const object = (value: unknown): Record<string, unknown> => (P.isObject(value) ? value : {});
const rows = (value: unknown) => (A.isArray(value) ? A.map(value, object) : []);

/** A post can list the whole bundle but hydrate only its first few members. */
export function missingBundleMember({ payload, item }: { payload: unknown; item: OnlyFansItem }) {
  const body = object(object(payload).response);
  if (A.some(rows(body.accountMedia), (entry) => entry.id === item.id)) return null;
  const post = Option.getOrUndefined(A.findFirst(rows(body.posts), (entry) => entry.id === item.postId));
  const owner = post?.accountId;
  if (typeof owner !== "string" || !/^\d+$/.test(owner)) return null;
  for (const bundle of rows(body.accountMediaBundles)) {
    const bundleId = bundle.id;
    if (typeof bundleId !== "string" || !A.some(rows(post?.attachments), (a) => a.contentId === bundleId)) continue;
    if (
      A.some(rows(bundle.bundleContent), (entry) => entry.accountMediaId === item.id) ||
      (A.isArray(bundle.accountMediaIds) && A.contains(bundle.accountMediaIds, item.id))
    ) {
      return { owner, bundleId };
    }
  }
  return null;
}

/** Merge only the exact missing member, never the rest of the creator feed. */
export function restoreBundleMember({ post, feed, item }: { post: unknown; feed: unknown; item: OnlyFansItem }) {
  const missing = missingBundleMember({ payload: post, item });
  if (missing === null) return null;
  const body = object(object(feed).response);
  if (
    !A.some(
      rows(body.data),
      (row) =>
        row.correlationId === item.postId && row.mediaOfferBundleId === missing.bundleId && row.mediaOfferId === item.id
    )
  )
    return null;
  const entry = Option.getOrUndefined(
    A.findFirst(
      rows(object(body.aggregationData).accountMedia),
      (row) => row.id === item.id && row.accountId === missing.owner && row.access === true
    )
  );
  if (entry === undefined) return null;
  const original = object(object(post).response);
  return { response: { ...original, accountMedia: [...rows(original.accountMedia), entry] } };
}
