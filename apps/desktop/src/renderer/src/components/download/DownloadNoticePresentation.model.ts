import type { DownloadNotice } from "../../lib/DownloadNotices.model.js";

/**
 * The words of one notice. `detail` is empty when there is nothing to add to the title.
 *
 * **Example** (A notice in English)
 *
 * ```ts
 * import type { NoticeCopy } from "./DownloadNoticePresentation.model.js"
 * export const copy: NoticeCopy = {
 *   title: "Paused: VSCO wants a browser check",
 *   detail: "Open VSCO in Chrome until the posts load. Then resume.",
 * };
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface NoticeCopy {
  readonly detail: string;
  readonly title: string;
}

type Translate = (key: string, values: { readonly [name: string]: number | string }) => string;

/**
 * Say what stopped the downloads and what to do about it. A reason that VidBeep does not know is quoted as it came.
 *
 * **Example** (Show the keys that are used)
 *
 * ```ts
 * import { noticeCopy } from "./DownloadNoticePresentation.model.js"
 * const notice = { cause: null, detail: "", entries: [], failed: 2, latest: 0, paused: 0, url: "" }
 * noticeCopy({ browser: "Chrome", notice, site: "VSCO", t: (key) => key }).title // => "downloadNotice.different"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const noticeCopy = (input: {
  readonly browser: string;
  readonly notice: DownloadNotice;
  readonly site: string;
  readonly t: Translate;
}): NoticeCopy => {
  const { browser, notice, site, t } = input;
  const { cause, detail, failed, paused } = notice;
  if (cause === null) {
    return {
      detail: t("downloadNotice.seeEach", { count: failed }),
      title: t("downloadNotice.different", {}),
    };
  }
  const reason = t(`downloadNotice.reason.${cause.kind}`, { site });
  const title = paused > 0 ? t("downloadNotice.paused", { reason }) : reason;
  if (cause.kind === "other") {
    return { detail, title: paused > 0 ? title : t("playlist.groupErrors", { count: failed }) };
  }
  const step = t(`downloadNotice.step.${cause.kind}`, { browser, site });
  return {
    detail:
      paused > 0
        ? t("downloadNotice.resumeDetail", { step })
        : t("downloadNotice.retryDetail", { count: failed, step }),
    title,
  };
};
