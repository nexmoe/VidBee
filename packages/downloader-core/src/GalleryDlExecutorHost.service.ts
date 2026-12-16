import * as Context from "effect/Context";
import type { ExecutorContext } from "@vidbee/task-queue/Executor.model";
import type * as Effect from "effect/Effect";
import type { HostFailure } from "./Downloader.errors.js";
import type { ProcessSpec } from "./Process.model.js";

export interface GalleryCommand {
  readonly args: string[];
  readonly configuredOutputDirectory: string;
  readonly expectedAssetCount: number;
  readonly outputDirectory: string;
  readonly profileCategory: boolean;
  readonly social: boolean;
  readonly unsupported: boolean;
}
export interface GalleryInspection {
  readonly firstFileSize: number;
  readonly invalidCount: number;
  readonly totalSize: number;
}
export const MAX_GALLERY_REPORT_PATHS = 256;
export const MAX_GALLERY_REPORT_PATH_LENGTH = 4096;
export const MAX_GALLERY_METADATA_BYTES = 64 * 1024;
export const MAX_GALLERY_REPORT_METADATA_BYTES = 1024 * 1024;
export interface GalleryMemberMetadata {
  readonly metadata: string;
  readonly path: string;
}
export interface GalleryMemberOffer {
  readonly attemptId: string;
  readonly metadata?: readonly GalleryMemberMetadata[];
  /** Set when a path or private metadata was dropped while bounding the offer. */
  readonly partial?: boolean;
  readonly paths: readonly string[];
  readonly taskId: string;
}
export class GalleryDlExecutorHost extends Context.Service<
  GalleryDlExecutorHost,
  {
    readonly now: () => number;
    readonly parseDate: (value: string) => number;
    readonly killGraceMs: number;
    readonly platform: () => string;
    readonly offerMembers?: ((report: GalleryMemberOffer) => void) | undefined;
    readonly command: (context: ExecutorContext) => Effect.Effect<GalleryCommand>;
    readonly binary: Effect.Effect<string, HostFailure>;
    readonly spec: (binary: string, args: readonly string[]) => Effect.Effect<ProcessSpec>;
    readonly inspect: (paths: string[]) => Effect.Effect<GalleryInspection, HostFailure>;
    readonly socialManifest: (
      directory: string
    ) => Effect.Effect<
      { readonly directory: string; readonly manifest: string; readonly isFile: boolean },
      HostFailure
    >;
  }
>()("@vidbee/downloader-core/GalleryDlExecutorHost.service/GalleryDlExecutorHost") {}
