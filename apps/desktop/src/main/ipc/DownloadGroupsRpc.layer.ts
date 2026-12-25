import * as Effect from "effect/Effect";
import { DownloadGroupsRpcs } from "../../shared/DownloadGroups.rpc.js";
import type { OnlyFansRecoveryRequest, OnlyFansRecoveryView } from "@vidbee/downloader-core/onlyfans-profile";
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
 * Layer.isLayer(downloadGroupHandlers({ resume: () => Effect.succeed(0), recovery: () => Effect.succeed({ checking: false, files: [], requests: [] }) })) // => true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const downloadGroupHandlers = ({
  resume,
  recovery,
}: {
  readonly resume: (groups: ReadonlyArray<string>, causeKey: string) => Effect.Effect<number, DesktopOperationError>;
  readonly recovery: (input: OnlyFansRecoveryRequest) => Effect.Effect<OnlyFansRecoveryView, DesktopOperationError>;
}) =>
  DownloadGroupsRpcs.toLayer(
    DownloadGroupsRpcs.of({
      "DownloadGroups.OnlyFansRecovery": (input) => recovery(input),
      "DownloadGroups.Resume": ({ cause, groups }) => Effect.map(resume(groups, cause), (resumed) => ({ resumed })),
    })
  );
