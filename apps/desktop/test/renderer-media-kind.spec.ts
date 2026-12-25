import { strict as assert } from "node:assert";
import { describe, it } from "@effect/vitest";
import * as S from "effect/Schema";
import {
  downloadHistoryPostRowEstimatePx,
  estimateDownloadHistoryRowSize,
} from "../src/renderer/src/components/download/DownloadHistoryVirtualListPresentation.model.js";
import {
  playlistGroupRecordStatus,
  summarizePlaylistGroup,
} from "../src/renderer/src/components/download/PlaylistDownloadGroupPresentation.model.js";
import {
  buildDownloadListModelOrdered,
  parentGroupIdOf,
  postGroupIdOf,
} from "../src/renderer/src/lib/DownloadList.model.js";
import { EditedImageFormat, editedImageFormat, editorImageType } from "../src/renderer/src/lib/ImageEditor.model.js";
import {
  clampImageView,
  compareGroupMembers,
  formatImageByteSize,
  IMAGE_MAX_SCALE,
  ImageKeyAction,
  imageDoubleClickScale,
  imageFitScale,
  imageKeyAction,
  imageSequencePosition,
  imageWheelFactor,
  zoomImageAt,
} from "../src/renderer/src/lib/ImageViewer.model.js";
import {
  describeSourcePost,
  fileExtensionOf,
  MediaKind,
  MediaKindFacts,
  mediaKindFromExtension,
  mediaKindFromMime,
  opensImageDetail,
  postKeyOf,
  resolveMediaKind,
} from "../src/renderer/src/lib/MediaKind.model.js";

describe("MediaKind", () => {
  it("is a three-value literal schema", () => {
    assert.deepEqual(MediaKind.literals, ["image", "video", "audio"]);
    assert.equal(S.is(MediaKind)("image"), true);
    assert.equal(S.is(MediaKind)("photo"), false);
    assert.equal(S.is(MediaKindFacts)({ filePath: null, collectionSummary: { images: 1, videos: 0 } }), true);
  });

  it("reads extensions from paths, file names and URLs", () => {
    assert.equal(fileExtensionOf("/d/a.JPG"), "jpg");
    assert.equal(fileExtensionOf("C:\\d\\b.webp"), "webp");
    assert.equal(fileExtensionOf("https://x.test/c.png?size=1#f"), "png");
    assert.equal(fileExtensionOf("/d/.hidden"), null);
    assert.equal(fileExtensionOf("/d/no-extension"), null);
    assert.equal(fileExtensionOf("/d.dir/file"), null);
    assert.equal(mediaKindFromExtension(".HEIC"), "image");
    assert.equal(mediaKindFromExtension("mkv"), "video");
    assert.equal(mediaKindFromExtension("opus"), "audio");
    assert.equal(mediaKindFromExtension("txt"), null);
    assert.equal(mediaKindFromExtension(undefined), null);
    assert.equal(mediaKindFromMime(" Image/JPEG "), "image");
    assert.equal(mediaKindFromMime("video/mp4"), "video");
    assert.equal(mediaKindFromMime("audio/mpeg"), "audio");
    assert.equal(mediaKindFromMime("application/json"), null);
  });

  it("trusts the saved file over the stored task kind", () => {
    // OnlyFans photos are stored as social-media tasks projected with type "video".
    assert.equal(
      resolveMediaKind({ taskKind: "social-media", type: "video", filePath: "/dl/@c/photos/1.jpg" }),
      "image"
    );
    assert.equal(resolveMediaKind({ type: "video", savedFileName: "post.png" }), "image");
    assert.equal(resolveMediaKind({ type: "audio", filePath: "/dl/a.mp4" }), "video");
    assert.equal(resolveMediaKind({ type: "video", filePath: "/dl/a.m4a" }), "audio");
    assert.equal(resolveMediaKind({ filePath: "/dl/unknown.bin", mimeType: "image/avif" }), "image");
  });

  it("falls back to the stored kind, then the URL, then title hints, then video", () => {
    assert.equal(resolveMediaKind({ type: "audio" }), "audio");
    assert.equal(resolveMediaKind({ sourceMediaKind: "image" }), "image");
    assert.equal(resolveMediaKind({ sourceMediaKind: "mixed", mediaKind: "photo" }), "image");
    assert.equal(resolveMediaKind({ mediaKind: "recording" }), "video");
    assert.equal(resolveMediaKind({ collectionSummary: { images: 3, videos: 0 } }), "image");
    assert.equal(resolveMediaKind({ collectionSummary: { images: 0, videos: 2 } }), "video");
    assert.equal(resolveMediaKind({ collectionSummary: { images: 2, videos: 2 } }), "video");
    assert.equal(resolveMediaKind({ url: "https://cdn.test/media/a.jpeg?x=1" }), "image");
    // A failed OnlyFans photo has no file; its mapper title is the only signal.
    assert.equal(
      resolveMediaKind({
        taskKind: "social-media",
        type: "video",
        url: "https://onlyfans.com/123/creator",
        title: "@creator · photos · 456",
      }),
      "image"
    );
    assert.equal(resolveMediaKind({ title: "@creator · videos · 456" }), "video");
    assert.equal(resolveMediaKind({ title: "My photos of the trip" }), "video");
    assert.equal(resolveMediaKind({}), "video");
  });

  it("treats non-text names from untyped history rows as absent", () => {
    for (const filePath of [false, 0, Number.NaN, ""]) {
      // @ts-expect-error history rows are untyped at runtime
      assert.equal(resolveMediaKind({ filePath }), "video");
    }
  });

  it("opens the image detail only for a single saved still", () => {
    assert.equal(opensImageDetail({ filePath: "/d/a.jpg" }), true);
    assert.equal(opensImageDetail({ filePath: "/d/a.jpg", fileCount: 1, collectionSummary: null }), true);
    assert.equal(opensImageDetail({ filePath: "/d/a.jpg", fileCount: 3 }), false);
    assert.equal(opensImageDetail({ collectionSummary: { images: 1, videos: 0 } }), false);
    assert.equal(opensImageDetail({ filePath: "/d/a.mp4" }), false);
  });

  it("derives one post key for every item of a gallery post", () => {
    assert.equal(postKeyOf("https://onlyfans.com/123/creator"), "onlyfans.com/123/creator");
    assert.equal(postKeyOf("https://OnlyFans.com/123/creator/"), "onlyfans.com/123/creator");
    assert.equal(postKeyOf("https://www.instagram.com/p/abc/?img_index=2"), "instagram.com/p/abc");
    assert.equal(postKeyOf("https://instagram.com/p/abc#x"), "instagram.com/p/abc");
    assert.equal(postKeyOf("https://example.test/"), null);
    assert.equal(postKeyOf("file:///tmp/a.jpg"), null);
    assert.equal(postKeyOf("not a url"), null);
    assert.equal(postKeyOf(undefined), null);
  });

  it("describes the creator, post and media id of a source", () => {
    assert.deepEqual(describeSourcePost({ url: "https://onlyfans.com/42/someone", title: "@someone · photos · 7" }), {
      creator: "@someone",
      postId: "42",
      mediaId: "7",
    });
    assert.deepEqual(describeSourcePost({ url: "https://onlyfans.com/42/someone", title: "Untitled" }), {
      creator: "@someone",
      postId: "42",
      mediaId: null,
    });
    assert.deepEqual(describeSourcePost({ url: "https://www.instagram.com/p/Cx1/", title: null }), {
      creator: null,
      postId: "Cx1",
      mediaId: null,
    });
    assert.deepEqual(describeSourcePost({ url: "https://www.tiktok.com/@maker/photo/99", title: undefined }), {
      creator: "@maker",
      postId: "99",
      mediaId: null,
    });
    assert.deepEqual(describeSourcePost({ url: "nope", title: "a · b" }), {
      creator: null,
      postId: null,
      mediaId: null,
    });
  });
});

describe("ImageViewer", () => {
  const image = { width: 2000, height: 1000 };
  const viewport = { width: 1000, height: 1000 };

  it("fits large images and never upscales small ones", () => {
    assert.equal(imageFitScale({ image, viewport }), 0.5);
    assert.equal(imageFitScale({ image: { width: 200, height: 100 }, viewport }), 1);
    assert.equal(imageFitScale({ image: { width: 0, height: 0 }, viewport }), 1);
  });

  it("keeps the point under the cursor while zooming and clamps panning", () => {
    const zoomed = zoomImageAt({
      current: { scale: 0.5, x: 0, y: 0 },
      nextScale: 1,
      point: { x: 200, y: 0 },
      image,
      viewport,
    });
    assert.equal(zoomed.isFit, false);
    assert.deepEqual(zoomed.view, { scale: 1, x: -200, y: 0 });
    const clamped = clampImageView({ view: { scale: 1, x: 5000, y: 5000 }, image, viewport });
    assert.deepEqual(clamped, { scale: 1, x: 500, y: 0 });
  });

  it("snaps back to fit below the fit scale and caps the maximum", () => {
    const below = zoomImageAt({
      current: { scale: 1, x: 100, y: 0 },
      nextScale: 0.1,
      point: { x: 0, y: 0 },
      image,
      viewport,
    });
    assert.deepEqual(below, { view: { scale: 0.5, x: 0, y: 0 }, isFit: true });
    const above = zoomImageAt({
      current: { scale: 1, x: 0, y: 0 },
      nextScale: 1000,
      point: { x: 0, y: 0 },
      image,
      viewport,
    });
    assert.equal(above.view.scale, IMAGE_MAX_SCALE);
  });

  it("maps wheel and double-click to zoom targets", () => {
    assert.ok(imageWheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false }) > 1);
    assert.ok(imageWheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false }) < 1);
    assert.equal(
      imageWheelFactor({ deltaY: 1, deltaMode: 1, ctrlKey: false }),
      imageWheelFactor({ deltaY: 16, deltaMode: 0, ctrlKey: false })
    );
    assert.ok(
      imageWheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true }) >
        imageWheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false })
    );
    assert.equal(imageDoubleClickScale(0.25), 1);
    assert.equal(imageDoubleClickScale(1), 2);
  });

  it("maps keys to viewer commands and ignores modified presses", () => {
    const press = (key: string, modifiers: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {}) =>
      imageKeyAction({ key, ctrlKey: false, metaKey: false, altKey: false, ...modifiers });
    assert.equal(press("+"), "zoomIn");
    assert.equal(press("="), "zoomIn");
    assert.equal(press("-"), "zoomOut");
    assert.equal(press("0"), "fit");
    assert.equal(press("1"), "actualSize");
    assert.equal(press("ArrowLeft"), "previous");
    assert.equal(press("ArrowRight"), "next");
    assert.equal(press("Escape"), "close");
    assert.equal(press("x"), null);
    assert.equal(press("+", { ctrlKey: true }), null);
    assert.equal(press("0", { metaKey: true }), null);
    for (const action of ImageKeyAction.literals) assert.equal(S.is(ImageKeyAction)(action), true);
  });

  it("formats sizes and positions within a group", () => {
    assert.equal(formatImageByteSize(1572864), "1.5 MB");
    assert.equal(formatImageByteSize(512), "512 B");
    assert.equal(formatImageByteSize(0), null);
    assert.equal(formatImageByteSize(Number.NaN), null);
    assert.deepEqual(imageSequencePosition({ ids: ["a", "b", "c"], currentId: "b" }), {
      index: 1,
      total: 3,
      previousId: "a",
      nextId: "c",
    });
    assert.deepEqual(imageSequencePosition({ ids: ["a"], currentId: "a" }), {
      index: 0,
      total: 1,
      previousId: null,
      nextId: null,
    });
    assert.equal(imageSequencePosition({ ids: ["a"], currentId: "z" }), null);
  });

  it("orders group members like the history list", () => {
    const members = [
      { id: "old", createdAt: 1 },
      { id: "second", createdAt: 5, batchOrder: 2 },
      { id: "new", createdAt: 9 },
      { id: "first", createdAt: 3, batchOrder: 1 },
    ];
    assert.deepEqual(
      [...members].sort(compareGroupMembers).map((member) => member.id),
      ["first", "second", "new", "old"]
    );
    assert.equal(compareGroupMembers({ createdAt: 1 })({ createdAt: 2 }), -1);
  });
});

describe("summarizePlaylistGroup", () => {
  const sum = (summary: ReturnType<typeof summarizePlaylistGroup>) =>
    summary.completed +
    summary.active +
    summary.paused +
    summary.failed +
    summary.cancelled +
    summary.other +
    summary.notStarted;

  it("puts every member in exactly one bucket", () => {
    const summary = summarizePlaylistGroup({
      statuses: [
        "completed",
        "completed",
        "error",
        "cancelled",
        "downloading",
        "processing",
        "pending",
        "paused",
        undefined,
      ],
      totalCount: 9,
    });
    assert.deepEqual(summary, {
      total: 9,
      completed: 2,
      active: 3,
      paused: 1,
      failed: 1,
      cancelled: 1,
      other: 1,
      notStarted: 0,
    });
    assert.equal(sum(summary), summary.total);
  });

  it("counts a paused download as paused, although the queue calls it pending", () => {
    const statuses = [
      { status: "pending", internalStatus: "paused" },
      { status: "pending", internalStatus: "queued", subStatus: "paused" },
      { status: "error", subStatus: "paused" },
    ].map(playlistGroupRecordStatus);
    assert.deepEqual(statuses, ["paused", "pending", "error"]);
  });

  it("counts members the group expects but has not listed", () => {
    const summary = summarizePlaylistGroup({ statuses: ["completed"], totalCount: 5 });
    assert.equal(summary.notStarted, 4);
    assert.equal(sum(summary), 5);
  });

  it("never reports fewer than the listed members", () => {
    for (const totalCount of [0, 1, Number.NaN, -3, 2.7]) {
      const summary = summarizePlaylistGroup({ statuses: ["completed", "error", "cancelled"], totalCount });
      assert.equal(summary.total, 3);
      assert.equal(summary.notStarted, 0);
      assert.equal(sum(summary), summary.total);
    }
  });
});

describe("post sub-groups", () => {
  const post = "https://onlyfans.com/100/creator";
  const record = (id: string, url: string, batchOrder: number) => ({
    batchId: "batch",
    batchOrder,
    createdAt: batchOrder,
    entryType: "history",
    id,
    title: id,
    url,
  });
  const records = [
    record("a", post, 0),
    record("solo", "https://onlyfans.com/200/creator", 1),
    record("b", post, 2),
    record("c", `${post}/`, 3),
  ];
  const build = (expanded: (id: string) => boolean, input = records) =>
    buildDownloadListModelOrdered({
      contexts: [],
      filtered: input,
      isExpanded: expanded,
      records: input,
      resolvePlatform: () => ({ domain: null, label: null }),
      resolveSavedGroup: () => null,
    });
  const postId = postGroupIdOf({ parentGroupId: "batch", postKey: "onlyfans.com/100/creator" });

  it("nests multi-item posts where their first member sorts and keeps single posts flat", () => {
    const model = build(() => true);
    assert.deepEqual(
      model.rows.map((row) => (row.kind === "task" ? `${row.depth}:${row.record.id}` : `${row.kind}:${row.groupId}`)),
      ["playlist:batch", `post:${postId}`, "1:a", "1:b", "1:c", "0:solo"]
    );
    const header = model.rows[1];
    assert.ok(header?.kind === "post");
    assert.equal(header.parentGroupId, "batch");
    assert.equal(header.records.length, 3);
  });

  it("hides members of a collapsed post but keeps their locations", () => {
    const model = build((id) => id === "batch");
    assert.deepEqual(
      model.rows.map((row) => row.key),
      ["group:batch", `post:${postId}`, "task:solo"]
    );
    const locations = new Map(model.locations.map((location) => [location.id, location.groupId]));
    assert.equal(locations.get("a"), postId);
    assert.equal(locations.get("solo"), "batch");
    assert.equal(parentGroupIdOf(postId), "batch");
    assert.equal(parentGroupIdOf("batch"), null);
  });

  it("leaves playlists and groups without repeated posts unchanged", () => {
    const playlist = records.map(({ batchId: _batchId, ...rest }) => ({ ...rest, playlistId: "list" }));
    assert.equal(
      build(() => true, playlist).rows.some((row) => row.kind === "post"),
      false
    );
    const distinct = records.filter((item) => item.id === "a" || item.id === "solo");
    assert.equal(
      build(() => true, distinct).rows.some((row) => row.kind === "post"),
      false
    );
  });

  it("estimates post header rows", () => {
    assert.equal(estimateDownloadHistoryRowSize("post", 0), downloadHistoryPostRowEstimatePx);
  });
});

describe("ImageEditor", () => {
  it("keeps JPEG sources as JPEG and saves every other source as PNG", () => {
    assert.equal(editedImageFormat("/d/photo.jpg"), "jpg");
    assert.equal(editedImageFormat("C:\\d\\PHOTO.JPEG"), "jpg");
    assert.equal(editedImageFormat("/d/photo.png"), "png");
    assert.equal(editedImageFormat("/d/photo.webp"), "png");
    assert.equal(editedImageFormat("/d/no-extension"), "png");
    assert.equal(editedImageFormat("/d/photo.jpg#draft.png"), "png");
    assert.equal(editedImageFormat("/d/photo#draft.jpg"), "jpg");
  });

  it("names the formats the way the editor library expects", () => {
    assert.equal(editorImageType("jpg"), "jpeg");
    assert.equal(editorImageType("png"), "png");
    assert.equal(S.is(EditedImageFormat)("gif"), false);
  });
});
