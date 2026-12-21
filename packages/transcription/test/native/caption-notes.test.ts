import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import { parseCaptionCues } from "../../src/captions.js";

describe("caption NOTE handling", () => {
  it("drops NOTE comment blocks but keeps cue text that starts with Note", () => {
    const vtt = A.join(
      [
        "WEBVTT",
        "",
        "NOTE a comment block",
        "",
        "00:00:01.000 --> 00:00:02.000",
        "Hello",
        "",
        "00:00:02.000 --> 00:00:03.000",
        "Note that this matters",
        "",
        "00:00:03.000 --> 00:00:04.000",
        "first line",
        "NOTE second line",
      ],
      "\n"
    );
    expect(parseCaptionCues(vtt)).toEqual([
      { startMs: 1000, endMs: 2000, text: "Hello" },
      { startMs: 2000, endMs: 3000, text: "Note that this matters" },
      { startMs: 3000, endMs: 4000, text: "first line NOTE second line" },
    ]);
  });
});
