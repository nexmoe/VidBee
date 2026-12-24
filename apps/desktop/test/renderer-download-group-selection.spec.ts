import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import { act } from "react";
import {
  deleteDownloadHistoryFiles,
  downloadHistoryGroupIds,
  downloadHistoryGroupSelection,
  downloadHistorySeveralFilesCount,
  downloadHistoryToggleGroup,
  runDownloadHistoryConfirmAction,
} from "../src/renderer/src/components/download/UnifiedDownloadHistoryPresentation.model.js";
import { bundleDownloadTsx, createParitySandbox, mountBundledStrict } from "./renderer-download-tsx-parity.harness.js";

const entry = "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx";
const item = (id: string, batchId: string | undefined, extra: Record<string, unknown> = {}) => ({
  id,
  batchId,
  batchTitle: batchId === undefined ? undefined : `@${batchId}`,
  createdAt: 1,
  downloadPath: "/downloads",
  entryType: "history",
  origin: "manual",
  status: "completed",
  title: id.toUpperCase(),
  url: `https://example.test/${id}`,
  ...extra,
});
const records = [
  item("a1", "ally"),
  item("a2", "ally", { status: "cancelled" }),
  item("a3", "ally", { fileCount: 18 }),
  item("a4", "ally", { entryType: "active", status: "downloading" }),
  item("m1", "mida"),
  item("q1", "queued", { entryType: "active", status: "pending" }),
  item("s1", undefined),
];

const pick = (root: ParentNode, selector: string): HTMLElement => {
  const node = root.querySelector<HTMLElement>(selector);
  assert.ok(node, `missing ${selector}`);
  return node;
};
const group = (document: Document, id: string) => pick(document, `[data-download-group-id="${id}"]`);
const boxState = (document: Document, id: string) =>
  pick(group(document, id), '[role="checkbox"]').getAttribute("aria-checked");
const settle = (action: () => void) =>
  act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
const mountHistory = async (drive: (document: Document) => Promise<void>) =>
  mountBundledStrict(
    await bundleDownloadTsx(entry, "port"),
    "UnifiedDownloadHistory",
    {},
    createParitySandbox({ records, settings: { browserForCookies: "chromium:Default", cookiesPath: "/tmp/cookies" } }),
    drive,
    entry
  );
// The component runs in its own VM context, so copy its arrays before comparing.
const removedIds = (trace: readonly unknown[]): unknown =>
  trace.flatMap((event) => (Array.isArray(event) && event[0] === "ipc-remove" ? [Array.from(event[1])] : []));

it("group ids cover collapsed and nested members but not active downloads", () => {
  const groups = downloadHistoryGroupIds(
    [
      ["a", { groupId: "g" }],
      ["running", { groupId: "g" }],
      ["b", { groupId: "g#post:p" }],
      ["c", { groupId: "g#post:p" }],
      ["single", { groupId: null }],
      ["busy", { groupId: "h" }],
    ],
    ["a", "b", "c", "single"]
  );
  assert.deepEqual(Option.getOrNull(MutableHashMap.get(groups, "g")), ["a", "b", "c"]);
  assert.deepEqual(Option.getOrNull(MutableHashMap.get(groups, "g#post:p")), ["b", "c"]);
  assert.equal(MutableHashMap.has(groups, "h"), false);
});

it("toggling a group completes a partial selection and clears only its own members", () => {
  assert.equal(downloadHistoryGroupSelection(["a", "b"], new Set(["x"])), "none");
  assert.equal(downloadHistoryGroupSelection(["a", "b"], new Set(["x", "a"])), "some");
  assert.equal(downloadHistoryGroupSelection(["a", "b"], new Set(["x", "a", "b"])), "all");
  assert.deepEqual(downloadHistoryToggleGroup(new Set(["x", "a"]), ["a", "b"]), ["x", "a", "b"]);
  assert.deepEqual(downloadHistoryToggleGroup(new Set(["x", "a", "b"]), ["a", "b"]), ["x"]);
});

const removal = Effect.fnUntraced(function* (alsoDeleteFiles: boolean) {
  const calls: unknown[] = [];
  const lists: Record<string, ReadonlyArray<string> | undefined> = {
    three: ["/x/1", "/x/2", "/x/3"],
    capped: ["/y/1"],
  };
  yield* runDownloadHistoryConfirmAction({
    confirmAction: { type: "delete-selected", ids: ["one", "three", "capped", "lost"] },
    alsoDeleteFiles,
    historyRecords: [
      { id: "one" },
      { id: "three", fileCount: 3 },
      { id: "capped", fileCount: 4 },
      { id: "lost", fileCount: 2 },
      { id: "unselected", fileCount: 9 },
    ],
    removeHistoryItems: (ids) => Effect.sync(() => void calls.push(["remove", ids.length])),
    removeHistoryByPlaylist: () => Effect.void,
    removeHistoryRecords: () => undefined,
    removeHistoryRecordsByPlaylist: () => undefined,
    deleteHistoryFiles: (rows) => Effect.sync(() => void calls.push(["single", rows.map((row) => row.id)])),
    readMemberPaths: (id) =>
      Effect.suspend(() => {
        calls.push(["read", id]);
        return Effect.succeed(lists[id]);
      }),
    deleteMemberFile: (filePath) =>
      Effect.sync(() => {
        calls.push(["file", filePath]);
        return filePath !== "/x/2";
      }),
    onPruneSelected: () => undefined,
    t: (key, opts) => `${key}:${JSON.stringify(opts)}`,
    toast: { success: () => undefined, error: (message) => calls.push(["error", message]) },
    logError: () => undefined,
  });
  return calls;
});

it.effect("removal reads exact file lists first, then deletes every listed file", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* removal(true), [
      ["read", "three"],
      ["read", "capped"],
      ["read", "lost"],
      ["read", "unselected"],
      ["remove", 4],
      ["single", ["one"]],
      ["file", "/x/1"],
      ["file", "/x/2"],
      ["file", "/x/3"],
      ["file", "/y/1"],
      // One refused, three past the recorded list and two with no recorded list.
      ["error", 'history.filesNotDeleted:{"count":6}'],
    ]);
  })
);

type Row = Parameters<typeof runDownloadHistoryConfirmAction>[0]["historyRecords"][number];
/** Remove rows with their files and return what was deleted and reported. */
const removeWithFiles = Effect.fnUntraced(function* (
  ids: readonly string[],
  rows: readonly Row[],
  lists: Record<string, readonly string[]> = {},
  active: readonly Row[] = []
) {
  const deleted: string[] = [];
  const messages: string[] = [];
  let removed = false;
  const exit = yield* Effect.exit(
    runDownloadHistoryConfirmAction({
      confirmAction: { type: "delete-selected", ids: [...ids] },
      alsoDeleteFiles: true,
      historyRecords: rows,
      activeRecords: active,
      removeHistoryItems: () => Effect.sync(() => void (removed = true)),
      removeHistoryByPlaylist: () => Effect.void,
      removeHistoryRecords: () => undefined,
      removeHistoryRecordsByPlaylist: () => undefined,
      deleteHistoryFiles: (records, keeps) =>
        deleteDownloadHistoryFiles({
          records,
          downloadPath: "/d",
          keeps,
          paths: (record) => [record.filePath ?? `/d/${record.title}.mp4`],
          remove: (paths) => Effect.sync(() => deleted.push(...paths) > 0),
          warn: () => undefined,
        }),
      readMemberPaths: (id) => (id === "unreadable" ? Effect.die("unreadable") : Effect.succeed(lists[id])),
      deleteMemberFile: (path) => Effect.sync(() => deleted.push(path) > 0),
      onPruneSelected: () => undefined,
      t: (key, opts) => `${key}:${opts?.count}`,
      toast: {
        success: () => undefined,
        error: (message) => messages.push(message),
        info: (message) => messages.push(message),
      },
      logError: () => undefined,
    })
  );
  return { deleted, messages, removed, ok: exit._tag === "Success" };
});
const historyRow = (id: string, row: Partial<Row> = {}): Row => ({ id, entryType: "history", title: id, ...row });

it.effect("removal keeps files that another item also records", () =>
  Effect.gen(function* () {
    // Restoring a gallery leaves two items with the same files. Disks may ignore letter case.
    const rows = [
      historyRow("old", { fileCount: 3 }),
      historyRow("restored", { fileCount: 2 }),
      historyRow("post", { filePath: "/g/3.jpg" }),
    ];
    const lists = { old: ["/g/1.jpg", "/g/2.jpg", "/g/3.jpg"], restored: ["/g/1.jpg", "/G/2.JPG"] };
    assert.deepEqual(yield* removeWithFiles(["old"], rows, lists), {
      deleted: [],
      messages: ["history.filesKept:3"],
      removed: true,
      ok: true,
    });
    assert.deepEqual((yield* removeWithFiles(["post"], rows, lists)).deleted, [], "a single file is protected too");
    const all = yield* removeWithFiles(["old", "restored", "post"], rows, lists);
    assert.deepEqual([...new Set(all.deleted.map((path) => path.toLowerCase()))].sort(), [
      "/g/1.jpg",
      "/g/2.jpg",
      "/g/3.jpg",
    ]);
  })
);

it.effect("removal keeps files that an incomplete list or a running download may use", () =>
  Effect.gen(function* () {
    const link = "https://example.test/post";
    const rows = [
      historyRow("inside", { filePath: "/big/9.jpg" }),
      historyRow("beside", { filePath: "/bigger/9.jpg" }),
      historyRow("big", { fileCount: 500, outputDirectory: "/big/" }),
      historyRow("again", { filePath: "/x/1.jpg", url: link }),
    ];
    const result = yield* removeWithFiles(["inside", "beside", "again"], rows, { big: ["/big/1.jpg"] }, [
      { id: "running", url: link },
    ]);
    assert.deepEqual(result.deleted, ["/bigger/9.jpg"]);
    assert.deepEqual(result.messages, ["history.filesKept:2"]);
  })
);

it.effect("removal never guesses the file of a failed or cancelled item", () =>
  Effect.gen(function* () {
    const rows = [
      historyRow("failed", { status: "error", title: "Clip" }),
      historyRow("cancelled", { status: "cancelled", title: "Clip" }),
      historyRow("partial", { status: "error", filePath: "/d/partial.mp4" }),
      historyRow("older", { status: "completed", title: "Older" }),
    ];
    const result = yield* removeWithFiles(["failed", "cancelled", "partial", "older"], rows);
    assert.deepEqual(result.deleted, ["/d/partial.mp4", "/d/Older.mp4"]);
  })
);

it.effect("removal changes nothing when a file list cannot be read", () =>
  Effect.gen(function* () {
    const rows = [historyRow("one", { filePath: "/d/one.mp4" }), historyRow("unreadable", { fileCount: 2 })];
    for (const ids of [["one"], ["one", "unreadable"]]) {
      assert.deepEqual(yield* removeWithFiles(ids, rows), { deleted: [], messages: [], removed: false, ok: false });
    }
  })
);

it.effect("removal leaves every file alone unless deletion is ticked", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* removal(false), [["remove", 4]]);
    assert.equal(downloadHistorySeveralFilesCount([{ fileCount: 18 }, { fileCount: 1 }, {}]), 18);
    assert.equal(downloadHistorySeveralFilesCount([{ fileCount: 500 }]), 256, "an item records at most 256 files");
  })
);

it("a collapsed group's checkbox selects and removes its finished items", async () => {
  const { trace } = await mountHistory(async (document) => {
    assert.equal(document.querySelector('[data-download-id="a1"]'), null, "the group starts collapsed");
    assert.equal(document.querySelector('[data-download-group-id="queued"]'), null, "active-only groups have none");
    await settle(() => pick(group(document, "ally"), '[role="checkbox"]').click());
    assert.equal(boxState(document, "ally"), "true");
    assert.equal(boxState(document, "mida"), "false");
    assert.equal(document.querySelector('[data-download-id="a1"]'), null, "selecting does not expand");
    await settle(() => pick(document, '[data-testid="download-selection-delete"]').click());
    assert.doesNotMatch(document.body.textContent ?? "", /history\.multiFileDeleteCount/);
    const files = pick(document, '[data-ui-stub=DialogContent] [role="checkbox"]');
    assert.equal(files.getAttribute("aria-checked"), "false", "files stay on disk by default");
    assert.match(document.body.textContent ?? "", /history\.confirmDeleteSelectedDescription/);
    await settle(() => files.click());
    assert.match(document.body.textContent ?? "", /history\.multiFileDeleteCount/);
    assert.match(document.body.textContent ?? "", /history\.confirmDeleteSelectedFilesDescription/);
    assert.doesNotMatch(document.body.textContent ?? "", /history\.confirmDeleteSelectedDescription/);
    await settle(() => files.click());
    const footer = pick(document, "[data-ui-stub=DialogFooter]");
    await settle(() => pick(footer, "button:last-of-type").click());
  });
  assert.deepEqual(removedIds(trace), [["a1", "a2", "a3"]]);
}, 180_000);

it("a header click expands, Ctrl+click selects and a single deselected row shows a mixed group", async () => {
  await mountHistory(async (document) => {
    const header = () => pick(group(document, "ally"), "button[aria-expanded]");
    await settle(() => header().dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    assert.equal(boxState(document, "ally"), "true");
    assert.equal(header().getAttribute("aria-expanded"), "false");
    await settle(() => header().click());
    assert.equal(header().getAttribute("aria-expanded"), "true");
    assert.equal(boxState(document, "ally"), "true");
    await settle(() =>
      pick(document, '[data-download-id="a1"]').dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }))
    );
    assert.equal(boxState(document, "ally"), "indeterminate");
  });
}, 180_000);

it("right-clicking a header selects that group and keeps a wider selection that includes it", async () => {
  await mountHistory(async (document) => {
    const menu = (id: string) =>
      settle(() => group(document, id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
    await menu("ally");
    assert.deepEqual([boxState(document, "ally"), boxState(document, "mida")], ["true", "false"]);
    await settle(() => pick(group(document, "mida"), '[role="checkbox"]').click());
    await menu("ally");
    assert.deepEqual([boxState(document, "ally"), boxState(document, "mida")], ["true", "true"]);
    await settle(() => pick(group(document, "mida"), '[role="checkbox"]').click());
    await menu("mida");
    assert.deepEqual([boxState(document, "ally"), boxState(document, "mida")], ["false", "true"]);
  });
}, 180_000);

it("offers the party link for selected downloads that have or will have a file", async () => {
  await mountHistory(async (document) => {
    const button = () => document.querySelector('[data-testid="download-selection-link-party"]');
    const menuItem = (root: ParentNode) =>
      [...root.querySelectorAll('[data-ui-stub="ContextMenuItem"]')].find((node) =>
        node.textContent?.includes("partyMedia.link")
      );
    assert.equal(button(), null);
    await settle(() => pick(group(document, "ally"), '[role="checkbox"]').click());
    assert.ok(button());
    const item = menuItem(document);
    assert.ok(item);
    assert.equal(item.hasAttribute("disabled"), false);
    await settle(() => pick(group(document, "ally"), "button[aria-expanded]").click());
    for (const id of ["a1", "a3"])
      await settle(() =>
        pick(document, `[data-download-id="${id}"]`).dispatchEvent(
          new MouseEvent("click", { bubbles: true, ctrlKey: true })
        )
      );
    // Only the cancelled item is left.
    assert.equal(boxState(document, "ally"), "indeterminate");
    assert.equal(button(), null);
  });
}, 180_000);
