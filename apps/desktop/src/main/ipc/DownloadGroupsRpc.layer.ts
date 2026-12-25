import * as Effect from "effect/Effect";
import { DownloadGroupsRpcs } from "../../shared/DownloadGroups.rpc.js";
import type { DesktopOperationError } from "../../shared/DesktopOperation.errors.js";

/**
 * Register the group commands. The queue lives in the legacy host, which hands over its operation.
 *
 * **Example** (Mount the handlers)
 *
 * ```ts
 * import { downloadGroupHandlers } from "./DownloadGroupsRpc.layer.js"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(downloadGroupHandlers(() => Effect.succeed(0))) // => true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const downloadGroupHandlers = (
  resume: (groups: ReadonlyArray<string>, causeKey: string) => Effect.Effect<number, DesktopOperationError>
) =>
  DownloadGroupsRpcs.toLayer(
    DownloadGroupsRpcs.of({
      "DownloadGroups.Resume": ({ cause, groups }) => Effect.map(resume(groups, cause), (resumed) => ({ resumed })),
    })
  );
