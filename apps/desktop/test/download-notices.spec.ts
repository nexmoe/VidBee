import { describe, expect, it } from "@effect/vitest";
import { pauseReason } from "@vidbee/downloader-core/DownloadFailure.model";
import * as A from "effect/Array";
import * as R from "effect/Record";
import * as Str from "effect/String";
import { noticeCopy } from "../src/renderer/src/components/download/DownloadNoticePresentation.model.js";
import { getDownloadErrorGuidance } from "../src/renderer/src/lib/DownloadGuidance.model.js";
import {
  dismissNotice,
  groupNotices,
  hasOpenNotice,
  indexFailures,
  isPausedRecord,
  parseDismissals,
  printDismissals,
} from "../src/renderer/src/lib/DownloadNotices.model.js";
import type { FailureIndex, NoticeDismissals, NoticeRecord } from "../src/renderer/src/lib/DownloadNotices.model.js";

const CHECK = "[vsco][error] ChallengeError: Cloudflare challenge (403 Forbidden) for 'https://vsco.co/a'";
const COOKIES = "ERROR: [Instagram] C1: login required";

const failed = (error: string, at: number, more: Partial<NoticeRecord> = {}): NoticeRecord => ({
  batchId: "one",
  completedAt: at,
  createdAt: 1,
  error,
  status: "error",
  url: `https://vsco.co/a/media/${at}`,
  ...more,
});

const waiting = (cause: string, more: Partial<NoticeRecord> = {}): NoticeRecord => ({
  batchId: "one",
  createdAt: 1,
  internalStatus: "paused",
  status: "pending",
  statusReason: pauseReason(cause),
  subStatus: "paused",
  url: "https://vsco.co/a/media/next",
  ...more,
});

const index = (records: ReadonlyArray<NoticeRecord>) => indexFailures({ records });

const show = (records: ReadonlyArray<NoticeRecord>, dismissed: NoticeDismissals = {}) =>
  groupNotices({ dismissed, index: index(records), records });

/** The index of posts that all stand under the header of one saved profile. */
const indexProfile = (records: ReadonlyArray<NoticeRecord>) =>
  indexFailures({ records, savedHeader: () => "saved-profile" });

describe("isPausedRecord", () => {
  it("follows the status of the queue after a resume", () => {
    expect(isPausedRecord({ status: "pending", subStatus: "paused", internalStatus: "paused" })).toBe(true);
    expect(isPausedRecord({ status: "pending", subStatus: "paused", internalStatus: "queued" })).toBe(false);
    expect(isPausedRecord({ status: "pending", subStatus: "paused" })).toBe(true);
    expect(isPausedRecord({ status: "downloading", subStatus: "paused", internalStatus: "paused" })).toBe(false);
  });
});

describe("groupNotices", () => {
  it("shows one notice for one cause, with the newest failure", () => {
    const { shown, waiting: hidden } = show([failed(CHECK, 20), failed(CHECK, 30), failed(CHECK, 10)]);
    expect(shown.length).toBe(1);
    expect(shown[0]).toMatchObject({
      cause: { kind: "browser-check", key: "browser-check" },
      detail: CHECK,
      failed: 3,
      latest: 30,
      paused: 0,
      url: "https://vsco.co/a/media/30",
    });
    expect(hidden).toEqual([]);
  });

  it("counts the waiting downloads with the failures that paused them", () => {
    const { shown } = show([failed(CHECK, 20), failed(CHECK, 30), waiting("browser-check"), waiting("browser-check")]);
    expect(shown.length).toBe(1);
    expect(shown[0]).toMatchObject({ failed: 2, paused: 2 });
  });

  it("puts the paused cause first, then the cause with the most failures", () => {
    const { shown } = show([
      failed("ERROR: Unable to download: HTTP Error 429: Too Many Requests", 1),
      failed(COOKIES, 2),
      failed(COOKIES, 3),
      waiting("browser-check"),
    ]);
    expect(A.map(shown, (notice) => notice.cause?.kind)).toEqual(["browser-check", "cookies", "rate-limit"]);
  });

  it("shows nothing for posts that are gone and for a header with one download", () => {
    expect(show([failed("ERROR: Video unavailable", 1), failed("HTTP Error 404: Not Found", 2)]).shown).toEqual([]);
    expect(show([failed(CHECK, 1)]).shown).toEqual([]);
  });

  it("joins the batches that share the header of a saved profile", () => {
    const records = [failed(COOKIES, 1), failed(COOKIES, 2, { batchId: "two" })];
    const { shown } = groupNotices({ dismissed: {}, index: indexProfile(records), records });
    expect(shown.length).toBe(1);
    expect(shown[0]?.failed).toBe(2);
    expect(A.map(shown[0]?.entries ?? [], (entry) => entry.group)).toEqual(["batch:one", "batch:two"]);
    expect(show(records).shown).toEqual([]);
  });

  it("leaves the conversions of a download out of its group", () => {
    const { shown } = show([failed(CHECK, 1), failed(CHECK, 2), failed(CHECK, 3, { parentId: "video" })]);
    expect(shown[0]).toMatchObject({ failed: 2, latest: 2 });
  });

  it("collects the failures that no shown notice can retry", () => {
    const strange = (word: string, at: number) => failed(`ERROR: The ${word} is broken`, at);
    const known = [failed(CHECK, 1), failed(CHECK, 2)];
    expect(show(known).uncovered).toEqual([]);
    const gone = failed("ERROR: Video unavailable", 3);
    expect(show([...known, gone]).uncovered).toEqual([gone]);
    expect(show([...known, strange("wheel", 3), strange("door", 4)]).uncovered.length).toBe(2);
    expect(show(known, { "batch:one browser-check": 2 }).uncovered.length).toBe(2);
    expect(show([failed("ERROR: Video unavailable", 3), failed("HTTP Error 410: Gone", 4)]).uncovered.length).toBe(2);
  });

  it("keeps the notice of a group while a filter hides its other rows", () => {
    const records = [failed(CHECK, 1), failed(CHECK, 2), waiting("browser-check")];
    const { shown } = groupNotices({ dismissed: {}, index: index(records), records: [failed(CHECK, 1)] });
    expect(shown[0]).toMatchObject({ failed: 2, paused: 1 });
  });

  it("joins several reasons without instructions, but not one that paused the group", () => {
    const strange = (word: string, at: number) => failed(`ERROR: The ${word} is broken`, at);
    const several = show([strange("wheel", 1), strange("door", 2), failed(CHECK, 3)]).shown;
    expect(A.map(several, (notice) => notice.cause?.kind)).toEqual(["browser-check", undefined]);
    expect(several[1]).toMatchObject({ cause: null, failed: 2, latest: 2 });

    const alone = show([strange("wheel", 1), failed(CHECK, 3)]).shown;
    expect(A.map(alone, (notice) => notice.cause?.kind)).toEqual(["browser-check", "other"]);

    const paused = show([strange("wheel", 1), strange("door", 2), waiting("other: error: the wheel is broken")]).shown;
    expect(paused[0]).toMatchObject({ cause: { kind: "other" }, failed: 1, paused: 1 });
    expect(paused[1]).toMatchObject({ cause: { kind: "other" }, failed: 1, paused: 0 });
  });
});

describe("dismissNotice", () => {
  const dismissFirst = (records: ReadonlyArray<NoticeRecord>, dismissed: NoticeDismissals = {}): NoticeDismissals => {
    const failures = index(records);
    const notice = groupNotices({ dismissed, index: failures, records }).shown[0];
    return notice === undefined ? dismissed : dismissNotice({ dismissed, index: failures, notice });
  };

  it("hides a notice until the cause makes another download fail", () => {
    const records = [failed(CHECK, 1), failed(CHECK, 2)];
    const dismissed = dismissFirst(records);
    expect(dismissed).toEqual({ "batch:one browser-check": 2 });
    expect(show(records, dismissed).shown).toEqual([]);
    expect(show([...records, failed(CHECK, 3)], dismissed).shown[0]?.failed).toBe(3);
    expect(show([...records, failed(COOKIES, 1)], dismissed).shown[0]?.cause?.kind).toBe("cookies");
  });

  it("keeps the paused downloads available for the header", () => {
    const records = [failed(CHECK, 1), failed(CHECK, 2), waiting("browser-check")];
    const { shown, waiting: hidden } = show(records, dismissFirst(records));
    expect(shown).toEqual([]);
    expect(hidden[0]).toMatchObject({ cause: { key: "browser-check" }, paused: 1 });
  });

  it("dismisses every reason of a joined notice and drops entries that left the list", () => {
    const records = [failed("ERROR: The wheel is broken", 4), failed("ERROR: The door is broken", 5)];
    const dismissed = dismissFirst(records, { "batch:old cookies": 9 });
    expect(dismissed).toEqual({
      "batch:one other: error: the door is broken": 5,
      "batch:one other: error: the wheel is broken": 4,
    });
    expect(show(records, dismissed).shown).toEqual([]);
  });

  it("survives the store", () => {
    const dismissed = { "batch:one cookies": 5 };
    expect(parseDismissals(printDismissals(dismissed))).toEqual(dismissed);
    expect(parseDismissals(null)).toEqual({});
    expect(parseDismissals("[1")).toEqual({});
    expect(parseDismissals('{"batch:one cookies":"soon"}')).toEqual({});
  });
});

describe("hasOpenNotice", () => {
  const open = (failures: FailureIndex, dismissed: NoticeDismissals = {}) =>
    hasOpenNotice({ dismissed, index: failures });

  it("needs a group with several downloads and a notice that nobody dismissed", () => {
    const group = index([failed(CHECK, 1), failed(CHECK, 2)]);
    expect(open(group)).toBe(true);
    expect(open(group, { "batch:one browser-check": 2 })).toBe(false);
    expect(open(index([failed(CHECK, 1)]))).toBe(false);
    expect(open(index([failed("ERROR: Video unavailable", 1), failed("HTTP Error 410: Gone", 2)]))).toBe(false);
  });

  it("agrees with the list about posts under the header of a saved profile", () => {
    const records = [failed(CHECK, 1), failed(CHECK, 2, { batchId: "two" })];
    expect(open(indexProfile(records))).toBe(true);
    expect(indexProfile(records).latestSingle).toBe(0);
    expect(open(index(records))).toBe(false);
    expect(index(records).latestSingle).toBe(2);
  });

  it("reports the newest failure outside such a group", () => {
    const single = { batchId: undefined, url: "https://example.com/v" };
    expect(index([failed(CHECK, 8), failed(CHECK, 9)]).latestSingle).toBe(0);
    expect(index([failed(CHECK, 8), failed(CHECK, 9), failed(CHECK, 5, single)]).latestSingle).toBe(5);
    expect(index([failed("ERROR: Video unavailable", 7)]).latestSingle).toBe(7);
    expect(index([{ createdAt: 3, status: "error", url: "https://example.com/v" }]).latestSingle).toBe(3);
  });
});

describe("noticeCopy", () => {
  const words: { readonly [key: string]: string } = {
    "downloadNotice.different": "Different reasons",
    "downloadNotice.paused": "Paused: {{reason}}",
    "downloadNotice.reason.browser-check": "{{site}} wants a check",
    "downloadNotice.reason.other": "The downloads keep failing",
    "downloadNotice.resumeDetail": "{{step}} Then resume.",
    "downloadNotice.retryDetail": "{{count}} failed. {{step}} Then retry.",
    "downloadNotice.seeEach": "{{count}} failed. See each.",
    "downloadNotice.step.browser-check": "Open {{site}} in {{browser}}.",
    "playlist.groupErrors": "{{count}} failed",
  };
  const t = (key: string, values: { readonly [name: string]: number | string }) =>
    A.reduce(R.toEntries(values), words[key] ?? key, (text, [name, value]) =>
      Str.replaceAll(`{{${name}}}`, `${value}`)(text)
    );
  const copies = (records: ReadonlyArray<NoticeRecord>) =>
    A.map(show(records).shown, (notice) => noticeCopy({ browser: "Chrome", notice, site: "VSCO", t }));
  const strange = (word: string, at: number) => failed(`ERROR: The ${word} is broken`, at);

  it("says how to fix a cause, then to resume the paused group or to retry in a running one", () => {
    const failures = [failed(CHECK, 1), failed(CHECK, 2)];
    expect(copies([...failures, waiting("browser-check")])).toEqual([
      { detail: "Open VSCO in Chrome. Then resume.", title: "Paused: VSCO wants a check" },
    ]);
    expect(copies(failures)).toEqual([
      { detail: "2 failed. Open VSCO in Chrome. Then retry.", title: "VSCO wants a check" },
    ]);
  });

  it("quotes a reason that VidBeep does not know", () => {
    const failures = [strange("wheel", 1), strange("wheel", 2)];
    expect(copies(failures)).toEqual([{ detail: "ERROR: The wheel is broken", title: "2 failed" }]);
    expect(copies([...failures, waiting("other: error: the wheel is broken")])).toEqual([
      { detail: "ERROR: The wheel is broken", title: "Paused: The downloads keep failing" },
    ]);
  });

  it("points to the list when there are several unknown reasons", () => {
    expect(copies([strange("wheel", 1), strange("door", 2)])).toEqual([
      { detail: "2 failed. See each.", title: "Different reasons" },
    ]);
  });
});

describe("the hint on a failed row", () => {
  it("explains the browser check of a site", () => {
    expect(getDownloadErrorGuidance(CHECK)).toContain("Open it in your browser");
    expect(getDownloadErrorGuidance("HTTP Error 403: Forbidden")).not.toContain("Open it in your browser");
  });
});
