import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import {
  causeFromKey,
  emptyStreak,
  failureCause,
  failureGroup,
  failureLine,
  pausedCauseKey,
  pauseReason,
  streakAfterFailure,
} from "../src/DownloadFailure.model.js";

const kind = (text: string) => Option.match(failureCause(text), { onNone: () => null, onSome: (cause) => cause.kind });
const key = (text: string) => Option.match(failureCause(text), { onNone: () => null, onSome: (cause) => cause.key });

describe("failureCause", () => {
  it.each([
    ["[vsco][error] ChallengeError: Cloudflare challenge (403 Forbidden) for 'https://vsco.co/a'", "browser-check"],
    ["ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies", "cookies"],
    ["ERROR: [youtube] abc: Sign in to confirm your age", "cookies"],
    ["ERROR: unable to download video data: HTTP Error 403: Forbidden", "cookies"],
    ["[instagram][error] AuthRequired: 'login' needed", "cookies"],
    ["ERROR: HTTP Error 429: Too Many Requests", "rate-limit"],
    ["ERROR: The uploader has not made this video available. It is not available in your country", "region"],
    ["ERROR: Unable to download webpage: [Errno -2] Name or service not known", "network"],
    ["read ECONNRESET", "network"],
    ["OSError: [Errno 28] No space left on device", "disk-full"],
    ["PermissionError: [Errno 13] Permission denied: '/data/a.mp4'", "folder-access"],
    ["ERROR: ffmpeg not found. Please install or provide the path", "tool"],
    ["ERROR: The site answered with nonsense", "other"],
  ])("names the shared cause of %s", (text, expected) => {
    expect(kind(text)).toBe(expected);
  });

  it.each([
    "ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader",
    "ERROR: [youtube] abc: Private video. Sign in if you've been granted access to this video",
    "ERROR: [youtube] abc: Join this channel to get access to members-only content like this video",
    "[tiktok][error] NotFoundError: Requested post could not be found",
    "ERROR: Unable to download webpage: HTTP Error 404: Not Found",
    "",
    "   \n ",
  ])("does not count an error of one post: %s", (text) => {
    expect(Option.isNone(failureCause(text))).toBe(true);
  });

  it("returns none without text", () => {
    expect(Option.isNone(failureCause(undefined))).toBe(true);
    expect(Option.isNone(failureCause(null))).toBe(true);
  });

  it("prefers the error line over an earlier warning", () => {
    const text = "WARNING: HTTP Error 429: Too Many Requests. Retrying\nERROR: [youtube] a1: Video unavailable\n";
    expect(failureLine(text)).toBe("ERROR: [youtube] a1: Video unavailable");
    expect(kind(text)).toBe(null);
  });

  it("gives an unknown error of two posts one key", () => {
    const first = key("ERROR: [site] a1b2: Cannot parse 'one' at https://example.com/a?x=1 after 3 tries");
    expect(first).toBe("other: error: [site] cannot parse at after tries");
    expect(key("ERROR: [site] zzzz: Cannot parse 'two' at https://example.com/b after 11 tries")).toBe(first);
    expect(key("ERROR: [site] zzzz: Cannot read the answer")).not.toBe(first);
    expect(causeFromKey(first ?? "").kind).toBe("other");
  });
});

describe("pause reason", () => {
  it("keeps the cause and leaves other reasons alone", () => {
    expect(pausedCauseKey(pauseReason("browser-check"))).toBe("browser-check");
    expect(pausedCauseKey("user")).toBe(null);
    expect(pausedCauseKey(null)).toBe(null);
    expect(causeFromKey("browser-check")).toEqual({ kind: "browser-check", key: "browser-check" });
  });
});

describe("failureGroup", () => {
  it.each([
    [{ url: "https://vsco.co/a/media/1", batchId: "b1", playlistId: "p1" }, "batch:b1"],
    [{ url: "https://youtube.com/watch?v=1", playlistId: "p1" }, "playlist:p1"],
    [{ url: "https://onlyfans.com/123/Creator" }, "creator:onlyfans:creator"],
    [{ url: "https://onlyfans.com/my/chats/chat/42" }, "creator:onlyfans:chat:42"],
    [
      { url: "https://onlyfans.com/my/collections/user-lists/purchased/posts/7?postType=photos#media=12" },
      "creator:onlyfans:purchased:7",
    ],
    [{ url: "https://onlyfans.com/my/collections/user-lists/purchased" }, null],
    [{ url: "https://www.fansly.com/Creator/posts" }, "creator:fansly:creator"],
    [{ url: "https://fansly.com/post/12" }, null],
    [{ url: "https://youtube.com/watch?v=1" }, null],
    [{ url: "not an address" }, null],
  ])("groups %j as %s", (member, expected) => {
    expect(failureGroup(member)).toBe(expected);
  });
});

describe("streakAfterFailure", () => {
  const cookies = causeFromKey("cookies");
  const network = causeFromKey("network");

  it("trips at the fifth failure in a row with one cause", () => {
    let streak = emptyStreak;
    for (let count = 1; count <= 4; count++) streak = streakAfterFailure(streak, cookies);
    expect(streak).toEqual({ key: "cookies", count: 4, tripped: null });
    expect(streakAfterFailure(streak, cookies)).toEqual({ key: "cookies", count: 5, tripped: "cookies" });
  });

  it("starts again with another cause and keeps the cause of a stopped group", () => {
    const four = { key: "cookies", count: 4, tripped: null };
    expect(streakAfterFailure(four, network)).toEqual({ key: "network", count: 1, tripped: null });
    expect(streakAfterFailure({ key: "cookies", count: 5, tripped: "cookies" }, network).tripped).toBe("cookies");
  });
});
