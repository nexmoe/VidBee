import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { classify, parseRetryAfter, sanitizeOutput } from "../src/classifier/index.js";
import { downloadIdentity } from "../src/download-identity.js";
import { transition } from "../src/fsm/index.js";
import { EMPTY_PROGRESS } from "../src/types.js";
import { hashRawArgs, sha256 } from "../src/util/sha256.js";
import type { Task } from "../src/types.js";

function task(): Task {
  return {
    id: "pure",
    kind: "video",
    parentId: null,
    input: { url: "https://example.com/video", kind: "video" },
    status: "queued",
    prevStatus: null,
    statusReason: null,
    attempt: 0,
    maxAttempts: 3,
    nextRetryAt: null,
    priority: 10,
    groupKey: "default",
    progress: { ...EMPTY_PROGRESS },
    output: null,
    lastError: null,
    pid: null,
    pidStartedAt: null,
    createdAt: 1,
    updatedAt: 1,
    enteredStatusAt: 1,
  };
}

describe("pure kernel", () => {
  it("matches SHA-256 vectors, multi-block UTF-8 and the historical argument format", () => {
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
    expect(hashRawArgs(undefined)).toBe("sha256:none");
    expect(hashRawArgs([])).toBe("sha256:none");
    expect(hashRawArgs(["a", "b"])).toBe(`sha256:${sha256("a b")}`);
    expect(
      sha256(
        A.join(
          A.makeBy(1000, () => "é"),
          ""
        )
      )
    ).toBe("75628d88c411e2c7a3e1cbb3f0eb5498e51455875142fedd62677987cdecf107");
  });
  it("returns illegal transitions as data and stamps only the supplied time", () => {
    const original = task();
    const illegal = transition(original, "completed", { trigger: "finalize-success", now: 42 });
    expect(Result.isFailure(illegal)).toBe(true);
    if (Result.isFailure(illegal))
      expect(illegal.failure.legacyMessage).toBe("IllegalTransition: queued -> completed (finalize-success)");
    const dispatched = transition(original, "running", { trigger: "dispatch", now: 42 });
    expect(Result.isSuccess(dispatched)).toBe(true);
    if (Result.isSuccess(dispatched)) {
      expect(dispatched.success.updatedAt).toBe(42);
      expect(dispatched.success.input.options?.startedAt).toBe(42);
      expect(dispatched.success.attempt).toBe(1);
    }
    expect(original.status).toBe("queued");
  });
  it("computes header deadlines against explicit time and preserves redaction", () => {
    expect(parseRetryAfter("Tue, 14 Nov 2023 22:14:05 GMT", 1700000000000)).toBe(45000);
    expect(classify({ stderr: "HTTP Error 429\nRetry-After: 9", retryAfterHeader: "0" }, 0).suggestedRetryAfterMs).toBe(
      0
    );
    expect(sanitizeOutput("Cookie: secret\ntoken=hidden")).toBe("Cookie: <redacted>\ntoken: <redacted>");
  });
  it("hides the user name and password of an address and keeps its host", () => {
    A.forEach(
      [
        ["ERROR: Failed to parse: http://alice:s3cret@127.0.0.1:99999", "http://<redacted>@127.0.0.1:99999"],
        ["http://alice:s3cr/et@127.0.0.1:99999", "http://<redacted>@127.0.0.1:99999"],
        ["http://alice:s3cr#et@127.0.0.1:99999", "http://<redacted>@127.0.0.1:99999"],
        ["http://alice:s3cr?et@127.0.0.1:99999", "http://<redacted>@127.0.0.1:99999"],
        ["http://alice:s3cr@et@127.0.0.1:99999", "http://<redacted>@127.0.0.1:99999"],
        ["http://alice:s3@cr/et@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice:s3cr?x=et@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice:s3cr/@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice:/s3cr/@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice:!?s3cr/@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice@corp.example:s3cr/@media.example.test/", "http://<redacted>@media.example.test/"],
        ["http://alice:12/s3cret@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice:s3'cret@media.example.test/clip.mp4", "http://<redacted>@media.example.test/clip.mp4"],
        ["http://alice@corp.example:s3cr/et@media.example.test/", "http://<redacted>@media.example.test/"],
        ["https://alice:s3cret@media.example.test:8443/@user/1", "https://<redacted>@media.example.test:8443/@user/1"],
        ["https://alice:s3cret@host.example/x?u=a@b.example", "https://<redacted>@host.example/x?u=a@b.example"],
        [
          "https://alice:s3cret@cloud.example/remote.php/dav/files/bob@corp.example/clip.mp4",
          "https://<redacted>@cloud.example/remote.php/dav/files/bob@corp.example/clip.mp4",
        ],
        [
          "https://alice:s3cret@cloud.example:8443/files/me@home/clip.mp4",
          "https://<redacted>@cloud.example:8443/files/me@home/clip.mp4",
        ],
        ["http://alice:s3cret@media.example/path/logo@2x.png", "http://<redacted>@media.example/path/logo@2x.png"],
        ["https://alice@media.example.test/clip.mp4", "https://<redacted>@media.example.test/clip.mp4"],
        ["socks5h://alice:s3cret@[::1]:1080/", "socks5h://<redacted>@[::1]:1080/"],
        [
          "http://alice:s3cret@one.example,http://alice:s3cret@two.example",
          "http://<redacted>@one.example,http://<redacted>@two.example",
        ],
        [
          "https://web.example/save/http://alice:s3cret@old.example/x",
          "https://web.example/save/http://<redacted>@old.example/x",
        ],
        [
          "https://web.example/?to=http%3A%2F%2Falice%3As3cret%40old.example%2Fx",
          "https://web.example/?to=http%3A%2F%2F<redacted>%40old.example%2Fx",
        ],
        [
          "https://web.example/?to=http%253A%252F%252Falice%253As3cret%2540old.example",
          "https://web.example/?to=http%253A%252F%252F<redacted>%2540old.example",
        ],
        // A password can hold signs that were encoded once more than the address around them.
        [
          "https://web.example/login?next=https%3A%2F%2Falice%3As3cr%252Fet%40old.example%2Fclip.mp4",
          "https://web.example/login?next=https%3A%2F%2F<redacted>%40old.example%2Fclip.mp4",
        ],
        [
          "https://web.example/login?next=https%3A%2F%2Falice%3As3cr%2523et%40old.example%2Fclip.mp4",
          "https://web.example/login?next=https%3A%2F%2F<redacted>%40old.example%2Fclip.mp4",
        ],
        [
          "https://web.example/login?next=https%3A%2F%2Falice%2540corp%3As3cret%40old.example%2Fclip.mp4",
          "https://web.example/login?next=https%3A%2F%2F<redacted>%40old.example%2Fclip.mp4",
        ],
        [
          "https://web.example/a?b=https%253A%252F%252Falice%253As3cr%25252Fet%2540old.example%252Fclip.mp4",
          "https://web.example/a?b=https%253A%252F%252F<redacted>%2540old.example%252Fclip.mp4",
        ],
        // Some programs leave "/", ":" or "@" as they are.
        ["/login?next=http%3A//alice%3As3cret%40old.example/x", "/login?next=http%3A//<redacted>%40old.example/x"],
        ["/login?next=http://alice%3As3cret%40old.example/x", "/login?next=http://<redacted>%40old.example/x"],
        ["?next=http:%2F%2Falice:s3cret@old.example%2Fx", "?next=http:%2F%2F<redacted>@old.example%2Fx"],
        ["?next=http%3A%2F%2Falice:s3cret@old.example%2Fx", "?next=http%3A%2F%2F<redacted>@old.example%2Fx"],
        ["?next=http%3A//alice:s3cret@old.example/x", "?next=http%3A//<redacted>@old.example/x"],
        // A mistyped address has one slash or three.
        [
          'Invalid proxy url "http:/alice:s3cret@127.0.0.1:8080": no authority',
          'Invalid proxy url "http:/<redacted>@127.0.0.1:8080": no authority',
        ],
        ["Invalid URL 'http:///alice:s3cret@127.0.0.1:1/x'", "Invalid URL 'http:///<redacted>@127.0.0.1:1/x'"],
        ["socks5:/alice:s3cret@proxy.example:1080", "socks5:/<redacted>@proxy.example:1080"],
        ["?u=socks5h%3A%2F%3As3cret%40%5B%3A%3A1%5D", "?u=socks5h%3A%2F<redacted>%40%5B%3A%3A1%5D"],
        ["?b=1&url=https%3a%2f%2f%2f%3as3%24x%2a%40old.example", "?b=1&url=https%3a%2f%2f%2f<redacted>%40old.example"],
      ] as const,
      ([raw, expected]) => {
        const safe = sanitizeOutput(raw);
        expect(Str.endsWith(expected)(safe), `${raw} -> ${safe}`).toBe(true);
        expect(safe).not.toMatch(/alice|s3|cr|et@/);
        // A stored log is redacted again when a tool returns it.
        expect(sanitizeOutput(safe)).toBe(safe);
      }
    );
  });
  it("hides a password that a download tool prints without its address", () => {
    A.forEach(
      [
        [
          "ERROR: Failed to parse: 'alice:s3cr' is not a valid host or port",
          "ERROR: Failed to parse: '<redacted>' is not a valid host or port",
        ],
        [
          "can't open: 'alice:s3cr' is not a valid host or port",
          "can't open: '<redacted>' is not a valid host or port",
        ],
        [
          'Failed to parse: "alice:s3\'cr" is not a valid host or port',
          "Failed to parse: '<redacted>' is not a valid host or port",
        ],
        ["Host 'alice:s3%cr' contains invalid character '%'", "Host '<redacted>' contains invalid character '%'"],
        [
          "ERROR: Port could not be cast to integer value as 's3cr'",
          "ERROR: Port could not be cast to integer value as '<redacted>'",
        ],
        ["nonnumeric port: 's3cr'", "nonnumeric port: '<redacted>'"],
        ["[generic] alice:s3cret@127.0.0: Downloading webpage", "[generic] <redacted>@127.0.0: Downloading webpage"],
        [
          "ERROR: [generic] et@127.0.0: Unable to download webpage",
          "ERROR: [generic] <redacted>@127.0.0: Unable to download webpage",
        ],
        [
          "[info] alice:s3cret@127.0.0: Downloading 1 format(s): 0",
          "[info] <redacted>@127.0.0: Downloading 1 format(s): 0",
        ],
      ] as const,
      ([raw, safe]) => {
        expect(sanitizeOutput(raw)).toBe(safe);
        expect(sanitizeOutput(safe)).toBe(safe);
      }
    );
  });
  it("hides signatures, sessions and keys in queries, also in an encoded address", () => {
    A.forEach(
      [
        ["https://cdn.example/a?sig=hush&n=1", "https://cdn.example/a?sig: <redacted>&n=1"],
        ["https://cdn.example/a?n=1&X-Amz-Signature=hush", "https://cdn.example/a?n=1&X-Amz-Signature: <redacted>"],
        [
          "https://cdn.example/a?Policy=hush&Signature=hush&Key-Pair-Id=hush",
          "https://cdn.example/a?Policy: <redacted>&Signature: <redacted>&Key-Pair-Id: <redacted>",
        ],
        [
          "a?sessionid=hush&session_id=hush&access_token=hush",
          "a?sessionid: <redacted>&session_id: <redacted>&access_token: <redacted>",
        ],
        ["a?auth=hush&api_key=hush&apikey=hush", "a?auth: <redacted>&api_key: <redacted>&apikey: <redacted>"],
        ["a?to=b%3Ftoken%3Dhush%26n%3D1&m=2", "a?to=b%3Ftoken: <redacted>%26n%3D1&m=2"],
        [
          "a?to=b%3Fn%3D1%26sig%3Dhush%2526hush%26password%3Dhush",
          "a?to=b%3Fn%3D1%26sig: <redacted>%26password: <redacted>",
        ],
        [
          "a?to=b%253Fclient_secret%253Dhush%2526auth%253Dhush%26n%3D1",
          "a?to=b%253Fclient_secret: <redacted>%2526auth: <redacted>%26n%3D1",
        ],
      ] as const,
      ([raw, safe]) => {
        expect(sanitizeOutput(raw)).toBe(safe);
        expect(sanitizeOutput(safe)).toBe(safe);
      }
    );
  });
  it("leaves handles, e-mail addresses, ports, paths and times readable", () => {
    A.forEach(
      [
        "https://www.tiktok.com/@user/video/1",
        "https://www.youtube.com/@handle",
        "https://host:8080/@user/1",
        "https://medium.com/p/x?u=a@b.example",
        "https://host.example:8443/p/x?n=1&u=a@b.example",
        "https://cdn.example/logo@2x.png",
        "http://nas.local:8080/clips/logo@2x.mp4",
        "https://cloud.example:8443/remote.php/dav/files/bob@corp.example/clip.mp4",
        "https://web.example/?to=https%3A%2F%2Fweb.example%2Fa%3Fb%3Dhttps%253A%252F%252Fwww.tiktok.com%252F%2540user",
        "http://127.0.0.1:8080/logo@2x.png http://localhost:4873/react@19 http://[::1]:8080/a@b",
        "https://web.example/?to=https%3A%2F%2Fwww.youtube.com%2F%40handle",
        "https://web.example/?to=https%3A//www.youtube.com/%40handle https://web.example/?to=https%3A//host%3A8443/@user",
        "http:/www.tiktok.com/@user https:///www.tiktok.com/@user/video/1",
        "?to=https%3A%2Fwww.tiktok.com%2F%40user ?to=https%3A%2F%2F%2Fwww.tiktok.com%2F%40user",
        "Write to a@b.example or mailto:a@b.example before 10:30.",
        "file:///C:/Users/me@home/clip.mp4 file://C:/Users/me@home/clip.mp4",
        "[download] C:\\Users\\me@home\\clip.mp4 has already been downloaded",
        "[generic] Extracting URL: https://www.tiktok.com/@user/video/1",
        "[info] a@b.example has 2 formats",
        "ERROR: Failed to parse: 'bad host' is not a valid host or port",
        "ERROR: Failed to parse: '127.0.0.1:99999' is not a valid host or port",
        "design=new&n=1 policy=new auth=none a?tokens=2",
      ],
      (text) => expect(sanitizeOutput(text)).toBe(text)
    );
  });
  it("redacts a very long line without delay", () => {
    A.forEach(
      [
        "://a:a",
        "://a:a@",
        "://a:a/@",
        "a",
        "@",
        "/@",
        "a@",
        "?a=",
        "?a",
        "&a=a@",
        "'",
        "'a:a",
        "\"'",
        "\\'",
        "' is not a valid host or port",
        "[generic] ",
        "[info] a",
        "%3A%2F%2Fa",
        "%253A%252F%252Fa%25",
        "%3A%2F%2Fa%253A%252F%252Fa%25253A%25252F%25252Fa",
        "%3A//a",
        ":%2F%2Fa:",
        "%2F",
        "http%3A%2Fa",
        "http:/a:",
        ":/",
        "25",
        "%25",
        "token%",
        "token%3Da",
        "%26sig%3D",
        "sig",
        "session-",
        "cookie:",
        "--cookies ",
      ],
      (part) => {
        const long = Str.repeat(Math.ceil(200_000 / part.length))(part);
        A.forEach(["", "://a:a/", "%3A%2F%2F", "token%"], (start) => {
          const begin = performance.now();
          sanitizeOutput(start + long);
          expect(performance.now() - begin, `${start}(${part})*`).toBeLessThan(1000);
        });
      }
    );
  }, 60_000);
  it("hides a password in a log that has to be cut", () => {
    const address = "https://alice:s3cret@cloud.example/clip.mp4";
    A.forEach(A.range(0, address.length), (cut) => {
      const stderr = `${address}\nERROR: ${Str.repeat(8192 - 8 - cut)("x")}`;
      const { rawMessage } = classify({ stderr, exitCode: 1 }, 0);
      expect(rawMessage).not.toMatch(/s3cret|3cret|cret|ret@/);
    });
  });
  it("classifies a hidden private Instagram story as a sign-in problem", () => {
    const stderr =
      "[instagram][error] Private profile: the Instagram account in your cookies does not follow fixture, " +
      "so Instagram hides its stories.";
    expect(classify({ stderr, exitCode: 4 }, 0).category).toBe("auth-required");
  });
  it("keeps normalized media identity and option distinctions", () => {
    const base = { kind: "video" as const, url: "https://youtu.be/example?utm_source=share" };
    expect(downloadIdentity(base)).toBe(downloadIdentity({ ...base, url: "https://www.youtube.com/watch?v=example" }));
    expect(downloadIdentity({ ...base, options: { format: "22" } })).not.toBe(downloadIdentity(base));
    expect(downloadIdentity({ ...base, url: "file:///video" })).toBeNull();
  });
});
