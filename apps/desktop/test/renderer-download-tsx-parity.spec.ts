import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import React, { act } from "react";
import { defaultRecords, mountParityPair, normalizeMarkup } from "./renderer-download-tsx-parity.harness.js";
import type { MountResult } from "./renderer-download-tsx-parity.harness.js";

const target = (document: Document, selector: string, text?: string): HTMLElement => {
  const node = [...document.querySelectorAll<HTMLElement>(selector)].find(
    (node) => text === undefined || node.textContent?.includes(text)
  );
  assert.ok(node, `missing target ${selector} ${text ?? ""}: ${document.body.textContent}`);
  assert.equal(node.hasAttribute("disabled"), false, `disabled target ${selector}`);
  assert.notEqual(node.getAttribute("aria-disabled"), "true");
  return node;
};
const step = async (document: Document, trace: unknown[], label: string, action: () => void) => {
  await act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  trace.push(["after", label, normalizeMarkup(document.querySelector("#parity-root")?.innerHTML ?? "")]);
};
const record =
  (name: string) =>
  (...args: unknown[]) => {
    const host = globalThis as { __downloadParity?: { trace: unknown[] } };
    assert.ok(host.__downloadParity);
    host.__downloadParity.trace.push([
      "callback",
      name,
      ...args.map((arg) =>
        typeof arg === "object" && arg !== null && "nativeEvent" in arg
          ? {
              type: Reflect.get(arg, "type"),
              defaultPrevented: Reflect.get(arg, "defaultPrevented"),
              button: Reflect.get(arg, "button"),
              ctrlKey: Reflect.get(arg, "ctrlKey"),
              metaKey: Reflect.get(arg, "metaKey"),
              shiftKey: Reflect.get(arg, "shiftKey"),
              altKey: Reflect.get(arg, "altKey"),
              propagationStopped: Reflect.apply(Reflect.get(arg, "isPropagationStopped"), arg, []),
            }
          : arg
      ),
    ]);
  };
const TSX_ROWS: Array<{
  entry: string;
  export: string;
  props?: Record<string, unknown>;
  interactive?: boolean;
}> = [
  { entry: "apps/desktop/src/renderer/src/pages/Home.tsx", export: "Home", props: {} },
  {
    entry: "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    export: "UnifiedDownloadHistory",
    props: {
      onOpenCookiesSettings: () => undefined,
      onOpenSettings: () => undefined,
      onOpenSupportedSites: () => undefined,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
    export: "DownloadSelectionContextMenuItems",
    props: {
      records: [
        {
          id: "h1",
          entryType: "history",
          url: "https://example.test/a",
          status: "error",
          title: "A",
          origin: "manual",
        },
      ],
      onAddToPlaylist: () => undefined,
      onDelete: () => undefined,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx",
    export: "CookiesSetupPanel",
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    export: "CookiesSetupDialog",
    props: { open: true, onClose: () => undefined },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/AgentTaskIndicator.tsx",
    export: "AgentTaskIndicator",
    props: {
      tasks: [{ id: "t1", status: "running", title: "fixture", threadId: "thread-1", promptId: "prompt" }],
      aiSnapshot: { providers: [], prompts: [{ name: "prompt", label: "Prompt" }] },
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx",
    export: "DownloadTroubleshootButton",
    props: { taskId: "fixture" },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadParseErrorBanner.tsx",
    export: "DownloadParseErrorBanner",
    props: { title: "fixture", error: "Sign in to confirm your age", showFeedback: false },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/playlist/PlaylistPreviewCard.tsx",
    export: "PlaylistPreviewCard",
    props: { playlist: { entryCount: 2, title: "fixture" }, entries: [{ index: 0 }, { index: 1 }] },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadRecordContextMenuItems.tsx",
    export: "DownloadRecordContextMenuItems",
    props: { record: { id: "h1", url: "https://example.test/a" }, showAddToPlaylist: true },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadHistoryVirtualList.tsx",
    export: "DownloadHistoryVirtualList",
    props: {
      model: {
        rows: [
          {
            kind: "task",
            key: "h1",
            depth: 0,
            record: {
              id: "h1",
              entryType: "history",
              url: "https://example.test/a",
              title: "A",
              status: "completed",
              origin: "manual",
            },
          },
        ],
        locations: new Map(),
        rowIndexById: new Map([["h1", 0]]),
        matchingIds: new Set(["h1"]),
        contextIds: new Set(),
      },
      expandPlaylist: () => undefined,
      isPlaylistExpanded: () => false,
      listRef: { current: null },
      onSelectIds: () => undefined,
      onTogglePlaylist: () => undefined,
      onToggleSelect: () => undefined,
      prefixRef: { current: null },
      selectedIds: new Set(["h1"]),
      selectionActive: true,
      viewport: null,
    },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadTaskTree.tsx",
    export: "DownloadTaskTree",
    props: {
      download: {
        id: "h1",
        entryType: "history",
        url: "https://example.test/a",
        title: "A",
        status: "completed",
        origin: "manual",
      },
      matchingIds: new Set(["h1"]),
      selectedIds: new Set(),
      selectionActive: false,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/PlaylistDownloadGroup.tsx",
    export: "PlaylistDownloadGroup",
    props: {
      groupId: "g1",
      expanded: true,
      title: "fixture playlist",
      totalCount: 1,
      records: [
        {
          id: "h1",
          entryType: "history",
          url: "https://example.test/a",
          title: "A",
          status: "completed",
          origin: "manual",
          batchId: "g1",
        },
      ],
      onToggle: () => undefined,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/PlaylistDownload.tsx",
    export: "PlaylistDownload",
    props: {
      playlistPreviewLoading: false,
      playlistPreviewError: null,
      playlistInfo: { title: "fixture", entryCount: 1, entries: [{ id: "e1", index: 1, title: "entry" }] },
      playlistBusy: false,
      selectedPlaylistEntries: [{ id: "e1", index: 1, title: "entry" }],
      selectedEntryIds: new Set(["e1"]),
      downloadType: "video",
      downloadTypeId: "video-panel",
      containerSelect: null,
      startIndex: "1",
      endIndex: "1",
      advancedOptionsOpen: false,
      setSelectedEntryIds: () => undefined,
      setStartIndex: () => undefined,
      setEndIndex: () => undefined,
      setDownloadType: () => undefined,
      onAdvancedOpenChange: () => undefined,
    },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/SingleVideoDownload.tsx",
    export: "SingleVideoDownload",
    props: {
      loading: false,
      error: null,
      videoInfo: { id: "v1", title: "fixture", thumbnail: "", formats: [] },
      state: {
        title: "fixture",
        activeTab: "video",
        selectedVideoFormat: "",
        selectedAudioFormat: "",
        customDownloadPath: "",
        startTime: "",
        endTime: "",
      },
      onStateChange: () => undefined,
    },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/video/AdvancedOptions.tsx",
    export: "AdvancedOptions",
    props: {
      startTime: "",
      endTime: "",
      downloadSubs: true,
      onStartTimeChange: () => undefined,
      onEndTimeChange: () => undefined,
      onDownloadSubsChange: () => undefined,
      showAccordion: true,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/settings/ExtensionCookieSources.tsx",
    export: "ExtensionCookieSources",
    props: {
      connection: {
        sources: [{ id: "a", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] }],
      },
      onOrderChange: record("order-change"),
    },
    interactive: false,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/ui/remote-image.tsx",
    export: "RemoteImage",
    props: { src: "https://example.test/thumb", alt: "fixture" },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/ui/response.tsx",
    export: "Response",
    props: { children: "fixture paragraph" },
  },
];

/** Only Error.stack names generated bundle paths; all other error data is retained. */
const normalizeObservation = (value: unknown): unknown => {
  if (value instanceof Error) {
    const details = Object.fromEntries(Object.entries(value).map(([key, part]) => [key, normalizeObservation(part)]));
    return {
      ...details,
      name: value.name,
      message: value.message,
      ...(value.cause === undefined ? {} : { cause: normalizeObservation(value.cause) }),
    };
  }
  if (Array.isArray(value)) return value.map(normalizeObservation);
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, normalizeObservation(part)]));
  return value;
};
const normalizeTrace = (trace: unknown[]): unknown => normalizeObservation(trace);

/**
 * Deliberate markup additions made after the f28d553c base. Each entry rewrites the base
 * expectation by exactly the added markup, so every other byte stays pinned to the base.
 */
const pinnedAdditions: ReadonlyArray<{
  readonly since: string;
  readonly reason: string;
  readonly apply: (markup: string) => string;
}> = [
  {
    // 2026-12-05 (fix/media-kind-ui): the queue progress bar gains a visible title that also
    // prefixes its accessible label.
    since: "2026-12-05",
    reason: "queue progress bar title",
    apply: (markup) =>
      markup
        .replace(
          /(<p class="truncate text-muted-foreground text-xs">)(download\.queueProgress:)/g,
          '$1<span class="font-medium text-foreground">download.queueTitle</span> · $2'
        )
        .replace(/aria-label="(download\.queueProgress:)/g, 'aria-label="download.queueTitle: $1'),
  },
  {
    // 2026-12-25 (download-failure-notices): paused downloads are not active, so the active count stands apart from
    // the finished one. No record of these scenarios is paused.
    since: "2026-12-25",
    reason: "queue label names the active downloads on their own",
    apply: (markup) =>
      markup.replace(
        /download\.queueProgress:\{([^}]*),("|&quot;)active\2:(\d+)\}/g,
        "download.queueProgress:{$1} · download.queueActive:{$2active$2:$3}"
      ),
  },
  {
    since: "2026-12-16",
    reason: "history removal explains retention of indexed Parties evidence",
    apply: (markup) =>
      markup.replace(
        '<div data-ui-stub="DialogDescription">history.confirmDeleteSelectedDescription:{"count":2}</div></div>',
        '<div data-ui-stub="DialogDescription">history.confirmDeleteSelectedDescription:{"count":2}</div><p class="text-muted-foreground text-sm">partyAccounts.historyNotice</p></div>'
      ),
  },
];

const withPinnedAdditions = (markup: string): string =>
  pinnedAdditions.reduce((current, addition) => addition.apply(current), markup);

/**
 * 2026-12-24 (feat/party-media-links): menus and the selection toolbar gain one action that links media to a party.
 * Its state depends on the records, which the base markup does not show, so the exact action is left out here.
 * renderer-download-group-selection.spec.ts checks where it appears and when it is enabled.
 */
const partyLinkActions = [
  /<div data-ui-stub="ContextMenuItem"(?: disabled="")?><span data-lucide="UsersRound" aria-hidden="true" class="size-4"><\/span>partyMedia\.link<\/div>/g,
  /<div data-ui-stub="Tooltip"><div data-ui-stub="TooltipTrigger"><button data-ui-stub="Button" aria-label="partyMedia\.link" [^>]*><span data-lucide="UsersRound"><\/span><\/button><\/div><div data-ui-stub="TooltipContent" side="top">partyMedia\.link<\/div><\/div>/g,
];
const withoutPartyLink = (value: unknown): unknown => {
  if (typeof value === "string") return partyLinkActions.reduce((markup, action) => markup.replace(action, ""), value);
  if (Array.isArray(value)) return value.map(withoutPartyLink);
  return value;
};

/** Apply the pinned additions to the markup snapshots a legacy trace records. */
const pinTraceMarkup = (value: unknown): unknown => {
  if (typeof value === "string") return withPinnedAdditions(value);
  if (Array.isArray(value)) return value.map(pinTraceMarkup);
  return value;
};

const assertPair = (legacy: MountResult, port: MountResult, label: string) => {
  assert.ok(typeof legacy.markup === "string", `${label}: legacy markup`);
  assert.ok(typeof port.markup === "string", `${label}: port markup`);
  assert.ok(!legacy.markup.includes("Something went wrong!") && !port.markup.includes("Something went wrong!"));
  const actual = String(withoutPartyLink(normalizeMarkup(port.markup)));
  const expected = withPinnedAdditions(normalizeMarkup(legacy.markup));
  if (actual !== expected) {
    let index = 0;
    while (actual[index] === expected[index] && index < actual.length) index++;
    assert.fail(
      label +
        " markup at " +
        index +
        " actual=" +
        actual.slice(index, index + 220) +
        " expected=" +
        expected.slice(index, index + 220)
    );
  }
  assert.deepEqual(
    structuredClone(withoutPartyLink(normalizeTrace(port.trace))),
    structuredClone(pinTraceMarkup(normalizeTrace(legacy.trace))),
    `${label}: traces`
  );
};

const interactionSeed = {
  records: defaultRecords,
  settings: { browserForCookies: "chromium:Default", cookiesPath: "/tmp/cookies" },
};

it("interaction: cookies dialog cancel closes without retry", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    "CookiesSetupDialog",
    {},
    async (document, trace) => {
      const cancel = target(document, "button", "download.cookiesSetupDone");
      await step(document, trace, "done", () => cancel.click());
    },
    {
      ...interactionSeed,
      cookieSetupRequest: { downloadId: "h2", url: "https://example.test/b", reason: "cookies" },
    }
  );
  assertPair(pair.legacy, pair.port, "cookies-cancel");
  const sawRetry = (trace: unknown[]) => trace.some((entry) => Array.isArray(entry) && entry[0] === "ipc-retry");
  assert.equal(sawRetry(pair.legacy.trace), false);
  assert.equal(sawRetry(pair.port.trace), false);
}, 180_000);

it("interaction: cookies dialog accept retries download", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    "CookiesSetupDialog",
    {},
    async (document, trace) => {
      const retry = target(document, "button", "download.cookiesSetupRetry");
      await step(document, trace, "retry", () => retry.click());
    },
    {
      ...interactionSeed,
      cookieSetupRequest: { downloadId: "h2", url: "https://example.test/b", reason: "cookies" },
    }
  );
  assertPair(pair.legacy, pair.port, "cookies-accept");
  const sawRetry = (trace: unknown[]) => trace.some((entry) => Array.isArray(entry) && entry[0] === "ipc-retry");
  assert.equal(sawRetry(pair.legacy.trace), true);
  assert.equal(sawRetry(pair.port.trace), true);
}, 180_000);

it("interaction: unified history keyboard selection", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    "UnifiedDownloadHistory",
    {
      onOpenCookiesSettings: () => undefined,
      onOpenSettings: () => undefined,
      onOpenSupportedSites: () => undefined,
    },
    async (document, trace) => {
      const row = target(document, "[data-download-id]");
      await step(document, trace, "keyboard-space", () => {
        row.focus();
        row.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      });
      await step(document, trace, "keyboard-down", () =>
        row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
      );
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "history-keyboard");
}, 180_000);

it("interaction: unified history shift-range selection", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    "UnifiedDownloadHistory",
    {
      onOpenCookiesSettings: () => undefined,
      onOpenSettings: () => undefined,
      onOpenSupportedSites: () => undefined,
    },
    async (document, trace) => {
      const row = target(document, "[data-download-id]");
      await step(document, trace, "anchor", () => {
        row.focus();
        row.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      });
      const second = target(document, '[data-download-id="h2"]');
      await step(document, trace, "shift-pointer", () => {
        second.dispatchEvent(
          new PointerEvent("pointerdown", {
            pointerType: "mouse",
            pointerId: 1,
            button: 0,
            shiftKey: true,
            bubbles: true,
          })
        );
        second.dispatchEvent(
          new PointerEvent("pointerup", {
            pointerType: "mouse",
            pointerId: 1,
            button: 0,
            shiftKey: true,
            bubbles: true,
          })
        );
        second.dispatchEvent(new MouseEvent("click", { shiftKey: true, bubbles: true }));
      });
      await step(document, trace, "shift-down", () =>
        row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }))
      );
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "history-shift-range");
}, 180_000);

it("interaction: selection menu bulk retry", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
    "DownloadSelectionContextMenuItems",
    {
      records: [
        {
          id: "h2",
          entryType: "history",
          url: "https://example.test/b",
          status: "error",
          title: "B",
          origin: "manual",
        },
      ],
      onAddToPlaylist: () => undefined,
      onDelete: () => undefined,
    },
    async (document, trace) => {
      const retry = target(document, "[data-ui-stub=ContextMenuItem]", "download.retry");
      await step(document, trace, "bulk-retry", () => retry.click());
    },
    { ...interactionSeed, observePending: true }
  );
  assertPair(pair.legacy, pair.port, "bulk-retry");
  assert.ok(
    !pair.legacy.markup.includes("download.retry"),
    "successful retry publishes the pending record to the rendered menu"
  );
}, 180_000);

it("interaction: extension source reorder", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/settings/ExtensionCookieSources.tsx",
    "ExtensionCookieSources",
    {
      connection: {
        sources: [
          { id: "a", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] },
          { id: "b", browser: "firefox", variant: "default", legacy: false, connected: false, sites: [] },
        ],
      },
      onOrderChange: record("order-change"),
    },
    async (document, trace) => {
      const buttons = [...document.querySelectorAll<HTMLElement>('[data-lucide="ArrowUp"]')];
      assert.equal(buttons.length, 2);
      const up = buttons[1]?.closest<HTMLElement>("button");
      assert.ok(up);
      assert.equal(up.hasAttribute("disabled"), false);
      await step(document, trace, "move-second-up", () => up.click());
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "extension-reorder");
}, 180_000);

it("interaction: troubleshoot button traces ai handshake", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx",
    "DownloadTroubleshootButton",
    { taskId: "fixture" },
    async (document, trace) => {
      const button = target(document, "button");
      await step(document, trace, "troubleshoot", () => button.click());
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "troubleshoot");
}, 180_000);

it("interaction: cookies panel browser profile change", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx",
    "CookiesSetupPanel",
    {},
    async (document, trace) => {
      await step(document, trace, "browser-firefox", () =>
        target(document, '[data-ui-stub=SelectItem][data-value="firefox"]').click()
      );
      const input = target(document, "input");
      assert.ok(input instanceof HTMLInputElement);
      await step(document, trace, "profile-edit", () => {
        input.value = "/profiles/new";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "cookies-profile");
}, 180_000);

for (const row of TSX_ROWS) {
  it(`tsx StrictMode ${row.export} matches f28d553c render`, async () => {
    const pair = await mountParityPair(row.entry, row.export, row.props ?? {}, undefined, {
      records: defaultRecords,
      settings: { browserForCookies: "chromium:Default", cookiesPath: "/tmp/cookies" },
      ...(row.export === "CookiesSetupDialog" ? { cookieSetupRequest: { downloadId: "h2", reason: "cookies" } } : {}),
    });
    assertPair(pair.legacy, pair.port, row.export);
    const scenarioContent: Record<string, string> = {
      Home: "download.all",
      UnifiedDownloadHistory: "download.all",
      DownloadSelectionContextMenuItems: "history.selectedCount",
      CookiesSetupPanel: "settings.cookiesSetup",
      CookiesSetupDialog: "cookies",
      AgentTaskIndicator: "download.agentTasks.status.running",
      DownloadTroubleshootButton: "troubleshoot",
      DownloadParseErrorBanner: "fixture",
      PlaylistPreviewCard: "fixture",
      DownloadRecordContextMenuItems: "history",
      DownloadHistoryVirtualList: "A",
      DownloadTaskTree: "A",
      PlaylistDownloadGroup: "fixture playlist",
      PlaylistDownload: "fixture",
      SingleVideoDownload: "fixture",
      AdvancedOptions: "advancedOptions",
      ExtensionCookieSources: "settings.cookiesSetup",
      RemoteImage: "fixture",
      Response: "fixture paragraph",
    };
    const content = scenarioContent[row.export];
    assert.ok(content, `missing scenario content contract for ${row.export}`);
    assert.ok(
      pair.legacy.markup.toLowerCase().includes(content.toLowerCase()),
      `${row.export}: meaningful legacy content ${content}`
    );
    assert.ok(
      pair.port.markup.toLowerCase().includes(content.toLowerCase()),
      `${row.export}: meaningful port content ${content}`
    );
  }, 180_000);
}

it("interaction: Home settings shortcut forwards the callback", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/pages/Home.tsx",
    "Home",
    { onOpenSettings: record("settings") },
    async (document, trace) => {
      await step(document, trace, "settings", () => target(document, "button", "history.cookiesTipCta").click());
    },
    { ...interactionSeed, settings: { browserForCookies: "none", cookiesPath: "" } }
  );
  assertPair(pair.legacy, pair.port, "home-settings");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback" && e[1] === "settings"));
}, 180_000);

for (const modifier of ["ctrlKey", "metaKey"] as const) {
  it(`interaction: history ${modifier} select all and delete accept cancel`, async () => {
    for (const accept of [false, true]) {
      const pair = await mountParityPair(
        "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
        "UnifiedDownloadHistory",
        {},
        async (document, trace) => {
          const row = target(document, "[data-download-id]");
          await step(document, trace, "select-all", () => {
            row.focus();
            row.dispatchEvent(new KeyboardEvent("keydown", { key: "a", [modifier]: true, bubbles: true }));
          });
          await step(document, trace, "open-delete", () =>
            target(document, '[data-testid="download-selection-delete"]').click()
          );
          const footer = target(document, "[data-ui-stub=DialogFooter]");
          const buttons = [...footer.querySelectorAll<HTMLButtonElement>("button")];
          assert.equal(buttons.length, 2);
          const button = buttons[accept ? 1 : 0];
          assert.ok(button);
          assert.equal(button.disabled, false);
          await step(document, trace, accept ? "accept" : "cancel", () => button.click());
        },
        interactionSeed
      );
      assertPair(pair.legacy, pair.port, `history-delete-${modifier}-${accept}`);
      assert.equal(
        pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "ipc-remove"),
        accept
      );
    }
  }, 180_000);
}

for (const depth of [1, 2]) {
  it(`interaction: nested task depth ${depth} selection forwards modifiers`, async () => {
    const pair = await mountParityPair(
      "apps/desktop/src/renderer/src/components/download/DownloadTaskTree.tsx",
      "DownloadTaskTree",
      {
        download: defaultRecords[2],
        matchingIds: new Set(["h2"]),
        selectedIds: new Set(),
        depth,
        onToggleSelect: record("task-selection"),
      },
      async (document, trace) => {
        const row = target(document, "[data-download-id]");
        await step(document, trace, "ctrl-click", () =>
          row.dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true }))
        );
      },
      interactionSeed
    );
    assertPair(pair.legacy, pair.port, `task-depth-${depth}`);
    assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback"));
  }, 180_000);
}

it("interaction: selection menu delete forwards callback", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
    "DownloadSelectionContextMenuItems",
    {
      records: [defaultRecords[2]],
      onAddToPlaylist: record("playlist"),
      onDelete: record("delete"),
    },
    async (document, trace) => {
      await step(document, trace, "delete", () =>
        target(document, "[data-ui-stub=ContextMenuItem]", "history.delete").click()
      );
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "selection-delete");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback" && e[1] === "delete"));
}, 180_000);

it("interaction: playlist checkbox materializes range and resets bounds", async () => {
  const row = TSX_ROWS.find((row) => row.export === "PlaylistDownload");
  assert.ok(row);
  const makeProps = () => ({
    ...row.props,
    playlistInfo: {
      title: "fixture",
      entryCount: 2,
      entries: [
        { id: "e1", index: 1, title: "one" },
        { id: "e2", index: 2, title: "two" },
      ],
    },
    selectedEntryIds: new Set(),
    setSelectedEntryIds: (update: (previous: Set<string>) => Set<string>) =>
      record("selection")([...update(new Set())]),
    setStartIndex: record("start"),
    setEndIndex: record("end"),
  });
  const pair = await mountParityPair(
    row.entry,
    row.export,
    makeProps(),
    async (document, trace) => {
      await step(document, trace, "uncheck", () => target(document, "[data-ui-stub=Checkbox]").click());
    },
    { ...interactionSeed, controlledPlaylist: true }
  );
  assertPair(pair.legacy, pair.port, "playlist-checkbox");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "prop-write" && e[1] === "startIndex"));
}, 180_000);

it("interaction: single video audio tab publishes state", async () => {
  const row = TSX_ROWS.find((row) => row.export === "SingleVideoDownload");
  assert.ok(row);
  const pair = await mountParityPair(
    row.entry,
    row.export,
    { ...row.props, onStateChange: record("video-state") },
    async (document, trace) => {
      await step(document, trace, "audio", () =>
        target(document, '[data-ui-stub=TabItem][data-value="audio"]').click()
      );
    },
    { ...interactionSeed, controlledVideo: true }
  );
  assertPair(pair.legacy, pair.port, "single-tab");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback" && e[1] === "video-state"));
}, 180_000);

it("interaction: thumbnail resolver survives rerender and pending completion", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/ui/remote-image.tsx",
    "RemoteImage",
    { src: "https://example.test/pending", alt: "pending" },
    async (document, trace) => {
      const host = globalThis as { __downloadParity?: { seed: Record<string, unknown> } };
      assert.ok(host.__downloadParity);
      const pending = host.__downloadParity.seed.pendingThumbnails;
      assert.ok(Array.isArray(pending));
      assert.equal(pending.length, 1);
      await step(document, trace, "thumbnail-resolve", () => {
        for (const resolve of pending) resolve("/cache/pending");
      });
    },
    { ...interactionSeed, imageProbe: true, pendingThumbnails: [] }
  );
  assertPair(pair.legacy, pair.port, "thumbnail-rerender");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "image-result" && e[1] === true));
}, 180_000);

it("normalization retains significant text, attribute whitespace and public IDs", () => {
  assert.equal(
    normalizeMarkup(
      '<label for="_r_a_-start"><input id="_r_a_-start" aria-describedby="_r_a_-hint"><span id="_r_a_-hint">hint</span></label>'
    ),
    normalizeMarkup(
      '<label for="_r_b_-start"><input id="_r_b_-start" aria-describedby="_r_b_-hint"><span id="_r_b_-hint">hint</span></label>'
    ),
    "React ID references preserve their suffix relationships"
  );
  assert.notEqual(
    normalizeMarkup('<label for="_r_a_-start"><input id="_r_a_-start"></label>'),
    normalizeMarkup('<label for="_r_b_-start"><input id="_r_a_-start"></label>'),
    "a broken label reference stays distinguishable"
  );
  assert.notEqual(normalizeMarkup("<div><!--user content-->text</div>"), normalizeMarkup("<div>text</div>"));

  assert.notEqual(normalizeMarkup("<pre>alpha beta</pre>"), normalizeMarkup("<pre>alpha  beta</pre>"));
  assert.notEqual(normalizeMarkup('<div title="a b">x</div>'), normalizeMarkup('<div title="a  b">x</div>'));
  assert.notEqual(
    normalizeMarkup('<label for="public"><input id="public"></label>'),
    normalizeMarkup('<label for="changed"><input id="changed"></label>')
  );
});

for (const failure of [false, true]) {
  it(`interaction: Response content links images plugins failure=${failure}`, async () => {
    const pair = await mountParityPair(
      "apps/desktop/src/renderer/src/components/ui/response.tsx",
      "Response",
      {
        children:
          "fixture paragraph [local file](file:///fixture/report.txt) ![fixture image](https://fixture.invalid/image.png)",
        plugins: { fixture: {} },
      },
      async (document, trace) => {
        assert.ok(document.body.textContent?.includes("fixture paragraph"), "Response content reaches Streamdown");
        assert.ok(document.querySelector("[data-remote-image]"), "desktop Markdown image wiring");
        await step(document, trace, "open-file", () => target(document, "a", "local file").click());
      },
      { ...interactionSeed, failures: failure ? ["fs.openFile"] : [] }
    );
    assertPair(pair.legacy, pair.port, "Response");
    assert.ok(
      pair.legacy.trace.some(
        (e) => Array.isArray(e) && e[0] === "streamdown" && e[2].includes("remarkDesktopFileLinks")
      ),
      "desktop remark plugin reaches renderer"
    );
    assert.equal(
      pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "toast-error"),
      failure
    );
    assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "image-props"));
  }, 180000);

  it(`interaction: copy selected links keeps newline and recovery failure=${failure}`, async () => {
    const pair = await mountParityPair(
      "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
      "DownloadSelectionContextMenuItems",
      {
        records: [defaultRecords[0], defaultRecords[2]],
        onAddToPlaylist: record("playlist"),
        onDelete: record("delete"),
      },
      async (document, trace) => {
        await step(document, trace, "copy", () =>
          target(document, "[data-ui-stub=ContextMenuItem]", "history.copyUrl").click()
        );
      },
      { ...interactionSeed, clipboardFailure: failure }
    );
    assertPair(pair.legacy, pair.port, "copy-links");
    assert.ok(
      pair.legacy.trace.some(
        (e) => Array.isArray(e) && e[0] === "clipboard" && e[1] === "https://example.test/a\nhttps://example.test/b"
      )
    );
    assert.equal(
      pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "log-error"),
      failure
    );
  }, 180000);

  it(`interaction: offline extension Remove publishes and refreshes failure=${failure}`, async () => {
    const row = TSX_ROWS.find((row) => row.export === "ExtensionCookieSources");
    assert.ok(row);
    const pair = await mountParityPair(
      row.entry,
      row.export,
      row.props ?? {},
      async (document, trace) => {
        await step(document, trace, "remove-source", () =>
          target(document, "button", "settings.cookiesSetup.extensionRemove").click()
        );
      },
      { ...interactionSeed, failures: failure ? ["browserCookies.removeExtensionSource"] : [] }
    );
    assertPair(pair.legacy, pair.port, "extension-remove");
    assert.ok(
      pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "ipc-call" && e[2] === "removeExtensionSource")
    );
    assert.equal(
      pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback" && e[1] === "order-change"),
      !failure
    );
    assert.equal(
      pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "log-error"),
      failure
    );
  }, 180000);
}

it("interaction: Home empty history forwards supported sites", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/pages/Home.tsx",
    "Home",
    { onOpenSupportedSites: record("supported-sites") },
    async (document, trace) => {
      await step(document, trace, "supported-sites", () => target(document, "button", "menu.supportedSites").click());
    },
    {
      ...interactionSeed,
      records: [],
      activeRecords: [],
      historyRecords: [],
      recordMap: new Map(),
      downloadStats: { total: 0, active: 0, completed: 0, error: 0, cancelled: 0 },
      historyStats: { total: 0, completed: 0, error: 0, cancelled: 0 },
    }
  );
  assertPair(pair.legacy, pair.port, "Home-supported-sites");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback" && e[1] === "supported-sites"));
}, 180000);

for (const geometry of [
  { width: 1200, height: 800, clock: 1700000000000 },
  { width: 640, height: 480, clock: 1800000000000 },
]) {
  it(`interaction: history background modifiers at ${geometry.width}`, async () => {
    const pair = await mountParityPair(
      "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
      "UnifiedDownloadHistory",
      {},
      async (document, trace) => {
        await step(document, trace, "select", () =>
          target(document, "[data-download-id]").dispatchEvent(
            new MouseEvent("click", { ctrlKey: true, bubbles: true })
          )
        );
        assert.ok(document.querySelector('[data-testid="download-selection-delete"]'), "selection toolbar mounted");
        await step(document, trace, "guarded-background", () =>
          target(document, "[data-radix-scroll-area-viewport]").dispatchEvent(
            new MouseEvent("click", { ctrlKey: true, bubbles: true })
          )
        );
        assert.ok(
          document.querySelector('[data-testid="download-selection-delete"]'),
          "modified background retains selection"
        );
        await step(document, trace, "clear-background", () =>
          target(document, "[data-radix-scroll-area-viewport]").click()
        );
        assert.equal(
          document.querySelector('[data-testid="download-selection-delete"]'),
          null,
          "background clears selection"
        );
        const list = target(document, "[data-download-scroll-margin]");
        assert.equal(document.activeElement, list, "background clear restores list focus");
        trace.push(["focus", "history-list"]);
      },
      { ...interactionSeed, ...geometry }
    );
    assertPair(pair.legacy, pair.port, "history-background");
  }, 180000);
}

it("interaction: TaskTree renders live patch fields", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadTaskTree.tsx",
    "DownloadTaskTree",
    {
      download: defaultRecords[1],
      matchingIds: new Set(["q1"]),
      selectedIds: new Set(),
      onToggleSelect: record("selection"),
    },
    async (document, trace) => {
      assert.ok(document.body.textContent?.includes("live patch title"), "initial live patch reaches the real row");
      const host = globalThis as {
        __downloadParity?: { setLivePatches?: (patches: ReadonlyMap<string, unknown>) => void };
      };
      const publish = host.__downloadParity?.setLivePatches;
      assert.ok(publish, "real seeded live-patch setter");
      await step(document, trace, "patch-update", () =>
        publish(
          new Map([["q1", { title: "updated live patch title", progress: { percent: 100 }, status: "completed" }]])
        )
      );
      assert.ok(
        document.body.textContent?.includes("updated live patch title"),
        "updated live patch reaches the real row"
      );
      await step(document, trace, "patched-selection", () =>
        target(document, "[data-download-id]").dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true }))
      );
    },
    {
      ...interactionSeed,
      livePatches: new Map([["q1", { title: "live patch title", progress: { percent: 42 }, status: "downloading" }]]),
    }
  );
  assertPair(pair.legacy, pair.port, "live-patch");
  assert.ok(pair.legacy.markup.includes("updated live patch title"), "patched title rendered");
}, 180000);

it("interaction: playlist range edits clear explicit selections", async () => {
  const row = TSX_ROWS.find((row) => row.export === "PlaylistDownload");
  assert.ok(row);
  const pair = await mountParityPair(
    row.entry,
    row.export,
    { ...row.props, advancedOptionsOpen: true },
    async (document, trace) => {
      const inputs = [...document.querySelectorAll<HTMLInputElement>('input[aria-label^="playlist."]')];
      assert.equal(inputs.length, 2);
      for (const [index, input] of inputs.entries()) {
        assert.equal(input.disabled, false);
        await step(document, trace, `range-${index}`, () => {
          input.value = String(index + 2);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    },
    { ...interactionSeed, controlledPlaylist: true }
  );
  assertPair(pair.legacy, pair.port, "playlist-range");
  assert.ok(
    pair.legacy.trace.some(
      (e) => Array.isArray(e) && e[0] === "prop-write" && e[1] === "selectedEntryIds" && e[2].size === 0
    )
  );
}, 180000);

it("interaction: single video selects actual video and audio formats", async () => {
  const row = TSX_ROWS.find((row) => row.export === "SingleVideoDownload");
  assert.ok(row);
  const formats = [
    { format_id: "v1080", height: 1080, fps: 30, ext: "mp4", vcodec: "avc1.42", acodec: "aac", filesize: 2000000 },
    { format_id: "v720", height: 720, fps: 30, ext: "mp4", vcodec: "avc1.42", acodec: "aac", filesize_approx: 1000000 },
    { format_id: "aopus", tbr: 128, ext: "webm", vcodec: "none", acodec: "opus", filesize: 500000, language: "en" },
    { format_id: "aaac", tbr: 192, ext: "m4a", vcodec: "none", acodec: "aac", filesize: 600000, language: "en" },
  ];
  const pair = await mountParityPair(
    row.entry,
    row.export,
    {
      ...row.props,
      videoInfo: { id: "fixture", title: "format fixture", formats },
      onStateChange: (patch: Record<string, unknown>) => {
        for (const field of ["selectedVideoFormat", "selectedAudioFormat"]) {
          if (patch[field] !== undefined)
            assert.ok(
              formats.some((format) => format.format_id === patch[field]),
              `format selection must retain producer ID: ${String(patch[field])}`
            );
        }
        record("format-state")(patch);
      },
    },
    async (document, trace) => {
      await step(document, trace, "video-format", () =>
        target(document, '[data-ui-stub="RadioGroupItem"][data-value="v720"]').click()
      );
      await step(document, trace, "audio-tab", () =>
        target(document, '[data-ui-stub="TabItem"][data-value="audio"]').click()
      );
      await step(document, trace, "advanced", () =>
        target(document, 'button[aria-label="advancedOptions.title"]').click()
      );
      await step(document, trace, "audio-container", () =>
        target(document, '[data-ui-stub="SelectItem"][data-value="webm"]').click()
      );
      await step(document, trace, "audio-format", () =>
        target(document, '[data-ui-stub="RadioGroupItem"][data-value="aopus"]').click()
      );
    },
    { ...interactionSeed, controlledVideo: true }
  );
  assertPair(pair.legacy, pair.port, "real-formats");
  assert.ok(
    pair.legacy.trace.some(
      (e) => Array.isArray(e) && e[0] === "callback" && e[1] === "format-state" && e[2].selectedAudioFormat === "aopus"
    )
  );
}, 180000);

it("interaction: Response missing local file reports a false acknowledgment", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/ui/response.tsx",
    "Response",
    { children: "[missing local file](file:///fixture/missing.txt)" },
    async (document, trace) => {
      await step(document, trace, "missing-file", () => target(document, "a", "missing local file").click());
    },
    { results: { "fs.openFile": false } }
  );
  assertPair(pair.legacy, pair.port, "missing-file");
  assert.ok(
    pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "toast-error" && e[1] === "notifications.openFileFailed")
  );
}, 180000);

for (const src of [
  "file:///fixture/image.png",
  "data:image/png;base64,AA",
  "vidbee://thumbnail/fixture",
  "https://fixture.invalid/image.png",
]) {
  it(`interaction: desktop image prefixes and success failure callbacks ${src}`, async () => {
    const pair = await mountParityPair(
      "apps/desktop/src/renderer/src/components/ui/remote-image.tsx",
      "RemoteImage",
      { src, alt: "callback image", onLoad: record("image-load"), onError: record("image-error") },
      async (document, trace) => {
        const image = target(document, "img");
        await step(document, trace, "image-load", () => image.dispatchEvent(new Event("load")));
        await step(document, trace, "image-error", () => image.dispatchEvent(new Event("error")));
      }
    );
    assertPair(pair.legacy, pair.port, "image-callbacks");
    assert.ok(
      pair.legacy.trace.some(
        (e) => Array.isArray(e) && e[0] === "image-props" && e[3].includes("file://") && e[3].includes("data:")
      )
    );
    for (const name of ["image-load", "image-error"])
      assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "callback" && e[1] === name));
  }, 180000);
}

it("interaction: desktop image provider forwards local scheme prefixes", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/ui/remote-image.tsx",
    "RemoteImageProvider",
    { children: "provider child" }
  );
  assertPair(pair.legacy, pair.port, "image-provider");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "image-provider" && e[1].includes("vidbee://")));
}, 180000);

it("interaction: selection bulk retry rejection logs and reports failure without queued notice", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
    "DownloadSelectionContextMenuItems",
    { records: [defaultRecords[2]], onDelete: record("delete"), onAddToPlaylist: record("playlist") },
    async (document, trace) => {
      await step(document, trace, "reject-retry", () =>
        target(document, '[data-ui-stub="ContextMenuItem"]', "download.retry").click()
      );
    },
    { ...interactionSeed, failures: ["download.retryDownload"] }
  );
  assertPair(pair.legacy, pair.port, "bulk-retry-reject");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "log-error"));
  assert.ok(
    pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "toast-error" && e[1] === "notifications.downloadFailed")
  );
  assert.equal(
    pair.legacy.trace.some(
      (e) => Array.isArray(e) && e[0] === "toast-info" && e[1] === "notifications.downloadAlreadyQueued"
    ),
    false
  );
}, 180000);

it("interaction: cookies dialog rejected retry retains recovery behavior", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    "CookiesSetupDialog",
    {},
    async (document, trace) => {
      await step(document, trace, "reject-cookie-retry", () =>
        target(document, "button", "download.cookiesSetupRetry").click()
      );
    },
    {
      ...interactionSeed,
      cookieSetupRequest: { downloadId: "h2", reason: "cookies" },
      failures: ["download.retryDownload"],
    }
  );
  assertPair(pair.legacy, pair.port, "cookie-retry-reject");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "log-error"));
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "toast-error"));
}, 180000);

it("interaction: troubleshoot creation failure logs and resets busy", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx",
    "DownloadTroubleshootButton",
    { taskId: "fixture" },
    async (document, trace) => {
      await step(document, trace, "reject-thread", () => target(document, "button", "download.troubleshoot").click());
      assert.equal(target(document, "button").hasAttribute("disabled"), false, "busy reset after failure");
    },
    { ...interactionSeed, failures: ["ai.createAgentThread"] }
  );
  assertPair(pair.legacy, pair.port, "troubleshoot-reject");
  assert.ok(pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "log-error"));
  assert.ok(
    pair.legacy.trace.some((e) => Array.isArray(e) && e[0] === "toast-error" && e[1] === "download.troubleshootFailed")
  );
}, 180000);

it("interaction: Response custom link and image overrides retain props and ordered callbacks", async () => {
  const custom = (kind: "link" | "image") => (props: Record<string, unknown>) => {
    const host = globalThis as { __downloadParity?: { trace: unknown[] } };
    assert.ok(host.__downloadParity);
    const trace = host.__downloadParity.trace;
    trace.push(["override-render", kind, props]);
    return React.createElement(kind === "link" ? "a" : "img", {
      ...props,
      "data-custom": kind,
      onClick: (event: React.MouseEvent) => {
        event.preventDefault();
        trace.push(["override-click", kind, event.type, props]);
      },
      onLoad: (event: React.SyntheticEvent) => trace.push(["override-load", kind, event.type, props]),
      onError: (event: React.SyntheticEvent) => trace.push(["override-error", kind, event.type, props]),
    });
  };
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/ui/response.tsx",
    "Response",
    {
      children: "custom [link](https://fixture.invalid/link) ![image](https://fixture.invalid/custom.png)",
      components: { a: custom("link"), img: custom("image") },
    },
    async (document, trace) => {
      assert.ok(document.querySelector('a[data-custom="link"]'), "custom link rendered");
      assert.ok(document.querySelector('img[data-custom="image"]'), "custom image rendered");
      await step(document, trace, "custom-link", () => target(document, 'a[data-custom="link"]').click());
      for (const type of ["load", "error"])
        await step(document, trace, `custom-image-${type}`, () =>
          target(document, 'img[data-custom="image"]').dispatchEvent(new Event(type))
        );
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "Response custom overrides");
  for (const kind of ["override-click", "override-load", "override-error"])
    assert.ok(
      pair.legacy.trace.some((entry) => Array.isArray(entry) && entry[0] === kind),
      `${kind} executed`
    );
}, 180_000);
