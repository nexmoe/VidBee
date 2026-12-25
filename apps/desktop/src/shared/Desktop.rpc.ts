import * as RpcGroup from "effect/rpc/RpcGroup";
import { AgentEventsRpc } from "../renderer/src/transport/census/Ai.rpc.js";
import { CreditsUpdatedRpc } from "../renderer/src/transport/census/Integration.rpc.js";
import { AppRpcs } from "./App.rpc.js";
import { BrowserCookiesRpcs } from "./BrowserCookies.rpc.js";
import { DownloadGroupsRpcs } from "./DownloadGroups.rpc.js";
import { DownloadsRpcs } from "./Downloads.rpc.js";
import { FilesRpcs } from "./Files.rpc.js";
import { HistoryRpcs } from "./History.rpc.js";
import { PartyRpcs } from "./Parties.rpc.js";
import { PlayerRpcs } from "./Player.rpc.js";
import { SettingsRpcs } from "./Settings.rpc.js";
import { ShareCaptureRpcs } from "./ShareCapture.rpc.js";
import { SubscriptionRpcs } from "./subscriptions/Subscription.rpc.js";
import { ThumbnailRpcs } from "./Thumbnail.rpc.js";
import { TranscriptRpcs } from "./Transcript.rpc.js";
import { WindowRpcs } from "./Window.rpc.js";

/** The single mounted foundation group contains all application, settings and window procedures.
 * **Example** (Inspect complete foundation membership)
 * ```ts
 * import { DesktopRpcs } from './Desktop.rpc.js'
 * DesktopRpcs.requests.has('Settings.GetAll') // => true
 * DesktopRpcs.requests.has('Window.Close') // => true
 * ```
 * @category rpc
 * @since 0.0.0
 */
export const DesktopRpcs = SettingsRpcs.merge(AppRpcs, WindowRpcs).merge(
  DownloadsRpcs,
  HistoryRpcs,
  FilesRpcs,
  PlayerRpcs,
  ThumbnailRpcs,
  BrowserCookiesRpcs,
  ShareCaptureRpcs
);

/** Expanded production group including subscription operations.
 *
 * **Example** (Inspect subscription membership)
 *
 * ```ts
 * import { DesktopSubscriptionsRpcs } from "./Desktop.rpc.js"
 * DesktopSubscriptionsRpcs.requests.has("Subscriptions.List") // => true
 * ```
 *
 * @category rpc
 * @since 0.0.0
 */
export const DesktopSubscriptionsRpcs = DesktopRpcs.merge(SubscriptionRpcs);

/** Transcription operations and the two observation streams borrowed from Agent and Account.
 * **Example** (Inspect a borrowed watcher)
 * ```ts
 * import { TranscriptCapabilityRpcs } from "./Desktop.rpc.js"
 * TranscriptCapabilityRpcs.requests.has("Account.WatchCreditsUpdated") // => true
 * ```
 * @category rpc
 * @since 0.0.0
 */
export const TranscriptCapabilityRpcs = TranscriptRpcs.merge(RpcGroup.make(AgentEventsRpc, CreditsUpdatedRpc));

/** Complete document client group for a desktop with transcription mounted.
 * **Example** (Inspect transcript membership)
 * ```ts
 * import { DesktopTranscriptRpcs } from "./Desktop.rpc.js"
 * DesktopTranscriptRpcs.requests.has("Transcript.Start") // => true
 * ```
 * @category rpc
 * @since 0.0.0
 */
export const DesktopTranscriptRpcs = DesktopSubscriptionsRpcs.merge(TranscriptCapabilityRpcs);

/** Complete production RPC group including the Parties library and the commands for groups of downloads.
 *
 * **Example** (Inspect the mounted Parties status procedure)
 * ```ts
 * import { DesktopPartiesRpcs } from "./Desktop.rpc.js"
 * DesktopPartiesRpcs.requests.has("Parties.Status") // => true
 * ```
 * @category rpc
 * @since 0.0.0
 */
export const DesktopPartiesRpcs = DesktopTranscriptRpcs.merge(PartyRpcs, DownloadGroupsRpcs);
