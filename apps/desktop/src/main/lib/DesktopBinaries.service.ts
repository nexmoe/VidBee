import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { DownloadRuntimeSettings } from "@vidbee/downloader-core";
import type * as Effect from "effect/Effect";
import type YTDlpWrap from "yt-dlp-wrap-plus";
import type { BundledResourcesHost } from "./BundledResources.service.js";
import type { KernelFailure } from "./Kernel.errors.js";

const $I = $DesktopId.create("main/lib/DesktopBinaries.service");
/** Captured binary primitives; all lookup, cache, activation and cookie policy stays strict.
 * **Example** (Request binary primitives)
 * ```ts
 * import { BinaryRuntime } from "./DesktopBinaries.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(BinaryRuntime) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class BinaryRuntime extends Context.Service<
  BinaryRuntime,
  {
    readonly resources: BundledResourcesHost;
    readonly platform: () => string;
    readonly osPlatform: () => string;
    readonly env: (key: string) => string | undefined;
    readonly exists: (path: string) => boolean;
    readonly access: (path: string) => void;
    readonly chmod: (path: string) => void;
    readonly lookup: (command: string) => string;
    readonly newWrapper: (path: string) => InstanceType<typeof YTDlpWrap>;
    readonly cookieArgs: (url: string) => ReadonlyArray<string> | null;
    readonly galleryArgs: (settings?: DownloadRuntimeSettings) => Effect.Effect<ReadonlyArray<string>>;
    readonly moduleSources: (directory: string) => string;
    readonly sourceMetadataPostprocessors: (hook: string) => string;
    readonly info: (message: string, ...args: ReadonlyArray<unknown>) => void;
    readonly warn: (message: string, ...args: ReadonlyArray<unknown>) => void;
    readonly turn: Effect.Effect<void>;
  }
>()($I`BinaryRuntime`) {}
/** One activated wrapper and JS runtime pair.
 * @category services
 * @since 0.0.0
 */
export interface YtDlpBinary {
  readonly activate: (paths: { readonly jsRuntimePath: string; readonly ytDlpPath: string }) => Effect.Effect<void>;
  readonly getInstance: Effect.Effect<InstanceType<typeof YTDlpWrap>, KernelFailure>;
  readonly getJsRuntimeArgs: Effect.Effect<string[]>;
  readonly getPath: Effect.Effect<string, KernelFailure>;
  readonly isReady: Effect.Effect<boolean>;
}
/** One ffmpeg lookup/cache owner with distinct direct initialization and shared preparation.
 * @category services
 * @since 0.0.0
 */
export interface FfmpegBinary {
  readonly ensureInitialized: Effect.Effect<string, KernelFailure>;
  /** Read the existing cache without acquiring or probing a binary. */
  readonly getCachedPath: Effect.Effect<string | null>;
  readonly getPath: Effect.Effect<string, KernelFailure>;
  readonly initialize: Effect.Effect<void, KernelFailure>;
  readonly isReady: Effect.Effect<boolean>;
}
/** One gallery binary cache with live path revalidation and supplied cookie primitives.
 * @category services
 * @since 0.0.0
 */
export interface GalleryBinary {
  readonly getPath: Effect.Effect<string, KernelFailure>;
  readonly getRuntimeArgs: (
    settings?: DownloadRuntimeSettings,
    url?: string
  ) => Effect.Effect<ReadonlyArray<string>, KernelFailure>;
}
/** Binary owners shared by strict and legacy entrypoints.
 * **Example** (Request existing owners)
 * ```ts
 * import { BinaryOwners } from "./DesktopBinaries.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(BinaryOwners) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class BinaryOwners extends Context.Service<
  BinaryOwners,
  {
    readonly ytdlp: YtDlpBinary;
    readonly ffmpeg: FfmpegBinary;
    readonly gallery: GalleryBinary;
  }
>()($I`BinaryOwners`) {}

/** Activated yt-dlp owner used by its one compatibility runtime.
 * **Example** (Request yt-dlp)
 * ```ts
 * import { YtDlpOwner } from "./DesktopBinaries.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(YtDlpOwner) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class YtDlpOwner extends Context.Service<YtDlpOwner, YtDlpBinary>()($I`YtDlpOwner`) {}
/** Shipped ffmpeg owner used by its one compatibility runtime.
 * **Example** (Request ffmpeg)
 * ```ts
 * import { FfmpegOwner } from "./DesktopBinaries.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(FfmpegOwner) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class FfmpegOwner extends Context.Service<FfmpegOwner, FfmpegBinary>()($I`FfmpegOwner`) {}
/** Gallery discovery and argument owner used by its one compatibility runtime.
 * **Example** (Request gallery)
 * ```ts
 * import { GalleryOwner } from "./DesktopBinaries.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(GalleryOwner) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class GalleryOwner extends Context.Service<GalleryOwner, GalleryBinary>()($I`GalleryOwner`) {}
