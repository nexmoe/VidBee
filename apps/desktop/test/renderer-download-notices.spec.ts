import { describe, expect, it } from "@effect/vitest";
import { pauseReason } from "@vidbee/downloader-core/DownloadFailure.model";
import { act } from "react";
import { bundleDownloadTsx, createParitySandbox, mountBundledStrict } from "./renderer-download-tsx-parity.harness.js";

const entry = "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx";
const CHECK = "ChallengeError: Cloudflare challenge (403 Forbidden) for 'https://vsco.co/ally'";
const COOKIES = "ERROR: [Instagram] C1: login required";
const row = (id: string, batchId: string | undefined, extra: Record<string, unknown> = {}) => ({
  id,
  batchId,
  batchTitle: batchId === undefined ? undefined : `@${batchId}`,
  createdAt: 1,
  downloadPath: "/downloads",
  entryType: "history",
  origin: "manual",
  status: "completed",
  title: id.toUpperCase(),
  url: `https://vsco.co/ally/media/${id}`,
  ...extra,
});
const failed = (id: string, batchId: string | undefined, error: string, extra: Record<string, unknown> = {}) =>
  row(id, batchId, { completedAt: 5, error, status: "error", ...extra });
const waiting = (id: string, batchId: string, cause: string) =>
  row(id, batchId, {
    entryType: "active",
    internalStatus: "paused",
    status: "pending",
    statusReason: pauseReason(cause),
    subStatus: "paused",
  });

const settle = (action: () => void) =>
  act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
const mountHistory = async (
  records: ReadonlyArray<unknown>,
  drive: (document: Document, trace: ReadonlyArray<unknown>) => Promise<void>
) =>
  mountBundledStrict(
    await bundleDownloadTsx(entry, "port"),
    "UnifiedDownloadHistory",
    {},
    createParitySandbox({ records, settings: { browserForCookies: "chrome", cookiesPath: "" } }),
    drive,
    entry
  );
const noticesOf = (document: Document) => [...document.querySelectorAll<HTMLElement>("[data-download-notice]")];
const buttonNamed = (root: ParentNode, name: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((button) => button.textContent?.trim().startsWith(name));
  if (found === undefined) throw new Error(`missing button ${name}`);
  return found;
};
const labels = (root: ParentNode) => [...root.querySelectorAll("button")].map((button) => button.textContent?.trim());

describe("download notices in the list", () => {
  it("shows one line for a paused group, and the header keeps Resume after a dismissal", async () => {
    const records = [
      failed("a1", "ally", CHECK),
      failed("a2", "ally", CHECK),
      row("a3", "ally"),
      waiting("a4", "ally", "browser-check"),
      waiting("a5", "ally", "browser-check"),
    ];
    await mountHistory(records, async (document, trace) => {
      const [notice, ...others] = noticesOf(document);
      expect(others).toEqual([]);
      expect(notice?.textContent).toContain("downloadNotice.paused");
      expect(notice?.textContent).toContain("downloadNotice.step.browser-check");
      expect(labels(notice ?? document)).toEqual([
        "downloadNotice.dismiss",
        'downloadNotice.openSite:{"site":"VSCO"}',
        "download.resume",
      ]);
      const header = document.querySelector('[data-download-group-id="ally"]');
      expect(header?.textContent).toContain('playlist.groupPaused:{"count":2}');
      expect(header?.textContent).toContain('playlist.groupErrors:{"count":2}');

      await settle(() => buttonNamed(notice ?? document, "downloadNotice.openSite").click());
      expect(JSON.stringify(trace)).toContain('"fs","openExternal"');

      await settle(() => buttonNamed(notice ?? document, "downloadNotice.dismiss").click());
      expect(noticesOf(document)).toEqual([]);
      // No document is bound in this harness, so the click ends in the message for a failed resume.
      await settle(() => buttonNamed(document, "download.resume").click());
      expect(trace).toContainEqual(["toast-error", "downloadNotice.resumeFailed"]);
    });
  }, 180_000);

  it("offers the cookie setup and a retry while the group still runs", async () => {
    const records = [failed("c1", "north", COOKIES), failed("c2", "north", COOKIES), row("c3", "north")];
    await mountHistory(records, async (document, trace) => {
      const [notice] = noticesOf(document);
      expect(labels(notice ?? document)).toEqual([
        "downloadNotice.dismiss",
        "download.cookiesSetupAction",
        'playlist.groupRetryFailed:{"count":2}',
      ]);
      expect(JSON.stringify(trace)).not.toContain("cookieSetupRequest");
      await settle(() => buttonNamed(notice ?? document, "download.cookiesSetupAction").click());
      expect(JSON.stringify(trace)).toContain('["store-write","cookieSetupRequest",{"failureKind":"needed"}]');
    });
  }, 180_000);

  it("keeps the header retry away while a notice covers every failure, and the waiting posts out of the active count", async () => {
    const mixed = [
      failed("d1", "south", CHECK),
      failed("d2", "south", CHECK),
      waiting("d3", "south", "browser-check"),
      row("d4", "south", { entryType: "active", status: "downloading" }),
    ];
    const retry = 'playlist.groupRetryFailed:{"count":2}';
    await mountHistory(mixed, async (document) => {
      const [notice] = noticesOf(document);
      const header = document.querySelector('[data-download-group-id="south"]') ?? document;
      expect(labels(header)).not.toContain(retry);
      expect(document.body.textContent).toContain('download.queueActive:{"active":1}');
      expect(document.body.textContent).toContain('playlist.groupPaused:{"count":1}');
      await settle(() => buttonNamed(notice ?? document, "downloadNotice.dismiss").click());
      expect(noticesOf(document)).toEqual([]);
      expect(labels(document)).toContain(retry);
    });
  }, 180_000);

  it("leaves a single failed download to its own row", async () => {
    await mountHistory([failed("s1", undefined, CHECK), row("s2", undefined)], async (document, trace) => {
      expect(noticesOf(document)).toEqual([]);
      expect(JSON.stringify(trace)).not.toContain("toast-");
    });
  }, 180_000);
});
