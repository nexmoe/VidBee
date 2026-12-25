import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as P from "effect/Predicate";
import * as Str from "effect/String";

const hasValue = (value: unknown): boolean => Boolean(value);

/** The parts of a library row that decide which files belong to it. */
type HistoryRecordShape = {
  readonly id: string;
  /** Anything but "history" is a download that has not finished. */
  readonly entryType?: string;
  readonly url?: string | null;
  readonly status?: string;
  readonly fileCount?: number;
  readonly filePath?: string;
  readonly outputDirectory?: string;
};

/**
 * Whether an item saved several files, so its own path names only one of them.
 *
 * **Example** (Eighteen-file item)
 *
 * ```ts
 * import { downloadHistoryHasSeveralFiles } from "./DownloadFileDeletion.model.js"
 * downloadHistoryHasSeveralFiles({ fileCount: 18 }) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadHistoryHasSeveralFiles = (record: { readonly fileCount?: number }): boolean =>
  (record.fileCount ?? 0) > 1;

/** Compare paths the way case-insensitive disks do. A false match only keeps a file. */
const fileKey = (path: string): string => pipe(path, Str.replace(/\\/g, "/"), Str.normalize("NFC"), Str.toLowerCase);
const filePathOf = (record: HistoryRecordShape): readonly string[] =>
  record.filePath !== undefined && hasValue(record.filePath) ? [record.filePath] : [];

/**
 * Decide which files a removal may delete.
 *
 * Several items can record the same file, for example after a gallery is restored. Run this before
 * the rows are removed, because their file lists go with them. An unreadable list fails here, while
 * nothing has changed yet.
 *
 * **Example** (Name the effect)
 *
 * ```ts
 * import { planDownloadHistoryFileDeletion } from "./DownloadFileDeletion.model.js"
 * void planDownloadHistoryFileDeletion
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const planDownloadHistoryFileDeletion = Effect.fn("planDownloadHistoryFileDeletion")(function* (input: {
  readonly selected: readonly HistoryRecordShape[];
  /** Everything that stays, including downloads in progress. */
  readonly remaining: readonly HistoryRecordShape[];
  readonly read: (id: string) => Effect.Effect<ReadonlyArray<string> | undefined, never>;
}) {
  const readLists = (records: readonly HistoryRecordShape[]) =>
    Effect.forEach(
      A.filter(records, downloadHistoryHasSeveralFiles),
      (record) => Effect.map(input.read(record.id), (paths) => ({ record, paths: paths ?? [] })),
      { concurrency: 8 }
    );
  const missing = (list: { readonly record: HistoryRecordShape; readonly paths: ReadonlyArray<string> }) =>
    Math.max((list.record.fileCount ?? 1) - list.paths.length, 0);

  // A download in progress has no list yet. One for the same link will save the same files.
  const loading = HashSet.fromIterable(
    A.flatMap(input.remaining, (record) =>
      record.entryType !== "history" && P.isString(record.url) && hasValue(record.url) ? [record.url] : []
    )
  );
  const isLoading = (record: HistoryRecordShape): boolean =>
    record.url !== undefined && record.url !== null && HashSet.has(loading, record.url);

  const lists = yield* readLists(input.selected);
  const others = yield* readLists(input.remaining);
  const used = HashSet.fromIterable(
    A.map([...A.flatMap(input.remaining, filePathOf), ...A.flatMap(others, (list) => list.paths)], fileKey)
  );
  // With an incomplete list, any file in that item's folder may belong to it.
  const folders = A.flatMap(others, (list) => {
    const folder = list.record.outputDirectory;
    return missing(list) > 0 && folder !== undefined && hasValue(folder)
      ? [`${Str.replace(/\/+$/, "")(fileKey(folder))}/`]
      : [];
  });
  const isUsed = (path: string): boolean => {
    const key = fileKey(path);
    return HashSet.has(used, key) || A.some(folders, (folder) => Str.startsWith(folder)(key));
  };
  const kept = HashSet.fromIterable(
    A.flatMap(lists, ({ record, paths }) => A.filter(paths, (path) => isLoading(record) || isUsed(path)))
  );
  return {
    paths: A.filter(A.dedupe(A.flatMap(lists, (list) => list.paths)), (path) => !HashSet.has(kept, path)),
    kept: HashSet.size(kept),
    unlisted: A.reduce(lists, 0, (sum, list) => sum + missing(list)),
    /** Failed and cancelled items often record no file, and a name guess could find another item's. */
    singles: A.filter(
      input.selected,
      (record) =>
        !downloadHistoryHasSeveralFiles(record) &&
        (hasValue(record.filePath) || !(record.status === "error" || record.status === "cancelled"))
    ),
    /** Whether a selected item must keep the given file. The lists above already follow this. */
    keeps: (record: HistoryRecordShape, path: string): boolean => isLoading(record) || isUsed(path),
  };
});
