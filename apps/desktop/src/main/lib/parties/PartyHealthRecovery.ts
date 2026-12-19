import { isDownloadTaskKind } from "@vidbee/task-queue/types";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import { recoveryCandidates } from "./PartyHealth.js";
import { fail, key } from "./PartyStore.js";
import type { HealthScope, Request } from "../../../shared/Parties.model.js";
import type { PartyDesktop } from "./PartyHost.entry.js";
import type { PartyServices } from "./PartyServices.js";

type Receipt = { readonly saved: number; readonly created: number; readonly updated: number };
type Selection = {
  readonly scope: HealthScope;
  readonly client: number;
  readonly expires: number;
  readonly receipts: MutableHashMap.MutableHashMap<string, Receipt>;
};

/**
 * Bind approval to a short-lived snapshot of completed tasks. A rescan may narrow it but cannot add tasks.
 *
 * **Example** (Invalidate previews when closing the store)
 * ```ts
 * import { makeHealthRecovery } from "./PartyHealthRecovery.js"
 * export const close = (desktop: Parameters<typeof makeHealthRecovery>[0]) =>
 *   makeHealthRecovery(desktop).clear
 * ```
 * @category services
 * @since 0.0.0
 */
export const makeHealthRecovery = (desktop: PartyDesktop) => {
  const cache = MutableHashMap.empty<string, Selection>();
  const preview = Effect.fnUntraced(function* (app: PartyServices, scope: HealthScope, client: number) {
    const inspect = desktop.previewDownload;
    if (inspect === undefined || desktop.recoverDownload === undefined) return yield* fail("unavailable");
    const receipts = MutableHashMap.empty<string, Receipt>();
    let queued = 0;
    let unavailable = 0;
    let failed = 0;
    for (const { id, saved } of yield* recoveryCandidates(app, scope)) {
      const task = desktop.queue.get(id);
      if (
        task?.status !== "completed" ||
        task.enteredStatusAt !== saved ||
        !isDownloadTaskKind(task.kind) ||
        task.kind === "subtitles" ||
        task.kind === "playlist"
      ) {
        unavailable++;
        continue;
      }
      const paths = yield* app.evidence.reconciliationPaths(id, task.createdAt, saved, task.output?.filePath);
      const state = yield* inspect(task, paths).pipe(Effect.orElseSucceed(() => "unavailable" as const));
      if (state === "queued") queued++;
      else if (state === "unavailable") unavailable++;
      else if (state !== "replaced") {
        if (state === "failed") failed++;
        MutableHashMap.set(receipts, id, { saved, created: task.createdAt, updated: task.updatedAt });
      }
    }
    const expires = (yield* Clock.currentTimeMillis) + 300_000;
    if (MutableHashMap.size(cache) >= 16) {
      for (const [id] of cache) {
        MutableHashMap.remove(cache, id);
        break;
      }
    }
    const token = key();
    MutableHashMap.set(cache, token, { scope, client, receipts, expires });
    return { token, eligible: MutableHashMap.size(receipts), queued, unavailable, failed };
  });
  const apply = Effect.fnUntraced(function* (app: PartyServices, input: Request<"ApplyRecovery">, client: number) {
    const now = yield* Clock.currentTimeMillis;
    const selection = O.getOrUndefined(MutableHashMap.get(cache, input.token));
    if (selection === undefined || selection.client !== client || now >= selection.expires)
      return yield* fail("stalePreview");
    MutableHashMap.remove(cache, input.token);
    const recover = desktop.recoverDownload;
    const inspect = desktop.previewDownload;
    if (recover === undefined || inspect === undefined) return yield* fail("unavailable");
    let admitted = 0;
    let failed = 0;
    for (const { id, saved } of yield* recoveryCandidates(app, selection.scope)) {
      const receipt = O.getOrUndefined(MutableHashMap.get(selection.receipts, id));
      if (receipt === undefined || receipt.saved !== saved) continue;
      const task = desktop.queue.get(id);
      if (
        task?.status !== "completed" ||
        task.enteredStatusAt !== saved ||
        task.createdAt !== receipt.created ||
        task.updatedAt !== receipt.updated
      )
        continue;
      const paths = yield* app.evidence.reconciliationPaths(id, task.createdAt, saved, task.output?.filePath);
      const state = yield* inspect(task, paths).pipe(Effect.orElseSucceed(() => "unavailable" as const));
      if (state !== "eligible" && state !== "failed") continue;
      const result = yield* Effect.option(recover(task, paths));
      if (O.isNone(result)) failed++;
      else if (result.value) admitted++;
    }
    return { admitted, skipped: MutableHashMap.size(selection.receipts) - admitted - failed, failed };
  });
  return { preview, apply, clear: () => MutableHashMap.clear(cache) };
};
