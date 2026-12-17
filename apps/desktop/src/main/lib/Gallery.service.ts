import { hasConfiguredCookieSettings } from "@vidbee/downloader-core/cookie-setup";
import { resolveSocialSource } from "@vidbee/downloader-core/social-media";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { resolveBundledResourcesPath } from "./BundledResources.service.js";
import { BinaryRuntime } from "./DesktopBinaries.service.js";
import { KernelFailure } from "./Kernel.errors.js";
import { unwrapOriginal } from "./OriginalFailure.errors.js";
import type { DownloadRuntimeSettings } from "@vidbee/downloader-core";
import type { GalleryBinary } from "./DesktopBinaries.service.js";
/** Owns live revalidation of the cached gallery binary and ordered runtime argument construction.
 * **Example** (Describe gallery ownership)
 * ```ts
 * import { makeGalleryDlManager } from "./Gallery.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(makeGalleryDlManager()) // => true
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const makeGalleryDlManager = Effect.fnUntraced(function* () {
  const host = yield* BinaryRuntime;
  let file: string | null = null;
  const resolve = Effect.gen(function* () {
    const raw = host.env("GALLERY_DL_PATH");
    const override = raw == null ? undefined : Str.trim(raw);
    if (P.isTruthy(override) && override !== undefined) {
      if (!host.exists(override))
        return yield* KernelFailure.make({ legacyMessage: `GALLERY_DL_PATH does not exist: ${override}` });
      return override;
    }
    const name =
      host.platform() === "win32"
        ? "gallery-dl.exe"
        : host.platform() === "darwin"
          ? "gallery-dl_macos"
          : "gallery-dl_linux";
    const bundled = host.resources.join(resolveBundledResourcesPath([name], host.resources), name);
    if (host.exists(bundled)) {
      if (host.osPlatform() !== "win32")
        yield* Effect.sync(() => host.chmod(bundled)).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() =>
              host.warn("Failed to set gallery-dl executable permission:", cause.pipe(Cause.squash, unwrapOriginal))
            )
          )
        );
      return bundled;
    }
    const lookedUp = yield* Effect.sync(() => {
      const command = host.platform() === "win32" ? "where" : "which";
      const candidates = A.filter(A.map(Str.split(host.lookup(command), /\r?\n/), Str.trim), P.isTruthy);
      for (const candidate of candidates) if (host.exists(candidate)) return candidate;
      return undefined;
    }).pipe(Effect.catchCause(() => Effect.undefined));
    if (lookedUp !== undefined && P.isTruthy(lookedUp)) return lookedUp;
    return yield* KernelFailure.make({
      legacyMessage: `gallery-dl binary not found. Set GALLERY_DL_PATH or package ${name} in resources.`,
    });
  });
  return {
    getPath: Effect.gen(function* () {
      if (!(file !== null && P.isTruthy(file) && host.exists(file))) file = yield* resolve;
      return file;
    }),
    getRuntimeArgs: Effect.fnUntraced(function* (settings?: DownloadRuntimeSettings, url?: string) {
      const resources = resolveBundledResourcesPath(["gallery-dl-extractors"], host.resources);
      const modules = host.resources.join(resources, "gallery-dl-extractors");
      // An explicit Settings choice must not even probe a dedicated profile. It may be open
      // or stale, and its existence says nothing about which account the operator selected.
      const mode =
        settings?.tiktokSignIn !== undefined && url !== undefined && resolveSocialSource(url)?.platform === "tiktok"
          ? settings.tiktokSignIn
          : "auto";
      const session = mode !== "settings" && url !== undefined && P.isTruthy(url) ? host.cookieArgs(url) : null;
      if (mode === "dedicated" && session === null)
        return yield* KernelFailure.make({
          legacyMessage:
            "AuthRequired: Open the dedicated browser, sign in to TikTok and close the window before retrying.",
        });
      if (mode === "settings" && !hasConfiguredCookieSettings(settings?.browserForCookies, settings?.cookiesPath))
        return yield* KernelFailure.make({
          legacyMessage: "AuthRequired: Choose a browser or cookie file in Settings before retrying TikTok.",
        });
      const moduleSources = host.moduleSources(modules);
      // Social collections replace this list per category and tag files in their own recorder.
      const postprocessors = host.sourceMetadataPostprocessors(
        `${host.resources.join(modules, "source_metadata.py")}:tag`
      );
      const args = yield* host.galleryArgs(
        session !== null && P.isTruthy(session)
          ? { ...settings, browserForCookies: "none", cookiesPath: undefined }
          : mode === "settings" && Str.trim(settings?.cookiesPath ?? "") !== ""
            ? { ...settings, browserForCookies: "none" }
            : settings
      );
      return [
        "-o",
        `extractor.module-sources=${moduleSources}`,
        "-o",
        `extractor.postprocessors=${postprocessors}`,
        ...args,
        ...(session !== null && P.isTruthy(session) ? session : []),
      ];
    }),
  } satisfies GalleryBinary;
});
