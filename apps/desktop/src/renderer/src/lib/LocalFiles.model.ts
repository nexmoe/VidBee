import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Str from "effect/String";
import type { AcknowledgementFailure } from "../store/Downloads.atoms.js";

/** JavaScript truthiness as a boolean, so an empty string stays absent. */
const present = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "" || value === 0) return false;
  if (typeof value === "number" && (Number.isNaN(value) || Object.is(value, -0))) return false;
  return true;
};

/**
 * Names the two outcomes of a media-picker selection.
 *
 * **Example** (Skip an empty selection)
 *
 * ```ts
 * import { SelectedPathsAction } from "./LocalFiles.model.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(SelectedPathsAction)("skip");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SelectedPathsAction = LiteralKit(["skip", "import"]);

/**
 * Decide whether a picker result starts an import.
 *
 * **Example** (An empty selection does not import)
 *
 * ```ts
 * import { selectedPathsAction } from "./LocalFiles.model.js"
 * selectedPathsAction(0) // => "skip"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectedPathsAction = (count: number): typeof SelectedPathsAction.Type =>
  count === 0 ? "skip" : "import";

/**
 * Import the selected paths, or skip when the picker returned none.
 * A synchronous throw from either callback becomes a rejection of this promise.
 * The rejection value is the thrown value.
 *
 * **Example** (Skip without calling import)
 *
 * ```ts
 * import { runPick } from "./LocalFiles.model.js"
 * const selectNone = (): Promise<string[]> => Promise.resolve([])
 * const skipImport = (_paths: string[]): Promise<void> => Promise.resolve(undefined)
 * export const skipped = runPick(selectNone, skipImport)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
const runPickBody = (
  select: () => Promise<string[]>,
  importPaths: (paths: string[]) => Promise<void>
): Promise<boolean> => {
  let selected: Promise<string[]>;
  try {
    selected = Promise.resolve(select());
  } catch (error) {
    return Promise.reject(error);
  }
  return selected.then((paths) => {
    if (selectedPathsAction(paths.length) === "skip") return false;
    let imported: Promise<void>;
    try {
      imported = Promise.resolve(importPaths(paths));
    } catch (error) {
      return Promise.reject(error);
    }
    return imported.then(() => true);
  });
};

/** Pick, then import. The single-callback form is the pipeable overload.
 *
 * **Example** (Skip an empty picker result)
 *
 * ```ts
 * import { runPick } from "./LocalFiles.model.js"
 * const selectNone = (): Promise<string[]> => Promise.resolve([])
 * const skipImport = (paths: string[]): Promise<void> => Promise.resolve(void paths.length)
 * export const skipped = runPick(selectNone, skipImport)
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const runPick: {
  (importPaths: (paths: string[]) => Promise<void>): (select: () => Promise<string[]>) => Promise<boolean>;
  (select: () => Promise<string[]>, importPaths: (paths: string[]) => Promise<void>): Promise<boolean>;
} = dual(2, runPickBody);

/**
 * Effect form of the picker decision. Callers that already hold an Effect
 * selection use this so the empty-selection branch stays the one above.
 *
 * **Example** (Name the effect)
 *
 * ```ts
 * import { importSelectedPaths } from "./LocalFiles.model.js"
 * void importSelectedPaths
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const importSelectedPaths = Effect.fn("LocalMedia.importSelected")(function* (input: {
  readonly paths: ReadonlyArray<string>;
  readonly importPaths: (paths: ReadonlyArray<string>) => Effect.Effect<void, AcknowledgementFailure>;
}) {
  if (selectedPathsAction(input.paths.length) === "skip") return false;
  yield* input.importPaths(input.paths);
  return true;
});

/**
 * A Markdown node the local-file transform walks.
 *
 * **Example** (A link node)
 *
 * ```ts
 * import type { MarkdownFileNode } from "./LocalFiles.model.js"
 * const node: MarkdownFileNode = { type: "link", url: "/tmp/clip.mp4" };
 * node.type // => "link"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface MarkdownFileNode {
  children?: ReadonlyArray<MarkdownFileNode>;
  readonly type: string;
  url?: string;
}

const decodeFilePath = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * Resolve absolute local destinations without treating web URLs as filesystem paths.
 *
 * **Example** (Reject an empty href)
 *
 * ```ts
 * import { parseLocalFileLink } from "./LocalFiles.model.js"
 * parseLocalFileLink(undefined) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const parseLocalFileLink = (
  href: string | undefined
): {
  readonly path: string;
  readonly href: string;
  readonly markdownHref: string;
} | null => {
  if (href === undefined || href === "") return null;
  try {
    let url: URL;
    if (/^file:/i.test(href)) {
      url = new URL(href);
    } else {
      const windowsPath = /^\/?[a-z]:[\\/]/i.test(href);
      if (!(windowsPath || (Str.startsWith("/")(href) && !Str.startsWith("//")(href)))) return null;
      const decoded = decodeFilePath(href);
      const normalized = windowsPath ? Str.replace(/\\/g, "/")(decoded) : decoded;
      const encoded = Str.replace(/\?/g, "%3F")(Str.replace(/#/g, "%23")(encodeURI(normalized)));
      url = new URL(`${Str.startsWith("/")(normalized) ? "file://" : "file:///"}${encoded}`);
    }
    if (present(url.hostname)) return null;
    return {
      path: Str.replace(/^\/([a-z]:\/)/i, "$1")(decodeFilePath(url.pathname)),
      href: url.href,
      markdownHref: url.pathname,
    };
  } catch {
    return null;
  }
};

/**
 * Preserve local Markdown links through the standard web URL sanitizer.
 *
 * **Example** (Prefix a protocol-relative url)
 *
 * ```ts
 * import { remarkDesktopFileLinks } from "./LocalFiles.model.js"
 * const node = { type: "link", url: "//example.test/a" };
 * remarkDesktopFileLinks()(node);
 * node.url // => "https://example.test/a"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const remarkDesktopFileLinks = (): ((node: MarkdownFileNode) => void) => {
  const transform = (node: MarkdownFileNode): void => {
    const url = node.url;
    if ((node.type === "link" || node.type === "definition") && url !== undefined && present(url)) {
      const local = parseLocalFileLink(url);
      if (local !== null) node.url = local.markdownHref;
      else if (Str.startsWith("//")(url)) node.url = `https:${url}`;
    }
    for (const child of node.children ?? []) transform(child);
  };
  return transform;
};

/**
 * Convert a local filesystem path into a `file://` URL the renderer can load.
 * App-protocol, blob, data, file, and http(s) URLs are returned as-is.
 *
 * **Example** (Keep an http URL)
 *
 * ```ts
 * import { toLocalFileSrc } from "./LocalFiles.model.js"
 * toLocalFileSrc("https://example.test/a.mp4") // => "https://example.test/a.mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toLocalFileSrc = (filePath: string): string => {
  if (/^(blob|data|file|https?|vidbee):/i.test(filePath)) return filePath;
  const normalized = Str.replace(/\\/g, "/")(filePath);
  const href = Str.startsWith("/")(normalized) ? `file://${normalized}` : `file:///${normalized}`;
  return new URL(href).href;
};

/**
 * Guess a media MIME type so Video.js does not sniff a remuxed preview as Matroska.
 *
 * **Example** (Map an m4a path)
 *
 * ```ts
 * import { mediaMimeType } from "./LocalFiles.model.js"
 * mediaMimeType("/tmp/a.m4a") // => "audio/mp4"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const mediaMimeType = (src: string): string | undefined => {
  const clean = Str.toLowerCase(Str.split(src, "?")[0] ?? "");
  if (Str.endsWith(".mp4")(clean) || Str.endsWith(".m4v")(clean) || Str.endsWith(".m4a")(clean)) {
    return Str.endsWith(".m4a")(clean) ? "audio/mp4" : "video/mp4";
  }
  if (Str.endsWith(".webm")(clean)) return "video/webm";
  if (Str.endsWith(".mp3")(clean)) return "audio/mpeg";
  return undefined;
};

/**
 * What the renderer asks main to render a poster from.
 *
 * **Example** (A saved file)
 *
 * ```ts
 * import type { LocalPosterInput } from "./LocalFiles.model.js"
 * const input: LocalPosterInput = { filePath: "/tmp/a.mp4", directory: null };
 * input.filePath // => "/tmp/a.mp4"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LocalPosterInput {
  /** A collection's output directory, used when there is no single file. */
  directory?: string | null;
  /** The task's own saved file, when one was resolved on disk. */
  filePath?: string | null;
}

/**
 * Row facts the poster decision reads.
 *
 * **Example** (A row still checking the file)
 *
 * ```ts
 * import type { LocalPosterRowFacts } from "./LocalFiles.model.js"
 * const row: LocalPosterRowFacts = { existingFilePath: undefined };
 * row.existingFilePath // => undefined
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LocalPosterRowFacts {
  readonly collectionSummary?: unknown;
  readonly existingFilePath: string | null | undefined;
  readonly fileCount?: number | null;
  readonly outputDirectory?: string | null;
  readonly thumbnail?: string | null;
}

/**
 * Decide what, if anything, a row should ask main to render a poster from.
 * Nothing is requested until the file check settles.
 *
 * **Example** (A remote thumbnail needs no local poster)
 *
 * ```ts
 * import { selectLocalPosterInput } from "./LocalFiles.model.js"
 * selectLocalPosterInput({ existingFilePath: "/tmp/a.mp4", thumbnail: "https://example.test/t.jpg" }) // => null
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const selectLocalPosterInput = (row: LocalPosterRowFacts): LocalPosterInput | null => {
  if (present(row.thumbnail) || row.existingFilePath === undefined) return null;
  const isCollection = Boolean(row.collectionSummary) || (row.fileCount ?? 0) > 1;
  const directory = isCollection ? (row.outputDirectory ?? null) : null;
  const filePath = row.existingFilePath;
  if (!(present(filePath) || present(directory))) return null;
  return { directory, filePath };
};

/**
 * Report whether a site's signed thumbnail link has run out. Links without a known expiry never have.
 *
 * **Example** (An Instagram link names its expiry in hexadecimal seconds)
 *
 * ```ts
 * import { isExpiredThumbnail } from "./LocalFiles.model.js"
 * isExpiredThumbnail({ url: "https://scontent.cdninstagram.com/a.jpg?oe=10", now: 17_000 }) // => true
 * isExpiredThumbnail({ url: "https://example.test/a.jpg", now: 17_000 }) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isExpiredThumbnail = (link: { readonly url: string; readonly now: number }): boolean => {
  if (!URL.canParse(link.url)) return false;
  const url = new URL(link.url);
  const meta = /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/.test(url.hostname);
  const expiry = meta ? url.searchParams.get("oe") : null;
  if (expiry === null || !/^[0-9a-f]{1,10}$/i.test(expiry)) return false;
  return Number.parseInt(expiry, 16) * 1000 <= link.now;
};

/**
 * Client point for a context menu opened from the middle of a row's bottom edge.
 *
 * **Example** (Round the center of a box)
 *
 * ```ts
 * import { contextMenuClientPoint } from "./LocalFiles.model.js"
 * contextMenuClientPoint({ left: 1, width: 4, bottom: 9.6 }) // => { clientX: 3, clientY: 10 }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const contextMenuClientPoint = (rect: {
  readonly left: number;
  readonly width: number;
  readonly bottom: number;
}): { readonly clientX: number; readonly clientY: number } => ({
  clientX: Math.round(rect.left + rect.width / 2),
  clientY: Math.round(rect.bottom),
});
