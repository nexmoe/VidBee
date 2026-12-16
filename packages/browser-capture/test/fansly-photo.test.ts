import { expect, it } from "@effect/vitest";
import { missingBundleMember, restoreBundleMember } from "../src/FanslyBundle.js";
import { fanslyItems } from "../src/fansly-profile.js";

const item = { id: "8", postId: "100", category: "photos", state: "available", downloaded: false } as const;
const photo = (name: string, width: number, height: number, type = 1) => ({
  mimetype: "image/jpeg",
  width,
  height,
  type,
  locations: [{ location: `https://cdn.fansly.com/${name}.jpeg` }],
});
const post = {
  response: {
    posts: [{ id: "100", accountId: "5", attachments: [{ contentId: "9" }] }],
    accountMediaBundles: [{ id: "9", bundleContent: [{ accountMediaId: "8" }] }],
  },
};
const entry = { id: "8", accountId: "5", access: true, media: photo("full", 4284, 5712) };
const location = { correlationId: "100", mediaOfferBundleId: "9", mediaOfferId: "8" };
const feed = (row = location, media = entry) => ({
  response: { data: [row], aggregationData: { accountMedia: [media] } },
});
const parse = (media: unknown) =>
  fanslyItems({ response: { ...post.response, accountMedia: [{ ...entry, media }] } })[0];

it("rejects preview-only photos even when the account media says access is granted", () => {
  const preview = photo("placeholder", 320, 240, 3);
  const blocked = { ...photo("original", 4032, 3024), nsfwBlock: true, locations: [], variants: [preview] };
  expect(parse(blocked)).toEqual({ item: { ...item, state: "unsupported" }, mediaUrl: null });
  expect(parse({ ...blocked, nsfwBlock: false })?.mediaUrl).toBeNull();
  expect(parse({ ...blocked, variants: [photo("small", 320, 240)] })?.mediaUrl).toBeNull();
});
it("uses the largest accessible photo by pixel count and keeps the original on ties", () => {
  const original = photo("original", 1200, 1800);
  expect(
    parse({
      ...original,
      variants: [photo("wide", 4000, 1500), photo("tall", 500, 2500), photo("preview", 5000, 5000, 3)],
    })?.mediaUrl
  ).toBe("https://cdn.fansly.com/wide.jpeg");
  expect(parse({ ...original, variants: [photo("equal", 1800, 1200)] })?.mediaUrl).toBe(
    "https://cdn.fansly.com/original.jpeg"
  );
});
it("restores only the omitted member of the same post, bundle and creator", () => {
  const exact = restoreBundleMember({ post, feed: feed(), item });
  expect(fanslyItems(exact)).toEqual([{ item, mediaUrl: "https://cdn.fansly.com/full.jpeg" }]);
  for (const other of [
    feed({ ...location, correlationId: "1" }),
    feed({ ...location, mediaOfferBundleId: "2" }),
    feed({ ...location, mediaOfferId: "3" }),
    feed(location, { ...entry, accountId: "4" }),
    feed(location, { ...entry, access: false }),
    feed(location, { ...entry, id: "6" }),
  ]) {
    expect(restoreBundleMember({ post, feed: other, item })).toBeNull();
  }
  expect(missingBundleMember({ payload: post, item: { ...item, id: "77" } })).toBeNull();
  expect(
    missingBundleMember({
      payload: { response: { ...post.response, accountMedia: [{ ...entry, access: false }] } },
      item,
    })
  ).toBeNull();
});
