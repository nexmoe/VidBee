import { expect, it } from "@effect/vitest";
import { TaskInput } from "@vidbee/task-queue/Task.model";
import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import { GalleryDlTaskOptions, YtDlpTaskOptions } from "../src/ExecutorOptions.model.js";
import { readSourceContext, sourceContextOptions } from "../src/SourceContext.model.js";

const observed = {
  version: 1,
  site: "x",
  account: "https://x.com/fixture",
  listing: "tweets",
  post: "42",
  member: "43",
};

it("reads the supported source independently and projects only source evidence", () => {
  expect(readSourceContext({ ...observed, partyId: "private", cookie: "private" })).toEqual(observed);
  expect(readSourceContext({ version: 1, site: "instagram", account: "https://instagram.com/fixture/" })).toEqual({
    version: 1,
    site: "instagram",
    account: "https://instagram.com/fixture/",
  });
  expect(sourceContextOptions({ ...observed, account: "https://x.com/fixture?signature=x" })).toEqual({});
  expect(sourceContextOptions({ ...observed, account: "https://fixture:secret@x.com/fixture" })).toEqual({});
});

it.effect(
  "round trips legacy, malformed and future inputs without coupling attribution to replay",
  Effect.fnUntraced(function* () {
    const json = S.fromJsonString(TaskInput);
    const encode = S.encodeEffect(json);
    const decode = S.decodeUnknownEffect(json);
    const readYtDlp = S.decodeUnknownEffect(YtDlpTaskOptions);
    const readGallery = S.decodeUnknownEffect(GalleryDlTaskOptions);
    for (const options of [
      { type: "video" },
      { type: "video", sourceContext: observed },
      { type: "video", sourceContext: { version: 1, site: "x", account: [] } },
      { type: "video", sourceContext: { version: 2, future: { extra: true } } },
    ]) {
      const input = { kind: "video", url: "https://fixture.invalid/post", options } as const;
      const encoded = yield* encode(input);
      const replayed = yield* decode(encoded);
      const ytDlp = yield* readYtDlp(options);
      const gallery = yield* readGallery(options);
      expect(replayed).toEqual(input);
      expect(ytDlp).toEqual(options);
      expect(gallery).toEqual(options);
      expect(readSourceContext("sourceContext" in options ? options.sourceContext : undefined)).toEqual(
        "sourceContext" in options && options.sourceContext === observed ? observed : undefined
      );
    }
  })
);
