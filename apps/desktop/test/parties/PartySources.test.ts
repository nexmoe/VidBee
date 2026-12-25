import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it, layer } from "@effect/vitest";
import Database from "better-sqlite3";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import { Path } from "effect/Path";
import * as S from "effect/Schema";
import {
  loadPartySourceIndex,
  matchPartySourceTasks,
  parsePartyProfile,
  partySourceInventory,
  scanPartySources,
} from "../../src/main/lib/parties/PartySources.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";

const cases = [
  ["vk", "https://m.vk.ru/clips/atlas", "https://vk.com/clip-98765432101_42", "clip:-98765432101_42"],
  ["instagram", "https://www.instagram.com/atlas/tagged/?tracking=demo", "https://instagram.com/p/Demo123/", "Demo123"],
  ["x", "https://twitter.com/atlas/media", "https://x.com/i/web/status/123", "123"],
  ["tiktok", "https://www.tiktok.com/@atlas/reposts", "https://www.tiktok.com/@river/photo/123", "123"],
  ["threads", "https://threads.net/@atlas/media", "https://threads.com/@river/post/Demo123", "Demo123"],
  [
    "snapchat",
    "https://snapchat.com/add/atlas",
    "https://snapchat.com/@river/spotlight/Demo12345678901234567890",
    "spotlight:Demo12345678901234567890",
  ],
  [
    "linkedin",
    "https://de.linkedin.com/in/atlas/recent-activity/all/",
    "https://www.linkedin.com/posts/river_some-words-activity-7533587363357245440-U7-1",
    "7533587363357245440",
  ],
  ["vsco", "https://vsco.co/atlas/gallery", "https://vsco.co/river/media/abc123", "media:river:abc123"],
  ["pinterest", "https://www.pinterest.com/atlas/", "https://www.pinterest.com/pin/123/", "123"],
  ["facebook", "https://m.facebook.com/atlas/photos", "https://m.facebook.com/photo.php?fbid=123&ref=x", "photo:123"],
  ["redgifs", "https://www.redgifs.com/users/atlas", "https://redgifs.com/watch/Demo123", "demo123"],
  ["youtube", "https://m.youtube.com/@atlas/videos", "https://youtu.be/Demo_123-45?si=share", "Demo_123-45"],
  ["onlyfans", "https://onlyfans.com/atlas/media", "https://onlyfans.com/123/atlas", "123"],
  ["fansly", "https://fansly.com/atlas/media", "https://fansly.com/post/123", "123"],
] as const;

it("validates profile tabs and rejects each family's post route as an account", () => {
  for (const [site, profile, post] of cases) {
    expect(parsePartyProfile(profile)).toMatchObject({ site, account: "atlas" });
    expect(parsePartyProfile(post)).toBeNull();
  }
  for (const url of [
    "https://x.com/i",
    "https://x.com/home",
    "https://x.com/i/lists/123",
    "https://instagram.com/p",
    "https://onlyfans.com/my/chats/chat/123",
    "https://onlyfans.com/my/collections/user-lists/purchased/posts/123",
    "https://pinterest.com/atlas/board",
    "https://name:secret@x.com/atlas",
    "https://x.com.example.org/atlas",
    "https://x.com:8123/atlas",
    "file:///atlas",
    "https://x.com//atlas",
  ])
    expect(parsePartyProfile(url)).toBeNull();
});

const task = (id: string, url: string, filePath: string, kind: Task["kind"] = "social-media"): Task => ({
  id,
  kind,
  parentId: null,
  input: { url, kind },
  priority: 0,
  groupKey: "fixture",
  status: "completed",
  prevStatus: "running",
  statusReason: null,
  enteredStatusAt: 3,
  attempt: 1,
  maxAttempts: 3,
  nextRetryAt: null,
  progress: { percent: 100, bytesDownloaded: null, bytesTotal: null, etaMs: null, speedBps: null, ticks: 0 },
  output: { filePath, size: 1, durationMs: null, sha256: null },
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 3,
});
const fixtureJson = S.fromJsonString(S.Unknown);
const callbacks = { members: () => [], subscription: () => null };

const fixture = Effect.fnUntraced(function* () {
  const files = yield* FileSystem;
  const paths = yield* Path;
  const userData = yield* files.makeTempDirectoryScoped({ prefix: "vidbee-party-sources-" });
  const json = Effect.fnUntraced(function* (directory: string, name: string, data: unknown) {
    yield* files.makeDirectory(paths.join(userData, directory), { recursive: true });
    const text = yield* S.encodeUnknownEffect(fixtureJson)(data);
    yield* files.writeFileString(paths.join(userData, directory, name), text);
  });
  const media = Effect.fnUntraced(function* (name: string, body = name) {
    const file = paths.join(userData, name);
    yield* files.writeFileString(file, body);
    return file;
  });
  return { files, paths, userData, json, media };
});

const social = (site: string, profileUrl: string, url: string, owner = "atlas", images = 1) => ({
  platform: site,
  profileUrl,
  owner,
  updatedAt: 1,
  categories: { media: { state: "complete", items: [{ id: "native", url, author: "river", images, videos: 0 }] } },
});
const instagram = (url: string) => ({
  inspectionId: "atlas",
  expiresAt: 1,
  complete: true,
  profile: { username: "atlas", profileUrl: "https://www.instagram.com/atlas/" },
  categories: [
    {
      category: "tagged",
      state: "ready",
      sourceCount: 1,
      assetCount: 2,
      items: [{ id: url, url, assetIds: ["101", "102"], assetCount: 2 }],
    },
  ],
  totalSourceCount: 1,
  totalAssetCount: 2,
});
const browser = (profileUrl: string) => ({
  profileUrl,
  username: "atlas",
  state: "complete",
  updatedAt: 1,
  pages: 1,
  items: [{ id: "42", postId: "123", category: "photos", state: "available" }],
});

const writeManifest = Effect.fnUntraced(function* (file: string, rows: readonly (readonly [string, string])[]) {
  yield* Effect.acquireUseRelease(
    Effect.try({ try: () => new Database(file), catch: () => "fixture-open" as const }),
    (db) =>
      Effect.try({
        try: () => {
          db.exec("CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT)");
          const insert = db.prepare("INSERT INTO assets (id, path) VALUES (?, ?)");
          for (const [id, path] of rows) insert.run(id, path);
        },
        catch: () => "fixture-write" as const,
      }),
    (db) =>
      Effect.sync(() => {
        db.close();
      })
  );
});

const summary = (manifestPath: string): NonNullable<NonNullable<Task["output"]>["collectionSummary"]> => ({
  posts: 1,
  images: 2,
  videos: 0,
  downloaded: 2,
  existing: 0,
  failed: 0,
  totalSize: 2,
  reason: "exhausted",
  manifestPath,
  startedAt: 1,
});

layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((it) => {
  it.effect("accepts direct member publishers without maps and rejects unrelated publication IDs", () =>
    Effect.gen(function* () {
      const { userData, media } = yield* fixture();
      const index = yield* loadPartySourceIndex({ userData });
      for (const [site, page, post, author, authorId] of [
        ["instagram", "https://www.instagram.com/p/Direct/", "Direct", "quartz", "123"],
        ["facebook", "https://www.facebook.com/photo/?fbid=112", "photo:112", null, "12345678"],
        ["tiktok", "https://www.tiktok.com/@quartz/video/456", "456", "quartz", "123"],
        ["vsco", "https://vsco.co/quartz/media/abc", "media:quartz:abc", "quartz", "123"],
      ] as const) {
        const path = yield* media(`${site}.jpg`);
        const receipt = {
          path,
          stamp: "stamp",
          site,
          post,
          page,
          author,
          authorId,
          native: null,
          member: "32",
          expected: 1,
        };
        const hint = parsePartyProfile(
          site === "vsco" ? "https://vsco.co/quartz/gallery" : "https://www.tiktok.com/@quartz"
        );
        const batch = { ...callbacks, knownProfiles: hint === null ? [] : [hint], tasks: [task(site, page, path)] };
        const read = (key: string) =>
          matchPartySourceTasks(index, { ...batch, publications: () => [{ ...receipt, post: key }] });
        const found = yield* read(post);
        expect(found.partial, site).toBe(false);
        expect(found.files).toEqual([
          expect.objectContaining({
            profile: expect.objectContaining({ site, account: author ?? authorId }),
            post,
            member: "32",
            path,
            reason: "publisher:task-output",
            uncertain: false,
          }),
        ]);
        const repeated = yield* read(post);
        expect(repeated).toEqual(found);
        const wrong = yield* read("OtherPost");
        expect(wrong.partial).toBe(true);
        expect(A.every(wrong.files, (row) => row.uncertain)).toBe(true);
      }
    })
  );
  it.effect(
    "attributes each category or multi-post member by publication without inferring an ordinal from its filename",
    () =>
      Effect.gen(function* () {
        const { userData, media } = yield* fixture();
        const index = yield* loadPartySourceIndex({ userData });
        for (const site of ["instagram", "tiktok"] as const) {
          const instagram = site === "instagram";
          const first = yield* media(`unrelated-name-${site}.jpg`);
          const second = yield* media(`other-name-${site}.jpg`);
          const account = instagram ? "https://www.instagram.com/quartz/" : "https://www.tiktok.com/@quartz";
          const page = (post: string) =>
            instagram ? `https://www.instagram.com/p/${post}/` : `${account}/photo/${post}`;
          const input = task(
            site,
            instagram ? `${account}posts/` : page("123"),
            first,
            instagram ? "instagram-profile-category" : "social-media"
          );
          if (input.output === null) return expect.unreachable("missing output");
          if (instagram) input.input.options = { sourceContext: { version: 1, site, account, listing: "posts" } };
          else input.output.collectionSummary = { ...summary("absent-manifest"), posts: 2 };
          input.output.fileCount = 2;
          const publications = A.map([first, second], (path, index) => {
            const post = index === 0 ? "123" : "456";
            return {
              path,
              site,
              page: page(post),
              post,
              member: index === 0 ? "22" : "11",
              stamp: "stamp",
              author: "quartz",
              authorId: "77",
              native: null,
              expected: 1,
            };
          });
          const result = yield* matchPartySourceTasks(index, {
            ...callbacks,
            tasks: [input],
            members: () => [second],
            publications: () => publications,
          });
          expect(result.partial, site).toBe(false);
          expect(result.files).toHaveLength(2);
          for (const { post, path, member } of publications)
            expect(result.files).toContainEqual(
              expect.objectContaining({
                post,
                path,
                member,
                uncertain: false,
                profile: expect.objectContaining({ site, account: "quartz" }),
              })
            );
        }
      })
  );
  it.effect("reads all fourteen family inventories and accepts only evidenced completed files", () =>
    Effect.gen(function* () {
      const { userData, media, json } = yield* fixture();
      const tasks: Task[] = [];
      for (const [site, profile, post] of cases) {
        const file = yield* media(`${site}.jpg`);
        const input = task(site, site === "fansly" ? "https://fansly.com/atlas/posts" : post, file);
        if (site === "instagram") {
          yield* json("instagram-profiles", "atlas.json", instagram(post));
        } else if (site === "onlyfans" || site === "fansly") {
          yield* json(`${site}-profiles`, "atlas.json", browser(profile));
          input.input.options = { onlyFansProfile: profile, onlyFansMediaId: "42" };
        } else {
          yield* json("social-profiles", `${site}.json`, social(site, profile, post));
        }
        tasks.push(input);
        tasks.push({ ...task(`failed-${site}`, post, file), status: "failed" });
      }
      const scan = yield* scanPartySources({ userData, tasks, ...callbacks });
      expect(scan.profiles).toHaveLength(14);
      expect(scan.posts).toHaveLength(14);
      expect(A.map(scan.posts, ({ profile, post }) => `${profile.site}:${post}`).sort()).toEqual(
        A.map(cases, ([site, , , post]) => `${site}:${post}`).sort()
      );
      expect(scan.files).toHaveLength(14);
      expect(A.every(scan.files, (file) => !file.uncertain)).toBe(true);
      expect(scan.partial).toBe(true);
      expect(scan.issues).toContainEqual({ kind: "coverage", reference: "instagram" });
      expect(
        O.getOrUndefined(A.findFirst(scan.posts, ({ profile }) => profile.site === "facebook"))?.author
      ).toBeUndefined();
      expect(O.getOrUndefined(A.findFirst(scan.posts, ({ profile }) => profile.site === "x"))?.author).toBe("river");
    })
  );

  it.effect("reuses a preloaded index and reads only the X and TikTok post prefixes", () =>
    Effect.gen(function* () {
      const { files, paths, userData, json, media } = yield* fixture();
      const a = yield* media("a.jpg", "A");
      const b = yield* media("b.jpg", "B");
      const z = yield* media("z.jpg", "Z");
      const manifest = paths.join(userData, "social.sqlite");
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", a],
        ["twitter:123:2:image", b],
        ["twitter:1234:1:image", z],
        ["tiktok:123:1:image", z],
      ]);
      const post = "https://x.com/river/status/123";
      yield* json("social-profiles", "1.json", social("x", "https://x.com/atlas", post, "atlas", 2));
      yield* json("social-profiles", "2.json", social("x", "https://x.com/river", post, "river", 2));
      const tikTokPost = "https://www.tiktok.com/@atlas/photo/123";
      yield* json("social-profiles", "3.json", social("tiktok", "https://www.tiktok.com/@atlas", tikTokPost));
      const index = yield* loadPartySourceIndex({ userData });
      expect(partySourceInventory({ index }).posts).toHaveLength(3);
      yield* json("social-profiles", "1.json", social("x", "https://x.com/river", post, "river", 2));
      yield* json("social-profiles", "2.json", social("x", "https://x.com/atlas", post, "atlas", 2));
      const reversed = yield* loadPartySourceIndex({ userData });
      yield* files.remove(paths.join(userData, "social-profiles"), { recursive: true });
      const x = task("x", "https://x.com/i/web/status/123", manifest);
      if (x.output !== null) x.output.collectionSummary = summary(manifest);
      const tiktok = task("tiktok", tikTokPost, manifest);
      if (tiktok.output !== null)
        tiktok.output.collectionSummary = { ...summary(manifest), images: 1, downloaded: 1, totalSize: 1 };
      const first = yield* matchPartySourceTasks(index, { tasks: [x], ...callbacks });
      const second = yield* matchPartySourceTasks(index, { tasks: [tiktok], ...callbacks });
      expect(first.partial).toBe(false);
      expect(A.map(first.files, (file) => [file.profile.account, file.path])).toEqual(
        expect.arrayContaining([
          ["atlas", a],
          ["atlas", b],
          ["river", a],
          ["river", b],
        ])
      );
      expect(first.files).toHaveLength(4);
      const reversedMatch = yield* matchPartySourceTasks(reversed, { tasks: [x], ...callbacks });
      expect(reversedMatch.files).toHaveLength(4);
      expect(reversedMatch.files).toEqual(expect.arrayContaining([...first.files]));
      expect(second.partial).toBe(false);
      expect(second.files).toMatchObject([{ path: z, member: "tiktok:123:1:image" }]);
      const bytes = yield* files.readFileString(b);
      expect(bytes).toBe("B");
    })
  );

  it.effect("limits Instagram carousel evidence to an exact output and successful member reports", () =>
    Effect.gen(function* () {
      const { files, userData, media, json } = yield* fixture();
      const post = "https://www.instagram.com/p/Recap/";
      yield* json("instagram-profiles", "atlas.json", instagram(post));
      const a = yield* media("2026-12-16_101.jpg");
      const b = yield* media("2026-12-16_102.jpg");
      yield* media("2026-12-16_103.jpg");
      const input = task("recap", post, a, "instagram-profile-category");
      input.input.options = {
        sourceContext: {
          version: 1,
          site: "instagram",
          account: "https://instagram.com/atlas",
          listing: "tagged",
          post,
        },
      };
      const old = yield* scanPartySources({ userData, tasks: [input], ...callbacks });
      expect(old.partial).toBe(true);
      expect(old.files).toMatchObject([{ path: a, member: "101", reason: "source-context:task-output" }]);
      const reported = yield* scanPartySources({ userData, tasks: [input], ...callbacks, members: () => [a, b, b] });
      expect(reported.partial).toBe(false);
      expect(reported.files).toMatchObject([
        { path: a, member: "101" },
        { path: b, member: "102" },
      ]);

      // Forget removes the report of an image. The queue still names it, so it is not missing.
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.memberPaths = [a, b];
      const forgotten = yield* scanPartySources({ userData, tasks: [input], ...callbacks });
      expect(forgotten.partial).toBe(false);
      expect(A.map(forgotten.files, ({ path }) => path)).toEqual([a]);
      yield* files.remove(b);
      expect((yield* scanPartySources({ userData, tasks: [input], ...callbacks })).partial).toBe(true);
      const category = task("category", "https://instagram.com/atlas/tagged/", a, "instagram-profile-category");
      category.input.options = {
        sourceContext: { version: 1, site: "instagram", account: "atlas", listing: "tagged" },
      };
      const categoryScan = yield* scanPartySources({ userData, tasks: [category], ...callbacks });
      expect(categoryScan.files).toMatchObject([{ path: a, post: "Recap", member: "101", uncertain: false }]);
    })
  );

  it.effect("uses a thread's paths to find their own posts even when a reply video is primary", () =>
    Effect.gen(function* () {
      const { userData, paths, json, media } = yield* fixture();
      const root = yield* media("root.jpg");
      const primary = yield* media("primary.mp4");
      const replyImage = yield* media("reply.jpg");
      const unrelated = yield* media("unrelated.jpg");
      const crossSite = yield* media("cross-site.jpg");
      const ambiguous = yield* media("ambiguous.jpg");
      const manifest = paths.join(userData, "thread.sqlite");
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", root],
        ["twitter:124:1:video", primary],
        ["twitter:124:2:image", replyImage],
        ["twitter:125:1:image", unrelated],
        ["tiktok:124:1:image", crossSite],
        ["twitter:124:3:image", ambiguous],
        ["twitter:125:2:image", ambiguous],
      ]);
      const rootUrl = "https://x.com/atlas/status/123";
      const replyUrl = "https://x.com/river/status/124";
      yield* json("social-profiles", "root.json", social("x", "https://x.com/atlas", rootUrl));
      yield* json("social-profiles", "reply.json", social("x", "https://x.com/river", replyUrl, "river", 2));
      yield* json(
        "social-profiles",
        "other.json",
        social("x", "https://x.com/river", "https://x.com/river/status/125", "river")
      );
      const index = yield* loadPartySourceIndex({ userData });
      const input = task("thread", "https://x.com/i/web/status/123", primary);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = { ...summary(manifest), posts: 2, videos: 1, downloaded: 3 };
      input.output.fileCount = 3;
      const full = yield* matchPartySourceTasks(index, {
        ...callbacks,
        tasks: [input],
        members: () => [primary, replyImage, root],
      });
      expect(full.partial).toBe(false);
      expect(
        A.map(full.files, ({ profile, post, path, member, uncertain }) => [
          profile.account,
          post,
          path,
          member,
          uncertain,
        ])
      ).toEqual([
        ["atlas", "123", root, "twitter:123:1:image", false],
        ["river", "124", primary, "twitter:124:1:video", false],
        ["river", "124", replyImage, "twitter:124:2:image", false],
      ]);
      const partial = yield* matchPartySourceTasks(index, {
        ...callbacks,
        tasks: [input],
        members: () => [root, crossSite, ambiguous],
      });
      expect(partial.partial).toBe(true);
      expect(A.map(partial.files, ({ post, path }) => [post, path])).toEqual([
        ["123", root],
        ["124", primary],
      ]);
      expect(partial.issues).toContainEqual({ kind: "coverage", reference: "thread" });
    })
  );

  it.effect("follows a post's files to another folder or name that the download list does not know", () =>
    Effect.gen(function* () {
      const { files, userData, paths, json, media } = yield* fixture();
      const manifest = paths.join(userData, "social.sqlite");
      const old = (name: string) => paths.join(userData, "before", name);
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", old("1.jpg")],
        ["twitter:123:2:image", old("2.jpg")],
        ["twitter:123:3:image", old("2.jpg")],
      ]);
      const url = "https://x.com/atlas/status/123";
      yield* json("social-profiles", "atlas.json", social("x", "https://x.com/atlas", url, "atlas", 2));
      const index = yield* loadPartySourceIndex({ userData });
      const first = yield* media("moved-1.jpg");
      const second = yield* media("moved-2.jpg");
      const other = yield* media("other.jpg");
      const input = task("moved", url, first);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = summary(manifest);
      input.output.fileCount = 2;
      const saved = [
        { path: first, post: "123", member: "twitter:123:1:image" },
        { path: second, post: "123", member: "twitter:123:2:image" },
      ];
      const scan = (batch: Partial<Parameters<typeof matchPartySourceTasks>[1]>) =>
        matchPartySourceTasks(index, { ...callbacks, tasks: [input], ...batch });

      const byMember = yield* scan({ located: () => saved });
      expect(byMember.issues).toEqual([]);
      expect(A.map(byMember.files, ({ path, member, reason }) => [path, member, reason])).toEqual([
        [first, "twitter:123:1:image", "listing-discovery:post-manifest"],
        [second, "twitter:123:2:image", "listing-discovery:post-manifest"],
      ]);
      // A download reports its files under its own member IDs.
      const byNumber = yield* scan({ members: () => [second] });
      expect(byNumber.partial).toBe(false);
      expect(A.map(byNumber.files, ({ path }) => path)).toEqual([first, second]);

      // Another post's file never stands in for a missing one.
      for (const located of [[], [{ path: other, post: "124", member: "twitter:124:1:image" }]]) {
        const missing = yield* scan({ located: () => located });
        expect(missing.issues).toContainEqual({ kind: "output", reference: "moved" });
        expect(A.map(missing.files, ({ path }) => path)).toEqual([first]);
      }
      yield* files.remove(second);
      const deleted = yield* scan({ located: () => saved });
      expect(deleted.issues).toContainEqual({ kind: "output", reference: "moved" });
      expect(A.map(deleted.files, ({ path }) => path)).toEqual([first]);
    })
  );

  it.effect("does not count a listed file as the new place of another one", () =>
    Effect.gen(function* () {
      const { userData, paths, json, media } = yield* fixture();
      const manifest = paths.join(userData, "social.sqlite");
      const kept = yield* media("kept.jpg");
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", kept],
        ["twitter:123:2:image", paths.join(userData, "deleted.jpg")],
      ]);
      const url = "https://x.com/atlas/status/123";
      yield* json("social-profiles", "atlas.json", social("x", "https://x.com/atlas", url, "atlas", 2));
      const index = yield* loadPartySourceIndex({ userData });
      const input = task("deleted", url, kept);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = summary(manifest);
      const scan = yield* matchPartySourceTasks(index, {
        ...callbacks,
        tasks: [input],
        members: () => [kept],
        located: () => [{ path: kept, post: "123", member: "twitter:123:1:image" }],
      });
      expect(scan.issues).toContainEqual({ kind: "output", reference: "deleted" });
      expect(scan.files).toMatchObject([{ path: kept, member: "twitter:123:1:image" }]);
    })
  );

  it.effect("leaves a listed file that the queue does not name to the download that saved it", () =>
    Effect.gen(function* () {
      const { userData, paths, json, media } = yield* fixture();
      const manifest = paths.join(userData, "social.sqlite");
      const image = yield* media("image.jpg");
      const video = yield* media("video.mp4");
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", image],
        ["twitter:123:2:video", video],
      ]);
      const url = "https://x.com/atlas/status/123";
      yield* json("social-profiles", "atlas.json", social("x", "https://x.com/atlas", url));
      const index = yield* loadPartySourceIndex({ userData });
      const input = task("images", url, image);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = { ...summary(manifest), images: 1, downloaded: 1 };
      input.output.memberPaths = [image];
      const scan = yield* matchPartySourceTasks(index, { ...callbacks, tasks: [input] });
      expect(scan.issues).toEqual([]);
      expect(A.map(scan.files, ({ path }) => path)).toEqual([image]);
    })
  );

  it.effect("counts the present place of a forgotten file only when the queue names it for this post", () =>
    Effect.gen(function* () {
      const { files, userData, paths, json, media } = yield* fixture();
      const manifest = paths.join(userData, "social.sqlite");
      const old = (name: string) => paths.join(userData, "before", name);
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", old("1.jpg")],
        ["twitter:123:2:image", old("2.jpg")],
      ]);
      const url = "https://x.com/atlas/status/123";
      yield* json("social-profiles", "atlas.json", social("x", "https://x.com/atlas", url, "atlas", 2));
      const index = yield* loadPartySourceIndex({ userData });
      const kept = yield* media("moved-1.jpg");
      const forgotten = yield* media("moved-2.jpg");
      const input = task("forgotten", url, kept);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = summary(manifest);
      const located = [{ path: kept, post: "123", member: "twitter:123:1:image" }];
      const scan = matchPartySourceTasks(index, { ...callbacks, tasks: [input], located: () => located });
      const missing = { kind: "output", reference: "forgotten" };
      expect((yield* scan).issues).toContainEqual(missing);

      input.output.memberPaths = [kept, forgotten];
      const followed = yield* scan;
      expect(followed.issues).toEqual([]);
      expect(A.map(followed.files, ({ path, reason }) => [path, reason])).toEqual([
        [kept, "listing-discovery:post-manifest"],
        [forgotten, "listing-discovery:post-manifest"],
      ]);

      // A thread also has files of other posts, and nothing tells which post this one belongs to.
      input.output.collectionSummary = { ...summary(manifest), posts: 2 };
      const thread = yield* scan;
      expect(thread.issues).toContainEqual(missing);
      expect(A.map(thread.files, ({ path }) => path)).toEqual([kept]);

      input.output.collectionSummary = summary(manifest);
      yield* files.remove(forgotten);
      expect((yield* scan).issues).toContainEqual(missing);
    })
  );

  it.effect("follows the moved files of a thread to their own posts", () =>
    Effect.gen(function* () {
      const { userData, paths, json, media } = yield* fixture();
      const manifest = paths.join(userData, "thread.sqlite");
      const old = (name: string) => paths.join(userData, "before", name);
      yield* writeManifest(manifest, [
        ["twitter:123:1:image", old("root.jpg")],
        ["twitter:124:1:video", old("reply.mp4")],
      ]);
      const rootUrl = "https://x.com/atlas/status/123";
      const replyUrl = "https://x.com/river/status/124";
      yield* json("social-profiles", "root.json", social("x", "https://x.com/atlas", rootUrl));
      yield* json("social-profiles", "reply.json", social("x", "https://x.com/river", replyUrl, "river"));
      const index = yield* loadPartySourceIndex({ userData });
      const root = yield* media("root.jpg");
      const reply = yield* media("reply.mp4");
      const input = task("thread", rootUrl, root);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = { ...summary(manifest), posts: 2 };
      input.output.fileCount = 2;
      const batch = { ...callbacks, tasks: [input], members: () => [reply] };
      const scan = yield* matchPartySourceTasks(index, {
        ...batch,
        located: () => [
          { path: root, post: "123", member: "twitter:123:1:image" },
          { path: reply, post: "124", member: "twitter:124:1:video" },
        ],
      });
      expect(scan.issues).toEqual([]);
      expect(A.map(scan.files, ({ post, path, member }) => [post, path, member])).toEqual([
        ["123", root, "twitter:123:1:image"],
        ["124", reply, "twitter:124:1:video"],
      ]);
      const unknown = yield* matchPartySourceTasks(index, batch);
      expect(unknown.partial).toBe(true);
      expect(unknown.files).toEqual([]);
    })
  );

  it.effect("withholds unscoped thread paths when the manifest is missing or unreadable", () =>
    Effect.gen(function* () {
      const { userData, paths, json, media } = yield* fixture();
      const root = yield* media("root.jpg");
      const primary = yield* media("primary.mp4");
      const corrupt = yield* media("corrupt.sqlite");
      const url = "https://x.com/atlas/status/123";
      yield* json("social-profiles", "root.json", social("x", "https://x.com/atlas", url));
      const index = yield* loadPartySourceIndex({ userData });
      const input = task("thread", url, primary);
      input.input.options = { socialMedia: { expandThreads: true } };
      if (input.output === null) return expect.unreachable("fixture task has no output");
      const batch = { ...callbacks, tasks: [input], members: () => [root, primary] };
      for (const manifest of [undefined, corrupt, paths.join(userData, "missing.sqlite")]) {
        if (manifest !== undefined) input.output.collectionSummary = { ...summary(manifest), posts: 2 };
        const scan = yield* matchPartySourceTasks(index, batch);
        expect(scan.files).toEqual([]);
        expect(scan.posts).toMatchObject([{ post: "123" }]);
        expect(scan.partial).toBe(true);
        expect(scan.issues).toContainEqual({ kind: "manifest", reference: "thread" });
      }
    })
  );

  it.effect("retains P1 reports for an ordinary X carousel without a readable manifest", () =>
    Effect.gen(function* () {
      const { userData, paths, json, media } = yield* fixture();
      const first = yield* media("first.jpg");
      const second = yield* media("second.jpg");
      const url = "https://x.com/atlas/status/123";
      yield* json("social-profiles", "atlas.json", social("x", "https://x.com/atlas", url, "atlas", 2));
      const index = yield* loadPartySourceIndex({ userData });
      const input = task("carousel", url, first);
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = summary(paths.join(userData, "missing.sqlite"));
      const scan = yield* matchPartySourceTasks(index, { ...callbacks, tasks: [input], members: () => [second] });
      expect(scan.files).toMatchObject([
        { post: "123", path: first, reason: "listing-discovery:task-output", uncertain: false },
        { post: "123", path: second, reason: "listing-discovery:reported-member", uncertain: false },
      ]);
      expect(scan.issues).toEqual([{ kind: "manifest", reference: "carousel" }]);
    })
  );

  it.effect("treats corrupt and unavailable evidence locally and marks author-only candidates uncertain", () =>
    Effect.gen(function* () {
      const { files, paths, userData, media } = yield* fixture();
      const profile = parsePartyProfile("https://www.threads.com/@atlas");
      if (profile === null) return expect.unreachable("invalid fixture profile");
      const file = yield* media("a.jpg");
      yield* files.makeDirectory(paths.join(userData, "social-profiles"));
      yield* files.writeFileString(paths.join(userData, "social-profiles", "bad.json"), "{");
      const input = task("thread", "https://threads.com/@atlas/post/Demo123", file);
      input.input.options = { sourceContext: { version: 2, site: "threads", account: "atlas" } };
      const unsupported = task("unrelated", "https://pinterest.com/pin/123/", file);
      const missing = task("missing", "https://threads.com/@atlas/post/Different", paths.join(userData, "gone.jpg"));
      const scan = yield* scanPartySources({
        userData,
        tasks: [input, unsupported, missing],
        ...callbacks,
        knownProfiles: [profile],
      });
      expect(scan.files).toMatchObject([{ path: file, uncertain: true, reason: "author-url:task-output" }]);
      expect(scan.partial).toBe(true);
      expect(scan.issues).toEqual(
        expect.arrayContaining([
          { kind: "inventory", reference: "social-profiles/bad.json" },
          { kind: "output", reference: "missing" },
        ])
      );
    })
  );

  it.effect("keeps subscription-only links uncertain and accepts independent same-site evidence", () =>
    Effect.gen(function* () {
      const { userData, json, media } = yield* fixture();
      const profile = parsePartyProfile("https://pinterest.com/atlas/");
      if (profile === null) return expect.unreachable("invalid fixture profile");
      const file = yield* media("p.jpg");
      const mappedFile = yield* media("mapped.jpg");
      const capturedFile = yield* media("captured.jpg");
      const selected = task("selected", "https://pinterest.com/pin/123/", file);
      selected.input.subscriptionId = "subscription";
      const directory = task("directory", "https://pinterest.com/pin/456/", userData);
      const mappedUrl = "https://pinterest.com/pin/789/";
      yield* json("social-profiles", "pins.json", social("pinterest", profile.url, mappedUrl));
      const mapped = task("mapped", mappedUrl, mappedFile);
      const captured = task("captured", "https://pinterest.com/pin/987/", capturedFile);
      captured.input.options = { sourceContext: { version: 1, site: "pinterest", account: profile.url } };
      const wrongSite = task("wrong-site", "https://facebook.com/photo/?fbid=123", file);
      const unknownSite = task("unknown-site", "https://example.com/source", file);
      const scan = yield* scanPartySources({
        userData,
        tasks: [selected, directory, mapped, captured, wrongSite, unknownSite],
        profiles: [profile],
        ...callbacks,
        subscription: (taskId, subscriptionId) => {
          if (taskId === "selected") expect(subscriptionId).toBe("subscription");
          return profile;
        },
      });
      expect(scan.files).toMatchObject([
        { path: file, post: "123", reason: "subscription:task-output", uncertain: true },
        { path: mappedFile, post: "789", reason: "listing-discovery:task-output", uncertain: false },
        { path: capturedFile, post: "987", reason: "source-context:task-output", uncertain: false },
      ]);
      expect(A.map(scan.posts, ({ post }) => post)).toEqual(["123", "456", "789", "987"]);
      expect(scan.partial).toBe(true);
    })
  );
  it.effect("resolves a captured native ID through its own listing", () =>
    Effect.gen(function* () {
      const { userData, media, json } = yield* fixture();
      const a = yield* media("fb.jpg");
      const profile = "https://facebook.com/atlas";
      yield* json("social-profiles", "fb.json", social("facebook", profile, "https://facebook.com/photo/?fbid=321"));
      const input = task("photo", `${profile}/photos`, a);
      input.input.options = {
        sourceContext: { version: 1, site: "facebook", account: profile, listing: "media", post: "native" },
      };
      const scan = yield* scanPartySources({ userData, tasks: [input], ...callbacks });
      expect(scan.files).toMatchObject([{ path: a, post: "photo:321", reason: "source-context:task-output" }]);
    })
  );
  it.effect("names a post's members only when a finished listing identified every asset", () =>
    Effect.gen(function* () {
      const { userData, json } = yield* fixture();
      const post = "https://www.instagram.com/p/Recap/";
      const members = Effect.fnUntraced(function* () {
        const index = yield* loadPartySourceIndex({ userData });
        return A.map(partySourceInventory({ index }).posts, (entry) => entry.members);
      });
      const inventory = instagram(post);
      yield* json("instagram-profiles", "atlas.json", inventory);
      const ready = yield* members();
      expect(ready).toEqual([["101", "102"]]);
      const [category] = inventory.categories;
      if (category === undefined) return;
      yield* json("instagram-profiles", "atlas.json", {
        ...inventory,
        categories: [{ ...category, state: "cancelled" }],
      });
      const cancelled = yield* members();
      expect(cancelled).toEqual([undefined]);
      const [item] = category.items;
      if (item === undefined) return;
      yield* json("instagram-profiles", "atlas.json", {
        ...inventory,
        categories: [{ ...category, items: [{ ...item, assetIds: ["101"] }] }],
      });
      const unidentified = yield* members();
      expect(unidentified).toEqual([undefined]);
      yield* json("instagram-profiles", "atlas.json", {});
      yield* json("onlyfans-profiles", "atlas.json", browser("https://onlyfans.com/atlas"));
      const browserMembers = yield* members();
      expect(browserMembers).toEqual([["42"]]);
    })
  );

  it.effect("scopes browser media IDs and checks the one-file browser JSON summary", () =>
    Effect.gen(function* () {
      const { userData, paths, media, json } = yield* fixture();
      const a = yield* media("a.jpg");
      const b = yield* media("b.jpg");
      const onlyfans = "https://onlyfans.com/atlas";
      const fansly = "https://fansly.com/atlas";
      yield* json("onlyfans-profiles", "atlas.json", browser(onlyfans));
      yield* json("fansly-profiles", "atlas.json", browser(fansly));
      yield* json(".", "a.jpg.manifest.json", { files: [a], posts: 1, images: 1, videos: 0 });
      const input = task("fansly", `${fansly}/posts`, a);
      input.input.options = { onlyFansProfile: fansly, onlyFansMediaId: "42" };
      if (input.output !== null) input.output.collectionSummary = summary(paths.join(userData, "a.jpg.manifest.json"));
      const wrongSite = task("wrong-site", "https://onlyfans.com/123/atlas", b);
      wrongSite.input.options = { onlyFansProfile: fansly, onlyFansMediaId: "42" };
      const sharedUrl = task("shared-url", `${fansly}/posts`, b);
      const scan = yield* scanPartySources({ userData, tasks: [input, wrongSite, sharedUrl], ...callbacks });
      expect(scan.files).toMatchObject([
        {
          profile: { site: "fansly" },
          post: "123",
          member: "42",
          reason: "browser-media-id:browser-manifest",
          path: a,
        },
      ]);
    })
  );

  it.effect("follows a browser image to another folder or name that its manifest does not know", () =>
    Effect.gen(function* () {
      const { files, userData, paths, media, json } = yield* fixture();
      const fansly = "https://fansly.com/atlas";
      yield* json("fansly-profiles", "atlas.json", browser(fansly));
      const index = yield* loadPartySourceIndex({ userData });
      const old = paths.join(userData, "a.jpg");
      const manifest = (...listed: readonly string[]) =>
        json(".", "a.jpg.manifest.json", { files: listed, posts: 1, images: 1, videos: 0 });
      const moved = yield* media("moved.jpg");
      const input = task("moved", `${fansly}/posts`, moved);
      input.input.options = { onlyFansProfile: fansly, onlyFansMediaId: "42" };
      if (input.output === null) return expect.unreachable("fixture task has no output");
      input.output.collectionSummary = summary(`${old}.manifest.json`);
      const scan = (path?: string) =>
        matchPartySourceTasks(index, {
          ...callbacks,
          tasks: [input],
          located: () => (path === undefined ? [] : [{ path, post: "123", member: "42" }]),
        });
      const followed = { path: moved, member: "42", reason: "browser-media-id:browser-manifest" };
      const unproven = { kind: "manifest", reference: "moved" };

      yield* manifest(old);
      const renamed = yield* scan();
      expect(renamed.issues).toEqual([]);
      expect(renamed.files).toMatchObject([followed]);

      // Another download took the first name, so only the library can tell the two apart.
      yield* media("a.jpg");
      expect((yield* scan()).issues).toEqual([unproven]);
      expect((yield* scan(old)).issues).toEqual([unproven]);
      const known = yield* scan(moved);
      expect(known.issues).toEqual([]);
      expect(known.files).toMatchObject([followed]);

      // The manifest has to name the file that it was written for.
      yield* manifest(moved);
      expect((yield* scan(moved)).issues).toEqual([unproven]);
      yield* manifest(old);
      yield* files.remove(old);
      yield* files.remove(moved);
      const deleted = yield* scan();
      expect(deleted.issues).toContainEqual({ kind: "output", reference: "moved" });
      expect(deleted.files).toEqual([]);
    })
  );

  it.effect("binds a numeric OnlyFans purchase route only through a unique saved creator identity", () =>
    Effect.gen(function* () {
      const { userData, json, media } = yield* fixture();
      const file = yield* media("purchased.jpg");
      const url = "https://onlyfans.com/my/collections/user-lists/purchased/posts/456";
      const purchased = {
        ...browser(url),
        username: "456",
        purchasedUserId: "456",
        purchasedRoute: "all",
        items: [
          { id: "42", postId: "123", category: "photos", state: "available" },
          { id: "42", postId: "999", category: "photos", state: "available" },
        ],
      };
      yield* json("onlyfans-profiles", "purchased-456-all.json", purchased);
      yield* json("onlyfans-profiles", "456.json", browser("https://onlyfans.com/atlas"));
      yield* json("fansly-profiles", "atlas.json", { ...browser("https://fansly.com/atlas"), linkedChatId: "456" });
      const input = task("purchase", `${url}#media=42`, file);
      input.input.options = {
        onlyFansProfile: url,
        onlyFansMediaId: "42",
        sourceContext: { version: 1, site: "onlyfans", account: url, listing: "all", post: "123", member: "42" },
      };
      const wrongRoute = task(
        "wrong-route",
        "https://onlyfans.com/my/collections/user-lists/purchased/posts/654#media=42",
        file
      );
      wrongRoute.input.options = input.input.options;
      const batch = { userData, ...callbacks, tasks: [input, wrongRoute] };
      const unresolved = yield* scanPartySources(batch);
      expect(unresolved.files).toEqual([]);
      expect(unresolved.issues).toContainEqual({
        kind: "coverage",
        reference: "onlyfans-profiles/purchased-456-all.json",
      });
      yield* json("onlyfans-profiles", "atlas.json", { ...browser("https://onlyfans.com/atlas"), linkedChatId: "456" });
      const resolved = yield* scanPartySources(batch);
      expect(resolved.partial).toBe(false);
      expect(resolved.files).toMatchObject([
        {
          profile: { site: "onlyfans", account: "atlas" },
          path: file,
          post: "123",
          listing: "purchased:456:all:photos",
          member: "42",
          reason: "browser-media-id:task-output",
          uncertain: false,
        },
      ]);
      yield* json("onlyfans-profiles", "river.json", {
        ...browser("https://onlyfans.com/river"),
        username: "river",
        linkedChatId: "456",
      });
      const conflicting = yield* scanPartySources(batch);
      expect(conflicting.files).toEqual([]);
      expect(conflicting.partial).toBe(true);
    })
  );
});
